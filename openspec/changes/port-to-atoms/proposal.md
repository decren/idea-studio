# 部署到 Atoms 平台

## Why

Atoms 发布可以作为交付地址。Atoms 生成的应用是 React + Vite 项目，后端由 Atoms 云提供，不能直接运行现有的 `server.mjs`，需要按平台能力改造，并先确认平台能支撑生成所需的请求时长。

## What Changes

- 先做最小接口验证：后端能调用模型、单次请求时长、密钥不进浏览器。
- 现有前端作为静态页面放入 Atoms 项目，只把三处绝对路径改成相对路径。
- 在 Atoms 云后端实现同样的 `POST /api/generate` 接口和四个阶段，防刷计数改用数据库。
- 在预览中完成验收后发布到 `*.pub.atoms.world`。

## Capabilities

### New Capabilities

- `atoms-hosting`：在 Atoms 平台运行和发布 Idea Studio。

### Modified Capabilities

无。

## Impact

新增文档 `docs/13-Atoms部署改造方案.md`。本仓库代码暂不改动；Atoms 项目中的改动由平台智能体完成。本地 Node 版本不受影响。
