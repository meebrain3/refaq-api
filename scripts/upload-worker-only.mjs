#!/usr/bin/env node
/**
 * Upload the Worker modules and declared bindings without touching existing secrets.
 * Intended for the GitHub Actions deploy-worker workflow.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const accountId = process.env.CF_ACCOUNT_ID;
const apiToken = process.env.CF_API_TOKEN;
const workerName = 'refaq-api';

if (!/^[a-f0-9]{32}$/i.test(accountId || '')) {
  console.error('CF_ACCOUNT_ID must be a 32-character Cloudflare account ID.');
  process.exit(1);
}
if (!apiToken) {
  console.error('Missing GitHub Actions secret CF_API_TOKEN.');
  process.exit(1);
}

const bindings = [
  { type: 'ai', name: 'AI' },
  { type: 'd1', name: 'DB', id: 'b56f4132-cbd0-4116-b01d-66e57fda37a8' },
  { type: 'd1', name: 'DB_STAGE_0_2', id: 'fa9ae062-7e3c-47e6-b2b9-14581b774836' },
  { type: 'd1', name: 'DB_STAGE_3_5', id: '89da1e19-f37a-4c4e-bf8c-16b0e40d0345' },
  { type: 'd1', name: 'DB_STAGE_6_8', id: '5e82680e-ffa9-4c8f-9b63-02ce84a8ce02' },
  { type: 'd1', name: 'DB_STAGE_9_11', id: '48c77c78-eab8-4255-9d53-9a741b4efcd6' },
  { type: 'd1', name: 'DB_STAGE_12_14', id: '7821c294-185f-4850-82db-e9951812f82f' },
  { type: 'd1', name: 'DB_STAGE_15_18', id: 'd78187f7-895b-4f78-a35e-3cbfc0fce19b' },
];

const metadata = {
  main_module: 'index.js',
  compatibility_date: '2024-11-01',
  bindings,
  // Keep all existing Cloudflare secret bindings; do not include or rotate values here.
  keep_bindings: ['secret_text'],
  annotations: {
    'workers/message': 'Deploy CMS endpoints and protected stage chat; retain current secret bindings.',
  },
};

const form = new FormData();
form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
form.append(
  'index.js',
  new Blob([readFileSync(join(root, 'src/index.js'))], { type: 'application/javascript+module' }),
  'index.js',
);
form.append(
  'site-content-defaults.js',
  new Blob([readFileSync(join(root, 'src/site-content-defaults.js'))], { type: 'application/javascript+module' }),
  'site-content-defaults.js',
);

const response = await fetch(
  `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${workerName}`,
  {
    method: 'PUT',
    headers: { authorization: `Bearer ${apiToken}` },
    body: form,
    signal: AbortSignal.timeout(90_000),
  },
);
const payload = await response.json().catch(() => ({}));
if (!response.ok || payload.success !== true) {
  const errors = Array.isArray(payload.errors)
    ? payload.errors.map(({ code, message }) => ({ code, message }))
    : [];
  console.error(JSON.stringify({ status: response.status, errors }));
  process.exit(1);
}
const result = payload.result || {};
console.log(JSON.stringify({
  success: true,
  worker: workerName,
  versionId: result.id || result.version_id || null,
  modifiedOn: result.modified_on || null,
  retainedSecretBindings: true,
  d1Bindings: bindings.filter((binding) => binding.type === 'd1').length,
}));
