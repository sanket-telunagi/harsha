"""High-speed hybrid SSH transfer engine (tuned multi-range SFTP + tar|zstd streaming).

- Uses tuned `asyncssh` options: `aes128-gcm@openssh.com` preferred, compression off,
  4 MiB receive window, 256 KiB SFTP block size, 64 pipelined requests.
- Multi-connection parallel byte-range reads for large single files with atomic `.part.meta`
  sidecar resume and remote `size + mtime_ns + head/tail BLAKE3` fingerprint validation.
- Single-stream `tar -cf - | zstd -T0 -3` into Python 3.14 stdlib `compression.zstd` for
  folders / small-file trees (skips symlinks, enforces PEP 706 + NTFS sanitization).
- Routes identically over direct SSH, SSH server origins (`tunnel_id`), or pinned
  targets (`tunnel_target_id`), honoring pinned host keys via `_known_hosts`.
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import posixpath
import shlex
import socket
import stat
import tarfile
import tempfile
from collections.abc import Callable
from compression import zstd
from pathlib import Path
from typing import Any

import asyncssh
import blake3

from server.downloads.resume import (
    FINGERPRINT_SLICE_BYTES,
    PART_SUFFIX,
    append_folder_manifest,
    cleanup_part_files,
    compute_fingerprint,
    fingerprint_matches,
    load_folder_manifest,
    load_part_meta,
    plan_chunks,
    safe_join_dest,
    sanitize_segment,
    save_part_meta,
    win_long_path,
)
from server.downloads.schemas import (
    DownloadOptions,
    RemoteBrowseResponse,
    RemoteEntry,
    RemoteSource,
)
from server.errors import TesterError
from server.ssh.service import normalize_tunnel_route
from server.tunnels.access import Principal
from server.tunnels.leases import Lease, TunnelManager
from server.tunnels.supervisor import (
    HopConfig,
    RuntimeSettings,
    _known_hosts,
    client_auth,
    connect_hop,
)
from server.tunnels.vault import HopSecret

SFTP_BLOCK_SIZE = 256 * 1024
SFTP_MAX_REQUESTS = 64
SSH_RECV_WINDOW = 4 * 1024 * 1024
HASH_CHUNK_BYTES = 4 * 1024 * 1024
FAST_CIPHERS = (
    "aes128-gcm@openssh.com",
    "aes256-gcm@openssh.com",
    "chacha20-poly1305@openssh.com",
    "aes128-ctr",
    "aes256-ctr",
)
_SSH_SETTINGS = RuntimeSettings(keepalive_interval=15.0, keepalive_count_max=4)

ProgressFn = Callable[[int], None]
StatsFn = Callable[..., None]


class TransferPaused(Exception):
    """Raised internally when a user pauses or cancels a running download."""


async def open_ssh_connection(
    principal: Principal,
    source: RemoteSource,
    tunnels_getter: Callable[[], TunnelManager | None],
    request_id: str,
) -> tuple[asyncssh.SSHClientConnection, Lease | None, str]:
    """Open a tuned SSH connection directly or through an existing SSH origin/target."""
    host = source.host.strip()
    if not host:
        raise TesterError("downloads.invalid_host", "SSH host is required.", 400)
    port = max(1, min(int(source.port), 65535))
    username = source.username.strip()
    if not username:
        raise TesterError("downloads.invalid_user", "SSH username is required.", 400)

    tt_id, t_id = normalize_tunnel_route(source.tunnel_target_id, source.tunnel_id)
    hop = HopConfig(
        position=1,
        host=host,
        port=port,
        username=username,
        auth_method="password" if source.auth_method == "password" else "key",
        secret=HopSecret(
            password=source.password,
            private_key=source.private_key,
            passphrase=source.passphrase,
        ),
        host_key_policy="pinned" if source.host_key else "tofu",
        host_key=source.host_key,
    )

    extra_opts: dict[str, Any] = {
        "encryption_algs": list(FAST_CIPHERS),
        "compression_algs": ["none"],
        "recv_window": SSH_RECV_WINDOW,
    }

    if t_id or tt_id:
        manager = tunnels_getter()
        if manager is None:
            raise TesterError(
                "tunnel.unavailable",
                "Tunnels aren't running in this server process.",
                503,
            )
        if t_id:
            lease = await manager.acquire_tunnel(
                principal, t_id, "download", request_id
            )
            routed_via = f"tunnel:{t_id}"
            channel = await manager.connect(lease, host=host, port=port)
        else:
            assert tt_id is not None
            lease = await manager.acquire(
                principal, tt_id, "read", "download", request_id
            )
            routed_via = f"target:{tt_id}"
            channel = await manager.connect(lease)

        left, right = socket.socketpair()
        left.setblocking(False)
        right.setblocking(False)

        async def _pump_to_sock() -> None:
            loop = asyncio.get_running_loop()
            try:
                while True:
                    data = await channel.read(65536)
                    if not data:
                        break
                    await loop.sock_sendall(right, data)
            finally:
                with contextlib.suppress(Exception):
                    right.close()

        async def _pump_to_chan() -> None:
            loop = asyncio.get_running_loop()
            try:
                while True:
                    data = await loop.sock_recv(right, 65536)
                    if not data:
                        break
                    channel.write(data)
                    await channel.drain()
            finally:
                with contextlib.suppress(Exception):
                    channel.close()

        pump1 = asyncio.create_task(_pump_to_sock())
        pump2 = asyncio.create_task(_pump_to_chan())
        try:
            conn = await asyncssh.connect(
                host,
                port=port,
                sock=left,
                username=username,
                known_hosts=_known_hosts(hop),
                **client_auth(hop),
                **extra_opts,
            )
            conn._harsha_dl_pumps = (pump1, pump2, channel, right)
            return conn, lease, routed_via
        except BaseException:
            pump1.cancel()
            pump2.cancel()
            with contextlib.suppress(Exception):
                left.close()
            with contextlib.suppress(Exception):
                right.close()
            with contextlib.suppress(Exception):
                channel.close()
            await manager.release(lease, "consumer_closed")
            raise

    conn = await connect_hop(hop, None, _SSH_SETTINGS)
    return conn, None, "direct"


async def close_ssh_connection(
    conn: asyncssh.SSHClientConnection,
    lease: Lease | None,
    tunnels_getter: Callable[[], TunnelManager | None],
) -> None:
    conn.close()
    with contextlib.suppress(Exception):
        await conn.wait_closed()
    pumps = getattr(conn, "_harsha_dl_pumps", None)
    if pumps:
        pump1, pump2, channel, right = pumps
        pump1.cancel()
        pump2.cancel()
        with contextlib.suppress(Exception):
            channel.close()
        with contextlib.suppress(Exception):
            right.close()
    if lease is not None:
        manager = tunnels_getter()
        if manager is not None:
            with contextlib.suppress(Exception):
                await manager.release(lease, "consumer_closed")


async def browse_remote(
    principal: Principal,
    source: RemoteSource,
    path: str,
    tunnels_getter: Callable[[], TunnelManager | None],
    request_id: str,
) -> RemoteBrowseResponse:
    """List remote files & folders over read-only SFTP."""
    conn, lease, routed_via = await open_ssh_connection(
        principal, source, tunnels_getter, request_id
    )
    try:
        async with conn.start_sftp_client() as sftp:
            target = path.strip() or "."
            resolved = await sftp.realpath(target)
            entries_raw = await sftp.readdir(resolved)
            entries: list[RemoteEntry] = []
            for item in entries_raw:
                name = str(item.filename)
                if name in (".", ".."):
                    continue
                attrs = item.attrs
                mode = int(attrs.permissions or 0)
                if stat.S_ISDIR(mode):
                    kind = "dir"
                elif stat.S_ISLNK(mode):
                    kind = "symlink"
                elif stat.S_ISREG(mode):
                    kind = "file"
                else:
                    kind = "other"
                full = posixpath.join(resolved, name)
                entries.append(
                    RemoteEntry(
                        name=name,
                        path=full,
                        kind=kind,
                        size=int(attrs.size or 0),
                        mtime_ns=int((attrs.mtime or 0) * 1_000_000_000),
                        mode=mode,
                    )
                )
            entries.sort(key=lambda e: (e.kind != "dir", e.name.lower()))
            parent = posixpath.dirname(resolved)
            if parent == resolved:
                parent = None
            return RemoteBrowseResponse(
                path=resolved,
                parent=parent,
                entries=entries,
                routed_via=routed_via,
            )
    except TesterError:
        raise
    except Exception as exc:
        raise TesterError("downloads.browse_failed", f"Browse failed: {exc}", 502) from exc
    finally:
        await close_ssh_connection(conn, lease, tunnels_getter)


def build_tar_stream_command(remote_dir: str, *, use_zstd: bool) -> str:
    """Build a strictly escaped, allowlisted POSIX `tar` streaming command."""
    parent = posixpath.dirname(remote_dir.rstrip("/")) or "/"
    name = posixpath.basename(remote_dir.rstrip("/")) or "."
    q_parent = shlex.quote(parent)
    q_name = shlex.quote(name)
    if use_zstd:
        return f"tar -cf - -C {q_parent} {q_name} | zstd -T0 -3 -c"
    return f"tar -cf - -C {q_parent} {q_name}"


async def _read_remote_fingerprint(
    sftp: asyncssh.SFTPClient, remote_path: str, size: int, mtime_ns: int
) -> dict[str, Any]:
    async with sftp.open(remote_path, "rb") as rf:
        head = await rf.read(min(FINGERPRINT_SLICE_BYTES, max(0, size)))
        if size > FINGERPRINT_SLICE_BYTES:
            await rf.seek(max(0, size - FINGERPRINT_SLICE_BYTES))
            tail = await rf.read(FINGERPRINT_SLICE_BYTES)
        else:
            tail = head
    return compute_fingerprint(head, tail, size, mtime_ns)


def _compute_file_blake3(path: Path) -> str:
    hasher = blake3.blake3()
    with open(win_long_path(path), "rb") as fh:
        while True:
            chunk = fh.read(HASH_CHUNK_BYTES)
            if not chunk:
                break
            hasher.update(chunk)
    return hasher.hexdigest()


async def download_file_resumable(
    principal: Principal,
    source: RemoteSource,
    remote_path: str,
    final_path: Path,
    options: DownloadOptions,
    tunnels_getter: Callable[[], TunnelManager | None],
    request_id: str,
    *,
    stop_event: asyncio.Event,
    on_bytes: ProgressFn,
    on_stats: StatsFn,
) -> tuple[str | None, bool, str]:
    """Download a single file using pipelined multi-range SFTP with `.part.meta` resume.

    Returns `(blake3_hex, was_resumed, routed_via)`.
    """
    primary_conn, primary_lease, routed_via = await open_ssh_connection(
        principal, source, tunnels_getter, request_id
    )
    extra_conns: list[tuple[asyncssh.SSHClientConnection, Lease | None]] = []
    try:
        async with primary_conn.start_sftp_client() as sftp:
            attrs = await sftp.stat(remote_path)
            size = int(attrs.size or 0)
            mtime_ns = int((attrs.mtime or 0) * 1_000_000_000)
            fp = await _read_remote_fingerprint(sftp, remote_path, size, mtime_ns)

        chunk_size = max(1, min(int(options.chunk_size_mb), 64)) * 1024 * 1024
        chunks = plan_chunks(size, chunk_size)
        final_path.parent.mkdir(parents=True, exist_ok=True)
        part_path = final_path.with_name(final_path.name + PART_SUFFIX)

        meta = load_part_meta(final_path)
        completed: set[int] = set()
        resumed = False
        if (
            meta
            and part_path.is_file()
            and meta.get("remotePath") == remote_path
            and int(meta.get("chunkSize", 0)) == chunk_size
            and fingerprint_matches(meta.get("fingerprint") or {}, fp)
        ):
            completed = {int(i) for i in meta.get("completedChunks", [])}
            resumed = bool(completed)
        else:
            cleanup_part_files(final_path, remove_part=True)

        # Pre-allocate `.part` file without blocking event loop.
        def _prep_part() -> None:
            with open(win_long_path(part_path), "r+b" if resumed else "wb") as fh:
                if size > 0:
                    fh.truncate(size)

        await asyncio.to_thread(_prep_part)

        already_bytes = sum(length for idx, _, length in chunks if idx in completed)
        pending = [c for c in chunks if c[0] not in completed]

        max_workers = max(1, min(int(options.max_connections), 4))
        if primary_lease is not None:
            max_workers = min(max_workers, max(1, primary_lease.target_max_connections))
        # Avoid spinning up extra SSH handshakes for small files or tiny remainders.
        worker_count = min(max_workers, max(1, len(pending)))
        if size < 4 * 1024 * 1024:
            worker_count = 1

        on_stats(
            total_bytes=size,
            downloaded_bytes=already_bytes,
            chunks_total=len(chunks),
            chunks_done=len(completed),
            workers=worker_count,
            resumed=resumed,
            mode_used="sftp-parallel" if worker_count > 1 else "sftp",
            routed_via=routed_via,
        )

        # Open additional SSH connections for true multi-range parallelism when worthwhile.
        conns: list[asyncssh.SSHClientConnection] = [primary_conn]
        for _ in range(worker_count - 1):
            try:
                c, l_extra, _ = await open_ssh_connection(
                    principal, source, tunnels_getter, request_id
                )
                extra_conns.append((c, l_extra))
                conns.append(c)
            except Exception:
                break

        worker_count = len(conns)
        on_stats(workers=worker_count)

        queue: asyncio.Queue[tuple[int, int, int]] = asyncio.Queue()
        for ch in pending:
            queue.put_nowait(ch)

        write_lock = asyncio.Lock()
        meta_lock = asyncio.Lock()

        def _persist_meta() -> None:
            save_part_meta(
                final_path,
                {
                    "remotePath": remote_path,
                    "chunkSize": chunk_size,
                    "fingerprint": fp,
                    "completedChunks": sorted(completed),
                },
            )

        async def _worker(conn: asyncssh.SSHClientConnection) -> None:
            async with conn.start_sftp_client() as sftp, sftp.open(remote_path, "rb") as rf:
                while True:
                    if stop_event.is_set():
                        raise TransferPaused()
                    try:
                        idx, start_off, length = queue.get_nowait()
                    except asyncio.QueueEmpty:
                        return
                    await rf.seek(start_off)
                    rem = length
                    pos = start_off
                    while rem > 0:
                        if stop_event.is_set():
                            raise TransferPaused()
                        to_read = min(SFTP_BLOCK_SIZE, rem)
                        buf = await rf.read(to_read)
                        if not buf:
                            raise OSError(
                                f"Unexpected EOF at offset {pos} of {remote_path}"
                            )
                        async with write_lock:
                            def _write_at(data: bytes = buf, offset: int = pos) -> None:
                                with open(win_long_path(part_path), "r+b") as fh:
                                    fh.seek(offset)
                                    fh.write(data)

                            await asyncio.to_thread(_write_at)
                        pos += len(buf)
                        rem -= len(buf)
                        on_bytes(len(buf))
                    async with meta_lock:
                        completed.add(idx)
                        await asyncio.to_thread(_persist_meta)
                        on_stats(chunks_done=len(completed))

        await asyncio.gather(*[_worker(c) for c in conns])

        digest: str | None = None
        if options.verify_blake3:
            digest = await asyncio.to_thread(_compute_file_blake3, part_path)

        os.replace(win_long_path(part_path), win_long_path(final_path))
        cleanup_part_files(final_path, remove_part=False)
        return digest, resumed, routed_via
    finally:
        for c, l_extra in extra_conns:
            await close_ssh_connection(c, l_extra, tunnels_getter)
        await close_ssh_connection(primary_conn, primary_lease, tunnels_getter)


async def download_folder_hybrid(
    principal: Principal,
    source: RemoteSource,
    remote_dir: str,
    dest_dir: Path,
    options: DownloadOptions,
    tunnels_getter: Callable[[], TunnelManager | None],
    request_id: str,
    *,
    stop_event: asyncio.Event,
    on_bytes: ProgressFn,
    on_stats: StatsFn,
) -> tuple[int, str]:
    """Download a folder using `tar | zstd -T0` fast stream (or resumable SFTP fallback).

    Returns `(files_done, routed_via)`.
    """
    await asyncio.to_thread(dest_dir.mkdir, parents=True, exist_ok=True)
    completed_manifest = await asyncio.to_thread(load_folder_manifest, dest_dir)
    conn, lease, routed_via = await open_ssh_connection(
        principal, source, tunnels_getter, request_id
    )
    try:
        use_tar = options.folder_mode in ("auto_hybrid", "tar_zstd")
        has_tar = False
        has_zstd = False
        if use_tar:
            res = await conn.run(
                "command -v tar >/dev/null 2>&1 && echo tar=1; command -v zstd >/dev/null 2>&1 && echo zstd=1",
                check=False,
                timeout=10,
            )
            out = str(res.stdout or "")
            has_tar = "tar=1" in out
            has_zstd = "zstd=1" in out

        if use_tar and has_tar:
            cmd = build_tar_stream_command(remote_dir, use_zstd=has_zstd)
            on_stats(
                mode_used="tar+zstd" if has_zstd else "tar",
                routed_via=routed_via,
                workers=1,
            )
            decomp = zstd.ZstdDecompressor() if has_zstd else None
            done_files: list[str] = []

            with tempfile.TemporaryFile(prefix="tester-dl-tar-") as raw_tar:
                async with conn.create_process(cmd, encoding=None) as proc:
                    assert proc.stdout is not None
                    while True:
                        if stop_event.is_set():
                            proc.kill()
                            raise TransferPaused()
                        block = await proc.stdout.read(SFTP_BLOCK_SIZE)
                        if not block:
                            break
                        on_bytes(len(block))
                        out_bytes = decomp.decompress(block) if decomp else block
                        if out_bytes:
                            await asyncio.to_thread(raw_tar.write, out_bytes)
                    status = await proc.wait()
                    if status not in (0, None):
                        raise TesterError(
                            "downloads.tar_failed",
                            f"Remote tar stream exited with code {status}.",
                            502,
                        )

                raw_tar.seek(0)
                base_name = sanitize_segment(posixpath.basename(remote_dir.rstrip("/")) or "folder")

                def _extract() -> int:
                    count = 0
                    with tarfile.open(fileobj=raw_tar, mode="r:*") as tf:
                        for member in tf.getmembers():
                            if not member.isfile():
                                continue
                            rel = member.name.replace("\\", "/").lstrip("/")
                            if rel.startswith(f"{base_name}/"):
                                rel = rel[len(base_name) + 1 :]
                            if rel in completed_manifest:
                                continue
                            target = safe_join_dest(dest_dir, rel)
                            if target is None:
                                continue
                            target.parent.mkdir(parents=True, exist_ok=True)
                            src_f = tf.extractfile(member)
                            if src_f is None:
                                continue
                            with src_f, open(win_long_path(target), "wb") as out_f:
                                while True:
                                    buf = src_f.read(HASH_CHUNK_BYTES)
                                    if not buf:
                                        break
                                    out_f.write(buf)
                            done_files.append(rel)
                            count += 1
                    append_folder_manifest(dest_dir, done_files)
                    return count

                extracted_count = await asyncio.to_thread(_extract)
            return len(completed_manifest) + extracted_count, routed_via

        # Fallback: recursive SFTP walk + per-file copy with manifest resume.
        on_stats(mode_used="sftp-tree", routed_via=routed_via, workers=1)
        files_done = len(completed_manifest)
        async with conn.start_sftp_client() as sftp:
            stack = [remote_dir.rstrip("/") or "/"]
            newly_done: list[str] = []
            root = stack[0]
            while stack:
                if stop_event.is_set():
                    append_folder_manifest(dest_dir, newly_done)
                    raise TransferPaused()
                cur = stack.pop()
                for entry in await sftp.readdir(cur):
                    name = str(entry.filename)
                    if name in (".", ".."):
                        continue
                    full = posixpath.join(cur, name)
                    mode = int(entry.attrs.permissions or 0)
                    if stat.S_ISDIR(mode):
                        stack.append(full)
                    elif stat.S_ISREG(mode):
                        rel = posixpath.relpath(full, root)
                        if rel in completed_manifest:
                            continue
                        target = safe_join_dest(dest_dir, rel)
                        if target is None:
                            continue
                        await asyncio.to_thread(target.parent.mkdir, parents=True, exist_ok=True)
                        tmp_target = win_long_path(target)
                        await asyncio.to_thread(Path(tmp_target).write_bytes, b"")
                        async with sftp.open(full, "rb") as rf:
                            offset = 0
                            while True:
                                if stop_event.is_set():
                                    await asyncio.to_thread(
                                        append_folder_manifest, dest_dir, newly_done
                                    )
                                    raise TransferPaused()
                                buf = await rf.read(SFTP_BLOCK_SIZE)
                                if not buf:
                                    break

                                def _append(
                                    data: bytes = buf,
                                    path_str: str = tmp_target,
                                    pos: int = offset,
                                ) -> None:
                                    with open(path_str, "r+b") as wf:
                                        wf.seek(pos)
                                        wf.write(data)

                                await asyncio.to_thread(_append)
                                offset += len(buf)
                                on_bytes(len(buf))
                        newly_done.append(rel)
                        files_done += 1
                        on_stats(files_done=files_done)
            append_folder_manifest(dest_dir, newly_done)
        return files_done, routed_via
    finally:
        await close_ssh_connection(conn, lease, tunnels_getter)
