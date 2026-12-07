import { ICONS } from "./icons.js";
import type { BackupState, Project, ScannedTodo, TaskPriority, TaskStatus, WorkspaceScanResult } from "./types.js";
import { ALL_STATUSES, INBOX_PROJECT_ID, PRIORITY_META, PROJECT_COLORS, STATUS_META } from "./types.js";
import { addDays, copyText, downloadTextFile, escapeHtml, showToast } from "./utils.js";

export function openProjectModal(
  host: HTMLElement,
  opts: {
    project?: Project | null;
    defaultWorkspacePath?: string;
    onSave: (payload: {
      action: "create" | "update" | "delete" | "archive" | "unarchive";
      project_id?: string;
      name?: string;
      key?: string;
      workspace_path?: string;
      description?: string;
      color?: string;
    }) => Promise<void>;
  }
): void {
  const editing = opts.project || null;
  let selectedColor = editing?.color || PROJECT_COLORS[0];
  let confirmDel = false;

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";

  const close = () => {
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const render = () => {
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-label="${editing ? "编辑项目" : "新建项目"}">
        <div class="modal-head">
          <span>${editing ? "编辑项目设置" : "新建项目"}</span>
          <button type="button" class="btn btn-ghost btn-icon" id="pm-close">${ICONS.close}</button>
        </div>
        <div class="modal-body">
          <div class="field-grid">
            <div class="field">
              <label for="pm-name">项目名称 *</label>
              <input class="input" id="pm-name" value="${escapeHtml(editing?.name || "")}" placeholder="例如：毕业论文 / 网站重构" />
            </div>
            <div class="field">
              <label for="pm-key">项目编号前缀</label>
              <input class="input" id="pm-key" value="${escapeHtml(editing?.key || "")}" placeholder="2-6位字母，如 WEB" maxlength="6" />
            </div>
          </div>
          <div class="field">
            <label for="pm-ws">关联本地工作区目录（可选，用于扫描待办与 Agent 匹配）</label>
            <input class="input" id="pm-ws" value="${escapeHtml(editing?.workspace_path || opts.defaultWorkspacePath || "")}" placeholder="例如：/Users/bi/Desktop/Bi_CV" />
            ${
              editing?.workspace_paths && editing.workspace_paths.length > 1
                ? `<div style="font-size:11px;color:var(--k-muted)">Antigravity 共绑定 ${editing.workspace_paths.length} 个目录：${escapeHtml(editing.workspace_paths.join(" · "))}</div>`
                : ""
            }
          </div>
          <div class="field">
            <label>标识色</label>
            <div class="color-swatches">
              ${PROJECT_COLORS.map(
                (c) =>
                  `<button type="button" class="color-swatch ${selectedColor === c ? "is-selected" : ""}" data-swatch="${c}" style="background:${c}" aria-label="${c}"></button>`
              ).join("")}
            </div>
          </div>
          <div class="field">
            <label for="pm-desc">项目说明</label>
            <textarea class="textarea" id="pm-desc" placeholder="记录项目背景、阶段目标...">${escapeHtml(editing?.description || "")}</textarea>
          </div>
        </div>
        <div class="modal-foot" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${
              editing && editing.id !== INBOX_PROJECT_ID
                ? `<button type="button" class="btn" id="pm-archive" title="${editing.archived ? "恢复为活跃项目" : "归档后不再计入全局今日与总览"}">${ICONS.archive}<span>${editing.archived ? "恢复活跃" : "归档项目"}</span></button>
                   <button type="button" class="btn btn-danger" id="pm-del">${ICONS.trash}<span>${confirmDel ? "确认删除该项目及全部任务？" : "删除项目"}</span></button>`
                : ""
            }
          </div>
          <div style="display:flex;gap:8px">
            <button type="button" class="btn" id="pm-cancel">取消</button>
            <button type="button" class="btn btn-primary" id="pm-save">${editing ? "保存修改" : "创建项目"}</button>
          </div>
        </div>
      </div>
    `;

    backdrop.querySelector("#pm-close")?.addEventListener("click", close);
    backdrop.querySelector("#pm-cancel")?.addEventListener("click", close);
    backdrop.querySelectorAll<HTMLButtonElement>("[data-swatch]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedColor = btn.dataset.swatch || PROJECT_COLORS[0];
        backdrop.querySelectorAll(".color-swatch").forEach((el) => el.classList.remove("is-selected"));
        btn.classList.add("is-selected");
      });
    });

    backdrop.querySelector("#pm-archive")?.addEventListener("click", async () => {
      if (!editing) return;
      await opts.onSave({
        action: editing.archived ? "unarchive" : "archive",
        project_id: editing.id,
      });
      close();
    });

    backdrop.querySelector("#pm-del")?.addEventListener("click", async () => {
      if (!editing) return;
      if (!confirmDel) {
        confirmDel = true;
        render();
        return;
      }
      await opts.onSave({ action: "delete", project_id: editing.id });
      close();
    });

    backdrop.querySelector("#pm-save")?.addEventListener("click", async () => {
      const name = backdrop.querySelector<HTMLInputElement>("#pm-name")?.value.trim() || "";
      if (!name) {
        showToast("请填写项目名称");
        return;
      }
      const key = backdrop.querySelector<HTMLInputElement>("#pm-key")?.value.trim() || "";
      const workspace_path = backdrop.querySelector<HTMLInputElement>("#pm-ws")?.value.trim() || "";
      const description = backdrop.querySelector<HTMLTextAreaElement>("#pm-desc")?.value.trim() || "";
      await opts.onSave({
        action: editing ? "update" : "create",
        project_id: editing?.id,
        name,
        key: key || undefined,
        workspace_path,
        description,
        color: selectedColor,
      });
      close();
    });

    window.setTimeout(() => backdrop.querySelector<HTMLInputElement>("#pm-name")?.focus(), 20);
  };

  host.append(backdrop);
  render();
}

export function openNewTaskModal(
  host: HTMLElement,
  opts: {
    today: string;
    projects?: Project[];
    defaultProjectId?: string;
    defaultStatus?: TaskStatus;
    scheduleByDefault?: boolean;
    onCreate: (payload: Record<string, unknown>) => Promise<void>;
  }
): void {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  const close = () => {
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const defStatus = opts.defaultStatus || "todo";
  const defStart = opts.scheduleByDefault ? opts.today : "";
  const defDue = opts.scheduleByDefault ? addDays(opts.today, 3) : "";
  const showProjectSelect = Boolean(opts.projects && opts.projects.length > 0);

  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-label="新建任务">
      <div class="modal-head">
        <span>新建任务</span>
        <button type="button" class="btn btn-ghost btn-icon" id="nt-close">${ICONS.close}</button>
      </div>
      <div class="modal-body">
        ${
          showProjectSelect
            ? `<div class="field">
                <label for="nt-proj">归属项目</label>
                <select class="select" id="nt-proj">
                  ${opts.projects!
                    .map(
                      (p) =>
                        `<option value="${escapeHtml(p.id)}" ${p.id === opts.defaultProjectId ? "selected" : ""}>${escapeHtml(p.name)} (${escapeHtml(p.key)})</option>`
                    )
                    .join("")}
                </select>
              </div>`
            : ""
        }
        <div class="field">
          <label for="nt-title">任务标题 *</label>
          <input class="input" id="nt-title" placeholder="例如：实现登录鉴权接口" />
        </div>
        <div class="field-grid">
          <div class="field">
            <label for="nt-status">状态</label>
            <select class="select" id="nt-status">
              ${ALL_STATUSES.map(
                (st) => `<option value="${st}" ${defStatus === st ? "selected" : ""}>${escapeHtml(STATUS_META[st].label)}</option>`
              ).join("")}
            </select>
          </div>
          <div class="field">
            <label for="nt-priority">优先级</label>
            <select class="select" id="nt-priority">
              ${(["urgent", "high", "medium", "low", "none"] as TaskPriority[])
                .map(
                  (pr) => `<option value="${pr}" ${pr === "medium" ? "selected" : ""}>${escapeHtml(PRIORITY_META[pr].label)}</option>`
                )
                .join("")}
            </select>
          </div>
          <div class="field">
            <label for="nt-start">开始日期（选填）</label>
            <input class="input" type="date" id="nt-start" value="${escapeHtml(defStart)}" />
          </div>
          <div class="field">
            <label for="nt-due">截止日期（选填）</label>
            <input class="input" type="date" id="nt-due" value="${escapeHtml(defDue)}" />
          </div>
        </div>
        <div class="field">
          <label for="nt-assignee">负责人</label>
          <input class="input" id="nt-assignee" placeholder="例如：Bi / Agent" />
        </div>
        <div class="field">
          <label for="nt-desc">任务描述</label>
          <textarea class="textarea" id="nt-desc" placeholder="可选：补充背景或子步骤..."></textarea>
        </div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn" id="nt-cancel">取消</button>
        <button type="button" class="btn btn-primary" id="nt-submit">创建任务</button>
      </div>
    </div>
  `;

  backdrop.querySelector("#nt-close")?.addEventListener("click", close);
  backdrop.querySelector("#nt-cancel")?.addEventListener("click", close);

  const submit = async () => {
    const title = backdrop.querySelector<HTMLInputElement>("#nt-title")?.value.trim() || "";
    if (!title) {
      showToast("请输入任务标题");
      return;
    }
    const project_id = backdrop.querySelector<HTMLSelectElement>("#nt-proj")?.value || opts.defaultProjectId;
    const status = backdrop.querySelector<HTMLSelectElement>("#nt-status")?.value || "todo";
    const priority = backdrop.querySelector<HTMLSelectElement>("#nt-priority")?.value || "medium";
    const start_date = backdrop.querySelector<HTMLInputElement>("#nt-start")?.value || null;
    const due_date = backdrop.querySelector<HTMLInputElement>("#nt-due")?.value || null;
    const assignee = backdrop.querySelector<HTMLInputElement>("#nt-assignee")?.value.trim() || "";
    const description = backdrop.querySelector<HTMLTextAreaElement>("#nt-desc")?.value.trim() || "";
    await opts.onCreate({ project_id, title, status, priority, start_date, due_date, assignee, description });
    close();
  };

  backdrop.querySelector("#nt-submit")?.addEventListener("click", () => void submit());
  backdrop.querySelector<HTMLInputElement>("#nt-title")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void submit();
    }
  });

  host.append(backdrop);
  window.setTimeout(() => backdrop.querySelector<HTMLInputElement>("#nt-title")?.focus(), 20);
}

