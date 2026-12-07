<div align="center">
  <img src="assets/logo.svg" width="64" height="64" alt="Agy Board Logo" />
  <h1>Agy Board</h1>
  <p><strong>Antigravity 本地个人工作台与 AI 调度中枢（晨间规划 · 收集箱 · 今日待办与 7 天负荷 · 复盘周报 · Markdown 档案 · 自动备份 · 甘特图 · 看板 · Swarm 联动）</strong></p>
  <p>原生 Antigravity MCP App 插件 | 左侧栏全屏工作台 + 右侧辅助面板双入口 | 零外部依赖本地 SQLite | MIT License</p>
</div>

---

## 界面预览

> 以下截图基于理想多项目研发与科研工作流场景（`Agent Studio`、`PaperFlow`、`VisionLab`、`Design Kit`、`v1.3 开源发布`）实机渲染。

### 1. 跨项目全局甘特图（拖拽排期 · 状态着色 · 前置依赖连线）

![跨项目全局甘特图](docs/screenshots/gantt-portfolio-light.png)

### 2. 今日待办专注视图与晨间规划（Morning Brief Top 3 · 7 天拖拽负荷 · 番茄钟 · 项目归档）

![今日待办浅色模式](docs/screenshots/today-focus-light.png)

![晨间专注规划 Morning Brief](docs/screenshots/morning-brief-light.png)

<details>
<summary>点击查看深色模式（Dark Theme）、Cmd+K 全局命令面板与自动滚动备份弹窗</summary>

![今日待办深色模式](docs/screenshots/today-focus-dark.png)

![Cmd+K 全局命令面板与行内快录解析](docs/screenshots/cmdk-palette-light.png)

![本地自动滚动备份与自定义同步目录](docs/screenshots/backup-sync-light.png)

</details>

### 3. 任务 Markdown 档案、外部链接与 `TODO.md` 按需回写（含快捷筛选条）

![任务 Markdown 档案与快捷筛选](docs/screenshots/task-dossier-markdown.png)

### 4. 复盘统计与一键日报 / 周报生成器（专注趋势 · 项目占比 · Git & 会话自动聚合）

![复盘统计与一键周报浅色模式](docs/screenshots/review-insights-light.png)

<details>
<summary>点击查看深色模式（Dark Theme）预览</summary>

![复盘统计与一键周报深色模式](docs/screenshots/review-insights-dark.png)

</details>

### 5. 四列敏捷看板（待办 / 进行中 / 评审中 / 已完成）

![四列敏捷看板](docs/screenshots/kanban-board-light.png)

### 6. 原生 Swarm 多智能体团队联动监控（深色模式）

![Swarm 多智能体团队联动监控](docs/screenshots/swarm-monitor-dark.png)

### 7. 右侧辅助面板（对话旁随时操作今日待办与紧凑甘特图）

| 右侧面板 · 今日待办 & 专注计时 | 右侧面板 · 紧凑甘特图 & 依赖连线 |
| :---: | :---: |
| <img src="docs/screenshots/auxpane-today-light.png" width="380" alt="右侧辅助面板今日待办" /> | <img src="docs/screenshots/auxpane-gantt-light.png" width="380" alt="右侧辅助面板紧凑甘特图" /> |

---

## 核心特性

1. **自动绑定全部 Antigravity 项目 & 活跃会话联动**
   - 自动只读同步 `~/.gemini/config/projects/*.json` 中你在 Antigravity 里打开的全部真实项目（自动过滤内部 sidecar 虚拟条目），并按最近会话活跃度排序。
   - **自动识别当前活跃项目**：打开右侧辅助面板时自动定位你正在工作的 Antigravity 项目；左侧栏支持一键切换「**全部项目总览**」跨项目甘特图与单项目视图。
   - **会话动态一键排期**：在「会话动态」页签直接浏览各项目的真实 Antigravity 对话记录，一键转为带日期的甘特图任务。
   - **扫描工作区待办 & Git 状态**：只读扫描项目绑定目录中的 `TODO.md` / `DEVLOG.md` / `ROADMAP.md` / `README.md` 待办项（`- [ ]`）以及当前 Git 分支与近期提交，勾选一键导入看板与甘特图。
