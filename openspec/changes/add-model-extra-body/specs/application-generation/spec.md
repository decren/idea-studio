# 应用生成差量规格

## ADDED Requirements

### Requirement: 线上模型附加请求参数

服务端 SHALL 支持通过 `OPENAI_EXTRA_BODY` 为线上模型请求添加参数，且不得让附加参数覆盖应用自己设置的字段。

#### Scenario: 关闭思考模式

- **WHEN** `OPENAI_EXTRA_BODY` 设为 `{"enable_thinking":false}`
- **THEN** 每次线上模型请求的最外层包含 `enable_thinking: false`
- **AND** 模型名、消息、流式开关和输出上限保持应用设置的值

#### Scenario: 内容无效

- **WHEN** `OPENAI_EXTRA_BODY` 不是 JSON 对象
- **THEN** 服务启动失败，错误指出变量名且不输出变量内容

#### Scenario: 使用本机 Ollama

- **WHEN** 模型服务为 Ollama
- **THEN** 忽略 `OPENAI_EXTRA_BODY`

### Requirement: 生成等待上限

规划请求 SHALL 默认最多等待 20 秒，生成、修改和修复请求 SHALL 默认最多等待 240 秒，两者均可用环境变量调整。

#### Scenario: 未设置环境变量

- **WHEN** 没有设置 `PLAN_TIMEOUT_MS` 和 `OPENAI_REQUEST_TIMEOUT_MS`
- **THEN** 规划的上限为 20 秒，其余请求的上限为 240 秒

### Requirement: 按设置选择模型服务

服务端 SHALL 只按 `MODEL_PROVIDER` 决定请求发往哪里，线上模型的地址和密钥不得影响本机 Ollama 请求。

#### Scenario: 同时保留两套设置

- **WHEN** `MODEL_PROVIDER` 为 `ollama`，同时填写了 `OPENAI_BASE_URL` 和 `OPENAI_API_KEY`
- **THEN** 请求发往 `OLLAMA_URL`，且不带线上模型的密钥

#### Scenario: 记录模型调用

- **WHEN** 一次模型调用结束
- **THEN** 服务日志用一行写明时间、步骤、模型服务和模型名、结果、耗时，不记录用户输入和模型输出
- **AND** 服务启动时写明当前使用的模型

#### Scenario: 模型返回错误

- **WHEN** 模型服务返回 HTTP 错误
- **THEN** 服务日志写明状态码，不输出响应内容和密钥
