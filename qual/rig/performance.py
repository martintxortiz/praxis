"""TC-01 to TC-06 and TC-12: integrity, throughput, latency, overload, scaling, history and the soak test."""

import math
import random
import statistics
import time
from collections.abc import Sequence
from dataclasses import replace
from typing import Any

from rig import viewer
from rig.bench import Bench, CaseResult, Client, Load, LoadResult, ask_host, log, measure, sleep_until, usage
from rig.checks import percentile, summary, trend
from rig.mission import Column, Device, Renderer, mission, rate, watched
from rig.probe import Probe
from rig.worker import Worker

GENERATOR_BUSY_PERCENT = 85  # Above this the generator may be the limit.


def _ms(seconds: Sequence[float], percent: float = 99) -> float:
    return round(percentile(seconds, percent) * 1000, 1)


def integrity(bench: Bench) -> CaseResult:
    """TC-01."""
    result = measure(bench, mission(bench.config["mission"]), viewers=5, with_commands=True)
    bench.wait_until_stored()
    found = bench.integrity(result.senders)
    with bench.database() as database:
        row = database.execute("SELECT hypertable_size('sample'), count(*) FROM sample").fetchone()
        assert row is not None
    never_acknowledged = sum(sender.samples_waiting for sender in result.senders)
    return CaseResult(
        requirements={"DI-01": [found.wrong], "DI-02": [found.unreported + max(0, never_acknowledged - found.reported)]},
        metrics={"stored_bytes_per_sample": [round(row[0] / row[1], 1)]},
        details={"integrity": vars(found), "load": result.describe()},
    )


def _shape(bench: Bench, shape: str, factor: float) -> list[Device]:
    if shape == "mission":
        return mission(bench.config["mission"], factor)
    spec = bench.config["shape"][shape]
    columns = (Column(shape, spec["channels"]),)
    return [Device(3_100_000_001, max(1, round(1e6 / (spec["rate_hz"] * factor))), spec["samples_per_frame"], columns)]


