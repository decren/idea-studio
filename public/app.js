import { preparePreview, validData } from './preview.js?v=1801826497';
import { compile, isReact, mergeFiles, projectFiles, slug, validFiles, zip } from './react-project.js?v=314acbce45';

const storageKey = 'idea-workshop.projects.v2';
// Atoms serves the page under /idea-studio/ and its backend under /api/v1.
const apiBase = location.pathname.startsWith('/idea-studio/') ? '/api/v1' : '/api';
const projectsUrl = `${apiBase}/projects`;
const archiveKey = 'idea-workshop.archive.v1';
const projectLimit = 10;
const legacyKey = 'idea-workshop.last-success.v1';
const accessKey = 'idea-workshop.access-code';
const byId = (id) => document.getElementById(id);
const landing = byId('landing');
const workspace = byId('workspace');
const status = byId('status');
const retry = byId('retry');
const newIdea = byId('new-idea');
const myProjects = byId('my-projects');
const resume = byId('resume');
const editCurrent = byId('edit-current');
const resumeBuild = byId('resume-build');
const tabPreview = byId('preview-title');
const tabArtifact = byId('tab-artifact');
let activeView = 'preview';
const runtimeIssue = byId('runtime-issue');
const fixInstruction = '修复试用时出现的错误';
const stepNames = { plan: '梳理需求', build: '制作应用', edit: '修改应用', repair: '修复问题', check: '检查运行' };
const form = byId('idea-form-template').content.firstElementChild.cloneNode(true);
form.noValidate = true;
byId('landing-input').append(form);
const input = byId('idea');
const submit = byId('generate');
const inputError = byId('input-error');
const demoValue = new URLSearchParams(location.search).get('demo');
const demo = ['timeout', 'invalid', 'runtime', 'repair'].includes(demoValue) ? demoValue : undefined;
byId('demo-badge').hidden = !demo;

function cleanVersions(list) {
  return list.filter((item) => typeof item?.id === 'string' &&
    (typeof item.html === 'string' || validFiles(item.files)) && typeof item.idea === 'string' && validData(item.data)).slice(0, 5);
}

const newProjectId = () => crypto.randomUUID();
const validProjectId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
const cleanName = (value) => typeof value === 'string' ? value.trim().slice(0, 40) : '';

// A project saved before the list existed keeps the id the cloud migration gives it.
function readProject() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(stored?.versions)) {
      return { id: validProjectId(stored.id) ? stored.id : 'default',
        name: cleanName(stored.name), versions: cleanVersions(stored.versions), selected: stored.selected, pending: stored.pending || null,
        buildDraft: stored.buildDraft || '', buildActivity: stored.buildActivity || [],
        savedAt: Number(stored.savedAt) || 0 };
    }
    const old = JSON.parse(localStorage.getItem(legacyKey));
    if (typeof old?.html === 'string' && typeof old?.idea === 'string') {
      return { id: 'default', versions: [{ ...old, id: 'original', number: 1, data: [] }], selected: 'original', pending: null };
    }
  } catch { /* Start with an empty workspace if storage cannot be read. */ }
  return { id: newProjectId(), versions: [], selected: null, pending: null };
}

function cleanProject(item) {
  if (!validProjectId(item?.id) || !Array.isArray(item.versions)) return null;
  const versions = cleanVersions(item.versions);
  return versions.length ? { id: item.id, name: cleanName(item.name), versions, selected: item.selected ?? null,
    buildActivity: Array.isArray(item.buildActivity) ? item.buildActivity : [], savedAt: Number(item.savedAt) || 0 } : null;
}

// Projects other than the open one; the open one stays in `storageKey` in its original format.
function readArchive() {
  try {
    const stored = JSON.parse(localStorage.getItem(archiveKey));
    return Array.isArray(stored?.projects) ? stored.projects.map(cleanProject).filter(Boolean) : [];
  } catch {
    return [];
  }
}

const project = readProject();
project.buildActivity ??= [];
project.savedAt = Number(project.savedAt) || 0;
let archive = readArchive().filter((item) => item.id !== project.id);
let activePreview = null;
let activeVersion = null;
let failedTask = null;
let editing = false;
let busy = false;
let issueMessage = '';
let progress = [];
let progressTimer;
const reportedIssues = new Set();

let cloudEnabled = true;
let cloudTimer;

function showCloudStatus(saved) {
  const note = byId('cloud-status');
  note.hidden = false;
  note.textContent = saved ? '已保存到云端' : '云端保存失败，已保存在本机';
  note.classList.toggle('error', !saved);
}

const projectUrl = (id) => `${projectsUrl}/${encodeURIComponent(id)}`;
let uploadQueued = false;

