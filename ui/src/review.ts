import { ICONS } from "./icons.js";
import type { ReviewRange, ReviewReportData } from "./types.js";
import { copyText, downloadTextFile, escapeHtml, showToast } from "./utils.js";

export interface ReviewViewOptions {
  data: ReviewReportData | null;
  loading: boolean;
  range: ReviewRange;
  includeGit: boolean;
  includeSessions: boolean;
  includeInProgress: boolean;
  compact?: boolean;
  onChangeParams: (next: {
    range: ReviewRange;
    includeGit: boolean;
    includeSessions: boolean;
    includeInProgress: boolean;
  }) => void;
  onRefresh: () => void;
  onOpenTask: (taskId: string) => void;
}

function fmtDur(seconds: number): string {
  const secs = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(secs / 60);
  if (mins <= 0) return secs > 0 ? `${secs}s` : "0m";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function renderFocusTrendSvg(data: ReviewReportData, compact: boolean): string {
  const series = data.daily_series || [];
  if (!series.length) {
    return `<div class="review-empty">暂无专注与完成记录</div>`;
  }
  const maxFocusMin = Math.max(30, ...series.map((d) => Math.round(d.focus_seconds / 60)));
  const maxDone = Math.max(1, ...series.map((d) => d.completed_count));
  const isDense = series.length > 10;

  const w = compact ? 360 : 480;
  const h = 158;
  const padL = 8;
  const padR = 8;
  const padT = 22;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const step = plotW / series.length;
  const barW = Math.max(isDense ? 5 : 16, Math.min(34, step * 0.52));

  const gridLines = [0.25, 0.5, 0.75, 1]
    .map((f) => {
      const y = (padT + plotH * (1 - f)).toFixed(1);
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--k-grid-line)" stroke-dasharray="3 3" />`;
    })
    .join("");

  const bars = series
    .map((pt, idx) => {
      const mins = Math.round(pt.focus_seconds / 60);
      const cx = padL + idx * step + step / 2;
      const barH = mins > 0 ? Math.max(4, Math.round((mins / maxFocusMin) * plotH)) : 2;
      const x = (cx - barW / 2).toFixed(1);
      const y = (padT + plotH - barH).toFixed(1);
      const fill = pt.is_today
        ? "var(--k-info)"
        : mins > 0
          ? "color-mix(in srgb, var(--k-info) 62%, var(--k-surface-2))"
          : "var(--k-surface-2)";

      const showXLabel = !isDense || idx === 0 || idx === series.length - 1 || idx % 5 === 0;
      const doneCy = (padT + plotH - Math.round((pt.completed_count / maxDone) * (plotH * 0.78)) - 4).toFixed(1);
      const tip = `${pt.date} (${pt.weekday}) · 专注 ${fmtDur(pt.focus_seconds)} · 完成 ${pt.completed_count} 项`;

      return `
        <g>
          <title>${escapeHtml(tip)}</title>
          <rect x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${barH}" rx="${isDense ? 2 : 4}" fill="${fill}" />
          ${
            !isDense && mins > 0
              ? `<text x="${cx.toFixed(1)}" y="${Math.max(12, Number(y) - 5)}" text-anchor="middle" font-size="9.5" fill="var(--k-muted)" font-weight="600">${mins >= 60 ? `${(mins / 60).toFixed(1)}h` : `${mins}m`}</text>`
              : ""
          }
          ${
            pt.completed_count > 0
              ? `<circle cx="${cx.toFixed(1)}" cy="${doneCy}" r="${isDense ? 2.8 : 4}" fill="var(--k-ok)" stroke="var(--k-surface)" stroke-width="1.5" />`
              : ""
          }
          ${
            showXLabel
              ? `<text x="${cx.toFixed(1)}" y="${h - 9}" text-anchor="middle" font-size="10" fill="${pt.is_today ? "var(--k-text)" : "var(--k-muted)"}" font-weight="${pt.is_today ? "700" : "500"}">${escapeHtml(pt.is_today ? "今天" : pt.label)}</text>`
              : ""
          }
        </g>
      `;
    })
    .join("");

  return `
    <svg class="review-svg-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="每日专注与完成趋势">
      ${gridLines}
      ${bars}
    </svg>
    <div class="review-chart-legend">
      <span><i style="background:var(--k-info)"></i>每日专注时长</span>
      <span><i style="background:var(--k-ok);border-radius:999px"></i>当日完成任务数</span>
    </div>
  `;
}

