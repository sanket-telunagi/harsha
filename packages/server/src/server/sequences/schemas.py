from typing import Any

import msgspec


class PrefixPoolEntry(msgspec.Struct, frozen=True, kw_only=True):
    """Represents one prefix slice in a composite pool (e.g. NANP NPA-NXX)."""

    npa: str
    nxx: str
    extra: dict[str, str] = {}


class SequenceSpec(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    owner_user_id: str
    team_id: str | None = None
    visibility: str = "private"
    team_access: str = "none"
    name: str
    description: str
    min_value: int
    max_value: int
    current_value: int
    increment_by: int
    cache_size: int
    zero_pad: int
    format_template: str
    cycle: bool
    alert_threshold_pct: int
    prefix_pool: list[PrefixPoolEntry]
    prefix_index: int
    pool_connection_id: str | None
    pool_query: str | None
    remaining: int
    usage_pct: float
    near_exhaustion: bool
    exhausted: bool
    created_at: int
    updated_at: int


class CreateSequenceRequest(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    description: str = ""
    visibility: str | None = None
    team_access: str | None = None
    min_value: int = 1
    max_value: int = 9223372036854775807
    increment_by: int = 1
    cache_size: int = 100
    zero_pad: int = 0
    format_template: str = "{value}"
    cycle: bool = False
    alert_threshold_pct: int = 80
    prefix_pool: list[PrefixPoolEntry] = []
    pool_connection_id: str | None = None
    pool_query: str | None = None


class UpdateSequenceRequest(msgspec.Struct, frozen=True, kw_only=True):
    name: str | None = None
    description: str | None = None
    visibility: str | None = None
    team_access: str | None = None
    min_value: int | None = None
    max_value: int | None = None
    increment_by: int | None = None
    cache_size: int | None = None
    zero_pad: int | None = None
    format_template: str | None = None
    cycle: bool | None = None
    alert_threshold_pct: int | None = None
    prefix_pool: list[PrefixPoolEntry] | None = None
    pool_connection_id: str | None = None
    pool_query: str | None = None


class NextSequenceValue(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    value: int
    formatted: str
    line: str
    npa: str | None
    nxx: str | None
    prefix_index: int
    remaining: int
    usage_pct: float
    near_exhaustion: bool
    exhausted: bool
    warning: str | None = None


class NextSequenceBatchResponse(msgspec.Struct, frozen=True, kw_only=True):
    items: list[NextSequenceValue]


def serialize_prefix_pool(pool: list[PrefixPoolEntry]) -> str:
    return msgspec.json.encode(pool).decode("utf-8")


def deserialize_prefix_pool(raw: str | None) -> list[PrefixPoolEntry]:
    if not raw:
        return []
    try:
        data: Any = msgspec.json.decode(raw)
        if not isinstance(data, list):
            return []
        result: list[PrefixPoolEntry] = []
        for item in data:
            if isinstance(item, dict):
                result.append(
                    PrefixPoolEntry(
                        npa=str(item.get("npa", "")),
                        nxx=str(item.get("nxx", "")),
                        extra={
                            str(k): str(v) for k, v in (item.get("extra") or {}).items()
                        }
                        if isinstance(item.get("extra"), dict)
                        else {},
                    )
                )
        return result
    except Exception:
        return []
