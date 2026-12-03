import type { App } from "@modelcontextprotocol/ext-apps";
import { ICONS } from "./icons.js";
import type { Project, SwarmItem, Task } from "./types.js";
import { STATUS_META } from "./types.js";
import { buildSwarmDispatchPrompt, copyText, escapeHtml, showToast } from "./utils.js";

export interface SwarmViewOptions {
  swarms: SwarmItem[];
  showProjectBadge: boolean;
  compact?: boolean;
  onSyncSwarm: (swarm: SwarmItem) => Promise<void>;
  onOpenTask: (taskId: string) => void;
  onOpenDispatch: () => void;
}

const SWARM_STATUS_ZH: Record<SwarmItem["status"], string> = {
  active: "运行中",
  waiting: "等待中",
  completed: "已完成",
};

const WS_STATE_ZH: Record<string, string> = {
  queued: "待办",
  active: "进行中",
  blocked: "阻塞",
  review: "评审中",
  done: "已完成",
  failed: "异常",
};

export function renderSwarmView(container: HTMLElement, opts: SwarmViewOptions): void {
  const { swarms, showProjectBadge, compact = false } = opts;

  const topbar = `
    <div class="swarm-topbar">
      <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--k-muted)">
        ${ICONS.swarm}
        <span>已发现 ${swarms.length} 个原生 Swarm 实例</span>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="ksw-dispatch-btn">
        ${ICONS.swarm}<span>多选任务派发 Swarm</span>
      </button>
    </div>
  `;

  if (!swarms.length) {
    container.innerHTML = `<div class="swarm-wrap">
      ${topbar}
      <div class="empty-state">
        ${ICONS.swarm}
        <h3>当前项目暂无 Swarm 协作记录</h3>
        <p>在 Antigravity 对话中输入 <code>/swarm</code> 启动多智能体团队后，这里会自动实时同步成员状态、<code>view.json</code> 工作流与消息板，并支持一键映射到甘特图。</p>
        <button type="button" class="btn btn-primary" id="ksw-empty-dispatch">${ICONS.swarm} 从当前看板生成 /swarm 编排指令</button>
      </div>
    </div>`;
    container.querySelector("#ksw-dispatch-btn")?.addEventListener("click", () => opts.onOpenDispatch());
    container.querySelector("#ksw-empty-dispatch")?.addEventListener("click", () => opts.onOpenDispatch());
    return;
  }

  const cardsHtml = swarms
    .map((sw) => {
      const phase = sw.view?.phase;
      const phaseChip = phase
        ? `<span class="meta-chip">${escapeHtml(phase.label)}${phase.total ? ` (${phase.index}/${phase.total})` : ""}</span>`
        : "";
      const projChip = showProjectBadge
        ? `<span class="proj-pill"><span class="sb-dot" style="width:6px;height:6px;background:${escapeHtml(sw.project_color)}"></span>${escapeHtml(sw.project_name)}</span>`
        : "";

      const attnHtml =
        sw.view?.attention?.length
          ? `<div class="swarm-attn">
              ${sw.view.attention
                .map(
                  (a) => `<div class="attn-item ${a.severity === "high" ? "sev-high" : ""}">
                    ${ICONS.alert}
                    <div style="flex:1;min-width:0">
                      <div style="font-weight:600">[${escapeHtml(a.kind)}] ${escapeHtml(a.title)}</div>
                      ${a.why ? `<div style="font-size:11px;color:var(--k-text-2)">${escapeHtml(a.why)}</div>` : ""}
                    </div>
                  </div>`
                )
                .join("")}
            </div>`
          : "";

      const rosterHtml = sw.members.length
        ? `<div class="swarm-roster">
            ${sw.members
              .map(
                (m) => `<span class="member-chip" title="${escapeHtml(m.model || m.role)}">
                  <span class="member-dot st-${escapeHtml(m.state)}"></span>
                  <span>@${escapeHtml(m.name)}</span>
                  ${m.role !== "worker" ? `<span style="color:var(--k-subtle);font-size:10px">${escapeHtml(m.role)}</span>` : ""}
                  ${!compact && m.model ? `<span style="color:var(--k-subtle);font-size:10px">· ${escapeHtml(m.model)}</span>` : ""}
                  ${m.unread > 0 ? `<span class="swarm-badge">${m.unread}</span>` : ""}
                </span>`
              )
              .join("")}
          </div>`
        : "";

      const workstreamsHtml =
        sw.view?.workstreams?.length
          ? `<div class="ws-list">
              ${sw.view.workstreams
                .map(
                  (ws) => `<div class="ws-row">
                    <div style="display:flex;align-items:center;gap:7px;min-width:0;flex:1">
                      <span class="ws-state ws-state-${escapeHtml(ws.state)}">${escapeHtml(WS_STATE_ZH[ws.state] || ws.state)}</span>
                      <div style="min-width:0;flex:1">
                        <div style="font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(ws.title)}">${escapeHtml(ws.title)}</div>
                        ${
                          ws.note || ws.owners.length
                            ? `<div style="font-size:11px;color:var(--k-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                                ${ws.owners.length ? ws.owners.map((o) => `@${escapeHtml(o)}`).join(", ") : ""}
                                ${ws.owners.length && ws.note ? " · " : ""}${escapeHtml(ws.note)}
                              </div>`
                            : ""
                        }
                      </div>
                    </div>
                    ${
                      ws.linked_task_id
                        ? `<button type="button" class="btn btn-sm" data-sw-open-task="${escapeHtml(ws.linked_task_id)}">${escapeHtml(ws.linked_task_key)}</button>`
                        : ""
                    }
                  </div>`
                )
                .join("")}
            </div>`
          : "";

      const feedHtml = sw.recent_posts.length
        ? `<details class="swarm-feed">
            <summary>消息板动态 (${sw.post_count} 条，展示最新 ${Math.min(5, sw.recent_posts.length)} 条)</summary>
            <div style="margin-top:6px">
              ${sw.recent_posts
                .slice(-5)
                .reverse()
                .map(
                  (p) => `<div class="swarm-post">
                    <span class="card-key" style="flex:none">#${p.seq}</span>
                    <strong style="flex:none">@${escapeHtml(p.agent)}</strong>
                    <span style="flex:1;color:var(--k-text-2);overflow-wrap:anywhere">${escapeHtml(p.text)}</span>
                  </div>`
                )
                .join("")}
            </div>
          </details>`
        : "";

      const syncBtnLabel = sw.synced_task_count > 0 ? `更新甘特图 (${sw.synced_task_count})` : "同步到甘特图";

      return `<article class="swarm-card">
        <div class="swarm-card-head">
          <div style="display:flex;flex-direction:column;gap:4px;min-width:0;flex:1">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="swarm-status-pill swarm-status-${escapeHtml(sw.status)}">● ${escapeHtml(SWARM_STATUS_ZH[sw.status])}</span>
              ${projChip}
              ${phaseChip}
              <span style="font-size:11px;color:var(--k-muted)">${escapeHtml(sw.date)}</span>
            </div>
            <div style="font-size:13.5px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(sw.title)}">${escapeHtml(sw.title)}</div>
            ${sw.view?.headline && sw.view.headline !== sw.title ? `<div style="font-size:11.5px;color:var(--k-muted)">${escapeHtml(sw.view.headline)}</div>` : ""}
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-sw-sync="${escapeHtml(sw.swarm_id)}">
            ${ICONS.refresh}<span>${syncBtnLabel}</span>
          </button>
        </div>
        <div class="swarm-card-body">
          ${attnHtml}
          ${rosterHtml}
          ${workstreamsHtml}
          ${feedHtml}
        </div>
      </article>`;
    })
    .join("");

  container.innerHTML = `<div class="swarm-wrap">${topbar}${cardsHtml}</div>`;

  container.querySelector("#ksw-dispatch-btn")?.addEventListener("click", () => opts.onOpenDispatch());

  container.querySelectorAll<HTMLButtonElement>("[data-sw-sync]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sid = btn.dataset.swSync || "";
      const sw = swarms.find((x) => x.swarm_id === sid);
      if (!sw) return;
      btn.disabled = true;
      try {
        await opts.onSyncSwarm(sw);
      } finally {
        btn.disabled = false;
      }
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-sw-open-task]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.swOpenTask) opts.onOpenTask(btn.dataset.swOpenTask);
    });
  });
}

