import type { App } from "@modelcontextprotocol/ext-apps";
import { ICONS } from "./icons.js";
import { renderMarkdownSafe } from "./markdown.js";
import { RECURRENCE_OPTIONS } from "./quickparse.js";
import type {
  ExternalLinkItem,
  ExternalLinkKind,
  LabelItem,
  Project,
  SubtaskItem,
  Task,
  TaskPriority,
  TaskStatus,
  TodoSyncResult,
} from "./types.js";
import { ALL_STATUSES, INBOX_PROJECT_ID, PRIORITY_META, STATUS_META } from "./types.js";
import { buildAgentPrompt, copyText, escapeHtml, openFileInAuxPane, showToast } from "./utils.js";

const LINK_KIND_LABEL: Record<ExternalLinkKind, string> = {
  pr: "PR",
  issue: "Issue",
  doc: "文档",
  commit: "Commit",
  link: "链接",
};

function inferLinkKind(url: string): ExternalLinkKind {
  const low = url.toLowerCase();
  if (low.includes("/pull/") || low.includes("/merge_requests/")) return "pr";
  if (low.includes("/issues/") || low.includes("/issue/")) return "issue";
  if (low.includes("/commit/") || low.includes("/commits/")) return "commit";
  if (/notion\.|feishu\.|larkoffice\.|docs\.google\.|yuque\.|confluence|\/wiki|\.md/i.test(low)) return "doc";
  return "link";
}

export interface DrawerOptions {
  app: App;
  task: Task;
  project: Project | null;
  projects?: Project[];
  inboxProject?: Project;
  allTasks: Task[];
  labelPalette: LabelItem[];
  onClose: () => void;
  onSave: (taskId: string, patch: Record<string, unknown>) => Promise<void>;
  onDelete: (taskId: string) => Promise<void>;
  onSyncTodoFile?: (taskId: string) => Promise<TodoSyncResult | null>;
}

