# Idea Studio

用一句话描述想法，智能体规划、生成并检查一个网页应用，直接在浏览器里试用和继续修改。面向没有编程经验的人。

- **在线体验：** <https://1pftixs.pub.atoms.world/idea-studio/index.html>（部署在 Atoms，无需登录；生成需要体验码，由作者私下提供）
- **源码：** 本仓库
- **项目说明：** [实现思路、取舍、完成程度和后续计划](docs/00-提交说明.md)

## 怎么试

1. 打开在线地址，点一个示例或自己输入想法，例如「做一个记账本，可以添加收入和支出，显示余额」，按回车。
2. 预览区会依次显示「梳理需求 → 制作 → 检查」，并列出智能体整理的功能要点。通常 30–60 秒后出现可操作的应用。
3. 在应用里点击、输入，数据会保存下来。
4. 在左栏底部输入修改，例如「加一个按类别筛选」，生成新版本，旧版本仍然可用。
5. 刷新页面，版本和应用里的数据都还在。点「生成产物」可以按目录查看生成的 React 工程，并下载为 zip，解压后 `npm install && npm run dev` 即可运行。

## 做了什么

**基础要求**

| 要求 | 实现 |
| --- | --- |
| 真实交互 | 生成的应用运行在沙箱 iframe 中，可以点击、输入、保存数据；支持多轮修改和版本切换 |
| 持久化 | 最近 5 个版本、每个版本自己的应用数据、调整记录和未完成的指令保存在浏览器，刷新后恢复，不重新调用模型 |
| 公开链接 | 部署在 Atoms，前端为本仓库 `public/`，后端为 Atoms 上的 Python 服务 |

**扩展**

| 扩展 | 说明 |
| --- | --- |
| 项目管理 | 每个新想法是独立项目，首页「我的项目」列出最多 10 个，可打开和删除（二次确认），各自保留版本、数据和调整记录 |
| 云端保存（访客编号） | 无需登录。每个项目分别保存。后端签发 HttpOnly Cookie 作为访客编号，数据库只存其摘要；清空浏览器本地数据后可从云端恢复，不同访客互相看不到。带数据校验和写入限流 |
| 启动检查与自动修复 | 生成的页面先在隐藏预览中检查白屏、缺少可操作控件和脚本错误，不通过时自动让模型修复一次，通过后才替换当前版本 |
| 失败不丢东西 | 修改失败时上一版继续可用，原指令保留并可重试；同一指令连续失败合并为一条「已尝试 N 次」 |
| 过程可见 | 显示智能体当前步骤、已等待时间和功能要点，不暴露日志和原始报错 |
| 查看生成产物 | 目录树查看当前版本的 React + Vite 工程，下载 zip 后可在本机运行和构建 |
| 用量保护 | 每个来源 IP 每小时 60 次、全站每天 400 次模型调用，超限时在调用模型之前拒绝。IP 取 Cloudflare 写入的 `cf-connecting-ip`，伪造请求头无法绕过 |
| 隐私提示 | 首页提示数据保存位置，提醒不要填写真实账号和密码 |

## 架构

```text
浏览器工作台（public/）
  ├─ app.js      流程、版本、保存与云端同步
  ├─ preview.js  沙箱 iframe 预览，替换生成应用的 localStorage
  └─ 调用 POST /api/generate，分 plan / build / edit / repair 四个阶段，每次只调用一次模型

在线（Atoms）                         本地（本仓库）
  FastAPI：/api/v1/generate             Node 22：server.mjs + agent.mjs
           /api/v1/projects[/{id}]      同一接口，无云端保存
  aihub 模型 deepseek-v4-flash          Ollama、百炼、DeepSeek 等 OpenAI 兼容接口
  数据库：限流计数、访客项目            内存限流
```

