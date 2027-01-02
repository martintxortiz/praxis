"""TC-09 and TC-11: bad input and missing credentials."""

import json
import math
import random
import time
from collections.abc import Sequence
from typing import Any

from websockets.exceptions import ConnectionClosed, InvalidStatus
from websockets.sync.client import connect
from websockets.typing import Origin

from rig.bench import Answer, Bench, CaseResult, Client, Load, ask_host, log, sleep_until
from rig.mission import mission
from rig.probe import Probe

FUZZER = 3_700_000_001
JUNK: tuple[Any, ...] = (
    None, True, -1, 0, 2**53, 2**63 - 1, 2**64, 1e308, 0.1, "", "x", "\x00", "é" * 2000, [], [[]], {}, {"": 1}, {"a b": 1}, [1, 2], [2, 1], "NaN",
)  # fmt: skip


def _boundaries() -> dict[str, str | bytes]:
    """Input at and just beyond each limit that api/src/protocol.rs and api/src/ingest.rs state."""
    now = time.time_ns()

    def frame(**changes: object) -> str:
        normal: dict[str, object] = {"seq": 1, "time": now, "values": {"fuzz_a": 1}, "channels": {}}
        return json.dumps(normal | changes)

    def padded(size: int) -> str:
        text = frame()
        return text[:-1] + " " * (size - len(text)) + "}"

    event = {"type": "bool", "event": {"system": "s" * 32, "level": "critical", "text": "t" * 200}}
    return {
        "a frame of 1,000,000 characters": padded(1_000_000),
        "a frame of 1,000,001 characters": padded(1_000_001),
        "a message of 17 megabytes": padded(17 * 1024 * 1024),
        "a binary message": b"\x00\xff" * 100,
        "text that is not JSON": "hello",
        "JSON that is nested 100,000 times": "[" * 100_000 + "]" * 100_000,
        "the highest seq": frame(seq=2**63 - 1),
        "a seq that is too high": frame(seq=2**63),
        "a negative seq": frame(seq=-1),
        "the highest time": frame(time=2**63 - 1, values={"fuzz_time": 1}),
        "a time that is too high": frame(time=2**63),
        "a negative time": frame(time=-1),
        "NaN": frame(values={"fuzz_a": math.nan}),
        "infinity": '{"seq":1,"time":1,"values":{"fuzz_a":1e999}}',
        "the highest double": frame(values={"fuzz_a": 1.7976931348623157e308}),
        "a key of 128 characters": frame(values={"k" * 128: 1}),
        "a key of 129 characters": frame(values={"k" * 129: 1}),
        "a text of 1024 characters": frame(values={"fuzz_text": "é" * 1024}),
        "a text of 1025 characters": frame(values={"fuzz_text": "é" * 1025}),
        "a text with NUL": frame(values={"fuzz_text": "a\x00b"}),
        "a broken Unicode character": '{"seq":1,"time":1,"values":{"fuzz_text":"\\ud800"}}',
        "the longest event": frame(values={"fuzz_event": True}, channels={"fuzz_event": event}),
        "an event that is a number": frame(channels={"fuzz_a": {"type": "float", "event": event["event"]}}),
        "a value of the wrong type": frame(values={"fuzz_event": 7}),
        "10,000 channels": frame(values={f"fuzz_many_{index}": 1 for index in range(10_000)}),
        "a frame without values": frame(values={}),
        "a result of an unknown command": json.dumps({"result": {"id": "x" * 1000, "ok": True}}),
        "a command that has the name of a channel": json.dumps({"commands": {"fuzz_a": {"type": "bool"}}}),
    }


def _mutant(random_numbers: random.Random) -> str:
    """A valid frame with one to three random changes."""
    now = time.time_ns()
    frame: dict[str, Any] = {
        "seq": random_numbers.randrange(1000), "times": [now, now + 1000], "columns": {"fuzz_b": [1, 2], "fuzz_c": [True, None]},
        "channels": {"fuzz_b": {"type": "float", "unit": "bar"}}, "sent": now,
    }  # fmt: skip
    for _ in range(random_numbers.randint(1, 3)):
        kind = random_numbers.randrange(4)
        if kind == 0:
            frame[random_numbers.choice(list(frame) + ["time", "values", "commands", "result"])] = random_numbers.choice(JUNK)
        elif kind == 1 and isinstance(frame.get("columns"), dict):
            frame["columns"][random_numbers.choice(["fuzz_b", "fuzz_c", "", "ß"])] = random_numbers.choice(JUNK)
        elif kind == 2 and isinstance(frame.get("channels"), dict):
            frame["channels"]["fuzz_b"] = random_numbers.choice([*JUNK, {"type": random_numbers.choice(JUNK)}])
        else:
            frame.pop(random_numbers.choice(list(frame)), None)
    text = json.dumps(frame)
    if random_numbers.random() < 0.2:
        cut = random_numbers.randrange(len(text))
        text = text[:cut] + chr(random_numbers.randrange(32, 0xD7FF)) + text[cut + 1 :]
    return text