// Only finished versions and the selection go to the cloud; drafts and pending tasks stay in this browser.
async function uploadProject(item = project) {
  if (!cloudEnabled || !item.versions.length) return;
  const { id, name, versions, selected, savedAt } = item;
  const body = JSON.stringify({ name: name || '', versions, selected: selected ?? null, savedAt });
  try {
    const response = await fetch(projectUrl(id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
    showCloudStatus(response.ok);
  } catch {
    showCloudStatus(false);
  }
}

function scheduleUpload() {
  clearTimeout(cloudTimer);
  uploadQueued = true;
  cloudTimer = setTimeout(() => {
    uploadQueued = false;
    uploadProject();
  }, 1000);
}

// Send a waiting upload now, before the open project is replaced.
function flushUpload() {
  if (!uploadQueued) return;
  clearTimeout(cloudTimer);
  uploadQueued = false;
  uploadProject();
}

function deleteFromCloud(id) {
  if (cloudEnabled) fetch(projectUrl(id), { method: 'DELETE' }).catch(() => {});
}

async function readCloud(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    // A host without the project API (such as the self-hosted server) keeps browser-only saving.
    if (response.status === 404 && url === projectsUrl) cloudEnabled = false;
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

function openFromArchive(item) {
  archive = archive.filter((other) => other.id !== item.id);
  Object.assign(project, { id: item.id, name: item.name || '', versions: item.versions, selected: item.selected,
    buildActivity: item.buildActivity || [], savedAt: item.savedAt, pending: null, buildDraft: '' });
}

async function syncFromCloud() {
  const list = (await readCloud(projectsUrl))?.projects;
  if (!Array.isArray(list)) return;
  const remoteAt = new Map(list.filter((item) => validProjectId(item?.id)).map((item) => [item.id, Number(item.savedAt) || 0]));
  for (const [id, savedAt] of remoteAt) {
    const local = id === project.id && project.versions.length ? project : archive.find((item) => item.id === id);
    if (local && local.savedAt >= savedAt) continue;
    const remote = cleanProject({ ...(await readCloud(projectUrl(id)))?.project, id, buildActivity: local?.buildActivity });
    if (!remote) continue;
    if (local === project) Object.assign(project, { name: remote.name, versions: remote.versions, selected: remote.selected, savedAt: remote.savedAt });
    else archive = [...archive.filter((item) => item.id !== id), remote];
  }
  for (const item of [project, ...archive]) {
    if (item.versions.length && !(remoteAt.get(item.id) >= item.savedAt)) {
      item.savedAt ||= Date.now();
      if (item === project) scheduleUpload();
      else uploadProject(item);
    }
  }
  // An empty browser opens the most recently updated project.
  if (!project.versions.length && !project.pending && archive.length) openFromArchive(sortedArchive()[0]);
  trimArchive();
  writeProject();
  writeArchive();
}

function saveProject() {
  project.savedAt = Date.now();
  const saved = writeProject();
  scheduleUpload();
  return saved;
}

function writeProject() {
  const warning = byId('storage-warning');
  try {
    localStorage.setItem(storageKey, JSON.stringify(project));
    warning.hidden = true;
    return true;
  } catch (error) {
    warning.hidden = false;
    if (error.name !== 'QuotaExceededError' || project.versions.length < 2) return false;
    const oldest = project.versions.findLastIndex((version) => version.id !== project.selected);
    if (oldest < 0) return false;
    const versions = project.versions.filter((_, index) => index !== oldest);
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...project, versions }));
      project.versions = versions;
      warning.hidden = true;
      renderVersions();
      return true;
    } catch { /* The current preview remains usable. */ }
    return false;
  }
}

const sortedArchive = () => [...archive].sort((a, b) => b.savedAt - a.savedAt);

// Keep at most `projectLimit` projects in all, counting the open one.
function trimArchive() {
  const kept = sortedArchive();
  for (const removed of kept.splice(projectLimit - 1)) deleteFromCloud(removed.id);
  archive = kept;
}

function writeArchive() {
  const save = () => localStorage.setItem(archiveKey, JSON.stringify({ projects: archive }));
  try {
    save();
    return true;
  } catch {
    // When storage is full, the oldest project keeps only its selected version.
    const oldest = sortedArchive().findLast((item) => item.versions.length > 1);
    if (!oldest) return false;
    oldest.versions = oldest.versions.filter((version) => version.id === oldest.selected).slice(0, 1);
    try {
      save();
      return true;
    } catch {
      return false;
    }
  }
}

const archiveEntry = (item) => ({ id: item.id, name: item.name || '', versions: item.versions, selected: item.selected,
  buildActivity: [], savedAt: item.savedAt });

const timeFormat = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const projectTitle = (item) => item.name || item.versions[0].title || item.versions[0].idea.slice(0, 20);

function renderProjects() {
  const items = [...(project.versions.length ? [project] : []), ...archive].sort((a, b) => b.savedAt - a.savedAt);
  byId('projects-panel').hidden = !items.length;
  byId('projects').replaceChildren(...items.map((item) => {
    const title = projectTitle(item);
    const row = document.createElement('li');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'project-open';
    open.disabled = busy;
    const name = document.createElement('strong');
    name.textContent = title;
    const meta = document.createElement('span');
    meta.textContent = `${item.versions.length} 个版本 · ${timeFormat.format(item.savedAt || Date.now()).replaceAll('/', '-')}`;
    open.append(name, meta);
    if (item === project) {
      const current = document.createElement('span');
      current.className = 'project-current';
      current.textContent = '当前';
      open.append(current);
    }
    open.addEventListener('click', () => openProject(item.id));
    const more = moreButton(title, [
      { label: '重命名', action: () => editName(row, item, title) },
      { label: '删除项目', danger: true, async action() {
        if (await confirmDelete(`删除「${title}」？`, '删除后不可恢复，项目的所有版本和数据都会删除。')) deleteProject(item.id);
      } },
    ]);
    row.append(open, more);
    return row;
  }));
}

