import { ICONS } from "./icons.js";
import { formatRecurrenceLabel, parseQuickInput } from "./quickparse.js";
import type { Project, Snapshot, TaskIndexItem } from "./types.js";
import { ALL_PROJECTS_ID, INBOX_PROJECT_ID, STATUS_META } from "./types.js";
import { escapeHtml } from "./utils.js";

export interface CommandPaletteOptions {
  snapshot: Snapshot;
  onSelectProject: (projectId: string, view?: string) => void;
  onSelectView: (view: "today" | "gantt" | "board" | "list" | "backlog" | "sessions" | "swarms" | "review") => void;
  onOpenTask: (taskId: string, projectId: string) => void;
  onQuickCapture: (rawText: string, intoInbox: boolean) => Promise<void>;
  onToggleTimer: () => void;
  onStartBreak: () => void;
  onOpenFinishDay: () => void;
  onOpenMorningBrief?: () => void;
  onOpenBackup?: () => void;
  onOpenImportExport?: () => void;
  onOpenNewTask?: () => void;
}

interface PaletteItem {
  id: string;
  group: string;
  icon: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  badge?: string;
  run: () => void | Promise<void>;
}

export function openCommandPalette(host: HTMLElement, opts: CommandPaletteOptions): () => void {
  const existing = host.querySelector(".cmd-backdrop");
  if (existing) existing.remove();

  const { snapshot } = opts;
  let query = "";
  let activeIdx = 0;

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop cmd-backdrop";
  backdrop.style.alignItems = "flex-start";
  backdrop.style.paddingTop = "min(12vh, 92px)";

  const buildItems = (): PaletteItem[] => {
    const q = query.trim();
    const ql = q.toLowerCase();
    const items: PaletteItem[] = [];

    // 1. Live Quick-Capture action when user types text
    if (q) {
      const parsed = parseQuickInput(q, snapshot.today);
      const displayTitle = parsed.title || q;
      const metaPreview = parsed.chips.length ? parsed.chips.join(" · ") : "今天 · 收集箱 · 日常";
      items.push({
        id: "quick-capture-inbox",
        group: "快速记录",
        icon: ICONS.plus,
        title: `速记到今日收集箱：「${displayTitle}」`,
        subtitle: metaPreview,
        shortcut: "Enter",
        run: () => opts.onQuickCapture(q, true),
      });
    }

    // 2. Navigation & Workflow Actions
    const timerRunning = Boolean(snapshot.preferences?.active_timer);
    const isBreak = snapshot.preferences?.active_timer?.mode === "break";
    const navActions: PaletteItem[] = [
      {
        id: "nav-today",
        group: "快捷操作",
        icon: ICONS.sun,
        title: "打开「今日待办」专注视图",
        subtitle: `跨项目剩余 ${snapshot.today_stats?.remaining ?? 0} 项`,
        shortcut: "T",
        run: () => opts.onSelectProject(ALL_PROJECTS_ID, "today"),
      },
      {
        id: "nav-inbox",
        group: "快捷操作",
        icon: ICONS.inbox,
        title: "打开「收集箱 · 日常」",
        subtitle: `待整理 ${snapshot.inbox_stats?.pending ?? 0} 项`,
        shortcut: "I",
        run: () => opts.onSelectProject(INBOX_PROJECT_ID, "list"),
      },
      {
        id: "nav-review",
        group: "快捷操作",
        icon: ICONS.chart,
        title: "打开「复盘与周报」统计面板",
        subtitle: "专注趋势图 · 项目占比 · 一键生成日报/周报 Markdown",
        shortcut: "R",
        run: () => opts.onSelectView("review"),
      },
      {
        id: "nav-all-gantt",
        group: "快捷操作",
        icon: ICONS.layers,
        title: "打开「全部项目总览」甘特图",
        shortcut: "G",
        run: () => opts.onSelectProject(ALL_PROJECTS_ID, "gantt"),
      },
      {
        id: "nav-board",
        group: "快捷操作",
        icon: ICONS.board,
        title: "切换到四列看板视图",
        shortcut: "B",
        run: () => opts.onSelectView("board"),
      },
      {
        id: "nav-list",
        group: "快捷操作",
        icon: ICONS.list,
        title: "切换到任务清单视图",
        shortcut: "L",
        run: () => opts.onSelectView("list"),
      },
      {
        id: "nav-swarms",
        group: "快捷操作",
        icon: ICONS.swarm,
        title: "查看 Swarm 多智能体团队",
        run: () => opts.onSelectView("swarms"),
      },
      {
        id: "act-timer",
        group: "专注计时",
        icon: timerRunning ? ICONS.pause : ICONS.play,
        title: isBreak ? "结束当前休息倒计时" : timerRunning ? "暂停当前专注计时器" : "开始专注当前首条今日任务",
        shortcut: "Space",
        run: () => opts.onToggleTimer(),
      },
      {
        id: "act-break",
        group: "专注计时",
        icon: ICONS.coffee,
        title: `开始 ${Number(snapshot.preferences?.break_minutes || 5)} 分钟番茄休息`,
        subtitle: "不计入工作时长，结束时柔和提醒",
        run: () => opts.onStartBreak(),
      },
      {
        id: "act-finish-day",
        group: "专注计时",
        icon: ICONS.moonCheck,
        title: "结束今日复盘 (Finish Day)",
        subtitle: "汇总今日成果并将未完成任务顺延到明天",
        run: () => opts.onOpenFinishDay(),
      },
    ];
    if (opts.onOpenMorningBrief) {
      navActions.splice(1, 0, {
        id: "act-morning-brief",
        group: "快捷操作",
        icon: ICONS.sunrise,
        title: "打开「晨间规划 Morning Brief」推荐 Top 3",
        subtitle: "聚合逾期、72h 里程碑与未提交 Git 仓库，一键排入今日",
        shortcut: "M",
        run: () => opts.onOpenMorningBrief?.(),
      });
    }
    if (opts.onOpenNewTask) {
      navActions.splice(2, 0, {
        id: "act-new-task",
        group: "快捷操作",
        icon: ICONS.plus,
        title: "新建详细任务弹窗",
        shortcut: "N",
        run: () => opts.onOpenNewTask?.(),
      });
    }
    if (opts.onOpenBackup) {
      navActions.push({
        id: "act-backup",
        group: "快捷操作",
        icon: ICONS.database,
        title: "打开本地自动备份与同步恢复",
        subtitle: "SQLite 每日滚动快照 · iCloud / 自定义目录同步",
        run: () => opts.onOpenBackup?.(),
      });
    }
    if (opts.onOpenImportExport) {
      navActions.push({
        id: "act-ie",
        group: "快捷操作",
        icon: ICONS.download,
        title: "打开 JSON / Markdown 导入导出",
        run: () => opts.onOpenImportExport?.(),
      });
    }

    for (const act of navActions) {
      if (!ql || act.title.toLowerCase().includes(ql) || (act.subtitle || "").toLowerCase().includes(ql)) {
        items.push(act);
      }
    }

    // 3. Projects
    const realProjects: Project[] = snapshot.projects.filter((p) => p.id !== INBOX_PROJECT_ID);
    for (const p of realProjects) {
      if (
        !ql ||
        p.name.toLowerCase().includes(ql) ||
        p.key.toLowerCase().includes(ql) ||
        (p.workspace_name || "").toLowerCase().includes(ql)
      ) {
        items.push({
          id: `proj-${p.id}`,
          group: "切换项目",
          icon: `<span class="sb-dot" style="background:${escapeHtml(p.color || "#18181b")}"></span>`,
          title: p.archived ? `${p.name} (已归档)` : p.name,
          subtitle: `${p.key}${p.workspace_name ? ` · ${p.workspace_name}` : ""}`,
          badge: `${p.stats.done}/${p.stats.total}`,
          run: () => opts.onSelectProject(p.id),
        });
      }
    }

    // 4. All tasks across all projects
    const index: TaskIndexItem[] = snapshot.all_tasks_index || [];
    const matchedTasks = index.filter((t) => {
      if (!ql) return t.status !== "done";
      return (
        t.title.toLowerCase().includes(ql) ||
        t.task_key.toLowerCase().includes(ql) ||
        (t.project_name || "").toLowerCase().includes(ql)
      );
    });
    for (const t of matchedTasks.slice(0, ql ? 12 : 6)) {
      const rec = formatRecurrenceLabel(t.recurrence);
      const subParts = [t.project_name, STATUS_META[t.status]?.label || t.status];
      if (t.due_date) subParts.push(t.due_date);
      if (rec) subParts.push(`↻${rec}`);
      items.push({
        id: `task-${t.id}`,
        group: "任务",
        icon: `<span class="card-key">${escapeHtml(t.task_key)}</span>`,
        title: t.title,
        subtitle: subParts.filter(Boolean).join(" · "),
        run: () => opts.onOpenTask(t.id, t.project_id),
      });
    }

    return items;
  };

  backdrop.innerHTML = `
    <div class="cmd-modal" role="dialog" aria-label="命令面板">
      <div class="cmd-input-row">
        ${ICONS.search}
        <input id="kc-input" class="cmd-input" placeholder="搜索任务/项目/命令，或直接输入速记（如：准备汇报 !高 30m #文档 @每周）..." autocomplete="off" />
        <kbd class="kbd">ESC</kbd>
      </div>
      <div class="cmd-list" id="kc-list"></div>
      <div class="cmd-foot">
        <span><kbd class="kbd">↑</kbd> <kbd class="kbd">↓</kbd> 选择</span>
        <span><kbd class="kbd">↵</kbd> 执行</span>
        <span>支持快录语法：<code>!高</code> <code>30m</code> <code>#标签</code> <code>@明天</code> <code>@每周</code></span>
      </div>
    </div>
  `;

  const inputEl = backdrop.querySelector<HTMLInputElement>("#kc-input")!;
  const listEl = backdrop.querySelector<HTMLElement>("#kc-list")!;
  let currentItems: PaletteItem[] = [];

  const renderList = () => {
    currentItems = buildItems();
    if (activeIdx >= currentItems.length) activeIdx = Math.max(0, currentItems.length - 1);

    if (!currentItems.length) {
      listEl.innerHTML = `<div class="cmd-empty">未找到匹配项</div>`;
      return;
    }

    let html = "";
    let lastGroup = "";
    currentItems.forEach((it, idx) => {
      if (it.group !== lastGroup) {
        lastGroup = it.group;
        html += `<div class="cmd-group">${escapeHtml(lastGroup)}</div>`;
      }
      html += `
        <button type="button" class="cmd-item ${idx === activeIdx ? "is-active" : ""}" data-cmd-idx="${idx}">
          <span class="cmd-item-ico">${it.icon}</span>
          <span class="cmd-item-main">
            <span class="cmd-item-title">${escapeHtml(it.title)}</span>
            ${it.subtitle ? `<span class="cmd-item-sub">${escapeHtml(it.subtitle)}</span>` : ""}
          </span>
          ${it.badge ? `<span class="cmd-badge">${escapeHtml(it.badge)}</span>` : ""}
          ${it.shortcut ? `<kbd class="kbd">${escapeHtml(it.shortcut)}</kbd>` : ""}
        </button>
      `;
    });
    listEl.innerHTML = html;

    listEl.querySelectorAll<HTMLButtonElement>("[data-cmd-idx]").forEach((btn) => {
      btn.addEventListener("mouseenter", () => {
        activeIdx = Number(btn.dataset.cmdIdx) || 0;
        listEl.querySelectorAll(".cmd-item").forEach((el, i) => el.classList.toggle("is-active", i === activeIdx));
      });
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.cmdIdx) || 0;
        const item = currentItems[idx];
        close();
        if (item) void item.run();
      });
    });

    const actBtn = listEl.querySelector<HTMLElement>(".cmd-item.is-active");
    actBtn?.scrollIntoView({ block: "nearest" });
  };

  const close = () => {
    window.removeEventListener("keydown", onKey, true);
    backdrop.remove();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (currentItems.length) {
        activeIdx = (activeIdx + 1) % currentItems.length;
        renderList();
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (currentItems.length) {
        activeIdx = (activeIdx - 1 + currentItems.length) % currentItems.length;
        renderList();
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const item = currentItems[activeIdx];
      close();
      if (item) void item.run();
    }
  };

  inputEl.addEventListener("input", () => {
    query = inputEl.value;
    activeIdx = 0;
    renderList();
  });
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  window.addEventListener("keydown", onKey, true);
  host.append(backdrop);
  renderList();
  window.requestAnimationFrame(() => inputEl.focus());
  return close;
}

