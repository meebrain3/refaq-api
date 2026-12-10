#!/usr/bin/env node
/**
 * Deploys refaq-api to Cloudflare with the REST API (no wrangler needed).
 * Required env: CF_API_TOKEN, CF_ACCOUNT_ID, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
 * SESSION_SECRET, NEON_DATABASE_URL, CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY,
 * CLOUDINARY_API_SECRET, APP_ORIGINS, SIGNIN_REDIRECT
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CF = 'https://api.cloudflare.com/client/v4';
const env = process.env;
const need = ['CF_API_TOKEN', 'CF_ACCOUNT_ID', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET', 'NEON_DATABASE_URL', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'];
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

async function runSql(dbId, sql) {
  const cleaned = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  const statements = cleaned
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const statement of statements) {
    await cf(`/accounts/${env.CF_ACCOUNT_ID}/d1/database/${dbId}/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sql: statement }),
    });
  }
  return statements.length;
}

async function uploadWorker(dbId) {
  const script = readFileSync(join(root, 'src/index.js'), 'utf8');
  const metadata = {
    main_module: 'index.js',
    compatibility_date: '2024-11-01',
    bindings: [{ type: 'd1', name: 'DB', id: dbId }],
  };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
  form.append('index.js', new Blob([script], { type: 'application/javascript+module' }), 'index.js');
  await cf(`/accounts/${env.CF_ACCOUNT_ID}/workers/scripts/${workerName}`, { method: 'PUT', body: form });
}

async function setSecrets() {
  const secretKeys = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SESSION_SECRET', 'NEON_DATABASE_URL', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'APP_ORIGINS', 'SIGNIN_REDIRECT'];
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
const schemaCount = await runSql(dbId, readFileSync(join(root, 'schema/0001_init.sql'), 'utf8'));
console.log(`schema statements applied: ${schemaCount}`);
const seedCount = await runSql(dbId, readFileSync(join(root, 'dist/seed.sql'), 'utf8'));
console.log(`seed statements applied: ${seedCount}`);
await uploadWorker(dbId);
console.log('worker uploaded');
const secrets = await setSecrets();
console.log(`secrets set: ${secrets}`);
const sub = await cf(`/accounts/${env.CF_ACCOUNT_ID}/workers/subdomain`);
console.log(`live at: https://${workerName}.${sub.subdomain}.workers.dev`);
