import { App } from "@modelcontextprotocol/ext-apps";
import { createBoardActions } from "./actions.js";
import { openCommandPalette } from "./command.js";
import { openTaskDrawer } from "./drawer.js";
import { renderGanttView } from "./gantt.js";
import { ICONS, priorityBadgeHtml, statusIcon } from "./icons.js";
import { openBackupModal, openProjectModal, openWorkspaceScanModal } from "./modals.js";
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
  ReviewRange,
  ReviewReportData,
  Snapshot,
  Task,
  TaskStatus,
  WorkspaceScanResult,
} from "./types.js";
import { ALL_PROJECTS_ID, ALL_STATUSES, INBOX_PROJECT_ID, STATUS_META } from "./types.js";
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
const app = new App({ name: "Agy Board · 项目甘特图", version: "1.1.0" }, {});

type AuxTab = "today" | "gantt" | "list" | "sessions" | "swarms" | "review";

let snap: Snapshot | null = null;
let auxTab: AuxTab = "gantt";
let barStyle: "kaneo" | "status" = "kaneo";
let showRail = true;
let windowStart = "";
let didInitialScroll = false;
let openDrawerTaskId: string | null = null;
let auxReviewData: ReviewReportData | null = null;
let auxReviewLoading = false;
let auxReviewRange: ReviewRange = "today";
let auxReviewGit = true;
let auxReviewSessions = true;
let auxReviewWip = true;
let auxReviewKey = "";