function editName(row, item, title) {
  if (busy) return;
  const field = document.createElement('input');
  field.className = 'project-name-input';
  field.value = title;
  field.maxLength = 40;
  field.setAttribute('aria-label', '项目名称');
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'primary-button';
  save.textContent = '保存';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'secondary-button';
  cancel.textContent = '取消';
  const commit = () => renameProject(item, field.value);
  field.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      renderProjects();
    }
  });
  save.addEventListener('click', commit);
  cancel.addEventListener('click', () => renderProjects());
  row.replaceChildren(field, save, cancel);
  field.focus();
  field.select();
}

// An empty name keeps the old one; a new name counts as an update and is uploaded.
function renameProject(item, value) {
  const name = cleanName(value);
  if (name && name !== projectTitle(item)) {
    item.name = name;
    item.savedAt = Date.now();
    if (item === project) {
      writeProject();
      scheduleUpload();
    } else {
      writeArchive();
      uploadProject(item);
    }
  }
  renderProjects();
}

async function openProject(id) {
  if (busy) return false;
  setView('preview');
  if (id !== project.id) {
    const target = archive.find((item) => item.id === id);
    if (!target) return false;
    flushUpload();
    if (project.versions.length) archive.push(archiveEntry(project));
    openFromArchive(target);
    writeArchive();
    activePreview?.dispose();
    activePreview = null;
    activeVersion = null;
    failedTask = null;
  }
  const selected = project.versions.find((version) => version.id === project.selected) || project.versions[0];
  if (!selected || activeVersion) {
    restoreInstruction();
    return true;
  }
  showWorkspace(project.pending?.mode || 'edit');
  renderVersions();
  await switchVersion(selected, { restoring: true });
  return true;
}

// One shared "…" menu, placed next to the button that opened it.
const rowMenu = byId('row-menu');
let menuOwner = null;

function closeMenu({ focus = false } = {}) {
  if (!menuOwner) return;
  rowMenu.hidden = true;
  menuOwner.setAttribute('aria-expanded', 'false');
  if (focus) menuOwner.focus();
  menuOwner = null;
}

// Keep the menu under its button, inside the window, also while the page scrolls.
function placeMenu() {
  if (!menuOwner) return;
  const box = menuOwner.getBoundingClientRect();
  const width = rowMenu.offsetWidth;
  const below = box.bottom + 4;
  const top = below + rowMenu.offsetHeight > innerHeight - 8 ? box.top - rowMenu.offsetHeight - 4 : below;
  rowMenu.style.top = `${Math.max(8, top)}px`;
  rowMenu.style.left = `${Math.max(8, Math.min(box.right - width, innerWidth - width - 8))}px`;
}

function moreButton(label, items) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'more-button';
  button.textContent = '…';
  button.disabled = busy;
  button.setAttribute('aria-label', `更多操作 ${label}`);
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const reopen = menuOwner !== button;
    closeMenu();
    if (!reopen) return;
    rowMenu.replaceChildren(...items.map((entry) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.textContent = entry.label;
      item.disabled = Boolean(entry.disabled);
      if (entry.danger) item.dataset.danger = '';
      item.addEventListener('click', () => {
        closeMenu();
        entry.action();
      });
      return item;
    }));
    rowMenu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    menuOwner = button;
    placeMenu();
    rowMenu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  });
  return button;
}

document.addEventListener('click', (event) => {
  if (menuOwner && !rowMenu.contains(event.target)) closeMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menuOwner) closeMenu({ focus: true });
});
addEventListener('resize', () => closeMenu());
document.addEventListener('scroll', placeMenu, true);

// Resolves true only when the person clicks 删除; Esc, 取消 and the backdrop cancel.
function confirmDelete(title, text) {
  const dialog = byId('confirm-dialog');
  byId('confirm-title').textContent = title;
  byId('confirm-text').textContent = text;
  dialog.returnValue = '';
  dialog.showModal();
  byId('confirm-cancel').focus();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'delete'), { once: true });
  });
}
byId('confirm-dialog').addEventListener('click', (event) => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});

