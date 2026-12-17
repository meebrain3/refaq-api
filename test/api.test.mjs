import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import worker from '../src/index.js';
import { SITE_CONTENT_DEFAULTS } from '../src/site-content-defaults.js';
import { splitSqlStatements } from '../scripts/sql-utils.mjs';

globalThis.crypto ||= webcrypto;

function tokenEncode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}
async function adminToken() {
  const header = tokenEncode({ alg: 'HS256', typ: 'JWT' });
  const payload = tokenEncode({ sub: 'admin-sub', exp: Math.floor(Date.now() / 1000) + 600 });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('test-secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`))).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

function fakeEnv(stageResults = []) {
  const site = new Map();
  const stageRows = new Map([['0-2', { id: '0-2', title: 'من الولادة إلى سنتين', sort: 1, cases: 5787, category_count: 1 }]]);
  const categoryRows = new Map([[1, { id: 1, stage_id: '0-2', name: 'النوم', rank: 1, cases: 5, pct: 50, card_normal: 'نص', card_say: '[]', card_avoid: '[]', media_id: null, updated_at: null }]]);
  const assistant = new Map([['0-2|النوم', { key: '0-2|النوم', stage_id: '0-2', category: 'النوم', body: JSON.stringify({ category: 'النوم', lessons: [{ title: 'original' }] }), updated_at: null }]]);
  const admins = new Set(['admin-sub']);
  const stageDb = {
    prepare() {
      const query = {
        bind() { return query; },
        async all() { return { results: stageResults }; },
        async first() { return { name: 'متخصص تجريبي', url: 'https://example.test', contact: null, specialties: 'التربية' }; },
      };
      return query;
    },
  };

  const db = {
    prepare(sql) {
      let params = [];
      const normalized = sql.replace(/\s+/g, ' ').trim();
      const query = {
        bind(...values) { params = values; return query; },
        async first() {
          if (/SELECT sub FROM admins/.test(normalized)) return admins.has(params[0]) ? { sub: params[0] } : null;
          if (/SELECT content FROM site_content WHERE key = \?/.test(normalized)) return site.has(params[0]) ? { content: site.get(params[0]) } : null;
          if (/SELECT id FROM categories WHERE stage_id = \? AND name = \?/.test(normalized)) {
            const row = [...categoryRows.values()].find((item) => item.stage_id === params[0] && item.name === params[1]);
            return row ? { id: row.id } : null;
          }
          if (/SELECT id, title, sort, cases, category_count FROM stages WHERE id = \?/.test(normalized)) return stageRows.get(params[0]) || null;
          if (/SELECT id, stage_id, name FROM categories WHERE id = \?/.test(normalized)) {
            const row = categoryRows.get(Number(params[0]));
            return row ? { id: row.id, stage_id: row.stage_id, name: row.name } : null;
          }
          if (/FROM categories c LEFT JOIN media/.test(normalized)) {
            const row = categoryRows.get(Number(params[0]));
            return row ? { ...row, media_url: null, media_type: null, media_row_id: null } : null;
          }
          if (/SELECT key, stage_id, category, body FROM assistant_content WHERE key = \?/.test(normalized)) return assistant.get(params[0]) || null;
          if (/SELECT body FROM assistant_content WHERE key = \?/.test(normalized)) {
            const row = assistant.get(params[0]);
            return row ? { body: row.body } : null;
          }
          if (/SELECT key, stage_id, category, body FROM assistant_content WHERE stage_id = \? AND category = \?/.test(normalized)) {
            return [...assistant.values()].find((r) => r.stage_id === params[0] && r.category === params[1]) || null;
          }
          return null;
        },
        async all() {
          if (/SELECT key, content FROM site_content/.test(normalized)) return { results: [...site].map(([key, content]) => ({ key, content })) };
          return { results: [] };
        },
        async run() {
          if (/INSERT INTO site_content/.test(normalized)) {
            const [key, content] = params;
            site.set(key, content);
          } else if (/UPDATE stages SET/.test(normalized)) {
            const id = params.at(-1);
            const row = stageRows.get(id);
            const columns = [...normalized.matchAll(/([a-z_]+) = \?/g)].map((m) => m[1]);
            columns.forEach((column, i) => { row[column] = params[i]; });
          } else if (/UPDATE categories SET/.test(normalized)) {
            const id = Number(params.at(-1));
            const row = categoryRows.get(id);
            const columns = [...normalized.matchAll(/([a-z_]+) = \?/g)].map((m) => m[1]);
            columns.forEach((column, i) => { row[column] = params[i]; });
          } else if (/INSERT INTO assistant_content/.test(normalized)) {
            const [key, stage_id, category, body, updated_at] = params;
            const conflictNoop = /DO NOTHING/.test(normalized);
            if (!conflictNoop || !assistant.has(key)) assistant.set(key, { key, stage_id, category, body, updated_at });
          } else if (/UPDATE stages SET category_count/.test(normalized)) {
            // Not needed for the contract assertions below.
          }
          return { success: true };
        },
      };
      return query;
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  };
  return { DB: db, DB_STAGE_0_2: stageDb, SESSION_SECRET: 'test-secret', APP_ORIGINS: 'https://admin.example.test' };
}

async function request(path, { method = 'GET', body, token, origin } = {}, env = fakeEnv()) {
  const headers = new Headers();
  if (body !== undefined) headers.set('content-type', 'application/json');
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (origin) headers.set('origin', origin);
  const req = new Request(`https://api.example.test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await worker.fetch(req, env);
  const data = await res.json();
  return { res, data };
}

test('public site-content returns fixed default with {key, content}', async () => {
  const { res, data } = await request('/api/site-content/stage-0-2');
  assert.equal(res.status, 200);
  assert.deepEqual(data, { key: 'stage-0-2', content: SITE_CONTENT_DEFAULTS['stage-0-2'] });
});

test('CMS defaults include every page-editor key expected by the UI', () => {
  for (const key of ['home', 'signin', 'assistant', 'specialist', 'videos', 'privacy', 'favorites', 'routine']) {
    assert.ok(SITE_CONTENT_DEFAULTS[key], `missing CMS default: ${key}`);
  }
});

test('admin site-content requires a valid admin session and saves JSON', async () => {
  const env = fakeEnv();
  const denied = await request('/api/admin/site-content', {}, env);
  assert.equal(denied.res.status, 401);
  const token = await adminToken();
  const content = { stage_id: '0-2', categories: [{ name: 'updated', rank: 1 }] };
  const saved = await request('/api/admin/site-content/stage-0-2', { method: 'PATCH', token, origin: 'https://admin.example.test', body: { content } }, env);
  assert.equal(saved.res.status, 200);
  assert.equal(saved.res.headers.get('access-control-allow-origin'), 'https://admin.example.test');
  assert.deepEqual(saved.data, { key: 'stage-0-2', content });
  const read = await request('/api/site-content/stage-0-2', {}, env);
  assert.deepEqual(read.data.content, content);
  const all = await request('/api/admin/site-content', { token }, env);
  assert.equal(all.res.status, 200);
  assert.deepEqual(all.data.content['stage-0-2'], content);
});

test('site-content allowlist and per-key structure are enforced', async () => {
  const env = fakeEnv();
  const token = await adminToken();
  const unknown = await request('/api/admin/site-content/anything', { method: 'PATCH', token, body: { content: {} } }, env);
  assert.equal(unknown.res.status, 404);
  const malformed = await request('/api/admin/site-content/stage-0-2', { method: 'PATCH', token, body: { content: { stage_id: '3-5', categories: [] } } }, env);
  assert.equal(malformed.res.status, 400);
  const tooLarge = await request('/api/admin/site-content/stage-0-2', { method: 'PATCH', token, body: { content: { stage_id: '0-2', categories: [], data: 'x'.repeat(270000) } } }, env);
  assert.equal(tooLarge.res.status, 413);
});

test('stage PATCH only changes validated editable fields and returns the unchanged ID', async () => {
  const env = fakeEnv();
  const token = await adminToken();
  const updated = await request('/api/admin/stages/0-2', { method: 'PATCH', token, body: { title: 'عنوان جديد', sort: 4, cases: 10 } }, env);
  assert.equal(updated.res.status, 200);
  assert.deepEqual(updated.data.stage, { id: '0-2', title: 'عنوان جديد', sort: 4, cases: 10, category_count: 1 });
  const rejected = await request('/api/admin/stages/0-2', { method: 'PATCH', token, body: { sort: -1 } }, env);
  assert.equal(rejected.res.status, 400);
  const identityEdit = await request('/api/admin/stages/0-2', { method: 'PATCH', token, body: { id: '3-5', title: 'wrong stage' } }, env);
  assert.equal(identityEdit.res.status, 400);
});

test('admin category returns and preserves assistantContent on rename', async () => {
  const env = fakeEnv();
  const token = await adminToken();
  const fetched = await request('/api/admin/categories/1', { token }, env);
  assert.deepEqual(fetched.data.category.assistantContent, { category: 'النوم', lessons: [{ title: 'original' }] });
  const renamed = await request('/api/admin/categories/1', { method: 'PATCH', token, body: { name: 'نوم الطفل' } }, env);
  assert.equal(renamed.res.status, 200);
  assert.deepEqual(renamed.data.category.assistantContent, { category: 'نوم الطفل', lessons: [{ title: 'original' }] });
  const old = await request('/api/assistant/content?stage=0-2&category=%D8%A7%D9%84%D9%86%D9%88%D9%85', {}, env);
  assert.equal(old.res.status, 200);
});

test('invalid assistantContent rejects the entire category patch before any write', async () => {
  const env = fakeEnv();
  const token = await adminToken();
  const rejected = await request('/api/admin/categories/1', {
    method: 'PATCH', token,
    body: { rank: 9, assistantContent: null },
  }, env);
  assert.equal(rejected.res.status, 400);
  const unchanged = await request('/api/admin/categories/1', { token }, env);
  assert.equal(unchanged.data.category.rank, 1);
  assert.deepEqual(unchanged.data.category.assistantContent, { category: 'النوم', lessons: [{ title: 'original' }] });
});

test('category assistant content is served separately without changing public category shape', async () => {
  const category = await request('/api/categories/1');
  assert.equal(category.res.status, 200);
  assert.equal(Object.hasOwn(category.data, 'assistantContent'), false);
  const content = await request('/api/categories/1/assistant-content');
  assert.equal(content.res.status, 200);
  assert.deepEqual(content.data.assistantContent, { category: 'النوم', lessons: [{ title: 'original' }] });
});

test('stage chat requires login and intercepts medical/crisis topics before any model call', async () => {
  const env = fakeEnv();
  const unauthorized = await request('/api/chat', { method: 'POST', body: { stage: '0-2', category: 'النوم', question: 'ابني عنده حرارة' } }, env);
  assert.equal(unauthorized.res.status, 401);
  const token = await adminToken();
  const medical = await request('/api/chat', { method: 'POST', token, body: { stage: '0-2', category: 'النوم', question: 'ابني عنده حرارة' } }, env);
  assert.equal(medical.res.status, 200);
  assert.equal(medical.data.kind, 'doctor');
  const crisis = await request('/api/chat', { method: 'POST', token, body: { stage: '0-2', category: 'النوم', question: 'أنا أفكر في الانتحار' } }, env);
  assert.equal(crisis.res.status, 200);
  assert.equal(crisis.data.kind, 'crisis');
});

test('stage chat returns bounded no-content response and specialist without calling a model', async () => {
  const env = fakeEnv();
  const token = await adminToken();
  const response = await request('/api/chat', { method: 'POST', token, body: { stage: '0-2', category: 'النوم', question: 'مشكلة غير موجودة في المكتبة' } }, env);
  assert.equal(response.res.status, 200);
  assert.equal(response.data.kind, 'no_content');
  assert.equal(response.data.specialist.name, 'متخصص تجريبي');
});

test('stage scenario generation requires a session and uses only stage-scoped evidence', async () => {
  const unauthorized = await request('/api/chat/scenario', { method: 'POST', body: { stage: '0-2', category: 'النوم' } });
  assert.equal(unauthorized.res.status, 401);
  const token = await adminToken();
  const noContent = await request('/api/chat/scenario', { method: 'POST', token, body: { stage: '0-2', category: 'النوم' } });
  assert.equal(noContent.res.status, 200);
  assert.equal(noContent.data.kind, 'no_content');
  const crisis = await request('/api/chat/scenario', { method: 'POST', token, body: { stage: '0-2', category: 'النوم', question: 'أنا أفكر في الانتحار' } });
  assert.equal(crisis.res.status, 200);
  assert.equal(crisis.data.kind, 'crisis');
});

test('stage scenario generation validates model JSON and returns a bounded Arabic choice question', async () => {
  const token = await adminToken();
  const env = fakeEnv([{ title: 'مرجع النوم', url: 'https://source.example.test/sleep', excerpt: 'تنظيم مواعيد النوم يدعم الصحة.' }]);
  env.AI = { async run() { return { response: JSON.stringify({ 'العنوان': 'موعد النوم', 'الموقف': 'يسهر الطفل بسبب الهاتف.', 'الاختيارات': ['أعاقبه', 'نتفق على روتين', 'أعطيه دواءً'], 'الإجابة': 1, 'الشرح': 'الروتين الهادئ مناسب.' }) }; } };
  const response = await request('/api/chat/scenario', { method: 'POST', token, body: { stage: '0-2', category: 'النوم', question: 'مواعيد النوم' } }, env);
  assert.equal(response.res.status, 200);
  assert.equal(response.data.kind, 'scenario');
  assert.equal(response.data.scenario.correct, 1);
  assert.equal(response.data.scenario.options.length, 3);
  assert.deepEqual(response.data.sources, [{ title: 'مرجع النوم', url: 'https://source.example.test/sleep' }]);
});

 test('SQL splitting preserves semicolons inside quoted JSON and migration ordering is numbered', () => {
  const statements = splitSqlStatements(`-- heading\nINSERT INTO x VALUES ('{"text":"a;b"}'); SELECT "x;y";`);
  assert.equal(statements.length, 2);
  assert.match(statements[0], /a;b/);
  const seed = readFileSync(new URL('../dist/seed.sql', import.meta.url), 'utf8');
  const assistantSeed = readFileSync(new URL('../dist/assistant-seed.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(seed, /DELETE FROM (?:stages|categories)/i);
  assert.doesNotMatch(seed, /INSERT OR REPLACE/i);
  assert.doesNotMatch(assistantSeed, /INSERT OR REPLACE/i);
  assert.match(seed, /ON CONFLICT\(stage_id, name\) DO NOTHING/);
});
