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
from server.store import ALL_PROJECTS_ID, KaneoStore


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
        self.assertEqual(parsed["schema"], "antigravity-kaneo-board/v1")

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

    def test_mcp_protocol_entrypoints_and_resources(self) -> None:
        init = handle_message(self.store, {"method": "initialize", "params": {"protocolVersion": "2025-03-26"}})
        self.assertIn("tools", init["capabilities"])
        self.assertIn("resources", init["capabilities"])

        tools = handle_message(self.store, {"method": "tools/list"})["tools"]
        by_name = {t["name"]: t for t in tools}

        ws_meta = by_name["kaneo_open_workspace"]["_meta"]
        self.assertEqual(ws_meta["ui"]["resourceUri"], WORKSPACE_URI)
        self.assertEqual(ws_meta["com.google.antigravity/ui"]["entrypoints"][0]["type"], "global")

        aux_meta = by_name["kaneo_open_panel"]["_meta"]
        self.assertEqual(aux_meta["ui"]["resourceUri"], AUXPANE_URI)
        self.assertEqual(aux_meta["com.google.antigravity/ui"]["entrypoints"][0]["type"], "aux_pane")

        self.assertIn("kaneo_sync_projects", by_name)
        self.assertIn("kaneo_scan_workspace", by_name)
        self.assertEqual(by_name["kaneo_app_save_task"]["_meta"]["ui"]["visibility"], ["app"])

        call_res = handle_message(
            self.store,
            {"method": "tools/call", "params": {"name": "kaneo_open_workspace", "arguments": {}}},
        )
        self.assertFalse(call_res.get("isError", False))
        self.assertIn("projects", call_res["structuredContent"])

        for uri in (WORKSPACE_URI, AUXPANE_URI):
            res = handle_message(self.store, {"method": "resources/read", "params": {"uri": uri}})
            item = res["contents"][0]
            self.assertEqual(item["mimeType"], MIME_MCP_APP)
            self.assertIn("<!doctype html>", item["text"].lower())
            self.assertLess(len(item["text"].encode("utf-8")), 10 * 1024 * 1024)

    def test_launcher_stdio_roundtrip(self) -> None:
        launcher = ROOT / "bin" / "kaneo-board-server"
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
        self.assertEqual(reply["result"]["serverInfo"]["name"], "kaneo-board")


if __name__ == "__main__":
    unittest.main()
