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
  for (const file of ['0018_radar_service_fronts.sql', '0019_radar_front_activities.sql', '0020_radar_ldl_requirement.sql']) db.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'));
  const stmt = (sql, bound = []) => ({
    sql, bound,
    bind: (...args) => stmt(sql, args),
    async first() { return db.prepare(sql).get(...bound) ?? null; },
    async all() { return { results: db.prepare(sql).all(...bound) }; },
    async run() { const info = db.prepare(sql).run(...bound); return { success: true, meta: { changes: Number(info.changes) } }; }
  });
  return { raw: db, prepare: (sql) => stmt(sql), async batch(list) { return list.map((s) => (/^\s*SELECT/i.test(s.sql) ? { results: db.prepare(s.sql).all(...s.bound) } : { results: [], meta: { changes: Number(db.prepare(s.sql).run(...s.bound).changes) } })); } };
}

async function send(env, token, method, route, body) {
  const headers = { 'content-type': 'application/json' }; if (token) headers.authorization = `Bearer ${token}`;
  const res = await routeRadar(new Request(`http://t${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined }), env);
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
