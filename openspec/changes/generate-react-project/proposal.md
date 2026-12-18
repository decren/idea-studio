# 生成 React 多文件工程

## Why

评审反馈：生成并下载的是原生 JavaScript 单文件 HTML，不符合 React 多文件工程的交付要求。对标 Atoms，生成物应是可以在本机运行和构建的前端工程，并能按目录查看。

## What Changes

- 新生成的应用改为 React 18 + Vite 工程：模型编写 `src/` 下的业务代码，前端补齐固定的工程骨架。
- 模型按 `=== FILE: 路径 ===` 分隔行输出文件；修改和修复只输出改动的文件，可删除文件。
- 预览在浏览器内用 Babel 编译后交给原有沙箱，启动检查、数据保存和自动修复不变。
- 「生成产物」改为目录树和代码查看，新增「下载工程（zip）」。
- 单文件 HTML 旧版本继续可用。

## Capabilities

### Modified Capabilities

- `application-generation`：生成物格式、接口和预览编译。

## Impact

`agent.mjs`、`server.mjs`、`public/app.js`、`public/index.html`、`public/styles.css`；新增 `public/react-project.js`、`public/vendor/`（React 18.3.1 UMD、Babel standalone）；测试 `test/react-files.test.mjs`、`qa/react_project_regression.py`。Atoms 后端的生成接口和项目保存接口需要同样支持 `format: "react"` 和 `files`。
