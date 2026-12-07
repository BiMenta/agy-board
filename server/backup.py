"""Auto rolling SQLite backups, custom sync folder snapshots, restore, and on-demand TODO.md write-back."""

from __future__ import annotations

from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from server.store import KaneoStore


MD_CHECKBOX_LINE_RE = re.compile(r"^(\s*[-*]\s*\[)([ xX])(\]\s+)(.+)$")
DATE_RANGE_RE = re.compile(r"(\d{4}-\d{2}-\d{2})(?:\s*(?:~|->|to|至|—|-)\s*(\d{4}-\d{2}-\d{2}))?")
SOURCE_REF_RE = re.compile(r"来源：\s*`([^`:\n]+):(\d+)`")


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _backups_dir(store: KaneoStore) -> Path:
    bdir = store.data_dir / "backups"
    bdir.mkdir(parents=True, exist_ok=True)
    return bdir


def _sqlite_backup_file(src_path: Path, dst_path: Path) -> None:
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = dst_path.parent / f".{dst_path.name}.tmp.{os.getpid()}"
    src_conn: sqlite3.Connection | None = None
    dst_conn: sqlite3.Connection | None = None
    try:
        src_conn = sqlite3.connect(str(src_path), timeout=15.0)
        dst_conn = sqlite3.connect(str(tmp_path), timeout=15.0)
        src_conn.backup(dst_conn)
        dst_conn.commit()
    finally:
        if dst_conn is not None:
            dst_conn.close()
        if src_conn is not None:
            src_conn.close()
    os.replace(tmp_path, dst_path)


def _atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as fh:
            fh.write(content)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _prune_old_backups(bdir: Path, keep_days: int) -> int:
    limit = max(1, min(int(keep_days or 14), 90))
    auto_files = sorted(bdir.glob("agy_board-auto-*.db"), key=lambda p: p.name, reverse=True)
    removed = 0
    for old_file in auto_files[limit:]:
        try:
            old_file.unlink()
            removed += 1
        except OSError:
            pass
    return removed


def create_backup(
    store: KaneoStore,
    *,
    reason: str = "manual",
    custom_dir: str | None = None,
    keep_days: int | None = None,
) -> dict[str, Any]:
    """Create a rolling SQLite snapshot locally and optionally mirror a JSON snapshot to a custom sync directory."""
    clean_reason = reason if reason in {"auto", "manual", "pre-restore"} else "manual"
    prefs = store.get_preferences()
    retain = max(1, min(int(keep_days if keep_days is not None else prefs.get("backup_keep_days", 14)), 90))
    sync_dir_raw = str(custom_dir if custom_dir is not None else prefs.get("backup_sync_dir", "") or "").strip()

    bdir = _backups_dir(store)
    today_iso = date.today().isoformat()
    stamp = datetime.now().strftime("%Y-%m-%d-%H%M%S")
    if clean_reason == "auto":
        filename = f"agy_board-auto-{today_iso}.db"
    else:
        filename = f"agy_board-{clean_reason}-{stamp}.db"
    dst_db = bdir / filename

    with store._lock:
        _sqlite_backup_file(store.db_path, dst_db)
        pruned = _prune_old_backups(bdir, retain)

    custom_latest_path = ""
    custom_dated_path = ""
    custom_sync_error = ""
    if sync_dir_raw:
        try:
            cdir = Path(sync_dir_raw).expanduser()
            cdir.mkdir(parents=True, exist_ok=True)
            exported = store.export_data(fmt="json")
            latest_file = cdir / "agy-board-latest.json"
            dated_file = cdir / f"agy-board-{today_iso}.json"
            _atomic_write_text(latest_file, exported["content"])
            _atomic_write_text(dated_file, exported["content"])
            custom_latest_path = str(latest_file)
            custom_dated_path = str(dated_file)
            # Prune dated JSON snapshots in custom sync dir beyond retain limit
            dated_jsons = sorted(cdir.glob("agy-board-????-??-??.json"), key=lambda p: p.name, reverse=True)
            for old_js in dated_jsons[retain:]:
                try:
                    old_js.unlink()
                except OSError:
                    pass
        except Exception as exc:
            custom_sync_error = str(exc)

    if clean_reason == "auto":
        store.set_preferences({"last_auto_backup_date": today_iso})

    return {
        "created": True,
        "reason": clean_reason,
        "filename": dst_db.name,
        "path": str(dst_db),
        "size_bytes": dst_db.stat().st_size if dst_db.is_file() else 0,
        "pruned": pruned,
        "custom_latest_path": custom_latest_path,
        "custom_dated_path": custom_dated_path,
        "custom_sync_error": custom_sync_error,
        "created_at": _now_iso(),
    }