def _side_effects(bench: Bench, name: str, healthy: Load, before: dict[str, Any], details: dict[str, Any]) -> dict[str, Any]:
    """Ends the healthy device next to the bad one and counts what the bad one did to it."""
    result = healthy.stop(healthy.start, time.time())
    after = ask_host("states")
    found = bench.integrity(result.senders)
    never = sum(sender.samples_waiting for sender in result.senders)
    report: dict[str, Any] = {
        **details,
        "api_restarts": after["api"]["restarts"] - before["api"]["restarts"] + after["api"]["kills"] - before["api"]["kills"],
        "samples_of_the_healthy_device": vars(found),
        "samples_of_the_healthy_device_not_stored_after_60_s": never,
        "disconnections_of_the_healthy_device": result.disconnections()[:5],
        "highest_acknowledgement_ms_of_the_healthy_device": result.describe()["acknowledgement_ms"]["max"],
        "health_afterwards": bench.health(),
    }
    report["side_effects"] = report["api_restarts"] + found.wrong + never
    log(f"{name}: {report}")
    return report


def _healthy(bench: Bench) -> Load:
    bench.empty_samples()
    running = Load(bench, mission(bench.config["mission"], 0.2)[:1])
    sleep_until(running.start + 3)
    return running


def _fuzz(bench: Bench) -> dict[str, Any]:
    before = ask_host("states")
    healthy = _healthy(bench)
    outcomes: dict[str, str] = {}
    for name, message in _boundaries().items():
        try:
            with Probe(bench, FUZZER) as probe:
                probe.send(message)
                probe.wait_for(1, 1)
                accepted = "accepted" if probe.acknowledged >= 1 else "no answer"
                outcomes[name] = f"refused: {probe.errors[0][:100]}" if probe.errors else accepted
        except ConnectionClosed as error:
            outcomes[name] = f"disconnected: {error}"[:120]
    random_numbers = random.Random(2)
    connections = 0
    left = bench.config["fuzz_messages"]
    while left > 0:
        connections += 1
        try:
            with Probe(bench, FUZZER) as probe:
                while left > 0:
                    left -= 1
                    probe.send(_mutant(random_numbers))
                    if left % 50 == 0:
                        probe.read(0.05)
        except ConnectionClosed:
            continue
    return _side_effects(bench, "fuzz", healthy, before, {"boundaries": outcomes, "random_messages": bench.config["fuzz_messages"], "connections": connections})


def _same_channel(bench: Bench) -> dict[str, Any]:
    """A second device resends old frames with a channel name that a connected device already uses."""
    before = ask_host("states")
    healthy = _healthy(bench)
    victim = healthy.devices[0]
    first = victim.last_due(time.time()) * victim.samples_per_frame + round(10e6 / victim.period_us)  # Ten seconds ahead.
    times = [(victim.start_us + n * victim.period_us) * 1000 for n in range(first, first + 100)]
    with Probe(bench, FUZZER + 1, live_from=1) as probe:
        probe.send({"seq": 0, "times": times, "columns": {victim.columns[0].keys()[0]: [-1] * 100}, "channels": {}})
        probe.wait_for(0, 10)
        details = {"samples_sent_to_the_channel_of_the_other_device": 100, "was_acknowledged": probe.acknowledged == 0, "errors": probe.errors}
    time.sleep(15)
    return _side_effects(bench, "same channel", healthy, before, details)


def _many_days(bench: Bench, *, in_one_frame: bool) -> dict[str, Any]:
    """Valid samples on many different days. Each day needs a table of its own, and the recorder stores many frames together."""
    if not bench.health()["is_storing"]:  # The run before this one stopped the storage.
        for action in ("kill", "start", "wait_healthy"):
            ask_host(action, part="api")
    before = ask_host("states")
    healthy = _healthy(bench)
    days = bench.config["fuzz_days"]
    day_ns = 86_400 * 10**9
    first = time.time_ns() // day_ns * day_ns - (days + 10) * day_ns
    times = [first + index * day_ns for index in range(days)]
    frames: list[dict[str, Any]] = [{"seq": seq, "time": at, "values": {"fuzz_days": 1}, "channels": {}} for seq, at in enumerate(times)]
    if in_one_frame:
        frames = [{"seq": 0, "times": times, "columns": {"fuzz_days": [1] * days}, "channels": {}}]
    with Probe(bench, FUZZER + 2, live_from=len(frames)) as probe:
        for frame in frames:
            probe.send(frame)
        waited = probe.wait_for(len(frames) - 1, 60, keep_alive=True)
        errors = probe.errors
    answer = {"acknowledged_after_seconds": round(waited, 1) if waited < math.inf else "never", "errors": errors[:3]}
    return _side_effects(bench, f"many days in {len(frames)} frames", healthy, before, {"days": days, **answer})


