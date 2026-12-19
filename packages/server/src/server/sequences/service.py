import asyncio
import re
import secrets
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

import apsw
import uuid_utils

from server.auth.actor import Actor
from server.authz import (
    can_admin_shared,
    can_read_shared,
    can_write_shared,
    resolve_visibility,
)
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.sequences.schemas import (
    CreateSequenceRequest,
    NextSequenceValue,
    PrefixPoolEntry,
    SequenceSpec,
    UpdateSequenceRequest,
    deserialize_prefix_pool,
    serialize_prefix_pool,
)

_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.-]{0,63}$")
_TABLE = "sequences"
_I64_MAX = 9223372036854775807


def _now_ms() -> int:
    return int(time.time() * 1000)


def _err(message: str, field_name: str = "general") -> TesterError:
    return TesterError("sequences.invalid_request", message, 400, {field_name: message})


def _not_found(name_or_id: str) -> TesterError:
    return TesterError(
        "sequences.not_found", f"Sequence '{name_or_id}' not found.", 404
    )


def _exhausted_err(name: str) -> TesterError:
    return TesterError(
        "sequences.exhausted",
        f"Sequence '{name}' and its prefix pool have been exhausted.",
        409,
    )


@dataclass
class _CachedBlock:
    """In-memory Hi-Lo allocation block for a single sequence."""

    cursor: int  # Next unallocated integer value in this block
    block_end: int  # Exclusive upper bound for this allocated block
    prefix_index: int  # Prefix pool index bound to this block
    exhausted: bool = False


class _SafeFormatDict(dict[str, str]):
    def __missing__(self, key: str) -> str:
        return "{" + key + "}"


