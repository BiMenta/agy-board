"""Read-only native Antigravity Swarm discovery and state parser."""

from __future__ import annotations

from datetime import datetime
import json
import os
from pathlib import Path
import re
import sqlite3
from typing import Any

from server.agy_sync import DEFAULT_AGY_DATA_DIR, decode_file_uri

ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
ROLE_NAME_RE = re.compile(r"^(narrator|monitor)(-\d+)?$", re.IGNORECASE)

VALID_WS_STATES = {"queued", "active", "blocked", "review", "done", "failed"}
VALID_ATTN_KINDS = {"decision", "failure", "review", "stuck", "quota", "error", "fyi"}
VALID_SEVERITIES = {"high", "med", "low"}

MAX_VIEW_BYTES = 64 * 1024
MAX_BOARD_BYTES = 256 * 1024


def _agy_data_dir(override: Path | str | None = None) -> Path:
    if override is not None:
        return Path(override).expanduser()
    env = os.environ.get("AGY_APP_DATA_DIR", "").strip()
    return Path(env).expanduser() if env else DEFAULT_AGY_DATA_DIR


def _safe_read_json(path: Path, max_bytes: int = MAX_VIEW_BYTES) -> dict[str, Any] | None:
    try:
        if not path.is_file():
            return None
        if path.stat().st_size > max_bytes:
            return None
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _parse_local_date(ts: str) -> str:
    raw = (ts or "").strip()
    if not raw:
        return ""
    try:
        iso = raw.replace(" ", "T")
        if iso.endswith("Z"):
            iso = iso[:-1] + "+00:00"
        return datetime.fromisoformat(iso).astimezone().date().isoformat()
    except Exception:
        return raw[:10] if len(raw) >= 10 else ""


def _read_board_tail(board_path: Path, max_posts: int = 12) -> dict[str, Any]:
    result: dict[str, Any] = {"head_seq": 0, "post_count": 0, "last_post_at": "", "recent_posts": []}
    if not board_path.is_file():
        return result
    try:
        size = board_path.stat().st_size
        with board_path.open("rb") as fh:
            if size > MAX_BOARD_BYTES:
                fh.seek(size - MAX_BOARD_BYTES)
                fh.readline()  # drop partial line
            raw = fh.read().decode("utf-8", errors="ignore")
    except OSError:
        return result

    posts: list[dict[str, Any]] = []
    head_seq = 0
    last_time = ""
    for line in raw.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            item = json.loads(line)
        except ValueError:
            continue
        if not isinstance(item, dict):
            continue
        seq = int(item.get("seq") or 0)
        if seq > head_seq:
            head_seq = seq
        ts = str(item.get("time") or "")
        if ts:
            last_time = ts
        posts.append(
            {
                "seq": seq,
                "agent": str(item.get("agent") or "unknown")[:48],
                "text": str(item.get("text") or "").strip()[:500],
                "time": ts,
            }
        )

    result["head_seq"] = head_seq
    result["post_count"] = max(head_seq, len(posts))
    result["last_post_at"] = last_time
    result["recent_posts"] = posts[-max_posts:]
    return result


def _load_conv_lookup(agy_dir: Path) -> dict[str, dict[str, Any]]:
    db_path = agy_dir / "conversation_summaries.db"
    if not db_path.is_file():
        return {}
    conn: sqlite3.Connection | None = None
    out: dict[str, dict[str, Any]] = {}
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2.0)
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            """
            SELECT conversation_id, title, last_modified_time, workspace_uris, status, project_id
            FROM conversation_summaries
            """
        ).fetchall()
        for r in rows:
            cid = str(r["conversation_id"] or "")
            if not cid:
                continue
            try:
                uris = json.loads(r["workspace_uris"] or "[]")
            except ValueError:
                uris = []
            paths = [decode_file_uri(u) for u in uris if isinstance(u, str) and decode_file_uri(u)]
            out[cid] = {
                "title": str(r["title"] or ""),
                "last_modified_time": str(r["last_modified_time"] or ""),
                "status": str(r["status"] or ""),
                "project_id": str(r["project_id"] or ""),
                "workspace_paths": paths,
            }
    except Exception:
        return {}
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
    return out


