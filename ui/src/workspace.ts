import { App } from "@modelcontextprotocol/ext-apps";
import { renderBoardView } from "./board.js";
import { openTaskDrawer } from "./drawer.js";
import { renderGanttView } from "./gantt.js";
import { ICONS } from "./icons.js";
import { renderListView } from "./list.js";
import { openImportExportModal, openNewTaskModal, openProjectModal } from "./modals.js";
import { KANEO_BASE_CSS } from "./styles.js";
import type { Project, Snapshot, TabScope, Task, TaskPriority, TaskStatus, ViewMode } from "./types.js";
import { PRIORITY_META } from "./types.js";
import { addDays, applyThemeFromContext, escapeHtml, extractStructuredPayload, showToast } from "./utils.js";

const styleEl = document.createElement("style");
styleEl.textContent = KANEO_BASE_CSS;
document.head.append(styleEl);

const root = document.getElementById("app") as HTMLDivElement;
const app = new App({ name: "项目管理 · Kaneo", version: "1.0.0" }, {});

let snap: Snapshot | null = null;
let sidebarCollapsed = false;
let tabScope: TabScope = "tasks";
let viewMode: ViewMode = "gantt";
let dayWidth = 44;
let barStyle: "kaneo" | "status" = "kaneo";
let windowStart = "";
let searchQuery = "";
let priorityFilter: TaskPriority | "" = "";
let didInitialScroll = false;
let activeDrawerClose: (() => void) | null = null;
let openDrawerTaskId: string | null = null;

function activeProject(): Project | null {
  if (!snap) return null;
  return snap.projects.find((p) => p.id === snap!.active_project_id) || snap.projects[0] || null;
}

function filteredTasks(): Task[] {
  if (!snap) return [];
  const q = searchQuery.trim().toLowerCase();
  return snap.tasks.filter((t) => {
    if (priorityFilter && t.priority !== priorityFilter) return false;
    if (q) {
      const hit =
        t.title.toLowerCase().includes(q) ||
        t.task_key.toLowerCase().includes(q) ||
        t.assignee.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.labels.some((l) => l.name.toLowerCase().includes(q));
      if (!hit) return false;
    }
    return true;
  });
}

async function callAppTool<T = Snapshot>(name: string, args: Record<string, unknown> = {}): Promise<T | null> {
  const res = await app.callServerTool({ name, arguments: args });
  if ((res as any)?.isError) {
    const txt = (res as any)?.content?.[0]?.text || "操作失败";
    throw new Error(txt);
  }
  return extractStructuredPayload<T>(res);
}

function applySnapshot(next: Snapshot | null, preserveWindow = true): void {
  if (!next) return;
  snap = next;
  if (!windowStart || !preserveWindow) {
    windowStart = addDays(next.today, -10);
  }
  if (next.preferences?.bar_style === "status" || next.preferences?.bar_style === "kaneo") {
    barStyle = next.preferences.bar_style;
  }
  if (typeof next.preferences?.day_width === "number" && [34, 44, 58].includes(next.preferences.day_width)) {
    dayWidth = next.preferences.day_width;
  }
  if (next.requested_view) {
    if (next.requested_view === "backlog") {
      tabScope = "backlog";
    } else if (next.requested_view === "gantt" || next.requested_view === "board" || next.requested_view === "list") {
      tabScope = "tasks";
      viewMode = next.requested_view;
    }
  }
  renderAll();
}

