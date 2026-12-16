import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeRadar, radarTestables } from '../src/radar.js';

process.env.TZ = 'UTC'; // o Worker da Cloudflare roda em UTC; reproduz aqui o mesmo ambiente

// Regressão dos achados A02, A03, A08, A10 e A13 da auditoria de 15/12/2026.
// O adaptador abaixo imita o D1 sobre SQLite: batch() é uma transação (tudo ou nada).
const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

function makeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ['0018_radar_service_fronts.sql', '0019_radar_front_activities.sql', '0020_radar_ldl_requirement.sql']) db.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'));
  let barrier = null;
  const stmt = (sql, bound = []) => ({
    sql, bound,
    bind: (...args) => stmt(sql, args),
    async first() { await Promise.resolve(); return db.prepare(sql).get(...bound) ?? null; },
    async all() { await Promise.resolve(); return { results: db.prepare(sql).all(...bound) }; },
    async run() { await Promise.resolve(); const info = db.prepare(sql).run(...bound); return { success: true, meta: { changes: Number(info.changes) } }; }
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    arm(size) { let release; const promise = new Promise((r) => { release = r; }); barrier = { size, waiting: 0, release, promise }; },
    async batch(list) {
      if (barrier && list.every((x) => /^\s*SELECT/i.test(x.sql))) { barrier.waiting += 1; if (barrier.waiting >= barrier.size) barrier.release(); await barrier.promise; }
      await Promise.resolve();
      const out = [];
      db.exec('BEGIN');
      try {
        for (const s of list) {
          const p = db.prepare(s.sql);
          if (/^\s*SELECT/i.test(s.sql)) out.push({ results: p.all(...s.bound) });
          else out.push({ results: [], meta: { changes: Number(p.run(...s.bound).changes) } });
        }
        db.exec('COMMIT');
        return out;
      } catch (err) { db.exec('ROLLBACK'); throw err; }
    }
  };
}

