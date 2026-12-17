# 项目管理（多项目列表）

## Why

现在每个浏览器只有一个项目：新想法和旧想法的版本混在同一个最多 5 个的列表里，用户找不到以前做过的应用和对应的调整记录。用户反馈「生成完刷新后看不到历史项目，不知道之前说了什么」。

## What Changes

- 每个新想法自动成为独立项目，有自己的版本、应用数据和调整记录。
- 首页新增「我的项目」，按最近更新列出最多 10 个项目，可打开、删除（二次确认）。
- 浏览器存储：当前项目仍在 `idea-workshop.projects.v2`，其他项目放在 `idea-workshop.archive.v1`。
- Atoms 云端改为按项目保存：`GET /projects`、`GET/PUT/DELETE /projects/{id}`，替换 `/projects/current`（后端由 Alex 修改）。
- 不做：登录注册、重命名、搜索、跨访客共享。

## Capabilities

### Modified Capabilities

- `workspace-persistence`：新增多项目保存与切换、云端按项目保存。

## Impact

`public/app.js`、`public/index.html`、`public/styles.css`；新增 `qa/project_list_regression.py`，调整 `qa/cloud_save_regression.py` 和 `qa/workspace_panel_regression.py` 的云端接口模拟；Atoms 后端 `routers/idea_projects.py` 和数据表。本地 Node 版本没有云端接口，只保存在浏览器。
