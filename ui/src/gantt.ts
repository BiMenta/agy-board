import { ICONS } from "./icons.js";
import type { Task } from "./types.js";
import { STATUS_META } from "./types.js";
import {
  addDays,
  diffDays,
  escapeHtml,
  formatDateRange,
  formatMonthShort,
  formatShortDate,
  isWeekend,
  parseIsoDate,
} from "./utils.js";

export interface GanttOptions {
  tasks: Task[];
  today: string;
  windowStart: string;
  windowDays: number;
  dayWidth: number;
  barStyle: "kaneo" | "status";
  showTaskRail: boolean;
  railWidth: number;
  showDependencies: boolean;
  showProjectBadge?: boolean;
  compact?: boolean;
  emptyHint?: string;
  onShiftWindow: (deltaDays: number) => void;
  onSetWindowStart: (iso: string) => void;
  onJumpToday: () => void;
  onChangeDayWidth: (width: number) => void;
  onToggleBarStyle: () => void;
  onToggleRail: () => void;
  onOpenTask: (taskId: string) => void;
  onUpdateDates: (task: Task, startDate: string, dueDate: string) => Promise<void>;
  onScheduleToday: (task: Task) => Promise<void>;
  onCreateTask: () => void;
  onOpenSessions?: () => void;
  onScanWorkspace?: () => void;
}

type DragKind = "move" | "start" | "end";

function getTaskBounds(task: Task): { start: string; end: string } | null {
  const s = task.start_date || task.due_date;
  const e = task.due_date || task.start_date;
  if (!s || !e) return null;
  return s <= e ? { start: s, end: e } : { start: e, end: s };
}

