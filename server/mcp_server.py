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
from server.store import KaneoStore, PRIORITY_LABELS_ZH, STATUS_LABELS_ZH, VALID_PRIORITIES, VALID_STATUSES

SERVER_INFO = {"name": "kaneo-board", "version": __version__}
WORKSPACE_URI = "ui://kaneo-board/workspace.html"
AUXPANE_URI = "ui://kaneo-board/auxpane.html"
MIME_MCP_APP = "text/html;profile=mcp-app"
ROOT_DIR = Path(__file__).resolve().parent.parent
UI_DIST_DIR = ROOT_DIR / "ui" / "dist"
MAX_STRUCTURED_BYTES = 768 * 1024

RESOURCES: list[dict[str, Any]] = [
    {
        "uri": WORKSPACE_URI,
        "name": "项目管理工作台 (Kaneo 风格)",
        "description": "全屏多项目管理工作台，包含 Kaneo 风格甘特图、看板、任务清单与工作区项目分组。",
        "mimeType": MIME_MCP_APP,
        "_meta": {"ui": {"prefersBorder": False}},
    },
    {
        "uri": AUXPANE_URI,
        "name": "项目甘特图与任务面板",
        "description": "右侧辅助面板轻量甘特图与任务列表，支持与当前对话 Agent 一键联动。",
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
}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "kaneo_open_workspace",
        "description": "打开左侧栏全屏项目管理工作台（Kaneo 风格甘特图、看板、任务清单与 Backlog）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "可选：项目 ID、Key 或名称"},
                "workspace_path": {"type": "string", "description": "可选：当前工作区绝对路径，自动匹配关联项目"},
                "view": {"type": "string", "enum": ["gantt", "board", "list", "backlog"]},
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
        "name": "kaneo_open_panel",
        "description": "在右侧「插件」辅助面板打开轻量 Kaneo 甘特图与任务看板，支持边对话边排期与一键发送任务给 Agent。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "可选：项目 ID、Key 或名称"},
                "workspace_path": {"type": "string", "description": "可选：当前工作区绝对路径，自动匹配关联项目"},
                "view": {"type": "string", "enum": ["gantt", "board", "list", "backlog"]},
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
        "name": "kaneo_list_projects",
        "description": "列出本地项目管理看板中的所有项目、工作区绑定路径及任务完成进度统计。",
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
        "name": "kaneo_create_project",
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
        "name": "kaneo_list_tasks",
        "description": "查询指定项目或当前工作区关联项目下的任务列表与甘特图排期。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "项目 ID、Key 或名称"},
                "workspace_path": {"type": "string", "description": "当前工作区路径（自动查找绑定项目）"},
                "status": {"type": "string", "enum": list(VALID_STATUSES)},
                "priority": {"type": "string", "enum": list(VALID_PRIORITIES)},
                "label": {"type": "string"},
                "query": {"type": "string", "description": "关键词搜索"},
                "scheduled_only": {"type": "boolean", "default": False},
                "include_backlog": {"type": "boolean", "default": True},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "kaneo_create_task",
        "description": "在项目中创建任务并可选设置甘特图起止日期、优先级、标签、子任务与关联文件。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "目标项目 ID、Key 或名称"},
                "workspace_path": {"type": "string", "description": "若未指定 project_id，自动匹配或创建对应工作区项目"},
                **TASK_SCHEMA_PROPS,
            },
            "required": ["title"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "kaneo_update_task",
        "description": "更新指定任务（通过 task_id 或 task_key 如 DEMO-3）的状态、排期、优先级、子任务、依赖或描述。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string", "minLength": 1, "description": "任务 ID 或编号（如 DEMO-3）"},
                **TASK_SCHEMA_PROPS,
            },
            "required": ["task_id"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False},
    },
    {
        "name": "kaneo_delete_task",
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
        "name": "kaneo_export_project",
        "description": "导出项目与任务排期为 JSON 或包含 Mermaid 甘特图的 Markdown 文档。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "可选：仅导出指定项目，不填则导出全部"},
                "format": {"type": "string", "enum": ["json", "markdown"], "default": "markdown"},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
    },
    # ----------------- App-only tools (hidden from model) -----------------
    {
        "name": "kaneo_app_bootstrap",
        "description": "App-only: fetch full project list, active project tasks, labels, and preferences.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "workspace_path": {"type": "string"},
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "kaneo_app_save_project",
        "description": "App-only: create, update, or delete a project.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["create", "update", "delete"]},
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
        "name": "kaneo_app_save_task",
        "description": "App-only: create or update a task and return fresh snapshot.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string"},
                "project_id": {"type": "string"},
                "position": {"type": "number"},
                **TASK_SCHEMA_PROPS,
            },
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "kaneo_app_delete_task",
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
        "name": "kaneo_app_reorder_tasks",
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
        "name": "kaneo_app_set_prefs",
        "description": "App-only: persist UI preferences.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "patch": {"type": "object"},
            },
            "required": ["patch"],
            "additionalProperties": False,
        },
        "_meta": {"ui": {"visibility": ["app"]}},
    },
    {
        "name": "kaneo_app_export",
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
        "name": "kaneo_app_import",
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
]

_STDOUT_LOCK = threading.Lock()


