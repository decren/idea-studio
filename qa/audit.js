import { preparePreview } from '/preview.js';
import { runAuditEditPair } from '/audit-edit.js';

const groups = [
  {
    name: '分步与校验',
    kind: 'step',
    idea: '生成两步预约网页，按以下约定实现。第一步有文本输入 #email、按钮 #next 和提示 #feedback。点击 #next 后校验邮箱。无效时把「邮箱无效」写到 #feedback 并停在第一步。有效时显示第二步：正文中显示输入的邮箱，并显示按钮 #confirm。点击 #confirm 后，在独立可见的 #confirmation 文本区域显示「已确认」以及刚才的邮箱。所有反馈用页面文字，不用弹窗。使用最少的 HTML/CSS/JS。',
  },
  {
    name: '多视图与共享状态',
    kind: 'views',
    idea: '生成简洁的报名名单。录入页包含 id=item 的文本输入和 id=save 的保存按钮。id=report 按钮进入汇总视图，汇总内容容器 id=records，必须显示报名名称。用 localStorage 的 entries 键保存字符串数组，页面初始化读回。纯 HTML/CSS/JS，尽量不超过 100 行。',
  },
  {
    name: '录入与派生结果',
    kind: 'sum',
    idea: '生成简洁的订单金额汇总。数字输入 id=amount，添加按钮 id=add，总额显示 id=total。点击添加，把正数加入订单并立即更新总额，不接受负数。初始总额为 0。总额文字格式「合计：N」。纯 HTML/CSS/JS，尽量不超过 100 行。',
  },
];
const stageElement = document.getElementById('stage');
const output = document.getElementById('results');
const run = document.getElementById('run');

// Runs inside the same sandbox as the generated app, without access to the host DOM.
function probe(kind, token, origin, width) {
  const send = (ok, note) => parent.postMessage({ audit: token, ok, note }, origin);
  const get = (id) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`缺少控件 ${id}`);
    return element;
  };
  const expect = (value, note) => { if (!value) throw new Error(note); };
  const afterEvents = () => new Promise((resolve) => setTimeout(resolve, 30));
  function set(id, value) {
    const element = get(id);
    element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const state = () => JSON.parse(localStorage.getItem('entries') || '[]');
  addEventListener('message', async (event) => {
    if (event.source !== parent || event.origin !== origin || event.data?.audit !== token) return;
    try {
      expect(innerWidth === width, `预览宽度为 ${innerWidth}，期望 ${width}`);
      expect(document.documentElement.scrollWidth <= innerWidth, '页面出现横向溢出');
      if (kind === 'step') {
        set('email', 'invalid');
        get('next').click();
        await afterEvents();
        expect(get('feedback').innerText.includes('邮箱无效'), '缺少无效邮箱提示');
        set('email', 'demo@example.test');
        get('next').click();
        await afterEvents();
        expect(get('confirm').getClientRects().length, '有效输入未进入确认步骤');
        get('confirm').click();
        await afterEvents();
        const confirmation = document.getElementById('confirmation')?.innerText || document.body.innerText;
        expect(confirmation.includes('已确认') && confirmation.includes('demo@example.test'), `确认结果缺少状态或邮箱，实际显示：${confirmation.trim().slice(0, 100)}`);
      } else if (['views', 'edit', 'edit-followup'].includes(kind)) {
        const followup = kind === 'edit-followup';
        const existing = followup ? 'Beta' : 'Alpha';
        const added = followup ? 'Gamma' : 'Beta';
        if (kind !== 'views') {
          expect(state().includes(existing), '既有数据未恢复');
          expect(get('remove').innerText.trim() === (followup ? '删' : '删除'), '删除按钮文案不符合本轮指令');
        }
        set('item', added);
        get('save').click();
        await afterEvents();
        expect(state().includes(added), '录入后未保存');
        if (kind !== 'views') {
          set('item', existing);
          get('remove').click();
          await afterEvents();
          expect(!state().includes(existing) && state().includes(added), '删除操作没有精确更新既有记录');
        }
        get('report').click();
        await afterEvents();
        expect(get('records').getClientRects().length && get('records').innerText.includes(added), '汇总未展示录入结果');
      } else {
        set('amount', '7');
        get('add').click();
        set('amount', '-1');
        get('add').click();
        set('amount', '5');
        get('add').click();
        await afterEvents();
        expect(/合计\s*[:：]\s*12(?!\d)/.test(get('total').innerText), '总额未按有效输入计算');
      }
      send(true, '关键操作通过');
    } catch (error) {
      send(false, error.message);
    }
  }, { once: false });
}

