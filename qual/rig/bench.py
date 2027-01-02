"""What each test case needs: the settings, the host actions, the HTTP client, the database and a running load."""

import gzip
import http.client
import itertools
import json
import math
import sys
import threading
import time
import zlib
from collections import Counter
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

import psycopg

from rig import load, viewer
from rig.checks import Database, Integrity, check_integrity, summary
from rig.mission import Device, rate, starting_at, watched
from rig.worker import Worker

WEB = "web:3000"  # Every device and viewer goes through the web proxy, as in docker-compose.yml.
SENDER_PROCESSES = 2
DRAIN_SECONDS = 60.0
COMMANDS_IN_FLIGHT = 40  # Praxis gives up on a command after some seconds, and four are sent each second.


def log(text: str) -> None:
    print(f"{time.strftime('%H:%M:%S')} {text}", file=sys.stderr, flush=True)


def ask_host(action: str, **arguments: object) -> Any:
    """Asks run.py to do something with a container, because the rig has no Docker access."""
    print(json.dumps({"ask": action, "arguments": arguments}), flush=True)
    answer = json.loads(sys.stdin.readline())
    if "error" in answer:
        raise RuntimeError(f"{action}: {answer['error']}")
    return answer["answer"]


@dataclass
class Answer:
    status: int
    body: bytes
    seconds: float
    headers: dict[str, str]

    def json(self) -> Any:
        return json.loads(self.body)


class Client:
    """A browser session. Each request opens a connection, so a restart of the API cannot leave a dead one behind."""

    def __init__(self, cookie: str = "") -> None:
        self.cookie = cookie

    def request(self, method: str, path: str, body: object = None, headers: dict[str, str] | None = None, timeout: float = 70) -> Answer:
        sent = {"Origin": f"http://{WEB}", "Accept-Encoding": "gzip"} | ({"Cookie": self.cookie} if self.cookie else {})
        payload = None if body is None else json.dumps(body)
        if payload is not None:
            sent["Content-Type"] = "application/json"
        start = time.monotonic()
        connection = http.client.HTTPConnection(WEB, timeout=timeout)
        try:
            connection.request(method, f"/api/v1{path}", payload, sent | (headers or {}))
            response = connection.getresponse()
            content = response.read()
            if response.getheader("Content-Encoding") == "gzip":
                content = gzip.decompress(content)
            received = {name.lower(): value for name, value in response.getheaders() if name.lower() != "set-cookie"}
            received["set-cookie"] = "; ".join(value.split(";")[0] for name, value in response.getheaders() if name.lower() == "set-cookie")
            return Answer(response.status, content, time.monotonic() - start, received)
        finally:
            connection.close()

    def log_in(self, name: str, password: str) -> Answer:
        answer = self.request("POST", "/login", {"name": name, "password": password})
        if answer.status == 204:
            self.cookie = answer.headers["set-cookie"]
        return answer


@dataclass
class CaseResult:
    """`requirements` holds the measured values of each requirement. More than one value means repetitions."""

    requirements: dict[str, list[float]] = field(default_factory=dict)
    metrics: dict[str, list[float]] = field(default_factory=dict)
    details: dict[str, Any] = field(default_factory=dict)
    inconclusive: dict[str, str] = field(default_factory=dict)  # A requirement and the reason why its value proves nothing.


@dataclass
class CommandReport:
    times: list[tuple[float, float]] = field(default_factory=list)  # Send time and round trip, in seconds.
    problems: Counter[str] = field(default_factory=Counter)  # How often each problem came.
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def send(self, client: Client, name: str, due: float) -> None:
        """A command without a device answer stays in the percentile as an infinite wait."""
        latency = math.inf
        problem = None
        try:
            answer = client.request("POST", f"/commands/{name}", {"value": True})
            if answer.status == 200:
                outcome = answer.json()["outcome"]
                if outcome in ("succeeded", "failed"):
                    latency = time.time() - due
                if outcome != "succeeded":
                    problem = f"outcome {outcome}"
            else:
                problem = f"{answer.status} {answer.body[:200].decode(errors='replace')}"
        except (OSError, http.client.HTTPException, EOFError, zlib.error, ValueError, KeyError, TypeError) as error:
            problem = str(error)
        with self._lock:
            self.times.append((due, latency))
            if problem is not None:
                self.problems[problem] += 1


