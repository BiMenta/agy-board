import { ICONS, priorityBadgeHtml } from "./icons.js";
import { formatRecurrenceLabel, parseQuickInput, RECURRENCE_OPTIONS } from "./quickparse.js";
import { playBreakEndChime, playFocusCompleteChime } from "./sound.js";
import type { ActiveTimer, Project, Task, TaskPriority } from "./types.js";
import { INBOX_PROJECT_ID } from "./types.js";
import { addDays, diffDays, escapeHtml, formatDateRange, formatRelativeDue, formatShortDate, parseIsoDate, showToast } from "./utils.js";

export interface TodayViewOptions {
  tasks: Task[];
  projects: Project[];
  inboxProject?: Project;
  activeProject: Project | null;
  allProjectsMode: boolean;
  today: string;
  activeTimer: ActiveTimer | null;
  focusSecondsToday: number;
  pomodoroMinutes: number;
  breakMinutes: number;
  dailyCapacityMinutes?: number;
  timerSound: boolean;
  compact?: boolean;
  onQuickCreate: (payload: {
    title: string;
    project_id?: string;
    priority: TaskPriority;
    estimate_minutes: number;
    labels?: string[];
    recurrence?: string;
    target_date?: string;
  }) => Promise<void>;
  onToggleDone: (task: Task, done: boolean) => Promise<void>;
  onToggleTimer: (task: Task, mode: "pomodoro" | "stopwatch", pomodoroMinutes: number) => Promise<void>;
  onStartBreak: (breakMinutes: number) => Promise<void>;
  onStopTimer: () => Promise<void>;
  onToggleSound: (enabled: boolean) => Promise<void>;
  onPullIntoToday: (task: Task) => Promise<void>;
  onDeferTomorrow: (task: Task) => Promise<void>;
  onRescheduleToDate?: (task: Task, targetDate: string) => Promise<void>;
  onPostponeOverdue: () => Promise<void>;
  onCycleEstimate: (task: Task, nextMinutes: number) => Promise<void>;
  onFinishDay: (action: "postpone_tomorrow" | "move_to_backlog", taskIds: string[]) => Promise<void>;
  onOpenTask: (taskId: string) => void;
  onSendToChat?: (task: Task) => void;
  onOpenMorningBrief?: () => void;
}

export interface TodayBuckets {
  overdue: Task[];
  today: Task[];
  doneToday: Task[];
  candidates: Task[];
}

const PRIO_WEIGHT: Record<TaskPriority, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
  none: 4,
};

const ESTIMATE_CYCLE = [0, 15, 25, 45, 60, 90];

// Module-level UI state so re-renders preserve user's expand/collapse & quick-add choices
let preferredTimerMode: "pomodoro" | "stopwatch" = "pomodoro";
let quickEstimate = 25;
let quickPriority: TaskPriority = "medium";
let quickRecurrence = "";
let quickProjectId = "";
let candidatesOpen: boolean | null = null;
let candidateFilter: "all" | "backlog" | "scheduled" = "all";
let completedOpen = false;
let selectedWeekDay: string | null = null;
let liveTickId: number | null = null;
let notifiedSessionKey = "";

export interface WeekLoadDay {
  iso: string;
  dayLabel: string;
  shortDate: string;
  tasks: Task[];
  estimateMinutes: number;
  pct: number;
  level: "normal" | "busy" | "overload";
  isToday: boolean;
}

export function computeWeeklyCapacity(
  tasks: Task[],
  todayIso: string,
  buckets: TodayBuckets,
  dailyCapacityMinutes = 360
): WeekLoadDay[] {
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const cap = Math.max(60, dailyCapacityMinutes);
  const out: WeekLoadDay[] = [];

  for (let i = 0; i < 7; i++) {
    const iso = addDays(todayIso, i);
    const dt = parseIsoDate(iso);
    const dayLabel = i === 0 ? "今天" : i === 1 ? "明天" : weekdays[dt.getDay()];
    const shortDate = `${dt.getMonth() + 1}/${dt.getDate()}`;

    let dayTasks: Task[];
    if (i === 0) {
      dayTasks = [...buckets.overdue, ...buckets.today];
    } else {
      dayTasks = tasks.filter((t) => {
        if (t.status === "done") return false;
        const p = t.planned_today || null;
        if (p) return p === iso;
        if (t.status === "backlog") return false;
        const s = t.start_date;
        const e = t.due_date;
        if (e === iso) return true;
        if (s && e && s <= iso && iso <= e) return true;
        if (s === iso && !e) return true;
        return false;
      });
    }

    let estMin = 0;
    for (const t of dayTasks) {
      const est = t.estimate_minutes || 0;
      if (est <= 0) continue;
      if (i === 0) {
        const remMin = Math.max(0, Math.round((est * 60 - (t.spent_seconds || 0)) / 60));
        estMin += remMin;
      } else if (t.planned_today === iso || !t.start_date || !t.due_date || t.start_date === t.due_date) {
        estMin += est;
      } else {
        const span = Math.max(1, diffDays(t.due_date, t.start_date) + 1);
        estMin += Math.max(15, Math.round(est / span));
      }
    }

    const pct = estMin > 0 ? Math.min(100, Math.round((estMin / cap) * 100)) : dayTasks.length > 0 ? Math.min(40, dayTasks.length * 10) : 0;
    const level: "normal" | "busy" | "overload" =
      estMin > cap || dayTasks.length >= 8
        ? "overload"
        : estMin >= cap * 0.8 || dayTasks.length >= 6
          ? "busy"
          : "normal";

    out.push({ iso, dayLabel, shortDate, tasks: dayTasks, estimateMinutes: estMin, pct, level, isToday: i === 0 });
  }
  return out;
}

