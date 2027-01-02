"""TC-07, TC-08 and TC-10: faults of one part, wrong clocks and floods of events."""

import http.client
import json
import math
import threading
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from typing import Any

from rig import viewer
from rig.bench import Bench, CaseResult, Client, Load, ask_host, log, sleep_until
from rig.checks import Integrity, check_integrity, reported_losses, summary
from rig.mission import mission, starting_at, watched
from rig.probe import Probe
from rig.worker import Worker

NOT_STORING = "not storing"
NOT_CONNECTED = "is not connected"


def run_fault(
    bench: Bench,
    name: str,
    inject: Callable[[], None],
    seconds: float,
    restore: Callable[[], None],
    *,
    announcement: str | None = None,
    observe: float | None = None,
    factor: float = 1,
    **library: Any,
) -> dict[str, Any]:
    """Normal behavior, one fault, then normal behavior again. The devices use the real device library."""
    faults = bench.config["faults"]
    bench.empty_samples()
    before = ask_host("states")
    start = float(int(time.time()) + 7)  # The container of the devices needs some seconds to start.
    devices = starting_at(mission(bench.config["mission"], factor), start)
    ask_host("start_devices", settings={"devices": [asdict(device) for device in devices], **library})
    channels = watched(devices, bench.config["mission"]["viewers"]["channels_each"])
    watcher = Worker(viewer.watch, devices, bench.url, bench.origin, bench.client.cookie, channels, 1)
    sleep_until(start + 5 + faults["steady"])

    begin = time.time()
    inject()
    injected = time.time()
    log(f"{name}: injected")
    sleep_until(injected + seconds)
    restored = time.time()
    restore()
    sleep_until(restored + (observe or faults["observe"]))
    observed = time.time() - 1
    report = watcher.finish()[0]
    libraries: list[dict[str, Any]] = ask_host("stop_devices")
    is_stored = bench.wait_until_stored()

    total = Integrity(0, 0, 0, 0)
    with bench.database() as database:
        for device in devices:
            frames = next(item["frames"] for item in libraries if item["device"] == device.id)
            found = check_integrity(database, device, frames, frames)
            total.expected += found.expected
            total.missing += found.missing
            total.altered += found.altered
            total.reported += found.reported
    steady = [value for at, value in report.latencies if start + 5 <= at < begin]
    late = [due + value for due, value in report.latencies if value > bench.limits["PF-01"] / 1000 and restored <= due < observed]
    announced = [
        event.seen - begin
        for event in report.events.values()
        if announcement and announcement in event.text and event.level == "critical" and event.seen >= begin
    ]
    after = ask_host("states")
    result = {
        "steady_viewer_ms": summary(steady),
        "injection_seconds": round(injected - begin, 1),
        "fault_seconds": round(restored - begin, 1),
        "recovery_seconds": round(max(late, default=restored) - restored, 1),
        "announcement_seconds": None if announcement is None else round(min(announced), 1) if announced else "never",
        "integrity": vars(total),
        "queue_drained": is_stored,
        "library": [{key: item[key] for key in ("device", "frames", "unconfirmed", "safe_calls", "log")} for item in libraries],
        "events": [f"{event.seen - begin:+.1f} s {event.level}: {event.text}" for event in report.events.values() if event.seen >= begin][:20],
        "restarts": {part: after[part]["restarts"] - before[part]["restarts"] for part in after},
        "kills": {part: after[part]["kills"] - before[part]["kills"] for part in after},
    }
    log(f"{name}: recovery {result['recovery_seconds']} s, announced {result['announcement_seconds']}, {total}")
    return result


def _host(action: str, part: str) -> Callable[[], None]:
    return lambda: ask_host(action, part=part)


def _wrong(run: dict[str, Any]) -> int:
    return int(run["integrity"]["missing"] + run["integrity"]["altered"])