// The address tells which page to show: `#/p/<id>` is a project, no hash is the home page.
const routeId = () => location.hash.match(/^#\/p\/([A-Za-z0-9_-]{1,64})$/)?.[1];

function setRoute(id) {
  if ((routeId() || null) === (id || null)) return;
  const url = id ? `#/p/${id}` : location.pathname + location.search;
  // Moving between projects replaces the entry, so Back always returns home.
  history[id && routeId() ? 'replaceState' : 'pushState'](null, '', url);
}

async function openRoute() {
  const id = routeId();
  byId('landing-notice').hidden = true;
  if (busy) {
    setRoute(project.id);
    return;
  }
  if (!id) {
    showLanding();
    return;
  }
  const current = id === project.id && (project.versions.length || project.pending);
  if (current && !project.versions.length && !project.pending.failed) {
    // A build stopped by a refresh does not continue; its idea waits on the home page.
    showLanding();
    input.value = project.pending.idea;
    history.replaceState(null, '', location.pathname + location.search);
    return;
  }
  if (current || archive.some((item) => item.id === id)) {
    if (current && !project.versions.length) restoreInstruction({ restoring: true });
    else await openProject(id);
    return;
  }
  history.replaceState(null, '', location.pathname + location.search);
  showLanding();
  const notice = byId('landing-notice');
  notice.textContent = '这个项目不存在或已删除。';
  notice.hidden = false;
}

function deleteProject(id) {
  if (busy) return;
  if (id === project.id) {
    activePreview?.dispose();
    activePreview = null;
    activeVersion = null;
    failedTask = null;
    clearTimeout(cloudTimer);
    uploadQueued = false;
    Object.assign(project, { id: newProjectId(), name: '', versions: [], selected: null, pending: null,
      buildDraft: '', buildActivity: [], savedAt: 0 });
    setArtifactAvailable(false);
    byId('versions-panel').hidden = true;
    writeProject();
  } else {
    archive = archive.filter((item) => item.id !== id);
    writeArchive();
  }
  deleteFromCloud(id);
  resume.hidden = !activeVersion;
  renderProjects();
}

function showWorkspace(mode) {
  editing = mode === 'edit';
  landing.hidden = true;
  workspace.hidden = false;
  newIdea.hidden = false;
  myProjects.hidden = false;
  byId('landing-notice').hidden = true;
  setRoute(project.id);
  byId('workspace-title').textContent = editing ? '继续完善' : '你的想法';
  input.placeholder = editing ? '想怎么修改现在的应用？' : '写下你的想法。它是给谁用的？能帮他们做什么？';
  submit.firstChild.textContent = editing ? '提交修改 ' : '生成应用 ';
  byId('workspace-input').append(form);
  editCurrent.hidden = !activeVersion || editing;
  resumeBuild.hidden = !editing || !project.buildDraft;
}

function showLanding() {
  editing = false;
  workspace.hidden = true;
  landing.hidden = false;
  newIdea.hidden = true;
  myProjects.hidden = true;
  setRoute(null);
  resume.hidden = !(project.versions.length || project.pending?.failed);
  input.placeholder = '写下你的想法。它是给谁用的？能帮他们做什么？';
  submit.firstChild.textContent = '生成应用 ';
  byId('landing-input').append(form);
  renderProjects();
}

function setBusy(value) {
  busy = value;
  submit.disabled = value;
  newIdea.disabled = value;
  myProjects.disabled = value;
  editCurrent.disabled = value;
  resumeBuild.disabled = value;
  byId('fix-issue').disabled = value;
  input.readOnly = value;
  form.setAttribute('aria-busy', String(value));
  for (const button of byId('versions').querySelectorAll('button')) button.disabled = value;
}

function setStatus(message = '', { error = false, allowRetry = false, askCode = false } = {}) {
  status.hidden = !message;
  status.classList.toggle('error', error);
  byId('status-text').textContent = message;
  retry.hidden = !allowRetry;
  byId('access-form').hidden = !askCode;
  if (askCode) byId('access-code').focus();
}

function fillList(id, texts) {
  byId(id).replaceChildren(...texts.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
}

function showPlan(plan) {
  // The sidebar takes over once the waiting area closes.
  byId('plan-panel').hidden = true;
  byId('waiting-plan').hidden = !plan;
  if (!plan) return;
  byId('plan-title').textContent = plan.name;
  byId('waiting-plan-name').textContent = plan.name;
  fillList('plan-features', plan.features);
  fillList('waiting-plan-features', plan.features);
  fillList('waiting-plan-checks', plan.checks);
}

function setPlaceholder(title, description, loading = false) {
  byId('placeholder-title').textContent = title;
  byId('placeholder-description').textContent = description;
  byId('preview-icon').classList.toggle('loading', loading);
}

function setPreviewBadge(label, kind = '') {
  const badge = byId('preview-tag');
  badge.hidden = !label;
  badge.textContent = label;
  badge.dataset.kind = kind;
}

// The artifact tab stays in place; it is only disabled while there is no version to show.
function setArtifactAvailable(available) {
  tabArtifact.disabled = !available;
  byId('artifact-hint').hidden = available;
  if (!available && activeView === 'artifact') setView('preview');
}

// Preview and artifacts are peer tabs of the right-hand pane; the preview frame stays loaded while hidden.
function setView(view) {
  if (view === 'artifact' && (!activeVersion || tabArtifact.disabled)) return;
  activeView = view;
  const preview = view === 'preview';
  tabPreview.setAttribute('aria-selected', String(preview));
  tabArtifact.setAttribute('aria-selected', String(!preview));
  byId('panel-preview').hidden = !preview;
  byId('panel-artifact').hidden = preview;
  byId('preview-actions').hidden = !preview;
  byId('artifact-actions').hidden = preview;
  if (!preview) renderArtifact();
}

let artifactPath = 'src/App.jsx';
const collapsedFolders = new Set();

function showArtifactFile(path) {
  const files = projectFiles(activeVersion.files, activeVersion.title);
  const file = files.find((item) => item.path === path) || files.find((item) => item.path === 'src/App.jsx') || files[0];
  artifactPath = file.path;
  byId('artifact-path').textContent = file.path;
  byId('artifact-code').textContent = file.content;
  for (const button of byId('artifact-tree').querySelectorAll('button')) {
    button.setAttribute('aria-current', String(button.dataset.path === file.path));
  }
}

function renderTree(files) {
  const root = { folders: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split('/');
    let node = root;
    for (const folder of parts.slice(0, -1)) {
      if (!node.folders.has(folder)) node.folders.set(folder, { folders: new Map(), files: [] });
      node = node.folders.get(folder);
    }
    node.files.push(file);
  }
  const list = (node, prefix = '') => {
    const ul = document.createElement('ul');
    for (const [name, child] of [...node.folders].sort(([a], [b]) => a.localeCompare(b))) {
      const li = document.createElement('li');
      const path = prefix ? `${prefix}/${name}` : name;
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'tree-folder';
      toggle.textContent = name;
      toggle.setAttribute('aria-label', name);
      toggle.dataset.folder = path;
      const group = list(child, path);
      const open = !collapsedFolders.has(path);
      toggle.setAttribute('aria-expanded', String(open));
      group.hidden = !open;
      toggle.addEventListener('click', () => {
        const expanded = toggle.getAttribute('aria-expanded') !== 'true';
        toggle.setAttribute('aria-expanded', String(expanded));
        group.hidden = !expanded;
        if (expanded) collapsedFolders.delete(path); else collapsedFolders.add(path);
      });
      li.append(toggle, group);
      ul.append(li);
    }
    for (const file of node.files) {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tree-file';
      button.dataset.path = file.path;
      button.textContent = file.path.split('/').pop();
      button.addEventListener('click', () => showArtifactFile(file.path));
      li.append(button);
      ul.append(li);
    }
    return ul;
  };
  byId('artifact-tree').replaceChildren(list(root));
}

function renderArtifact() {
  const react = isReact(activeVersion);
  byId('artifact-version').textContent = `版本 ${activeVersion.number}`;
  const file = document.createElement('code');
  file.textContent = 'index.html';
  byId('artifact-kind').replaceChildren(...(react ? ['React + Vite 工程'] : ['单文件版本 · ', file]));
  byId('artifact-tree').hidden = !react;
  byId('artifact-path').hidden = !react;
  byId('download-artifact').textContent = react ? '下载工程' : '下载 HTML';
  if (!react) {
    byId('artifact-code').textContent = activeVersion.html;
    return;
  }
  renderTree(projectFiles(activeVersion.files, activeVersion.title));
  showArtifactFile(artifactPath);
}

tabPreview.addEventListener('click', () => setView('preview'));
tabArtifact.addEventListener('click', () => setView('artifact'));
document.querySelector('.view-tabs').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  const next = activeView === 'preview' ? 'artifact' : 'preview';
  if (next === 'artifact' && tabArtifact.disabled) return;
  event.preventDefault();
  setView(next);
  (next === 'preview' ? tabPreview : tabArtifact).focus();
});

