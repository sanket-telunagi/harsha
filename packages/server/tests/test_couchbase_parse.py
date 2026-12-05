import pytest

from server import errors
from server.connections.couchbase import parse_response


def _bad_response(service: str, status: int, data: bytes) -> errors.TesterError:
    with pytest.raises(errors.TesterError) as caught:
        parse_response(service, status, data)  # type: ignore[arg-type]
    assert caught.value.code == "connection.bad_response"
    return caught.value


def test_non_couchbase_reply_quotes_the_body_and_the_expected_port() -> None:
    error = _bad_response(
        "query",
        400,
        b"<html><head><title>400 Bad Request</title></head>"
        b"<body><h1>400 Bad Request</h1>nginx</body></html>",
    )
    assert '"400 Bad Request 400 Bad Request nginx"' in error.message
    assert "8093, or 18093 with https" in error.message


def test_empty_and_long_replies() -> None:
    assert "The reply was empty." in _bad_response("analytics", 400, b"").message
    long = _bad_response("query", 400, b"x" * 1000).message
    assert "x" * 120 + "…" in long
    assert "x" * 121 not in long


def test_couchbase_errors_still_surface_as_query_failures() -> None:
    with pytest.raises(errors.TesterError) as caught:
        parse_response(
            "query",
            400,
            b'{"status":"fatal","errors":[{"code":3000,"msg":"syntax error"}]}',
        )
    assert caught.value.code == "connection.query_failed"
    assert caught.value.message == "3000: syntax error"