export function openSwarmDispatchModal(
  host: HTMLElement,
  opts: {
    app: App;
    tasks: Task[];
    projects: Project[];
  }
): void {
  const { app, tasks, projects } = opts;
  const projectsById = new Map(projects.map((p) => [p.id, p]));
  const candidates = tasks.filter((t) => t.status !== "done");
  const selectedIds = new Set<string>(candidates.slice(0, 6).map((t) => t.id));
  let mode: "parallel" | "parallel_review" = "parallel_review";

  const caps = (app.getHostCapabilities?.() || {}) as Record<string, unknown>;
  const canMsg = Boolean(caps.message);
  const canCtx = Boolean(caps.updateModelContext);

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

  const currentPrompt = (withSlash: boolean) => {
    const picked = candidates.filter((t) => selectedIds.has(t.id));
    return buildSwarmDispatchPrompt(picked, projectsById, mode, withSlash);
  };

  const render = () => {
    const preview = selectedIds.size ? currentPrompt(true) : "请至少勾选 1 项待办任务。";

    backdrop.innerHTML = `
      <div class="modal" style="width:min(620px,96vw)" role="dialog" aria-label="派发任务给 Swarm 团队">
        <div class="modal-head">
          <div style="display:flex;align-items:center;gap:7px">
            ${ICONS.swarm}
            <span>派发看板任务给 Swarm 多智能体团队</span>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" id="sd-close">${ICONS.close}</button>
        </div>

        <div class="modal-body">
          <div class="field">
            <label>选择要并发执行的未完成任务 (已选 ${selectedIds.size}/${candidates.length})</label>
            ${
              candidates.length
                ? `<div style="display:flex;flex-direction:column;gap:5px;max-height:175px;overflow-y:auto">
                    ${candidates
                      .map(
                        (t) => `<label class="scan-row">
                          <input type="checkbox" data-sd-task="${escapeHtml(t.id)}" ${selectedIds.has(t.id) ? "checked" : ""} />
                          <div style="flex:1;min-width:0">
                            <div style="display:flex;align-items:center;gap:6px">
                              <span class="card-key">${escapeHtml(t.task_key)}</span>
                              <span style="font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(t.title)}</span>
                            </div>
                            <div style="font-size:11px;color:var(--k-muted)">${escapeHtml(STATUS_META[t.status].label)}${t.project_name ? ` · ${escapeHtml(t.project_name)}` : ""}</div>
                          </div>
                        </label>`
                      )
                      .join("")}
                  </div>`
                : `<div style="padding:12px;border-radius:8px;background:var(--k-sidebar);font-size:12px;color:var(--k-muted)">当前没有未完成任务可派发，请先创建或扫描导入任务。</div>`
            }
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span style="font-size:11.5px;font-weight:600;color:var(--k-muted)">Swarm 编排策略</span>
            <div class="seg">
              <button type="button" class="seg-btn ${mode === "parallel_review" ? "is-active" : ""}" data-sd-mode="parallel_review">并行执行 + 独立审校员</button>
              <button type="button" class="seg-btn ${mode === "parallel" ? "is-active" : ""}" data-sd-mode="parallel">纯并行分片</button>
            </div>
          </div>

          <div class="field">
            <label>生成的 /swarm 编排任务书（已自动注入 Worker 实时回写 <code>board_update_task</code> 规范）</label>
            <textarea class="textarea" id="sd-preview" style="min-height:185px;font-family:var(--k-mono);font-size:11.5px">${escapeHtml(preview)}</textarea>
          </div>
          ${
            !canMsg
              ? `<div style="font-size:11.5px;color:var(--k-muted)">提示：全屏视图不绑定具体会话，点击「复制 /swarm 指令」后直接粘贴到对应项目的 Antigravity 对话即可启动 Swarm；或在右侧「项目甘特图」辅助面板一键发送到当前对话。</div>`
              : ""
          }
        </div>

        <div class="modal-foot">
          <button type="button" class="btn" id="sd-cancel">取消</button>
          <button type="button" class="btn" id="sd-copy" ${selectedIds.size === 0 ? "disabled" : ""}>${ICONS.copy} 复制 /swarm 指令</button>
          ${
            canCtx
              ? `<button type="button" class="btn" id="sd-ctx" ${selectedIds.size === 0 ? "disabled" : ""}>${ICONS.paperclip} 附加到下条消息</button>`
              : ""
          }
          ${
            canMsg
              ? `<button type="button" class="btn btn-primary" id="sd-send" ${selectedIds.size === 0 ? "disabled" : ""}>${ICONS.swarm} 发送到当前对话</button>`
              : ""
          }
        </div>
      </div>
    `;

    backdrop.querySelector("#sd-close")?.addEventListener("click", close);
    backdrop.querySelector("#sd-cancel")?.addEventListener("click", close);

    backdrop.querySelectorAll<HTMLInputElement>("[data-sd-task]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = cb.dataset.sdTask || "";
        if (cb.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        render();
      });
    });

    backdrop.querySelectorAll<HTMLButtonElement>("[data-sd-mode]").forEach((b) => {
      b.addEventListener("click", () => {
        mode = b.dataset.sdMode as "parallel" | "parallel_review";
        render();
      });
    });

    const getFinalText = () => backdrop.querySelector<HTMLTextAreaElement>("#sd-preview")?.value.trim() || "";

    backdrop.querySelector("#sd-copy")?.addEventListener("click", async () => {
      const ok = await copyText(getFinalText());
      showToast(ok ? "已复制 /swarm 编排指令" : "复制失败");
    });

    backdrop.querySelector("#sd-ctx")?.addEventListener("click", async () => {
      try {
        await app.updateModelContext({ content: [{ type: "text", text: getFinalText() }] });
        showToast("已将 Swarm 任务书附加到下条对话");
        close();
      } catch (err) {
        showToast(`附加失败：${err instanceof Error ? err.message : String(err)}`);
      }
    });

    backdrop.querySelector("#sd-send")?.addEventListener("click", async () => {
      try {
        await app.sendMessage({ role: "user", content: [{ type: "text", text: getFinalText() }] });
        showToast("已发送 Swarm 编排指令到当前对话");
        close();
      } catch (err) {
        showToast(`发送失败：${err instanceof Error ? err.message : String(err)}`);
      }
    });
  };

  host.append(backdrop);
  render();
}
