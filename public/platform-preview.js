function frameRpc(token) {
  let number = 0;
  const pending = new Map();
  window.addEventListener('message', (event) => {
    const result = event.data;
    if (event.source !== parent || result?.token !== token || !pending.has(result.id)) return;
    const { resolve, reject, timeout } = pending.get(result.id);
    pending.delete(result.id);
    clearTimeout(timeout);
    if (result.error) reject(new Error(result.error));
    else resolve(result.value);
  });

  function call(action, input) {
    return new Promise((resolve, reject) => {
      const id = ++number;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error('请求超时，请稍后重试。'));
      }, 10_000);
      pending.set(id, { resolve, reject, timeout });
      parent.postMessage({ token, id, action, input }, '*');
    });
  }

  Object.defineProperty(window, 'atomsRecords', {
    value: Object.freeze({ list: () => call('list'), add: (data, key) => call('add', { data, key }) }),
  });
}

export function mountPlatformPreview(sandbox, html, recordsUrl) {
  const token = crypto.randomUUID();
  const frame = document.createElement('iframe');
  frame.title = '应用预览';
  frame.inert = true;
  frame.addEventListener('load', () => { frame.inert = false; }, { once: true });
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  const bridge = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"><script>(${frameRpc.toString()})(${JSON.stringify(token)})</script>`;
  const head = /^(?:<!doctype[^>]*>\s*)?<html\b[^>]*>\s*<head\b[^>]*>/i;
  frame.srcdoc = head.test(html) ? html.replace(head, match => match + bridge) :
    html.replace(/^(?:<!doctype[^>]*>\s*)?<html\b[^>]*>/i, match => match + '<head>' + bridge + '</head>');

  async function onMessage(event) {
    const message = event.data;
    if (event.source !== frame.contentWindow || message?.token !== token ||
      !Number.isInteger(message.id) || !['list', 'add'].includes(message.action)) return;
    const reply = { token, id: message.id };
    try {
      const body = message.action === 'add' ? JSON.stringify(message.input) : undefined;
      if (body && new TextEncoder().encode(body).length > 17_000) throw new Error('记录内容超出限制。');
      const response = await fetch(recordsUrl, body ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      } : undefined);
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || '记录服务暂时不可用。');
      reply.value = value;
    } catch (error) {
      reply.error = error.message;
    }
    if (frame.isConnected) frame.contentWindow.postMessage(reply, '*');
  }
  window.addEventListener('message', onMessage);
  sandbox.replaceChildren(frame);
  return () => {
    window.removeEventListener('message', onMessage);
    frame.remove();
  };
}
