"""Unit and MCP protocol tests for the Antigravity Kaneo Board plugin."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.mcp_server import AUXPANE_URI, MIME_MCP_APP, WORKSPACE_URI, handle_message
from server.store import KaneoStore


class KaneoStoreAndMcpTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.store = KaneoStore(data_dir=Path(self.tmp.name), seed_demo=True)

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

        # Subpath matching
        sub = self.store.find_project_for_workspace("/Users/bi/Desktop/Bi_CV/sections")
        self.assertIsNotNone(sub)
        self.assertEqual(sub["id"], proj["id"])

        # Task creation with workspace_path lands in matched project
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

        # Import Markdown checklist into new project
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

    def test_mcp_protocol_entrypoints_and_resources(self) -> None:
        init = handle_message(self.store, {"method": "initialize", "params": {"protocolVersion": "2025-03-26"}})
        self.assertIn("tools", init["capabilities"])
        self.assertIn("resources", init["capabilities"])

        tools = handle_message(self.store, {"method": "tools/list"})["tools"]
        by_name = {t["name"]: t for t in tools}

        # Verify global and aux_pane entrypoints
        ws_meta = by_name["kaneo_open_workspace"]["_meta"]
        self.assertEqual(ws_meta["ui"]["resourceUri"], WORKSPACE_URI)
        self.assertEqual(ws_meta["com.google.antigravity/ui"]["entrypoints"][0]["type"], "global")

        aux_meta = by_name["kaneo_open_panel"]["_meta"]
        self.assertEqual(aux_meta["ui"]["resourceUri"], AUXPANE_URI)
        self.assertEqual(aux_meta["com.google.antigravity/ui"]["entrypoints"][0]["type"], "aux_pane")

        # Verify app-only visibility
        self.assertEqual(by_name["kaneo_app_save_task"]["_meta"]["ui"]["visibility"], ["app"])

        # Verify empty-arg entrypoint launch works
        call_res = handle_message(
            self.store,
            {"method": "tools/call", "params": {"name": "kaneo_open_workspace", "arguments": {}}},
        )
        self.assertFalse(call_res.get("isError", False))
        self.assertIn("projects", call_res["structuredContent"])

        # Verify built single-file UI resources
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
