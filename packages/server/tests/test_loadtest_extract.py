from __future__ import annotations

import base64
import gzip

from server.loadtest import extract as lt_extract
from server.loadtest import k6
from server.loadtest import traces as lt_traces


def test_parse_extract_chunk_holds_partial_trailing_line() -> None:
    part1 = b'hello log\n~EX:[1,1,0,100,"POST /orders",201,"POST",["ord_1"]]\n~EX:[2,1,1,200'
    clean1, tuples1, off1 = lt_extract.parse_extract_chunk(part1, prior_offset=0)
    assert clean1 == "hello log"
    assert len(tuples1) == 1
    assert tuples1[0][7] == ["ord_1"]
    # Partial second line must NOT be consumed.
    assert off1 == len(part1) - len(b"~EX:[2,1,1,200")

    part2 = part1[off1:] + b',"POST /orders",201,"POST",["ord_2"]]\n'
    clean2, tuples2, off2 = lt_extract.parse_extract_chunk(part2, prior_offset=off1)
    assert clean2 == ""
    assert len(tuples2) == 1
    assert tuples2[0][7] == ["ord_2"]
    assert off2 == off1 + len(part2)


def test_validate_rejects_redos_and_bad_names() -> None:
    bad = lt_extract.ExtractConfig(
        enabled=True,
        rules=[
            lt_extract.ExtractRule(name="1bad", source="json", path="$.id"),
            lt_extract.ExtractRule(name="evil", source="regex", path="(a+)+$"),
        ],
    )
    errs = lt_extract.validate_extract_config(bad)
    assert any("name must start" in e for e in errs)
    assert any("ReDoS" in e for e in errs)


def test_process_redacts_masks_validates_and_caps() -> None:
    cfg = lt_extract.ExtractConfig(
        enabled=True,
        rules=[
            lt_extract.ExtractRule(
                name="order_id",
                source="json",
                path="$.id",
                validate_op="regex",
                validate_value=r"^ord_\d+$",
                required=True,
            ),
            lt_extract.ExtractRule(
                name="api_token",
                source="header",
                path="x-api-token",
            ),
        ],
        output=lt_extract.OutputConfig(
            static_fields={"env": "staging"},
            dedupe=True,
            include_metadata=True,
            metadata_columns=["vu", "iteration", "valid", "errors"],
        ),
        caps=lt_extract.ExtractCaps(max_rows_per_run=2),
    )
    tuples = [
        [1, 1, 0, 10, "POST /orders", 201, "POST", ["ord_42", "supersecretvalue"]],
        [2, 1, 1, 20, "POST /orders", 201, "POST", ["bad-id", "abcdef123456"]],
        [3, 1, 2, 30, "POST /orders", 201, "POST", ["ord_99", "abcdef123456"]],
    ]
    rows, valid_c, invalid_c, dropped = lt_extract.process_extract_tuples(
        tuples,
        run_id="run1",
        config=cfg,
        secrets=("supersecretvalue",),
    )
    assert len(rows) == 2
    assert valid_c == 1
    assert invalid_c == 1
    assert dropped == 1
    assert rows[0]["_extract_key"] == "run1:1:0:1"
    assert rows[0]["env"] == "staging"
    assert "supersecretvalue" not in str(rows[0])
    assert rows[0]["valid"] is True
    assert rows[1]["valid"] is False
    # Auto-masked sensitive header name
    assert rows[1]["api_token"] == "abc…456"


def test_format_custom_outputs() -> None:
    rows = [
        {"vu": 1, "order_id": "ord_1", "status": 201, "valid": True},
        {"vu": 2, "order_id": "bad", "status": 500, "valid": False},
    ]
    out_cfg = lt_extract.OutputConfig(
        only_valid=True,
        csv_delimiter=";",
        custom_template="{vu}|{order_id}|{status}",
    )
    csv_text, csv_mime, csv_ext = lt_extract.format_extracted_rows(rows, out_cfg, "csv")
    assert csv_mime == "text/csv" and csv_ext == "csv"
    assert "1;ord_1;201" in csv_text
    assert "bad" not in csv_text

    tpl_text, _, _ = lt_extract.format_extracted_rows(rows, out_cfg, "custom_template")
    assert tpl_text == "1|ord_1|201"


def test_caps_are_clamped_to_hard_ceilings() -> None:
    raw = lt_extract.ExtractConfig(
        enabled=True,
        rules=[lt_extract.ExtractRule(name="id", source="json", path="$.id")],
        caps=lt_extract.ExtractCaps(
            max_rules=999,
            max_rows_per_run=999_999_999,
            max_field_bytes=999_999,
            max_regex_len=9999,
            max_chunk_bytes=999_999_999,
            max_preview_rows=99999,
            flush_batch_size=99999,
            sample_percent=500.0,
        ),
    )
    clean = lt_extract.sanitize_extract_config(raw)
    assert clean.caps.max_rules == lt_extract.HARD_MAX_RULES
    assert clean.caps.max_rows_per_run == lt_extract.HARD_MAX_ROWS_PER_RUN
    assert clean.caps.max_field_bytes == lt_extract.HARD_MAX_FIELD_BYTES
    assert clean.caps.max_regex_len == lt_extract.HARD_MAX_REGEX_LEN
    assert clean.caps.max_chunk_bytes == lt_extract.HARD_MAX_CHUNK_BYTES
    assert clean.caps.max_preview_rows == lt_extract.HARD_MAX_PREVIEW_ROWS
    assert clean.caps.flush_batch_size == lt_extract.HARD_MAX_FLUSH_BATCH_SIZE
    assert clean.caps.sample_percent == 100.0


def test_shim_injection_is_noop_when_off_and_pure_json_when_on() -> None:
    files = {"main.js": 'import http from "k6/http"; export default function(){ http.get("https://x"); }'}
    assert lt_traces.instrument_files(files, trace_mode="off") is files

    cfg = lt_extract.ExtractConfig(
        enabled=True,
        rules=[lt_extract.ExtractRule(name="id", source="json", path="$.data.id")],
    )
    inst = lt_traces.instrument_files(files, trace_mode="off", extract_config=cfg)
    assert "__harsha_http.js" in inst
    assert '"$.data.id"' in inst["__harsha_http.js"]
    assert '"./__harsha_http.js"' in inst["main.js"]
    # Traces strip `~EX:` lines cleanly.
    clean_log, _ = lt_traces.extract_traces_from_log('ok\n~EX:[1,1,0,0,"GET /",200,"GET",["x"]]\ndone')
    assert "~EX:" not in clean_log


def test_k6_parse_log_chunk_gzip_roundtrip() -> None:
    raw = b'~EX:[1,1,0,100,"GET /a",200,"GET",["val"]]\n'
    b64 = base64.b64encode(gzip.compress(raw)).decode("ascii")
    out = f"size={len(raw)}\nenc=gz64\n{b64}\n"
    sz, decoded = k6.parse_log_chunk(out)
    assert sz == len(raw)
    assert decoded == raw
