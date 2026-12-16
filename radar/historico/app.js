import { AXIS_URL, RISK, STATUS, $, formatKm, fmtDate, api, mapStyle, axisTools, addRadarLayers, fitFront } from '../shared.js?v=20261215-1';

let data = [], filtered = [], map = null, axis = [], tools = null, popup = null, ready = false, selected = null;

function esc(v) { return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function isoDay(v, end = false) { return new Date(`${v}T${end ? '23:59:59.999' : '00:00:00'}`).toISOString(); }
function notify(t) { $('message').textContent = t; $('message').hidden = !t; }
const kmList = (x) => x.segments.map((s) => `${formatKm(s.kmStart)} – ${formatKm(s.kmEnd)}`).join(' + ');

function updateProfessionalFilter() {
  const companyId = $('company').value, select = $('professional'), previous = select.value;
  if (companyId === 'all') { select.replaceChildren(new Option('Escolha a empresa primeiro', 'all')); select.disabled = true; return; }
  const people = new Map();
  data.filter((x) => x.company_id === companyId).forEach((x) => {
    if (x.manager_name) people.set(`manager::${x.manager_name}`, `Encarregado · ${x.manager_name}`);
    if (x.safety_technician) people.set(`safety::${x.safety_technician}`, `Téc. de segurança · ${x.safety_technician}`);
  });
  select.replaceChildren(new Option('Todos os profissionais', 'all'), ...[...people.entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')).map(([v, l]) => new Option(l, v)));
  select.disabled = false;
  if ([...select.options].some((x) => x.value === previous)) select.value = previous;
}
function populate() {
  const keepCompany = $('company').value, keepStatus = $('status').value;
  const companies = [...new Map(data.map((x) => [x.company_id, x.company_name])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'pt-BR'));
  $('company').replaceChildren(new Option('Todas', 'all'), ...companies.map(([id, n]) => new Option(n, id)));
  if (companies.some(([id]) => id === keepCompany)) $('company').value = keepCompany;
  const statuses = [...new Set(data.map((x) => x.effectiveStatus))];
  $('status').replaceChildren(new Option('Todas', 'all'), ...statuses.map((x) => new Option(STATUS[x] || x, x)));
  if (statuses.includes(keepStatus)) $('status').value = keepStatus;
  updateProfessionalFilter();
}

function bars(id, entries, colors = {}) {
  const box = $(id), max = Math.max(1, ...entries.map((x) => x[1]));
  box.replaceChildren();
  if (!entries.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = 'Sem frentes no filtro atual.'; box.append(p); return; }
  for (const [name, count] of entries) {
    const r = document.createElement('div'); r.className = 'bar-row';
    r.innerHTML = '<span></span><div class="bar" role="presentation"><i></i></div><b></b>';
    r.querySelector('span').textContent = name;
    r.querySelector('i').style.setProperty('--w', `${(count / max) * 100}%`);
    r.querySelector('i').style.setProperty('--c', colors[name] || '#4f93d6');
    r.querySelector('b').textContent = count;
    r.setAttribute('aria-label', `${name}: ${count}`);
    box.append(r);
  }
}

function render() {
  const q = $('search').value.trim().toLowerCase(), professional = $('professional').value, [personRole, personName] = professional.split('::');
  filtered = data.filter((x) => ($('company').value === 'all' || x.company_id === $('company').value)
    && ($('risk').value === 'all' || x.risk_level === $('risk').value)
    && ($('status').value === 'all' || x.effectiveStatus === $('status').value)
    && (professional === 'all' || (personRole === 'manager' ? x.manager_name : x.safety_technician) === personName)
    && (!q || [x.permanent_code, x.company_name, x.activity_name, x.manager_name, x.safety_technician, x.discipline_name].join(' ').toLowerCase().includes(q)));

  $('kpi-fronts').textContent = filtered.length;
  $('kpi-people').textContent = filtered.reduce((n, x) => n + Number(x.workforce_count), 0).toLocaleString('pt-BR');
  $('kpi-checkins').textContent = filtered.reduce((n, x) => n + x.checkins.length, 0);
  $('kpi-divergence').textContent = filtered.reduce((n, x) => n + x.checkins.filter((c) => c.result !== 'conforming').length, 0);
  $('kpi-risk').textContent = filtered.filter((x) => ['high', 'critical'].includes(x.risk_level)).length;
  const due = filtered.filter((x) => Date.parse(x.planned_end) < Date.now()), closed = due.filter((x) => x.status === 'closed');
  $('kpi-rate').textContent = due.length ? `${Math.round((closed.length / due.length) * 100)}%` : '—';

  const cc = {}; filtered.forEach((x) => { cc[x.company_name] = (cc[x.company_name] || 0) + 1; });
  bars('company-chart', Object.entries(cc).sort((a, b) => b[1] - a[1]));
  const order = Object.values(RISK).map((r) => r.label), rr = {};
  filtered.forEach((x) => { const l = RISK[x.risk_level]?.label || x.risk_level; rr[l] = (rr[l] || 0) + 1; });
  bars('risk-chart', Object.entries(rr).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])), Object.fromEntries(Object.values(RISK).map((x) => [x.label, x.color])));

  const body = $('body'); body.replaceChildren();
  if (!filtered.length) { const r = body.insertRow(); r.className = 'empty-row'; const c = r.insertCell(); c.colSpan = 9; c.textContent = 'Nenhuma frente no período e nos filtros escolhidos.'; }
  for (const x of filtered) {
    const r = body.insertRow(); r.dataset.id = x.id; r.tabIndex = 0;
    const div = x.checkins.filter((c) => c.result !== 'conforming').length;
    r.innerHTML = `<td class="code">${esc(x.permanent_code)}</td>`
      + `<td><b>${esc(x.activity_name)}</b><small>${esc(x.company_name)}${x.discipline_name ? ` · ${esc(x.discipline_name)}` : ''}</small></td>`
      + `<td class="opt">${esc(x.manager_name || '—')}<small>${x.safety_technician ? `Téc. ${esc(x.safety_technician)}` : 'Sem técnico informado'}</small></td>`
      + `<td class="km">KM ${esc(kmList(x))}</td>`
      + `<td><span class="risk-chip" style="--c:${RISK[x.risk_level]?.color || '#667'}"><i></i>${esc(RISK[x.risk_level]?.label || '')}</span></td>`
      + `<td><span class="st ${esc(x.effectiveStatus)}">${esc(STATUS[x.effectiveStatus] || x.effectiveStatus)}</span></td>`
      + `<td class="num">${esc(x.workforce_count)}</td>`
      + `<td class="num">${x.checkins.length}${div ? `<small class="div-count">${div} diverg.</small>` : ''}</td>`
      + `<td class="opt">${esc(fmtDate(x.updated_at || x.created_at))}</td>`;
    r.classList.toggle('on', x.id === selected);
    r.onclick = () => locate(x);
    r.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); locate(x); } };
  }
  $('count').textContent = `${filtered.length} ${filtered.length === 1 ? 'resultado' : 'resultados'}`;
  drawMap();
}

