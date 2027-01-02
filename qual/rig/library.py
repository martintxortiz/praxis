"""Runs the mission devices with the real device library, in a container of its own.

run.py starts it with `python -m rig.library`. The environment variable DEVICES holds the settings.
After SIGTERM it waits until Praxis has stored everything, and prints one JSON report.
"""

import json
import logging
import multiprocessing
import os
import signal
import sys
import time
from dataclasses import asdict, dataclass, field
from multiprocessing.synchronize import Event, Lock
from typing import Any

import praxis_device.buffer
from praxis_device import Device as Library

from rig.mission import Column, Device

CLOSE_SECONDS = 90
LOG_LINES = 50


@dataclass
class LibraryReport:
    device: int
    frames: int  # Frames that the program pushed.
    unconfirmed: int = 0  # Frames that the library still held when it closed.
    safe_calls: int = 0  # How often the library put the hardware in its safe state.
    log: list[str] = field(default_factory=list)


class _Log(logging.Handler):
    def __init__(self, lines: list[str]) -> None:
        super().__init__(logging.WARNING)
        self._lines = lines

    def emit(self, record: logging.LogRecord) -> None:
        line = record.getMessage()
        if line not in self._lines and (len(self._lines) < LOG_LINES or line.startswith("Closed before")):
            self._lines.append(line)


def _run(device: Device, drops_unsent: bool, stop: Event, output: Lock) -> None:
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    report = LibraryReport(device.id, 0)
    logging.getLogger().addHandler(_Log(report.log))

    def make_safe() -> None:
        report.safe_calls += 1

    library = Library(device.id, os.environ["INGEST_URL"], on_connection_lost=make_safe)
    for column in device.columns:
        for key in column.keys():
            if column.kind == "event":
                library.create_event(key, system="Rig", text="Rig event", level="warning")
            else:
                library.create_channel(key, data_type=float if column.kind == "number" else bool)
    for command in device.commands:
        library.create_command(command, data_type=bool, handler=lambda _: None)

    size = device.samples_per_frame
    while not stop.is_set():
        wait = device.due(report.frames) - time.time()
        if wait > 0:
            stop.wait(wait)
            continue
        numbers = range(report.frames * size, (report.frames + 1) * size)
        times = [(device.start_us + n * device.period_us) * 1000 for n in numbers]
        columns: dict[str, list[Any]] = {}
        for column in device.columns:
            values = [column.value(n) for n in numbers]
            columns |= dict.fromkeys(column.keys(), values)
        library.push_batch(columns, timestamps_ns=times)
        report.frames += 1
        if drops_unsent and not library.is_connected:  # The planted fault: a device that forgets what it measured while it was offline.
            with library._changed:
                library._buffer.remove_until(library._buffer.next_seq - 1)
    library.close(CLOSE_SECONDS)
    unconfirmed = [line for line in report.log if line.startswith("Closed before")]
    report.unconfirmed = int(unconfirmed[0].split()[-2]) if unconfirmed else 0
    with output:  # Two reports at the same time would mix.
        print(json.dumps(asdict(report)), flush=True)


def main() -> None:
    settings = json.loads(os.environ["DEVICES"])
    if "buffer_bytes" in settings:
        praxis_device.buffer.MAX_MEMORY_BYTES = settings["buffer_bytes"]
    stop, output = multiprocessing.Event(), multiprocessing.Lock()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    processes = []
    for spec in settings["devices"]:
        columns = tuple(Column(**column) for column in spec.pop("columns"))
        device = Device(columns=columns, commands=tuple(spec.pop("commands")), **spec)
        processes.append(multiprocessing.Process(target=_run, args=(device, settings.get("drops_unsent", False), stop, output)))
        processes[-1].start()
    for process in processes:
        process.join()
    sys.exit(max(abs(process.exitcode or 0) for process in processes))


if __name__ == "__main__":
    main()
