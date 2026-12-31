import logging
import secrets
import sqlite3
from contextlib import suppress
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

MAX_MEMORY_BYTES = 100_000_000
MAX_DISK_BYTES = 1_000_000_000


class Buffer:
    """Keeps numbered frames until the API has stored them, in memory or in a file."""

    def __init__(self, path: Path | None = None) -> None:
        self._path = path
        self._dropped = 0
        self._had_backlog = False
        self._database = self._open()
        newest = self._query("SELECT max(seq) FROM frame")[0][0]
        if newest is None:
            self.next_seq = 0
            self._query("VACUUM")
            self._query("DELETE FROM session")
            self._query("INSERT INTO session VALUES (?)", secrets.token_hex(8))
        else:
            self.next_seq = int(newest) + 1
            self._had_backlog = True
        rows = self._query("SELECT id FROM session")
        if not rows:
            new_id = secrets.token_hex(8)
            self._query("INSERT INTO session VALUES (?)", new_id)
            self.session = new_id
        else:
            self.session = str(rows[0][0])

    def __len__(self) -> int:
        return int(self._query("SELECT count(*) FROM frame")[0][0])

    def add(self, message: str) -> None:
        while True:
            try:
                self._database.execute("INSERT INTO frame VALUES (?, ?)", (self.next_seq, message))
                break
            except sqlite3.DatabaseError as error:
                if error.sqlite_errorcode != sqlite3.SQLITE_FULL or not self._drop_oldest():
                    self._use_memory(error)
        self.next_seq += 1
        if self.next_seq % 100 == 0:
            self._had_backlog = True

    def next_after(self, seq: int) -> tuple[int, str] | None:
        frames = self._query("SELECT seq, message FROM frame WHERE seq > ? ORDER BY seq LIMIT 1", seq)
        return (int(frames[0][0]), str(frames[0][1])) if frames else None

    def remove_until(self, seq: int) -> None:
        self._query("DELETE FROM frame WHERE seq <= ?", seq)
        if self._had_backlog and self._query("SELECT 1 FROM frame LIMIT 1") == []:
            self._had_backlog = False
            self._query("PRAGMA incremental_vacuum")

    def close(self) -> None:
        self._database.close()

    def _open(self) -> sqlite3.Connection:
        if self._path:
            self._path.parent.mkdir(parents=True, exist_ok=True)
        for attempt in range(2):
            database = sqlite3.connect(self._path or ":memory:", timeout=0, autocommit=True, check_same_thread=False)
            try:
                database.execute("PRAGMA locking_mode = EXCLUSIVE")
                database.execute("PRAGMA auto_vacuum = INCREMENTAL")
                database.execute("PRAGMA journal_mode = WAL")
                database.execute("PRAGMA synchronous = NORMAL")
                page_size = database.execute("PRAGMA page_size").fetchone()[0]
                max_bytes = MAX_DISK_BYTES if self._path else MAX_MEMORY_BYTES
                database.execute(f"PRAGMA max_page_count = {max_bytes // page_size}")
                database.execute("CREATE TABLE IF NOT EXISTS session (id TEXT NOT NULL)")
                database.execute("CREATE TABLE IF NOT EXISTS frame (seq INTEGER PRIMARY KEY, message TEXT NOT NULL)")
                return database
            except sqlite3.DatabaseError as error:
                database.close()
                if error.sqlite_errorcode in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                    raise RuntimeError(f"Cannot use {self._path}, another program may be using it: {error}") from error
                if self._path and attempt == 0 and error.sqlite_errorcode in (sqlite3.SQLITE_CORRUPT, sqlite3.SQLITE_NOTADB):
                    logger.error("Buffer file %s is corrupted, recreating it: %s", self._path, error)
                    for suffix in ("", "-wal", "-shm"):
                        with suppress(OSError):
                            Path(f"{self._path}{suffix}").unlink()
                    continue
                if self._path:
                    logger.error("Cannot open %s, falling back to memory: %s", self._path, error)
                    self._path = None
                    return self._open()
                raise RuntimeError(f"Cannot open memory buffer: {error}") from error
        raise RuntimeError(f"Cannot open buffer {self._path}")

    def _query(self, statement: str, *values: object) -> list[Any]:
        try:
            return self._database.execute(statement, values).fetchall()
        except sqlite3.DatabaseError as error:
            self._use_memory(error)
            return self._database.execute(statement, values).fetchall()

    def _drop_oldest(self) -> bool:
        if self._dropped % 1000 == 0:
            logger.error("The API has been unavailable for too long: losing the oldest values")
        self._dropped += 10
        try:
            return self._database.execute("DELETE FROM frame WHERE seq IN (SELECT seq FROM frame ORDER BY seq LIMIT 10)").rowcount > 0
        except sqlite3.DatabaseError:
            return False

    def _use_memory(self, error: sqlite3.DatabaseError) -> None:
        if self._path is None:
            raise error
        logger.error("Cannot use %s, so a crash loses unsent values from now on: %s", self._path, error)
        with suppress(sqlite3.DatabaseError):
            self._database.close()
        self._path = None
        self._database = self._open()
