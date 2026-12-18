import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const rootDir = path.resolve(import.meta.dirname, '..');

async function loadBundledModule(entryRelPath, define = {}) {
  const cacheRoot = path.join(rootDir, 'node_modules', '.cache', 'pg-fe-test');
  fs.mkdirSync(cacheRoot, { recursive: true });
  const outDir = fs.mkdtempSync(path.join(cacheRoot, 'run-'));
  const outfile = path.join(outDir, 'bundle.mjs');
  await build({
    entryPoints: [path.join(rootDir, entryRelPath)],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    packages: 'external',
    define,
  });
  return import(pathToFileURL(outfile).href);
}

test('api client manages stored bearer token and sends auth + scan + override requests', async () => {
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };

  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: 42, status: 'RECEIVED' }),
    };
  };

  const { api, getStoredApiToken, setStoredApiToken } = await loadBundledModule(
    'src/services/api.ts',
    { 'import.meta.env.VITE_API_BASE_URL': '"/api"' },
  );

  assert.equal(getStoredApiToken(), '');
  setStoredApiToken('  my-secret-token  ');
  assert.equal(getStoredApiToken(), 'my-secret-token');

  await api.scanRepository(7, false);
  assert.equal(calls[0].url, '/api/repositories/7/scan?run_sync=false');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer my-secret-token');

  await api.submitApproval(42, {
    decision: 'approve',
    reviewer: 'alice',
    confirmed: true,
    auto_create_pr: true,
    override_failed_checks: true,
  });
  assert.equal(calls[1].url, '/api/failures/42/approval');
  const parsedBody = JSON.parse(calls[1].options.body);
  assert.equal(parsedBody.override_failed_checks, true);
  assert.equal(parsedBody.auto_create_pr, true);

  setStoredApiToken('');
  assert.equal(getStoredApiToken(), '');
});

test('StatusBadge renders human-readable labels for job lifecycle states', async () => {
  const { StatusBadge } = await loadBundledModule('src/components/StatusBadge.tsx');

  const awaitingHtml = renderToStaticMarkup(
    React.createElement(StatusBadge, { status: 'AWAITING_APPROVAL' }),
  );
  assert.match(awaitingHtml, /Awaiting approval/);

  const prHtml = renderToStaticMarkup(
    React.createElement(StatusBadge, { status: 'PR_CREATED' }),
  );
  assert.match(prHtml, /PR created/);

  const failedHtml = renderToStaticMarkup(
    React.createElement(StatusBadge, { status: 'FAILED' }),
  );
  assert.match(failedHtml, /Failed/);
});
