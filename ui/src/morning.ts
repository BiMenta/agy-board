import type { App } from "@modelcontextprotocol/ext-apps";
import { ICONS, priorityBadgeHtml } from "./icons.js";
import type { MorningBriefData, MorningBriefTask } from "./types.js";
import { copyText, escapeHtml, formatShortDate, showToast } from "./utils.js";

export interface MorningBriefModalOptions {
  app: App;
  onFetch: () => Promise<MorningBriefData | null>;
  onApply: (taskIds: string[]) => Promise<void>;
  onOpenTask?: (taskId: string, projectId: string) => void;
}

function fmtMins(mins: number): string {
  if (mins <= 0) return "0m";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function openMorningBriefModal(host: HTMLElement, opts: MorningBriefModalOptions): void {
  const existing = host.querySelector(".morning-backdrop");
  if (existing) existing.remove();

  let loading = true;
  let applying = false;
  let showMoreCandidates = false;
  let errorMsg = "";
  let data: MorningBriefData | null = null;
  const selectedIds = new Set<string>();

  const caps = (opts.app.getHostCapabilities?.() || {}) as Record<string, unknown>;
  const canMessage = Boolean(caps.message);

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop morning-backdrop";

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

  const renderTaskCard = (item: MorningBriefTask, rank: number | null) => {
    const checked = selectedIds.has(item.id);
    return `
      <div class="morning-item ${checked ? "is-checked" : ""}" data-mb-card="${escapeHtml(item.id)}">
        <label class="morning-check">
          <input type="checkbox" data-mb-pick="${escapeHtml(item.id)}" ${checked ? "checked" : ""} />
          ${rank !== null ? `<span class="morning-rank">#${rank}</span>` : ""}
        </label>
        <div class="morning-item-main">
          <div class="morning-item-top">
            <span class="card-key">${escapeHtml(item.task_key)}</span>
            ${
              item.project_name
                ? `<span class="proj-pill"><span class="sb-dot" style="width:6px;height:6px;background:${escapeHtml(item.project_color || "#18181b")}"></span>${escapeHtml(item.project_name)}</span>`
                : ""
            }
            ${priorityBadgeHtml(item.priority)}
            ${item.due_date ? `<span class="meta-chip ${item.bucket === "overdue" ? "is-overdue" : ""}">${escapeHtml(formatShortDate(item.due_date))}</span>` : ""}
            ${item.estimate_minutes > 0 ? `<span class="meta-chip">${ICONS.clock} ${fmtMins(item.estimate_minutes)}</span>` : ""}
          </div>
          <div class="morning-item-title">${escapeHtml(item.title)}</div>
          <div class="morning-reasons">
            ${item.reasons.map((r) => `<span class="morning-reason-tag">${escapeHtml(r)}</span>`).join("")}
            ${item.already_in_today ? `<span class="morning-reason-tag is-in-today">已在今日</span>` : ""}
          </div>
        </div>
        ${
          opts.onOpenTask
            ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-mb-open="${escapeHtml(item.id)}" data-mb-proj="${escapeHtml(item.project_id)}" title="查看详情">${ICONS.externalLink}</button>`
            : ""
        }
      </div>
    `;
  };

  const render = () => {
    const allListed = data ? [...data.recommended, ...data.candidates] : [];
    const selectedEst = allListed
      .filter((t) => selectedIds.has(t.id))
      .reduce((acc, t) => acc + (t.estimate_minutes > 0 ? t.estimate_minutes : 30), 0);
    const capMin = data?.summary.daily_capacity_minutes || 360;
    const loadPct = Math.min(100, Math.round((selectedEst / Math.max(60, capMin)) * 100));

    backdrop.innerHTML = `
      <div class="modal morning-modal" role="dialog" aria-label="晨间规划 Morning Brief">
        <div class="modal-head">
          <div style="display:flex;align-items:center;gap:8px">
            <span class="morning-hero-ico">${ICONS.sunrise}</span>
            <div>
              <div style="font-size:14px;font-weight:650;line-height:1.2">晨间专注规划 · Morning Brief</div>
              <div style="font-size:11px;color:var(--k-muted)">${
                data ? `${escapeHtml(data.today)} · ${escapeHtml(data.scope_name)}` : "正在聚合跨项目日程与代码仓状态..."
              }</div>
            </div>
          </div>
          <button type="button" class="btn btn-ghost btn-icon" id="mb-close">${ICONS.close}</button>
        </div>

        <div class="modal-body" style="gap:12px">
          ${
            loading
              ? `<div style="padding:36px 12px;text-align:center;color:var(--k-muted);font-size:12.5px">正在综合逾期事项、甘特图近期里程碑与 Git 改动计算今日 Top 3...</div>`
              : errorMsg
                ? `<div style="padding:14px;color:var(--k-danger);font-size:12.5px">${escapeHtml(errorMsg)}</div>`
                : data
                  ? `
                    <div class="morning-kpi-strip">
                      <div class="morning-kpi ${data.summary.overdue > 0 ? "is-danger" : ""}">
                        <span class="morning-kpi-num">${data.summary.overdue}</span>
                        <span class="morning-kpi-lbl">已逾期</span>
                      </div>
                      <div class="morning-kpi">
                        <span class="morning-kpi-num">${data.summary.today_active}</span>
                        <span class="morning-kpi-lbl">今日活跃</span>
                      </div>
                      <div class="morning-kpi">
                        <span class="morning-kpi-num">${data.summary.upcoming_72h}</span>
                        <span class="morning-kpi-lbl">72h 内到期</span>
                      </div>
                      <div class="morning-kpi ${data.summary.dirty_repo_count > 0 ? "is-warn" : ""}">
                        <span class="morning-kpi-num">${data.summary.dirty_repo_count}</span>
                        <span class="morning-kpi-lbl">未提交仓库</span>
                      </div>
                    </div>

                    <div class="field">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                        <label style="margin:0">今日推荐核心聚焦 Top ${data.recommended.length}</label>
                        <span style="font-size:11px;color:var(--k-muted)">已选预估约 <strong>${fmtMins(selectedEst)}</strong> / 容量 ${fmtMins(capMin)} (${loadPct}%)</span>
                      </div>
                      <div class="today-progress-track" style="height:4px;margin:2px 0 4px">
                        <div class="today-progress-fill" style="width:${loadPct}%;background:${selectedEst > capMin ? "var(--k-danger)" : "var(--k-text)"}"></div>
                      </div>
                      ${
                        data.recommended.length
                          ? `<div class="morning-list">${data.recommended.map((item, i) => renderTaskCard(item, i + 1)).join("")}</div>`
                          : `<div style="padding:18px;border-radius:8px;background:var(--k-sidebar);text-align:center;font-size:12px;color:var(--k-muted)">太棒了！当前没有待推进事项，可以开启新目标或整理收集箱。</div>`
                      }
                    </div>

                    ${
                      data.candidates.length
                        ? `<div class="field">
                            <button type="button" class="btn btn-ghost btn-sm" id="mb-toggle-more" style="align-self:flex-start;padding-left:2px">
                              ${showMoreCandidates ? ICONS.chevDown : ICONS.chevRight}
                              <span>其他备选任务 (${data.candidates.length})</span>
                            </button>
                            ${
                              showMoreCandidates
                                ? `<div class="morning-list" style="max-height:180px;overflow-y:auto">${data.candidates.map((item) => renderTaskCard(item, null)).join("")}</div>`
                                : ""
                            }
                          </div>`
                        : ""
                    }

                    ${
                      data.dirty_repos.length
                        ? `<div class="field">
                            <label>检测到未提交代码的本地仓库 (${data.dirty_repos.length})</label>
                            <div class="morning-repo-list">
                              ${data.dirty_repos
                                .slice(0, 5)
                                .map(
                                  (r) => `<div class="morning-repo-row" title="${escapeHtml(r.repo_path)}">
                                    <span class="sb-dot" style="background:${escapeHtml(r.project_color || "#18181b")}"></span>
                                    <span style="font-weight:600;white-space:nowrap">${escapeHtml(r.project_name)}</span>
                                    <span class="git-pill">${ICONS.gitBranch}<span>${escapeHtml(r.branch)}</span><span style="color:var(--k-warn)">${r.dirty_count} 变更</span></span>
                                    ${r.latest_commit ? `<span class="morning-repo-commit">${escapeHtml(r.latest_commit)}</span>` : ""}
                                  </div>`
                                )
                                .join("")}
                            </div>
                          </div>`
                        : ""
                    }
                  `
                  : ""
          }
        </div>

        <div class="modal-foot" style="justify-content:space-between;flex-wrap:wrap">
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${
              data
                ? `${
                    canMessage
                      ? `<button type="button" class="btn btn-sm" id="mb-send-agent">${ICONS.spark}<span>发给 Agent 深度规划</span></button>`
                      : ""
                  }
                  <button type="button" class="btn btn-sm" id="mb-copy-prompt">${ICONS.copy}<span>复制规划指令</span></button>`
                : ""
            }
          </div>
          <div style="display:flex;gap:8px">
            <button type="button" class="btn" id="mb-cancel">关闭</button>
            <button type="button" class="btn btn-primary" id="mb-apply" ${applying || selectedIds.size === 0 ? "disabled" : ""}>
              ${ICONS.check}<span>${applying ? "正在排入..." : `采纳排入今日 (${selectedIds.size})`}</span>
            </button>
          </div>
        </div>
      </div>
    `;

    backdrop.querySelector("#mb-close")?.addEventListener("click", close);
    backdrop.querySelector("#mb-cancel")?.addEventListener("click", close);
    backdrop.querySelector("#mb-toggle-more")?.addEventListener("click", () => {
      showMoreCandidates = !showMoreCandidates;
      render();
    });

    backdrop.querySelectorAll<HTMLInputElement>("[data-mb-pick]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const id = cb.dataset.mbPick || "";
        if (!id) return;
        if (cb.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        render();
      });
    });

    backdrop.querySelectorAll<HTMLButtonElement>("[data-mb-open]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tid = btn.dataset.mbOpen || "";
        const pid = btn.dataset.mbProj || "";
        if (tid && opts.onOpenTask) {
          close();
          opts.onOpenTask(tid, pid);
        }
      });
    });

    backdrop.querySelector("#mb-copy-prompt")?.addEventListener("click", async () => {
      if (!data) return;
      const ok = await copyText(data.agent_prompt);
      showToast(ok ? "已复制晨间规划 Agent 指令" : "复制失败");
    });

    backdrop.querySelector("#mb-send-agent")?.addEventListener("click", async () => {
      if (!data) return;
      try {
        await opts.app.sendMessage({ role: "user", content: [{ type: "text", text: data.agent_prompt }] });
        showToast("已将晨间规划上下文发送给当前对话 Agent");
        close();
      } catch (err) {
        showToast(`发送失败：${err instanceof Error ? err.message : String(err)}`);
      }
    });

    backdrop.querySelector("#mb-apply")?.addEventListener("click", async () => {
      if (applying || selectedIds.size === 0) return;
      applying = true;
      render();
      try {
        await opts.onApply([...selectedIds]);
        close();
      } catch (err) {
        applying = false;
        showToast(`排入失败：${err instanceof Error ? err.message : String(err)}`);
        render();
      }
    });
  };

  host.append(backdrop);
  render();

  void opts
    .onFetch()
    .then((res) => {
      loading = false;
      data = res;
      if (res) {
        res.recommended.forEach((item) => selectedIds.add(item.id));
      }
      render();
    })
    .catch((err) => {
      loading = false;
      errorMsg = err instanceof Error ? err.message : String(err);
      render();
    });
}
