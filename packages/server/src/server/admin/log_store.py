"""PocketBase `auxiliary.db`-style isolated SQLite request log store (`logs.sqlite3`)."""

from __future__ import annotations

import asyncio
import collections
import contextlib
import json
import logging
import math
import threading
import time
from pathlib import Path
from typing import Any, Literal
from urllib.parse import parse_qsl, urlencode

import apsw
import msgspec

from server.auth.throttle import anonymize_client_ip
from server.paths import get_data_dir

logger = logging.getLogger(__name__)

LogLevelFilter = Literal["info", "warn", "error"]

_SENSITIVE_QUERY_KEYS = frozenset(
    {
        "token",
        "code",
        "password",
        "passwd",
        "secret",
        "key",
        "api_key",
        "apikey",
        "authorization",
        "sig",
        "signature",
        "cookie",
        "access_token",
        "refresh_token",
    }
)
_SKIP_PREFIXES = ("/api/health", "/api/ready", "/assets/", "/favicon")
_MAX_QUEUE_LEN = 5000


class RequestLogEntry(msgspec.Struct, rename="camel", frozen=True):
    id: int
    occurred_at: int
    request_id: str
    method: str
    path: str
    query_sanitized: str
    status: int
    duration_ms: float
    level: LogLevelFilter
    user_id: str | None
    team_id: str | None
    credential: str | None
    client_ip: str | None
    user_agent: str | None
    error_code: str | None


class RequestLogStatsBucket(msgspec.Struct, rename="camel", frozen=True):
    bucket_start: int
    s2xx: int
    s3xx: int
    s4xx: int
    s5xx: int
    p50_ms: float
    p95_ms: float
    p99_ms: float


class LogSettings(msgspec.Struct, rename="camel", frozen=True):
    max_days: int = 14
    min_level: LogLevelFilter = "info"
    log_ip: bool = True
    log_auth_id: bool = True


def sanitize_query_string(raw_query: str) -> str:
    if not raw_query:
        return ""
    pairs = parse_qsl(raw_query, keep_blank_values=True)
    cleaned: list[tuple[str, str]] = []
    for k, v in pairs:
        if k.lower() in _SENSITIVE_QUERY_KEYS:
            cleaned.append((k, "[REDACTED]"))
        else:
            cleaned.append((k, v[:120]))
    return urlencode(cleaned)[:500]


def level_for_status(status: int) -> LogLevelFilter:
    if status >= 500:
        return "error"
    if status >= 400:
        return "warn"
    return "info"


def _level_rank(level: str) -> int:
    if level == "error":
        return 2
    if level == "warn":
        return 1
    return 0


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = (len(ordered) - 1) * pct
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return round(ordered[lo], 2)
    frac = idx - lo
    return round(ordered[lo] + (ordered[hi] - ordered[lo]) * frac, 2)


def get_logs_db_path() -> Path:
    return get_data_dir() / "logs.sqlite3"


