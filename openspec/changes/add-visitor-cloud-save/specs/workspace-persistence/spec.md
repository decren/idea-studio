## ADDED Requirements

### Requirement: 按访客编号保存到云端

在 Atoms 版中，系统 SHALL 用后端签发的 HttpOnly 访客 Cookie 识别访客，把最近五个版本、各版本的应用数据和当前选中项保存到数据库，并只允许持有该 Cookie 的访客读写自己的项目。进行中的指令、输入草稿和生成进度 SHALL 只保存在浏览器。

#### Scenario: 清除本地存储后恢复

- **WHEN** 访客生成版本并在应用中写入数据，等待云端保存成功后清除 localStorage 并刷新
- **THEN** 页面恢复相同的版本、选中项和应用数据

#### Scenario: 其他访客看不到

- **WHEN** 另一个没有该 Cookie 的浏览器打开页面
- **THEN** 看不到这个访客的项目

### Requirement: 云端故障时退回本地

项目接口读取失败、超时或保存失败时，系统 SHALL 继续使用浏览器中的数据，生成和试用不受影响，并提示云端保存失败。

#### Scenario: 保存失败

- **WHEN** 上传项目返回错误
- **THEN** 页面显示「云端保存失败，已保存在本机」，本地数据保持最新

### Requirement: 选用较新的数据

打开页面时，系统 SHALL 比较云端和本地的 `savedAt`，使用较新的一份；本地较新或云端为空时 SHALL 上传本地数据。

#### Scenario: 云端较新

- **WHEN** 云端 `savedAt` 大于本地
- **THEN** 页面显示云端的版本并写回本地