2. **原生 Swarm 多智能体双向联动**
   - **Swarm → 甘特图/看板**：只读解析 `<appData>/brain/<conv>/.system_generated/swarm/` 下的 `members.json`、`view.json`（阶段、`workstreams`、`attention` 告警）与 `board.jsonl`，按 Antigravity 项目自动归属展示，支持一键幂等同步为甘特图与看板任务（保留手动拖过的排期）。
   - **看板 → Swarm 编排派发**：支持多选待办任务一键生成含依赖关系与 `board_update_task` 实时回写规范的 `/swarm` 编排指令（右侧辅助面板可直接发送到当前对话，全屏视图一键复制）。
3. **双原生 UI 入口（无需修改客户端 / 无需开启调试端口）**
   - **左侧边栏全屏工作台（`global` 入口 →「项目管理」）**：宽屏多项目管理界面，适合多周甘特图排期与多列看板。
   - **右侧「概览 → 插件」辅助面板（`aux_pane` 入口 →「项目甘特图」）**：在对话右侧实时查看和拖动甘特图，随时将任务一键发送给当前对话 Agent。
4. **个人工作台核心效率套件（收集箱 · 今日待办 · 周期重复 · `Cmd+K` 键盘流）**
   - **内置「收集箱 · 日常 (`INB`)」**：随手记录个人杂事与灵感，无需强绑代码项目；随时可在任务抽屉一键转入任意具体项目并自动重新编号。
   - **未来 7 天负荷条 & 拖拽分流**：今日页顶部直观展示未来 7 天每日任务数、预估工时与过载提示，支持直接把过载任务卡拖拽到任意日期改期，点击日期可就地预览并拉回今天。
   - **自动聚合今日聚焦 & 行内快录语法**：跨全部项目与收集箱自动聚合**已逾期、今日排期、进行中/评审中**任务，输入框直接支持 `准备汇报 !高 45m #科研 @每周` 等实时语法解析预览。
   - **周期重复任务（Recurring Tasks）**：支持**每天 / 工作日 / 每周 / 每月 / 完成后 N 天**重复，勾选完成后幂等生成下一期任务并重置子任务。
   - **番茄钟提示音 & 休息倒计时**：支持番茄钟 25m / 正计时 / 5m 休息模式（休息不计入工作时长），倒计时结束自动播放柔和 Web Audio 提示音（可一键静音）。
   - **`Cmd+K` 全局命令面板与快捷键**：支持跨项目模糊搜任务、一键速记到收集箱、切换视图与启停计时；单键快捷键支持 `T`（今日）/ `M`（晨间规划）/ `I`（收集箱）/ `R`（复盘）/ `G`（甘特）/ `B`（看板）/ `L`（清单）/ `N`（新建）/ `Space`（计时）/ `?`（速查）。
   - **「晨间规划 (Morning Brief)」推荐引擎**：结合已逾期、今日截止、进行中任务、72h 甘特图里程碑与绑定 Git 仓库未提交改动，本地确定性打分推荐今日 Top 3 聚焦事项，支持一键采纳排入今日或发送给 Agent 深度排程。
   - **「结束今日 (Finish Day)」一键复盘**：汇总今日完成与专注时长，将未完成任务顺延到明天（保留多天甘特图原有排期）或移回待办池。
5. **任务 Markdown 档案、`TODO.md` 按需回写、项目归档与数据安全**
   - **任务 Markdown 档案 & 外部链接**：任务抽屉支持安全零依赖 Markdown 渲染预览/编辑切换（标题、清单、引用、代码块），并可集中归档 GitHub PR、Issue、Commit 与在线文档链接。
   - **按需 `TODO.md` 显式回写**：从工作区扫描导入的任务可点击「同步回 `TODO.md`」精确切换源文件对应 `- [ ]` / `- [x]` 复选框（严格限定在绑定工作区目录内，绝不静默自动改动代码仓）。
   - **项目软归档 & 智能快捷筛选**：完结项目可一键归档折叠至侧栏「已归档项目」并自动退出全局今日/复盘统计；顶部快捷视图支持一键筛选「高优/紧急」「7天内到期」「Agent/Swarm」「个人待办」。
   - **本地自动滚动备份 & 自定义同步目录**：内置每日 SQLite 自动快照（默认保留 14 天），支持配置 iCloud Drive / 私有 Git 目录同步镜像 JSON，并提供恢复前防误操作快照保护。
6. **复盘统计与一键日报 / 周报生成器**
   - 内置纯 SVG **每日专注与完成趋势图**、**项目投入占比分布**及连续推进天数（Streak）与计划达成率 KPI。
   - 一键生成 **今日日报 / 近 7 天周报 / 近 30 天复盘 Markdown**，自动融合已完成任务、累计专注工时、绑定工作区真实 Git 提交与 Antigravity 会话记录，支持按需勾选开关、直接微调、一键复制或下载 `.md` 文件。
