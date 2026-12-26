"""Hardened, zero-data-loss extraction, validation, redaction & custom output engine.

Design guarantees:
- Pure & testable (zero network or DB I/O).
- Compact `~EX:` positional NDJSON framing emitted from stock k6 stdout (`k6.log`).
- Byte-offset cursor parsing ensures ZERO skipped records even past 64 KB logs;
  partial trailing lines are held until the next poll completes them.
- Defense-in-depth security: strict identifier checks, ReDoS rejection, pure JSON
  serialization inside the ephemeral shim (never interpolated into JS code), secret
  redaction + optional `mask` transform, and hard ceilings on every configurable cap.
- Customizable output: Tester Table sink (`upsert_by`, `auto_add_columns`,
  `static_fields`, `metadata_columns`, `only_valid`) plus `json`, `ndjson`, `csv`,
  and safe `{key}` `custom_template` export formatting.
"""

from __future__ import annotations

import csv
import io
import json
import re
from typing import Any, Literal
from urllib.parse import urlsplit

import msgspec

EXTRACT_PREFIX = "~EX:"

ExtractSource = Literal["json", "header", "cookie", "status", "timing", "regex"]
ValidateOp = Literal[
    "none", "required", "equals", "contains", "regex", "min", "max", "in_set", "type"
]
TransformOp = Literal["none", "trim", "lower", "upper", "number", "boolean", "mask"]
OutputFormat = Literal["table", "json", "ndjson", "csv", "custom_template"]
SampleMode = Literal["all", "errors_only", "per_iteration", "percent"]

# Hard safety ceilings (Settings can tune anything up to these limits).
HARD_MAX_RULES = 64
HARD_MAX_ROWS_PER_RUN = 100_000
HARD_MAX_FIELD_BYTES = 16_384
HARD_MAX_REGEX_LEN = 256
HARD_MAX_CHUNK_BYTES = 4 * 1024 * 1024
HARD_MAX_PREVIEW_ROWS = 1000
HARD_MAX_FLUSH_BATCH_SIZE = 500
HARD_MAX_STATIC_FIELDS = 32

DEFAULT_METADATA_COLUMNS = ("vu", "iteration", "label", "status", "valid")
ALLOWED_METADATA_COLUMNS = frozenset(
    {"vu", "iteration", "label", "status", "method", "valid", "errors", "at", "seq"}
)

_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.-]{0,63}$")
_SAFE_TEMPLATE_TOKEN_RE = re.compile(r"\{([A-Za-z_][A-Za-z0-9_.-]{0,63})\}")
# Conservative ReDoS detector: rejects nested quantifiers like `(a+)+`, `(.*)*`, `(\w+){2,}`.
_REDOS_NESTED_RE = re.compile(
    r"\([^)]*[+*][^)]*\)[+*{]|\([^)]*\|[^)]*\)[+*]{2,}|\{[0-9]+,\}[+*]"
)
_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
_SENSITIVE_NAME_RE = re.compile(
    r"(token|secret|password|passwd|api[-_]?key|auth|cookie|session|bearer|credential)",
    re.IGNORECASE,
)


