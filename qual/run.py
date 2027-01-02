"""Runs a qualification campaign on this host. PROGRAM.md explains the rules and the test cases.

python3 qual/run.py --profile smoke|standard|soak [--ref REF] [--cases TC-01 TC-03]
python3 qual/run.py --deployed [--profile smoke] [--ref REF]
python3 qual/run.py --versus REF [--ref REF] [--runs 5]
python3 qual/run.py --check | --prove-guard | --clean

Only this program uses Docker. Everything it makes has a name that starts with praxis-qual, and it removes nothing else.
"""

import argparse
import contextlib
import hashlib
import io
import json
import os
import random
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import tomllib
from collections.abc import Callable, Iterator, Sequence
from pathlib import Path
from typing import Any

import compare

QUAL = Path(__file__).resolve().parent
REPOSITORY = QUAL.parent
CONFIG: dict[str, Any] = tomllib.loads((QUAL / "config.toml").read_text())
REQUIREMENTS: list[dict[str, Any]] = tomllib.loads((QUAL / "requirements.toml").read_text())["requirement"]
NAME: str = CONFIG["project"]["compose_name"]
NETWORK, RIG, DEVICE, DISK, BUILDER = (f"{NAME}_default", f"{NAME}-rig", f"{NAME}-device", f"{NAME}-disk", f"{NAME}-builder")
SERVICES = {part: f"{NAME}-{part}-1" for part in ("db", "api", "web")}
CONTAINERS = SERVICES | {"rig": RIG, "device": DEVICE}
CASES = ("TC-00", "TC-01", "TC-02", "TC-03", "TC-04", "TC-05", "TC-06", "TC-07", "TC-07D", "TC-07L", "TC-08", "TC-09", "TC-10", "TC-11", "TC-12")
COMPARED_CASES = ("TC-02", "TC-03", "TC-06")
DEPLOYED_CASES = ("TC-02", "TC-03", "TC-04", "TC-05")
TIMED_CASES = ("TC-02", "TC-03", "TC-04", "TC-05", "TC-06", "TC-07")  # Load from neighbors would change their numbers.
TIMED_REQUIREMENTS = ("PF-", "ST-02", "ST-03", "ST-05")
TICKS_PER_SECOND = os.sysconf("SC_CLK_TCK")


class GuardError(Exception):
    """The machine runs out of memory or disk, so the campaign ends now."""


def log(text: str) -> None:
    print(f"{time.strftime('%H:%M:%S')} {text}", flush=True)


def docker(*arguments: str, check: bool = True, stdin: str | None = None, env: dict[str, str] | None = None, cwd: Path | None = None) -> str:
    done = subprocess.run(["docker", *arguments], input=stdin, env=env, cwd=cwd, text=True, capture_output=True)
    if check and done.returncode:
        raise RuntimeError(f"docker {' '.join(arguments[:4])} failed: {(done.stderr or done.stdout)[-3000:]}")
    return done.stdout.strip()


def git(*arguments: str) -> str:
    return subprocess.run(["git", "-C", str(REPOSITORY), *arguments], text=True, capture_output=True, check=True).stdout.strip()


def limits(part: str, memory_mb: int | None = None) -> list[str]:
    """The caps of config.toml for one container."""
    spec = CONFIG["reference"][part]
    memory = f"{memory_mb or spec['memory_mb']}m"
    return [
        "--cpuset-cpus", spec["cpuset"], "--memory", memory, "--memory-swap", memory,
        "--cpu-shares", str(CONFIG["reference"]["cpu_shares"]), "--oom-score-adj", str(CONFIG["reference"]["oom_score_adj"]),
    ]  # fmt: skip


def own(kind: str) -> list[str]:
    """The names of our containers, networks, volumes or images. Docker filters by substring, so this checks the start again."""
    commands = {
        "container": ("ps", "-a", "--format", "{{.Names}}"),
        "network": ("network", "ls", "--format", "{{.Name}}"),
        "volume": ("volume", "ls", "--format", "{{.Name}}"),
        "image": ("images", "--format", "{{.Repository}}:{{.Tag}}"),
    }
    return [name for name in docker(*commands[kind]).splitlines() if name.startswith(NAME)]


def remove_everything(*, with_images: bool = False) -> None:
    if containers := own("container"):
        docker("rm", "--force", "--volumes", *containers, check=False)
    docker("buildx", "rm", "--force", BUILDER, check=False)
    for network in own("network"):
        docker("network", "rm", network, check=False)
    for volume in own("volume"):
        docker("volume", "rm", volume, check=False)
    if with_images and (images := own("image")):
        docker("rmi", *images, check=False)


# The guard protects the machine and notices what its neighbors do.


def host_memory_mb(name: str = "MemAvailable") -> int:
    match = re.search(rf"{name}:\s+(\d+)", Path("/proc/meminfo").read_text())
    assert match
    return int(match[1]) // 1024


def neighbors() -> dict[str, tuple[str, int, str]]:
    """The start time, the restart count and the health of each running container that is not ours."""
    form = "{{.Name}}\t{{.State.StartedAt}}\t{{.RestartCount}}\t{{if .State.Health}}{{.State.Health.Status}}{{end}}\t{{.State.Status}}"
    ids = docker("ps", "-q").split()
    found = {}
    for line in docker("inspect", "--format", form, *ids, check=False).splitlines():
        name, started, restarts, health, status = line.split("\t")
        if not name.startswith(f"/{NAME}") and status == "running":
            found[name[1:]] = (started, int(restarts), health)
    return found