def _unreported(run: dict[str, Any]) -> int:
    return max(0, int(run["integrity"]["missing"] - run["integrity"]["reported"]))


def _seconds(value: object) -> float:
    return float(value) if isinstance(value, int | float) else math.inf


def fault_matrix(bench: Bench) -> CaseResult:
    """TC-07 without the full disk."""
    faults = bench.config["faults"]
    small = {"buffer_bytes": faults["small_buffer_bytes"]}
    plan: dict[str, dict[str, Any]] = {
        "kill the API": {"inject": _host("kill", "api"), "seconds": faults["crash"], "restore": _host("start", "api")},
        "kill the database": {
            "inject": _host("kill", "db"), "seconds": faults["announce"], "restore": _host("start", "db"), "announcement": NOT_STORING,
        },
        "freeze the database": {
            "inject": _host("pause", "db"), "seconds": faults["freeze"], "restore": _host("unpause", "db"), "announcement": NOT_STORING,
        },
        "slow database": {"inject": _host("slow", "db"), "seconds": faults["slow"], "restore": _host("full_speed", "db")},
        "cut the network of the devices": {
            "inject": _host("cut", "device"), "seconds": faults["cut"], "restore": _host("join", "device"), "announcement": NOT_CONNECTED,
        },
        "silent devices": {
            "inject": _host("pause", "device"), "seconds": faults["silent"], "restore": _host("unpause", "device"), "announcement": NOT_CONNECTED,
        },
        "small buffer, database away": {
            "inject": _host("kill", "db"), "seconds": faults["overflow"], "restore": _host("start", "db"), **small,
        },
        "small buffer, API away": {
            "inject": _host("kill", "api"), "seconds": faults["overflow"], "restore": _host("start", "api"), **small,
        },
    }  # fmt: skip
    runs = {name: run_fault(bench, name, **options) for name, options in plan.items()}
    # The last run loses samples on purpose, because the buffer is too small. There only a missing report counts.
    lossless = [run for name, run in runs.items() if name != "small buffer, API away"]
    crashes = [runs["kill the API"], runs["kill the database"]]
    announced = [run["announcement_seconds"] for run in runs.values() if run["announcement_seconds"] is not None]
    return CaseResult(
        requirements={
            "DI-01": [sum(_wrong(run) for run in lossless) + runs["small buffer, API away"]["integrity"]["altered"]],
            "DI-02": [sum(_unreported(run) for run in runs.values())],
            "DI-03": [sum(_wrong(run) for run in crashes)],
            "ST-02": [max(run["recovery_seconds"] for run in runs.values())],
            "ST-05": [max(_seconds(value) for value in announced)],
        },
        metrics={f"recovery_seconds {name}": [run["recovery_seconds"]] for name, run in runs.items()},
        details=runs,
    )


def long_outage(bench: Bench) -> CaseResult:
    """TC-07L. The database is away until the queue of the API is full. The real device library then delivers the backlog."""
    faults = bench.config["faults"]
    queue: list[tuple[float, int | None]] = []
    is_done = threading.Event()
    start = time.time()

    def watch_queue() -> None:
        while not is_done.wait(5):
            try:
                queue.append((round(time.time() - start), bench.health()["queued_samples"]))
            except (OSError, http.client.HTTPException, ValueError):
                queue.append((round(time.time() - start), None))

    watcher = threading.Thread(target=watch_queue, daemon=True)
    watcher.start()
    try:
        run = run_fault(
            bench, "long outage", _host("kill", "db"), faults["long_outage"], _host("start", "db"),
            announcement=NOT_STORING, observe=faults["long_observe"], factor=faults["long_factor"],
        )  # fmt: skip
    finally:
        is_done.set()
        watcher.join()
    unconfirmed = sum(item["unconfirmed"] for item in run["library"])
    return CaseResult(
        requirements={
            "DI-02": [_unreported(run)],
            "ST-02": [run["recovery_seconds"]],
            "ST-05": [_seconds(run["announcement_seconds"])],
        },
        details={"long outage": run, "queue": queue, "frames_undelivered_at_the_end": unconfirmed},
        inconclusive={"DI-02": f"{unconfirmed} frames still waited in the devices when the rig stopped them"} if unconfirmed else {},
    )


