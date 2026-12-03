import { ICONS, priorityBadgeHtml, statusIcon } from "./icons.js";
import type { Task, TaskStatus } from "./types.js";
import { BOARD_STATUSES, STATUS_META } from "./types.js";
import { escapeHtml, formatDateRange, initials } from "./utils.js";

export interface ListOptions {
  tasks: Task[];
  mode: "list" | "backlog";
  onOpenTask: (taskId: string) => void;
  onQuickAdd: (status: TaskStatus) => void;
  onMoveToTodo: (task: Task) => Promise<void>;
  onScheduleToday: (task: Task) => Promise<void>;
}

export function renderListView(container: HTMLElement, opts: ListOptions): void {
  const { tasks, mode } = opts;

  if (mode === "backlog") {
    const backlogTasks = tasks.filter((t) => t.status === "backlog");
    if (!backlogTasks.length) {
      container.innerHTML = `<div class="empty-state">
        ${ICONS.list}
        <h3>待办池为空</h3>
        <p>把暂未进入当前迭代的想法或需求放入待办池，随时一键移入看板或排期到甘特图。</p>
        <button type="button" class="btn btn-primary" data-list-add="backlog">${ICONS.plus} 添加待办池任务</button>
      </div>`;
      container.querySelector("[data-list-add]")?.addEventListener("click", () => opts.onQuickAdd("backlog"));
      return;
    }

    container.innerHTML = `<div class="list-wrap">
      <div class="list-group">
        <div class="list-group-head">
          <div style="display:flex;align-items:center;gap:7px">
            ${statusIcon("backlog")}
            <span>待办池 Backlog</span>
            <span class="board-col-count">${backlogTasks.length}</span>
          </div>
          <button type="button" class="btn btn-sm" data-list-add="backlog">${ICONS.plus} 新建</button>
        </div>
        ${backlogTasks.map((t) => renderRowHtml(t, true)).join("")}
      </div>
    </div>`;
  } else {
    const groupsHtml = BOARD_STATUSES.map((st) => {
      const items = tasks.filter((t) => t.status === st);
      const meta = STATUS_META[st];
      return `<div class="list-group">
        <div class="list-group-head">
          <div style="display:flex;align-items:center;gap:7px">
            ${statusIcon(st)}
            <span>${escapeHtml(meta.label)}</span>
            <span class="board-col-count">${items.length}</span>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-list-add="${st}">${ICONS.plus} 新建</button>
        </div>
        ${
          items.length
            ? items.map((t) => renderRowHtml(t, false)).join("")
            : `<div style="padding:10px 12px;font-size:12px;color:var(--k-subtle)">暂无任务</div>`
        }
      </div>`;
    }).join("");
    container.innerHTML = `<div class="list-wrap">${groupsHtml}</div>`;
  }

  container.querySelectorAll<HTMLElement>("[data-row-id]").forEach((row) => {
    row.addEventListener("click", (e) => {
      const moveBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-move-todo]");
      if (moveBtn) {
        e.stopPropagation();
        const task = tasks.find((t) => t.id === moveBtn.dataset.moveTodo);
        if (task) void opts.onMoveToTodo(task);
        return;
      }
      const schedBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-sched-today]");
      if (schedBtn) {
        e.stopPropagation();
        const task = tasks.find((t) => t.id === schedBtn.dataset.schedToday);
        if (task) void opts.onScheduleToday(task);
        return;
      }
      if (row.dataset.rowId) opts.onOpenTask(row.dataset.rowId);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-list-add]").forEach((btn) => {
    btn.addEventListener("click", () => opts.onQuickAdd(btn.dataset.listAdd as TaskStatus));
  });
}

function renderRowHtml(t: Task, isBacklog: boolean): string {
  const labelsHtml = t.labels
    .map(
      (l) =>
        `<span class="meta-chip"><span class="label-dot" style="background:${escapeHtml(l.color)}"></span>${escapeHtml(l.name)}</span>`
    )
    .join("");
  const dateText = formatDateRange(t.start_date, t.due_date);

  return `<div class="list-row" data-row-id="${escapeHtml(t.id)}">
    ${statusIcon(t.status)}
    <span class="card-key" style="min-width:62px">${escapeHtml(t.task_key)}</span>
    <span class="list-row-title">${escapeHtml(t.title)}</span>
    ${priorityBadgeHtml(t.priority)}
    ${labelsHtml}
    <span class="meta-chip">${ICONS.calendar}<span>${escapeHtml(dateText)}</span></span>
    ${
      isBacklog
        ? `<button type="button" class="btn btn-sm" data-move-todo="${escapeHtml(t.id)}">移入待办</button>`
        : !t.start_date && !t.due_date
          ? `<button type="button" class="btn btn-sm" data-sched-today="${escapeHtml(t.id)}">排期今天</button>`
          : ""
    }
    <span class="avatar" title="${escapeHtml(t.assignee || "未分配")}">${escapeHtml(initials(t.assignee))}</span>
  </div>`;
}
