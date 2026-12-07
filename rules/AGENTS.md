# Agy Board 项目管理插件协作规则

本插件提供名为 `agy-board_board` 的本地项目管理 MCP 服务，自动只读同步 `~/.gemini/config/projects/` 中的全部 Antigravity 项目、会话活跃状态以及原生 Swarm 多智能体团队进度。

当用户要求查看/打开项目甘特图或今日待办、同步所有项目、扫描项目待办、排期、更新进度、每日收尾、联动 Swarm 或导出项目计划时：
1. **自动匹配当前 Antigravity 项目**：调用 `board_open_panel`、`board_open_workspace`、`board_list_tasks`、`board_create_task`、`board_scan_workspace` 或 `board_list_swarms` 时，如用户未指定项目，优先传入当前工作区路径 `workspace_path` 以精确命中对应项目；个人日常杂事或未归属具体代码项目的待办可传入 `project_id="inbox"` 放入内置「收集箱 · 日常」；查看跨项目全局排期或跨项目今日待办时传入 `project_id="__all__"`（配合 `view="today"` 或 `today_only=True`）。
2. **用右侧面板实时呈现与复盘**：在对话中批量新增任务（含周期重复任务 `recurrence`）、规划今日待办、扫描导入待办、同步 Swarm 或调整排期后，顺手调用 `board_open_panel(workspace_path=...)`（或 `view="today"` / `view="review"`）刷新右侧辅助面板；结束一天工作时可调用 `board_finish_day` 一键顺延未完成任务到明天；需要写日报或周报时直接调用 `board_generate_report(range="today"|"7d"|"30d")` 聚合任务、专注工时与真实 Git 提交。
3. **完成任务及时回写**：若用户是从任务卡片点击「交给当前对话处理」派发任务，执行完毕后使用 `board_update_task(task_id="<KEY>", status="in_review")`（或 `done`）同步进度。
4. **Swarm 多智能体实时回写约定**：当在 `/swarm` 会话中处理带有看板任务编号（如 `BICV-3`、`PRJ-12`）的工作项时：
   - Worker 认领并开始执行时，调用 `board_update_task(task_id="<KEY>", status="in_progress", assignee="@<worker名>")`；
   - Worker 提交产出待审核时，调用 `board_update_task(task_id="<KEY>", status="in_review")`；
   - Coordinator 合并验收完成后，调用 `board_update_task(task_id="<KEY>", status="done")`，也可调用 `board_sync_swarm(swarm_id="...")` 把 Swarm 的 `workstreams` 同步回甘特图。
