## ADDED Requirements

### Requirement: 生成需要体验码

服务端配置体验码时，生成接口 SHALL 在校验输入和扣减额度之前核对请求头 `X-Access-Code`，不一致时返回 401 和 `code: access_code`，且不调用模型。前端 SHALL 让用户输入体验码并在确认后重试原任务。

#### Scenario: 没有体验码

- **GIVEN** 服务端设置了体验码
- **WHEN** 请求不带 `X-Access-Code` 或带错误的值
- **THEN** 返回 401 `access_code`，模型调用次数和额度计数都不变

#### Scenario: 正确的体验码

- **WHEN** 请求带正确的 `X-Access-Code`
- **THEN** 按原流程生成

#### Scenario: 未设置体验码

- **GIVEN** 服务端没有设置体验码
- **THEN** 不校验请求头，前端也不询问

#### Scenario: 输入体验码后继续

- **GIVEN** 浏览器里没有体验码，用户提交了一个想法
- **WHEN** 生成返回 `access_code`
- **THEN** 状态区显示体验码输入框；用户输入正确的体验码并点「确认并重试」后，原想法继续生成并成功；刷新后再生成不再询问
