import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeRadar } from '../src/radar.js';

// Regressao dos achados A04 (expiracao de sessao), A05 (pessoa de outra empresa) e A06 (catalogo global).
const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const PASSWORD = 'SenhaSoDeTeste-123';

function makeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ['0018_radar_service_fronts.sql', '0019_radar_front_activities.sql', '0020_radar_ldl_requirement.sql', '0026_radar_deleted_fronts.sql']) db.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'));
  const stmt = (sql, bound = []) => ({
    sql, bound,
    bind: (...args) => stmt(sql, args),
    async first() { return db.prepare(sql).get(...bound) ?? null; },
    async all() { return { results: db.prepare(sql).all(...bound) }; },
    async run() { const info = db.prepare(sql).run(...bound); return { success: true, meta: { changes: Number(info.changes) } }; }
  });
  return { raw: db, prepare: (sql) => stmt(sql), async batch(list) { db.exec('BEGIN'); try { const out = list.map((s) => (/^\s*SELECT/i.test(s.sql) ? { results: db.prepare(s.sql).all(...s.bound) } : { results: [], meta: { changes: Number(db.prepare(s.sql).run(...s.bound).changes) } })); db.exec('COMMIT'); return out; } catch (err) { db.exec('ROLLBACK'); throw err; } } };
}

