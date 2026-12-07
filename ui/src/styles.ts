export const KANEO_BASE_CSS = `
:root,
:root[data-theme="light"] {
  --k-bg: var(--color-background-primary, #ffffff);
  --k-sidebar: var(--color-background-secondary, #fafafa);
  --k-surface: var(--color-background-primary, #ffffff);
  --k-surface-2: var(--color-background-tertiary, #f4f4f5);
  --k-surface-hover: #f4f4f5;
  --k-border: var(--color-border-primary, #e4e4e7);
  --k-border-subtle: var(--color-border-secondary, #ececef);
  --k-grid-line: rgba(24, 24, 27, 0.065);
  --k-weekend: rgba(24, 24, 27, 0.022);
  --k-today-col: rgba(24, 24, 27, 0.03);
  --k-text: var(--color-text-primary, #18181b);
  --k-text-2: var(--color-text-secondary, #52525b);
  --k-muted: var(--color-text-tertiary, #71717a);
  --k-subtle: #a1a1aa;
  --k-inverse-bg: #18181b;
  --k-inverse-text: #ffffff;
  --k-bar-bg: #e7e7ea;
  --k-bar-bg-hover: #dcdce0;
  --k-bar-border: #d0d0d6;
  --k-bar-text: #18181b;
  --k-bar-handle: rgba(24, 24, 27, 0.25);
  --k-bar-shadow: 0 1px 1px rgba(0, 0, 0, 0.04);
  --k-card-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  --k-danger: #dc2626;
  --k-warn: #d97706;
  --k-ok: #16a34a;
  --k-info: #2563eb;
  --k-font: var(--font-sans, -apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif);
  --k-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  --k-radius: 8px;
  --k-radius-sm: 6px;
}

:root[data-theme="dark"] {
  --k-bg: var(--color-background-primary, #141416);
  --k-sidebar: var(--color-background-secondary, #0f0f11);
  --k-surface: #18181b;
  --k-surface-2: #1f1f23;
  --k-surface-hover: #252529;
  --k-border: var(--color-border-primary, #27272a);
  --k-border-subtle: var(--color-border-secondary, #202024);
  --k-grid-line: rgba(255, 255, 255, 0.06);
  --k-weekend: rgba(255, 255, 255, 0.018);
  --k-today-col: rgba(255, 255, 255, 0.032);
  --k-text: var(--color-text-primary, #f4f4f5);
  --k-text-2: var(--color-text-secondary, #a1a1aa);
  --k-muted: var(--color-text-tertiary, #8a8a93);
  --k-subtle: #63636c;
  --k-inverse-bg: #fafafa;
  --k-inverse-text: #111113;
  --k-bar-bg: #26262a;
  --k-bar-bg-hover: #303036;
  --k-bar-border: #3d3d44;
  --k-bar-text: #f4f4f5;
  --k-bar-handle: rgba(255, 255, 255, 0.28);
  --k-bar-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  --k-card-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
  --k-danger: #f87171;
  --k-warn: #fbbf24;
  --k-ok: #4ade80;
  --k-info: #60a5fa;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --k-bg: var(--color-background-primary, #141416);
    --k-sidebar: var(--color-background-secondary, #0f0f11);
    --k-surface: #18181b;
    --k-surface-2: #1f1f23;
    --k-surface-hover: #252529;
    --k-border: var(--color-border-primary, #27272a);
    --k-border-subtle: var(--color-border-secondary, #202024);
    --k-grid-line: rgba(255, 255, 255, 0.06);
    --k-weekend: rgba(255, 255, 255, 0.018);
    --k-today-col: rgba(255, 255, 255, 0.032);
    --k-text: var(--color-text-primary, #f4f4f5);
    --k-text-2: var(--color-text-secondary, #a1a1aa);
    --k-muted: var(--color-text-tertiary, #8a8a93);
    --k-subtle: #63636c;
    --k-inverse-bg: #fafafa;
    --k-inverse-text: #111113;
    --k-bar-bg: #26262a;
    --k-bar-bg-hover: #303036;
    --k-bar-border: #3d3d44;
    --k-bar-text: #f4f4f5;
    --k-bar-handle: rgba(255, 255, 255, 0.28);
  }
}

*, *::before, *::after { box-sizing: border-box; }
html, body, #app { height: 100%; margin: 0; padding: 0; overflow: hidden; }
body {
  background: var(--k-sidebar);
  color: var(--k-text);
  font-family: var(--k-font);
  font-size: 13px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}
button, input, select, textarea { font: inherit; color: inherit; }
.ico { flex: none; display: inline-block; vertical-align: middle; }
.st-todo, .st-backlog { color: var(--k-muted); }
.st-in_progress { color: var(--k-info); }
.st-in_review { color: var(--k-warn); }
.st-done { color: var(--k-ok); }

/* ---------- Shell Layout (Global Workspace) ---------- */
.shell {
  display: flex;
  height: 100%;
  width: 100%;
  background: var(--k-sidebar);
}
.sidebar {
  width: 236px;
  flex: none;
  display: flex;
  flex-direction: column;
  padding: 12px 10px 10px;
  border-right: 1px solid var(--k-border-subtle);
  background: var(--k-sidebar);
  overflow: hidden;
  transition: width 160ms ease, padding 160ms ease;
}
.sidebar.is-collapsed {
  width: 0;
  padding: 0;
  border-right: 0;
}
.sb-brand {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 8px 10px;
  gap: 8px;
}
.sb-brand-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.sb-logo {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--k-inverse-bg);
  color: var(--k-inverse-text);
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  flex: none;
}
.sb-brand-name {
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: -0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sb-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 8px 5px;
  font-size: 11px;
  font-weight: 600;
  color: var(--k-muted);
  letter-spacing: 0.02em;
}
.sb-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sb-group-label {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 8px 8px 3px;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--k-subtle);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
.sb-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--k-text-2);
  text-align: left;
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease;
}
.sb-item:hover { background: var(--k-surface-hover); color: var(--k-text); }
.sb-item.is-active {
  background: var(--k-surface-2);
  color: var(--k-text);
  font-weight: 600;
}
.sb-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: none;
}
.sb-item-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
}
.sb-item-count {
  font-size: 11px;
  color: var(--k-muted);
  font-variant-numeric: tabular-nums;
}
.sb-footer {
  padding-top: 8px;
  border-top: 1px solid var(--k-border-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

/* ---------- Main Canvas Frame (Kaneo Rounded Panel) ---------- */
.main-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 8px 8px 8px 0;
}
.shell.no-sidebar .main-wrap { padding: 0; }
.main-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--k-bg);
  border: 1px solid var(--k-border);
  border-radius: 12px;
  overflow: hidden;
}
.shell.no-sidebar .main-card {
  border: 0;
  border-radius: 0;
}

/* ---------- Top Header & Subheader ---------- */
.topbar {
  height: 44px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 14px;
  border-bottom: 1px solid var(--k-border-subtle);
}
.topbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.crumb {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
}
.crumb-root { color: var(--k-muted); }
.crumb-sep { color: var(--k-subtle); }
.crumb-proj {
  font-weight: 600;
  color: var(--k-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ws-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--k-surface-2);
  border: 1px solid var(--k-border);
  color: var(--k-muted);
  font-size: 11px;
  max-width: 190px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.subbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--k-border-subtle);
}
.subbar-left, .subbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 7px;
  background: var(--k-surface-2);
  border: 1px solid var(--k-border-subtle);
}
.seg-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--k-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease;
}
.seg-btn:hover { color: var(--k-text); }
.seg-btn.is-active {
  background: var(--k-bg);
  color: var(--k-text);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}
.task-count-pill {
  font-size: 12px;
  color: var(--k-muted);
  font-variant-numeric: tabular-nums;
}

/* ---------- Buttons & Inputs ---------- */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--k-border);
  background: var(--k-bg);
  color: var(--k-text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease;
  white-space: nowrap;
}
.btn:hover { background: var(--k-surface-hover); }
.btn:disabled { opacity: 0.45; cursor: default; }
.btn-ghost { border-color: transparent; background: transparent; color: var(--k-text-2); }
.btn-ghost:hover { background: var(--k-surface-hover); color: var(--k-text); }
.btn-icon { width: 28px; padding: 0; }
.btn-primary {
  background: var(--k-inverse-bg);
  color: var(--k-inverse-text);
  border-color: transparent;
  font-weight: 550;
}
.btn-primary:hover { opacity: 0.88; background: var(--k-inverse-bg); }
.btn-danger { color: var(--k-danger); border-color: transparent; background: transparent; }
.btn-danger:hover { background: rgba(220, 38, 38, 0.09); }
.btn-sm { height: 24px; padding: 0 7px; font-size: 11.5px; }

.search-box {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--k-border);
  background: var(--k-bg);
  color: var(--k-muted);
}
.search-box input {
  border: 0;
  outline: none;
  background: transparent;
  color: var(--k-text);
  font-size: 12px;
  width: 132px;
}
.filter-select {
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--k-border);
  background: var(--k-bg);
  color: var(--k-text);
  font-size: 12px;
  outline: none;
  cursor: pointer;
}

/* ---------- Gantt Controls & Timeline (Kaneo Faithful) ---------- */
.gantt-root {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.gantt-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--k-border-subtle);
}
.gantt-nav {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.date-range-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--k-border);
  background: var(--k-bg);
  font-size: 12px;
}
.date-range-pill input[type="date"] {
  border: 0;
  background: transparent;
  outline: none;
  font-size: 12px;
  color: var(--k-text);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.date-range-end {
  color: var(--k-muted);
  font-variant-numeric: tabular-nums;
}

.gantt-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  position: relative;
  background: var(--k-bg);
}
.gantt-canvas {
  position: relative;
  min-width: max-content;
}
.gantt-header {
  position: sticky;
  top: 0;
  z-index: 25;
  display: flex;
  height: 44px;
  background: var(--k-bg);
  border-bottom: 1px solid var(--k-border);
}
.gantt-rail-head {
  position: sticky;
  left: 0;
  z-index: 30;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 14px;
  background: var(--k-bg);
  border-right: 1px solid var(--k-border);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
  color: var(--k-muted);
  text-transform: uppercase;
}
.gantt-days-head {
  display: flex;
  flex: none;
}
.gantt-day-cell {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  padding-bottom: 6px;
  border-right: 1px solid var(--k-grid-line);
  font-size: 11.5px;
  color: var(--k-text-2);
  font-variant-numeric: tabular-nums;
  position: relative;
  user-select: none;
}
.gantt-day-cell.is-weekend { background: var(--k-weekend); color: var(--k-muted); }
.gantt-day-month {
  position: absolute;
  top: 3px;
  font-size: 10px;
  font-weight: 600;
  color: var(--k-muted);
  white-space: nowrap;
}
.gantt-day-num {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 999px;
  font-weight: 500;
}
.gantt-day-cell.is-today .gantt-day-num {
  background: var(--k-inverse-bg);
  color: var(--k-inverse-text);
  font-weight: 700;
}

.gantt-body {
  position: relative;
}
.gantt-grid-bg {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  pointer-events: none;
  z-index: 1;
}
.gantt-grid-col {
  flex: none;
  height: 100%;
  border-right: 1px solid var(--k-grid-line);
}
.gantt-grid-col.is-weekend { background: var(--k-weekend); }
.gantt-grid-col.is-today { background: var(--k-today-col); }

.gantt-dep-svg {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
  z-index: 6;
}

.gantt-row {
  display: flex;
  height: 58px;
  border-bottom: 1px solid var(--k-border-subtle);
  position: relative;
  z-index: 10;
}
.gantt-row:hover .gantt-rail-cell { background: var(--k-surface-hover); }
.gantt-rail-cell {
  position: sticky;
  left: 0;
  z-index: 20;
  flex: none;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 1px;
  padding: 6px 14px;
  background: var(--k-bg);
  border-right: 1px solid var(--k-border);
  cursor: pointer;
  overflow: hidden;
  transition: background 100ms ease;
}
.gantt-rail-meta {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 5px;
  font-size: 10px;
  line-height: 1.2;
  overflow: hidden;
  min-width: 0;
}
.gantt-rail-status {
  font-weight: 650;
  letter-spacing: 0.03em;
  color: var(--k-text-2);
  white-space: nowrap;
  flex: none;
}
.gantt-rail-status.st-done { color: var(--k-ok); }
.gantt-rail-status.st-in_progress { color: var(--k-info); }
.gantt-rail-status.st-in_review { color: var(--k-warn); }
.gantt-rail-key {
  color: var(--k-subtle);
  font-family: var(--k-mono);
  font-size: 10px;
  white-space: nowrap;
  flex: none;
}
.aux-shell .gantt-rail-cell {
  padding: 6px 10px;
}
.gantt-rail-title {
  font-size: 12.5px;
  font-weight: 550;
  color: var(--k-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gantt-rail-dates {
  font-size: 11px;
  color: var(--k-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gantt-rail-dates:hover { color: var(--k-text); text-decoration: underline; }

.gantt-track {
  position: relative;
  flex: none;
  height: 100%;
  user-select: none;
}

/* Signature Kaneo Gantt Bar */
.gantt-bar {
  position: absolute;
  top: 10px;
  height: 38px;
  border-radius: 6px;
  background: var(--k-bar-bg);
  border: 1px solid var(--k-bar-border);
  box-shadow: var(--k-bar-shadow);
  color: var(--k-bar-text);
  display: flex;
  align-items: center;
  padding: 0 12px;
  cursor: grab;
  user-select: none;
  touch-action: none;
  transition: background 100ms ease, border-color 100ms ease;
}
.gantt-bar:hover {
  background: var(--k-bar-bg-hover);
  border-color: var(--k-muted);
}
.gantt-bar.is-dragging {
  cursor: grabbing;
  opacity: 0.94;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
  z-index: 35;
}
/* Optional status-tinted bars */
.gantt-bar.tone-in_progress {
  background: color-mix(in srgb, var(--k-info) 14%, var(--k-bg));
  border-color: color-mix(in srgb, var(--k-info) 38%, var(--k-border));
}
.gantt-bar.tone-in_review {
  background: color-mix(in srgb, var(--k-warn) 16%, var(--k-bg));
  border-color: color-mix(in srgb, var(--k-warn) 42%, var(--k-border));
}
.gantt-bar.tone-done {
  background: color-mix(in srgb, var(--k-ok) 13%, var(--k-bg));
  border-color: color-mix(in srgb, var(--k-ok) 36%, var(--k-border));
}
.gantt-bar-label {
  font-size: 12.5px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}
.gantt-bar.is-compact { padding: 0 6px; }
.gantt-bar.is-tiny .gantt-bar-label { display: none; }

/* Kaneo inset vertical resize handles */
.gantt-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 11px;
  cursor: ew-resize;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 5;
}
.gantt-handle-start { left: 0; border-radius: 5px 0 0 5px; }
.gantt-handle-end { right: 0; border-radius: 0 5px 5px 0; }
.gantt-handle::after {
  content: "";
  width: 1.5px;
  height: 22px;
  border-radius: 2px;
  background: var(--k-bar-handle);
  transition: background 120ms ease, height 120ms ease;
}
.gantt-handle:hover::after {
  background: var(--k-text);
  height: 26px;
}

.gantt-drag-tip {
  position: fixed;
  z-index: 80;
  pointer-events: none;
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--k-inverse-bg);
  color: var(--k-inverse-text);
  font-size: 11.5px;
  font-weight: 550;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.2);
}

.unscheduled-tray {
  flex: none;
  border-top: 1px solid var(--k-border);
  background: var(--k-sidebar);
  padding: 8px 14px;
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-x: auto;
}
.unscheduled-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--k-muted);
  white-space: nowrap;
}
.unscheduled-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px dashed var(--k-border);
  background: var(--k-bg);
  font-size: 11.5px;
  white-space: nowrap;
  cursor: pointer;
}
.unscheduled-chip:hover { border-color: var(--k-muted); }

/* ---------- Kanban Board (Kaneo Faithful) ---------- */
.board-wrap {
  flex: 1;
  min-height: 0;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 12px 14px;
  display: flex;
  gap: 12px;
  align-items: stretch;
}
.board-col {
  width: 278px;
  min-width: 260px;
  flex: 1 0 265px;
  max-width: 340px;
  display: flex;
  flex-direction: column;
  background: var(--k-sidebar);
  border: 1px solid var(--k-border-subtle);
  border-radius: 10px;
  overflow: hidden;
  transition: border-color 120ms ease, background 120ms ease;
}
.board-col.is-dragover {
  border-color: var(--k-text);
  background: var(--k-surface-2);
}
.board-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px 8px;
}
.board-col-title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  font-weight: 600;
}
.board-col-count {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--k-muted);
}
.board-col-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.task-card {
  background: var(--k-surface);
  border: 1px solid var(--k-border);
  border-radius: 8px;
  padding: 10px 11px;
  box-shadow: var(--k-card-shadow);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition: border-color 120ms ease, transform 120ms ease;
}
.task-card:hover { border-color: var(--k-muted); }
.task-card.is-dragging { opacity: 0.45; }
.card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.card-key {
  font-family: var(--k-mono);
  font-size: 11px;
  color: var(--k-muted);
}
.avatar {
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: var(--k-surface-2);
  border: 1px solid var(--k-border);
  color: var(--k-text-2);
  font-size: 10px;
  font-weight: 650;
  display: grid;
  place-items: center;
  flex: none;
}
.card-title {
  font-size: 13px;
  font-weight: 550;
  color: var(--k-text);
  line-height: 1.35;
}
.card-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}
.meta-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1.5px 6px;
  border-radius: 5px;
  border: 1px solid var(--k-border);
  background: var(--k-bg);
  font-size: 11px;
  color: var(--k-text-2);
  font-variant-numeric: tabular-nums;
}
.meta-chip.is-overdue {
  color: var(--k-danger);
  border-color: color-mix(in srgb, var(--k-danger) 35%, var(--k-border));
  background: color-mix(in srgb, var(--k-danger) 8%, var(--k-bg));
}
.prio-chip { font-weight: 700; letter-spacing: -0.04em; min-width: 20px; justify-content: center; }
.prio-urgent { color: #dc2626; }
.prio-high { color: #ea580c; }
.prio-medium { color: #ca8a04; }
.prio-low { color: var(--k-muted); }
.label-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex: none;
}

/* ---------- List / Backlog View ---------- */
.list-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 14px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.list-group {
  border: 1px solid var(--k-border);
  border-radius: 9px;
  overflow: hidden;
  background: var(--k-bg);
}
.list-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 12px;
  background: var(--k-sidebar);
  border-bottom: 1px solid var(--k-border-subtle);
  font-size: 12px;
  font-weight: 600;
}
.list-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--k-border-subtle);
  cursor: pointer;
  transition: background 100ms ease;
}
.list-row:last-child { border-bottom: 0; }
.list-row:hover { background: var(--k-surface-hover); }
.list-row-title {
  flex: 1;
  min-width: 0;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------- Slide-Over Task Detail Drawer ---------- */
.drawer-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.24);
  z-index: 60;
  display: flex;
  justify-content: flex-end;
}
.drawer {
  width: min(440px, 94vw);
  height: 100%;
  background: var(--k-bg);
  border-left: 1px solid var(--k-border);
  display: flex;
  flex-direction: column;
  box-shadow: -12px 0 36px rgba(0, 0, 0, 0.18);
}
.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 11px 14px;
  border-bottom: 1px solid var(--k-border-subtle);
  gap: 8px;
}
.drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.drawer-title-input {
  width: 100%;
  border: 0;
  outline: none;
  background: transparent;
  font-size: 16px;
  font-weight: 650;
  color: var(--k-text);
  padding: 2px 0;
}
.field-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.field label {
  font-size: 11px;
  font-weight: 600;
  color: var(--k-muted);
}
.input, .textarea, .select {
  width: 100%;
  border: 1px solid var(--k-border);
  border-radius: 6px;
  background: var(--k-bg);
  color: var(--k-text);
  padding: 6px 8px;
  font-size: 12.5px;
  outline: none;
}
.input:focus, .textarea:focus, .select:focus { border-color: var(--k-text); }
.textarea { min-height: 76px; resize: vertical; line-height: 1.5; }

.agent-box {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--k-border);
  background: var(--k-sidebar);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.agent-box-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
}
.agent-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.subtask-list { display: flex; flex-direction: column; gap: 5px; }
.subtask-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 4px 6px;
  border-radius: 6px;
  background: var(--k-sidebar);
}
.subtask-row.is-done span { text-decoration: line-through; color: var(--k-muted); }
.subtask-add { display: flex; gap: 6px; margin-top: 4px; }

.label-picker { display: flex; flex-wrap: wrap; gap: 5px; }
.label-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--k-border);
  background: var(--k-bg);
  font-size: 11.5px;
  cursor: pointer;
}
.label-toggle.is-selected {
  border-color: var(--k-text);
  background: var(--k-surface-2);
  font-weight: 600;
}

/* ---------- Modals ---------- */
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.35);
  z-index: 70;
  display: grid;
  place-items: center;
  padding: 14px;
}
.modal {
  width: min(480px, 95vw);
  max-height: 88vh;
  background: var(--k-bg);
  border: 1px solid var(--k-border);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.25);
}
.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--k-border-subtle);
  font-size: 14px;
  font-weight: 650;
}
.modal-body {
  padding: 14px 16px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid var(--k-border-subtle);
}
.color-swatches { display: flex; gap: 6px; flex-wrap: wrap; }
.color-swatch {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  border: 2px solid transparent;
  cursor: pointer;
}
.color-swatch.is-selected { box-shadow: 0 0 0 2px var(--k-bg), 0 0 0 4px var(--k-text); }

/* ---------- Empty State & Toast ---------- */
.empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 36px 20px;
  text-align: center;
  color: var(--k-muted);
}
.empty-state h3 { margin: 0; font-size: 14px; color: var(--k-text); font-weight: 600; }
.empty-state p { margin: 0; max-width: 320px; font-size: 12px; }

.toast {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 90;
  padding: 7px 12px;
  border-radius: 8px;
  background: var(--k-inverse-bg);
  color: var(--k-inverse-text);
  font-size: 12px;
  font-weight: 550;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
}

/* ---------- Compact Aux Pane Tweaks ---------- */
.aux-shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  max-width: 100%;
  overflow: hidden;
  background: var(--k-bg);
}
.aux-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--k-border-subtle);
  max-width: 100%;
}
.aux-header-proj {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  width: 100%;
}
.aux-header-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  min-width: 0;
}
.aux-shell .seg {
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
}
.aux-shell .seg::-webkit-scrollbar { display: none; }
.aux-shell .seg-btn {
  padding: 0 7px;
  font-size: 11.5px;
  white-space: nowrap;
}
.aux-quick-add {
  display: flex;
  gap: 6px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--k-border-subtle);
  background: var(--k-sidebar);
}
.aux-quick-add input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 9px;
  border: 1px solid var(--k-border);
  border-radius: 6px;
  background: var(--k-bg);
  font-size: 12px;
  outline: none;
}
.aux-quick-add input:focus { border-color: var(--k-text); }
.aux-board-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.aux-task-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 10px;
  border: 1px solid var(--k-border);
  border-radius: 8px;
  background: var(--k-surface);
  cursor: pointer;
}
.aux-task-item:hover { border-color: var(--k-muted); }
.aux-task-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

/* ---------- Antigravity Sync, Sessions & Workspace Scanner ---------- */
.live-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--k-ok);
  flex: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--k-ok) 22%, transparent);
}
.offline-tag {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--k-surface-2);
  color: var(--k-subtle);
  flex: none;
}
.proj-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--k-surface-2);
  color: var(--k-text-2);
  font-size: 10px;
  font-weight: 600;
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px 20px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.session-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--k-border);
  border-radius: 9px;
  background: var(--k-surface);
}
.session-card:hover { border-color: var(--k-muted); }
.session-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.session-title {
  font-size: 13px;
  font-weight: 550;
  color: var(--k-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
  color: var(--k-muted);
}
.scan-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid var(--k-border-subtle);
  border-radius: 7px;
  background: var(--k-sidebar);
  font-size: 12px;
}
.scan-row.is-imported { opacity: 0.55; }
.git-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--k-surface-2);
  border: 1px solid var(--k-border);
  font-size: 11px;
  font-family: var(--k-mono);
}

/* ---------- Swarm Integration UI ---------- */
.swarm-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px 22px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.swarm-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.swarm-card {
  border: 1px solid var(--k-border);
  border-radius: 10px;
  background: var(--k-surface);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.swarm-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 13px;
  border-bottom: 1px solid var(--k-border-subtle);
  background: var(--k-sidebar);
}
.swarm-card-body {
  padding: 11px 13px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.swarm-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1.5px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid var(--k-border);
}
.swarm-status-active {
  color: var(--k-ok);
  border-color: color-mix(in srgb, var(--k-ok) 40%, var(--k-border));
  background: color-mix(in srgb, var(--k-ok) 10%, var(--k-bg));
}
.swarm-status-waiting {
  color: var(--k-warn);
  border-color: color-mix(in srgb, var(--k-warn) 40%, var(--k-border));
  background: color-mix(in srgb, var(--k-warn) 10%, var(--k-bg));
}
.swarm-status-completed {
  color: var(--k-muted);
  background: var(--k-surface-2);
}
.swarm-roster {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.member-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2.5px 8px;
  border-radius: 999px;
  border: 1px solid var(--k-border);
  background: var(--k-bg);
  font-size: 11.5px;
}
.member-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex: none;
}
.member-dot.st-working { background: var(--k-ok); }
.member-dot.st-waiting { background: var(--k-warn); }
.member-dot.st-killed { background: var(--k-subtle); }
.swarm-attn {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.attn-item {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  padding: 7px 9px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, var(--k-warn) 38%, var(--k-border));
  background: color-mix(in srgb, var(--k-warn) 8%, var(--k-bg));
  font-size: 12px;
}
.attn-item.sev-high {
  border-color: color-mix(in srgb, var(--k-danger) 42%, var(--k-border));
  background: color-mix(in srgb, var(--k-danger) 8%, var(--k-bg));
}
.ws-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.ws-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 7px;
  border: 1px solid var(--k-border-subtle);
  background: var(--k-sidebar);
  font-size: 12px;
}
.ws-state {
  font-size: 10.5px;
  font-weight: 650;
  padding: 1px 6px;
  border-radius: 4px;
  text-transform: uppercase;
  flex: none;
}
.ws-state-active { color: var(--k-info); background: color-mix(in srgb, var(--k-info) 12%, transparent); }
.ws-state-review { color: var(--k-warn); background: color-mix(in srgb, var(--k-warn) 14%, transparent); }
.ws-state-done { color: var(--k-ok); background: color-mix(in srgb, var(--k-ok) 12%, transparent); }
.ws-state-blocked, .ws-state-failed { color: var(--k-danger); background: color-mix(in srgb, var(--k-danger) 12%, transparent); }
.ws-state-queued { color: var(--k-muted); background: var(--k-surface-2); }
.swarm-feed {
  border-top: 1px solid var(--k-border-subtle);
  padding-top: 7px;
  font-size: 11.5px;
}
.swarm-feed summary {
  cursor: pointer;
  color: var(--k-muted);
  font-weight: 550;
  user-select: none;
}
.swarm-post {
  display: flex;
  gap: 7px;
  padding: 4px 0;
  border-bottom: 1px dashed var(--k-border-subtle);
  line-height: 1.4;
}
.swarm-post:last-child { border-bottom: 0; }
.swarm-badge {
  font-size: 10px;
  font-weight: 600;
  padding: 0 5px;
  border-radius: 4px;
  color: #6366f1;
  background: color-mix(in srgb, #6366f1 14%, transparent);
  flex: none;
}

/* ---------- Today Focus View (Super Productivity x Kaneo) ---------- */
.sb-today-btn {
  margin-bottom: 2px;
}
.sb-today-btn.is-active {
  background: var(--k-inverse-bg);
  color: var(--k-inverse-text);
}
.sb-today-btn.is-active .sb-item-count {
  color: color-mix(in srgb, var(--k-inverse-text) 78%, transparent);
}
.today-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 20px 28px;
}
.today-wrap.is-compact {
  padding: 10px 10px 18px;
  overflow-x: hidden;
}
.today-inner {
  max-width: 780px;
  width: 100%;
  min-width: 0;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.today-wrap.is-compact .today-inner {
  max-width: 100%;
  gap: 10px;
}
.today-wrap.is-compact .today-hero-top {
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
}
.today-wrap.is-compact .today-hero-right {
  width: 100%;
}
.today-wrap.is-compact .today-focus-pill {
  width: 100%;
}
.today-wrap.is-compact .today-focus-pill-title {
  flex: 1;
  max-width: none;
}
.today-hero {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--k-border);
  border-radius: 12px;
  background: var(--k-surface);
  box-shadow: var(--k-card-shadow);
}
.today-wrap.is-compact .today-hero {
  padding: 10px 11px;
  gap: 8px;
}
.today-hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.today-hero-title {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.today-sun-badge {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--k-warn) 14%, var(--k-surface-2));
  color: var(--k-warn);
  display: grid;
  place-items: center;
  flex: none;
}
.today-wrap.is-compact .today-sun-badge {
  width: 26px;
  height: 26px;
  border-radius: 7px;
}
.today-h1-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}
.today-h1-row h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.today-wrap.is-compact .today-h1-row h2 {
  font-size: 14px;
}
.today-date-label {
  font-size: 12px;
  color: var(--k-muted);
  font-weight: 500;
}
.today-sub-scope {
  font-size: 11.5px;
  color: var(--k-muted);
  margin-top: 1px;
}
.today-hero-right {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
}
.today-mode-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 8px;
  background: var(--k-surface-2);
  border: 1px solid var(--k-border-subtle);
  gap: 2px;
}
.today-focus-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 5px 4px 10px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, #e11d48 38%, var(--k-border));
  background: color-mix(in srgb, #e11d48 9%, var(--k-surface));
  max-width: 100%;
}
.today-pulse {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #e11d48;
  flex: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, #e11d48 22%, transparent);
}
.today-focus-pill-title {
  font-size: 12px;
  font-weight: 550;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.today-focus-pill-clock {
  font-family: var(--k-mono);
  font-size: 12.5px;
  font-weight: 700;
  color: #e11d48;
  font-variant-numeric: tabular-nums;
}
.today-focus-pill-clock.is-overtime {
  color: var(--k-warn);
}
.today-focus-pill-stop {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  border: 0;
  background: #e11d48;
  color: #ffffff;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex: none;
  transition: transform 120ms ease, opacity 120ms ease;
}
.today-focus-pill-stop:hover { opacity: 0.9; transform: scale(1.04); }
.today-stats-row {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--k-muted);
}
.today-wrap.is-compact .today-stats-row {
  gap: 10px;
  font-size: 11.5px;
}
.today-stat-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.today-stat-chip strong {
  color: var(--k-text);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
.today-stat-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex: none;
}
.today-progress-track {
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: var(--k-surface-2);
  overflow: hidden;
}
.today-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--k-ok);
  transition: width 220ms ease;
}

.today-quick-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 11px;
  border: 1px solid var(--k-border);
  border-radius: 11px;
  background: var(--k-surface);
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
.today-quick-card:focus-within {
  border-color: var(--k-text-2);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--k-text) 8%, transparent);
}
.today-quick-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.today-quick-plus {
  color: var(--k-muted);
  display: grid;
  place-items: center;
  flex: none;
}
.today-quick-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  outline: none;
  font-size: 13px;
  color: var(--k-text);
}
.today-quick-input::placeholder { color: var(--k-subtle); }
.today-quick-opts {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding-left: 22px;
}
.today-wrap.is-compact .today-quick-opts {
  padding-left: 0;
}
.today-mini-sel {
  height: 23px !important;
  font-size: 11px !important;
  padding: 0 6px !important;
  max-width: 148px;
}

.today-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.today-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 2px;
}
.today-section-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 650;
  color: var(--k-text-2);
}
.today-section-title.is-danger {
  color: var(--k-danger);
}
.today-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.today-card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 12px;
  border: 1px solid var(--k-border);
  border-radius: 10px;
  background: var(--k-surface);
  cursor: pointer;
  overflow: hidden;
  transition: border-color 120ms ease, background 120ms ease, box-shadow 120ms ease;
}
.today-wrap.is-compact .today-card {
  padding: 8px 9px;
  gap: 7px;
}
.today-card:hover {
  border-color: var(--k-muted);
}
.today-card.is-timing {
  border-color: color-mix(in srgb, #e11d48 48%, var(--k-border));
  background: color-mix(in srgb, #e11d48 6%, var(--k-surface));
  box-shadow: 0 2px 10px color-mix(in srgb, #e11d48 10%, transparent);
}
.today-card.is-overdue {
  border-left: 3px solid var(--k-danger);
}
.today-card.is-done {
  opacity: 0.65;
  background: var(--k-sidebar);
}
.today-card.is-done .today-card-title {
  text-decoration: line-through;
  color: var(--k-muted);
}
.today-check {
  width: 20px;
  height: 20px;
  border-radius: 999px;
  border: 1.5px solid var(--k-border);
  background: var(--k-bg);
  color: transparent;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex: none;
  padding: 0;
  transition: all 120ms ease;
}
.today-check:hover {
  border-color: var(--k-ok);
  color: var(--k-ok);
  background: color-mix(in srgb, var(--k-ok) 10%, var(--k-bg));
}
.today-check.is-checked {
  border-color: var(--k-ok);
  background: var(--k-ok);
  color: #ffffff;
}
.today-play {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  border: 1px solid var(--k-border);
  background: var(--k-sidebar);
  color: var(--k-text-2);
  display: grid;
  place-items: center;
  cursor: pointer;
  flex: none;
  padding: 0;
  transition: all 120ms ease;
}
.today-play:hover {
  border-color: #e11d48;
  color: #e11d48;
  background: color-mix(in srgb, #e11d48 10%, var(--k-bg));
}
.today-play.is-playing {
  border-color: #e11d48;
  background: #e11d48;
  color: #ffffff;
}
.today-card-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.today-card-title {
  font-size: 13px;
  font-weight: 560;
  color: var(--k-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.today-wrap.is-compact .today-card-title {
  font-size: 12.5px;
  white-space: normal;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.today-card-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.today-card-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.today-time-btn {
  border: 1px solid transparent;
  background: var(--k-surface-2);
  color: var(--k-text-2);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 2px 7px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition: all 120ms ease;
}
.today-time-btn:hover {
  border-color: var(--k-border);
  color: var(--k-text);
}
.today-time-btn.is-empty {
  background: transparent;
  color: var(--k-subtle);
  opacity: 0;
}
.today-card:hover .today-time-btn.is-empty,
.today-wrap.is-compact .today-time-btn.is-empty {
  opacity: 1;
}
.today-time-static {
  font-size: 11px;
  color: var(--k-muted);
  font-variant-numeric: tabular-nums;
}
.today-hover-btn {
  opacity: 0.72;
}
.today-card:hover .today-hover-btn {
  opacity: 1;
}
.today-card-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2.5px;
  background: color-mix(in srgb, var(--k-border) 60%, transparent);
}
.today-card-bar-fill {
  height: 100%;
  background: var(--k-info);
  transition: width 300ms linear;
}
.today-card-bar-fill.is-live {
  background: #e11d48;
}
.today-empty-card {
  padding: 22px 16px;
  border: 1px dashed var(--k-border);
  border-radius: 10px;
  background: var(--k-sidebar);
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.today-empty-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--k-text);
}
.today-empty-sub {
  font-size: 12px;
  color: var(--k-muted);
}

.today-collapse-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 5px 4px;
  border: 0;
  background: transparent;
  color: var(--k-muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
  border-radius: 6px;
}
.today-collapse-head:hover {
  color: var(--k-text);
  background: var(--k-surface-hover);
}
.today-chev {
  display: inline-flex;
  transition: transform 140ms ease;
}
.today-chev.is-open {
  transform: rotate(90deg);
}
.today-cand-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px;
  border: 1px solid var(--k-border-subtle);
  border-radius: 10px;
  background: var(--k-sidebar);
}
.today-cand-filters {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.today-pill-btn {
  border: 1px solid var(--k-border);
  background: var(--k-surface);
  color: var(--k-text-2);
  font-size: 11px;
  font-weight: 550;
  padding: 2px 8px;
  border-radius: 999px;
  cursor: pointer;
}
.today-pill-btn.is-active {
  background: var(--k-inverse-bg);
  color: var(--k-inverse-text);
  border-color: var(--k-inverse-bg);
}
.today-cand-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 260px;
  overflow-y: auto;
}
.today-cand-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid var(--k-border-subtle);
  border-radius: 8px;
  background: var(--k-surface);
  cursor: pointer;
}
.today-cand-row:hover {
  border-color: var(--k-muted);
}
.today-cand-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}
.today-cand-title {
  font-size: 12.5px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.today-cand-right {
  display: flex;
  align-items: center;
  gap: 5px;
  flex: none;
}
.today-pull-btn {
  height: 23px !important;
  padding: 0 7px !important;
  font-size: 11px !important;
}
.today-finish-bar {
  display: flex;
  justify-content: center;
  padding-top: 6px;
}
.today-finish-btn {
  padding: 0 18px;
  height: 34px;
  border-radius: 999px;
}
.finish-summary-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.finish-stat-box {
  padding: 10px 8px;
  border-radius: 9px;
  border: 1px solid var(--k-border-subtle);
  background: var(--k-sidebar);
  text-align: center;
}
.finish-stat-num {
  font-size: 18px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--k-text);
}
.finish-stat-label {
  font-size: 11px;
  color: var(--k-muted);
  margin-top: 2px;
}

/* ---------- Phase 1: Quick Parse, Recurrence, Break Pill & Cmd+K Palette ---------- */
.today-parse-preview {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  padding-left: 22px;
  font-size: 11px;
}
.today-wrap.is-compact .today-parse-preview {
  padding-left: 0;
}
.rec-chip {
  color: #6366f1 !important;
  border-color: color-mix(in srgb, #6366f1 34%, var(--k-border)) !important;
  background: color-mix(in srgb, #6366f1 8%, var(--k-surface)) !important;
}
.today-focus-pill.is-break {
  border-color: color-mix(in srgb, var(--k-ok) 42%, var(--k-border));
  background: color-mix(in srgb, var(--k-ok) 10%, var(--k-surface));
}
.today-pulse.is-break {
  background: var(--k-ok);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--k-ok) 22%, transparent);
}
.today-focus-pill-clock.is-break {
  color: var(--k-ok);
}
.today-focus-pill-stop.is-break {
  background: var(--k-ok);
}
.today-break-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--k-ok) 45%, var(--k-border));
  background: color-mix(in srgb, var(--k-ok) 12%, var(--k-surface));
  color: var(--k-ok);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.today-break-chip:hover {
  background: color-mix(in srgb, var(--k-ok) 20%, var(--k-surface));
}

.kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 5px;
  border: 1px solid var(--k-border);
  background: var(--k-surface-2);
  color: var(--k-muted);
  font-family: var(--k-mono);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
  flex: none;
}
.cmd-trigger-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid var(--k-border);
  background: var(--k-sidebar);
  color: var(--k-muted);
  font-size: 12px;
  cursor: pointer;
  transition: border-color 120ms ease, color 120ms ease;
}
.cmd-trigger-btn:hover {
  border-color: var(--k-muted);
  color: var(--k-text);
}

.cmd-modal {
  width: min(580px, calc(100vw - 24px));
  max-height: min(520px, 76vh);
  display: flex;
  flex-direction: column;
  border-radius: 13px;
  border: 1px solid var(--k-border);
  background: var(--k-surface);
  box-shadow: 0 22px 60px rgba(0, 0, 0, 0.28);
  overflow: hidden;
}
.cmd-input-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--k-border-subtle);
  color: var(--k-muted);
}
.cmd-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  outline: none;
  font-size: 13.5px;
  color: var(--k-text);
}
.cmd-input::placeholder { color: var(--k-subtle); }
.cmd-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cmd-group {
  padding: 6px 8px 3px;
  font-size: 10.5px;
  font-weight: 650;
  color: var(--k-subtle);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.cmd-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--k-text);
  text-align: left;
  cursor: pointer;
}
.cmd-item.is-active {
  background: var(--k-surface-2);
}
.cmd-item-ico {
  min-width: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--k-text-2);
  flex: none;
}
.cmd-item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.cmd-item-title {
  font-size: 12.5px;
  font-weight: 550;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cmd-item-sub {
  font-size: 11px;
  color: var(--k-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cmd-badge {
  font-size: 11px;
  color: var(--k-muted);
  font-variant-numeric: tabular-nums;
}
.cmd-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: 12.5px;
  color: var(--k-muted);
}
.cmd-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 8px 13px;
  border-top: 1px solid var(--k-border-subtle);
  background: var(--k-sidebar);
  font-size: 11px;
  color: var(--k-muted);
}
.cmd-foot code {
  font-family: var(--k-mono);
  font-size: 10.5px;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--k-surface-2);
  color: var(--k-text-2);
}
.shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 5px 6px;
  border-bottom: 1px dashed var(--k-border-subtle);
}
.shortcut-row:last-child { border-bottom: 0; }

/* ---------- Phase 2: Weekly 7-Day Capacity Strip & Review Analytics ---------- */
.week-load-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--k-border);
  border-radius: 11px;
  background: var(--k-surface);
}
.today-wrap.is-compact .week-load-card {
  padding: 8px 9px;
  gap: 6px;
}
.week-load-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--k-muted);
}
.week-load-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 600;
  color: var(--k-text-2);
}
.week-load-cap {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.week-load-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
}
.today-wrap.is-compact .week-load-grid {
  gap: 4px;
}
.week-day-cell {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 7px 6px;
  border: 1px solid var(--k-border-subtle);
  border-radius: 8px;
  background: var(--k-sidebar);
  cursor: pointer;
  text-align: left;
  min-width: 0;
  transition: border-color 120ms ease, background 120ms ease, transform 120ms ease;
}
.today-wrap.is-compact .week-day-cell {
  padding: 5px 4px;
  gap: 4px;
  text-align: center;
}
.week-day-cell:hover {
  border-color: var(--k-muted);
  background: var(--k-surface-hover);
}
.week-day-cell.is-today {
  border-color: color-mix(in srgb, var(--k-info) 46%, var(--k-border));
  background: color-mix(in srgb, var(--k-info) 7%, var(--k-surface));
}
.week-day-cell.is-selected {
  border-color: var(--k-text);
  background: var(--k-surface);
  box-shadow: 0 0 0 1px var(--k-text);
}
.week-day-cell.is-drop-target {
  border-color: var(--k-info);
  background: color-mix(in srgb, var(--k-info) 14%, var(--k-surface));
  transform: translateY(-1px);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--k-info) 24%, transparent);
}
.week-day-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 3px;
}
.today-wrap.is-compact .week-day-top {
  justify-content: center;
}
.week-day-name {
  font-size: 11.5px;
  font-weight: 650;
  color: var(--k-text);
  white-space: nowrap;
}
.today-wrap.is-compact .week-day-name {
  font-size: 10.5px;
}
.week-day-date {
  font-size: 10px;
  color: var(--k-subtle);
  font-variant-numeric: tabular-nums;
}
.week-day-bar-track {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: var(--k-surface-2);
  overflow: hidden;
}
.week-day-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--k-info);
  transition: width 200ms ease;
}
.week-day-bar-fill.is-busy { background: var(--k-warn); }
.week-day-bar-fill.is-overload { background: var(--k-danger); }
.week-day-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--k-muted);
  font-variant-numeric: tabular-nums;
}
.today-wrap.is-compact .week-day-meta {
  justify-content: center;
  font-size: 10px;
}
.week-day-preview {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px dashed var(--k-border-subtle);
}
.week-day-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: var(--k-text-2);
}

.review-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 20px 28px;
}
.review-wrap.is-compact {
  padding: 10px 10px 18px;
}
.review-inner {
  max-width: 920px;
  width: 100%;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.review-wrap.is-compact .review-inner {
  gap: 10px;
}
.review-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--k-border);
  border-radius: 12px;
  background: var(--k-surface);
  box-shadow: var(--k-card-shadow);
}
.review-wrap.is-compact .review-head {
  padding: 10px 11px;
}
.review-head-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.review-head-right {
  display: flex;
  align-items: center;
  gap: 6px;
}
.review-icon-badge {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--k-info) 14%, var(--k-surface-2));
  color: var(--k-info);
  display: grid;
  place-items: center;
  flex: none;
}
.review-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.review-wrap.is-compact .review-kpi-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.review-kpi-card {
  padding: 12px 14px;
  border: 1px solid var(--k-border);
  border-radius: 11px;
  background: var(--k-surface);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.review-kpi-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--k-muted);
}
.review-kpi-val {
  font-size: 22px;
  font-weight: 750;
  letter-spacing: -0.02em;
  color: var(--k-text);
  font-variant-numeric: tabular-nums;
}
.review-kpi-sub {
  font-size: 11px;
  color: var(--k-muted);
}
.review-charts-grid {
  display: grid;
  grid-template-columns: 1.25fr 1fr;
  gap: 12px;
}
.review-wrap.is-compact .review-charts-grid {
  grid-template-columns: 1fr;
  gap: 10px;
}
.review-panel {
  padding: 13px 15px;
  border: 1px solid var(--k-border);
  border-radius: 11px;
  background: var(--k-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.review-wrap.is-compact .review-panel {
  padding: 10px 11px;
}
.review-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.review-panel-title {
  font-size: 13px;
  font-weight: 650;
  color: var(--k-text);
}
.review-panel-hint {
  font-size: 11px;
  color: var(--k-muted);
}
.review-svg-chart {
  width: 100%;
  height: auto;
  display: block;
}
.review-chart-legend {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 11px;
  color: var(--k-muted);
}
.review-chart-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.review-chart-legend i {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 2px;
}
.review-proj-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.review-proj-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.review-proj-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.review-proj-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 550;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.review-proj-metrics {
  font-size: 11px;
  color: var(--k-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.review-proj-metrics strong {
  color: var(--k-text);
}
.review-proj-bar-track {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: var(--k-surface-2);
  overflow: hidden;
}
.review-proj-bar-fill {
  height: 100%;
  border-radius: 999px;
  opacity: 0.85;
}
.review-chk {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  color: var(--k-text-2);
  cursor: pointer;
  user-select: none;
}
.review-md-area {
  width: 100%;
  min-height: 230px;
  padding: 11px 12px;
  border: 1px solid var(--k-border-subtle);
  border-radius: 8px;
  background: var(--k-sidebar);
  color: var(--k-text);
  font-family: var(--k-mono);
  font-size: 11.5px;
  line-height: 1.55;
  resize: vertical;
  outline: none;
}
.review-md-area:focus {
  border-color: var(--k-muted);
}
.review-empty {
  padding: 20px 10px;
  text-align: center;
  font-size: 12px;
  color: var(--k-muted);
}

/* ==================== v1.6.0: Markdown Dossier, Links & TODO Sync ==================== */
.drawer-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.md-preview-box {
  min-height: 82px;
  max-height: 260px;
  overflow-y: auto;
  padding: 10px 12px;
  border: 1px solid var(--k-border-subtle);
  border-radius: 8px;
  background: var(--k-sidebar);
  cursor: text;
}
.md-preview-box:hover {
  border-color: var(--k-border);
}
.md-empty {
  font-size: 12px;
  color: var(--k-subtle);
}
.md-preview {
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--k-text);
  word-break: break-word;
}
.md-preview .md-h {
  margin: 8px 0 4px;
  font-weight: 650;
  color: var(--k-text);
  line-height: 1.35;
}
.md-preview .md-h:first-child { margin-top: 0; }
.md-preview .md-h1 { font-size: 14.5px; }
.md-preview .md-h2 { font-size: 13.5px; }
.md-preview .md-h3, .md-preview .md-h4 { font-size: 12.5px; }
.md-preview .md-p { margin: 0 0 6px; }
.md-preview .md-p:last-child { margin-bottom: 0; }
.md-preview .md-ul, .md-preview .md-ol {
  margin: 0 0 6px;
  padding-left: 18px;
}
.md-preview .md-ul:last-child, .md-preview .md-ol:last-child { margin-bottom: 0; }
.md-preview li { margin: 2px 0; }
.md-preview .md-chk {
  list-style: none;
  margin-left: -18px;
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.md-preview .md-chk.is-done {
  color: var(--k-muted);
  text-decoration: line-through;
}
.md-preview .md-chk-box {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  margin-top: 2px;
  border-radius: 4px;
  border: 1px solid var(--k-border);
  background: var(--k-surface);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  color: var(--k-ok);
  text-decoration: none;
}
.md-preview .md-chk.is-done .md-chk-box {
  border-color: color-mix(in srgb, var(--k-ok) 50%, var(--k-border));
  background: color-mix(in srgb, var(--k-ok) 12%, var(--k-surface));
}
.md-preview code {
  font-family: var(--k-mono);
  font-size: 11.5px;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--k-surface-2);
  color: var(--k-text);
}
.md-preview .md-pre {
  margin: 6px 0;
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px solid var(--k-border-subtle);
  background: var(--k-surface);
  overflow-x: auto;
}
.md-preview .md-pre code {
  display: block;
  padding: 0;
  background: transparent;
  font-size: 11.5px;
  line-height: 1.5;
}
.md-preview .md-lang {
  display: block;
  margin-bottom: 4px;
  font-size: 9.5px;
  font-family: var(--k-mono);
  color: var(--k-subtle);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.md-preview .md-quote {
  margin: 6px 0;
  padding: 4px 10px;
  border-left: 3px solid var(--k-border);
  color: var(--k-muted);
  background: color-mix(in srgb, var(--k-surface-2) 45%, transparent);
  border-radius: 0 6px 6px 0;
}
.md-preview .md-hr {
  border: 0;
  border-top: 1px solid var(--k-border-subtle);
  margin: 8px 0;
}
.md-preview a {
  color: var(--k-info);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.ext-link-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.ext-link-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 7px;
  border: 1px solid var(--k-border-subtle);
  background: var(--k-sidebar);
  font-size: 12px;
}
.ext-link-kind {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--k-surface-2);
  color: var(--k-text-2);
  flex-shrink: 0;
}
.ext-link-kind.is-pr {
  background: color-mix(in srgb, #7c3aed 14%, var(--k-surface));
  color: #7c3aed;
}
.ext-link-kind.is-issue {
  background: color-mix(in srgb, var(--k-ok) 14%, var(--k-surface));
  color: var(--k-ok);
}
.ext-link-kind.is-doc {
  background: color-mix(in srgb, var(--k-info) 14%, var(--k-surface));
  color: var(--k-info);
}
.ext-link-kind.is-commit {
  background: color-mix(in srgb, var(--k-warn) 14%, var(--k-surface));
  color: var(--k-warn);
}
.ext-link-btn {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  padding: 0;
  cursor: pointer;
  color: var(--k-text);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  text-align: left;
}
.ext-link-btn span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ext-link-btn:hover {
  color: var(--k-info);
}
.ext-link-add {
  display: flex;
  gap: 5px;
  align-items: center;
}

.todo-sync-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px dashed var(--k-border);
  background: color-mix(in srgb, var(--k-sidebar) 85%, var(--k-surface));
}
.todo-sync-info {
  min-width: 0;
  flex: 1;
}
.todo-sync-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--k-text);
}
.todo-sync-sub {
  font-size: 11px;
  color: var(--k-muted);
  margin-top: 2px;
  line-height: 1.4;
}
.todo-sync-sub code {
  font-family: var(--k-mono);
  font-size: 10.5px;
  padding: 0 3px;
  border-radius: 3px;
  background: var(--k-surface-2);
}

/* ==================== v1.6.0: Morning Brief Modal ==================== */
.morning-modal {
  width: min(620px, 96vw);
}
.morning-hero-ico {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, #f59e0b 14%, var(--k-surface));
  color: #d97706;
  border: 1px solid color-mix(in srgb, #f59e0b 32%, var(--k-border));
}
.morning-kpi-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.morning-kpi {
  padding: 9px 10px;
  border-radius: 8px;
  border: 1px solid var(--k-border-subtle);
  background: var(--k-sidebar);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.morning-kpi.is-danger {
  border-color: color-mix(in srgb, var(--k-danger) 35%, var(--k-border));
  background: color-mix(in srgb, var(--k-danger) 6%, var(--k-surface));
}
.morning-kpi.is-warn {
  border-color: color-mix(in srgb, var(--k-warn) 35%, var(--k-border));
  background: color-mix(in srgb, var(--k-warn) 6%, var(--k-surface));
}
.morning-kpi-num {
  font-size: 18px;
  font-weight: 700;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
  color: var(--k-text);
}
.morning-kpi.is-danger .morning-kpi-num { color: var(--k-danger); }
.morning-kpi.is-warn .morning-kpi-num { color: var(--k-warn); }
.morning-kpi-lbl {
  font-size: 11px;
  color: var(--k-muted);
}
.morning-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.morning-item {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 9px 11px;
  border-radius: 9px;
  border: 1px solid var(--k-border-subtle);
  background: var(--k-surface);
  transition: border-color .12s ease, background .12s ease;
}
.morning-item.is-checked {
  border-color: color-mix(in srgb, var(--k-text) 30%, var(--k-border));
  background: color-mix(in srgb, var(--k-sidebar) 65%, var(--k-surface));
}
.morning-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding-top: 2px;
  cursor: pointer;
  flex-shrink: 0;
}
.morning-rank {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 18px;
  padding: 0 5px;
  border-radius: 5px;
  background: var(--k-accent);
  color: var(--k-accent-fg);
  font-size: 10.5px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
.morning-item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.morning-item-top {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.morning-item-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--k-text);
  line-height: 1.35;
}
.morning-reasons {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.morning-reason-tag {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--k-surface-2);
  color: var(--k-text-2);
}
.morning-reason-tag.is-in-today {
  background: color-mix(in srgb, var(--k-ok) 13%, var(--k-surface));
  color: var(--k-ok);
}
.morning-repo-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.morning-repo-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 9px;
  border-radius: 7px;
  border: 1px solid var(--k-border-subtle);
  background: var(--k-sidebar);
  font-size: 11.5px;
}
.morning-repo-commit {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--k-muted);
}
.today-morning-btn {
  margin-left: auto;
  height: 24px;
  padding: 0 9px;
  font-size: 11.5px;
  border-color: color-mix(in srgb, #f59e0b 40%, var(--k-border));
  background: color-mix(in srgb, #f59e0b 10%, var(--k-surface));
  color: var(--k-text);
}
.today-morning-btn:hover {
  background: color-mix(in srgb, #f59e0b 18%, var(--k-surface));
}

/* ==================== v1.6.0: Quick Filters, Archive & Backups ==================== */
.quick-filter-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 16px;
  border-bottom: 1px solid var(--k-border-subtle);
  background: color-mix(in srgb, var(--k-sidebar) 55%, var(--k-surface));
  flex-wrap: wrap;
}
.qf-label {
  font-size: 11px;
  color: var(--k-subtle);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: 2px;
}
.qf-pill {
  height: 23px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid var(--k-border-subtle);
  background: var(--k-surface);
  color: var(--k-text-2);
  font-size: 11.5px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background .12s ease, border-color .12s ease, color .12s ease;
}
.qf-pill:hover {
  background: var(--k-hover);
  color: var(--k-text);
}
.qf-pill.is-active {
  background: var(--k-accent);
  color: var(--k-accent-fg);
  border-color: var(--k-accent);
}

.sb-archive-toggle {
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--k-subtle);
  font-size: 11px;
  font-weight: 550;
  padding: 8px 8px 4px;
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  text-align: left;
}
.sb-archive-toggle:hover {
  color: var(--k-text-2);
}
.sb-item.is-archived {
  opacity: 0.72;
}
.sb-item.is-archived.is-active {
  opacity: 1;
}

.backup-cfg-card {
  padding: 11px 12px;
  border-radius: 9px;
  border: 1px solid var(--k-border-subtle);
  background: var(--k-sidebar);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.backup-cfg-card code {
  font-family: var(--k-mono);
  font-size: 10.5px;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--k-surface-2);
}
.backup-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 230px;
  overflow-y: auto;
}
.backup-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--k-border-subtle);
  background: var(--k-surface);
}
.backup-row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.backup-row-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.backup-filename {
  font-family: var(--k-mono);
  font-size: 11.5px;
  font-weight: 550;
  color: var(--k-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.backup-row-meta {
  font-size: 11px;
  color: var(--k-muted);
  display: flex;
  align-items: center;
  gap: 5px;
}
.backup-kind-tag {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--k-surface-2);
  color: var(--k-text-2);
  flex-shrink: 0;
}
.backup-kind-tag.is-auto {
  background: color-mix(in srgb, var(--k-info) 14%, var(--k-surface));
  color: var(--k-info);
}
.backup-kind-tag.is-manual {
  background: color-mix(in srgb, var(--k-ok) 14%, var(--k-surface));
  color: var(--k-ok);
}
.backup-kind-tag.is-pre-restore {
  background: color-mix(in srgb, var(--k-warn) 16%, var(--k-surface));
  color: var(--k-warn);
}
.backup-kind-tag.is-sync {
  background: color-mix(in srgb, #7c3aed 14%, var(--k-surface));
  color: #7c3aed;
}
`;
