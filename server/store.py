"""Local SQLite persistence store + Antigravity project auto-sync for Kaneo Board."""

from __future__ import annotations

from contextlib import contextmanager
import calendar
from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
from typing import Any, Iterator
import uuid

from server.agy_sync import discover_agy_projects, load_agy_activity, scan_workspace_folders
from server.review import build_review_data
from server.swarm_sync import discover_swarms


ALL_PROJECTS_ID = "__all__"
INBOX_PROJECT_ID = "proj_inbox"
INBOX_ALIASES = {"proj_inbox", "inbox", "inb", "收集箱", "日常", "收集箱 · 日常"}

VALID_STATUSES = ("backlog", "todo", "in_progress", "in_review", "done")
VALID_PRIORITIES = ("urgent", "high", "medium", "low", "none")
RECURRENCE_AFTER_RE = re.compile(r"^after:(\d{1,3})d$")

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
    {"name": "会话", "color": "#0891b2"},
    {"name": "Swarm", "color": "#6366f1"},
    {"name": "阻塞", "color": "#dc2626"},
]

AUTO_PROJECT_COLORS = [
    "#18181b",
    "#2563eb",
    "#7c3aed",
    "#059669",
    "#d97706",
    "#db2777",
    "#0891b2",
    "#dc2626",
]

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _normalize_recurrence(raw: Any) -> str:
    if raw is None:
        return ""
    s = str(raw).strip().lower()
    if not s or s in {"none", "off", "null"}:
        return ""
    if s in {"daily", "weekdays", "weekly", "monthly"}:
        return s
    m = RECURRENCE_AFTER_RE.match(s)
    if m:
        days = int(m.group(1))
        if 1 <= days <= 365:
            return f"after:{days}d"
    raise ValueError(
        f"Invalid recurrence {raw!r}. Expected '', 'daily', 'weekdays', 'weekly', 'monthly', or 'after:Nd'."
    )


def _compute_next_recurrence_date(recurrence: str, base_iso: str | None, today_iso: str) -> str:
    today_dt = date.fromisoformat(today_iso)
    base_dt = date.fromisoformat(base_iso) if base_iso else today_dt

    if recurrence == "daily":
        return (max(today_dt, base_dt) + timedelta(days=1)).isoformat()
    if recurrence == "weekdays":
        cand = max(today_dt, base_dt) + timedelta(days=1)
        while cand.weekday() >= 5:
            cand += timedelta(days=1)
        return cand.isoformat()
    if recurrence == "weekly":
        cand = base_dt + timedelta(days=7)
        while cand <= today_dt:
            cand += timedelta(days=7)
        return cand.isoformat()
    if recurrence == "monthly":
        cand = base_dt
        while True:
            year = cand.year + (1 if cand.month == 12 else 0)
            month = 1 if cand.month == 12 else cand.month + 1
            last_day = calendar.monthrange(year, month)[1]
            cand = date(year, month, min(base_dt.day, last_day))
            if cand > today_dt:
                return cand.isoformat()
    m = RECURRENCE_AFTER_RE.match(recurrence)
    if m:
        return (today_dt + timedelta(days=int(m.group(1)))).isoformat()
    return (today_dt + timedelta(days=1)).isoformat()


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
    date.fromisoformat(s)
    return s