async function send(env, token, method, route, body) {
  const headers = { 'content-type': 'application/json' }; if (token) headers.authorization = `Bearer ${token}`;
  let res; try { res = await routeRadar(new Request(`http://t${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), env); } catch { return { status: 503, body: {} }; }
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
async function setup() {
  const env = { DB: makeD1(), RADAR_ADMIN_PASSWORD: PASSWORD };
  const admin = await send(env, null, 'POST', '/api/v1/radar/login', { login: 'THYAGO', password: PASSWORD });
  const adminToken = admin.body.token;
  const created = await send(env, adminToken, 'POST', '/api/v2/admin/radar/user/save', { login: 'ADM-APIA', name: 'Admin Apia', role: 'company_admin', companyId: 'APIA', password: 'SenhaDaApia-123' });
  assert.equal(created.status, 200);
  const login = await send(env, null, 'POST', '/api/v1/radar/login', { login: 'ADM-APIA', password: 'SenhaDaApia-123', companyId: 'APIA' });
  assert.equal(login.status, 200);
  return { env, raw: env.DB.raw, adminToken, apiaToken: login.body.token };
}

test('A04: sessao expirada no mesmo dia deixa de valer (ISO com T comparado com CURRENT_TIMESTAMP)', async () => {
  const { env, raw, adminToken } = await setup();
  assert.equal((await send(env, adminToken, 'GET', '/api/v2/admin/radar/state')).status, 200);
  raw.prepare('UPDATE radar_sessions SET expires_at=?').run(new Date(Date.now() - 60000).toISOString());
  assert.equal((await send(env, adminToken, 'GET', '/api/v2/admin/radar/state')).status, 401);
});

test('A05: administrador de uma contratada nao altera pessoa cadastrada em outra', async () => {
  const { env, raw, adminToken, apiaToken } = await setup();
  const person = await send(env, adminToken, 'POST', '/api/v2/admin/radar/person/save', { id: 'pessoa-hoc', companyId: 'GSA-HOC', name: 'Gerente da HOC', kind: 'manager', phone: '62999990000' });
  assert.equal(person.status, 200);
  const attack = await send(env, apiaToken, 'POST', '/api/v2/admin/radar/person/save', { id: 'pessoa-hoc', name: 'Nome Trocado', kind: 'manager', phone: '000' });
  assert.equal(attack.status, 403);
  const row = raw.prepare('SELECT company_id,name FROM radar_people WHERE id=?').get('pessoa-hoc');
  assert.deepEqual({ ...row }, { company_id: 'GSA-HOC', name: 'Gerente da HOC' });
  const own = await send(env, apiaToken, 'POST', '/api/v2/admin/radar/person/save', { name: 'Gerente da Apia', kind: 'manager' });
  assert.equal(own.status, 200, 'cadastro da propria empresa continua permitido');
});

test('A06: contratada nao renomeia atividade aprovada do catalogo; a propria sugestao pendente continua editavel', async () => {
  const { env, raw, adminToken, apiaToken } = await setup();
  raw.prepare("INSERT INTO radar_activities (id,name,approved) VALUES ('ZZ-TESTE','Atividade Oficial',1)").run();
  const rename = await send(env, apiaToken, 'POST', '/api/v2/admin/radar/catalog/save', { kind: 'activity', id: 'ZZ-TESTE', name: 'Nome Sabotado' });
  assert.equal(rename.status, 409);
  assert.equal(raw.prepare("SELECT name FROM radar_activities WHERE id='ZZ-TESTE'").get().name, 'Atividade Oficial');
  const mine = await send(env, apiaToken, 'POST', '/api/v2/admin/radar/catalog/save', { kind: 'activity', id: 'MINHA-SUGESTAO', name: 'Minha sugestao' });
  assert.equal(mine.status, 200); assert.equal(mine.body.pendingApproval, true);
  const fix = await send(env, apiaToken, 'POST', '/api/v2/admin/radar/catalog/save', { kind: 'activity', id: 'MINHA-SUGESTAO', name: 'Minha sugestao corrigida' });
  assert.equal(fix.status, 200);
  const official = await send(env, adminToken, 'POST', '/api/v2/admin/radar/catalog/save', { kind: 'activity', id: 'ZZ-TESTE', name: 'Atividade Oficial Revisada' });
  assert.equal(official.status, 200, 'administracao FICO continua podendo alterar');
});

test('A07: service worker nao intercepta API nem requisicoes autenticadas e troca a versao do cache', () => {
  const sw = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'radar', 'sw.js'), 'utf8');
  assert.match(sw, /radar-fico-v6/);
  assert.match(sw, /u\.origin!==self\.location\.origin/);
  assert.match(sw, /includes\('\/api\/'\)/);
  assert.match(sw, /headers\.has\('authorization'\)/);
});

test('A12: nome longo parecido nao sobrescreve outra atividade do catalogo', async () => {
  const { env, raw, adminToken } = await setup();
  const longo = 'Montagem de aparelho de mudanca de via no trecho norte';
  const a = await send(env, adminToken, 'POST', '/api/v2/admin/radar/catalog/save', { kind: 'activity', name: longo + ' lado A' });
  const b = await send(env, adminToken, 'POST', '/api/v2/admin/radar/catalog/save', { kind: 'activity', name: longo + ' lado B' });
  assert.equal(a.status, 200); assert.equal(b.status, 200); assert.notEqual(a.body.id, b.body.id);
  const rows = raw.prepare("SELECT name FROM radar_activities WHERE name LIKE 'Montagem de aparelho%' ORDER BY name").all().map((x) => x.name);
  assert.deepEqual(rows, [longo + ' lado A', longo + ' lado B']);
  const again = await send(env, adminToken, 'POST', '/api/v2/admin/radar/catalog/save', { kind: 'activity', name: longo + ' lado A' });
  assert.equal(again.body.id, a.body.id, 'mesmo nome reaproveita o mesmo id');
});

test('A11: atividade pendente nao vira vinculo de catalogo na frente ate ser aprovada', async () => {
  const { env, raw, adminToken, apiaToken } = await setup();
  const sug = await send(env, apiaToken, 'POST', '/api/v2/admin/radar/catalog/save', { kind: 'activity', name: 'Atividade sugerida' });
  assert.equal(sug.body.pendingApproval, true);
  const front = { companyId: 'APIA', disciplineId: 'DRENAGEM', activities: [{ name: 'Atividade sugerida' }], managerName: 'Gerente Apia', managerPhone: '62999991111', start: '2026-12-15T12:00:00.000Z', end: '2026-12-15T20:00:00.000Z', workforceCount: 5, riskLevel: 'moderate', ldlRequirement: 'not_required', segments: [{ kmStart: 10000, kmEnd: 12000 }], equipment: [{ type: 'Escavadeira', quantity: 1 }], riskIds: ['ESCAVACAO'] };
  const created = await send(env, apiaToken, 'POST', '/api/v1/radar/front/create', front);
  assert.equal(created.status, 200);
  assert.equal(raw.prepare('SELECT activity_id FROM radar_front_activities WHERE front_id=?').get(created.body.front.id).activity_id, null);
  const ok = await send(env, adminToken, 'POST', '/api/v2/admin/radar/catalog/approve', { id: sug.body.id });
  assert.equal(ok.status, 200);
  const created2 = await send(env, apiaToken, 'POST', '/api/v1/radar/front/create', { ...front, managerName: 'Outro' });
  assert.equal(raw.prepare('SELECT activity_id FROM radar_front_activities WHERE front_id=?').get(created2.body.front.id).activity_id, sug.body.id);
});

const FRONT = { companyId: 'GSA-HOC', disciplineId: 'DRENAGEM', activities: [{ name: 'Concretagem' }], managerName: 'Gerente Teste', managerPhone: '62999991111', start: '2026-12-15T12:00:00.000Z', end: '2026-12-15T20:00:00.000Z', workforceCount: 10, riskLevel: 'moderate', ldlRequirement: 'not_required', segments: [{ kmStart: 10000, kmEnd: 12000 }], equipment: [{ type: 'Escavadeira', quantity: 1 }], riskIds: ['ESCAVACAO'] };
const CHECKIN = { clientId: 'cli-1', capturedAt: '2026-12-15T13:00:00.000Z', latitude: -16.1, longitude: -49.2, result: 'stopped', comment: 'parada' };

test('A09: reenvio do mesmo check-in nao duplica evento nem revisao', async () => {
  const { env, raw, adminToken } = await setup();
  const created = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', FRONT);
  const id = created.body.front.id;
  const first = await send(env, adminToken, 'POST', '/api/v1/radar/checkin', { ...CHECKIN, frontId: id });
  const events = () => Number(raw.prepare("SELECT COUNT(*) n FROM radar_front_events WHERE front_id=? AND event_type='inspection_divergence'").get(id).n), rev = () => Number(raw.prepare('SELECT revision FROM radar_fronts WHERE id=?').get(id).revision);
  const afterFirst = { events: events(), rev: rev() };
  const again = await send(env, adminToken, 'POST', '/api/v1/radar/checkin', { ...CHECKIN, frontId: id });
  assert.equal(first.status, 200); assert.equal(again.status, 200);
  assert.deepEqual({ events: events(), rev: rev() }, afterFirst);
  assert.equal(Number(raw.prepare('SELECT COUNT(*) n FROM radar_checkins WHERE front_id=?').get(id).n), 1);
});

test('A14: entradas invalidas devolvem 400/409, nao 503', async () => {
  const { env, adminToken } = await setup();
  const eq = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', { ...FRONT, equipment: [null] });
  assert.equal(eq.status, 200, 'linha de equipamento vazia e ignorada, sem derrubar o servidor');
  const insp = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', { ...FRONT, inspectorUserId: 'nao-existe' });
  assert.equal(insp.status, 400);
  const dup = await send(env, adminToken, 'POST', '/api/v2/admin/radar/user/save', { login: 'ADM-APIA', name: 'Outro Admin', role: 'company_admin', companyId: 'APIA', password: 'SenhaDaApia-123' });
  assert.equal(dup.status, 409);
});

test('A21: historico recusa intervalo invertido', async () => {
  const { env, adminToken } = await setup();
  const res = await send(env, adminToken, 'GET', '/api/v1/radar/history?from=2026-12-20T00:00:00.000Z&to=2026-12-10T00:00:00.000Z');
  assert.equal(res.status, 400);
});

test('A22/A23: reset com senha curta e recusado; reset valido encerra sessoes antigas', async () => {
  const { env, raw, adminToken, apiaToken } = await setup();
  const id = raw.prepare("SELECT id FROM radar_users WHERE login='ADM-APIA'").get().id;
  const weak = await send(env, adminToken, 'POST', '/api/v2/admin/radar/user/save', { id, login: 'ADM-APIA', name: 'Admin Apia', role: 'company_admin', companyId: 'APIA', password: 'x' });
  assert.equal(weak.status, 400);
  assert.equal((await send(env, apiaToken, 'GET', '/api/v2/admin/radar/state')).status, 200, 'sessao segue valida apos reset recusado');
  const ok = await send(env, adminToken, 'POST', '/api/v2/admin/radar/user/save', { id, login: 'ADM-APIA', name: 'Admin Apia', role: 'company_admin', companyId: 'APIA', password: 'NovaSenha-12345' });
  assert.equal(ok.status, 200);
  assert.equal((await send(env, apiaToken, 'GET', '/api/v2/admin/radar/state')).status, 401, 'token anterior deixa de valer');
  assert.equal((await send(env, null, 'POST', '/api/v1/radar/login', { login: 'ADM-APIA', password: 'NovaSenha-12345', companyId: 'APIA' })).status, 200);
});

test('A15/A16/A18/A20/A21/A26: ajustes de tela presentes no codigo', () => {
  const radar = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'radar');
  const op = fs.readFileSync(path.join(radar, 'operacao', 'app.js'), 'utf8'), hi = fs.readFileSync(path.join(radar, 'historico', 'app.js'), 'utf8'), ad = fs.readFileSync(path.join(radar, 'admin', 'app.js'), 'utf8');
  assert.match(op, /canInspect\(\)\|\|\(canCreate\(\)&&f\.company_id===state\.user\.companyId\)/);
  assert.match(op, /status-filter'\);if\(sf\.options\.length<2\)/);
  assert.match(op, /notify\(\$\('front-message'\),''\)/);
  assert.match(hi, /Informe as datas inicial e final/);
  assert.match(hi, /\^\[=\+\\-@/);
  assert.match(ad, /ArrowRight: 1, ArrowLeft: -1/);
});

test('A28: eixo vai ate 292+260 (Pacote 08) e recusa alem disso; historico informa truncamento', async () => {
  const { env, adminToken } = await setup();
  const ok = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', { ...FRONT, segments: [{ kmStart: 292100, kmEnd: 292260 }] });
  assert.equal(ok.status, 200);
  const over = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', { ...FRONT, managerName: 'Outro', segments: [{ kmStart: 292100, kmEnd: 292261 }] });
  assert.equal(over.status, 400);
  const hist = await send(env, adminToken, 'GET', '/api/v1/radar/history?from=2026-12-01T00:00:00.000Z&to=2026-12-31T00:00:00.000Z');
  assert.equal(hist.body.truncated, false); assert.equal(hist.body.fronts.length, 1);
  assert.equal(hist.body.fronts[0].segments.length, 1); assert.equal(hist.body.fronts[0].risks.length, 1);
});

test('A27: filhos de cada frente vem so da propria frente (duas frentes, sem mistura)', async () => {
  const { env, adminToken } = await setup();
  const a = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', { ...FRONT, managerName: 'Gerente A', segments: [{ kmStart: 1000, kmEnd: 2000 }, { kmStart: 3000, kmEnd: 4000 }] });
  const b = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', { ...FRONT, managerName: 'Gerente B', segments: [{ kmStart: 9000, kmEnd: 9500 }], equipment: [{ type: 'Retroescavadeira', quantity: 2 }] });
  const hist = await send(env, adminToken, 'GET', '/api/v1/radar/history?from=2026-12-01T00:00:00.000Z&to=2026-12-31T00:00:00.000Z');
  const fa = hist.body.fronts.find((x) => x.id === a.body.front.id), fb = hist.body.fronts.find((x) => x.id === b.body.front.id);
  assert.equal(fa.segments.length, 2); assert.equal(fb.segments.length, 1);
  assert.deepEqual(fb.equipment.map((x) => x.type), ['Retroescavadeira']); assert.deepEqual(fa.equipment.map((x) => x.type), ['Escavadeira']);
});

test('A17/A19/A27: ajustes de tela presentes no codigo', () => {
  const radar = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'radar');
  const rd = (p) => fs.readFileSync(path.join(radar, p), 'utf8');
  assert.match(rd('operacao/app.js'), /alterada por outro\/i\.test\(err\.message\)/);
  assert.match(rd('sala/app.js'), /pagesIdx/);
  assert.match(rd('historico/app.js'), /Resultado limitado às 10\.000 frentes/);
});

test('R01: cadastro repetido identico devolve a mesma frente; conteudo diferente cria nova frente e grava tudo', async () => {
  const { env, raw, adminToken } = await setup();
  const first = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', FRONT);
  const same = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', FRONT);
  assert.equal(same.body.duplicate, true); assert.equal(same.body.front.id, first.body.front.id);
  const other = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', { ...FRONT, segments: [{ kmStart: 180000, kmEnd: 181000 }], workforceCount: 77, riskLevel: 'critical', riskIds: ['EXPLOSIVOS'], equipment: [{ type: 'Guindaste', quantity: 2 }] });
  assert.equal(other.status, 200); assert.notEqual(other.body.duplicate, true); assert.notEqual(other.body.front.id, first.body.front.id);
  const row = raw.prepare('SELECT workforce_count,risk_level FROM radar_fronts WHERE id=?').get(other.body.front.id);
  assert.deepEqual({ ...row }, { workforce_count: 77, risk_level: 'critical' });
  assert.equal(Number(raw.prepare('SELECT COUNT(*) n FROM radar_fronts').get().n), 2);
  const onlyKm = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', { ...FRONT, segments: [{ kmStart: 10000, kmEnd: 13000 }] });
  assert.notEqual(onlyKm.body.duplicate, true, 'diferenca so no KM tambem e outra frente');
});

test('R02: falha ao gravar o evento desfaz o check-in; o reenvio completa evento e paralisacao uma unica vez', async () => {
  const { env, raw, adminToken } = await setup();
  const created = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', FRONT), id = created.body.front.id;
  raw.exec("CREATE TRIGGER falha_evento BEFORE INSERT ON radar_front_events WHEN NEW.event_type='inspection_divergence' BEGIN SELECT RAISE(ABORT,'falha simulada'); END;");
  const failed = await send(env, adminToken, 'POST', '/api/v1/radar/checkin', { ...CHECKIN, clientId: 'cli-r02', frontId: id });
  assert.equal(failed.status, 503);
  assert.equal(Number(raw.prepare('SELECT COUNT(*) n FROM radar_checkins WHERE front_id=?').get(id).n), 0, 'sem check-in orfao');
  assert.equal(raw.prepare('SELECT status FROM radar_fronts WHERE id=?').get(id).status !== 'stopped', true);
  raw.exec('DROP TRIGGER falha_evento;');
  const retry = await send(env, adminToken, 'POST', '/api/v1/radar/checkin', { ...CHECKIN, clientId: 'cli-r02', frontId: id });
  assert.equal(retry.status, 200); assert.notEqual(retry.body.duplicate, true);
  const ev = () => Number(raw.prepare("SELECT COUNT(*) n FROM radar_front_events WHERE front_id=? AND event_type='inspection_divergence'").get(id).n);
  assert.equal(ev(), 1); assert.equal(raw.prepare('SELECT status FROM radar_fronts WHERE id=?').get(id).status, 'stopped');
  const again = await send(env, adminToken, 'POST', '/api/v1/radar/checkin', { ...CHECKIN, clientId: 'cli-r02', frontId: id });
  assert.equal(again.body.duplicate, true); assert.equal(ev(), 1);
});

test('R03: check-in com coordenadas fora do dominio e recusado sem gravar', async () => {
  const { env, raw, adminToken } = await setup();
  const created = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', FRONT), id = created.body.front.id;
  for (const bad of [{ latitude: 999, longitude: 999 }, { latitude: -91, longitude: 10 }, { latitude: 10, longitude: 181 }, { accuracyM: -5 }, { distanceToFrontM: -1 }]) {
    const res = await send(env, adminToken, 'POST', '/api/v1/radar/checkin', { ...CHECKIN, clientId: 'bad-' + Math.random(), frontId: id, result: 'conforming', ...bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  assert.equal(Number(raw.prepare('SELECT COUNT(*) n FROM radar_checkins').get().n), 0);
  const ok = await send(env, adminToken, 'POST', '/api/v1/radar/checkin', { ...CHECKIN, clientId: 'bom', frontId: id, result: 'conforming', latitude: -16.1, longitude: -49.2 });
  assert.equal(ok.status, 200);
});

test('R04/R05/R06/A23: ajustes de tela e CCO presentes no codigo', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  assert.doesNotMatch(rd('radar/app.js'), /toISOString\(\)\.slice\(0,10\)/);
  assert.match(rd('radar/app.js'), /function localDay\(\)/);
  assert.match(rd('radar/sala/app.js'), /classList\.add\('compact'\)/);
  assert.match(rd('radar/polish.css'), /#queue-count,body \.front-panel-head span\{font-size:\.75rem\}/);
  assert.match(rd('tracking-worker/src/cco.js'), /DELETE FROM cco_sessions WHERE controller_code=\?'\)\.bind\(controllerCode\)\.run\(\); \}/);
});

test('Exclusao: so admin FICO, exige codigo da frente, apaga tudo e guarda registro', async () => {
  const { env, raw, adminToken, apiaToken } = await setup();
  const created = await send(env, adminToken, 'POST', '/api/v1/radar/front/create', FRONT), id = created.body.front.id, code = created.body.front.permanentCode;
  await send(env, adminToken, 'POST', '/api/v1/radar/checkin', { ...CHECKIN, clientId: 'del-1', frontId: id });
  assert.equal((await send(env, apiaToken, 'POST', '/api/v1/radar/front/delete', { id, confirmCode: code })).status, 403);
  assert.equal((await send(env, adminToken, 'POST', '/api/v1/radar/front/delete', { id, confirmCode: 'ERRADO' })).status, 400);
  assert.equal(Number(raw.prepare('SELECT COUNT(*) n FROM radar_fronts WHERE id=?').get(id).n), 1);
  const del = await send(env, adminToken, 'POST', '/api/v1/radar/front/delete', { id, confirmCode: code.toLowerCase() });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  for (const tb of ['radar_fronts', 'radar_front_segments', 'radar_front_events', 'radar_checkins']) assert.equal(Number(raw.prepare(`SELECT COUNT(*) n FROM ${tb} WHERE ${tb === 'radar_fronts' ? 'id' : 'front_id'}=?`).get(id).n), 0, tb);
  const tomb = raw.prepare('SELECT permanent_code,deleted_by_user,snapshot_json FROM radar_deleted_fronts WHERE id=?').get(id);
  assert.equal(tomb.permanent_code, code); assert.ok(tomb.deleted_by_user); assert.ok(JSON.parse(tomb.snapshot_json).radar_checkins.length === 1);
  assert.equal((await send(env, adminToken, 'POST', '/api/v1/radar/front/delete', { id, confirmCode: code })).status, 404);
});
