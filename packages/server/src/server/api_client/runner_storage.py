"""Compact, zero-data-loss storage for high-scale API Client collection/request runs.

Each run lives under ``<data_dir>/runner_runs/<user_id>/<run_id>/``:
- ``meta.json``: atomic summary & lifecycle metadata.
- ``results.ndjson.gz``: append-only concatenated gzip members (no recompression).
- ``blobs/<sha256>.gz``: content-addressed deduplicated response bodies.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import shutil
import threading
import time
from pathlib import Path
from typing import Any

from server.errors import TesterError
from server.paths import get_data_dir

_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_MAX_CHUNK_BYTES = 16 * 1024 * 1024  # 16 MiB compressed or uncompressed per chunk
_MAX_RUNS_PER_USER_LIST = 100


def _validate_id(value: str, label: str) -> str:
    if not value or not _SAFE_ID_RE.match(value):
        raise TesterError(
            "api_client.invalid_request",
            f"Invalid {label}.",
            400,
            {label: f"Invalid {label}."},
        )
    return value


def _now_ms() -> int:
    return int(time.time() * 1000)


class RunnerStorageService:
    """Thread-safe compressed storage for multiple concurrent collection/request runs."""

    def __init__(self, root_dir: Path | None = None) -> None:
        self._root_dir = root_dir
        self._locks: dict[str, threading.Lock] = {}
        self._locks_guard = threading.Lock()

    def _base_dir(self) -> Path:
        base = self._root_dir if self._root_dir is not None else (get_data_dir() / "runner_runs")
        base.mkdir(parents=True, exist_ok=True)
        return base

    def _user_dir(self, user_id: str) -> Path:
        safe_user = _validate_id(user_id, "user_id")
        path = self._base_dir() / safe_user
        path.mkdir(parents=True, exist_ok=True)
        return path

    def _run_dir(self, user_id: str, run_id: str) -> Path:
        safe_run = _validate_id(run_id, "run_id")
        return self._user_dir(user_id) / safe_run

    def _lock_for(self, user_id: str, run_id: str) -> threading.Lock:
        key = f"{user_id}:{run_id}"
        with self._locks_guard:
            lock = self._locks.get(key)
            if lock is None:
                lock = threading.Lock()
                self._locks[key] = lock
            return lock

    def _read_meta(self, run_dir: Path) -> dict[str, Any]:
        meta_path = run_dir / "meta.json"
        if not meta_path.exists():
            raise TesterError("api_client.not_found", "Runner run not found.", 404)
        return json.loads(meta_path.read_text(encoding="utf-8"))

    def _write_meta(self, run_dir: Path, meta: dict[str, Any]) -> None:
        meta_path = run_dir / "meta.json"
        tmp_path = run_dir / "meta.json.tmp"
        tmp_path.write_text(json.dumps(meta, separators=(",", ":")), encoding="utf-8")
        os.replace(tmp_path, meta_path)

    def _compute_storage_bytes(self, run_dir: Path) -> int:
        total = 0
        for p in run_dir.rglob("*"):
            if p.is_file() and not p.name.endswith(".tmp"):
                try:
                    total += p.stat().st_size
                except OSError:
                    pass
        return total

    def _store_blob(self, run_dir: Path, body: str) -> str:
        raw = body.encode("utf-8", errors="replace")
        digest = hashlib.sha256(raw).hexdigest()
        blobs_dir = run_dir / "blobs"
        blobs_dir.mkdir(parents=True, exist_ok=True)
        blob_path = blobs_dir / f"{digest}.gz"
        if not blob_path.exists():
            tmp_path = blobs_dir / f"{digest}.gz.tmp"
            tmp_path.write_bytes(gzip.compress(raw, compresslevel=6))
            os.replace(tmp_path, blob_path)
        return digest

    def _load_blob(self, run_dir: Path, digest: str) -> str:
        if not _SAFE_ID_RE.match(digest):
            return ""
        blob_path = run_dir / "blobs" / f"{digest}.gz"
        if not blob_path.exists():
            return ""
        try:
            return gzip.decompress(blob_path.read_bytes()).decode("utf-8", errors="replace")
        except OSError:
            return ""

    def create_run(
        self,
        user_id: str,
        *,
        run_id: str,
        collection_id: str,
        collection_name: str,
        label: str,
        mode: str,
        total_scheduled: int,
    ) -> dict[str, Any]:
        safe_run_id = _validate_id(run_id, "run_id")
        run_dir = self._run_dir(user_id, safe_run_id)
        with self._lock_for(user_id, safe_run_id):
            if (run_dir / "meta.json").exists():
                return self._read_meta(run_dir)
            run_dir.mkdir(parents=True, exist_ok=True)
            now = _now_ms()
            meta: dict[str, Any] = {
                "run_id": safe_run_id,
                "collection_id": collection_id,
                "collection_name": collection_name,
                "label": label or collection_name,
                "mode": mode,
                "status": "running",
                "total_scheduled": max(0, int(total_scheduled)),
                "completed": 0,
                "passed": 0,
                "failed": 0,
                "skipped": 0,
                "avg_ms": 0,
                "p50_ms": 0,
                "p95_ms": 0,
                "p99_ms": 0,
                "elapsed_ms": 0,
                "last_chunk_seq": -1,
                "stored_rows": 0,
                "storage_bytes": 0,
                "started_at": now,
                "finished_at": None,
            }
            self._write_meta(run_dir, meta)
            return meta

    def append_chunk(
        self,
        user_id: str,
        run_id: str,
        *,
        chunk_seq: int,
        rows: list[dict[str, Any]],
        summary: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        safe_run_id = _validate_id(run_id, "run_id")
        run_dir = self._run_dir(user_id, safe_run_id)
        with self._lock_for(user_id, safe_run_id):
            meta = self._read_meta(run_dir)
            if chunk_seq <= int(meta.get("last_chunk_seq", -1)):
                # Idempotent replay of already-acked chunk
                return {
                    "ok": True,
                    "duplicate": True,
                    "last_chunk_seq": meta["last_chunk_seq"],
                    "stored_rows": meta["stored_rows"],
                    "storage_bytes": meta["storage_bytes"],
                }

            lines: list[str] = []
            for row in rows:
                compact = dict(row)
                body = compact.get("responseBody")
                if isinstance(body, str) and len(body) >= 128:
                    # Deduplicate larger bodies by content hash
                    compact["bodyRef"] = self._store_blob(run_dir, body)
                    compact["responseBody"] = ""
                lines.append(json.dumps(compact, separators=(",", ":")))

            if lines:
                payload = ("\n".join(lines) + "\n").encode("utf-8")
                if len(payload) > _MAX_CHUNK_BYTES:
                    raise TesterError(
                        "api_client.payload_too_large",
                        "Runner chunk exceeds maximum allowed size.",
                        413,
                    )
                compressed = gzip.compress(payload, compresslevel=6)
                results_path = run_dir / "results.ndjson.gz"
                with results_path.open("ab") as fh:
                    fh.write(compressed)

            meta["last_chunk_seq"] = int(chunk_seq)
            meta["stored_rows"] = int(meta.get("stored_rows", 0)) + len(lines)
            if summary:
                for key in (
                    "completed",
                    "passed",
                    "failed",
                    "skipped",
                    "avg_ms",
                    "p50_ms",
                    "p95_ms",
                    "p99_ms",
                    "elapsed_ms",
                ):
                    if key in summary and summary[key] is not None:
                        meta[key] = summary[key]
            meta["storage_bytes"] = self._compute_storage_bytes(run_dir)
            self._write_meta(run_dir, meta)
            return {
                "ok": True,
                "duplicate": False,
                "last_chunk_seq": meta["last_chunk_seq"],
                "stored_rows": meta["stored_rows"],
                "storage_bytes": meta["storage_bytes"],
            }

    def finish_run(
        self,
        user_id: str,
        run_id: str,
        *,
        status: str = "completed",
        summary: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        safe_run_id = _validate_id(run_id, "run_id")
        run_dir = self._run_dir(user_id, safe_run_id)
        with self._lock_for(user_id, safe_run_id):
            meta = self._read_meta(run_dir)
            meta["status"] = status if status in ("completed", "stopped", "failed") else "completed"
            meta["finished_at"] = _now_ms()
            if summary:
                for key in (
                    "completed",
                    "passed",
                    "failed",
                    "skipped",
                    "avg_ms",
                    "p50_ms",
                    "p95_ms",
                    "p99_ms",
                    "elapsed_ms",
                ):
                    if key in summary and summary[key] is not None:
                        meta[key] = summary[key]
            meta["storage_bytes"] = self._compute_storage_bytes(run_dir)
            self._write_meta(run_dir, meta)
            return meta

    def list_runs(self, user_id: str, limit: int = 50) -> list[dict[str, Any]]:
        user_dir = self._user_dir(user_id)
        items: list[dict[str, Any]] = []
        for entry in user_dir.iterdir():
            if not entry.is_dir():
                continue
            meta_path = entry / "meta.json"
            if not meta_path.exists():
                continue
            try:
                items.append(json.loads(meta_path.read_text(encoding="utf-8")))
            except (OSError, json.JSONDecodeError):
                continue
        items.sort(key=lambda m: int(m.get("started_at", 0)), reverse=True)
        capped = max(1, min(_MAX_RUNS_PER_USER_LIST, int(limit)))
        return items[:capped]

    def get_run(self, user_id: str, run_id: str) -> dict[str, Any]:
        safe_run_id = _validate_id(run_id, "run_id")
        return self._read_meta(self._run_dir(user_id, safe_run_id))

    def query_results(
        self,
        user_id: str,
        run_id: str,
        *,
        offset: int = 0,
        limit: int = 100,
        status: str = "all",
        request_id: str | None = None,
    ) -> dict[str, Any]:
        safe_run_id = _validate_id(run_id, "run_id")
        run_dir = self._run_dir(user_id, safe_run_id)
        meta = self._read_meta(run_dir)
        results_path = run_dir / "results.ndjson.gz"
        safe_offset = max(0, int(offset))
        safe_limit = max(1, min(1000, int(limit)))

        if not results_path.exists():
            return {
                "run_id": safe_run_id,
                "offset": safe_offset,
                "limit": safe_limit,
                "total_stored": int(meta.get("stored_rows", 0)),
                "has_more": False,
                "items": [],
            }

        items: list[dict[str, Any]] = []
        matched = 0
        has_more = False
        with gzip.open(results_path, "rt", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                row = json.loads(line)
                if request_id and row.get("request", {}).get("id") != request_id:
                    continue
                if status != "all":
                    is_skipped = bool(row.get("skipped"))
                    is_passed = (
                        not is_skipped
                        and row.get("error") is None
                        and row.get("status") is not None
                        and int(row["status"]) < 400
                        and int(row.get("passedTests", 0)) == int(row.get("totalTests", 0))
                    )
                    if status == "passed" and not is_passed:
                        continue
                    if status == "failed" and (is_passed or is_skipped):
                        continue
                    if status == "skipped" and not is_skipped:
                        continue
                if matched < safe_offset:
                    matched += 1
                    continue
                if len(items) < safe_limit:
                    body_ref = row.pop("bodyRef", None)
                    if body_ref and not row.get("responseBody"):
                        row["responseBody"] = self._load_blob(run_dir, body_ref)
                    items.append(row)
                    matched += 1
                else:
                    has_more = True
                    break

        return {
            "run_id": safe_run_id,
            "offset": safe_offset,
            "limit": safe_limit,
            "total_stored": int(meta.get("stored_rows", 0)),
            "has_more": has_more,
            "items": items,
        }

    def get_export_path(self, user_id: str, run_id: str) -> Path:
        safe_run_id = _validate_id(run_id, "run_id")
        run_dir = self._run_dir(user_id, safe_run_id)
        self._read_meta(run_dir)
        results_path = run_dir / "results.ndjson.gz"
        if not results_path.exists():
            # Create empty gzip file so export always succeeds cleanly
            results_path.write_bytes(gzip.compress(b""))
        return results_path

    def delete_run(self, user_id: str, run_id: str) -> None:
        safe_run_id = _validate_id(run_id, "run_id")
        run_dir = self._run_dir(user_id, safe_run_id)
        with self._lock_for(user_id, safe_run_id):
            if run_dir.exists():
                shutil.rmtree(run_dir, ignore_errors=True)