7. **Kaneo 风格极简甘特图与看板交互**
   - 自动跟随 Antigravity 浅色/深色主题（同步 Host CSS Variables）。
   - **直接拖拽改期**：拖动任务条整体平移起止日期，拖动左右手柄分别调整开始日期或截止日期，附带实时日期浮标。
   - 支持周期翻页、日期选择器、**回到今天**高亮定位、时间轴缩放（紧凑 / 标准 / 宽松）、**极简灰 / 状态着色**风格切换、`blocked_by` 前置依赖连线，以及底部未排期任务托盘。
   - 4 列看板（待办 / 进行中 / 评审中 / 已完成），支持跨列拖拽、优先级标识、逾期/相对到期提醒、子任务检查项、关联本地文件与 **JSON / Markdown（含 Mermaid 甘特图）** 双向导入导出。

---

## 快速安装

仓库已预构建单文件 UI 资源（`ui/dist/workspace.html` 与 `ui/dist/auxpane.html`），日常安装**无需 Node.js**，仅需 **Python 3.10+**。

### 方式一：直接发给 Antigravity Agent 一键安装（推荐）

复制下面这段提示词，直接粘贴发给你的 Antigravity Agent 即可自动完成克隆、安装与自检：

```text
请帮我安装 Antigravity 插件 agy-board（仓库地址：https://github.com/BiMenta/agy-board.git）：
1. 检查本机是否有 Python 3.10+；
2. 将仓库克隆到 ~/src/agy-board（若目录已存在则执行 git pull 更新到最新）；
3. 进入仓库运行 chmod +x scripts/install.sh scripts/uninstall.sh && ./scripts/install.sh，将插件部署到 ~/.gemini/config/plugins/agy-board；
4. 确认 --doctor 自检输出中 "ok": true，并把同步到的 Antigravity 项目数量与打开方式（左侧栏「项目管理」/ 右侧「概览 → 插件 → 项目甘特图」）告诉我；如果当前窗口未立即出现入口，提醒我在设置 → MCP Servers 刷新 agy-board_board。
```

<details>
<summary>English Agent Prompt (Click to expand)</summary>

```text
Please install the Antigravity plugin `agy-board` from https://github.com/BiMenta/agy-board.git:
1. Verify Python 3.10+ is available.
2. Clone the repo into `~/src/agy-board` (or run `git pull` if it already exists).
3. Run `chmod +x scripts/install.sh scripts/uninstall.sh && ./scripts/install.sh` to install into `~/.gemini/config/plugins/agy-board`.
4. Confirm `--doctor` outputs `"ok": true`, report how many Antigravity projects were synced, and remind me to refresh `agy-board_board` in Settings -> MCP Servers if the sidebar/aux-pane entry does not appear immediately.
```

</details>

### 方式二：终端手动安装

```bash
git clone https://github.com/BiMenta/agy-board.git
cd agy-board
chmod +x scripts/install.sh scripts/uninstall.sh
./scripts/install.sh
```

安装脚本会自动将插件部署到 `~/.gemini/config/plugins/agy-board` 并运行 `--doctor` 自检。Antigravity 会自动发现该插件；若当前窗口未立即显示新入口，在设置中的 **MCP Servers** 点击刷新或重开窗口即可。

如需卸载（默认保留本地任务数据库）：

```bash
./scripts/uninstall.sh
# 若同时清除本地 SQLite 数据：
./scripts/uninstall.sh --purge-data
```

---

## MCP 工具列表（`agy-board_board`）

