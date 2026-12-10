#!/usr/bin/env node
/**
 * End-to-end smoke test against a deployed refaq-api.
 * Usage: BASE=https://refaq-api.meebrain3.workers.dev SESSION_SECRET=... node scripts/smoke.mjs
 * The script signs its own session token so it can exercise the Neon + media paths
 * without a browser; the real Google round trip is verified separately.
 */
import { createHmac } from 'node:crypto';

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const SECRET = process.env.SESSION_SECRET;
if (!BASE || !SECRET) { console.error('BASE and SESSION_SECRET are required'); process.exit(1); }

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function session(sub) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ sub, email: 'smoke@test.local', exp: Math.floor(Date.now() / 1000) + 600 }));
  const sig = b64url(createHmac('sha256', SECRET).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${sig}`;
}

const results = [];
function check(name, ok, extra = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' -- ' + extra : ''}`);
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const health = await (await fetch(`${BASE}/health`)).json();
check('GET /health', health.ok === true, health.service);

const stages = await (await fetch(`${BASE}/api/stages`)).json();
check('GET /api/stages reads D1', Array.isArray(stages.stages) && stages.stages.length === 6, `${stages.stages && stages.stages.length} stages, source=${stages.source}`);

const firstStage = stages.stages && stages.stages[0];
const firstCat = firstStage && firstStage.categories && firstStage.categories[0];
check('stage 0-2 has categories', Boolean(firstCat), firstCat ? `${firstCat.name} (id ${firstCat.id})` : '');

const cat = await (await fetch(`${BASE}/api/categories/${firstCat.id}`)).json();
check('GET /api/categories/:id', cat.category && cat.category.id === firstCat.id, `card=${cat.card ? 'present' : 'empty'}`);

const token = session('smoke-test-account');
const auth = { authorization: `Bearer ${token}` };

const me = await (await fetch(`${BASE}/api/me`, { headers: auth })).json();
check('GET /api/me provisions a recognisable Neon schema', /^acct_smoke_/.test((me.account && me.account.neon_schema) || ''), me.account && me.account.neon_schema);

const child = await (await fetch(`${BASE}/api/me/children`, {
  method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'طفل تجريبي', birth_year: 2021, notes: 'smoke test' }),
})).json();
check('POST /api/me/children writes to Neon', Boolean(child.child && child.child.id), child.child && child.child.id);
check('child row carries age and stage', Boolean(child.child && child.child.age_years != null && child.child.stage), child.child && `${child.child.age_years}y, stage ${child.child.stage}`);

const record = await (await fetch(`${BASE}/api/me/records`, {
  method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
  body: JSON.stringify({ child_id: child.child && child.child.id, kind: 'note', body: 'نص تجريبي محفوظ في نيون' }),
})).json();
check('POST /api/me/records writes to Neon', Boolean(record.record && record.record.id), record.record && record.record.id);
check('record row carries type, timestamp and text', Boolean(record.record && record.record.kind && record.record.occurred_at && record.record.body), record.record && `${record.record.kind} @ ${record.record.occurred_at}`);

const records = await (await fetch(`${BASE}/api/me/records?child_id=${child.child && child.child.id}`, { headers: auth })).json();
check('GET /api/me/records reads back from Neon', records.records && records.records.length >= 1, `${records.records && records.records.length} records`);

const context = await (await fetch(`${BASE}/api/me/context`, { headers: auth })).json();
const ctx = context.context && context.context[0];
check('GET /api/me/context returns one AI-ready row per child', Boolean(ctx && Array.isArray(ctx.records) && ctx.records.length >= 1), ctx ? `${ctx.name}, stage ${ctx.stage}, ${ctx.records.length} records` : 'no context');

const form = new FormData();
form.append('file', new Blob([PNG], { type: 'image/png' }), 'smoke.png');
form.append('category_id', String(firstCat.id));
const media = await (await fetch(`${BASE}/api/media`, { method: 'POST', headers: auth, body: form })).json();
check('POST /api/media uploads to Cloudinary', Boolean(media.secureUrl), media.secureUrl);
check('Cloudinary URL stored in D1', Boolean(media.id && media.storedIn === 'D1.media'), `media id ${media.id}`);

const mediaBack = await (await fetch(`${BASE}/api/media/${media.id}`)).json();
check('GET /api/media/:id reads the D1 row', mediaBack.media && mediaBack.media.secure_url === media.secureUrl);

const catAfter = await (await fetch(`${BASE}/api/categories/${firstCat.id}`)).json();
check('category now links the media', Boolean(catAfter.card && catAfter.card.mediaUrl === media.secureUrl), (catAfter.card && catAfter.card.mediaUrl) || 'no card row yet');

const unauthorized = await fetch(`${BASE}/api/me`);
check('rejects requests without a session', unauthorized.status === 401, `status ${unauthorized.status}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