function renderProgress() {
  byId('steps').replaceChildren(...progress.map(({ key, state }) => {
    const item = document.createElement('li');
    item.dataset.step = key;
    item.dataset.state = state;
    item.textContent = stepNames[key];
    if (state === 'active') item.setAttribute('aria-current', 'step');
    return item;
  }));
}

function startProgress(keys) {
  const started = Date.now();
  const tick = () => { byId('elapsed').textContent = `已等待 ${Math.floor((Date.now() - started) / 1_000)} 秒`; };
  progress = keys.map((key) => ({ key, state: 'waiting' }));
  renderProgress();
  tick();
  clearInterval(progressTimer);
  progressTimer = setInterval(tick, 1_000);
  byId('progress').hidden = false;
}

function stopProgress() {
  clearInterval(progressTimer);
  byId('progress').hidden = true;
}

function advanceProgress(key) {
  // A repair is only added when it happens; the check then runs again.
  if (!progress.some((item) => item.key === key)) progress.splice(-1, 0, { key, state: 'waiting' });
  const current = progress.findIndex((item) => item.key === key);
  progress.forEach((item, index) => {
    if (index === current) item.state = 'active';
    else if (index > current) item.state = 'waiting';
    else if (item.state !== 'skipped') item.state = 'done';
  });
  renderProgress();
}

function hideIssue() {
  issueMessage = '';
  runtimeIssue.hidden = true;
}

function step(key, message) {
  advanceProgress(key);
  const showPrevious = editing && activeVersion;
  if (!showPrevious) setPlaceholder(message, '页面准备好后，你可以直接在这里试用。', true);
  setStatus(showPrevious ? `${message}。你可以继续试用上一版本。` : `${message}…`);
}

function renderVersions() {
  const panel = byId('versions');
  byId('versions-panel').hidden = !project.versions.length;
  panel.replaceChildren();
  for (const version of project.versions) {
    const row = document.createElement('div');
    row.className = 'version-row';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary-button';
    button.textContent = `版本 ${version.number} · ${version.title || version.idea.slice(0, 20)}`;
    button.setAttribute('aria-current', String(version === activeVersion));
    button.disabled = busy;
    button.addEventListener('click', () => switchVersion(version));
    row.append(button);
    // The version on screen and the last version cannot be deleted.
    const reason = version === activeVersion || version.id === project.selected ? '当前版本'
      : project.versions.length < 2 ? '至少保留一个版本' : '';
    row.append(moreButton(`版本 ${version.number}`, [{
      label: reason ? `删除版本（${reason}）` : '删除版本', disabled: Boolean(reason), danger: true,
      async action() {
        if (await confirmDelete(`删除版本 ${version.number}？`, '删除后不可恢复，这个版本和它的数据都会删除。')) deleteVersion(version);
      },
    }]));
    panel.append(row);
  }
}