def _sanitize_project_key(raw: str | None, fallback_name: str) -> str:
    if raw and isinstance(raw, str):
        letters = re.sub(r"[^A-Za-z0-9]", "", raw).upper()[:6]
        if len(letters) >= 2:
            return letters
    # Prefer English letters if present (e.g. "02_汇报PPT" -> "PPT", "Bi_CV" -> "BICV")
    alpha_only = re.sub(r"[^A-Za-z]", "", fallback_name).upper()[:4]
    if len(alpha_only) >= 2:
        return alpha_only
    # Leading number prefix (e.g. "03_综述与论文" -> "P03")
    num_match = re.match(r"^(\d{1,3})", fallback_name.strip())
    if num_match:
        return f"P{num_match.group(1).zfill(2)}"
    alnum = re.sub(r"[^A-Za-z0-9]", "", fallback_name).upper()[:4]
    if len(alnum) >= 2:
        return alnum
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
    """Thread-safe local SQLite store with native Antigravity project synchronization."""

    def __init__(
        self,
        data_dir: Path | str | None = None,
        *,
        seed_demo: bool = True,
        sync_agy: bool = True,
        agy_config_dir: Path | str | None = None,
        agy_data_dir: Path | str | None = None,
    ) -> None:
        base = (
            Path(data_dir).expanduser()
            if data_dir is not None
            else Path.home() / ".gemini" / "data" / "agy-board"
        )
        base.mkdir(parents=True, exist_ok=True)
        self.data_dir = base
        self.db_path = base / "agy_board.db"
        self.sync_agy = sync_agy
        self.agy_config_dir = Path(agy_config_dir).expanduser() if agy_config_dir else None
        self.agy_data_dir = Path(agy_data_dir).expanduser() if agy_data_dir else None
        self._lock = threading.RLock()
        self._init_db()
        if self.sync_agy:
            self.sync_antigravity_projects()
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
                    workspace_paths_json TEXT NOT NULL DEFAULT '[]',
                    agy_project_id TEXT NOT NULL DEFAULT '',
                    source TEXT NOT NULL DEFAULT 'manual',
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
                    linked_conversation_id TEXT NOT NULL DEFAULT '',
                    linked_swarm_id TEXT NOT NULL DEFAULT '',
                    linked_workstream_id TEXT NOT NULL DEFAULT '',
                    planned_today TEXT,
                    estimate_minutes INTEGER NOT NULL DEFAULT 0,
                    spent_seconds INTEGER NOT NULL DEFAULT 0,
                    completed_at TEXT NOT NULL DEFAULT '',
                    recurrence TEXT NOT NULL DEFAULT '',
                    recurrence_parent_id TEXT NOT NULL DEFAULT '',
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
            # Safe additive migrations for existing DBs
            proj_cols = {r["name"] for r in conn.execute("PRAGMA table_info(projects)").fetchall()}
            if "workspace_paths_json" not in proj_cols:
                conn.execute("ALTER TABLE projects ADD COLUMN workspace_paths_json TEXT NOT NULL DEFAULT '[]'")
            if "agy_project_id" not in proj_cols:
                conn.execute("ALTER TABLE projects ADD COLUMN agy_project_id TEXT NOT NULL DEFAULT ''")
            if "source" not in proj_cols:
                conn.execute("ALTER TABLE projects ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'")

            task_cols = {r["name"] for r in conn.execute("PRAGMA table_info(tasks)").fetchall()}
            if "linked_conversation_id" not in task_cols:
                conn.execute("ALTER TABLE tasks ADD COLUMN linked_conversation_id TEXT NOT NULL DEFAULT ''")
            if "linked_swarm_id" not in task_cols:
                conn.execute("ALTER TABLE tasks ADD COLUMN linked_swarm_id TEXT NOT NULL DEFAULT ''")
            if "linked_workstream_id" not in task_cols:
                conn.execute("ALTER TABLE tasks ADD COLUMN linked_workstream_id TEXT NOT NULL DEFAULT ''")
            if "planned_today" not in task_cols:
                conn.execute("ALTER TABLE tasks ADD COLUMN planned_today TEXT")
            if "estimate_minutes" not in task_cols:
                conn.execute("ALTER TABLE tasks ADD COLUMN estimate_minutes INTEGER NOT NULL DEFAULT 0")
            if "spent_seconds" not in task_cols:
                conn.execute("ALTER TABLE tasks ADD COLUMN spent_seconds INTEGER NOT NULL DEFAULT 0")
            if "completed_at" not in task_cols:
                conn.execute("ALTER TABLE tasks ADD COLUMN completed_at TEXT NOT NULL DEFAULT ''")
            if "recurrence" not in task_cols:
                conn.execute("ALTER TABLE tasks ADD COLUMN recurrence TEXT NOT NULL DEFAULT ''")
            if "recurrence_parent_id" not in task_cols:
                conn.execute("ALTER TABLE tasks ADD COLUMN recurrence_parent_id TEXT NOT NULL DEFAULT ''")

            conn.execute("CREATE INDEX IF NOT EXISTS idx_projects_agy ON projects(agy_project_id)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_swarm ON tasks(linked_swarm_id)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_planned_today ON tasks(planned_today)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_rec_parent ON tasks(recurrence_parent_id)")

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
            },
            {
                "title": "核心架构与数据模型设计",
                "status": "done",
                "priority": "high",
                "start_date": d(-4),
                "due_date": d(-1),
                "assignee": "Bi",
                "labels": [{"name": "后端", "color": "#8b5cf6"}],
            },
            {
                "title": "开发交互式甘特图与看板视图",
                "status": "in_progress",
                "priority": "urgent",
                "start_date": d(-2),
                "due_date": d(4),
                "assignee": "Bi",
                "labels": [{"name": "前端", "color": "#3b82f6"}, {"name": "设计", "color": "#ec4899"}],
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
            },
            {
                "title": "整理使用文档与导入导出测试",
                "status": "todo",
                "priority": "medium",
                "start_date": d(4),
                "due_date": d(8),
                "assignee": "Bi",
                "labels": [{"name": "文档", "color": "#10b981"}],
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
    # Antigravity Native Project Sync
    # ------------------------------------------------------------------
    def sync_antigravity_projects(self) -> dict[str, Any]:
        """Synchronize all real Antigravity projects from ~/.gemini/config/projects/*.json."""
        discovered = discover_agy_projects(self.agy_config_dir)
        activity = load_agy_activity(self.agy_data_dir)
        if not discovered:
            return {
                "discovered": 0,
                "added": 0,
                "updated": 0,
                "active_agy_project_id": activity.get("active_agy_project_id", ""),
            }

        added = 0
        updated = 0
        now = _now_iso()

        with self._lock, self._connect() as conn:
            existing_rows = conn.execute("SELECT * FROM projects").fetchall()
            by_agy_id = {r["agy_project_id"]: r for r in existing_rows if r["agy_project_id"]}
            by_wp = {
                _normalize_path(r["workspace_path"]): r
                for r in existing_rows
                if r["workspace_path"]
            }
            used_keys = {r["key"].upper() for r in existing_rows}

            for idx, item in enumerate(discovered):
                agy_id = item["agy_project_id"]
                name = item["name"]
                wp = _normalize_path(item["workspace_path"])
                wps = [_normalize_path(p) for p in item["workspace_paths"] if _normalize_path(p)]
                wps_json = json.dumps(wps, ensure_ascii=False)

                existing = by_agy_id.get(agy_id) or (by_wp.get(wp) if wp else None)
                if existing is not None:
                    # Keep user's custom key/color/description, refresh name & folder bindings
                    if (
                        existing["name"] != name
                        or existing["workspace_path"] != wp
                        or existing["workspace_paths_json"] != wps_json
                        or existing["agy_project_id"] != agy_id
                        or existing["source"] != "antigravity"
                    ):
                        conn.execute(
                            """
                            UPDATE projects
                            SET name = ?, workspace_path = ?, workspace_paths_json = ?,
                                agy_project_id = ?, source = 'antigravity', updated_at = ?
                            WHERE id = ?
                            """,
                            (name[:120], wp, wps_json, agy_id, now, existing["id"]),
                        )
                        updated += 1
                else:
                    base_key = _sanitize_project_key(None, name)
                    cand = base_key
                    suffix = 2
                    while cand.upper() in used_keys:
                        cand = f"{base_key[:4]}{suffix}"
                        suffix += 1
                    used_keys.add(cand.upper())

                    pid = f"agy_{agy_id[:12]}"
                    color = AUTO_PROJECT_COLORS[(len(existing_rows) + added) % len(AUTO_PROJECT_COLORS)]
                    conn.execute(
                        """
                        INSERT INTO projects (
                            id, name, key, description, workspace_path, workspace_paths_json,
                            agy_project_id, source, color, next_task_number, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'antigravity', ?, 1, ?, ?)
                        """,
                        (pid, name[:120], cand, "", wp, wps_json, agy_id, color, now, now),
                    )
                    added += 1

            # If real Antigravity projects were synced and an untouched seed DEMO project exists, remove it cleanly
            if added > 0:
                demo_row = conn.execute(
                    "SELECT id, created_at, updated_at, next_task_number FROM projects WHERE key = 'DEMO' AND name = '项目排期示例' AND source = 'manual'"
                ).fetchone()
                if demo_row and int(demo_row["next_task_number"]) <= 7:
                    # Check if any task in DEMO was modified after creation
                    edited = conn.execute(
                        "SELECT COUNT(*) FROM tasks WHERE project_id = ? AND updated_at != created_at",
                        (demo_row["id"],),
                    ).fetchone()[0]
                    if edited == 0:
                        conn.execute("DELETE FROM projects WHERE id = ?", (demo_row["id"],))

        return {
            "discovered": len(discovered),
            "added": added,
            "updated": updated,
            "active_agy_project_id": activity.get("active_agy_project_id", ""),
        }

    # ------------------------------------------------------------------
    # Row serializers
    # ------------------------------------------------------------------
    @staticmethod
    def _row_to_project(
        row: sqlite3.Row,
        stats: dict[str, int] | None = None,
        agy_act: dict[str, Any] | None = None,
        active_agy_id: str = "",
    ) -> dict[str, Any]:
        wp = row["workspace_path"] or ""
        try:
            wps = json.loads(row["workspace_paths_json"] or "[]")
        except ValueError:
            wps = []
        if wp and wp not in wps:
            wps = [wp, *wps]
        agy_id = row["agy_project_id"] or ""
        act = agy_act or {}
        return {
            "id": row["id"],
            "name": row["name"],
            "key": row["key"],
            "description": row["description"],
            "workspace_path": wp,
            "workspace_paths": wps,
            "workspace_name": Path(wp).name if wp else "",
            "exists_on_disk": Path(wp).exists() if wp else True,
            "agy_project_id": agy_id,
            "source": row["source"] or "manual",
            "color": row["color"],
            "next_task_number": row["next_task_number"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "conversation_count": int(act.get("conversation_count", 0)),
            "running_count": int(act.get("running_count", 0)),
            "last_active_at": str(act.get("last_active_at", "")),
            "is_active_agy": bool(agy_id and active_agy_id and agy_id == active_agy_id),
            "stats": stats
            or {"total": 0, "done": 0, "in_progress": 0, "scheduled": 0, "backlog": 0},
        }

    @staticmethod
    def _row_to_task(
        row: sqlite3.Row,
        project_meta: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        base = {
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
            "linked_conversation_id": row["linked_conversation_id"] or "",
            "linked_swarm_id": row["linked_swarm_id"] or "",
            "linked_workstream_id": row["linked_workstream_id"] or "",
            "planned_today": row["planned_today"],
            "estimate_minutes": int(row["estimate_minutes"] or 0),
            "spent_seconds": int(row["spent_seconds"] or 0),
            "completed_at": row["completed_at"] or "",
            "recurrence": row["recurrence"] or "",
            "recurrence_parent_id": row["recurrence_parent_id"] or "",
            "position": float(row["position"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }
        if project_meta:
            base["project_name"] = project_meta.get("name", "")
            base["project_key"] = project_meta.get("key", "")
            base["project_color"] = project_meta.get("color", "#18181b")
        return base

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
            "active_timer": None,
            "focus_daily": {},
            "pomodoro_minutes": 25,
            "break_minutes": 5,
            "daily_capacity_minutes": 360,
            "timer_sound": True,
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
        rows = conn.execute("SELECT project_id, status, start_date, due_date FROM tasks").fetchall()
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

    def list_projects(
        self,
        workspace_path: str | None = None,
        *,
        refresh_agy: bool = False,
    ) -> list[dict[str, Any]]:
        if refresh_agy and self.sync_agy:
            self.sync_antigravity_projects()
        activity = load_agy_activity(self.agy_data_dir) if self.sync_agy else {"active_agy_project_id": "", "by_project": {}}
        by_agy = activity.get("by_project") or {}
        active_agy_id = activity.get("active_agy_project_id") or ""

        norm_wp = _normalize_path(workspace_path)
        with self._lock, self._connect() as conn:
            stats_map = self._project_stats_map(conn)
            rows = conn.execute("SELECT * FROM projects").fetchall()

        projects = [
            self._row_to_project(
                r,
                stats_map.get(r["id"]),
                by_agy.get(r["agy_project_id"]),
                active_agy_id,
            )
            for r in rows
        ]

        if norm_wp:
            for p in projects:
                p["matches_workspace"] = any(
                    self._workspace_matches(path, norm_wp) for path in p.get("workspace_paths") or []
                )
        projects.sort(
            key=lambda p: (
                0 if p.get("matches_workspace") else 1,
                0 if p.get("is_active_agy") else 1,
                0 if p.get("source") == "antigravity" else 1,
                "" if not p.get("last_active_at") else "0",
                # Reverse string sort via negative timestamp fallback below
            )
        )
        # Secondary sort: latest Antigravity activity or project update first
        projects.sort(
            key=lambda p: p.get("last_active_at") or p.get("updated_at") or "",
            reverse=True,
        )
        projects.sort(
            key=lambda p: (
                0 if p.get("matches_workspace") else 1,
                0 if p.get("is_active_agy") else 1,
                0 if p.get("source") == "antigravity" else (2 if p.get("source") == "inbox" else 1),
            )
        )
        return projects

    def ensure_inbox_project(self) -> dict[str, Any]:
        """Ensure the built-in lightweight Inbox ('收集箱 · 日常') project exists in SQLite."""
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM projects WHERE id = ?", (INBOX_PROJECT_ID,)).fetchone()
            if row is None:
                now = _now_iso()
                conn.execute(
                    """
                    INSERT INTO projects (
                        id, name, key, description, workspace_path, workspace_paths_json,
                        agy_project_id, source, color, next_task_number, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, '', '[]', '', 'inbox', ?, 1, ?, ?)
                    """,
                    (
                        INBOX_PROJECT_ID,
                        "收集箱 · 日常",
                        "INB",
                        "内置轻量个人收集箱：随手记下的日常待办与灵感，无需绑定代码项目，随时可转入任意具体项目。",
                        "#6366f1",
                        now,
                        now,
                    ),
                )
                row = conn.execute("SELECT * FROM projects WHERE id = ?", (INBOX_PROJECT_ID,)).fetchone()
            stats_map = self._project_stats_map(conn)
        return self._row_to_project(row, stats_map.get(INBOX_PROJECT_ID))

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
        # Exact primary or secondary folder match first
        for p in projects:
            for path in p.get("workspace_paths") or []:
                if _normalize_path(path) == norm_wp:
                    return p
        # Subpath match second (prefer deepest / most specific matching folder)
        best: tuple[int, dict[str, Any]] | None = None
        for p in projects:
            for path in p.get("workspace_paths") or []:
                if self._workspace_matches(path, norm_wp):
                    score = len(_normalize_path(path))
                    if best is None or score > best[0]:
                        best = (score, p)
        return best[1] if best else None

    def get_project(self, project_id_or_key: str) -> dict[str, Any] | None:
        needle = (project_id_or_key or "").strip()
        if not needle or needle == ALL_PROJECTS_ID:
            return None
        if needle.lower() in INBOX_ALIASES:
            needle = INBOX_PROJECT_ID
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM projects
                WHERE id = ? OR agy_project_id = ? OR UPPER(key) = UPPER(?) OR LOWER(name) = LOWER(?)
                LIMIT 1
                """,
                (needle, needle, needle, needle),
            ).fetchone()
            if not row:
                return None
            stats_map = self._project_stats_map(conn)
        activity = load_agy_activity(self.agy_data_dir) if self.sync_agy else {"active_agy_project_id": "", "by_project": {}}
        return self._row_to_project(
            row,
            stats_map.get(row["id"]),
            (activity.get("by_project") or {}).get(row["agy_project_id"]),
            activity.get("active_agy_project_id") or "",
        )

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
        wps_json = json.dumps([norm_wp] if norm_wp else [], ensure_ascii=False)
        now = _now_iso()
        pid = f"proj_{uuid.uuid4().hex[:10]}"

        with self._lock, self._connect() as conn:
            existing = {r["key"].upper() for r in conn.execute("SELECT key FROM projects").fetchall()}
            candidate = clean_key
            suffix = 2
            while candidate.upper() in existing:
                candidate = f"{clean_key[:4]}{suffix}"
                suffix += 1
            clean_key = candidate

            conn.execute(
                """
                INSERT INTO projects (
                    id, name, key, description, workspace_path, workspace_paths_json,
                    agy_project_id, source, color, next_task_number, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, '', 'manual', ?, 1, ?, ?)
                """,
                (
                    pid,
                    clean_name[:120],
                    clean_key,
                    (description or "").strip()[:1000],
                    norm_wp,
                    wps_json,
                    (color or "#18181b")[:24],
                    now,
                    now,
                ),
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
            try:
                old_wps = json.loads(row["workspace_paths_json"] or "[]")
            except ValueError:
                old_wps = []
            if workspace_path is not None:
                new_wps = [new_wp] if new_wp else []
            else:
                new_wps = old_wps or ([new_wp] if new_wp else [])
            new_color = row["color"] if color is None else (color.strip()[:24] or "#18181b")
            now = _now_iso()
            conn.execute(
                """
                UPDATE projects
                SET name = ?, key = ?, description = ?, workspace_path = ?,
                    workspace_paths_json = ?, color = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    new_name[:120],
                    new_key,
                    new_desc,
                    new_wp,
                    json.dumps(new_wps, ensure_ascii=False),
                    new_color,
                    now,
                    project_id,
                ),
            )
            if new_key != row["key"]:
                tasks = conn.execute("SELECT id, number FROM tasks WHERE project_id = ?", (project_id,)).fetchall()
                for t in tasks:
                    conn.execute("UPDATE tasks SET task_key = ? WHERE id = ?", (f"{new_key}-{t['number']}", t["id"]))
            updated = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
            stats_map = self._project_stats_map(conn)
        return self._row_to_project(updated, stats_map.get(project_id))

    def delete_project(self, project_id: str) -> dict[str, Any]:
        if project_id == INBOX_PROJECT_ID:
            raise ValueError("内置收集箱不可删除。")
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
        *,
        auto_create_for_workspace: bool = False,
        prefer_active_agy: bool = False,
    ) -> str | None:
        if project_id == ALL_PROJECTS_ID:
            return ALL_PROJECTS_ID
        if project_id and project_id.strip().lower() in INBOX_ALIASES:
            return self.ensure_inbox_project()["id"]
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

        projects = self.list_projects()
        if prefer_active_agy:
            active_agy = next((p for p in projects if p.get("is_active_agy")), None)
            if active_agy:
                return active_agy["id"]

        prefs = self.get_preferences()
        pref_pid = prefs.get("active_project_id")
        if pref_pid == ALL_PROJECTS_ID:
            return ALL_PROJECTS_ID
        if pref_pid and self.get_project(pref_pid):
            return pref_pid

        active_agy = next((p for p in projects if p.get("is_active_agy")), None)
        if active_agy:
            return active_agy["id"]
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
        today_only: bool = False,
    ) -> list[dict[str, Any]]:
        resolved_pid: str | None = None
        if project_id == ALL_PROJECTS_ID:
            resolved_pid = None
        elif project_id:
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
            proj_rows = conn.execute("SELECT id, name, key, color FROM projects").fetchall()
            proj_meta = {r["id"]: dict(r) for r in proj_rows}
            rows = conn.execute(sql, params).fetchall()
        tasks = [self._row_to_task(r, proj_meta.get(r["project_id"])) for r in rows]

        if label:
            needle = label.strip().lower()
            tasks = [t for t in tasks if any(lbl.get("name", "").lower() == needle for lbl in t["labels"])]
        if query:
            q = query.strip().lower()
            tasks = [
                t
                for t in tasks
                if q in t["title"].lower()
                or q in t["task_key"].lower()
                or q in t["description"].lower()
                or q in t["assignee"].lower()
                or q in str(t.get("project_name", "")).lower()
                or any(q in lbl.get("name", "").lower() for lbl in t["labels"])
            ]
        if today_only:
            today_iso = date.today().isoformat()
            tasks = [t for t in tasks if self._is_task_for_today_or_overdue(t, today_iso)]
        return tasks

    @staticmethod
    def _classify_today_task(task: dict[str, Any], today_iso: str) -> str:
        """Classify a task relative to today: 'overdue' | 'today' | 'done_today' | 'candidate' | 'done_other'."""
        st = task.get("status") or "todo"
        due = task.get("due_date")
        start = task.get("start_date")
        planned = task.get("planned_today")
        completed_at = str(task.get("completed_at") or "")
        updated_at = str(task.get("updated_at") or "")

        if st == "done":
            if (
                completed_at[:10] == today_iso
                or planned == today_iso
                or (due == today_iso and updated_at[:10] == today_iso)
            ):
                return "done_today"
            return "done_other"

        # Explicitly deferred to a future date (e.g. via "Push to Tomorrow" or "Finish Day")
        if planned and planned > today_iso:
            return "candidate"

        if st != "backlog" and due and due < today_iso:
            return "overdue"

        if (
            planned == today_iso
            or st in ("in_progress", "in_review")
            or due == today_iso
            or (start and due and start <= today_iso <= due)
            or (start == today_iso and not due)
        ):
            return "today"

        return "candidate"

    @classmethod
    def _is_task_for_today_or_overdue(cls, task: dict[str, Any], today_iso: str) -> bool:
        return cls._classify_today_task(task, today_iso) in ("overdue", "today")

    def get_task(self, task_id_or_key: str) -> dict[str, Any] | None:
        needle = task_id_or_key.strip()
        if not needle:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM tasks WHERE id = ? OR UPPER(task_key) = UPPER(?) LIMIT 1",
                (needle, needle),
            ).fetchone()
            if not row:
                return None
            prow = conn.execute(
                "SELECT id, name, key, color FROM projects WHERE id = ?", (row["project_id"],)
            ).fetchone()
        return self._row_to_task(row, dict(prow) if prow else None)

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
        linked_conversation_id: str = "",
        linked_swarm_id: str = "",
        linked_workstream_id: str = "",
        planned_today: str | None = None,
        estimate_minutes: int | None = None,
        spent_seconds: int | None = None,
        recurrence: str = "",
        recurrence_parent_id: str = "",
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
        p_today = _validate_date(planned_today, "planned_today")
        if s_date and d_date and s_date > d_date:
            s_date, d_date = d_date, s_date
        est_min = max(0, min(int(estimate_minutes or 0), 24 * 60))
        spent_sec = max(0, int(spent_seconds or 0))
        norm_rec = _normalize_recurrence(recurrence)

        target_pid = None if project_id == ALL_PROJECTS_ID else project_id
        resolved_pid = self.resolve_project_id(
            project_id=target_pid,
            workspace_path=workspace_path,
            auto_create_for_workspace=bool(workspace_path),
            prefer_active_agy=target_pid is None and not workspace_path,
        )
        if not resolved_pid or resolved_pid == ALL_PROJECTS_ID:
            projects = self.list_projects()
            if projects:
                resolved_pid = projects[0]["id"]
            else:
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
                "SELECT id, name, key, color, next_task_number FROM projects WHERE id = ?",
                (resolved_pid,),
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
                    linked_conversation_id, linked_swarm_id, linked_workstream_id,
                    planned_today, estimate_minutes, spent_seconds, completed_at,
                    recurrence, recurrence_parent_id,
                    position, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    (linked_conversation_id or "").strip()[:120],
                    (linked_swarm_id or "").strip()[:120],
                    (linked_workstream_id or "").strip()[:120],
                    p_today,
                    est_min,
                    spent_sec,
                    now if status == "done" else "",
                    norm_rec,
                    (recurrence_parent_id or "").strip()[:64],
                    position,
                    now,
                    now,
                ),
            )
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone()
        return self._row_to_task(row, dict(proj))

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

        planned_today = existing["planned_today"]
        if "planned_today" in patch:
            planned_today = _validate_date(patch["planned_today"], "planned_today")

        estimate_minutes = existing["estimate_minutes"]
        if "estimate_minutes" in patch and patch["estimate_minutes"] is not None:
            estimate_minutes = max(0, min(int(patch["estimate_minutes"]), 24 * 60))

        spent_seconds = existing["spent_seconds"]
        if "spent_seconds" in patch and patch["spent_seconds"] is not None:
            spent_seconds = max(0, int(patch["spent_seconds"]))

        recurrence = existing.get("recurrence") or ""
        if "recurrence" in patch:
            recurrence = _normalize_recurrence(patch["recurrence"])

        # Optional cross-project move (e.g. triage from Inbox -> real project)
        target_project_id = existing["project_id"]
        if "project_id" in patch and patch["project_id"] is not None:
            raw_pid = str(patch["project_id"]).strip()
            if raw_pid and raw_pid != ALL_PROJECTS_ID:
                if raw_pid.lower() in INBOX_ALIASES:
                    resolved_target = self.ensure_inbox_project()["id"]
                else:
                    dest_proj = self.get_project(raw_pid)
                    if not dest_proj:
                        raise ValueError(f"Project not found: {raw_pid}")
                    resolved_target = dest_proj["id"]
                if resolved_target != existing["project_id"]:
                    target_project_id = resolved_target
                    blocked_by = []  # clear cross-project dependencies safely

        now = _now_iso()
        completed_at = existing.get("completed_at") or ""
        if status == "done" and existing["status"] != "done":
            completed_at = now
        elif status != "done" and existing["status"] == "done":
            completed_at = ""

        # If completing a task that currently owns the running focus timer, commit & stop it cleanly.
        if status == "done" and existing["status"] != "done":
            active_timer = self.get_preferences().get("active_timer")
            if isinstance(active_timer, dict) and active_timer.get("task_id") == existing["id"]:
                res_stop = self.toggle_focus_timer("stop")
                if res_stop.get("task") and "spent_seconds" not in patch:
                    spent_seconds = int(res_stop["task"]["spent_seconds"])

        new_number = existing["number"]
        new_task_key = existing["task_key"]
        with self._lock, self._connect() as conn:
            if target_project_id != existing["project_id"]:
                dest_row = conn.execute(
                    "SELECT id, key, next_task_number FROM projects WHERE id = ?", (target_project_id,)
                ).fetchone()
                if not dest_row:
                    raise ValueError(f"Project not found: {target_project_id}")
                new_number = int(dest_row["next_task_number"])
                new_task_key = f"{dest_row['key']}-{new_number}"
                conn.execute(
                    "UPDATE projects SET next_task_number = ?, updated_at = ? WHERE id = ?",
                    (new_number + 1, now, target_project_id),
                )
                conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now, existing["project_id"]))

            conn.execute(
                """
                UPDATE tasks SET
                    project_id = ?, number = ?, task_key = ?,
                    title = ?, description = ?, status = ?, priority = ?,
                    start_date = ?, due_date = ?, assignee = ?,
                    labels_json = ?, subtasks_json = ?, blocked_by_json = ?,
                    linked_files_json = ?, planned_today = ?, estimate_minutes = ?,
                    spent_seconds = ?, completed_at = ?, recurrence = ?,
                    position = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    target_project_id,
                    new_number,
                    new_task_key,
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
                    planned_today,
                    estimate_minutes,
                    spent_seconds,
                    completed_at,
                    recurrence,
                    position,
                    now,
                    existing["id"],
                ),
            )
            conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now, target_project_id))
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (existing["id"],)).fetchone()
            prow = conn.execute(
                "SELECT id, name, key, color FROM projects WHERE id = ?", (target_project_id,)
            ).fetchone()
            already_spawned = None
            if status == "done" and existing["status"] != "done" and recurrence:
                already_spawned = conn.execute(
                    "SELECT id FROM tasks WHERE recurrence_parent_id = ? LIMIT 1", (existing["id"],)
                ).fetchone()

        result = self._row_to_task(row, dict(prow) if prow else None)

        # Idempotent recurring task spawning on completion
        if status == "done" and existing["status"] != "done" and recurrence and already_spawned is None:
            today_iso = date.today().isoformat()
            base_iso = due_date or planned_today or today_iso
            next_date = _compute_next_recurrence_date(recurrence, base_iso, today_iso)
            reset_subs = [{"title": s["title"], "done": False} for s in subtasks]
            spawned = self.create_task(
                project_id=target_project_id,
                title=title,
                description=description,
                status="todo",
                priority=priority,
                start_date=next_date,
                due_date=next_date,
                planned_today=next_date,
                assignee=assignee,
                labels=labels,
                subtasks=reset_subs,
                linked_files=linked_files,
                estimate_minutes=estimate_minutes,
                recurrence=recurrence,
                recurrence_parent_id=existing["id"],
            )
            result["spawned_task"] = spawned
        return result

    def delete_task(self, task_id_or_key: str) -> dict[str, Any]:
        existing = self.get_task(task_id_or_key)
        if not existing:
            raise ValueError(f"Task not found: {task_id_or_key}")
        active_timer = self.get_preferences().get("active_timer")
        if isinstance(active_timer, dict) and active_timer.get("task_id") == existing["id"]:
            self.set_preferences({"active_timer": None})
        now = _now_iso()
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM tasks WHERE id = ?", (existing["id"],))
            conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now, existing["project_id"]))
        return {"deleted": True, "task_id": existing["id"], "task_key": existing["task_key"]}

    # ------------------------------------------------------------------
    # Today Focus Timer & Daily Workflow (Finish Day / Postpone Overdue)
    # ------------------------------------------------------------------
    def _commit_running_timer(self, *, now_dt: datetime | None = None) -> tuple[dict[str, Any] | None, int]:
        """Stop any running focus timer and persist elapsed seconds to the task and daily log."""
        now_utc = now_dt or datetime.now(timezone.utc).replace(microsecond=0)
        prefs = self.get_preferences()
        timer = prefs.get("active_timer")
        if not isinstance(timer, dict):
            return (None, 0)
        if timer.get("mode") == "break" or not timer.get("task_id"):
            self.set_preferences({"active_timer": None})
            return (None, 0)

        tid = str(timer["task_id"])
        elapsed = 0
        started_raw = str(timer.get("started_at") or "")
        if started_raw:
            try:
                started_dt = datetime.fromisoformat(started_raw)
                if started_dt.tzinfo is None:
                    started_dt = started_dt.replace(tzinfo=timezone.utc)
                elapsed = max(0, int((now_utc - started_dt).total_seconds()))
                # Cap runaway overnight idle timers at 12 hours to protect stats
                elapsed = min(elapsed, 12 * 3600)
            except ValueError:
                elapsed = 0

        today_iso = date.today().isoformat()
        daily = dict(prefs.get("focus_daily") or {}) if isinstance(prefs.get("focus_daily"), dict) else {}
        if elapsed > 0:
            daily[today_iso] = int(daily.get(today_iso) or 0) + elapsed
            # Prune daily focus records older than 30 days
            cutoff = (date.today() - timedelta(days=30)).isoformat()
            daily = {k: int(v) for k, v in daily.items() if isinstance(k, str) and k >= cutoff}

        updated_task: dict[str, Any] | None = None
        now_iso = now_utc.isoformat()
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone()
            if row is not None:
                new_spent = int(row["spent_seconds"] or 0) + elapsed
                conn.execute(
                    "UPDATE tasks SET spent_seconds = ?, updated_at = ? WHERE id = ?",
                    (new_spent, now_iso, tid),
                )
                prow = conn.execute(
                    "SELECT id, name, key, color FROM projects WHERE id = ?", (row["project_id"],)
                ).fetchone()
                row2 = conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone()
                if row2 is not None:
                    updated_task = self._row_to_task(row2, dict(prow) if prow else None)

        self.set_preferences({"active_timer": None, "focus_daily": daily})
        return (updated_task, elapsed)

    def toggle_focus_timer(
        self,
        action: str,
        task_id: str | None = None,
        *,
        mode: str | None = None,
        pomodoro_minutes: int | None = None,
    ) -> dict[str, Any]:
        act = (action or "").strip().lower()
        if act not in {"start", "stop"}:
            raise ValueError("Timer action must be 'start' or 'stop'.")

        with self._lock:
            if act == "stop":
                stopped_task, elapsed = self._commit_running_timer()
                return {
                    "action": "stop",
                    "elapsed_seconds": elapsed,
                    "task": stopped_task,
                    "active_timer": None,
                }

            timer_mode = mode if mode in {"pomodoro", "stopwatch", "break"} else "pomodoro"
            if timer_mode == "break":
                prev_task, prev_elapsed = self._commit_running_timer()
                prefs = self.get_preferences()
                brk_min = (
                    max(1, min(int(pomodoro_minutes), 60))
                    if pomodoro_minutes is not None
                    else int(prefs.get("break_minutes") or 5)
                )
                active_timer = {
                    "task_id": "",
                    "task_key": "",
                    "started_at": _now_iso(),
                    "mode": "break",
                    "pomodoro_minutes": brk_min,
                }
                self.set_preferences({"active_timer": active_timer, "break_minutes": brk_min})
                return {
                    "action": "start",
                    "task": None,
                    "previous_task": prev_task,
                    "previous_elapsed_seconds": prev_elapsed,
                    "active_timer": active_timer,
                }

            if not task_id:
                raise ValueError("task_id is required to start timer.")
            target = self.get_task(task_id)
            if not target:
                raise ValueError(f"Task not found: {task_id}")

            # Stop existing timer first (even if same task, to restart cleanly)
            prev_task, prev_elapsed = self._commit_running_timer()

            prefs = self.get_preferences()
            pomo_min = (
                max(5, min(int(pomodoro_minutes), 120))
                if pomodoro_minutes is not None
                else int(prefs.get("pomodoro_minutes") or 25)
            )
            today_iso = date.today().isoformat()

            # Promote todo/backlog to in_progress & pin into today when focus starts
            patch: dict[str, Any] = {}
            if target["status"] in ("todo", "backlog"):
                patch["status"] = "in_progress"
            if not self._is_task_for_today_or_overdue(target, today_iso):
                patch["planned_today"] = today_iso
            if patch:
                target = self.update_task(target["id"], patch)

            active_timer = {
                "task_id": target["id"],
                "task_key": target["task_key"],
                "started_at": _now_iso(),
                "mode": timer_mode,
                "pomodoro_minutes": pomo_min,
            }
            self.set_preferences({"active_timer": active_timer, "pomodoro_minutes": pomo_min})
            return {
                "action": "start",
                "task": target,
                "previous_task": prev_task,
                "previous_elapsed_seconds": prev_elapsed,
                "active_timer": active_timer,
            }

    def postpone_overdue_to_today(self, project_id: str | None = None) -> dict[str, Any]:
        today_iso = date.today().isoformat()
        tasks = self.list_tasks(project_id=project_id or ALL_PROJECTS_ID)
        overdue = [t for t in tasks if self._classify_today_task(t, today_iso) == "overdue"]
        moved: list[dict[str, Any]] = []
        for t in overdue:
            s_date = t["start_date"]
            if s_date and s_date > today_iso:
                s_date = today_iso
            updated = self.update_task(
                t["id"],
                {"start_date": s_date, "due_date": today_iso, "planned_today": today_iso},
            )
            moved.append(updated)
        return {"moved": len(moved), "today": today_iso, "tasks": moved}

    def finish_day(
        self,
        action: str = "postpone_tomorrow",
        *,
        task_ids: list[str] | None = None,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        act = (action or "postpone_tomorrow").strip().lower()
        if act not in {"postpone_tomorrow", "move_to_backlog"}:
            raise ValueError("finish_day action must be 'postpone_tomorrow' or 'move_to_backlog'.")

        today = date.today()
        today_iso = today.isoformat()
        tomorrow_iso = (today + timedelta(days=1)).isoformat()

        # Commit any active focus timer first
        self._commit_running_timer()

        scope_pid = project_id or ALL_PROJECTS_ID
        all_scoped = self.list_tasks(project_id=scope_pid)
        done_today_count = sum(1 for t in all_scoped if self._classify_today_task(t, today_iso) == "done_today")

        if task_ids is not None:
            id_set = {str(x).strip() for x in task_ids if str(x).strip()}
            targets = [
                t
                for t in all_scoped
                if (t["id"] in id_set or t["task_key"].upper() in {x.upper() for x in id_set})
                and t["status"] != "done"
            ]
        else:
            targets = [t for t in all_scoped if self._is_task_for_today_or_overdue(t, today_iso)]

        moved: list[dict[str, Any]] = []
        for t in targets:
            if act == "postpone_tomorrow":
                new_start = t["start_date"]
                new_due = t["due_date"]
                if new_due and new_due <= today_iso:
                    new_due = tomorrow_iso
                if new_start and new_due and new_start > new_due:
                    new_start = new_due
                elif new_start == today_iso and not new_due:
                    new_start = tomorrow_iso
                new_status = "todo" if t["status"] == "in_progress" else t["status"]
                patch = {
                    "planned_today": tomorrow_iso,
                    "start_date": new_start,
                    "due_date": new_due,
                    "status": new_status,
                }
            else:
                patch = {
                    "planned_today": None,
                    "status": "backlog",
                }
                if t["start_date"] and t["due_date"] and t["start_date"] <= today_iso and t["due_date"] <= today_iso:
                    patch["start_date"] = None
                    patch["due_date"] = None
            moved.append(self.update_task(t["id"], patch))

        prefs = self.get_preferences()
        daily = prefs.get("focus_daily") if isinstance(prefs.get("focus_daily"), dict) else {}
        focus_today = int((daily or {}).get(today_iso) or 0)
        return {
            "action": act,
            "moved": len(moved),
            "tomorrow": tomorrow_iso,
            "done_today": done_today_count,
            "focus_seconds_today": focus_today,
            "tasks": moved,
        }

    def get_review_report(
        self,
        *,
        range_key: str = "7d",
        project_id: str | None = None,
        workspace_path: str | None = None,
        include_git: bool = True,
        include_sessions: bool = True,
        include_in_progress: bool = True,
    ) -> dict[str, Any]:
        return build_review_data(
            self,
            range_key=range_key,
            project_id=project_id,
            workspace_path=workspace_path,
            include_git=include_git,
            include_sessions=include_sessions,
            include_in_progress=include_in_progress,
        )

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
                        "UPDATE tasks SET status = ?, position = ?, updated_at = ? WHERE id = ?",
                        (status, float(pos), now, tid),
                    )
                elif pos is not None:
                    conn.execute(
                        "UPDATE tasks SET position = ?, updated_at = ? WHERE id = ?",
                        (float(pos), now, tid),
                    )
                elif status is not None:
                    conn.execute(
                        "UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?",
                        (status, now, tid),
                    )
            if project_id != ALL_PROJECTS_ID:
                conn.execute("UPDATE projects SET updated_at = ? WHERE id = ?", (now, project_id))
        return self.list_tasks(project_id=project_id)

    # ------------------------------------------------------------------
    # Antigravity Conversation -> Task & Workspace TODO Scan
    # ------------------------------------------------------------------
    def import_conversation_as_task(
        self,
        *,
        project_id: str,
        conversation_id: str,
        title: str,
        conv_date: str | None = None,
        status: str | None = None,
    ) -> dict[str, Any]:
        cid = conversation_id.strip()
        if not cid:
            raise ValueError("conversation_id cannot be empty.")

        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM tasks WHERE linked_conversation_id = ? LIMIT 1", (cid,)
            ).fetchone()
            if existing:
                prow = conn.execute(
                    "SELECT id, name, key, color FROM projects WHERE id = ?", (existing["project_id"],)
                ).fetchone()
                return self._row_to_task(existing, dict(prow) if prow else None)

        start = _validate_date(conv_date, "conv_date") if conv_date else date.today().isoformat()
        due = (date.fromisoformat(start) + timedelta(days=2)).isoformat() if start else None
        st = status if status in VALID_STATUSES else "in_progress"
        return self.create_task(
            project_id=project_id,
            title=title.strip() or "Antigravity 会话任务",
            description=f"由 Antigravity 会话 `{cid}` 转换生成。",
            status=st,
            priority="medium",
            start_date=start,
            due_date=due,
            assignee="Agent",
            labels=[{"name": "会话", "color": "#0891b2"}],
            linked_conversation_id=cid,
        )

    def scan_project_workspace(self, project_id: str) -> dict[str, Any]:
        proj = self.get_project(project_id)
        if not proj:
            raise ValueError(f"Project not found: {project_id}")
        wps = proj.get("workspace_paths") or ([proj["workspace_path"]] if proj["workspace_path"] else [])
        scan = scan_workspace_folders(wps)
        existing_titles = {t["title"].strip().lower() for t in self.list_tasks(project_id=proj["id"])}
        for item in scan["todos"]:
            item["already_imported"] = item["title"].strip().lower() in existing_titles
        scan["project_id"] = proj["id"]
        scan["project_name"] = proj["name"]
        return scan

    def import_workspace_todos(
        self,
        project_id: str,
        items: list[dict[str, Any]],
        *,
        schedule_unscheduled: bool = True,
    ) -> dict[str, Any]:
        proj = self.get_project(project_id)
        if not proj:
            raise ValueError(f"Project not found: {project_id}")
        existing_titles = {t["title"].strip().lower() for t in self.list_tasks(project_id=proj["id"])}
        today_iso = date.today().isoformat()
        created: list[dict[str, Any]] = []
        skipped = 0
        for item in items:
            if not isinstance(item, dict):
                continue
            title = str(item.get("title") or "").strip()
            if not title or title.lower() in existing_titles:
                skipped += 1
                continue
            existing_titles.add(title.lower())
            s_date = item.get("start_date")
            d_date = item.get("due_date")
            if schedule_unscheduled and not s_date and not d_date:
                s_date = today_iso
                d_date = (date.today() + timedelta(days=2)).isoformat()
            src_file = str(item.get("source_file") or "").strip()
            rel_file = str(item.get("relative_file") or "").strip()
            line_no = item.get("line_no")
            desc = f"来源：`{rel_file}:{line_no}`" if rel_file and line_no else ""
            task = self.create_task(
                project_id=proj["id"],
                title=title,
                description=desc,
                status="done" if item.get("done") else "todo",
                priority="medium",
                start_date=s_date,
                due_date=d_date,
                linked_files=[src_file] if src_file else [],
            )
            created.append(task)
        return {"imported": len(created), "skipped": skipped, "tasks": created}

    # ------------------------------------------------------------------
    # Native Antigravity Swarm Discovery & Sync
    # ------------------------------------------------------------------
    @staticmethod
    def _map_workstream_to_task_state(ws_state: str) -> tuple[str, str, list[dict[str, str]]]:
        st = (ws_state or "queued").lower()
        labels: list[dict[str, str]] = [{"name": "Swarm", "color": "#6366f1"}]
        if st == "active":
            return ("in_progress", "high", labels)
        if st == "review":
            return ("in_review", "high", labels)
        if st == "done":
            return ("done", "medium", labels)
        if st == "blocked":
            labels.append({"name": "阻塞", "color": "#dc2626"})
            return ("todo", "urgent", labels)
        if st == "failed":
            labels.append({"name": "Bug", "color": "#ef4444"})
            return ("in_review", "urgent", labels)
        return ("todo", "medium", labels)

    def _enrich_swarms(self, projects: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not self.sync_agy:
            return []
        raw_swarms = discover_swarms(self.agy_data_dir)
        if not raw_swarms:
            return []

        by_agy = {p["agy_project_id"]: p for p in projects if p.get("agy_project_id")}

        with self._lock, self._connect() as conn:
            swarm_task_rows = conn.execute(
                "SELECT id, task_key, linked_swarm_id, linked_workstream_id FROM tasks WHERE linked_swarm_id != ''"
            ).fetchall()

        task_links: dict[tuple[str, str], dict[str, str]] = {}
        swarm_counts: dict[str, int] = {}
        for r in swarm_task_rows:
            sid = r["linked_swarm_id"]
            wid = r["linked_workstream_id"]
            swarm_counts[sid] = swarm_counts.get(sid, 0) + 1
            if wid:
                task_links[(sid, wid)] = {"task_id": r["id"], "task_key": r["task_key"]}

        enriched: list[dict[str, Any]] = []
        for sw in raw_swarms:
            matched_proj: dict[str, Any] | None = None
            if sw.get("agy_project_id"):
                matched_proj = by_agy.get(sw["agy_project_id"])
            if matched_proj is None and sw.get("workspace_paths"):
                for wp in sw["workspace_paths"]:
                    for p in projects:
                        if any(self._workspace_matches(pw, wp) for pw in (p.get("workspace_paths") or [])):
                            matched_proj = p
                            break
                    if matched_proj:
                        break

            view = sw.get("view")
            if isinstance(view, dict) and isinstance(view.get("workstreams"), list):
                ws_enriched = []
                for ws in view["workstreams"]:
                    link = task_links.get((sw["swarm_id"], f"ws:{ws['id']}"))
                    ws_enriched.append(
                        {
                            **ws,
                            "linked_task_id": link["task_id"] if link else "",
                            "linked_task_key": link["task_key"] if link else "",
                        }
                    )
                view = {**view, "workstreams": ws_enriched}

            enriched.append(
                {
                    **sw,
                    "view": view,
                    "project_id": matched_proj["id"] if matched_proj else "",
                    "project_name": matched_proj["name"] if matched_proj else "未归属项目",
                    "project_color": matched_proj["color"] if matched_proj else "#6366f1",
                    "synced_task_count": swarm_counts.get(sw["swarm_id"], 0),
                }
            )
        return enriched

    def list_swarms(
        self,
        project_id: str | None = None,
        workspace_path: str | None = None,
    ) -> list[dict[str, Any]]:
        projects = self.list_projects(workspace_path=workspace_path)
        all_swarms = self._enrich_swarms(projects)
        if not project_id or project_id == ALL_PROJECTS_ID:
            if workspace_path:
                matched = self.find_project_for_workspace(workspace_path)
                if matched:
                    return [s for s in all_swarms if s["project_id"] == matched["id"]]
            return all_swarms
        proj = self.get_project(project_id)
        target_id = proj["id"] if proj else project_id
        return [s for s in all_swarms if s["project_id"] == target_id]

    def sync_swarm_to_tasks(
        self,
        swarm_id: str,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        sid = swarm_id.strip()
        if not sid:
            raise ValueError("swarm_id cannot be empty.")
        projects = self.list_projects()
        all_swarms = self._enrich_swarms(projects)
        swarm = next((s for s in all_swarms if s["swarm_id"] == sid), None)
        if not swarm:
            raise ValueError(f"Swarm not found: {sid}")

        explicit_pid = None if (not project_id or project_id == ALL_PROJECTS_ID) else project_id
        target_pid = self.resolve_project_id(
            project_id=explicit_pid or swarm.get("project_id") or None,
            prefer_active_agy=True,
        )
        if not target_pid or target_pid == ALL_PROJECTS_ID:
            target_pid = projects[0]["id"] if projects else self.create_project(name="Swarm 项目", key="SWM")["id"]

        with self._lock, self._connect() as conn:
            existing_rows = conn.execute(
                "SELECT id, linked_workstream_id, labels_json FROM tasks WHERE linked_swarm_id = ?",
                (sid,),
            ).fetchall()
        existing_by_ref = {r["linked_workstream_id"]: r["id"] for r in existing_rows if r["linked_workstream_id"]}

        base_date = swarm.get("date") or date.today().isoformat()
        try:
            due_default = (date.fromisoformat(base_date) + timedelta(days=2)).isoformat()
        except ValueError:
            base_date = date.today().isoformat()
            due_default = (date.today() + timedelta(days=2)).isoformat()

        items_to_sync: list[dict[str, Any]] = []
        view = swarm.get("view")
        if isinstance(view, dict) and view.get("workstreams"):
            for ws in view["workstreams"]:
                st, pr, lbls = self._map_workstream_to_task_state(ws.get("state", "queued"))
                note = ws.get("note") or ""
                desc_parts = [f"来自 Swarm「{swarm['title']}」(`{sid[:8]}`)"]
                if note:
                    desc_parts.append(note)
                items_to_sync.append(
                    {
                        "ref_id": f"ws:{ws['id']}",
                        "title": ws["title"],
                        "status": st,
                        "priority": pr,
                        "assignee": ", ".join(ws.get("owners") or []),
                        "description": "\n\n".join(desc_parts),
                        "labels": lbls,
                    }
                )
        else:
            workers = [m for m in (swarm.get("members") or []) if m.get("role") == "worker"]
            if workers:
                for m in workers:
                    m_state = m.get("state", "waiting")
                    st = "done" if m_state == "killed" else ("in_progress" if m_state == "working" else "in_review")
                    items_to_sync.append(
                        {
                            "ref_id": f"member:{m['name']}",
                            "title": f"[{swarm['title']}] @{m['name']}",
                            "status": st,
                            "priority": "high" if m_state == "working" else "medium",
                            "assignee": m["name"],
                            "description": f"Swarm Worker `{m['name']}` ({m.get('model') or 'default'})，会话 `{m.get('conversation_id') or sid}`。",
                            "labels": [{"name": "Swarm", "color": "#6366f1"}],
                        }
                    )
            else:
                sw_st = "done" if swarm["status"] == "completed" else "in_progress"
                items_to_sync.append(
                    {
                        "ref_id": "swarm:root",
                        "title": swarm["title"],
                        "status": sw_st,
                        "priority": "high",
                        "assignee": "coordinator",
                        "description": f"Swarm 协作任务（coordinator 会话 `{sid}`）。",
                        "labels": [{"name": "Swarm", "color": "#6366f1"}],
                    }
                )

        created = 0
        updated = 0
        affected: list[dict[str, Any]] = []
        for item in items_to_sync:
            existing_tid = existing_by_ref.get(item["ref_id"])
            if existing_tid:
                task = self.update_task(
                    existing_tid,
                    {
                        "title": item["title"],
                        "status": item["status"],
                        "priority": item["priority"],
                        "assignee": item["assignee"],
                        "description": item["description"],
                        "labels": item["labels"],
                    },
                )
                updated += 1
            else:
                task = self.create_task(
                    project_id=target_pid,
                    title=item["title"],
                    description=item["description"],
                    status=item["status"],
                    priority=item["priority"],
                    start_date=base_date,
                    due_date=due_default,
                    assignee=item["assignee"],
                    labels=item["labels"],
                    linked_conversation_id=sid,
                    linked_swarm_id=sid,
                    linked_workstream_id=item["ref_id"],
                )
                created += 1
            affected.append(task)

        return {
            "swarm_id": sid,
            "project_id": target_pid,
            "created": created,
            "updated": updated,
            "tasks": affected,
        }

    # ------------------------------------------------------------------
    # Full UI Snapshot
    # ------------------------------------------------------------------
    def get_snapshot(
        self,
        project_id: str | None = None,
        workspace_path: str | None = None,
        view: str | None = None,
        *,
        prefer_active_agy: bool = False,
    ) -> dict[str, Any]:
        if self.sync_agy:
            self.sync_antigravity_projects()

        projects = self.list_projects(workspace_path=workspace_path)
        all_swarms = self._enrich_swarms(projects)
        swarms_by_proj: dict[str, list[dict[str, Any]]] = {}
        for sw in all_swarms:
            if sw["project_id"]:
                swarms_by_proj.setdefault(sw["project_id"], []).append(sw)
        for p in projects:
            p_sw = swarms_by_proj.get(p["id"], [])
            p["swarm_count"] = len(p_sw)
            p["active_swarm_count"] = sum(1 for s in p_sw if s["status"] == "active")

        prefs = self.get_preferences()
        active_id = self.resolve_project_id(
            project_id=project_id,
            workspace_path=workspace_path,
            prefer_active_agy=prefer_active_agy,
        )
        if active_id and active_id != prefs.get("active_project_id") and (project_id or workspace_path):
            prefs = self.set_preferences({"active_project_id": active_id})

        tasks = self.list_tasks(project_id=active_id) if active_id else []
        scoped_swarms = (
            all_swarms
            if active_id == ALL_PROJECTS_ID
            else [s for s in all_swarms if s["project_id"] == active_id or not s["project_id"]]
        )

        # Collect conversations for active project (or all projects in portfolio mode)
        activity = load_agy_activity(self.agy_data_dir) if self.sync_agy else {"active_agy_project_id": "", "by_project": {}}
        by_agy = activity.get("by_project") or {}
        agy_to_proj = {p["agy_project_id"]: p for p in projects if p.get("agy_project_id")}

        with self._lock, self._connect() as conn:
            linked_map = {
                r["linked_conversation_id"]: {"task_id": r["id"], "task_key": r["task_key"]}
                for r in conn.execute(
                    "SELECT id, task_key, linked_conversation_id FROM tasks WHERE linked_conversation_id != ''"
                ).fetchall()
            }

        conversations: list[dict[str, Any]] = []
        if active_id == ALL_PROJECTS_ID:
            for agy_id, bucket in by_agy.items():
                proj_obj = agy_to_proj.get(agy_id)
                if not proj_obj:
                    continue
                for conv in (bucket.get("recent_conversations") or [])[:5]:
                    link = linked_map.get(conv["conversation_id"])
                    conversations.append(
                        {
                            **conv,
                            "project_id": proj_obj["id"],
                            "project_name": proj_obj["name"],
                            "project_color": proj_obj["color"],
                            "linked_task_id": link["task_id"] if link else "",
                            "linked_task_key": link["task_key"] if link else "",
                        }
                    )
            conversations.sort(key=lambda c: c.get("last_modified_time", ""), reverse=True)
            conversations = conversations[:30]
        else:
            active_proj = next((p for p in projects if p["id"] == active_id), None)
            if active_proj and active_proj.get("agy_project_id"):
                bucket = by_agy.get(active_proj["agy_project_id"]) or {}
                for conv in bucket.get("recent_conversations") or []:
                    link = linked_map.get(conv["conversation_id"])
                    conversations.append(
                        {
                            **conv,
                            "project_id": active_proj["id"],
                            "project_name": active_proj["name"],
                            "project_color": active_proj["color"],
                            "linked_task_id": link["task_id"] if link else "",
                            "linked_task_key": link["task_key"] if link else "",
                        }
                    )

        seen_labels: dict[str, dict[str, str]] = {lbl["name"].lower(): lbl for lbl in DEFAULT_LABEL_PALETTE}
        for t in tasks:
            for lbl in t["labels"]:
                seen_labels.setdefault(lbl["name"].lower(), lbl)

        total_stats = {
            "total": sum(p["stats"]["total"] for p in projects),
            "done": sum(p["stats"]["done"] for p in projects),
            "in_progress": sum(p["stats"]["in_progress"] for p in projects),
            "scheduled": sum(p["stats"]["scheduled"] for p in projects),
            "backlog": sum(p["stats"]["backlog"] for p in projects),
        }

        today_iso = date.today().isoformat()
        all_tasks_global = self.list_tasks(project_id=ALL_PROJECTS_ID) if active_id != ALL_PROJECTS_ID else tasks
        global_overdue = sum(1 for t in all_tasks_global if self._classify_today_task(t, today_iso) == "overdue")
        global_today = sum(1 for t in all_tasks_global if self._classify_today_task(t, today_iso) == "today")
        global_done_today = sum(1 for t in all_tasks_global if self._classify_today_task(t, today_iso) == "done_today")
        daily_focus = prefs.get("focus_daily") if isinstance(prefs.get("focus_daily"), dict) else {}

        inbox_proj = next((p for p in projects if p["id"] == INBOX_PROJECT_ID), None)
        inbox_tasks = [t for t in all_tasks_global if t["project_id"] == INBOX_PROJECT_ID]
        inbox_stats = {
            "total": len(inbox_tasks),
            "done": sum(1 for t in inbox_tasks if t["status"] == "done"),
            "pending": sum(1 for t in inbox_tasks if t["status"] != "done"),
        }
        inbox_descriptor = inbox_proj or {
            "id": INBOX_PROJECT_ID,
            "name": "收集箱 · 日常",
            "key": "INB",
            "description": "内置轻量个人收集箱：随手记下的日常待办与灵感。",
            "workspace_path": "",
            "workspace_paths": [],
            "workspace_name": "",
            "exists_on_disk": True,
            "agy_project_id": "",
            "source": "inbox",
            "color": "#6366f1",
            "next_task_number": 1,
            "created_at": "",
            "updated_at": "",
            "conversation_count": 0,
            "running_count": 0,
            "last_active_at": "",
            "is_active_agy": False,
            "stats": {"total": 0, "done": 0, "in_progress": 0, "scheduled": 0, "backlog": 0},
        }
        all_tasks_index = [
            {
                "id": t["id"],
                "task_key": t["task_key"],
                "title": t["title"],
                "status": t["status"],
                "priority": t["priority"],
                "project_id": t["project_id"],
                "project_name": t.get("project_name", ""),
                "project_color": t.get("project_color", "#18181b"),
                "due_date": t["due_date"],
                "planned_today": t.get("planned_today"),
                "recurrence": t.get("recurrence", ""),
            }
            for t in all_tasks_global[:400]
        ]

        return {
            "projects": projects,
            "inbox_project": inbox_descriptor,
            "inbox_stats": inbox_stats,
            "total_stats": total_stats,
            "today_stats": {
                "overdue": global_overdue,
                "today": global_today,
                "remaining": global_overdue + global_today,
                "done_today": global_done_today,
                "focus_seconds_today": int((daily_focus or {}).get(today_iso) or 0),
            },
            "active_project_id": active_id or "",
            "active_agy_project_id": activity.get("active_agy_project_id", ""),
            "requested_workspace_path": _normalize_path(workspace_path),
            "requested_view": view or "",
            "tasks": tasks,
            "all_tasks_index": all_tasks_index,
            "conversations": conversations,
            "swarms": scoped_swarms,
            "label_palette": list(seen_labels.values()),
            "preferences": prefs,
            "today": today_iso,
            "data_dir": str(self.data_dir),
        }

    # ------------------------------------------------------------------
    # Export & Import (JSON and Markdown)
    # ------------------------------------------------------------------
    def export_data(self, fmt: str = "json", project_id: str | None = None) -> dict[str, Any]:
        fmt_clean = (fmt or "json").strip().lower()
        if fmt_clean not in {"json", "markdown", "md"}:
            raise ValueError("format must be 'json' or 'markdown'.")
        if project_id and project_id != ALL_PROJECTS_ID:
            proj = self.get_project(project_id)
            if not proj:
                raise ValueError(f"Project not found: {project_id}")
            projects = [proj]
        else:
            projects = self.list_projects()

        bundle_projects = [{**p, "tasks": self.list_tasks(project_id=p["id"])} for p in projects]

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
                    pid = self.resolve_project_id(project_id=last_project_id)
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

        pid = self.resolve_project_id(project_id=last_project_id)
        if not pid or pid == ALL_PROJECTS_ID:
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
