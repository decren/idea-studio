import { createAppServer } from '../server.mjs';

const plan = JSON.stringify({ name: '活动记录', features: ['录入到共享状态'], checks: ['保存后能看到记录'] });
const render = (caption) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>活动记录</title></head>
<body><h1>${caption}</h1><label for="record">名称</label><input id="record"><button type="button" id="add">保存</button><ul id="list"></ul>
<script>
const records = JSON.parse(localStorage.getItem('records') || '[]');
const list = document.getElementById('list');
function render() {
  list.replaceChildren(...records.map(text => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
}
document.getElementById('add').onclick = () => {
  const input = document.getElementById('record');
  if (!input.value.trim()) return;
  records.push(input.value.trim());
  localStorage.setItem('records', JSON.stringify(records));
  input.value = '';
  render();
};
render();
</script></body></html>`;

// The same app as a React project, for requests that ask for one.
const project = (caption) => `<file path="src/App.jsx">
import { useState } from 'react';

export default function App() {
  const [records, setRecords] = useState(() => JSON.parse(localStorage.getItem('records') || '[]'));
  const [text, setText] = useState('');
  const add = () => {
    if (!text.trim()) return;
    const next = [...records, text.trim()];
    localStorage.setItem('records', JSON.stringify(next));
    setRecords(next);
    setText('');
  };
  return (
    <main>
      <h1>${caption}</h1>
      <label htmlFor="record">名称</label>
      <input id="record" value={text} onChange={(event) => setText(event.target.value)} />
      <button type="button" id="add" onClick={add}>保存</button>
      <ul id="list">{records.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </main>
  );
}
</file>
<file path="src/index.css">
body { font-family: sans-serif; }
</file>`;

let edits = 0;
createAppServer({
  allowDemos: true,
  accessCode: process.env.ACCESS_CODE,
  runModel: async (stage, messages) => {
    if (stage === 'plan') return plan;
    const make = messages[0].content.includes('=== FILE: ') ? project : render;
    if (stage === 'edit') return make(`活动记录 修改 ${++edits}`);
    return make(stage === 'repair' ? '活动记录 修复成功' : '活动记录 初版');
  },
}).listen(4320, '127.0.0.1', () => console.log('Browser workflow fixture · http://127.0.0.1:4320/'));