class ExtractRule(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    name: str
    source: ExtractSource = "json"
    path: str = ""
    match_label: str = ""
    match_method: str = ""
    match_status: str = ""
    validate_op: ValidateOp = "none"
    validate_value: str = ""
    transform: TransformOp = "none"
    required: bool = False


class ExtractCaps(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    max_rules: int = 32
    max_rows_per_run: int = 10_000
    max_field_bytes: int = 2048
    max_regex_len: int = 160
    max_chunk_bytes: int = 262_144
    max_preview_rows: int = 200
    flush_batch_size: int = 100
    sample_mode: SampleMode = "all"
    sample_percent: float = 100.0


class OutputConfig(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    table_name: str = ""
    create_if_missing: bool = True
    auto_add_columns: bool = True
    upsert_by: str = ""
    dedupe: bool = True
    include_metadata: bool = True
    metadata_columns: list[str] = msgspec.field(
        default_factory=lambda: list(DEFAULT_METADATA_COLUMNS)
    )
    static_fields: dict[str, str] = msgspec.field(default_factory=dict)
    only_valid: bool = False
    format: OutputFormat = "table"
    custom_template: str = ""
    csv_delimiter: str = ","
    include_header: bool = True


class ExtractConfig(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    enabled: bool = False
    rules: list[ExtractRule] = msgspec.field(default_factory=list)
    output: OutputConfig = msgspec.field(default_factory=OutputConfig)
    caps: ExtractCaps = msgspec.field(default_factory=ExtractCaps)


class ExtractStats(
    msgspec.Struct,
    rename="camel",
    frozen=True,
    kw_only=True,
):
    extracted: int = 0
    valid: int = 0
    invalid: int = 0
    inserted: int = 0
    updated: int = 0
    dropped: int = 0
    bytes_read: int = 0
    table_id: str | None = None
    table_name: str | None = None
    error: str | None = None
    last_flushed_at: int | None = None


def _clamp_int(val: int, lo: int, hi: int) -> int:
    return max(lo, min(int(val), hi))


def check_safe_regex(pattern: str, max_len: int = HARD_MAX_REGEX_LEN) -> str | None:
    """Return an error message if regex is unsafe or invalid, otherwise None."""
    if not pattern:
        return "Regex pattern cannot be empty."
    if len(pattern) > max_len:
        return f"Regex pattern exceeds max length ({max_len})."
    if _REDOS_NESTED_RE.search(pattern):
        return "Regex rejected: nested quantifiers risk ReDoS backtracking."
    try:
        re.compile(pattern)
    except re.error as exc:
        return f"Invalid regex: {exc}"
    return None


def validate_extract_config(config: ExtractConfig) -> list[str]:
    """Return human-readable validation errors for an ExtractConfig."""
    errors: list[str] = []
    caps = config.caps
    max_rules = _clamp_int(caps.max_rules, 1, HARD_MAX_RULES)
    max_regex_len = _clamp_int(caps.max_regex_len, 16, HARD_MAX_REGEX_LEN)

    if len(config.rules) > max_rules:
        errors.append(f"Too many rules ({len(config.rules)} > maxRules {max_rules}).")

    seen_names: set[str] = set()
    for idx, rule in enumerate(config.rules):
        prefix = f"Rule #{idx + 1} ({rule.name or 'unnamed'})"
        if not _NAME_RE.match(rule.name):
            errors.append(
                f"{prefix}: name must start with a letter/_ and use only letters, digits, _, ., -."
            )
        elif rule.name in seen_names:
            errors.append(f"{prefix}: duplicate rule name.")
        seen_names.add(rule.name)

        if rule.source == "regex":
            err = check_safe_regex(rule.path, max_regex_len)
            if err:
                errors.append(f"{prefix}: {err}")
        elif rule.source in ("json", "header", "cookie", "timing") and not rule.path.strip():
            errors.append(f"{prefix}: path is required for source '{rule.source}'.")

        if rule.validate_op == "regex":
            err = check_safe_regex(rule.validate_value, max_regex_len)
            if err:
                errors.append(f"{prefix} validator: {err}")
        elif rule.validate_op in ("min", "max"):
            try:
                float(rule.validate_value)
            except ValueError:
                errors.append(
                    f"{prefix} validator: '{rule.validate_value}' must be a valid number."
                )

    if len(config.output.static_fields) > HARD_MAX_STATIC_FIELDS:
        errors.append(f"Too many static fields (max {HARD_MAX_STATIC_FIELDS}).")
    for key in config.output.static_fields:
        if not _NAME_RE.match(key):
            errors.append(f"Static field name '{key}' is invalid.")
    if config.output.csv_delimiter not in (",", ";", "\t", "|"):
        errors.append("CSV delimiter must be one of ',', ';', '\\t', or '|'.")
    if len(config.output.custom_template) > 4096:
        errors.append("Custom template exceeds 4096 characters.")
    if config.output.upsert_by and not _NAME_RE.match(config.output.upsert_by):
        errors.append(f"Invalid upsertBy column name '{config.output.upsert_by}'.")
    return errors


def sanitize_extract_config(config: ExtractConfig) -> ExtractConfig:
    """Clamp all user-configurable caps to hard security ceilings."""
    c = config.caps
    caps = ExtractCaps(
        max_rules=_clamp_int(c.max_rules, 1, HARD_MAX_RULES),
        max_rows_per_run=_clamp_int(c.max_rows_per_run, 1, HARD_MAX_ROWS_PER_RUN),
        max_field_bytes=_clamp_int(c.max_field_bytes, 64, HARD_MAX_FIELD_BYTES),
        max_regex_len=_clamp_int(c.max_regex_len, 16, HARD_MAX_REGEX_LEN),
        max_chunk_bytes=_clamp_int(c.max_chunk_bytes, 16_384, HARD_MAX_CHUNK_BYTES),
        max_preview_rows=_clamp_int(c.max_preview_rows, 10, HARD_MAX_PREVIEW_ROWS),
        flush_batch_size=_clamp_int(c.flush_batch_size, 1, HARD_MAX_FLUSH_BATCH_SIZE),
        sample_mode=c.sample_mode,
        sample_percent=max(0.1, min(float(c.sample_percent), 100.0)),
    )
    meta_cols = [m for m in config.output.metadata_columns if m in ALLOWED_METADATA_COLUMNS]
    delim = config.output.csv_delimiter if config.output.csv_delimiter in (",", ";", "\t", "|") else ","
    output = OutputConfig(
        table_name=config.output.table_name.strip()[:120],
        create_if_missing=config.output.create_if_missing,
        auto_add_columns=config.output.auto_add_columns,
        upsert_by=config.output.upsert_by.strip()[:64],
        dedupe=config.output.dedupe,
        include_metadata=config.output.include_metadata,
        metadata_columns=meta_cols or list(DEFAULT_METADATA_COLUMNS),
        static_fields={
            k: str(v)[:512]
            for k, v in list(config.output.static_fields.items())[:HARD_MAX_STATIC_FIELDS]
            if _NAME_RE.match(k)
        },
        only_valid=config.output.only_valid,
        format=config.output.format,
        custom_template=config.output.custom_template[:4096],
        csv_delimiter=delim,
        include_header=config.output.include_header,
    )
    rules = list(config.rules)[: caps.max_rules]
    return ExtractConfig(
        enabled=bool(config.enabled and rules),
        rules=rules,
        output=output,
        caps=caps,
    )


def shim_extract_payload(config: ExtractConfig | None) -> dict[str, Any] | None:
    """Build the pure-JSON rule payload embedded safely inside `__harsha_http.js`."""
    if not config or not config.enabled or not config.rules:
        return None
    clean = sanitize_extract_config(config)
    return {
        "maxRows": clean.caps.max_rows_per_run,
        "maxFieldBytes": clean.caps.max_field_bytes,
        "sampleMode": clean.caps.sample_mode,
        "samplePercent": clean.caps.sample_percent,
        "rules": [
            {
                "name": r.name,
                "source": r.source,
                "path": r.path,
                "matchLabel": r.match_label,
                "matchMethod": r.match_method.upper(),
                "matchStatus": r.match_status,
                "maxRegexLen": clean.caps.max_regex_len,
            }
            for r in clean.rules
        ],
    }


def _mask_value(val: str) -> str:
    if len(val) <= 6:
        return "***"
    return f"{val[:3]}…{val[-3:]}"


def _redact_text(text: str, secrets: tuple[str, ...]) -> str:
    out = text
    for secret in secrets:
        if secret and len(secret) >= 3 and secret in out:
            out = out.replace(secret, "[REDACTED]")
    return out


def _apply_transform(raw: Any, transform: TransformOp, max_bytes: int, secrets: tuple[str, ...]) -> Any:
    if raw is None:
        return None
    if transform == "number":
        try:
            num = float(str(raw).strip())
            return int(num) if num.is_integer() else num
        except (TypeError, ValueError):
            return raw
    if transform == "boolean":
        s = str(raw).strip().lower()
        if s in ("true", "1", "yes"):
            return True
        if s in ("false", "0", "no", ""):
            return False
        return bool(raw)
    text = raw if isinstance(raw, str) else json.dumps(raw, separators=(",", ":"))
    text = _redact_text(text, secrets)
    if len(text.encode("utf-8", errors="ignore")) > max_bytes:
        text = text[:max_bytes]
    if transform == "trim":
        return text.strip()
    if transform == "lower":
        return text.lower()
    if transform == "upper":
        return text.upper()
    if transform == "mask":
        return _mask_value(text)
    return text


def _validate_value(val: Any, rule: ExtractRule, max_regex_len: int) -> str | None:
    """Return error message if validation fails, else None."""
    empty = val is None or (isinstance(val, str) and val.strip() == "")
    if rule.required and empty:
        return f"{rule.name}: required"
    op = rule.validate_op
    if op == "none":
        return None
    if op == "required":
        return f"{rule.name}: required" if empty else None
    if empty:
        return f"{rule.name}: missing for {op}"
    sval = str(val)
    target = rule.validate_value
    if op == "equals":
        return None if sval == target else f"{rule.name}: expected '{target}'"
    if op == "contains":
        return None if target in sval else f"{rule.name}: missing '{target}'"
    if op == "regex":
        err = check_safe_regex(target, max_regex_len)
        if err:
            return f"{rule.name}: {err}"
        return None if re.search(target, sval) else f"{rule.name}: failed regex"
    if op == "min":
        try:
            return None if float(sval) >= float(target) else f"{rule.name}: < {target}"
        except ValueError:
            return f"{rule.name}: not a number"
    if op == "max":
        try:
            return None if float(sval) <= float(target) else f"{rule.name}: > {target}"
        except ValueError:
            return f"{rule.name}: not a number"
    if op == "in_set":
        allowed = {p.strip() for p in target.split(",") if p.strip()}
        return None if sval in allowed else f"{rule.name}: not in allowed set"
    if op == "type":
        t = target.strip().lower()
        if t == "number":
            try:
                float(sval)
                return None
            except ValueError:
                return f"{rule.name}: expected number"
        if t == "boolean":
            return None if sval.lower() in ("true", "false", "1", "0") else f"{rule.name}: expected boolean"
        if t == "uuid":
            return None if _UUID_RE.match(sval) else f"{rule.name}: expected uuid"
        if t == "url":
            parts = urlsplit(sval)
            return None if parts.scheme in ("http", "https") and parts.netloc else f"{rule.name}: expected url"
        if t == "email":
            return None if "@" in sval and "." in sval.split("@")[-1] else f"{rule.name}: expected email"
        return None
    return None


def parse_extract_chunk(
    raw_bytes: bytes,
    *,
    prior_offset: int,
    final: bool = False,
) -> tuple[str, list[list[Any]], int]:
    """Parse only complete `\\n`-terminated lines from a byte chunk.

    Returns `(clean_log_text, raw_extract_tuples, new_offset)`.
    When `final=False`, any trailing incomplete line is NOT consumed so the next
    poll starts right at its first byte (zero lost or torn records).
    """
    if not raw_bytes:
        return "", [], prior_offset

    if final:
        complete = raw_bytes
        consumed = len(raw_bytes)
    else:
        last_nl = raw_bytes.rfind(b"\n")
        if last_nl < 0:
            return "", [], prior_offset
        complete = raw_bytes[: last_nl + 1]
        consumed = last_nl + 1

    text = complete.decode("utf-8", errors="replace")
    clean_lines: list[str] = []
    tuples: list[list[Any]] = []
    for line in text.splitlines():
        if line.startswith(EXTRACT_PREFIX):
            payload = line[len(EXTRACT_PREFIX) :].strip()
            try:
                parsed = json.loads(payload)
                if isinstance(parsed, list) and len(parsed) >= 8:
                    tuples.append(parsed)
            except (ValueError, TypeError):
                continue
        else:
            clean_lines.append(line)

    return "\n".join(clean_lines), tuples, prior_offset + consumed


def process_extract_tuples(
    tuples: list[list[Any]],
    *,
    run_id: str,
    config: ExtractConfig,
    secrets: tuple[str, ...] = (),
    already_extracted: int = 0,
) -> tuple[list[dict[str, Any]], int, int, int]:
    """Transform, redact, validate, and cap raw `~EX:` tuples into output records.

    Returns `(records, valid_count, invalid_count, dropped_count)`.
    """
    clean_cfg = sanitize_extract_config(config)
    rules = clean_cfg.rules
    out_cfg = clean_cfg.output
    caps = clean_cfg.caps
    remaining = max(0, caps.max_rows_per_run - already_extracted)

    records: list[dict[str, Any]] = []
    valid_count = 0
    invalid_count = 0
    dropped = 0
    meta_cols = set(out_cfg.metadata_columns) if out_cfg.include_metadata else set()

    for tup in tuples:
        if len(records) >= remaining:
            dropped += 1
            continue
        seq = int(tup[0] or 0)
        vu = int(tup[1] or 0)
        iteration = int(tup[2] or 0)
        at = int(tup[3] or 0)
        label = _redact_text(str(tup[4] or ""), secrets)[:200]
        status = int(tup[5] or 0)
        method = str(tup[6] or "GET")[:16]
        values = tup[7] if isinstance(tup[7], list) else []

        row: dict[str, Any] = {}
        if out_cfg.dedupe:
            row["_extract_key"] = f"{run_id}:{vu}:{iteration}:{seq}"
        if "seq" in meta_cols:
            row["seq"] = seq
        if "vu" in meta_cols:
            row["vu"] = vu
        if "iteration" in meta_cols:
            row["iteration"] = iteration
        if "at" in meta_cols:
            row["at"] = at
        if "label" in meta_cols:
            row["label"] = label
        if "status" in meta_cols:
            row["status"] = status
        if "method" in meta_cols:
            row["method"] = method

        for key, val in out_cfg.static_fields.items():
            row[key] = _redact_text(val, secrets)

        row_errors: list[str] = []
        for idx, rule in enumerate(rules):
            raw_val = values[idx] if idx < len(values) else None
            # Auto-mask sensitive field names if user didn't pick another transform.
            transform = rule.transform
            if transform == "none" and _SENSITIVE_NAME_RE.search(rule.name) and rule.source in ("header", "cookie"):
                transform = "mask"
            transformed = _apply_transform(raw_val, transform, caps.max_field_bytes, secrets)
            # Server-side regex fallback if source == "regex" and k6 returned raw text.
            if (
                rule.source == "regex"
                and isinstance(transformed, str)
                and rule.path
                and check_safe_regex(rule.path, caps.max_regex_len) is None
            ):
                m = re.search(rule.path, transformed)
                transformed = (m.group(1) if m and m.lastindex else m.group(0)) if m else None
            err = _validate_value(transformed, rule, caps.max_regex_len)
            if err:
                row_errors.append(err)
            row[rule.name] = transformed

        is_valid = len(row_errors) == 0
        if "valid" in meta_cols:
            row["valid"] = is_valid
        if "errors" in meta_cols:
            row["errors"] = "; ".join(row_errors)

        if is_valid:
            valid_count += 1
        else:
            invalid_count += 1

        records.append(row)

    return records, valid_count, invalid_count, dropped


def _ordered_columns(rows: list[dict[str, Any]], output: OutputConfig) -> list[str]:
    seen: list[str] = []
    for r in rows:
        for k in r:
            if k == "_extract_key":
                continue
            if k not in seen:
                seen.append(k)
    return seen


def format_extracted_rows(
    rows: list[dict[str, Any]],
    output: OutputConfig,
    fmt: OutputFormat | None = None,
) -> tuple[str, str, str]:
    """Render extracted rows in the requested customizable format.

    Returns `(content, mime_type, file_extension)`.
    """
    target_fmt = fmt or output.format
    filtered = [r for r in rows if r.get("valid", True)] if output.only_valid else rows

    if target_fmt == "ndjson":
        lines = [json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in filtered]
        return "\n".join(lines), "application/x-ndjson", "ndjson"

    if target_fmt == "csv":
        cols = _ordered_columns(filtered, output)
        buf = io.StringIO()
        writer = csv.writer(buf, delimiter=output.csv_delimiter)
        if output.include_header and cols:
            writer.writerow(cols)
        for r in filtered:
            writer.writerow(["" if r.get(c) is None else str(r.get(c)) for c in cols])
        return buf.getvalue(), "text/csv", "csv"

    if target_fmt == "custom_template" and output.custom_template:
        tpl = output.custom_template
        out_lines = []
        for r in filtered:
            def _sub(match: re.Match[str], row: dict[str, Any] = r) -> str:
                val = row.get(match.group(1))
                return "" if val is None else str(val)
            out_lines.append(_SAFE_TEMPLATE_TOKEN_RE.sub(_sub, tpl))
        return "\n".join(out_lines), "text/plain", "txt"

    return json.dumps(filtered, ensure_ascii=False, indent=2), "application/json", "json"