const PASSWORD = 'SenhaSoDeTeste-123';
async function setup() {
  const env = { DB: makeD1(), RADAR_ADMIN_PASSWORD: PASSWORD };
  const login = await routeRadar(new Request('http://t/api/v1/radar/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'THYAGO', password: PASSWORD }) }), env);
  const { token } = await login.json();
  const call = async (route, body) => { let res; try { res = await routeRadar(new Request(`http://t/api/v1/radar/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), env); } catch { return { status: 503, body: {} }; } /* o index.js real converte exceção em 503 */ return { status: res.status, body: await res.json().catch(() => ({})) }; };
  return { env, call, raw: env.DB.raw, arm: (n) => env.DB.arm(n) };
}
const BASE = { companyId: 'GSA-HOC', disciplineId: 'DRENAGEM', activities: [{ name: 'Concretagem' }, { name: 'Drenagem' }], managerName: 'Gerente Inicial', managerPhone: '62999991111', start: '2026-12-15T12:00:00.000Z', end: '2026-12-15T20:00:00.000Z', workforceCount: 10, riskLevel: 'moderate', ldlRequirement: 'not_required', segments: [{ kmStart: 10000, kmEnd: 12000 }], equipment: [{ type: 'Escavadeira', quantity: 1 }], riskIds: ['ESCAVACAO'] };
const count = (raw, table, where = '1=1', ...args) => Number(raw.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(...args).n);
const names = (raw, id) => raw.prepare('SELECT activity_name FROM radar_front_activities WHERE front_id=? ORDER BY sequence_order').all(id).map((r) => r.activity_name);

test('A02: criação grava frente, atividades, trecho, risco e evento juntos, com código sequencial', async () => {
  const { call, raw } = await setup();
  const a = await call('front/create', BASE), b = await call('front/create', { ...BASE, managerName: 'Outro Gerente' });
  assert.equal(a.status, 200); assert.equal(a.body.front.permanentCode, 'RAD-00001'); assert.equal(b.body.front.permanentCode, 'RAD-00002');
  const id = a.body.front.id;
  assert.deepEqual(names(raw, id), ['Concretagem', 'Drenagem']);
  assert.equal(count(raw, 'radar_front_segments', 'front_id=?', id), 1);
  assert.equal(count(raw, 'radar_front_risks', 'front_id=?', id), 1);
  assert.equal(count(raw, 'radar_front_events', 'front_id=?', id), 1);
});

test('A02: falha no meio da criação não deixa frente pela metade e não consome o número', async () => {
  const { call, raw } = await setup();
  raw.exec("CREATE TRIGGER falha_risco BEFORE INSERT ON radar_front_risks BEGIN SELECT RAISE(ABORT, 'falha simulada'); END;");
  const failed = await call('front/create', BASE);
  assert.ok(failed.status >= 500, `esperava erro de servidor, veio ${failed.status}`);
  for (const t of ['radar_fronts', 'radar_front_activities', 'radar_front_segments', 'radar_front_risks', 'radar_front_events']) assert.equal(count(raw, t), 0, `${t} deveria estar vazia`);
  raw.exec('DROP TRIGGER falha_risco;');
  const ok = await call('front/create', BASE);
  assert.equal(ok.body.front.permanentCode, 'RAD-00001');
});

test('A02: falha no meio da edição preserva a versão anterior inteira', async () => {
  const { call, raw } = await setup();
  const { body: { front } } = await call('front/create', BASE);
  raw.exec("CREATE TRIGGER falha_risco BEFORE INSERT ON radar_front_risks BEGIN SELECT RAISE(ABORT, 'falha simulada'); END;");
  const failed = await call('front/update', { ...BASE, id: front.id, expectedRevision: 0, reason: 'teste de falha', managerName: 'NOVO NOME', activities: [{ name: 'Topografia' }] });
  assert.ok(failed.status >= 500);
  const row = raw.prepare('SELECT manager_name,revision FROM radar_fronts WHERE id=?').get(front.id);
  assert.equal(row.manager_name, 'Gerente Inicial'); assert.equal(Number(row.revision), 0);
  assert.deepEqual(names(raw, front.id), ['Concretagem', 'Drenagem']);
  assert.equal(count(raw, 'radar_front_events', 'front_id=?', front.id), 1);
});

test('A03: duas edições com a mesma revisão: uma vence (200), a outra recebe 409 e nada se mistura', async () => {
  const { call, raw, arm } = await setup();
  const { body: { front } } = await call('front/create', BASE);
  arm(2); // as duas requisições leem a revisão 0 antes de qualquer gravação (a corrida real do Worker)
  const edit = (who, act) => call('front/update', { ...BASE, id: front.id, expectedRevision: 0, reason: `edição ${who}`, managerName: `ENCARREGADO ${who}`, activities: [{ name: act }] });
  const [a, b] = await Promise.all([edit('A', 'Topografia'), edit('B', 'Manutenção')]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const winner = a.status === 200 ? { who: 'A', act: 'Topografia' } : { who: 'B', act: 'Manutenção' };
  const row = raw.prepare('SELECT manager_name,revision FROM radar_fronts WHERE id=?').get(front.id);
  assert.equal(row.manager_name, `ENCARREGADO ${winner.who}`); assert.equal(Number(row.revision), 1);
  assert.deepEqual(names(raw, front.id), [winner.act], 'atividades devem ser as da edição vencedora');
  assert.equal(count(raw, 'radar_front_events', 'front_id=?', front.id), 2, 'criação + somente a edição vencedora');
});

test('A03: edição com revisão antiga é recusada sem tocar nos dados', async () => {
  const { call, raw } = await setup();
  const { body: { front } } = await call('front/create', BASE);
  const first = await call('front/update', { ...BASE, id: front.id, expectedRevision: 0, reason: 'primeira edição', activities: [{ name: 'Topografia' }] });
  assert.equal(first.status, 200);
  const stale = await call('front/update', { ...BASE, id: front.id, expectedRevision: 0, reason: 'edição atrasada', activities: [{ name: 'Outra' }] });
  assert.equal(stale.status, 409);
  assert.deepEqual(names(raw, front.id), ['Topografia']);
});

test('A08: data sem fuso é horário de Brasília (-03:00), não UTC', async () => {
  const { call, raw } = await setup();
  const res = await call('front/create', { ...BASE, start: '2026-12-15T00:30', end: '2026-12-15T02:30' });
  assert.equal(res.status, 200);
  const row = raw.prepare('SELECT planned_start,planned_end FROM radar_fronts WHERE id=?').get(res.body.front.id);
  assert.equal(row.planned_start, '2026-12-15T03:30:00.000Z'); assert.equal(row.planned_end, '2026-12-15T05:30:00.000Z');
  const withZone = await call('front/create', { ...BASE, managerName: 'Gerente Com Fuso', start: '2026-12-15T00:30:00-03:00', end: '2026-12-15T02:30:00-03:00' });
  assert.equal(raw.prepare('SELECT planned_start FROM radar_fronts WHERE id=?').get(withZone.body.front.id).planned_start, '2026-12-15T03:30:00.000Z');
});

test('A10: KM em branco é recusado; frente pontual (KM inicial = final) e KM 0 explícito continuam válidos', async () => {
  const { normalizeSegments } = radarTestables;
  for (const bad of [[{ kmStart: null, kmEnd: null }], [{ kmStart: '', kmEnd: '' }], [{}]]) assert.match(normalizeSegments(bad).error, /Revise os trechos/);
  assert.deepEqual(normalizeSegments([{ kmStart: 0, kmEnd: 1000 }]).items, [{ kmStart: 0, kmEnd: 1000 }]);
  assert.deepEqual(normalizeSegments([{ kmStart: 84000, kmEnd: 84000 }]).items, [{ kmStart: 84000, kmEnd: 84000 }], 'atividade pontual (ex.: AMV KM 84) é uso normal');
  const { call, raw } = await setup();
  const res = await call('front/create', { ...BASE, segments: [{ kmStart: null, kmEnd: null }] });
  assert.equal(res.status, 400); assert.equal(count(raw, 'radar_fronts'), 0);
});

test('A13: reenvio do mesmo cadastro em seguida devolve a frente já criada, sem duplicar', async () => {
  const { call, raw } = await setup();
  const first = await call('front/create', BASE), again = await call('front/create', BASE);
  assert.equal(first.status, 200); assert.equal(again.status, 200);
  assert.equal(again.body.duplicate, true); assert.equal(again.body.front.id, first.body.front.id); assert.equal(again.body.front.permanentCode, 'RAD-00001');
  assert.equal(count(raw, 'radar_fronts'), 1);
  const different = await call('front/create', { ...BASE, activities: [{ name: 'Outra atividade' }] });
  assert.equal(different.body.front.permanentCode, 'RAD-00002', 'cadastro diferente não é duplicata');
});
