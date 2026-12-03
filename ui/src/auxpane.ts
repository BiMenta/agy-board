import { App } from "@modelcontextprotocol/ext-apps";
import { openTaskDrawer } from "./drawer.js";
import { renderGanttView } from "./gantt.js";
import { ICONS, priorityBadgeHtml, statusIcon } from "./icons.js";
import { openProjectModal } from "./modals.js";
import { KANEO_BASE_CSS } from "./styles.js";
import type { Project, Snapshot, Task, TaskStatus, ViewMode } from "./types.js";
import { ALL_STATUSES, STATUS_META } from "./types.js";
import {
  addDays,
  applyThemeFromContext,
  buildAgentPrompt,
  copyText,
  escapeHtml,
  extractStructuredPayload,
  formatDateRange,
  formatRelativeDue,
  showToast,
} from "./utils.js";

const styleEl = document.createElement("style");
styleEl.textContent = KANEO_BASE_CSS;
document.head.append(styleEl);

const root = document.getElementById("app") as HTMLDivElement;
const app = new App({ name: "项目甘特图 · Kaneo", version: "1.0.0" }, {});

let snap: Snapshot | null = null;
let viewMode: ViewMode = "gantt";
let barStyle: "kaneo" | "status" = "kaneo";
let showRail = true;
let windowStart = "";
let didInitialScroll = false;
let openDrawerTaskId: string | null = null;

function activeProject(): Project | null {
  if (!snap) return null;
  return snap.projects.find((p) => p.id === snap!.active_project_id) || snap.projects[0] || null;
}

async function callAppTool<T = Snapshot>(name: string, args: Record<string, unknown> = {}): Promise<T | null> {
  const res = await app.callServerTool({ name, arguments: args });
  if ((res as any)?.isError) {
    throw new Error((res as any)?.content?.[0]?.text || "操作失败");
  }
  return extractStructuredPayload<T>(res);
}

function applySnapshot(next: Snapshot | null, preserveWindow = true): void {
  if (!next) return;
  snap = next;
  if (!windowStart || !preserveWindow) {
    windowStart = addDays(next.today, -5);
  }
  if (next.preferences?.bar_style === "status" || next.preferences?.bar_style === "kaneo") {
    barStyle = next.preferences.bar_style;
  }
  if (next.requested_view === "gantt" || next.requested_view === "list" || next.requested_view === "board") {
    viewMode = next.requested_view;
  }
  renderAll();
}

async function refresh(projectId?: string): Promise<void> {
  try {
    const data = await callAppTool<Snapshot>("kaneo_app_bootstrap", projectId ? { project_id: projectId } : {});
    if (data) applySnapshot(data, true);
  } catch {
    // ignore transient errors
  }
}

async function sendTaskToChat(task: Task): Promise<void> {
  const caps = (app.getHostCapabilities?.() || {}) as Record<string, unknown>;
  const prompt = buildAgentPrompt(task, activeProject());
  if (caps.message) {
    try {
      await app.sendMessage({ role: "user", content: [{ type: "text", text: prompt }] });
      showToast(`已发送 ${task.task_key} 给对话 Agent`);
      return;
    } catch (err) {
      showToast(`发送失败：${err instanceof Error ? err.message : String(err)}`);
      return;
    }
  }
  await copyText(prompt);
  showToast("已复制任务指令");
}

async function attachTaskContext(task: Task): Promise<void> {
  const caps = (app.getHostCapabilities?.() || {}) as Record<string, unknown>;
  const prompt = buildAgentPrompt(task, activeProject());
  if (caps.updateModelContext) {
    try {
      await app.updateModelContext({ content: [{ type: "text", text: prompt }] });
      showToast(`已将 ${task.task_key} 附加到下条对话`);
      return;
    } catch {
      // fall through
    }
  }
  await copyText(prompt);
  showToast("已复制任务上下文");
}

function openDrawerFor(taskId: string): void {
  if (!snap) return;
  const task = snap.tasks.find((t) => t.id === taskId);
  if (!task) return;
  openDrawerTaskId = taskId;
  openTaskDrawer(document.body, {
    app,
    task,
    project: activeProject(),
    allTasks: snap.tasks,
    labelPalette: snap.label_palette,
    onClose: () => {
      openDrawerTaskId = null;
    },
    onSave: async (tid, patch) => {
      const next = await callAppTool<Snapshot>("kaneo_app_save_task", { task_id: tid, ...patch });
      if (next) applySnapshot(next, true);
    },
    onDelete: async (tid) => {
      const next = await callAppTool<Snapshot>("kaneo_app_delete_task", {
        task_id: tid,
        project_id: snap?.active_project_id,
      });
      if (next) {
        applySnapshot(next, true);
        showToast("已删除任务");
      }
    },
  });
}