class Guard:
    def __init__(self, min_memory_mb: int, min_disk_gb: float) -> None:
        self._min_memory_mb = min_memory_mb
        self._min_disk_gb = min_disk_gb
        self._neighbors = neighbors()
        self.disturbances: list[str] = []
        self.problem: str | None = None
        self.lowest_memory_mb = host_memory_mb()
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def find_problem(self) -> str | None:
        memory = host_memory_mb()
        self.lowest_memory_mb = min(self.lowest_memory_mb, memory)
        if memory < self._min_memory_mb:
            return f"only {memory} MB of memory are available, and the limit is {self._min_memory_mb} MB"
        disk = shutil.disk_usage("/").free / 1e9
        if disk < self._min_disk_gb:
            return f"only {disk:.1f} GB of disk are free, and the limit is {self._min_disk_gb} GB"
        return None

    def watch_neighbors(self) -> None:
        """Records what other containers do, because a deployment or a restart can disturb a measurement."""
        now = neighbors()
        for name in self._neighbors.keys() | now.keys():
            old, new = self._neighbors.get(name), now.get(name)
            if old == new:
                continue
            if new is None:
                change = "stopped"
            elif old is None:
                change = "started"
            else:
                change = "restarted" if old[:2] != new[:2] else f"changed its health from {old[2]} to {new[2]}"
            self.disturbances.append(f"{time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())} {name} {change}")
            log(f"Neighbor: {name} {change}")
        self._neighbors = now

    def check(self) -> None:
        self.problem = self.problem or self.find_problem()
        if self.problem:
            raise GuardError(self.problem)

    def _run(self) -> None:
        while not self._stop.wait(CONFIG["guard"]["check_seconds"]):
            self.watch_neighbors()
            self.problem = self.find_problem()
            if self.problem:
                log(f"GUARD: {self.problem}. Removing the test stack.")
                # The main program waits for a container, so removing the containers ends its wait too.
                while not self._stop.is_set():
                    if containers := own("container"):
                        docker("rm", "--force", "--volumes", *containers, check=False)
                    self._stop.wait(1)
                return

    def __enter__(self) -> "Guard":
        self.check()
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._thread.join()


# The meter reads the control groups of our containers once a second.


