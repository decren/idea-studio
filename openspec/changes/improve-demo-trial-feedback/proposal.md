# 改进在线 Demo 的过程与试用反馈

## Why

等待时只有一行文字，看不出智能体做到了哪一步。应用通过启动检查后再出错，页面没有任何提示，用户只能自己描述问题。P1 中的手机宽度预览和 HTML 下载也尚未实现。

## What Changes

- 等待时显示智能体步骤和已等待时间，规划完成后在预览区显示应用方案。
- 试用中出现运行错误时给出提示，并可一键交给智能体修复。
- 预览可在桌面和手机宽度之间切换。
- 在生成产物中下载当前版本的 HTML。
- HTML 原型同步显示步骤和功能要点。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `application-generation`：补充进度展示、试用错误修复、预览宽度和下载。

## Impact

`public/`、`qa/` 和 HTML 原型。接口、存储格式和限流规则不变。