def maybe_auto_daily_backup(store: KaneoStore) -> dict[str, Any] | None:
    """Silently create at most one rolling SQLite snapshot per calendar day when enabled."""
    if not store.db_path.is_file():
        return None
    prefs = store.get_preferences()
    if prefs.get("auto_backup_enabled") is False:
        return None
    today_iso = date.today().isoformat()
    if prefs.get("last_auto_backup_date") == today_iso:
        return None
    try:
        return create_backup(store, reason="auto")
    except Exception:
        return None


def configure_backup(
    store: KaneoStore,
    *,
    auto_enabled: bool | None = None,
    keep_days: int | None = None,
    custom_dir: str | None = None,
) -> dict[str, Any]:
    patch: dict[str, Any] = {}
    if auto_enabled is not None:
        patch["auto_backup_enabled"] = bool(auto_enabled)
    if keep_days is not None:
        patch["backup_keep_days"] = max(1, min(int(keep_days), 90))
    if custom_dir is not None:
        cleaned = str(custom_dir).strip()
        if cleaned:
            expanded = Path(cleaned).expanduser()
            expanded.mkdir(parents=True, exist_ok=True)
            patch["backup_sync_dir"] = str(expanded)
        else:
            patch["backup_sync_dir"] = ""
    if patch:
        store.set_preferences(patch)
    return list_backups(store)