class Meter:
    """Without caps, the processors and the memory of the whole host are the budget."""

    def __init__(self, *, has_caps: bool = True) -> None:
        reference = CONFIG["reference"]
        parts = {"db": "database", "api": "api", "web": "web"}
        self._cpus = len(reference["database"]["cpuset"].split(",")) if has_caps else os.cpu_count() or 1
        self._caps_mb = {part: reference[name]["memory_mb"] if has_caps else host_memory_mb("MemTotal") for part, name in parts.items()}
        self.samples: list[tuple[float, dict[str, tuple[int, int]], int, int]] = []
        self.busy: list[tuple[float, float]] = []  # How much of the host the neighbors used, in percent, each second.
        self._folders: dict[str, Path] = {}
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def follow(self, part: str, *, wait: bool = False) -> None:
        container = ""
        for _ in range(100 if wait else 1):  # `docker run` in the background needs a moment to make its container.
            if container := docker("inspect", "--format", "{{.Id}}", CONTAINERS[part], check=not wait):
                break
            time.sleep(0.1)
        self._folders[part] = Path(f"/sys/fs/cgroup/system.slice/docker-{container}.scope")

    def forget(self) -> None:
        self._folders = {}

    def folder(self, part: str) -> Path | None:
        return self._folders.get(part)

    def neighbor_ticks(self) -> dict[str, int]:
        """The processor time of each other container and of the login sessions, in microseconds."""
        groups = Path("/sys/fs/cgroup")
        used = {}
        for folder in [groups / "user.slice", *groups.glob("system.slice/docker-*.scope")]:
            if folder not in self._folders.values():
                with contextlib.suppress(OSError):
                    used[folder.name] = _read_numbers(folder / "cpu.stat")["usage_usec"]
        return used

    def busy_share(self, begin: float, end: float) -> float:
        """The percentage of this time in which the neighbors used more than config.toml allows."""
        window = [percent for at, percent in list(self.busy) if begin <= at <= end]
        return round(100 * sum(percent > CONFIG["neighbors"]["busy_percent"] for percent in window) / max(1, len(window)), 1)

    def wait_until_quiet(self) -> None:
        """Waits for a quiet host, but not forever. It never stops a neighbor."""
        spec = CONFIG["neighbors"]
        end = time.time() + 60 * spec["wait_minutes"]
        is_waiting = False
        while time.time() < end:
            now = time.time()
            if len([at for at, _ in list(self.busy) if at > now - spec["quiet_seconds"] - 2]) >= spec["quiet_seconds"] - 2:
                if not self.busy_share(now - spec["quiet_seconds"], now):
                    return
                if not is_waiting:
                    log("Waits, because a neighbor uses the processors")
                    is_waiting = True
            time.sleep(1)
        log("The neighbors stay busy. The case runs anyway, and its result says so.")

    def _run(self) -> None:
        old, old_time = self.neighbor_ticks(), time.time()
        while not self._stop.wait(1):
            new, now = self.neighbor_ticks(), time.time()
            used = sum(value - old[name] for name, value in new.items() if name in old) / 1e6
            self.busy.append((now, 100 * used / (os.cpu_count() or 1) / (now - old_time)))
            old, old_time = new, now
            values = {}
            for part, folder in list(self._folders.items()):
                with contextlib.suppress(OSError, KeyError):  # The control group is gone while its container is down.
                    processor = _read_numbers(folder / "cpu.stat")["usage_usec"]
                    memory = _read_numbers(folder / "memory.stat")
                    values[part] = (processor, memory["anon"] + memory["shmem"])
            ticks = [int(number) for number in Path("/proc/stat").read_text().split("\n")[0].split()[1:9]]
            busy = sum(ticks) - ticks[3] - ticks[4]  # All but idle and waiting for the disk.
            with self._lock:
                self.samples.append((time.time(), values, busy, ticks[7]))

    def usage(self, begin: float, end: float) -> dict[str, Any]:
        with self._lock:
            window = [sample for sample in self.samples if begin - 0.5 <= sample[0] <= end + 0.5]
        if len(window) < 2:
            raise RuntimeError("The meter has no samples of this window")
        seconds = window[-1][0] - window[0][0]
        used: dict[str, float] = {}
        for (_, old, _, _), (_, new, _, _) in zip(window, window[1:], strict=False):
            for part in new.keys() & old.keys():
                used[part] = used.get(part, 0) + max(0, new[part][0] - old[part][0]) / 1e6  # A restart sets the counter to zero.
        memory_mb = {part: max(s[1][part][1] for s in window if part in s[1]) / 2**20 for part in used}
        host = (window[-1][2] - window[0][2]) / TICKS_PER_SECOND
        stolen = (window[-1][3] - window[0][3]) / TICKS_PER_SECOND
        rig_cpus = len(CONFIG["reference"]["load"]["cpuset"].split(","))
        return {
            "cpu_percent": round(100 * sum(used.get(part, 0) for part in SERVICES) / self._cpus / seconds, 1),
            "cpu_percent_of_one_processor": {part: round(100 * value / seconds, 1) for part, value in used.items()},
            "rig_cpu_percent": round(100 * sum(used.get(part, 0) for part in ("rig", "device")) / rig_cpus / seconds, 1),
            "memory_mb": {part: round(value, 1) for part, value in memory_mb.items()},
            "memory_percent": {part: round(100 * memory_mb.get(part, 0) / cap, 1) for part, cap in self._caps_mb.items()},
            "other_processes_cpu_percent_of_host": round(100 * (host - sum(used.values())) / (os.cpu_count() or 1) / seconds, 1),
            "stolen_cpu_percent_of_host": round(100 * stolen / (os.cpu_count() or 1) / seconds, 2),
        }

    def memory(self, begin: float, end: float, points: int) -> list[list[Any]]:
        with self._lock:
            window = [(at, values) for at, values, _, _ in self.samples if begin <= at <= end and {"db", "api"} <= values.keys()]
        step = max(1, len(window) // points)
        return [[at, {part: round(values[part][1] / 2**20, 2) for part in ("db", "api")}] for at, values in window[::step]]


def _read_numbers(file: Path) -> dict[str, int]:
    return {name: int(value) for name, value in (line.split() for line in file.read_text().splitlines())}


# The images and the source of the commit under test.


class Version:
    """One commit: its source, its images and the rig image with its device library."""

    def __init__(self, ref: str, folder: Path) -> None:
        self.commit = git("rev-parse", f"{ref}^{{commit}}")
        self.short = self.commit[:7]
        self.source = folder / self.short
        if not self.source.exists():
            self.source.mkdir()
            archive = subprocess.run(["git", "-C", str(REPOSITORY), "archive", self.commit], capture_output=True, check=True).stdout
            with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
                tar.extractall(self.source, filter="data")
        self.images: dict[str, str] = {}
        self.origin = ""

    def prepare(self) -> None:
        """Uses the images that the local deployment built from this commit. Builds them from the archive when there are none.

        A tag of our own keeps an image when the deployment removes its old ones during a campaign.
        """
        known = docker("images", "--format", "{{.Repository}}:{{.Tag}}").splitlines()
        for part in SERVICES:
            self.images[part] = f"{NAME}-{part}:{self.commit}"
            found = [image for image in known if image.endswith(f"_{part}:{self.commit}")]
            if found and self.images[part] not in known:
                docker("tag", found[0], self.images[part])
                known.append(self.images[part])
        missing = [part for part in SERVICES if self.images[part] not in known]
        is_deployed = all(any(image.endswith(f"_{part}:{self.commit}") for image in known) for part in SERVICES)
        self.origin = "built by the local deployment" if is_deployed else "built by run.py from the archive of the commit"
        rig = self._stage_rig()
        self.images["rig"] = f"{NAME}-rig:{self.short}-{_hash(rig)}"
        if missing or self.images["rig"] not in known:
            with builder():
                for part in missing:
                    build(self.images[part], self.source / {"db": "db", "api": "api", "web": "web-client"}[part])
                build(self.images["rig"], rig, "qual/rig/Dockerfile")

    def _stage_rig(self) -> Path:
        """The rig comes from the working tree and the device library from the commit."""
        stage = self.source.parent / f"rig-{self.short}"
        shutil.rmtree(stage, ignore_errors=True)
        shutil.copytree(self.source / "device", stage / "device")
        shutil.copytree(QUAL, stage / "qual", ignore=shutil.ignore_patterns("results", "__pycache__", ".*", "*.md"))
        return stage

    def digests(self) -> dict[str, str]:
        return {part: docker("image", "inspect", "--format", "{{.Id}}", image) for part, image in self.images.items()}

    def routes(self) -> list[tuple[str, str]]:
        """Each route of the API, read from its router."""
        source = (self.source / "api/src/main.rs").read_text()
        found = []
        for path, handlers in re.findall(r'\.route\("([^"]+)", (.*)\)', source):
            found += [(method.upper(), path) for method in re.findall(r"\b(get|post|put|patch|delete)\(", handlers)]
        return found


def _hash(folder: Path) -> str:
    digest = hashlib.sha256()
    for file in sorted(path for path in folder.rglob("*") if path.is_file()):
        digest.update(str(file.relative_to(folder)).encode() + file.read_bytes())
    return digest.hexdigest()[:10]


@contextlib.contextmanager
def builder() -> Iterator[None]:
    """A BuildKit container with caps. The Docker daemon itself would build without any."""
    spec = CONFIG["build"]
    docker("run", "--detach", "--privileged", "--name", BUILDER, *limits("load", spec["memory_mb"]), spec["image"])
    try:
        docker("buildx", "create", "--name", BUILDER, "--driver", "remote", f"docker-container://{BUILDER}")
        yield
    finally:
        docker("buildx", "rm", "--force", BUILDER, check=False)
        docker("rm", "--force", "--volumes", BUILDER, check=False)


def build(image: str, folder: Path, file: str = "Dockerfile") -> None:
    log(f"Building {image}")
    docker("buildx", "build", "--builder", BUILDER, "--load", "--tag", image, "--file", str(folder / file), str(folder))


# The stack and what the rig may ask for.


class Stack:
    """One fresh database, API and web proxy, from the Compose file of the commit and stack.yml."""

    def __init__(self, version: Version, meter: Meter, *, has_small_disk: bool = False, has_caps: bool = True) -> None:
        self.version = version
        self._meter = meter
        self._has_small_disk = has_small_disk
        self._has_caps = has_caps
        self.passwords = {"admin": secrets.token_urlsafe(24), "tester": secrets.token_urlsafe(24)}
        self.database_password = secrets.token_urlsafe(24)
        self.api_key = ""
        reference = CONFIG["reference"]
        settings: dict[str, str] = {
            "POSTGRES_PASSWORD": self.database_password,
            "PRAXIS_ADMIN_PASSWORD": self.passwords["admin"],
            "QUAL_CPU_SHARES": str(reference["cpu_shares"]),
            "QUAL_OOM_SCORE": str(reference["oom_score_adj"]),
            "QUAL_DB_TUNE_MEMORY": f"{reference['database']['memory_mb']}MB",
            "QUAL_DISK_MB": str(CONFIG["faults"]["disk_mb"]),
        }
        settings |= {f"QUAL_{name.upper()}": value for name, value in CONFIG["deployed"].items()}
        for part, name in (("DB", "database"), ("API", "api"), ("WEB", "web")):
            settings |= {
                f"QUAL_{part}_IMAGE": version.images[part.lower()],
                f"QUAL_{part}_CPUSET": reference[name]["cpuset"],
                f"QUAL_{part}_MEMORY": f"{reference[name]['memory_mb']}m",
            }
        keep = {name: value for name, value in os.environ.items() if name in ("PATH", "HOME", "USER")}
        self._environment = keep | settings
        files = [version.source / "docker-compose.yml", QUAL / "stack.yml"]
        files += [QUAL / ("stack-caps.yml" if has_caps else "stack-deployed.yml")]
        files += [QUAL / "stack-disk.yml"] if has_small_disk else []
        self._compose = ["compose", "--project-name", NAME, "--project-directory", str(version.source), "--env-file", "/dev/null"]
        self._compose += [argument for file in files for argument in ("--file", str(file))]

    def compose(self, *arguments: str, check: bool = True) -> str:
        return docker(*self._compose, *arguments, env=self._environment, check=check)

    def __enter__(self) -> "Stack":
        try:
            self.compose("up", "--detach", "--wait", "db", "api", "web")
            for part in SERVICES:
                self._meter.follow(part)
            if self._has_small_disk:
                self._run(DISK, CONFIG["faults"]["disk_mb"] + 100, ["--volume", f"{NAME}_timescaledb_data:/disk"], "sleep", "infinity")
            docker("exec", "--interactive", SERVICES["api"], "/praxis-api", "add-user", "tester", stdin=self.passwords["tester"] + "\n")
            if not self._has_caps:
                self._check_deployed_settings()
            self.api_key = docker("exec", SERVICES["api"], "/praxis-api", "add-key", "qualification")
            time.sleep(6)  # The API reads new keys and users every 5 seconds.
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *_: object) -> None:
        self._meter.forget()
        docker("rm", "--force", RIG, DEVICE, DISK, check=False)
        self.compose("down", "--volumes", "--timeout", "5", check=False)

    def _run(self, name: str, memory_mb: int, options: Sequence[str], *command: str, env: dict[str, str] | None = None) -> None:
        docker(
            "run", "--detach", "--name", name, "--network", NETWORK, *limits("load", memory_mb), *options, self.version.images["rig"], *command,
            env=os.environ | (env or {}),
        )  # fmt: skip

    def _check_deployed_settings(self) -> None:
        """A database with other settings would not have the rating of the deployed one."""
        expected: dict[str, str] = CONFIG["deployed"]
        found = self.database_settings()
        if wrong := {name: found.get(name) for name, value in expected.items() if found.get(name) != value}:
            raise RuntimeError(f"The database settings differ from the deployed ones: {wrong} instead of {expected}")

    def database_settings(self) -> dict[str, str]:
        names = "shared_buffers effective_cache_size work_mem maintenance_work_mem max_wal_size min_wal_size wal_buffers checkpoint_timeout "
        names += "checkpoint_completion_target synchronous_commit fsync full_page_writes max_connections max_worker_processes "
        names += "max_parallel_workers max_parallel_workers_per_gather max_locks_per_transaction timescaledb.max_background_workers server_version"
        listed = ",".join(f"'{name}'" for name in names.split())
        query = f"SELECT name || '=' || current_setting(name) FROM pg_settings WHERE name IN ({listed}) ORDER BY name"
        query += "; SELECT 'timescaledb=' || extversion FROM pg_extension WHERE extname = 'timescaledb'"
        lines = docker("exec", SERVICES["db"], "psql", "-U", "praxis", "-d", "praxis", "-tAc", query).splitlines()
        return dict(line.split("=", 1) for line in lines if "=" in line)

    def save_logs(self, folder: Path, case: str) -> None:
        for part, name in SERVICES.items():
            done = subprocess.run(["docker", "logs", "--timestamps", name], text=True, capture_output=True)
            (folder / f"{case}.{part}.log").write_text(done.stdout + done.stderr)

    # The actions that the rig may ask for. Each `part` is a name in CONTAINERS, so the rig cannot reach another container.

    def kill(self, part: str) -> None:
        docker("kill", CONTAINERS[part])

    def start(self, part: str) -> None:
        docker("start", CONTAINERS[part])

    def pause(self, part: str) -> None:
        docker("pause", CONTAINERS[part])

    def unpause(self, part: str) -> None:
        docker("unpause", CONTAINERS[part])

    def slow(self, part: str) -> None:
        docker("update", "--cpu-period", "100000", "--cpu-quota", "10000", CONTAINERS[part])

    def full_speed(self, part: str) -> None:
        docker("update", "--cpu-quota", "-1", CONTAINERS[part])

    def cut(self, part: str) -> None:
        docker("network", "disconnect", NETWORK, CONTAINERS[part])

    def join(self, part: str) -> None:
        docker("network", "connect", NETWORK, CONTAINERS[part])

    def fill_disk(self) -> None:
        # dd ends with an error when the disk is full, and that is the purpose.
        docker("exec", DISK, "dd", "if=/dev/zero", "of=/disk/.praxis-qual-fill", "bs=1M", check=False)

    def free_disk(self) -> None:
        docker("exec", DISK, "rm", "/disk/.praxis-qual-fill")

    def wait_healthy(self, part: str) -> None:
        for _ in range(240):
            if docker("inspect", "--format", "{{.State.Health.Status}}", CONTAINERS[part]) == "healthy":
                return
            time.sleep(0.5)
        raise RuntimeError(f"{part} did not become healthy in 2 minutes")

    def start_devices(self, settings: dict[str, Any]) -> None:
        docker("rm", "--force", DEVICE, check=False)
        env = {"DEVICES": json.dumps(settings), "PRAXIS_API_KEY": self.api_key, "INGEST_URL": "ws://web:3000/api/v1/ws/ingest"}
        options = [option for name in env for option in ("--env", name)]
        self._run(DEVICE, CONFIG["reference"]["load"]["memory_mb"], options, "python", "-m", "rig.library", env=env)
        self._meter.follow("device")

    def stop_devices(self) -> list[dict[str, Any]]:
        docker("stop", "--timeout", "110", DEVICE)
        code = docker("inspect", "--format", "{{.State.ExitCode}}", DEVICE)
        done = subprocess.run(["docker", "logs", DEVICE], text=True, capture_output=True)
        docker("rm", "--force", DEVICE)
        if code != "0":
            raise RuntimeError(f"The devices ended with code {code}: {done.stderr[-2000:]}")
        return [json.loads(line) for line in done.stdout.splitlines() if line.startswith("{")]

    def usage(self, begin: float, end: float) -> dict[str, Any]:
        return self._meter.usage(begin, end)

    def memory(self, begin: float, end: float, points: int) -> list[list[Any]]:
        return self._meter.memory(begin, end, points)

    def states(self) -> dict[str, dict[str, int]]:
        """How often Docker restarted each container and how many of its processes the kernel killed."""
        found = {}
        for part, name in SERVICES.items():
            restarts = int(docker("inspect", "--format", "{{.RestartCount}}", name))
            folder, kills = self._meter.folder(part), 0
            with contextlib.suppress(OSError):
                kills = _read_numbers(folder / "memory.events")["oom_kill"] if folder else 0
            found[part] = {"restarts": restarts, "kills": kills}
        return found