async function refresh(projectId?: string): Promise<void> {
  try {
    const data = await callAppTool<Snapshot>("kaneo_app_bootstrap", projectId ? { project_id: projectId } : {});
    if (data) applySnapshot(data, true);
  } catch (err) {
    showToast(`刷新失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function savePrefs(patch: Record<string, unknown>): Promise<void> {
  try {
    await callAppTool("kaneo_app_set_prefs", { patch });
  } catch {
    // Non-fatal preference sync error
  }
}

function renderSidebarProjects(): string {
  if (!snap) return "";
  const workspaceProjects = snap.projects.filter((p) => Boolean(p.workspace_path));
  const generalProjects = snap.projects.filter((p) => !p.workspace_path);

  const renderProjBtn = (p: Project) => {
    const isAct = p.id === snap?.active_project_id;
    const subtitle = p.workspace_name ? ` title="${escapeHtml(p.workspace_path)}"` : "";
    return `<button type="button" class="sb-item ${isAct ? "is-active" : ""}" data-select-proj="${escapeHtml(p.id)}"${subtitle}>
      <span class="sb-dot" style="background:${escapeHtml(p.color || "#18181b")}"></span>
      <span class="sb-item-name">${escapeHtml(p.name)}</span>
      <span class="sb-item-count">${p.stats.done}/${p.stats.total}</span>
    </button>`;
  };

  let html = "";
  if (workspaceProjects.length) {
    // Group by workspace directory
    const byDir = new Map<string, Project[]>();
    for (const p of workspaceProjects) {
      const key = p.workspace_name || p.workspace_path;
      const list = byDir.get(key) || [];
      list.push(p);
      byDir.set(key, list);
    }
    for (const [dirName, list] of byDir.entries()) {
      html += `<div class="sb-group-label" title="${escapeHtml(list[0].workspace_path)}">${ICONS.folder}<span>${escapeHtml(dirName)}</span></div>`;
      html += list.map(renderProjBtn).join("");
    }
  }

  if (generalProjects.length) {
    html += `<div class="sb-group-label">${ICONS.globe}<span>通用项目</span></div>`;
    html += generalProjects.map(renderProjBtn).join("");
  }

  return html || `<div style="padding:10px 8px;font-size:12px;color:var(--k-subtle)">点击右上角 + 创建项目</div>`;
}

function openDrawerFor(taskId: string): void {
  if (!snap) return;
  const task = snap.tasks.find((t) => t.id === taskId);
  if (!task) return;
  activeDrawerClose?.();
  openDrawerTaskId = taskId;
  activeDrawerClose = openTaskDrawer(document.body, {
    app,
    task,
    project: activeProject(),
    allTasks: snap.tasks,
    labelPalette: snap.label_palette,
    onClose: () => {
      activeDrawerClose = null;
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

function renderAll(): void {
  if (!snap) {
    root.innerHTML = `<div class="empty-state"><p>正在加载项目管理工作台...</p></div>`;
    return;
  }

  const proj = activeProject();
  const tasks = filteredTasks();
  const visibleTasksForGantt = tasks; // Kaneo includes backlog tasks with dates on Gantt
  const nonBacklogCount = tasks.filter((t) => t.status !== "backlog").length;
  const backlogCount = tasks.filter((t) => t.status === "backlog").length;

  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar ${sidebarCollapsed ? "is-collapsed" : ""}">
        <div class="sb-brand">
          <div class="sb-brand-left">
            <div class="sb-logo">K</div>
            <span class="sb-brand-name">项目管理</span>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" id="kw-new-proj" title="新建项目">${ICONS.plus}</button>
        </div>

        <div class="sb-section-head">
          <span>项目列表</span>
          <span>${snap.projects.length}</span>
        </div>

        <div class="sb-scroll">${renderSidebarProjects()}</div>

        <div class="sb-footer">
          <button type="button" class="sb-item" id="kw-ie-btn">${ICONS.download}<span class="sb-item-name">导入 / 导出</span></button>
        </div>
      </aside>

      <div class="main-wrap">
        <div class="main-card">
          <header class="topbar">
            <div class="topbar-left">
              <button type="button" class="btn btn-ghost btn-icon" id="kw-toggle-sb" title="折叠/展开侧栏">${ICONS.sidebar}</button>
              <div class="crumb">
                <span class="crumb-root">工作台</span>
                <span class="crumb-sep">/</span>
                <span class="crumb-proj">${escapeHtml(proj?.name || "未选择项目")}</span>
                ${
                  proj?.key
                    ? `<span class="card-key" style="margin-left:2px">${escapeHtml(proj.key)}</span>`
                    : ""
                }
              </div>
              ${
                proj?.workspace_path
                  ? `<span class="ws-badge" title="${escapeHtml(proj.workspace_path)}">${ICONS.folder}<span>${escapeHtml(proj.workspace_name || proj.workspace_path)}</span></span>`
                  : ""
              }
            </div>

            <div class="topbar-right">
              ${
                proj
                  ? `<button type="button" class="btn btn-ghost btn-sm" id="kw-edit-proj" title="项目设置">${ICONS.edit}<span>设置</span></button>`
                  : ""
              }
              <button type="button" class="btn btn-ghost btn-icon" id="kw-refresh" title="刷新同步">${ICONS.refresh}</button>
              <button type="button" class="btn btn-primary" id="kw-new-task">${ICONS.plus}<span>新建任务</span></button>
            </div>
          </header>

          <div class="subbar">
            <div class="subbar-left">
              <div class="seg">
                <button type="button" class="seg-btn ${tabScope === "tasks" ? "is-active" : ""}" data-scope="tasks">任务</button>
                <button type="button" class="seg-btn ${tabScope === "backlog" ? "is-active" : ""}" data-scope="backlog">待办池${backlogCount ? ` (${backlogCount})` : ""}</button>
              </div>
              <span class="task-count-pill">${tabScope === "backlog" ? `${backlogCount} 项待办池任务` : `${nonBacklogCount} 项进行中/待办任务`}</span>
            </div>

            <div class="subbar-right">
              <div class="search-box">
                ${ICONS.search}
                <input id="kw-search" value="${escapeHtml(searchQuery)}" placeholder="搜索任务/标签..." />
              </div>
              <select class="filter-select" id="kw-prio-filter" aria-label="优先级筛选">
                <option value="">全部优先级</option>
                ${(["urgent", "high", "medium", "low"] as TaskPriority[])
                  .map(
                    (p) => `<option value="${p}" ${priorityFilter === p ? "selected" : ""}>${escapeHtml(PRIORITY_META[p].label)}优先级</option>`
                  )
                  .join("")}
              </select>
              ${
                tabScope === "tasks"
                  ? `<div class="seg" role="tablist" aria-label="视图切换">
                      <button type="button" class="seg-btn ${viewMode === "gantt" ? "is-active" : ""}" data-view="gantt">${ICONS.gantt}<span>甘特图</span></button>
                      <button type="button" class="seg-btn ${viewMode === "board" ? "is-active" : ""}" data-view="board">${ICONS.board}<span>看板</span></button>
                      <button type="button" class="seg-btn ${viewMode === "list" ? "is-active" : ""}" data-view="list">${ICONS.list}<span>清单</span></button>
                    </div>`
                  : ""
              }
            </div>
          </div>

          <main id="kw-content" style="flex:1;min-height:0;display:flex;flex-direction:column"></main>
        </div>
      </div>
    </div>
  `;

  // Wire shell controls
  root.querySelector("#kw-toggle-sb")?.addEventListener("click", () => {
    sidebarCollapsed = !sidebarCollapsed;
    renderAll();
  });

  root.querySelectorAll<HTMLButtonElement>("[data-select-proj]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.dataset.selectProj || "";
      if (!pid || pid === snap?.active_project_id) return;
      didInitialScroll = false;
      await savePrefs({ active_project_id: pid });
      await refresh(pid);
    });
  });

  root.querySelector("#kw-new-proj")?.addEventListener("click", () => {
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

  root.querySelector("#kw-edit-proj")?.addEventListener("click", () => {
    if (!proj) return;
    openProjectModal(document.body, {
      project: proj,
      onSave: async (payload) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_project", payload);
        if (next) {
          applySnapshot(next, true);
          showToast(payload.action === "delete" ? "项目已删除" : "项目设置已更新");
        }
      },
    });
  });

  root.querySelector("#kw-ie-btn")?.addEventListener("click", () => {
    openImportExportModal(document.body, {
      activeProject: proj,
      onExport: async (format, onlyActive) => {
        return await callAppTool<{ filename: string; content: string }>("kaneo_app_export", {
          format,
          ...(onlyActive && proj ? { project_id: proj.id } : {}),
        });
      },
      onImport: async (content, format, intoActive) => {
        const next = await callAppTool<Snapshot>("kaneo_app_import", {
          content,
          format,
          ...(intoActive && proj ? { target_project_id: proj.id } : {}),
        });
        if (next) {
          applySnapshot(next, true);
          showToast("导入成功");
        }
      },
    });
  });

  root.querySelector("#kw-refresh")?.addEventListener("click", () => void refresh(proj?.id));

  const openCreateModal = (defaultStatus?: TaskStatus) => {
    if (!snap) return;
    openNewTaskModal(document.body, {
      today: snap.today,
      defaultStatus: defaultStatus || (tabScope === "backlog" ? "backlog" : "todo"),
      scheduleByDefault: viewMode === "gantt" && tabScope === "tasks",
      onCreate: async (payload) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
          project_id: proj?.id,
          ...payload,
        });
        if (next) {
          applySnapshot(next, true);
          showToast("任务已创建");
        }
      },
    });
  };
  root.querySelector("#kw-new-task")?.addEventListener("click", () => openCreateModal());

  root.querySelectorAll<HTMLButtonElement>("[data-scope]").forEach((btn) => {
    btn.addEventListener("click", () => {
      tabScope = btn.dataset.scope as TabScope;
      renderAll();
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewMode = btn.dataset.view as ViewMode;
      void savePrefs({ view_mode: viewMode });
      renderAll();
    });
  });

  const searchInp = root.querySelector<HTMLInputElement>("#kw-search");
  searchInp?.addEventListener("input", () => {
    searchQuery = searchInp.value;
    renderContentOnly();
  });

  root.querySelector<HTMLSelectElement>("#kw-prio-filter")?.addEventListener("change", (e) => {
    priorityFilter = (e.target as HTMLSelectElement).value as TaskPriority | "";
    renderContentOnly();
  });

  renderContentOnly();
}