export function renderGanttView(container: HTMLElement, opts: GanttOptions): { scrollToDate: (iso: string) => void } {
  const {
    tasks,
    today,
    windowStart,
    windowDays,
    dayWidth,
    barStyle,
    showTaskRail,
    railWidth,
    showDependencies,
    showProjectBadge = false,
    compact = false,
    emptyHint,
  } = opts;

  const scheduled = tasks
    .filter((t) => Boolean(t.start_date || t.due_date))
    .sort((a, b) => {
      const ba = getTaskBounds(a)!;
      const bb = getTaskBounds(b)!;
      if (ba.start !== bb.start) return ba.start.localeCompare(bb.start);
      return a.number - b.number;
    });
  const unscheduled = tasks.filter((t) => !t.start_date && !t.due_date);

  const days: string[] = [];
  for (let i = 0; i < windowDays; i++) {
    days.push(addDays(windowStart, i));
  }
  const windowEnd = days[days.length - 1];
  const trackWidth = days.length * dayWidth;
  const effectiveRailWidth = showTaskRail ? railWidth : 0;
  const rowHeight = compact ? 48 : 58;

  // Build day headers
  const dayHeadersHtml = days
    .map((iso, idx) => {
      const dt = parseIsoDate(iso);
      const dayNum = dt.getDate();
      const showMonth = dayNum === 1 || idx === 0;
      const wknd = isWeekend(iso);
      const isToday = iso === today;
      return `<div class="gantt-day-cell ${wknd ? "is-weekend" : ""} ${isToday ? "is-today" : ""}" data-day="${iso}" style="width:${dayWidth}px">
        ${showMonth ? `<span class="gantt-day-month">${escapeHtml(formatMonthShort(iso))}</span>` : ""}
        <span class="gantt-day-num">${dayNum}</span>
      </div>`;
    })
    .join("");

  const bgColsHtml = days
    .map((iso) => {
      const wknd = isWeekend(iso);
      const isToday = iso === today;
      return `<div class="gantt-grid-col ${wknd ? "is-weekend" : ""} ${isToday ? "is-today" : ""}" style="width:${dayWidth}px"></div>`;
    })
    .join("");

  // Precompute bar geometry for SVG dependency paths
  const barGeom = new Map<string, { rowIdx: number; left: number; width: number }>();

  const rowsHtml = scheduled
    .map((task, rowIdx) => {
      const bounds = getTaskBounds(task)!;
      const startIdx = diffDays(bounds.start, windowStart);
      const endIdx = diffDays(bounds.end, windowStart);
      const clampedStart = Math.max(0, startIdx);
      const clampedEnd = Math.min(days.length - 1, endIdx);
      const visible = endIdx >= 0 && startIdx <= days.length - 1;

      const leftPx = startIdx * dayWidth + 3;
      const spanDays = Math.max(1, endIdx - startIdx + 1);
      const widthPx = Math.max(dayWidth - 6, spanDays * dayWidth - 6);
      if (visible) {
        barGeom.set(task.id, {
          rowIdx,
          left: Math.max(0, clampedStart * dayWidth + 3),
          width: Math.max(dayWidth - 6, (clampedEnd - clampedStart + 1) * dayWidth - 6),
        });
      }

      const toneCls = barStyle === "status" ? `tone-${task.status}` : "";
      const compactCls = widthPx < 82 ? "is-compact" : "";
      const tinyCls = widthPx < 46 ? "is-tiny" : "";
      const stMeta = STATUS_META[task.status];
      const assigneePart = task.assignee ? ` · ${escapeHtml(task.assignee)}` : "";
      const barTop = compact ? 7 : 10;
      const barHeight = compact ? 34 : 38;

      const railHtml = showTaskRail
        ? `<div class="gantt-rail-cell" data-open-task="${escapeHtml(task.id)}" style="width:${railWidth}px">
            <div class="gantt-rail-meta">
              <span class="gantt-rail-status st-${task.status}">${escapeHtml(stMeta.en)}</span>
              <span class="gantt-rail-key">${escapeHtml(task.task_key)}</span>
              ${
                showProjectBadge && task.project_name
                  ? `<span class="proj-pill"><span class="sb-dot" style="width:6px;height:6px;background:${escapeHtml(task.project_color || "#18181b")}"></span>${escapeHtml(task.project_name)}</span>`
                  : ""
              }
            </div>
            <div class="gantt-rail-title" title="${escapeHtml(task.title)}">${escapeHtml(task.title)}</div>
            ${
              compact
                ? ""
                : `<div class="gantt-rail-dates" data-scroll-date="${escapeHtml(bounds.start)}" title="点击定位到甘特图">${escapeHtml(
                    formatDateRange(bounds.start, bounds.end)
                  )}${assigneePart}</div>`
            }
          </div>`
        : "";

      const barHtml = visible
        ? `<div class="gantt-bar ${toneCls} ${compactCls} ${tinyCls}"
              data-bar-task="${escapeHtml(task.id)}"
              data-start="${escapeHtml(bounds.start)}"
              data-end="${escapeHtml(bounds.end)}"
              title="${escapeHtml(task.task_key)} · ${escapeHtml(task.title)} (${escapeHtml(formatDateRange(bounds.start, bounds.end))})"
              style="left:${leftPx}px;width:${widthPx}px;top:${barTop}px;height:${barHeight}px">
            <div class="gantt-handle gantt-handle-start" data-drag-kind="start" title="拖动调整开始日期"></div>
            <span class="gantt-bar-label">${escapeHtml(task.title)}</span>
            <div class="gantt-handle gantt-handle-end" data-drag-kind="end" title="拖动调整截止日期"></div>
          </div>`
        : "";

      return `<div class="gantt-row" style="height:${rowHeight}px">
        ${railHtml}
        <div class="gantt-track" style="width:${trackWidth}px">${barHtml}</div>
      </div>`;
    })
    .join("");

  // Dependency elbow paths SVG
  let depSvgHtml = "";
  if (showDependencies && scheduled.length > 1) {
    const paths: string[] = [];
    for (const task of scheduled) {
      const target = barGeom.get(task.id);
      if (!target || !task.blocked_by.length) continue;
      for (const depId of task.blocked_by) {
        const src = barGeom.get(depId);
        if (!src) continue;
        const x1 = effectiveRailWidth + src.left + src.width;
        const y1 = src.rowIdx * rowHeight + rowHeight / 2;
        const x2 = effectiveRailWidth + target.left;
        const y2 = target.rowIdx * rowHeight + rowHeight / 2;
        const midX = x2 >= x1 + 14 ? x1 + (x2 - x1) / 2 : x1 + 12;
        const d =
          x2 >= x1 + 14
            ? `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`
            : `M ${x1} ${y1} H ${x1 + 10} V ${(y1 + y2) / 2} H ${x2 - 10} V ${y2} H ${x2}`;
        paths.push(
          `<path d="${d}" fill="none" stroke="var(--k-subtle)" stroke-width="1.35" stroke-dasharray="3 2" marker-end="url(#k-arrow)"/>`
        );
      }
    }
    if (paths.length) {
      const totalHeight = scheduled.length * rowHeight;
      depSvgHtml = `<svg class="gantt-dep-svg" width="${effectiveRailWidth + trackWidth}" height="${totalHeight}">
        <defs>
          <marker id="k-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--k-subtle)"/>
          </marker>
        </defs>
        ${paths.join("")}
      </svg>`;
    }
  }

  const unscheduledHtml = unscheduled.length
    ? `<div class="unscheduled-tray">
        <span class="unscheduled-label">未排期 (${unscheduled.length})：</span>
        ${unscheduled
          .map(
            (t) => `<button type="button" class="unscheduled-chip" data-schedule-today="${escapeHtml(t.id)}" title="点击将「${escapeHtml(t.title)}」排期到今天">
              <span>${escapeHtml(t.task_key)}</span>
              <span>${escapeHtml(t.title)}</span>
              <span style="color:var(--k-muted)">+ 排期</span>
            </button>`
          )
          .join("")}
      </div>`
    : "";

  const bodyContent = scheduled.length
    ? `<div class="gantt-scroll" id="k-gantt-scroll">
        <div class="gantt-canvas" style="width:${effectiveRailWidth + trackWidth}px">
          <div class="gantt-header">
            ${
              showTaskRail
                ? `<div class="gantt-rail-head" style="width:${railWidth}px"><span>TASK · 任务</span><span>${scheduled.length}</span></div>`
                : ""
            }
            <div class="gantt-days-head" style="width:${trackWidth}px">${dayHeadersHtml}</div>
          </div>
          <div class="gantt-body">
            <div class="gantt-grid-bg" style="left:${effectiveRailWidth}px;width:${trackWidth}px">${bgColsHtml}</div>
            ${depSvgHtml}
            ${rowsHtml}
          </div>
        </div>
      </div>`
    : `<div class="empty-state">
        ${ICONS.calendar}
        <h3>暂无已排期任务</h3>
        <p>${escapeHtml(emptyHint || "新建排期任务，或从「会话动态」/「扫描工作区待办」一键将 Antigravity 项目进度导入甘特图。")}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:4px">
          <button type="button" class="btn btn-primary" data-gantt-new-task>${ICONS.plus} 新建排期任务</button>
          ${opts.onScanWorkspace ? `<button type="button" class="btn" data-gantt-scan>${ICONS.scan} 扫描工作区待办</button>` : ""}
          ${opts.onOpenSessions ? `<button type="button" class="btn" data-gantt-sessions>${ICONS.chat} 从会话导入</button>` : ""}
        </div>
      </div>`;

  container.innerHTML = `
    <div class="gantt-root">
      <div class="gantt-toolbar">
        <div class="gantt-nav">
          <button type="button" class="btn btn-icon" data-shift="-14" title="上一周期">${ICONS.chevLeft}</button>
          <div class="date-range-pill">
            <input type="date" id="k-window-start" value="${escapeHtml(windowStart)}" aria-label="开始日期" />
            <span class="date-range-end">– ${escapeHtml(formatShortDate(windowEnd))}</span>
          </div>
          <button type="button" class="btn btn-icon" data-shift="14" title="下一周期">${ICONS.chevRight}</button>
          <button type="button" class="btn" data-jump-today>${ICONS.calendar}<span>回到今天</span></button>
        </div>
        <div class="gantt-nav">
          ${
            compact
              ? `<button type="button" class="btn btn-sm" data-toggle-rail>${showTaskRail ? "隐藏任务列" : "显示任务列"}</button>`
              : `<div class="seg" title="时间轴缩放">
                  <button type="button" class="seg-btn ${dayWidth === 34 ? "is-active" : ""}" data-zoom="34">紧凑</button>
                  <button type="button" class="seg-btn ${dayWidth === 44 ? "is-active" : ""}" data-zoom="44">标准</button>
                  <button type="button" class="seg-btn ${dayWidth === 58 ? "is-active" : ""}" data-zoom="58">宽松</button>
                </div>`
          }
          <button type="button" class="btn btn-sm" data-toggle-bar-style title="切换 Kaneo 极简灰 / 状态着色">
            ${barStyle === "kaneo" ? "极简灰" : "状态色"}
          </button>
        </div>
      </div>
      ${bodyContent}
      ${unscheduledHtml}
    </div>
  `;

  const scrollEl = container.querySelector<HTMLElement>("#k-gantt-scroll");

  const scrollToDate = (iso: string) => {
    if (!scrollEl) return;
    const idx = diffDays(iso, windowStart);
    const targetX = Math.max(0, idx * dayWidth - scrollEl.clientWidth * 0.25);
    scrollEl.scrollTo({ left: targetX, behavior: "smooth" });
  };

  // Wire toolbar events
  container.querySelectorAll<HTMLButtonElement>("[data-shift]").forEach((btn) => {
    btn.addEventListener("click", () => opts.onShiftWindow(Number(btn.dataset.shift || 0)));
  });
  container.querySelector<HTMLInputElement>("#k-window-start")?.addEventListener("change", (e) => {
    const val = (e.target as HTMLInputElement).value;
    if (val) opts.onSetWindowStart(val);
  });
  container.querySelector("[data-jump-today]")?.addEventListener("click", () => opts.onJumpToday());
  container.querySelector("[data-toggle-bar-style]")?.addEventListener("click", () => opts.onToggleBarStyle());
  container.querySelector("[data-toggle-rail]")?.addEventListener("click", () => opts.onToggleRail());
  container.querySelector("[data-gantt-new-task]")?.addEventListener("click", () => opts.onCreateTask());
  container.querySelector("[data-gantt-scan]")?.addEventListener("click", () => opts.onScanWorkspace?.());
  container.querySelector("[data-gantt-sessions]")?.addEventListener("click", () => opts.onOpenSessions?.());
  container.querySelectorAll<HTMLButtonElement>("[data-zoom]").forEach((btn) => {
    btn.addEventListener("click", () => opts.onChangeDayWidth(Number(btn.dataset.zoom || 44)));
  });

  // Wire rail open & scroll-to-date clicks
  container.querySelectorAll<HTMLElement>("[data-open-task]").forEach((el) => {
    el.addEventListener("click", (e) => {
      const dateLink = (e.target as HTMLElement).closest<HTMLElement>("[data-scroll-date]");
      if (dateLink?.dataset.scrollDate) {
        e.stopPropagation();
        scrollToDate(dateLink.dataset.scrollDate);
        return;
      }
      if (el.dataset.openTask) opts.onOpenTask(el.dataset.openTask);
    });
  });

  // Wire unscheduled quick schedule
  container.querySelectorAll<HTMLButtonElement>("[data-schedule-today]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const task = tasks.find((t) => t.id === btn.dataset.scheduleToday);
      if (task) void opts.onScheduleToday(task);
    });
  });

  // Wire Kaneo pointer drag (move + start/end resize handles)
  const taskMap = new Map(scheduled.map((t) => [t.id, t]));
  container.querySelectorAll<HTMLElement>("[data-bar-task]").forEach((bar) => {
    bar.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      const taskId = bar.dataset.barTask || "";
      const task = taskMap.get(taskId);
      if (!task) return;
      const handleEl = (ev.target as HTMLElement).closest<HTMLElement>("[data-drag-kind]");
      const kind: DragKind = (handleEl?.dataset.dragKind as DragKind) || "move";
      const origStart = bar.dataset.start || today;
      const origEnd = bar.dataset.end || origStart;
      const origStartIdx = diffDays(origStart, windowStart);
      const origEndIdx = diffDays(origEnd, windowStart);
      const startX = ev.clientX;
      let moved = false;
      let curStart = origStart;
      let curEnd = origEnd;

      const tip = document.createElement("div");
      tip.className = "gantt-drag-tip";
      tip.style.display = "none";
      document.body.append(tip);

      bar.setPointerCapture(ev.pointerId);

      const onMove = (me: PointerEvent) => {
        const dx = me.clientX - startX;
        if (!moved && Math.abs(dx) < 4) return;
        moved = true;
        bar.classList.add("is-dragging");
        const deltaDays = Math.round(dx / dayWidth);
        let nextStartIdx = origStartIdx;
        let nextEndIdx = origEndIdx;

        if (kind === "move") {
          nextStartIdx = origStartIdx + deltaDays;
          nextEndIdx = origEndIdx + deltaDays;
        } else if (kind === "start") {
          nextStartIdx = Math.min(origEndIdx, origStartIdx + deltaDays);
        } else {
          nextEndIdx = Math.max(origStartIdx, origEndIdx + deltaDays);
        }

        curStart = addDays(windowStart, nextStartIdx);
        curEnd = addDays(windowStart, nextEndIdx);
        const leftPx = nextStartIdx * dayWidth + 3;
        const widthPx = Math.max(dayWidth - 6, (nextEndIdx - nextStartIdx + 1) * dayWidth - 6);
        bar.style.left = `${leftPx}px`;
        bar.style.width = `${widthPx}px`;

        tip.style.display = "block";
        tip.style.left = `${Math.min(window.innerWidth - 150, me.clientX + 12)}px`;
        tip.style.top = `${Math.max(8, me.clientY - 34)}px`;
        tip.textContent = formatDateRange(curStart, curEnd);
      };

      const onUp = () => {
        bar.removeEventListener("pointermove", onMove);
        bar.removeEventListener("pointerup", onUp);
        bar.removeEventListener("pointercancel", onUp);
        bar.classList.remove("is-dragging");
        tip.remove();

        if (!moved) {
          opts.onOpenTask(task.id);
          return;
        }
        if (curStart !== origStart || curEnd !== origEnd) {
          void opts.onUpdateDates(task, curStart, curEnd);
        }
      };

      bar.addEventListener("pointermove", onMove);
      bar.addEventListener("pointerup", onUp);
      bar.addEventListener("pointercancel", onUp);
    });
  });

  return { scrollToDate };
}