@dataclass
class LoadResult:
    devices: list[Device]
    begin: float
    end: float
    senders: list[load.SenderReport]
    viewers: list[viewer.ViewerReport]
    commands: CommandReport
    queue: list[tuple[float, int]]

    def window(self, points: Sequence[tuple[float, float]]) -> list[float]:
        return [value for at, value in points if self.begin <= at < self.end]

    def viewer_latencies(self) -> list[float]:
        return [value for report in self.viewers for value in self.window(report.latencies)]

    def acknowledgements(self) -> list[float]:
        return [value for report in self.senders for value in self.window(report.acknowledgements)]

    def late_frames_percent(self) -> float:
        """How many frames the generator noticed more than 50 milliseconds after their due time."""
        lags = [lag for report in self.senders for lag in self.window(report.lags)]
        return 100 * sum(lag > 0.05 for lag in lags) / max(1, len(lags))

    def disconnections(self) -> list[str]:
        return [reason for report in self.senders for _, reason in report.disconnections]

    def latest_queue(self) -> int:
        return max((samples for at, samples in self.queue if self.begin <= at < self.end), default=0)

    def describe(self) -> dict[str, Any]:
        return {
            "samples_per_second": round(rate(self.devices)),
            "viewer_ms": summary(self.viewer_latencies()),
            "acknowledgement_ms": summary(self.acknowledgements()),
            "command_ms": summary(self.window(self.commands.times)),
            "command_problems": dict(self.commands.problems.most_common(5)),
            "highest_queue_samples": self.latest_queue(),
            "device_disconnections": self.disconnections()[:5],
            "device_errors": [error for report in self.senders for error in report.errors][:5],
            "viewer_disconnections": sum(len(report.disconnections) for report in self.viewers),
            "generator_late_frames_percent": round(self.late_frames_percent(), 3),
        }


class Bench:
    def __init__(self, spec: dict[str, Any]) -> None:
        self.config: dict[str, Any] = spec["config"]
        self.profile: dict[str, Any] = spec["profile"]
        self.limits: dict[str, float] = spec["limits"]  # The limit of each requirement.
        self.key: str = spec["api_key"]
        self.passwords: dict[str, str] = spec["passwords"]
        self.routes: list[tuple[str, str]] = [(method, path) for method, path in spec["routes"]]
        self.known: dict[str, Any] = spec["known"]  # Results of earlier cases of this campaign.
        self.url = f"ws://{WEB}/api/v1"
        self.origin = f"http://{WEB}"
        self._database_url = f"host=db user=praxis dbname=praxis password={spec['database_password']}"
        self.client = Client()
        self.log_in(self.client, "tester")

    def log_in(self, client: Client, name: str) -> None:
        answer = client.log_in(name, self.passwords[name])
        if answer.status != 204:
            raise RuntimeError(f"Could not log in as {name}: {answer.status}")

    def database(self) -> Database:
        return psycopg.connect(self._database_url, autocommit=True, connect_timeout=5)

    def health(self) -> dict[str, Any]:
        answer: dict[str, Any] = Client().request("GET", "/health", timeout=5).json()
        return answer

    def wait_until_stored(self, seconds: float = 120) -> bool:
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            if self.health()["queued_samples"] == 0:
                return True
            time.sleep(0.2)
        return False

    def empty_samples(self) -> None:
        self.wait_until_stored()
        with self.database() as database:
            database.execute("TRUNCATE sample, device_session, telemetry_gap")
            database.execute("CHECKPOINT")

    def integrity(self, reports: Sequence[load.SenderReport]) -> Integrity:
        total = Integrity(0, 0, 0, 0)
        with self.database() as database:
            for report in reports:
                found = check_integrity(database, report.device, report.frames_acknowledged, report.frames_due)
                total.expected += found.expected
                total.missing += found.missing
                total.altered += found.altered
                total.reported += found.reported
        return total


