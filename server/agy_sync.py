"""Read-only Antigravity project, conversation activity, and workspace TODO scanner."""

from __future__ import annotations

from datetime import datetime
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
from typing import Any
from urllib.parse import unquote, urlparse


DEFAULT_AGY_CONFIG_DIR = Path.home() / ".gemini" / "config"
DEFAULT_AGY_DATA_DIR = Path.home() / ".gemini" / "antigravity"

MD_CHECKBOX_RE = re.compile(r"^\s*[-*]\s*\[([ xX])\]\s+(.+)$")
DATE_RANGE_RE = re.compile(r"(\d{4}-\d{2}-\d{2})(?:\s*(?:~|->|to|至|—|-)\s*(\d{4}-\d{2}-\d{2}))?")

PRIORITY_DOC_NAMES = {
    "todo.md",
    "todos.md",
    "roadmap.md",
    "devlog.md",
    "plan.md",
    "tasks.md",
    "task.md",
    "readme.md",
    "changelog.md",
}

SKIP_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    "dist",
    "build",
    ".next",
    ".cache",
    "target",
    ".pytest_cache",
}


def decode_file_uri(uri: str) -> str:
    """Decode a file:// URI into a normalized local filesystem path."""
    raw = (uri or "").strip()
    if not raw:
        return ""
    if raw.startswith("file://"):
        parsed = urlparse(raw)
        path = unquote(parsed.path or "")
        # Handle Windows drive URIs like /C:/foo
        if len(path) >= 3 and path[0] == "/" and path[2] == ":":
            path = path[1:]
        return os.path.normpath(path) if path else ""
    return os.path.normpath(os.path.expanduser(raw))


def _config_dir(override: Path | str | None = None) -> Path:
    if override is not None:
        return Path(override).expanduser()
    env = os.environ.get("AGY_CONFIG_DIR", "").strip()
    return Path(env).expanduser() if env else DEFAULT_AGY_CONFIG_DIR


def _agy_data_dir(override: Path | str | None = None) -> Path:
    if override is not None:
        return Path(override).expanduser()
    env = os.environ.get("AGY_APP_DATA_DIR", "").strip()
    return Path(env).expanduser() if env else DEFAULT_AGY_DATA_DIR


def discover_agy_projects(config_dir: Path | str | None = None) -> list[dict[str, Any]]:
    """Read real user projects registered in ~/.gemini/config/projects/*.json."""
    projects_dir = _config_dir(config_dir) / "projects"
    if not projects_dir.is_dir():
        return []

    discovered: list[dict[str, Any]] = []
    for json_file in sorted(projects_dir.glob("*.json")):
        try:
            data = json.loads(json_file.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(data, dict):
            continue

        pid = str(data.get("id") or json_file.stem).strip()
        name = str(data.get("name") or "").strip()
        if not pid or not name:
            continue

        resources = (data.get("projectResources") or {}).get("resources") or []
        paths: list[str] = []
        seen: set[str] = set()
        for res in resources:
            if not isinstance(res, dict):
                continue
            uri = res.get("folderUri") or (res.get("gitFolder") or {}).get("folderUri") or ""
            decoded = decode_file_uri(str(uri))
            if decoded and decoded not in seen:
                seen.add(decoded)
                paths.append(decoded)

        # Skip internal sidecar pseudo-projects that have no workspace folders
        if not paths:
            continue

        primary = paths[0]
        discovered.append(
            {
                "agy_project_id": pid,
                "name": name,
                "workspace_path": primary,
                "workspace_paths": paths,
                "exists_on_disk": Path(primary).exists(),
            }
        )
    return discovered


def _parse_local_date(ts: str) -> str:
    raw = (ts or "").strip()
    if not raw:
        return ""
    try:
        iso = raw.replace(" ", "T")
        if iso.endswith("Z"):
            iso = iso[:-1] + "+00:00"
        dt = datetime.fromisoformat(iso)
        return dt.astimezone().date().isoformat()
    except Exception:
        return raw[:10] if len(raw) >= 10 else ""


def load_agy_activity(
    agy_data_dir: Path | str | None = None,
    *,
    per_project_limit: int = 18,
) -> dict[str, Any]:
    """Read-only summary of Antigravity conversations grouped by project_id."""
    db_path = _agy_data_dir(agy_data_dir) / "conversation_summaries.db"
    empty = {
        "active_agy_project_id": "",
        "by_project": {},
    }
    if not db_path.is_file():
        return empty

    conn: sqlite3.Connection | None = None
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2.0)
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            """
            SELECT conversation_id, title, preview, step_count, last_modified_time,
                   workspace_uris, status, project_id
            FROM conversation_summaries
            WHERE killed = 0
              AND (parent_conversation_id = '' OR parent_conversation_id IS NULL)
              AND project_id != ''
            ORDER BY last_modified_time DESC
            LIMIT 400
            """
        ).fetchall()
    except Exception:
        return empty
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass

    by_project: dict[str, dict[str, Any]] = {}
    running_project_id = ""
    latest_project_id = ""

    for r in rows:
        pid = str(r["project_id"] or "").strip()
        if not pid:
            continue
        status = str(r["status"] or "")
        is_running = status == "CASCADE_RUN_STATUS_RUNNING"
        if not latest_project_id:
            latest_project_id = pid
        if is_running and not running_project_id:
            running_project_id = pid

        bucket = by_project.setdefault(
            pid,
            {
                "conversation_count": 0,
                "running_count": 0,
                "last_active_at": str(r["last_modified_time"] or ""),
                "recent_conversations": [],
            },
        )
        bucket["conversation_count"] += 1
        if is_running:
            bucket["running_count"] += 1
        if len(bucket["recent_conversations"]) < per_project_limit:
            title = str(r["title"] or "").strip() or str(r["preview"] or "").strip()[:60] or "未命名会话"
            bucket["recent_conversations"].append(
                {
                    "conversation_id": str(r["conversation_id"]),
                    "title": title[:140],
                    "step_count": int(r["step_count"] or 0),
                    "last_modified_time": str(r["last_modified_time"] or ""),
                    "date": _parse_local_date(str(r["last_modified_time"] or "")),
                    "status": "running" if is_running else "idle",
                }
            )

    return {
        "active_agy_project_id": running_project_id or latest_project_id,
        "by_project": by_project,
    }