export function renderReviewView(container: HTMLElement, opts: ReviewViewOptions): void {
  const { data, loading, range, includeGit, includeSessions, includeInProgress, compact = false } = opts;

  if (loading && !data) {
    container.innerHTML = `<div class="empty-state"><p>正在聚合任务、专注工时与工作区 Git 记录...</p></div>`;
    return;
  }

  if (!data) {
    container.innerHTML = `<div class="empty-state">
      ${ICONS.chart}
      <h3>暂无复盘数据</h3>
      <p>点击下方按钮立即生成今日日报或本周周报。</p>
      <button type="button" class="btn btn-primary btn-sm" id="kr-retry">立即生成</button>
    </div>`;
    container.querySelector("#kr-retry")?.addEventListener("click", opts.onRefresh);
    return;
  }

  const { kpis } = data;
  const rangeLabelFull =
    data.start_date === data.end_date ? data.end_date : `${data.start_date} ~ ${data.end_date}`;

  const projHtml = data.project_breakdown.length
    ? data.project_breakdown
        .slice(0, 8)
        .map(
          (p) => `
        <div class="review-proj-row">
          <div class="review-proj-top">
            <span class="review-proj-name">
              <span class="sb-dot" style="background:${escapeHtml(p.project_color)}"></span>
              <span>${escapeHtml(p.project_name)}</span>
              <span class="card-key">${escapeHtml(p.project_key)}</span>
            </span>
            <span class="review-proj-metrics">
              <strong>${p.completed_count}</strong> 完成${p.focus_seconds >= 60 ? ` · ${escapeHtml(fmtDur(p.focus_seconds))}` : ""} · ${p.share_pct}%
            </span>
          </div>
          <div class="review-proj-bar-track">
            <div class="review-proj-bar-fill" style="width:${Math.max(4, p.share_pct)}%;background:${escapeHtml(p.project_color)}"></div>
          </div>
        </div>`
        )
        .join("")
    : `<div class="review-empty">所选周期内暂无项目投入记录</div>`;

  container.innerHTML = `
    <div class="review-wrap ${compact ? "is-compact" : ""}">
      <div class="review-inner">
        <header class="review-head">
          <div class="review-head-left">
            <span class="review-icon-badge">${ICONS.chart}</span>
            <div>
              <div class="today-h1-row">
                <h2>复盘与报告</h2>
                <span class="today-date-label">${escapeHtml(rangeLabelFull)}</span>
                <span class="meta-chip">${escapeHtml(data.scope_name)}</span>
              </div>
              ${!compact ? `<div class="today-sub-scope">自动汇总已完成任务、专注计时、绑定仓库 Git 提交与 Antigravity 会话</div>` : ""}
            </div>
          </div>

          <div class="review-head-right">
            <div class="seg" role="tablist" aria-label="报告周期">
              <button type="button" class="seg-btn ${range === "today" ? "is-active" : ""}" data-kr-range="today">今日日报</button>
              <button type="button" class="seg-btn ${range === "7d" ? "is-active" : ""}" data-kr-range="7d">近 7 天</button>
              <button type="button" class="seg-btn ${range === "30d" ? "is-active" : ""}" data-kr-range="30d">近 30 天</button>
            </div>
            <button type="button" class="btn btn-ghost btn-icon btn-sm" id="kr-refresh" title="重新采集最新数据">${ICONS.refresh}</button>
          </div>
        </header>

        <section class="review-kpi-grid">
          <div class="review-kpi-card">
            <div class="review-kpi-label">完成任务</div>
            <div class="review-kpi-val">${kpis.completed_count}</div>
            <div class="review-kpi-sub">达成率 ${kpis.completion_rate}% · 新增 ${kpis.created_count}</div>
          </div>
          <div class="review-kpi-card">
            <div class="review-kpi-label">累计专注</div>
            <div class="review-kpi-val">${escapeHtml(fmtDur(kpis.focus_seconds))}</div>
            <div class="review-kpi-sub" style="display:inline-flex;align-items:center;gap:4px;color:${kpis.streak_days > 0 ? "var(--k-warn)" : "var(--k-muted)"}">
              ${ICONS.flame}<span>连续推进 ${kpis.streak_days} 天</span>
            </div>
          </div>
          <div class="review-kpi-card">
            <div class="review-kpi-label">代码提交</div>
            <div class="review-kpi-val">${kpis.git_commit_count}</div>
            <div class="review-kpi-sub">来自绑定工作区 Git</div>
          </div>
          <div class="review-kpi-card">
            <div class="review-kpi-label">AI 协作会话</div>
            <div class="review-kpi-val">${kpis.session_count}</div>
            <div class="review-kpi-sub">进行中 ${kpis.active_count} · 逾期 ${kpis.overdue_count}</div>
          </div>
        </section>

        <section class="review-charts-grid">
          <div class="review-panel">
            <div class="review-panel-head">
              <span class="review-panel-title">每日专注与完成趋势</span>
              <span class="review-panel-hint">近 ${data.daily_series.length} 天</span>
            </div>
            ${renderFocusTrendSvg(data, compact)}
          </div>

          <div class="review-panel">
            <div class="review-panel-head">
              <span class="review-panel-title">项目投入分布</span>
              <span class="review-panel-hint">${data.project_breakdown.length} 个活跃项目</span>
            </div>
            <div class="review-proj-list">${projHtml}</div>
          </div>
        </section>

        <section class="review-panel">
          <div class="review-panel-head" style="flex-wrap:wrap;gap:8px">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="review-panel-title">一键${range === "today" ? "日报" : range === "7d" ? "周报" : "复盘"} (Markdown)</span>
              <label class="review-chk"><input type="checkbox" id="kr-opt-git" ${includeGit ? "checked" : ""} /><span>Git 提交</span></label>
              <label class="review-chk"><input type="checkbox" id="kr-opt-sess" ${includeSessions ? "checked" : ""} /><span>AI 会话</span></label>
              <label class="review-chk"><input type="checkbox" id="kr-opt-wip" ${includeInProgress ? "checked" : ""} /><span>下步计划</span></label>
            </div>
            <div style="display:flex;align-items:center;gap:6px">
              <button type="button" class="btn btn-sm" id="kr-dl">${ICONS.download}<span>下载 .md</span></button>
              <button type="button" class="btn btn-primary btn-sm" id="kr-copy">${ICONS.copy}<span>复制报告</span></button>
            </div>
          </div>
          <textarea class="review-md-area" id="kr-md" spellcheck="false">${escapeHtml(data.markdown_report)}</textarea>
        </section>

        ${
          data.completed_tasks.length
            ? `<section class="review-panel">
                <div class="review-panel-head">
                  <span class="review-panel-title">期间已完成清单 (${data.completed_tasks.length})</span>
                </div>
                <div class="today-cand-list" style="max-height:200px">
                  ${data.completed_tasks
                    .slice(0, 20)
                    .map(
                      (t) => `<div class="today-cand-row" data-kr-open="${escapeHtml(t.id)}">
                        <div class="today-cand-main">
                          <span class="card-key">${escapeHtml(t.task_key)}</span>
                          <span class="today-cand-title">${escapeHtml(t.title)}</span>
                        </div>
                        <div class="today-cand-right">
                          ${t.project_name ? `<span class="proj-pill">${escapeHtml(t.project_name)}</span>` : ""}
                          ${(t.spent_seconds || 0) >= 60 ? `<span class="meta-chip">${escapeHtml(fmtDur(t.spent_seconds || 0))}</span>` : ""}
                        </div>
                      </div>`
                    )
                    .join("")}
                </div>
              </section>`
            : ""
        }
      </div>
    </div>
  `;

  // Event wiring
  const emitParams = (patch: Partial<{ range: ReviewRange; includeGit: boolean; includeSessions: boolean; includeInProgress: boolean }>) => {
    opts.onChangeParams({
      range: patch.range ?? range,
      includeGit: patch.includeGit ?? includeGit,
      includeSessions: patch.includeSessions ?? includeSessions,
      includeInProgress: patch.includeInProgress ?? includeInProgress,
    });
  };

  container.querySelectorAll<HTMLButtonElement>("[data-kr-range]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextRange = (btn.dataset.krRange as ReviewRange) || "7d";
      if (nextRange !== range) emitParams({ range: nextRange });
    });
  });

  container.querySelector("#kr-refresh")?.addEventListener("click", opts.onRefresh);
  container.querySelector<HTMLInputElement>("#kr-opt-git")?.addEventListener("change", (e) => {
    emitParams({ includeGit: (e.target as HTMLInputElement).checked });
  });
  container.querySelector<HTMLInputElement>("#kr-opt-sess")?.addEventListener("change", (e) => {
    emitParams({ includeSessions: (e.target as HTMLInputElement).checked });
  });
  container.querySelector<HTMLInputElement>("#kr-opt-wip")?.addEventListener("change", (e) => {
    emitParams({ includeInProgress: (e.target as HTMLInputElement).checked });
  });

  container.querySelector("#kr-copy")?.addEventListener("click", async () => {
    const txt = container.querySelector<HTMLTextAreaElement>("#kr-md")?.value || data.markdown_report;
    await copyText(txt);
    showToast("已复制 Markdown 报告到剪贴板");
  });

  container.querySelector("#kr-dl")?.addEventListener("click", () => {
    const txt = container.querySelector<HTMLTextAreaElement>("#kr-md")?.value || data.markdown_report;
    downloadTextFile(data.filename || `agy-report-${range}.md`, txt, "text/markdown;charset=utf-8");
    showToast(`已下载 ${data.filename}`);
  });

  container.querySelectorAll<HTMLElement>("[data-kr-open]").forEach((el) => {
    el.addEventListener("click", () => {
      if (el.dataset.krOpen) opts.onOpenTask(el.dataset.krOpen);
    });
  });
}