ACTIONS = (
    "kill", "start", "pause", "unpause", "slow", "full_speed", "cut", "join", "fill_disk", "free_disk", "wait_healthy", "start_devices",
    "stop_devices", "usage", "memory", "states",
)  # fmt: skip


def run_case(stack: Stack, meter: Meter, case: str, profile: dict[str, Any], known: dict[str, Any], log_file: Path) -> dict[str, Any]:
    """Runs one case in the rig container and answers its requests."""
    spec = {
        "case": case,
        "config": CONFIG,
        "profile": profile,
        "limits": {item["id"]: item.get("max", item.get("min")) for item in REQUIREMENTS},
        "api_key": stack.api_key,
        "passwords": stack.passwords,
        "database_password": stack.database_password,
        "routes": stack.version.routes(),
        "known": known,
    }
    command = ["docker", "run", "--interactive", "--rm", "--name", RIG, "--network", NETWORK, *limits("load"), stack.version.images["rig"]]
    rig = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    assert rig.stdin and rig.stdout and rig.stderr
    errors = rig.stderr

    def copy_log() -> None:
        with log_file.open("a") as file:
            for line in errors:
                print(f"  {line}", end="", flush=True)
                file.write(line)
                file.flush()

    copier = threading.Thread(target=copy_log, daemon=True)
    copier.start()
    rig.stdin.write(json.dumps(spec) + "\n")
    rig.stdin.flush()
    meter.follow("rig", wait=True)
    result: dict[str, Any] | None = None
    for line in rig.stdout:
        message = json.loads(line)
        if "result" in message:
            result = message["result"]
            continue
        try:
            if message["ask"] not in ACTIONS:
                raise ValueError("this is not an action")
            action: Callable[..., Any] = getattr(stack, message["ask"])
            answer = {"answer": action(**message["arguments"])}
        except Exception as error:
            answer = {"error": str(error)}
        rig.stdin.write(json.dumps(answer) + "\n")
        rig.stdin.flush()
    rig.wait()
    copier.join()
    if result is None:
        raise RuntimeError(f"{case} did not finish. The rig ended with code {rig.returncode}. See {log_file.name}")
    return result