def disk_full(bench: Bench) -> CaseResult:
    """The part of TC-07 that fills the disk of the database. run.py gives this database a memory file system."""
    faults = bench.config["faults"]
    run = run_fault(
        bench,
        "full disk",
        lambda: ask_host("fill_disk"),
        faults["disk_full"],
        lambda: ask_host("free_disk"),
        announcement=NOT_STORING,
        factor=faults["disk_factor"],
    )
    is_down = run["restarts"]["api"] + run["kills"]["api"]
    return CaseResult(
        requirements={
            "DI-02": [_unreported(run)],
            "RB-03": [_wrong(run) + is_down],
            "ST-02": [run["recovery_seconds"]],
            "ST-05": [_seconds(run["announcement_seconds"])],
        },
        metrics={"recovery_seconds full disk": [run["recovery_seconds"]]},
        details={"full disk": run},
    )


def _notices(bench: Bench, device: int) -> list[str]:
    """What Praxis says about this device, without the messages that it comes and goes."""
    with bench.database() as database:
        rows = database.execute("SELECT text FROM event WHERE device = %s ORDER BY started_at", (str(device),)).fetchall()
    return [text for (text,) in rows if not text.endswith((" connected", NOT_CONNECTED))]


STEP_NS = 100_000_000  # The probes measure ten times a second, on whole tenths of a second.


def _clock_back(bench: Bench, device: int, step_seconds: float) -> dict[str, Any]:
    """A device measures for 24 seconds. After 8 seconds its clock steps back. Praxis judges a clock every 5 seconds."""
    channel = f"clock_{device}"
    sent, step_at = 240, 80
    with Probe(bench, device, session="clock") as probe:
        start = time.time_ns() // STEP_NS * STEP_NS
        for seq in range(sent):
            sleep_until((start + seq * STEP_NS) / 1e9)
            back = round(step_seconds * 1e9) if seq >= step_at else 0
            probe.send({"seq": seq, "time": start + seq * STEP_NS - back, "values": {channel: seq}, "channels": {}})
        waited = probe.wait_for(sent - 1, 10)
        errors = probe.errors
    time.sleep(2)
    with bench.database() as database:
        row = database.execute("SELECT count(*) FROM sample WHERE channel = %s", (channel,)).fetchone()
        reported = reported_losses(database, device, 1)
    assert row is not None
    return {
        "step_seconds": step_seconds,
        "sent": sent,
        "all_acknowledged": waited < math.inf,
        "stored": row[0],
        "reported": reported,
        "lost_without_report": max(0, sent - row[0] - reported),
        "notices": _notices(bench, device) + errors,
    }


def _impossible(bench: Bench, device: int, name: str, bad: Callable[[int, int], int | None], *, is_replay: bool = False) -> dict[str, Any]:
    """Sends ten samples a second for 7 seconds. `bad` gives the time of a sample, or None for the right time."""
    channel = f"impossible_{device}"
    frames = 70
    with Probe(bench, device, live_from=frames if is_replay else 0, session="impossible") as probe:
        for seq in range(frames):
            now = time.time_ns()
            wrong = bad(seq, now)
            probe.send({"seq": seq, "time": now if wrong is None else wrong, "values": {channel: seq}, "channels": {}})
            time.sleep(0.1)
        probe.wait_for(frames - 1, 10)
        errors = probe.errors
    time.sleep(2)
    with bench.database() as database:
        row = database.execute(
            "SELECT count(*) FROM sample WHERE channel = %s AND (time > now() + interval '60 seconds' OR time < '2000-01-01')", (channel,)
        ).fetchone()
    assert row is not None
    notices = _notices(bench, device) + errors
    return {"case": name, "impossible_samples_stored": row[0], "notices": notices, "accepted_without_notice": 0 if notices else row[0]}


