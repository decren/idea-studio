import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from '../server.mjs';

const token = 'admin-fixture-only-at-least-32-characters';
const first = 'https://gateway-one.example/v1';
const second = 'https://gateway-two.example/v1';
const choice = { baseUrl: first, model: 'model-one', contextBudget: 128_000, outputBudget: 12_000, apiKey: 'fixture-model-key' };
const html = '<!doctype html><html><body><button>Start</button></body></html>';

async function serve(t, options) {
  const server = createAppServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  return (path, { method = 'GET', body, auth = true, headers = {} } = {}) => fetch(url + path, {
    method, headers: { ...(auth && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }), ...headers },
    ...(body && { body: JSON.stringify(body) }),
  });
}

test('admin protects keys, validates gateways, probes before saving and applies settings across restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atoms-admin-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'settings.json');
  const calls = [];
  async function fetchModel(url, request) {
    const body = JSON.parse(request.body);
    calls.push({ url, auth: request.headers.Authorization, model: body.model, redirect: request.redirect });
    if (body.model === 'errors') throw new Error('中文原始响应 fixture-secret');
    return Response.json({ choices: [{ message: { content: body.messages[0].role === 'user' ? 'OK' : html } }] });
  }
  const options = {
    provider: 'openai', baseUrl: first, apiKey: 'environment-key', model: 'default',
    contextBudget: 64_000, outputBudget: 6_000, fetchModel,
    admin: { token, path, allowlist: [second], fetchModel },
    limit: async () => 'allowed',
  };
  const call = await serve(t, options);
  assert.equal((await call('/api/admin/model', { auth: false })).status, 401);
  assert.equal((await call('/api/admin/model', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 401);
  assert.equal((await call('/api/admin/model/test', { method: 'POST', body: { ...choice, baseUrl: 'https://unapproved.example/v1' } })).status, 400);
  assert.equal(calls.length, 0);
  const probe = await call('/api/admin/model/test', { method: 'POST', body: { ...choice, baseUrl: second, apiKey: '' } });
  assert.equal(probe.status, 200);
  assert.equal(calls.at(-1).auth, undefined);
  assert.equal(calls.at(-1).redirect, 'error');
  const failed = await call('/api/admin/model/test', { method: 'POST', body: { ...choice, model: 'errors' } });
  assert.equal(failed.status, 502);
  assert.doesNotMatch(await failed.text(), /fixture-secret/);
  assert.equal((await (await call('/api/admin/model')).json()).model, 'default');
  const saved = await (await call('/api/admin/model', { method: 'PUT', body: choice })).json();
  assert.equal(saved.keyConfigured, true);
  assert.equal(saved.apiKey, undefined);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  const restarted = await serve(t, options);
  assert.equal((await (await restarted('/api/admin/model')).json()).model, 'model-one');
  const generated = await restarted('/api/generate', { method: 'POST', auth: false, body: { stage: 'build', idea: 'Create an app' } });
  assert.equal(generated.status, 200);
  assert.equal(calls.at(-1).auth, 'Bearer fixture-model-key');
  assert.equal(calls.at(-1).model, 'model-one');
});