# TC-00, the entry checks.

_CHECKS = {
    "device": (
        "ghcr.io/astral-sh/uv:0.14.0-python3.13-trixie-slim",
        "cd device && uv sync --locked && uv run python -m unittest discover -s tests && uv run --with mypy==2.5.0 mypy --strict src main.py && uv build",
    ),
    "simulator": ("ghcr.io/astral-sh/uv:0.14.0-python3.13-trixie-slim", "cd simulator && uv sync --locked && uv run python -m unittest discover -s tests"),
    "web-client": ("node:22-bookworm-slim", "cd web-client && npm ci && npm run lint && npm test && npm run build"),
    "api": (
        f"{NAME}-entry:1.92",
        "cd api && cargo fmt --check && cargo clippy --locked --all-targets -- -D warnings && cargo test --locked"
        " && cd tests && uv run --locked python -m unittest discover",
    ),
}


def entry_checks(version: Version, logs: Path) -> dict[str, Any]:
    """What .github/workflows/test.yml runs, on a copy of the commit."""
    results: dict[str, Any] = {}
    network, database = f"{NAME}-entry", f"{NAME}-entry-db"
    entry_image = _CHECKS["api"][0]
    if entry_image not in own("image"):
        with builder():
            build(entry_image, QUAL / "rig", "entry.Dockerfile")
    docker("network", "create", network)
    try:
        for name, (image, command) in _CHECKS.items():
            log(f"TC-00 {name}: running its tests")
            environment = []
            if name == "api":
                password = secrets.token_urlsafe(16)
                settings = {"POSTGRES_USER": "praxis", "POSTGRES_PASSWORD": password, "POSTGRES_DB": "praxis"}
                options = [option for item in settings for option in ("--env", item)]
                docker(
                    "run", "--detach", "--name", database, "--network", network, *limits("database", 1024), *options, version.images["db"],
                    env=os.environ | settings,
                )  # fmt: skip
                for _ in range(120):
                    if docker("exec", database, "psql", "-h", "127.0.0.1", "-U", "praxis", "-c", "SELECT 1", check=False):
                        break
                    time.sleep(1)
                environment = ["--env", f"DATABASE_URL=postgresql://praxis:{password}@{database}:5432/praxis"]
            start = time.monotonic()
            done = subprocess.run(
                ["docker", "run", "--rm", "--name", f"{NAME}-entry-{name}", "--network", network, *limits("load", CONFIG["build"]["memory_mb"]),
                 *environment, "--volume", f"{version.source}:/source:ro", image, "sh", "-c", f"cp -r /source /work && cd /work && {command}"],
                text=True, capture_output=True,
            )  # fmt: skip
            (logs / f"TC-00.{name}.log").write_text(done.stdout + done.stderr)
            results[name] = {"passes": done.returncode == 0, "seconds": round(time.monotonic() - start)}
            log(f"TC-00 {name}: {'pass' if done.returncode == 0 else 'FAIL'}")
    finally:
        docker("rm", "--force", "--volumes", database, check=False)
        docker("network", "rm", network, check=False)
    return results


