# 整理项目文档与研发流程

## Why

项目说明散落在根目录，研发规则缺少工具可校验的规格结构。统一文档入口，并把已验收行为与后续提案分开。

## What Changes

- 把项目正文迁入 `docs/`，统一中文标题和文件名，更新交付说明与相对链接。
- 为现有工作台行为建立 OpenSpec 基线，采用 Superpowers 的设计、计划、测试先行、审查和验证流程。
- 继续排除内部调研和审阅备份。

## Capabilities

### New Capabilities

- `documentation-workflow` 研发文档、改动提案和验收记录的维护方式。

### Modified Capabilities

本次迁移只涉及文档和交付排除规则。

## Impact

项目文档、`AGENTS.md`、`README.md`、OpenSpec 配置、源码交付说明及忽略规则回归测试。
