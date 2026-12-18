import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createModel, extractHtml, HTML_LIMIT, modelProfile, modelMessages, parseFiles, parsePlan, validateRequest } from './agent.mjs';
import { isIP } from 'node:net';
import { createLimiter } from './limits.mjs';
import { createModelAdmin, ModelSettingsError } from './model-admin.mjs';
import { createPlatformRoutes } from './platform-routes.mjs';
import { WorkflowError } from './fullstack.mjs';

export { extractHtml } from './agent.mjs';

const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/preview.js': ['preview.js', 'text/javascript; charset=utf-8'],
  '/react-project.js': ['react-project.js', 'text/javascript; charset=utf-8'],
  '/vendor/react.production.min.js': ['vendor/react.production.min.js', 'text/javascript; charset=utf-8'],
  '/vendor/react-dom.production.min.js': ['vendor/react-dom.production.min.js', 'text/javascript; charset=utf-8'],
  '/vendor/babel.min.js': ['vendor/babel.min.js', 'text/javascript; charset=utf-8'],
};

const auditAssets = {
  '/audit': ['../qa/audit.html', 'text/html; charset=utf-8'],
  '/audit.js': ['../qa/audit.js', 'text/javascript; charset=utf-8'],
  '/audit-edit.js': ['../qa/audit-edit.js', 'text/javascript; charset=utf-8'],
};
const adminAssets = {
  '/admin': ['admin.html', 'text/html; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
};

const platformAssets = {
  '/platform': ['platform.html', 'text/html; charset=utf-8'],
  '/platform.js': ['platform.js', 'text/javascript; charset=utf-8'],
  '/platform.css': ['platform.css', 'text/css; charset=utf-8'],
  '/platform-preview.js': ['platform-preview.js', 'text/javascript; charset=utf-8'],
};

const runtimeFixture = '<!doctype html><html><head><title>验证运行错误</title></head><body><button>试用</button><script>throw new Error("Preview test: missing handler");</script></body></html>';
const runtimeFiles = [{ path: 'src/App.jsx', content: "import { useEffect } from 'react';\n\nexport default function App() {\n  useEffect(() => { throw new Error('Preview test: missing handler'); }, []);\n  return <button type=\"button\">试用</button>;\n}\n" }];
const demoModes = ['timeout', 'invalid', 'runtime', 'repair'];
const examplePlan = { name: '应用预览', features: ['运行应用并检查关键操作'], checks: ['确认预览能打开'] };

async function readJson(request) {
  const chunks = [];
  let length = 0;
  const limit = 1_300_000;
  if (Number(request.headers['content-length']) > limit) {
    request.resume();
    return null;
  }
  for await (const piece of request) {
    length += piece.length;
    if (length <= limit) chunks.push(piece);
  }
  if (length > limit) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

function send(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  }).end(JSON.stringify(data));
}

function failure(status, code, error, extra) {
  return { status, body: { code, error, ...extra } };
}

function success(body) {
  return { status: 200, body };
}

const modelLabel = ({ native, model }) => `${native ? 'ollama' : 'openai'}/${model}`;