# Verdicts and the report.


def judge(requirement: dict[str, Any], values: Sequence[float], doubt: str | None) -> str:
    """Repetitions that disagree about the limit give no verdict."""
    meets = [value <= requirement["max"] if "max" in requirement else value >= requirement["min"] for value in values]
    if doubt or not values or len(set(meets)) > 1:
        return "inconclusive"
    return "pass" if meets[0] else "fail"


def verdicts(cases: dict[str, Any], planned: Sequence[str] = CASES) -> list[dict[str, Any]]:
    found = []
    for requirement in REQUIREMENTS:
        required = set(requirement["cases"]).intersection(planned)
        if not required:
            continue
        rows = []
        for case, result in cases.items():
            if case not in required:
                continue
            values = result.get("requirements", {}).get(requirement["id"])
            if values is not None:
                doubt = result["inconclusive"].get(requirement["id"])
                verdict = judge(requirement, values, doubt)
                # A pass beside a busy neighbor stays a pass. A slow answer may be the fault of the neighbor.
                if verdict == "fail" and requirement["id"].startswith(TIMED_REQUIREMENTS) and result.get("is_disturbed"):
                    verdict, doubt = "inconclusive", "a neighbor used the processors"
                rows.append({"case": case, "values": values, "verdict": verdict, "doubt": doubt})
        states = {row["verdict"] for row in rows}
        missing = required - {row["case"] for row in rows}
        overall = "fail" if "fail" in states else "inconclusive" if "inconclusive" in states or missing else "pass"
        limit = f"at most {requirement['max']}" if "max" in requirement else f"at least {requirement['min']}"
        found.append({"id": requirement["id"], "title": requirement["title"], "limit": limit, "verdict": overall, "missing": sorted(missing), "cases": rows})
    return found


