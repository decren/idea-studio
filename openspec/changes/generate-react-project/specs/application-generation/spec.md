## ADDED Requirements

### Requirement: 生成 React 多文件工程

带 `format: "react"` 的生成请求 SHALL 返回 `src/` 下的文件列表；前端 SHALL 补齐工程骨架、在浏览器内编译预览，并提供目录树和 zip 下载。

#### Scenario: 新建应用

- **WHEN** 用户提交一个想法
- **THEN** 新版本保存的是文件列表；预览可以操作；「生成产物」的目录树包含 `package.json`、`vite.config.js`、`index.html`、`src/main.jsx`、`src/App.jsx` 和模型写的组件

#### Scenario: 修改只改动部分文件

- **GIVEN** 当前版本是 React 工程
- **WHEN** 用户提交修改，模型只返回一个改动的文件并删除一个文件
- **THEN** 新版本保留其余文件，包含改动后的内容，不再包含被删除的文件；上一版本不受影响

#### Scenario: 编译错误进入修复

- **WHEN** 返回的文件有语法错误、引用了不存在的文件或 `react`、`react-dom` 以外的包
- **THEN** 启动检查失败，错误信息带文件名，进入一次修复

#### Scenario: 输出格式无效

- **WHEN** 模型输出里没有有效的文件块，或新建时缺少 `src/App.jsx`，或路径不在 `src/` 下
- **THEN** 服务端返回 422 `invalid_output`；已完整解析的文件放在 `candidate` 中，修复步骤只需补齐缺失部分

#### Scenario: 下载工程

- **WHEN** 用户在「生成产物」中点「下载工程」
- **THEN** 得到一个 zip，解压后 `npm install && npm run build` 成功

#### Scenario: 单文件旧版本

- **GIVEN** 浏览器或云端里有单文件 HTML 版本
- **THEN** 仍可打开、试用、修改（修改结果仍是单文件），产物标注「单文件版本」并下载 HTML
