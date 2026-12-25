"""Air-gapped delta patching, cryptographic verification, and rollback engine."""

from __future__ import annotations

EXIT_OK = 0
EXIT_BAD_INPUT = 2
EXIT_SECURITY = 3
EXIT_INCOMPATIBLE = 4
EXIT_PREFLIGHT = 5
EXIT_ROLLED_BACK = 6
EXIT_CRITICAL = 7


class UpdateError(Exception):
    """Structured error carrying a deterministic CLI exit code."""

    def __init__(self, message: str, exit_code: int = EXIT_BAD_INPUT) -> None:
        super().__init__(message)
        self.message = message
        self.exit_code = exit_code