// The hosted adapter can reuse this handler with its own model and shared limiter.
export function createStageHandler({
  runModel = createModel(),
  limit = createLimiter(),
  profile = modelProfile(),
  allowDemos = process.env.ENABLE_DEMO_MODES !== undefined
    ? process.env.ENABLE_DEMO_MODES === '1' : process.env.PUBLIC_MODE !== '1',
} = {}) {
  return async function handleStage(input, { visitor, signal = new AbortController().signal } = {}) {
    const payload = validateRequest(input);
    if (!payload) return failure(400, 'input', '请提供有效的需求或修改指令，每次最多 1000 字。');
    const { stage, demo } = payload;
    if (demo) {
      if (!allowDemos || !demoModes.includes(demo)) return failure(403, 'demo', '当前环境未开启这个演示模式。');
      if (stage === 'plan') return success({ plan: examplePlan });
      if (demo === 'timeout') return failure(504, 'timeout', '这次生成时间有点长，请重试。');
      if (demo === 'invalid') return failure(422, 'invalid_output', '这次没有生成完整的页面。');
      if (demo === 'runtime' || (demo === 'repair' && stage !== 'repair')) {
        return success(payload.format === 'react' ? { files: runtimeFiles, deleted: [] } : { html: runtimeFixture });
      }
    }

    const messages = modelMessages(payload);
    // Approximate a preflight guard; the provider still enforces its tokenizer limit.
    const inputEstimate = messages.reduce((tokens, { content }) =>
      tokens + Math.ceil(content.replace(/[^\x00-\x7f]/g, '').length / 3) +
      Buffer.byteLength(content.replace(/[\x00-\x7f]/g, '')), 0);
    if (inputEstimate + (stage === 'plan' ? profile.planOutput : profile.output) + 256 > profile.context) {
      return failure(413, 'context', '这个应用太大，暂时无法继续修改。请试着拆分需求。');
    }

    let quota;
    try {
      quota = await limit(visitor || 'unknown');
    } catch (error) {
      console.error('Rate limit check failed:', error.name);
      return failure(503, 'quota_unavailable', '体验服务暂时无法确认可用额度，请稍后重试。');
    }
    if (quota === 'hourly') return failure(429, 'hourly', '这段时间的体验次数已用完，请稍后再试。');
    if (quota === 'daily') return failure(429, 'daily', '今天的体验额度已用完，请明天再试。');

    const started = Date.now();
    // Never log the request or the model output; they may contain private details.
    const finish = (result, reason = result.body.code) => {
      const outcome = result.status === 200 ? '成功' : `失败 ${reason}`;
      console.log(`${new Date().toTimeString().slice(0, 8)} ${stage} · ${modelLabel(profile)} · ${outcome} · ${((Date.now() - started) / 1_000).toFixed(1)} 秒`);
      return result;
    };
    try {
      const output = await runModel(stage, messages, signal);
      if (stage === 'plan') {
        const plan = parsePlan(output);
        return finish(plan ? success({ plan }) : failure(422, 'invalid_plan', '这次未能整理出规划。'));
      }
      if (payload.format === 'react') {
        const result = parseFiles(output);
        const complete = result && (stage !== 'build' || result.files.some((file) => file.path === 'src/App.jsx'));
        if (complete) return finish(success(stage === 'build' ? { files: result.files } : result));
        // Hand the complete files to the repair step so it only has to finish the project.
        return finish(failure(422, 'invalid_output', '这次没有生成完整的工程，缺少 src/App.jsx 或文件不完整。',
          result?.files.length ? { candidate: result.files } : {}));
      }
      const html = extractHtml(output);
      if (html) return finish(success({ html }));
      const candidate = typeof output === 'string' && Buffer.byteLength(output) <= HTML_LIMIT ? output : undefined;
      return finish(failure(422, 'invalid_output', '这次没有生成完整的页面。', { candidate }));
    } catch (error) {
      if (error.code === 'context') return finish(failure(413, 'context', '这个应用太大，暂时无法继续修改。请试着拆分需求。'));
      if (error.name === 'TimeoutError') return finish(failure(504, 'timeout', '这次生成时间有点长，请重试。'));
      const reason = /^Model HTTP \d+$/.test(error.message) ? error.message : error.cause?.code || error.name;
      return finish(failure(502, 'model', '生成服务暂时不可用，请稍后重试。'), reason);
    }
  };
}

function normalizeIp(value) {
  const ip = typeof value === 'string' ? value.trim().replace(/^::ffff:(?=\d+\.)/i, '') : '';
  return isIP(ip) ? ip : '';
}

export function clientAddress(peer, headers, { header, peers = [] } = {}) {
  const socketIp = normalizeIp(peer);
  if (!header || header.toLowerCase() === 'x-forwarded-for' || !peers.map(normalizeIp).includes(socketIp) || !socketIp) {
    return socketIp || 'unknown';
  }
  return normalizeIp(headers[header.toLowerCase()]) || socketIp;
}

// Compare digests so the check takes the same time whatever the guess.
function accessAllowed(expected, given) {
  if (!expected) return true;
  const digest = (value) => createHash('sha256').update(String(value || '')).digest();
  return timingSafeEqual(digest(expected), digest(given));
}

