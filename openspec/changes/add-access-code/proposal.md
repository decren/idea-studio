# 生成需要体验码

## Why

公开地址没有登录，任何拿到链接的人都能生成应用并消耗模型额度。只让收到说明的人使用，又不增加注册步骤，最简单的办法是体验码：由作者私下提供，浏览首页不受影响。

## What Changes

- 服务端设置 `ACCESS_CODE` 后，生成接口要求请求头 `X-Access-Code` 与之相同，否则返回 401 `access_code`，不调用模型、不扣额度。未设置时不校验。
- 前端收到 `access_code` 时在状态区显示体验码输入框，确认后保存在当前浏览器并重试原任务。
- 体验码只在服务端配置和私下发送的说明中，不进入源码、网址和日志。

## Capabilities

### Modified Capabilities

- `application-generation`：生成前校验体验码。

## Impact

`server.mjs`、`public/index.html`、`public/app.js`、`public/styles.css`、`qa/fixture.mjs`、`test/server.test.mjs`；新增 `qa/access_code_regression.py`。Atoms 后端 `/api/v1/generate` 同样校验，体验码放在后端配置中。