Atoms 后端由 Atoms 智能体按本仓库的接口说明用 Python 生成。Atoms 免费计划不能导出代码，所以仓库里只有[接口与文件说明](docs/13-Atoms部署改造方案.md#后端代码与接口总览)。

## 技术取舍

- **生成 React 多文件工程，预览在浏览器内编译。** 模型只写 `src/` 下的组件、Hook 和样式，`package.json`、Vite 配置和入口由固定模板补齐，减少模型出错面。预览用 Babel 在浏览器里编译后放进沙箱，不需要服务端构建，生成后几秒就能试用；下载的 zip 是标准 Vite 工程。代价是只能使用 `react` 和 `react-dom`，不能引用其他 npm 包。
- **浏览器按阶段调用接口，每个请求最多调用一次模型。** 规划、制作、修复分开请求，超时和失败可以按阶段处理和重试，后端不需要长任务队列。
- **保活流式返回。** Atoms 公开地址约 120 秒会断开连接，后端先返回 200，等待期间每 10 秒写一个空格，最后写出 JSON。
- **访客编号而不是账号。** 满足「刷新和清缓存后找回」，不增加注册登录的门槛。编号是纯随机数，不用浏览器指纹。
- **静态文件带内容摘要版本参数。** Atoms 的 CDN 会缓存旧的 `app.js`，用 `npm run stamp` 给引用加上内容摘要。

## 已知限制

- 生成结果是单页应用，不包含图片、视频和后端，应用数据只在当前浏览器或当前访客编号下。
- 换浏览器、换设备或清除 Cookie 后，云端项目无法找回，需要后续接入登录。
- 生成中刷新页面，任务不会继续，需要重新提交。
- 没有登录，防刷只能依靠限额；同一出口 IP 的多位用户共用每小时额度。
- 在线版尚未实测超过 120 秒的长生成；Atoms 规划阶段对很长的需求偶尔返回无效规划，此时会跳过规划直接生成。

完整的验收结果和未验证项见[验收记录](docs/09-本地验收记录.md)。

## 研发流程

先写文档，再写失败测试，再实现，最后记录验收结果。每个行为变更都在 [`openspec/changes/`](openspec/changes/) 中有提案、差量规格和任务清单，现行规格在 [`openspec/specs/`](openspec/specs/)。约定见 [AGENTS.md](AGENTS.md) 和[研发流程](docs/08-研发流程与规格核对.md)。

| 文档 | 内容 |
| --- | --- |
| [产品设计](docs/01-产品设计文档.md) | 定位、流程、产品规则和验收条件 |
| [产品原型](docs/02-产品原型设计.md) | 页面布局和各状态表现 |
| [技术方案](docs/03-技术方案文档.md) | 接口、预览沙箱、存储和限流 |
| [Atoms 部署改造](docs/13-Atoms部署改造方案.md) | 迁移到 Atoms、云端保存、后端接口 |
| [验收记录](docs/09-本地验收记录.md) | 本地、模拟和正式环境的实测结果 |
| [文档索引](docs/README.md) | 全部文档 |

## 本地运行

需要 Node.js 22+，不需要安装依赖。

```sh
cp .env.example .env   # 选择模型，默认本机 Ollama qwen3:8b
npm run dev            # 打开 http://127.0.0.1:4317/
```

使用 OpenAI 兼容接口时，在 `.env` 设置 `MODEL_PROVIDER=openai`、`OPENAI_BASE_URL`、`OPENAI_API_KEY`、`OPENAI_MODEL` 和两个 `OPENAI_…_TOKENS`，示例见 [`.env.example`](.env.example) 和[部署手册](docs/06-上线部署与运行手册.md#生产环境变量)。

本地故障演示：在地址后加 `?demo=timeout`、`?demo=invalid`、`?demo=runtime` 或 `?demo=repair`。

## 测试

```sh
npm test                                   # 接口、模型阶段、限流、打包和静态文件版本
python3 -u qa/browser_regression.py        # 以下需要 Python Playwright 和 Chrome
python3 -u qa/persistence_regression.py
python3 -u qa/trial_feedback_regression.py
python3 -u qa/cloud_save_regression.py
python3 -u qa/workspace_panel_regression.py
python3 -u qa/project_list_regression.py
python3 -u qa/privacy_notice_regression.py
```

浏览器回归使用固定的模型响应，不消耗额度。线上验收在公开地址用真实模型生成并自动操作生成的应用：`python3 -u qa/online_acceptance.py <公开地址> a2 a6 a9`（会消耗额度），标准见 [QA 与验收标准](docs/05-QA与验收标准.md)。本地模型的完整流程用 `python3 -u qa/ollama_workflow.py`。

## 部署

- Atoms：[上传源码、接入云 AI 与发布](docs/06-上线部署与运行手册.md#上传源码)
- 本地运行：`npm start`，变量见 [`.env.example`](.env.example)