export function classifyTodayTasks(tasks: Task[], todayIso: string, runningTaskId?: string | null): TodayBuckets {
  const overdue: Task[] = [];
  const today: Task[] = [];
  const doneToday: Task[] = [];
  const candidates: Task[] = [];

  for (const t of tasks) {
    const st = t.status;
    const due = t.due_date;
    const start = t.start_date;
    const planned = t.planned_today || null;
    const compDate = (t.completed_at || "").slice(0, 10);
    const updDate = (t.updated_at || "").slice(0, 10);

    if (st === "done") {
      if (compDate === todayIso || planned === todayIso || (due === todayIso && updDate === todayIso)) {
        doneToday.push(t);
      }
      continue;
    }

    if (planned && planned > todayIso) {
      candidates.push(t);
      continue;
    }

    if (st !== "backlog" && due && due < todayIso) {
      overdue.push(t);
      continue;
    }

    if (
      planned === todayIso ||
      st === "in_progress" ||
      st === "in_review" ||
      due === todayIso ||
      (start && due && start <= todayIso && todayIso <= due) ||
      (start === todayIso && !due)
    ) {
      today.push(t);
      continue;
    }

    candidates.push(t);
  }

  overdue.sort((a, b) => {
    const ad = a.due_date || "";
    const bd = b.due_date || "";
    if (ad !== bd) return ad.localeCompare(bd);
    return PRIO_WEIGHT[a.priority] - PRIO_WEIGHT[b.priority];
  });

  const stWeight: Record<string, number> = { in_progress: 0, in_review: 1, todo: 2, backlog: 3 };
  today.sort((a, b) => {
    const aRun = a.id === runningTaskId ? 0 : 1;
    const bRun = b.id === runningTaskId ? 0 : 1;
    if (aRun !== bRun) return aRun - bRun;
    const asw = stWeight[a.status] ?? 2;
    const bsw = stWeight[b.status] ?? 2;
    if (asw !== bsw) return asw - bsw;
    if (PRIO_WEIGHT[a.priority] !== PRIO_WEIGHT[b.priority]) {
      return PRIO_WEIGHT[a.priority] - PRIO_WEIGHT[b.priority];
    }
    return a.position - b.position;
  });

  doneToday.sort((a, b) => (b.completed_at || b.updated_at || "").localeCompare(a.completed_at || a.updated_at || ""));

  candidates.sort((a, b) => {
    const aIsTodo = a.status === "todo" ? 0 : 1;
    const bIsTodo = b.status === "todo" ? 0 : 1;
    if (aIsTodo !== bIsTodo) return aIsTodo - bIsTodo;
    if (PRIO_WEIGHT[a.priority] !== PRIO_WEIGHT[b.priority]) {
      return PRIO_WEIGHT[a.priority] - PRIO_WEIGHT[b.priority];
    }
    return (a.due_date || "9999-99-99").localeCompare(b.due_date || "9999-99-99");
  });

  return { overdue, today, doneToday, candidates };
}

function formatChineseTodayHeading(iso: string): string {
  const dt = parseIsoDate(iso);
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return `${dt.getMonth() + 1}月${dt.getDate()}日 · ${weekdays[dt.getDay()]}`;
}

