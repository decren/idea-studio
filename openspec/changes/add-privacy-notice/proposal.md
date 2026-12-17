# 首页隐私提示

## Why

Atoms 版把生成的应用和应用数据按访客保存到云端，用户可能在试用中填写真实的账户、金额或密码（例如资产小账本）。没有登录和数据分级，最直接的保护是提前告知。

## What Changes

- 首页输入框下方常驻一行隐私提示；云端可用时说明会保存到云端，否则说明保存在当前浏览器。
- 不改变保存行为，不新增接口。

## Capabilities

### Modified Capabilities

- `workspace-persistence`：新增首页隐私提示。

## Impact

`public/index.html`、`public/app.js`、`public/styles.css`；`qa/privacy_notice_regression.py`。