function renderCompactTasks(container: HTMLElement): void {
  if (!snap) return;
  const tasks = snap.tasks;
  const caps = (app.getHostCapabilities?.() || {}) as Record<string, unknown>;
  const canMsg = Boolean(caps.message);
  const canCtx = Boolean(caps.updateModelContext);

  const statuses: TaskStatus[] = viewMode === "board" ? ["in_progress", "in_review", "todo", "done", "backlog"] : ALL_STATUSES;
  const groupsHtml = statuses
    .map((st) => {
      const items = tasks.filter((t) => t.status === st);
      if (!items.length) return "";
      const meta = STATUS_META[st];
      return `
        <div style="display:flex;flex-direction:column;gap:6px">
          <div style="display:flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;color:var(--k-muted);padding:2px 2px">
            ${statusIcon(st, 13)}
            <span>${escapeHtml(meta.label)}</span>
            <span>(${items.length})</span>
          </div>
          ${items
            .map((t) => {
              const due = formatRelativeDue(t.due_date, snap!.today);
              return `<div class="aux-task-item" data-aux-open="${escapeHtml(t.id)}">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                  <span class="card-key">${escapeHtml(t.task_key)}</span>
                  <div style="display:flex;align-items:center;gap:4px">
                    ${priorityBadgeHtml(t.priority)}
                    ${
                      due
                        ? `<span class="meta-chip ${due.overdue ? "is-overdue" : ""}">${escapeHtml(due.text)}</span>`
                        : `<span style="font-size:11px;color:var(--k-subtle)">${escapeHtml(formatDateRange(t.start_date, t.due_date))}</span>`
                    }
                  </div>
                </div>
                <div style="font-size:12.5px;font-weight:550">${escapeHtml(t.title)}</div>
                <div class="aux-task-actions">
                  <select class="filter-select" data-aux-status="${escapeHtml(t.id)}" style="height:22px;font-size:11px;padding:0 5px">
                    ${ALL_STATUSES.map(
                      (opt) => `<option value="${opt}" ${t.status === opt ? "selected" : ""}>${escapeHtml(STATUS_META[opt].label)}</option>`
                    ).join("")}
                  </select>
                  <div style="display:flex;gap:4px">
                    ${
                      canCtx
                        ? `<button type="button" class="btn btn-ghost btn-sm" data-aux-ctx="${escapeHtml(t.id)}" title="附加到下条对话上下文">${ICONS.paperclip}</button>`
                        : ""
                    }
                    <button type="button" class="btn btn-sm" data-aux-send="${escapeHtml(t.id)}" title="${canMsg ? "直接发给当前对话 Agent 处理" : "复制任务指令"}">
                      ${ICONS.spark}<span>${canMsg ? "发给对话" : "复制"}</span>
                    </button>
                  </div>
                </div>
              </div>`;
            })
            .join("")}
        </div>
      `;
    })
    .filter(Boolean)
    .join("");

  container.innerHTML = `<div class="aux-board-wrap">${
    groupsHtml || `<div class="empty-state"><h3>暂无任务</h3><p>在上方输入框直接回车添加任务。</p></div>`
  }</div>`;

  container.querySelectorAll<HTMLElement>("[data-aux-open]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("button, select")) return;
      if (el.dataset.auxOpen) openDrawerFor(el.dataset.auxOpen);
    });
  });

  container.querySelectorAll<HTMLSelectElement>("[data-aux-status]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const tid = sel.dataset.auxStatus || "";
      const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
        task_id: tid,
        status: sel.value,
      });
      if (next) applySnapshot(next, true);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-aux-send]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const task = snap?.tasks.find((t) => t.id === btn.dataset.auxSend);
      if (task) void sendTaskToChat(task);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-aux-ctx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const task = snap?.tasks.find((t) => t.id === btn.dataset.auxCtx);
      if (task) void attachTaskContext(task);
    });
  });
}