class SequenceService:
    """High-throughput atomic sequence & composite number pool allocator."""

    def __init__(
        self,
        writer: DatabaseWriter,
        pool_fetcher: Callable[[str, str], Awaitable[list[PrefixPoolEntry]]]
        | None = None,
    ) -> None:
        self._writer = writer
        self._pool_fetcher = pool_fetcher
        self._locks: dict[str, asyncio.Lock] = {}
        self._blocks: dict[str, _CachedBlock] = {}

    def _lock_for(self, key: str) -> asyncio.Lock:
        lock = self._locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[key] = lock
        return lock

    def _invalidate_cache(self, seq_id: str, name: str | None = None) -> None:
        self._blocks.pop(seq_id, None)
        if name:
            self._blocks.pop(name, None)

    def _compute_stats(
        self,
        *,
        current_value: int,
        min_value: int,
        max_value: int,
        increment_by: int,
        prefix_pool: list[PrefixPoolEntry],
        prefix_index: int,
        cycle: bool,
        alert_threshold_pct: int,
    ) -> tuple[int, float, bool, bool]:
        if increment_by <= 0:
            increment_by = 1
        span_per_slice = max(1, ((max_value - min_value) // increment_by) + 1)
        total_slices = max(1, len(prefix_pool)) if prefix_pool else 1

        if current_value < min_value:
            used_in_slice = 0
        elif current_value > max_value:
            used_in_slice = span_per_slice
        else:
            used_in_slice = ((current_value - min_value) // increment_by) + 1

        if prefix_pool:
            if prefix_index >= total_slices:
                total_capacity = span_per_slice * total_slices
                total_used = total_capacity
            else:
                total_capacity = span_per_slice * total_slices
                total_used = prefix_index * span_per_slice + used_in_slice
        else:
            total_capacity = span_per_slice
            total_used = used_in_slice

        remaining = max(0, total_capacity - total_used)
        usage_pct = (
            round(min(100.0, (total_used / total_capacity) * 100.0), 2)
            if total_capacity > 0
            else 100.0
        )
        exhausted = (not cycle) and remaining == 0
        near_exhaustion = (not cycle) and (
            usage_pct >= float(alert_threshold_pct) or remaining == 0
        )
        return remaining, usage_pct, near_exhaustion, exhausted

    def _row_to_spec(self, row: tuple[Any, ...]) -> SequenceSpec:
        (
            seq_id,
            owner_user_id,
            name,
            description,
            min_value,
            max_value,
            current_value,
            increment_by,
            cache_size,
            zero_pad,
            format_template,
            cycle_int,
            alert_threshold_pct,
            prefix_pool_json,
            prefix_index,
            pool_connection_id,
            pool_query,
            created_at,
            updated_at,
            team_id,
            visibility,
            team_access,
        ) = row
        pool = deserialize_prefix_pool(prefix_pool_json)
        cycle = bool(cycle_int)
        # If there is an active in-memory block, reflect the live cursor for accurate UI stats
        block = self._blocks.get(seq_id) or self._blocks.get(name)
        live_val = (
            (block.cursor - increment_by)
            if (block and block.cursor > min_value)
            else current_value
        )
        live_prefix = block.prefix_index if block else prefix_index
        remaining, usage_pct, near_exhaustion, exhausted = self._compute_stats(
            current_value=live_val,
            min_value=min_value,
            max_value=max_value,
            increment_by=increment_by,
            prefix_pool=pool,
            prefix_index=live_prefix,
            cycle=cycle,
            alert_threshold_pct=alert_threshold_pct,
        )
        return SequenceSpec(
            id=seq_id,
            owner_user_id=owner_user_id,
            team_id=team_id,
            visibility=visibility or "private",
            team_access=team_access or "none",
            name=name,
            description=description,
            min_value=min_value,
            max_value=max_value,
            current_value=live_val,
            increment_by=increment_by,
            cache_size=cache_size,
            zero_pad=zero_pad,
            format_template=format_template,
            cycle=cycle,
            alert_threshold_pct=alert_threshold_pct,
            prefix_pool=pool,
            prefix_index=live_prefix,
            pool_connection_id=pool_connection_id,
            pool_query=pool_query,
            remaining=remaining,
            usage_pct=usage_pct,
            near_exhaustion=near_exhaustion,
            exhausted=exhausted,
            created_at=created_at,
            updated_at=updated_at,
        )

    def _validate_bounds(
        self,
        *,
        name: str,
        min_value: int,
        max_value: int,
        increment_by: int,
        cache_size: int,
        zero_pad: int,
        alert_threshold_pct: int,
    ) -> None:
        if not _NAME_RE.match(name):
            raise _err(
                "Sequence name must start with a letter or underscore and use letters, digits, '_', '.', or '-'.",
                "name",
            )
        if min_value > max_value:
            raise _err("min_value cannot be greater than max_value.", "min_value")
        if max_value > _I64_MAX:
            raise _err("max_value exceeds 64-bit signed integer limit.", "max_value")
        if increment_by < 1:
            raise _err("increment_by must be at least 1.", "increment_by")
        if cache_size < 1 or cache_size > 100_000:
            raise _err("cache_size must be between 1 and 100,000.", "cache_size")
        if zero_pad < 0 or zero_pad > 32:
            raise _err("zero_pad must be between 0 and 32.", "zero_pad")
        if alert_threshold_pct < 1 or alert_threshold_pct > 100:
            raise _err(
                "alert_threshold_pct must be between 1 and 100.", "alert_threshold_pct"
            )

    _SEQ_SELECT = f"""
        SELECT id, owner_user_id, name, description, min_value, max_value,
               current_value, increment_by, cache_size, zero_pad,
               format_template, cycle, alert_threshold_pct, prefix_pool_json,
               prefix_index, pool_connection_id, pool_query, created_at, updated_at,
               team_id, visibility, team_access
        FROM {_TABLE}
    """

    def list_sequences(
        self, user_id: str | None = None, *, actor: Actor | None = None
    ) -> list[SequenceSpec]:
        conn = open_connection(get_db_path())
        try:
            cur = conn.cursor()
            if actor is not None:
                if actor.team_id:
                    rows = cur.execute(
                        f"""
                        {self._SEQ_SELECT}
                        WHERE owner_user_id = ?
                           OR (visibility = 'team' AND team_id = ? AND team_access IN ('read', 'write'))
                           OR visibility = 'public'
                        ORDER BY created_at DESC
                        """,
                        (actor.user_id, actor.team_id),
                    ).fetchall()
                else:
                    rows = cur.execute(
                        f"""
                        {self._SEQ_SELECT}
                        WHERE owner_user_id = ? OR visibility = 'public'
                        ORDER BY created_at DESC
                        """,
                        (actor.user_id,),
                    ).fetchall()
            elif user_id:
                rows = cur.execute(
                    f"""
                    {self._SEQ_SELECT}
                    WHERE owner_user_id = ?
                    ORDER BY created_at DESC
                    """,
                    (user_id,),
                ).fetchall()
            else:
                rows = cur.execute(
                    f"{self._SEQ_SELECT} ORDER BY created_at DESC"
                ).fetchall()
            return [self._row_to_spec(r) for r in rows]
        finally:
            conn.close()

    def get_sequence(
        self, seq_id_or_name: str, *, actor: Actor | None = None
    ) -> SequenceSpec:
        conn = open_connection(get_db_path())
        try:
            row = (
                conn.cursor()
                .execute(
                    f"{self._SEQ_SELECT} WHERE id = ? OR name = ?",
                    (seq_id_or_name, seq_id_or_name),
                )
                .fetchone()
            )
            if not row:
                raise _not_found(seq_id_or_name)
            spec = self._row_to_spec(row)
            if actor is not None and not can_read_shared(
                actor,
                spec.owner_user_id,
                spec.visibility,
                spec.team_id,
                spec.team_access,
            ):
                raise _not_found(seq_id_or_name)
            return spec
        finally:
            conn.close()

    async def create_sequence(
        self, actor_or_user_id: Actor | str, req: CreateSequenceRequest
    ) -> SequenceSpec:
        name = req.name.strip()
        self._validate_bounds(
            name=name,
            min_value=req.min_value,
            max_value=req.max_value,
            increment_by=req.increment_by,
            cache_size=req.cache_size,
            zero_pad=req.zero_pad,
            alert_threshold_pct=req.alert_threshold_pct,
        )
        if isinstance(actor_or_user_id, Actor):
            user_id = actor_or_user_id.user_id
            vis, team_id, team_access = resolve_visibility(
                actor_or_user_id, req.visibility, req.team_access
            )
        else:
            user_id = actor_or_user_id
            vis, team_id, team_access = "private", None, "none"

        seq_id = f"seq_{uuid_utils.uuid7()}"
        now = _now_ms()
        initial_cursor = req.min_value - req.increment_by
        pool_json = serialize_prefix_pool(req.prefix_pool)

        def _insert(conn: apsw.Connection) -> None:
            existing = (
                conn.cursor()
                .execute(f"SELECT 1 FROM {_TABLE} WHERE name = ?", (name,))
                .fetchone()
            )
            if existing:
                raise _err(f"Sequence '{name}' already exists.", "name")
            conn.cursor().execute(
                f"""
                INSERT INTO {_TABLE} (
                    id, owner_user_id, team_id, visibility, team_access,
                    name, description, min_value, max_value,
                    current_value, increment_by, cache_size, zero_pad,
                    format_template, cycle, alert_threshold_pct, prefix_pool_json,
                    prefix_index, pool_connection_id, pool_query, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
                """,
                (
                    seq_id,
                    user_id,
                    team_id,
                    vis,
                    team_access,
                    name,
                    req.description,
                    req.min_value,
                    req.max_value,
                    initial_cursor,
                    req.increment_by,
                    req.cache_size,
                    req.zero_pad,
                    req.format_template or "{value}",
                    1 if req.cycle else 0,
                    req.alert_threshold_pct,
                    pool_json,
                    req.pool_connection_id,
                    req.pool_query,
                    now,
                    now,
                ),
            )

        await self._writer.execute_write(_insert)
        return self.get_sequence(seq_id)

    async def update_sequence(
        self, seq_id: str, req: UpdateSequenceRequest, *, actor: Actor | None = None
    ) -> SequenceSpec:
        current = self.get_sequence(seq_id, actor=actor)
        if actor is not None and not can_write_shared(
            actor,
            current.owner_user_id,
            current.visibility,
            current.team_id,
            current.team_access,
        ):
            raise TesterError(
                "sequence.forbidden",
                "You do not have write access to this sequence.",
                403,
            )
        name = req.name.strip() if req.name is not None else current.name
        min_v = req.min_value if req.min_value is not None else current.min_value
        max_v = req.max_value if req.max_value is not None else current.max_value
        inc = req.increment_by if req.increment_by is not None else current.increment_by
        cache = req.cache_size if req.cache_size is not None else current.cache_size
        zpad = req.zero_pad if req.zero_pad is not None else current.zero_pad
        thresh = (
            req.alert_threshold_pct
            if req.alert_threshold_pct is not None
            else current.alert_threshold_pct
        )
        self._validate_bounds(
            name=name,
            min_value=min_v,
            max_value=max_v,
            increment_by=inc,
            cache_size=cache,
            zero_pad=zpad,
            alert_threshold_pct=thresh,
        )
        now = _now_ms()
        pool = req.prefix_pool if req.prefix_pool is not None else current.prefix_pool
        pool_json = serialize_prefix_pool(pool)
        desc = req.description if req.description is not None else current.description
        fmt = (
            req.format_template
            if req.format_template is not None
            else current.format_template
        )
        cyc = 1 if (req.cycle if req.cycle is not None else current.cycle) else 0
        pool_conn = (
            req.pool_connection_id
            if req.pool_connection_id is not None
            else current.pool_connection_id
        )
        pool_q = req.pool_query if req.pool_query is not None else current.pool_query

        def _update(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                f"""
                UPDATE {_TABLE}
                SET name = ?, description = ?, min_value = ?, max_value = ?,
                    increment_by = ?, cache_size = ?, zero_pad = ?, format_template = ?,
                    cycle = ?, alert_threshold_pct = ?, prefix_pool_json = ?,
                    pool_connection_id = ?, pool_query = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    name,
                    desc,
                    min_v,
                    max_v,
                    inc,
                    cache,
                    zpad,
                    fmt,
                    cyc,
                    thresh,
                    pool_json,
                    pool_conn,
                    pool_q,
                    now,
                    current.id,
                ),
            )

        await self._writer.execute_write(_update)
        self._invalidate_cache(current.id, current.name)
        return self.get_sequence(current.id)

    async def reset_sequence(
        self, seq_id: str, *, actor: Actor | None = None
    ) -> SequenceSpec:
        current = self.get_sequence(seq_id, actor=actor)
        if actor is not None and not can_admin_shared(
            actor, current.owner_user_id, current.visibility, current.team_id
        ):
            raise TesterError(
                "sequence.forbidden",
                "Only the sequence owner can reset this sequence.",
                403,
            )
        now = _now_ms()
        reset_cursor = current.min_value - current.increment_by

        def _reset(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                f"UPDATE {_TABLE} SET current_value = ?, prefix_index = 0, updated_at = ? WHERE id = ?",
                (reset_cursor, now, current.id),
            )

        await self._writer.execute_write(_reset)
        self._invalidate_cache(current.id, current.name)
        return self.get_sequence(current.id)

    async def delete_sequence(self, seq_id: str, *, actor: Actor | None = None) -> None:
        current = self.get_sequence(seq_id, actor=actor)
        if actor is not None and not can_admin_shared(
            actor, current.owner_user_id, current.visibility, current.team_id
        ):
            raise TesterError(
                "sequence.forbidden",
                "Only the sequence owner can delete this sequence.",
                403,
            )

        def _delete(conn: apsw.Connection) -> None:
            conn.cursor().execute(f"DELETE FROM {_TABLE} WHERE id = ?", (current.id,))

        await self._writer.execute_write(_delete)
        self._invalidate_cache(current.id, current.name)

    def _format_value(
        self,
        *,
        value: int,
        zero_pad: int,
        format_template: str,
        pool: list[PrefixPoolEntry],
        prefix_index: int,
    ) -> tuple[str, str, str | None, str | None]:
        line_str = str(value).zfill(zero_pad) if zero_pad > 0 else str(value)
        npa: str | None = None
        nxx: str | None = None
        now_dt = time.gmtime()
        ctx: dict[str, str] = {
            "value": line_str,
            "seq": line_str,
            "raw": str(value),
            "line": line_str,
            "YYYY": time.strftime("%Y", now_dt),
            "YY": time.strftime("%y", now_dt),
            "MM": time.strftime("%m", now_dt),
            "DD": time.strftime("%d", now_dt),
            "HH": time.strftime("%H", now_dt),
            "mm": time.strftime("%M", now_dt),
            "ss": time.strftime("%S", now_dt),
            "uuid": str(uuid_utils.uuid4()),
            "hex4": secrets.token_hex(2).upper(),
            "hex8": secrets.token_hex(4).upper(),
            "alpha4": "".join(
                secrets.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ") for _ in range(4)
            ),
            "alnum6": "".join(
                secrets.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") for _ in range(6)
            ),
        }
        if pool and 0 <= prefix_index < len(pool):
            entry = pool[prefix_index]
            npa = entry.npa
            nxx = entry.nxx
            ctx["npa"] = entry.npa
            ctx["nxx"] = entry.nxx
            for k, v in entry.extra.items():
                ctx[k] = v

        formatted = re.sub(
            r"\{([A-Za-z0-9_]+)\}",
            lambda m: ctx.get(m.group(1), m.group(0)),
            format_template,
        )
        return formatted, line_str, npa, nxx

    async def next_values(
        self, name_or_id: str, count: int = 1, *, actor: Actor | None = None
    ) -> list[NextSequenceValue]:
        """Atomically allocate `count` values using an in-memory Hi-Lo block cache."""
        if count < 1 or count > 1000:
            raise _err("count must be between 1 and 1000.", "count")

        # Lookup sequence id & lock per sequence id/name
        spec = self.get_sequence(name_or_id, actor=actor)
        if actor is not None and not can_write_shared(
            actor,
            spec.owner_user_id,
            spec.visibility,
            spec.team_id,
            spec.team_access,
        ):
            raise TesterError(
                "sequence.forbidden",
                "You do not have write access to consume values from this sequence.",
                403,
            )
        lock = self._lock_for(spec.id)

        results: list[NextSequenceValue] = []
        async with lock:
            # Refresh spec metadata in case another call updated configuration
            conn_read = open_connection(get_db_path())
            try:
                row = (
                    conn_read.cursor()
                    .execute(
                        f"""
                    SELECT id, owner_user_id, name, description, min_value, max_value,
                           current_value, increment_by, cache_size, zero_pad,
                           format_template, cycle, alert_threshold_pct, prefix_pool_json,
                           prefix_index, pool_connection_id, pool_query, created_at, updated_at
                    FROM {_TABLE}
                    WHERE id = ?
                    """,
                        (spec.id,),
                    )
                    .fetchone()
                )
                if not row:
                    raise _not_found(name_or_id)
                (
                    seq_id,
                    _,
                    seq_name,
                    _,
                    min_val,
                    max_val,
                    db_curr,
                    inc,
                    cache_size,
                    zero_pad,
                    fmt_tpl,
                    cycle_int,
                    alert_pct,
                    pool_json,
                    db_prefix_idx,
                    pool_conn_id,
                    pool_query,
                    _,
                    _,
                ) = row
            finally:
                conn_read.close()

            pool = deserialize_prefix_pool(pool_json)
            cycle = bool(cycle_int)
            block = self._blocks.get(seq_id)

            for _ in range(count):
                # Check if we need a new block allocation from SQLite
                if block is None or block.cursor >= block.block_end:
                    # Determine next starting point and reserve a Hi-Lo block in DB
                    start_val = block.cursor if block else db_curr + inc
                    p_idx = block.prefix_index if block else db_prefix_idx

                    # Handle upper-bound rollover or external pool refresh
                    if start_val > max_val:
                        if pool and p_idx + 1 < len(pool):
                            p_idx += 1
                            start_val = min_val
                        elif pool_conn_id and pool_query and self._pool_fetcher:
                            fetched = await self._pool_fetcher(pool_conn_id, pool_query)
                            if fetched:
                                pool.extend(fetched)
                                p_idx += 1
                                start_val = min_val
                            elif cycle:
                                p_idx = 0
                                start_val = min_val
                            else:
                                raise _exhausted_err(seq_name)
                        elif cycle:
                            p_idx = 0
                            start_val = min_val
                        else:
                            raise _exhausted_err(seq_name)

                    # Cap the block reservation so it does not overflow max_val
                    steps_left_in_slice = ((max_val - start_val) // inc) + 1
                    alloc_steps = min(cache_size, steps_left_in_slice)
                    last_reserved = start_val + (alloc_steps - 1) * inc
                    new_block_end = last_reserved + inc
                    updated_pool_json = serialize_prefix_pool(pool)
                    now = _now_ms()

                    def _reserve_block(
                        write_conn: apsw.Connection,
                        _last_reserved: int = last_reserved,
                        _p_idx: int = p_idx,
                        _pool_json: str = updated_pool_json,
                        _now: int = now,
                        _seq_id: str = seq_id,
                    ) -> None:
                        write_conn.cursor().execute(
                            f"""
                            UPDATE {_TABLE}
                            SET current_value = ?, prefix_index = ?, prefix_pool_json = ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (_last_reserved, _p_idx, _pool_json, _now, _seq_id),
                        )

                    await self._writer.execute_write(_reserve_block)
                    block = _CachedBlock(
                        cursor=start_val,
                        block_end=new_block_end,
                        prefix_index=p_idx,
                    )
                    self._blocks[seq_id] = block
                    self._blocks[seq_name] = block

                val = block.cursor
                p_idx = block.prefix_index
                block.cursor += inc

                formatted, line_str, npa, nxx = self._format_value(
                    value=val,
                    zero_pad=zero_pad,
                    format_template=fmt_tpl,
                    pool=pool,
                    prefix_index=p_idx,
                )
                remaining, usage_pct, near_exhaustion, exhausted = self._compute_stats(
                    current_value=val,
                    min_value=min_val,
                    max_value=max_val,
                    increment_by=inc,
                    prefix_pool=pool,
                    prefix_index=p_idx,
                    cycle=cycle,
                    alert_threshold_pct=alert_pct,
                )
                warning: str | None = None
                if exhausted:
                    warning = f"Sequence '{seq_name}' is exhausted (0 remaining)."
                elif near_exhaustion:
                    warning = (
                        f"Sequence '{seq_name}' is at {usage_pct:.1f}% capacity "
                        f"({remaining} values remaining)."
                    )

                results.append(
                    NextSequenceValue(
                        name=seq_name,
                        value=val,
                        formatted=formatted,
                        line=line_str,
                        npa=npa,
                        nxx=nxx,
                        prefix_index=p_idx,
                        remaining=remaining,
                        usage_pct=usage_pct,
                        near_exhaustion=near_exhaustion,
                        exhausted=exhausted,
                        warning=warning,
                    )
                )

        return results
