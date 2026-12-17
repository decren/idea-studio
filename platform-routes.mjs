import { randomUUID, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { extractHtml, parsePlan } from './agent.mjs';
import { createFullstackWorkflow, WorkflowError } from './fullstack.mjs';
import { createRecords } from './platform-records.mjs';

const exec = promisify(execFile);
const jobPath = /^\/api\/platform\/jobs\/([0-9a-f-]{36})(?:\/(publish|records))?$/;
const qaPath = /^\/api\/platform\/qa\/([0-9a-f]{48})(\/records)?$/;
const qaScript = fileURLToPath(new URL('./qa/platform_preview.py', import.meta.url));

const buildRules = `Return ONLY a complete standalone HTML document with inline styles and JavaScript.
Build the user's requested workflow in Simplified Chinese unless they request another language.
Backend has shared private records for this application through window.atomsRecords. Call await atomsRecords.add({value: string, ...additionalFields}, crypto.randomUUID()) to save; call await atomsRecords.list() to get [{id,data,createdAt}]. Explicitly re-fetch records after every successful add before rendering the list again. Fetch records once when the page loads. Use safe DOM text bindings and show validation/errors. Do not use localStorage or network. Include a visible text input id="record-value" that can be saved as a real useful record, a button id="save-record", and a container id="record-list" with displayed saved records. A filename upload or AI result that is not supported by this backend must be clearly labeled unavailable. Do not simulate processing. End with </html>.`;

function ownerOf(request) {
  return request.headers.cookie?.match(/(?:^|;\s*)atoms_platform=([0-9a-f-]{36})(?=;|$)/)?.[1];
}

export function createPlatformRoutes({ directory, invoke, getPort, send, readJson, publish, verifyOverride }) {
  const records = createRecords(join(directory, 'records'));
  const qaJobs = new Map();
  const workflow = createFullstackWorkflow({
    directory: join(directory, 'jobs'),
    async plan({ idea, jobId }) {
      const output = await invoke('plan', [
        { role: 'system', content: 'You are the product planner. Plan a small web app with real backend record creation and retrieval. Return JSON with name, features and checks. Flag unsupported things in scope. Match the user language.' },
        { role: 'user', content: idea },
      ], jobId);
      const spec = parsePlan(output);
      if (!spec) throw new WorkflowError('plan', '规划模型没有返回可用的规划。');
      return spec;
    },
    async build({ idea, spec, previous, feedback, jobId }) {
      const output = await invoke('build', [
        { role: 'system', content: buildRules },
        { role: 'user', content: JSON.stringify({ idea, spec, previous: previous?.html, feedback }) },
      ], jobId);
      return { html: typeof output === 'string' ? extractHtml(output) : null, collection: 'records' };
    },
    verify: verifyOverride || (async ({ candidate }) => {
      const token = randomBytes(24).toString('hex');
      qaJobs.set(token, candidate);
      try {
        const { stdout } = await exec('python3', [qaScript, `http://127.0.0.1:${getPort()}/api/platform/qa/${token}`],
          { timeout: 30_000, maxBuffer: 8192 });
        return JSON.parse(stdout.trim());
      } catch {
        return { status: 'blocked', evidence: ['浏览器验收环境不可用，请检查本机 Playwright 和 Chrome。'] };
      } finally {
        qaJobs.delete(token);
        await rm(join(directory, 'qa', token), { recursive: true, force: true });
      }
    }),
    publish,
  });

  async function serveRecords(store, scope, request, response) {
    if (request.method === 'GET') return send(response, 200, await store.list(scope));
    if (request.method === 'POST' && request.headers['content-type']?.split(';')[0] === 'application/json') {
      return send(response, 200, await store.add(scope, await readJson(request)));
    }
    request.resume();
    return send(response, 405, { error: '该记录操作不可用。' });
  }

  return async function handle(request, response, path) {
    if (!path.startsWith('/api/platform/')) return false;
    try {
      if (['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) {
        request.resume();
        send(response, 403, { error: '请从工作台调用。' });
        return true;
      }
      const qa = path.match(qaPath);
      if (qa && qaJobs.has(qa[1])) {
        const [, token, segment] = qa;
        if (segment) {
          await serveRecords(createRecords(join(directory, 'qa', token)), token, request, response);
        } else if (request.method === 'GET') {
          send(response, 200, { html: qaJobs.get(token).html });
        } else {
          request.resume();
          send(response, 405, { error: '该验收操作不可用。' });
        }
        return true;
      }
      const existing = ownerOf(request);
      if (path === '/api/platform/jobs' && request.method === 'POST') {
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
          throw new WorkflowError('input', '请求格式无效。');
        }
        const owner = existing || randomUUID();
        const job = await workflow.start(owner, (await readJson(request))?.idea);
        if (!existing) response.setHeader('Set-Cookie', `atoms_platform=${owner}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`);
        send(response, 202, { id: job.id });
        return true;
      }
      const match = path.match(jobPath);
      const job = match && existing ? await workflow.get(existing, match[1]) : null;
      if (!job) {
        request.resume();
        send(response, 404, { error: '找不到这个任务。' });
      } else if (match[2] === 'records' && job.status === 'ready') {
        await serveRecords(records, job.id, request, response);
      } else if (match[2] === 'publish' && request.method === 'POST' &&
        request.headers['content-type']?.split(';')[0] === 'application/json') {
        const confirmed = (await readJson(request))?.candidateId;
        const { status, publication } = await workflow.publish(existing, job.id, confirmed);
        send(response, 200, { status, publication });
      } else if (!match[2] && request.method === 'GET') {
        const { owner, ...publicJob } = job;
        send(response, 200, publicJob);
      } else {
        request.resume();
        send(response, 405, { error: '该任务操作不可用。' });
      }
    } catch (error) {
      request.resume();
      const status = error.code === 'input' ? 400 : error instanceof WorkflowError ? 409 : 500;
      send(response, status, { code: status === 500 ? 'internal' : error.code,
        error: status === 500 ? '任务服务暂时不可用。' : error.message });
    }
    return true;
  };
}
