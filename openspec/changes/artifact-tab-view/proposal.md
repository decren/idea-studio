# 生成产物改为与预览同级的页签，目录树可折叠

## Why

- 「生成产物」是「应用预览」标题栏里的一个小按钮，点开是盖住页面的弹层，层级上像预览的附属操作；评审希望能像同级视图一样切换。
- 产物左侧的目录树中文件夹只是文字标签，不能收起，文件多时难以浏览。

## What Changes

- 右侧顶部改为「应用预览」「生成产物」两个同级页签，切换右侧面板；不再使用弹层。
- 没有可查看的版本时「生成产物」页签置灰并提示；提交修改或打开项目时回到「应用预览」。
- 切回「应用预览」不重新加载应用，数据保留。
- 目录树中文件夹改为可点击的折叠按钮，默认展开，带 `aria-expanded` 状态。

## Capabilities

### Modified Capabilities

- `workspace-layout`：「生成产物」的入口由按钮加弹层改为同级页签；目录树文件夹可折叠。

## Impact

`public/index.html`、`public/app.js`、`public/styles.css`；更新 `qa/react_project_regression.py`、`qa/persistence_regression.py`、`qa/workspace_panel_regression.py`、`qa/trial_feedback_regression.py`。Atoms 版需替换这三个前端文件并发布。
