import { API, AXIS_URL, RISK, STATUS, $, formatKm, api, mapStyle, axisTools, addRadarLayers, showLdlsOnMap, zoomLdl } from '../shared.js?v=20261215-1';
import { initMapFx } from '../map-fx.js?v=20261216-4';

// Gestao a vista (TV da sala): sem login, so dados publicos do Radar e do CCO.
const S = { fronts: [], ldls: [], axis: [], map: null, tools: null, popup: null, lastOk: 0, fitKey: '', bound: false };
const REFRESH_MS = 30000, STALE_S = 90, SOON_MIN = 30;
const ORDER = { active: 0, stopped: 1, awaiting_definition: 2, paused: 3, not_located: 4, scheduled: 5, closed: 6 };

function esc(v) { return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const hm = (v) => new Date(v).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
function when(v) {
  const d = new Date(v), t = new Date(), tm = new Date(t); tm.setDate(t.getDate() + 1);
  if (d.toDateString() === t.toDateString()) return hm(v);
  if (d.toDateString() === tm.toDateString()) return `amanhã ${hm(v)}`;
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hm(v)}`;
}
// Janela: do inicio de hoje (horario local) ate amanha 12h, para a sala ver tambem quem entra cedo.
function range() { const s = new Date(); s.setHours(0, 0, 0, 0); const e = new Date(s); e.setDate(e.getDate() + 1); e.setHours(12, 0, 0, 0); return [s.toISOString(), e.toISOString()]; }
const kmText = (a, b) => `KM ${formatKm(a)} – ${formatKm(b)}`;
const minsLeft = (l) => (Date.parse(l.requested_end) - Date.now()) / 60000;
const overlaps = (l, f) => f.segments.some((s) => Number(l.km_start) <= s.kmEnd && Number(l.km_end) >= s.kmStart);
function blockedKm(ls) {
  const iv = ls.map((l) => [Math.min(+l.km_start, +l.km_end), Math.max(+l.km_start, +l.km_end)]).sort((a, b) => a[0] - b[0]);
  let total = 0, cur = null;
  for (const [a, b] of iv) { if (!cur || a > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [a, b]; } else cur[1] = Math.max(cur[1], b); }
  if (cur) total += cur[1] - cur[0];
  return total / 1000;
}
function kpi(id, value, zeroCalm) { const el = $(id); el.textContent = value; el.closest('article').classList.toggle('calm', zeroCalm && !Number(String(value).replace(',', '.'))); }

function row({ color, lead, title, line, meta, pill, pillClass = '', cls = '' }) {
  const r = document.createElement('div');
  r.className = `row ${cls}`; r.style.setProperty('--c', color);
  r.innerHTML = `${lead ? `<span class="ic">${esc(lead)}</span>` : '<span></span>'}<div><b>${esc(title)}</b><p>${esc(line)}</p>${meta ? `<small>${esc(meta)}</small>` : ''}</div>${pill ? `<span class="pill ${pillClass}">${esc(pill)}</span>` : ''}`;
  return r;
}
function clickable(r, id, fn) { r.dataset.id = id; r.tabIndex = 0; r.setAttribute('role', 'button'); r.onclick = fn; r.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fn(); } }; return r; }
function line({ color, km, who, pill, pillClass = '', cls = '', title = '' }) {
  const r = document.createElement('div');
  r.className = `row line ${cls}`; r.style.setProperty('--c', color); r.title = title;
  r.innerHTML = `<b>${esc(km)}</b><p>${esc(who)}</p><span class="pill ${pillClass}">${esc(pill)}</span>`;
  return r;
}
function empty(text) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = text; return p; }

function render() {
  const f = S.fronts.filter((x) => x.effectiveStatus !== 'cancelled');
  const active = f.filter((x) => x.effectiveStatus === 'active');
  const ls = [...S.ldls].sort((a, b) => Number(a.km_start) - Number(b.km_start));
  const soon = ls.filter((l) => minsLeft(l) <= SOON_MIN);

  kpi('k-active', active.length, false);
  $('k-active-sub').textContent = `de ${f.length} frentes no período`;
  kpi('k-people', active.reduce((n, x) => n + Number(x.workforce_count || 0), 0).toLocaleString('pt-BR'), false);
  kpi('k-ldl', ls.length, true);
  $('k-ldl-sub').textContent = soon.length ? `${soon.length} encerrando em até ${SOON_MIN} min` : 'nenhuma encerrando agora';
  kpi('k-km', blockedKm(ls).toLocaleString('pt-BR', { maximumFractionDigits: 1 }), true);
  kpi('k-risk', f.filter((x) => ['high', 'critical'].includes(x.risk_level)).length, true);
  kpi('k-over', f.filter((x) => x.effectiveStatus === 'awaiting_definition').length, true);

  // Trechos bloqueados pelo CCO
  $('ldl-list').replaceChildren(...(ls.length ? ls.map((l) => {
    const left = minsLeft(l), late = left < 0, hot = late || left <= SOON_MIN;
    const r = line({ color: '#ff5a4f', km: kmText(l.km_start, l.km_end), who: `${l.company || ''} · ${String(l.permanent_code).replace(/^LDL-\d{4}-\d{2}-/, 'LDL ')}`, title: `${l.permanent_code} · ${l.requester_name || ''} · ${Number(l.workforce_count) || 0} pessoas`, pill: late ? 'vencida' : `até ${when(l.requested_end)}`, pillClass: hot ? 'danger' : '', cls: hot ? 'hot' : '' });
    r.dataset.id = l.id; r.tabIndex = 0; r.setAttribute('role', 'button'); r.onclick = () => pickLdl(l); r.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pickLdl(l); } };
    return r;
  }) : [empty('Nenhum trecho bloqueado pelo CCO neste momento.')]));

  // Frentes do periodo
  const sorted = [...f].sort((a, b) => (ORDER[a.effectiveStatus] ?? 9) - (ORDER[b.effectiveStatus] ?? 9) || Date.parse(a.planned_start) - Date.parse(b.planned_start));
  $('fronts-sub').textContent = `${f.length} · hoje e amanhã até 12h`;
  $('front-list').replaceChildren(...(sorted.length ? sorted.map((x) => clickable(row({
    color: RISK[x.risk_level]?.color || '#4f93d6', lead: x.icon_code, title: x.activity_name,
    line: `${x.company_name} · ${x.segments.map((s) => kmText(s.kmStart, s.kmEnd)).join(' + ')} · ${when(x.planned_start)} → ${when(x.planned_end)} · ${x.workforce_count} pessoas`,
    pill: STATUS[x.effectiveStatus] || x.effectiveStatus, pillClass: x.effectiveStatus,
  }), x.id, () => pickFront(x))) : [empty('Nenhuma frente programada para hoje.')]));

  // Atencao: no maximo um alerta por frente/LDL, o mais grave, sempre com a acao.
  const alerts = [];
  for (const x of f) {
    const where = `${x.company_name} · ${x.activity_name}`;
    if (x.effectiveStatus === 'awaiting_definition') alerts.push({ p: 0, title: 'Prazo vencido', text: `${where} — encerrar ou prorrogar no Radar.` });
    else if (x.effectiveStatus === 'stopped') alerts.push({ p: 1, title: 'Paralisada pela FICO', text: `${where} — aguardar liberação da fiscalização.` });
    else if (x.effectiveStatus === 'active' && x.ldl_requirement === 'required' && !ls.some((l) => overlaps(l, x))) alerts.push({ p: 1, title: 'Em campo sem LDL no trecho', text: `${where} · ${x.segments.map((s) => kmText(s.kmStart, s.kmEnd)).join(' + ')} — solicitar LDL ao CCO.` });
    else if (x.effectiveStatus === 'active' && ['high', 'critical'].includes(x.risk_level)) alerts.push({ p: x.risk_level === 'critical' ? 1 : 3, title: `Risco ${RISK[x.risk_level].label.toLowerCase()} em andamento`, text: `${where} — acompanhamento do técnico de segurança.` });
  }
  for (const l of ls) {
    const left = minsLeft(l);
    if (left < 0) alerts.push({ p: 0, title: `${l.permanent_code} vencida`, text: `${l.company || ''} · ${kmText(l.km_start, l.km_end)} — confirmar devolução com o CCO.` });
    else if (left <= SOON_MIN) alerts.push({ p: 2, title: `${l.permanent_code} termina às ${hm(l.requested_end)}`, text: `${l.company || ''} · ${kmText(l.km_start, l.km_end)} — preparar devolução do trecho.` });
  }
  alerts.sort((a, b) => a.p - b.p);
  $('alerts-count').textContent = alerts.length;
  $('alerts-count').hidden = !alerts.length;
  $('alerts').replaceChildren(...(alerts.length ? alerts.map((a) => row({ color: a.p <= 1 ? '#ff5a4f' : '#ed7b28', title: a.title, line: a.text, cls: a.p <= 1 ? 'hot' : '' })) : [empty('Sem pendências no momento.')]));

  pageAll(false);
  drawMap(f, ls);
  S.lastOk = Date.now();
  tick();
}

function drawMap(f, ls) {
  const m = S.map; if (!S.ready) return;
  S.tools = addRadarLayers(m, S.axis, f, ls);
  showLdlsOnMap(m, S.tools, ls, pickLdl);
  // Ponto em cada frente: frentes curtas (ou KM 0+000) continuam visiveis com a linha inteira na tela.
  const pts = { type: 'FeatureCollection', features: f.flatMap((x) => x.segments.map((s) => ({ type: 'Feature', properties: { id: x.id, color: RISK[x.risk_level]?.color || '#4f93d6' }, geometry: { type: 'Point', coordinates: S.tools.pointAt((s.kmStart + s.kmEnd) / 2) } }))) };
  if (m.getSource('sala-points')) m.getSource('sala-points').setData(pts);
  else { m.addSource('sala-points', { type: 'geojson', data: pts }); m.addLayer({ id: 'sala-points', type: 'circle', source: 'sala-points', paint: { 'circle-radius': 8, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } }); }
  if (!S.bound) {
    S.bound = true;
    for (const id of ['fronts-lines', 'sala-points']) {
      m.on('click', id, (e) => { const x = S.fronts.find((y) => y.id === e.features[0].properties.id); if (x) pickFront(x); });
      m.on('mouseenter', id, () => { m.getCanvas().style.cursor = 'pointer'; }); m.on('mouseleave', id, () => { m.getCanvas().style.cursor = ''; });
    }
    m.on('click', 'radar-ldls', (e) => { const l = S.ldls.find((y) => y.id === e.features[0].properties.id); if (l) pickLdl(l); });
  }
  // Reenquadra so quando muda o conjunto de frentes/LDLs, para a TV nao ficar pulando.
  const key = f.map((x) => x.id).concat(ls.map((l) => l.id)).sort().join();
  if (key !== S.fitKey) {
    S.fitKey = key;
    const b = new maplibregl.LngLatBounds();
    f.forEach((x) => x.segments.forEach((s) => S.tools.slice(s.kmStart, s.kmEnd).forEach((c) => b.extend(c))));
    ls.forEach((l) => S.tools.slice(Number(l.km_start), Number(l.km_end)).forEach((c) => b.extend(c)));
    if (b.isEmpty()) S.axis.forEach((p) => b.extend(p.coordinate));
    m.fitBounds(b, { padding: { top: 130, right: 160, bottom: 80, left: 70 }, maxZoom: 11, duration: 0 });
  }
}

// Clique na frente (lista ou mapa): aproxima o trecho da frente.
function pickFront(x) {
  if (!S.map || !S.tools) return;
  const b = new maplibregl.LngLatBounds();
  x.segments.forEach((s) => S.tools.slice(s.kmStart, s.kmEnd).forEach((c) => b.extend(c)));
  if (!b.isEmpty()) S.map.fitBounds(b, { padding: 120, maxZoom: 14, duration: 800 });
  const s0 = x.segments[0];
  if (!s0) return;
  popup(S.tools.pointAt((s0.kmStart + s0.kmEnd) / 2), `<h3>${esc(x.permanent_code)}</h3><p><b>${esc(x.company_name)}</b> · ${esc(x.activity_name)}</p><p>${esc(x.workforce_count)} pessoas · risco ${esc(RISK[x.risk_level]?.label)} · ${esc(STATUS[x.effectiveStatus])}</p><p>${esc(x.segments.map((s) => kmText(s.kmStart, s.kmEnd)).join(' + '))}</p><p>${esc(when(x.planned_start))} → ${esc(when(x.planned_end))}</p>`);
  document.querySelectorAll('.tv-list .row.on,.ldl-pin.on').forEach((r) => r.classList.remove('on'));
  document.querySelector(`#front-list .row[data-id="${x.id}"]`)?.classList.add('on');
  backLater();
}
function backLater() { clearTimeout(S.back); S.back = setTimeout(() => { S.fitKey = ''; S.popup?.remove(); document.querySelectorAll('.ldl-pin.on,.tv-list .row.on').forEach((r) => r.classList.remove('on')); drawMap(S.fronts.filter((x) => x.effectiveStatus !== 'cancelled'), S.ldls); }, 60000); }
// Clique na LDL (lista, etiqueta ou faixa): aproxima o trecho; volta a visao geral depois de 1 min.
function pickLdl(l) {
  if (!S.map || !S.tools) return;
  zoomLdl(S.map, S.tools, l);
  popup(S.tools.pointAt((Number(l.km_start) + Number(l.km_end)) / 2), `<h3>${esc(l.permanent_code)}</h3><p><b>TRECHO BLOQUEADO PELO CCO</b></p><p>${esc(l.company)} · ${esc(l.requester_name)}</p><p>${esc(kmText(l.km_start, l.km_end))} · até ${esc(when(l.requested_end))} · ${Number(l.workforce_count) || 0} pessoas</p><p>${esc(l.work_description || '')}</p>`);
  document.querySelectorAll('.tv-list .row.on').forEach((r) => r.classList.remove('on'));
  document.querySelector(`#ldl-list .row[data-id="${l.id}"]`)?.classList.add('on');
  backLater();
}
function popup(lngLat, html) { const n = document.createElement('article'); n.className = 'front-popup'; n.innerHTML = html; if (!S.popup) S.popup = new maplibregl.Popup({ offset: 40, maxWidth: '22rem' }); S.popup.setLngLat(lngLat).setDOMContent(n).addTo(S.map); }