def list_backups(store: KaneoStore) -> dict[str, Any]:
    prefs = store.get_preferences()
    bdir = _backups_dir(store)
    sync_dir_raw = str(prefs.get("backup_sync_dir") or "").strip()

    items: list[dict[str, Any]] = []
    for f in sorted(bdir.glob("*.db"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            st = f.stat()
            name = f.name
            kind = "auto" if "-auto-" in name else ("pre-restore" if "-pre-restore-" in name else "manual")
            items.append(
                {
                    "filename": name,
                    "path": str(f),
                    "location": "local",
                    "format": "sqlite",
                    "kind": kind,
                    "size_bytes": st.st_size,
                    "modified_at": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc)
                    .replace(microsecond=0)
                    .isoformat(),
                }
            )
        except OSError:
            continue

    if sync_dir_raw:
        cdir = Path(sync_dir_raw).expanduser()
        if cdir.is_dir():
            for f in sorted(cdir.glob("agy-board-*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:20]:
                try:
                    st = f.stat()
                    items.append(
                        {
                            "filename": f.name,
                            "path": str(f),
                            "location": "sync_dir",
                            "format": "json",
                            "kind": "sync",
                            "size_bytes": st.st_size,
                            "modified_at": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc)
                            .replace(microsecond=0)
                            .isoformat(),
                        }
                    )
                except OSError:
                    continue

    items.sort(key=lambda x: x["modified_at"], reverse=True)
    return {
        "backups_dir": str(bdir),
        "auto_backup_enabled": prefs.get("auto_backup_enabled", True) is not False,
        "backup_keep_days": int(prefs.get("backup_keep_days") or 14),
        "backup_sync_dir": sync_dir_raw,
        "last_auto_backup_date": str(prefs.get("last_auto_backup_date") or ""),
        "icloud_suggested_dir": str(
            Path.home() / "Library" / "Mobile Documents" / "com~apple~CloudDocs" / "AgyBoardBackups"
        ),
        "backups": items,
    }


def _is_path_inside(candidate: Path, root: Path) -> bool:
    try:
        return candidate.resolve().is_relative_to(root.resolve())
    except Exception:
        return False


def restore_backup(store: KaneoStore, backup_path: str) -> dict[str, Any]:
    """Restore database state from a validated local SQLite backup or custom sync JSON snapshot."""
    raw = (backup_path or "").strip()
    if not raw:
        raise ValueError("backup_path is required.")
    target = Path(raw).expanduser().resolve()
    if not target.is_file():
        raise FileNotFoundError(f"Backup file not found: {target}")

    prefs = store.get_preferences()
    allowed_roots = [_backups_dir(store)]
    sync_dir_raw = str(prefs.get("backup_sync_dir") or "").strip()
    if sync_dir_raw:
        allowed_roots.append(Path(sync_dir_raw).expanduser())

    if not any(_is_path_inside(target, root) for root in allowed_roots):
        raise ValueError("仅允许从本地备份目录或已配置的同步备份目录中恢复快照。")

    # Always capture a pre-restore safety snapshot first
    safety = create_backup(store, reason="pre-restore")

    if target.suffix.lower() == ".db":
        src_conn: sqlite3.Connection | None = None
        dst_conn: sqlite3.Connection | None = None
        with store._lock:
            try:
                src_conn = sqlite3.connect(f"file:{target}?mode=ro", uri=True, timeout=10.0)
                tables = {
                    r[0]
                    for r in src_conn.execute(
                        "SELECT name FROM sqlite_master WHERE type = 'table'"
                    ).fetchall()
                }
                if not {"projects", "tasks"}.issubset(tables):
                    raise ValueError("所选 SQLite 文件不是有效的 Agy Board 备份数据库。")
                dst_conn = sqlite3.connect(str(store.db_path), timeout=15.0)
                src_conn.backup(dst_conn)
                dst_conn.commit()
            finally:
                if dst_conn is not None:
                    dst_conn.close()
                if src_conn is not None:
                    src_conn.close()
        store._init_db()
        projects = store.list_projects()
        tasks = store.list_tasks(project_id="__all__", include_archived=True)
        return {
            "restored": True,
            "format": "sqlite",
            "source": str(target),
            "safety_backup": safety["path"],
            "projects": len(projects),
            "tasks": len(tasks),
        }

    if target.suffix.lower() == ".json":
        content = target.read_text(encoding="utf-8")
        parsed = json.loads(content)
        if not isinstance(parsed, dict) or not isinstance(parsed.get("projects"), list):
            raise ValueError("所选 JSON 文件缺少 projects 备份结构。")
        with store._lock, store._connect() as conn:
            conn.execute("DELETE FROM tasks")
            conn.execute("DELETE FROM projects")
        res = store.import_data(content, fmt="json")
        return {
            "restored": True,
            "format": "json",
            "source": str(target),
            "safety_backup": safety["path"],
            "projects": res["imported_projects"],
            "tasks": res["imported_tasks"],
        }

    raise ValueError("仅支持恢复 .db 或 .json 格式的备份文件。")


def _strip_date_tokens(text: str) -> str:
    dm = DATE_RANGE_RE.search(text)
    if dm:
        text = (text[: dm.start()] + text[dm.end() :]).strip(" ()[]|·-")
    return re.sub(r"\s+", " ", text).strip().lower()


def _resolve_source_todo_ref(task: dict[str, Any], project: dict[str, Any]) -> dict[str, Any] | None:
    ref = task.get("source_todo")
    if isinstance(ref, dict) and ref.get("file"):
        return {
            "file": str(ref["file"]),
            "relative_file": str(ref.get("relative_file") or Path(str(ref["file"])).name),
            "line_no": int(ref.get("line_no") or 0),
        }

    # Fallback: resolve from linked_files + description "来源：`TODO.md:12`"
    wps = project.get("workspace_paths") or ([project["workspace_path"]] if project.get("workspace_path") else [])
    desc = str(task.get("description") or "")
    m = SOURCE_REF_RE.search(desc)
    rel_hint = m.group(1).strip() if m else ""
    line_hint = int(m.group(2)) if m else 0

    for raw in task.get("linked_files") or []:
        p = Path(str(raw)).expanduser()
        if p.suffix.lower() == ".md":
            rel = rel_hint or p.name
            for wp in wps:
                if _is_path_inside(p, Path(wp).expanduser()):
                    try:
                        rel = str(p.resolve().relative_to(Path(wp).expanduser().resolve()))
                    except Exception:
                        pass
                    break
            return {"file": str(p), "relative_file": rel, "line_no": line_hint}

    if rel_hint:
        for wp in wps:
            cand = Path(wp).expanduser() / rel_hint
            if cand.is_file() and cand.suffix.lower() == ".md":
                return {"file": str(cand), "relative_file": rel_hint, "line_no": line_hint}
    return None


def sync_task_to_source_markdown(store: KaneoStore, task_id_or_key: str) -> dict[str, Any]:
    """Explicit on-demand write-back of a task's completion checkbox to its bound Markdown TODO file."""
    task = store.get_task(task_id_or_key)
    if not task:
        raise ValueError(f"Task not found: {task_id_or_key}")
    proj = store.get_project(task["project_id"])
    if not proj:
        raise ValueError(f"Project not found: {task['project_id']}")

    ref = _resolve_source_todo_ref(task, proj)
    if not ref:
        raise ValueError("该任务未关联工作区 Markdown 待办源文件，无法执行回写。")

    target = Path(ref["file"]).expanduser().resolve()
    if target.suffix.lower() != ".md":
        raise ValueError("仅允许回写 .md 格式的 Markdown 文件。")
    if not target.is_file():
        raise FileNotFoundError(f"源 Markdown 文件不存在：{target}")

    wps = proj.get("workspace_paths") or ([proj["workspace_path"]] if proj.get("workspace_path") else [])
    if not wps or not any(_is_path_inside(target, Path(wp).expanduser()) for wp in wps):
        raise ValueError("安全校验未通过：目标文件不在当前项目绑定的工作区目录内，已拒绝写入。")

    raw_bytes = target.read_bytes()
    text = raw_bytes.decode("utf-8")
    newline = "\r\n" if "\r\n" in text else "\n"
    trailing_nl = text.endswith("\n")
    lines = text.splitlines()

    norm_title = _strip_date_tokens(task["title"])
    line_hint = int(ref.get("line_no") or 0)

    matched_idx: int | None = None
    # 1) Exact line hint first
    if 1 <= line_hint <= len(lines):
        m = MD_CHECKBOX_LINE_RE.match(lines[line_hint - 1])
        if m:
            body_norm = _strip_date_tokens(m.group(4))
            if body_norm == norm_title or norm_title in body_norm or body_norm in norm_title:
                matched_idx = line_hint - 1

    # 2) Nearby ±20 lines fuzzy match, then full file match
    if matched_idx is None:
        search_order: list[int] = []
        if 1 <= line_hint <= len(lines):
            lo = max(0, line_hint - 21)
            hi = min(len(lines), line_hint + 20)
            search_order.extend(range(lo, hi))
        seen_idx = set(search_order)
        search_order.extend(i for i in range(len(lines)) if i not in seen_idx)

        for idx in search_order:
            m = MD_CHECKBOX_LINE_RE.match(lines[idx])
            if not m:
                continue
            body_norm = _strip_date_tokens(m.group(4))
            if body_norm == norm_title:
                matched_idx = idx
                break

    if matched_idx is None:
        raise ValueError(
            f"未在 `{ref['relative_file']}` 中找到与「{task['title']}」匹配的 `- [ ]` / `- [x]` 行，请确认源文件是否已重命名或删除。"
        )

    old_line = lines[matched_idx]
    m = MD_CHECKBOX_LINE_RE.match(old_line)
    assert m is not None
    current_done = m.group(2).lower() == "x"
    want_done = task["status"] == "done"
    new_mark = "x" if want_done else " "
    new_line = f"{m.group(1)}{new_mark}{m.group(3)}{m.group(4)}"

    updated_ref = {
        "file": str(target),
        "relative_file": ref["relative_file"],
        "line_no": matched_idx + 1,
        "last_synced_at": _now_iso(),
    }

    if current_done == want_done:
        store.update_task(task["id"], {"source_todo": updated_ref})
        return {
            "updated": False,
            "already_synced": True,
            "task_key": task["task_key"],
            "file": str(target),
            "relative_file": ref["relative_file"],
            "line_no": matched_idx + 1,
            "previous_line": old_line,
            "new_line": old_line,
        }

    lines[matched_idx] = new_line
    new_text = newline.join(lines) + (newline if trailing_nl else "")
    _atomic_write_text(target, new_text)
    store.update_task(task["id"], {"source_todo": updated_ref})

    return {
        "updated": True,
        "already_synced": False,
        "task_key": task["task_key"],
        "file": str(target),
        "relative_file": ref["relative_file"],
        "line_no": matched_idx + 1,
        "previous_line": old_line,
        "new_line": new_line,
    }
