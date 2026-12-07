export const ALL_PROJECTS_ID = "__all__";
export const INBOX_PROJECT_ID = "proj_inbox";

export type TaskStatus = "backlog" | "todo" | "in_progress" | "in_review" | "done";
export type TaskPriority = "urgent" | "high" | "medium" | "low" | "none";
export type ViewMode = "gantt" | "board" | "list";
export type TabScope = "today" | "tasks" | "backlog" | "sessions" | "swarms" | "review";

export interface LabelItem {
  name: string;
  color: string;
}

export interface SubtaskItem {
  id: string;
  title: string;
  done: boolean;
}

export type ExternalLinkKind = "pr" | "issue" | "doc" | "commit" | "link";

export interface ExternalLinkItem {
  title: string;
  url: string;
  kind: ExternalLinkKind;
}

export interface SourceTodoRef {
  file: string;
  relative_file: string;
  line_no: number;
  last_synced_at?: string;
}

export type QuickFilterPreset = "" | "high" | "due_week" | "agent" | "mine";

export interface ProjectStats {
  total: number;
  done: number;
  in_progress: number;
  scheduled: number;
  backlog: number;
}

export interface Project {
  id: string;
  name: string;
  key: string;
  description: string;
  workspace_path: string;
  workspace_paths: string[];
  workspace_name: string;
  exists_on_disk: boolean;
  agy_project_id: string;
  source: "antigravity" | "manual" | "inbox";
  color: string;
  archived?: boolean;
  next_task_number: number;
  created_at: string;
  updated_at: string;
  conversation_count: number;
  running_count: number;
  last_active_at: string;
  is_active_agy: boolean;
  swarm_count?: number;
  active_swarm_count?: number;
  stats: ProjectStats;
  matches_workspace?: boolean;
}

export interface Task {
  id: string;
  project_id: string;
  project_name?: string;
  project_key?: string;
  project_color?: string;
  number: number;
  task_key: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  start_date: string | null;
  due_date: string | null;
  assignee: string;
  labels: LabelItem[];
  subtasks: SubtaskItem[];
  blocked_by: string[];
  linked_files: string[];
  external_links?: ExternalLinkItem[];
  source_todo?: SourceTodoRef | null;
  linked_conversation_id: string;
  linked_swarm_id?: string;
  linked_workstream_id?: string;
  planned_today?: string | null;
  estimate_minutes?: number;
  spent_seconds?: number;
  completed_at?: string;
  recurrence?: string;
  recurrence_parent_id?: string;
  position: number;
  created_at: string;
  updated_at: string;
}

export interface ConversationItem {
  conversation_id: string;
  title: string;
  step_count: number;
  last_modified_time: string;
  date: string;
  status: "running" | "idle";
  project_id: string;
  project_name: string;
  project_color: string;
  linked_task_id: string;
  linked_task_key: string;
}

export interface ScannedTodo {
  title: string;
  done: boolean;
  start_date: string | null;
  due_date: string | null;
  source_file: string;
  relative_file: string;
  line_no: number;
  already_imported: boolean;
}

export interface GitRepoInfo {
  repo_path: string;
  branch: string;
  dirty_count: number;
  recent_commits: { hash: string; date: string; subject: string }[];
}

export interface WorkspaceScanResult {
  project_id: string;
  project_name: string;
  folders: { path: string; name: string; exists: boolean }[];
  todos: ScannedTodo[];
  git_repos: GitRepoInfo[];
}

export interface ActiveTimer {
  task_id: string;
  task_key?: string;
  started_at: string;
  mode: "pomodoro" | "stopwatch" | "break";
  pomodoro_minutes: number;
}

export interface TodayStats {
  overdue: number;
  today: number;
  remaining: number;
  done_today: number;
  focus_seconds_today: number;
}

export interface InboxStats {
  total: number;
  done: number;
  pending: number;
}

export interface TaskIndexItem {
  id: string;
  task_key: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  project_id: string;
  project_name: string;
  project_color: string;
  due_date: string | null;
  planned_today?: string | null;
  recurrence?: string;
}

