import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FILES_LIMIT, modelMessages, parseFiles, validateRequest } from '../agent.mjs';
import { createStageHandler } from '../server.mjs';

const app = 'import Counter from \'./components/Counter.jsx\';\nexport default function App() {\n  return <Counter />;\n}\n';
const counter = 'export default function Counter() {\n  return <button type="button">加一</button>;\n}\n';
const output = `好的，下面是工程：
<file path="src/App.jsx">
${app}</file>
<file path="src/components/Counter.jsx">
\`\`\`jsx
${counter}\`\`\`
</file>
<file path="src/index.css">
body { margin: 0; }
</file>`;

test('parses file blocks, strips fences and collects deletions', () => {
  const result = parseFiles(`${output}\n<delete path="src/components/Old.jsx"/>`);
  assert.deepEqual(result.files.map((file) => file.path), ['src/App.jsx', 'src/components/Counter.jsx', 'src/index.css']);
  assert.equal(result.files[0].content, app);
  assert.equal(result.files[1].content, counter);
  assert.deepEqual(result.deleted, ['src/components/Old.jsx']);
});

test('rejects unsafe paths, unknown extensions, too many files and oversized output', () => {
  const block = (path, content = 'x') => `<file path="${path}">\n${content}\n</file>`;
  for (const path of ['../App.jsx', 'src/../x.jsx', '/src/App.jsx', 'public/App.jsx', 'src/App.ts', 'src/a b.jsx']) {
    assert.equal(parseFiles(block(path)), null, path);
  }
  assert.equal(parseFiles('no files here'), null);
  assert.equal(parseFiles(Array.from({ length: 25 }, (_, i) => block(`src/f${i}.js`)).join('\n')), null);
  assert.equal(parseFiles(block('src/App.jsx', 'x'.repeat(FILES_LIMIT + 1))), null);
});

test('validates React requests and sends the current files to the model', () => {
  const files = [{ path: 'src/App.jsx', content: app }];
  assert.equal(validateRequest({ stage: 'edit', idea: '改', format: 'react' }), null);
  assert.equal(validateRequest({ stage: 'edit', idea: '改', format: 'react', files: [{ path: '../x.js', content: '' }] }), null);
  const payload = validateRequest({ stage: 'edit', idea: '加一个重置按钮', format: 'react', files });
  assert.ok(payload);
  const [system, user] = modelMessages(payload);
  assert.match(system.content, /React/);
  assert.match(system.content, /=== FILE: /);
  assert.match(user.content, /=== FILE: src\/App.jsx ===/);
  assert.doesNotMatch(system.content, /<!doctype html>/i);
});

test('React build returns files, rejects output without App.jsx and keeps legacy HTML', async () => {
  const replies = [output, '<file path="src/Other.jsx">\nexport default 1;\n</file>',
    '<!doctype html><html><head></head><body><button>开始</button></body></html>'];
  const handle = createStageHandler({ limit: async () => 'allowed', runModel: async () => replies.shift() });
  const built = await handle({ stage: 'build', idea: '计数器', format: 'react' });
  assert.equal(built.status, 200);
  assert.deepEqual(built.body.files.map((file) => file.path), ['src/App.jsx', 'src/components/Counter.jsx', 'src/index.css']);
  const missing = await handle({ stage: 'build', idea: '计数器', format: 'react' });
  assert.equal(missing.status, 422);
  assert.equal(missing.body.code, 'invalid_output');
  const legacy = await handle({ stage: 'build', idea: '计数器' });
  assert.equal(legacy.status, 200);
  assert.match(legacy.body.html, /^<!doctype html>/);
});

test('React edit returns only the changed files and deletions', async () => {
  const handle = createStageHandler({ limit: async () => 'allowed',
    runModel: async () => `<file path="src/components/Counter.jsx">\n${counter}</file>\n<delete path="src/index.css"/>` });
  const result = await handle({ stage: 'edit', idea: '去掉样式', format: 'react',
    files: [{ path: 'src/App.jsx', content: app }, { path: 'src/index.css', content: 'body{}' }] });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.files.map((file) => file.path), ['src/components/Counter.jsx']);
  assert.deepEqual(result.body.deleted, ['src/index.css']);
});

test('parses plain-text file markers, which the model cannot mistake for tool calls', () => {
  const result = parseFiles(`=== FILE: src/App.jsx ===\n${app}=== END FILE ===\n\n=== FILE: src/components/Counter.jsx ===\n${counter}=== END FILE ===\n=== DELETE: src/old.js ===`);
  assert.deepEqual(result.files.map((file) => file.path), ['src/App.jsx', 'src/components/Counter.jsx']);
  assert.equal(result.files[0].content, app);
  assert.deepEqual(result.deleted, ['src/old.js']);
  const payload = validateRequest({ stage: 'edit', idea: '改', format: 'react', files: [{ path: 'src/App.jsx', content: app }] });
  const [system, user] = modelMessages(payload);
  assert.match(system.content, /=== FILE: src\/\.\.\. ===/);
  assert.doesNotMatch(system.content, /<file/);
  assert.match(user.content, /=== FILE: src\/App.jsx ===/);
});

test('an incomplete React build returns the complete files as the repair candidate', async () => {
  const handle = createStageHandler({ limit: async () => 'allowed',
    runModel: async () => `=== FILE: src/index.css ===\nbody{}\n=== END FILE ===\n=== FILE: src/components/Counter.jsx ===\n${counter}=== END FILE ===\n=== FILE: src/App.jsx` });
  const result = await handle({ stage: 'build', idea: '计数器', format: 'react' });
  assert.equal(result.status, 422);
  assert.deepEqual(result.body.candidate.map((file) => file.path), ['src/index.css', 'src/components/Counter.jsx']);
  assert.match(result.body.error, /src\/App.jsx/);
});