def matrix(results: dict[str, Any]) -> str:
    """The generated part of report.md."""
    counts = {verdict: sum(item["verdict"] == verdict for item in results["verdicts"]) for verdict in ("pass", "fail", "inconclusive")}
    lines = [
        "## Matrix of requirements", "",
        f"{counts['pass']} pass, {counts['fail']} fail, {counts['inconclusive']} inconclusive.", "",
        "| Requirement | Case | Measured | Limit | Verdict |", "|---|---|---|---|---|",
    ]  # fmt: skip
    for item in results["verdicts"]:
        for row in item["cases"]:
            measured = ", ".join("never" if value > 1e300 else f"{value:g}" for value in row["values"]) + (f" ({row['doubt']})" if row["doubt"] else "")
            lines.append(f"| {item['id']} {item['title']} | {row['case']} | {measured} | {item['limit']} | {row['verdict']} |")
        for case in item["missing"]:
            lines.append(f"| {item['id']} {item['title']} | {case} | No measurement | {item['limit']} | inconclusive |")
    return "\n".join(lines) + "\n"


def describe_host() -> dict[str, Any]:
    model = re.search(r"model name\s*: (.*)", Path("/proc/cpuinfo").read_text())
    # The database and the load must not share a physical core.
    siblings = Path("/sys/devices/system/cpu/cpu0/topology/thread_siblings_list").read_text().strip().replace("-", ",")
    if siblings != CONFIG["reference"]["database"]["cpuset"]:
        log(f"WARNING: processor 0 shares a core with {siblings}, and config.toml expects {CONFIG['reference']['database']['cpuset']}")
    return {
        "processor": model[1] if model else "unknown",
        "processors": os.cpu_count(),
        "siblings_of_processor_0": siblings,
        "kernel": os.uname().release,
        "docker": docker("version", "--format", "{{.Server.Version}}"),
        "available_memory_mb": host_memory_mb(),
        "free_disk_gb": round(shutil.disk_usage("/").free / 1e9, 1),
    }


