import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { extractHtml } from './agent.mjs';

const idPattern = /^[0-9a-f-]{36}$/;

export class WorkflowError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function createFullstackWorkflow({ directory, plan, build, verify, publish }) {
  const jobs = new Map();
  const runs = new Map();
  const publications = new Map();

  async function save(job) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const file = join(directory, job.id + '.json');
    const temporary = file + '.' + randomUUID() + '.tmp';
    await writeFile(temporary, JSON.stringify(job), { mode: 0o600, flag: 'wx' });
    await rename(temporary, file);
    jobs.set(job.id, job);
    return job;
  }

  async function get(owner, id) {
    if (!idPattern.test(id)) return null;
    let job = jobs.get(id);
    if (!job) {
      try {
        job = JSON.parse(await readFile(join(directory, id + '.json'), 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      if (job.owner !== owner) return null;
      // An in-process worker does not survive a restart. Keep evidence and report interruption.
      if (['planning', 'building', 'verifying'].includes(job.status)) {
        job = await transition(job, 'blocked', '执行服务已重启，请重新提交想法。');
      } else if (job.status === 'publishing') {
        job = await transition(job, 'blocked', '上次发布状态未知，请先核对目标平台。');
      }
    }
    return job.owner === owner ? structuredClone(job) : null;
  }

  function transition(job, status, message, data = {}) {
    return save({ ...job, ...data, status, events: [...job.events, { status, message, at: new Date().toISOString() }] });
  }

  async function execute(job) {
    try {
      const spec = await plan({ idea: job.idea, jobId: job.id });
      let feedback;
      for (let number = 1; number <= 2; number++) {
        job = await transition(job, 'building', number === 1 ? '构建智能体正在生成应用。' : '构建智能体正在按验证证据修复。', { spec });
        const previous = job.candidate;
        const artifact = await build({ idea: job.idea, spec, feedback, previous, jobId: job.id });
        if (!extractHtml(artifact?.html) || !/^[a-z][a-z0-9_-]{0,31}$/.test(artifact?.collection || '')) {
          feedback = ['产物缺少完整 HTML 或有效的数据资源声明。'];
          if (number === 1) continue;
          return transition(job, 'failed', feedback[0]);
        }
        const candidate = { id: randomUUID(), number, html: artifact.html, collection: artifact.collection };
        job = await transition(job, 'verifying', '验证智能体正在检查候选版本。', { candidate, verification: null });
        const report = await verify({ spec, candidate, jobId: job.id });
        const verification = { ...report, candidateId: candidate.id };
        const reports = [...(job.reports || []), verification];
        if (report.status === 'passed') {
          return transition(job, 'ready', '此版本通过了当前预览检查。', { verification, reports });
        }
        feedback = report.evidence;
        if (report.status !== 'failed' || number === 2) {
          return transition(job, report.status === 'failed' ? 'failed' : 'blocked',
            '当前版本没有通过验证。', { verification, reports });
        }
        job = await transition(job, 'verifying', '验证失败，证据已交回构建角色。', { verification, reports });
      }
    } catch (error) {
      return transition(job, 'blocked', error instanceof WorkflowError ? error.message : '这次任务未完成，请重试。');
    }
  }

  async function start(owner, input) {
    const idea = typeof input === 'string' ? input.trim() : '';
    if (!idea || idea.length > 1000) throw new WorkflowError('input', '请输入 1–1000 字的想法。');
    if (Array.from(runs.values()).some(run => run.owner === owner)) {
      throw new WorkflowError('busy', '请等当前任务完成。');
    }
    const job = { id: randomUUID(), owner, idea, events: [] };
    const run = transition(job, 'planning', '规划智能体正在整理需求。');
    const work = run.then(execute).finally(() => runs.delete(job.id));
    runs.set(job.id, { owner, work });
    work.catch(() => {});
    return run;
  }

  async function approve(owner, id, candidateId) {
    const job = await get(owner, id);
    if (!candidateId || job?.candidate?.id !== candidateId || job.verification?.status !== 'passed' ||
      job.verification.candidateId !== candidateId) {
      throw new WorkflowError('not_verified', '只有通过验收的指定版本可以发布。');
    }
    if (publications.has(id)) return publications.get(id);
    if (job.status === 'published') return job;
    if (job.status !== 'ready') throw new WorkflowError('not_verified', '当前任务还不能发布。');
    if (!publish) throw new WorkflowError('deployment_unavailable', '尚未配置可用的发布目标。');
    const operation = transition(job, 'publishing', '正在部署已确认的版本。').then(async pending => {
      try {
        const publication = await publish({ jobId: id, candidate: pending.candidate });
        const address = URL.parse(publication?.url);
        if (!address || address.protocol !== 'https:' || address.username || address.password) {
          throw new Error('Invalid public URL');
        }
        return transition(pending, 'published', '此版本已发布。', { publication: { url: address.href } });
      } catch {
        await transition(pending, 'ready', '发布失败，请先确认目标平台结果再重试。');
        throw new WorkflowError('deployment_failed', '发布失败，请先确认目标平台结果再重试。');
      }
    }).finally(() => publications.delete(id));
    publications.set(id, operation);
    return operation;
  }

  return { start, get, wait: id => runs.get(id)?.work, publish: approve };
}
