"""In-memory DownloadService with zero-SQLite progress tracking & 4-5 Hz coalesced SSE."""

from __future__ import annotations

import asyncio
import contextlib
import json
import posixpath
import time
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import msgspec
import uuid_utils

from server.auth.actor import Actor
from server.downloads.engine import (
    TransferPaused,
    browse_remote,
    close_ssh_connection,
    download_file_resumable,
    download_folder_hybrid,
    open_ssh_connection,
)
from server.downloads.resume import sanitize_segment
from server.downloads.schemas import (
    CreateDownloadRequest,
    DownloadJobView,
    DownloadOptions,
    RemoteBrowseResponse,
    RemoteSource,
)
from server.errors import TesterError
from server.tunnels.access import Principal
from server.tunnels.leases import TunnelManager

SSE_INTERVAL_SECONDS = 0.22  # ~4.5 Hz coalesced UI snapshots (zero UI freeze)


def default_download_dir() -> Path:
    return Path.home() / "Downloads" / "tester-downloads"


@dataclass
class _JobState:
    id: str
    owner_user_id: str
    principal: Principal
    source: RemoteSource
    remote_path: str
    local_path: Path
    kind: str  # "file" | "dir"
    options: DownloadOptions
    name: str
    state: str = "queued"
    mode_used: str = "sftp"
    routed_via: str = "direct"
    total_bytes: int = 0
    downloaded_bytes: int = 0
    speed_bps: float = 0.0
    files_total: int = 1
    files_done: int = 0
    chunks_total: int = 0
    chunks_done: int = 0
    workers: int = 1
    resumed: bool = False
    blake3: str | None = None
    error: str | None = None
    created_at: int = field(default_factory=lambda: int(time.time() * 1000))
    started_at: int | None = None
    finished_at: int | None = None
    stop_event: asyncio.Event = field(default_factory=asyncio.Event)
    task: asyncio.Task[None] | None = None
    _last_sample_at: float = field(default_factory=time.monotonic)
    _last_sample_bytes: int = 0

    def to_view(self) -> DownloadJobView:
        eta: float | None = None
        if (
            self.state == "running"
            and self.speed_bps > 100
            and self.total_bytes > self.downloaded_bytes
        ):
            eta = (self.total_bytes - self.downloaded_bytes) / self.speed_bps
        return DownloadJobView(
            id=self.id,
            name=self.name,
            remote_path=self.remote_path,
            local_path=str(self.local_path),
            kind="dir" if self.kind == "dir" else "file",
            state=self.state,  # type: ignore[arg-type]
            mode_used=self.mode_used,
            routed_via=self.routed_via,
            source_host=self.source.label or f"{self.source.username}@{self.source.host}",
            total_bytes=self.total_bytes,
            downloaded_bytes=self.downloaded_bytes,
            speed_bps=self.speed_bps,
            eta_seconds=eta,
            files_total=self.files_total,
            files_done=self.files_done,
            chunks_total=self.chunks_total,
            chunks_done=self.chunks_done,
            workers=self.workers,
            resumed=self.resumed,
            blake3=self.blake3,
            error=self.error,
            created_at=self.created_at,
            started_at=self.started_at,
            finished_at=self.finished_at,
        )


