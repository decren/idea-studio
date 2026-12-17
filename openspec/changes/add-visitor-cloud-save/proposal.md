# 访客云端保存

## Why

Atoms 版的项目和版本只存在浏览器里，清除本地存储就会丢失，浏览器配额也限制了保存量。先用不需要登录的访客编号把项目保存到 Atoms 数据库，为以后的登录和跨设备找回做准备。

## What Changes

- 后端签发 HttpOnly 访客 Cookie，按其摘要在数据库保存每个访客的一个项目。
- 新增 `GET/PUT /api/v1/projects/current`，带校验、大小限制和写入限流。
- 前端在本地保存后延迟上传，打开时比较 `savedAt` 选用较新的数据；云端故障时退回本地。
- 前端根据运行路径选择 `/api/v1` 或 `/api` 前缀，样式和脚本改为相对路径，同一份文件可直接上传 Atoms。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `workspace-persistence`：增加云端保存与恢复。

## Impact

`public/app.js`、`public/index.html`，新增浏览器测试 `qa/cloud_save_regression.py`。Atoms 项目新增数据表和后端接口。自建 Node 版不提供项目接口，前端会退回本地保存。
