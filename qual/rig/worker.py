"""Runs a coroutine in its own process until the caller stops it, because one Python process cannot drive all of the load."""

import asyncio
import multiprocessing
from collections.abc import Callable, Coroutine
from multiprocessing.connection import Connection
from multiprocessing.synchronize import Event
from typing import Any

_context = multiprocessing.get_context("spawn")

POLL_SECONDS = 0.05


async def wait_for_stop(stop: Event) -> None:
    while not stop.is_set():
        await asyncio.sleep(POLL_SECONDS)


def _run(work: Callable[..., Coroutine[Any, Any, Any]], arguments: tuple[Any, ...], stop: Event, results: Connection) -> None:
    results.send(asyncio.run(work(*arguments, stop)))


class Worker[T]:
    """`work` gets its arguments and an event. It returns its report soon after the event is set."""

    def __init__(self, work: Callable[..., Coroutine[Any, Any, T]], *arguments: Any) -> None:
        self._stop = _context.Event()
        self._results, sender = _context.Pipe(duplex=False)
        self._process = _context.Process(target=_run, args=(work, arguments, self._stop, sender), daemon=True)
        self._process.start()
        sender.close()  # The pipe now ends when the process dies, so that `finish` cannot wait forever.

    def ask_to_stop(self) -> None:
        self._stop.set()

    def finish(self) -> T:
        self._stop.set()
        try:
            report: T = self._results.recv()
        except EOFError as error:
            raise RuntimeError("A worker process of the rig died") from error
        self._process.join()
        return report
