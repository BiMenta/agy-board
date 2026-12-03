---
name: kaneo-board
description: >-
  使用深度集成 Antigravity 全部项目的 Kaneo 风格项目管理看板与甘特图插件（kaneo-board_board）：自动同步 Antigravity 项目与活跃会话、全局多项目甘特图总览、扫描工作区 Markdown 待办与 Git 状态、创建与排期任务，以及导入导出 JSON/Markdown 项目计划。
---

# Kaneo 项目管理与 Antigravity 项目联动工作流

`kaneo-board_board` 会自动只读同步 `~/.gemini/config/projects/*.json` 中的全部真实 Antigravity 项目（自动过滤内部 sidecar 虚拟条目）和 `conversation_summaries.db` 中的会话动态。

## 常用工具

- `kaneo_open_workspace(project_id?, workspace_path?, view?)`: 打开左侧栏全屏「项目管理」工作台；传 `project_id="__all__"` 进入「全部项目总览」跨项目甘特图。
- `kaneo_open_panel(project_id?, workspace_path?, view?)`: 打开或刷新右侧「项目甘特图」辅助面板（空参自动定位当前活跃的 Antigravity 项目）。
- `kaneo_sync_projects()`: 手动触发同步全部 Antigravity 项目与最近会话活跃度。
- `kaneo_scan_workspace(project_id?, workspace_path?, auto_import?)`: 只读扫描项目绑定目录中的 Markdown 待办（`TODO.md`/`DEVLOG.md`/`README.md` 等）与 Git 分支/提交记录；设 `auto_import=true` 可直接导入未录入待办。
- `kaneo_list_projects(workspace_path?)`: 查看全部已同步项目、工作区目录、会话数与完成进度。
- `kaneo_list_tasks(project_id?, workspace_path?, ...)`: 查询单项目或 `__all__` 全部项目的任务与排期。
- `kaneo_create_task(...)` / `kaneo_update_task(...)` / `kaneo_delete_task(...)`: 增删改任务与甘特图起止日期。
- `kaneo_export_project(project_id?, format="markdown"|"json")`: 导出 JSON 或含 Mermaid 甘特图的 Markdown。
