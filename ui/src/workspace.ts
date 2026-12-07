import { App } from "@modelcontextprotocol/ext-apps";
import { createBoardActions } from "./actions.js";
import { renderBoardView } from "./board.js";
import { openCommandPalette, openShortcutsModal } from "./command.js";
import { openTaskDrawer } from "./drawer.js";
import { renderGanttView } from "./gantt.js";
import { ICONS } from "./icons.js";
import { renderListView } from "./list.js";
import { openBackupModal, openImportExportModal, openNewTaskModal, openProjectModal, openWorkspaceScanModal } from "./modals.js";
import { openMorningBriefModal } from "./morning.js";
import { parseQuickInput } from "./quickparse.js";
import { renderReviewView } from "./review.js";
import { openSwarmDispatchModal, renderSwarmView } from "./swarm.js";
import { KANEO_BASE_CSS } from "./styles.js";
import { classifyTodayTasks, openFinishDayModal, renderTodayView } from "./today.js";
import type {
  BackupState,
  ConversationItem,
  MorningBriefData,
  Project,
  QuickFilterPreset,
  ReviewRange,
  ReviewReportData,
  Snapshot,
  TabScope,
  Task,
  TaskPriority,
  TaskStatus,
  ViewMode,
  WorkspaceScanResult,
} from "./types.js";
import { ALL_PROJECTS_ID, INBOX_PROJECT_ID, PRIORITY_META } from "./types.js";
import { addDays, applyThemeFromContext, escapeHtml, extractStructuredPayload, showToast } from "./utils.js";

const styleEl = document.createElement("style");
styleEl.textContent = KANEO_BASE_CSS;
document.head.append(styleEl);

const root = document.getElementById("app") as HTMLDivElement;
const app = new App({ name: "Agy Board · 项目管理", version: "1.1.0" }, {});

let snap: Snapshot | null = null;
let sidebarCollapsed = false;
let tabScope: TabScope = "tasks";
let viewMode: ViewMode = "gantt";
let dayWidth = 44;
let barStyle: "kaneo" | "status" = "kaneo";
let windowStart = "";
let searchQuery = "";
let priorityFilter: TaskPriority | "" = "";
let quickFilter: QuickFilterPreset = "";
let archivedSectionOpen = false;
let didInitialScroll = false;
let activeDrawerClose: (() => void) | null = null;
let openDrawerTaskId: string | null = null;
let reviewData: ReviewReportData | null = null;
let reviewLoading = false;
let reviewRange: ReviewRange = "7d";
let reviewIncludeGit = true;
let reviewIncludeSessions = true;
let reviewIncludeInProgress = true;
let reviewLoadedKey = "";