async function check(html, kind, width = 1280, initial = []) {
  if (typeof html !== 'string') throw new Error('未收到 HTML');
  const token = crypto.randomUUID();
  const inject = `<script>(${probe.toString()})(${JSON.stringify(kind)},${JSON.stringify(token)},${JSON.stringify(location.origin)},${width});</script>`;
  const instrumented = html.replace(/<\/body\s*>/i, (end) => inject + end);
  const preview = await preparePreview({
    stage: stageElement, width, html: instrumented, initial,
    onChange() {},
  });
  preview.frame.classList.add('bench-frame');
  // Give the test its own frame dimensions before the candidate is judged.
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(Object.assign(new Error('交互检查超时'), { code: 'workflow' })), 4_000);
      function finish(error) {
        clearTimeout(timer);
        window.removeEventListener('message', receive);
        if (error) reject(error); else resolve();
      }
      function receive(event) {
        if (event.source !== preview.frame.contentWindow || event.data?.audit !== token) return;
        finish(event.data.ok ? undefined : Object.assign(new Error(event.data.note), { code: 'workflow' }));
      }
      window.addEventListener('message', receive);
      preview.frame.contentWindow.postMessage({ audit: token }, '*');
    });
    return preview.data;
  } finally {
    preview.dispose();
  }
}

async function api(stage, payload) {
  const response = await fetch('/api/generate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, stage }),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { code: data.code, candidate: data.candidate });
  return data;
}

async function attempt(group, base) {
  const start = performance.now();
  let plan;
  async function verified(info, kind, initial = []) {
    let html;
    let repaired = false;
    try {
      ({ html } = await api(base ? 'edit' : 'build', { ...info, plan }));
      return { ok: true, data: await check(html, kind, 1280, initial), html, repaired };
    } catch (error) {
      if (error.code && error.code !== 'invalid_output') return { ok: false, error: error.message };
      repaired = true;
      try {
        ({ html } = await api('repair', {
          ...info, plan, html: html || error.candidate || info.html, issue: String(error.message).slice(0, 600),
        }));
        return { ok: true, data: await check(html, kind, 1280, initial), html, repaired };
      } catch (repairError) {
        return { ok: false, error: repairError.message, repaired };
      }
    }
  }
  try {
    const info = { idea: group.idea };
    if (!base) {
      try { ({ plan } = await api('plan', info)); } catch (error) {
        if (!['invalid_plan', 'timeout'].includes(error.code)) throw error;
      }
    }
    const result = base
      ? await runAuditEditPair(base, (payload, kind, initial) => verified({ ...payload, originalIdea: groups[1].idea }, kind, initial))
      : await verified(info, group.kind);
    return { ...result, seconds: ((performance.now() - start) / 1_000).toFixed(1) };
  } catch (error) {
    return { ok: false, seconds: ((performance.now() - start) / 1_000).toFixed(1), error: error.message };
  }
}

run.addEventListener('click', async () => {
  run.disabled = true;
  output.textContent = '';
  let base;
  const selection = new URLSearchParams(location.search).get('group');
  const cases = groups.filter((group) => !selection || selection === group.kind);
  const jobs = cases.flatMap((group) => Array.from({ length: 5 }, (_, index) => ({ group, index })));
  const totals = new Map();
  const samples = new Map();
  async function worker(queue) {
    while (queue.length) {
      const { group, index, source } = queue.shift();
      const result = await attempt(group, source);
      if (result.ok && group.kind === 'views') base ||= result.html;
      if (result.ok && group.kind !== 'edit' && !samples.has(group.kind)) samples.set(group.kind, { group, html: result.html });
      const total = totals.get(group.name) || { passed: 0, count: 0 };
      total.count++;
      if (result.ok) total.passed++;
      totals.set(group.name, total);
      output.textContent += `${group.name} ${index + 1}/5 · ${result.ok ? '通过' : '失败'} · ${result.seconds} 秒${result.repaired ? ' · 已尝试修复' : ''}${result.error ? ` · ${result.error}` : ''}\n`;
    }
  }
  await Promise.all([worker(jobs), worker(jobs)]);
  if (base && (!selection || selection === 'views')) {
    const group = { name: '修改与既有数据', kind: 'edit' };
    const edits = Array.from({ length: 5 }, (_, index) => ({ group, index, source: base }));
    await Promise.all([worker(edits), worker(edits)]);
  } else if (!selection || selection === 'views') {
    output.textContent += '未找到通过验收的可修改应用，修改批次未运行。\n';
  }
  for (const [name, result] of totals) output.textContent += `\n${name}通过率 ${result.passed}/${result.count}`;
  for (const { group, html } of samples.values()) {
    for (const width of [375, 1280]) {
      try {
        await check(html, group.kind, width);
        output.textContent += `\n${group.name} ${width}px · 布局与关键操作通过`;
      } catch (error) {
        output.textContent += `\n${group.name} ${width}px · 失败 · ${error.message}`;
      }
    }
  }
  output.textContent += '\n验收运行结束';
  run.disabled = false;
});
