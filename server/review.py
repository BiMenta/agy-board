"""Personal review analytics and Daily/Weekly Markdown report aggregation for Agy Board."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import subprocess
from typing import TYPE_CHECKING, Any

from server.agy_sync import load_agy_activity

if TYPE_CHECKING:
    from server.store import KaneoStore


WEEKDAY_ZH = ("周一", "周二", "周三", "周四", "周五", "周六", "周日")
VALID_RANGES = ("today", "7d", "30d")


def _fmt_duration(seconds: int) -> str:
    secs = max(0, int(seconds))
    mins = secs // 60
    if mins <= 0:
        return f"{secs}s" if secs > 0 else "0m"
    h, m = divmod(mins, 60)
    if h == 0:
        return f"{m}m"
    return f"{h}h" if m == 0 else f"{h}h {m}m"


def _collect_repo_commits(
    folder: Path,
    start_iso: str,
    end_iso: str,
    max_commits: int = 25,
) -> tuple[str, list[dict[str, str]]]:
    if not folder.is_dir() or not (folder / ".git").exists():
        return ("", [])
    branch = ""
    commits: list[dict[str, str]] = []
    try:
        br = subprocess.run(
            ["git", "-C", str(folder), "branch", "--show-current"],
            capture_output=True,
            text=True,
            timeout=2,
        )
        if br.returncode == 0:
            branch = br.stdout.strip()
        lg = subprocess.run(
            [
                "git",
                "-C",
                str(folder),
                "log",
                f"--since={start_iso} 00:00:00",
                f"--until={end_iso} 23:59:59",
                f"-n{max_commits}",
                "--format=%h\x1f%cs\x1f%an\x1f%s",
            ],
            capture_output=True,
            text=True,
            timeout=2,
        )
        if lg.returncode == 0:
            for ln in lg.stdout.splitlines():
                parts = ln.split("\x1f", 3)
                if len(parts) == 4:
                    commits.append(
                        {
                            "hash": parts[0].strip(),
                            "date": parts[1].strip(),
                            "author": parts[2].strip()[:60],
                            "subject": parts[3].strip()[:180],
                        }
                    )
    except Exception:
        return (branch, [])
    return (branch, commits)


def _live_timer_elapsed_seconds(active_timer: Any) -> int:
    if not isinstance(active_timer, dict):
        return 0
    if active_timer.get("mode") == "break" or not active_timer.get("task_id"):
        return 0
    raw = str(active_timer.get("started_at") or "")
    if not raw:
        return 0
    try:
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        now = datetime.now(timezone.utc)
        return max(0, min(int((now - dt).total_seconds()), 12 * 3600))
    except ValueError:
        return 0


def build_review_data(
    store: KaneoStore,
    *,
    range_key: str = "7d",
    project_id: str | None = None,
    workspace_path: str | None = None,
    include_git: bool = True,
    include_sessions: bool = True,
    include_in_progress: bool = True,
) -> dict[str, Any]:
    from server.store import ALL_PROJECTS_ID, STATUS_LABELS_ZH

    rkey = (range_key or "7d").strip().lower()
    if rkey not in VALID_RANGES:
        raise ValueError(f"Invalid range {range_key!r}. Expected one of {VALID_RANGES}.")

    today_dt = date.today()
    today_iso = today_dt.isoformat()
    if rkey == "today":
        start_dt = today_dt
        chart_days = 7
        range_label = "今日日报"
    elif rkey == "30d":
        start_dt = today_dt - timedelta(days=29)
        chart_days = 30
        range_label = "近 30 天复盘"
    else:
        start_dt = today_dt - timedelta(days=6)
        chart_days = 7
        range_label = "近 7 天周报"

    start_iso = start_dt.isoformat()
    end_iso = today_iso

    all_projects = store.list_projects(workspace_path=workspace_path)
    resolved_pid: str | None = None
    if project_id and project_id != ALL_PROJECTS_ID:
        resolved = store.resolve_project_id(project_id=project_id, workspace_path=workspace_path)
        if resolved and resolved != ALL_PROJECTS_ID:
            resolved_pid = resolved
    elif not project_id and workspace_path:
        matched = store.find_project_for_workspace(workspace_path)
        if matched:
            resolved_pid = matched["id"]

    scoped_projects = (
        [p for p in all_projects if p["id"] == resolved_pid]
        if resolved_pid
        else [p for p in all_projects if not p.get("archived")]
    )
    scope_name = scoped_projects[0]["name"] if resolved_pid and scoped_projects else "全部项目"
    tasks = store.list_tasks(project_id=resolved_pid or ALL_PROJECTS_ID)

    def _done_day(t: dict[str, Any]) -> str:
        comp = str(t.get("completed_at") or "")
        if len(comp) >= 10:
            return comp[:10]
        upd = str(t.get("updated_at") or "")
        return upd[:10] if len(upd) >= 10 else ""

    completed_in_period: list[dict[str, Any]] = []
    completed_by_day: dict[str, int] = {}
    created_in_period = 0
    unfinished_due_in_period = 0
    overdue_count = 0
    active_count = 0
    in_progress_tasks: list[dict[str, Any]] = []
    near_horizon = (today_dt + timedelta(days=3)).isoformat()

    for t in tasks:
        created_day = str(t.get("created_at") or "")[:10]
        if start_iso <= created_day <= end_iso:
            created_in_period += 1

        st = t["status"]
        due = t.get("due_date")
        planned = t.get("planned_today")

        if st == "done":
            dday = _done_day(t)
            if dday:
                completed_by_day[dday] = completed_by_day.get(dday, 0) + 1
            if start_iso <= dday <= end_iso:
                completed_in_period.append(t)
            continue

        if st != "backlog":
            active_count += 1
        if st != "backlog" and due and due < today_iso:
            overdue_count += 1

        if (due and start_iso <= due <= end_iso) or (planned and start_iso <= planned <= end_iso) or st in ("in_progress", "in_review"):
            unfinished_due_in_period += 1

        if (
            st in ("in_progress", "in_review")
            or (due and due <= near_horizon)
            or (planned and planned <= near_horizon)
        ):
            in_progress_tasks.append(t)

    completed_in_period.sort(key=lambda x: str(x.get("completed_at") or x.get("updated_at") or ""), reverse=True)
    in_progress_tasks.sort(
        key=lambda x: (
            0 if x["status"] == "in_progress" else (1 if x["status"] == "in_review" else 2),
            x.get("due_date") or "9999-99-99",
        )
    )

    prefs = store.get_preferences()
    daily_focus_map = prefs.get("focus_daily") if isinstance(prefs.get("focus_daily"), dict) else {}
    active_timer = prefs.get("active_timer")
    live_sec = _live_timer_elapsed_seconds(active_timer)

    # Focus seconds across period
    if resolved_pid:
        # Project-scoped: aggregate spent_seconds from tasks completed or active/updated in this period
        period_focus_sec = sum(
            int(t.get("spent_seconds") or 0)
            for t in tasks
            if t in completed_in_period
            or (str(t.get("updated_at") or "")[:10] >= start_iso and int(t.get("spent_seconds") or 0) > 0)
        )
        if live_sec and isinstance(active_timer, dict):
            running_t = next((t for t in tasks if t["id"] == active_timer.get("task_id")), None)
            if running_t:
                period_focus_sec += live_sec
    else:
        period_focus_sec = 0
        cur = start_dt
        while cur <= today_dt:
            iso = cur.isoformat()
            period_focus_sec += int((daily_focus_map or {}).get(iso) or 0)
            cur += timedelta(days=1)
        period_focus_sec += live_sec

    # Build daily chart series (trailing chart_days ending today)
    chart_start = today_dt - timedelta(days=chart_days - 1)
    daily_series: list[dict[str, Any]] = []
    for i in range(chart_days):
        dt = chart_start + timedelta(days=i)
        iso = dt.isoformat()
        fsec = int((daily_focus_map or {}).get(iso) or 0)
        if iso == today_iso:
            fsec += live_sec
        daily_series.append(
            {
                "date": iso,
                "label": f"{dt.month}/{dt.day}",
                "weekday": WEEKDAY_ZH[dt.weekday()],
                "focus_seconds": fsec,
                "completed_count": int(completed_by_day.get(iso, 0)),
                "is_today": iso == today_iso,
            }
        )

    # Compute streak days (consecutive active days ending today or yesterday)
    streak_days = 0
    for offset in range(0, 60):
        iso = (today_dt - timedelta(days=offset)).isoformat()
        has_activity = (
            int((daily_focus_map or {}).get(iso) or 0) > 0
            or int(completed_by_day.get(iso, 0)) > 0
            or (offset == 0 and live_sec > 0)
        )
        if has_activity:
            streak_days += 1
        elif offset == 0:
            # Allow streak to stay alive if today hasn't logged activity yet
            continue
        else:
            break

    # Project breakdown
    breakdown_map: dict[str, dict[str, Any]] = {}
    for p in scoped_projects:
        breakdown_map[p["id"]] = {
            "project_id": p["id"],
            "project_name": p["name"],
            "project_key": p["key"],
            "project_color": p.get("color") or "#18181b",
            "completed_count": 0,
            "active_count": 0,
            "focus_seconds": 0,
            "estimate_minutes": 0,
        }
    for t in completed_in_period:
        b = breakdown_map.get(t["project_id"])
        if b is None:
            b = breakdown_map.setdefault(
                t["project_id"],
                {
                    "project_id": t["project_id"],
                    "project_name": t.get("project_name") or t["project_id"],
                    "project_key": t.get("project_key") or "PRJ",
                    "project_color": t.get("project_color") or "#18181b",
                    "completed_count": 0,
                    "active_count": 0,
                    "focus_seconds": 0,
                    "estimate_minutes": 0,
                },
            )
        b["completed_count"] += 1
        b["focus_seconds"] += int(t.get("spent_seconds") or 0)
        b["estimate_minutes"] += int(t.get("estimate_minutes") or 0)

    for t in tasks:
        if t["status"] == "done":
            continue
        b = breakdown_map.get(t["project_id"])
        if b is None:
            continue
        if t["status"] != "backlog":
            b["active_count"] += 1
        if str(t.get("updated_at") or "")[:10] >= start_iso:
            b["focus_seconds"] += int(t.get("spent_seconds") or 0)
            b["estimate_minutes"] += int(t.get("estimate_minutes") or 0)

    project_breakdown = [
        b
        for b in breakdown_map.values()
        if b["completed_count"] > 0 or b["focus_seconds"] > 0 or b["active_count"] > 0
    ]
    total_weight = sum(
        (b["focus_seconds"] if b["focus_seconds"] > 0 else b["completed_count"] * 1800 + b["active_count"] * 600)
        for b in project_breakdown
    )
    for b in project_breakdown:
        w = b["focus_seconds"] if b["focus_seconds"] > 0 else b["completed_count"] * 1800 + b["active_count"] * 600
        b["share_pct"] = round((w / total_weight) * 100) if total_weight > 0 else 0
    project_breakdown.sort(
        key=lambda x: (x["focus_seconds"], x["completed_count"], x["active_count"]),
        reverse=True,
    )

    # Git commits across scoped projects
    git_commits: list[dict[str, str]] = []
    if include_git:
        seen_repos: set[str] = set()
        for p in scoped_projects:
            wps = p.get("workspace_paths") or ([p["workspace_path"]] if p.get("workspace_path") else [])
            for raw_wp in wps:
                if not raw_wp or raw_wp in seen_repos:
                    continue
                seen_repos.add(raw_wp)
                branch, repo_commits = _collect_repo_commits(Path(raw_wp).expanduser(), start_iso, end_iso)
                for c in repo_commits:
                    git_commits.append(
                        {
                            "project_id": p["id"],
                            "project_name": p["name"],
                            "project_key": p["key"],
                            "branch": branch,
                            **c,
                        }
                    )
        git_commits.sort(key=lambda c: c.get("date", ""), reverse=True)
        git_commits = git_commits[:40]

    # Antigravity conversations in window
    sessions: list[dict[str, Any]] = []
    if include_sessions and store.sync_agy:
        activity = load_agy_activity(store.agy_data_dir)
        by_agy = activity.get("by_project") or {}
        agy_to_proj = {p["agy_project_id"]: p for p in scoped_projects if p.get("agy_project_id")}
        for agy_id, proj_obj in agy_to_proj.items():
            bucket = by_agy.get(agy_id) or {}
            for conv in bucket.get("recent_conversations") or []:
                cdate = str(conv.get("date") or "")
                if start_iso <= cdate <= end_iso:
                    sessions.append(
                        {
                            "conversation_id": conv["conversation_id"],
                            "title": conv["title"],
                            "date": cdate,
                            "step_count": int(conv.get("step_count") or 0),
                            "status": conv.get("status", "idle"),
                            "project_name": proj_obj["name"],
                            "project_key": proj_obj["key"],
                        }
                    )
        sessions.sort(key=lambda s: (s.get("date", ""), s.get("step_count", 0)), reverse=True)
        sessions = sessions[:25]

    denom = len(completed_in_period) + unfinished_due_in_period
    completion_rate = round((len(completed_in_period) / denom) * 100) if denom > 0 else 0

    kpis = {
        "completed_count": len(completed_in_period),
        "created_count": created_in_period,
        "active_count": active_count,
        "overdue_count": overdue_count,
        "focus_seconds": period_focus_sec,
        "completion_rate": completion_rate,
        "streak_days": streak_days,
        "git_commit_count": len(git_commits),
        "session_count": len(sessions),
    }

    # Generate ready-to-copy Markdown Daily/Weekly Report
    title_str = (
        f"工作日报（{today_iso}）"
        if rkey == "today"
        else f"工作周报（{start_iso} ~ {end_iso}）"
        if rkey == "7d"
        else f"月度复盘报告（{start_iso} ~ {end_iso}）"
    )
    if resolved_pid and scoped_projects:
        title_str += f" · {scoped_projects[0]['name']}"

    md: list[str] = [f"# {title_str}", ""]
    md.append("## 核心概览")
    md.append(f"- 完成事项：**{kpis['completed_count']} 项**（期间计划达成率 {completion_rate}%，新增 {created_in_period} 项）")
    md.append(f"- 累计专注：**{_fmt_duration(period_focus_sec)}**（连续推进 {streak_days} 天）")
    extra_bits: list[str] = []
    if include_git:
        extra_bits.append(f"**{len(git_commits)} 次** Git 提交")
    if include_sessions:
        extra_bits.append(f"**{len(sessions)} 条** Antigravity 协作会话")
    if extra_bits:
        md.append(f"- 研发产出：{' · '.join(extra_bits)}")
    md.append("")

    md.append("## 已完成事项")
    if completed_in_period:
        by_proj_done: dict[str, list[dict[str, Any]]] = {}
        for t in completed_in_period:
            pname = f"{t.get('project_name') or '未分组'} ({t.get('project_key') or ''})"
            by_proj_done.setdefault(pname, []).append(t)
        for pname, ptasks in by_proj_done.items():
            md.append(f"### {pname}")
            for t in ptasks:
                spent_str = f"（专注 {_fmt_duration(int(t.get('spent_seconds') or 0))}）" if int(t.get("spent_seconds") or 0) >= 60 else ""
                md.append(f"- [x] `{t['task_key']}` {t['title']}{spent_str}")
            md.append("")
    else:
        md.append("- 期间暂无标记完成的任务。")
        md.append("")

    if include_in_progress:
        md.append("## 进行中与下一步计划")
        if in_progress_tasks:
            for t in in_progress_tasks[:15]:
                st_zh = STATUS_LABELS_ZH.get(t["status"], t["status"])
                due_txt = f" · 截止 {t['due_date']}" if t.get("due_date") else ""
                md.append(f"- [ ] `{t['task_key']}` [{st_zh}] {t['title']}{due_txt}")
        else:
            md.append("- 当前无进行中或临近截止事项。")
        md.append("")

    if include_git and git_commits:
        md.append("## 代码提交记录 (Git)")
        for c in git_commits[:20]:
            br_str = f" (`{c['branch']}`)" if c.get("branch") else ""
            md.append(f"- **{c['project_name']}**{br_str} `{c['hash']}` ({c['date']}): {c['subject']}")
        md.append("")

    if include_sessions and sessions:
        md.append("## Antigravity AI 协作会话")
        for s in sessions[:12]:
            md.append(f"- **{s['project_name']}** ({s['date']} · {s['step_count']} 步): {s['title']}")
        md.append("")

    markdown_report = "\n".join(md).strip() + "\n"

    return {
        "range": rkey,
        "range_label": range_label,
        "start_date": start_iso,
        "end_date": end_iso,
        "today": today_iso,
        "scope_name": scope_name,
        "project_id": resolved_pid or ALL_PROJECTS_ID,
        "kpis": kpis,
        "daily_series": daily_series,
        "project_breakdown": project_breakdown,
        "completed_tasks": completed_in_period[:50],
        "in_progress_tasks": in_progress_tasks[:25],
        "git_commits": git_commits,
        "sessions": sessions,
        "markdown_report": markdown_report,
        "filename": f"agy-report-{rkey}-{today_iso}.md",
    }
