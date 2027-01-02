"""Runs one test case. run.py starts it, sends the settings as one line on standard input and reads the result from standard output."""

import json
import sys
from collections.abc import Callable
from dataclasses import asdict

from rig import faults, hostile, performance, selftest
from rig.bench import Bench, CaseResult

CASES: dict[str, Callable[[Bench], CaseResult]] = {
    "TC-00": selftest.self_test,
    "TC-01": performance.integrity,
    "TC-02": performance.throughput,
    "TC-03": performance.mission_load,
    "TC-04": performance.overload,
    "TC-05": performance.scaling,
    "TC-06": performance.history,
    "TC-07": faults.fault_matrix,
    "TC-07D": faults.disk_full,
    "TC-07L": faults.long_outage,
    "TC-08": faults.clocks,
    "TC-09": hostile.robustness,
    "TC-10": faults.alarm_flood,
    "TC-11": hostile.access_control,
    "TC-12": performance.soak,
}

if __name__ == "__main__":
    spec = json.loads(sys.stdin.readline())
    result = CASES[spec["case"]](Bench(spec))
    print(json.dumps({"result": asdict(result)}), flush=True)