function formatDurationShort(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(secs / 60);
  if (mins === 0) return secs > 0 ? `${secs}s` : "0m";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function formatMinutesShort(mins: number): string {
  if (mins <= 0) return "0m";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function formatClock(seconds: number): string {
  const neg = seconds < 0;
  const abs = Math.abs(Math.floor(seconds));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  const core = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  return neg ? `+${core}` : core;
}

function elapsedSince(startedAt: string): number {
  const ts = Date.parse(startedAt);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((Date.now() - ts) / 1000));
}

export function openFinishDayModal(
  host: HTMLElement,
  opts: {
    unfinished: Task[];
    doneCount: number;
    focusSeconds: number;
    tomorrowIso: string;
    onConfirm: (action: "postpone_tomorrow" | "move_to_backlog", taskIds: string[]) => Promise<void>;
  }
): void {
  const selected = new Set(opts.unfinished.map((t) => t.id));
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";

  const render = () => {
    const focusText = formatDurationShort(opts.focusSeconds);
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-label="结束今日复盘" style="width:min(500px, calc(100vw - 24px))">
        <div class="modal-head">
          <span class="modal-title" style="display:inline-flex;align-items:center;gap:7px">
            ${ICONS.moonCheck}<span>结束今日复盘</span>
          </span>
          <button type="button" class="btn btn-ghost btn-icon" id="kf-close">${ICONS.close}</button>
        </div>
        <div class="modal-body">
          <div class="finish-summary-grid">
            <div class="finish-stat-box">
              <div class="finish-stat-num">${opts.doneCount}</div>
              <div class="finish-stat-label">今日已完成</div>
            </div>
            <div class="finish-stat-box">
              <div class="finish-stat-num">${escapeHtml(focusText)}</div>
              <div class="finish-stat-label">今日累计专注</div>
            </div>
            <div class="finish-stat-box">
              <div class="finish-stat-num">${opts.unfinished.length}</div>
              <div class="finish-stat-label">待顺延事项</div>
            </div>
          </div>

          ${
            opts.unfinished.length
              ? `
            <div class="field">
              <div style="display:flex;align-items:center;justify-content:space-between">
                <label>选择要处理的未完成任务（${selected.size}/${opts.unfinished.length}）</label>
                <button type="button" class="btn btn-ghost btn-sm" id="kf-toggle-all" style="height:22px;font-size:11px">
                  ${selected.size === opts.unfinished.length ? "取消全选" : "全选"}
                </button>
              </div>
              <div style="display:flex;flex-direction:column;gap:5px;max-height:220px;overflow-y:auto">
                ${opts.unfinished
                  .map(
                    (t) => `<label class="scan-row" style="cursor:pointer;align-items:center">
                      <input type="checkbox" data-kf-id="${escapeHtml(t.id)}" ${selected.has(t.id) ? "checked" : ""} />
                      <span class="card-key">${escapeHtml(t.task_key)}</span>
                      <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500">${escapeHtml(t.title)}</span>
                      ${t.project_name ? `<span class="proj-pill">${escapeHtml(t.project_name)}</span>` : ""}
                    </label>`
                  )
                  .join("")}
              </div>
            </div>
          `
              : `<div style="padding:10px 12px;border-radius:8px;background:var(--k-sidebar);border:1px solid var(--k-border-subtle);font-size:12.5px;color:var(--k-text-2)">
                  今天所有待办都已完成，好好休息！
                </div>`
          }
        </div>
        <div class="modal-foot" style="justify-content:space-between">
          <div>
            ${
              opts.unfinished.length
                ? `<button type="button" class="btn btn-sm" id="kf-backlog" ${selected.size === 0 ? "disabled" : ""}>移回待办池</button>`
                : ""
            }
          </div>
          <div style="display:flex;gap:8px">
            <button type="button" class="btn" id="kf-cancel">${opts.unfinished.length ? "取消" : "关闭"}</button>
            ${
              opts.unfinished.length
                ? `<button type="button" class="btn btn-primary" id="kf-tomorrow" ${selected.size === 0 ? "disabled" : ""}>
                    ${ICONS.arrowRight}<span>顺延到明天 (${escapeHtml(opts.tomorrowIso.slice(5))})</span>
                  </button>`
                : ""
            }
          </div>
        </div>
      </div>
    `;

    backdrop.querySelector("#kf-close")?.addEventListener("click", close);
    backdrop.querySelector("#kf-cancel")?.addEventListener("click", close);
    backdrop.querySelector("#kf-toggle-all")?.addEventListener("click", () => {
      if (selected.size === opts.unfinished.length) selected.clear();
      else opts.unfinished.forEach((t) => selected.add(t.id));
      render();
    });
    backdrop.querySelectorAll<HTMLInputElement>("[data-kf-id]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = cb.dataset.kfId || "";
        if (cb.checked) selected.add(id);
        else selected.delete(id);
        render();
      });
    });

    const submit = async (action: "postpone_tomorrow" | "move_to_backlog") => {
      const ids = [...selected];
      if (!ids.length) return;
      close();
      await opts.onConfirm(action, ids);
    };
    backdrop.querySelector("#kf-tomorrow")?.addEventListener("click", () => void submit("postpone_tomorrow"));
    backdrop.querySelector("#kf-backlog")?.addEventListener("click", () => void submit("move_to_backlog"));
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  const close = () => {
    window.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener("keydown", onKey);
  host.append(backdrop);
  render();
}

export function renderTodayView(container: HTMLElement, opts: TodayViewOptions): void {
  if (liveTickId !== null) {
    window.clearInterval(liveTickId);
    liveTickId = null;
  }

  const {
    tasks,
    projects,
    inboxProject,
    activeProject,
    allProjectsMode,
    today,
    activeTimer,
    focusSecondsToday,
    pomodoroMinutes,
    breakMinutes,
    timerSound,
    compact = false,
  } = opts;

  if (activeTimer?.mode === "pomodoro" || activeTimer?.mode === "stopwatch") {
    preferredTimerMode = activeTimer.mode;
  }

  const isBreakRunning = activeTimer?.mode === "break";
  const runningTaskId = !isBreakRunning ? activeTimer?.task_id || null : null;
  const runningTask = runningTaskId ? tasks.find((t) => t.id === runningTaskId) || null : null;
  const buckets = classifyTodayTasks(tasks, today, runningTaskId);
  const unfinishedAll = [...buckets.overdue, ...buckets.today];
  const totalTodayScope = unfinishedAll.length + buckets.doneToday.length;
  const progressPct = totalTodayScope > 0 ? Math.round((buckets.doneToday.length / totalTodayScope) * 100) : 0;

  const baseRemainingSec = unfinishedAll.reduce((acc, t) => {
    const estSec = (t.estimate_minutes || 0) * 60;
    if (estSec <= 0) return acc;
    const spent = t.spent_seconds || 0;
    return acc + Math.max(0, estSec - spent);
  }, 0);
  const hasAnyEstimate = unfinishedAll.some((t) => (t.estimate_minutes || 0) > 0);
  const initElapsed = activeTimer ? elapsedSince(activeTimer.started_at) : 0;
  const workInitElapsed = isBreakRunning ? 0 : initElapsed;

  // Build quick-add project choices (always include Inbox first for zero-friction personal capture!)
  const realProjects = projects.filter((p) => p.id !== INBOX_PROJECT_ID && !p.archived);
  const inboxOpt = inboxProject || projects.find((p) => p.id === INBOX_PROJECT_ID);
  const quickChoices: { id: string; label: string }[] = [
    { id: INBOX_PROJECT_ID, label: `📥 ${inboxOpt?.name || "收集箱 · 日常"}` },
    ...realProjects.map((p) => ({ id: p.id, label: `${p.is_active_agy ? "● " : ""}${p.name}` })),
  ];
  if (!quickProjectId || !quickChoices.some((c) => c.id === quickProjectId)) {
    const activeAgy = realProjects.find((p) => p.is_active_agy);
    quickProjectId = activeProject?.id || activeAgy?.id || INBOX_PROJECT_ID;
  }

  const showCandidatesOpen = candidatesOpen !== null ? candidatesOpen : unfinishedAll.length === 0;
  const filteredCandidates = buckets.candidates.filter((t) => {
    if (candidateFilter === "backlog") return t.status === "backlog";
    if (candidateFilter === "scheduled") return Boolean(t.start_date || t.due_date || t.planned_today);
    return true;
  });

  const renderTaskCard = (t: Task, section: "overdue" | "today" | "done") => {
    const isTiming = runningTaskId === t.id && Boolean(activeTimer) && !isBreakRunning;
    const isDone = section === "done";
    const estMin = t.estimate_minutes || 0;
    const spentSec = (t.spent_seconds || 0) + (isTiming ? workInitElapsed : 0);
    const subDone = t.subtasks.filter((s) => s.done).length;
    const dueInfo = formatRelativeDue(t.due_date, today);
    const recLabel = formatRecurrenceLabel(t.recurrence);
    const showDateChip =
      section === "overdue"
        ? dueInfo
        : t.start_date && t.due_date && t.start_date !== t.due_date
          ? { text: formatDateRange(t.start_date, t.due_date), overdue: false }
          : null;

    let progressBarPct = 0;
    if (isTiming && activeTimer) {
      if (estMin > 0) {
        progressBarPct = Math.min(100, Math.round((spentSec / (estMin * 60)) * 100));
      } else if (activeTimer.mode === "pomodoro") {
        progressBarPct = Math.min(100, Math.round((workInitElapsed / (activeTimer.pomodoro_minutes * 60)) * 100));
      } else {
        progressBarPct = Math.min(100, Math.round(((workInitElapsed % 1800) / 1800) * 100));
      }
    } else if (estMin > 0 && spentSec > 0 && !isDone) {
      progressBarPct = Math.min(100, Math.round((spentSec / (estMin * 60)) * 100));
    }

    const timeReadout = (() => {
      if (isTiming || spentSec >= 60) {
        const spentTxt = formatDurationShort(spentSec);
        return estMin > 0 ? `${spentTxt} / ${formatMinutesShort(estMin)}` : spentTxt;
      }
      if (estMin > 0) return formatMinutesShort(estMin);
      return "";
    })();

    return `
      <div class="today-card ${isTiming ? "is-timing" : ""} ${isDone ? "is-done" : ""} ${section === "overdue" ? "is-overdue" : ""}" ${!isDone ? 'draggable="true"' : ""} data-td-open="${escapeHtml(t.id)}">
        <button type="button" class="today-check ${isDone ? "is-checked" : ""}" data-td-check="${escapeHtml(t.id)}" title="${isDone ? "取消完成" : "标记完成"}">
          ${ICONS.check}
        </button>

        ${
          !isDone
            ? `<button type="button" class="today-play ${isTiming ? "is-playing" : ""}" data-td-timer="${escapeHtml(t.id)}" title="${isTiming ? "暂停专注计时" : "开始专注计时"}">
                ${isTiming ? ICONS.pause : ICONS.play}
              </button>`
            : ""
        }

        <div class="today-card-main">
          <div class="today-card-title">${escapeHtml(t.title)}</div>
          <div class="today-card-meta">
            ${
              allProjectsMode && t.project_name
                ? `<span class="proj-pill"><span class="sb-dot" style="width:6px;height:6px;background:${escapeHtml(t.project_color || "#18181b")}"></span>${escapeHtml(t.project_name)}</span>`
                : ""
            }
            <span class="card-key">${escapeHtml(t.task_key)}</span>
            ${recLabel ? `<span class="meta-chip rec-chip" title="周期重复：${escapeHtml(recLabel)}">${ICONS.repeat}<span>${escapeHtml(recLabel)}</span></span>` : ""}
            ${t.status === "in_review" ? `<span class="meta-chip" style="color:var(--k-warn)">评审中</span>` : ""}
            ${t.priority === "urgent" || t.priority === "high" ? priorityBadgeHtml(t.priority) : ""}
            ${
              showDateChip
                ? `<span class="meta-chip ${showDateChip.overdue ? "is-overdue" : ""}">${escapeHtml(showDateChip.text)}</span>`
                : ""
            }
            ${
              t.subtasks.length
                ? `<span class="meta-chip">${ICONS.checkSquare}<span>${subDone}/${t.subtasks.length}</span></span>`
                : ""
            }
            ${t.labels
              .slice(0, compact ? 1 : 3)
              .map(
                (l) => `<span class="label-chip"><span class="label-dot" style="background:${escapeHtml(l.color)}"></span>${escapeHtml(l.name)}</span>`
              )
              .join("")}
          </div>
        </div>

        <div class="today-card-right">
          ${
            !isDone
              ? `<button type="button" class="today-time-btn ${timeReadout ? "" : "is-empty"}" data-td-est="${escapeHtml(t.id)}" title="点击快速切换预计耗时 (15m / 25m / 45m / 1h)">
                  ${isTiming ? `<span data-td-task-spent="${escapeHtml(t.id)}">${escapeHtml(timeReadout || "计时中")}</span>` : escapeHtml(timeReadout || "+预估")}
                </button>`
              : timeReadout
                ? `<span class="today-time-static">${escapeHtml(timeReadout)}</span>`
                : ""
          }
          ${
            section === "overdue"
              ? `<button type="button" class="btn btn-sm today-hover-btn" data-td-pull="${escapeHtml(t.id)}" title="顺延到今天">今日</button>`
              : !isDone
                ? `<button type="button" class="btn btn-ghost btn-icon btn-sm today-hover-btn" data-td-defer="${escapeHtml(t.id)}" title="推迟到明天">${ICONS.arrowRight}</button>`
                : ""
          }
          ${
            !isDone && opts.onSendToChat
              ? `<button type="button" class="btn btn-ghost btn-icon btn-sm today-hover-btn" data-td-chat="${escapeHtml(t.id)}" title="交给当前对话 Agent 处理">${ICONS.spark}</button>`
              : ""
          }
        </div>

        ${
          progressBarPct > 0
            ? `<div class="today-card-bar"><div class="today-card-bar-fill ${isTiming ? "is-live" : ""}" ${isTiming ? 'data-timer-bar="1"' : ""} style="width:${progressBarPct}%"></div></div>`
            : ""
        }
      </div>
    `;
  };

  const renderActiveFocusPill = () => {
    const soundBtn = `<button type="button" class="btn btn-ghost btn-icon btn-sm" id="kt-toggle-sound" title="${timerSound ? "番茄钟提示音已开启（点击静音）" : "已静音（点击开启提示音）"}">${timerSound ? ICONS.volume : ICONS.volumeOff}</button>`;

    if (!activeTimer) {
      return `
        <div class="today-mode-seg" title="选择专注计时模式">
          <button type="button" class="seg-btn ${preferredTimerMode === "pomodoro" ? "is-active" : ""}" data-td-mode="pomodoro">番茄 ${pomodoroMinutes}m</button>
          <button type="button" class="seg-btn ${preferredTimerMode === "stopwatch" ? "is-active" : ""}" data-td-mode="stopwatch">正计时</button>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="kt-start-break" title="开始 ${breakMinutes} 分钟休息倒计时" style="height:26px;padding:0 7px">
          ${ICONS.coffee}${compact ? "" : `<span>${breakMinutes}m</span>`}
        </button>
        ${soundBtn}
      `;
    }

    if (isBreakRunning) {
      const rem = activeTimer.pomodoro_minutes * 60 - initElapsed;
      return `
        <div class="today-focus-pill is-break">
          <span class="today-pulse is-break"></span>
          <span class="today-focus-pill-title">休息中 · 放松一下</span>
          <span class="today-focus-pill-clock is-break ${rem < 0 ? "is-overtime" : ""}" data-timer-clock="1">${escapeHtml(formatClock(rem))}</span>
          <button type="button" class="today-focus-pill-stop is-break" id="kt-stop-timer" title="结束休息">${ICONS.check}</button>
        </div>
        ${soundBtn}
      `;
    }

    const rem = activeTimer.mode === "pomodoro" ? activeTimer.pomodoro_minutes * 60 - initElapsed : initElapsed;
    const isPomoOver = activeTimer.mode === "pomodoro" && rem <= 0;
    const clockDisplay = formatClock(rem);
    const labelTitle = runningTask?.title || activeTimer.task_key || "专注中";

    return `
      <div class="today-focus-pill">
        <span class="today-pulse"></span>
        <span class="today-focus-pill-title" title="${escapeHtml(labelTitle)}">${escapeHtml(labelTitle)}</span>
        <span class="today-focus-pill-clock ${isPomoOver ? "is-overtime" : ""}" data-timer-clock="1">${escapeHtml(clockDisplay)}</span>
        <button type="button" class="today-break-chip" id="kt-start-break" title="暂停专注并开始 ${breakMinutes} 分钟休息" style="${isPomoOver ? "" : "display:none"}">${ICONS.coffee}<span>${breakMinutes}m休息</span></button>
        <button type="button" class="today-focus-pill-stop" id="kt-stop-timer" title="暂停并保存本次专注时间">${ICONS.pause}</button>
      </div>
      ${soundBtn}
    `;
  };

  const liveFocusTotal = focusSecondsToday + workInitElapsed;
  const liveRemainingSec =
    runningTask && (runningTask.estimate_minutes || 0) > 0
      ? Math.max(0, baseRemainingSec - Math.min(workInitElapsed, Math.max(0, (runningTask.estimate_minutes || 0) * 60 - (runningTask.spent_seconds || 0))))
      : baseRemainingSec;

  const tomorrowIso = addDays(today, 1);
  const dailyCap = opts.dailyCapacityMinutes || 360;
  const weekDays = computeWeeklyCapacity(tasks, today, buckets, dailyCap);
  const inspectedDay = selectedWeekDay ? weekDays.find((d) => d.iso === selectedWeekDay && !d.isToday) || null : null;

  const renderWeekLoadStrip = () => `
    <div class="week-load-card">
      <div class="week-load-head">
        <span class="week-load-title">${ICONS.calendar}<span>未来 7 天负荷 · 拖拽任务卡到日期可改期</span></span>
        <span class="week-load-cap">日均容量 ${formatMinutesShort(dailyCap)}</span>
      </div>
      <div class="week-load-grid">
        ${weekDays
          .map(
            (wd) => `
          <button type="button" class="week-day-cell ${wd.isToday ? "is-today" : ""} ${selectedWeekDay === wd.iso ? "is-selected" : ""} is-${wd.level}" data-wk-day="${escapeHtml(wd.iso)}" title="${escapeHtml(wd.dayLabel)} (${wd.shortDate})：${wd.tasks.length} 项${wd.estimateMinutes ? ` · 约 ${formatMinutesShort(wd.estimateMinutes)}` : ""}（拖拽任务到此改期）">
            <div class="week-day-top">
              <span class="week-day-name">${escapeHtml(wd.dayLabel)}</span>
              ${!compact ? `<span class="week-day-date">${escapeHtml(wd.shortDate)}</span>` : ""}
            </div>
            <div class="week-day-bar-track">
              <div class="week-day-bar-fill is-${wd.level}" style="width:${wd.pct}%"></div>
            </div>
            <div class="week-day-meta">
              <span>${wd.tasks.length}项</span>
              ${!compact && wd.estimateMinutes > 0 ? `<span>${escapeHtml(formatMinutesShort(wd.estimateMinutes))}</span>` : ""}
            </div>
          </button>`
          )
          .join("")}
      </div>
      ${
        inspectedDay
          ? `<div class="week-day-preview">
              <div class="week-day-preview-head">
                <span><strong>${escapeHtml(inspectedDay.dayLabel)} (${escapeHtml(formatShortDate(inspectedDay.iso))})</strong> · ${inspectedDay.tasks.length} 项${inspectedDay.estimateMinutes ? ` · 约 ${formatMinutesShort(inspectedDay.estimateMinutes)}` : ""}</span>
                <button type="button" class="btn btn-ghost btn-sm" id="kt-close-wk-preview" style="height:20px;font-size:11px">收起</button>
              </div>
              ${
                inspectedDay.tasks.length
                  ? `<div class="today-cand-list" style="max-height:170px">
                      ${inspectedDay.tasks
                        .map(
                          (t) => `<div class="today-cand-row" data-td-open="${escapeHtml(t.id)}">
                            <div class="today-cand-main">
                              <span class="card-key">${escapeHtml(t.task_key)}</span>
                              <span class="today-cand-title">${escapeHtml(t.title)}</span>
                            </div>
                            <div class="today-cand-right">
                              ${allProjectsMode && t.project_name ? `<span class="proj-pill">${escapeHtml(t.project_name)}</span>` : ""}
                              ${t.estimate_minutes ? `<span class="meta-chip">${escapeHtml(formatMinutesShort(t.estimate_minutes))}</span>` : ""}
                              <button type="button" class="btn btn-sm today-pull-btn" data-td-pull="${escapeHtml(t.id)}">拉回今日</button>
                            </div>
                          </div>`
                        )
                        .join("")}
                    </div>`
                  : `<div style="font-size:11.5px;color:var(--k-muted);padding:4px 2px">当天暂无排期任务，可直接从下方拖拽过载任务到「${escapeHtml(inspectedDay.dayLabel)}」分流。</div>`
              }
            </div>`
          : ""
      }
    </div>
  `;

  container.innerHTML = `
    <div class="today-wrap ${compact ? "is-compact" : ""}">
      <div class="today-inner">
        <header class="today-hero">
          <div class="today-hero-top">
            <div class="today-hero-title">
              <span class="today-sun-badge">${ICONS.sun}</span>
              <div>
                <div class="today-h1-row">
                  <h2>今日待办</h2>
                  <span class="today-date-label">${escapeHtml(formatChineseTodayHeading(today))}</span>
                </div>
                ${
                  !compact
                    ? `<div class="today-sub-scope">${
                        allProjectsMode
                          ? `跨全部 ${realProjects.length} 个项目与收集箱自动聚合今日排期、进行中与逾期事项`
                          : `当前聚焦：${escapeHtml(activeProject?.name || "")}`
                      }</div>`
                    : ""
                }
              </div>
            </div>
            <div class="today-hero-right">${renderActiveFocusPill()}</div>
          </div>

          <div class="today-stats-row">
            <span class="today-stat-chip">
              ${ICONS.clock}
              <span>剩余预估</span>
              <strong data-timer-remaining="1">${hasAnyEstimate ? `~${formatDurationShort(liveRemainingSec)}` : "未设"}</strong>
            </span>
            <span class="today-stat-chip">
              <span class="today-stat-dot" style="background:var(--k-info)"></span>
              <span>今日专注</span>
              <strong data-timer-working="1">${escapeHtml(formatDurationShort(liveFocusTotal))}</strong>
            </span>
            <span class="today-stat-chip">
              <span class="today-stat-dot" style="background:var(--k-ok)"></span>
              <span>进度</span>
              <strong>${buckets.doneToday.length}/${totalTodayScope}</strong>
            </span>
            ${
              opts.onOpenMorningBrief
                ? `<button type="button" class="btn btn-sm today-morning-btn" id="kt-morning-brief" title="生成今日晨间规划 Top 3 推荐 (M)">
                    ${ICONS.sunrise}<span>${compact ? "晨间规划" : "晨间规划 · Top 3"}</span>
                  </button>`
                : ""
            }
          </div>

          <div class="today-progress-track">
            <div class="today-progress-fill" style="width:${progressPct}%"></div>
          </div>
        </header>

        ${renderWeekLoadStrip()}

        <div class="today-quick-card">
          <div class="today-quick-row">
            <span class="today-quick-plus">${ICONS.plus}</span>
            <input id="kt-quick-input" class="today-quick-input" placeholder="添加今日待办，支持快录如：核对文档 !高 30m #科研 @每周..." autocomplete="off" />
            <button type="button" class="btn btn-primary btn-sm" id="kt-quick-add">添加</button>
          </div>
          <div class="today-parse-preview" id="kt-parse-preview" style="display:none"></div>
          <div class="today-quick-opts">
            ${
              allProjectsMode
                ? `<select class="filter-select today-mini-sel" id="kt-quick-proj" title="归属项目">
                    ${quickChoices
                      .map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === quickProjectId ? "selected" : ""}>${escapeHtml(c.label)}</option>`)
                      .join("")}
                  </select>`
                : ""
            }
            <select class="filter-select today-mini-sel" id="kt-quick-est" title="预计耗时">
              <option value="0" ${quickEstimate === 0 ? "selected" : ""}>预估：无</option>
              <option value="15" ${quickEstimate === 15 ? "selected" : ""}>15m</option>
              <option value="25" ${quickEstimate === 25 ? "selected" : ""}>25m</option>
              <option value="45" ${quickEstimate === 45 ? "selected" : ""}>45m</option>
              <option value="60" ${quickEstimate === 60 ? "selected" : ""}>1h</option>
              <option value="90" ${quickEstimate === 90 ? "selected" : ""}>1.5h</option>
              <option value="120" ${quickEstimate === 120 ? "selected" : ""}>2h</option>
            </select>
            <select class="filter-select today-mini-sel" id="kt-quick-prio" title="优先级">
              <option value="urgent" ${quickPriority === "urgent" ? "selected" : ""}>紧急</option>
              <option value="high" ${quickPriority === "high" ? "selected" : ""}>高优</option>
              <option value="medium" ${quickPriority === "medium" ? "selected" : ""}>中优</option>
              <option value="low" ${quickPriority === "low" ? "selected" : ""}>低优</option>
            </select>
            <select class="filter-select today-mini-sel" id="kt-quick-rec" title="周期重复">
              ${RECURRENCE_OPTIONS.map(
                (r) => `<option value="${escapeHtml(r.value)}" ${quickRecurrence === r.value ? "selected" : ""}>${r.value ? `↻ ${r.label}` : "不重复"}</option>`
              ).join("")}
            </select>
          </div>
        </div>

        ${
          buckets.overdue.length
            ? `<section class="today-section">
                <div class="today-section-head">
                  <div class="today-section-title is-danger">
                    ${ICONS.alert}
                    <span>已逾期 (${buckets.overdue.length})</span>
                  </div>
                  <button type="button" class="btn btn-sm" id="kt-postpone-overdue">全部顺延到今天</button>
                </div>
                <div class="today-list">${buckets.overdue.map((t) => renderTaskCard(t, "overdue")).join("")}</div>
              </section>`
            : ""
        }

        <section class="today-section">
          <div class="today-section-head">
            <div class="today-section-title">
              ${ICONS.sun}
              <span>今日聚焦 (${buckets.today.length})</span>
            </div>
          </div>
          ${
            buckets.today.length
              ? `<div class="today-list">${buckets.today.map((t) => renderTaskCard(t, "today")).join("")}</div>`
              : `<div class="today-empty-card">
                  ${
                    buckets.doneToday.length > 0 && buckets.overdue.length === 0
                      ? `<div class="today-empty-title">今日待办已全部完成</div>
                         <div class="today-empty-sub">今天完成了 ${buckets.doneToday.length} 项任务，累计专注 ${escapeHtml(formatDurationShort(liveFocusTotal))}。可以从下方挑入新任务，或直接收尾今日。</div>`
                      : `<div class="today-empty-title">今天还没有待办事项</div>
                         <div class="today-empty-sub">在上方输入框按回车随手添加（支持 <code>!高 30m #标签 @每周</code>），或从下方待办池一键拉入。</div>`
                  }
                </div>`
          }
        </section>

        ${
          buckets.candidates.length
            ? `<section class="today-section">
                <button type="button" class="today-collapse-head" id="kt-toggle-cand">
                  <span style="display:inline-flex;align-items:center;gap:6px">
                    <span class="today-chev ${showCandidatesOpen ? "is-open" : ""}">${ICONS.chevRight}</span>
                    ${ICONS.inbox}
                    <span>从项目 / 待办池挑入今日 (${buckets.candidates.length})</span>
                  </span>
                </button>
                ${
                  showCandidatesOpen
                    ? `<div class="today-cand-panel">
                        <div class="today-cand-filters">
                          <button type="button" class="today-pill-btn ${candidateFilter === "all" ? "is-active" : ""}" data-cand-filter="all">全部 (${buckets.candidates.length})</button>
                          <button type="button" class="today-pill-btn ${candidateFilter === "backlog" ? "is-active" : ""}" data-cand-filter="backlog">待办池 (${buckets.candidates.filter((t) => t.status === "backlog").length})</button>
                          <button type="button" class="today-pill-btn ${candidateFilter === "scheduled" ? "is-active" : ""}" data-cand-filter="scheduled">后续排期 (${buckets.candidates.filter((t) => Boolean(t.start_date || t.due_date || t.planned_today)).length})</button>
                        </div>
                        <div class="today-cand-list">
                          ${
                            filteredCandidates.length
                              ? filteredCandidates
                                  .slice(0, 30)
                                  .map((t) => {
                                    const deferredTomorrow = t.planned_today && t.planned_today > today;
                                    const recLbl = formatRecurrenceLabel(t.recurrence);
                                    return `<div class="today-cand-row" data-td-open="${escapeHtml(t.id)}">
                                      <div class="today-cand-main">
                                        <span class="card-key">${escapeHtml(t.task_key)}</span>
                                        <span class="today-cand-title">${escapeHtml(t.title)}</span>
                                      </div>
                                      <div class="today-cand-right">
                                        ${allProjectsMode && t.project_name ? `<span class="proj-pill">${escapeHtml(t.project_name)}</span>` : ""}
                                        ${recLbl ? `<span class="meta-chip rec-chip">${ICONS.repeat}<span>${escapeHtml(recLbl)}</span></span>` : ""}
                                        ${deferredTomorrow ? `<span class="meta-chip">已推至 ${escapeHtml((t.planned_today || "").slice(5))}</span>` : ""}
                                        ${t.status === "backlog" ? `<span class="meta-chip">待办池</span>` : ""}
                                        <button type="button" class="btn btn-sm today-pull-btn" data-td-pull="${escapeHtml(t.id)}">${ICONS.plus}<span>今日</span></button>
                                      </div>
                                    </div>`;
                                  })
                                  .join("")
                              : `<div style="padding:10px;font-size:12px;color:var(--k-muted);text-align:center">当前筛选下暂无候选任务</div>`
                          }
                        </div>
                      </div>`
                    : ""
                }
              </section>`
            : ""
        }

        ${
          buckets.doneToday.length
            ? `<section class="today-section">
                <button type="button" class="today-collapse-head" id="kt-toggle-done">
                  <span style="display:inline-flex;align-items:center;gap:6px">
                    <span class="today-chev ${completedOpen ? "is-open" : ""}">${ICONS.chevRight}</span>
                    <span>今日已完成 (${buckets.doneToday.length})</span>
                  </span>
                </button>
                ${
                  completedOpen
                    ? `<div class="today-list" style="margin-top:6px">${buckets.doneToday.map((t) => renderTaskCard(t, "done")).join("")}</div>`
                    : ""
                }
              </section>`
            : ""
        }

        <footer class="today-finish-bar">
          <button type="button" class="btn btn-primary today-finish-btn" id="kt-finish-day">
            ${ICONS.moonCheck}
            <span>结束今日${unfinishedAll.length ? ` · 处理剩余 ${unfinishedAll.length} 项` : ""}</span>
          </button>
        </footer>
      </div>
    </div>
  `;

  // ---------------- Event Wiring ----------------
  const findTask = (id: string | undefined) => (id ? tasks.find((t) => t.id === id) : undefined);

  const quickInput = container.querySelector<HTMLInputElement>("#kt-quick-input");
  const previewEl = container.querySelector<HTMLElement>("#kt-parse-preview");

  const updateParsePreview = () => {
    if (!quickInput || !previewEl) return;
    const parsed = parseQuickInput(quickInput.value, today);
    if (parsed.chips.length > 0) {
      previewEl.style.display = "flex";
      previewEl.innerHTML =
        `<span style="color:var(--k-subtle)">已识别：</span>` +
        parsed.chips.map((c) => `<span class="meta-chip">${escapeHtml(c)}</span>`).join("");
    } else {
      previewEl.style.display = "none";
      previewEl.innerHTML = "";
    }
  };
  quickInput?.addEventListener("input", updateParsePreview);

  const submitQuickAdd = async () => {
    const raw = quickInput?.value.trim() || "";
    if (!raw) return;
    if (quickInput) quickInput.value = "";
    if (previewEl) {
      previewEl.style.display = "none";
      previewEl.innerHTML = "";
    }
    const parsed = parseQuickInput(raw, today);
    const finalTitle = parsed.title || raw;
    const targetPid = allProjectsMode ? quickProjectId || INBOX_PROJECT_ID : activeProject?.id || INBOX_PROJECT_ID;
    await opts.onQuickCreate({
      title: finalTitle,
      project_id: targetPid,
      priority: parsed.priority ?? quickPriority,
      estimate_minutes: parsed.estimate_minutes ?? quickEstimate,
      labels: parsed.labels,
      recurrence: parsed.recurrence ?? quickRecurrence,
      target_date: parsed.target_date,
    });
  };

  container.querySelector("#kt-morning-brief")?.addEventListener("click", () => {
    opts.onOpenMorningBrief?.();
  });

  container.querySelector("#kt-quick-add")?.addEventListener("click", () => void submitQuickAdd());
  quickInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void submitQuickAdd();
    }
  });
  container.querySelector<HTMLSelectElement>("#kt-quick-proj")?.addEventListener("change", (e) => {
    quickProjectId = (e.target as HTMLSelectElement).value;
  });
  container.querySelector<HTMLSelectElement>("#kt-quick-est")?.addEventListener("change", (e) => {
    quickEstimate = Number((e.target as HTMLSelectElement).value) || 0;
  });
  container.querySelector<HTMLSelectElement>("#kt-quick-prio")?.addEventListener("change", (e) => {
    quickPriority = (e.target as HTMLSelectElement).value as TaskPriority;
  });
  container.querySelector<HTMLSelectElement>("#kt-quick-rec")?.addEventListener("change", (e) => {
    quickRecurrence = (e.target as HTMLSelectElement).value || "";
  });

  container.querySelectorAll<HTMLButtonElement>("[data-td-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      preferredTimerMode = btn.dataset.tdMode === "stopwatch" ? "stopwatch" : "pomodoro";
      renderTodayView(container, opts);
    });
  });

  container.querySelector("#kt-stop-timer")?.addEventListener("click", () => void opts.onStopTimer());
  container.querySelector("#kt-start-break")?.addEventListener("click", () => void opts.onStartBreak(breakMinutes));
  container.querySelector("#kt-toggle-sound")?.addEventListener("click", () => void opts.onToggleSound(!timerSound));
  container.querySelector("#kt-postpone-overdue")?.addEventListener("click", () => void opts.onPostponeOverdue());

  container.querySelector("#kt-toggle-cand")?.addEventListener("click", () => {
    candidatesOpen = !showCandidatesOpen;
    renderTodayView(container, opts);
  });
  container.querySelectorAll<HTMLButtonElement>("[data-cand-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      candidateFilter = (btn.dataset.candFilter as "all" | "backlog" | "scheduled") || "all";
      candidatesOpen = true;
      renderTodayView(container, opts);
    });
  });

  container.querySelector("#kt-toggle-done")?.addEventListener("click", () => {
    completedOpen = !completedOpen;
    renderTodayView(container, opts);
  });

  container.querySelectorAll<HTMLButtonElement>("[data-td-check]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const task = findTask(btn.dataset.tdCheck);
      if (task) void opts.onToggleDone(task, task.status !== "done");
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-td-timer]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const task = findTask(btn.dataset.tdTimer);
      if (!task) return;
      if (runningTaskId === task.id && activeTimer && !isBreakRunning) {
        void opts.onStopTimer();
      } else {
        void opts.onToggleTimer(task, preferredTimerMode, pomodoroMinutes);
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-td-est]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const task = findTask(btn.dataset.tdEst);
      if (!task) return;
      const cur = task.estimate_minutes || 0;
      const idx = ESTIMATE_CYCLE.indexOf(cur);
      const nextMin = ESTIMATE_CYCLE[(idx + 1) % ESTIMATE_CYCLE.length];
      void opts.onCycleEstimate(task, nextMin);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-td-pull]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const task = findTask(btn.dataset.tdPull);
      if (task) void opts.onPullIntoToday(task);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-td-defer]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const task = findTask(btn.dataset.tdDefer);
      if (task) void opts.onDeferTomorrow(task);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-td-chat]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const task = findTask(btn.dataset.tdChat);
      if (task && opts.onSendToChat) opts.onSendToChat(task);
    });
  });

  container.querySelectorAll<HTMLElement>("[data-td-open]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("button, input, select")) return;
      if (el.dataset.tdOpen) opts.onOpenTask(el.dataset.tdOpen);
    });
    if (el.getAttribute("draggable") === "true") {
      el.addEventListener("dragstart", (ev) => {
        el.classList.add("is-dragging");
        ev.dataTransfer?.setData("text/plain", el.dataset.tdOpen || "");
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
      });
      el.addEventListener("dragend", () => {
        el.classList.remove("is-dragging");
        container.querySelectorAll(".week-day-cell.is-drop-target").forEach((c) => c.classList.remove("is-drop-target"));
      });
    }
  });

  // 7-day workload strip click-to-preview & drag-and-drop rescheduling
  container.querySelectorAll<HTMLButtonElement>("[data-wk-day]").forEach((cell) => {
    const iso = cell.dataset.wkDay || "";
    cell.addEventListener("click", () => {
      if (iso === today || selectedWeekDay === iso) {
        selectedWeekDay = null;
      } else {
        selectedWeekDay = iso;
      }
      renderTodayView(container, opts);
    });
    cell.addEventListener("dragover", (ev) => {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
      cell.classList.add("is-drop-target");
    });
    cell.addEventListener("dragleave", () => cell.classList.remove("is-drop-target"));
    cell.addEventListener("drop", (ev) => {
      ev.preventDefault();
      cell.classList.remove("is-drop-target");
      const taskId = ev.dataTransfer?.getData("text/plain") || "";
      const task = findTask(taskId);
      if (task && iso && opts.onRescheduleToDate) {
        void opts.onRescheduleToDate(task, iso);
      }
    });
  });

  container.querySelector("#kt-close-wk-preview")?.addEventListener("click", () => {
    selectedWeekDay = null;
    renderTodayView(container, opts);
  });

  container.querySelector("#kt-finish-day")?.addEventListener("click", () => {
    const liveSecs = focusSecondsToday + (activeTimer && !isBreakRunning ? elapsedSince(activeTimer.started_at) : 0);
    openFinishDayModal(document.body, {
      unfinished: unfinishedAll,
      doneCount: buckets.doneToday.length,
      focusSeconds: liveSecs,
      tomorrowIso,
      onConfirm: opts.onFinishDay,
    });
  });

  // ---------------- Live 1s In-Place Timer Tick ----------------
  if (activeTimer) {
    const startedAt = activeTimer.started_at;
    const mode = activeTimer.mode;
    const pomoSecs = activeTimer.pomodoro_minutes * 60;
    const taskBaseSpent = runningTask?.spent_seconds || 0;
    const taskEstMin = runningTask?.estimate_minutes || 0;
    const sessionKey = `${mode}:${activeTimer.task_id}:${startedAt}`;

    liveTickId = window.setInterval(() => {
      if (!container.isConnected) {
        if (liveTickId !== null) window.clearInterval(liveTickId);
        liveTickId = null;
        return;
      }
      const elap = elapsedSince(startedAt);
      const clockEl = container.querySelector<HTMLElement>("[data-timer-clock]");
      if (clockEl) {
        if (mode === "pomodoro" || mode === "break") {
          const rem = pomoSecs - elap;
          clockEl.textContent = formatClock(rem);
          clockEl.classList.toggle("is-overtime", rem < 0);
          if (rem <= 0 && notifiedSessionKey !== sessionKey) {
            notifiedSessionKey = sessionKey;
            if (mode === "break") {
              if (timerSound) playBreakEndChime();
              showToast("休息结束，准备进入下一轮专注！");
            } else {
              if (timerSound) playFocusCompleteChime();
              const brkBtn = container.querySelector<HTMLElement>("#kt-start-break");
              if (brkBtn) brkBtn.style.display = "inline-flex";
              showToast(`番茄钟完成！可点击「${breakMinutes}m休息」放松一下`);
            }
          }
        } else {
          clockEl.textContent = formatClock(elap);
        }
      }

      if (mode === "break") return;

      const workEl = container.querySelector<HTMLElement>("[data-timer-working]");
      if (workEl) {
        workEl.textContent = formatDurationShort(focusSecondsToday + elap);
      }

      if (hasAnyEstimate && taskEstMin > 0) {
        const remEl = container.querySelector<HTMLElement>("[data-timer-remaining]");
        if (remEl) {
          const delta = Math.min(elap, Math.max(0, taskEstMin * 60 - taskBaseSpent));
          remEl.textContent = `~${formatDurationShort(Math.max(0, baseRemainingSec - delta))}`;
        }
      }

      const taskSpentEl = container.querySelector<HTMLElement>(`[data-td-task-spent="${activeTimer.task_id}"]`);
      if (taskSpentEl) {
        const totalTaskSec = taskBaseSpent + elap;
        taskSpentEl.textContent =
          taskEstMin > 0
            ? `${formatDurationShort(totalTaskSec)} / ${formatMinutesShort(taskEstMin)}`
            : formatDurationShort(totalTaskSec);
      }

      const barEl = container.querySelector<HTMLElement>("[data-timer-bar]");
      if (barEl) {
        const pct =
          taskEstMin > 0
            ? Math.min(100, Math.round(((taskBaseSpent + elap) / (taskEstMin * 60)) * 100))
            : mode === "pomodoro"
              ? Math.min(100, Math.round((elap / pomoSecs) * 100))
              : Math.min(100, Math.round(((elap % 1800) / 1800) * 100));
        barEl.style.width = `${pct}%`;
      }
    }, 1000);
  }
}
