"""Plants one fault for each kind of check. A check that does not see its fault cannot be trusted."""

import time
from typing import Any

import compare
from rig.bench import Bench, CaseResult, Client, ask_host, log, measure
from rig.checks import percentile, trend
from rig.faults import run_fault
from rig.hostile import find_open_routes
from rig.mission import mission


def self_test(bench: Bench) -> CaseResult:
    """The second part of TC-00."""
    found: dict[str, Any] = {}

    devices = mission(bench.config["mission"], 0.2)
    clean = measure(bench, devices, viewers=1)
    bench.wait_until_stored()
    before = bench.integrity(clean.senders)
    with bench.database() as database:
        one = "(SELECT channel, time FROM sample WHERE channel = %s ORDER BY time OFFSET 7 LIMIT 1)"
        database.execute(f"DELETE FROM sample WHERE (channel, time) IN {one}", ("q0_1",))
        database.execute(f"UPDATE sample SET value = value + 1 WHERE (channel, time) IN {one}", ("q1_2",))
    planted = bench.integrity(clean.senders)
    found["integrity"] = {
        "without a fault": vars(before),
        "one sample deleted and one altered": vars(planted),
        "passes": before.wrong == 0 and planted.missing == 2 and planted.altered == 1,
    }

    bench.empty_samples()
    delayed = measure(bench, devices, viewers=1, delay=0.2)
    normal_ms, delayed_ms = (percentile(run.viewer_latencies(), 50) * 1000 for run in (clean, delayed))
    found["latency"] = {
        "median_ms": round(normal_ms, 1), "median_ms_with_200_ms_delay": round(delayed_ms, 1),
        "passes": abs(delayed_ms - normal_ms - 200) < 20,
    }  # fmt: skip

    def kill() -> None:
        ask_host("kill", part="api")

    def start() -> None:
        ask_host("start", part="api")

    bad = run_fault(bench, "a device that drops unsent frames", kill, 5, start, observe=20, drops_unsent=True)
    found["fault check"] = {"integrity": bad["integrity"], "passes": bad["integrity"]["missing"] > 0}

    opened = find_open_routes([("GET", "/health"), ("GET", "/users")], {"no credentials": (Client(), {})})
    found["access check"] = {"open": opened, "passes": len(opened) == 1 and "/health" in opened[0]}

    old, new = [100.0, 101, 99, 100, 102], [120.0, 121, 119, 120, 122]
    verdicts = [compare.judge("viewer_p99_ms", *pair, 0).verdict for pair in ((old, new), (new, old), (old, old))]
    found["comparison"] = {"verdicts": verdicts, "passes": verdicts == ["worse", "better", "same"]}

    times = [float(second) for second in range(60)]
    rising, flat = trend(times, [100 + second / 10 + second % 3 for second in range(60)]), trend(times, [100.0 + second % 3 for second in range(60)])
    found["trend"] = {"passes": rising.is_real and abs(rising.slope_per_second - 0.1) < 0.02 and not flat.is_real}

    for name, check in found.items():
        log(f"self test, {name}: {check}")
    failed = [name for name, check in found.items() if not check["passes"]]
    if failed:
        raise RuntimeError(f"The rig self test failed: {failed}. {[found[name] for name in failed]}")
    return CaseResult(details=found | {"finished": time.time()})
