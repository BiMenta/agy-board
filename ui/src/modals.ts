import { ICONS } from "./icons.js";
import type { Project, TaskPriority, TaskStatus } from "./types.js";
import { ALL_STATUSES, PRIORITY_META, PROJECT_COLORS, STATUS_META } from "./types.js";
import { addDays, copyText, downloadTextFile, escapeHtml, showToast } from "./utils.js";

export function openProjectModal(
  host: HTMLElement,
  opts: {
    project?: Project | null;
    defaultWorkspacePath?: string;
    onSave: (payload: {
      action: "create" | "update" | "delete";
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
            <label for="pm-ws">关联本地工作区目录（可选，用于按目录自动分组与 Agent 匹配）</label>
            <input class="input" id="pm-ws" value="${escapeHtml(editing?.workspace_path || opts.defaultWorkspacePath || "")}" placeholder="例如：/Users/bi/Desktop/Bi_CV" />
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
        <div class="modal-foot" style="justify-content:space-between">
          <div>
            ${
              editing
                ? `<button type="button" class="btn btn-danger" id="pm-del">${ICONS.trash}<span>${confirmDel ? "确认删除该项目及全部任务？" : "删除项目"}</span></button>`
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

  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-label="新建任务">
      <div class="modal-head">
        <span>新建任务</span>
        <button type="button" class="btn btn-ghost btn-icon" id="nt-close">${ICONS.close}</button>
      </div>
      <div class="modal-body">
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
    const status = backdrop.querySelector<HTMLSelectElement>("#nt-status")?.value || "todo";
    const priority = backdrop.querySelector<HTMLSelectElement>("#nt-priority")?.value || "medium";
    const start_date = backdrop.querySelector<HTMLInputElement>("#nt-start")?.value || null;
    const due_date = backdrop.querySelector<HTMLInputElement>("#nt-due")?.value || null;
    const assignee = backdrop.querySelector<HTMLInputElement>("#nt-assignee")?.value.trim() || "";
    const description = backdrop.querySelector<HTMLTextAreaElement>("#nt-desc")?.value.trim() || "";
    await opts.onCreate({ title, status, priority, start_date, due_date, assignee, description });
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
  let onlyActive = true;
  let exportPreview = "";
  let exportFilename = "kaneo-board-export.md";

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
                  <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer">
                    <input type="checkbox" id="ie-only-active" ${onlyActive ? "checked" : ""} />
                    <span>仅当前项目</span>
                  </label>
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