function drawMap() {
  if (!ready) return;
  tools = addRadarLayers(map, axis, filtered, []);
  // ponto em cada frente: frentes curtas (ou em KM 0+000) continuam visiveis
  const pts = { type: 'FeatureCollection', features: filtered.flatMap((x) => x.segments.map((s) => ({ type: 'Feature', properties: { id: x.id, color: RISK[x.risk_level]?.color || '#4f93d6' }, geometry: { type: 'Point', coordinates: tools.pointAt((s.kmStart + s.kmEnd) / 2) } }))) };
  if (map.getSource('hist-points')) map.getSource('hist-points').setData(pts);
  else {
    map.addSource('hist-points', { type: 'geojson', data: pts });
    map.addLayer({ id: 'hist-points', type: 'circle', source: 'hist-points', paint: { 'circle-radius': 7, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
    map.on('click', 'hist-points', (e) => { const x = filtered.find((y) => y.id === e.features[0].properties.id); if (x) { locate(x); document.querySelector(`#body tr[data-id="${x.id}"]`)?.scrollIntoView({ block: 'nearest' }); } });
    for (const id of ['hist-points', 'fronts-lines']) { map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; }); map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; }); }
  }
  const b = new maplibregl.LngLatBounds();
  filtered.flatMap((x) => x.segments).forEach((s) => tools.slice(s.kmStart, s.kmEnd).forEach((c) => b.extend(c)));
  if (b.isEmpty()) axis.forEach((p) => b.extend(p.coordinate));
  map.fitBounds(b, { padding: 60, maxZoom: 12, duration: 0 });
}

