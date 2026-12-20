from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import secrets
import socket
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
import msgspec
import psutil

from server.auth.actor import Actor
from server.notebooks.paths import notebook_file_path, notebook_workspace_dir
from server.notebooks.schemas import NotebookMode
from server.security.env import scrubbed_subprocess_env

logger = logging.getLogger(__name__)

SESSION_IDLE_SECONDS = 1800.0
STARTUP_TIMEOUT_SECONDS = 60.0


def sdk_pythonpath() -> Path:
    return Path(__file__).resolve().parent / "sdk"


def _free_loopback_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _kill_process_tree(pid: int) -> None:
    try:
        root = psutil.Process(pid)
    except psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess:
        return
    children = []
    with contextlib.suppress(psutil.Error):
        children = root.children(recursive=True)
    for child in children:
        with contextlib.suppress(psutil.Error):
            child.terminate()
    with contextlib.suppress(psutil.Error):
        root.terminate()
    _, alive = psutil.wait_procs([root, *children], timeout=3.0)
    for proc in alive:
        with contextlib.suppress(psutil.Error):
            proc.kill()


@dataclass
class MarimoSession:
    notebook_id: str
    user_id: str
    mode: NotebookMode
    port: int
    marimo_secret: str
    tester_token: str
    actor: Actor
    process: asyncio.subprocess.Process
    started_at: int
    last_activity: float = field(default_factory=time.monotonic)
    base_url: str = ""

    def is_alive(self) -> bool:
        return self.process.returncode is None

    def touch(self) -> None:
        self.last_activity = time.monotonic()