export function openWorkspaceScanModal(
  host: HTMLElement,
  opts: {
    project: Project;
    onScan: () => Promise<WorkspaceScanResult | null>;
    onImport: (items: ScannedTodo[], scheduleUnscheduled: boolean) => Promise<void>;
  }
): void {
  let loading = true;
  let scanData: WorkspaceScanResult | null = null;
  let errorMsg = "";
  const selectedIndices = new Set<number>();

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  const close = () => {
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const render = () => {
    const foldersHtml = scanData
      ? scanData.folders
          .map(
            (f) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;padding:4px 8px;border-radius:6px;background:var(--k-sidebar);border:1px solid var(--k-border-subtle)">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--k-mono)" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</span>
              <span class="meta-chip" style="color:${f.exists ? "var(--k-ok)" : "var(--k-danger)"}">${f.exists ? "已连接" : "未挂载"}</span>
            </div>`
          )
          .join("")
      : "";

    const gitHtml =
      scanData && scanData.git_repos.length
        ? `<div class="field">
            <label>Git 仓库状态</label>
            <div style="display:flex;flex-wrap:wrap;gap:6px">
              ${scanData.git_repos
                .map(
                  (r) => `<span class="git-pill">${ICONS.gitBranch}<span>${escapeHtml(r.branch || "HEAD")}</span>${
                    r.dirty_count ? `<span style="color:var(--k-warn)">${r.dirty_count} 变更</span>` : `<span style="color:var(--k-ok)">clean</span>`
                  }</span>`
                )
                .join("")}
            </div>
            ${
              scanData.git_repos[0].recent_commits.length
                ? `<div style="display:flex;flex-direction:column;gap:3px;margin-top:4px;font-size:11.5px;color:var(--k-muted)">
                    ${scanData.git_repos[0].recent_commits
                      .slice(0, 4)
                      .map(
                        (c) =>
                          `<div style="display:flex;gap:8px"><code style="color:var(--k-subtle)">${escapeHtml(c.hash)}</code><span>${escapeHtml(c.date)}</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--k-text-2)">${escapeHtml(c.subject)}</span></div>`
                      )
                      .join("")}
                  </div>`
                : ""
            }
          </div>`
        : "";

    const todosHtml =
      scanData && scanData.todos.length
        ? `<div class="field">
            <label>扫描到的 Markdown 待办 (${scanData.todos.length} 条，已选 ${selectedIndices.size} 条)</label>
            <div style="display:flex;flex-direction:column;gap:5px;max-height:240px;overflow-y:auto">
              ${scanData.todos
                .map(
                  (t, idx) => `<label class="scan-row ${t.already_imported ? "is-imported" : ""}">
                    <input type="checkbox" data-scan-idx="${idx}" ${selectedIndices.has(idx) ? "checked" : ""} ${t.already_imported ? "disabled" : ""} />
                    <div style="flex:1;min-width:0">
                      <div style="font-weight:500">${escapeHtml(t.title)}</div>
                      <div style="font-size:11px;color:var(--k-muted)">
                        ${escapeHtml(t.relative_file)}:${t.line_no}
                        ${t.done ? " · 已勾选完成" : ""}
                        ${t.start_date ? ` · ${escapeHtml(t.start_date)}` : ""}
                        ${t.already_imported ? " · 已存在于看板" : ""}
                      </div>
                    </div>
                  </label>`
                )
                .join("")}
            </div>
          </div>`
        : scanData
          ? `<div style="padding:14px;border-radius:8px;background:var(--k-sidebar);font-size:12px;color:var(--k-muted);text-align:center">
              暂未在项目顶层或 <code>docs/</code> Markdown 文档中发现 <code>- [ ]</code> 待办项。<br/>你也可以在「会话动态」把近期 Antigravity 会话一键转为甘特图任务，或在对话中直接让 Agent 帮你拆解排期。
            </div>`
          : "";

    backdrop.innerHTML = `
      <div class="modal" style="width:min(560px,96vw)" role="dialog" aria-label="扫描工作区待办">
        <div class="modal-head">
          <div style="display:flex;align-items:center;gap:7px">
            ${ICONS.scan}
            <span>扫描工作区 · ${escapeHtml(opts.project.name)}</span>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" id="ws-close">${ICONS.close}</button>
        </div>
        <div class="modal-body">
          ${
            loading
              ? `<div style="padding:28px;text-align:center;color:var(--k-muted)">正在只读扫描项目工作区目录与 Markdown 待办...</div>`
              : errorMsg
                ? `<div style="color:var(--k-danger);font-size:12.5px">${escapeHtml(errorMsg)}</div>`
                : `
                  <div class="field">
                    <label>绑定工作区目录</label>
                    <div style="display:flex;flex-direction:column;gap:4px">${foldersHtml || `<span style="font-size:12px;color:var(--k-muted)">未绑定目录</span>`}</div>
                  </div>
                  ${gitHtml}
                  ${todosHtml}
                `
          }
        </div>
        <div class="modal-foot" style="justify-content:space-between">
          <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer">
            <input type="checkbox" id="ws-sched" checked />
            <span>无日期项默认排期今天</span>
          </label>
          <div style="display:flex;gap:8px">
            <button type="button" class="btn" id="ws-cancel">关闭</button>
            <button type="button" class="btn btn-primary" id="ws-import" ${selectedIndices.size === 0 ? "disabled" : ""}>
              导入选中待办 (${selectedIndices.size})
            </button>
          </div>
        </div>
      </div>
    `;

    backdrop.querySelector("#ws-close")?.addEventListener("click", close);
    backdrop.querySelector("#ws-cancel")?.addEventListener("click", close);
    backdrop.querySelectorAll<HTMLInputElement>("[data-scan-idx]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const idx = Number(cb.dataset.scanIdx);
        if (cb.checked) selectedIndices.add(idx);
        else selectedIndices.delete(idx);
        const btn = backdrop.querySelector<HTMLButtonElement>("#ws-import");
        if (btn) {
          btn.disabled = selectedIndices.size === 0;
          btn.textContent = `导入选中待办 (${selectedIndices.size})`;
        }
      });
    });

    backdrop.querySelector("#ws-import")?.addEventListener("click", async () => {
      if (!scanData || selectedIndices.size === 0) return;
      const sched = backdrop.querySelector<HTMLInputElement>("#ws-sched")?.checked ?? true;
      const items = [...selectedIndices].map((i) => scanData!.todos[i]).filter(Boolean);
      await opts.onImport(items, sched);
      close();
    });
  };

  host.append(backdrop);
  render();
  void opts
    .onScan()
    .then((res) => {
      loading = false;
      scanData = res;
      if (res) {
        res.todos.forEach((t, idx) => {
          if (!t.already_imported) selectedIndices.add(idx);
        });
      }
      render();
    })
    .catch((err) => {
      loading = false;
      errorMsg = err instanceof Error ? err.message : String(err);
      render();
    });
}

