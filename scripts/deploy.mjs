#!/usr/bin/env node
/**
 * Deploys refaq-api to Cloudflare with the REST API (no wrangler needed).
 * This script performs remote writes when run; local task validation must not invoke it.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitSqlStatements } from './sql-utils.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CF = 'https://api.cloudflare.com/client/v4';
const env = process.env;
const need = [
  'CF_API_TOKEN', 'CF_ACCOUNT_ID', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET',
  'NEON_DATABASE_URL', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET',
  'APP_ORIGINS', 'SIGNIN_REDIRECT', 'GROQ_API_KEY',
];
for (const key of need) if (!env[key]) { console.error(`missing env ${key}`); process.exit(1); }

const workerName = env.WORKER_NAME || 'refaq-api';
const dbName = env.D1_NAME || 'refaq-content';
const headers = { authorization: `Bearer ${env.CF_API_TOKEN}` };

async function cf(path, init = {}) {
  const res = await fetch(`${CF}${path}`, { ...init, headers: { ...headers, ...(init.headers || {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) {
    throw new Error(`${init.method || 'GET'} ${path} failed: ${JSON.stringify(body.errors || body).slice(0, 400)}`);
  }
  return body.result;
}

async function ensureDatabase() {
  const list = await cf(`/accounts/${env.CF_ACCOUNT_ID}/d1/database`);
  const found = (list || []).find((d) => d.name === dbName);
  if (found) return found.uuid;
  const created = await cf(`/accounts/${env.CF_ACCOUNT_ID}/d1/database`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: dbName }),
  });
  return created.uuid;
}

const queryPath = (dbId) => `/accounts/${env.CF_ACCOUNT_ID}/d1/database/${dbId}/query`;
async function runStatement(dbId, sql) {
  return cf(queryPath(dbId), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sql }),
  });
}
function firstResult(result) {
  return Array.isArray(result) ? result[0] : result;
}

async function runSql(dbId, sql) {
  const statements = splitSqlStatements(sql);
  for (const statement of statements) await runStatement(dbId, statement);
  return statements.length;
}

async function applyMigrations(dbId) {
  await runStatement(dbId, `CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
  const appliedResult = firstResult(await runStatement(dbId, 'SELECT name FROM schema_migrations'));
  const applied = new Set((appliedResult?.results || []).map((row) => row.name));
  const files = readdirSync(join(root, 'schema'))
    .filter((name) => /^\d{4}_[a-z0-9_-]+\.sql$/i.test(name))
    .sort();
  let count = 0;
  for (const name of files) {
    if (applied.has(name)) continue;
    const sql = readFileSync(join(root, 'schema', name), 'utf8');
    const statementCount = await runSql(dbId, sql);
    await runStatement(dbId, `INSERT INTO schema_migrations (name, applied_at) VALUES ('${name}', '${new Date().toISOString()}') ON CONFLICT(name) DO NOTHING`);
    console.log(`migration ${name}: ${statementCount} statements applied`);
    count += statementCount;
  }
  return count;
}

async function uploadWorker(dbId) {
  const script = readFileSync(join(root, 'src/index.js'), 'utf8');
  const defaults = readFileSync(join(root, 'src/site-content-defaults.js'), 'utf8');
  const metadata = {
    main_module: 'index.js',
    compatibility_date: '2024-11-01',
    bindings: [
      { type: 'ai', name: 'AI' },
      { type: 'd1', name: 'DB', id: dbId },
      { type: 'd1', name: 'DB_STAGE_0_2', id: 'fa9ae062-7e3c-47e6-b2b9-14581b774836' },
      { type: 'd1', name: 'DB_STAGE_3_5', id: '89da1e19-f37a-4c4e-bf8c-16b0e40d0345' },
      { type: 'd1', name: 'DB_STAGE_6_8', id: '5e82680e-ffa9-4c8f-9b63-02ce84a8ce02' },
      { type: 'd1', name: 'DB_STAGE_9_11', id: '48c77c78-eab8-4255-9d53-9a741b4efcd6' },
      { type: 'd1', name: 'DB_STAGE_12_14', id: '7821c294-185f-4850-82db-e9951812f82f' },
      { type: 'd1', name: 'DB_STAGE_15_18', id: 'd78187f7-895b-4f78-a35e-3cbfc0fce19b' },
    ],
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
  form.append('index.js', new Blob([script], { type: 'application/javascript+module' }), 'index.js');
  form.append('site-content-defaults.js', new Blob([defaults], { type: 'application/javascript+module' }), 'site-content-defaults.js');
  await cf(`/accounts/${env.CF_ACCOUNT_ID}/workers/scripts/${workerName}`, { method: 'PUT', body: form });
}

async function setSecrets() {
  const secretKeys = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET', 'NEON_DATABASE_URL', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'APP_ORIGINS', 'SIGNIN_REDIRECT', 'GROQ_API_KEY'];
  for (const name of secretKeys) {
    if (!env[name]) continue;
    await cf(`/accounts/${env.CF_ACCOUNT_ID}/workers/scripts/${workerName}/secrets`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, text: env[name], type: 'secret_text' }),
    });
  }
  return secretKeys.filter((k) => env[k]).length;
}

const dbId = await ensureDatabase();
console.log(`D1 ${dbName}: ${dbId}`);
const migrationCount = await applyMigrations(dbId);
console.log(`migration statements applied: ${migrationCount}`);
const seedCount = await runSql(dbId, readFileSync(join(root, 'dist/seed.sql'), 'utf8'));
console.log(`site/stage/category seed statements applied: ${seedCount}`);
const assistantSeedCount = await runSql(dbId, readFileSync(join(root, 'dist/assistant-seed.sql'), 'utf8'));
console.log(`assistant seed statements applied: ${assistantSeedCount}`);
await uploadWorker(dbId);
console.log('worker uploaded');
const secrets = await setSecrets();
console.log(`secrets set: ${secrets}`);
const sub = await cf(`/accounts/${env.CF_ACCOUNT_ID}/workers/subdomain`);
console.log(`live at: https://${workerName}.${sub.subdomain}.workers.dev`);