function deleteVersion(version) {
  if (busy || version === activeVersion || version.id === project.selected || project.versions.length < 2) return;
  project.versions = project.versions.filter((item) => item !== version);
  saveProject();
  renderVersions();
}

function previewVersion(html, initial) {
  return preparePreview({
    stage: byId('preview-stage'), html, initial,
    onChange(preview, data) {
      if (preview !== activePreview || !activeVersion) return;
      activeVersion.data = data;
      saveProject();
    },
    onError(preview, message) {
      if (preview !== activePreview || preview.frame.hidden || !activeVersion || reportedIssues.has(activeVersion.id)) return;
      reportedIssues.add(activeVersion.id);
      issueMessage = message;
      runtimeIssue.hidden = false;
    },
  });
}

function activate(preview, version) {
  activePreview?.dispose();
  activePreview = preview;
  activeVersion = version;
  version.data = preview.data;
  project.selected = version.id;
  hideIssue();
  preview.activate();
  setArtifactAvailable(true);
  if (activeView === 'artifact') renderArtifact();
  byId('preview-placeholder').hidden = true;
  setPreviewBadge('可试用');
  byId('saved-idea').hidden = false;
  byId('saved-text').textContent = version.idea;
  renderHistory();
  renderVersions();
}

function versionActivity(version) {
  return version.activity || (version.history || []).map((idea) => ({ idea, result: '已应用' }));
}

function renderHistory() {
  const items = editing && activeVersion ? versionActivity(activeVersion) : project.buildActivity;
  byId('history-panel').hidden = !items.length;
  byId('history').replaceChildren(...items.map(({ idea, result, attempts }) => {
    const row = document.createElement('li');
    row.textContent = `${idea} · ${result}${attempts > 1 ? ` · 已尝试 ${attempts} 次` : ''}`;
    return row;
  }));
}

function recordOutcome(task, base, result) {
  const previous = base ? versionActivity(base) : project.buildActivity;
  const last = previous.at(-1);
  // Retrying the same failed instruction updates its row instead of adding a duplicate.
  const repeat = result === '未完成' && last?.result === '未完成' && last.idea === task.idea;
  const activity = repeat
    ? [...previous.slice(0, -1), { ...last, attempts: (last.attempts || 1) + 1 }]
    : [...previous, { idea: task.idea, result }].slice(-10);
  if (base) base.activity = activity;
  else project.buildActivity = activity;
  return activity;
}

function restoreInstruction({ restoring = false } = {}) {
  const pending = project.pending;
  const relevant = pending?.mode === 'build'
    ? pending
    : pending?.baseId === activeVersion?.id ? pending : null;
  const mode = relevant?.mode || (activeVersion ? 'edit' : 'build');
  showWorkspace(mode);
  const last = (mode === 'edit' ? versionActivity(activeVersion) : project.buildActivity).at(-1);
  const previousFailure = !relevant && last?.result === '未完成'
    ? { idea: last.idea, mode, ...(mode === 'edit' && { baseId: activeVersion.id }) } : null;
  failedTask = relevant?.failed ? relevant : previousFailure;
  input.value = relevant?.idea || previousFailure?.idea || '';
  renderHistory();
  if (failedTask) {
    if (activeVersion) setPreviewBadge('上一版本', 'previous');
    setStatus(activeVersion ? '上次尝试未完成，当前版本仍可试用。' : '上次尝试未完成，可以重试。', {
      error: true, allowRetry: true,
    });
    if (!activeVersion) setPlaceholder('上次尝试未完成', '你可以重试，也可以调整想法再生成。');
  } else {
    if (activeVersion) setPreviewBadge('可试用');
    setStatus(restoring && relevant ? '已恢复未完成的输入。' : '');
  }
}

async function switchVersion(version, { restoring = false } = {}) {
  if (busy || version === activeVersion) return;
  setBusy(true);
  setStatus('正在打开预览…');
  try {
    activate(await previewVersion(await renderSource(sourceOf(version), version.title), version.data), version);
    if (!restoring && project.pending?.mode === 'build') {
      project.buildDraft = input.value.trim() || project.pending.idea;
      project.pending = null;
      failedTask = null;
    }
    restoreInstruction({ restoring });
    saveProject();
  } catch {
    if (!activeVersion) setPlaceholder('这个版本暂时打不开', '你可以重新生成或打开其他版本。');
    setStatus('无法打开这个已保存的版本。', { error: true });
  } finally {
    setBusy(false);
  }
}

function accessCode() {
  try {
    return localStorage.getItem(accessKey) || '';
  } catch {
    return '';
  }
}

