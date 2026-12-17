import { mountPlatformPreview } from './platform-preview.js';

const byId = id => document.getElementById(id);
const form = byId('new-task');
const submit = form.querySelector('button');
const notice = byId('notice');
const publish = byId('publish');
const resumeKey = 'idea-workshop.fullstack-job';
let current;
let timer;
let mounted;
let dispose;
let loading = false;

function list(target, values) {
  byId(target).replaceChildren(...values.map(text => {
    const row = document.createElement('li');
    row.textContent = text;
    return row;
  }));
}

async function request(url, data) {
  const response = await fetch(url, data === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '服务暂时不可用。');
  return result;
}

function show(job) {
  current = job;
  byId('task').hidden = false;
  list('events', job.events.map(event => event.message));
  byId('spec').hidden = !job.spec;
  if (job.spec) {
    byId('spec-name').textContent = job.spec.name;
    list('features', job.spec.features);
  }
  byId('verification').hidden = !job.verification;
  list('evidence', job.verification?.evidence || []);
  const ready = ['ready', 'published'].includes(job.status);
  byId('preview').hidden = !ready;
  if (ready && mounted !== job.candidate.id) {
    dispose?.();
    dispose = mountPlatformPreview(byId('sandbox'), job.candidate.html, `/api/platform/jobs/${job.id}/records`);
    mounted = job.candidate.id;
  }
  publish.hidden = job.status !== 'ready';
  const link = byId('publication');
  link.hidden = !job.publication;
  if (job.publication) link.href = job.publication.url;
  const running = ['planning', 'building', 'verifying', 'publishing'].includes(job.status);
  submit.disabled = running;
  if (running) timer = setTimeout(() => refresh(job.id), 750);
}

async function refresh(id) {
  clearTimeout(timer);
  try {
    const job = await request(`/api/platform/jobs/${id}`);
    if (localStorage.getItem(resumeKey) === id) show(job);
  } catch (error) {
    notice.textContent = error.message;
    submit.disabled = false;
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (loading) return;
  loading = true;
  clearTimeout(timer);
  notice.textContent = '正在提交任务。';
  submit.disabled = true;
  try {
    const { id } = await request('/api/platform/jobs', { idea: byId('idea').value });
    localStorage.setItem(resumeKey, id);
    notice.textContent = '';
    await refresh(id);
  } catch (error) {
    notice.textContent = error.message;
    submit.disabled = false;
  } finally {
    loading = false;
  }
});

publish.addEventListener('click', async () => {
  if (current?.status !== 'ready') return;
  publish.disabled = true;
  try {
    await request(`/api/platform/jobs/${current.id}/publish`, { candidateId: current.candidate.id });
    await refresh(current.id);
  } catch (error) {
    notice.textContent = error.message;
  } finally {
    publish.disabled = false;
  }
});

const last = localStorage.getItem(resumeKey);
if (last) refresh(last);