def _sanitize_view(raw: dict[str, Any] | None) -> dict[str, Any] | None:
    if not raw or not isinstance(raw, dict):
        return None
    phase_raw = raw.get("phase")
    phase = None
    if isinstance(phase_raw, dict) and phase_raw.get("label"):
        phase = {
            "label": str(phase_raw.get("label"))[:80],
            "index": int(phase_raw.get("index") or 0),
            "total": int(phase_raw.get("total") or 0),
        }

    workstreams: list[dict[str, Any]] = []
    for item in raw.get("workstreams") or []:
        if not isinstance(item, dict):
            continue
        wid = str(item.get("id") or "").strip()[:48]
        title = str(item.get("title") or "").strip()[:180]
        if not title:
            continue
        if not wid:
            wid = re.sub(r"[^a-z0-9_-]", "-", title.lower())[:32] or f"ws-{len(workstreams)+1}"
        state = str(item.get("state") or "queued").strip().lower()
        if state not in VALID_WS_STATES:
            state = "queued"
        owners = [str(o).strip()[:40] for o in (item.get("owners") or []) if str(o).strip()][:8]
        workstreams.append(
            {
                "id": wid,
                "title": title,
                "owners": owners,
                "state": state,
                "note": str(item.get("note") or "").strip()[:400],
            }
        )

    attention: list[dict[str, Any]] = []
    for item in raw.get("attention") or []:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()[:160]
        if not title:
            continue
        kind = str(item.get("kind") or "fyi").strip().lower()
        if kind not in VALID_ATTN_KINDS:
            kind = "fyi"
        sev = str(item.get("severity") or "med").strip().lower()
        if sev not in VALID_SEVERITIES:
            sev = "med"
        attention.append(
            {
                "id": str(item.get("id") or f"attn-{len(attention)+1}")[:48],
                "kind": kind,
                "severity": sev,
                "title": title,
                "why": str(item.get("why") or "").strip()[:300],
            }
        )

    milestones = [
        {"id": str(m.get("id") or f"ms-{i+1}")[:48], "text": str(m.get("text") or "").strip()[:200]}
        for i, m in enumerate(raw.get("milestones") or [])
        if isinstance(m, dict) and str(m.get("text") or "").strip()
    ][:12]

    risks = [
        {"id": str(r.get("id") or f"risk-{i+1}")[:48], "text": str(r.get("text") or "").strip()[:200]}
        for i, r in enumerate(raw.get("risks") or [])
        if isinstance(r, dict) and str(r.get("text") or "").strip()
    ][:12]

    return {
        "headline": str(raw.get("headline") or "").strip()[:240],
        "as_of_seq": int(raw.get("as_of_seq") or 0),
        "updated_at": str(raw.get("updated_at") or ""),
        "phase": phase,
        "workstreams": workstreams[:40],
        "attention": attention[:12],
        "milestones": milestones,
        "risks": risks,
    }


def _infer_member_state(
    member: dict[str, Any],
    conv_info: dict[str, Any] | None,
) -> str:
    if member.get("killed"):
        return "killed"
    if conv_info and conv_info.get("status") == "CASCADE_RUN_STATUS_RUNNING":
        return "working"
    if member.get("wait_since"):
        return "waiting"
    if conv_info and conv_info.get("status") == "CASCADE_RUN_STATUS_IDLE":
        return "waiting"
    return "waiting"


