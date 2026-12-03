---
name: kaneo-board
description: >-
  使用本地 Kaneo 风格项目管理看板与甘特图插件（kaneo-board_board）：按工作区管理项目、创建与排期任务、拖拽甘特图时间线、同步任务进度，以及导入导出 JSON/Markdown 项目计划。
---

# Kaneo 项目管理与甘特图工作流

当用户希望进行项目排期、任务拆解、查看甘特图或看板时，使用 `kaneo-board_board` MCP 服务的工具：

## 常用工具

- `kaneo_open_workspace(project_id?, workspace_path?, view?)`: 打开左侧栏全屏「项目管理」工作台。
- `kaneo_open_panel(project_id?, workspace_path?, view?)`: 打开或刷新右侧「项目甘特图」辅助面板（在对话中优先使用此工具即时展示甘特图）。
- `kaneo_list_projects(workspace_path?)`: 查看全部项目及进度统计。
- `kaneo_create_project(name, key?, workspace_path?, description?, color?)`: 创建项目并可选绑定当前工作区目录。
- `kaneo_list_tasks(project_id?, workspace_path?, status?, priority?, query?, scheduled_only?)`: 检索任务与排期。
- `kaneo_create_task(title, project_id?, workspace_path?, status?, priority?, start_date?, due_date?, assignee?, labels?, subtasks?, blocked_by?, linked_files?)`: 新增任务与排期（日期格式 `YYYY-MM-DD`）。
- `kaneo_update_task(task_id, ...)`: 通过 `task_id` 或任务编号（如 `DEMO-3`）更新状态、起止日期、子任务或描述。
- `kaneo_delete_task(task_id)`: 删除任务。
- `kaneo_export_project(project_id?, format="markdown"|"json")`: 导出 JSON 备份或含 Mermaid 甘特图的 Markdown。

## 推荐实践

1. 拆解需求排期时，先调用 `kaneo_list_projects(workspace_path=...)` 检查是否已有绑定当前工作区的项目；若无，询问或直接为该工作区创建项目并填入 `workspace_path`。
2. 写入甘特图排期时，尽量同时提供合理的 `start_date` 和 `due_date`（`YYYY-MM-DD`），并利用 `blocked_by` 表达前后置依赖。
3. 批量创建/调整完任务后，调用一次 `kaneo_open_panel(workspace_path=...)` 更新右侧辅助面板视图。