export function openTaskDrawer(host: HTMLElement, opts: DrawerOptions): () => void {
  const { app, project, allTasks, labelPalette } = opts;
  let draft: Task = JSON.parse(JSON.stringify(opts.task));
  if (!Array.isArray(draft.external_links)) draft.external_links = [];
  let confirmDelete = false;
  let saving = false;
  let syncingTodo = false;
  let descMode: "preview" | "edit" = draft.description.trim() ? "preview" : "edit";

  const caps = (app.getHostCapabilities?.() || {}) as Record<string, unknown>;
  const canMessage = Boolean(caps.message);
  const canContext = Boolean(caps.updateModelContext);

  const backdrop = document.createElement("div");
  backdrop.className = "drawer-backdrop";

  const persist = async (patch: Record<string, unknown>, quiet = true) => {
    if (saving) return;
    saving = true;
    try {
      await opts.onSave(draft.id, patch);
      if (!quiet) showToast("已保存更改");
    } catch (err) {
      showToast(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      saving = false;
    }
  };

  const render = () => {
    const selectedLabelSet = new Set(draft.labels.map((l) => l.name.toLowerCase()));
    const availableLabels = [...labelPalette];
    for (const l of draft.labels) {
      if (!availableLabels.some((x) => x.name.toLowerCase() === l.name.toLowerCase())) {
        availableLabels.push(l);
      }
    }

    const otherTasks = allTasks.filter((t) => t.id !== draft.id);
    const doneSubCount = draft.subtasks.filter((s) => s.done).length;

    backdrop.innerHTML = `
      <aside class="drawer" role="dialog" aria-label="任务详情">
        <div class="drawer-head">
          <div style="display:flex;align-items:center;gap:7px">
            <span class="card-key" style="font-size:12px;font-weight:600">${escapeHtml(draft.task_key)}</span>
            ${project ? `<span class="meta-chip">${escapeHtml(project.name)}</span>` : ""}
            ${draft.linked_swarm_id ? `<span class="swarm-badge" title="Swarm ${escapeHtml(draft.linked_swarm_id)}">Swarm</span>` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:4px">
            <button type="button" class="btn btn-danger btn-sm" id="kd-del">
              ${ICONS.trash}<span>${confirmDelete ? "确认删除?" : "删除"}</span>
            </button>
            <button type="button" class="btn btn-ghost btn-icon" id="kd-close" aria-label="关闭">${ICONS.close}</button>
          </div>
        </div>

        <div class="drawer-body">
          <input class="drawer-title-input" id="kd-title" value="${escapeHtml(draft.title)}" placeholder="任务标题..." />

          <div class="agent-box">
            <div class="agent-box-title">${ICONS.spark}<span>Antigravity Agent 协作</span></div>
            <div class="agent-actions">
              ${
                canMessage
                  ? `<button type="button" class="btn btn-primary btn-sm" id="kd-send-agent">${ICONS.spark}<span>交给当前对话处理</span></button>
                     <button type="button" class="btn btn-sm" id="kd-send-new">新建后台会话执行</button>`
                  : ""
              }
              ${
                canContext
                  ? `<button type="button" class="btn btn-sm" id="kd-attach-ctx">${ICONS.paperclip}<span>附加到下条消息</span></button>`
                  : ""
              }
              <button type="button" class="btn btn-sm" id="kd-copy-prompt">${ICONS.copy}<span>复制 Agent 指令</span></button>
            </div>
            ${
              !canMessage && !canContext
                ? `<div style="font-size:11px;color:var(--k-muted)">提示：全屏视图不绑定具体对话，可复制指令或从右侧「概览 → 插件 → 项目甘特图」直接一键派发到当前对话。</div>`
                : ""
            }
          </div>

          <div class="field-grid">
            <div class="field">
              <label for="kd-status">状态</label>
              <select class="select" id="kd-status">
                ${ALL_STATUSES.map(
                  (st) => `<option value="${st}" ${draft.status === st ? "selected" : ""}>${escapeHtml(STATUS_META[st].label)}</option>`
                ).join("")}
              </select>
            </div>
            <div class="field">
              <label for="kd-priority">优先级</label>
              <select class="select" id="kd-priority">
                ${(["urgent", "high", "medium", "low", "none"] as TaskPriority[])
                  .map(
                    (pr) => `<option value="${pr}" ${draft.priority === pr ? "selected" : ""}>${escapeHtml(PRIORITY_META[pr].label)}</option>`
                  )
                  .join("")}
              </select>
            </div>
            <div class="field">
              <label for="kd-start">开始日期</label>
              <input class="input" type="date" id="kd-start" value="${escapeHtml(draft.start_date || "")}" />
            </div>
            <div class="field">
              <label for="kd-due">截止日期</label>
              <input class="input" type="date" id="kd-due" value="${escapeHtml(draft.due_date || "")}" />
            </div>
            <div class="field">
              <label for="kd-estimate">预计耗时 (分钟)</label>
              <input class="input" type="number" min="0" max="1440" step="5" id="kd-estimate" value="${draft.estimate_minutes || ""}" placeholder="如 25 / 45" />
            </div>
            <div class="field">
              <label for="kd-planned-today">今日固定 / 顺延日期${draft.spent_seconds ? ` · 已专注 ${Math.floor(draft.spent_seconds / 60)}m` : ""}</label>
              <input class="input" type="date" id="kd-planned-today" value="${escapeHtml(draft.planned_today || "")}" />
            </div>
            <div class="field">
              <label for="kd-recurrence">周期重复</label>
              <select class="select" id="kd-recurrence">
                ${RECURRENCE_OPTIONS.map(
                  (r) => `<option value="${escapeHtml(r.value)}" ${(draft.recurrence || "") === r.value ? "selected" : ""}>${escapeHtml(r.label)}</option>`
                ).join("")}
                ${
                  draft.recurrence && !RECURRENCE_OPTIONS.some((r) => r.value === draft.recurrence)
                    ? `<option value="${escapeHtml(draft.recurrence)}" selected>${escapeHtml(draft.recurrence)}</option>`
                    : ""
                }
              </select>
            </div>
            ${
              opts.projects && opts.projects.length > 0
                ? `<div class="field">
                    <label for="kd-project">所属项目（支持从收集箱转入）</label>
                    <select class="select" id="kd-project">
                      <option value="${INBOX_PROJECT_ID}" ${draft.project_id === INBOX_PROJECT_ID ? "selected" : ""}>📥 ${escapeHtml(opts.inboxProject?.name || "收集箱 · 日常")}</option>
                      ${opts.projects
                        .filter((p) => p.id !== INBOX_PROJECT_ID)
                        .map(
                          (p) => `<option value="${escapeHtml(p.id)}" ${draft.project_id === p.id ? "selected" : ""}>${escapeHtml(p.name)} (${escapeHtml(p.key)})</option>`
                        )
                        .join("")}
                    </select>
                  </div>`
                : ""
            }
          </div>

          <div class="field">
            <label for="kd-assignee">负责人</label>
            <input class="input" id="kd-assignee" value="${escapeHtml(draft.assignee)}" placeholder="如 Bi / Agent" />
          </div>

          <div class="field">
            <label>标签</label>
            <div class="label-picker" id="kd-labels">
              ${availableLabels
                .map((l) => {
                  const sel = selectedLabelSet.has(l.name.toLowerCase());
                  return `<button type="button" class="label-toggle ${sel ? "is-selected" : ""}" data-toggle-label="${escapeHtml(l.name)}" data-label-color="${escapeHtml(l.color)}">
                    <span class="label-dot" style="background:${escapeHtml(l.color)}"></span>
                    <span>${escapeHtml(l.name)}</span>
                  </button>`;
                })
                .join("")}
            </div>
            <div class="subtask-add">
              <input class="input" id="kd-new-label" placeholder="自定义标签回车添加..." />
              <button type="button" class="btn btn-sm" id="kd-add-label">添加</button>
            </div>
          </div>

          <div class="field">
            <div class="drawer-sec-head">
              <label for="kd-desc" style="margin:0">任务档案 · Markdown 笔记 / 验收标准</label>
              <div class="seg" style="padding:2px">
                <button type="button" class="seg-btn ${descMode === "preview" ? "is-active" : ""}" data-desc-mode="preview" style="height:22px;padding:0 8px;font-size:11px">${ICONS.eye}<span>预览</span></button>
                <button type="button" class="seg-btn ${descMode === "edit" ? "is-active" : ""}" data-desc-mode="edit" style="height:22px;padding:0 8px;font-size:11px">${ICONS.edit}<span>编辑</span></button>
              </div>
            </div>
            ${
              descMode === "preview"
                ? `<div class="md-preview-box" id="kd-desc-preview" title="双击进入 Markdown 编辑">${renderMarkdownSafe(draft.description)}</div>`
                : `<textarea class="textarea" id="kd-desc" style="min-height:132px;font-family:var(--k-mono);font-size:12px" placeholder="支持 Markdown 标题、加粗、代码块、- [ ] 列表与链接...">${escapeHtml(draft.description)}</textarea>`
            }
          </div>

          <div class="field">
            <label>子任务清单 (${doneSubCount}/${draft.subtasks.length})</label>
            <div class="subtask-list">
              ${draft.subtasks
                .map(
                  (s, idx) => `<div class="subtask-row ${s.done ? "is-done" : ""}">
                    <input type="checkbox" data-sub-toggle="${idx}" ${s.done ? "checked" : ""} />
                    <span style="flex:1;font-size:12.5px">${escapeHtml(s.title)}</span>
                    <button type="button" class="btn btn-ghost btn-icon btn-sm" data-sub-del="${idx}" title="移除">${ICONS.close}</button>
                  </div>`
                )
                .join("")}
            </div>
            <div class="subtask-add">
              <input class="input" id="kd-new-sub" placeholder="添加子任务回车确认..." />
              <button type="button" class="btn btn-sm" id="kd-add-sub">添加</button>
            </div>
          </div>

          <div class="field">
            <label>前置依赖 (Blocked by)</label>
            <div class="label-picker">
              ${
                otherTasks.length
                  ? otherTasks
                      .map((ot) => {
                        const sel = draft.blocked_by.includes(ot.id);
                        return `<button type="button" class="label-toggle ${sel ? "is-selected" : ""}" data-dep-toggle="${escapeHtml(ot.id)}">
                          <span>${escapeHtml(ot.task_key)}</span>
                          <span style="max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(ot.title)}</span>
                        </button>`;
                      })
                      .join("")
                  : `<span style="font-size:11.5px;color:var(--k-subtle)">项目暂无其他可关联任务</span>`
              }
            </div>
          </div>

          <div class="field">
            <label>关联代码文件</label>
            <div style="display:flex;flex-wrap:wrap;gap:5px">
              ${draft.linked_files
                .map(
                  (fp, idx) => `<span class="meta-chip" style="max-width:100%">
                    <button type="button" class="btn-ghost" data-open-file="${escapeHtml(fp)}" style="border:0;background:transparent;padding:0;cursor:pointer;display:inline-flex;align-items:center;gap:4px;max-width:290px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(fp)}">
                      ${ICONS.file}<span>${escapeHtml(fp.split("/").pop() || fp)}</span>
                    </button>
                    <button type="button" class="btn-ghost" data-del-file="${idx}" style="border:0;background:transparent;padding:0 2px;cursor:pointer" title="移除">×</button>
                  </span>`
                )
                .join("")}
            </div>
            <div class="subtask-add">
              <input class="input" id="kd-new-file" placeholder="输入绝对文件路径，如 ${escapeHtml(project?.workspace_path || "/path/to/file.ts")}" />
              <button type="button" class="btn btn-sm" id="kd-add-file">关联</button>
            </div>
          </div>

          <div class="field">
            <label>关联外部链接 (PR / Issue / 在线文档 / Commit)</label>
            <div class="ext-link-list">
              ${
                (draft.external_links || []).length
                  ? (draft.external_links || [])
                      .map(
                        (item: ExternalLinkItem, idx: number) => `<div class="ext-link-chip">
                          <span class="ext-link-kind is-${escapeHtml(item.kind || "link")}">${escapeHtml(LINK_KIND_LABEL[item.kind] || "链接")}</span>
                          <button type="button" class="ext-link-btn" data-open-ext="${escapeHtml(item.url)}" title="${escapeHtml(item.url)}">
                            <span>${escapeHtml(item.title || item.url)}</span>
                            ${ICONS.externalLink}
                          </button>
                          <button type="button" class="btn-ghost" data-del-ext="${idx}" style="border:0;background:transparent;padding:0 3px;cursor:pointer;color:var(--k-subtle)" title="移除">×</button>
                        </div>`
                      )
                      .join("")
                  : `<span style="font-size:11.5px;color:var(--k-subtle)">可粘贴 GitHub PR、Issue、飞书/Notion 文档链接集中归档</span>`
              }
            </div>
            <div class="ext-link-add">
              <input class="input" id="kd-ext-title" placeholder="标题（选填）" style="max-width:130px" />
              <input class="input" id="kd-ext-url" placeholder="https://github.com/... 或文档链接" style="flex:1" />
              <button type="button" class="btn btn-sm" id="kd-add-ext">添加</button>
            </div>
          </div>

          ${(() => {
            const mdLinked = draft.linked_files.find((f) => f.toLowerCase().endsWith(".md")) || "";
            const srcLabel = draft.source_todo?.relative_file
              ? `${draft.source_todo.relative_file}${draft.source_todo.line_no ? `:${draft.source_todo.line_no}` : ""}`
              : mdLinked
                ? mdLinked.split("/").pop() || mdLinked
                : "";
            const hasDescRef = /来源：\s*`[^`:\n]+\.md:\d+`/i.test(draft.description || "");
            if (!opts.onSyncTodoFile || (!draft.source_todo && !mdLinked && !hasDescRef)) return "";
            const targetMark = draft.status === "done" ? "[x] 已完成" : "[ ] 未完成";
            return `
              <div class="todo-sync-box">
                <div class="todo-sync-info">
                  <div class="todo-sync-title">${ICONS.checkSquare}<span>Markdown 源文件按需回写</span></div>
                  <div class="todo-sync-sub">
                    目标：<code>${escapeHtml(srcLabel || "工作区 .md 文件")}</code> · 当前将同步为 <strong>${targetMark}</strong>（仅点击时写入）
                  </div>
                </div>
                <button type="button" class="btn btn-sm" id="kd-sync-todo" ${syncingTodo ? "disabled" : ""}>
                  ${ICONS.refresh}<span>${syncingTodo ? "同步中..." : "同步回 TODO.md"}</span>
                </button>
              </div>
            `;
          })()}
        </div>
      </aside>
    `;

    wireEvents();
  };

  const wireEvents = () => {
    backdrop.querySelector("#kd-close")?.addEventListener("click", close);
    backdrop.querySelector("#kd-del")?.addEventListener("click", () => {
      if (!confirmDelete) {
        confirmDelete = true;
        render();
        return;
      }
      void opts.onDelete(draft.id).then(close);
    });

    const titleEl = backdrop.querySelector<HTMLInputElement>("#kd-title");
    titleEl?.addEventListener("change", () => {
      const val = titleEl.value.trim();
      if (val && val !== draft.title) {
        draft.title = val;
        void persist({ title: val });
      }
    });

    backdrop.querySelector<HTMLSelectElement>("#kd-status")?.addEventListener("change", (e) => {
      draft.status = (e.target as HTMLSelectElement).value as TaskStatus;
      render();
      void persist({ status: draft.status });
    });

    backdrop.querySelector<HTMLSelectElement>("#kd-priority")?.addEventListener("change", (e) => {
      draft.priority = (e.target as HTMLSelectElement).value as TaskPriority;
      void persist({ priority: draft.priority });
    });

    backdrop.querySelector<HTMLInputElement>("#kd-start")?.addEventListener("change", (e) => {
      draft.start_date = (e.target as HTMLInputElement).value || null;
      void persist({ start_date: draft.start_date, due_date: draft.due_date });
    });

    backdrop.querySelector<HTMLInputElement>("#kd-due")?.addEventListener("change", (e) => {
      draft.due_date = (e.target as HTMLInputElement).value || null;
      void persist({ start_date: draft.start_date, due_date: draft.due_date });
    });

    backdrop.querySelector<HTMLInputElement>("#kd-estimate")?.addEventListener("change", (e) => {
      const val = Math.max(0, Math.min(1440, parseInt((e.target as HTMLInputElement).value || "0", 10) || 0));
      draft.estimate_minutes = val;
      void persist({ estimate_minutes: val });
    });

    backdrop.querySelector<HTMLInputElement>("#kd-planned-today")?.addEventListener("change", (e) => {
      draft.planned_today = (e.target as HTMLInputElement).value || null;
      void persist({ planned_today: draft.planned_today });
    });

    backdrop.querySelector<HTMLSelectElement>("#kd-recurrence")?.addEventListener("change", (e) => {
      draft.recurrence = (e.target as HTMLSelectElement).value || "";
      void persist({ recurrence: draft.recurrence });
    });

    backdrop.querySelector<HTMLSelectElement>("#kd-project")?.addEventListener("change", (e) => {
      const nextPid = (e.target as HTMLSelectElement).value;
      if (nextPid && nextPid !== draft.project_id) {
        draft.project_id = nextPid;
        void persist({ move_to_project_id: nextPid }, false);
      }
    });

    backdrop.querySelector<HTMLInputElement>("#kd-assignee")?.addEventListener("change", (e) => {
      draft.assignee = (e.target as HTMLInputElement).value.trim();
      void persist({ assignee: draft.assignee });
    });

    backdrop.querySelectorAll<HTMLButtonElement>("[data-desc-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.descMode as "preview" | "edit";
        if (nextMode === descMode) return;
        const ta = backdrop.querySelector<HTMLTextAreaElement>("#kd-desc");
        if (ta && ta.value !== draft.description) {
          draft.description = ta.value;
          void persist({ description: draft.description });
        }
        descMode = nextMode;
        render();
        if (descMode === "edit") {
          window.setTimeout(() => backdrop.querySelector<HTMLTextAreaElement>("#kd-desc")?.focus(), 15);
        }
      });
    });

    backdrop.querySelector("#kd-desc-preview")?.addEventListener("dblclick", () => {
      descMode = "edit";
      render();
      window.setTimeout(() => backdrop.querySelector<HTMLTextAreaElement>("#kd-desc")?.focus(), 15);
    });

    backdrop.querySelector<HTMLTextAreaElement>("#kd-desc")?.addEventListener("change", (e) => {
      draft.description = (e.target as HTMLTextAreaElement).value;
      void persist({ description: draft.description });
    });

    // Labels
    backdrop.querySelectorAll<HTMLButtonElement>("[data-toggle-label]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const name = btn.dataset.toggleLabel || "";
        const color = btn.dataset.labelColor || "#3b82f6";
        const idx = draft.labels.findIndex((l) => l.name.toLowerCase() === name.toLowerCase());
        if (idx >= 0) draft.labels.splice(idx, 1);
        else draft.labels.push({ name, color });
        render();
        void persist({ labels: draft.labels });
      });
    });

    const addCustomLabel = () => {
      const inp = backdrop.querySelector<HTMLInputElement>("#kd-new-label");
      const name = inp?.value.trim() || "";
      if (!name) return;
      if (!draft.labels.some((l) => l.name.toLowerCase() === name.toLowerCase())) {
        draft.labels.push({ name, color: "#6366f1" });
        render();
        void persist({ labels: draft.labels });
      }
    };
    backdrop.querySelector("#kd-add-label")?.addEventListener("click", addCustomLabel);
    backdrop.querySelector<HTMLInputElement>("#kd-new-label")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addCustomLabel();
      }
    });

    // Subtasks
    backdrop.querySelectorAll<HTMLInputElement>("[data-sub-toggle]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const idx = Number(cb.dataset.subToggle);
        if (draft.subtasks[idx]) {
          draft.subtasks[idx].done = cb.checked;
          render();
          void persist({ subtasks: draft.subtasks });
        }
      });
    });
    backdrop.querySelectorAll<HTMLButtonElement>("[data-sub-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.subDel);
        draft.subtasks.splice(idx, 1);
        render();
        void persist({ subtasks: draft.subtasks });
      });
    });
    const addSub = () => {
      const inp = backdrop.querySelector<HTMLInputElement>("#kd-new-sub");
      const title = inp?.value.trim() || "";
      if (!title) return;
      const item: SubtaskItem = { id: `sub_${Date.now().toString(36)}`, title, done: false };
      draft.subtasks.push(item);
      render();
      void persist({ subtasks: draft.subtasks });
    };
    backdrop.querySelector("#kd-add-sub")?.addEventListener("click", addSub);
    backdrop.querySelector<HTMLInputElement>("#kd-new-sub")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addSub();
      }
    });

    // Dependencies
    backdrop.querySelectorAll<HTMLButtonElement>("[data-dep-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.depToggle || "";
        const idx = draft.blocked_by.indexOf(id);
        if (idx >= 0) draft.blocked_by.splice(idx, 1);
        else draft.blocked_by.push(id);
        render();
        void persist({ blocked_by: draft.blocked_by });
      });
    });

    // Linked files
    backdrop.querySelectorAll<HTMLButtonElement>("[data-open-file]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const fp = btn.dataset.openFile || "";
        const ok = await openFileInAuxPane(app, fp);
        if (!ok) {
          await copyText(fp);
          showToast("已复制文件路径");
        }
      });
    });
    backdrop.querySelectorAll<HTMLButtonElement>("[data-del-file]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.delFile);
        draft.linked_files.splice(idx, 1);
        render();
        void persist({ linked_files: draft.linked_files });
      });
    });
    const addFile = () => {
      const inp = backdrop.querySelector<HTMLInputElement>("#kd-new-file");
      const fp = inp?.value.trim() || "";
      if (!fp) return;
      if (!draft.linked_files.includes(fp)) {
        draft.linked_files.push(fp);
        render();
        void persist({ linked_files: draft.linked_files });
      }
    };
    backdrop.querySelector("#kd-add-file")?.addEventListener("click", addFile);
    backdrop.querySelector<HTMLInputElement>("#kd-new-file")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addFile();
      }
    });

    // External links
    backdrop.querySelectorAll<HTMLButtonElement>("[data-open-ext]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const url = btn.dataset.openExt || "";
        if (!url) return;
        let opened = false;
        if (/^https?:\/\//i.test(url)) {
          try {
            if (typeof (app as any).openLink === "function") {
              await (app as any).openLink({ url });
              opened = true;
            }
          } catch {
            opened = false;
          }
        }
        if (!opened) {
          const copied = await copyText(url);
          showToast(copied ? "已复制链接地址" : url);
        }
      });
    });
    backdrop.querySelectorAll<HTMLButtonElement>("[data-del-ext]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.delExt);
        draft.external_links = draft.external_links || [];
        draft.external_links.splice(idx, 1);
        render();
        void persist({ external_links: draft.external_links });
      });
    });
    const addExtLink = () => {
      const urlInp = backdrop.querySelector<HTMLInputElement>("#kd-ext-url");
      const titleInp = backdrop.querySelector<HTMLInputElement>("#kd-ext-title");
      const url = urlInp?.value.trim() || "";
      if (!url) return;
      if (/^\s*(?:javascript|data|vbscript):/i.test(url)) {
        showToast("不支持不安全的链接协议");
        return;
      }
      const title = titleInp?.value.trim() || url.replace(/^https?:\/\//i, "").replace(/\/$/, "").slice(0, 60);
      draft.external_links = draft.external_links || [];
      if (!draft.external_links.some((l) => l.url === url)) {
        draft.external_links.push({ title, url, kind: inferLinkKind(url) });
        render();
        void persist({ external_links: draft.external_links });
      }
    };
    backdrop.querySelector("#kd-add-ext")?.addEventListener("click", addExtLink);
    backdrop.querySelector<HTMLInputElement>("#kd-ext-url")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addExtLink();
      }
    });

    // On-demand TODO.md write-back
    backdrop.querySelector("#kd-sync-todo")?.addEventListener("click", async () => {
      if (!opts.onSyncTodoFile || syncingTodo) return;
      syncingTodo = true;
      render();
      try {
        const res = await opts.onSyncTodoFile(draft.id);
        if (res) {
          draft.source_todo = {
            file: res.file,
            relative_file: res.relative_file,
            line_no: res.line_no,
          };
          showToast(
            res.already_synced
              ? `${res.relative_file}:${res.line_no} 复选框状态已同步，无需修改`
              : `已更新 ${res.relative_file}:${res.line_no} 复选框状态`
          );
        }
      } catch (err) {
        showToast(`同步失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        syncingTodo = false;
        render();
      }
    });

    // Agent actions
    backdrop.querySelector("#kd-send-agent")?.addEventListener("click", async () => {
      const prompt = buildAgentPrompt(draft, project);
      try {
        await app.sendMessage({ role: "user", content: [{ type: "text", text: prompt }] });
        showToast(`已将 ${draft.task_key} 派发到当前对话`);
      } catch (err) {
        showToast(`发送失败：${err instanceof Error ? err.message : String(err)}`);
      }
    });

    backdrop.querySelector("#kd-send-new")?.addEventListener("click", async () => {
      const prompt = buildAgentPrompt(draft, project);
      try {
        await (app as any).sendMessage({
          role: "user",
          content: [{ type: "text", text: prompt }],
          _meta: { "com.google.antigravity/message": { target: "new" } },
        });
        showToast(`已为 ${draft.task_key} 启动新后台会话`);
      } catch (err) {
        showToast(`启动失败：${err instanceof Error ? err.message : String(err)}`);
      }
    });

    backdrop.querySelector("#kd-attach-ctx")?.addEventListener("click", async () => {
      const prompt = buildAgentPrompt(draft, project);
      try {
        await app.updateModelContext({ content: [{ type: "text", text: prompt }] });
        showToast(`已将 ${draft.task_key} 附加到下条消息上下文`);
      } catch (err) {
        showToast(`附加失败：${err instanceof Error ? err.message : String(err)}`);
      }
    });

    backdrop.querySelector("#kd-copy-prompt")?.addEventListener("click", async () => {
      const ok = await copyText(buildAgentPrompt(draft, project));
      showToast(ok ? "已复制 Agent 任务指令" : "复制失败");
    });
  };

  const onBackdropClick = (e: MouseEvent) => {
    if (e.target === backdrop) close();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };

  const close = () => {
    document.removeEventListener("keydown", onKeyDown);
    backdrop.removeEventListener("click", onBackdropClick);
    backdrop.remove();
    opts.onClose();
  };

  backdrop.addEventListener("click", onBackdropClick);
  document.addEventListener("keydown", onKeyDown);
  host.append(backdrop);
  render();
  return close;
}