function locate(x) {
  selected = x.id;
  document.querySelectorAll('#body tr').forEach((r) => r.classList.toggle('on', r.dataset.id === x.id));
  if (!ready) return;
  const frame = $('history-map').getBoundingClientRect();
  if (frame.bottom < 80 || frame.top > innerHeight - 80) $('history-map').closest('.hist-map').scrollIntoView({ behavior: 'smooth', block: 'center' });
  fitFront(map, tools, x);
  if (!x.segments[0]) return;
  const s0 = x.segments[0], n = document.createElement('article'); n.className = 'front-popup';
  n.innerHTML = `<h3>${esc(x.permanent_code)}</h3><p><b>${esc(x.company_name)}</b> · ${esc(x.activity_name)}</p><p>${esc(x.workforce_count)} pessoas · risco ${esc(RISK[x.risk_level]?.label)} · ${esc(STATUS[x.effectiveStatus])}</p><p>KM ${esc(kmList(x))}</p><p>${esc(fmtDate(x.planned_start))} → ${esc(fmtDate(x.planned_end))}</p>`;
  if (!popup) popup = new maplibregl.Popup({ offset: 12, maxWidth: '20rem' });
  setTimeout(() => popup.setLngLat(tools.pointAt((s0.kmStart + s0.kmEnd) / 2)).setDOMContent(n).addTo(map), 650);
}

async function load() {
  if (!$('from').value || !$('to').value) return notify('Informe as datas inicial e final.');
  if ($('from').value > $('to').value) return notify('A data inicial deve ser anterior à final.');
  $('apply').disabled = true;
  try {
    const d = await api(`/api/v1/radar/history?from=${encodeURIComponent(isoDay($('from').value))}&to=${encodeURIComponent(isoDay($('to').value, true))}`);
    data = d.fronts || []; notify(d.truncated ? 'Resultado limitado às 10.000 frentes mais recentes do período. Reduza o intervalo para ver todas.' : '');
    $('user-name').textContent = `${d.user.name} · ${d.user.companyName || 'FICO'}`;
    $('app').hidden = false; $('denied').hidden = true;
    populate(); render();
    map?.resize();
  } catch (e) { if (e.status === 401) { $('denied').hidden = false; $('app').hidden = true; } else notify(e.message); }
  finally { $('apply').disabled = false; }
}

function setPeriod(days) {
  const to = new Date(), from = new Date(); from.setDate(to.getDate() - (days - 1));
  $('from').value = ymd(from); $('to').value = ymd(to);
  document.querySelectorAll('[data-days]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days)));
}

function csv(v) { const s = String(v ?? ''), safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return `"${safe.replaceAll('"', '""')}"`; }
$('export').onclick = () => {
  const rows = [['Código', 'Empresa', 'Disciplina', 'Atividade', 'Encarregado', 'Técnico de segurança', 'Trechos', 'Risco', 'Situação', 'Pessoas', 'Check-ins', 'Divergências']];
  filtered.forEach((x) => rows.push([x.permanent_code, x.company_name, x.discipline_name, x.activity_name, x.manager_name || '', x.safety_technician || '', x.segments.map((s) => `${formatKm(s.kmStart)}-${formatKm(s.kmEnd)}`).join(' + '), RISK[x.risk_level]?.label, STATUS[x.effectiveStatus], x.workforce_count, x.checkins.length, x.checkins.filter((c) => c.result !== 'conforming').length]));
  const u = URL.createObjectURL(new Blob(['﻿' + rows.map((r) => r.map(csv).join(';')).join('\r\n')], { type: 'text/csv' })), a = document.createElement('a');
  a.href = u; a.download = `radar-fico-${$('from').value}-a-${$('to').value}.csv`; a.click(); URL.revokeObjectURL(u);
};
$('print').onclick = () => window.print();
document.querySelectorAll('[data-days]').forEach((b) => (b.onclick = () => { setPeriod(Number(b.dataset.days)); load(); }));
for (const id of ['from', 'to']) $(id).onchange = () => document.querySelectorAll('[data-days]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
$('apply').onclick = load;
$('company').onchange = () => { updateProfessionalFilter(); render(); };
for (const id of ['professional', 'risk', 'status']) $(id).onchange = render;
$('search').oninput = render;
setPeriod(30);

async function init() {
  load();
  try {
    axis = (await fetch(AXIS_URL).then((r) => r.json())).points;
    tools = axisTools(axis);
    map = new maplibregl.Map({ container: 'history-map', style: mapStyle(), center: tools.pointAt(120000), zoom: 7 });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    new ResizeObserver(() => map.resize()).observe($('history-map'));
    map.on('load', () => { ready = true; addRadarLayers(map, axis, [], []); drawMap(); });
    map.on('click', 'fronts-lines', (e) => { const x = filtered.find((y) => y.id === e.features[0].properties.id); if (x) { locate(x); document.querySelector(`#body tr[data-id="${x.id}"]`)?.scrollIntoView({ block: 'nearest' }); } });
  } catch { /* mapa indisponivel: a tabela continua funcionando */ }
}
init();
