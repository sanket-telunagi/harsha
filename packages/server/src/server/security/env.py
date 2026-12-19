"""Subprocess environment scrubbing helpers."""

from __future__ import annotations

import os
from collections.abc import Mapping

SAFE_SUBPROCESS_ENV_KEYS: frozenset[str] = frozenset(
    {
        "APPDATA",
        "COMSPEC",
        "HOME",
        "LANG",
        "LC_ALL",
        "LC_CTYPE",
        "LOCALAPPDATA",
        "NODE_ENV",
        "PATH",
        "PATHEXT",
        "PYTHONIOENCODING",
        "PYTHONUNBUFFERED",
        "SYSTEMDRIVE",
        "SYSTEMROOT",
        "TEMP",
        "TERM",
        "TMP",
        "TMPDIR",
        "USERPROFILE",
        "UV_CACHE_DIR",
        "UV_NO_SYNC",
        "UV_PYTHON",
        "UV_PYTHON_PREFERENCE",
        "VIRTUAL_ENV",
        "WINDIR",
    }
)

_BLOCKED_EXTRA_KEYS: frozenset[str] = frozenset(
    {
        "DYLD_FALLBACK_LIBRARY_PATH",
        "DYLD_INSERT_LIBRARIES",
        "DYLD_LIBRARY_PATH",
        "HARSHA_DATA_KEY_FILE",
        "LD_AUDIT",
        "LD_LIBRARY_PATH",
        "LD_PRELOAD",
        "PYTHONINSPECT",
        "PYTHONSTARTUP",
        "TESTER_DATA_KEY_FILE",
    }
)


def is_safe_env_key(key: str) -> bool:
    upper = key.strip().upper()
    if not upper:
        return False
    if upper in _BLOCKED_EXTRA_KEYS:
        return False
    return not upper.startswith(("LD_", "DYLD_"))


def scrubbed_subprocess_env(
    extra: Mapping[str, str] | None = None,
    *,
    base: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Return a clean environment containing only safe OS/runtime variables."""
    source = base if base is not None else os.environ
    env = {
        key: value
        for key, value in source.items()
        if key.upper() in SAFE_SUBPROCESS_ENV_KEYS and is_safe_env_key(key)
    }
    if extra:
        for key, value in extra.items():
            if is_safe_env_key(key):
                env[key] = value
    return env
