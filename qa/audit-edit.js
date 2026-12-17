const initialEdit = '增加删除名称的能力。新增 id=remove 按钮，文字为「删除」，点击时删除当前 id=item 输入的同名记录。保留 id=item、id=save、id=report、id=records，持续用 localStorage 的 entries 键保存字符串数组，保留既有数据。';
const followup = '再把刚加的那个按钮文案缩成一个字：删。其他功能、控件和数据保持原样。';

export async function runAuditEditPair(base, edit) {
  const first = await edit({ idea: initialEdit, html: base }, 'edit', [['entries', '["Alpha"]']]);
  if (!first.ok) return first;
  const second = await edit({ idea: followup, html: first.html, history: [initialEdit] }, 'edit-followup', first.data);
  return { ...second, repaired: first.repaired || second.repaired };
}
