// Writes content digests into asset references so a CDN that caches old files
// cannot serve them after a release. Usage: node deploy/stamp-assets.mjs [public-dir]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(process.argv[2] || fileURLToPath(new URL('../public', import.meta.url)));
const read = (name) => readFileSync(join(dir, name), 'utf8');
const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 10);

function rewrite(name, pattern, replacement) {
  const before = read(name);
  if (!pattern.test(before)) throw new Error(`${name}: reference not found for ${pattern}`);
  const after = before.replace(pattern, replacement);
  if (after !== before) writeFileSync(join(dir, name), after);
}

// app.js embeds preview.js's digest, so it must be stamped before its own digest is taken.
rewrite('app.js', /from '\.\/preview\.js(?:\?v=[0-9a-f]+)?'/, `from './preview.js?v=${digest(read('preview.js'))}'`);
rewrite('app.js', /from '\.\/react-project\.js(?:\?v=[0-9a-f]+)?'/, `from './react-project.js?v=${digest(read('react-project.js'))}'`);
rewrite('index.html', /href="\.\/styles\.css(?:\?v=[0-9a-f]+)?"/, `href="./styles.css?v=${digest(read('styles.css'))}"`);
rewrite('index.html', /src="\.\/app\.js(?:\?v=[0-9a-f]+)?"/, `src="./app.js?v=${digest(read('app.js'))}"`);
console.log(`已更新 ${dir} 中的静态文件版本`);