export interface Preferences {
  active_project_id: string;
  view_mode: ViewMode;
  bar_style: "kaneo" | "status";
  day_width: number;
  show_dependencies: boolean;
  active_timer?: ActiveTimer | null;
  focus_daily?: Record<string, number>;
  pomodoro_minutes?: number;
  break_minutes?: number;
  daily_capacity_minutes?: number;
  timer_sound?: boolean;
  auto_backup_enabled?: boolean;
  backup_keep_days?: number;
  backup_sync_dir?: string;
  last_auto_backup_date?: string;
  [key: string]: unknown;
}

export interface MorningBriefTask {
  id: string;
  task_key: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  project_id: string;
  project_name: string;
  project_key: string;
  project_color: string;
  due_date: string | null;
  start_date: string | null;
  planned_today?: string | null;
  estimate_minutes: number;
  bucket: string;
  score: number;
  reasons: string[];
  already_in_today: boolean;
}

export interface MorningDirtyRepo {
  project_id: string;
  project_name: string;
  project_key: string;
  project_color: string;
  repo_path: string;
  branch: string;
  dirty_count: number;
  latest_commit: string;
}

export interface MorningBriefData {
  today: string;
  scope_id: string;
  scope_name: string;
  summary: {
    overdue: number;
    today_active: number;
    upcoming_72h: number;
    done_today: number;
    total_open: number;
    dirty_repo_count: number;
    daily_capacity_minutes: number;
    recommended_minutes: number;
    explicit_recommended_minutes: number;
  };
  recommended: MorningBriefTask[];
  candidates: MorningBriefTask[];
  dirty_repos: MorningDirtyRepo[];
  agent_prompt: string;
}

export interface BackupItem {
  filename: string;
  path: string;
  location: "local" | "sync_dir";
  format: "sqlite" | "json";
  kind: "auto" | "manual" | "pre-restore" | "sync";
  size_bytes: number;
  modified_at: string;
}

export interface BackupState {
  backups_dir: string;
  auto_backup_enabled: boolean;
  backup_keep_days: number;
  backup_sync_dir: string;
  last_auto_backup_date: string;
  icloud_suggested_dir: string;
  backups: BackupItem[];
  backup_result?: {
    created: boolean;
    filename: string;
    path: string;
    custom_latest_path?: string;
    custom_sync_error?: string;
  };
}

export interface TodoSyncResult {
  updated: boolean;
  already_synced: boolean;
  task_key: string;
  file: string;
  relative_file: string;
  line_no: number;
  previous_line: string;
  new_line: string;
}

export interface SwarmMember {
  name: string;
  conversation_id: string;
  model: string;
  role: string;
  state: "working" | "waiting" | "killed";
  killed: boolean;
  unread: number;
}

export interface SwarmWorkstream {
  id: string;
  title: string;
  owners: string[];
  state: "queued" | "active" | "blocked" | "review" | "done" | "failed";
  note: string;
  linked_task_id?: string;
  linked_task_key?: string;
}

export interface SwarmAttention {
  id: string;
  kind: string;
  severity: "high" | "med" | "low";
  title: string;
  why: string;
}

export interface SwarmViewData {
  headline: string;
  as_of_seq: number;
  updated_at: string;
  phase: { label: string; index: number; total: number } | null;
  workstreams: SwarmWorkstream[];
  attention: SwarmAttention[];
  milestones: { id: string; text: string }[];
  risks: { id: string; text: string }[];
}

export interface SwarmItem {
  swarm_id: string;
  title: string;
  agy_project_id: string;
  workspace_paths: string[];
  project_id: string;
  project_name: string;
  project_color: string;
  status: "active" | "waiting" | "completed";
  date: string;
  updated_at: string;
  members: SwarmMember[];
  worker_count: number;
  working_count: number;
  head_seq: number;
  post_count: number;
  recent_posts: { seq: number; agent: string; text: string; time: string }[];
  view: SwarmViewData | null;
  synced_task_count: number;
}

