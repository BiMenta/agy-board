"""Unit and MCP protocol tests for the Antigravity Kaneo Board plugin."""

from __future__ import annotations

import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.agy_sync import decode_file_uri, discover_agy_projects, scan_workspace_folders
from server.mcp_server import AUXPANE_URI, MIME_MCP_APP, WORKSPACE_URI, handle_message
from server.store import ALL_PROJECTS_ID, INBOX_PROJECT_ID, KaneoStore, _compute_next_recurrence_date
from server.swarm_sync import discover_swarms


class KaneoStoreAndMcpTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.store = KaneoStore(data_dir=Path(self.tmp.name), seed_demo=True, sync_agy=False)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_seed_demo_project_and_tasks(self) -> None:
        projects = self.store.list_projects()
        self.assertEqual(len(projects), 1)
        self.assertEqual(projects[0]["key"], "DEMO")
        tasks = self.store.list_tasks(project_id=projects[0]["id"])
        self.assertGreaterEqual(len(tasks), 5)
        self.assertTrue(all(t["task_key"].startswith("DEMO-") for t in tasks))

    def test_workspace_matching_and_auto_create(self) -> None:
        proj = self.store.create_project(
            name="Bi CV Project",
            key="CV",
            workspace_path="/Users/bi/Desktop/Bi_CV",
        )
        matched = self.store.find_project_for_workspace("/Users/bi/Desktop/Bi_CV")
        self.assertIsNotNone(matched)
        self.assertEqual(matched["id"], proj["id"])

        sub = self.store.find_project_for_workspace("/Users/bi/Desktop/Bi_CV/sections")
        self.assertIsNotNone(sub)
        self.assertEqual(sub["id"], proj["id"])

        task = self.store.create_task(
            title="更新论文列表",
            workspace_path="/Users/bi/Desktop/Bi_CV",
            start_date="2026-12-03",
            due_date="2026-12-05",
            labels=["文档"],
        )
        self.assertEqual(task["project_id"], proj["id"])
        self.assertEqual(task["task_key"], "CV-1")

    def test_date_swap_and_key_rename_cascade(self) -> None:
        proj = self.store.create_project(name="Alpha", key="ALP")
        t = self.store.create_task(
            project_id=proj["id"],
            title="Inverted dates",
            start_date="2026-12-10",
            due_date="2026-12-05",
        )
        self.assertEqual(t["start_date"], "2026-12-05")
        self.assertEqual(t["due_date"], "2026-12-10")

        updated_proj = self.store.update_project(proj["id"], key="BETA")
        self.assertEqual(updated_proj["key"], "BETA")
        t_after = self.store.get_task(t["id"])
        self.assertEqual(t_after["task_key"], "BETA-1")

    def test_export_and_import_json_and_markdown(self) -> None:
        proj = self.store.list_projects()[0]
        md = self.store.export_data(fmt="markdown", project_id=proj["id"])
        self.assertIn("```mermaid", md["content"])
        self.assertIn("gantt", md["content"])

        js = self.store.export_data(fmt="json", project_id=proj["id"])
        parsed = json.loads(js["content"])
        self.assertEqual(parsed["schema"], "agy-board/v1")

        new_proj = self.store.create_project(name="Import Target", key="IMP")
        res = self.store.import_data(
            "- [ ] 编写单元测试 (2026-12-03 ~ 2026-12-06)\n- [x] 完成初始化 (2026-12-02)",
            fmt="markdown",
            target_project_id=new_proj["id"],
        )
        self.assertEqual(res["imported_tasks"], 2)
        imported = self.store.list_tasks(project_id=new_proj["id"])
        self.assertEqual(imported[0]["start_date"], "2026-12-03")
        self.assertEqual(imported[0]["due_date"], "2026-12-06")
        self.assertEqual(imported[1]["status"], "done")

    def test_antigravity_sync_active_detection_portfolio_and_workspace_scan(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            cfg_dir = root / "config"
            proj_dir = cfg_dir / "projects"
            proj_dir.mkdir(parents=True)
            agy_dir = root / "antigravity"
            agy_dir.mkdir(parents=True)
            data_dir = root / "plugin_data"

            # Create two mock real local workspace folders with TODO.md
            ws_cv = root / "Bi_CV"
            ws_cv.mkdir()
            (ws_cv / "TODO.md").write_text(
                "# Plan\n- [ ] 完善个人简历项目经历 (2026-12-03 ~ 2026-12-05)\n- [x] 整理发表论文清单\n",
                encoding="utf-8",
            )
            ws_cn = root / "快钱支付"
            ws_cn.mkdir()

            # Real Antigravity projects + 1 internal sidecar pseudo-project (empty resources)
            (proj_dir / "p1.json").write_text(
                json.dumps(
                    {
                        "id": "uuid-cv-1111",
                        "name": "Bi_CV",
                        "projectResources": {"resources": [{"folderUri": f"file://{ws_cv}"}]},
                    }
                ),
                encoding="utf-8",
            )
            (proj_dir / "p2.json").write_text(
                json.dumps(
                    {
                        "id": "uuid-pay-2222",
                        "name": "快钱支付",
                        "projectResources": {
                            "resources": [
                                {"gitFolder": {"folderUri": "file://" + str(ws_cn).replace("快钱支付", "%E5%BF%AB%E9%92%B1%E6%94%AF%E4%BB%98")}}
                            ]
                        },
                    }
                ),
                encoding="utf-8",
            )
            (proj_dir / "sidecar.json").write_text(
                json.dumps({"id": "uuid-sidecar", "name": "swarm/swarm_board", "projectResources": {"resources": []}}),
                encoding="utf-8",
            )

            # Create mock read-only conversation_summaries.db marking Bi_CV as RUNNING
            conv_db = agy_dir / "conversation_summaries.db"
            conn = sqlite3.connect(str(conv_db))
            conn.execute(
                """
                CREATE TABLE conversation_summaries (
                    conversation_id TEXT PRIMARY KEY,
                    title TEXT,
                    preview TEXT,
                    step_count INTEGER,
                    last_modified_time TEXT,
                    workspace_uris TEXT,
                    status TEXT,
                    project_id TEXT,
                    parent_conversation_id TEXT DEFAULT '',
                    killed INTEGER DEFAULT 0
                )
                """
            )
            conn.execute(
                "INSERT INTO conversation_summaries VALUES ('conv-1', '甘特图插件集成', '', 12, '2026-12-03 03:30:00+00:00', '[]', 'CASCADE_RUN_STATUS_RUNNING', 'uuid-cv-1111', '', 0)"
            )
            conn.execute(
                "INSERT INTO conversation_summaries VALUES ('conv-2', '重构支付回调', '', 5, '2026-12-02 10:00:00+00:00', '[]', 'CASCADE_RUN_STATUS_IDLE', 'uuid-pay-2222', '', 0)"
            )
            conn.commit()
            conn.close()

            discovered = discover_agy_projects(cfg_dir)
            self.assertEqual(len(discovered), 2)
            self.assertEqual(decode_file_uri("file:///tmp/%E5%BF%AB%E9%92%B1"), "/tmp/快钱")

            synced_store = KaneoStore(
                data_dir=data_dir,
                seed_demo=True,
                sync_agy=True,
                agy_config_dir=cfg_dir,
                agy_data_dir=agy_dir,
            )
            projects = synced_store.list_projects()
            self.assertEqual(len(projects), 2)
            self.assertEqual(projects[0]["name"], "Bi_CV")
            self.assertTrue(projects[0]["is_active_agy"])
            self.assertEqual(projects[0]["conversation_count"], 1)

            # Aux panel empty-arg launch automatically resolves active Antigravity project
            panel_snap = synced_store.get_snapshot(prefer_active_agy=True)
            self.assertEqual(panel_snap["active_project_id"], projects[0]["id"])
            self.assertEqual(len(panel_snap["conversations"]), 1)

            # Convert conversation into task (deduplicated)
            t1 = synced_store.import_conversation_as_task(
                project_id=projects[0]["id"],
                conversation_id="conv-1",
                title="甘特图插件集成",
                conv_date="2026-12-03",
            )
            t1_dup = synced_store.import_conversation_as_task(
                project_id=projects[0]["id"],
                conversation_id="conv-1",
                title="甘特图插件集成",
                conv_date="2026-12-03",
            )
            self.assertEqual(t1["id"], t1_dup["id"])

            # Scan workspace TODOs and import
            scan = synced_store.scan_project_workspace(projects[0]["id"])
            self.assertEqual(len(scan["todos"]), 2)
            imp = synced_store.import_workspace_todos(projects[0]["id"], scan["todos"])
            self.assertEqual(imp["imported"], 2)

            # Portfolio mode (__all__) returns tasks across all projects with project metadata
            synced_store.create_task(project_id=projects[1]["id"], title="支付对账脚本", start_date="2026-12-04", due_date="2026-12-06")
            all_snap = synced_store.get_snapshot(project_id=ALL_PROJECTS_ID)
            self.assertEqual(all_snap["active_project_id"], ALL_PROJECTS_ID)
            self.assertEqual(len(all_snap["tasks"]), 4)
            self.assertTrue(all(t.get("project_name") for t in all_snap["tasks"]))

            # Standalone folder scanner check
            raw_scan = scan_workspace_folders([str(ws_cv)])
            self.assertEqual(len(raw_scan["todos"]), 2)

    def test_swarm_discovery_project_attribution_and_idempotent_sync(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            cfg_dir = root / "config"
            proj_dir = cfg_dir / "projects"
            proj_dir.mkdir(parents=True)
            agy_dir = root / "antigravity"
            agy_dir.mkdir(parents=True)
            data_dir = root / "plugin_data"

            ws_cv = root / "Bi_CV"
            ws_cv.mkdir()
            (proj_dir / "p1.json").write_text(
                json.dumps(
                    {
                        "id": "uuid-cv-1111",
                        "name": "Bi_CV",
                        "projectResources": {"resources": [{"folderUri": f"file://{ws_cv}"}]},
                    }
                ),
                encoding="utf-8",
            )

            # Seed conversation_summaries.db linking coordinator conv to Bi_CV
            conv_db = agy_dir / "conversation_summaries.db"
            conn = sqlite3.connect(str(conv_db))
            conn.execute(
                """
                CREATE TABLE conversation_summaries (
                    conversation_id TEXT PRIMARY KEY,
                    title TEXT,
                    preview TEXT,
                    step_count INTEGER,
                    last_modified_time TEXT,
                    workspace_uris TEXT,
                    status TEXT,
                    project_id TEXT,
                    parent_conversation_id TEXT DEFAULT '',
                    killed INTEGER DEFAULT 0
                )
                """
            )
            conn.execute(
                "INSERT INTO conversation_summaries VALUES ('coord-conv-1', '简历重写 Swarm', '', 8, '2026-12-03 04:00:00+00:00', '[]', 'CASCADE_RUN_STATUS_RUNNING', 'uuid-cv-1111', '', 0)"
            )
            conn.execute(
                "INSERT INTO conversation_summaries VALUES ('worker-conv-1', 'worker-ui', '', 4, '2026-12-03 04:01:00+00:00', '[]', 'CASCADE_RUN_STATUS_RUNNING', 'uuid-cv-1111', 'coord-conv-1', 0)"
            )
            conn.commit()
            conn.close()

            # Create native swarm directory with members.json, board.jsonl, and narrator fallback view.json
            swarm_dir = agy_dir / "brain" / "coord-conv-1" / ".system_generated" / "swarm"
            swarm_dir.mkdir(parents=True)
            (swarm_dir / "members.json").write_text(
                json.dumps(
                    {
                        "title": "Bi_CV 多智能体协作",
                        "members": {
                            "coordinator": {"conversation_id": "coord-conv-1", "model": "gemini-4", "role": "coordinator", "killed": False, "last_read_seq": 2},
                            "worker-ui": {"conversation_id": "worker-conv-1", "model": "gemini-4", "role": "worker", "killed": False, "last_read_seq": 1},
                            "narrator": {"conversation_id": "narrator-conv-1", "model": "flash", "role": "narrator", "killed": False, "last_read_seq": 2},
                        },
                    }
                ),
                encoding="utf-8",
            )
            (swarm_dir / "board.jsonl").write_text(
                "\n".join(
                    [
                        json.dumps({"seq": 1, "agent": "coordinator", "text": "@worker-ui 请负责新版排版", "time": "2026-12-03T04:00:00Z"}),
                        json.dumps({"seq": 2, "agent": "worker-ui", "text": "已开始实现", "time": "2026-12-03T04:01:00Z"}),
                    ]
                )
                + "\n",
                encoding="utf-8",
            )

            # Put view.json in narrator fallback directory to test fallback resolution
            narrator_view_dir = agy_dir / "brain" / "narrator-conv-1" / "swarm_view"
            narrator_view_dir.mkdir(parents=True)
            view_file = narrator_view_dir / "view.json"
            view_file.write_text(
                json.dumps(
                    {
                        "headline": "并行推进简历改版",
                        "as_of_seq": 2,
                        "updated_at": "2026-12-03T04:01:30Z",
                        "phase": {"label": "实现阶段", "index": 2, "total": 3},
                        "attention": [{"id": "a1", "kind": "review", "severity": "med", "title": "请确认配色方案", "why": "有两版可选"}],
                        "workstreams": [
                            {"id": "ws-layout", "title": "重构双栏排版", "owners": ["worker-ui"], "state": "active", "note": "已完成 60%"},
                            {"id": "ws-pdf", "title": "修复 PDF 导出分页", "owners": ["worker-ui"], "state": "blocked", "note": "等待排版确认"},
                        ],
                    }
                ),
                encoding="utf-8",
            )

            raw_swarms = discover_swarms(agy_dir)
            self.assertEqual(len(raw_swarms), 1)
            self.assertEqual(raw_swarms[0]["status"], "active")
            self.assertEqual(len(raw_swarms[0]["view"]["workstreams"]), 2)

            store = KaneoStore(
                data_dir=data_dir,
                seed_demo=False,
                sync_agy=True,
                agy_config_dir=cfg_dir,
                agy_data_dir=agy_dir,
            )
            snap = store.get_snapshot()
            self.assertEqual(len(snap["swarms"]), 1)
            self.assertEqual(snap["swarms"][0]["project_name"], "Bi_CV")
            self.assertEqual(snap["projects"][0]["active_swarm_count"], 1)

            # First sync creates 2 Kaneo tasks mapped from workstreams
            res1 = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_sync_swarm", "arguments": {"swarm_id": "coord-conv-1"}}},
            )["structuredContent"]
            self.assertEqual(res1["created"], 2)
            self.assertEqual(res1["updated"], 0)

            tasks = store.list_tasks(project_id=snap["projects"][0]["id"])
            by_ws = {t["linked_workstream_id"]: t for t in tasks}
            self.assertEqual(by_ws["ws:ws-layout"]["status"], "in_progress")
            self.assertEqual(by_ws["ws:ws-pdf"]["priority"], "urgent")
            self.assertTrue(any(l["name"] == "阻塞" for l in by_ws["ws:ws-pdf"]["labels"]))

            # Drag custom date on synced task, then update view.json state -> re-sync preserves dates & updates status
            store.update_task(by_ws["ws:ws-layout"]["id"], {"start_date": "2026-12-01", "due_date": "2026-12-09"})
            view_file.write_text(
                json.dumps(
                    {
                        "headline": "排版完成",
                        "as_of_seq": 3,
                        "updated_at": "2026-12-03T04:10:00Z",
                        "workstreams": [
                            {"id": "ws-layout", "title": "重构双栏排版", "owners": ["worker-ui"], "state": "done", "note": "已验收"},
                            {"id": "ws-pdf", "title": "修复 PDF 导出分页", "owners": ["worker-ui"], "state": "review", "note": "待审校"},
                        ],
                    }
                ),
                encoding="utf-8",
            )
            res2 = store.sync_swarm_to_tasks("coord-conv-1")
            self.assertEqual(res2["created"], 0)
            self.assertEqual(res2["updated"], 2)
            refreshed = {t["linked_workstream_id"]: t for t in store.list_tasks(project_id=snap["projects"][0]["id"])}
            self.assertEqual(refreshed["ws:ws-layout"]["status"], "done")
            self.assertEqual(refreshed["ws:ws-layout"]["start_date"], "2026-12-01")
            self.assertEqual(refreshed["ws:ws-layout"]["due_date"], "2026-12-09")
            self.assertEqual(refreshed["ws:ws-pdf"]["status"], "in_review")

            # Verify board_list_swarms MCP tool
            ls_res = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_list_swarms", "arguments": {}}},
            )["structuredContent"]
            self.assertEqual(ls_res["count"], 1)
            self.assertEqual(ls_res["swarms"][0]["synced_task_count"], 2)

    def test_mcp_protocol_entrypoints_and_resources(self) -> None:
        init = handle_message(self.store, {"method": "initialize", "params": {"protocolVersion": "2025-03-26"}})
        self.assertIn("tools", init["capabilities"])
        self.assertIn("resources", init["capabilities"])

        tools = handle_message(self.store, {"method": "tools/list"})["tools"]
        by_name = {t["name"]: t for t in tools}

        ws_meta = by_name["board_open_workspace"]["_meta"]
        self.assertEqual(ws_meta["ui"]["resourceUri"], WORKSPACE_URI)
        self.assertEqual(ws_meta["com.google.antigravity/ui"]["entrypoints"][0]["type"], "global")

        aux_meta = by_name["board_open_panel"]["_meta"]
        self.assertEqual(aux_meta["ui"]["resourceUri"], AUXPANE_URI)
        self.assertEqual(aux_meta["com.google.antigravity/ui"]["entrypoints"][0]["type"], "aux_pane")

        self.assertIn("board_sync_projects", by_name)
        self.assertIn("board_scan_workspace", by_name)
        self.assertIn("board_finish_day", by_name)
        self.assertIn("today", by_name["board_open_workspace"]["inputSchema"]["properties"]["view"]["enum"])
        self.assertIn("today", by_name["board_open_panel"]["inputSchema"]["properties"]["view"]["enum"])
        self.assertEqual(by_name["board_app_save_task"]["_meta"]["ui"]["visibility"], ["app"])
        self.assertEqual(by_name["board_app_timer"]["_meta"]["ui"]["visibility"], ["app"])
        self.assertEqual(by_name["board_app_finish_day"]["_meta"]["ui"]["visibility"], ["app"])

        call_res = handle_message(
            self.store,
            {"method": "tools/call", "params": {"name": "board_open_workspace", "arguments": {"view": "today"}}},
        )
        self.assertFalse(call_res.get("isError", False))
        self.assertIn("projects", call_res["structuredContent"])
        self.assertIn("today_stats", call_res["structuredContent"])
        self.assertEqual(call_res["structuredContent"]["requested_view"], "today")

        for uri in (WORKSPACE_URI, AUXPANE_URI):
            res = handle_message(self.store, {"method": "resources/read", "params": {"uri": uri}})
            item = res["contents"][0]
            self.assertEqual(item["mimeType"], MIME_MCP_APP)
            self.assertIn("<!doctype html>", item["text"].lower())
            self.assertLess(len(item["text"].encode("utf-8")), 10 * 1024 * 1024)

    def test_today_workflow_timer_overdue_and_finish_day(self) -> None:
        from datetime import date, datetime, timedelta, timezone

        today = date.today()
        iso = lambda delta: (today + timedelta(days=delta)).isoformat()

        with tempfile.TemporaryDirectory() as td:
            store = KaneoStore(data_dir=Path(td), seed_demo=False, sync_agy=False)
            proj = store.create_project(name="每日执行测试", key="TDY")
            t_overdue = store.create_task(
                project_id=proj["id"], title="逾期任务", status="todo", start_date=iso(-4), due_date=iso(-1), estimate_minutes=30
            )
            t_span = store.create_task(
                project_id=proj["id"], title="跨天排期任务", status="todo", start_date=iso(-2), due_date=iso(3), estimate_minutes=45
            )
            t_backlog = store.create_task(
                project_id=proj["id"], title="待办池候选任务", status="backlog"
            )
            t_future = store.create_task(
                project_id=proj["id"], title="下周任务", status="todo", start_date=iso(5), due_date=iso(7)
            )

            # today_only lists overdue + span (not backlog or future)
            today_list = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_list_tasks", "arguments": {"project_id": proj["id"], "today_only": True}}},
            )["structuredContent"]["tasks"]
            today_ids = {t["id"] for t in today_list}
            self.assertEqual(today_ids, {t_overdue["id"], t_span["id"]})

            # Pull backlog task into today
            store.update_task(t_backlog["id"], {"status": "todo", "planned_today": iso(0)})
            snap1 = store.get_snapshot(project_id=proj["id"])
            self.assertEqual(snap1["today_stats"]["overdue"], 1)
            self.assertEqual(snap1["today_stats"]["today"], 2)

            # Postpone overdue to today
            post_res = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_app_postpone_overdue", "arguments": {"project_id": proj["id"]}}},
            )["structuredContent"]
            self.assertEqual(post_res["postpone_result"]["moved"], 1)
            self.assertEqual(store.get_task(t_overdue["id"])["due_date"], iso(0))
            self.assertEqual(post_res["today_stats"]["overdue"], 0)
            self.assertEqual(post_res["today_stats"]["today"], 3)

            # Start focus timer -> promotes todo to in_progress & sets active_timer
            t_res = handle_message(
                store,
                {
                    "method": "tools/call",
                    "params": {
                        "name": "board_app_timer",
                        "arguments": {"action": "start", "task_id": t_span["id"], "mode": "pomodoro", "pomodoro_minutes": 25},
                    },
                },
            )["structuredContent"]
            self.assertEqual(t_res["preferences"]["active_timer"]["task_id"], t_span["id"])
            self.assertEqual(store.get_task(t_span["id"])["status"], "in_progress")

            # Backdate started_at by 120s and stop timer -> commits spent_seconds & focus_daily
            backdated = (datetime.now(timezone.utc).replace(microsecond=0) - timedelta(seconds=120)).isoformat()
            timer_pref = dict(store.get_preferences()["active_timer"])
            timer_pref["started_at"] = backdated
            store.set_preferences({"active_timer": timer_pref})

            stop_res = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_app_timer", "arguments": {"action": "stop", "return_project_id": proj["id"]}}},
            )["structuredContent"]
            self.assertIsNone(stop_res["preferences"]["active_timer"])
            self.assertGreaterEqual(store.get_task(t_span["id"])["spent_seconds"], 115)
            self.assertGreaterEqual(stop_res["today_stats"]["focus_seconds_today"], 115)

            # Completing a running timed task auto-stops & commits timer
            store.toggle_focus_timer("start", t_backlog["id"], mode="stopwatch")
            store.update_task(t_backlog["id"], {"status": "done"})
            self.assertIsNone(store.get_preferences()["active_timer"])
            self.assertTrue(store.get_task(t_backlog["id"])["completed_at"].startswith(iso(0)))

            # Finish day -> postpone remaining (including multi-day span task) to tomorrow
            fin_res = handle_message(
                store,
                {
                    "method": "tools/call",
                    "params": {
                        "name": "board_finish_day",
                        "arguments": {"action": "postpone_tomorrow", "project_id": proj["id"]},
                    },
                },
            )["structuredContent"]
            self.assertEqual(fin_res["moved"], 2)
            self.assertEqual(fin_res["done_today"], 1)
            self.assertEqual(fin_res["tomorrow"], iso(1))

            # Multi-day Gantt span task keeps its future due_date=iso(3) while planned_today=tomorrow clears it from today
            span_after = store.get_task(t_span["id"])
            self.assertEqual(span_after["planned_today"], iso(1))
            self.assertEqual(span_after["due_date"], iso(3))
            self.assertEqual(span_after["status"], "todo")

            # Remaining today_only list should now be completely empty!
            remaining_today = store.list_tasks(project_id=proj["id"], today_only=True)
            self.assertEqual(remaining_today, [])

            # Future task remained untouched
            self.assertEqual(store.get_task(t_future["id"])["due_date"], iso(7))

    def test_inbox_triage_recurrence_spawning_and_break_timer(self) -> None:
        from datetime import date, timedelta

        today = date.today()
        iso = lambda delta: (today + timedelta(days=delta)).isoformat()

        # Verify pure date math edge cases (month-end clamping & weekday skipping)
        self.assertEqual(_compute_next_recurrence_date("monthly", "2026-01-31", "2026-01-31"), "2026-02-28")
        self.assertEqual(_compute_next_recurrence_date("monthly", "2028-01-31", "2028-01-31"), "2028-02-29")
        # 2026-12-04 is Friday -> next weekday is Monday 2026-12-07
        self.assertEqual(_compute_next_recurrence_date("weekdays", "2026-12-04", "2026-12-04"), "2026-12-07")
        self.assertEqual(_compute_next_recurrence_date("after:3d", "2026-12-01", "2026-12-07"), "2026-12-10")

        with tempfile.TemporaryDirectory() as td:
            store = KaneoStore(data_dir=Path(td), seed_demo=False, sync_agy=False)
            target_proj = store.create_project(name="核心工程", key="ENG")

            # Before first inbox task, snapshot still exposes virtual inbox_project + zero inbox_stats
            snap0 = store.get_snapshot()
            self.assertEqual(snap0["inbox_project"]["id"], INBOX_PROJECT_ID)
            self.assertEqual(snap0["inbox_stats"]["pending"], 0)

            # Creating a task via "inbox" alias auto-creates built-in proj_inbox
            inb_task = handle_message(
                store,
                {
                    "method": "tools/call",
                    "params": {
                        "name": "board_create_task",
                        "arguments": {
                            "project_id": "inbox",
                            "title": "随手记：准备周五组会分享",
                            "recurrence": "weekly",
                            "due_date": iso(0),
                            "planned_today": iso(0),
                            "subtasks": [{"title": "整理实验图表", "done": True}],
                        },
                    },
                },
            )["structuredContent"]["task"]
            self.assertEqual(inb_task["project_id"], INBOX_PROJECT_ID)
            self.assertEqual(inb_task["task_key"], "INB-1")
            self.assertEqual(inb_task["recurrence"], "weekly")

            # Built-in Inbox cannot be deleted
            with self.assertRaises(ValueError):
                store.delete_project(INBOX_PROJECT_ID)

            # Move task from Inbox to target project -> renumbered as ENG-1
            moved_snap = handle_message(
                store,
                {
                    "method": "tools/call",
                    "params": {
                        "name": "board_app_save_task",
                        "arguments": {
                            "task_id": inb_task["id"],
                            "move_to_project_id": target_proj["id"],
                            "return_project_id": ALL_PROJECTS_ID,
                        },
                    },
                },
            )["structuredContent"]
            self.assertEqual(moved_snap["saved_task"]["project_id"], target_proj["id"])
            self.assertEqual(moved_snap["saved_task"]["task_key"], "ENG-1")
            self.assertEqual(moved_snap["inbox_stats"]["total"], 0)
            self.assertEqual(len(moved_snap["all_tasks_index"]), 1)

            # Completing a recurring task spawns exactly 1 next occurrence with reset subtasks
            done_snap = handle_message(
                store,
                {
                    "method": "tools/call",
                    "params": {
                        "name": "board_app_save_task",
                        "arguments": {
                            "task_id": inb_task["id"],
                            "status": "done",
                            "return_project_id": target_proj["id"],
                        },
                    },
                },
            )["structuredContent"]
            spawned = done_snap.get("spawned_task")
            self.assertIsNotNone(spawned)
            self.assertEqual(spawned["task_key"], "ENG-2")
            self.assertEqual(spawned["status"], "todo")
            self.assertEqual(spawned["due_date"], iso(7))
            self.assertEqual(spawned["recurrence"], "weekly")
            self.assertEqual(spawned["subtasks"][0]["done"], False)

            # Re-opening and re-completing the original task must NOT duplicate the spawned child
            store.update_task(inb_task["id"], {"status": "todo"})
            again = store.update_task(inb_task["id"], {"status": "done"})
            self.assertNotIn("spawned_task", again)
            self.assertEqual(len(store.list_tasks(project_id=target_proj["id"])), 2)

            # Break timer starts without task_id and stopping it does not pollute focus_daily
            brk_start = handle_message(
                store,
                {
                    "method": "tools/call",
                    "params": {
                        "name": "board_app_timer",
                        "arguments": {"action": "start", "mode": "break", "pomodoro_minutes": 5},
                    },
                },
            )["structuredContent"]
            self.assertEqual(brk_start["preferences"]["active_timer"]["mode"], "break")
            self.assertEqual(brk_start["preferences"]["active_timer"]["pomodoro_minutes"], 5)

            brk_stop = handle_message(
                store,
                {
                    "method": "tools/call",
                    "params": {"name": "board_app_timer", "arguments": {"action": "stop"}},
                },
            )["structuredContent"]
            self.assertIsNone(brk_stop["preferences"]["active_timer"])
            self.assertEqual(brk_stop["today_stats"]["focus_seconds_today"], 0)

    def test_review_analytics_git_commits_and_markdown_report(self) -> None:
        from datetime import date, timedelta

        today = date.today()
        iso = lambda delta: (today + timedelta(days=delta)).isoformat()

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            repo_dir = root / "sample_repo"
            repo_dir.mkdir()
            # Initialize a real local git repository with 1 commit today
            subprocess.run(["git", "-C", str(repo_dir), "init", "-b", "main"], check=True, capture_output=True)
            subprocess.run(["git", "-C", str(repo_dir), "config", "user.email", "dev@example.com"], check=True, capture_output=True)
            subprocess.run(["git", "-C", str(repo_dir), "config", "user.name", "Dev"], check=True, capture_output=True)
            (repo_dir / "README.md").write_text("# Demo\n", encoding="utf-8")
            subprocess.run(["git", "-C", str(repo_dir), "add", "README.md"], check=True, capture_output=True)
            subprocess.run(["git", "-C", str(repo_dir), "commit", "-m", "feat: add weekly review engine"], check=True, capture_output=True)

            store = KaneoStore(data_dir=root / "data", seed_demo=False, sync_agy=False)
            p1 = store.create_project(name="核心服务", key="SRV", workspace_path=str(repo_dir))
            p2 = store.create_project(name="研究论文", key="PAP")

            t1 = store.create_task(project_id=p1["id"], title="完成复盘统计接口", status="todo", estimate_minutes=45, spent_seconds=2400)
            store.update_task(t1["id"], {"status": "done"})
            t2 = store.create_task(project_id=p2["id"], title="整理实验图表", status="in_progress", due_date=iso(1), estimate_minutes=30, spent_seconds=900)
            store.set_preferences({"focus_daily": {iso(0): 3600, iso(-1): 1800, iso(-2): 1200}})

            # Public MCP tool: board_generate_report (7d)
            rep_res = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_generate_report", "arguments": {"range": "7d"}}},
            )
            self.assertFalse(rep_res.get("isError", False))
            data = rep_res["structuredContent"]
            self.assertEqual(data["range"], "7d")
            self.assertEqual(len(data["daily_series"]), 7)
            self.assertEqual(data["kpis"]["completed_count"], 1)
            self.assertEqual(data["kpis"]["focus_seconds"], 6600)
            self.assertGreaterEqual(data["kpis"]["streak_days"], 3)
            self.assertEqual(data["kpis"]["git_commit_count"], 1)
            self.assertEqual(len(data["project_breakdown"]), 2)
            self.assertIn("SRV-1", data["markdown_report"])
            self.assertIn("feat: add weekly review engine", data["markdown_report"])
            self.assertIn("PAP-1", data["markdown_report"])

            # App-only tool: board_app_review (today)
            app_rep = handle_message(
                store,
                {
                    "method": "tools/call",
                    "params": {"name": "board_app_review", "arguments": {"range": "today", "include_git": False}},
                },
            )["structuredContent"]
            self.assertEqual(app_rep["range"], "today")
            self.assertEqual(app_rep["kpis"]["focus_seconds"], 3600)
            self.assertEqual(app_rep["kpis"]["git_commit_count"], 0)
            self.assertIn("工作日报", app_rep["markdown_report"])
            self.assertEqual(t2["task_key"], "PAP-1")

    def test_morning_brief_scoring_dirty_git_and_apply(self) -> None:
        from datetime import date, timedelta

        today = date.today()
        iso = lambda d: (today + timedelta(days=d)).isoformat()

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            repo_dir = root / "dirty_repo"
            repo_dir.mkdir()
            subprocess.run(["git", "init", "-q", str(repo_dir)], check=True)
            subprocess.run(["git", "-C", str(repo_dir), "config", "user.email", "test@example.com"], check=True)
            subprocess.run(["git", "-C", str(repo_dir), "config", "user.name", "Tester"], check=True)
            (repo_dir / "main.py").write_text("print('v1')\n", encoding="utf-8")
            subprocess.run(["git", "-C", str(repo_dir), "add", "main.py"], check=True, capture_output=True)
            subprocess.run(["git", "-C", str(repo_dir), "commit", "-m", "init"], check=True, capture_output=True)
            # Leave uncommitted dirty changes
            (repo_dir / "main.py").write_text("print('v2')\n", encoding="utf-8")
            (repo_dir / "draft.md").write_text("wip\n", encoding="utf-8")

            store = KaneoStore(data_dir=root / "data", seed_demo=False, sync_agy=False)
            p1 = store.create_project(name="后端核心", key="API", workspace_path=str(repo_dir))
            t_over = store.create_task(project_id=p1["id"], title="修复线上超时告警", priority="urgent", due_date=iso(-2), estimate_minutes=45)
            t_due = store.create_task(project_id=p1["id"], title="提交版本发布说明", priority="high", due_date=iso(0), estimate_minutes=30)
            t_soon = store.create_task(project_id=p1["id"], title="准备明天的联调评审", priority="medium", due_date=iso(1), estimate_minutes=25)
            t_low = store.create_task(project_id=p1["id"], title="顺手整理旧笔记", status="backlog", priority="low")

            res = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_morning_brief", "arguments": {"top_n": 3}}},
            )
            self.assertFalse(res.get("isError", False))
            brief = res["structuredContent"]
            self.assertEqual(len(brief["recommended"]), 3)
            self.assertEqual(brief["recommended"][0]["id"], t_over["id"])
            self.assertEqual(brief["recommended"][1]["id"], t_due["id"])
            self.assertEqual(brief["summary"]["overdue"], 1)
            self.assertEqual(brief["summary"]["dirty_repo_count"], 1)
            self.assertEqual(brief["dirty_repos"][0]["dirty_count"], 2)
            self.assertIn(t_over["task_key"], brief["agent_prompt"])
            self.assertIn("未提交", brief["agent_prompt"])

            # Adopt overdue + backlog tasks via board_app_morning_brief
            applied = handle_message(
                store,
                {
                    "method": "tools/call",
                    "params": {
                        "name": "board_app_morning_brief",
                        "arguments": {"apply_task_ids": [t_over["id"], t_low["id"]], "return_project_id": p1["id"]},
                    },
                },
            )["structuredContent"]
            self.assertEqual(applied["morning_apply_result"]["applied"], 2)
            t_over_after = store.get_task(t_over["id"])
            t_low_after = store.get_task(t_low["id"])
            self.assertEqual(t_over_after["due_date"], iso(0))
            self.assertEqual(t_over_after["planned_today"], iso(0))
            self.assertEqual(t_low_after["status"], "todo")
            self.assertEqual(t_low_after["planned_today"], iso(0))
            self.assertEqual(t_soon["task_key"], "API-3")

    def test_project_archiving_excludes_global_today_and_protects_inbox(self) -> None:
        from datetime import date

        today_iso = date.today().isoformat()
        with tempfile.TemporaryDirectory() as td:
            store = KaneoStore(data_dir=Path(td), seed_demo=False, sync_agy=False)
            p_act = store.create_project(name="活跃项目", key="ACT")
            p_old = store.create_project(name="已完成旧项目", key="OLD")
            store.create_task(project_id=p_act["id"], title="当前任务", due_date=today_iso)
            store.create_task(project_id=p_old["id"], title="历史未关闭项", due_date=today_iso)

            # Archive p_old via MCP tool
            arch_res = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_archive_project", "arguments": {"project_id": p_old["id"], "archived": True}}},
            )
            self.assertFalse(arch_res.get("isError", False))
            self.assertTrue(arch_res["structuredContent"]["project"]["archived"])

            # Global __all__ list and snapshot exclude archived tasks, while explicit single-project view still shows them
            global_tasks = store.list_tasks(project_id=ALL_PROJECTS_ID)
            self.assertEqual(len(global_tasks), 1)
            self.assertEqual(global_tasks[0]["project_id"], p_act["id"])

            old_tasks = store.list_tasks(project_id=p_old["id"])
            self.assertEqual(len(old_tasks), 1)

            snap = store.get_snapshot(project_id=ALL_PROJECTS_ID)
            self.assertEqual(snap["total_stats"]["total"], 1)
            self.assertEqual(snap["today_stats"]["today"], 1)

            # Inbox cannot be archived
            store.ensure_inbox_project()
            err = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_archive_project", "arguments": {"project_id": INBOX_PROJECT_ID, "archived": True}}},
            )
            self.assertTrue(err.get("isError"))

            # Unarchive via app tool restores tasks into global scope
            unarch = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_app_save_project", "arguments": {"action": "unarchive", "project_id": p_old["id"]}}},
            )["structuredContent"]
            self.assertFalse(unarch["saved_project"]["archived"])
            self.assertEqual(len(store.list_tasks(project_id=ALL_PROJECTS_ID)), 2)

    def test_rolling_backup_custom_sync_dir_pruning_and_safe_restore(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            data_dir = root / "data"
            sync_dir = root / "icloud_sync"
            outside_file = root / "outside.db"
            outside_file.write_text("not-allowed", encoding="utf-8")

            store = KaneoStore(data_dir=data_dir, seed_demo=False, sync_agy=False)
            p = store.create_project(name="重要科研", key="RES")
            store.create_task(project_id=p["id"], title="关键实验记录")

            # Seed fake older auto backups to verify retention pruning
            bdir = data_dir / "backups"
            for day_idx in range(1, 6):
                (bdir / f"agy_board-auto-2026-01-0{day_idx}.db").write_bytes(b"old")

            # Configure sync dir & keep_days=2, then trigger manual backup via MCP
            cfg = handle_message(
                store,
                {
                    "method": "tools/call",
                    "params": {
                        "name": "board_backup",
                        "arguments": {"action": "configure", "auto_enabled": True, "keep_days": 2, "custom_dir": str(sync_dir)},
                    },
                },
            )["structuredContent"]
            self.assertEqual(cfg["backup_keep_days"], 2)
            self.assertEqual(cfg["backup_sync_dir"], str(sync_dir))

            created = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_backup", "arguments": {"action": "create"}}},
            )["structuredContent"]
            self.assertTrue(created["created"])
            self.assertTrue(Path(created["path"]).is_file())
            self.assertTrue((sync_dir / "agy-board-latest.json").is_file())
            self.assertLessEqual(len(list(bdir.glob("agy_board-auto-*.db"))), 2)

            # Mutate state after backup, then restore SQLite snapshot safely
            store.create_task(project_id=p["id"], title="误操作新增任务")
            self.assertEqual(len(store.list_tasks(project_id=p["id"])), 2)

            # Reject arbitrary path outside allowed backup directories
            bad_restore = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_backup", "arguments": {"action": "restore", "backup_path": str(outside_file)}}},
            )
            self.assertTrue(bad_restore.get("isError"))

            # Valid SQLite restore recovers original 1 task and creates pre-restore safety snapshot
            restored = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_backup", "arguments": {"action": "restore", "backup_path": created["path"]}}},
            )["structuredContent"]
            self.assertTrue(restored["restored"])
            self.assertTrue(Path(restored["safety_backup"]).is_file())
            self.assertEqual(len(store.list_tasks(project_id=p["id"])), 1)
            self.assertEqual(store.list_tasks(project_id=p["id"])[0]["title"], "关键实验记录")

            # Valid JSON sync-dir restore also works cleanly
            restored_json = store.restore_backup(str(sync_dir / "agy-board-latest.json"))
            self.assertTrue(restored_json["restored"])
            self.assertEqual(restored_json["format"], "json")
            self.assertEqual(restored_json["tasks"], 1)

    def test_explicit_on_demand_todo_markdown_writeback_and_external_links(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            ws_dir = root / "workspace"
            ws_dir.mkdir()
            todo_md = ws_dir / "TODO.md"
            todo_md.write_text(
                "# Roadmap\n- [ ] 实现缓存预热脚本 (2026-12-08)\n- [x] 初始化仓库结构\n",
                encoding="utf-8",
            )
            outside_md = root / "outside.md"
            outside_md.write_text("- [ ] 不允许越界写入\n", encoding="utf-8")

            store = KaneoStore(data_dir=root / "data", seed_demo=False, sync_agy=False)
            proj = store.create_project(name="工具链", key="CLI", workspace_path=str(ws_dir))

            # Scan & import TODOs
            scan = store.scan_project_workspace(proj["id"])
            imp = store.import_workspace_todos(proj["id"], scan["todos"])
            self.assertEqual(imp["imported"], 2)
            t1 = imp["tasks"][0]
            self.assertIsNotNone(t1["source_todo"])

            # Verify external_links normalization (kind inference + XSS blocking) & JSON roundtrip
            t1 = store.update_task(
                t1["id"],
                {
                    "status": "done",
                    "external_links": [
                        {"title": "PR #42", "url": "https://github.com/BiMenta/agy-board/pull/42"},
                        {"title": "恶意链接", "url": "javascript:alert(1)"},
                        {"url": "https://docs.google.com/document/d/demo"},
                    ],
                },
            )
            self.assertEqual(len(t1["external_links"]), 2)
            self.assertEqual(t1["external_links"][0]["kind"], "pr")
            self.assertEqual(t1["external_links"][1]["kind"], "doc")

            # Confirm completing task did NOT silently mutate TODO.md!
            self.assertIn("- [ ] 实现缓存预热脚本", todo_md.read_text(encoding="utf-8"))

            # Shift line numbers in TODO.md to verify fuzzy fallback match
            todo_md.write_text(
                "# Roadmap\n\n> 新增说明行\n\n- [ ] 实现缓存预热脚本 (2026-12-08)\n- [x] 初始化仓库结构\n",
                encoding="utf-8",
            )

            # Explicit on-demand MCP write-back flips checkbox to [x]
            sync_res = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_sync_todo_file", "arguments": {"task_id": t1["task_key"]}}},
            )
            self.assertFalse(sync_res.get("isError", False))
            payload = sync_res["structuredContent"]
            self.assertTrue(payload["updated"])
            self.assertEqual(payload["line_no"], 5)
            self.assertIn("- [x] 实现缓存预热脚本 (2026-12-08)", todo_md.read_text(encoding="utf-8"))

            # Second sync is an idempotent no-op
            sync_again = store.sync_task_to_source_markdown(t1["id"])
            self.assertFalse(sync_again["updated"])
            self.assertTrue(sync_again["already_synced"])

            # Security check: reject source_todo pointing outside project workspace
            t_out = store.create_task(
                project_id=proj["id"],
                title="不允许越界写入",
                status="done",
                source_todo={"file": str(outside_md), "relative_file": "outside.md", "line_no": 1},
            )
            out_res = handle_message(
                store,
                {"method": "tools/call", "params": {"name": "board_sync_todo_file", "arguments": {"task_id": t_out["id"]}}},
            )
            self.assertTrue(out_res.get("isError"))
            self.assertIn("- [ ] 不允许越界写入", outside_md.read_text(encoding="utf-8"))

    def test_launcher_stdio_roundtrip(self) -> None:
        launcher = ROOT / "bin" / "agy-board-server"
        req = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}) + "\n"
        proc = subprocess.run(
            [str(launcher), "--data-dir", self.tmp.name],
            input=req,
            text=True,
            capture_output=True,
            timeout=10,
            check=True,
        )
        reply = json.loads(proc.stdout.strip().splitlines()[0])
        self.assertEqual(reply["id"], 1)
        self.assertEqual(reply["result"]["serverInfo"]["name"], "agy-board")


if __name__ == "__main__":
    unittest.main()