def robustness(bench: Bench) -> CaseResult:
    """TC-09. The runs with many days come last on purpose, because they may stop the storage."""
    runs = {
        "fuzz": _fuzz(bench),
        "same_channel": _same_channel(bench),
        "many_days_in_one_frame": _many_days(bench, in_one_frame=True),
        "many_days_in_many_frames": _many_days(bench, in_one_frame=False),
    }
    return CaseResult(requirements={"RB-01": [sum(run["side_effects"] for run in runs.values())]}, details=runs)


_PLACES = {
    "{id}": "00000000-0000-4000-8000-000000000000", "{key}": "q0_0", "{name}": "nobody", "{source}": "3000000001", "{device}": "3000000001",
}  # fmt: skip


def find_open_routes(routes: Sequence[tuple[str, str]], clients: dict[str, tuple[Client, dict[str, str]]]) -> list[str]:
    """Each route that does not answer 401 or 403 to a client without rights."""
    found = []
    for method, path in routes:
        for place, value in _PLACES.items():
            path = path.replace(place, value)
        for name, (client, headers) in clients.items():
            answer = client.request(method, path, {} if method in ("POST", "PUT", "PATCH") else None, headers)
            if answer.status not in (401, 403):
                found.append(f"{method} {path} with {name}: {answer.status}")
    return found


def _socket_status(url: str, headers: dict[str, str], origin: str | None) -> int:
    try:
        with connect(url, additional_headers=headers, origin=Origin(origin) if origin else None):
            return 101
    except InvalidStatus as error:
        return error.response.status_code


def _guesses(bench: Bench, name: str, moments: Sequence[float]) -> dict[str, Any]:
    """Tries a wrong password at each moment, and counts how many of them Praxis checked in the worst 30 seconds."""
    start = time.monotonic()
    checked: list[float] = []
    for moment in moments:
        time.sleep(max(0.0, start + moment - time.monotonic()))
        answer: Answer = Client().log_in(name, f"wrong password {moment}")
        if answer.status == 401:
            checked.append(time.monotonic() - start)
    worst = max((sum(at <= other < at + 30 for other in checked) for at in checked), default=0)
    return {"tried": len(moments), "checked": len(checked), "checked_in_the_worst_30_seconds": worst}


def access_control(bench: Bench) -> CaseResult:
    """TC-11. run.py reads the routes from api/src/main.rs, so a new route is tested without a change here."""
    open_on_purpose = {"/health", "/login", "/ws/ingest/{device}"}
    private = [(method, path) for method, path in bench.routes if path not in open_on_purpose]
    if len(private) < 20:
        raise RuntimeError(f"Found only {len(private)} private routes in api/src/main.rs")
    strangers = {
        "no credentials": (Client(), {}),
        "a wrong cookie": (Client("praxis_session=" + "0" * 64), {}),
        "a device key": (Client(), {"Authorization": f"Bearer {bench.key}"}),
    }
    found = find_open_routes(private, strangers)
    admin_only = [(method, path) for method, path in private if path.startswith(("/users", "/api-keys", "/data", "/archive/"))]
    found += find_open_routes(admin_only, {"an ordinary user": (bench.client, {})})

    ingest, live = f"{bench.url}/ws/ingest/3000000001", f"{bench.url}/ws/live"
    cookie = {"Cookie": bench.client.cookie}
    key = {"Authorization": f"Bearer {bench.key}"}
    sockets = {
        "ingest without a key": _socket_status(ingest, {}, None),
        "ingest with a wrong key": _socket_status(ingest, {"Authorization": "Bearer praxis_wrong"}, None),
        "ingest with a user session": _socket_status(ingest, cookie, None),
        "ingest from a web page": _socket_status(ingest, key, bench.origin),
        "live without a session": _socket_status(live, {}, bench.origin),
        "live with a device key": _socket_status(live, key, bench.origin),
        "live from another web page": _socket_status(live, cookie, "http://evil.example"),
    }
    found += [f"{name}: {status}" for name, status in sockets.items() if status not in (401, 403)]
    works = {"ingest with a key": _socket_status(ingest, key, None), "live with a session": _socket_status(live, cookie, bench.origin)}
    if set(works.values()) != {101}:
        raise RuntimeError(f"The right credentials do not work: {works}")

    steady = _guesses(bench, "tester", [index * 0.25 for index in range(140)])
    # Praxis counts in a window that starts at the first guess. Guesses around its end fall into two windows.
    timed = _guesses(bench, "admin", [0, *(28.0 + index * 0.4 for index in range(4)), *(30.3 + index * 0.4 for index in range(6))])
    log(f"access: open {found}, guesses {steady} {timed}")
    return CaseResult(
        requirements={
            "SC-01": [len(found)],
            "SC-03": [max(steady["checked_in_the_worst_30_seconds"], timed["checked_in_the_worst_30_seconds"])],
        },
        details={"routes": len(private), "open": found, "sockets": sockets, "steady_guesses": steady, "timed_guesses": timed},
    )