def discover_swarms(
    agy_data_dir: Path | str | None = None,
    *,
    max_swarms: int = 40,
) -> list[dict[str, Any]]:
    """Scan <appData>/brain/<conv>/.system_generated/swarm/ for native Antigravity Swarms."""
    agy_dir = _agy_data_dir(agy_data_dir)
    brain_dir = agy_dir / "brain"
    if not brain_dir.is_dir():
        return []

    conv_lookup = _load_conv_lookup(agy_dir)
    swarms: list[dict[str, Any]] = []

    try:
        conv_dirs = list(brain_dir.iterdir())
    except OSError:
        return []

    for conv_dir in conv_dirs:
        if not conv_dir.is_dir():
            continue
        coord_conv_id = conv_dir.name
        if not ID_RE.match(coord_conv_id):
            continue
        swarm_dir = conv_dir / ".system_generated" / "swarm"
        members_file = swarm_dir / "members.json"
        if not members_file.is_file():
            continue

        roster_raw = _safe_read_json(members_file, max_bytes=256 * 1024)
        if not roster_raw:
            continue

        board_info = _read_board_tail(swarm_dir / "board.jsonl")
        head_seq = board_info["head_seq"]

        raw_members = roster_raw.get("members") or {}
        members_list: list[dict[str, Any]] = []
        narrator_conv_id = ""

        if isinstance(raw_members, dict):
            for name, m in raw_members.items():
                if not isinstance(m, dict):
                    continue
                role = str(m.get("role") or "").strip().lower()
                if not role:
                    if name == "coordinator":
                        role = "coordinator"
                    elif ROLE_NAME_RE.match(name):
                        role = name.split("-", 1)[0].lower()
                    else:
                        role = "worker"
                mcid = str(m.get("conversation_id") or "").strip()
                m_conv = conv_lookup.get(mcid)
                state = _infer_member_state(m, m_conv)
                last_read = int(m.get("last_read_seq") or 0)
                unread = max(0, head_seq - last_read) if state != "killed" else 0

                if role == "narrator" and mcid and ID_RE.match(mcid) and not m.get("killed"):
                    narrator_conv_id = mcid

                members_list.append(
                    {
                        "name": str(name)[:48],
                        "conversation_id": mcid,
                        "model": str(m.get("model") or "")[:64],
                        "role": role,
                        "state": state,
                        "killed": bool(m.get("killed", False)),
                        "unread": unread,
                    }
                )

        # Read narrator view.json (swarm dir primary, narrator brain fallback)
        view_raw = _safe_read_json(swarm_dir / "view.json")
        if view_raw is None and narrator_conv_id:
            view_raw = _safe_read_json(brain_dir / narrator_conv_id / "swarm_view" / "view.json")
        view = _sanitize_view(view_raw)

        coord_conv = conv_lookup.get(coord_conv_id) or {}
        title = (
            str(roster_raw.get("title") or "").strip()
            or (view["headline"] if view and view["headline"] else "")
            or coord_conv.get("title")
            or f"Swarm {coord_conv_id[:8]}"
        )

        # Compute mtime / last updated timestamp
        try:
            mtime_iso = datetime.fromtimestamp(members_file.stat().st_mtime).astimezone().isoformat(timespec="seconds")
        except OSError:
            mtime_iso = ""
        updated_at = (
            (view["updated_at"] if view and view["updated_at"] else "")
            or board_info["last_post_at"]
            or coord_conv.get("last_modified_time")
            or mtime_iso
        )
        swarm_date = _parse_local_date(updated_at)

        task_workers = [m for m in members_list if m["role"] not in {"narrator", "monitor"}]
        working_cnt = sum(1 for m in task_workers if m["state"] == "working")
        alive_cnt = sum(1 for m in task_workers if not m["killed"])

        if working_cnt > 0:
            swarm_status = "active"
        elif view and view["workstreams"] and all(w["state"] == "done" for w in view["workstreams"]):
            swarm_status = "completed"
        elif alive_cnt == 0 and task_workers:
            swarm_status = "completed"
        else:
            swarm_status = "waiting"

        swarms.append(
            {
                "swarm_id": coord_conv_id,
                "title": title[:160],
                "agy_project_id": coord_conv.get("project_id", ""),
                "workspace_paths": coord_conv.get("workspace_paths") or [],
                "status": swarm_status,
                "date": swarm_date,
                "updated_at": updated_at,
                "members": members_list,
                "worker_count": sum(1 for m in members_list if m["role"] == "worker"),
                "working_count": working_cnt,
                "head_seq": head_seq,
                "post_count": board_info["post_count"],
                "recent_posts": board_info["recent_posts"],
                "view": view,
            }
        )

    swarms.sort(
        key=lambda s: (
            0 if s["status"] == "active" else (1 if s["status"] == "waiting" else 2),
        )
    )
    # Stable secondary sort by updated_at descending
    swarms.sort(key=lambda s: s.get("updated_at") or "", reverse=True)
    swarms.sort(key=lambda s: 0 if s["status"] == "active" else (1 if s["status"] == "waiting" else 2))
    return swarms[:max_swarms]
