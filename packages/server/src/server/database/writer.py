import asyncio
from collections.abc import Callable
from pathlib import Path
from typing import Any, TypeVar

import apsw

from server.database.connection import open_connection
from server.database.migrate import run_migrations

T = TypeVar("T")


class DatabaseWriter:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._queue: (
            asyncio.Queue[tuple[Callable[[apsw.Connection], Any], asyncio.Future[Any]]]
            | None
        ) = None
        self._worker_task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._ready_event = asyncio.Event()
        self._startup_error: BaseException | None = None

    async def start(self) -> None:
        if self._queue is not None:
            return
        self._queue = asyncio.Queue()
        self._stop_event.clear()
        self._ready_event.clear()
        self._startup_error = None
        self._worker_task = asyncio.create_task(self._run())
        await self._ready_event.wait()
        if self._startup_error is not None:
            error = self._startup_error
            self._queue = None
            self._worker_task = None
            raise RuntimeError("Database writer failed to start") from error

    async def _run(self) -> None:
        try:
            conn = open_connection(self.db_path)
            run_migrations(conn)
        except BaseException as error:
            self._startup_error = error
            self._ready_event.set()
            return

        self._ready_event.set()
        assert self._queue is not None

        try:
            while not self._stop_event.is_set():
                result: Any = None
                try:
                    task = await asyncio.wait_for(self._queue.get(), timeout=0.5)
                except TimeoutError:
                    continue

                fn, future = task
                if future.cancelled():
                    self._queue.task_done()
                    continue

                try:
                    with conn:
                        result = fn(conn)
                except BaseException as e:
                    if not future.done():
                        future.set_exception(e)
                else:
                    if not future.done():
                        future.set_result(result)
                finally:
                    self._queue.task_done()
        finally:
            conn.close()

    async def execute_write(self, fn: Callable[[apsw.Connection], T]) -> T:
        if self._queue is None:
            raise RuntimeError("DatabaseWriter is not started")
        loop = asyncio.get_running_loop()
        future: asyncio.Future[T] = loop.create_future()
        await self._queue.put((fn, future))
        return await future

    write = execute_write

    async def stop(self) -> None:
        self._stop_event.set()
        if self._worker_task:
            await self._worker_task
            self._worker_task = None
        self._queue = None
