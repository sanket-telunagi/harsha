"""Structured verbose logger, secret redaction, and append-only audit trail."""

from __future__ import annotations

import json
import os
import re
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, TextIO

_SECRET_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"(tst_(?:st|at|nb|rt)_[A-Za-z0-9._-]+)"),
    re.compile(
        r"(?i)(password|passwd|secret|token|data[_-]?key|private[_-]?key|api[_-]?key|authorization)"
        r"(\s*[:=]\s*['\"]?)([^\s'\",;]+)"
    ),
)


def redact_secrets(text: str) -> str:
    """Scrub tokens, passwords, and key material from log output."""
    cleaned = _SECRET_PATTERNS[0].sub("[REDACTED_TOKEN]", text)
    cleaned = _SECRET_PATTERNS[1].sub(r"\1\2[REDACTED]", cleaned)
    return cleaned


def _timestamp() -> str:
    return datetime.now().strftime("%H:%M:%S")


class UpdateLogger:
    """Writes concise or verbose output to console and always logs verbosely to disk."""

    def __init__(
        self,
        *,
        verbose: bool = False,
        log_file: Path | None = None,
        stream: TextIO | None = None,
    ) -> None:
        self.verbose = verbose
        self.log_file = log_file
        self._stream = stream if stream is not None else sys.stdout
        self._fh: TextIO | None = None
        if log_file is not None:
            log_file.parent.mkdir(parents=True, exist_ok=True)
            self._fh = log_file.open("a", encoding="utf-8")

    def close(self) -> None:
        if self._fh is not None:
            try:
                self._fh.flush()
                self._fh.close()
            finally:
                self._fh = None

    def __enter__(self) -> UpdateLogger:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def _write_line(self, line: str, *, console: bool) -> None:
        safe = redact_secrets(line)
        if self._fh is not None:
            self._fh.write(safe + "\n")
            self._fh.flush()
        if console:
            self._stream.write(safe + "\n")
            self._stream.flush()

    def info(self, message: str) -> None:
        self._write_line(f"[{_timestamp()}] [INFO] {message}", console=True)

    def step(self, index: int, total: int, message: str) -> None:
        self._write_line(
            f"[{_timestamp()}] [STEP {index}/{total}] {message}", console=True
        )

    def detail(self, tag: str, message: str) -> None:
        self._write_line(
            f"[{_timestamp()}]   {tag:<8} {message}", console=self.verbose
        )

    def warn(self, message: str) -> None:
        self._write_line(f"[{_timestamp()}] [WARN] {message}", console=True)

    def ok(self, message: str) -> None:
        self._write_line(f"[{_timestamp()}] [OK] {message}", console=True)

    def error(self, message: str) -> None:
        self._write_line(f"[{_timestamp()}] [ERROR] {message}", console=True)


def default_log_file(install_dir: Path, action: str) -> Path:
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    return install_dir / "update-logs" / f"{action}-{stamp}.log"


def append_audit_entry(install_dir: Path, entry: dict[str, Any]) -> Path:
    """Append a redacted JSONL audit record under `<install_dir>/update-logs/audit.jsonl`."""
    audit_path = install_dir / "update-logs" / "audit.jsonl"
    audit_path.parent.mkdir(parents=True, exist_ok=True)
    record = {
        "timestamp": datetime.now(UTC).isoformat(),
        "operator": os.environ.get("USERNAME")
        or os.environ.get("USER")
        or "unknown",
        **entry,
    }
    line = redact_secrets(json.dumps(record, sort_keys=True))
    with audit_path.open("a", encoding="utf-8") as fh:
        fh.write(line + "\n")
        fh.flush()
    return audit_path


def read_audit_entries(install_dir: Path, limit: int = 20) -> list[dict[str, Any]]:
    audit_path = install_dir / "update-logs" / "audit.jsonl"
    if not audit_path.is_file():
        return []
    lines = audit_path.read_text(encoding="utf-8").splitlines()
    entries: list[dict[str, Any]] = []
    for raw in lines[-limit:]:
        if not raw.strip():
            continue
        try:
            obj = json.loads(raw)
            if isinstance(obj, dict):
                entries.append(obj)
        except ValueError:
            continue
    return entries