export interface Snapshot {
  projects: Project[];
  inbox_project?: Project;
  inbox_stats?: InboxStats;
  total_stats: ProjectStats;
  today_stats?: TodayStats;
  active_project_id: string;
  active_agy_project_id: string;
  requested_workspace_path?: string;
  requested_view?: string;
  tasks: Task[];
  all_tasks_index?: TaskIndexItem[];
  conversations: ConversationItem[];
  swarms: SwarmItem[];
  label_palette: LabelItem[];
  preferences: Preferences;
  today: string;
  data_dir?: string;
  saved_task?: Task;
  spawned_task?: Task;
  saved_project?: Project;
  sync_result?: { discovered: number; added: number; updated: number };
  import_result?: { imported: number; skipped: number };
  swarm_sync_result?: { swarm_id: string; created: number; updated: number };
  finish_day_result?: {
    action: string;
    moved: number;
    tomorrow: string;
    done_today: number;
    focus_seconds_today: number;
  };
  postpone_result?: { moved: number; today: string };
  morning_apply_result?: { applied: number; today: string };
  restore_result?: { restored: boolean; projects: number; tasks: number; safety_backup: string };
  todo_sync_result?: TodoSyncResult;
}

export type ReviewRange = "today" | "7d" | "30d";

export interface ReviewDailyPoint {
  date: string;
  label: string;
  weekday: string;
  focus_seconds: number;
  completed_count: number;
  is_today: boolean;
}

export interface ReviewProjectBreakdown {
  project_id: string;
  project_name: string;
  project_key: string;
  project_color: string;
  completed_count: number;
  active_count: number;
  focus_seconds: number;
  estimate_minutes: number;
  share_pct: number;
}

export interface ReviewGitCommit {
  project_id: string;
  project_name: string;
  project_key: string;
  branch: string;
  hash: string;
  date: string;
  author: string;
  subject: string;
}

export interface ReviewSessionItem {
  conversation_id: string;
  title: string;
  date: string;
  step_count: number;
  status: string;
  project_name: string;
  project_key: string;
}

export interface ReviewReportData {
  range: ReviewRange;
  range_label: string;
  start_date: string;
  end_date: string;
  today: string;
  scope_name: string;
  project_id: string;
  kpis: {
    completed_count: number;
    created_count: number;
    active_count: number;
    overdue_count: number;
    focus_seconds: number;
    completion_rate: number;
    streak_days: number;
    git_commit_count: number;
    session_count: number;
  };
  daily_series: ReviewDailyPoint[];
  project_breakdown: ReviewProjectBreakdown[];
  completed_tasks: Task[];
  in_progress_tasks: Task[];
  git_commits: ReviewGitCommit[];
  sessions: ReviewSessionItem[];
  markdown_report: string;
  filename: string;
}

export const BOARD_STATUSES: TaskStatus[] = ["todo", "in_progress", "in_review", "done"];
export const ALL_STATUSES: TaskStatus[] = ["backlog", "todo", "in_progress", "in_review", "done"];

export const STATUS_META: Record<TaskStatus, { label: string; en: string; color: string }> = {
  backlog: { label: "待办池", en: "BACKLOG", color: "#71717a" },
  todo: { label: "待办", en: "TO DO", color: "#71717a" },
  in_progress: { label: "进行中", en: "IN PROGRESS", color: "#2563eb" },
  in_review: { label: "评审中", en: "IN REVIEW", color: "#d97706" },
  done: { label: "已完成", en: "DONE", color: "#16a34a" },
};

export const PRIORITY_META: Record<TaskPriority, { label: string; color: string; bars: number }> = {
  urgent: { label: "紧急", color: "#ef4444", bars: 3 },
  high: { label: "高", color: "#f97316", bars: 3 },
  medium: { label: "中", color: "#eab308", bars: 2 },
  low: { label: "低", color: "#71717a", bars: 1 },
  none: { label: "无", color: "#a1a1aa", bars: 0 },
};

export const PROJECT_COLORS = [
  "#18181b",
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#dc2626",
  "#d97706",
  "#059669",
  "#0891b2",
];
