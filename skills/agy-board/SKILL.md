---
name: agy-board
description: >-
  使用深度集成 Antigravity 全部项目与原生 Swarm 多智能体的本地项目管理看板与甘特图插件（agy-board_board）：自动同步项目与活跃会话、监控并同步 Swarm workstreams 到甘特图、多选看板任务派发 Swarm、扫描工作区 Markdown 待办与 Git 状态，以及导入导出 JSON/Markdown 项目计划。
---

# Agy Board：项目管理、Antigravity 项目与 Swarm 联动工作流

`agy-board_board` 会自动只读同步 `~/.gemini/config/projects/*.json` 中的全部真实 Antigravity 项目、`conversation_summaries.db` 中的会话动态，以及 `brain/<conv>/.system_generated/swarm/` 下的原生 Swarm 运行态（`members.json` / `view.json` / `board.jsonl`）。

## 常用工具

- `board_open_workspace(project_id?, workspace_path?, view?)`: 打开左侧栏全屏「项目管理」工作台；传 `project_id="__all__"` 进入「全部项目总览」，`view` 支持 `today`/`gantt`/`board`/`list`/`backlog`/`sessions`/`swarms`/`review`。
- `board_open_panel(project_id?, workspace_path?, view?)`: 打开或刷新右侧「项目甘特图」辅助面板（空参自动定位当前活跃 Antigravity 项目；传 `view="today"` 或 `view="review"` 直达今日待办或复盘视图）。
- `board_morning_brief(project_id?, workspace_path?, top_n?, apply_task_ids?)`: 生成今日晨间规划（结合逾期、今日截止、72h 里程碑与本地 Git 未提交改动推荐 Top 3），传入 `apply_task_ids` 可一键采纳排入今日。
- `board_finish_day(action?, project_id?, task_ids?)`: 结束今日工作流，停止当前计时器并将未完成任务一键顺延到明天（`postpone_tomorrow`）或退回待办池（`move_to_backlog`）。
- `board_generate_report(range?, project_id?, workspace_path?, include_git?, include_sessions?)`: 生成今日日报（`today`）、近 7 天周报（`7d`）或近 30 天复盘（`30d`）的统计指标与 Markdown 报告。
- `board_archive_project(project_id, archived?)`: 归档或恢复活跃项目（归档后自动退出全局今日/总览统计，仍可随时查看）。
- `board_backup(action, custom_dir?, keep_days?, auto_enabled?, backup_path?)`: 管理每日 SQLite 自动滚动备份、自定义同步目录（如 iCloud Drive）与防误操作安全恢复。
- `board_sync_todo_file(task_id)`: 显式按需将任务完成状态回写到绑定工作区的 Markdown 源文件复选框（`- [ ]` ↔ `- [x]`）。
- `board_sync_projects()`: 手动触发同步全部 Antigravity 项目与最近会话活跃度。
- `board_list_swarms(project_id?, workspace_path?)`: 查看单项目或 `__all__` 全部项目下的原生 Swarm、成员状态、`workstreams` 工作流进度与告警。
- `board_sync_swarm(swarm_id, project_id?)`: 将指定 Swarm 的 `workstreams`（或 Worker 成员）幂等同步到项目甘特图与看板任务，自动映射状态并保留手动排期。
- `board_scan_workspace(project_id?, workspace_path?, auto_import?)`: 只读扫描项目绑定目录中的 Markdown 待办与 Git 分支/提交，可选一键导入。
- `board_list_projects` / `board_list_tasks(today_only?)` / `board_create_task(project_id="inbox"|..., planned_today?, estimate_minutes?, recurrence?, external_links?)` / `board_update_task(project_id?, recurrence?, external_links?, ...)` / `board_delete_task` / `board_export_project`。
