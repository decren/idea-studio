import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { clientAddress, createAppServer, createStageHandler, extractHtml } from '../server.mjs';
import { createModel, modelProfile } from '../agent.mjs';
import { createLimiter } from '../limits.mjs';

const html = '<!doctype html><html><head><title>预览</title></head><body><button>开始</button></body></html>';
const plan = { name: '活动工具', features: ['录入项目'], checks: ['确认可以录入'] };
const idea = '做一个网页工具';

test('workbench and settings pages use the Idea Studio display name', async (t) => {
  const server = createAppServer({ admin: { token: 'fixture-brand-test-token-with-32-characters' } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const path of ['/', '/platform', '/admin']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200, path);
    const page = await response.text();
    assert.match(page.match(/<title>([^<]+)<\/title>/)?.[1] || '', /Idea Studio/, path);
    assert.doesNotMatch(page, /想法工坊|Ventureframe/, path);
  }
});

test('accepts a complete document and rejects truncated and oversized output', () => {
  assert.equal(extractHtml(`\`\`\`html\n${html}\n\`\`\``), html);
  assert.equal(extractHtml('<!doctype html><html><body>missing end'), null);
  assert.equal(extractHtml(html.replace('开始', '中'.repeat(80_000))), null);
});

test('HTTP endpoint sends the correct stage and returns structured plan and app', async (t) => {
  const seen = [];
  const server = createAppServer({
    provider: 'openai', baseUrl: 'http://test.invalid/v1', model: 'test-model', apiKey: 'fixture-only',
    contextBudget: 128_000, outputBudget: 16_000,
    limit: createLimiter({ requireShared: false }),
    fetchModel: async (url, options) => {
      assert.match(url, /\/chat\/completions$/);
      assert.equal(options.headers.Authorization, 'Bearer fixture-only');
      const { messages } = JSON.parse(options.body);
      seen.push(messages);
      const content = seen.length === 1 ? JSON.stringify(plan) : html;
      return Response.json({ choices: [{ message: { content } }] });
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}/api/generate`;
  const call = (body) => fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const planning = await call({ stage: 'plan', idea });
  assert.equal(planning.status, 200);
  assert.deepEqual(await planning.json(), { plan });
  const built = await call({ stage: 'build', idea, plan });
  assert.equal(built.status, 200);
  assert.deepEqual(await built.json(), { html });
  assert.match(seen[0][1].content, /做一个网页工具/);
  assert.match(seen[1][1].content, /录入项目/);
});

test('cloud budget is explicit and edits send the complete approximately 190 KiB page twice', async () => {
  const options = { provider: 'openai', model: 'cloud-test', contextBudget: 128_000, outputBudget: 16_000 };
  const profile = modelProfile(options);
  assert.equal(profile.output, 16_000);
  assert.equal(modelProfile({ provider: 'ollama' }).output, Number(process.env.OLLAMA_OUTPUT_TOKENS) || 3_800);
  assert.throws(() => modelProfile({ provider: 'openai', model: 'cloud-test', contextBudget: 0, outputBudget: 0 }), /Configure/);
  const original = html.replace('</body>', `<!--${'abc '.repeat(48_000)}LAST--></body>`);
  let previous = original;
  let calls = 0;
  const runModel = createModel({ ...options, baseUrl: 'http://test.invalid/v1', fetchModel: async (_, { body }) => {
    const request = JSON.parse(body);
    assert.equal(request[profile.outputParameter], 16_000);
    assert.ok(request.messages.at(-1).content.endsWith(previous));
    calls += 1;
    previous = previous.replace('LAST', `EDIT-${calls} LAST`);
    return Response.json({ choices: [{ message: { content: previous } }] });
  } });
  const handle = createStageHandler({ profile, runModel, limit: async () => 'allowed' });
  for (let i = 0; i < 2; i++) {
    const result = await handle({ stage: 'edit', idea, html: previous });
    assert.equal(result.status, 200);
    assert.equal(result.body.html, previous);
  }
  assert.equal(calls, 2);
});

test('trusted proxy accepts only one verified client IP and ignores X-Forwarded-For', () => {
  const proxy = { header: 'x-verified-client-ip', peers: ['10.0.0.5'] };
  assert.equal(clientAddress('::ffff:10.0.0.5', { 'x-verified-client-ip': '203.0.113.7' }, proxy), '203.0.113.7');
  assert.equal(clientAddress('10.0.0.6', { 'x-verified-client-ip': '203.0.113.7' }, proxy), '10.0.0.6');
  assert.equal(clientAddress('10.0.0.5', { 'x-verified-client-ip': '203.0.113.7, 192.0.2.9' }, proxy), '10.0.0.5');
  assert.equal(clientAddress('10.0.0.5', { 'x-forwarded-for': '203.0.113.7' }, { ...proxy, header: 'x-forwarded-for' }), '10.0.0.5');
});

test('an edit that exceeds the selected model context never spends quota or truncates the page', async () => {
  let spent = 0;
  const profile = modelProfile({ provider: 'ollama', contextBudget: 4_000, outputBudget: 1_000 });
  const handle = createStageHandler({
    profile,
    limit: async () => { spent++; return 'allowed'; },
    runModel: async () => { throw new Error('unexpected model call'); },
  });
  const result = await handle({ stage: 'edit', idea, html: html.replace('</body>', `<!--${'中'.repeat(3_000)}--></body>`) });
  assert.equal(result.status, 413);
  assert.equal(result.body.code, 'context');
  assert.equal(spent, 0);
});

test('edit includes the current HTML and preserve-data instruction', async () => {
  const handle = createStageHandler({
    limit: async () => 'allowed',
    runModel: async (stage, messages) => {
      assert.equal(stage, 'edit');
      assert.match(messages[0].content, /Preserve.*localStorage keys/);
      assert.ok(messages[1].content.includes(html));
      return html;
    },
  });
  assert.equal((await handle({ stage: 'edit', idea, html })).status, 200);
});

test('rejects blank and oversized input without checking quota or calling the model', async () => {
  let calls = 0;
  const count = async () => { calls += 1; };
  const handle = createStageHandler({ limit: count, runModel: count });
  for (const input of ['   ', '中'.repeat(1_001)]) {
    assert.equal((await handle({ stage: 'build', idea: input })).status, 400);
  }
  assert.equal(calls, 0);
});

test('separates invalid output from provider timeout and accepts errors for repair', async () => {
  const handle = createStageHandler({
    limit: async () => 'allowed',
    runModel: async (stage, messages) => {
      if (stage === 'plan') throw new DOMException('timeout', 'TimeoutError');
      if (stage === 'repair') {
        assert.match(messages[1].content, /Unexpected token/);
        return html;
      }
      return '<html><body>';
    },
  });
  assert.equal((await handle({ stage: 'plan', idea })).body.code, 'timeout');
  const invalid = await handle({ stage: 'build', idea });
  assert.equal(invalid.body.code, 'invalid_output');
  assert.equal((await handle({ stage: 'repair', idea, issue: 'Unexpected token', html: invalid.body.candidate })).status, 200);
});

test('demo modes avoid model calls except for an explicitly requested repair', async () => {
  let calls = 0;
  const handle = createStageHandler({
    allowDemos: true,
    limit: async () => 'allowed',
    runModel: async () => { calls += 1; return html; },
  });
  for (const [demo, status] of [['timeout', 504], ['invalid', 422], ['runtime', 200], ['repair', 200]]) {
    assert.equal((await handle({ stage: 'plan', idea, demo })).status, 200);
    assert.equal((await handle({ stage: 'build', idea, demo })).status, status);
  }
  assert.equal(calls, 0);
  assert.equal((await handle({ stage: 'repair', idea, demo: 'repair', issue: 'runtime error' })).status, 200);
  assert.equal(calls, 1);
});

test('quota rejects before the model, resets by hour, and enforces daily total', async () => {
  let time = 0;
  let calls = 0;
  const handle = createStageHandler({
    limit: createLimiter({ perHour: 1, perDay: 3, requireShared: false, now: () => time }),
    runModel: async () => { calls += 1; return html; },
  });
  const request = { stage: 'build', idea };
  assert.equal((await handle(request, { visitor: 'a' })).status, 200);
  assert.equal((await handle(request, { visitor: 'a' })).body.code, 'hourly');
  assert.equal((await handle(request, { visitor: 'b' })).status, 200);
  time = 60 * 60 * 1_000;
  assert.equal((await handle(request, { visitor: 'a' })).status, 200);
  assert.equal((await handle(request, { visitor: 'c' })).body.code, 'daily');
  assert.equal(calls, 3);
});

test('public mode without a working quota service fails closed', async () => {
  let calls = 0;
  const handle = createStageHandler({
    limit: createLimiter({ requireShared: true, redisUrl: '', redisToken: '' }),
    allowDemos: false,
    runModel: async () => { calls += 1; return html; },
  });
  assert.equal((await handle({ stage: 'plan', idea })).status, 503);
  assert.equal((await handle({ stage: 'build', idea, demo: 'repair' })).status, 403);
  assert.equal(calls, 0);
});

test('public Redis limit uses one atomic command and fails closed on an unexpected result', async () => {
  let result = 1;
  const limiter = createLimiter({
    requireShared: true, redisUrl: 'https://redis.test.invalid', redisToken: 'fixture-token',
    namespace: 'verification', perHour: 60, perDay: 500, now: () => 0,
    fetchRedis: async (url, options) => {
      assert.equal(url, 'https://redis.test.invalid');
      assert.equal(options.headers.Authorization, 'Bearer fixture-token');
      const [command, script, keys, ipKey, dailyKey, hourLimit, dailyLimit] = JSON.parse(options.body);
      assert.equal(command, 'EVAL');
      assert.match(script, /redis\.call\('INCR'/);
      assert.deepEqual([keys, ipKey, dailyKey, hourLimit, dailyLimit],
        [2, '{verification}:h:0:visitor', '{verification}:d:0', 60, 500]);
      return Response.json({ result });
    },
  });
  assert.equal(await limiter('visitor'), 'hourly');
  result = 'unexpected';
  await assert.rejects(limiter('visitor'), /Unexpected rate store response/);
});

test('extra body adds cloud parameters without replacing application fields', async (t) => {
  const previous = process.env.OPENAI_EXTRA_BODY;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_EXTRA_BODY;
    else process.env.OPENAI_EXTRA_BODY = previous;
  });
  const cloud = { provider: 'openai', baseUrl: 'http://test.invalid/v1', model: 'cloud-test', contextBudget: 128_000, outputBudget: 16_000 };
  let body;
  const fetchModel = async (_, request) => {
    body = JSON.parse(request.body);
    return Response.json({ choices: [{ message: { content: html } }], message: { content: html } });
  };
  const messages = [{ role: 'user', content: 'x' }];
  const signal = new AbortController().signal;

  process.env.OPENAI_EXTRA_BODY = '{"enable_thinking":false,"model":"other","messages":[],"stream":true,"max_completion_tokens":1}';
  await createModel({ ...cloud, fetchModel })('build', messages, signal);
  assert.deepEqual(body, { enable_thinking: false, model: 'cloud-test', messages, stream: false, max_completion_tokens: 16_000 });

  await createModel({ provider: 'ollama', model: 'local', fetchModel })('build', messages, signal);
  assert.equal('enable_thinking' in body, false);

  for (const invalid of ['{secret-value', '[]', 'null', '"text"']) {
    process.env.OPENAI_EXTRA_BODY = invalid;
    assert.throws(() => modelProfile(cloud), (error) => /OPENAI_EXTRA_BODY/.test(error.message) && !error.message.includes('secret-value'));
  }
});

test('default waits are 20 seconds for planning and 240 seconds for pages', async (t) => {
  const names = ['PLAN_TIMEOUT_MS', 'OPENAI_REQUEST_TIMEOUT_MS'];
  const previous = names.map((name) => process.env[name]);
  names.forEach((name) => delete process.env[name]);
  t.after(() => names.forEach((name, index) => { if (previous[index] !== undefined) process.env[name] = previous[index]; }));
  const waits = [];
  t.mock.method(AbortSignal, 'timeout', (ms) => { waits.push(ms); return new AbortController().signal; });
  const run = createModel({ provider: 'ollama', model: 'local', fetchModel: async () => Response.json({ message: { content: html } }) });
  for (const stage of ['plan', 'build', 'edit', 'repair']) await run(stage, [], new AbortController().signal);
  assert.deepEqual(waits, [20_000, 240_000, 240_000, 240_000]);
});

test('ollama ignores cloud address and key, and logs name the upstream status', async (t) => {
  const settings = { MODEL_PROVIDER: 'ollama', OLLAMA_URL: 'http://ollama.invalid', OPENAI_MODEL: 'local',
    OPENAI_BASE_URL: 'https://cloud.invalid/v1', OPENAI_API_KEY: 'fixture-secret' };
  const previous = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]));
  t.after(() => Object.entries(previous).forEach(([name, value]) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }));
  Object.assign(process.env, settings);
  let seen;
  const run = createModel({ fetchModel: async (url, { headers }) => {
    seen = { url, headers };
    return Response.json({ message: { content: html } });
  } });
  await run('build', [], new AbortController().signal);
  assert.equal(seen.url, 'http://ollama.invalid/api/chat');
  assert.equal('Authorization' in seen.headers, false);

  const logs = [];
  t.mock.method(console, 'log', (...values) => logs.push(values.join(' ')));
  const server = createAppServer({
    limit: async () => 'allowed',
    fetchModel: async () => Response.json({ error: 'fixture-secret' }, { status: 404 }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/generate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stage: 'plan', idea: 'private-idea' }) });
  assert.equal(reply.status, 502);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^\d\d:\d\d:\d\d plan · ollama\/local · 失败 Model HTTP 404 · \d+\.\d 秒$/);
  assert.doesNotMatch(logs.join(), /fixture-secret|private-idea/);
});

test('DeepSeek settings send max_tokens and disable thinking without a JSON schema', async (t) => {
  const settings = { MODEL_PROVIDER: 'openai', OPENAI_BASE_URL: 'https://api.deepseek.com', OPENAI_API_KEY: 'fixture-key',
    OPENAI_MODEL: 'deepseek-flash', OPENAI_CONTEXT_TOKENS: '1000000', OPENAI_OUTPUT_TOKENS: '16000',
    OPENAI_OUTPUT_PARAMETER: 'max_tokens', OPENAI_EXTRA_BODY: '{"thinking":{"type":"disabled"}}', MODEL_JSON_SCHEMA: undefined };
  const previous = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  for (const [name, value] of Object.entries(settings)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  const calls = [];
  const fetchModel = async (url, request) => {
    calls.push({ url, body: JSON.parse(request.body), auth: request.headers.Authorization });
    return Response.json({ choices: [{ message: { content: JSON.stringify(plan) } }] });
  };
  const signal = new AbortController().signal;
  const model = createModel({ fetchModel });
  await model('plan', [{ role: 'user', content: 'x' }], signal);
  await model('build', [{ role: 'user', content: 'x' }], signal);
  for (const call of calls) {
    assert.equal(call.url, 'https://api.deepseek.com/chat/completions');
    assert.equal(call.auth, 'Bearer fixture-key');
    assert.equal(call.body.model, 'deepseek-flash');
    assert.deepEqual(call.body.thinking, { type: 'disabled' });
    assert.equal('max_completion_tokens' in call.body, false);
    assert.equal('response_format' in call.body, false);
  }
  assert.equal(calls[0].body.max_tokens, 350);
  assert.equal(calls[1].body.max_tokens, 16_000);
});

test('access code is checked before quota and the model, and is optional', async (t) => {
  let calls = 0;
  const charged = [];
  const start = async (accessCode) => {
    const server = createAppServer({
      accessCode,
      limit: async (visitor) => { charged.push(visitor); return { ok: true }; },
      runModel: async () => { calls += 1; return JSON.stringify(plan); },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const endpoint = `http://127.0.0.1:${server.address().port}/api/generate`;
    return (headers = {}) => fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ stage: 'plan', idea: '待办清单' }),
    });
  };
  const call = await start('fixture-code-7Q4K');
  for (const headers of [{}, { 'X-Access-Code': 'wrong' }]) {
    const response = await call(headers);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, 'access_code');
  }
  assert.equal(calls, 0);
  assert.equal(charged.length, 0);
  const ok = await call({ 'X-Access-Code': 'fixture-code-7Q4K' });
  assert.equal(ok.status, 200);
  assert.equal(calls, 1);
  const open = await start(undefined);
  assert.equal((await open()).status, 200);
});