class MarimoSupervisor:
    """Supervises per-(notebook, user) Marimo child processes."""

    def __init__(
        self,
        *,
        on_content_changed: Callable[[str], None] | None = None,
    ) -> None:
        self._sessions: dict[tuple[str, str], MarimoSession] = {}
        self._tokens: dict[str, Actor] = {}
        self._locks: dict[tuple[str, str], asyncio.Lock] = {}
        self._reaper_task: asyncio.Task[None] | None = None
        self._on_content_changed = on_content_changed

    def start(self) -> None:
        if self._reaper_task is None:
            self._reaper_task = asyncio.create_task(self._reap_loop())

    async def close(self) -> None:
        if self._reaper_task is not None:
            self._reaper_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._reaper_task
            self._reaper_task = None
        for key in list(self._sessions.keys()):
            await self.stop_session(*key)
        self._tokens.clear()

    def resolve_token(self, raw_token: str, conn: Any = None) -> Actor | None:
        entry = self._tokens.get(raw_token)
        if entry is None:
            return None
        scoped_actor, source_session_id = entry
        if conn is not None:
            from server.auth.repository import get_user_by_id, get_user_team_membership

            user = get_user_by_id(conn, scoped_actor.user_id)
            if not user or user["status"] != "active":
                return None
            if source_session_id:
                row = conn.execute(
                    "SELECT revoked_at, expires_at FROM sessions WHERE id = ?",
                    (source_session_id,),
                ).fetchone()
                now_ms = int(time.time() * 1000)
                if row is not None and (row[0] is not None or int(row[1]) <= now_ms):
                    return None
            if scoped_actor.team_id:
                role = get_user_team_membership(
                    conn, scoped_actor.user_id, scoped_actor.team_id
                )
                if role is None:
                    scoped_actor = msgspec.structs.replace(
                        scoped_actor, team_id=None, team_role=None
                    )
                else:
                    scoped_actor = msgspec.structs.replace(scoped_actor, team_role=role)
        return scoped_actor

    def register_ephemeral_token(self, actor: Actor) -> str:
        from server.auth.service import ALLOWED_ACCESS_TOKEN_SCOPES

        token = f"tst_nb_{secrets.token_urlsafe(32)}"
        source_session_id = (
            actor.credential_id if actor.credential == "session" else None
        )
        scopes = (
            ALLOWED_ACCESS_TOKEN_SCOPES
            if actor.credential == "session"
            else actor.scopes
        )
        scoped_actor = msgspec.structs.replace(
            actor,
            credential="access_token",
            credential_id=f"nb:{secrets.token_hex(8)}",
            scopes=scopes,
        )
        self._tokens[token] = (scoped_actor, source_session_id)
        return token

    def revoke_ephemeral_token(self, token: str) -> None:
        self._tokens.pop(token, None)

    def get_session(self, notebook_id: str, user_id: str) -> MarimoSession | None:
        sess = self._sessions.get((notebook_id, user_id))
        if sess is not None and not sess.is_alive():
            self._cleanup_dead(notebook_id, user_id, sess)
            return None
        return sess

    def _cleanup_dead(
        self, notebook_id: str, user_id: str, sess: MarimoSession
    ) -> None:
        self._sessions.pop((notebook_id, user_id), None)
        self._tokens.pop(sess.tester_token, None)

    async def ensure_session(
        self,
        *,
        notebook_id: str,
        actor: Actor,
        mode: NotebookMode,
        api_url: str,
        allow_origins: tuple[str, ...] = (),
    ) -> MarimoSession:
        key = (notebook_id, actor.user_id)
        lock = self._locks.setdefault(key, asyncio.Lock())
        async with lock:
            existing = self.get_session(notebook_id, actor.user_id)
            if existing is not None:
                if existing.mode == mode and existing.actor == actor:
                    existing.touch()
                    return existing
                await self._terminate_session(key, existing)

            session = await self._spawn_session(
                notebook_id=notebook_id,
                actor=actor,
                mode=mode,
                api_url=api_url,
                allow_origins=allow_origins,
            )
            self._sessions[key] = session
            return session

    async def stop_session(self, notebook_id: str, user_id: str) -> bool:
        key = (notebook_id, user_id)
        sess = self._sessions.get(key)
        if sess is None:
            return False
        await self._terminate_session(key, sess)
        return True

    async def stop_notebook_sessions(self, notebook_id: str) -> None:
        keys = [k for k in self._sessions if k[0] == notebook_id]
        for key in keys:
            sess = self._sessions.get(key)
            if sess is not None:
                await self._terminate_session(key, sess)

    async def _terminate_session(
        self, key: tuple[str, str], sess: MarimoSession
    ) -> None:
        self._sessions.pop(key, None)
        self._tokens.pop(sess.tester_token, None)
        if sess.process.returncode is None:
            await asyncio.to_thread(_kill_process_tree, sess.process.pid)
            with contextlib.suppress(Exception):
                await asyncio.wait_for(sess.process.wait(), timeout=2.0)

    async def _spawn_session(
        self,
        *,
        notebook_id: str,
        actor: Actor,
        mode: NotebookMode,
        api_url: str,
        allow_origins: tuple[str, ...],
    ) -> MarimoSession:
        nb_file = notebook_file_path(notebook_id)
        if not nb_file.is_file():
            raise FileNotFoundError(f"Notebook storage file missing: {nb_file}")

        port = _free_loopback_port()
        marimo_secret = secrets.token_urlsafe(24)
        tester_token = self.register_ephemeral_token(actor)
        base_url = f"/api/notebooks/{notebook_id}/proxy/{mode}"

        cmd = [
            sys.executable,
            "-m",
            "marimo",
            "-q",
            mode,
            str(nb_file),
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--headless",
            "--base-url",
            base_url,
            "--token",
            "--token-password-file",
            "-",
            "--no-skew-protection",
            "--no-sandbox",
        ]
        if mode == "edit":
            cmd.extend(["--watch", "--skip-update-check"])
        for origin in allow_origins:
            if origin:
                cmd.extend(["--allow-origins", origin])

        env = scrubbed_subprocess_env()
        from server.config import load_settings
        from server.plugins.paths import build_pythonpath_entries

        pp_entries = build_pythonpath_entries(
            plugin_root=sdk_pythonpath(),
            working_dir=notebook_workspace_dir(notebook_id),
            settings=load_settings(),
            inherit_internal_libs=True,
            inherit_external_libs=True,
            existing_pythonpath=None,
        )
        from server.notebooks.packages import ensure_managed_site_packages_on_sys_path

        managed_dir = str(ensure_managed_site_packages_on_sys_path())
        if managed_dir not in pp_entries:
            pp_entries.append(managed_dir)
        env["PYTHONPATH"] = os.pathsep.join(pp_entries)
        env["TESTER_API_URL"] = api_url.rstrip("/")
        env["TESTER_TOKEN"] = tester_token
        env["TESTER_NOTEBOOK_ID"] = notebook_id
        env["PYTHONIOENCODING"] = "utf-8"
        from server.paths import marimo_env_vars

        env.update(marimo_env_vars())

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            cwd=str(notebook_workspace_dir(notebook_id)),
            env=env,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )

        try:
            if proc.stdin is not None:
                proc.stdin.write((marimo_secret + "\n").encode("utf-8"))
                await proc.stdin.drain()
                proc.stdin.close()

            deadline = time.monotonic() + STARTUP_TIMEOUT_SECONDS
            probe_url = f"http://127.0.0.1:{port}{base_url}/"
            async with httpx.AsyncClient(
                trust_env=False, timeout=1.5, follow_redirects=False
            ) as probe_client:
                while time.monotonic() < deadline:
                    if proc.returncode is not None:
                        err_bytes = (
                            await proc.stderr.read() if proc.stderr is not None else b""
                        )
                        err_text = err_bytes.decode("utf-8", errors="replace").strip()
                        raise RuntimeError(
                            f"Marimo exited early ({proc.returncode}): {err_text[:500]}"
                        )
                    try:
                        resp = await probe_client.get(
                            probe_url,
                            headers={"authorization": f"Bearer {marimo_secret}"},
                        )
                        if resp.status_code < 500:
                            break
                    except httpx.HTTPError, OSError:
                        pass
                    await asyncio.sleep(0.15)
                else:
                    raise TimeoutError(
                        f"Marimo server did not listen on 127.0.0.1:{port} within {STARTUP_TIMEOUT_SECONDS}s"
                    )
        except Exception:
            self._tokens.pop(tester_token, None)
            if proc.returncode is None:
                await asyncio.to_thread(_kill_process_tree, proc.pid)
            raise

        # Drain stdout/stderr asynchronously so pipes never block.
        asyncio.create_task(self._drain_stream(proc.stdout))
        asyncio.create_task(self._drain_stream(proc.stderr))

        return MarimoSession(
            notebook_id=notebook_id,
            user_id=actor.user_id,
            mode=mode,
            port=port,
            marimo_secret=marimo_secret,
            tester_token=tester_token,
            actor=actor,
            process=proc,
            started_at=int(time.time() * 1000),
            base_url=base_url,
        )

    @staticmethod
    async def _drain_stream(stream: asyncio.StreamReader | None) -> None:
        if stream is None:
            return
        with contextlib.suppress(Exception):
            while True:
                chunk = await stream.read(4096)
                if not chunk:
                    break

    async def _reap_loop(self) -> None:
        while True:
            await asyncio.sleep(60.0)
            now = time.monotonic()
            for key, sess in list(self._sessions.items()):
                if not sess.is_alive():
                    self._cleanup_dead(*key, sess)
                    continue
                if now - sess.last_activity > SESSION_IDLE_SECONDS:
                    logger.info(
                        "Stopping idle Marimo session notebook=%s user=%s",
                        key[0],
                        key[1],
                    )
                    await self._terminate_session(key, sess)