class DownloadService:
    def __init__(
        self, tunnels: Callable[[], TunnelManager | None] = lambda: None
    ) -> None:
        self._tunnels = tunnels
        self._jobs: dict[str, _JobState] = {}
        self._subscribers: set[asyncio.Queue[str]] = set()
        self._broadcaster: asyncio.Task[None] | None = None
        self._dirty = False

    def _ensure_broadcaster(self) -> None:
        if self._broadcaster is None or self._broadcaster.done():
            self._broadcaster = asyncio.create_task(self._broadcast_loop())

    async def _broadcast_loop(self) -> None:
        try:
            while self._subscribers:
                await asyncio.sleep(SSE_INTERVAL_SECONDS)
                if not self._dirty:
                    continue
                self._dirty = False
                now = time.monotonic()
                for job in self._jobs.values():
                    if job.state == "running":
                        dt = now - job._last_sample_at
                        if dt > 0.05:
                            delta = max(0, job.downloaded_bytes - job._last_sample_bytes)
                            inst = delta / dt
                            job.speed_bps = (
                                inst if job.speed_bps == 0 else job.speed_bps * 0.65 + inst * 0.35
                            )
                            job._last_sample_at = now
                            job._last_sample_bytes = job.downloaded_bytes
                payload = json.dumps(
                    {
                        "jobs": [
                            msgspec.to_builtins(j.to_view())
                            for j in sorted(
                                self._jobs.values(),
                                key=lambda x: x.created_at,
                                reverse=True,
                            )
                        ]
                    },
                    separators=(",", ":"),
                )
                dead: list[asyncio.Queue[str]] = []
                for q in self._subscribers:
                    if q.full():
                        with contextlib.suppress(asyncio.QueueEmpty):
                            q.get_nowait()
                    try:
                        q.put_nowait(payload)
                    except Exception:
                        dead.append(q)
                for q in dead:
                    self._subscribers.discard(q)
        except asyncio.CancelledError:
            pass

    async def subscribe(self, actor: Actor) -> AsyncIterator[bytes]:
        q: asyncio.Queue[str] = asyncio.Queue(maxsize=4)
        self._subscribers.add(q)
        self._ensure_broadcaster()
        # Send immediate initial snapshot scoped to the caller.
        try:
            init_payload = json.dumps(
                {
                    "jobs": [
                        msgspec.to_builtins(j) for j in self.list_jobs(actor)
                    ]
                },
                separators=(",", ":"),
            )
            yield f"data: {init_payload}\n\n".encode()
            while True:
                raw = await q.get()
                decoded = json.loads(raw)
                filtered = [
                    j
                    for j in decoded.get("jobs", [])
                    if self._can_see_id(actor, str(j.get("id", "")))
                ]
                msg = json.dumps({"jobs": filtered}, separators=(",", ":"))
                yield f"data: {msg}\n\n".encode()
        finally:
            self._subscribers.discard(q)

    def _can_see_id(self, actor: Actor, job_id: str) -> bool:
        job = self._jobs.get(job_id)
        if job is None:
            return False
        return actor.platform_role == "admin" or job.owner_user_id == actor.user_id

    def _get_owned(self, actor: Actor, job_id: str) -> _JobState:
        job = self._jobs.get(job_id)
        if job is None or not self._can_see_id(actor, job_id):
            raise TesterError("downloads.not_found", "Download job not found.", 404)
        return job

    def list_jobs(self, actor: Actor) -> list[DownloadJobView]:
        items = [
            j.to_view()
            for j in self._jobs.values()
            if actor.platform_role == "admin" or j.owner_user_id == actor.user_id
        ]
        items.sort(key=lambda x: x.created_at, reverse=True)
        return items

    async def browse(
        self, actor: Actor, source: RemoteSource, path: str, request_id: str
    ) -> RemoteBrowseResponse:
        return await browse_remote(
            Principal.from_actor(actor), source, path, self._tunnels, request_id
        )

    async def create_job(
        self, actor: Actor, req: CreateDownloadRequest, request_id: str
    ) -> DownloadJobView:
        remote_path = req.remote_path.strip()
        if not remote_path:
            raise TesterError("downloads.invalid_path", "Remote path is required.", 400)

        raw_dest = req.options.destination_dir.strip()
        dest_dir = await asyncio.to_thread(
            lambda: Path(raw_dest).expanduser() if raw_dest else default_download_dir()
        )
        base_name = sanitize_segment(posixpath.basename(remote_path.rstrip("/")) or "download")
        local_path = dest_dir / base_name

        kind = req.kind
        if kind == "auto":
            conn, lease, _ = await open_ssh_connection(
                Principal.from_actor(actor), req.source, self._tunnels, request_id
            )
            try:
                async with conn.start_sftp_client() as sftp:
                    st = await sftp.stat(remote_path)
                    import stat as stat_mod

                    kind = "dir" if stat_mod.S_ISDIR(int(st.permissions or 0)) else "file"
            finally:
                await close_ssh_connection(conn, lease, self._tunnels)

        job = _JobState(
            id=str(uuid_utils.uuid7()),
            owner_user_id=actor.user_id,
            principal=Principal.from_actor(actor),
            source=req.source,
            remote_path=remote_path,
            local_path=local_path,
            kind=kind,
            options=req.options,
            name=base_name,
        )
        self._jobs[job.id] = job
        self._dirty = True
        self._spawn(job, request_id)
        return job.to_view()

    def _spawn(self, job: _JobState, request_id: str) -> None:
        job.stop_event = asyncio.Event()
        job.error = None
        job.state = "connecting"
        job.started_at = job.started_at or int(time.time() * 1000)
        job._last_sample_at = time.monotonic()
        job._last_sample_bytes = job.downloaded_bytes
        self._dirty = True
        job.task = asyncio.create_task(self._run_job(job, request_id))

    async def _run_job(self, job: _JobState, request_id: str) -> None:
        def _on_bytes(n: int) -> None:
            job.downloaded_bytes += n
            self._dirty = True

        def _on_stats(**kwargs: Any) -> None:
            for k, v in kwargs.items():
                if hasattr(job, k):
                    setattr(job, k, v)
            if job.state == "connecting":
                job.state = "running"
            self._dirty = True

        try:
            job.state = "running"
            self._dirty = True
            if job.kind == "dir":
                files_done, routed_via = await download_folder_hybrid(
                    job.principal,
                    job.source,
                    job.remote_path,
                    job.local_path,
                    job.options,
                    self._tunnels,
                    request_id,
                    stop_event=job.stop_event,
                    on_bytes=_on_bytes,
                    on_stats=_on_stats,
                )
                job.files_done = files_done
                job.files_total = max(job.files_total, files_done)
                job.routed_via = routed_via
            else:
                digest, resumed, routed_via = await download_file_resumable(
                    job.principal,
                    job.source,
                    job.remote_path,
                    job.local_path,
                    job.options,
                    self._tunnels,
                    request_id,
                    stop_event=job.stop_event,
                    on_bytes=_on_bytes,
                    on_stats=_on_stats,
                )
                job.blake3 = digest
                job.resumed = resumed
                job.routed_via = routed_via
                job.files_done = 1
                job.downloaded_bytes = max(job.downloaded_bytes, job.total_bytes)

            job.state = "completed"
            job.speed_bps = 0.0
            job.finished_at = int(time.time() * 1000)
        except TransferPaused:
            if job.state != "cancelled":
                job.state = "paused"
            job.speed_bps = 0.0
        except asyncio.CancelledError:
            job.state = "paused"
            job.speed_bps = 0.0
        except Exception as exc:
            job.state = "failed"
            job.error = str(exc)[:400]
            job.speed_bps = 0.0
            job.finished_at = int(time.time() * 1000)
        finally:
            self._dirty = True

    def pause(self, actor: Actor, job_id: str) -> DownloadJobView:
        job = self._get_owned(actor, job_id)
        if job.state in ("queued", "connecting", "running"):
            job.state = "paused"
            job.stop_event.set()
            self._dirty = True
        return job.to_view()

    def resume(self, actor: Actor, job_id: str, request_id: str) -> DownloadJobView:
        job = self._get_owned(actor, job_id)
        if job.state in ("paused", "failed", "cancelled"):
            job.principal = Principal.from_actor(actor)
            self._spawn(job, request_id)
        return job.to_view()

    def cancel(self, actor: Actor, job_id: str) -> DownloadJobView:
        job = self._get_owned(actor, job_id)
        if job.state in ("queued", "connecting", "running", "paused"):
            job.state = "cancelled"
            job.stop_event.set()
            job.finished_at = int(time.time() * 1000)
            self._dirty = True
        return job.to_view()

    def delete(self, actor: Actor, job_id: str) -> None:
        job = self._get_owned(actor, job_id)
        job.stop_event.set()
        if job.task and not job.task.done():
            job.task.cancel()
        self._jobs.pop(job_id, None)
        self._dirty = True

    def get_stream_path(self, actor: Actor, job_id: str) -> Path:
        job = self._get_owned(actor, job_id)
        if job.kind != "file" or not job.local_path.is_file():
            raise TesterError(
                "downloads.not_streamable",
                "Only completed single-file downloads can be streamed to the browser.",
                400,
            )
        return job.local_path

    async def close(self) -> None:
        for job in self._jobs.values():
            if job.state in ("connecting", "running"):
                job.stop_event.set()
            if job.task and not job.task.done():
                job.task.cancel()
        if self._broadcaster and not self._broadcaster.done():
            self._broadcaster.cancel()
