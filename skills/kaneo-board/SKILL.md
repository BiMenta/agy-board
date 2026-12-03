---
name: kaneo-board
description: >-
  使用深度集成 Antigravity 全部项目与原生 Swarm 多智能体的 Kaneo 风格项目管理看板与甘特图插件（kaneo-board_board）：自动同步项目与活跃会话、监控并同步 Swarm workstreams 到甘特图、多选看板任务派发 Swarm、扫描工作区 Markdown 待办与 Git 状态，以及导入导出 JSON/Markdown 项目计划。
---

# Kaneo 项目管理、Antigravity 项目与 Swarm 联动工作流

`kaneo-board_board` 会自动只读同步 `~/.gemini/config/projects/*.json` 中的全部真实 Antigravity 项目、`conversation_summaries.db` 中的会话动态，以及 `brain/<conv>/.system_generated/swarm/` 下的原生 Swarm 运行态（`members.json` / `view.json` / `board.jsonl`）。

## 常用工具

- `kaneo_open_workspace(project_id?, workspace_path?, view?)`: 打开左侧栏全屏「项目管理」工作台；传 `project_id="__all__"` 进入「全部项目总览」，`view` 支持 `gantt`/`board`/`list`/`backlog`/`sessions`/`swarms`。
- `kaneo_open_panel(project_id?, workspace_path?, view?)`: 打开或刷新右侧「项目甘特图」辅助面板（空参自动定位当前活跃 Antigravity 项目）。
- `kaneo_sync_projects()`: 手动触发同步全部 Antigravity 项目与最近会话活跃度。
- `kaneo_list_swarms(project_id?, workspace_path?)`: 查看单项目或 `__all__` 全部项目下的原生 Swarm、成员状态、workstreams 工作流进度与告警。
- `kaneo_sync_swarm(swarm_id, project_id?)`: 将指定 Swarm 的 `workstreams`（或 Worker 成员）幂等同步到项目甘特图与看板任务，自动映射状态并保留手动排期。
- `kaneo_scan_workspace(project_id?, workspace_path?, auto_import?)`: 只读扫描项目绑定目录中的 Markdown 待办与 Git 分支/提交，可选一键导入。
- `kaneo_list_projects` / `kaneo_list_tasks` / `kaneo_create_task` / `kaneo_update_task` / `kaneo_delete_task` / `kaneo_export_project`。
