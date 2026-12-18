// Generated React projects: the model writes src/ files; this module adds the Vite scaffold,
// compiles the project into one self-contained HTML document for the sandboxed preview, and zips it.
const REACT_VERSION = '18.3.1';
const SCAFFOLD = new Set(['package.json', 'vite.config.js', 'index.html', 'README.md', 'src/main.jsx']);
const PACKAGES = { react: 'React', 'react-dom': 'ReactDOM', 'react-dom/client': 'ReactDOM' };

export const isReact = (version) => Array.isArray(version?.files);

export function validFiles(files) {
  return Array.isArray(files) && files.length > 0 && files.length <= 24 &&
    files.every((file) => typeof file?.path === 'string' && /^src\/[\w./-]+$/.test(file.path) &&
      !file.path.includes('..') && typeof file.content === 'string');
}

export function slug(name) {
  const ascii = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return ascii.slice(0, 40) || 'react-app';
}

export function mergeFiles(base, changed = [], deleted = []) {
  const files = new Map((base || []).map((file) => [file.path, file.content]));
  for (const path of deleted) files.delete(path);
  for (const file of changed) files.set(file.path, file.content);
  return [...files].map(([path, content]) => ({ path, content }));
}

function scaffold(name) {
  const title = String(name || 'React 应用').replace(/[<>&"]/g, '');
  return [
    { path: 'package.json', content: `${JSON.stringify({
      name: slug(name), private: true, version: '0.1.0', type: 'module',
      scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
      dependencies: { react: REACT_VERSION, 'react-dom': REACT_VERSION },
      devDependencies: { '@vitejs/plugin-react': '^4.3.4', vite: '^5.4.11' },
    }, null, 2)}\n` },
    { path: 'vite.config.js', content: "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n\nexport default defineConfig({\n  plugins: [react()],\n});\n" },
    { path: 'index.html', content: `<!doctype html>\n<html lang="zh-CN">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>${title}</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.jsx"></script>\n  </body>\n</html>\n` },
    { path: 'README.md', content: `# ${title}\n\n由 Idea Studio 生成的 React ${REACT_VERSION} + Vite 工程。\n\n\`\`\`bash\nnpm install\nnpm run dev     # 本地开发\nnpm run build   # 构建到 dist/\n\`\`\`\n\n- 入口：\`src/main.jsx\` 渲染 \`src/App.jsx\`\n- 组件：\`src/components/\`\n- 数据保存在浏览器的 localStorage 中\n` },
    { path: 'src/main.jsx', content: "import { StrictMode } from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App.jsx';\nimport './index.css';\n\ncreateRoot(document.getElementById('root')).render(\n  <StrictMode>\n    <App />\n  </StrictMode>,\n);\n" },
  ];
}

// Every file of the project: the fixed scaffold first, then the model's files sorted by path.
export function projectFiles(files, name) {
  const own = files.filter((file) => !SCAFFOLD.has(file.path)).sort((a, b) => a.path.localeCompare(b.path));
  if (!own.some((file) => file.path === 'src/index.css')) own.push({ path: 'src/index.css', content: '' });
  return [...scaffold(name), ...own];
}

let babel;
function loadBabel() {
  babel ??= new Promise((resolve, reject) => {
    if (window.Babel) { resolve(window.Babel); return; }
    const script = document.createElement('script');
    script.src = new URL('./vendor/babel.min.js', import.meta.url).href;
    script.onload = () => resolve(window.Babel);
    script.onerror = () => { babel = undefined; reject(new Error('编译器加载失败，请检查网络后重试。')); };
    document.head.append(script);
  });
  return babel;
}

const runtime = {};
async function vendor(name) {
  runtime[name] ??= fetch(new URL(`./vendor/${name}`, import.meta.url)).then((response) => {
    if (!response.ok) throw new Error('运行库加载失败，请检查网络后重试。');
    return response.text();
  }).catch((error) => { delete runtime[name]; throw error; });
  return runtime[name];
}

function dirname(path) { return path.slice(0, path.lastIndexOf('/') + 1); }

function normalize(path) {
  const parts = [];
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function resolve(from, specifier, paths) {
  const target = normalize(dirname(from) + specifier);
  return ['', '.jsx', '.js', '.json', '/index.jsx', '/index.js'].map((suffix) => target + suffix).find((path) => paths.has(path));
}

const inline = (code) => code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

// Compiles the project into one HTML document. Errors name the file so the repair step can fix it.
export async function compile(files, name) {
  const [Babel, react, reactDom] = await Promise.all([loadBabel(), vendor('react.production.min.js'), vendor('react-dom.production.min.js')]);
  const all = projectFiles(files, name).filter((file) => file.path.startsWith('src/'));
  const paths = new Map(all.map((file) => [file.path, file]));
  const modules = [];
  for (const { path, content } of all) {
    let body;
    if (path.endsWith('.css')) {
      body = `const style = document.createElement('style'); style.dataset.file = ${JSON.stringify(path)}; style.textContent = ${JSON.stringify(content)}; document.head.append(style);`;
    } else if (path.endsWith('.json')) {
      try { JSON.parse(content); } catch (error) { throw new Error(`${path}: JSON 格式错误 ${error.message}`); }
      body = `module.exports = ${content};`;
    } else {
      let code;
      try {
        code = Babel.transform(content, { filename: path, sourceType: 'module', presets: [['react', { runtime: 'classic' }]],
          plugins: ['transform-modules-commonjs'] }).code;
      } catch (error) {
        throw new Error(`${path}: ${String(error.message).replace(/^\/?[\w./-]+:\s*/, '').split('\n')[0]}`);
      }
      const map = {};
      for (const [, specifier] of code.matchAll(/\brequire\("([^"]+)"\)/g)) {
        if (PACKAGES[specifier]) continue;
        if (!specifier.startsWith('.')) {
          throw new Error(`${path}: 不能使用 ${specifier}，只能引用 react、react-dom 和工程内的文件`);
        }
        const target = resolve(path, specifier, paths);
        if (!target) throw new Error(`${path}: 找不到 ${specifier}`);
        map[specifier] = target;
      }
      body = `const map = ${JSON.stringify(map)};\nconst req = (s) => require(map[s] || s);\n(function (require) {\n${code}\n})(req);`;
    }
    modules.push(`${JSON.stringify(path)}: function (module, exports, require, React) {\n${body}\n}`);
  }
  const loader = `(() => {
  const packages = ${JSON.stringify(PACKAGES)};
  const factories = {\n${modules.join(',\n')}\n};
  const cache = {};
  function require(path) {
    if (packages[path]) return window[packages[path]];
    if (cache[path]) return cache[path].exports;
    const module = cache[path] = { exports: {} };
    try {
      factories[path](module, module.exports, require, window.React);
    } catch (error) {
      error.message = path + ': ' + error.message;
      throw error;
    }
    return module.exports;
  }
  require('src/main.jsx');
})();`;
  const title = String(name || 'React 应用').replace(/[<>&"]/g, '');
  return `<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head><body><div id="root"></div>
<script>${inline(react)}</script>
<script>${inline(reactDom)}</script>
<script>${inline(loader)}</script>
</body></html>`;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// A stored (uncompressed) zip with UTF-8 names; every file sits under `root/`.
export function zip(files, root) {
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(`${root}/${file.path}`);
    const data = encoder.encode(file.content);
    const crc = crc32(data);
    const header = (size) => {
      const view = new DataView(new ArrayBuffer(size));
      return view;
    };
    const local = header(30);
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, 0x0021, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const entry = header(46);
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(14, 0x0021, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((total, part) => total + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
