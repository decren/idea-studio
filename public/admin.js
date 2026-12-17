const byId = (id) => document.getElementById(id);
const login = byId('login');
const settings = byId('settings');
const status = byId('admin-status');
let credential = '';

async function api(method, path, data) {
  const response = await fetch(path, {
    method, cache: 'no-store', credentials: 'omit',
    headers: { Authorization: `Bearer ${credential}`, ...(data && { 'Content-Type': 'application/json' }) },
    ...(data && { body: JSON.stringify(data) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '请求失败。');
  return result;
}

function render(config) {
  byId('provider').textContent = `当前生效：${config.provider === 'ollama' ? '本地 Ollama' : '云端模型网关'}`;
  const gateway = byId('gateway');
  gateway.replaceChildren(new Option('选择已授权的网关', ''));
  for (const url of config.allowedGateways) gateway.add(new Option(url, url));
  gateway.value = config.baseUrl;
  byId('model').value = config.model;
  byId('context').value = config.contextBudget;
  byId('output').value = config.outputBudget;
  byId('key').value = '';
  settings.elements.clearKey.checked = false;
  byId('key-status').textContent = config.keyConfigured ? '· 已配置' : '· 未配置';
  login.hidden = true;
  settings.hidden = false;
  byId('logout').hidden = false;
}

function values() {
  const data = Object.fromEntries(new FormData(settings));
  return { ...data, contextBudget: Number(data.contextBudget), outputBudget: Number(data.outputBudget), clearKey: data.clearKey === 'on' };
}

login.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = login.querySelector('button');
  submit.disabled = true;
  credential = byId('token').value;
  byId('token').value = '';
  try {
    render(await api('GET', '/api/admin/model'));
    status.textContent = '';
  } catch (error) {
    credential = '';
    status.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

async function configure(testing) {
  if (!settings.reportValidity()) return;
  const buttons = [...settings.querySelectorAll('button'), byId('logout')];
  for (const button of buttons) button.disabled = true;
  status.textContent = testing ? '正在测试连接…' : '正在保存…';
  try {
    if (testing) {
      await api('POST', '/api/admin/model/test', values());
      status.textContent = '连接成功。';
    } else {
      render(await api('PUT', '/api/admin/model', values()));
      status.textContent = '设置已保存。下一次生成将使用新设置。';
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

settings.addEventListener('submit', (event) => {
  event.preventDefault();
  configure(false);
});
byId('probe').addEventListener('click', () => configure(true));
byId('logout').addEventListener('click', () => location.reload());