def clocks(bench: Bench) -> CaseResult:
    """TC-08."""
    hour = 3600 * 10**9
    year_2200 = 7_258_118_400 * 10**9
    cases: list[tuple[str, Callable[[int, int], int | None], bool]] = [
        ("a clock that is one hour ahead", lambda seq, now: now + hour, False),
        ("a clock that starts in 1970", lambda seq, now: seq * STEP_NS, False),
        ("one sample from the year 2200", lambda seq, now: year_2200 if seq == 30 else None, False),
        ("one sample from 1970", lambda seq, now: 1000 if seq == 30 else None, False),
        ("resent samples from the year 2200", lambda seq, now: year_2200 + seq * STEP_NS, True),
        ("a clock that is 2 seconds ahead", lambda seq, now: now + 2 * 10**9, False),
    ]
    # Each case has a device of its own and sends ten samples a second, so they can run at the same time.
    with ThreadPoolExecutor() as pool:
        steps = [pool.submit(_clock_back, bench, 3_500_000_001 + index, step) for index, step in enumerate((0.5, 5.0))]
        runs = [
            pool.submit(_impossible, bench, 3_500_000_011 + index, name, bad, is_replay=is_replay)
            for index, (name, bad, is_replay) in enumerate(cases)
        ]
        back = [step.result() for step in steps]
        *times, offset = [run.result() for run in runs]
    log(f"clocks: {back} {times}")
    return CaseResult(
        requirements={
            "DI-02": [sum(run["lost_without_report"] for run in back)],
            "RB-02": [sum(run["accepted_without_notice"] for run in times)],
        },
        details={"clock_steps_back": back, "impossible_times": times, "offset_of_2_seconds": offset},
    )


def _flood(bench: Bench, device: int, channels: int, rate_hz: int, seconds: float) -> dict[str, Any]:
    """Each channel is an event that turns on and off with every sample. Each change makes one record."""
    keys = [f"flood_{device}_{index}" for index in range(channels)]
    event = {"type": "bool", "event": {"system": "Flood", "level": "warning", "text": "Flood"}}
    frames = int(rate_hz * seconds) // 2 * 2  # The last frame turns each event off.
    start = time.time()
    with Probe(bench, device, session="flood") as probe:
        texts = [json.dumps(dict.fromkeys(keys, is_on)) for is_on in (True, False)]
        for seq in range(frames):
            sleep_until(start + seq / rate_hz)
            definitions = json.dumps(dict.fromkeys(keys, event)) if seq == 0 else "{}"
            probe.send(f'{{"seq":{seq},"time":{time.time_ns()},"values":{texts[seq % 2]},"channels":{definitions}}}')
        lag = time.time() - start - frames / rate_hz
        waited = probe.wait_for(frames - 1, 30)
    sent_in = time.time() - start

    expected = channels * frames // 2
    counts = [-1]
    with bench.database() as database:
        changed = time.time()
        while time.time() - changed < 5 and time.time() - start < 900:
            row = database.execute(
                "SELECT count(*), count(ended_at) FROM event WHERE device = %s AND system = 'Flood'", (str(device),)
            ).fetchone()
            assert row is not None
            if row[0] + row[1] != counts[-1]:
                counts.append(row[0] + row[1])
                changed = time.time()
            time.sleep(0.5)
        stored = database.execute("SELECT count(*) FROM sample WHERE channel = ANY(%s)", (keys,)).fetchone()
    assert row is not None and stored is not None
    notices = [text for text in _notices(bench, device) if text != "Flood"]
    result = {
        "changes_per_second": channels * rate_hz,
        "events_expected": expected,
        "events_stored": row[0],
        "events_without_an_end": row[0] - row[1],
        "records_lost": 2 * expected - row[0] - row[1],
        "records_written_per_second": round(counts[-1] / max(1.0, changed - start)),
        "journal_finished_after_seconds": round(changed - start, 1),
        "samples_lost": channels * frames - stored[0],
        "all_acknowledged": waited < math.inf,
        "sent_in_seconds": round(sent_in, 1),
        "generator_lag_seconds": round(lag, 2),
        "notices": notices[:3],
    }
    log(f"flood: {result}")
    return result