function tick() {
  const now = new Date();
  $('clock').textContent = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dl = now.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }); $('today').textContent = dl.charAt(0).toUpperCase() + dl.slice(1);
  const el = $('freshness'), age = (Date.now() - S.lastOk) / 1000;
  if (!S.lastOk) { el.textContent = 'CONECTANDO'; el.className = 'live'; return; }
  const stale = age > STALE_S;
  el.className = stale ? 'live stale' : 'live';
  el.textContent = stale ? `SEM ATUALIZAÇÃO HÁ ${Math.max(1, Math.round(age / 60))} MIN` : `AO VIVO · ${new Date(S.lastOk).toLocaleTimeString('pt-BR')}`;
}

async function load() {
  const [from, to] = range();
  try {
    const [data, ops] = await Promise.all([
      api(`/api/v1/radar/public/state?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
      fetch(`${API}/api/v1/cco/public/operations`).then((r) => (r.ok ? r.json() : Promise.reject(new Error('CCO')))),
    ]);
    S.fronts = data.fronts || []; S.ldls = ops.ldls || [];
    render();
  } catch { tick(); }
}

async function keepAwake() { try { if (document.visibilityState === 'visible' && 'wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch { /* TV sem suporte: ignora */ } }

async function init() {
  S.axis = (await fetch(AXIS_URL).then((r) => r.json())).points;
  S.tools = axisTools(S.axis);
  S.map = new maplibregl.Map({ container: 'map', style: mapStyle(), center: S.tools.pointAt(120000), zoom: 7 });
  initMapFx(S.map, { getTools: () => S.tools, getFronts: () => S.fronts });
  S.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  new ResizeObserver(() => S.map.resize()).observe(document.getElementById('map'));
  S.map.on('load', () => { S.ready = true; addRadarLayers(S.map, S.axis, [], []); load(); });
}

document.querySelectorAll('[data-map]').forEach((b) => (b.onclick = () => {
  const sat = b.dataset.map === 'satellite';
  S.map.setLayoutProperty('osm', 'visibility', sat ? 'none' : 'visible');
  S.map.setLayoutProperty('satellite', 'visibility', sat ? 'visible' : 'none');
  document.querySelectorAll('[data-map]').forEach((x) => x.classList.toggle('secondary', x !== b));
}));
// Paginas: cada lista mostra so as linhas que cabem inteiras e troca de pagina a cada 8 s (nada fica cortado).
function pageList(el, fixed) {
  const rows = [...el.querySelectorAll(':scope > .row')];
  const ind = el.closest('.tv-card')?.querySelector('.pager');
  if (!rows.length) { if (ind) ind.textContent = ''; return; }
  rows.forEach((r) => { r.hidden = false; });
  const pagesIdx = [];
  if (fixed) { for (let i = 0; i < rows.length; i += fixed) pagesIdx.push(rows.slice(i, i + fixed).map((_, k) => i + k)); }
  else {
    const cs = getComputedStyle(el), gap = parseFloat(cs.rowGap) || 0, avail = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    rows.forEach((x) => { x.classList.remove('compact'); x.style.maxHeight = ''; x.style.overflow = ''; x.title = ''; });
    rows.forEach((x) => { if (x.offsetHeight > avail) { x.classList.add('compact'); x.title = x.textContent.replace(/\s+/g, ' ').trim(); if (x.offsetHeight > avail) { x.style.maxHeight = `${Math.max(0, avail)}px`; x.style.overflow = 'hidden'; } } });
    let cur = [], used = 0;
    rows.forEach((r, i) => {
      const hgt = r.offsetHeight + (cur.length ? gap : 0);
      if (cur.length && used + hgt > avail + 1) { pagesIdx.push(cur); cur = []; used = 0; }
      used += r.offsetHeight + (cur.length ? gap : 0); cur.push(i);
    });
    if (cur.length) pagesIdx.push(cur);
  }
  const pages = pagesIdx.length;
  el._page = (el._page || 0) % pages;
  const visible = new Set(pagesIdx[el._page]);
  rows.forEach((r, i) => { r.hidden = !visible.has(i); });
  if (ind) ind.textContent = pages > 1 ? `${el._page + 1}/${pages}` : '';
}
function pageAll(advance) {
  const big = innerWidth >= 1200 && innerHeight >= 1000;
  for (const [id, fixed] of [['ldl-list', 0], ['front-list', 0], ['alerts', big ? 6 : 3]]) {
    const el = $(id); if (!el) continue;
    if (advance && !el.matches(':hover')) el._page = (el._page || 0) + 1;
    pageList(el, innerWidth < 1200 && id !== 'alerts' ? 99 : fixed);
  }
}
setInterval(() => pageAll(true), 8000);
let resizeT; addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => pageAll(false), 200); });
document.addEventListener('visibilitychange', keepAwake);
setInterval(tick, 1000);
setInterval(load, REFRESH_MS);
keepAwake();
tick();
init();
