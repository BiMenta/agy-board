import { ICONS, priorityBadgeHtml, statusIcon } from "./icons.js";
import type { Task, TaskStatus } from "./types.js";
import { BOARD_STATUSES, STATUS_META } from "./types.js";
import { escapeHtml, formatRelativeDue, formatShortDate, initials } from "./utils.js";

export interface BoardOptions {
  tasks: Task[];
  today: string;
  onOpenTask: (taskId: string) => void;
  onQuickAdd: (status: TaskStatus) => void;
  onMoveTask: (taskId: string, newStatus: TaskStatus) => Promise<void>;
}

export function renderBoardView(container: HTMLElement, opts: BoardOptions): void {
  const { tasks, today } = opts;

  const colsHtml = BOARD_STATUSES.map((status) => {
    const colTasks = tasks
      .filter((t) => t.status === status)
      .sort((a, b) => a.position - b.position);
    const meta = STATUS_META[status];

    const cardsHtml = colTasks
      .map((t) => {
        const due = formatRelativeDue(t.due_date, today);
        const doneSub = t.subtasks.filter((s) => s.done).length;
        const subChip = t.subtasks.length
          ? `<span class="meta-chip">${ICONS.checkSquare}<span>${doneSub}/${t.subtasks.length}</span></span>`
          : "";
        const dueChip = due
          ? status === "done" && due.overdue
            ? `<span class="meta-chip">${ICONS.calendar}<span>${escapeHtml(formatShortDate(t.due_date))}</span></span>`
            : `<span class="meta-chip ${due.overdue ? "is-overdue" : ""}">${ICONS.calendar}<span>${escapeHtml(due.text)}</span></span>`
          : "";
        const labelsHtml = t.labels
          .map(
            (l) =>
              `<span class="meta-chip"><span class="label-dot" style="background:${escapeHtml(l.color)}"></span><span>${escapeHtml(l.name)}</span></span>`
          )
          .join("");

        return `<article class="task-card" draggable="true" data-card-id="${escapeHtml(t.id)}">
          <div class="card-top">
            <span class="card-key">${escapeHtml(t.task_key)}</span>
            <span class="avatar" title="${escapeHtml(t.assignee || "未分配")}">${escapeHtml(initials(t.assignee))}</span>
          </div>
          <div class="card-title">${escapeHtml(t.title)}</div>
          <div class="card-meta">
            ${priorityBadgeHtml(t.priority)}
            ${dueChip}
            ${subChip}
            ${labelsHtml}
          </div>
        </article>`;
      })
      .join("");

    return `<section class="board-col" data-drop-status="${status}">
      <header class="board-col-head">
        <div class="board-col-title">
          ${statusIcon(status)}
          <span>${escapeHtml(meta.label)}</span>
          <span class="board-col-count">${colTasks.length}</span>
        </div>
        <button type="button" class="btn btn-ghost btn-icon" data-col-add="${status}" title="新建「${escapeHtml(meta.label)}」任务">${ICONS.plus}</button>
      </header>
      <div class="board-col-body">
        ${cardsHtml || `<div style="padding:18px 8px;text-align:center;font-size:11.5px;color:var(--k-subtle)">拖拽任务到此处</div>`}
      </div>
    </section>`;
  }).join("");

  container.innerHTML = `<div class="board-wrap">${colsHtml}</div>`;

  // Click card & quick add
  container.querySelectorAll<HTMLElement>("[data-card-id]").forEach((card) => {
    card.addEventListener("click", () => {
      if (card.dataset.cardId) opts.onOpenTask(card.dataset.cardId);
    });
    card.addEventListener("dragstart", (ev) => {
      card.classList.add("is-dragging");
      ev.dataTransfer?.setData("text/plain", card.dataset.cardId || "");
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
    });
    card.addEventListener("dragend", () => {
      card.classList.remove("is-dragging");
      container.querySelectorAll(".board-col.is-dragover").forEach((c) => c.classList.remove("is-dragover"));
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-col-add]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      opts.onQuickAdd(btn.dataset.colAdd as TaskStatus);
    });
  });

  container.querySelectorAll<HTMLElement>("[data-drop-status]").forEach((col) => {
    col.addEventListener("dragover", (ev) => {
      ev.preventDefault();
      col.classList.add("is-dragover");
    });
    col.addEventListener("dragleave", () => {
      col.classList.remove("is-dragover");
    });
    col.addEventListener("drop", (ev) => {
      ev.preventDefault();
      col.classList.remove("is-dragover");
      const taskId = ev.dataTransfer?.getData("text/plain");
      const newStatus = col.dataset.dropStatus as TaskStatus;
      if (taskId && newStatus) {
        void opts.onMoveTask(taskId, newStatus);
      }
    });
  });
}