async function loadAuxReview(force = false): Promise<void> {
  if (!snap) return;
  const key = `${snap.active_project_id}|${auxReviewRange}|${auxReviewGit}|${auxReviewSessions}|${auxReviewWip}`;
  if (!force && (auxReviewLoading || (auxReviewKey === key && auxReviewData))) return;
  auxReviewLoading = true;
  if (auxTab === "review" && !auxReviewData) renderAll();
  try {
    const res = await callAppTool<ReviewReportData>("board_app_review", {
      range: auxReviewRange,
      project_id: snap.active_project_id,
      include_git: auxReviewGit,
      include_sessions: auxReviewSessions,
      include_in_progress: auxReviewWip,
    });
    if (res) {
      auxReviewData = res;
      auxReviewKey = key;
    }
  } catch (err) {
    showToast(`加载复盘失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    auxReviewLoading = false;
    if (auxTab === "review") renderAll();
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
  if (
    next.requested_view === "today" ||
    next.requested_view === "gantt" ||
    next.requested_view === "list" ||
    next.requested_view === "sessions" ||
    next.requested_view === "swarms" ||
    next.requested_view === "review"
  ) {
    auxTab = next.requested_view;
  }
  renderAll();
}

async function refresh(projectId?: string, preferActiveAgy = false): Promise<void> {
  try {
    const args: Record<string, unknown> = {};
    if (projectId) args.project_id = projectId;
    if (preferActiveAgy) args.prefer_active_agy = true;
    const data = await callAppTool<Snapshot>("board_app_bootstrap", args);
    if (data) applySnapshot(data, true);
  } catch {
    // ignore transient errors
  }
}

async function sendTaskToChat(task: Task): Promise<void> {
  const caps = (app.getHostCapabilities?.() || {}) as Record<string, unknown>;
  const taskProj = snap?.projects.find((p) => p.id === task.project_id) || activeProject();
  const prompt = buildAgentPrompt(task, taskProj);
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
  const taskProj = snap?.projects.find((p) => p.id === task.project_id) || activeProject();
  const prompt = buildAgentPrompt(task, taskProj);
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
  const taskProj = snap.projects.find((p) => p.id === task.project_id) || activeProject();
  openDrawerTaskId = taskId;
  openTaskDrawer(document.body, {
    app,
    task,
    project: taskProj,
    projects: snap.projects,
    inboxProject: snap.inbox_project,
    allTasks: snap.tasks.filter((t) => t.project_id === task.project_id),
    labelPalette: snap.label_palette,
    onClose: () => {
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

function openAuxMorningBrief(): void {
  if (!snap) return;
  const scopeId = auxTab === "today" ? ALL_PROJECTS_ID : snap.active_project_id;
  openMorningBriefModal(document.body, {
    app,
    onFetch: async () =>
      await callAppTool<MorningBriefData>("board_app_morning_brief", {
        project_id: scopeId,
        top_n: 3,
      }),
    onApply: async (taskIds) => {
      const next = await callAppTool<Snapshot>("board_app_morning_brief", {
        project_id: scopeId,
        apply_task_ids: taskIds,
        return_project_id: snap?.active_project_id,
      });
      if (next) {
        applySnapshot(next, true);
        const cnt = next.morning_apply_result?.applied ?? taskIds.length;
        showToast(`已采纳 ${cnt} 项排入今日待办`);
      }
    },
    onOpenTask: async (taskId, taskPid) => {
      if (snap?.tasks.some((t) => t.id === taskId)) {
        openDrawerFor(taskId);
        return;
      }
      didInitialScroll = false;
      await callAppTool("board_app_set_prefs", { patch: { active_project_id: taskPid } }).catch(() => {});
      await refresh(taskPid);
      openDrawerFor(taskId);
    },
  });
}

function openAuxBackupModal(): void {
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
        showToast(r ? `已恢复 ${r.projects} 个项目、${r.tasks} 项任务` : "备份恢复成功");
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
        showToast(`已导入 ${next.import_result?.imported ?? items.length} 条待办`);
      }
    },
  });
}

function renderCompactSessions(container: HTMLElement): void {
  if (!snap) return;
  const convs: ConversationItem[] = snap.conversations || [];
  if (!convs.length) {
    container.innerHTML = `<div class="empty-state"><h3>暂无关联会话</h3><p>该项目近期暂无 Antigravity 会话记录。</p></div>`;
    return;
  }

  container.innerHTML = `<div class="aux-board-wrap">
    ${convs
      .map((c) => {
        const btn = c.linked_task_id
          ? `<button type="button" class="btn btn-sm" data-ka-open-linked="${escapeHtml(c.linked_task_id)}">已关联 ${escapeHtml(c.linked_task_key)}</button>`
          : `<button type="button" class="btn btn-primary btn-sm" data-ka-imp-conv="${escapeHtml(c.conversation_id)}">${ICONS.plus} 排期</button>`;
        return `<div class="aux-task-item">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
            <span style="font-size:11px;color:var(--k-muted)">${escapeHtml(c.date)} · ${c.step_count}步${c.status === "running" ? " · ●运行中" : ""}</span>
            ${btn}
          </div>
          <div style="font-size:12.5px;font-weight:550">${escapeHtml(c.title)}</div>
        </div>`;
      })
      .join("")}
  </div>`;

  container.querySelectorAll<HTMLButtonElement>("[data-ka-open-linked]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.kaOpenLinked) openDrawerFor(btn.dataset.kaOpenLinked);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-ka-imp-conv]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cid = btn.dataset.kaImpConv || "";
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
        showToast("已转为甘特图任务");
      }
    });
  });
}

function renderCompactTasks(container: HTMLElement): void {
  if (!snap) return;
  const tasks = snap.tasks;
  const caps = (app.getHostCapabilities?.() || {}) as Record<string, unknown>;
  const canMsg = Boolean(caps.message);
  const canCtx = Boolean(caps.updateModelContext);

  const statuses: TaskStatus[] = ["in_progress", "in_review", "todo", "done", "backlog"];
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
                  <div style="display:flex;align-items:center;gap:5px">
                    <span class="card-key">${escapeHtml(t.task_key)}</span>
                    ${isAllProjects() && t.project_name ? `<span class="proj-pill">${escapeHtml(t.project_name)}</span>` : ""}
                  </div>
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
    groupsHtml ||
    `<div class="empty-state">
      <h3>该项目暂无任务</h3>
      <p>在上方输入回车创建，或切换到「会话」页签一键将 Antigravity 对话排入甘特图。</p>
    </div>`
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
      const next = await callAppTool<Snapshot>("board_app_save_task", {
        task_id: tid,
        status: sel.value,
        return_project_id: snap?.active_project_id,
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
    root.innerHTML = `<div class="empty-state"><p>正在同步 Antigravity 项目...</p></div>`;
    return;
  }

  const allMode = isAllProjects();
  const proj = activeProject();
  const todayBuckets = classifyTodayTasks(snap.tasks, snap.today, snap.preferences?.active_timer?.task_id);
  const todayCount = todayBuckets.overdue.length + todayBuckets.today.length;
  const convCount = (snap.conversations || []).length;
  const swarmCount = (snap.swarms || []).length;

  root.innerHTML = `
    <div class="aux-shell">
      <header class="aux-header">
        <div class="aux-header-proj">
          <select class="filter-select" id="ka-proj" style="flex:1;min-width:110px;max-width:190px;font-weight:600">
            <option value="${ALL_PROJECTS_ID}" ${allMode ? "selected" : ""}>全部项目总览 (${snap.total_stats.total})</option>
            <option value="${INBOX_PROJECT_ID}" ${snap.active_project_id === INBOX_PROJECT_ID ? "selected" : ""}>📥 收集箱 · 日常 (${snap.inbox_stats?.pending ?? 0})</option>
            ${snap.projects
              .filter((p) => p.id !== INBOX_PROJECT_ID && !p.archived)
              .map(
                (p) =>
                  `<option value="${escapeHtml(p.id)}" ${p.id === proj?.id ? "selected" : ""}>${p.is_active_agy ? "● " : ""}${escapeHtml(p.name)} (${p.stats.total})</option>`
              )
              .join("")}
            ${(() => {
              const arch = snap.projects.filter((p) => p.id !== INBOX_PROJECT_ID && p.archived);
              if (!arch.length) return "";
              return `<optgroup label="已归档项目 (${arch.length})">${arch
                .map(
                  (p) =>
                    `<option value="${escapeHtml(p.id)}" ${p.id === proj?.id ? "selected" : ""}>[归档] ${escapeHtml(p.name)} (${p.stats.total})</option>`
                )
                .join("")}</optgroup>`;
            })()}
          </select>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" id="ka-cmdk" title="打开命令面板与快速速记 (Cmd+K)">${ICONS.command}</button>
          <button type="button" class="btn btn-ghost btn-icon btn-sm ${auxTab === "review" ? "is-active" : ""}" id="ka-review-btn" title="复盘统计与一键日报/周报" style="${auxTab === "review" ? "background:var(--k-surface-2);color:var(--k-text)" : ""}">${ICONS.chart}</button>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" id="ka-dispatch-swarm" title="多选任务派发给 Swarm 团队">${ICONS.swarm}</button>
          ${
            !allMode && proj?.workspace_path
              ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" id="ka-scan" title="扫描工作区待办">${ICONS.scan}</button>`
              : ""
          }
          <button type="button" class="btn btn-ghost btn-icon btn-sm" id="ka-new-proj" title="新建项目">${ICONS.plus}</button>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" id="ka-refresh" title="刷新同步" style="margin-left:auto">${ICONS.refresh}</button>
        </div>

        <div class="aux-header-tabs">
          <div class="seg" style="width:100%;justify-content:space-between">
            <button type="button" class="seg-btn ${auxTab === "today" ? "is-active" : ""}" data-ka-view="today" style="flex:1">今日${todayCount ? `(${todayCount})` : ""}</button>
            <button type="button" class="seg-btn ${auxTab === "gantt" ? "is-active" : ""}" data-ka-view="gantt" style="flex:1">甘特</button>
            <button type="button" class="seg-btn ${auxTab === "list" ? "is-active" : ""}" data-ka-view="list" style="flex:1">任务</button>
            <button type="button" class="seg-btn ${auxTab === "sessions" ? "is-active" : ""}" data-ka-view="sessions" style="flex:1">会话${convCount ? `(${convCount})` : ""}</button>
            <button type="button" class="seg-btn ${auxTab === "swarms" ? "is-active" : ""}" data-ka-view="swarms" style="flex:1">Swarm${swarmCount ? `(${swarmCount})` : ""}</button>
          </div>
        </div>
      </header>

      ${
        auxTab !== "today" && auxTab !== "review"
          ? `<div class="aux-quick-add">
              <input id="ka-quick-input" placeholder="添加任务到「${escapeHtml(proj?.name || snap.projects[0]?.name || "当前项目")}」（回车排期今天）..." />
              <button type="button" class="btn btn-primary btn-sm" id="ka-quick-btn">添加</button>
            </div>`
          : ""
      }

      <main id="ka-content" style="flex:1;min-height:0;display:flex;flex-direction:column"></main>
    </div>
  `;

  root.querySelector<HTMLSelectElement>("#ka-proj")?.addEventListener("change", async (e) => {
    const pid = (e.target as HTMLSelectElement).value;
    didInitialScroll = false;
    await callAppTool("board_app_set_prefs", { patch: { active_project_id: pid } }).catch(() => {});
    await refresh(pid);
  });

  root.querySelector("#ka-cmdk")?.addEventListener("click", () => openAuxCommandPalette());
  root.querySelector("#ka-review-btn")?.addEventListener("click", () => {
    auxTab = auxTab === "review" ? "today" : "review";
    renderAll();
    if (auxTab === "review") void loadAuxReview(true);
  });
  root.querySelector("#ka-scan")?.addEventListener("click", () => openScanForActive());
  root.querySelector("#ka-dispatch-swarm")?.addEventListener("click", () => {
    if (snap) openSwarmDispatchModal(document.body, { app, tasks: snap.tasks, projects: snap.projects });
  });

  root.querySelector("#ka-new-proj")?.addEventListener("click", () => {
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

  root.querySelector("#ka-refresh")?.addEventListener("click", () => void refresh(snap?.active_project_id));

  root.querySelectorAll<HTMLButtonElement>("[data-ka-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      auxTab = btn.dataset.kaView as AuxTab;
      renderAll();
    });
  });

  const addQuick = async () => {
    const inp = root.querySelector<HTMLInputElement>("#ka-quick-input");
    const raw = inp?.value.trim() || "";
    if (!raw || !snap) return;
    if (inp) inp.value = "";
    const parsed = parseQuickInput(raw, snap.today);
    const targetPid = proj?.id || snap.projects[0]?.id || INBOX_PROJECT_ID;
    const sDate = parsed.target_date || snap.today;
    const dDate = parsed.target_date || addDays(snap.today, 2);
    const next = await callAppTool<Snapshot>("board_app_save_task", {
      project_id: targetPid,
      return_project_id: snap.active_project_id,
      title: parsed.title || raw,
      status: "todo",
      priority: parsed.priority || "medium",
      start_date: sDate,
      due_date: dDate,
      ...(parsed.estimate_minutes ? { estimate_minutes: parsed.estimate_minutes } : {}),
      ...(parsed.labels.length ? { labels: parsed.labels } : {}),
      ...(parsed.recurrence ? { recurrence: parsed.recurrence } : {}),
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
  if (auxTab === "review") {
    void loadAuxReview(false);
    renderReviewView(content, {
      data: auxReviewData,
      loading: auxReviewLoading,
      range: auxReviewRange,
      includeGit: auxReviewGit,
      includeSessions: auxReviewSessions,
      includeInProgress: auxReviewWip,
      compact: true,
      onChangeParams: (next) => {
        auxReviewRange = next.range;
        auxReviewGit = next.includeGit;
        auxReviewSessions = next.includeSessions;
        auxReviewWip = next.includeInProgress;
        void loadAuxReview(true);
      },
      onRefresh: () => void loadAuxReview(true),
      onOpenTask: openDrawerFor,
    });
  } else if (auxTab === "today") {
    renderTodayView(content, {
      tasks: snap.tasks,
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
      compact: true,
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
      onSendToChat: (task) => void sendTaskToChat(task),
      onOpenMorningBrief: openAuxMorningBrief,
    });
  } else if (auxTab === "gantt") {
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
      showProjectBadge: allMode,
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
        void callAppTool("board_app_set_prefs", { patch: { bar_style: barStyle } }).catch(() => {});
        renderAll();
      },
      onToggleRail: () => {
        showRail = !showRail;
        renderAll();
      },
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
          showToast(`${task.task_key} 已改期`);
        }
      },
      onScheduleToday: async (task) => {
        const next = await callAppTool<Snapshot>("board_app_save_task", {
          task_id: task.id,
          start_date: snap!.today,
          due_date: addDays(snap!.today, 2),
          return_project_id: snap?.active_project_id,
        });
        if (next) applySnapshot(next, true);
      },
      onCreateTask: () => root.querySelector<HTMLInputElement>("#ka-quick-input")?.focus(),
      onScanWorkspace: !allMode && proj?.workspace_path ? openScanForActive : undefined,
      onOpenSessions:
        convCount > 0
          ? () => {
              auxTab = "sessions";
              renderAll();
            }
          : undefined,
    });
    if (!didInitialScroll) {
      didInitialScroll = true;
      window.requestAnimationFrame(() => api.scrollToDate(snap!.today));
    }
  } else if (auxTab === "swarms") {
    renderSwarmView(content, {
      swarms: snap.swarms || [],
      showProjectBadge: allMode,
      compact: true,
      onSyncSwarm: async (sw) => {
        const next = await callAppTool<Snapshot>("board_app_sync_swarm", {
          swarm_id: sw.swarm_id,
          project_id: sw.project_id || proj?.id,
          return_project_id: snap?.active_project_id,
        });
        if (next) {
          applySnapshot(next, true);
          const sr = next.swarm_sync_result;
          showToast(sr ? `已同步 Swarm：新建 ${sr.created}，更新 ${sr.updated}` : "已同步 Swarm");
        }
      },
      onOpenTask: openDrawerFor,
      onOpenDispatch: () => {
        if (snap) openSwarmDispatchModal(document.body, { app, tasks: snap.tasks, projects: snap.projects });
      },
    });
  } else if (auxTab === "sessions") {
    renderCompactSessions(content);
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

function isUserInteracting(): boolean {
  if (openDrawerTaskId) return true;
  if (document.querySelector(".modal-backdrop, .drawer-backdrop")) return true;
  const act = document.activeElement as HTMLElement | null;
  if (act && (act.tagName === "INPUT" || act.tagName === "TEXTAREA" || act.tagName === "SELECT")) {
    return true;
  }
  return false;
}

function openAuxCommandPalette(): void {
  if (!snap) return;
  openCommandPalette(document.body, {
    snapshot: snap,
    onSelectProject: async (pid, requestedView) => {
      if (requestedView === "today" || requestedView === "gantt" || requestedView === "list" || requestedView === "swarms") {
        auxTab = requestedView;
      } else if (pid === INBOX_PROJECT_ID) {
        auxTab = "list";
      }
      if (snap && pid !== snap.active_project_id) {
        didInitialScroll = false;
        await callAppTool("board_app_set_prefs", { patch: { active_project_id: pid } }).catch(() => {});
        await refresh(pid);
      } else {
        renderAll();
      }
    },
    onSelectView: (v) => {
      if (v === "today" || v === "gantt" || v === "list" || v === "sessions" || v === "swarms" || v === "review") {
        auxTab = v;
        renderAll();
        if (v === "review") void loadAuxReview(true);
      } else if (v === "board" || v === "backlog") {
        auxTab = "list";
        renderAll();
      }
    },
    onOpenTask: async (taskId, taskPid) => {
      if (snap?.tasks.some((t) => t.id === taskId)) {
        openDrawerFor(taskId);
        return;
      }
      didInitialScroll = false;
      await callAppTool("board_app_set_prefs", { patch: { active_project_id: taskPid } }).catch(() => {});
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
      if (first) void actions.startTimer(first, "pomodoro", Number(snap.preferences?.pomodoro_minutes || 25));
      else showToast("当前没有可计时的今日待办");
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
    onOpenMorningBrief: () => openAuxMorningBrief(),
    onOpenBackup: () => openAuxBackupModal(),
  });
}

window.addEventListener("keydown", (e) => {
  if (!snap) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    const existing = document.querySelector(".cmd-backdrop");
    if (existing) existing.remove();
    else openAuxCommandPalette();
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
  void refresh(undefined, true);
}