async function loadReviewData(force = false): Promise<void> {
  if (!snap) return;
  const key = `${snap.active_project_id}|${reviewRange}|${reviewIncludeGit}|${reviewIncludeSessions}|${reviewIncludeInProgress}`;
  if (!force && (reviewLoading || (reviewLoadedKey === key && reviewData))) return;
  reviewLoading = true;
  if (tabScope === "review" && !reviewData) renderContentOnly();
  try {
    const res = await callAppTool<ReviewReportData>("board_app_review", {
      range: reviewRange,
      project_id: snap.active_project_id,
      include_git: reviewIncludeGit,
      include_sessions: reviewIncludeSessions,
      include_in_progress: reviewIncludeInProgress,
    });
    if (res) {
      reviewData = res;
      reviewLoadedKey = key;
    }
  } catch (err) {
    showToast(`生成复盘失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    reviewLoading = false;
    if (tabScope === "review") renderContentOnly();
  }
}

function isAllProjects(): boolean {
  return snap?.active_project_id === ALL_PROJECTS_ID;
}

function activeProject(): Project | null {
  if (!snap || isAllProjects()) return null;
  if (snap.active_project_id === INBOX_PROJECT_ID) {
    return snap.projects.find((p) => p.id === INBOX_PROJECT_ID) || snap.inbox_project || null;
  }
  return snap.projects.find((p) => p.id === snap!.active_project_id) || snap.projects[0] || null;
}

const actions = createBoardActions({
  getSnapshot: () => snap,
  callTool: callAppTool,
  applySnapshot,
});

function filteredTasks(): Task[] {
  if (!snap) return [];
  const q = searchQuery.trim().toLowerCase();
  const weekCutoff = addDays(snap.today, 7);
  return snap.tasks.filter((t) => {
    if (priorityFilter && t.priority !== priorityFilter) return false;
    if (quickFilter === "high" && t.priority !== "urgent" && t.priority !== "high") return false;
    if (quickFilter === "due_week") {
      if (t.status === "done" || !t.due_date || t.due_date > weekCutoff) return false;
    }
    if (quickFilter === "agent") {
      const isAgent = Boolean(
        t.linked_swarm_id ||
          t.linked_conversation_id ||
          /agent|swarm|worker|bot/i.test(t.assignee || "")
      );
      if (!isAgent) return false;
    }
    if (quickFilter === "mine") {
      const isAgent = Boolean(
        t.linked_swarm_id ||
          t.linked_conversation_id ||
          /agent|swarm|worker|bot/i.test(t.assignee || "")
      );
      if (t.status === "done" || isAgent) return false;
    }
    if (q) {
      const hit =
        t.title.toLowerCase().includes(q) ||
        t.task_key.toLowerCase().includes(q) ||
        t.assignee.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        (t.project_name || "").toLowerCase().includes(q) ||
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
    if (next.requested_view === "today") tabScope = "today";
    else if (next.requested_view === "review") tabScope = "review";
    else if (next.requested_view === "backlog") tabScope = "backlog";
    else if (next.requested_view === "sessions") tabScope = "sessions";
    else if (next.requested_view === "swarms") tabScope = "swarms";
    else if (next.requested_view === "gantt" || next.requested_view === "board" || next.requested_view === "list") {
      tabScope = "tasks";
      viewMode = next.requested_view;
    }
  }
  renderAll();
}

async function refresh(projectId?: string): Promise<void> {
  try {
    const data = await callAppTool<Snapshot>("board_app_bootstrap", projectId ? { project_id: projectId } : {});
    if (data) applySnapshot(data, true);
  } catch (err) {
    showToast(`刷新失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function savePrefs(patch: Record<string, unknown>): Promise<void> {
  try {
    await callAppTool("board_app_set_prefs", { patch });
  } catch {
    // non-fatal
  }
}

function renderSidebarProjects(): string {
  if (!snap) return "";
  const agyProjects = snap.projects.filter((p) => p.source === "antigravity" && !p.archived);
  const manualProjects = snap.projects.filter((p) => p.source === "manual" && !p.archived);
  const archivedProjects = snap.projects.filter((p) => p.archived && p.id !== INBOX_PROJECT_ID);
  const viewingArchived = archivedProjects.some((p) => p.id === snap?.active_project_id);
  const showArchivedList = archivedSectionOpen || viewingArchived;

  const renderProjBtn = (p: Project) => {
    const isAct = p.id === snap?.active_project_id;
    const tipParts = [p.workspace_path || "无绑定目录"];
    if (p.conversation_count) tipParts.push(`${p.conversation_count} 个会话`);
    if (p.archived) tipParts.push("已归档");
    if (!p.exists_on_disk) tipParts.push("目录未挂载");
    return `<button type="button" class="sb-item ${isAct ? "is-active" : ""} ${p.archived ? "is-archived" : ""}" data-select-proj="${escapeHtml(p.id)}" title="${escapeHtml(tipParts.join(" · "))}">
      ${p.is_active_agy && !p.archived ? `<span class="live-dot" title="当前 Antigravity 活跃项目"></span>` : `<span class="sb-dot" style="background:${escapeHtml(p.color || "#18181b")}"></span>`}
      <span class="sb-item-name">${escapeHtml(p.name)}</span>
      ${p.active_swarm_count && !p.archived ? `<span class="swarm-badge" title="${p.active_swarm_count} 个运行中 Swarm">Swarm</span>` : ""}
      ${!p.exists_on_disk ? `<span class="offline-tag">离线</span>` : ""}
      <span class="sb-item-count">${p.stats.done}/${p.stats.total}</span>
    </button>`;
  };

  const todayRemaining = snap.today_stats?.remaining ?? 0;
  const inboxPending = snap.inbox_stats?.pending ?? 0;
  const isTodayGlobalActive = isAllProjects() && tabScope === "today";
  const isReviewGlobalActive = isAllProjects() && tabScope === "review";
  const isInboxActive = snap.active_project_id === INBOX_PROJECT_ID;

  let html = `
    <button type="button" class="sb-item sb-today-btn ${isTodayGlobalActive ? "is-active" : ""}" id="kw-open-today-all" title="跨项目今日待办与专注计时 (T)">
      ${ICONS.sun}
      <span class="sb-item-name">今日待办</span>
      <span class="sb-item-count">${todayRemaining}</span>
    </button>
    <button type="button" class="sb-item ${isInboxActive ? "is-active" : ""}" id="kw-open-inbox" title="内置轻量个人收集箱，随手记日常待办 (I)">
      ${ICONS.inbox}
      <span class="sb-item-name">收集箱 · 日常</span>
      <span class="sb-item-count">${inboxPending}</span>
    </button>
    <button type="button" class="sb-item ${isReviewGlobalActive ? "is-active" : ""}" id="kw-open-review-all" title="专注趋势统计与一键日报/周报生成 (R)">
      ${ICONS.chart}
      <span class="sb-item-name">复盘与周报</span>
    </button>
    <button type="button" class="sb-item ${isAllProjects() && tabScope !== "today" && tabScope !== "review" ? "is-active" : ""}" data-select-proj="${ALL_PROJECTS_ID}" style="margin-bottom:4px">
      ${ICONS.layers}
      <span class="sb-item-name">全部项目总览</span>
      <span class="sb-item-count">${snap.total_stats.done}/${snap.total_stats.total}</span>
    </button>
  `;

  if (agyProjects.length) {
    html += `<div class="sb-group-label" style="justify-content:space-between">
      <span style="display:inline-flex;align-items:center;gap:5px">${ICONS.folder}<span>Antigravity 项目 (${agyProjects.length})</span></span>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" id="kw-sync-agy" title="立即重新同步 Antigravity 项目" style="width:20px;height:20px">${ICONS.refresh}</button>
    </div>`;
    html += agyProjects.map(renderProjBtn).join("");
  }

  if (manualProjects.length) {
    html += `<div class="sb-group-label">${ICONS.globe}<span>手动项目 (${manualProjects.length})</span></div>`;
    html += manualProjects.map(renderProjBtn).join("");
  }

  if (archivedProjects.length) {
    html += `<button type="button" class="sb-archive-toggle" id="kw-toggle-archived">
      ${showArchivedList ? ICONS.chevDown : ICONS.chevRight}
      ${ICONS.archive}
      <span>已归档项目 (${archivedProjects.length})</span>
    </button>`;
    if (showArchivedList) {
      html += archivedProjects.map(renderProjBtn).join("");
    }
  }

  return html;
}

function openDrawerFor(taskId: string): void {
  if (!snap) return;
  const task = snap.tasks.find((t) => t.id === taskId);
  if (!task) return;
  const taskProj = snap.projects.find((p) => p.id === task.project_id) || activeProject();
  activeDrawerClose?.();
  openDrawerTaskId = taskId;
  activeDrawerClose = openTaskDrawer(document.body, {
    app,
    task,
    project: taskProj,
    projects: snap.projects,
    inboxProject: snap.inbox_project,
    allTasks: snap.tasks.filter((t) => t.project_id === task.project_id),
    labelPalette: snap.label_palette,
    onClose: () => {
      activeDrawerClose = null;
      openDrawerTaskId = null;
    },
    onSave: async (tid, patch) => {
      const next = await callAppTool<Snapshot>("board_app_save_task", {
        task_id: tid,
        return_project_id: snap?.active_project_id,
        ...patch,
      });
      if (next) applySnapshot(next, true);
    },
    onDelete: async (tid) => {
      const next = await callAppTool<Snapshot>("board_app_delete_task", {
        task_id: tid,
        project_id: snap?.active_project_id,
      });
      if (next) {
        applySnapshot(next, true);
        showToast("已删除任务");
      }
    },
    onSyncTodoFile: async (tid) => {
      const next = await callAppTool<Snapshot>("board_app_sync_todo_file", {
        task_id: tid,
        return_project_id: snap?.active_project_id,
      });
      if (next) {
        applySnapshot(next, true);
        return next.todo_sync_result || null;
      }
      return null;
    },
  });
}

function openMorningBriefForWorkspace(): void {
  if (!snap) return;
  const scopeId = tabScope === "today" ? ALL_PROJECTS_ID : snap.active_project_id;
  openMorningBriefModal(document.body, {
    app,
    onFetch: async () => {
      return await callAppTool<MorningBriefData>("board_app_morning_brief", {
        project_id: scopeId,
        top_n: 3,
      });
    },
    onApply: async (taskIds) => {
      const next = await callAppTool<Snapshot>("board_app_morning_brief", {
        project_id: scopeId,
        apply_task_ids: taskIds,
        return_project_id: snap?.active_project_id,
      });
      if (next) {
        applySnapshot(next, true);
        const cnt = next.morning_apply_result?.applied ?? taskIds.length;
        showToast(`已采纳 ${cnt} 项任务排入今日待办`);
      }
    },
    onOpenTask: async (taskId, taskPid) => {
      if (snap?.tasks.some((t) => t.id === taskId)) {
        openDrawerFor(taskId);
        return;
      }
      didInitialScroll = false;
      await savePrefs({ active_project_id: taskPid });
      await refresh(taskPid);
      openDrawerFor(taskId);
    },
  });
}

function openBackupModalForWorkspace(): void {
  openBackupModal(document.body, {
    onFetch: async () => await callAppTool<BackupState>("board_app_backup", { action: "list" }),
    onCreate: async () => await callAppTool<BackupState>("board_app_backup", { action: "create" }),
    onConfigure: async (cfg) =>
      await callAppTool<BackupState>("board_app_backup", {
        action: "configure",
        auto_enabled: cfg.auto_enabled,
        keep_days: cfg.keep_days,
        custom_dir: cfg.custom_dir,
      }),
    onRestore: async (backupPath) => {
      const next = await callAppTool<Snapshot>("board_app_backup", {
        action: "restore",
        backup_path: backupPath,
        return_project_id: ALL_PROJECTS_ID,
      });
      if (next) {
        didInitialScroll = false;
        applySnapshot(next, false);
        const r = next.restore_result;
        showToast(r ? `已恢复 ${r.projects} 个项目、${r.tasks} 项任务（已留存恢复前快照）` : "备份恢复成功");
      }
    },
  });
}

function openScanForActive(): void {
  const proj = activeProject();
  if (!proj) return;
  openWorkspaceScanModal(document.body, {
    project: proj,
    onScan: async () => {
      return await callAppTool<WorkspaceScanResult>("board_app_scan_workspace", { project_id: proj.id });
    },
    onImport: async (items, scheduleUnscheduled) => {
      const next = await callAppTool<Snapshot>("board_app_import_todos", {
        project_id: proj.id,
        items,
        schedule_unscheduled: scheduleUnscheduled,
      });
      if (next) {
        applySnapshot(next, true);
        const cnt = next.import_result?.imported ?? items.length;
        showToast(`已导入 ${cnt} 条工作区待办`);
      }
    },
  });
}

function renderSessionsView(container: HTMLElement): void {
  if (!snap) return;
  const convs: ConversationItem[] = snap.conversations || [];
  if (!convs.length) {
    container.innerHTML = `<div class="empty-state">
      ${ICONS.chat}
      <h3>暂无关联 Antigravity 会话</h3>
      <p>在该项目中启动 Antigravity 对话后，这里会自动同步最近会话记录，可一键转为甘特图排期任务。</p>
    </div>`;
    return;
  }

  container.innerHTML = `<div class="session-list">
    ${convs
      .map((c) => {
        const runningBadge =
          c.status === "running"
            ? `<span class="meta-chip" style="color:var(--k-ok);border-color:color-mix(in srgb, var(--k-ok) 40%, var(--k-border))">● 进行中</span>`
            : "";
        const projBadge = isAllProjects()
          ? `<span class="proj-pill"><span class="sb-dot" style="width:6px;height:6px;background:${escapeHtml(c.project_color)}"></span>${escapeHtml(c.project_name)}</span>`
          : "";
        const actionBtn = c.linked_task_id
          ? `<button type="button" class="btn btn-sm" data-open-linked="${escapeHtml(c.linked_task_id)}">已关联 · ${escapeHtml(c.linked_task_key)}</button>`
          : `<button type="button" class="btn btn-primary btn-sm" data-conv-import="${escapeHtml(c.conversation_id)}">${ICONS.plus} 加入甘特图</button>`;

        return `<div class="session-card">
          <div class="session-main">
            <div class="session-title" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>
            <div class="session-meta">
              ${projBadge}
              ${runningBadge}
              <span>${escapeHtml(c.date || "")}</span>
              <span>· ${c.step_count} 步</span>
            </div>
          </div>
          <div>${actionBtn}</div>
        </div>`;
      })
      .join("")}
  </div>`;

  container.querySelectorAll<HTMLButtonElement>("[data-open-linked]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.openLinked) openDrawerFor(btn.dataset.openLinked);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-conv-import]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cid = btn.dataset.convImport || "";
      const conv = convs.find((x) => x.conversation_id === cid);
      if (!conv) return;
      const next = await callAppTool<Snapshot>("board_app_import_conversation", {
        project_id: conv.project_id,
        conversation_id: conv.conversation_id,
        title: conv.title,
        conv_date: conv.date || snap?.today,
        status: conv.status === "running" ? "in_progress" : "todo",
        return_project_id: snap?.active_project_id,
      });
      if (next) {
        applySnapshot(next, true);
        showToast(`已将「${conv.title}」加入甘特图`);
      }
    });
  });
}

function renderAll(): void {
  if (!snap) {
    root.innerHTML = `<div class="empty-state"><p>正在同步 Antigravity 项目...</p></div>`;
    return;
  }

  const allMode = isAllProjects();
  const proj = activeProject();
  const tasks = filteredTasks();
  const todayBuckets = classifyTodayTasks(tasks, snap.today, snap.preferences?.active_timer?.task_id);
  const todayCount = todayBuckets.overdue.length + todayBuckets.today.length;
  const nonBacklogCount = tasks.filter((t) => t.status !== "backlog").length;
  const backlogCount = tasks.filter((t) => t.status === "backlog").length;
  const convCount = (snap.conversations || []).length;
  const swarmCount = (snap.swarms || []).length;

  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar ${sidebarCollapsed ? "is-collapsed" : ""}">
        <div class="sb-brand">
          <div class="sb-brand-left">
            <div class="sb-logo">A</div>
            <span class="sb-brand-name">Agy Board</span>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" id="kw-new-proj" title="新建手动项目">${ICONS.plus}</button>
        </div>

        <div class="sb-scroll">${renderSidebarProjects()}</div>

        <div class="sb-footer">
          <button type="button" class="sb-item" id="kw-backup-btn">${ICONS.database}<span class="sb-item-name">备份与同步</span></button>
          <button type="button" class="sb-item" id="kw-ie-btn">${ICONS.download}<span class="sb-item-name">导入 / 导出</span></button>
        </div>
      </aside>

      <div class="main-wrap">
        <div class="main-card">
          <header class="topbar">
            <div class="topbar-left">
              <button type="button" class="btn btn-ghost btn-icon" id="kw-toggle-sb" title="折叠/展开侧栏">${ICONS.sidebar}</button>
              <div class="crumb">
                <span class="crumb-root">Antigravity</span>
                <span class="crumb-sep">/</span>
                <span class="crumb-proj">${allMode ? "全部项目总览" : escapeHtml(proj?.name || "未选择项目")}</span>
                ${
                  !allMode && proj?.key
                    ? `<span class="card-key" style="margin-left:2px">${escapeHtml(proj.key)}</span>`
                    : ""
                }
              </div>
              ${
                !allMode && proj?.workspace_path
                  ? `<span class="ws-badge" title="${escapeHtml((proj.workspace_paths || [proj.workspace_path]).join("\n"))}">${ICONS.folder}<span>${escapeHtml(proj.workspace_name || proj.workspace_path)}${
                      proj.workspace_paths.length > 1 ? ` +${proj.workspace_paths.length - 1}` : ""
                    }</span></span>`
                  : ""
              }
              ${!allMode && proj?.is_active_agy && !proj?.archived ? `<span class="meta-chip" style="color:var(--k-ok)">● 当前活跃</span>` : ""}
              ${
                !allMode && proj?.archived
                  ? `<span class="meta-chip" style="color:var(--k-warn)">已归档</span>
                     <button type="button" class="btn btn-sm" id="kw-unarchive-proj" style="height:22px;font-size:11px">${ICONS.archive}<span>恢复活跃</span></button>`
                  : ""
              }
            </div>

            <div class="topbar-right">
              <button type="button" class="cmd-trigger-btn" id="kw-cmdk" title="打开全局命令面板 (Cmd+K)">
                ${ICONS.search}<span>命令 / 速记</span><kbd class="kbd">⌘K</kbd>
              </button>
              <button type="button" class="btn btn-sm" id="kw-dispatch-swarm" title="勾选任务一键生成 /swarm 多智能体编排指令">${ICONS.swarm}<span>派发 Swarm</span></button>
              ${
                !allMode && proj?.workspace_path
                  ? `<button type="button" class="btn btn-sm" id="kw-scan-ws" title="扫描工作区 Markdown 待办与 Git 状态">${ICONS.scan}<span>扫描待办</span></button>`
                  : ""
              }
              ${
                !allMode && proj && proj.id !== INBOX_PROJECT_ID
                  ? `<button type="button" class="btn btn-ghost btn-sm" id="kw-edit-proj" title="项目设置">${ICONS.edit}<span>设置</span></button>`
                  : ""
              }
              <button type="button" class="btn btn-ghost btn-icon" id="kw-refresh" title="同步项目与会话">${ICONS.refresh}</button>
              <button type="button" class="btn btn-primary" id="kw-new-task">${ICONS.plus}<span>新建任务</span></button>
            </div>
          </header>

          <div class="subbar">
            <div class="subbar-left">
              <div class="seg">
                <button type="button" class="seg-btn ${tabScope === "today" ? "is-active" : ""}" data-scope="today">${ICONS.sun}<span>今日${todayCount ? ` (${todayCount})` : ""}</span></button>
                <button type="button" class="seg-btn ${tabScope === "tasks" ? "is-active" : ""}" data-scope="tasks">任务</button>
                <button type="button" class="seg-btn ${tabScope === "backlog" ? "is-active" : ""}" data-scope="backlog">待办池${backlogCount ? ` (${backlogCount})` : ""}</button>
                <button type="button" class="seg-btn ${tabScope === "sessions" ? "is-active" : ""}" data-scope="sessions">${ICONS.chat}<span>会话动态${convCount ? ` (${convCount})` : ""}</span></button>
                <button type="button" class="seg-btn ${tabScope === "swarms" ? "is-active" : ""}" data-scope="swarms">${ICONS.swarm}<span>Swarm${swarmCount ? ` (${swarmCount})` : ""}</span></button>
                <button type="button" class="seg-btn ${tabScope === "review" ? "is-active" : ""}" data-scope="review">${ICONS.chart}<span>复盘</span></button>
              </div>
              <span class="task-count-pill">${
                tabScope === "review"
                  ? "专注统计与日报/周报"
                  : tabScope === "today"
                    ? `今日待办 ${todayCount} 项 · 已完成 ${todayBuckets.doneToday.length}`
                    : tabScope === "swarms"
                      ? `${swarmCount} 个 Swarm 团队`
                      : tabScope === "sessions"
                        ? `${convCount} 条 Antigravity 会话`
                        : tabScope === "backlog"
                          ? `${backlogCount} 项待办池任务`
                          : `${nonBacklogCount} 项任务`
              }</span>
            </div>

            <div class="subbar-right">
              ${
                tabScope !== "sessions" && tabScope !== "swarms" && tabScope !== "review"
                  ? `<div class="search-box">
                      ${ICONS.search}
                      <input id="kw-search" value="${escapeHtml(searchQuery)}" placeholder="搜索任务/项目/标签..." />
                    </div>
                    <select class="filter-select" id="kw-prio-filter" aria-label="优先级筛选">
                      <option value="">全部优先级</option>
                      ${(["urgent", "high", "medium", "low"] as TaskPriority[])
                        .map(
                          (p) => `<option value="${p}" ${priorityFilter === p ? "selected" : ""}>${escapeHtml(PRIORITY_META[p].label)}优先级</option>`
                        )
                        .join("")}
                    </select>`
                  : ""
              }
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

          ${
            tabScope === "tasks" || tabScope === "backlog"
              ? `<div class="quick-filter-bar" role="group" aria-label="快捷筛选">
                  <span class="qf-label">${ICONS.filter}<span>快捷视图</span></span>
                  ${(
                    [
                      ["", "全部"],
                      ["high", "高优 / 紧急"],
                      ["due_week", "7天内到期"],
                      ["agent", "Agent / Swarm"],
                      ["mine", "个人待办"],
                    ] as [QuickFilterPreset, string][]
                  )
                    .map(
                      ([val, lbl]) =>
                        `<button type="button" class="qf-pill ${quickFilter === val ? "is-active" : ""}" data-qf="${val}">${lbl}</button>`
                    )
                    .join("")}
                  ${
                    quickFilter || priorityFilter || searchQuery.trim()
                      ? `<button type="button" class="btn btn-ghost btn-sm" id="kw-clear-filters" style="margin-left:auto;height:22px;font-size:11px">重置筛选</button>`
                      : ""
                  }
                </div>`
              : ""
          }

          <main id="kw-content" style="flex:1;min-height:0;display:flex;flex-direction:column"></main>
        </div>
      </div>
    </div>
  `;

  root.querySelector("#kw-toggle-sb")?.addEventListener("click", () => {
    sidebarCollapsed = !sidebarCollapsed;
    renderAll();
  });

  root.querySelector("#kw-open-today-all")?.addEventListener("click", async () => {
    tabScope = "today";
    if (!isAllProjects()) {
      didInitialScroll = false;
      await savePrefs({ active_project_id: ALL_PROJECTS_ID });
      await refresh(ALL_PROJECTS_ID);
    } else {
      renderAll();
    }
  });

  root.querySelector("#kw-open-inbox")?.addEventListener("click", async () => {
    tabScope = "tasks";
    if (viewMode === "gantt") viewMode = "list";
    if (snap?.active_project_id !== INBOX_PROJECT_ID) {
      didInitialScroll = false;
      await savePrefs({ active_project_id: INBOX_PROJECT_ID });
      await refresh(INBOX_PROJECT_ID);
    } else {
      renderAll();
    }
  });

  root.querySelector("#kw-open-review-all")?.addEventListener("click", async () => {
    tabScope = "review";
    if (!isAllProjects()) {
      didInitialScroll = false;
      await savePrefs({ active_project_id: ALL_PROJECTS_ID });
      await refresh(ALL_PROJECTS_ID);
    } else {
      renderAll();
    }
    void loadReviewData(true);
  });

  root.querySelector("#kw-cmdk")?.addEventListener("click", () => openWorkspaceCommandPalette());

  root.querySelectorAll<HTMLButtonElement>("[data-select-proj]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.dataset.selectProj || "";
      if (!pid) return;
      if (pid === ALL_PROJECTS_ID && (tabScope === "today" || tabScope === "review")) {
        tabScope = "tasks";
        renderAll();
        return;
      }
      if (pid === snap?.active_project_id) return;
      didInitialScroll = false;
      await savePrefs({ active_project_id: pid });
      await refresh(pid);
    });
  });

  root.querySelector("#kw-toggle-archived")?.addEventListener("click", () => {
    archivedSectionOpen = !archivedSectionOpen;
    renderAll();
  });

  root.querySelector("#kw-unarchive-proj")?.addEventListener("click", async () => {
    if (!proj) return;
    const next = await callAppTool<Snapshot>("board_app_save_project", {
      action: "unarchive",
      project_id: proj.id,
    });
    if (next) {
      applySnapshot(next, true);
      showToast(`已恢复项目「${proj.name}」为活跃状态`);
    }
  });

  root.querySelector("#kw-backup-btn")?.addEventListener("click", () => openBackupModalForWorkspace());

  root.querySelectorAll<HTMLButtonElement>("[data-qf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      quickFilter = (btn.dataset.qf || "") as QuickFilterPreset;
      renderAll();
    });
  });

  root.querySelector("#kw-clear-filters")?.addEventListener("click", () => {
    quickFilter = "";
    priorityFilter = "";
    searchQuery = "";
    renderAll();
  });

  root.querySelector("#kw-sync-agy")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    const next = await callAppTool<Snapshot>("board_app_sync_agy", { project_id: snap?.active_project_id });
    if (next) {
      applySnapshot(next, true);
      showToast(`已同步 ${next.sync_result?.discovered ?? next.projects.length} 个 Antigravity 项目`);
    }
  });

  root.querySelector("#kw-new-proj")?.addEventListener("click", () => {
    openProjectModal(document.body, {
      defaultWorkspacePath: snap?.requested_workspace_path || "",
      onSave: async (payload) => {
        const next = await callAppTool<Snapshot>("board_app_save_project", payload);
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
        const next = await callAppTool<Snapshot>("board_app_save_project", payload);
        if (next) {
          applySnapshot(next, true);
          const msg =
            payload.action === "delete"
              ? "项目已删除"
              : payload.action === "archive"
                ? "项目已归档，可在侧栏「已归档项目」随时查看或恢复"
                : payload.action === "unarchive"
                  ? "项目已恢复活跃"
                  : "项目设置已更新";
          showToast(msg);
        }
      },
    });
  });

  root.querySelector("#kw-scan-ws")?.addEventListener("click", () => openScanForActive());
  root.querySelector("#kw-dispatch-swarm")?.addEventListener("click", () => {
    if (!snap) return;
    openSwarmDispatchModal(document.body, { app, tasks: snap.tasks, projects: snap.projects });
  });

  root.querySelector("#kw-ie-btn")?.addEventListener("click", () => {
    openImportExportModal(document.body, {
      activeProject: proj,
      onExport: async (format, onlyActive) => {
        return await callAppTool<{ filename: string; content: string }>("board_app_export", {
          format,
          ...(onlyActive && proj ? { project_id: proj.id } : {}),
        });
      },
      onImport: async (content, format, intoActive) => {
        const next = await callAppTool<Snapshot>("board_app_import", {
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

  root.querySelector("#kw-refresh")?.addEventListener("click", () => void refresh(snap?.active_project_id));

  const openCreateModal = (defaultStatus?: TaskStatus) => {
    if (!snap) return;
    openNewTaskModal(document.body, {
      today: snap.today,
      projects: allMode ? snap.projects.filter((p) => !p.archived) : undefined,
      defaultProjectId: proj?.id || snap.projects.find((p) => !p.archived)?.id || snap.projects[0]?.id,
      defaultStatus: defaultStatus || (tabScope === "backlog" ? "backlog" : "todo"),
      scheduleByDefault: viewMode === "gantt" && tabScope === "tasks",
      onCreate: async (payload) => {
        const next = await callAppTool<Snapshot>("board_app_save_task", {
          project_id: proj?.id,
          return_project_id: snap?.active_project_id,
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
  const allMode = isAllProjects();
  const proj = activeProject();
  const tasks = filteredTasks();

  const openCreateModal = (defaultStatus?: TaskStatus) => {
    openNewTaskModal(document.body, {
      today: snap!.today,
      projects: allMode ? snap!.projects.filter((p) => !p.archived) : undefined,
      defaultProjectId: proj?.id || snap!.projects.find((p) => !p.archived)?.id || snap!.projects[0]?.id,
      defaultStatus: defaultStatus || "todo",
      scheduleByDefault: viewMode === "gantt",
      onCreate: async (payload) => {
        const next = await callAppTool<Snapshot>("board_app_save_task", {
          project_id: proj?.id,
          return_project_id: snap?.active_project_id,
          ...payload,
        });
        if (next) {
          applySnapshot(next, true);
          showToast("任务已创建");
        }
      },
    });
  };

  if (tabScope === "review") {
    void loadReviewData(false);
    renderReviewView(content, {
      data: reviewData,
      loading: reviewLoading,
      range: reviewRange,
      includeGit: reviewIncludeGit,
      includeSessions: reviewIncludeSessions,
      includeInProgress: reviewIncludeInProgress,
      onChangeParams: (next) => {
        reviewRange = next.range;
        reviewIncludeGit = next.includeGit;
        reviewIncludeSessions = next.includeSessions;
        reviewIncludeInProgress = next.includeInProgress;
        void loadReviewData(true);
      },
      onRefresh: () => void loadReviewData(true),
      onOpenTask: openDrawerFor,
    });
    return;
  }

  if (tabScope === "today") {
    renderTodayView(content, {
      tasks,
      projects: snap.projects,
      inboxProject: snap.inbox_project,
      activeProject: proj,
      allProjectsMode: allMode,
      today: snap.today,
      activeTimer: snap.preferences?.active_timer || null,
      focusSecondsToday:
        snap.today_stats?.focus_seconds_today ??
        Number((snap.preferences?.focus_daily || {})[snap.today] || 0),
      pomodoroMinutes: Number(snap.preferences?.pomodoro_minutes || 25),
      breakMinutes: Number(snap.preferences?.break_minutes || 5),
      dailyCapacityMinutes: Number(snap.preferences?.daily_capacity_minutes || 360),
      timerSound: snap.preferences?.timer_sound !== false,
      onQuickCreate: actions.quickCreate,
      onToggleDone: actions.toggleDone,
      onToggleTimer: actions.startTimer,
      onStartBreak: actions.startBreak,
      onStopTimer: actions.stopTimer,
      onToggleSound: actions.toggleSound,
      onPullIntoToday: actions.pullIntoToday,
      onDeferTomorrow: actions.deferTomorrow,
      onRescheduleToDate: actions.rescheduleToDate,
      onPostponeOverdue: actions.postponeOverdue,
      onCycleEstimate: actions.cycleEstimate,
      onFinishDay: actions.finishDay,
      onOpenTask: openDrawerFor,
      onOpenMorningBrief: openMorningBriefForWorkspace,
    });
    return;
  }

  if (tabScope === "swarms") {
    renderSwarmView(content, {
      swarms: snap.swarms || [],
      showProjectBadge: allMode,
      onSyncSwarm: async (sw) => {
        const next = await callAppTool<Snapshot>("board_app_sync_swarm", {
          swarm_id: sw.swarm_id,
          project_id: sw.project_id || proj?.id,
          return_project_id: snap?.active_project_id,
        });
        if (next) {
          applySnapshot(next, true);
          const sr = next.swarm_sync_result;
          showToast(sr ? `已同步 Swarm：新建 ${sr.created}，更新 ${sr.updated} 项任务` : "已同步 Swarm 到甘特图");
        }
      },
      onOpenTask: openDrawerFor,
      onOpenDispatch: () => {
        if (snap) openSwarmDispatchModal(document.body, { app, tasks: snap.tasks, projects: snap.projects });
      },
    });
    return;
  }

  if (tabScope === "sessions") {
    renderSessionsView(content);
    return;
  }

  if (tabScope === "backlog") {
    renderListView(content, {
      tasks,
      mode: "backlog",
      onOpenTask: openDrawerFor,
      onQuickAdd: openCreateModal,
      onMoveToTodo: async (task) => {
        const next = await callAppTool<Snapshot>("board_app_save_task", {
          task_id: task.id,
          status: "todo",
          return_project_id: snap?.active_project_id,
        });
        if (next) {
          applySnapshot(next, true);
          showToast(`已将 ${task.task_key} 移入待办`);
        }
      },
      onScheduleToday: async (task) => {
        const next = await callAppTool<Snapshot>("board_app_save_task", {
          task_id: task.id,
          start_date: snap!.today,
          due_date: addDays(snap!.today, 2),
          return_project_id: snap?.active_project_id,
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
      railWidth: allMode ? 286 : 264,
      showDependencies: true,
      showProjectBadge: allMode,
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
        const next = await callAppTool<Snapshot>("board_app_save_task", {
          task_id: task.id,
          start_date: startDate,
          due_date: dueDate,
          return_project_id: snap?.active_project_id,
        });
        if (next) {
          applySnapshot(next, true);
          showToast(`${task.task_key} 已更新排期`);
        }
      },
      onScheduleToday: async (task) => {
        const next = await callAppTool<Snapshot>("board_app_save_task", {
          task_id: task.id,
          start_date: snap!.today,
          due_date: addDays(snap!.today, 2),
          return_project_id: snap?.active_project_id,
        });
        if (next) {
          applySnapshot(next, true);
          showToast(`${task.task_key} 已加入甘特图`);
        }
      },
      onCreateTask: () => openCreateModal("todo"),
      onScanWorkspace: !allMode && proj?.workspace_path ? openScanForActive : undefined,
      onOpenSessions:
        (snap.conversations || []).length > 0
          ? () => {
              tabScope = "sessions";
              renderAll();
            }
          : undefined,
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
        const next = await callAppTool<Snapshot>("board_app_save_task", {
          task_id: taskId,
          status: newStatus,
          return_project_id: snap?.active_project_id,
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
      const next = await callAppTool<Snapshot>("board_app_save_task", {
        task_id: task.id,
        status: "todo",
        return_project_id: snap?.active_project_id,
      });
      if (next) applySnapshot(next, true);
    },
    onScheduleToday: async (task) => {
      const next = await callAppTool<Snapshot>("board_app_save_task", {
        task_id: task.id,
        start_date: snap!.today,
        due_date: addDays(snap!.today, 2),
        return_project_id: snap?.active_project_id,
      });
      if (next) {
        applySnapshot(next, true);
        showToast(`${task.task_key} 已加入甘特图`);
      }
    },
  });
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

function isUserInteracting(): boolean {
  if (openDrawerTaskId) return true;
  if (document.querySelector(".modal-backdrop, .drawer-backdrop")) return true;
  const act = document.activeElement as HTMLElement | null;
  if (act && (act.tagName === "INPUT" || act.tagName === "TEXTAREA" || act.tagName === "SELECT")) {
    return true;
  }
  return false;
}

function openWorkspaceCommandPalette(): void {
  if (!snap) return;
  openCommandPalette(document.body, {
    snapshot: snap,
    onSelectProject: async (pid, requestedView) => {
      if (requestedView === "today") tabScope = "today";
      else if (requestedView === "gantt" || requestedView === "board" || requestedView === "list") {
        tabScope = "tasks";
        viewMode = requestedView;
      } else if (pid === INBOX_PROJECT_ID) {
        tabScope = "tasks";
        if (viewMode === "gantt") viewMode = "list";
      }
      if (snap && pid !== snap.active_project_id) {
        didInitialScroll = false;
        await savePrefs({ active_project_id: pid });
        await refresh(pid);
      } else {
        renderAll();
      }
    },
    onSelectView: (v) => {
      if (v === "today" || v === "backlog" || v === "sessions" || v === "swarms" || v === "review") {
        tabScope = v;
        if (v === "review") void loadReviewData(true);
      } else {
        tabScope = "tasks";
        viewMode = v;
        void savePrefs({ view_mode: viewMode });
      }
      renderAll();
    },
    onOpenTask: async (taskId, taskPid) => {
      if (snap?.tasks.some((t) => t.id === taskId)) {
        openDrawerFor(taskId);
        return;
      }
      didInitialScroll = false;
      await savePrefs({ active_project_id: taskPid });
      await refresh(taskPid);
      openDrawerFor(taskId);
    },
    onQuickCapture: async (rawText, intoInbox) => {
      if (!snap) return;
      const parsed = parseQuickInput(rawText, snap.today);
      await actions.quickCreate({
        title: parsed.title || rawText,
        project_id: intoInbox ? INBOX_PROJECT_ID : activeProject()?.id || INBOX_PROJECT_ID,
        priority: parsed.priority || "medium",
        estimate_minutes: parsed.estimate_minutes || 25,
        labels: parsed.labels,
        recurrence: parsed.recurrence,
        target_date: parsed.target_date,
      });
    },
    onToggleTimer: () => {
      if (!snap) return;
      if (snap.preferences?.active_timer) {
        void actions.stopTimer();
        return;
      }
      const buckets = classifyTodayTasks(snap.tasks, snap.today, null);
      const first = buckets.today[0] || buckets.overdue[0];
      if (first) {
        void actions.startTimer(first, "pomodoro", Number(snap.preferences?.pomodoro_minutes || 25));
      } else {
        showToast("当前没有可计时的今日待办");
      }
    },
    onStartBreak: () => {
      void actions.startBreak(Number(snap?.preferences?.break_minutes || 5));
    },
    onOpenFinishDay: () => {
      if (!snap) return;
      const buckets = classifyTodayTasks(snap.tasks, snap.today, snap.preferences?.active_timer?.task_id);
      openFinishDayModal(document.body, {
        unfinished: [...buckets.overdue, ...buckets.today],
        doneCount: buckets.doneToday.length,
        focusSeconds: snap.today_stats?.focus_seconds_today ?? 0,
        tomorrowIso: addDays(snap.today, 1),
        onConfirm: actions.finishDay,
      });
    },
    onOpenMorningBrief: () => openMorningBriefForWorkspace(),
    onOpenBackup: () => openBackupModalForWorkspace(),
    onOpenImportExport: () => {
      root.querySelector<HTMLButtonElement>("#kw-ie-btn")?.click();
    },
    onOpenNewTask: () => {
      root.querySelector<HTMLButtonElement>("#kw-new-task")?.click();
    },
  });
}

window.addEventListener("keydown", (e) => {
  if (!snap) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    const existing = document.querySelector(".cmd-backdrop");
    if (existing) existing.remove();
    else openWorkspaceCommandPalette();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (isUserInteracting()) return;

  const key = e.key.toLowerCase();
  if (e.key === "?") {
    e.preventDefault();
    openShortcutsModal(document.body);
  } else if (key === "t") {
    e.preventDefault();
    root.querySelector<HTMLButtonElement>("#kw-open-today-all")?.click();
  } else if (key === "m") {
    e.preventDefault();
    openMorningBriefForWorkspace();
  } else if (key === "i") {
    e.preventDefault();
    root.querySelector<HTMLButtonElement>("#kw-open-inbox")?.click();
  } else if (key === "r") {
    e.preventDefault();
    root.querySelector<HTMLButtonElement>("#kw-open-review-all")?.click();
  } else if (key === "g") {
    e.preventDefault();
    tabScope = "tasks";
    viewMode = "gantt";
    void savePrefs({ view_mode: viewMode });
    renderAll();
  } else if (key === "b") {
    e.preventDefault();
    tabScope = "tasks";
    viewMode = "board";
    void savePrefs({ view_mode: viewMode });
    renderAll();
  } else if (key === "l") {
    e.preventDefault();
    tabScope = "tasks";
    viewMode = "list";
    void savePrefs({ view_mode: viewMode });
    renderAll();
  } else if (key === "n") {
    e.preventDefault();
    const qInp = root.querySelector<HTMLInputElement>("#kt-quick-input");
    if (qInp) qInp.focus();
    else root.querySelector<HTMLButtonElement>("#kw-new-task")?.click();
  } else if (e.code === "Space") {
    e.preventDefault();
    if (snap.preferences?.active_timer) {
      void actions.stopTimer();
    } else {
      const buckets = classifyTodayTasks(snap.tasks, snap.today, null);
      const first = buckets.today[0] || buckets.overdue[0];
      if (first) void actions.startTimer(first, "pomodoro", Number(snap.preferences?.pomodoro_minutes || 25));
    }
  }
});

window.setInterval(() => {
  if (!document.hidden && !isUserInteracting() && snap) {
    void refresh(snap.active_project_id);
  }
}, 6000);

renderAll();
await app.connect();
applyThemeFromContext(app.getHostContext());
if (!snap) {
  void refresh();
}
