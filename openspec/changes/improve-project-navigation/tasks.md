## 1. 文档与测试

- [x] 1.1 更新产品设计（页面地址、读取中、工作台入口、重命名、版本删除）和原型线框。
- [x] 1.2 新增 `qa/project_navigation_regression.py`，实现前运行，确认失败。

## 2. 实现

- [x] 2.1 地址路由、读取状态和「我的项目」入口。
- [x] 2.2 项目重命名（`name` 字段）和版本删除。
- [x] 2.3 运行 `npm test` 和全部浏览器回归，修正受首页行为影响的旧用例。

## 3. Atoms 上线

- [ ] 3.1 Alex 让项目接口保存并返回 `name`，替换前端文件并核对 sha256。
- [ ] 3.2 发布后在公开地址验证刷新停留、后退、重命名同步和版本删除。

## 测试先行记录（2026-12-18）

- 实现前：`qa/project_navigation_regression.py` 7 个用例全部失败。home-refresh、missing、rename 是目标行为缺失导致的；project-url、loading、workspace-entry、delete-version 同时受测试页面缺少可操作控件影响（预览检查要求页面有可用控件），修正测试页面后在实现上通过。
- 旧回归的预期变化：以前「在首页地址刷新自动进入上次项目」「空浏览器从云端恢复后自动打开最近项目」，现在改为留在首页并列出项目。`browser`、`persistence`、`trial_feedback`、`cloud_save`、`workspace_panel`、`project_list` 的写入后刷新改为在项目地址刷新；`persistence quota`、`project_list delete/cloud-restore`、`cloud_save restore` 的预期改为首页列表。
- 实现后：10 个浏览器回归全部通过；375 与 1280 宽度下首页、工作台、体验码提示均无横向滚动。

## 4. 操作菜单与删除确认（2026-12-18 追加）

- [x] 4.1 更新产品设计和原型：版本与项目的操作收进「…」菜单，删除改为确认框。
- [x] 4.2 更新 `project_navigation_regression` 与 `project_list_regression`，实现前运行确认失败。
- [x] 4.3 实现菜单和确认框，运行全部回归，检查 375 与 1280 宽度。
- [ ] 4.4 Atoms 替换前端文件、发布并在公开地址复验。

测试先行记录（菜单与确认框）：实现前 `project_navigation` 的 rename、delete-version 和 `project_list` 的 delete、cloud-restore 失败（找不到「更多操作」按钮）。首轮实现后菜单在页面滚动时会关闭，导致首页列表中的菜单项无法点击，改为滚动时菜单跟随按钮定位后通过；`project_list new` 的版本计数改为只数版本按钮。
