"""JSON and Markdown/Mermaid export & import helpers for Agy Board."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import re
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from server.store import KaneoStore


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def export_data(store: KaneoStore, fmt: str = "json", project_id: str | None = None) -> dict[str, Any]:
    from server.store import ALL_PROJECTS_ID, PRIORITY_LABELS_ZH, STATUS_LABELS_ZH, VALID_STATUSES

    fmt_clean = (fmt or "json").strip().lower()
    if fmt_clean not in {"json", "markdown", "md"}:
        raise ValueError("format must be 'json' or 'markdown'.")
    if project_id and project_id != ALL_PROJECTS_ID:
        proj = store.get_project(project_id)
        if not proj:
            raise ValueError(f"Project not found: {project_id}")
        projects = [proj]
    else:
        projects = store.list_projects(include_archived=True)

    bundle_projects = [{**p, "tasks": store.list_tasks(project_id=p["id"], include_archived=True)} for p in projects]

    if fmt_clean == "json":
        payload = {
            "schema": "agy-board/v1",
            "exported_at": _now_iso(),
            "projects": bundle_projects,
        }
        return {
            "format": "json",
            "filename": f"{projects[0]['key'].lower() if len(projects) == 1 else 'kaneo-board'}-export.json",
            "content": json.dumps(payload, indent=2, ensure_ascii=False),
        }

    lines: list[str] = []
    for p in bundle_projects:
        archived_suffix = " [已归档]" if p.get("archived") else ""
        lines.append(f"# {p['name']} ({p['key']}){archived_suffix}")
        if p["workspace_path"]:
            lines.append(f"- 工作区：`{p['workspace_path']}`")
        if p["description"]:
            lines.append(f"- 描述：{p['description']}")
        lines.append("")

        scheduled = [t for t in p["tasks"] if t["start_date"] or t["due_date"]]
        if scheduled:
            lines.append("## 甘特图 (Mermaid)")
            lines.append("```mermaid")
            lines.append("gantt")
            lines.append(f"    title {p['name']}")
            lines.append("    dateFormat YYYY-MM-DD")
            for st in VALID_STATUSES:
                st_tasks = [t for t in scheduled if t["status"] == st]
                if not st_tasks:
                    continue
                lines.append(f"    section {STATUS_LABELS_ZH[st]}")
                for t in st_tasks:
                    s = t["start_date"] or t["due_date"]
                    e = t["due_date"] or t["start_date"]
                    safe_title = t["title"].replace(":", " -")
                    tag = "done, " if t["status"] == "done" else ("active, " if t["status"] == "in_progress" else "")
                    if s == e:
                        lines.append(f"    {safe_title} :{tag}{t['task_key']}, {s}, 1d")
                    else:
                        lines.append(f"    {safe_title} :{tag}{t['task_key']}, {s}, {e}")
            lines.append("```")
            lines.append("")

        lines.append("## 任务清单")
        lines.append("| 编号 | 标题 | 状态 | 优先级 | 开始日期 | 截止日期 | 负责人 | 标签 |")
        lines.append("| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |")
        for t in p["tasks"]:
            lbls = ", ".join(l["name"] for l in t["labels"])
            lines.append(
                f"| {t['task_key']} | {t['title'].replace('|', '/')} | {STATUS_LABELS_ZH.get(t['status'], t['status'])} "
                f"| {PRIORITY_LABELS_ZH.get(t['priority'], t['priority'])} | {t['start_date'] or '-'} "
                f"| {t['due_date'] or '-'} | {t['assignee'] or '-'} | {lbls or '-'} |"
            )
        lines.append("")

    return {
        "format": "markdown",
        "filename": f"{projects[0]['key'].lower() if len(projects) == 1 else 'kaneo-board'}-export.md",
        "content": "\n".join(lines).strip() + "\n",
    }


def import_data(
    store: KaneoStore,
    content: str,
    fmt: str = "auto",
    target_project_id: str | None = None,
) -> dict[str, Any]:
    from server.store import ALL_PROJECTS_ID, INBOX_PROJECT_ID, VALID_PRIORITIES, VALID_STATUSES

    raw = (content or "").strip()
    if not raw:
        raise ValueError("Import content cannot be empty.")

    detected = fmt.strip().lower() if fmt else "auto"
    if detected == "auto":
        detected = "json" if raw.startswith("{") or raw.startswith("[") else "markdown"

    imported_projects = 0
    imported_tasks = 0
    last_project_id = target_project_id if target_project_id != ALL_PROJECTS_ID else None

    if detected == "json":
        data = json.loads(raw)
        if isinstance(data, dict) and isinstance(data.get("projects"), list):
            project_entries = data["projects"]
        elif isinstance(data, dict) and isinstance(data.get("tasks"), list):
            project_entries = [data]
        elif isinstance(data, list):
            project_entries = [{"name": "导入项目", "tasks": data}]
        else:
            raise ValueError("Unsupported JSON structure for import.")

        for p_entry in project_entries:
            if last_project_id and len(project_entries) == 1 and not p_entry.get("create_new"):
                pid = store.resolve_project_id(project_id=last_project_id)
            elif p_entry.get("id") == INBOX_PROJECT_ID or p_entry.get("source") == "inbox":
                pid = store.ensure_inbox_project()["id"]
                imported_projects += 1
            else:
                proj = store.create_project(
                    name=str(p_entry.get("name") or "导入项目"),
                    key=p_entry.get("key"),
                    description=str(p_entry.get("description") or ""),
                    workspace_path=str(p_entry.get("workspace_path") or ""),
                    color=str(p_entry.get("color") or "#18181b"),
                )
                pid = proj["id"]
                if p_entry.get("archived"):
                    store.archive_project(pid, archived=True)
                imported_projects += 1
            last_project_id = pid
            for t_item in p_entry.get("tasks") or []:
                if not isinstance(t_item, dict) or not str(t_item.get("title", "")).strip():
                    continue
                st = str(t_item.get("status", "todo"))
                if st not in VALID_STATUSES:
                    st = "todo"
                pr = str(t_item.get("priority", "medium"))
                if pr not in VALID_PRIORITIES:
                    pr = "medium"
                store.create_task(
                    project_id=pid,
                    title=str(t_item["title"]),
                    description=str(t_item.get("description") or ""),
                    status=st,
                    priority=pr,
                    start_date=t_item.get("start_date"),
                    due_date=t_item.get("due_date"),
                    assignee=str(t_item.get("assignee") or ""),
                    labels=t_item.get("labels") or [],
                    subtasks=t_item.get("subtasks") or [],
                    linked_files=t_item.get("linked_files") or [],
                    external_links=t_item.get("external_links") or [],
                    source_todo=t_item.get("source_todo"),
                    planned_today=t_item.get("planned_today"),
                    estimate_minutes=t_item.get("estimate_minutes"),
                    spent_seconds=t_item.get("spent_seconds"),
                    recurrence=str(t_item.get("recurrence") or ""),
                )
                imported_tasks += 1
        return {
            "imported_projects": imported_projects,
            "imported_tasks": imported_tasks,
            "active_project_id": last_project_id or "",
        }

    pid = store.resolve_project_id(project_id=last_project_id)
    if not pid or pid == ALL_PROJECTS_ID:
        proj = store.create_project(name="Markdown 导入项目", key="IMP")
        pid = proj["id"]
        imported_projects += 1
    last_project_id = pid

    task_line_re = re.compile(r"^\s*[-*]\s*\[([ xX])\]\s+(.+)$")
    date_range_re = re.compile(r"(\d{4}-\d{2}-\d{2})(?:\s*(?:~|->|to|至|—|-)\s*(\d{4}-\d{2}-\d{2}))?")

    for line in raw.splitlines():
        m = task_line_re.match(line)
        if not m:
            continue
        done = m.group(1).lower() == "x"
        body = m.group(2).strip()
        s_date = None
        d_date = None
        dm = date_range_re.search(body)
        if dm:
            s_date = dm.group(1)
            d_date = dm.group(2) or dm.group(1)
            body = (body[: dm.start()] + body[dm.end() :]).strip(" ()[]|·-")
        if not body:
            continue
        store.create_task(
            project_id=pid,
            title=body,
            status="done" if done else "todo",
            start_date=s_date,
            due_date=d_date,
        )
        imported_tasks += 1

    if imported_tasks == 0:
        raise ValueError("未在 Markdown 中解析到 `- [ ] 任务标题` 格式的任务条目。")
    return {
        "imported_projects": imported_projects,
        "imported_tasks": imported_tasks,
        "active_project_id": last_project_id or "",
    }