async function requestStage(stage, task, extra = {}) {
  let response;
  try {
    response = await fetch(`${apiBase}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(accessCode() && { 'X-Access-Code': accessCode() }) },
      body: JSON.stringify({ stage, idea: task.idea, ...(demo && { demo }), ...extra }),
    });
  } catch {
    throw new Error('连接暂时中断，请重试。');
  }
  const result = await response.json().catch(() => ({}));
  // Streaming responses send 200 before the outcome is known, so a `code` also marks failure.
  if (!response.ok || result.code) {
    throw Object.assign(new Error(result.error || '生成暂时不可用，请重试。'), {
      code: result.code, candidate: result.candidate,
    });
  }
  return result;
}

// A version's source is either a React project (`files`) or a legacy single HTML document (`html`).
const sourceOf = (version) => isReact(version) ? { files: version.files } : { html: version.html };
const renderSource = (source, name) => source.files ? compile(source.files, name) : Promise.resolve(source.html);

async function validateCandidate(source, base, name) {
  step('check', '正在检查能否运行');
  // Snapshot the newest data after the model finishes, so changes made during
  // generation are included in the edited version.
  const initial = base?.data || [];
  try {
    return await previewVersion(await renderSource(source, name), initial);
  } catch (error) {
    throw Object.assign(new Error(error.message), { code: 'runtime', candidate: source });
  }
}

async function getPreview(task, base, plan) {
  // New ideas become React projects; edits keep the format of the version they start from.
  const react = !base || isReact(base);
  const name = plan?.name || base?.title;
  const format = react ? { format: 'react' } : {};
  const extra = base ? { ...sourceOf(base), ...format, originalIdea: base.idea, history: base.history || [] } : { plan, ...format };
  // A backend that predates React projects answers with `html`; keep that as a single-file version.
  const apply = (result, from, asReact = react) => asReact && !(typeof result.html === 'string' && !result.files)
    ? { files: mergeFiles(from, result.files, result.deleted) } : { html: result.html };
  const stage = task.issue ? 'repair' : base ? 'edit' : 'build';
  step(stage, task.issue ? '正在修复应用' : base ? '正在应用你的修改' : '正在制作应用');
  try {
    const source = apply(await requestStage(stage, task, task.issue ? { ...extra, issue: task.issue } : extra), base?.files);
    return { source, preview: await validateCandidate(source, base, name) };
  } catch (error) {
    if (!['invalid_output', 'runtime'].includes(error.code)) throw error;
    step('repair', '发现问题，正在修复');
    // A React build that stopped early comes back as the list of files it finished.
    const tried = Array.isArray(error.candidate) ? { files: error.candidate }
      : typeof error.candidate === 'object' ? error.candidate : null;
    const asReact = tried ? Boolean(tried.files) : react;
    const failed = asReact ? tried?.files || base?.files
      : tried?.html || (typeof error.candidate === 'string' ? error.candidate : base?.html);
    const source = apply(await requestStage('repair', task, {
      ...(asReact ? { files: failed, format: 'react' } : { html: failed }),
      issue: error.message, originalIdea: base?.idea, history: base?.history, plan,
    }), failed, asReact);
    return { source, preview: await validateCandidate(source, base, name) };
  }
}

async function generate(task) {
  if (busy) return;
  if (!task.idea || task.idea.length > 1_000) {
    inputError.textContent = task.idea ? '请把描述缩短到 1000 字以内。' : '先写下你想做什么。';
    input.focus();
    return;
  }
  const base = task.mode === 'edit' ? project.versions.find((version) => version.id === task.baseId) : null;
  if (task.mode === 'edit' && !base) {
    setStatus('请先选择一个可用版本再修改。', { error: true });
    return;
  }

  inputError.textContent = '';
  failedTask = null;
  project.pending = { ...task, failed: false };
  saveProject();
  showWorkspace(task.mode);
  setView('preview');
  renderHistory();
  showPlan(null);
  setBusy(true);
  const showPrevious = Boolean(base && activePreview);
  setArtifactAvailable(showPrevious);
  if (activePreview) activePreview.frame.hidden = !showPrevious;
  byId('saved-idea').hidden = !showPrevious;
  byId('preview-placeholder').hidden = showPrevious;
  setPreviewBadge(showPrevious ? '上一版本' : '生成中', showPrevious ? 'previous' : 'running');
  let candidate;
  startProgress([...(base ? [] : ['plan']), task.issue ? 'repair' : base ? 'edit' : 'build', 'check']);
  hideIssue();
  try {
    let plan;
    if (!base) {
      step('plan', '正在梳理需求');
      try {
        ({ plan } = await requestStage('plan', task));
      } catch (error) {
        if (!['timeout', 'invalid_plan'].includes(error.code)) throw error;
        progress.find((item) => item.key === 'plan').state = 'skipped';
      }
      showPlan(plan);
    }
    candidate = await getPreview(task, base, plan);
    // A new idea that succeeds becomes its own project; the previous one moves to the list.
    if (!base && project.versions.length) {
      flushUpload();
      archive.push(archiveEntry(project));
      trimArchive();
      writeArchive();
      Object.assign(project, { id: newProjectId(), name: '', versions: [], selected: null });
    }
    const number = (project.versions[0]?.number || 0) + 1;
    const activity = recordOutcome(task, base, '已应用');
    const version = {
      id: crypto.randomUUID(), number,
      idea: base?.idea || task.idea,
      title: plan?.name || (base ? task.idea.slice(0, 25) : undefined),
      ...candidate.source, data: candidate.preview.data,
      history: base ? [...(base.history || []), task.idea].slice(-5) : [],
      activity,
    };
    project.versions = [version, ...project.versions].slice(0, 5);
    project.pending = null;
    if (!base) {
      project.buildDraft = '';
      project.buildActivity = [];
    }
    activate(candidate.preview, version);
    showWorkspace('edit');
    setView('preview');
    renderHistory();
    input.value = '';
    saveProject();
    setStatus('');
  } catch (error) {
    candidate?.preview.dispose();
    failedTask = task;
    project.pending = { ...task, failed: true };
    const needsCode = error.code === 'access_code';
    if (needsCode) {
      const tried = accessCode();
      localStorage.removeItem(accessKey);
      error.message = tried ? '体验码不正确，请重新输入。' : '请输入体验码后继续。';
    } else {
      recordOutcome(task, base, '未完成');
    }
    saveProject();
    renderHistory();
    if (activePreview) {
      activePreview.frame.hidden = false;
      setArtifactAvailable(true);
      byId('saved-idea').hidden = false;
      byId('preview-placeholder').hidden = true;
    }
    setPreviewBadge(activeVersion ? '上一版本' : '', 'previous');
    const message = ['invalid_output', 'runtime'].includes(error.code)
      ? '这次没有生成可用的页面，请重试。'
      : error.message || '这次没有生成成功，请重试。';
    setStatus(activeVersion && !needsCode ? `${message} 上一次的版本仍可试用。` : message,
      { error: true, allowRetry: !needsCode, askCode: needsCode });
    if (needsCode && !activeVersion) setPlaceholder('需要体验码', '输入体验码后会继续生成这个想法。');
    else if (!activeVersion) setPlaceholder('这次没有生成成功', '你可以重试，也可以调整想法再生成。');
  } finally {
    stopProgress();
    if (!byId('waiting-plan').hidden) {
      byId('waiting-plan').hidden = true;
      byId('plan-panel').hidden = false;
    }
    setBusy(false);
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const idea = input.value.trim();
  const baseId = editing ? activeVersion?.id : undefined;
  // Submitting an unchanged failed fix must keep the error it was created for.
  const issue = failedTask?.idea === idea && failedTask.baseId === baseId ? failedTask.issue : undefined;
  generate({ idea, mode: editing ? 'edit' : 'build', baseId, ...(issue && { issue }) });
});
input.addEventListener('input', () => { inputError.textContent = ''; });
input.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!busy) form.requestSubmit();
});
for (const example of document.querySelectorAll('[data-idea]')) {
  example.addEventListener('click', () => {
    input.value = example.dataset.idea;
    inputError.textContent = '';
    input.focus();
  });
}
byId('access-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = byId('access-code').value.trim();
  if (!code || !failedTask) return;
  localStorage.setItem(accessKey, code);
  input.value = failedTask.idea;
  generate(failedTask);
});
retry.addEventListener('click', () => {
  if (!failedTask) return;
  input.value = failedTask.idea;
  generate(failedTask);
});
byId('fix-issue').addEventListener('click', () => {
  if (busy || !activeVersion || !issueMessage) return;
  generate({ idea: fixInstruction, mode: 'edit', baseId: activeVersion.id, issue: issueMessage });
});
byId('ignore-issue').addEventListener('click', hideIssue);
for (const button of document.querySelectorAll('[data-width]')) {
  button.addEventListener('click', () => {
    byId('preview-stage').classList.toggle('phone', button.dataset.width === 'phone');
    for (const item of document.querySelectorAll('[data-width]')) item.setAttribute('aria-pressed', String(item === button));
  });
}
byId('download-artifact').addEventListener('click', () => {
  const name = (activeVersion.title || 'idea-studio').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60);
  const react = isReact(activeVersion);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(react
    ? zip(projectFiles(activeVersion.files, activeVersion.title), `${slug(activeVersion.title)}-v${activeVersion.number}`)
    : new Blob([activeVersion.html], { type: 'text/html' }));
  link.download = `${name}-v${activeVersion.number}.${react ? 'zip' : 'html'}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2_000);
});
editCurrent.addEventListener('click', () => {
  if (busy || !activeVersion || editing) return;
  project.buildDraft = input.value.trim() || project.pending?.idea || '';
  project.pending = null;
  failedTask = null;
  saveProject();
  input.value = '';
  showWorkspace('edit');
  renderHistory();
  setStatus(project.buildDraft ? '已保留未完成的新需求。' : '');
  input.focus();
});
resumeBuild.addEventListener('click', () => {
  if (busy || !project.buildDraft) return;
  input.value = project.buildDraft;
  project.pending = { idea: project.buildDraft, mode: 'build' };
  saveProject();
  showWorkspace('build');
  renderHistory();
  setStatus('');
  input.focus();
});
newIdea.addEventListener('click', () => {
  showLanding();
  input.value = '';
  inputError.textContent = '';
  input.focus();
});
myProjects.addEventListener('click', () => {
  if (!busy) showLanding();
});
byId('home-link').addEventListener('click', (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (!busy) showLanding();
});
resume.addEventListener('click', () => {
  openProject(project.id);
});
window.addEventListener('popstate', () => openRoute());

await syncFromCloud();
if (cloudEnabled) byId('privacy-note').textContent = '生成的应用和数据会保存到云端，请勿填写真实账号、密码等敏感信息。';
byId('loading').hidden = true;
await openRoute();
renderProjects();
