import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 10);
const read = (dir, name) => readFileSync(join(dir, 'public', name), 'utf8');

function references(dir) {
  const html = read(dir, 'index.html');
  const app = read(dir, 'app.js');
  return {
    styles: html.match(/href="\.\/styles\.css\?v=([0-9a-f]{10})"/)?.[1],
    app: html.match(/src="\.\/app\.js\?v=([0-9a-f]{10})"/)?.[1],
    preview: app.match(/from '\.\/preview\.js\?v=([0-9a-f]{10})'/)?.[1],
  };
}

test('asset references carry the content digest of the file they load', () => {
  const found = references(root);
  assert.equal(found.styles, digest(read(root, 'styles.css')), 'styles.css version is stale; run npm run stamp');
  assert.equal(found.preview, digest(read(root, 'preview.js')), 'preview.js version is stale; run npm run stamp');
  assert.equal(found.app, digest(read(root, 'app.js')), 'app.js version is stale; run npm run stamp');
});

test('stamp follows content changes and is stable when nothing changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stamp-'));
  cpSync(join(root, 'public'), join(dir, 'public'), { recursive: true });
  const run = () => execFileSync(process.execPath, [join(root, 'deploy/stamp-assets.mjs'), join(dir, 'public')]);
  run();
  const first = references(dir);
  const html = read(dir, 'index.html');
  run();
  assert.equal(read(dir, 'index.html'), html, 'a second run must not change anything');

  writeFileSync(join(dir, 'public/preview.js'), read(dir, 'preview.js') + '\n// changed\n');
  run();
  const second = references(dir);
  assert.notEqual(second.preview, first.preview);
  assert.notEqual(second.app, first.app, 'app.js digest must follow its new preview.js reference');
  assert.equal(second.styles, first.styles);
  assert.equal(second.app, digest(read(dir, 'app.js')));
});
