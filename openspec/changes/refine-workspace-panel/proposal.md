# 优化工作台左栏和产物入口

## Why

首次生成失败时，工作台看起来没有输入框（想法被填回一张卡片），「生成产物」按钮也消失，用户不知道还能改需求、看源码。同一指令每次重试失败都记一条，调整记录被重复内容占满。

## What Changes

- 输入框固定在左栏底部，左栏其余内容在上方滚动；手机宽度下输入框紧跟预览。
- 「生成产物」按钮在工作台一直显示，没有可查看的版本时置灰并说明原因。
- 同一指令连续失败合并为一条，显示尝试次数。

## Capabilities

### New Capabilities

- `workspace-layout`：工作台输入框位置、产物入口和调整记录。

### Modified Capabilities

无。

## Impact

`public/index.html`、`public/app.js`、`public/styles.css`，新增浏览器测试 `qa/workspace_panel_regression.py`，调整 `qa/persistence_regression.py` 中「生成新想法时产物入口隐藏」的断言为置灰。Atoms 版需重新上传这三个文件并发布。