def campaign(version: Version, profile_name: str, cases: Sequence[str], folder: Path, guard: Guard, *, earlier: dict[str, Any] | None = None, has_caps: bool = True) -> dict[str, Any]:
    """Runs the cases, each on a fresh stack, and writes results.json after each one."""
    profile = CONFIG["profile"][profile_name]
    logs = folder / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    results: dict[str, Any] = {
        "commit": version.commit, "images": version.images, "digests": version.digests(), "images_origin": version.origin,
        "profile": profile_name, "has_caps": has_caps, "settings": profile, "host": describe_host(), "started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "cases": {}, "discarded": [], "metrics": {}, "verdicts": [], "errors": {},
    }  # fmt: skip
    if earlier:
        if any(earlier.get(key) != results[key] for key in ("commit", "profile", "settings", "has_caps")):
            raise ValueError("--keep needs the same commit, profile settings and resource caps as the saved run")
        results |= {name: earlier[name] for name in ("cases", "discarded", "errors", "entry_checks", "started") if name in earlier}
    old_disturbances: list[str] = earlier["disturbances"] if earlier else []
    file = folder / "results.json"
    meter = Meter(has_caps=has_caps)
    for case in cases:
        log(f"{case} begins")
        guard.check()
        results["cases"].pop(case, None)
        results["errors"].pop(case, None)
        try:
            if case == "TC-00":
                results.pop("entry_checks", None)
                results["entry_checks"] = entry_checks(version, logs)
                if not all(check["passes"] for check in results["entry_checks"].values()):
                    raise RuntimeError("The existing tests fail, so the campaign cannot start")
            attempts = CONFIG["neighbors"]["attempts"] if case in TIMED_CASES and profile_name != "smoke" else 1
            for attempt in range(1, attempts + 1):
                if attempts > 1:
                    meter.wait_until_quiet()
                begin = time.time()
                with Stack(version, meter, has_small_disk=case == "TC-07D", has_caps=has_caps) as stack:
                    results.setdefault("database_settings", stack.database_settings())
                    try:
                        result = run_case(stack, meter, case, profile, results["cases"], logs / f"{case}.rig.log")
                    finally:
                        stack.save_logs(logs, case)
                share = meter.busy_share(begin, time.time())
                result |= {"rig": version.images["rig"], "began": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(begin))}
                result |= {"neighbors_busy_percent_of_time": share, "is_disturbed": share > CONFIG["neighbors"]["allowed_percent_of_time"]}
                if not result["is_disturbed"] or attempt == attempts:
                    results["cases"][case] = result
                    break
                # The load of the neighbors decides this. The verdict of the attempt does not.
                log(f"{case} runs again, because neighbors were busy for {share}% of the time")
                results["discarded"].append({"case": case, "neighbors_busy_percent_of_time": share, "requirements": result["requirements"]})
        except (Exception, KeyboardInterrupt) as error:
            results["errors"][case] = str(error) or type(error).__name__
            log(f"{case} ERROR: {results['errors'][case]}")
            if case == "TC-00" or isinstance(error, KeyboardInterrupt):
                raise
            guard.check()
        finally:
            # A stopped rerun must also replace the previous verdict on disk.
            results["metrics"] = {name: values for result in results["cases"].values() for name, values in result["metrics"].items()}
            results["verdicts"] = verdicts(results["cases"], CASES if has_caps else DEPLOYED_CASES)
            results["ended"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            results["lowest_available_memory_mb"] = guard.lowest_memory_mb
            results["disturbances"] = old_disturbances + guard.disturbances
            # JSON has no infinity. A value that never came is written as a very high number.
            file.write_text(json.dumps(json.loads(json.dumps(results), parse_constant=lambda _: 1e308), indent=1))
            (folder / "matrix.md").write_text(matrix(results))
    return results


def versus(old: Version, new: Version, runs: int, folder: Path, guard: Guard) -> None:
    """Alternates the two versions in random order. A comparison of one commit with itself measures the noise of this host."""
    is_calibration = old.commit == new.commit
    files: dict[str, list[Path]] = {"old": [], "new": []}
    for number in range(1, runs + 1):
        order = [("old", old), ("new", new)]
        random.shuffle(order)
        for side, version in order:
            log(f"Run {number} of {runs}: {side} {version.short}")
            campaign(version, "compare", COMPARED_CASES, folder / f"{side}-{number}", guard)
            files[side].append(folder / f"{side}-{number}" / "results.json")
    noise: dict[str, float] = {}
    if not is_calibration and (earlier := sorted((QUAL / "results").glob("*/noise.json"))):
        noise = json.loads(earlier[-1].read_text())
    judgements = compare.compare(files["old"], files["new"], noise)
    if is_calibration:
        (folder / "noise.json").write_text(json.dumps({item.metric: round(abs(item.change_percent), 2) for item in judgements}, indent=1))
    text = f"Old {old.commit}, new {new.commit}, {runs} runs each.\n\n{compare.table(judgements)}\n"
    (folder / "comparison.md").write_text(text)
    print(text)


def static_check(version: Version) -> None:
    """Check the types and run the offline tests before a campaign."""
    command = "uv sync --locked --project rig -q && python -m mypy --strict run.py compare.py test_qual.py rig && python -m unittest test_qual"
    docker("run", "--rm", "--name", f"{NAME}-check", *limits("load"), version.images["rig"], "sh", "-c", command)
    log("The type checks and offline tests passed")


def result_folder(name: str) -> Path:
    folder = QUAL / "results" / f"{time.strftime('%Y-%m-%d', time.gmtime())}-{name}"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def main() -> None:
    parser = argparse.ArgumentParser(description="Runs the Praxis qualification program. See qual/PROGRAM.md.")
    parser.add_argument("--profile", choices=("smoke", "standard", "soak"))
    parser.add_argument("--ref", default="HEAD", help="the commit under test, or the new commit of a comparison")
    parser.add_argument("--cases", nargs="+", choices=CASES, default=CASES)
    parser.add_argument("--deployed", action="store_true", help="run TC-02 to TC-05 without caps, as docker-compose.yml deploys Praxis")
    parser.add_argument("--versus", metavar="REF", help="compare --ref with this older commit")
    parser.add_argument("--runs", type=int, default=5, help="runs per version in a comparison")
    parser.add_argument("--keep", action="store_true", help="keep the cases of an earlier run in the same result folder")
    parser.add_argument("--check", action="store_true", help="check the types and run the offline tests")
    parser.add_argument("--prove-guard", action="store_true", help="start a stack with a memory limit that this host already exceeds")
    parser.add_argument("--clean", action="store_true", help="remove everything that an interrupted campaign left behind, and its images")
    arguments = parser.parse_args()
    if arguments.clean:
        remove_everything(with_images=True)
        return
    if left := own("container"):
        sys.exit(f"Another campaign runs, or was interrupted: {left}. Use --clean when none runs.")
    if not (arguments.profile or arguments.deployed or arguments.versus or arguments.check or arguments.prove_guard):
        parser.error("choose --profile, --deployed, --versus, --check, --prove-guard or --clean")

    def stop(*_: object) -> None:
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    spec = CONFIG["guard"]
    work = Path(tempfile.mkdtemp(prefix=f"{NAME}-"))
    try:
        with Guard(spec["min_available_memory_mb"], spec["min_free_disk_gb"]) as guard:
            version = Version(arguments.ref, work)
            version.prepare()
            if arguments.check:
                static_check(version)
            if arguments.versus:
                old = Version(arguments.versus, work)
                old.prepare()
                name = f"{old.short}-versus-{version.short}"
                versus(old, version, arguments.runs, result_folder(name), guard)
            if arguments.profile or arguments.deployed:
                profile = arguments.profile or "standard"
                cases = [case for case in arguments.cases if case in DEPLOYED_CASES or not arguments.deployed]
                folder = result_folder(version.short + "-deployed" * arguments.deployed + "-smoke" * (profile == "smoke"))
                file = folder / "results.json"
                earlier = json.loads(file.read_text()) if arguments.keep and file.exists() else None
                results = campaign(version, profile, cases, folder, guard, earlier=earlier, has_caps=not arguments.deployed)
                print(matrix(results))
            if arguments.prove_guard:
                prove_guard(version)
    except GuardError as error:
        sys.exit(f"The guard ended the campaign: {error}")
    finally:
        remove_everything()
        shutil.rmtree(work, ignore_errors=True)


def prove_guard(version: Version) -> None:
    """Starts a stack under a guard whose memory limit this host already exceeds. The guard must remove the stack."""
    meter = Meter()
    strict = Guard(0, 0)
    with Stack(version, meter):
        running = own("container")
        strict._min_memory_mb = host_memory_mb() + 1_000_000
        strict._thread.start()
        time.sleep(CONFIG["guard"]["check_seconds"] + 15)
        left = own("container")
        problem = strict.problem
        strict._stop.set()
    log(f"The guard saw: {problem}. It removed {running} and left {left}.")
    if not problem or left:
        sys.exit("The guard does NOT work")


if __name__ == "__main__":
    main()
