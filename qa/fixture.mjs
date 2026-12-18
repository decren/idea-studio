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

let edits = 0;
createAppServer({
  allowDemos: true,
  accessCode: process.env.ACCESS_CODE,
  runModel: async (stage) => {
    if (stage === 'plan') return plan;
    if (stage === 'edit') return render(`活动记录 修改 ${++edits}`);
    return render(stage === 'repair' ? '活动记录 修复成功' : '活动记录 初版');
  },
}).listen(4320, '127.0.0.1', () => console.log('Browser workflow fixture · http://127.0.0.1:4320/'));
