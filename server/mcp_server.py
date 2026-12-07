"""Zero-dependency stdio MCP server for the Antigravity Kaneo Board plugin."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import sys
import threading
from typing import Any

from server import __version__
from server.store import (
    ALL_PROJECTS_ID,
    KaneoStore,
    PRIORITY_LABELS_ZH,
    STATUS_LABELS_ZH,
    VALID_PRIORITIES,
    VALID_STATUSES,
)

SERVER_INFO = {"name": "agy-board", "version": __version__}
WORKSPACE_URI = "ui://agy-board/workspace.html"
AUXPANE_URI = "ui://agy-board/auxpane.html"
MIME_MCP_APP = "text/html;profile=mcp-app"
ROOT_DIR = Path(__file__).resolve().parent.parent
UI_DIST_DIR = ROOT_DIR / "ui" / "dist"
MAX_STRUCTURED_BYTES = 768 * 1024

RESOURCES: list[dict[str, Any]] = [
    {
        "uri": WORKSPACE_URI,
        "name": "项目管理工作台 (Kaneo 风格)",
        "description": "全屏多项目管理工作台，自动同步全部 Antigravity 项目、活跃会话、全局甘特图、看板与待办池。",
        "mimeType": MIME_MCP_APP,
        "_meta": {"ui": {"prefersBorder": False}},
    },
    {
        "uri": AUXPANE_URI,
        "name": "项目甘特图与任务面板",
        "description": "右侧辅助面板轻量甘特图、任务与当前项目会话动态，自动匹配当前活跃 Antigravity 项目。",
        "mimeType": MIME_MCP_APP,
        "_meta": {"ui": {"prefersBorder": False}},
    },
]

TASK_SCHEMA_PROPS: dict[str, Any] = {
    "title": {"type": "string", "minLength": 1, "description": "任务标题"},
    "description": {"type": "string", "description": "任务详细说明或验收标准"},
    "status": {"type": "string", "enum": list(VALID_STATUSES), "description": "任务状态：backlog/todo/in_progress/in_review/done"},
    "priority": {"type": "string", "enum": list(VALID_PRIORITIES), "description": "优先级：urgent/high/medium/low/none"},
    "start_date": {"type": ["string", "null"], "description": "开始日期 (YYYY-MM-DD) 或 null"},
    "due_date": {"type": ["string", "null"], "description": "截止日期 (YYYY-MM-DD) 或 null"},
    "planned_today": {"type": ["string", "null"], "description": "今日待办固定/顺延日期 (YYYY-MM-DD) 或 null"},
    "estimate_minutes": {"type": "integer", "minimum": 0, "maximum": 1440, "description": "预计耗时（分钟）"},
    "spent_seconds": {"type": "integer", "minimum": 0, "description": "已专注累计秒数"},
    "recurrence": {
        "type": "string",
        "description": "周期重复规则：''(不重复)、'daily'、'weekdays'、'weekly'、'monthly' 或 'after:Nd'（完成后N天）",
    },
    "assignee": {"type": "string", "description": "负责人名称"},
    "labels": {
        "type": "array",
        "items": {
            "oneOf": [
                {"type": "string"},
                {
                    "type": "object",
                    "properties": {"name": {"type": "string"}, "color": {"type": "string"}},
                    "required": ["name"],
                },
            ]
        },
        "description": "标签列表（字符串或 {name, color} 对象）",
    },
    "subtasks": {
        "type": "array",
        "items": {
            "oneOf": [
                {"type": "string"},
                {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                        "title": {"type": "string"},
                        "done": {"type": "boolean"},
                    },
                    "required": ["title"],
                },
            ]
        },
        "description": "子任务检查项列表",
    },
    "blocked_by": {
        "type": "array",
        "items": {"type": "string"},
        "description": "前置依赖任务 ID 列表",
    },
    "linked_files": {
        "type": "array",
        "items": {"type": "string"},
        "description": "关联工作区文件绝对路径列表",
    },
    "external_links": {
        "type": "array",
        "items": {
            "oneOf": [
                {"type": "string"},
                {
                    "type": "object",
                    "properties": {
                        "title": {"type": "string"},
                        "url": {"type": "string"},
                        "kind": {"type": "string", "enum": ["pr", "issue", "doc", "commit", "link"]},
                    },
                    "required": ["url"],
                },
            ]
        },
        "description": "关联外部链接列表（PR / Issue / 在线文档 / Commit）",
    },
}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "board_open_workspace",
        "description": "打开左侧栏全屏项目管理工作台（自动同步 Antigravity 全部项目，支持全局总览甘特图、单项目甘特图、看板、清单与会话动态）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "可选：项目 ID、Key、名称，或 '__all__' 查看全部项目总览"},
                "workspace_path": {"type": "string", "description": "可选：当前工作区绝对路径，自动匹配对应 Antigravity 项目"},
                "view": {"type": "string", "enum": ["today", "gantt", "board", "list", "backlog", "sessions", "swarms", "review"]},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
        "_meta": {
            "ui": {"resourceUri": WORKSPACE_URI},
            "com.google.antigravity/ui": {
                "entrypoints": [
                    {"type": "global", "title": "项目管理"},
                ]
            },
        },
    },
    {
        "name": "board_open_panel",
        "description": "在右侧「插件」辅助面板打开轻量 Kaneo 甘特图与任务看板，空参时自动定位当前活跃的 Antigravity 项目。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "可选：项目 ID、Key、名称或 '__all__'"},
                "workspace_path": {"type": "string", "description": "可选：当前工作区绝对路径，自动匹配对应项目"},
                "view": {"type": "string", "enum": ["today", "gantt", "board", "list", "sessions", "swarms", "review"]},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
        "_meta": {
            "ui": {"resourceUri": AUXPANE_URI},
            "com.google.antigravity/ui": {
                "entrypoints": [
                    {"type": "aux_pane", "title": "项目甘特图"},
                ]
            },
        },
    },
    {
        "name": "board_sync_projects",
        "description": "立即同步本机 Antigravity 的全部项目定义（~/.gemini/config/projects/）与最近会话活跃度。",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_list_swarms",
        "description": "只读列出项目（或 '__all__' 全部项目）关联的原生 Antigravity Swarm 多智能体团队、成员状态、workstreams 工作流进度、告警及最新消息板动态。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "项目 ID、Key、名称或 '__all__'"},
                "workspace_path": {"type": "string", "description": "可选：工作区路径"},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_sync_swarm",
        "description": "将指定原生 Swarm 的 workstreams（或 Worker 成员）幂等同步到项目甘特图与看板任务中，自动映射状态并保持进度同步。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "swarm_id": {"type": "string", "minLength": 1, "description": "Swarm 的 coordinator 会话 ID"},
                "project_id": {"type": "string", "description": "可选：目标项目 ID、Key 或名称（默认自动归属 Swarm 所在项目）"},
            },
            "required": ["swarm_id"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_scan_workspace",
        "description": "只读扫描指定项目（或当前工作区）绑定目录中的 Markdown 待办（TODO.md/DEVLOG.md/README.md 等）及 Git 分支与提交记录，可选一键导入为任务。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "项目 ID、Key 或名称"},
                "workspace_path": {"type": "string", "description": "可选：工作区路径"},
                "auto_import": {"type": "boolean", "default": False, "description": "是否直接把未导入的待办写入该项目看板"},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_list_projects",
        "description": "列出所有已同步的 Antigravity 项目与手动项目、关联工作区路径、会话活跃度及任务完成进度。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "workspace_path": {"type": "string", "description": "可选：传入当前工作区路径以优先排序匹配项目"},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_create_project",
        "description": "创建一个新项目，并可选将其绑定到某个本地工作区目录（workspace_path）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "minLength": 1, "description": "项目名称"},
                "key": {"type": "string", "description": "项目短代号（2-6 位英文/数字，如 WEB、CV）"},
                "description": {"type": "string", "description": "项目描述"},
                "workspace_path": {"type": "string", "description": "绑定的本地工作区绝对路径"},
                "color": {"type": "string", "description": "项目主题色 Hex（可选）"},
            },
            "required": ["name"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_list_tasks",
        "description": "查询指定项目（支持 '__all__' 查全部项目）或当前工作区关联项目下的任务列表与甘特图排期。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "项目 ID、Key、名称或 '__all__'"},
                "workspace_path": {"type": "string", "description": "当前工作区路径（自动查找绑定项目）"},
                "status": {"type": "string", "enum": list(VALID_STATUSES)},
                "priority": {"type": "string", "enum": list(VALID_PRIORITIES)},
                "label": {"type": "string"},
                "query": {"type": "string", "description": "关键词搜索"},
                "scheduled_only": {"type": "boolean", "default": False},
                "include_backlog": {"type": "boolean", "default": True},
                "today_only": {"type": "boolean", "default": False, "description": "仅返回今日待办与已逾期未完成任务"},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_create_task",
        "description": "在项目中创建任务并可选设置甘特图起止日期、优先级、标签、子任务与关联文件。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "目标项目 ID、Key 或名称"},
                "workspace_path": {"type": "string", "description": "若未指定 project_id，自动匹配对应 Antigravity 工作区项目"},
                **TASK_SCHEMA_PROPS,
            },
            "required": ["title"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_update_task",
        "description": "更新指定任务（通过 task_id 或 task_key 如 BICV-1）的状态、排期、优先级、子任务、依赖或描述。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "minLength": 1, "description": "任务 ID 或编号（如 BICV-1）"},
                "project_id": {"type": "string", "description": "可选：转移任务到目标项目 ID、Key、名称或 'inbox'"},
                **TASK_SCHEMA_PROPS,
            },
            "required": ["task_id"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_delete_task",
        "description": "删除指定任务（通过 task_id 或 task_key）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "minLength": 1, "description": "任务 ID 或编号"},
            },
            "required": ["task_id"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": True, "openWorldHint": False},
    },
    {
        "name": "board_export_project",
        "description": "导出项目与任务排期为 JSON 或包含 Mermaid 甘特图的 Markdown 文档。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "可选：仅导出指定项目，不填或 '__all__' 导出全部"},
                "format": {"type": "string", "enum": ["json", "markdown"], "default": "markdown"},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_finish_day",
        "description": "结束今日工作流：停止当前专注计时器，将今日未完成及逾期任务一键顺延到明天（或退回待办池），并汇总今日完成与专注数据。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["postpone_tomorrow", "move_to_backlog"],
                    "default": "postpone_tomorrow",
                    "description": "未完成任务处理方式：顺延到明天或移回待办池",
                },
                "project_id": {"type": "string", "description": "可选：仅处理指定项目，不填或 '__all__' 处理全部项目"},
                "task_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "可选：仅处理指定的任务 ID 或 task_key 列表",
                },
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_generate_report",
        "description": "生成今日日报、近 7 天周报或近 30 天复盘统计与 Markdown 报告，自动融合已完成任务、累计专注工时、项目投入占比、本地 Git 提交与 Antigravity 会话记录。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "range": {
                    "type": "string",
                    "enum": ["today", "7d", "30d"],
                    "default": "7d",
                    "description": "统计周期：today（今日日报）、7d（近7天周报）或 30d（近30天复盘）",
                },
                "project_id": {"type": "string", "description": "可选：项目 ID、Key、名称或 '__all__'"},
                "workspace_path": {"type": "string", "description": "可选：按工作区路径定位项目"},
                "include_git": {"type": "boolean", "default": True, "description": "是否采集绑定工作区期间内的 Git 提交"},
                "include_sessions": {"type": "boolean", "default": True, "description": "是否融合期间内的 Antigravity 会话记录"},
                "include_in_progress": {"type": "boolean", "default": True, "description": "是否包含进行中与下一步计划"},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_morning_brief",
        "description": "生成今日晨间规划（Morning Brief）：结合逾期任务、今日截止、进行中任务、72h 内甘特图里程碑与绑定 Git 仓库未提交改动，自动推荐 Top 3 优先事项并输出可直接执行的 Agent 晨间规划指令；传入 apply_task_ids 可一键采纳排入今日。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "可选：项目 ID、Key、名称或 '__all__'"},
                "workspace_path": {"type": "string", "description": "可选：当前工作区路径"},
                "top_n": {"type": "integer", "minimum": 1, "maximum": 8, "default": 3, "description": "推荐优先事项数量（默认 3）"},
                "apply_task_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "可选：将指定的任务 ID 或 task_key 一键采纳排入今日待办",
                },
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_archive_project",
        "description": "归档或取消归档指定项目。归档后项目不会出现在全局今日/总览统计中，可随时在侧栏「已归档项目」中查看或恢复（内置收集箱不可归档）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "minLength": 1, "description": "项目 ID、Key 或名称"},
                "archived": {"type": "boolean", "default": True, "description": "true 为归档，false 为恢复活跃"},
            },
            "required": ["project_id"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_backup",
        "description": "管理本地 SQLite 自动滚动备份与自定义同步目录（如 iCloud Drive / 私有 Git 目录）：支持查看快照列表、立即备份、配置保留天数与同步目录、以及安全恢复（恢复前自动生成防误操作快照）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["list", "create", "configure", "restore"],
                    "default": "list",
                    "description": "操作类型：list / create / configure / restore",
                },
                "custom_dir": {"type": "string", "description": "自定义同步备份目录（如 ~/Library/Mobile Documents/com~apple~CloudDocs/AgyBoardBackups），传空字符串可取消"},
                "keep_days": {"type": "integer", "minimum": 1, "maximum": 90, "description": "本地滚动快照保留天数（默认 14）"},
                "auto_enabled": {"type": "boolean", "description": "是否启用每日自动滚动备份"},
                "backup_path": {"type": "string", "description": "restore 操作要恢复的 .db 或 .json 备份文件绝对路径"},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "board_sync_todo_file",
        "description": "按需将指定任务的完成状态显式回写到绑定的工作区 Markdown 源文件（精确切换对应 `- [ ]` / `- [x]` 复选框，不静默自动改动代码仓）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "minLength": 1, "description": "任务 ID 或编号（如 BICV-1）"},
            },
            "required": ["task_id"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    # ----------------- App-only tools (hidden from model) -----------------
    {
        "name": "board_app_bootstrap",
        "description": "App-only: sync Antigravity projects and fetch snapshot.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "workspace_path": {"type": "string"},
                "prefer_active_agy": {"type": "boolean", "default": False},
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_sync_agy",
        "description": "App-only: force re-sync of Antigravity projects and return fresh snapshot.",
        "inputSchema": {
            "type": "object",
            "properties": {"project_id": {"type": "string"}},
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_sync_swarm",
        "description": "App-only: sync a native Swarm's workstreams/members into Kaneo tasks and return fresh snapshot.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "swarm_id": {"type": "string", "minLength": 1},
                "project_id": {"type": "string"},
                "return_project_id": {"type": "string"},
            },
            "required": ["swarm_id"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_scan_workspace",
        "description": "App-only: scan local workspace folders for Markdown TODOs and Git status.",
        "inputSchema": {
            "type": "object",
            "properties": {"project_id": {"type": "string", "minLength": 1}},
            "required": ["project_id"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_import_todos",
        "description": "App-only: import selected scanned workspace TODOs into a project.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "minLength": 1},
                "items": {"type": "array", "items": {"type": "object"}},
                "schedule_unscheduled": {"type": "boolean", "default": True},
            },
            "required": ["project_id", "items"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_import_conversation",
        "description": "App-only: convert an Antigravity conversation into a scheduled task.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "minLength": 1},
                "conversation_id": {"type": "string", "minLength": 1},
                "title": {"type": "string", "minLength": 1},
                "conv_date": {"type": "string"},
                "status": {"type": "string", "enum": list(VALID_STATUSES)},
                "return_project_id": {"type": "string"},
            },
            "required": ["project_id", "conversation_id", "title"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_save_project",
        "description": "App-only: create, update, archive, unarchive, or delete a project.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["create", "update", "delete", "archive", "unarchive"]},
                "project_id": {"type": "string"},
                "name": {"type": "string"},
                "key": {"type": "string"},
                "description": {"type": "string"},
                "workspace_path": {"type": "string"},
                "color": {"type": "string"},
            },
            "required": ["action"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_save_task",
        "description": "App-only: create or update a task and return fresh snapshot.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string"},
                "project_id": {"type": "string"},
                "move_to_project_id": {"type": "string"},
                "return_project_id": {"type": "string"},
                "position": {"type": "number"},
                **TASK_SCHEMA_PROPS,
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_delete_task",
        "description": "App-only: delete a task and return fresh snapshot.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "minLength": 1},
                "project_id": {"type": "string"},
            },
            "required": ["task_id"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_reorder_tasks",
        "description": "App-only: batch update task statuses and positions.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "minLength": 1},
                "updates": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "status": {"type": "string", "enum": list(VALID_STATUSES)},
                            "position": {"type": "number"},
                        },
                        "required": ["id"],
                    },
                },
            },
            "required": ["project_id", "updates"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_set_prefs",
        "description": "App-only: persist UI preferences.",
        "inputSchema": {
            "type": "object",
            "properties": {"patch": {"type": "object"}},
            "required": ["patch"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_export",
        "description": "App-only: export project(s) as JSON or Markdown.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "format": {"type": "string", "enum": ["json", "markdown"]},
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_import",
        "description": "App-only: import JSON or Markdown tasks.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "content": {"type": "string", "minLength": 1},
                "format": {"type": "string", "enum": ["auto", "json", "markdown"], "default": "auto"},
                "target_project_id": {"type": "string"},
            },
            "required": ["content"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_timer",
        "description": "App-only: start or stop the Today focus/pomodoro timer.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["start", "stop"]},
                "task_id": {"type": "string"},
                "mode": {"type": "string", "enum": ["pomodoro", "stopwatch", "break"]},
                "pomodoro_minutes": {"type": "integer", "minimum": 1, "maximum": 120},
                "return_project_id": {"type": "string"},
            },
            "required": ["action"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_finish_day",
        "description": "App-only: finish today by postponing unfinished tasks to tomorrow or backlog.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["postpone_tomorrow", "move_to_backlog"]},
                "task_ids": {"type": "array", "items": {"type": "string"}},
                "project_id": {"type": "string"},
                "return_project_id": {"type": "string"},
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_postpone_overdue",
        "description": "App-only: move all overdue tasks in scope to today.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "return_project_id": {"type": "string"},
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_review",
        "description": "App-only: fetch review analytics, focus trends, project breakdown, and Markdown report.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "range": {"type": "string", "enum": ["today", "7d", "30d"], "default": "7d"},
                "project_id": {"type": "string"},
                "include_git": {"type": "boolean", "default": True},
                "include_sessions": {"type": "boolean", "default": True},
                "include_in_progress": {"type": "boolean", "default": True},
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_morning_brief",
        "description": "App-only: fetch Morning Brief recommendations or adopt selected tasks into Today.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "top_n": {"type": "integer", "minimum": 1, "maximum": 8, "default": 3},
                "apply_task_ids": {"type": "array", "items": {"type": "string"}},
                "return_project_id": {"type": "string"},
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_backup",
        "description": "App-only: list, create, configure, or restore local/synced backups.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["list", "create", "configure", "restore"]},
                "custom_dir": {"type": "string"},
                "keep_days": {"type": "integer", "minimum": 1, "maximum": 90},
                "auto_enabled": {"type": "boolean"},
                "backup_path": {"type": "string"},
                "return_project_id": {"type": "string"},
            },
            "required": ["action"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "board_app_sync_todo_file",
        "description": "App-only: explicitly write back a task checkbox state to its bound Markdown TODO file.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "minLength": 1},
                "return_project_id": {"type": "string"},
            },
            "required": ["task_id"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
]

_STDOUT_LOCK = threading.Lock()


def _write_stdout(message: dict[str, Any]) -> None:
    payload = (json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8")
    with _STDOUT_LOCK:
        sys.stdout.buffer.write(payload)
        sys.stdout.buffer.flush()


def _read_ui_resource(uri: str) -> str:
    env_map = {
        WORKSPACE_URI: ("AGY_BOARD_WORKSPACE_HTML", "workspace.html"),
        AUXPANE_URI: ("AGY_BOARD_AUXPANE_HTML", "auxpane.html"),
    }
    if uri not in env_map:
        raise LookupError(f"Unknown UI resource: {uri}")
    env_var, filename = env_map[uri]
    override = os.environ.get(env_var, "").strip()
    target = Path(override).expanduser() if override else (UI_DIST_DIR / filename)
    if not target.is_file():
        raise FileNotFoundError(f"UI bundle not built yet: {target}")
    return target.read_text(encoding="utf-8")


def _format_summary(name: str, data: dict[str, Any]) -> str:
    if name in {"board_open_workspace", "board_open_panel"}:
        active_id = data.get("active_project_id")
        projects = data.get("projects") or []
        tasks = data.get("tasks") or []
        if active_id == ALL_PROJECTS_ID:
            return f"已打开「全部项目总览」：共 {len(projects)} 个项目、{len(tasks)} 项任务。"
        active = next((p for p in projects if p["id"] == active_id), None)
        if active:
            done = sum(1 for t in tasks if t["status"] == "done")
            sched = sum(1 for t in tasks if t["start_date"] or t["due_date"])
            return (
                f"已打开项目「{active['name']} ({active['key']})」："
                f"共 {len(tasks)} 项任务（已完成 {done}，已排期甘特图 {sched}），已同步 {len(projects)} 个项目。"
            )
        return f"已打开项目管理工作台（当前 {len(projects)} 个项目）。"
    if name == "board_sync_projects":
        return (
            f"已同步 Antigravity 项目：共发现 {data.get('discovered', 0)} 个真实项目"
            f"（新增 {data.get('added', 0)}，更新 {data.get('updated', 0)}）。"
        )
    if name == "board_list_swarms":
        swarms = data.get("swarms") or []
        if not swarms:
            return "当前未发现关联的原生 Swarm 实例。"
        lines = []
        for s in swarms:
            ws_cnt = len((s.get("view") or {}).get("workstreams") or [])
            lines.append(
                f"- [{s['status']}] {s['title']} (swarm_id={s['swarm_id'][:8]}, 项目={s['project_name']}, workers={s['worker_count']}, workstreams={ws_cnt})"
            )
        return "\n".join(lines)
    if name == "board_sync_swarm":
        return (
            f"已将 Swarm `{str(data.get('swarm_id', ''))[:8]}` 同步到看板与甘特图："
            f"新建 {data.get('created', 0)} 项、更新 {data.get('updated', 0)} 项任务。"
        )
    if name == "board_scan_workspace":
        todos = data.get("todos") or []
        repos = data.get("git_repos") or []
        imp = data.get("import_result")
        extra = f"，已自动导入 {imp['imported']} 条待办" if imp else ""
        return (
            f"扫描项目「{data.get('project_name', '')}」完成："
            f"发现 {len(todos)} 条 Markdown 待办、{len(repos)} 个 Git 仓库{extra}。"
        )
    if name == "board_list_projects":
        projects = data.get("projects") or []
        if not projects:
            return "当前暂无项目。"
        lines = []
        for p in projects:
            st = p["stats"]
            src = "AGY" if p.get("source") == "antigravity" else "手动"
            act = " [当前活跃]" if p.get("is_active_agy") else ""
            wp = f" | 工作区: {p['workspace_path']}" if p["workspace_path"] else ""
            lines.append(
                f"- [{src}] {p['name']} ({p['key']}){act}: {st['done']}/{st['total']} 已完成, "
                f"{p.get('conversation_count', 0)} 个会话{wp}"
            )
        return "\n".join(lines)
    if name == "board_list_tasks":
        tasks = data.get("tasks") or []
        if not tasks:
            return "未找到匹配的任务。"
        lines = []
        for t in tasks:
            dr = ""
            if t["start_date"] or t["due_date"]:
                dr = f" [{t['start_date'] or '?'} → {t['due_date'] or '?'}]"
            lines.append(
                f"- {t['task_key']} [{STATUS_LABELS_ZH.get(t['status'], t['status'])}/{PRIORITY_LABELS_ZH.get(t['priority'], t['priority'])}] {t['title']}{dr}"
            )
        return "\n".join(lines)
    if name in {"board_create_task", "board_update_task"}:
        t = data.get("task") or {}
        dr = f" ({t.get('start_date') or '?'} → {t.get('due_date') or '?'})" if (t.get("start_date") or t.get("due_date")) else ""
        return f"已保存任务 {t.get('task_key')}: {t.get('title')} [{STATUS_LABELS_ZH.get(t.get('status', ''), t.get('status', ''))}]{dr}"
    if name == "board_export_project":
        return data.get("content", "")
    if name == "board_finish_day":
        mins = int(data.get("focus_seconds_today", 0)) // 60
        target_label = "明天" if data.get("action") == "postpone_tomorrow" else "待办池"
        return (
            f"今日工作已收尾：今日完成 {data.get('done_today', 0)} 项、累计专注 {mins} 分钟，"
            f"已将 {data.get('moved', 0)} 项未完成任务顺延至{target_label}。"
        )
    if name == "board_generate_report":
        return str(data.get("markdown_report") or "")
    if name == "board_morning_brief":
        s = data.get("summary") or {}
        recs = data.get("recommended") or []
        lines = [
            f"晨间规划 ({data.get('today', '')} · {data.get('scope_name', '')})："
            f"逾期 {s.get('overdue', 0)}、今日 {s.get('today_active', 0)}、72h内到期 {s.get('upcoming_72h', 0)}、未提交仓库 {s.get('dirty_repo_count', 0)}。"
        ]
        for idx, item in enumerate(recs, start=1):
            lines.append(f"{idx}. {item['task_key']} {item['title']}（{'、'.join(item.get('reasons') or [])}）")
        applied = data.get("apply_result")
        if applied:
            lines.append(f"已采纳 {applied.get('applied', 0)} 项排入今日待办。")
        return "\n".join(lines)
    if name == "board_archive_project":
        p = data.get("project") or {}
        verb = "已归档" if p.get("archived") else "已恢复活跃"
        return f"{verb}项目「{p.get('name', '')} ({p.get('key', '')})」。"
    if name == "board_backup":
        if data.get("restored"):
            return f"已从 {data.get('source', '')} 恢复备份（{data.get('projects', 0)} 个项目，{data.get('tasks', 0)} 项任务），恢复前已保存安全快照。"
        if data.get("created"):
            extra = f"，已同步至 {data['custom_latest_path']}" if data.get("custom_latest_path") else ""
            return f"已创建本地备份 `{data.get('filename', '')}`{extra}。"
        bks = data.get("backups") or []
        return f"当前共有 {len(bks)} 份备份快照（自动每日备份：{'开启' if data.get('auto_backup_enabled') else '关闭'}，保留 {data.get('backup_keep_days', 14)} 天）。"
    if name == "board_sync_todo_file":
        if data.get("already_synced"):
            return f"`{data.get('relative_file', '')}:{data.get('line_no', '')}` 复选框状态已一致，无需改动。"
        return f"已同步 {data.get('task_key', '')} 至 `{data.get('relative_file', '')}:{data.get('line_no', '')}`：{data.get('new_line', '')}"
    return json.dumps(data, ensure_ascii=False)


def _call_tool(store: KaneoStore, name: str, args: dict[str, Any]) -> dict[str, Any]:
    if name == "board_open_workspace":
        return store.get_snapshot(
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
            view=args.get("view"),
            prefer_active_agy=False,
        )
    if name == "board_open_panel":
        return store.get_snapshot(
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
            view=args.get("view"),
            prefer_active_agy=not args.get("project_id") and not args.get("workspace_path"),
        )
    if name == "board_sync_projects":
        res = store.sync_antigravity_projects()
        res["projects"] = store.list_projects()
        return res
    if name == "board_list_swarms":
        swarms = store.list_swarms(
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
        )
        return {"swarms": swarms, "count": len(swarms)}
    if name == "board_sync_swarm":
        return store.sync_swarm_to_tasks(
            swarm_id=str(args["swarm_id"]),
            project_id=args.get("project_id"),
        )
    if name == "board_scan_workspace":
        pid = store.resolve_project_id(
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
            prefer_active_agy=True,
        )
        if not pid or pid == ALL_PROJECTS_ID:
            raise ValueError("Please specify a concrete project_id or workspace_path to scan.")
        scan = store.scan_project_workspace(pid)
        if args.get("auto_import"):
            pending = [t for t in scan["todos"] if not t.get("already_imported")]
            scan["import_result"] = store.import_workspace_todos(pid, pending)
        return scan
    if name == "board_list_projects":
        return {"projects": store.list_projects(workspace_path=args.get("workspace_path"), refresh_agy=True)}
    if name == "board_create_project":
        proj = store.create_project(
            name=str(args["name"]),
            key=args.get("key"),
            description=str(args.get("description") or ""),
            workspace_path=str(args.get("workspace_path") or ""),
            color=str(args.get("color") or "#18181b"),
        )
        store.set_preferences({"active_project_id": proj["id"]})
        return {"project": proj}
    if name == "board_list_tasks":
        tasks = store.list_tasks(
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
            status=args.get("status"),
            priority=args.get("priority"),
            label=args.get("label"),
            query=args.get("query"),
            scheduled_only=bool(args.get("scheduled_only", False)),
            include_backlog=bool(args.get("include_backlog", True)),
            today_only=bool(args.get("today_only", False)),
        )
        return {"tasks": tasks, "count": len(tasks)}
    if name == "board_create_task":
        task = store.create_task(
            title=str(args["title"]),
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
            description=str(args.get("description") or ""),
            status=str(args.get("status") or "todo"),
            priority=str(args.get("priority") or "medium"),
            start_date=args.get("start_date"),
            due_date=args.get("due_date"),
            assignee=str(args.get("assignee") or ""),
            labels=args.get("labels"),
            subtasks=args.get("subtasks"),
            blocked_by=args.get("blocked_by"),
            linked_files=args.get("linked_files"),
            external_links=args.get("external_links"),
            planned_today=args.get("planned_today"),
            estimate_minutes=args.get("estimate_minutes"),
            spent_seconds=args.get("spent_seconds"),
            recurrence=str(args.get("recurrence") or ""),
        )
        return {"task": task}
    if name == "board_update_task":
        tid = str(args["task_id"])
        patch = {k: v for k, v in args.items() if k != "task_id"}
        task = store.update_task(tid, patch)
        return {"task": task}
    if name == "board_delete_task":
        return store.delete_task(str(args["task_id"]))
    if name == "board_export_project":
        return store.export_data(
            fmt=str(args.get("format") or "markdown"),
            project_id=args.get("project_id"),
        )
    if name == "board_finish_day":
        return store.finish_day(
            action=str(args.get("action") or "postpone_tomorrow"),
            task_ids=args.get("task_ids"),
            project_id=args.get("project_id"),
        )
    if name == "board_generate_report":
        return store.get_review_report(
            range_key=str(args.get("range") or "7d"),
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
            include_git=bool(args.get("include_git", True)),
            include_sessions=bool(args.get("include_sessions", True)),
            include_in_progress=bool(args.get("include_in_progress", True)),
        )
    if name == "board_morning_brief":
        apply_ids = args.get("apply_task_ids")
        apply_res = None
        if isinstance(apply_ids, list) and apply_ids:
            apply_res = store.apply_morning_plan(apply_ids, project_id=args.get("project_id"))
        brief = store.get_morning_brief(
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
            top_n=int(args.get("top_n") or 3),
        )
        if apply_res is not None:
            brief["apply_result"] = apply_res
        return brief
    if name == "board_archive_project":
        proj = store.archive_project(
            str(args["project_id"]),
            archived=bool(args.get("archived", True)),
        )
        return {"project": proj}
    if name == "board_backup":
        action = str(args.get("action") or "list").strip().lower()
        if action == "list":
            return store.list_backups()
        if action == "create":
            return store.create_backup(
                reason="manual",
                custom_dir=args.get("custom_dir"),
                keep_days=args.get("keep_days"),
            )
        if action == "configure":
            return store.configure_backup(
                auto_enabled=args.get("auto_enabled"),
                keep_days=args.get("keep_days"),
                custom_dir=args.get("custom_dir"),
            )
        if action == "restore":
            return store.restore_backup(str(args.get("backup_path") or ""))
        raise ValueError(f"Unsupported backup action: {action}")
    if name == "board_sync_todo_file":
        return store.sync_task_to_source_markdown(str(args["task_id"]))

    # ---------------- App-only handlers ----------------
    if name == "board_app_bootstrap":
        return store.get_snapshot(
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
            prefer_active_agy=bool(args.get("prefer_active_agy", False)),
        )
    if name == "board_app_sync_agy":
        sync_res = store.sync_antigravity_projects()
        snap = store.get_snapshot(project_id=args.get("project_id"))
        snap["sync_result"] = sync_res
        return snap
    if name == "board_app_sync_swarm":
        sync_res = store.sync_swarm_to_tasks(
            swarm_id=str(args["swarm_id"]),
            project_id=args.get("project_id"),
        )
        ret_pid = args.get("return_project_id") or sync_res["project_id"]
        snap = store.get_snapshot(project_id=ret_pid)
        snap["swarm_sync_result"] = sync_res
        return snap
    if name == "board_app_scan_workspace":
        return store.scan_project_workspace(str(args["project_id"]))
    if name == "board_app_import_todos":
        pid = str(args["project_id"])
        res = store.import_workspace_todos(
            pid,
            args.get("items") or [],
            schedule_unscheduled=bool(args.get("schedule_unscheduled", True)),
        )
        snap = store.get_snapshot(project_id=pid)
        snap["import_result"] = res
        return snap
    if name == "board_app_import_conversation":
        task = store.import_conversation_as_task(
            project_id=str(args["project_id"]),
            conversation_id=str(args["conversation_id"]),
            title=str(args["title"]),
            conv_date=args.get("conv_date"),
            status=args.get("status"),
        )
        ret_pid = args.get("return_project_id") or task["project_id"]
        snap = store.get_snapshot(project_id=ret_pid)
        snap["saved_task"] = task
        return snap
    if name == "board_app_save_project":
        action = args["action"]
        if action == "create":
            proj = store.create_project(
                name=str(args.get("name") or ""),
                key=args.get("key"),
                description=str(args.get("description") or ""),
                workspace_path=str(args.get("workspace_path") or ""),
                color=str(args.get("color") or "#18181b"),
            )
            store.set_preferences({"active_project_id": proj["id"]})
            snap = store.get_snapshot(project_id=proj["id"])
            snap["saved_project"] = proj
            return snap
        if action == "update":
            proj = store.update_project(
                str(args["project_id"]),
                name=args.get("name"),
                key=args.get("key"),
                description=args.get("description"),
                workspace_path=args.get("workspace_path"),
                color=args.get("color"),
            )
            snap = store.get_snapshot(project_id=proj["id"])
            snap["saved_project"] = proj
            return snap
        if action == "delete":
            store.delete_project(str(args["project_id"]))
            return store.get_snapshot()
        if action in {"archive", "unarchive"}:
            proj = store.archive_project(str(args["project_id"]), archived=(action == "archive"))
            next_pid = None if action == "archive" else proj["id"]
            snap = store.get_snapshot(project_id=next_pid)
            snap["saved_project"] = proj
            return snap
        raise ValueError(f"Unsupported project action: {action}")
    if name == "board_app_save_task":
        tid = args.get("task_id")
        spawned_task = None
        if tid:
            patch = {
                k: v
                for k, v in args.items()
                if k not in {"task_id", "project_id", "move_to_project_id", "return_project_id"}
            }
            if args.get("move_to_project_id"):
                patch["project_id"] = args["move_to_project_id"]
            task = store.update_task(str(tid), patch)
            spawned_task = task.pop("spawned_task", None)
        else:
            task = store.create_task(
                title=str(args.get("title") or ""),
                project_id=args.get("project_id"),
                description=str(args.get("description") or ""),
                status=str(args.get("status") or "todo"),
                priority=str(args.get("priority") or "medium"),
                start_date=args.get("start_date"),
                due_date=args.get("due_date"),
                assignee=str(args.get("assignee") or ""),
                labels=args.get("labels"),
                subtasks=args.get("subtasks"),
                blocked_by=args.get("blocked_by"),
                linked_files=args.get("linked_files"),
                external_links=args.get("external_links"),
                planned_today=args.get("planned_today"),
                estimate_minutes=args.get("estimate_minutes"),
                spent_seconds=args.get("spent_seconds"),
                recurrence=str(args.get("recurrence") or ""),
            )
        ret_pid = args.get("return_project_id") or task["project_id"]
        snap = store.get_snapshot(project_id=ret_pid)
        snap["saved_task"] = task
        if spawned_task:
            snap["spawned_task"] = spawned_task
        return snap
    if name == "board_app_delete_task":
        res = store.delete_task(str(args["task_id"]))
        snap = store.get_snapshot(project_id=args.get("project_id"))
        snap["deleted_result"] = res
        return snap
    if name == "board_app_reorder_tasks":
        pid = str(args["project_id"])
        store.reorder_tasks(pid, args.get("updates") or [])
        return store.get_snapshot(project_id=pid)
    if name == "board_app_set_prefs":
        prefs = store.set_preferences(args.get("patch") or {})
        return {"preferences": prefs}
    if name == "board_app_export":
        return store.export_data(
            fmt=str(args.get("format") or "json"),
            project_id=args.get("project_id"),
        )
    if name == "board_app_import":
        res = store.import_data(
            content=str(args["content"]),
            fmt=str(args.get("format") or "auto"),
            target_project_id=args.get("target_project_id"),
        )
        snap = store.get_snapshot(project_id=res.get("active_project_id") or args.get("target_project_id"))
        snap["import_result"] = res
        return snap
    if name == "board_app_timer":
        res = store.toggle_focus_timer(
            action=str(args["action"]),
            task_id=args.get("task_id"),
            mode=args.get("mode"),
            pomodoro_minutes=args.get("pomodoro_minutes"),
        )
        ret_pid = args.get("return_project_id") or (res.get("task") or {}).get("project_id")
        snap = store.get_snapshot(project_id=ret_pid)
        snap["timer_result"] = res
        return snap
    if name == "board_app_finish_day":
        res = store.finish_day(
            action=str(args.get("action") or "postpone_tomorrow"),
            task_ids=args.get("task_ids"),
            project_id=args.get("project_id"),
        )
        ret_pid = args.get("return_project_id") or args.get("project_id")
        snap = store.get_snapshot(project_id=ret_pid)
        snap["finish_day_result"] = res
        return snap
    if name == "board_app_postpone_overdue":
        res = store.postpone_overdue_to_today(project_id=args.get("project_id"))
        ret_pid = args.get("return_project_id") or args.get("project_id")
        snap = store.get_snapshot(project_id=ret_pid)
        snap["postpone_result"] = res
        return snap
    if name == "board_app_review":
        return store.get_review_report(
            range_key=str(args.get("range") or "7d"),
            project_id=args.get("project_id"),
            include_git=bool(args.get("include_git", True)),
            include_sessions=bool(args.get("include_sessions", True)),
            include_in_progress=bool(args.get("include_in_progress", True)),
        )
    if name == "board_app_morning_brief":
        apply_ids = args.get("apply_task_ids")
        if isinstance(apply_ids, list) and apply_ids:
            res = store.apply_morning_plan(apply_ids, project_id=args.get("project_id"))
            ret_pid = args.get("return_project_id") or args.get("project_id")
            snap = store.get_snapshot(project_id=ret_pid)
            snap["morning_apply_result"] = res
            return snap
        return store.get_morning_brief(
            project_id=args.get("project_id"),
            top_n=int(args.get("top_n") or 3),
        )
    if name == "board_app_backup":
        action = str(args["action"]).strip().lower()
        if action == "list":
            return store.list_backups()
        if action == "create":
            created = store.create_backup(
                reason="manual",
                custom_dir=args.get("custom_dir"),
                keep_days=args.get("keep_days"),
            )
            state = store.list_backups()
            state["backup_result"] = created
            return state
        if action == "configure":
            return store.configure_backup(
                auto_enabled=args.get("auto_enabled"),
                keep_days=args.get("keep_days"),
                custom_dir=args.get("custom_dir"),
            )
        if action == "restore":
            restored = store.restore_backup(str(args.get("backup_path") or ""))
            snap = store.get_snapshot(project_id=args.get("return_project_id"))
            snap["restore_result"] = restored
            return snap
        raise ValueError(f"Unsupported backup action: {action}")
    if name == "board_app_sync_todo_file":
        res = store.sync_task_to_source_markdown(str(args["task_id"]))
        snap = store.get_snapshot(project_id=args.get("return_project_id"))
        snap["todo_sync_result"] = res
        return snap

    raise LookupError(f"Unknown tool: {name}")


def handle_message(store: KaneoStore, message: dict[str, Any]) -> dict[str, Any]:
    method = message.get("method")
    params = message.get("params") or {}

    if method == "initialize":
        return {
            "protocolVersion": params.get("protocolVersion", "2025-03-26"),
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": SERVER_INFO,
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "resources/list":
        return {"resources": RESOURCES}
    if method == "resources/read":
        uri = params.get("uri")
        if not isinstance(uri, str) or not uri:
            raise ValueError("Invalid resources/read uri.")
        html = _read_ui_resource(uri)
        return {
            "contents": [
                {
                    "uri": uri,
                    "mimeType": MIME_MCP_APP,
                    "text": html,
                    "_meta": {"ui": {"prefersBorder": False}},
                }
            ]
        }
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        if not isinstance(name, str) or not isinstance(args, dict):
            raise ValueError("Invalid tools/call parameters.")
        try:
            data = _call_tool(store, name, args)
            encoded = json.dumps(data, ensure_ascii=False).encode("utf-8")
            structured = data if len(encoded) <= MAX_STRUCTURED_BYTES else {"truncated": True}
            return {
                "content": [{"type": "text", "text": _format_summary(name, data)}],
                "structuredContent": structured,
            }
        except (ValueError, KeyError, FileNotFoundError, json.JSONDecodeError) as exc:
            return {"isError": True, "content": [{"type": "text", "text": str(exc)}]}

    raise LookupError(f"Unknown MCP method: {method}")


def _dispatch_request(store: KaneoStore, message: dict[str, Any]) -> None:
    reply: dict[str, Any] = {"jsonrpc": "2.0", "id": message["id"]}
    try:
        reply["result"] = handle_message(store, message)
    except LookupError as exc:
        reply["error"] = {"code": -32601, "message": str(exc)}
    except ValueError as exc:
        reply["error"] = {"code": -32602, "message": str(exc)}
    except Exception as exc:
        reply["error"] = {"code": -32603, "message": f"AgyBoard internal error: {exc}"}
    _write_stdout(reply)


def _parse_data_dir_arg(args: list[str]) -> Path | None:
    for idx, arg in enumerate(args):
        if arg.startswith("--data-dir="):
            val = arg.split("=", 1)[1].strip()
            if val:
                return Path(val).expanduser()
        elif arg == "--data-dir" and idx + 1 < len(args):
            val = args[idx + 1].strip()
            if val:
                return Path(val).expanduser()
    return None


def main(argv: list[str] | None = None) -> int:
    cli_args = list(sys.argv[1:] if argv is None else argv)
    data_dir = _parse_data_dir_arg(cli_args)
    store = KaneoStore(data_dir=data_dir)

    if "--doctor" in cli_args:
        projects = store.list_projects()
        agy_projects = [p for p in projects if p.get("source") == "antigravity"]
        report = {
            "ok": (UI_DIST_DIR / "workspace.html").is_file() and (UI_DIST_DIR / "auxpane.html").is_file(),
            "version": __version__,
            "db_path": str(store.db_path),
            "projects": len(projects),
            "antigravity_projects": len(agy_projects),
            "workspace_html": (UI_DIST_DIR / "workspace.html").is_file(),
            "auxpane_html": (UI_DIST_DIR / "auxpane.html").is_file(),
        }
        print(json.dumps(report, indent=2, ensure_ascii=False))
        return 0 if report["ok"] else 1

    with ThreadPoolExecutor(max_workers=6, thread_name_prefix="kaneo-mcp") as pool:
        for raw_line in sys.stdin.buffer:
            line = raw_line.strip()
            if not line:
                continue
            try:
                message = json.loads(line.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                _write_stdout(
                    {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Invalid JSON."}}
                )
                continue
            if not isinstance(message, dict) or "id" not in message:
                continue
            if message.get("method") == "tools/call":
                pool.submit(_dispatch_request, store, message)
            else:
                _dispatch_request(store, message)
    return 0


if __name__ == "__main__":
    sys.exit(main())
