# Kaneo 项目管理插件协作规则

本插件提供名为 `kaneo-board_board` 的本地项目管理 MCP 服务（支持 Kaneo 风格甘特图、看板与任务清单）。

当用户要求查看/打开项目甘特图、创建任务、排期、更新进度、拆解当前代码库任务或导出项目计划时：
1. **自动关联当前工作区**：调用 `kaneo_open_panel`、`kaneo_open_workspace`、`kaneo_list_tasks` 或 `kaneo_create_task` 时，如用户未指定特定项目，优先传入当前工作区路径 `workspace_path` 以自动匹配或归组到对应项目。
2. **用甘特图驱动右侧面板**：在对话中批量新增或更新排期后，可顺手调用 `kaneo_open_panel(workspace_path=...)` 刷新右侧「项目甘特图」辅助面板，让用户实时看到最新甘特图。
3. **完成任务及时回写**：若用户是从任务卡片点击「交给对话处理」派发任务，执行完毕后使用 `kaneo_update_task(task_id="<KEY>", status="in_review")`（或按用户要求标记为 `done`）同步进度。