def _open_logs_conn(path: Path) -> apsw.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = apsw.Connection(str(path))
    conn.set_busy_timeout(5000)
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS request_logs (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            occurred_at     INTEGER NOT NULL,
            request_id      TEXT    NOT NULL,
            method          TEXT    NOT NULL,
            path            TEXT    NOT NULL,
            query_sanitized TEXT    NOT NULL DEFAULT '',
            status          INTEGER NOT NULL,
            duration_ms     REAL    NOT NULL,
            level           TEXT    NOT NULL,
            user_id         TEXT,
            team_id         TEXT,
            credential      TEXT,
            client_ip       TEXT,
            user_agent      TEXT,
            error_code      TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_req_logs_time ON request_logs (occurred_at);
        CREATE INDEX IF NOT EXISTS idx_req_logs_status_time ON request_logs (status, occurred_at);
        CREATE INDEX IF NOT EXISTS idx_req_logs_level_time ON request_logs (level, occurred_at);
        CREATE INDEX IF NOT EXISTS idx_req_logs_path ON request_logs (path);
        """
    )
    return conn


def load_log_settings(conn: apsw.Connection) -> LogSettings:
    try:
        row = conn.execute(
            "SELECT value FROM platform_settings WHERE key = 'request_log_settings'"
        ).fetchone()
        if row and row[0]:
            parsed = json.loads(str(row[0]))
            if isinstance(parsed, dict):
                max_days = max(1, min(90, int(parsed.get("maxDays", 14))))
                min_lvl_raw = str(parsed.get("minLevel", "info"))
                min_lvl: LogLevelFilter = (
                    min_lvl_raw  # type: ignore[assignment]
                    if min_lvl_raw in ("info", "warn", "error")
                    else "info"
                )
                return LogSettings(
                    max_days=max_days,
                    min_level=min_lvl,
                    log_ip=bool(parsed.get("logIp", parsed.get("logIP", True))),
                    log_auth_id=bool(parsed.get("logAuthId", True)),
                )
    except Exception:
        pass
    return LogSettings()


def save_log_settings(conn: apsw.Connection, settings: LogSettings) -> LogSettings:
    safe = LogSettings(
        max_days=max(1, min(90, int(settings.max_days))),
        min_level=settings.min_level
        if settings.min_level in ("info", "warn", "error")
        else "info",
        log_ip=bool(settings.log_ip),
        log_auth_id=bool(settings.log_auth_id),
    )
    payload = json.dumps(
        {
            "maxDays": safe.max_days,
            "minLevel": safe.min_level,
            "logIp": safe.log_ip,
            "logAuthId": safe.log_auth_id,
        }
    )
    now = int(time.time() * 1000)
    conn.execute(
        """
        INSERT INTO platform_settings (key, value, updated_at) VALUES ('request_log_settings', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        """,
        (payload, now),
    )
    return safe


class RequestLogStore:
    def __init__(self, path: Path | None = None) -> None:
        self._path = path
        self._buffer: collections.deque[tuple[Any, ...]] = collections.deque(
            maxlen=_MAX_QUEUE_LEN
        )
        self._lock = threading.Lock()
        self._settings = LogSettings()
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()
        self._loop: asyncio.AbstractEventLoop | None = None

    @property
    def path(self) -> Path:
        return self._path if self._path is not None else get_logs_db_path()

    @property
    def settings(self) -> LogSettings:
        return self._settings

    def update_settings(self, settings: LogSettings) -> None:
        self._settings = settings

    def should_skip(self, path: str) -> bool:
        if path.startswith(_SKIP_PREFIXES):
            return True
        if path == "/api/admin/logs/stream":
            return True
        # Only persist API & MCP traffic to keep auxiliary DB crisp
        return not (path.startswith("/api/") or path.startswith("/mcp"))

    def record(
        self,
        *,
        request_id: str,
        method: str,
        path: str,
        raw_query: str,
        status: int,
        duration_ms: float,
        user_id: str | None = None,
        team_id: str | None = None,
        credential: str | None = None,
        client_ip: str | None = None,
        user_agent: str | None = None,
        error_code: str | None = None,
    ) -> None:
        if self.should_skip(path):
            return
        level = level_for_status(status)
        if _level_rank(level) < _level_rank(self._settings.min_level):
            return
        now = int(time.time() * 1000)
        q_clean = sanitize_query_string(raw_query)
        safe_ip = anonymize_client_ip(client_ip) if (self._settings.log_ip and client_ip) else None
        safe_uid = user_id if self._settings.log_auth_id else None
        safe_tid = team_id if self._settings.log_auth_id else None
        ua = (user_agent or "")[:200] or None
        dur = round(duration_ms, 2)

        row = (
            now,
            request_id,
            method[:16],
            path[:300],
            q_clean,
            int(status),
            dur,
            level,
            safe_uid,
            safe_tid,
            credential,
            safe_ip,
            ua,
            error_code,
        )
        with self._lock:
            self._buffer.append(row)

        if self._subscribers and self._loop is not None:
            event = {
                "occurredAt": now,
                "requestId": request_id,
                "method": method[:16],
                "path": path[:300],
                "querySanitized": q_clean,
                "status": int(status),
                "durationMs": dur,
                "level": level,
                "userId": safe_uid,
                "teamId": safe_tid,
                "credential": credential,
                "clientIp": safe_ip,
                "userAgent": ua,
                "errorCode": error_code,
            }
            for q in list(self._subscribers):
                with contextlib.suppress(asyncio.QueueFull):
                    q.put_nowait(event)

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=200)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(q)

    def flush(self) -> int:
        with self._lock:
            if not self._buffer:
                return 0
            batch = list(self._buffer)
            self._buffer.clear()
        try:
            conn = _open_logs_conn(self.path)
            try:
                with conn:
                    conn.executemany(
                        """
                        INSERT INTO request_logs (
                            occurred_at, request_id, method, path, query_sanitized,
                            status, duration_ms, level, user_id, team_id, credential,
                            client_ip, user_agent, error_code
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        batch,
                    )
            finally:
                conn.close()
            return len(batch)
        except Exception:
            logger.exception("Failed flushing request_logs batch")
            return 0

    async def start(self) -> None:
        self._loop = asyncio.get_running_loop()
        self._stop_event.clear()
        with contextlib.suppress(Exception):
            conn = _open_logs_conn(self.path)
            conn.close()

        async def _flusher() -> None:
            while not self._stop_event.is_set():
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(self._stop_event.wait(), timeout=1.0)
                if self._buffer:
                    await asyncio.to_thread(self.flush)

        self._task = asyncio.create_task(_flusher(), name="request-log-flusher")

    async def stop(self) -> None:
        self._stop_event.set()
        if self._task is not None:
            with contextlib.suppress(Exception):
                await self._task
            self._task = None
        await asyncio.to_thread(self.flush)

    def db_size_bytes(self) -> int:
        total = 0
        for suffix in ("", "-wal", "-shm"):
            p = Path(f"{self.path}{suffix}")
            if p.is_file():
                with contextlib.suppress(OSError):
                    total += p.stat().st_size
        return total

    def query_logs(
        self,
        *,
        page: int = 1,
        page_size: int = 50,
        q: str = "",
        status: str = "",
        method: str = "",
        level: str = "",
        since: int | None = None,
        until: int | None = None,
    ) -> tuple[list[RequestLogEntry], int]:
        self.flush()
        conn = _open_logs_conn(self.path)
        try:
            clauses: list[str] = []
            params: list[Any] = []
            if q.strip():
                like = f"%{q.strip()}%"
                clauses.append(
                    "(path LIKE ? OR request_id LIKE ? OR user_id LIKE ? OR client_ip LIKE ?)"
                )
                params.extend([like, like, like, like])
            if status.strip():
                s = status.strip().lower()
                if s in ("2xx", "3xx", "4xx", "5xx"):
                    base = int(s[0]) * 100
                    clauses.append("status >= ? AND status < ?")
                    params.extend([base, base + 100])
                elif s.isdigit():
                    clauses.append("status = ?")
                    params.append(int(s))
            if method.strip():
                clauses.append("upper(method) = ?")
                params.append(method.strip().upper())
            if level in ("info", "warn", "error"):
                clauses.append("level = ?")
                params.append(level)
            if since is not None:
                clauses.append("occurred_at >= ?")
                params.append(since)
            if until is not None:
                clauses.append("occurred_at <= ?")
                params.append(until)
            where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

            total_row = conn.execute(
                f"SELECT COUNT(*) FROM request_logs {where_sql}", params
            ).fetchone()
            total = int(total_row[0]) if total_row else 0

            safe_size = max(1, min(page_size, 200))
            offset = (max(1, page) - 1) * safe_size
            rows = conn.execute(
                f"""
                SELECT id, occurred_at, request_id, method, path, query_sanitized,
                       status, duration_ms, level, user_id, team_id, credential,
                       client_ip, user_agent, error_code
                FROM request_logs
                {where_sql}
                ORDER BY occurred_at DESC, id DESC
                LIMIT ? OFFSET ?
                """,
                [*params, safe_size, offset],
            ).fetchall()
            items = [
                RequestLogEntry(
                    id=int(r[0]),
                    occurred_at=int(r[1]),
                    request_id=str(r[2]),
                    method=str(r[3]),
                    path=str(r[4]),
                    query_sanitized=str(r[5] or ""),
                    status=int(r[6]),
                    duration_ms=float(r[7]),
                    level=str(r[8]),  # type: ignore[arg-type]
                    user_id=str(r[9]) if r[9] is not None else None,
                    team_id=str(r[10]) if r[10] is not None else None,
                    credential=str(r[11]) if r[11] is not None else None,
                    client_ip=str(r[12]) if r[12] is not None else None,
                    user_agent=str(r[13]) if r[13] is not None else None,
                    error_code=str(r[14]) if r[14] is not None else None,
                )
                for r in rows
            ]
            return items, total
        finally:
            conn.close()

    def query_stats(
        self,
        *,
        since: int,
        until: int,
        bucket_ms: int = 3_600_000,
        status: str = "",
        method: str = "",
        level: str = "",
        q: str = "",
    ) -> list[RequestLogStatsBucket]:
        self.flush()
        conn = _open_logs_conn(self.path)
        try:
            clauses = ["occurred_at >= ?", "occurred_at <= ?"]
            params: list[Any] = [since, until]
            if q.strip():
                like = f"%{q.strip()}%"
                clauses.append("(path LIKE ? OR request_id LIKE ?)")
                params.extend([like, like])
            if status.strip():
                s = status.strip().lower()
                if s in ("2xx", "3xx", "4xx", "5xx"):
                    base = int(s[0]) * 100
                    clauses.append("status >= ? AND status < ?")
                    params.extend([base, base + 100])
                elif s.isdigit():
                    clauses.append("status = ?")
                    params.append(int(s))
            if method.strip():
                clauses.append("upper(method) = ?")
                params.append(method.strip().upper())
            if level in ("info", "warn", "error"):
                clauses.append("level = ?")
                params.append(level)

            rows = conn.execute(
                f"""
                SELECT (occurred_at / ?) * ? AS b, status, duration_ms
                FROM request_logs
                WHERE {' AND '.join(clauses)}
                ORDER BY b ASC
                """,
                [bucket_ms, bucket_ms, *params],
            ).fetchall()

            agg: dict[int, tuple[int, int, int, int, list[float]]] = {}
            for r in rows:
                b = int(r[0])
                st = int(r[1])
                dur = float(r[2])
                s2, s3, s4, s5, durs = agg.get(b, (0, 0, 0, 0, []))
                if 200 <= st < 300:
                    s2 += 1
                elif 300 <= st < 400:
                    s3 += 1
                elif 400 <= st < 500:
                    s4 += 1
                elif st >= 500:
                    s5 += 1
                durs.append(dur)
                agg[b] = (s2, s3, s4, s5, durs)

            out: list[RequestLogStatsBucket] = []
            cur = (since // bucket_ms) * bucket_ms
            end = (until // bucket_ms) * bucket_ms
            steps = 0
            while cur <= end and steps < 200:
                s2, s3, s4, s5, durs = agg.get(cur, (0, 0, 0, 0, []))
                out.append(
                    RequestLogStatsBucket(
                        bucket_start=cur,
                        s2xx=s2,
                        s3xx=s3,
                        s4xx=s4,
                        s5xx=s5,
                        p50_ms=_percentile(durs, 0.50),
                        p95_ms=_percentile(durs, 0.95),
                        p99_ms=_percentile(durs, 0.99),
                    )
                )
                cur += bucket_ms
                steps += 1
            return out
        finally:
            conn.close()

    def prune(self, max_days: int | None = None) -> int:
        self.flush()
        days = max_days if max_days is not None else self._settings.max_days
        cutoff = int((time.time() - max(1, days) * 86_400) * 1000)
        conn = _open_logs_conn(self.path)
        try:
            with conn:
                row = conn.execute(
                    "SELECT COUNT(*) FROM request_logs WHERE occurred_at < ?",
                    (cutoff,),
                ).fetchone()
                count = int(row[0]) if row else 0
                if count > 0:
                    conn.execute(
                        "DELETE FROM request_logs WHERE occurred_at < ?", (cutoff,)
                    )
            with contextlib.suppress(apsw.Error):
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
            return count
        finally:
            conn.close()

    def truncate(self) -> int:
        with self._lock:
            self._buffer.clear()
        conn = _open_logs_conn(self.path)
        try:
            with conn:
                row = conn.execute("SELECT COUNT(*) FROM request_logs").fetchone()
                count = int(row[0]) if row else 0
                conn.execute("DELETE FROM request_logs")
            with contextlib.suppress(apsw.Error):
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
                conn.execute("VACUUM;")
            return count
        finally:
            conn.close()
