# 项目导航、重命名与版本删除

## Why

公开地址实测发现：刷新后总是跳进上次的项目，想看「我的项目」只能点名字有误导性的「＋ 新想法」；页面读取云端期间先显示空首页再跳转；项目不能改名，版本不能删除。

## What Changes

- 页面地址区分首页和项目（`#/p/<项目编号>`），刷新停留在原页面，后退回到首页。
- 读取项目期间只显示「正在读取项目…」。
- 工作台顶部增加「我的项目」。
- 项目可重命名，名称保存到云端；非当前版本可删除。

## Capabilities

### Modified Capabilities

- `workspace-persistence`：地址与刷新、读取状态、项目重命名、版本删除。

## Impact

`public/index.html`、`public/app.js`、`public/styles.css`；新增 `qa/project_navigation_regression.py`，调整受首页行为影响的回归。Atoms 后端项目接口需保存并返回项目的 `name` 字段。
