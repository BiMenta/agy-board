"""Local SQLite persistence store for the Antigravity Kaneo Board plugin."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
from typing import Any, Iterator
import uuid


VALID_STATUSES = ("backlog", "todo", "in_progress", "in_review", "done")
VALID_PRIORITIES = ("urgent", "high", "medium", "low", "none")

STATUS_LABELS_ZH = {
    "backlog": "待办池",
    "todo": "待办",
    "in_progress": "进行中",
    "in_review": "评审中",
    "done": "已完成",
}

PRIORITY_LABELS_ZH = {
    "urgent": "紧急",
    "high": "高",
    "medium": "中",
    "low": "低",
    "none": "无",
}

DEFAULT_LABEL_PALETTE = [
    {"name": "前端", "color": "#3b82f6"},
    {"name": "后端", "color": "#8b5cf6"},
    {"name": "设计", "color": "#ec4899"},
    {"name": "Bug", "color": "#ef4444"},
    {"name": "调研", "color": "#f59e0b"},
    {"name": "文档", "color": "#10b981"},
]

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _normalize_path(raw: str | None) -> str:
    if not raw or not isinstance(raw, str):
        return ""
    cleaned = raw.strip()
    if not cleaned:
        return ""
    try:
        return os.path.normpath(os.path.expanduser(cleaned))
    except Exception:
        return cleaned


def _validate_date(raw: Any, field_name: str) -> str | None:
    if raw is None or raw == "":
        return None
    if not isinstance(raw, str):
        raise ValueError(f"{field_name} must be a YYYY-MM-DD date string or null.")
    s = raw.strip()
    if not s:
        return None
    if len(s) >= 10 and ISO_DATE_RE.match(s[:10]):
        s = s[:10]
    if not ISO_DATE_RE.match(s):
        raise ValueError(f"{field_name} must be in YYYY-MM-DD format, got {raw!r}.")
    # Verify calendar validity
    date.fromisoformat(s)
    return s


def _sanitize_project_key(raw: str | None, fallback_name: str) -> str:
    if raw and isinstance(raw, str):
        letters = re.sub(r"[^A-Za-z0-9]", "", raw).upper()[:6]
        if len(letters) >= 2:
            return letters
    ascii_letters = re.sub(r"[^A-Za-z0-9]", "", fallback_name).upper()[:4]
    if len(ascii_letters) >= 2:
        return ascii_letters
    return "PRJ"


def _normalize_labels(raw: Any) -> list[dict[str, str]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("labels must be a list.")
    color_map = {item["name"].lower(): item["color"] for item in DEFAULT_LABEL_PALETTE}
    palette_colors = [item["color"] for item in DEFAULT_LABEL_PALETTE]
    out: list[dict[str, str]] = []
    seen: set[str] = set()
    for idx, item in enumerate(raw):
        if isinstance(item, str):
            name = item.strip()
            color = color_map.get(name.lower(), palette_colors[idx % len(palette_colors)])
        elif isinstance(item, dict):
            name = str(item.get("name", "")).strip()
            color = str(item.get("color", "")).strip() or color_map.get(
                name.lower(), palette_colors[idx % len(palette_colors)]
            )
        else:
            continue
        if not name:
            continue
        key = name.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append({"name": name[:32], "color": color[:24]})
    return out


def _normalize_subtasks(raw: Any) -> list[dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("subtasks must be a list.")
    out: list[dict[str, Any]] = []
    for item in raw:
        if isinstance(item, str):
            title = item.strip()
            if title:
                out.append({"id": f"sub_{uuid.uuid4().hex[:8]}", "title": title[:200], "done": False})
        elif isinstance(item, dict):
            title = str(item.get("title", "")).strip()
            if not title:
                continue
            sid = str(item.get("id", "")).strip() or f"sub_{uuid.uuid4().hex[:8]}"
            out.append({"id": sid[:32], "title": title[:200], "done": bool(item.get("done", False))})
    return out


def _normalize_str_list(raw: Any, max_len: int = 260) -> list[str]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("Expected a list of strings.")
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        val = str(item).strip()
        if not val or val in seen:
            continue
        seen.add(val)
        out.append(val[:max_len])
    return out


class KaneoStore:
    """Thread-safe local SQLite store for projects, tasks, and UI preferences."""

    def __init__(self, data_dir: Path | str | None = None, seed_demo: bool = True) -> None:
        base = (
            Path(data_dir).expanduser()
            if data_dir is not None
            else Path.home() / ".gemini" / "data" / "kaneo-board"
        )
        base.mkdir(parents=True, exist_ok=True)
        self.data_dir = base
        self.db_path = base / "kaneo_board.db"
        self._lock = threading.RLock()
        self._init_db()
        if seed_demo:
            self._seed_if_empty()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys = ON")
            conn.execute("PRAGMA journal_mode = WAL")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    key TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    workspace_path TEXT NOT NULL DEFAULT '',
                    color TEXT NOT NULL DEFAULT '#18181b',
                    next_task_number INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    number INTEGER NOT NULL,
                    task_key TEXT NOT NULL,
                    title TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'todo',
                    priority TEXT NOT NULL DEFAULT 'medium',
                    start_date TEXT,
                    due_date TEXT,
                    assignee TEXT NOT NULL DEFAULT '',
                    labels_json TEXT NOT NULL DEFAULT '[]',
                    subtasks_json TEXT NOT NULL DEFAULT '[]',
                    blocked_by_json TEXT NOT NULL DEFAULT '[]',
                    linked_files_json TEXT NOT NULL DEFAULT '[]',
                    position REAL NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
                CREATE INDEX IF NOT EXISTS idx_tasks_key ON tasks(task_key);

                CREATE TABLE IF NOT EXISTS preferences (
                    key TEXT PRIMARY KEY,
                    value_json TEXT NOT NULL
                );
                """
            )

    def _seed_if_empty(self) -> None:
        with self._lock, self._connect() as conn:
            count = conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0]
            if count > 0:
                return
            seeded_flag = conn.execute(
                "SELECT value_json FROM preferences WHERE key = 'initialized'"
            ).fetchone()
            if seeded_flag is not None:
                return

        today = date.today()
        d = lambda offset: (today + timedelta(days=offset)).isoformat()

        proj = self.create_project(
            name="项目排期示例",
            key="DEMO",
            description="开箱即用的 Kaneo 风格甘特图与看板示例项目，可直接编辑、拖拽改期或新建自己的项目。",
            color="#18181b",
        )
        pid = proj["id"]

        sample_tasks = [
            {
                "title": "需求调研与范围确认",
                "status": "done",
                "priority": "high",
                "start_date": d(-7),
                "due_date": d(-3),
                "assignee": "Bi",
                "labels": [{"name": "调研", "color": "#f59e0b"}],
                "description": "梳理核心功能清单，确定第一阶段里程碑。",
                "subtasks": [
                    {"title": "收集核心场景需求", "done": True},
                    {"title": "确认交互原型与排期", "done": True},
                ],
            },
            {
                "title": "核心架构与数据模型设计",
                "status": "done",
                "priority": "high",
                "start_date": d(-4),
                "due_date": d(-1),
                "assignee": "Bi",
                "labels": [{"name": "后端", "color": "#8b5cf6"}],
                "description": "设计本地 SQLite Schema 与工作区自动关联策略。",
            },
            {
                "title": "开发交互式甘特图与看板视图",
                "status": "in_progress",
                "priority": "urgent",
                "start_date": d(-2),
                "due_date": d(4),
                "assignee": "Bi",
                "labels": [
                    {"name": "前端", "color": "#3b82f6"},
                    {"name": "设计", "color": "#ec4899"},
                ],
                "description": "支持任务条整体拖拽、左右手柄调整起止日期、今日定位及明暗主题自适应。",
                "subtasks": [
                    {"title": "实现时间轴与今日定位", "done": True},
                    {"title": "实现拖拽与拉伸改期", "done": True},
                    {"title": "完善看板拖拽与详情抽屉", "done": False},
                ],
            },
            {
                "title": "联调 Agent MCP 工具与上下文同步",
                "status": "in_review",
                "priority": "high",
                "start_date": d(0),
                "due_date": d(5),
                "assignee": "Agent",
                "labels": [{"name": "后端", "color": "#8b5cf6"}],
                "description": "允许对话中的 Agent 直接读取任务列表、更新排期，并支持从任务卡片一键派发。",
            },
            {
                "title": "整理使用文档与导入导出测试",
                "status": "todo",
                "priority": "medium",
                "start_date": d(4),
                "due_date": d(8),
                "assignee": "Bi",
                "labels": [{"name": "文档", "color": "#10b981"}],
                "description": "验证 JSON 与 Markdown 双向导入导出，检查边界日期排期。",
            },
            {
                "title": "收集日常使用反馈并迭代",
                "status": "backlog",
                "priority": "low",
                "start_date": d(9),
                "due_date": d(14),
                "assignee": "",
                "labels": [{"name": "调研", "color": "#f59e0b"}],
                "description": "记录后续高频需求，例如里程碑标记或自定义列。",
            },
        ]

        created_ids: list[str] = []
        for idx, item in enumerate(sample_tasks):
            t = self.create_task(
                project_id=pid,
                title=item["title"],
                status=item["status"],
                priority=item["priority"],
                start_date=item.get("start_date"),
                due_date=item.get("due_date"),
                assignee=item.get("assignee", ""),
                labels=item.get("labels", []),
                description=item.get("description", ""),
                subtasks=item.get("subtasks", []),
                blocked_by=[created_ids[1]] if idx == 2 and len(created_ids) > 1 else [],
            )
            created_ids.append(t["id"])

        self.set_preferences(
            {
                "initialized": True,
                "active_project_id": pid,
                "view_mode": "gantt",
                "bar_style": "kaneo",
                "day_width": 44,
            }
        )

    # ------------------------------------------------------------------
    # Row serializers
    # ------------------------------------------------------------------
    @staticmethod
    def _row_to_project(row: sqlite3.Row, stats: dict[str, int] | None = None) -> dict[str, Any]:
        wp = row["workspace_path"] or ""
        return {
            "id": row["id"],
            "name": row["name"],
            "key": row["key"],
            "description": row["description"],
            "workspace_path": wp,
            "workspace_name": Path(wp).name if wp else "",
            "color": row["color"],
            "next_task_number": row["next_task_number"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "stats": stats
            or {"total": 0, "done": 0, "in_progress": 0, "scheduled": 0, "backlog": 0},
        }

    @staticmethod
    def _row_to_task(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "project_id": row["project_id"],
            "number": row["number"],
            "task_key": row["task_key"],
            "title": row["title"],
            "description": row["description"],
            "status": row["status"],
            "priority": row["priority"],
            "start_date": row["start_date"],
            "due_date": row["due_date"],
            "assignee": row["assignee"],
            "labels": json.loads(row["labels_json"] or "[]"),
            "subtasks": json.loads(row["subtasks_json"] or "[]"),
            "blocked_by": json.loads(row["blocked_by_json"] or "[]"),
            "linked_files": json.loads(row["linked_files_json"] or "[]"),
            "position": float(row["position"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    # ------------------------------------------------------------------
    # Preferences
    # ------------------------------------------------------------------
    def get_preferences(self) -> dict[str, Any]:
        defaults: dict[str, Any] = {
            "active_project_id": "",
            "view_mode": "gantt",
            "bar_style": "kaneo",
            "day_width": 44,
            "show_dependencies": True,
        }
        with self._lock, self._connect() as conn:
            for row in conn.execute("SELECT key, value_json FROM preferences"):
                try:
                    defaults[row["key"]] = json.loads(row["value_json"])
                except ValueError:
                    pass
        return defaults

    def set_preferences(self, patch: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(patch, dict):
            raise ValueError("preferences patch must be an object.")
        with self._lock, self._connect() as conn:
            for key, val in patch.items():
                if not isinstance(key, str) or not key.strip():
                    continue
                conn.execute(
                    """
                    INSERT INTO preferences (key, value_json) VALUES (?, ?)
                    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
                    """,
                    (key.strip()[:64], json.dumps(val, ensure_ascii=False)),
                )
        return self.get_preferences()

    # ------------------------------------------------------------------
    # Projects
    # ------------------------------------------------------------------
    def _project_stats_map(self, conn: sqlite3.Connection) -> dict[str, dict[str, int]]:
        stats: dict[str, dict[str, int]] = {}
        rows = conn.execute(
            """
            SELECT project_id, status, start_date, due_date FROM tasks
            """
        ).fetchall()
        for r in rows:
            pid = r["project_id"]
            bucket = stats.setdefault(
                pid, {"total": 0, "done": 0, "in_progress": 0, "scheduled": 0, "backlog": 0}
            )
            bucket["total"] += 1
            if r["status"] == "done":
                bucket["done"] += 1
            elif r["status"] == "in_progress":
                bucket["in_progress"] += 1
            elif r["status"] == "backlog":
                bucket["backlog"] += 1
            if r["start_date"] or r["due_date"]:
                bucket["scheduled"] += 1
        return stats

    def list_projects(self, workspace_path: str | None = None) -> list[dict[str, Any]]:
        norm_wp = _normalize_path(workspace_path)
        with self._lock, self._connect() as conn:
            stats_map = self._project_stats_map(conn)
            rows = conn.execute(
                "SELECT * FROM projects ORDER BY updated_at DESC, created_at ASC"
            ).fetchall()
        projects = [self._row_to_project(r, stats_map.get(r["id"])) for r in rows]
        if norm_wp:
            for p in projects:
                p["matches_workspace"] = self._workspace_matches(p["workspace_path"], norm_wp)
            projects.sort(key=lambda p: (0 if p["matches_workspace"] else 1))
        return projects

    @staticmethod
    def _workspace_matches(project_wp: str, target_wp: str) -> bool:
        if not project_wp or not target_wp:
            return False
        a = _normalize_path(project_wp)
        b = _normalize_path(target_wp)
        if a == b:
            return True
        try:
            return Path(b).is_relative_to(Path(a)) or Path(a).is_relative_to(Path(b))
        except Exception:
            return False

    def find_project_for_workspace(self, workspace_path: str | None) -> dict[str, Any] | None:
        norm_wp = _normalize_path(workspace_path)
        if not norm_wp:
            return None
        projects = self.list_projects()
        # Exact match first
        for p in projects:
            if p["workspace_path"] and _normalize_path(p["workspace_path"]) == norm_wp:
                return p
        # Subpath / parent match second
        for p in projects:
            if self._workspace_matches(p["workspace_path"], norm_wp):
                return p
        return None

    def get_project(self, project_id_or_key: str) -> dict[str, Any] | None:
        needle = project_id_or_key.strip()
        if not needle:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM projects WHERE id = ? OR UPPER(key) = UPPER(?) OR LOWER(name) = LOWER(?) LIMIT 1",
                (needle, needle, needle),
            ).fetchone()
            if not row:
                return None
            stats_map = self._project_stats_map(conn)
            return self._row_to_project(row, stats_map.get(row["id"]))

    def create_project(
        self,
        name: str,
        key: str | None = None,
        description: str = "",
        workspace_path: str = "",
        color: str = "#18181b",
    ) -> dict[str, Any]:
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("Project name cannot be empty.")
        clean_key = _sanitize_project_key(key, clean_name)
        norm_wp = _normalize_path(workspace_path)
        now = _now_iso()
        pid = f"proj_{uuid.uuid4().hex[:10]}"

        with self._lock, self._connect() as conn:
            # Ensure unique key by appending suffix if needed
            existing = {
                r["key"].upper()
                for r in conn.execute("SELECT key FROM projects").fetchall()
            }
            candidate = clean_key
            suffix = 2
            while candidate.upper() in existing:
                candidate = f"{clean_key[:4]}{suffix}"
                suffix += 1
            clean_key = candidate

            conn.execute(
                """
                INSERT INTO projects (id, name, key, description, workspace_path, color, next_task_number, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (pid, clean_name[:120], clean_key, (description or "").strip()[:1000], norm_wp, (color or "#18181b")[:24], now, now),
            )
            row = conn.execute("SELECT * FROM projects WHERE id = ?", (pid,)).fetchone()
        return self._row_to_project(row)

    def update_project(
        self,
        project_id: str,
        *,
        name: str | None = None,
        key: str | None = None,
        description: str | None = None,
        workspace_path: str | None = None,
        color: str | None = None,
    ) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
            if not row:
                raise ValueError(f"Project not found: {project_id}")
            new_name = row["name"] if name is None else name.strip()
            if not new_name:
                raise ValueError("Project name cannot be empty.")
            new_key = row["key"] if key is None else _sanitize_project_key(key, new_name)
            new_desc = row["description"] if description is None else description.strip()[:1000]
            new_wp = row["workspace_path"] if workspace_path is None else _normalize_path(workspace_path)
            new_color = row["color"] if color is None else (color.strip()[:24] or "#18181b")
            now = _now_iso()
            conn.execute(
                """
                UPDATE projects
                SET name = ?, key = ?, description = ?, workspace_path = ?, color = ?, updated_at = ?
                WHERE id = ?
                """,
                (new_name[:120], new_key, new_desc, new_wp, new_color, now, project_id),
            )
            # Update task keys if project key changed
            if new_key != row["key"]:
                tasks = conn.execute(
                    "SELECT id, number FROM tasks WHERE project_id = ?", (project_id,)
                ).fetchall()
                for t in tasks:
                    conn.execute(
                        "UPDATE tasks SET task_key = ? WHERE id = ?",
                        (f"{new_key}-{t['number']}", t["id"]),
                    )
            updated = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
            stats_map = self._project_stats_map(conn)
        return self._row_to_project(updated, stats_map.get(project_id))

    def delete_project(self, project_id: str) -> dict[str, Any]:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT id, name FROM projects WHERE id = ?", (project_id,)).fetchone()
            if not row:
                raise ValueError(f"Project not found: {project_id}")
            conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        return {"deleted": True, "project_id": project_id, "name": row["name"]}

    def resolve_project_id(
        self,
        project_id: str | None = None,
        workspace_path: str | None = None,
        auto_create_for_workspace: bool = False,
    ) -> str | None:
        if project_id:
            proj = self.get_project(project_id)
            if proj:
                return proj["id"]
        if workspace_path:
            matched = self.find_project_for_workspace(workspace_path)
            if matched:
                return matched["id"]
            if auto_create_for_workspace:
                norm_wp = _normalize_path(workspace_path)
                folder = Path(norm_wp).name or "Workspace"
                created = self.create_project(name=folder, workspace_path=norm_wp)
                return created["id"]
        prefs = self.get_preferences()
        pref_pid = prefs.get("active_project_id")
        if pref_pid and self.get_project(pref_pid):
            return pref_pid
        projects = self.list_projects()
        return projects[0]["id"] if projects else None

    # ------------------------------------------------------------------
    # Tasks
    # ------------------------------------------------------------------
    def list_tasks(
        self,
        project_id: str | None = None,
        workspace_path: str | None = None,
        *,
        status: str | None = None,
        priority: str | None = None,
        label: str | None = None,
        query: str | None = None,
        scheduled_only: bool = False,
        include_backlog: bool = True,
    ) -> list[dict[str, Any]]:
        resolved_pid = project_id
        if project_id:
            proj = self.get_project(project_id)
            resolved_pid = proj["id"] if proj else project_id
        elif workspace_path:
            matched = self.find_project_for_workspace(workspace_path)
            if matched:
                resolved_pid = matched["id"]

        sql = "SELECT * FROM tasks WHERE 1=1"
        params: list[Any] = []
        if resolved_pid:
            sql += " AND project_id = ?"
            params.append(resolved_pid)
        if status:
            if status not in VALID_STATUSES:
                raise ValueError(f"Invalid status: {status}")
            sql += " AND status = ?"
            params.append(status)
        elif not include_backlog:
            sql += " AND status != 'backlog'"
        if priority:
            if priority not in VALID_PRIORITIES:
                raise ValueError(f"Invalid priority: {priority}")
            sql += " AND priority = ?"
            params.append(priority)
        if scheduled_only:
            sql += " AND (start_date IS NOT NULL OR due_date IS NOT NULL)"
        sql += " ORDER BY position ASC, created_at ASC"

        with self._lock, self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        tasks = [self._row_to_task(r) for r in rows]

        if label:
            needle = label.strip().lower()
            tasks = [
                t
                for t in tasks
                if any(lbl.get("name", "").lower() == needle for lbl in t["labels"])
            ]
        if query:
            q = query.strip().lower()
            tasks = [
                t
                for t in tasks
                if q in t["title"].lower()
                or q in t["task_key"].lower()
                or q in t["description"].lower()
                or q in t["assignee"].lower()
                or any(q in lbl.get("name", "").lower() for lbl in t["labels"])
            ]
        return tasks

    def get_task(self, task_id_or_key: str) -> dict[str, Any] | None:
        needle = task_id_or_key.strip()
        if not needle:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM tasks WHERE id = ? OR UPPER(task_key) = UPPER(?) LIMIT 1",
                (needle, needle),
            ).fetchone()
        return self._row_to_task(row) if row else None

    def create_task(
        self,
        *,
        title: str,
        project_id: str | None = None,
        workspace_path: str | None = None,
        description: str = "",
        status: str = "todo",
        priority: str = "medium",
        start_date: str | None = None,
        due_date: str | None = None,
        assignee: str = "",
        labels: list[Any] | None = None,
        subtasks: list[Any] | None = None,
        blocked_by: list[str] | None = None,
        linked_files: list[str] | None = None,
    ) -> dict[str, Any]:
        clean_title = title.strip()
        if not clean_title:
            raise ValueError("Task title cannot be empty.")
        if status not in VALID_STATUSES:
            raise ValueError(f"Invalid status {status!r}. Expected one of {VALID_STATUSES}.")
        if priority not in VALID_PRIORITIES:
            raise ValueError(f"Invalid priority {priority!r}. Expected one of {VALID_PRIORITIES}.")
        s_date = _validate_date(start_date, "start_date")
        d_date = _validate_date(due_date, "due_date")
        if s_date and d_date and s_date > d_date:
            s_date, d_date = d_date, s_date

        resolved_pid = self.resolve_project_id(
            project_id=project_id,
            workspace_path=workspace_path,
            auto_create_for_workspace=bool(workspace_path),
        )
        if not resolved_pid:
            created_proj = self.create_project(name="默认项目", key="PRJ")
            resolved_pid = created_proj["id"]

        norm_labels = _normalize_labels(labels)
        norm_subtasks = _normalize_subtasks(subtasks)
        norm_blocked = _normalize_str_list(blocked_by, max_len=64)
        norm_files = _normalize_str_list(linked_files, max_len=400)
        now = _now_iso()
        tid = f"task_{uuid.uuid4().hex[:10]}"

        with self._lock, self._connect() as conn:
            proj = conn.execute(
                "SELECT key, next_task_number FROM projects WHERE id = ?", (resolved_pid,)
            ).fetchone()
            if not proj:
                raise ValueError(f"Project not found: {resolved_pid}")
            num = int(proj["next_task_number"])
            task_key = f"{proj['key']}-{num}"
            max_pos_row = conn.execute(
                "SELECT COALESCE(MAX(position), 0) AS max_pos FROM tasks WHERE project_id = ? AND status = ?",
                (resolved_pid, status),
            ).fetchone()
            position = float(max_pos_row["max_pos"]) + 100.0

            conn.execute(
                "UPDATE projects SET next_task_number = ?, updated_at = ? WHERE id = ?",
                (num + 1, now, resolved_pid),
            )
            conn.execute(
                """
                INSERT INTO tasks (
                    id, project_id, number, task_key, title, description,
                    status, priority, start_date, due_date, assignee,
                    labels_json, subtasks_json, blocked_by_json, linked_files_json,
                    position, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tid,
                    resolved_pid,
                    num,
                    task_key,
                    clean_title[:240],
                    (description or "").strip()[:8000],
                    status,
                    priority,
                    s_date,
                    d_date,
                    (assignee or "").strip()[:80],
                    json.dumps(norm_labels, ensure_ascii=False),
                    json.dumps(norm_subtasks, ensure_ascii=False),
                    json.dumps(norm_blocked, ensure_ascii=False),
                    json.dumps(norm_files, ensure_ascii=False),
                    position,
                    now,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone()
        return self._row_to_task(row)

    def update_task(self, task_id_or_key: str, patch: dict[str, Any]) -> dict[str, Any]:
        existing = self.get_task(task_id_or_key)
        if not existing:
            raise ValueError(f"Task not found: {task_id_or_key}")

        title = existing["title"]
        if "title" in patch and patch["title"] is not None:
            title = str(patch["title"]).strip()
            if not title:
                raise ValueError("Task title cannot be empty.")

        description = existing["description"]
        if "description" in patch and patch["description"] is not None:
            description = str(patch["description"]).strip()[:8000]

        status = existing["status"]
        if "status" in patch and patch["status"] is not None:
            status = str(patch["status"]).strip()
            if status not in VALID_STATUSES:
                raise ValueError(f"Invalid status: {status}")

        priority = existing["priority"]
        if "priority" in patch and patch["priority"] is not None:
            priority = str(patch["priority"]).strip()
            if priority not in VALID_PRIORITIES:
                raise ValueError(f"Invalid priority: {priority}")

        start_date = existing["start_date"]
        if "start_date" in patch:
            start_date = _validate_date(patch["start_date"], "start_date")

        due_date = existing["due_date"]
        if "due_date" in patch:
            due_date = _validate_date(patch["due_date"], "due_date")

        if start_date and due_date and start_date > due_date:
            start_date, due_date = due_date, start_date

        assignee = existing["assignee"]
        if "assignee" in patch and patch["assignee"] is not None:
            assignee = str(patch["assignee"]).strip()[:80]

        labels = existing["labels"]
        if "labels" in patch and patch["labels"] is not None:
            labels = _normalize_labels(patch["labels"])

        subtasks = existing["subtasks"]
        if "subtasks" in patch and patch["subtasks"] is not None:
            subtasks = _normalize_subtasks(patch["subtasks"])

        blocked_by = existing["blocked_by"]
        if "blocked_by" in patch and patch["blocked_by"] is not None:
            blocked_by = [
                dep for dep in _normalize_str_list(patch["blocked_by"], max_len=64) if dep != existing["id"]
            ]

        linked_files = existing["linked_files"]
        if "linked_files" in patch and patch["linked_files"] is not None:
            linked_files = _normalize_str_list(patch["linked_files"], max_len=400)

        position = existing["position"]
        if "position" in patch and patch["position"] is not None:
            position = float(patch["position"])

        now = _now_iso()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                UPDATE tasks SET
                    title = ?, description = ?, status = ?, priority = ?,
                    start_date = ?, due_date = ?, assignee = ?,
                    labels_json = ?, subtasks_json = ?, blocked_by_json = ?,
                    linked_files_json = ?, position = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    title[:240],
                    description,
                    status,
                    priority,
                    start_date,
                    due_date,
                    assignee,
                    json.dumps(labels, ensure_ascii=False),
                    json.dumps(subtasks, ensure_ascii=False),
                    json.dumps(blocked_by, ensure_ascii=False),
                    json.dumps(linked_files, ensure_ascii=False),
                    position,
                    now,
                    existing["id"],
                ),
            )
            conn.execute(
                "UPDATE projects SET updated_at = ? WHERE id = ?",
                (now, existing["project_id"]),
            )
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (existing["id"],)).fetchone()
        return self._row_to_task(row)

    def delete_task(self, task_id_or_key: str) -> dict[str, Any]:
        existing = self.get_task(task_id_or_key)
        if not existing:
            raise ValueError(f"Task not found: {task_id_or_key}")
        now = _now_iso()
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM tasks WHERE id = ?", (existing["id"],))
            conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now, existing["project_id"]))
        return {"deleted": True, "task_id": existing["id"], "task_key": existing["task_key"]}

    def reorder_tasks(self, project_id: str, updates: list[dict[str, Any]]) -> list[dict[str, Any]]:
        now = _now_iso()
        with self._lock, self._connect() as conn:
            for item in updates:
                tid = item.get("id")
                if not tid:
                    continue
                status = item.get("status")
                pos = item.get("position")
                if status is not None and status not in VALID_STATUSES:
                    raise ValueError(f"Invalid status: {status}")
                if status is not None and pos is not None:
                    conn.execute(
                        "UPDATE tasks SET status = ?, position = ?, updated_at = ? WHERE id = ? AND project_id = ?",
                        (status, float(pos), now, tid, project_id),
                    )
                elif pos is not None:
                    conn.execute(
                        "UPDATE tasks SET position = ?, updated_at = ? WHERE id = ? AND project_id = ?",
                        (float(pos), now, tid, project_id),
                    )
                elif status is not None:
                    conn.execute(
                        "UPDATE tasks SET status = ?, updated_at = ? WHERE id = ? AND project_id = ?",
                        (status, now, tid, project_id),
                    )
            conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now, project_id))
        return self.list_tasks(project_id=project_id)

    # ------------------------------------------------------------------
    # Full UI Snapshot
    # ------------------------------------------------------------------
    def get_snapshot(
        self,
        project_id: str | None = None,
        workspace_path: str | None = None,
        view: str | None = None,
    ) -> dict[str, Any]:
        projects = self.list_projects(workspace_path=workspace_path)
        prefs = self.get_preferences()
        active_id = self.resolve_project_id(project_id=project_id, workspace_path=workspace_path)
        if active_id and active_id != prefs.get("active_project_id") and (project_id or workspace_path):
            prefs = self.set_preferences({"active_project_id": active_id})

        tasks = self.list_tasks(project_id=active_id) if active_id else []
        # Collect unique labels across active project + palette
        seen_labels: dict[str, dict[str, str]] = {
            lbl["name"].lower(): lbl for lbl in DEFAULT_LABEL_PALETTE
        }
        for t in tasks:
            for lbl in t["labels"]:
                seen_labels.setdefault(lbl["name"].lower(), lbl)

        return {
            "projects": projects,
            "active_project_id": active_id or "",
            "requested_workspace_path": _normalize_path(workspace_path),
            "requested_view": view or "",
            "tasks": tasks,
            "label_palette": list(seen_labels.values()),
            "preferences": prefs,
            "today": date.today().isoformat(),
            "data_dir": str(self.data_dir),
        }

    # ------------------------------------------------------------------
    # Export & Import (JSON and Markdown)
    # ------------------------------------------------------------------
    def export_data(
        self,
        fmt: str = "json",
        project_id: str | None = None,
    ) -> dict[str, Any]:
        fmt_clean = (fmt or "json").strip().lower()
        if fmt_clean not in {"json", "markdown", "md"}:
            raise ValueError("format must be 'json' or 'markdown'.")
        if project_id:
            proj = self.get_project(project_id)
            if not proj:
                raise ValueError(f"Project not found: {project_id}")
            projects = [proj]
        else:
            projects = self.list_projects()

        bundle_projects = []
        for p in projects:
            bundle_projects.append({**p, "tasks": self.list_tasks(project_id=p["id"])})

        if fmt_clean == "json":
            payload = {
                "schema": "antigravity-kaneo-board/v1",
                "exported_at": _now_iso(),
                "projects": bundle_projects,
            }
            return {
                "format": "json",
                "filename": f"{projects[0]['key'].lower() if len(projects) == 1 else 'kaneo-board'}-export.json",
                "content": json.dumps(payload, indent=2, ensure_ascii=False),
            }

        # Markdown export (Task Table + Mermaid Gantt + Backlog Checklist)
        lines: list[str] = []
        for p in bundle_projects:
            lines.append(f"# {p['name']} ({p['key']})")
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
        self,
        content: str,
        fmt: str = "auto",
        target_project_id: str | None = None,
    ) -> dict[str, Any]:
        raw = (content or "").strip()
        if not raw:
            raise ValueError("Import content cannot be empty.")

        detected = fmt.strip().lower() if fmt else "auto"
        if detected == "auto":
            detected = "json" if raw.startswith("{") or raw.startswith("[") else "markdown"

        imported_projects = 0
        imported_tasks = 0
        last_project_id = target_project_id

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
                if target_project_id and len(project_entries) == 1 and not p_entry.get("create_new"):
                    pid = self.resolve_project_id(project_id=target_project_id)
                else:
                    proj = self.create_project(
                        name=str(p_entry.get("name") or "导入项目"),
                        key=p_entry.get("key"),
                        description=str(p_entry.get("description") or ""),
                        workspace_path=str(p_entry.get("workspace_path") or ""),
                        color=str(p_entry.get("color") or "#18181b"),
                    )
                    pid = proj["id"]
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
                    self.create_task(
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
                    )
                    imported_tasks += 1
            return {
                "imported_projects": imported_projects,
                "imported_tasks": imported_tasks,
                "active_project_id": last_project_id or "",
            }

        # Markdown import: parses `- [ ] Task (YYYY-MM-DD ~ YYYY-MM-DD)` or `- [x] Task`
        pid = self.resolve_project_id(project_id=target_project_id)
        if not pid:
            proj = self.create_project(name="Markdown 导入项目", key="IMP")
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
            self.create_task(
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