export function createAppServer(options = {}) {
  const accessCode = 'accessCode' in options ? options.accessCode : process.env.ACCESS_CODE;
  const profile = modelProfile(options);
  const limiter = options.limit || createLimiter();
  const admin = createModelAdmin({ ...options.admin, baseline: options });
  const stageHandler = (settings, selectedProfile) => createStageHandler({
    ...options,
    profile: selectedProfile,
    limit: limiter,
    runModel: options.runModel || createModel({ ...options, ...settings, profile: selectedProfile }),
  });
  let handler = stageHandler({}, profile);
  let currentSettings;
  const platformEnabled = process.env.PUBLIC_MODE !== '1' && process.env.ENABLE_FULLSTACK !== '0';
  const platform = platformEnabled ? createPlatformRoutes({
    directory: options.fullstackDirectory || process.env.FULLSTACK_DATA_PATH || '.private/fullstack',
    async invoke(stage, messages) {
      let quota;
      try { quota = await limiter('fullstack-local'); } catch {
        throw new WorkflowError('quota', '暂时无法确认模型额度，请稍后重试。');
      }
      if (quota !== 'allowed') throw new WorkflowError('quota', '当前模型额度已用完，请稍后重试。');
      const settings = admin ? await admin.current() : {};
      const selectedProfile = modelProfile({ ...options, ...settings });
      const model = options.runModel || createModel({ ...options, ...settings, profile: selectedProfile });
      return model(stage, messages, AbortSignal.timeout(240_000));
    },
    getPort: () => server.address().port,
    send, readJson, publish: options.publishFullstack, verifyOverride: options.verifyFullstack,
  }) : null;
  const trustedProxy = { header: process.env.TRUST_PROXY_HEADER, peers: process.env.TRUST_PROXY_PEERS?.split(',') || [] };
  const files = { ...assets, ...(options.audit && process.env.PUBLIC_MODE !== '1' ? auditAssets : {}),
    ...(admin ? adminAssets : {}), ...(platform ? platformAssets : {}) };
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    response.setHeader('X-Content-Type-Options', 'nosniff');

    if (platform && await platform(request, response, pathname)) return;

    if (admin && ['/api/admin/model', '/api/admin/model/test'].includes(pathname)) {
      if (['same-site', 'cross-site'].includes(request.headers['sec-fetch-site']) ||
        !admin.authorize(request.headers.authorization)) {
        request.resume();
        return send(response, 401, { error: '请使用有效的管理员访问令牌。' });
      }
      if (pathname === '/api/admin/model' && request.method === 'GET') {
        return send(response, 200, await admin.view());
      }
      const testing = pathname.endsWith('/test') && request.method === 'POST';
      if (!testing && !(pathname === '/api/admin/model' && request.method === 'PUT')) {
        request.resume();
        return send(response, 405, { error: '该操作不可用。' });
      }
      const input = request.headers['content-type']?.split(';')[0] === 'application/json'
        ? await readJson(request).catch(() => null) : null;
      if (!input) {
        request.resume();
        return send(response, 400, { error: '配置格式无效。' });
      }
      try {
        if (testing) {
          await admin.probe(input);
          return send(response, 200, { connected: true });
        }
        return send(response, 200, await admin.save(input));
      } catch (error) {
        const validationMessage = error instanceof ModelSettingsError ? error.message : null;
        return send(response, validationMessage ? 400 : 502, {
          error: validationMessage || (testing ? '连接失败，请检查网关、模型和 Key。' : '无法保存模型设置。'),
        });
      }
    }

    if (request.method === 'GET' && Object.hasOwn(files, pathname)) {
      const [file, type] = files[pathname];
      try {
        const content = await readFile(new URL(`./public/${file}`, import.meta.url));
        response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache',
          ...(pathname === '/admin' ? { 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'" } : {}) });
        response.end(content);
      } catch {
        send(response, 500, { error: '页面加载失败，请刷新后重试。' });
      }
      return;
    }

    if (request.method !== 'POST' || pathname !== '/api/generate') {
      send(response, 404, { error: '找不到这个页面。' });
      return;
    }

    if (['cross-site', 'same-site'].includes(request.headers['sec-fetch-site']) ||
      request.headers['content-type']?.split(';')[0] !== 'application/json') {
      send(response, 403, { error: '请在 Idea Studio 中发起生成。' });
      request.resume();
      return;
    }
    if (!accessAllowed(accessCode, request.headers['x-access-code'])) {
      send(response, 401, { error: '请输入体验码后继续。', code: 'access_code' });
      request.resume();
      return;
    }
    const controller = new AbortController();
    response.once('close', () => {
      if (!response.writableEnded) controller.abort();
    });
    const source = clientAddress(request.socket.remoteAddress, request.headers, trustedProxy);
    const visitor = createHash('sha256').update(source).digest('hex');
    const input = await readJson(request).catch(() => null);
    if (controller.signal.aborted) return;
    let activeHandler = handler;
    if (admin) {
      const settings = await admin.current();
      if (settings !== currentSettings) {
        handler = stageHandler(settings, modelProfile(settings));
        currentSettings = settings;
      }
      activeHandler = handler;
    }
    const result = await activeHandler(input, { visitor, signal: controller.signal });
    if (!response.destroyed) send(response, result.status, result.body);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.loadEnvFile();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const { values } = parseArgs({
    options: { hostname: { type: 'string' }, port: { type: 'string' } },
  });
  const host = values.hostname || process.env.HOST || '127.0.0.1';
  const port = Number(values.port || process.env.PORT || 4317);
  createAppServer().listen(port, host, () => {
    console.log(`Idea Studio · http://${host}:${port}`);
    console.log(`当前模型 · ${modelLabel(modelProfile())}`);
  });
}
