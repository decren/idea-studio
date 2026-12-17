# 任务

## 1. 文档

- [x] 产品设计新增「项目管理」规则和 F05a，原型补充「我的项目」。
- [x] `docs/13` 写明浏览器存储、云端接口和同步规则。

## 2. 测试先行

- [x] 新增 `qa/project_list_regression.py`：新想法成新项目、打开旧项目恢复数据、刷新保持当前项目、删除二次确认、超过 10 个、旧数据迁移、云端找回和删除同步。运行一次确认因功能缺失而失败（实现前 7 个用例全部失败：找不到「我的项目」，云端仍请求 `/projects/current`）。
- [x] 把 `qa/cloud_save_regression.py`、`qa/workspace_panel_regression.py` 的云端模拟改为新接口。

## 3. 实现

- [x] `public/app.js`、`index.html`、`styles.css` 实现项目列表、切换、删除和云端同步。
- [x] Alex 按 `docs/13` 修改 `routers/idea_projects.py` 和数据表。

## 4. 验证

- [x] `npm test`、全部浏览器回归通过。
- [x] 上传前端文件并发布，在公开地址完成：两个想法成两个项目、切换、删除、清空本地后从云端找回、无痕窗口看不到。
- [x] 结果写入 `docs/09-本地验收记录.md`，同步到 GitHub。