def _write_stdout(message: dict[str, Any]) -> None:
    payload = (json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8")
    with _STDOUT_LOCK:
        sys.stdout.buffer.write(payload)
        sys.stdout.buffer.flush()


def _read_ui_resource(uri: str) -> str:
    env_map = {
        WORKSPACE_URI: ("KANEO_WORKSPACE_HTML", "workspace.html"),
        AUXPANE_URI: ("KANEO_AUXPANE_HTML", "auxpane.html"),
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
    if name in {"kaneo_open_workspace", "kaneo_open_panel"}:
        active_id = data.get("active_project_id")
        projects = data.get("projects") or []
        active = next((p for p in projects if p["id"] == active_id), None)
        tasks = data.get("tasks") or []
        if active:
            done = sum(1 for t in tasks if t["status"] == "done")
            sched = sum(1 for t in tasks if t["start_date"] or t["due_date"])
            return (
                f"已打开项目「{active['name']} ({active['key']})」："
                f"共 {len(tasks)} 项任务（已完成 {done}，已排期甘特图 {sched}），本地共有 {len(projects)} 个项目。"
            )
        return f"已打开项目管理工作台（当前 {len(projects)} 个项目）。"
    if name == "kaneo_list_projects":
        projects = data.get("projects") or []
        if not projects:
            return "当前暂无项目。"
        lines = []
        for p in projects:
            st = p["stats"]
            wp = f" | 工作区: {p['workspace_path']}" if p["workspace_path"] else ""
            lines.append(
                f"- {p['name']} ({p['key']}, id={p['id']}): {st['done']}/{st['total']} 已完成, {st['scheduled']} 已排期{wp}"
            )
        return "\n".join(lines)
    if name == "kaneo_list_tasks":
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
    if name in {"kaneo_create_task", "kaneo_update_task"}:
        t = data.get("task") or {}
        dr = f" ({t.get('start_date') or '?'} → {t.get('due_date') or '?'})" if (t.get("start_date") or t.get("due_date")) else ""
        return f"已保存任务 {t.get('task_key')}: {t.get('title')} [{STATUS_LABELS_ZH.get(t.get('status', ''), t.get('status', ''))}]{dr}"
    if name == "kaneo_export_project":
        return data.get("content", "")
    return json.dumps(data, ensure_ascii=False)


def _call_tool(store: KaneoStore, name: str, args: dict[str, Any]) -> dict[str, Any]:
    if name in {"kaneo_open_workspace", "kaneo_open_panel"}:
        return store.get_snapshot(
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
            view=args.get("view"),
        )
    if name == "kaneo_list_projects":
        return {"projects": store.list_projects(workspace_path=args.get("workspace_path"))}
    if name == "kaneo_create_project":
        proj = store.create_project(
            name=str(args["name"]),
            key=args.get("key"),
            description=str(args.get("description") or ""),
            workspace_path=str(args.get("workspace_path") or ""),
            color=str(args.get("color") or "#18181b"),
        )
        store.set_preferences({"active_project_id": proj["id"]})
        return {"project": proj}
    if name == "kaneo_list_tasks":
        tasks = store.list_tasks(
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
            status=args.get("status"),
            priority=args.get("priority"),
            label=args.get("label"),
            query=args.get("query"),
            scheduled_only=bool(args.get("scheduled_only", False)),
            include_backlog=bool(args.get("include_backlog", True)),
        )
        return {"tasks": tasks, "count": len(tasks)}
    if name == "kaneo_create_task":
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
        )
        return {"task": task}
    if name == "kaneo_update_task":
        tid = str(args["task_id"])
        patch = {k: v for k, v in args.items() if k != "task_id"}
        task = store.update_task(tid, patch)
        return {"task": task}
    if name == "kaneo_delete_task":
        return store.delete_task(str(args["task_id"]))
    if name == "kaneo_export_project":
        return store.export_data(
            fmt=str(args.get("format") or "markdown"),
            project_id=args.get("project_id"),
        )

    # ---------------- App-only handlers ----------------
    if name == "kaneo_app_bootstrap":
        return store.get_snapshot(
            project_id=args.get("project_id"),
            workspace_path=args.get("workspace_path"),
        )
    if name == "kaneo_app_save_project":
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
        raise ValueError(f"Unsupported project action: {action}")
    if name == "kaneo_app_save_task":
        tid = args.get("task_id")
        if tid:
            patch = {k: v for k, v in args.items() if k not in {"task_id", "project_id"}}
            task = store.update_task(str(tid), patch)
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
            )
        snap = store.get_snapshot(project_id=task["project_id"])
        snap["saved_task"] = task
        return snap
    if name == "kaneo_app_delete_task":
        res = store.delete_task(str(args["task_id"]))
        snap = store.get_snapshot(project_id=args.get("project_id"))
        snap["deleted_result"] = res
        return snap
    if name == "kaneo_app_reorder_tasks":
        pid = str(args["project_id"])
        store.reorder_tasks(pid, args.get("updates") or [])
        return store.get_snapshot(project_id=pid)
    if name == "kaneo_app_set_prefs":
        prefs = store.set_preferences(args.get("patch") or {})
        return {"preferences": prefs}
    if name == "kaneo_app_export":
        return store.export_data(
            fmt=str(args.get("format") or "json"),
            project_id=args.get("project_id"),
        )
    if name == "kaneo_app_import":
        res = store.import_data(
            content=str(args["content"]),
            fmt=str(args.get("format") or "auto"),
            target_project_id=args.get("target_project_id"),
        )
        snap = store.get_snapshot(project_id=res.get("active_project_id") or args.get("target_project_id"))
        snap["import_result"] = res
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
        reply["error"] = {"code": -32603, "message": f"KaneoBoard internal error: {exc}"}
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
        report = {
            "ok": (UI_DIST_DIR / "workspace.html").is_file() and (UI_DIST_DIR / "auxpane.html").is_file(),
            "version": __version__,
            "db_path": str(store.db_path),
            "projects": len(store.list_projects()),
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
