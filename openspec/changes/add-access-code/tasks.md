## 1. 文档与测试

- [x] 1.1 更新产品设计（体验码规则）和技术方案（401 `access_code`、风险表）。
- [x] 1.2 `test/server.test.mjs` 增加体验码用例，`qa/access_code_regression.py` 覆盖输入后重试和刷新后不再询问；实现前运行，确认失败。

## 2. 实现

- [x] 2.1 `server.mjs` 读取 `ACCESS_CODE`，常量时间比较；`qa/fixture.mjs` 支持体验码。
- [x] 2.2 前端在请求中带上保存的体验码，收到 `access_code` 时显示输入框并重试。
- [x] 2.3 运行 `npm test` 和全部浏览器回归。

## 3. Atoms 上线

- [ ] 3.1 Alex 在 `/api/v1/generate` 增加同样的校验（体验码放在后端配置），替换前端文件并核对 sha256。
- [ ] 3.2 发布后在公开地址验证：不带体验码 401 且不扣额度，带体验码可以生成，页面输入后能继续。

## 测试先行记录（2026-12-18）

- 实现前：`node --test test/server.test.mjs` 新用例失败（期望 401，实际 200）；`qa/access_code_regression.py` 两个用例都失败（未显示体验码输入框；请求未带 `X-Access-Code`）。
- 实现后：`npm test` 27/27，`qa/access_code_regression.py` 2/2，其余 9 个浏览器回归全部通过。
