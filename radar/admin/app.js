import { $, api } from '../shared.js?v=20261215-1';

const ROLE = { fico_admin: 'Administrador FICO', fico_inspector: 'Fiscal FICO', company_admin: 'Admin. da contratada', front_manager: 'Responsável por frentes', viewer: 'Visualizador' };
const KIND = { manager: 'Encarregado', safety_technician: 'Técnico de segurança', subcontractor: 'Subcontratada' };
let state = null;
const token = sessionStorage.getItem('ficoRadarToken');

function esc(v) { return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function initials(name) { const p = String(name || '?').trim().split(/\s+/); return ((p[0]?.[0] || '') + (p.length > 1 ? p.at(-1)[0] : '')).toUpperCase(); }
function notify(text, success = false) { const e = $('message'); e.textContent = text; e.hidden = !text; e.classList.toggle('success', success); if (text) e.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
function fillSelect(id, includeFico = true) { const e = $(id), current = e.value; e.replaceChildren(...(includeFico ? [new Option('FICO / sem empresa', '')] : []), ...state.catalogs.companies.map((x) => new Option(x.name, x.id))); e.value = current; }
const isAdmin = () => state?.user.role === 'fico_admin';
const companyName = (id) => state.catalogs.companies.find((x) => x.id === id)?.name || id || 'FICO';

function updateUserCompanyRule() {
  if (!state) return;
  const role = $('user-role').value, companyProfile = ['company_admin', 'front_manager', 'viewer'].includes(role);
  const select = $('user-company'), label = $('user-company-label'), hint = $('user-company-hint');
  select.required = companyProfile; label.classList.toggle('company-required', companyProfile);
  if (!isAdmin()) { select.value = state.user.companyId || ''; select.disabled = true; hint.textContent = 'Vínculo fixo: você só pode cadastrar usuários da sua contratada.'; }
  else if (companyProfile) { select.disabled = false; hint.textContent = 'Obrigatório: o usuário verá somente os dados desta contratada.'; }
  else { select.value = ''; select.disabled = true; hint.textContent = 'Perfil corporativo FICO, sem vínculo com contratada.'; }
}

function emptyRow(tbody, cols, text) { const r = tbody.insertRow(); r.className = 'empty-row'; const c = r.insertCell(); c.colSpan = cols; c.textContent = text; }

function renderUsers() {
  const q = $('users-search').value.trim().toLowerCase(), role = $('users-role-filter').value, st = $('users-status-filter').value;
  const list = state.users.filter((u) => (role === 'all' || u.role === role) && (st === 'all' || (st === 'active') === !!u.active) && (!q || [u.name, u.login, u.company_name, ROLE[u.role]].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => Number(b.active) - Number(a.active) || String(a.name).localeCompare(String(b.name), 'pt-BR'));
  const body = $('users-body'); body.replaceChildren();
  $('users-count').textContent = `${list.length} de ${state.users.length}`;
  if (!list.length) return emptyRow(body, 6, 'Nenhum usuário encontrado com esses filtros.');
  for (const u of list) {
    const r = body.insertRow(); r.classList.toggle('inactive', !u.active);
    r.innerHTML = `<td><div class="who"><span class="avatar" aria-hidden="true">${esc(initials(u.name))}</span><div><b>${esc(u.name)}</b><small>${esc(u.login)}</small></div></div></td><td>${esc(u.company_name || 'FICO')}</td><td><span class="tag-pill role-${esc(u.role)}">${esc(ROLE[u.role] || u.role)}</span></td><td class="opt">${esc(u.phone || '—')}</td><td><span class="tag-pill ${u.active ? 'status-on' : 'status-off'}">${u.active ? 'Ativo' : 'Inativo'}</span></td><td><div class="row-actions"></div></td>`;
    const a = r.querySelector('.row-actions');
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'secondary'; edit.textContent = 'EDITAR'; edit.setAttribute('aria-label', `Editar ${u.name}`); edit.onclick = () => openUser(u);
    const tog = document.createElement('button'); tog.type = 'button'; tog.className = `btn-quiet ${u.active ? '' : 'positive'}`; tog.textContent = u.active ? 'DESATIVAR' : 'REATIVAR'; tog.setAttribute('aria-label', `${u.active ? 'Desativar' : 'Reativar'} ${u.name}`); tog.onclick = () => setStatus(u, !u.active);
    a.append(edit, tog);
  }
}

function renderPeople() {
  const q = $('people-search').value.trim().toLowerCase(), kind = $('people-kind-filter').value;
  const all = state.catalogs.people;
  const list = all.filter((p) => (kind === 'all' || p.kind === kind) && (!q || [p.name, companyName(p.company_id || state.user.companyId), p.phone].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR'));
  const body = $('people-body'); body.replaceChildren();
  $('people-count').textContent = `${list.length} de ${all.length}`;
  if (!list.length) return emptyRow(body, 4, 'Nenhum cadastro encontrado com esses filtros.');
  for (const p of list) {
    const r = body.insertRow();
    r.innerHTML = `<td><div class="who"><span class="avatar" aria-hidden="true">${esc(initials(p.name))}</span><div><b>${esc(p.name)}</b></div></div></td><td>${esc(companyName(p.company_id || state.user.companyId))}</td><td><span class="tag-pill">${esc(KIND[p.kind] || p.kind)}</span></td><td class="opt">${esc(p.phone || '—')}</td>`;
  }
}

function render() {
  $('user-name').textContent = `${state.user.name} · ${state.user.companyName || 'FICO'}`;
  for (const id of ['user-company', 'person-company']) fillSelect(id, id === 'user-company');
  if (!isAdmin()) {
    $('user-company').value = state.user.companyId; $('user-company').disabled = true;
    $('person-company').value = state.user.companyId; $('person-company').disabled = true;
    [...$('user-role').options].forEach((o) => { o.disabled = ['fico_admin', 'fico_inspector'].includes(o.value); });
    $('risk-form').querySelector('button').disabled = true;
    $('risk-name').disabled = true;
  }
  updateUserCompanyRule();
  $('n-users').textContent = state.users.length;
  $('n-people').textContent = state.catalogs.people.length;
  $('n-catalogs').textContent = state.catalogs.activities.length + state.catalogs.risks.length;
  renderUsers(); renderPeople();
  const pending = state.pendingActivities || [];
  let box = $('pending-list');
  if (!box) { box = document.createElement('div'); box.id = 'pending-list'; box.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px'; $('activity-list').before(box); }
  box.replaceChildren(...pending.map((x) => {
    const s = document.createElement('span'), b = document.createElement('button');
    s.textContent = x.name + ' (pendente) '; b.type = 'button'; b.textContent = 'Aprovar';
    b.onclick = async () => { b.disabled = true; try { await api('/api/v2/admin/radar/catalog/approve', { method: 'POST', body: JSON.stringify({ id: x.id }) }); notify('Atividade aprovada.', true); await load(); } catch (e) { notify(e.message); b.disabled = false; } };
    s.append(b); return s;
  }));
  for (const [k, id] of [['activities', 'activity-list'], ['risks', 'risk-list']]) {
    $(id).replaceChildren(...state.catalogs[k].map((x) => { const s = document.createElement('span'); s.textContent = x.name; return s; }));
  }
}

async function load() {
  if (!token) return denied();
  try { state = await api('/api/v2/admin/radar/state'); $('app').hidden = false; $('denied').hidden = true; render(); }
  catch (e) { denied(); notify(e.message); }
}
function denied() { $('app').hidden = true; $('denied').hidden = false; }

function openUser(u) {
  const f = $('user-form'); f.reset(); $('user-id').value = '';
  if (!isAdmin()) $('user-role').value = 'front_manager';
  if (u) {
    $('user-id').value = u.id; $('user-company').value = u.company_id || ''; $('user-login').value = u.login;
    $('user-full-name').value = u.name; $('user-role').value = u.role; $('user-phone').value = u.phone || '';
  }
  $('user-dialog-title').textContent = u ? `Editar ${u.name}` : 'Novo usuário';
  $('user-password-hint').textContent = u ? 'Deixe em branco para manter a senha atual.' : 'Mínimo de 8 caracteres.';
  updateUserCompanyRule();
  $('user-dialog').showModal();
  (u ? $('user-full-name') : $('user-login')).focus();
}
function openPerson() {
  $('person-form').reset();
  if (!isAdmin()) $('person-company').value = state.user.companyId;
  $('person-dialog').showModal(); $('person-name').focus();
}

async function setStatus(u, active) {
  if (!confirm(`${active ? 'Reativar' : 'Desativar'} o acesso de ${u.name}?${active ? '' : '\nA pessoa não conseguirá mais entrar no Radar.'}`)) return;
  try { await api('/api/v2/admin/radar/user/status', { method: 'POST', body: JSON.stringify({ id: u.id, active }) }); notify(`${u.name} ${active ? 'reativado' : 'desativado'}.`, true); await load(); }
  catch (e) { notify(e.message); }
}

$('user-role').onchange = updateUserCompanyRule;
$('user-form').onsubmit = async (ev) => {
  ev.preventDefault();
  const btn = ev.target.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    await api('/api/v2/admin/radar/user/save', { method: 'POST', body: JSON.stringify({ id: $('user-id').value, companyId: $('user-company').value, login: $('user-login').value, name: $('user-full-name').value, role: $('user-role').value, phone: $('user-phone').value, password: $('user-password').value }) });
    $('user-dialog').close(); notify('Usuário salvo.', true); await load();
  } catch (e) { alertIn('user-form-error', e.message); }
  finally { btn.disabled = false; }
};
$('person-form').onsubmit = async (ev) => {
  ev.preventDefault();
  const btn = ev.target.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    await api('/api/v2/admin/radar/person/save', { method: 'POST', body: JSON.stringify({ companyId: $('person-company').value, name: $('person-name').value, kind: $('person-kind').value, phone: $('person-phone').value }) });
    $('person-dialog').close(); notify('Cadastro salvo.', true); await load();
  } catch (e) { alertIn('person-form-error', e.message); }
  finally { btn.disabled = false; }
};
function alertIn(id, text) { const e = $(id); e.textContent = text; e.hidden = !text; }
async function saveCatalog(kind, name, form) {
  try { const d = await api('/api/v2/admin/radar/catalog/save', { method: 'POST', body: JSON.stringify({ kind, name }) }); form.reset(); notify(d.pendingApproval ? 'Atividade sugerida e aguardando padronização FICO.' : 'Catálogo atualizado.', true); await load(); }
  catch (e) { notify(e.message); }
}
$('activity-form').onsubmit = (ev) => { ev.preventDefault(); saveCatalog('activity', $('activity-name').value, ev.target); };
$('risk-form').onsubmit = (ev) => { ev.preventDefault(); saveCatalog('risk', $('risk-name').value, ev.target); };
$('new-user').onclick = () => openUser(null);
$('new-person').onclick = openPerson;
for (const id of ['users-search', 'users-role-filter', 'users-status-filter']) $(id).addEventListener('input', renderUsers);
for (const id of ['people-search', 'people-kind-filter']) $(id).addEventListener('input', renderPeople);
document.querySelectorAll('dialog [data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
document.querySelectorAll('dialog').forEach((d) => d.addEventListener('close', () => { d.querySelectorAll('.message').forEach((m) => { m.hidden = true; }); }));
document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('.tab-panel').forEach((x) => { x.hidden = x.id !== b.dataset.tab; });
  document.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
}));
document.querySelectorAll('[data-tab]').forEach((b, i, all) => b.addEventListener('keydown', (ev) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key]; if (!d) return; ev.preventDefault(); const n = all[(i + d + all.length) % all.length]; n.focus(); n.click(); }));
load();
