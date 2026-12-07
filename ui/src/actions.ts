import { formatRecurrenceLabel } from "./quickparse.js";
import { playSoftTick } from "./sound.js";
import type { Snapshot, Task, TaskPriority } from "./types.js";
import { INBOX_PROJECT_ID } from "./types.js";
import { addDays, formatShortDate, showToast } from "./utils.js";

export interface BoardActionContext {
  getSnapshot: () => Snapshot | null;
  callTool: <T = Snapshot>(name: string, args?: Record<string, unknown>) => Promise<T | null>;
  applySnapshot: (next: Snapshot | null, preserveWindow?: boolean) => void;
}

export interface QuickCreatePayload {
  title: string;
  project_id?: string;
  priority: TaskPriority;
  estimate_minutes: number;
  labels?: string[];
  recurrence?: string;
  target_date?: string;
}

export function createBoardActions(ctx: BoardActionContext) {
  const saveTask = async (args: Record<string, unknown>) => {
    const snap = ctx.getSnapshot();
    const next = await ctx.callTool<Snapshot>("board_app_save_task", {
      return_project_id: snap?.active_project_id,
      ...args,
    });
    if (next) ctx.applySnapshot(next, true);
    return next;
  };

  return {
    quickCreate: async (payload: QuickCreatePayload) => {
      const snap = ctx.getSnapshot();
      if (!snap) return;
      const targetDate = payload.target_date || snap.today;
      const targetPid = payload.project_id || INBOX_PROJECT_ID;
      const next = await saveTask({
        project_id: targetPid,
        title: payload.title,
        status: "todo",
        priority: payload.priority,
        start_date: targetDate,
        due_date: targetDate,
        planned_today: targetDate,
        estimate_minutes: payload.estimate_minutes,
        ...(payload.labels?.length ? { labels: payload.labels } : {}),
        ...(payload.recurrence ? { recurrence: payload.recurrence } : {}),
      });
      if (next) {
        const recNote = payload.recurrence ? ` · ↻${formatRecurrenceLabel(payload.recurrence)}` : "";
        const dayNote = targetDate === snap.today ? "今日待办" : formatShortDate(targetDate);
        showToast(`已添加到${dayNote}${recNote}`);
      }
    },

    toggleDone: async (task: Task, done: boolean) => {
      const next = await saveTask({
        task_id: task.id,
        status: done ? "done" : "todo",
      });
      if (next) {
        if (done && next.spawned_task) {
          showToast(
            `已完成 ${task.task_key}，已自动生成下次周期任务 ${next.spawned_task.task_key} (${formatShortDate(next.spawned_task.due_date)})`
          );
        } else {
          showToast(done ? `已完成 ${task.task_key}` : `已重新打开 ${task.task_key}`);
        }
      }
    },

    startTimer: async (task: Task, mode: "pomodoro" | "stopwatch", pomodoroMinutes: number) => {
      const snap = ctx.getSnapshot();
      const next = await ctx.callTool<Snapshot>("board_app_timer", {
        action: "start",
        task_id: task.id,
        mode,
        pomodoro_minutes: pomodoroMinutes,
        return_project_id: snap?.active_project_id,
      });
      if (next) {
        ctx.applySnapshot(next, true);
        showToast(`开始专注 ${task.task_key}`);
      }
    },

    startBreak: async (breakMinutes = 5) => {
      const snap = ctx.getSnapshot();
      const next = await ctx.callTool<Snapshot>("board_app_timer", {
        action: "start",
        mode: "break",
        pomodoro_minutes: breakMinutes,
        return_project_id: snap?.active_project_id,
      });
      if (next) {
        ctx.applySnapshot(next, true);
        showToast(`开始 ${breakMinutes} 分钟休息，放松一下`);
      }
    },

    stopTimer: async () => {
      const snap = ctx.getSnapshot();
      const wasBreak = snap?.preferences?.active_timer?.mode === "break";
      const next = await ctx.callTool<Snapshot>("board_app_timer", {
        action: "stop",
        return_project_id: snap?.active_project_id,
      });
      if (next) {
        ctx.applySnapshot(next, true);
        showToast(wasBreak ? "已结束休息" : "已暂停并记录专注时长");
      }
    },

    toggleSound: async (enabled: boolean) => {
      const snap = ctx.getSnapshot();
      await ctx.callTool("board_app_set_prefs", { patch: { timer_sound: enabled } }).catch(() => {});
      if (snap) {
        snap.preferences = { ...snap.preferences, timer_sound: enabled };
        ctx.applySnapshot(snap, true);
      }
      if (enabled) playSoftTick();
      showToast(enabled ? "已开启番茄钟提示音" : "已静音番茄钟提示音");
    },

    pullIntoToday: async (task: Task) => {
      const snap = ctx.getSnapshot();
      if (!snap) return;
      const patch: Record<string, unknown> = {
        task_id: task.id,
        planned_today: snap.today,
      };
      if (task.status === "backlog") patch.status = "todo";
      if (task.due_date && task.due_date < snap.today) {
        patch.due_date = snap.today;
        if (task.start_date && task.start_date > snap.today) patch.start_date = snap.today;
      }
      const next = await saveTask(patch);
      if (next) showToast(`已将 ${task.task_key} 加入今日`);
    },

    deferTomorrow: async (task: Task) => {
      const snap = ctx.getSnapshot();
      if (!snap) return;
      const tomorrow = addDays(snap.today, 1);
      const patch: Record<string, unknown> = {
        task_id: task.id,
        planned_today: tomorrow,
      };
      if (task.due_date && task.due_date <= snap.today) patch.due_date = tomorrow;
      if (task.status === "in_progress") patch.status = "todo";
      const next = await saveTask(patch);
      if (next) showToast(`已将 ${task.task_key} 推迟到明天`);
    },

    rescheduleToDate: async (task: Task, targetDate: string) => {
      const snap = ctx.getSnapshot();
      if (!snap || !targetDate) return;
      const patch: Record<string, unknown> = {
        task_id: task.id,
        planned_today: targetDate,
      };
      if (task.status === "backlog") patch.status = "todo";
      if (targetDate > snap.today) {
        if (task.status === "in_progress") patch.status = "todo";
        if (!task.due_date || task.due_date <= snap.today) {
          patch.due_date = targetDate;
          if (!task.start_date || task.start_date <= snap.today) {
            patch.start_date = targetDate;
          }
        }
      } else if (targetDate === snap.today) {
        if (task.due_date && task.due_date < snap.today) {
          patch.due_date = snap.today;
          if (task.start_date && task.start_date > snap.today) patch.start_date = snap.today;
        }
      }
      const next = await saveTask(patch);
      if (next) {
        const dayLbl = targetDate === snap.today ? "今天" : formatShortDate(targetDate);
        showToast(`已将 ${task.task_key} 调整到 ${dayLbl}`);
      }
    },

    postponeOverdue: async () => {
      const snap = ctx.getSnapshot();
      const next = await ctx.callTool<Snapshot>("board_app_postpone_overdue", {
        project_id: snap?.active_project_id,
        return_project_id: snap?.active_project_id,
      });
      if (next) {
        ctx.applySnapshot(next, true);
        const cnt = next.postpone_result?.moved ?? 0;
        showToast(`已将 ${cnt} 项逾期任务顺延到今天`);
      }
    },

    cycleEstimate: async (task: Task, nextMinutes: number) => {
      await saveTask({ task_id: task.id, estimate_minutes: nextMinutes });
    },

    finishDay: async (action: "postpone_tomorrow" | "move_to_backlog", taskIds: string[]) => {
      const snap = ctx.getSnapshot();
      const next = await ctx.callTool<Snapshot>("board_app_finish_day", {
        action,
        task_ids: taskIds,
        project_id: snap?.active_project_id,
        return_project_id: snap?.active_project_id,
      });
      if (next) {
        ctx.applySnapshot(next, true);
        const cnt = next.finish_day_result?.moved ?? taskIds.length;
        showToast(action === "postpone_tomorrow" ? `今日收尾完成：${cnt} 项已顺延到明天` : `已将 ${cnt} 项移回待办池`);
      }
    },
  };
}