function renderContentOnly(): void {
  const content = root.querySelector<HTMLElement>("#kw-content");
  if (!content || !snap) return;
  const proj = activeProject();
  const tasks = filteredTasks();

  const openCreateModal = (defaultStatus?: TaskStatus) => {
    openNewTaskModal(document.body, {
      today: snap!.today,
      defaultStatus: defaultStatus || "todo",
      scheduleByDefault: viewMode === "gantt",
      onCreate: async (payload) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
          project_id: proj?.id,
          ...payload,
        });
        if (next) {
          applySnapshot(next, true);
          showToast("任务已创建");
        }
      },
    });
  };

  if (tabScope === "backlog") {
    renderListView(content, {
      tasks,
      mode: "backlog",
      onOpenTask: openDrawerFor,
      onQuickAdd: openCreateModal,
      onMoveToTodo: async (task) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_task", { task_id: task.id, status: "todo" });
        if (next) {
          applySnapshot(next, true);
          showToast(`已将 ${task.task_key} 移入待办`);
        }
      },
      onScheduleToday: async (task) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
          task_id: task.id,
          start_date: snap!.today,
          due_date: addDays(snap!.today, 2),
        });
        if (next) {
          applySnapshot(next, true);
          showToast(`已排期 ${task.task_key}`);
        }
      },
    });
    return;
  }

  if (viewMode === "gantt") {
    const api = renderGanttView(content, {
      tasks,
      today: snap.today,
      windowStart,
      windowDays: 60,
      dayWidth,
      barStyle,
      showTaskRail: true,
      railWidth: 264,
      showDependencies: true,
      onShiftWindow: (delta) => {
        windowStart = addDays(windowStart, delta);
        renderContentOnly();
      },
      onSetWindowStart: (iso) => {
        windowStart = iso;
        renderContentOnly();
      },
      onJumpToday: () => {
        windowStart = addDays(snap!.today, -10);
        didInitialScroll = false;
        renderContentOnly();
      },
      onChangeDayWidth: (w) => {
        dayWidth = w;
        void savePrefs({ day_width: w });
        renderContentOnly();
      },
      onToggleBarStyle: () => {
        barStyle = barStyle === "kaneo" ? "status" : "kaneo";
        void savePrefs({ bar_style: barStyle });
        renderContentOnly();
      },
      onToggleRail: () => {},
      onOpenTask: openDrawerFor,
      onUpdateDates: async (task, startDate, dueDate) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
          task_id: task.id,
          start_date: startDate,
          due_date: dueDate,
        });
        if (next) {
          applySnapshot(next, true);
          showToast(`${task.task_key} 已更新排期`);
        }
      },
      onScheduleToday: async (task) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
          task_id: task.id,
          start_date: snap!.today,
          due_date: addDays(snap!.today, 2),
        });
        if (next) {
          applySnapshot(next, true);
          showToast(`${task.task_key} 已加入甘特图`);
        }
      },
      onCreateTask: () => openCreateModal("todo"),
    });
    if (!didInitialScroll) {
      didInitialScroll = true;
      window.requestAnimationFrame(() => api.scrollToDate(snap!.today));
    }
    return;
  }

  if (viewMode === "board") {
    renderBoardView(content, {
      tasks,
      today: snap.today,
      onOpenTask: openDrawerFor,
      onQuickAdd: openCreateModal,
      onMoveTask: async (taskId, newStatus) => {
        const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
          task_id: taskId,
          status: newStatus,
        });
        if (next) applySnapshot(next, true);
      },
    });
    return;
  }

  renderListView(content, {
    tasks,
    mode: "list",
    onOpenTask: openDrawerFor,
    onQuickAdd: openCreateModal,
    onMoveToTodo: async (task) => {
      const next = await callAppTool<Snapshot>("kaneo_app_save_task", { task_id: task.id, status: "todo" });
      if (next) applySnapshot(next, true);
    },
    onScheduleToday: async (task) => {
      const next = await callAppTool<Snapshot>("kaneo_app_save_task", {
        task_id: task.id,
        start_date: snap!.today,
        due_date: addDays(snap!.today, 2),
      });
      if (next) {
        applySnapshot(next, true);
        showToast(`${task.task_key} 已加入甘特图`);
      }
    },
  });
}

// Register lifecycle handlers BEFORE connect()
app.ontoolresult = (result) => {
  const payload = extractStructuredPayload<Snapshot>(result);
  if (payload && Array.isArray(payload.projects)) {
    applySnapshot(payload, false);
  }
};

app.onhostcontextchanged = (ctx) => {
  applyThemeFromContext(ctx);
};

// Periodically refresh in case the Agent modified tasks via MCP tools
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
