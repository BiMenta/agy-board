"""Daily focus workflow, recurring scheduling, focus timer, and AI Morning Brief engine."""

from __future__ import annotations

import calendar
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import re
from typing import TYPE_CHECKING, Any

from server.agy_sync import _scan_git_info

if TYPE_CHECKING:
    from server.store import KaneoStore


RECURRENCE_AFTER_RE = re.compile(r"^after:(\d{1,3})d$")

PRIORITY_RANK = {
    "urgent": 0,
    "high": 1,
    "medium": 2,
    "low": 3,
    "none": 4,
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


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


def classify_today_task(task: dict[str, Any], today_iso: str) -> str:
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


def is_task_for_today_or_overdue(task: dict[str, Any], today_iso: str) -> bool:
    return classify_today_task(task, today_iso) in ("overdue", "today")


def commit_running_timer(
    store: KaneoStore,
    *,
    now_dt: datetime | None = None,
) -> tuple[dict[str, Any] | None, int]:
    """Stop any running focus timer and persist elapsed seconds to the task and daily log."""
    now_utc = now_dt or datetime.now(timezone.utc).replace(microsecond=0)
    prefs = store.get_preferences()
    timer = prefs.get("active_timer")
    if not isinstance(timer, dict):
        return (None, 0)
    if timer.get("mode") == "break" or not timer.get("task_id"):
        store.set_preferences({"active_timer": None})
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
        cutoff = (date.today() - timedelta(days=30)).isoformat()
        daily = {k: int(v) for k, v in daily.items() if isinstance(k, str) and k >= cutoff}

    updated_task: dict[str, Any] | None = None
    now_iso = now_utc.isoformat()
    with store._lock, store._connect() as conn:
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
                updated_task = store._row_to_task(row2, dict(prow) if prow else None)

    store.set_preferences({"active_timer": None, "focus_daily": daily})
    return (updated_task, elapsed)


def toggle_focus_timer(
    store: KaneoStore,
    action: str,
    task_id: str | None = None,
    *,
    mode: str | None = None,
    pomodoro_minutes: int | None = None,
) -> dict[str, Any]:
    act = (action or "").strip().lower()
    if act not in {"start", "stop"}:
        raise ValueError("Timer action must be 'start' or 'stop'.")

    with store._lock:
        if act == "stop":
            stopped_task, elapsed = commit_running_timer(store)
            return {
                "action": "stop",
                "elapsed_seconds": elapsed,
                "task": stopped_task,
                "active_timer": None,
            }

        timer_mode = mode if mode in {"pomodoro", "stopwatch", "break"} else "pomodoro"
        if timer_mode == "break":
            prev_task, prev_elapsed = commit_running_timer(store)
            prefs = store.get_preferences()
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
            store.set_preferences({"active_timer": active_timer, "break_minutes": brk_min})
            return {
                "action": "start",
                "task": None,
                "previous_task": prev_task,
                "previous_elapsed_seconds": prev_elapsed,
                "active_timer": active_timer,
            }

        if not task_id:
            raise ValueError("task_id is required to start timer.")
        target = store.get_task(task_id)
        if not target:
            raise ValueError(f"Task not found: {task_id}")

        prev_task, prev_elapsed = commit_running_timer(store)

        prefs = store.get_preferences()
        pomo_min = (
            max(5, min(int(pomodoro_minutes), 120))
            if pomodoro_minutes is not None
            else int(prefs.get("pomodoro_minutes") or 25)
        )
        today_iso = date.today().isoformat()

        patch: dict[str, Any] = {}
        if target["status"] in ("todo", "backlog"):
            patch["status"] = "in_progress"
        if not is_task_for_today_or_overdue(target, today_iso):
            patch["planned_today"] = today_iso
        if patch:
            target = store.update_task(target["id"], patch)

        active_timer = {
            "task_id": target["id"],
            "task_key": target["task_key"],
            "started_at": _now_iso(),
            "mode": timer_mode,
            "pomodoro_minutes": pomo_min,
        }
        store.set_preferences({"active_timer": active_timer, "pomodoro_minutes": pomo_min})
        return {
            "action": "start",
            "task": target,
            "previous_task": prev_task,
            "previous_elapsed_seconds": prev_elapsed,
            "active_timer": active_timer,
        }


def postpone_overdue_to_today(store: KaneoStore, project_id: str | None = None) -> dict[str, Any]:
    from server.store import ALL_PROJECTS_ID

    today_iso = date.today().isoformat()
    tasks = store.list_tasks(project_id=project_id or ALL_PROJECTS_ID)
    overdue = [t for t in tasks if classify_today_task(t, today_iso) == "overdue"]
    moved: list[dict[str, Any]] = []
    for t in overdue:
        s_date = t["start_date"]
        if s_date and s_date > today_iso:
            s_date = today_iso
        updated = store.update_task(
            t["id"],
            {"start_date": s_date, "due_date": today_iso, "planned_today": today_iso},
        )
        moved.append(updated)
    return {"moved": len(moved), "today": today_iso, "tasks": moved}


def finish_day(
    store: KaneoStore,
    action: str = "postpone_tomorrow",
    *,
    task_ids: list[str] | None = None,
    project_id: str | None = None,
) -> dict[str, Any]:
    from server.store import ALL_PROJECTS_ID

    act = (action or "postpone_tomorrow").strip().lower()
    if act not in {"postpone_tomorrow", "move_to_backlog"}:
        raise ValueError("finish_day action must be 'postpone_tomorrow' or 'move_to_backlog'.")

    today = date.today()
    today_iso = today.isoformat()
    tomorrow_iso = (today + timedelta(days=1)).isoformat()

    commit_running_timer(store)

    scope_pid = project_id or ALL_PROJECTS_ID
    all_scoped = store.list_tasks(project_id=scope_pid)
    done_today_count = sum(1 for t in all_scoped if classify_today_task(t, today_iso) == "done_today")

    if task_ids is not None:
        id_set = {str(x).strip() for x in task_ids if str(x).strip()}
        upper_set = {x.upper() for x in id_set}
        targets = [
            t
            for t in all_scoped
            if (t["id"] in id_set or t["task_key"].upper() in upper_set) and t["status"] != "done"
        ]
    else:
        targets = [t for t in all_scoped if is_task_for_today_or_overdue(t, today_iso)]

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
            patch: dict[str, Any] = {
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
        moved.append(store.update_task(t["id"], patch))

    prefs = store.get_preferences()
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


def _score_morning_task(task: dict[str, Any], today_dt: date, today_iso: str) -> tuple[int, list[str]]:
    score = 0
    reasons: list[str] = []
    st = task.get("status") or "todo"
    pr = task.get("priority") or "medium"
    due = task.get("due_date")
    start = task.get("start_date")
    planned = task.get("planned_today")
    rec = task.get("recurrence") or ""

    if due:
        try:
            due_dt = date.fromisoformat(due)
            delta = (due_dt - today_dt).days
            if delta < 0:
                days_late = abs(delta)
                score += 55 + min(days_late * 4, 24)
                reasons.append(f"已逾期 {days_late} 天")
            elif delta == 0:
                score += 48
                reasons.append("今日截止")
            elif delta == 1:
                score += 30
                reasons.append("明天截止")
            elif delta <= 3:
                score += 20
                reasons.append(f"{delta} 天内截止")
        except ValueError:
            pass

    if st == "in_progress":
        score += 36
        reasons.append("正在进行中")
    elif st == "in_review":
        score += 32
        reasons.append("待评审收口")

    if planned == today_iso:
        score += 24
        reasons.append("已排入今日")
    elif planned and planned > today_iso:
        score -= 22

    if start and due and start <= today_iso <= due and due != today_iso:
        score += 14
        if not any("截止" in r or "逾期" in r for r in reasons):
            reasons.append("处于排期窗口内")

    if pr == "urgent":
        score += 34
        reasons.append("紧急优先级")
    elif pr == "high":
        score += 20
        reasons.append("高优先级")
    elif pr == "medium":
        score += 8
    elif pr == "low":
        score += 2

    if rec and (not due or due <= (today_dt + timedelta(days=1)).isoformat()):
        score += 10
        reasons.append("周期例行")

    if st == "backlog" and (not due or due > today_iso):
        score -= 18

    if not reasons:
        reasons.append("待推进事项")
    return (score, reasons[:3])


def _collect_dirty_repos(projects: list[dict[str, Any]], max_projects: int = 12) -> list[dict[str, Any]]:
    dirty: list[dict[str, Any]] = []
    seen_paths: set[str] = set()
    for proj in projects[:max_projects]:
        if proj.get("archived"):
            continue
        wps = proj.get("workspace_paths") or ([proj["workspace_path"]] if proj.get("workspace_path") else [])
        for raw_wp in wps:
            if not raw_wp or raw_wp in seen_paths:
                continue
            seen_paths.add(raw_wp)
            folder = Path(raw_wp).expanduser()
            if not folder.is_dir():
                continue
            info = _scan_git_info(folder)
            if not info or int(info.get("dirty_count") or 0) <= 0:
                continue
            latest = info["recent_commits"][0] if info.get("recent_commits") else None
            dirty.append(
                {
                    "project_id": proj["id"],
                    "project_name": proj["name"],
                    "project_key": proj["key"],
                    "project_color": proj["color"],
                    "repo_path": info["repo_path"],
                    "branch": info.get("branch") or "HEAD",
                    "dirty_count": int(info["dirty_count"]),
                    "latest_commit": latest["subject"] if latest else "",
                }
            )
    dirty.sort(key=lambda r: r["dirty_count"], reverse=True)
    return dirty


def build_morning_brief(
    store: KaneoStore,
    *,
    project_id: str | None = None,
    workspace_path: str | None = None,
    top_n: int = 3,
) -> dict[str, Any]:
    """Generate a deterministic local Morning Brief with Top-N focus recommendations and Git context."""
    from server.store import ALL_PROJECTS_ID, PRIORITY_LABELS_ZH

    today_dt = date.today()
    today_iso = today_dt.isoformat()
    soon_iso = (today_dt + timedelta(days=3)).isoformat()
    n_rec = max(1, min(int(top_n or 3), 8))

    projects = store.list_projects(workspace_path=workspace_path)
    scope_pid = ALL_PROJECTS_ID
    scope_name = "全部活跃项目"
    scoped_projects = [p for p in projects if not p.get("archived")]

    if project_id and project_id != ALL_PROJECTS_ID:
        matched = store.get_project(project_id)
        if matched:
            scope_pid = matched["id"]
            scope_name = matched["name"]
            scoped_projects = [matched]
    elif workspace_path:
        matched = store.find_project_for_workspace(workspace_path)
        if matched:
            scope_pid = matched["id"]
            scope_name = matched["name"]
            scoped_projects = [matched]

    scoped_tasks = store.list_tasks(project_id=scope_pid, include_archived=(scope_pid != ALL_PROJECTS_ID))
    prefs = store.get_preferences()
    cap_min = max(30, int(prefs.get("daily_capacity_minutes") or 360))

    overdue_cnt = 0
    today_active_cnt = 0
    done_today_cnt = 0
    upcoming_cnt = 0

    scored_items: list[dict[str, Any]] = []
    for t in scoped_tasks:
        bucket = classify_today_task(t, today_iso)
        if bucket == "done_today":
            done_today_cnt += 1
            continue
        if t["status"] == "done":
            continue
        if bucket == "overdue":
            overdue_cnt += 1
        elif bucket == "today":
            today_active_cnt += 1
        due = t.get("due_date")
        if due and today_iso < due <= soon_iso:
            upcoming_cnt += 1

        score, reasons = _score_morning_task(t, today_dt, today_iso)
        scored_items.append(
            {
                "id": t["id"],
                "task_key": t["task_key"],
                "title": t["title"],
                "status": t["status"],
                "priority": t["priority"],
                "project_id": t["project_id"],
                "project_name": t.get("project_name", ""),
                "project_key": t.get("project_key", ""),
                "project_color": t.get("project_color", "#18181b"),
                "due_date": t["due_date"],
                "start_date": t["start_date"],
                "planned_today": t.get("planned_today"),
                "estimate_minutes": int(t.get("estimate_minutes") or 0),
                "bucket": bucket,
                "score": score,
                "reasons": reasons,
                "already_in_today": bucket in ("today", "overdue") or t.get("planned_today") == today_iso,
            }
        )

    scored_items.sort(
        key=lambda x: (
            -x["score"],
            PRIORITY_RANK.get(x["priority"], 4),
            x["due_date"] or "9999-12-31",
            x["task_key"],
        )
    )

    recommended = scored_items[:n_rec]
    candidates = scored_items[n_rec : n_rec + 8]
    rec_minutes = sum(item["estimate_minutes"] if item["estimate_minutes"] > 0 else 30 for item in recommended)
    explicit_rec_minutes = sum(item["estimate_minutes"] for item in recommended)
    dirty_repos = _collect_dirty_repos(scoped_projects)

    # Compose ready-to-send Agent prompt for optional deep planning
    prompt_lines = [
        f"请帮我做今天（{today_iso}）的晨间专注规划（范围：{scope_name}，日容量上限 {cap_min} 分钟）。",
        f"当前概况：已逾期 {overdue_cnt} 项、今日待推进 {today_active_cnt} 项、72h 内到期 {upcoming_cnt} 项、今日已完成 {done_today_cnt} 项。",
    ]
    if recommended:
        prompt_lines.append("\n系统初筛的 Top 推荐事项：")
        for idx, item in enumerate(recommended, start=1):
            due_part = f" | 截止 {item['due_date']}" if item["due_date"] else ""
            est_part = f" | 预估 {item['estimate_minutes']}m" if item["estimate_minutes"] else ""
            pr_zh = PRIORITY_LABELS_ZH.get(item["priority"], item["priority"])
            prompt_lines.append(
                f"{idx}. [{item['task_key']}] {item['title']}（{item['project_name']} · {pr_zh}{due_part}{est_part}）— 理由：{'、'.join(item['reasons'])}"
            )
    if dirty_repos:
        prompt_lines.append("\n检测到以下本地代码仓有未提交改动：")
        for repo in dirty_repos[:5]:
            prompt_lines.append(
                f"- {repo['project_name']} ({repo['branch']})：{repo['dirty_count']} 个未提交文件（{repo['repo_path']}）"
            )
    prompt_lines.append(
        "\n请帮我：1) 评估上述任务的执行先后顺序和阻塞依赖；2) 给出 3 个明确的时间块安排；3) 询问我是否立即从第 1 项开工。"
    )

    return {
        "today": today_iso,
        "scope_id": scope_pid,
        "scope_name": scope_name,
        "summary": {
            "overdue": overdue_cnt,
            "today_active": today_active_cnt,
            "upcoming_72h": upcoming_cnt,
            "done_today": done_today_cnt,
            "total_open": len(scored_items),
            "dirty_repo_count": len(dirty_repos),
            "daily_capacity_minutes": cap_min,
            "recommended_minutes": rec_minutes,
            "explicit_recommended_minutes": explicit_rec_minutes,
        },
        "recommended": recommended,
        "candidates": candidates,
        "dirty_repos": dirty_repos,
        "agent_prompt": "\n".join(prompt_lines),
    }


def apply_morning_plan(
    store: KaneoStore,
    task_ids: list[str],
    *,
    project_id: str | None = None,
) -> dict[str, Any]:
    """Adopt selected Morning Brief tasks into Today's active plan."""
    today_iso = date.today().isoformat()
    updated: list[dict[str, Any]] = []
    seen: set[str] = set()

    for raw_id in task_ids:
        needle = str(raw_id or "").strip()
        if not needle:
            continue
        task = store.get_task(needle)
        if not task or task["id"] in seen or task["status"] == "done":
            continue
        seen.add(task["id"])
        patch: dict[str, Any] = {"planned_today": today_iso}
        if task["status"] == "backlog":
            patch["status"] = "todo"
        if task["due_date"] and task["due_date"] < today_iso:
            patch["due_date"] = today_iso
            if task["start_date"] and task["start_date"] > today_iso:
                patch["start_date"] = today_iso
        updated.append(store.update_task(task["id"], patch))

    return {
        "applied": len(updated),
        "today": today_iso,
        "project_id": project_id or "",
        "tasks": updated,
    }
