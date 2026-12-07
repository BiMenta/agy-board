import type { TaskPriority } from "./types.js";
import { addDays, formatShortDate, parseIsoDate } from "./utils.js";

export interface ParsedQuickInput {
  title: string;
  priority?: TaskPriority;
  estimate_minutes?: number;
  labels: string[];
  recurrence?: string;
  target_date?: string;
  chips: string[];
}

export const RECURRENCE_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "不重复" },
  { value: "daily", label: "每天" },
  { value: "weekdays", label: "工作日" },
  { value: "weekly", label: "每周" },
  { value: "monthly", label: "每月" },
  { value: "after:3d", label: "完成后3天" },
  { value: "after:7d", label: "完成后7天" },
];

export function formatRecurrenceLabel(rec?: string): string {
  const s = (rec || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "daily") return "每天";
  if (s === "weekdays") return "工作日";
  if (s === "weekly") return "每周";
  if (s === "monthly") return "每月";
  const m = /^after:(\d{1,3})d$/.exec(s);
  if (m) return `完成后${m[1]}天`;
  return s;
}

const WEEKDAY_MAP: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
};

function nextWeekdayIso(todayIso: string, targetDow: number, forceNextWeek: boolean): string {
  const curDow = parseIsoDate(todayIso).getDay();
  let delta = (targetDow - curDow + 7) % 7;
  if (delta === 0) delta = 7;
  if (forceNextWeek && delta < 7) delta += 7;
  return addDays(todayIso, delta);
}

/**
 * Parse lightweight inline quick-capture tokens from a single input string.
 * Examples:
 *   "核对论文表格 !高 45m #文档 @每周"
 *   "准备组会汇报 !紧急 1.5h #科研 @周五"
 *   "整理报销单 15m #日常 @明天"
 */
export function parseQuickInput(raw: string, todayIso: string): ParsedQuickInput {
  let priority: TaskPriority | undefined;
  let estimate_minutes: number | undefined;
  let recurrence: string | undefined;
  let target_date: string | undefined;
  const labels: string[] = [];
  const labelSeen = new Set<string>();
  const chips: string[] = [];

  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  const kept: string[] = [];

  for (const tok of tokens) {
    // 1. Priority tokens: !紧急 !急 !!! !高 !! !中 !低
    if (tok === "!!!" || tok === "!紧急" || tok === "!急" || tok.toLowerCase() === "!urgent" || tok.toLowerCase() === "!p0") {
      priority = "urgent";
      continue;
    }
    if (tok === "!!" || tok === "!高" || tok === "!高优" || tok.toLowerCase() === "!high" || tok.toLowerCase() === "!p1") {
      priority = "high";
      continue;
    }
    if (tok === "!中" || tok === "!中优" || tok.toLowerCase() === "!medium" || tok.toLowerCase() === "!p2") {
      priority = "medium";
      continue;
    }
    if (tok === "!低" || tok === "!低优" || tok.toLowerCase() === "!low" || tok.toLowerCase() === "!p3") {
      priority = "low";
      continue;
    }

    // 2. Estimate tokens: 15m, 45m, 1h, 1.5h, 30分钟, 2小时
    const minMatch = /^(\d{1,3})(?:m|min|分钟)$/i.exec(tok);
    if (minMatch) {
      const m = parseInt(minMatch[1], 10);
      if (m > 0 && m <= 1440) {
        estimate_minutes = m;
        continue;
      }
    }
    const hrMatch = /^(\d+(?:\.\d)?)(?:h|hr|小时)$/i.exec(tok);
    if (hrMatch) {
      const m = Math.round(parseFloat(hrMatch[1]) * 60);
      if (m > 0 && m <= 1440) {
        estimate_minutes = m;
        continue;
      }
    }

    // 3. Labels: #前端 #文档 #生活
    const lblMatch = /^#([^\s#]{1,24})$/.exec(tok);
    if (lblMatch) {
      const name = lblMatch[1].trim();
      if (name && !labelSeen.has(name.toLowerCase())) {
        labelSeen.add(name.toLowerCase());
        labels.push(name);
      }
      continue;
    }

    // 4. Recurrence & Date tokens starting with @
    if (tok.startsWith("@") && tok.length > 1) {
      const body = tok.slice(1).trim();
      const lower = body.toLowerCase();

      if (body === "每天" || body === "每日" || lower === "daily") {
        recurrence = "daily";
        continue;
      }
      if (body === "工作日" || lower === "weekdays") {
        recurrence = "weekdays";
        continue;
      }
      if (body === "每周" || lower === "weekly") {
        recurrence = "weekly";
        continue;
      }
      if (body === "每月" || lower === "monthly") {
        recurrence = "monthly";
        continue;
      }
      const afterCn = /^每(\d{1,3})天$/.exec(body) || /^after:(\d{1,3})d$/i.exec(body);
      if (afterCn) {
        const n = parseInt(afterCn[1], 10);
        if (n >= 1 && n <= 365) {
          recurrence = `after:${n}d`;
          continue;
        }
      }

      if (body === "今天" || lower === "today") {
        target_date = todayIso;
        continue;
      }
      if (body === "明天" || lower === "tomorrow" || lower === "tmr") {
        target_date = addDays(todayIso, 1);
        continue;
      }
      if (body === "后天") {
        target_date = addDays(todayIso, 2);
        continue;
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(body)) {
        target_date = body;
        continue;
      }
      const wkMatch = /^(下)?周([一二三四五六日天])$/.exec(body);
      if (wkMatch && WEEKDAY_MAP[wkMatch[2]] !== undefined) {
        target_date = nextWeekdayIso(todayIso, WEEKDAY_MAP[wkMatch[2]], Boolean(wkMatch[1]));
        continue;
      }
    }

    kept.push(tok);
  }

  const prioNames: Record<TaskPriority, string> = {
    urgent: "紧急",
    high: "高优",
    medium: "中优",
    low: "低优",
    none: "无",
  };
  if (priority) chips.push(prioNames[priority]);
  if (estimate_minutes) {
    const h = Math.floor(estimate_minutes / 60);
    const m = estimate_minutes % 60;
    chips.push(h > 0 ? (m > 0 ? `${h}h${m}m` : `${h}h`) : `${m}m`);
  }
  if (target_date) {
    chips.push(target_date === todayIso ? "今天" : target_date === addDays(todayIso, 1) ? "明天" : formatShortDate(target_date));
  }
  if (recurrence) chips.push(`↻ ${formatRecurrenceLabel(recurrence)}`);
  for (const lbl of labels) chips.push(`#${lbl}`);

  return {
    title: kept.join(" ").trim(),
    priority,
    estimate_minutes,
    labels,
    recurrence,
    target_date,
    chips,
  };
}
