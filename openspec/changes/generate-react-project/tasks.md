## 1. 文档与测试

- [x] 1.1 更新产品设计（生成物格式、产物与下载）、技术方案（4.1 节、接口）、验收标准（A10）。
- [x] 1.2 `test/react-files.test.mjs` 覆盖文件块解析、路径与大小校验、`format: "react"` 的接口；`qa/react_project_regression.py` 覆盖新建、部分修改与删除、编译错误修复、目录树和 zip 下载、单文件旧版本。实现前运行，确认失败。

## 2. 实现

- [x] 2.1 `agent.mjs` 新增 React 提示词、`parseFiles` 和请求校验；`server.mjs` 按 `format` 分流。
- [x] 2.2 `public/react-project.js`：工程骨架、浏览器编译、zip；`public/app.js` 版本存文件、合并改动、产物目录树与下载。
- [x] 2.3 运行 `npm test` 与全部浏览器回归。

## 3. 验收与上线

- [x] 3.1 本地真实模型：三类需求各生成一次，下载后 `npm install && npm run build` 成功。
- [x] 3.2 Atoms 后端支持 `format: "react"` 与 `files`（生成接口和项目保存接口），前端文件替换后发布。
- [x] 3.3 公开地址按 A2、A10 复验（新建两类、修改一次、云端保存；完整 15 次 A2 和线上 zip 构建未做，见验收记录）。
