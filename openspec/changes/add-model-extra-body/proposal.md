# 支持模型附加请求参数

## Why

百炼的 `qwen3.7-plus` 等线上模型默认先思考再回答，容易超过 90 秒时限，也会多消耗 Token。现有代码无法关闭，而各家关闭思考的参数不同。

## What Changes

- 新增可选变量 `OPENAI_EXTRA_BODY`，值为 JSON 对象，合并到线上模型请求的最外层。
- 附加参数不能覆盖应用自己设置的模型名、消息、流式开关和输出上限。
- 内容不是 JSON 对象时，服务在启动时报错。
- 生成、修改和修复的默认等待上限从 90 秒放宽到 240 秒，规划保持 20 秒。
- 修复同时保留两套设置时，Ollama 请求被发往线上地址的问题，并在日志中写明模型返回的状态码。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `application-generation`：线上模型请求可带附加参数。

## Impact

影响 `agent.mjs`、`test/server.test.mjs`、`.env.example` 和部署文档。未设置时行为不变，本机 Ollama 不受影响。不涉及存储和权限。
