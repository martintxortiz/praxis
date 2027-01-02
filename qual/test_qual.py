"""These tests check qualification verdicts without starting any containers."""

import http.client
import json
import math
import tempfile
import time
import unittest
import zlib
from pathlib import Path
from typing import Any
from unittest.mock import Mock, patch

import run
from rig.bench import Answer, Client, CommandReport
from rig.checks import summary


def _result(requirements: dict[str, list[float]]) -> dict[str, Any]:
    return {"requirements": requirements, "inconclusive": {}}


def _verdict(cases: dict[str, Any], requirement: str) -> dict[str, Any]:
    return next(item for item in run.verdicts(cases) if item["id"] == requirement)


class PartsOfTc07(unittest.TestCase):
    """Each requirement needs the results of the cases that measure it."""

    def test_one_part_alone_does_not_pass(self) -> None:
        found = _verdict({"TC-07D": _result({"ST-02": [5.0], "RB-03": [0]})}, "ST-02")
        self.assertEqual(found["verdict"], "inconclusive")
        self.assertEqual(found["missing"], ["TC-07", "TC-07L"])

    def test_every_part_run_passes(self) -> None:
        cases = {name: _result({"ST-02": [5.0]}) for name in ("TC-07", "TC-07D", "TC-07L")}
        self.assertEqual(_verdict(cases, "ST-02")["verdict"], "pass")

    def test_a_requirement_that_only_one_part_measures_passes(self) -> None:
        self.assertEqual(_verdict({"TC-07D": _result({"RB-03": [0]})}, "RB-03")["verdict"], "pass")
        self.assertEqual(_verdict({"TC-07": _result({"DI-03": [0]})}, "DI-03")["verdict"], "pass")

    def test_a_case_without_its_measurement_does_not_count(self) -> None:
        cases = {"TC-07": _result({"ST-02": [5.0]}), "TC-07D": _result({"ST-02": [5.0]}), "TC-07L": _result({})}
        verdict = _verdict(cases, "ST-02")
        self.assertEqual((verdict["verdict"], verdict["missing"]), ("inconclusive", ["TC-07L"]))
        self.assertIn("TC-07L", run.matrix({"verdicts": [verdict]}))

    def test_a_failing_part_fails(self) -> None:
        cases = {"TC-07": _result({"ST-02": [5.0]}), "TC-07D": _result({"ST-02": [5.0]}), "TC-07L": _result({"ST-02": [90.0]})}
        self.assertEqual(_verdict(cases, "ST-02")["verdict"], "fail")


class CampaignTests(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.version = Mock(commit="abc", images={}, origin="local")
        self.version.digests.return_value = {}
        self.guard = Mock(lowest_memory_mb=100, disturbances=[])
        self.earlier = {
            "commit": "abc", "profile": "smoke", "has_caps": True, "settings": run.CONFIG["profile"]["smoke"],
            "disturbances": [], "cases": {"TC-03": _result({"PF-01": [1.0]}) | {"metrics": {"viewer_p99_ms": [1.0]}}},
        }
        self.enterContext(patch.object(run, "describe_host", return_value={}))
        self.enterContext(patch.object(run, "log"))
        self.enterContext(patch.object(run, "Meter"))

    def test_keep_rejects_a_different_profile(self) -> None:
        with self.assertRaises(ValueError):
            run.campaign(self.version, "standard", ["TC-03"], self.folder, self.guard, earlier=self.earlier)

    def test_an_interrupted_rerun_replaces_the_saved_verdict(self) -> None:
        file = self.folder / "results.json"
        matrix = self.folder / "matrix.md"
        file.write_text(json.dumps(self.earlier))
        matrix.write_text(run.matrix({"verdicts": run.verdicts(self.earlier["cases"])}))
        with patch.object(run, "Stack", side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
            run.campaign(self.version, "smoke", ["TC-03"], self.folder, self.guard, earlier=self.earlier)
        result = json.loads(file.read_text())
        self.assertNotIn("TC-03", result["cases"])
        self.assertIn("TC-03", result["errors"])
        self.assertNotIn("viewer_p99_ms", result["metrics"])
        self.assertEqual(matrix.read_text(), run.matrix(result))

    def test_a_failed_rerun_cannot_reuse_a_pass(self) -> None:
        with patch.object(run, "Stack", side_effect=RuntimeError("Could not start")):
            result = run.campaign(self.version, "smoke", ["TC-03"], self.folder, self.guard, earlier=self.earlier)
        self.assertIn("TC-03", result["errors"])
        self.assertEqual(_verdict(result["cases"], "PF-01")["verdict"], "inconclusive")
        self.assertNotIn("viewer_p99_ms", result["metrics"])

    def test_a_failed_entry_check_stops_the_campaign_and_records_the_failure(self) -> None:
        self.earlier["entry_checks"] = {"api": {"passes": True}}
        with patch.object(run, "entry_checks", side_effect=RuntimeError("Entry failed")), self.assertRaises(RuntimeError):
            run.campaign(self.version, "smoke", ["TC-00"], self.folder, self.guard, earlier=self.earlier)
        result = json.loads((self.folder / "results.json").read_text())
        self.assertNotIn("entry_checks", result)
        self.assertEqual(result["errors"]["TC-00"], "Entry failed")
        self.assertIn("TC-03", result["cases"])


class CommandTests(unittest.TestCase):
    def test_unanswered_commands_stay_in_the_percentile(self) -> None:
        success = Answer(200, b'{"outcome":"succeeded"}', 0.0, {})
        for fault in (
            http.client.RemoteDisconnected("Connection closed"),
            EOFError("Truncated gzip response"),
            zlib.error("Invalid compressed data"),
            Answer(409, b"Device offline", 0.0, {}),
            Answer(200, b'{"outcome":"unknown"}', 0.0, {}),
            Answer(200, b"{}", 0.0, {}),
            Answer(200, b"invalid", 0.0, {}),
        ):
            with self.subTest(fault=fault), patch.object(Client, "request", side_effect=[success] * 50 + [fault]):
                report = CommandReport()
                client = Client()
                for _ in range(51):
                    report.send(client, "q3_command_0", time.time())
                stats = summary([value for _, value in report.times])
                self.assertEqual((stats["count"], stats["p99"]), (51, math.inf))
                self.assertTrue(math.isfinite(stats["p50"]))
                self.assertEqual(report.problems.total(), 1)

    def test_a_device_failure_is_an_answer(self) -> None:
        report = CommandReport()
        with patch.object(Client, "request", return_value=Answer(200, b'{"outcome":"failed"}', 0.0, {})):
            report.send(Client(), "q3_command_0", time.time())
        self.assertTrue(math.isfinite(report.times[0][1]))
        self.assertEqual(report.problems, {"outcome failed": 1})


if __name__ == "__main__":
    unittest.main()