export function openImportExportModal(
  host: HTMLElement,
  opts: {
    activeProject: Project | null;
    onExport: (format: "json" | "markdown", onlyActive: boolean) => Promise<{ filename: string; content: string } | null>;
    onImport: (content: string, format: "auto" | "json" | "markdown", intoActive: boolean) => Promise<void>;
  }
): void {
  let tab: "export" | "import" = "export";
  let exportFormat: "json" | "markdown" = "markdown";
  let onlyActive = Boolean(opts.activeProject);
  let exportPreview = "";
  let exportFilename = "agy-board-export.md";

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  const close = () => {
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const refreshExport = async () => {
    const res = await opts.onExport(exportFormat, onlyActive);
    if (res) {
      exportPreview = res.content;
      exportFilename = res.filename;
      const ta = backdrop.querySelector<HTMLTextAreaElement>("#ie-out");
      if (ta) ta.value = exportPreview;
    }
  };

  const render = () => {
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-label="导入与导出">
        <div class="modal-head">
          <div class="seg">
            <button type="button" class="seg-btn ${tab === "export" ? "is-active" : ""}" data-ie-tab="export">${ICONS.download} 导出</button>
            <button type="button" class="seg-btn ${tab === "import" ? "is-active" : ""}" data-ie-tab="import">${ICONS.upload} 导入</button>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" id="ie-close">${ICONS.close}</button>
        </div>
        <div class="modal-body">
          ${
            tab === "export"
              ? `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                  <div class="seg">
                    <button type="button" class="seg-btn ${exportFormat === "markdown" ? "is-active" : ""}" data-ie-fmt="markdown">Markdown + Mermaid 甘特图</button>
                    <button type="button" class="seg-btn ${exportFormat === "json" ? "is-active" : ""}" data-ie-fmt="json">JSON 完整备份</button>
                  </div>
                  ${
                    opts.activeProject
                      ? `<label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer">
                          <input type="checkbox" id="ie-only-active" ${onlyActive ? "checked" : ""} />
                          <span>仅当前项目</span>
                        </label>`
                      : ""
                  }
                </div>
                <textarea class="textarea" id="ie-out" style="min-height:220px;font-family:var(--k-mono);font-size:11.5px" readonly>${escapeHtml(exportPreview)}</textarea>
              `
              : `
                <div style="font-size:12px;color:var(--k-muted)">
                  支持粘贴之前导出的 <b>JSON</b>，或 <b>Markdown 任务清单</b>（例如 <code>- [ ] 设计接口 (2026-12-03 ~ 2026-12-06)</code>）。
                </div>
                <textarea class="textarea" id="ie-in" style="min-height:200px;font-family:var(--k-mono);font-size:11.5px" placeholder="- [ ] 调研方案 (2026-12-04 ~ 2026-12-06)\n- [ ] 实现核心功能 (2026-12-07 ~ 2026-12-10)"></textarea>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                  <label class="btn btn-sm" style="cursor:pointer">
                    ${ICONS.upload} 选择本地文件
                    <input type="file" id="ie-file" accept=".json,.md,.txt" style="display:none" />
                  </label>
                  <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer">
                    <input type="checkbox" id="ie-into-active" checked />
                    <span>导入到当前项目 (${escapeHtml(opts.activeProject?.name || "新建")})</span>
                  </label>
                </div>
              `
          }
        </div>
        <div class="modal-foot">
          <button type="button" class="btn" id="ie-cancel">关闭</button>
          ${
            tab === "export"
              ? `<button type="button" class="btn" id="ie-copy">${ICONS.copy} 复制</button>
                 <button type="button" class="btn btn-primary" id="ie-download">${ICONS.download} 下载文件</button>`
              : `<button type="button" class="btn btn-primary" id="ie-run-import">${ICONS.upload} 开始导入</button>`
          }
        </div>
      </div>
    `;

    backdrop.querySelector("#ie-close")?.addEventListener("click", close);
    backdrop.querySelector("#ie-cancel")?.addEventListener("click", close);
    backdrop.querySelectorAll<HTMLButtonElement>("[data-ie-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        tab = b.dataset.ieTab as "export" | "import";
        render();
        if (tab === "export") void refreshExport();
      });
    });

    if (tab === "export") {
      backdrop.querySelectorAll<HTMLButtonElement>("[data-ie-fmt]").forEach((b) => {
        b.addEventListener("click", () => {
          exportFormat = b.dataset.ieFmt as "json" | "markdown";
          render();
          void refreshExport();
        });
      });
      backdrop.querySelector<HTMLInputElement>("#ie-only-active")?.addEventListener("change", (e) => {
        onlyActive = (e.target as HTMLInputElement).checked;
        void refreshExport();
      });
      backdrop.querySelector("#ie-copy")?.addEventListener("click", async () => {
        const ok = await copyText(exportPreview);
        showToast(ok ? "已复制到剪贴板" : "复制失败");
      });
      backdrop.querySelector("#ie-download")?.addEventListener("click", () => {
        downloadTextFile(
          exportFilename,
          exportPreview,
          exportFormat === "json" ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8"
        );
        showToast(`已下载 ${exportFilename}`);
      });
    } else {
      backdrop.querySelector<HTMLInputElement>("#ie-file")?.addEventListener("change", async (e) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (!file) return;
        const text = await file.text();
        const ta = backdrop.querySelector<HTMLTextAreaElement>("#ie-in");
        if (ta) ta.value = text;
      });
      backdrop.querySelector("#ie-run-import")?.addEventListener("click", async () => {
        const content = backdrop.querySelector<HTMLTextAreaElement>("#ie-in")?.value.trim() || "";
        const intoActive = backdrop.querySelector<HTMLInputElement>("#ie-into-active")?.checked ?? true;
        if (!content) {
          showToast("请先粘贴内容或选择文件");
          return;
        }
        await opts.onImport(content, "auto", intoActive);
        close();
      });
    }
  };

  host.append(backdrop);
  render();
  void refreshExport();
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function openBackupModal(
  host: HTMLElement,
  opts: {
    onFetch: () => Promise<BackupState | null>;
    onCreate: () => Promise<BackupState | null>;
    onConfigure: (cfg: { auto_enabled: boolean; keep_days: number; custom_dir: string }) => Promise<BackupState | null>;
    onRestore: (backupPath: string) => Promise<void>;
  }
): void {
  const existing = host.querySelector(".backup-backdrop");
  if (existing) existing.remove();

  let loading = true;
  let busy = false;
  let state: BackupState | null = null;
  let errorMsg = "";
  let confirmPath = "";

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop backup-backdrop";
  const close = () => {
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const render = () => {
    const kindLabels: Record<string, string> = {
      auto: "自动快照",
      manual: "手动备份",
      "pre-restore": "恢复前保护",
      sync: "同步目录",
    };

    backdrop.innerHTML = `
      <div class="modal" style="width:min(580px,96vw)" role="dialog" aria-label="数据备份与同步">
        <div class="modal-head">
          <div style="display:flex;align-items:center;gap:7px">
            ${ICONS.database}
            <span>本地自动备份与同步目录</span>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" id="bk-close">${ICONS.close}</button>
        </div>

        <div class="modal-body" style="gap:12px">
          ${
            loading
              ? `<div style="padding:32px;text-align:center;color:var(--k-muted)">正在读取本地备份快照...</div>`
              : errorMsg
                ? `<div style="color:var(--k-danger);font-size:12.5px">${escapeHtml(errorMsg)}</div>`
                : state
                  ? `
                    <div class="backup-cfg-card">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
                        <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:550;cursor:pointer">
                          <input type="checkbox" id="bk-auto" ${state.auto_backup_enabled ? "checked" : ""} />
                          <span>启用每日自动滚动备份 (SQLite)</span>
                        </label>
                        <div style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--k-muted)">
                          <span>保留</span>
                          <input type="number" class="input" id="bk-keep" min="1" max="90" value="${state.backup_keep_days}" style="width:62px;height:26px;text-align:center" />
                          <span>天</span>
                        </div>
                      </div>
                      <div style="font-size:11px;color:var(--k-muted);margin-top:2px">
                        本地快照目录：<code>${escapeHtml(state.backups_dir)}</code>${
                          state.last_auto_backup_date ? ` · 最近自动备份 ${escapeHtml(state.last_auto_backup_date)}` : ""
                        }
                      </div>

                      <div class="field" style="margin-top:8px">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                          <label for="bk-sync-dir" style="margin:0">自定义同步目录（可选，如 iCloud Drive 或私有 Git 文件夹）</label>
                          <button type="button" class="btn btn-ghost btn-sm" id="bk-fill-icloud" style="height:22px;font-size:11px">填入 iCloud 目录</button>
                        </div>
                        <div style="display:flex;gap:6px">
                          <input class="input" id="bk-sync-dir" value="${escapeHtml(state.backup_sync_dir)}" placeholder="留空仅本地备份；填写后自动同步 agy-board-latest.json" />
                          <button type="button" class="btn btn-sm" id="bk-save-cfg" ${busy ? "disabled" : ""}>保存配置</button>
                        </div>
                      </div>
                    </div>

                    <div class="field">
                      <div style="display:flex;align-items:center;justify-content:space-between">
                        <label style="margin:0">历史快照 (${state.backups.length})</label>
                        <span style="font-size:11px;color:var(--k-muted)">恢复任意快照前会自动留存一份防误操作快照</span>
                      </div>
                      <div class="backup-list">
                        ${
                          state.backups.length
                            ? state.backups
                                .map((b) => {
                                  const isConfirm = confirmPath === b.path;
                                  return `<div class="backup-row">
                                    <div class="backup-row-main">
                                      <div class="backup-row-top">
                                        <span class="backup-kind-tag is-${escapeHtml(b.kind)}">${escapeHtml(kindLabels[b.kind] || b.kind)}</span>
                                        <span class="backup-filename" title="${escapeHtml(b.path)}">${escapeHtml(b.filename)}</span>
                                      </div>
                                      <div class="backup-row-meta">
                                        <span>${escapeHtml(fmtBytes(b.size_bytes))}</span>
                                        <span>· ${escapeHtml(b.modified_at.replace("T", " ").replace("+00:00", " UTC"))}</span>
                                        <span>· ${b.format === "sqlite" ? "SQLite" : "JSON"}</span>
                                      </div>
                                    </div>
                                    <button type="button" class="btn btn-sm ${isConfirm ? "btn-danger" : ""}" data-bk-restore="${escapeHtml(b.path)}" ${busy ? "disabled" : ""}>
                                      ${isConfirm ? "确认恢复?" : "恢复"}
                                    </button>
                                  </div>`;
                                })
                                .join("")
                            : `<div style="padding:18px;text-align:center;color:var(--k-muted);font-size:12px">暂无快照，点击下方「立即备份」生成首份快照。</div>`
                        }
                      </div>
                    </div>
                  `
                  : ""
          }
        </div>

        <div class="modal-foot" style="justify-content:space-between">
          <button type="button" class="btn" id="bk-cancel">关闭</button>
          <button type="button" class="btn btn-primary" id="bk-create" ${busy || loading ? "disabled" : ""}>
            ${ICONS.database}<span>${busy ? "处理中..." : "立即创建快照"}</span>
          </button>
        </div>
      </div>
    `;

    backdrop.querySelector("#bk-close")?.addEventListener("click", close);
    backdrop.querySelector("#bk-cancel")?.addEventListener("click", close);

    backdrop.querySelector("#bk-fill-icloud")?.addEventListener("click", () => {
      const inp = backdrop.querySelector<HTMLInputElement>("#bk-sync-dir");
      if (inp && state?.icloud_suggested_dir) {
        inp.value = state.icloud_suggested_dir;
        inp.focus();
      }
    });

    backdrop.querySelector("#bk-save-cfg")?.addEventListener("click", async () => {
      if (busy) return;
      const auto_enabled = backdrop.querySelector<HTMLInputElement>("#bk-auto")?.checked ?? true;
      const keep_days = Math.max(1, Math.min(90, parseInt(backdrop.querySelector<HTMLInputElement>("#bk-keep")?.value || "14", 10) || 14));
      const custom_dir = backdrop.querySelector<HTMLInputElement>("#bk-sync-dir")?.value.trim() || "";
      busy = true;
      render();
      try {
        const next = await opts.onConfigure({ auto_enabled, keep_days, custom_dir });
        if (next) state = next;
        showToast("备份配置已保存");
      } catch (err) {
        showToast(`保存失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        busy = false;
        render();
      }
    });

    backdrop.querySelector("#bk-create")?.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      render();
      try {
        const next = await opts.onCreate();
        if (next) {
          state = next;
          const errNote = next.backup_result?.custom_sync_error ? `（同步目录警告：${next.backup_result.custom_sync_error}）` : "";
          const syncNote = next.backup_result?.custom_latest_path ? "，并已镜像到同步目录" : "";
          showToast(`已创建快照 ${next.backup_result?.filename || ""}${syncNote}${errNote}`);
        }
      } catch (err) {
        showToast(`创建备份失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        busy = false;
        render();
      }
    });

    backdrop.querySelectorAll<HTMLButtonElement>("[data-bk-restore]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const bp = btn.dataset.bkRestore || "";
        if (!bp || busy) return;
        if (confirmPath !== bp) {
          confirmPath = bp;
          render();
          return;
        }
        busy = true;
        render();
        try {
          await opts.onRestore(bp);
          close();
        } catch (err) {
          busy = false;
          confirmPath = "";
          showToast(`恢复失败：${err instanceof Error ? err.message : String(err)}`);
          render();
        }
      });
    });
  };

  host.append(backdrop);
  render();
  void opts
    .onFetch()
    .then((res) => {
      loading = false;
      state = res;
      render();
    })
    .catch((err) => {
      loading = false;
      errorMsg = err instanceof Error ? err.message : String(err);
      render();
    });
}