def _commands_in_outage(bench: Bench, names: Sequence[str], count: int, *, kills_api: bool) -> dict[str, Any]:
    """Sends commands while the database is away. Each command that Praxis answered needs a record."""
    ask_host("kill", part="db")
    time.sleep(1)
    answers = [bench.client.request("POST", f"/commands/{names[index % len(names)]}", {"value": True}) for index in range(count)]
    ids = [answer.json()["id"] for answer in answers if answer.status == 200]
    if kills_api:
        ask_host("kill", part="api")
    ask_host("start", part="db")
    ask_host("wait_healthy", part="db")
    if kills_api:
        ask_host("start", part="api")
        ask_host("wait_healthy", part="api")
    bench.wait_until_stored()
    time.sleep(5)
    with bench.database() as database:
        row = database.execute("SELECT count(*) FROM command_log WHERE id = ANY(%s::uuid[])", (ids,)).fetchone()
    assert row is not None
    outcomes = [answer.json().get("outcome", answer.status) if answer.status == 200 else answer.status for answer in answers]
    result = {"commands": count, "answered": len(ids), "recorded": row[0], "outcomes": sorted({str(item) for item in outcomes})}
    log(f"commands in an outage, API killed {kills_api}: {result}")
    return result


def alarm_flood(bench: Bench) -> CaseResult:
    """TC-10."""
    spec = bench.config["alarm_flood"]
    floods = [
        _flood(bench, 3_600_000_001 + index, flood["channels"], flood["rate_hz"], spec["seconds"]) for index, flood in enumerate(spec["steps"])
    ]
    valve = mission(bench.config["mission"])[-1:]
    running = Load(bench, valve, drain_seconds=30)
    sleep_until(running.start + 6)  # The API needs a moment to announce the commands.
    outages = [_commands_in_outage(bench, valve[0].commands, 20, kills_api=kills_api) for kills_api in (False, True)]
    running.stop(running.start, time.time())

    count = "SELECT (SELECT count(*) FROM command_log WHERE device = %(id)s) + (SELECT count(*) FROM event WHERE device = %(id)s)"
    admin = Client()
    bench.log_in(admin, "admin")
    device = {"id": str(valve[0].id)}
    refused = bench.client.request("DELETE", f"/data/{device['id']}").status
    with bench.database() as database:
        before = database.execute(count, device).fetchone()
        accepted = admin.request("DELETE", f"/data/{device['id']}").status
        time.sleep(15)
        after = database.execute(count, device).fetchone()
        trace = database.execute("SELECT text FROM event WHERE text LIKE '%% deleted %%'").fetchall()
    assert before is not None and after is not None
    deletion = {
        "status_for_a_user": refused, "status_for_admin": accepted,
        "records_before": before[0], "records_after": after[0], "trace": [text for (text,) in trace],
    }  # fmt: skip
    log(f"deletion: {deletion}")
    lost = sum(flood["records_lost"] for flood in floods) + sum(outage["answered"] - outage["recorded"] for outage in outages)
    return CaseResult(
        requirements={
            "DI-02": [sum(flood["samples_lost"] for flood in floods)],
            "SC-02": [lost + max(0, before[0] - after[0])],
        },
        metrics={"journal_records_per_second": [floods[-1]["records_written_per_second"]]},
        details={"floods": floods, "commands_in_outages": outages, "deletion": deletion},
    )