function renderAll(): void {
  if (!snap) {
    root.innerHTML = `<div class="empty-state"><p>正在加载项目甘特图...</p></div>`;
    return;
  }

  const proj = activeProject();

  root.innerHTML = `
    <div class="aux-shell">
      <header class="aux-header">
        <div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">
          <select class="filter-select" id="ka-proj" style="max-width:170px;font-weight:600">
            ${snap.projects
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.id)}" ${p.id === proj?.id ? "selected" : ""}>${escapeHtml(p.name)} (${escapeHtml(p.key)})</option>`
              )
              .join("")}
          </select>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" id="ka-new-proj" title="新建项目">${ICONS.plus}</button>
        </div>

        <div style="display:flex;align-items:center;gap:5px">
          <div class="seg">
            <button type="button" class="seg-btn ${viewMode === "gantt" ? "is-active" : ""}" data-ka-view="gantt">${ICONS.gantt}<span>甘特</span></button>
            <button type="button" class="seg-btn ${viewMode !== "gantt" ? "is-active" : ""}" data-ka-view="list">${ICONS.list}<span>任务</span></button>
          </div>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" id="ka-refresh" title="刷新">${ICONS.refresh}</button>
        </div>
      </header>

      <div class="aux-quick-add">
        <input id="ka-quick-input" placeholder="快速添加任务（回车即排期到今天）..." />
        <button type="button" class="btn btn-primary btn-sm" id="ka-quick-btn">添加</button>
      </div>

      <main id="ka-content" style="flex:1;min-height:0;display:flex;flex-direction:column"></main>
    </div>
  `;

  root.querySelector<HTMLSelectElement>("#ka-proj")?.addEventListener("change", async (e) => {
    const pid = (e.target as HTMLSelectElement).value;
    didInitialScroll = false;
    await callAppTool("kaneo_app_set_prefs", { patch: { active_project_id: pid } }).catch(() => {});
    await refresh(pid);
  });

  root.querySelector("#ka-new-proj")?.addEventListener("click", () => {
    openProjectModal(document.body, {
      defaultWorkspacePath: snap?.requested_workspace_path || "",
      onSave: async (payload) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_project", payload);
        if (next) {
          didInitialScroll = false;
          applySnapshot(next, false);
          showToast("项目已创建");
        }
      },
    });
  });

  root.querySelector("#ka-refresh")?.addEventListener("click", () => void refresh(proj?.id));

  root.querySelectorAll<HTMLButtonElement>("[data-ka-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewMode = btn.dataset.kaView as ViewMode;
      renderAll();
    });
  });

  const addQuick = async () => {
    const inp = root.querySelector<HTMLInputElement>("#ka-quick-input");
    const title = inp?.value.trim() || "";
    if (!title || !snap) return;
    if (inp) inp.value = "";
    const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
      project_id: proj?.id,
      title,
      status: "todo",
      start_date: snap.today,
      due_date: addDays(snap.today, 2),
    });
    if (next) {
      applySnapshot(next, true);
      showToast("已添加并排期到甘特图");
    }
  };

  root.querySelector("#ka-quick-btn")?.addEventListener("click", () => void addQuick());
  root.querySelector<HTMLInputElement>("#ka-quick-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void addQuick();
    }
  });

  const content = root.querySelector<HTMLElement>("#ka-content")!;
  if (viewMode === "gantt") {
    const api = renderGanttView(content, {
      tasks: snap.tasks,
      today: snap.today,
      windowStart,
      windowDays: 35,
      dayWidth: 32,
      barStyle,
      showTaskRail: showRail,
      railWidth: 148,
      showDependencies: true,
      compact: true,
      onShiftWindow: (delta) => {
        windowStart = addDays(windowStart, delta);
        renderAll();
      },
      onSetWindowStart: (iso) => {
        windowStart = iso;
        renderAll();
      },
      onJumpToday: () => {
        windowStart = addDays(snap!.today, -5);
        didInitialScroll = false;
        renderAll();
      },
      onChangeDayWidth: () => {},
      onToggleBarStyle: () => {
        barStyle = barStyle === "kaneo" ? "status" : "kaneo";
        void callAppTool("kaneo_app_set_prefs", { patch: { bar_style: barStyle } }).catch(() => {});
        renderAll();
      },
      onToggleRail: () => {
        showRail = !showRail;
        renderAll();
      },
      onOpenTask: openDrawerFor,
      onUpdateDates: async (task, startDate, dueDate) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
          task_id: task.id,
          start_date: startDate,
          due_date: dueDate,
        });
        if (next) {
          applySnapshot(next, true);
          showToast(`${task.task_key} 已改期`);
        }
      },
      onScheduleToday: async (task) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
          task_id: task.id,
          start_date: snap!.today,
          due_date: addDays(snap!.today, 2),
        });
        if (next) applySnapshot(next, true);
      },
      onCreateTask: () => root.querySelector<HTMLInputElement>("#ka-quick-input")?.focus(),
    });
    if (!didInitialScroll) {
      didInitialScroll = true;
      window.requestAnimationFrame(() => api.scrollToDate(snap!.today));
    }
  } else {
    renderCompactTasks(content);
  }
}

app.ontoolresult = (result) => {
  const payload = extractStructuredPayload<Snapshot>(result);
  if (payload && Array.isArray(payload.projects)) {
    applySnapshot(payload, false);
  }
};

app.onhostcontextchanged = (ctx) => {
  applyThemeFromContext(ctx);
};

window.setInterval(() => {
  if (!document.hidden && !openDrawerTaskId && snap) {
    void refresh(snap.active_project_id);
  }
}, 5000);

renderAll();
await app.connect();
applyThemeFromContext(app.getHostContext());
if (!snap) {
  void refresh();
}