def _step(bench: Bench, shape: str, factor: float) -> dict[str, Any]:
    """Tries one rate. PROGRAM.md, "Sustained rate", has the conditions."""
    bench.empty_samples()
    devices = _shape(bench, shape, factor)
    running = Load(bench, devices, drain_seconds=20)
    begin = running.start + bench.profile["warmup_seconds"]
    end = begin + bench.profile["measure_seconds"]
    while time.time() < end + 0.5 and not running.overflowing(4):
        time.sleep(0.2)
    was_stopped = time.time() < end
    result = running.stop(begin, min(end, time.time()))
    used = usage(result) if not was_stopped else {}

    due = sorted((at, value) for r in result.senders for at, value in r.acknowledgements if begin <= at < end)
    third = max(1, len(due) // 3)
    first, last = (statistics.median([value for _, value in part] or [math.inf]) for part in (due[:third], due[-third:]))
    reasons = []
    if was_stopped or result.latest_queue() >= 2 * rate(devices):
        reasons.append("the queue holds more than 2 seconds of data")
    if percentile(result.acknowledgements(), 99) >= 2:
        reasons.append("the acknowledgement latency is over 2 seconds")
    if last > 2 * first + 0.2:
        reasons.append("the acknowledgement latency grows")
    if result.disconnections():
        reasons.append("a device lost its connection")
    is_valid = result.late_frames_percent() <= 1
    step = {
        "factor": round(factor, 4),
        "is_sustained": not reasons,
        "is_valid": is_valid,
        "reasons": reasons,
        "usage": used,
        **result.describe(),
    }
    log(f"{shape} x{factor:.3f} {step['samples_per_second']}/s {'sustained' if not reasons else reasons} late {step['generator_late_frames_percent']}%")
    return step


def search(bench: Bench, shape: str, repetitions: int) -> dict[str, Any]:
    """Finds the highest sustained rate to within 5%, once per repetition."""
    steps: list[dict[str, Any]] = []
    best: list[dict[str, Any]] = []
    guess = 2.0
    for _ in range(repetitions):
        low, high = 0.0, math.inf
        factor = guess
        while True:
            step = _step(bench, shape, factor)
            steps.append(step)
            if step["is_sustained"]:
                low, found = factor, step
            else:
                high = factor
            if low and high / low <= 1.05:
                break
            if not low and factor < 0.05:
                raise RuntimeError(f"Praxis does not sustain any rate of {shape}")
            # The first search doubles or halves. A later one starts at the earlier result and moves in small steps.
            stride = 1.05 if best else 2.0
            factor = math.sqrt(low * high) if low and high < math.inf else factor * stride if low else factor / stride
        best.append(found)
        guess = low
    return {"best": best, "steps": steps}


def throughput(bench: Bench) -> CaseResult:
    """TC-02."""
    result = CaseResult()
    for shape in bench.profile["search_shapes"]:
        found = search(bench, shape, bench.profile["search_repetitions"])
        rates = [float(step["samples_per_second"]) for step in found["best"]]
        name = "sustained_samples_per_second" if shape == "mission" else f"sustained_{shape}_samples_per_second"
        result.metrics[name] = rates
        result.details[shape] = found
        if shape == "mission":
            result.requirements["PF-02"] = rates
            result.details["sustained_factor"] = statistics.median(step["factor"] for step in found["best"])
        # The step above the best rate decides the result, so a slow generator there makes the limit unknown.
        if any(not step["is_valid"] for step in found["steps"] if not step["is_sustained"]):
            result.details[f"{shape}_generator_was_late"] = True
            if shape == "mission" and min(rates) < bench.limits["PF-02"]:
                result.inconclusive["PF-02"] = "the generator was late in a step that failed"
    return result


def mission_load(bench: Bench) -> CaseResult:
    """TC-03."""
    result = CaseResult(details={"repetitions": []})
    for name in ("PF-01", "PF-03", "PF-04"):
        result.requirements[name] = []
    metrics: dict[str, list[float]] = {}
    for number in range(bench.profile["repetitions"]):
        bench.empty_samples()
        run = measure(bench, mission(bench.config["mission"]), viewers=bench.config["mission"]["viewers"]["count"], with_commands=True)
        used = usage(run)
        described = run.describe()
        result.details["repetitions"].append(described | {"usage": used})
        result.requirements["PF-01"].append(described["viewer_ms"]["p99"])
        result.requirements["PF-03"].append(max(used["cpu_percent"], used["memory_percent"]["db"], used["memory_percent"]["api"]))
        result.requirements["PF-04"].append(described["command_ms"]["p99"])
        values = {
            f"{kind}_{percent}_ms": described[f"{kind}_ms"][percent]
            for kind in ("viewer", "acknowledgement", "command")
            for percent in ("p50", "p99", "p99.9", "max")
        }
        values |= {"cpu_percent": used["cpu_percent"], "db_memory_mb": used["memory_mb"]["db"], "api_memory_mb": used["memory_mb"]["api"]}
        for name, value in values.items():
            metrics.setdefault(name, []).append(value)
        if run.late_frames_percent() > 1:
            result.inconclusive["PF-01"] = "the generator was late"
        log(f"mission {number + 1}: viewer p99 {described['viewer_ms']['p99']} ms, processors {used['cpu_percent']}%")
    result.metrics = metrics
    return result


def _sustained_factor(bench: Bench) -> float:
    known = bench.known.get("TC-02", {}).get("details", {}).get("sustained_factor")
    return float(known) if known else float(search(bench, "mission", 1)["best"][0]["factor"])


def _recovery(result: LoadResult, base: Sequence[Device], ended: float) -> dict[str, float]:
    """Seconds from the end of the overload until the last late frame of the steady devices has arrived.

    A frame that never got its acknowledgement never arrived, so storage did not recover.
    """
    ids = {device.id for device in base}
    acknowledged = [point for r in result.senders if r.device.id in ids for point in r.acknowledgements]
    seen = [point for report in result.viewers for point in report.latencies]
    stopped = result.end
    late_ack = [due + value for due, value in acknowledged if value > 2 and ended <= due < stopped]
    late_view = [due + value for due, value in seen if value > 0.5 and ended <= due < stopped]
    is_stuck = any(r.samples_waiting for r in result.senders)
    return {
        "storage": math.inf if is_stuck else round(max(late_ack, default=ended) - ended, 1),
        "viewers": round(max(late_view, default=ended) - ended, 1),
    }


def _overload(bench: Bench, factor: float, phases: Sequence[tuple[float, float]], recovery_seconds: float) -> dict[str, Any]:
    """Half of the sustained rate runs all the time. Extra devices raise the total for each phase of (multiple, seconds)."""
    bench.empty_samples()
    spec = bench.config["mission"]
    drain_seconds = 60 * bench.config["overload"]["drain_minutes"]
    before = ask_host("states")
    base = Load(bench, mission(spec, factor * 0.5), viewers=5, with_commands=True, drain_seconds=drain_seconds)
    begin = base.start + 5
    sleep_until(begin)
    extra: list[LoadResult] = []
    bursts: list[Load] = []
    for number, (multiple, seconds) in enumerate(phases):
        devices = mission(spec, factor * (multiple - 0.5), first_id=3_200_000_001 + 10 * number, name=f"burst{number}x")
        burst = Load(bench, devices, drain_seconds=drain_seconds)
        bursts.append(burst)
        sleep_until(burst.start + seconds)
        burst.end_sending()
    ended = time.time()
    begin_overload = bursts[0].start
    extra = [burst.stop(burst.start, ended) for burst in bursts]  # Waits until the extra devices have delivered everything.
    drained = time.time()
    sleep_until(max(ended + recovery_seconds, drained + 10))
    result = base.stop(begin, time.time() - 1)
    bench.wait_until_stored(300)
    after = ask_host("states")
    senders = [*result.senders, *(r for run in extra for r in run.senders)]
    found = bench.integrity(senders)
    never = sum(sender.samples_waiting for sender in senders)
    with bench.database() as database:
        row = database.execute("SELECT count(*) FROM sample").fetchone()
        assert row is not None
        stored = row[0]
    commands = [value for at, value in result.commands.times if begin_overload <= at]
    highest_queue = max((samples for run in (result, *extra) for _, samples in run.queue), default=0)
    log(f"overload {phases}: recovery {_recovery(result, base.devices, ended)}, drained after {drained - ended:.0f} s")
    return {
        "phases": [{"multiple": multiple, "seconds": seconds} for multiple, seconds in phases],
        "integrity": vars(found) | {"still_waiting_in_devices": never, "stored": stored},
        "recovery_seconds": _recovery(result, base.devices, ended),
        "extra_devices_drained_after_seconds": round(drained - ended, 1),
        "command_ms": summary(commands),
        "command_problems": dict(result.commands.problems.most_common(5)),
        "viewer_ms_during_overload": summary([value for r in result.viewers for at, value in r.latencies if begin_overload <= at < ended]),
        "highest_queue_samples": highest_queue,
        "device_disconnections": [reason for run in (result, *extra) for reason in run.disconnections()][:10],
        "usage": ask_host("usage", begin=begin_overload, end=drained),
        "processes_killed": sum(after[name]["restarts"] - before[name]["restarts"] + after[name]["kills"] - before[name]["kills"] for name in after),
    }


def overload(bench: Bench) -> CaseResult:
    """TC-04. The burst is short enough that a perfect system can store its backlog within 60 seconds. The flood fills the queue."""
    factor = _sustained_factor(bench)
    seconds = bench.config["overload"]
    burst = _overload(bench, factor, [(2, seconds["burst_seconds"]), (3, seconds["burst_seconds"])], 70)
    flood = _overload(bench, factor, [(2, seconds["flood_seconds"]), (3, seconds["flood_seconds"])], 30)
    runs = (burst, flood)
    undelivered = sum(run["integrity"]["still_waiting_in_devices"] for run in runs)
    return CaseResult(
        requirements={
            "DI-01": [sum(run["integrity"]["missing"] + run["integrity"]["altered"] for run in runs)],
            # A sample that still waits in its device is late and not lost, so the details count it apart.
            "DI-02": [sum(max(0, run["integrity"]["missing"] - run["integrity"]["reported"]) for run in runs)],
            "PF-04": [max(run["command_ms"]["p99"] for run in runs)],
            # The flood may take longer than 60 seconds, but a backlog that never drains is no recovery.
            "ST-03": [math.inf if undelivered else max(burst["recovery_seconds"].values())],
            "ST-04": [sum(run["processes_killed"] for run in runs)],
        },
        metrics={
            "burst_recovery_seconds": [max(burst["recovery_seconds"].values())],
            "flood_drain_seconds": [flood["extra_devices_drained_after_seconds"]],
        },
        details={"sustained_factor": factor, "burst": burst, "flood": flood},
        inconclusive={"DI-02": f"{undelivered} samples still waited in the devices when the rig stopped waiting"} if undelivered else {},
    )


def scaling(bench: Bench) -> CaseResult:
    """TC-05. Viewers at the mission profile, then a growing channel tree."""
    limit = bench.limits["PF-01"]
    steps: list[dict[str, Any]] = []
    passed = 0
    inconclusive = {}
    for viewers in bench.config["scaling"]["viewers"]:
        bench.empty_samples()
        run = measure(bench, mission(bench.config["mission"]), viewers=viewers, viewer_processes=2)
        used = usage(run)
        p99 = _ms(run.viewer_latencies())
        steps.append({"viewers": viewers, "viewer_ms": run.describe()["viewer_ms"], "usage": used})
        log(f"{viewers} viewers: p99 {p99} ms, generator {used['rig_cpu_percent']}%")
        if used["rig_cpu_percent"] > GENERATOR_BUSY_PERCENT:
            steps[-1]["generator_was_busy"] = True
            if p99 > limit and passed < bench.limits["PF-07"]:
                inconclusive["PF-07"] = "the generator used its processors fully"
        if p99 > limit:
            break
        passed = viewers

    trees: list[dict[str, Any]] = []
    known = 0
    at_10000 = math.inf
    for total in bench.config["scaling"]["channels"]:
        _register(bench, known, total)
        known = total
        first = bench.client.request("GET", "/nodes?tree=Channels")
        listed = sum(node["type"] == "DATA" for node in first.json()) if first.status == 200 else 0
        loads = [(answer.status, answer.seconds) for answer in (bench.client.request("GET", "/nodes?tree=Channels") for _ in range(50))]
        if any(status != 200 for status, _ in loads) or listed < total:
            trees.append({"channels": total, "listed": listed, "statuses": sorted({status for status, _ in loads})})
            break
        times = [seconds for _, seconds in loads]
        trees.append({"channels": total, "tree_ms": summary(times), "bytes": len(first.body)})
        log(f"{total} channels: tree p99 {_ms(times)} ms")
        if total == 10_000:
            at_10000 = _ms(times)
        if _ms(times) > bench.limits["PF-08"]:
            break
    return CaseResult(
        requirements={"PF-07": [passed], "PF-08": [at_10000]},
        metrics={"viewers_within_latency_limit": [passed], "tree_load_p99_ms_at_10000_channels": [at_10000]},
        details={"viewers": steps, "trees": trees},
        inconclusive=inconclusive,
    )


def _register(bench: Bench, first: int, last: int) -> None:
    """Defines channels `first` to `last` with one sample each. One device holds up to 1,000 of them."""
    devices = [
        Device(3_300_000_001 + start // 1000, 1_000_000, 1, (Column(f"tree{start}", min(1000, last - start)),))
        for start in range(first, last, 1000)
    ]
    running = Load(bench, devices)
    sleep_until(running.start + 0.5)
    result = running.stop(running.start, time.time())
    if any(report.frames_acknowledged == 0 for report in result.senders):
        raise RuntimeError("Praxis did not store the new channels")


def history(bench: Bench) -> CaseResult:
    """TC-06. The database holds past days, compressed as TimescaleDB does it after one day. Its caches are warm."""
    profile = bench.profile
    channels, days = profile["history_channels"], profile["history_days"]
    per_day = profile["history_samples"] // channels // days
    first = (int(time.time()) // 86_400 - days) * 86_400  # The newest day is yesterday. It stays uncompressed.
    loaded = time.monotonic()
    with bench.database() as database:
        for day in range(days):
            start = first + day * 86_400
            database.execute(
                """INSERT INTO sample (time, channel, value, device)
                   SELECT to_timestamp(%s) + n * (%s / %s::float8) * interval '1 second', 'aged_' || channel, 50 + 10 * sin(n / 500.0) + random(), '3400000001'
                   FROM generate_series(0, %s - 1) AS n, generate_series(0, %s - 1) AS channel""",
                (start, 86_400, per_day, per_day, channels),
            )
            if day < days - 1:
                database.execute(
                    "SELECT compress_chunk(chunk, if_not_compressed => true) FROM show_chunks('sample', older_than => to_timestamp(%s)) AS chunk",
                    (start + 86_400,),
                )
            log(f"history day {day + 1} of {days}")
        database.execute("ANALYZE sample")
        database.execute("CHECKPOINT")
        sizes = database.execute(
            "SELECT hypertable_size('sample'), count(*) FILTER (WHERE is_compressed), count(*) FROM timescaledb_information.chunks"
        ).fetchone()
    loaded = time.monotonic() - loaded

    random_numbers = random.Random(1)
    span = days * 86_400

    def query(raw: bool, number: int) -> tuple[float, int]:
        start, end = time.gmtime(first), time.gmtime(first + span)
        stamp = "%Y-%m-%dT%H:%M:%SZ"
        path = f"/channels/aged_{number % channels}/history?limit=10000"
        if raw:
            end = time.gmtime(first + random_numbers.uniform(0.2, 1) * span)
            path += f"&end={time.strftime(stamp, end)}"
        else:  # The web client asks for 400 steps. See web-client/features/channels/history.ts.
            path += f"&start={time.strftime(stamp, start)}&end={time.strftime(stamp, end)}&step={span / 400:.3f}"
        answer = bench.client.request("GET", path)
        return answer.seconds, len(answer.json()) if answer.status == 200 else -answer.status

    details: dict[str, Any] = {"rows": per_day * days * channels, "load_seconds": round(loaded), "bytes_and_chunks": sizes, "days": days}
    times: dict[str, list[float]] = {}
    inconclusive = {}
    for name, raw, minimum in (("history_chart", False, 200), ("history_raw", True, 10_000)):
        for number in range(channels):
            query(raw, number)  # Warm-up.
        answers = [query(raw, number) for number in range(profile["history_queries"])]
        failed = [size for _, size in answers if size < minimum]
        times[name] = [seconds if size >= minimum else math.inf for seconds, size in answers]
        details[name] = summary([seconds for seconds, _ in answers]) | {"failed": len(failed), "failures": failed[:3]}
        log(f"{name}: {details[name]}")
    if per_day * channels * days < 10_000 * channels:
        inconclusive["PF-06"] = "one channel has fewer than 10,000 samples"
    chart, raw_ms = _ms(times["history_chart"]), _ms(times["history_raw"])
    details["backfill"] = _backfill(bench, channels, first)
    return CaseResult(
        requirements={"PF-05": [chart], "PF-06": [raw_ms]},
        metrics={
            "history_chart_p50_ms": [_ms(times["history_chart"], 50)],
            "history_chart_p99_ms": [chart],
            "history_raw_p50_ms": [_ms(times["history_raw"], 50)],
            "history_raw_p99_ms": [raw_ms],
        },
        details=details,
        inconclusive=inconclusive,
    )


def _backfill(bench: Bench, channels: int, first: int) -> dict[str, Any]:
    """Sends samples of a past day into compressed chunks, as a device does after a long outage, while another device works.

    The second time each sample is there already, as after a connection that was lost before the acknowledgement.
    """
    healthy = Load(bench, mission(bench.config["mission"], 0.1)[:1], drain_seconds=20)
    sleep_until(healthy.start + 5)
    period_us = 60_000_000
    old = Device(3_400_000_001, period_us, 1000, (Column("aged", channels),))
    begin = time.time()
    renderer = Renderer(replace(old, start_us=first * 1_000_000 + 500_000))
    waits = []
    for _ in range(2):
        with Probe(bench, old.id, live_from=1) as probe:
            probe.send(renderer.frame(0, time.time_ns(), with_channels=False))
            waits.append(probe.wait_for(0, 60, keep_alive=True))
    time.sleep(10)
    health = bench.health()
    result = healthy.stop(healthy.start, time.time())
    acknowledged = [due + value for r in result.senders for due, value in r.acknowledgements]
    stall = max((later - earlier for earlier, later in zip(acknowledged, acknowledged[1:], strict=False) if later > begin), default=math.inf)
    report = {
        "samples": 1000 * channels,
        "stored_after_seconds": ["never" if math.isinf(wait) else round(wait, 1) for wait in waits],
        "health_afterwards": health,
        "healthy_device_longest_wait_seconds": round(stall, 1),
        "healthy_device_frames_never_stored": sum(r.frames_due - r.frames_acknowledged for r in result.senders),
        "healthy_device_disconnections": result.disconnections()[:3],
    }
    log(f"backfill: {report}")
    return report


def soak(bench: Bench) -> CaseResult:
    """TC-12."""
    seconds = bench.profile["soak_seconds"]
    known = bench.known.get("TC-01", {}).get("metrics", {}).get("stored_bytes_per_sample", [200.0])[0]
    affordable = bench.profile["soak_disk_budget_gb"] * 1e9 / known / seconds
    factor = min(1.0, affordable / rate(mission(bench.config["mission"])))
    devices = mission(bench.config["mission"], factor)
    log(f"soak: {rate(devices):.0f} samples per second for {seconds} s")
    before = ask_host("states")
    # Devices reconnect once a minute. Extra viewers come and go every 30 seconds.
    running = Load(bench, devices, viewers=bench.config["mission"]["viewers"]["count"], with_commands=True, reconnect_every=60)
    end = running.start + seconds
    while time.time() < end:
        visitors = _Visitors(bench, running.devices, 3)
        sleep_until(min(end, time.time() + 30))
        visitors.leave()
    result = running.stop(running.start + bench.profile["warmup_seconds"], end)
    bench.wait_until_stored()
    after = ask_host("states")
    found = bench.integrity(result.senders)

    growth: dict[str, Any] = {}
    middle = result.begin + (end - result.begin) / 2
    memory: list[list[Any]] = ask_host("memory", begin=middle, end=end, points=120)
    caps = {"db": bench.config["reference"]["database"]["memory_mb"], "api": bench.config["reference"]["api"]["memory_mb"]}
    for name, cap in caps.items():
        points = [(at, values[name]) for at, values in memory]
        found_trend = trend([at for at, _ in points], [value for _, value in points])
        growth[name] = {
            "is_trend": found_trend.is_real,
            "p_value": round(found_trend.p_value, 5),
            "growth_percent_of_cap_in_30_days": round(100 * found_trend.slope_per_second * 30 * 86_400 / cap, 1),
            "first_mb": points[0][1],
            "last_mb": points[-1][1],
        }
    worst = max((max(0.0, g["growth_percent_of_cap_in_30_days"]) if g["is_trend"] else 0.0 for g in growth.values()), default=0.0)
    restarts = sum(after[name]["restarts"] - before[name]["restarts"] + after[name]["kills"] - before[name]["kills"] for name in after)
    inconclusive = {}
    if restarts:
        worst = math.inf
    elif worst > bench.limits["ST-01"] and seconds < 8 * 3600:
        inconclusive["ST-01"] = f"a memory trend after {seconds} seconds. The rules ask for 8 hours before this is a fail."
    log(f"soak: growth {growth}, restarts {restarts}")
    return CaseResult(
        requirements={"DI-01": [found.wrong], "ST-01": [worst]},
        metrics={"soak_viewer_p99_ms": [_ms(result.viewer_latencies())], "soak_acknowledgement_p99_ms": [_ms(result.acknowledgements())]},
        details={
            "samples_per_second": round(rate(devices)),
            "integrity": vars(found),
            "memory": growth,
            "restarts": restarts,
            "reconnects": sum(r.connections - 1 for r in result.senders),
            "load": result.describe(),
        },
        inconclusive=inconclusive,
    )


class _Visitors:
    """Viewers that open a page and leave again."""

    def __init__(self, bench: Bench, devices: Sequence[Device], count: int) -> None:
        client = Client()
        bench.log_in(client, "tester")
        self._worker = Worker(viewer.watch, devices, bench.url, bench.origin, client.cookie, watched(devices, 20), count)

    def leave(self) -> None:
        self._worker.finish()