export function openShortcutsModal(host: HTMLElement): () => void {
  const existing = host.querySelector(".shortcuts-backdrop");
  if (existing) existing.remove();

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop shortcuts-backdrop";
  const rows: [string, string][] = [
    ["⌘K / Ctrl+K", "打开全局命令面板（跨项目搜任务 / 速记 / 切视图）"],
    ["T", "切换到「今日待办」专注视图"],
    ["M", "打开「晨间规划 Morning Brief」推荐今日 Top 3"],
    ["I", "切换到「收集箱 · 日常」"],
    ["R", "打开「复盘与周报」统计面板"],
    ["G / B / L", "切换甘特图 / 看板 / 清单视图"],
    ["N", "聚焦今日快录框（或打开新建任务弹窗）"],
    ["Space", "暂停当前计时器，或启动今日首条任务番茄钟"],
    ["?", "打开或关闭本快捷键速查"],
    ["Esc", "关闭当前抽屉或弹窗"],
  ];

  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-label="快捷键与快录语法" style="width:min(480px, calc(100vw - 24px))">
      <div class="modal-head">
        <span class="modal-title" style="display:inline-flex;align-items:center;gap:6px">${ICONS.command}<span>快捷键与快录语法</span></span>
        <button type="button" class="btn btn-ghost btn-icon" id="ks-close">${ICONS.close}</button>
      </div>
      <div class="modal-body" style="gap:12px">
        <div style="display:flex;flex-direction:column;gap:6px">
          ${rows
            .map(
              ([k, desc]) => `<div class="shortcut-row">
                <span style="font-size:12.5px;color:var(--k-text-2)">${escapeHtml(desc)}</span>
                <kbd class="kbd">${escapeHtml(k)}</kbd>
              </div>`
            )
            .join("")}
        </div>
        <div style="padding:10px 12px;border-radius:8px;background:var(--k-sidebar);border:1px solid var(--k-border-subtle);font-size:12px;color:var(--k-text-2);line-height:1.6">
          <div style="font-weight:600;color:var(--k-text);margin-bottom:4px">今日快录行内语法示例</div>
          <div><code>准备周五汇报 !高 45m #科研 @每周</code></div>
          <div style="color:var(--k-muted);margin-top:3px">
            优先级：<code>!紧急</code> <code>!高</code> <code>!中</code> <code>!低</code> ·
            耗时：<code>25m</code> <code>1.5h</code> ·
            标签：<code>#标签</code> ·
            日期/重复：<code>@明天</code> <code>@周五</code> <code>@每天</code> <code>@工作日</code> <code>@每周</code> <code>@每月</code>
          </div>
        </div>
      </div>
    </div>
  `;

  const close = () => {
    window.removeEventListener("keydown", onKey);
    backdrop.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "?") close();
  };
  backdrop.querySelector("#ks-close")?.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener("keydown", onKey);
  host.append(backdrop);
  return close;
}
