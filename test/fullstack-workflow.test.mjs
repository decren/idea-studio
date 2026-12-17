import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFullstackWorkflow } from '../fullstack.mjs';
import { createAppServer } from '../server.mjs';

const html = '<!doctype html><html><head></head><body><button>保存</button></body></html>';
const plan = { name: '申请台', features: ['创建与查看申请'], checks: ['保存后能读回申请'] };

test('coordinates immutable candidates, limits repair, and publishes only the verified version', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atoms-fullstack-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const calls = [];
  const deployments = [];
  const dependencies = {
    directory,
    plan: async () => { calls.push('plan'); return plan; },
    build: async ({ feedback }) => { calls.push(feedback ? 'repair' : 'build'); return { html, collection: 'requests' }; },
    verify: async ({ candidate, spec }) => {
      calls.push('verify');
      assert.deepEqual(spec, plan);
      return { status: candidate.number === 1 ? 'failed' : 'passed', evidence: ['browser interaction'] };
    },
    publish: async ({ candidate }) => {
      deployments.push(candidate.id);
      return { url: 'https://deployment.example/app' };
    },
  };
  const workflow = createFullstackWorkflow(dependencies);
  const started = await workflow.start('owners-test', '做一个申请台');
  await assert.rejects(workflow.publish('owners-test', started.id, 'wrong-version'), { code: 'not_verified' });
  await workflow.wait(started.id);
  const job = await workflow.get('owners-test', started.id);
  assert.equal(job.status, 'ready');
  assert.equal(job.candidate.number, 2);
  assert.deepEqual(calls, ['plan', 'build', 'verify', 'repair', 'verify']);
  assert.equal(await workflow.get('other-owner', started.id), null);
  await assert.rejects(workflow.publish('owners-test', started.id, 'wrong-version'), { code: 'not_verified' });
  const restored = createFullstackWorkflow(dependencies);
  const [published, retry] = await Promise.all([
    restored.publish('owners-test', started.id, job.candidate.id),
    restored.publish('owners-test', started.id, job.candidate.id),
  ]);
  assert.equal(published.publication.url, 'https://deployment.example/app');
  assert.deepEqual(retry.publication, published.publication);
  assert.deepEqual(deployments, [job.candidate.id]);
});

test('blocked verification keeps evidence and cannot trigger deployment', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atoms-fullstack-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workflow = createFullstackWorkflow({
    directory,
    plan: async () => plan,
    build: async () => ({ html, collection: 'requests' }),
    verify: async () => ({ status: 'blocked', evidence: ['测试环境不可用'] }),
  });
  const started = await workflow.start('owners-test', '做一个申请台');
  await workflow.wait(started.id);
  const job = await workflow.get('owners-test', started.id);
  assert.equal(job.status, 'blocked');
  assert.deepEqual(job.verification.evidence, ['测试环境不可用']);
  await assert.rejects(workflow.publish('owners-test', started.id, job.candidate.id), { code: 'not_verified' });
});

test('platform API isolates job and records, and survives a fresh server instance', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'atoms-platform-http-'));
  const options = { fullstackDirectory: directory, limit: async () => 'allowed',
    runModel: async stage => stage === 'plan' ? JSON.stringify(plan) : html,
    verifyFullstack: async () => ({ status: 'passed', evidence: ['fixture check'] }),
  };
  const servers = [];
  t.after(async () => {
    await Promise.all(servers.map(server => server.listening ? new Promise(resolve => server.close(resolve)) : undefined));
    await rm(directory, { recursive: true, force: true });
  });
  async function listen() {
    const server = createAppServer(options);
    servers.push(server);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return 'http://127.0.0.1:' + server.address().port;
  }
  const first = await listen();
  const json = { 'Content-Type': 'application/json' };
  const started = await fetch(first + '/api/platform/jobs', { method: 'POST', headers: json,
    body: JSON.stringify({ idea: '创建申请台' }) });
  assert.equal(started.status, 202);
  const cookie = started.headers.get('set-cookie').split(';')[0];
  const { id } = await started.json();
  const route = '/api/platform/jobs/' + id;
  assert.equal((await fetch(first + route)).status, 404);
  let job;
  for (let tries = 0; tries < 40; tries++) {
    job = await (await fetch(first + route, { headers: { cookie } })).json();
    if (job.status === 'ready') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(job.status, 'ready');
  const writes = await Promise.all(Array.from({ length: 2 }, () => fetch(first + route + '/records', {
    method: 'POST', headers: { ...json, cookie }, body: JSON.stringify({ key: 'same-submit', data: { value: '示例记录' } }),
  }).then(response => response.json())));
  assert.equal(writes[0].id, writes[1].id);
  assert.equal((await fetch(first + route + '/records')).status, 404);
  const second = await listen();
  const saved = await (await fetch(second + route + '/records', { headers: { cookie } })).json();
  assert.deepEqual(saved.map(record => record.data.value), ['示例记录']);
  const publish = await fetch(second + route + '/publish', { method: 'POST', headers: { ...json, cookie },
    body: JSON.stringify({ candidateId: job.candidate.id }) });
  assert.equal((await publish.json()).code, 'deployment_unavailable');
});