def _collect_markdown_files(root: Path, max_files: int = 40) -> list[Path]:
    found: list[Path] = []
    if not root.is_dir():
        return found

    # Depth 0 & depth 1 (and depth 2 inside docs/.agents)
    candidates: list[Path] = []
    try:
        for entry in sorted(root.iterdir()):
            if entry.is_file() and entry.suffix.lower() == ".md":
                candidates.append(entry)
            elif entry.is_dir() and entry.name not in SKIP_DIRS and not entry.name.startswith(".git"):
                if entry.name.lower() in {"docs", "doc", ".agents", ".agent", "notes"}:
                    try:
                        for sub in sorted(entry.iterdir()):
                            if sub.is_file() and sub.suffix.lower() == ".md":
                                candidates.append(sub)
                    except OSError:
                        pass
    except OSError:
        return found

    # Prioritize TODO/ROADMAP/DEVLOG/README files first
    candidates.sort(key=lambda p: (0 if p.name.lower() in PRIORITY_DOC_NAMES else 1, p.name.lower()))
    for p in candidates[:max_files]:
        try:
            if p.stat().st_size <= 256 * 1024:
                found.append(p)
        except OSError:
            continue
    return found


def _scan_git_info(folder: Path) -> dict[str, Any] | None:
    if not (folder / ".git").exists():
        return None
    info: dict[str, Any] = {"repo_path": str(folder), "branch": "", "dirty_count": 0, "recent_commits": []}
    try:
        br = subprocess.run(
            ["git", "-C", str(folder), "branch", "--show-current"],
            capture_output=True,
            text=True,
            timeout=2,
        )
        if br.returncode == 0:
            info["branch"] = br.stdout.strip()
        st = subprocess.run(
            ["git", "-C", str(folder), "status", "--porcelain"],
            capture_output=True,
            text=True,
            timeout=2,
        )
        if st.returncode == 0:
            info["dirty_count"] = len([ln for ln in st.stdout.splitlines() if ln.strip()])
        lg = subprocess.run(
            ["git", "-C", str(folder), "log", "-n", "8", "--format=%h|%cs|%s"],
            capture_output=True,
            text=True,
            timeout=2,
        )
        if lg.returncode == 0:
            for ln in lg.stdout.splitlines():
                parts = ln.split("|", 2)
                if len(parts) == 3:
                    info["recent_commits"].append(
                        {"hash": parts[0], "date": parts[1], "subject": parts[2][:160]}
                    )
    except Exception:
        return None
    return info


def scan_workspace_folders(workspace_paths: list[str], max_todos: int = 80) -> dict[str, Any]:
    """Read-only scan of a project's bound local folders for Markdown TODOs and Git status."""
    folders_report: list[dict[str, Any]] = []
    todos: list[dict[str, Any]] = []
    git_repos: list[dict[str, Any]] = []
    seen_titles: set[str] = set()

    for raw in workspace_paths:
        if not raw:
            continue
        p = Path(raw).expanduser()
        exists = p.is_dir()
        folders_report.append({"path": str(p), "name": p.name or str(p), "exists": exists})
        if not exists:
            continue

        git_info = _scan_git_info(p)
        if git_info:
            git_repos.append(git_info)

        for md_file in _collect_markdown_files(p):
            if len(todos) >= max_todos:
                break
            try:
                text = md_file.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            rel = str(md_file.relative_to(p))
            for line_no, line in enumerate(text.splitlines(), start=1):
                if len(todos) >= max_todos:
                    break
                m = MD_CHECKBOX_RE.match(line)
                if not m:
                    continue
                done = m.group(1).lower() == "x"
                body = m.group(2).strip()
                s_date = None
                d_date = None
                dm = DATE_RANGE_RE.search(body)
                if dm:
                    s_date = dm.group(1)
                    d_date = dm.group(2) or dm.group(1)
                    body = (body[: dm.start()] + body[dm.end() :]).strip(" ()[]|·-")
                clean = body.strip()
                if not clean or len(clean) < 2:
                    continue
                dedupe_key = f"{clean.lower()}|{done}"
                if dedupe_key in seen_titles:
                    continue
                seen_titles.add(dedupe_key)
                todos.append(
                    {
                        "title": clean[:200],
                        "done": done,
                        "start_date": s_date,
                        "due_date": d_date,
                        "source_file": str(md_file),
                        "relative_file": rel,
                        "line_no": line_no,
                    }
                )

    return {
        "folders": folders_report,
        "todos": todos,
        "git_repos": git_repos,
    }
