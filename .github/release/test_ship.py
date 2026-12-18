"""Offline receipt checks; never invokes a real dispatch."""
from argparse import Namespace
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import ship


class Receipts(unittest.TestCase):
    def setUp(self):
        self.s = dict(tag="v0.31.22", commit="a"*40, sha="b"*64, sri="sha512-test")
        self.s["gate"] = f"mac-v1:{self.s['commit']}:{self.s['sha']}"
        self.args = Namespace(tag=self.s["tag"], accept=None, run=None, rehearse=False,
                              pm_publish=False, pm_deploy=False, wait=0)

    def test_no_authority(self):
        with TemporaryDirectory() as tmp, patch.object(ship, "dispatch") as call:
            path = Path(tmp)/"state"
            ship.save(path, self.s)
            ship.ship(self.args, path)
            call.assert_not_called()

    def test_uncertain_dispatch_is_not_repeated(self):
        with TemporaryDirectory() as tmp, patch.object(ship, "dispatch") as call:
            path = Path(tmp)/"state"
            ship.save(path, dict(self.s, intent=True))
            with self.assertRaisesRegex(SystemExit, "unknown"):
                ship.ship(self.args, path)
            call.assert_not_called()

    def test_resume_verifies_existing_run_and_registry_only(self):
        with TemporaryDirectory() as tmp, patch.object(ship, "dispatch") as call, \
             patch.object(ship, "check_run", return_value=True), patch.object(ship, "registry") as reg:
            path = Path(tmp)/"state"
            ship.save(path, dict(self.s, intent=True, run=12))
            reg.return_value = {"versions":{"0.31.22":{"dist":{"integrity":"wrong"}}},
                                "dist-tags":{"latest":"0.31.22"}}
            with self.assertRaisesRegex(SystemExit, "integrity mismatch"):
                ship.ship(self.args, path)
            self.assertNotIn("published", json.loads(path.read_text()))
            reg.return_value["versions"]["0.31.22"]["dist"]["integrity"] = self.s["sri"]
            ship.ship(self.args, path)
            ship.ship(self.args, path)
            self.assertTrue(json.loads(path.read_text())["published"])
            call.assert_not_called()

    def test_skipped_publish_is_not_a_receipt(self):
        with patch.object(ship, "api") as api, patch.object(ship, "check_delivery_code"):
            api.side_effect = [dict(path=ship.WORKFLOW, head_branch="main", event="workflow_dispatch",
                                    run_attempt=1, head_repository=dict(full_name=ship.REPO),
                                    head_sha="a"*40, status="completed", conclusion="success"),
                               dict(jobs=[dict(name="verify", labels=["ubuntu-latest"], conclusion="success"),
                                          dict(name="publish", labels=["ubuntu-latest"], conclusion="skipped")])]
            with self.assertRaisesRegex(SystemExit, "not dry-run"):
                ship.check_run(dict(self.s, run=123))


if __name__ == "__main__":
    unittest.main()
