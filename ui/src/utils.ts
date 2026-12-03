import {
  applyDocumentTheme,
  applyHostStyleVariables,
  type App,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { Project, Task } from "./types.js";
import { PRIORITY_META, STATUS_META } from "./types.js";

export function escapeHtml(v: unknown): string {
  return String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function toIsoDate(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(iso: string, delta: number): string {
  const dt = parseIsoDate(iso);
  dt.setDate(dt.getDate() + delta);
  return toIsoDate(dt);
}

export function diffDays(aIso: string, bIso: string): number {
  const a = parseIsoDate(aIso);
  const b = parseIsoDate(bIso);
  return Math.round((a.getTime() - b.getTime()) / 86_400_000);
}

export function isWeekend(iso: string): boolean {
  const dow = parseIsoDate(iso).getDay();
  return dow === 0 || dow === 6;
}

export function formatShortDate(iso: string | null): string {
  if (!iso) return "";
  const dt = parseIsoDate(iso);
  return `${dt.getMonth() + 1}月${dt.getDate()}日`;
}

export function formatDateRange(start: string | null, due: string | null): string {
  const s = start || due;
  const e = due || start;
  if (!s || !e) return "未排期";
  if (s === e) return formatShortDate(s);
  return `${formatShortDate(s)} - ${formatShortDate(e)}`;
}

export function formatMonthShort(iso: string): string {
  const dt = parseIsoDate(iso);
  return `${dt.getMonth() + 1}月`;
}

export function formatRelativeDue(dueIso: string | null, todayIso: string): { text: string; overdue: boolean } | null {
  if (!dueIso) return null;
  const delta = diffDays(dueIso, todayIso);
  if (delta < 0) return { text: `逾期 ${Math.abs(delta)}天`, overdue: true };
  if (delta === 0) return { text: "今天", overdue: false };
  if (delta === 1) return { text: "明天", overdue: false };
  if (delta <= 7) return { text: `${delta}天后`, overdue: false };
  return { text: formatShortDate(dueIso), overdue: false };
}

export function initials(name: string): string {
  const s = (name || "").trim();
  if (!s) return "?";
  const parts = s.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return s.slice(0, 2).toUpperCase();
}

export function applyThemeFromContext(ctx: McpUiHostContext | undefined): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

export function extractStructuredPayload<T = Record<string, unknown>>(res: unknown): T | null {
  const obj = res as { structuredContent?: unknown; content?: Array<{ type?: string; text?: string }> } | null;
  if (!obj) return null;
  if (obj.structuredContent && typeof obj.structuredContent === "object") {
    return obj.structuredContent as T;
  }
  const block = Array.isArray(obj.content)
    ? obj.content.find((item) => item?.type === "text" && typeof item.text === "string")
    : null;
  if (!block?.text) return null;
  const idx = block.text.indexOf("{");
  if (idx === -1) return null;
  try {
    return JSON.parse(block.text.slice(idx)) as T;
  } catch {
    return null;
  }
}

let toastTimer: number | null = null;
export function showToast(message: string): void {
  let el = document.getElementById("kaneo-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "kaneo-toast";
    el.className = "toast";
    document.body.append(el);
  }
  el.textContent = message;
  el.style.display = "block";
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    if (el) el.style.display = "none";
  }, 2200);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export function downloadTextFile(filename: string, content: string, mime = "text/plain;charset=utf-8"): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildAgentPrompt(task: Task, project: Project | null): string {
  const lines: string[] = [
    `请帮我处理项目管理看板中的任务 **${task.task_key}: ${task.title}**`,
    `- 所属项目：${project ? `${project.name} (${project.key})` : task.project_id}`,
  ];
  if (project?.workspace_path) {
    lines.push(`- 关联工作区：\`${project.workspace_path}\``);
  }
  lines.push(`- 当前状态：${STATUS_META[task.status].label} | 优先级：${PRIORITY_META[task.priority].label}`);
  if (task.start_date || task.due_date) {
    lines.push(`- 排期：${task.start_date || "?"} → ${task.due_date || "?"}`);
  }
  if (task.labels.length) {
    lines.push(`- 标签：${task.labels.map((l) => l.name).join(", ")}`);
  }
  if (task.description) {
    lines.push("", "### 任务描述", task.description);
  }
  if (task.subtasks.length) {
    lines.push("", "### 子任务清单");
    for (const s of task.subtasks) {
      lines.push(`- [${s.done ? "x" : " "}] ${s.title}`);
    }
  }
  if (task.linked_files.length) {
    lines.push("", "### 关联文件");
    for (const f of task.linked_files) {
      lines.push(`- \`${f}\``);
    }
  }
  lines.push(
    "",
    `完成后请使用 \`board_update_task(task_id="${task.task_key}", status="in_review")\`（或 \`done\`）同步更新任务进度。`
  );
  return lines.join("\n");
}

export function buildSwarmDispatchPrompt(
  tasks: Task[],
  projectsById: Map<string, Project>,
  mode: "parallel" | "parallel_review" = "parallel_review",
  includeSlashCommand = true
): string {
  const uniqueProjects = new Map<string, Project>();
  for (const t of tasks) {
    const p = projectsById.get(t.project_id);
    if (p) uniqueProjects.set(p.id, p);
  }
  const projSummary = [...uniqueProjects.values()]
    .map((p) => `${p.name} (${p.key}${p.workspace_path ? `, 工作区: \`${p.workspace_path}\`` : ""})`)
    .join("；");

  const header = includeSlashCommand
    ? `/swarm 请组建多智能体团队并行推进以下 ${tasks.length} 项项目管理看板任务：`
    : `请使用 Swarm 多智能体团队并行推进以下 ${tasks.length} 项项目管理看板任务：`;

  const lines: string[] = [header];
  if (projSummary) lines.push(`- 关联项目：${projSummary}`);
  lines.push(
    mode === "parallel_review"
      ? `- 团队编排建议：按模块/任务拆分为多个并行 Worker（写代码成员使用 \`workspace: "share"\` 隔离），并安排 1 名独立审校/验收 Worker 复核。`
      : `- 团队编排建议：按任务独立分片给并行 Worker 同步推进，写代码成员使用 \`workspace: "share"\` 避免文件冲突。`
  );
  lines.push("", "### 待执行任务清单");

  const keyById = new Map(tasks.map((t) => [t.id, t.task_key]));
  for (const t of tasks) {
    const dateInfo = t.start_date || t.due_date ? ` | 排期 ${t.start_date || "?"} → ${t.due_date || "?"}` : "";
    lines.push(
      `- **${t.task_key}** [${PRIORITY_META[t.priority].label}优先级 / ${STATUS_META[t.status].label}] ${t.title}${dateInfo}`
    );
    if (t.description) {
      lines.push(`  - 说明：${t.description.replace(/\s+/g, " ").slice(0, 220)}`);
    }
    if (t.blocked_by.length) {
      const deps = t.blocked_by.map((id) => keyById.get(id) || id).join(", ");
      lines.push(`  - 前置依赖：需等待 ${deps} 完成`);
    }
    if (t.subtasks.length) {
      const todoSubs = t.subtasks.filter((s) => !s.done).map((s) => s.title);
      if (todoSubs.length) lines.push(`  - 待完成子任务：${todoSubs.join("；")}`);
    }
    if (t.linked_files.length) {
      lines.push(`  - 关联文件：${t.linked_files.map((f) => `\`${f}\``).join(", ")}`);
    }
  }

  lines.push(
    "",
    "### 与 Kaneo 甘特图看板的实时回写规范（请转告所有 Worker）",
    "1. Worker 开始执行某项任务时，立即调用 `board_update_task(task_id=\"<KEY>\", status=\"in_progress\", assignee=\"@<worker名>\")`；",
    "2. Worker 提交成果待验收时，调用 `board_update_task(task_id=\"<KEY>\", status=\"in_review\")`；",
    "3. Coordinator 合并并通过验收后，调用 `board_update_task(task_id=\"<KEY>\", status=\"done\")`，最后调用 `board_open_panel()` 刷新右侧甘特图面板。"
  );

  return lines.join("\n");
}

export async function openFileInAuxPane(app: App, filePath: string): Promise<boolean> {
  const clean = filePath.trim();
  if (!clean) return false;
  const uri = clean.startsWith("file://") ? clean : `file://${encodeURI(clean)}`;
  try {
    const res = await (app as any).request(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: { tabType: "fileView", uri },
      },
      { parse: (v: unknown) => v }
    );
    return !(res && typeof res === "object" && (res as { isError?: boolean }).isError);
  } catch {
    return false;
  }
}