| 工具名 | 说明 |
| :--- | :--- |
| `board_open_workspace` | 打开左侧栏全屏「项目管理」工作台（`global` 入口，支持 `__all__` 全部项目总览） |
| `board_open_panel` | 打开/刷新右侧「项目甘特图」辅助面板（`aux_pane` 入口，空参自动定位当前活跃项目） |
| `board_sync_projects` | 立即同步 `~/.gemini/config/projects/` 中的全部 Antigravity 项目与会话活跃度 |
| `board_list_swarms` | 只读列出项目或全部项目下的原生 Swarm、成员状态、`workstreams` 与告警 |
| `board_sync_swarm` | 将指定 Swarm 的 `workstreams`/成员幂等同步为项目甘特图与看板任务 |
| `board_scan_workspace` | 只读扫描项目工作区目录中的 Markdown 待办与 Git 分支/提交，可选一键导入 |
| `board_list_projects` | 列出项目、工作区绑定与进度统计 |
| `board_create_project` | 新建项目并可选绑定 `workspace_path` |
| `board_list_tasks` | 按项目、工作区、状态、优先级、关键词或 `today_only` 查询任务 |
| `board_create_task` | 创建任务（支持 `project_id="inbox"` 写入收集箱），可设置起止日期、今日标记、预估耗时、周期重复 `recurrence`、外部链接 `external_links`、标签、子任务与依赖 |
| `board_update_task` | 按 `task_id` 或任务编号更新状态、周期重复、耗时、外部链接、排期，或通过 `project_id` 跨项目转移任务 |
| `board_delete_task` | 删除指定任务 |
| `board_morning_brief` | 生成今日晨间规划（推荐 Top 3 与未提交 Git 仓库摘要），传 `apply_task_ids` 可一键采纳排入今日 |
| `board_finish_day` | 结束今日工作流：停止计时器并将未完成任务一键顺延到明天或退回待办池 |
| `board_generate_report` | 生成今日日报 / 近 7 天周报 / 近 30 天复盘统计与 Markdown 报告（融合任务、专注工时、Git 提交与会话） |
| `board_archive_project` | 软归档或恢复项目（归档后自动退出全局今日与总览统计，仍可随时查看） |
| `board_backup` | 管理本地每日 SQLite 自动滚动快照、自定义同步目录（如 iCloud Drive）与防误操作安全恢复 |
| `board_sync_todo_file` | 显式按需将任务完成状态回写到绑定工作区 Markdown 源文件对应 `- [ ]` / `- [x]` 复选框 |
| `board_export_project` | 导出为 JSON 或含 Mermaid 甘特图的 Markdown |

---

## 本地开发与测试

### 修改并重新构建前端 UI

```bash
cd ui
npm install
npx tsc --noEmit
npm run build
```

或直接运行 `./scripts/install.sh --build` 一键重新编译并安装到本机 Antigravity 插件目录。

### 运行单元测试

```bash
python3 -W error::ResourceWarning -m unittest discover -s tests -v
./bin/agy-board-server --doctor
```

---

## 目录结构

```text
agy-board/
├── plugin.json                 # Antigravity 插件清单
├── mcp_config.json             # MCP Server 配置 (${PLUGIN_ROOT} / ${PLUGIN_DATA})
├── assets/logo.svg             # 矢量图标
├── docs/screenshots/           # README 演示截图（多场景实机渲染）
├── bin/agy-board-server        # POSIX 启动脚本（自动探测 Python 3.10+）
├── server/
│   ├── agy_sync.py             # Antigravity 项目发现、会话活跃度与工作区待办扫描（只读）
│   ├── swarm_sync.py           # 原生 Swarm (members.json / view.json / board.jsonl) 解析（只读）
│   ├── daily.py                # 今日聚焦分类、周期重复计算、番茄钟计时、收尾与晨间规划引擎
│   ├── backup.py               # 每日 SQLite 滚动快照、自定义同步目录、安全恢复与 TODO.md 按需回写
│   ├── exporter.py             # JSON 与 Markdown/Mermaid 甘特图双向导入导出
│   ├── review.py               # 专注统计、项目分布、本地 Git 提交聚合与日报/周报 Markdown 生成
│   ├── store.py                # SQLite 核心持久化、项目归档与 Antigravity / Swarm 同步
│   └── mcp_server.py           # 零依赖 stdio JSON-RPC 2.0 MCP Server + MCP Apps 托管
├── ui/
│   ├── src/                    # TypeScript 源码（晨间规划、Markdown 档案、今日待办、复盘周报、Cmd+K、甘特图、看板、Swarm）
│   ├── build.mjs               # esbuild 单文件 HTML 构建脚本
│   └── dist/                   # 预构建单文件 MCP App (workspace.html / auxpane.html)
├── rules/AGENTS.md             # Antigravity & Swarm 自动协作规则
├── skills/agy-board/SKILL.md   # 项目管理工作流 Skill
├── scripts/                    # install.sh / uninstall.sh
└── tests/                      # 存储、Antigravity 同步、Swarm 与 MCP 协议单元测试
```

---

## 致谢与许可

- 甘特图与看板极简视觉风格致敬开源项目管理工具 [Kaneo](https://github.com/usekaneo/kaneo)（MIT）。
- 本项目基于 [MIT License](./LICENSE) 开源。
