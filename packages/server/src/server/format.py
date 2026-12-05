"""Formatting utilities for human-readable byte sizes and time durations."""

from __future__ import annotations


def format_bytes(size_bytes: int | float | None, decimals: int = 2) -> str:
    """Formats raw byte counts into human-readable units (Bytes, KB, MB, GB, TB, PB)."""
    if size_bytes is None or size_bytes <= 0:
        return "0 Bytes"

    units = ["Bytes", "KB", "MB", "GB", "TB", "PB", "EB"]
    value = float(size_bytes)
    unit_idx = 0

    while value >= 1024.0 and unit_idx < len(units) - 1:
        value /= 1024.0
        unit_idx += 1

    if unit_idx == 0:
        return f"{int(value)} Bytes"
    return f"{value:.{decimals}f} {units[unit_idx]}"


def format_duration(seconds: float | int | None) -> str:
    """Formats a duration in seconds into human-readable units (us, ms, sec, min, hr, d)."""
    if seconds is None or seconds < 0:
        return "?"
    if seconds == 0:
        return "0 ms"

    if seconds < 0.001:
        us = seconds * 1_000_000
        return f"{us:.1f} ?s"
    if seconds < 1.0:
        ms = seconds * 1000
        return f"{ms:.1f} ms" if ms < 100 else f"{int(ms)} ms"

    total_seconds = int(seconds)
    fractional = seconds - total_seconds

    if total_seconds < 60:
        return f"{seconds:.2f} sec" if fractional >= 0.01 else f"{total_seconds} sec"

    total_minutes = total_seconds // 60
    rem_seconds = total_seconds % 60

    if total_minutes < 60:
        if rem_seconds == 0:
            return f"{total_minutes} min"
        return f"{total_minutes} min {rem_seconds} sec"

    total_hours = total_minutes // 60
    rem_minutes = total_minutes % 60

    if total_hours < 24:
        parts = [f"{total_hours} hr"]
        if rem_minutes > 0:
            parts.append(f"{rem_minutes} min")
        if rem_seconds > 0:
            parts.append(f"{rem_seconds} sec")
        return " ".join(parts)

    days = total_hours // 24
    rem_hours = total_hours % 24
    parts = [f"{days} d"]
    if rem_hours > 0:
        parts.append(f"{rem_hours} hr")
    if rem_minutes > 0:
        parts.append(f"{rem_minutes} min")
    return " ".join(parts)
