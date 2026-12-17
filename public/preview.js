export const DATA_LIMIT = 100 * 1024;
const measure = new TextEncoder();

export function validData(entries) {
  return Array.isArray(entries) &&
    entries.every((entry) => Array.isArray(entry) && entry.length === 2 && entry.every((value) => typeof value === 'string')) &&
    measure.encode(JSON.stringify(entries)).length <= DATA_LIMIT;
}

// Serialized into the isolated frame before any app script runs.
function bootstrap({ token, initial, limit }) {
  const emit = (type, data) => parent.postMessage({ token, type, data }, '*');
  const items = new Map(initial);
  const update = (copy) => {
    const entries = [...copy];
    if (new TextEncoder().encode(JSON.stringify(entries)).length > limit) {
      throw new DOMException('App storage limit exceeded', 'QuotaExceededError');
    }
    items.clear();
    for (const [key, value] of copy) items.set(key, value);
    emit('data', entries);
  };
  const methods = {
    key(index) { return [...items.keys()][index] ?? null; },
    getItem(key) { return items.get(String(key)) ?? null; },
    setItem(key, value) {
      const copy = new Map(items);
      copy.set(String(key), String(value));
      update(copy);
    },
    removeItem(key) {
      const copy = new Map(items);
      copy.delete(String(key));
      update(copy);
    },
    clear() { update(new Map()); },
  };
  const storage = new Proxy(methods, {
    get(target, key) {
      if (key === 'length') return items.size;
      if (Object.hasOwn(target, key)) return target[key];
      return items.get(key);
    },
    set(_, key, value) { methods.setItem(key, value); return true; },
    deleteProperty(_, key) { methods.removeItem(key); return true; },
  });
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: false });

  let failed = false;
  function fail(message) {
    failed = true;
    emit('error', String(message).slice(0, 700));
  }
  addEventListener('error', (event) => {
    if (event.message) fail(event.message);
  });
  addEventListener('unhandledrejection', (event) => fail(event.reason?.message || event.reason || 'Unhandled promise'));
  addEventListener('DOMContentLoaded', () => {
    function inspect() {
      if (failed) return;
      if (!innerWidth || !innerHeight) {
        addEventListener('resize', inspect, { once: true });
        return;
      }
      const visible = (element) => {
        const style = getComputedStyle(element);
        return style.visibility === 'visible' && element.getClientRects().length > 0;
      };
      const controls = document.querySelectorAll('button,input:not([type=hidden]),select,textarea,a[href],[role=button],[contenteditable=true]');
      const hasContent = document.body?.innerText.trim() || [...document.querySelectorAll('img,canvas,svg')].some(visible);
      if (!hasContent || ![...controls].some((element) => !element.disabled && visible(element))) {
        fail('Preview must show visible content and an enabled control');
        return;
      }
      emit('ready');
    }
    setTimeout(inspect, 1_000);
  }, { once: true });
}

function makeDocument(html, token, initial) {
  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";
  const data = JSON.stringify({ token, initial, limit: DATA_LIMIT }).replace(/</g, '\\u003c');
  const injection = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">
<script>(${bootstrap.toString()})(${data});</script>`;
  const opening = /^(?:<!doctype[^>]*>\s*)?<html\b[^>]*>/i;
  const head = /^(?:<!doctype[^>]*>\s*)?<html\b[^>]*>(?:\s|<!--[\s\S]*?-->)*<head\b[^>]*>/i;
  if (head.test(html)) return html.replace(head, (match) => match + injection);
  return html.replace(opening, (match) => `${match}<head>${injection}</head>`);
}

export function preparePreview({ stage, html, initial, onChange, onError, width }) {
  const token = crypto.randomUUID();
  const frame = document.createElement('iframe');
  frame.title = '生成的应用';
  frame.className = 'preview-frame staging';
  if (width) frame.style.width = `${width}px`;
  frame.inert = true;
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  const result = { frame, data: initial, activate, dispose };
  let active = false;
  let settled = false;
  let timeout;
  let observer;
  let started = false;
  let resolveReady;
  let rejectReady;

  function dispose() {
    stopWatching();
    window.removeEventListener('message', onMessage);
    frame.remove();
  }

  function stopWatching() {
    clearTimeout(timeout);
    observer?.disconnect();
    document.removeEventListener('visibilitychange', checkLayout);
  }

  function checkLayout() {
    if (settled) return;
    // Reading the mounted iframe's bounds flushes pending ancestor layout.
    const { width, height } = frame.getBoundingClientRect();
    if (!width || !height || document.visibilityState === 'hidden') {
      clearTimeout(timeout);
      timeout = undefined;
      return;
    }
    if (!started) {
      started = true;
      frame.srcdoc = makeDocument(html, token, initial);
    }
    timeout ??= setTimeout(() => fail('Preview did not respond within five seconds of visible layout'), 5_000);
  }

  function activate() {
    active = true;
    frame.classList.remove('staging');
    frame.inert = false;
  }

  function fail(message) {
    if (settled) return;
    settled = true;
    dispose();
    rejectReady(new Error(message));
  }

  function onMessage(event) {
    if (event.source !== frame.contentWindow || event.data?.token !== token) return;
    const { type, data } = event.data;
    if (type === 'data' && validData(data)) {
      result.data = data;
      if (active) onChange(result, data);
    } else if (type === 'error' && typeof data === 'string') {
      if (settled) onError?.(result, data.slice(0, 700));
      else fail(data.slice(0, 700));
    } else if (type === 'ready' && !settled) {
      settled = true;
      stopWatching();
      resolveReady(result);
    }
  }

  return new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
    window.addEventListener('message', onMessage);
    stage.append(frame);
    observer = new ResizeObserver(checkLayout);
    observer.observe(frame);
    document.addEventListener('visibilitychange', checkLayout);
    checkLayout();
  });
}