class Load:
    """A load that runs until `stop`. It starts sending three seconds after it was made."""

    def __init__(
        self,
        bench: Bench,
        devices: Sequence[Device],
        *,
        viewers: int = 0,
        viewer_processes: int = 1,
        with_commands: bool = False,
        delay: float = 0,
        reconnect_every: float = 0,
        drain_seconds: float = DRAIN_SECONDS,
    ) -> None:
        self.start = float(int(time.time()) + 4)
        self.devices = starting_at(devices, self.start)
        self._bench = bench
        self._is_stopping = threading.Event()
        # Gives each process a similar number of samples per second.
        shares: list[list[Device]] = [[] for _ in range(min(SENDER_PROCESSES, len(devices)))]
        for device in sorted(self.devices, key=lambda device: device.samples_per_second, reverse=True):
            min(shares, key=rate).append(device)
        self._senders = [
            Worker(load.send, share, bench.url, bench.key, drain_seconds, delay, reconnect_every) for share in shares if share
        ]
        channels = watched(self.devices, bench.config["mission"]["viewers"]["channels_each"])
        counts = [len(range(index, viewers, viewer_processes)) for index in range(viewer_processes)]
        self._viewers = [
            Worker(viewer.watch, self.devices, bench.url, bench.origin, bench.client.cookie, channels, count) for count in counts if count
        ]
        self._commands = CommandReport()
        self.queue: list[tuple[float, int]] = []
        self._queue_watch = threading.Thread(target=self._watch_queue, daemon=True)
        self._commander: threading.Thread | None = None
        self._has_enough_commands = threading.Event()
        names = [name for device in self.devices for name in device.commands]
        if with_commands and names:
            self._commander = threading.Thread(target=self._send_commands, args=(names,), daemon=True)
            self._commander.start()
        self._queue_watch.start()

    def _watch_queue(self) -> None:
        while not self._is_stopping.wait(0.5):
            try:
                self.queue.append((time.time(), self._bench.health()["queued_samples"]))
            except (OSError, http.client.HTTPException, ValueError):
                pass  # The API is down. The senders and the viewers record that.

    def _send_commands(self, names: Sequence[str]) -> None:
        """Four commands a second. A command does not wait for the answer of the one before."""
        with ThreadPoolExecutor(COMMANDS_IN_FLIGHT) as pool:
            for count in itertools.count():
                due = self.start + 2 + count * 0.25
                time.sleep(max(0.0, due - time.time()))
                if self._has_enough_commands.is_set():
                    return
                pool.submit(self._commands.send, self._bench.client, names[count % len(names)], due)

    def overflowing(self, seconds: float) -> bool:
        """Whether the queue holds more than this many seconds of data."""
        return bool(self.queue) and self.queue[-1][1] > seconds * rate(self.devices)

    def end_sending(self) -> None:
        self._has_enough_commands.set()  # The last command needs its device, so the commands end first.
        if self._commander:
            self._commander.join()
        for worker in self._senders:
            worker.ask_to_stop()

    def stop(self, begin: float, end: float) -> LoadResult:
        """Ends the load. `begin` and `end` bound the measured window. Viewers stay until the senders have ended."""
        self.end_sending()
        viewers = [report for worker in self._viewers for report in worker.finish()]
        senders = [report for worker in self._senders for report in worker.finish()]
        self._is_stopping.set()
        self._queue_watch.join()
        return LoadResult(self.devices, begin, end, senders, viewers, self._commands, self.queue)


def sleep_until(moment: float) -> None:
    time.sleep(max(0.0, moment - time.time()))


def measure(bench: Bench, devices: Sequence[Device], **options: Any) -> LoadResult:
    """One measured window after a warm-up."""
    running = Load(bench, devices, **options)
    begin = running.start + bench.profile["warmup_seconds"]
    end = begin + bench.profile["measure_seconds"]
    sleep_until(end + 0.5)
    return running.stop(begin, end)


def usage(result: LoadResult) -> dict[str, Any]:
    """Processor and memory use of the containers during the measured window. run.py reads it from the control groups."""
    answer: dict[str, Any] = ask_host("usage", begin=result.begin, end=result.end)
    return answer

