# 任务

## 1. 测试先行

- [x] 在 `qa/trial_feedback_regression.py` 覆盖步骤与等待时间、试用错误与修复、宽度切换和下载，并确认因功能缺失而失败。
- [x] 覆盖等待时的应用方案、无规划结果、失败后隐藏和手机宽度，并确认因功能缺失而失败。

## 2. 实现

- [x] 修改 `public/preview.js`、`public/app.js`、`public/index.html` 和 `public/styles.css`。
- [x] 更新 `docs/assets/idea-studio-prototype.html`，显示步骤和功能要点。
- [x] 在预览区显示应用方案。

## 3. 验证

- [x] 运行 `npm test` 和全部浏览器回归。
- [x] 用本机 Ollama 验证试用错误修复、数据保留和刷新恢复，记录到 `docs/09-本地验收记录.md`。
- [ ] 用真实模型完成一次完整的生成、操作、连续修改和刷新。本机 `qwen3:8b` 两次均因生成应用的业务行为不符合要求而未通过，待线上模型复验。
