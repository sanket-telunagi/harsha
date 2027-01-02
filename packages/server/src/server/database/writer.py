"""Dedicated single-writer OS thread for SQLite with SAVEPOINT group commit."""

from __future__ import annotations

import asyncio
import contextlib
import queue
import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypeVar

import apsw

from server.database.connection import open_connection
from server.database.migrate import run_migrations

T = TypeVar("T")

_MAX_QUEUE_SIZE = 4096
_MAX_BATCH_SIZE = 16


@dataclass(frozen=True, slots=True)
class _WriteItem:
    fn: Callable[[apsw.Connection], Any]
    loop: asyncio.AbstractEventLoop
    future: asyncio.Future[Any]


def _resolve_result(future: asyncio.Future[Any], result: Any) -> None:
    if not future.done():
        future.set_result(result)


def _resolve_exception(future: asyncio.Future[Any], exc: BaseException) -> None:
    if not future.done():
        future.set_exception(exc)


class DatabaseWriter:
    """Serializes SQLite writes on a dedicated OS thread without blocking the event loop."""

    def __init__(
        self,
        db_path: Path,
        *,
        migrate_fn: Callable[[apsw.Connection], None] | None = run_migrations,
        max_queue_size: int = _MAX_QUEUE_SIZE,
        max_batch_size: int = _MAX_BATCH_SIZE,
    ) -> None:
        self.db_path = db_path
        self._migrate_fn = migrate_fn
        self._max_queue_size = max(16, int(max_queue_size))
        self._max_batch_size = max(1, int(max_batch_size))
        self._queue: queue.Queue[_WriteItem | None] | None = None
        self._thread: threading.Thread | None = None
        self._stop_event = threading.Event()
        self._ready_event = threading.Event()
        self._startup_error: BaseException | None = None

    async def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._queue = queue.Queue(maxsize=self._max_queue_size)
        self._stop_event.clear()
        self._ready_event.clear()
        self._startup_error = None
        self._thread = threading.Thread(
            target=self._run_thread,
            name=f"sqlite-writer-{self.db_path.stem}",
            daemon=True,
        )
        self._thread.start()
        await asyncio.to_thread(self._ready_event.wait)
        if self._startup_error is not None:
            error = self._startup_error
            self._queue = None
            self._thread = None
            raise RuntimeError("Database writer failed to start") from error

    def _run_thread(self) -> None:
        try:
            conn = open_connection(self.db_path, role="write")
            if self._migrate_fn is not None:
                self._migrate_fn(conn)
        except BaseException as error:
            self._startup_error = error
            self._ready_event.set()
            return

        self._ready_event.set()
        q = self._queue
        assert q is not None

        try:
            while True:
                try:
                    first = q.get(timeout=0.5)
                except queue.Empty:
                    if self._stop_event.is_set():
                        break
                    continue

                if first is None:
                    q.task_done()
                    # Drain any writes already enqueued before shutdown completes.
                    remaining: list[_WriteItem] = []
                    while len(remaining) < self._max_batch_size:
                        try:
                            nxt = q.get_nowait()
                        except queue.Empty:
                            break
                        if nxt is None:
                            q.task_done()
                            continue
                        remaining.append(nxt)
                    if remaining:
                        self._execute_batch(conn, remaining, q)
                    break

                batch: list[_WriteItem] = [first]
                saw_stop = False
                while len(batch) < self._max_batch_size:
                    try:
                        nxt = q.get_nowait()
                    except queue.Empty:
                        break
                    if nxt is None:
                        q.task_done()
                        saw_stop = True
                        break
                    batch.append(nxt)

                self._execute_batch(conn, batch, q)
                if saw_stop:
                    break
        finally:
            with contextlib.suppress(apsw.Error):
                conn.execute("PRAGMA optimize;")
            with contextlib.suppress(apsw.Error):
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
            with contextlib.suppress(Exception):
                conn.close()

    def _execute_batch(
        self,
        conn: apsw.Connection,
        batch: list[_WriteItem],
        q: queue.Queue[_WriteItem | None],
    ) -> None:
        active: list[_WriteItem] = []
        for item in batch:
            if item.future.cancelled():
                q.task_done()
            else:
                active.append(item)
        if not active:
            return

        # Fast path: single write uses one plain transaction with zero SAVEPOINT overhead.
        if len(active) == 1:
            item = active[0]
            try:
                with conn:
                    result = item.fn(conn)
            except BaseException as exc:
                self._notify_exception(item, exc)
            else:
                self._notify_result(item, result)
            finally:
                q.task_done()
            return

        # Group commit: SAVEPOINT per item isolates failures while sharing one fsync/COMMIT.
        succeeded: list[tuple[_WriteItem, Any]] = []
        try:
            conn.execute("BEGIN IMMEDIATE;")
        except BaseException as exc:
            for item in active:
                self._notify_exception(item, exc)
                q.task_done()
            return

        for idx, item in enumerate(active):
            sp = f"sp_{idx}"
            try:
                conn.execute(f"SAVEPOINT {sp};")
                result = item.fn(conn)
                conn.execute(f"RELEASE SAVEPOINT {sp};")
            except BaseException as exc:
                with contextlib.suppress(apsw.Error):
                    conn.execute(f"ROLLBACK TO SAVEPOINT {sp};")
                    conn.execute(f"RELEASE SAVEPOINT {sp};")
                self._notify_exception(item, exc)
            else:
                succeeded.append((item, result))

        try:
            conn.execute("COMMIT;")
        except BaseException as exc:
            with contextlib.suppress(apsw.Error):
                if conn.in_transaction:
                    conn.execute("ROLLBACK;")
            for item, _ in succeeded:
                self._notify_exception(item, exc)
        else:
            for item, result in succeeded:
                self._notify_result(item, result)
        finally:
            for _ in active:
                q.task_done()

    @staticmethod
    def _notify_result(item: _WriteItem, result: Any) -> None:
        with contextlib.suppress(RuntimeError):
            item.loop.call_soon_threadsafe(_resolve_result, item.future, result)

    @staticmethod
    def _notify_exception(item: _WriteItem, exc: BaseException) -> None:
        with contextlib.suppress(RuntimeError):
            item.loop.call_soon_threadsafe(_resolve_exception, item.future, exc)

    async def execute_write(self, fn: Callable[[apsw.Connection], T]) -> T:
        if self._queue is None:
            raise RuntimeError("DatabaseWriter is not started")
        loop = asyncio.get_running_loop()
        future: asyncio.Future[T] = loop.create_future()
        item = _WriteItem(fn=fn, loop=loop, future=future)
        try:
            self._queue.put_nowait(item)
        except queue.Full:
            await asyncio.to_thread(self._queue.put, item)
        return await future

    write = execute_write

    async def stop(self) -> None:
        self._stop_event.set()
        q = self._queue
        thread = self._thread
        if q is not None:
            with contextlib.suppress(queue.Full):
                q.put_nowait(None)
        if thread is not None:
            await asyncio.to_thread(thread.join, 10.0)
            self._thread = None
        self._queue = None
