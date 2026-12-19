import ssl
from unittest.mock import AsyncMock, patch

import asyncpg
import pytest

from server.connections.postgres import connect_postgres


@pytest.mark.anyio
async def test_connect_postgres_ssl_require_verifies_cert_and_hostname() -> None:
    captured_ssl = None

    async def mock_connect(**kwargs):
        nonlocal captured_ssl
        captured_ssl = kwargs.get("ssl")
        return AsyncMock(spec=asyncpg.Connection)

    with patch("asyncpg.connect", side_effect=mock_connect):
        conn = await connect_postgres(
            host="127.0.0.1",
            port=5432,
            user="postgres",
            password="secret",
            database="testdb",
            timeout_sec=5.0,
            ssl_mode="require",
        )
        assert conn is not None
        assert isinstance(captured_ssl, ssl.SSLContext)
        assert captured_ssl.check_hostname is True
        assert captured_ssl.verify_mode == ssl.CERT_REQUIRED


@pytest.mark.anyio
async def test_connect_postgres_ssl_verify_ca_disables_hostname_only() -> None:
    captured_ssl = None

    async def mock_connect(**kwargs):
        nonlocal captured_ssl
        captured_ssl = kwargs.get("ssl")
        return AsyncMock(spec=asyncpg.Connection)

    with patch("asyncpg.connect", side_effect=mock_connect):
        conn = await connect_postgres(
            host="127.0.0.1",
            port=5432,
            user="postgres",
            password="secret",
            database="testdb",
            timeout_sec=5.0,
            ssl_mode="verify-ca",
        )
        assert conn is not None
        assert isinstance(captured_ssl, ssl.SSLContext)
        assert captured_ssl.check_hostname is False
        assert captured_ssl.verify_mode == ssl.CERT_REQUIRED


@pytest.mark.anyio
async def test_connect_postgres_ssl_prefer_uses_ssl_first() -> None:
    captured_ssl_calls = []

    async def mock_connect(**kwargs):
        captured_ssl_calls.append(kwargs.get("ssl"))
        return AsyncMock(spec=asyncpg.Connection)

    with patch("asyncpg.connect", side_effect=mock_connect):
        conn = await connect_postgres(
            host="127.0.0.1",
            port=5432,
            user="postgres",
            password="secret",
            database="testdb",
            timeout_sec=5.0,
            ssl_mode="prefer",
        )
        assert conn is not None
        assert len(captured_ssl_calls) == 1
        first_ssl = captured_ssl_calls[0]
        assert isinstance(first_ssl, ssl.SSLContext)
        assert first_ssl.check_hostname is False
        assert first_ssl.verify_mode == ssl.CERT_NONE


@pytest.mark.anyio
async def test_connect_postgres_ssl_prefer_falls_back_when_ssl_unsupported() -> None:
    captured_ssl_calls = []

    async def mock_connect(**kwargs):
        ssl_arg = kwargs.get("ssl")
        captured_ssl_calls.append(ssl_arg)
        if ssl_arg:
            raise OSError("server does not support SSL")
        return AsyncMock(spec=asyncpg.Connection)

    with patch("asyncpg.connect", side_effect=mock_connect):
        conn = await connect_postgres(
            host="127.0.0.1",
            port=5432,
            user="postgres",
            password="secret",
            database="testdb",
            timeout_sec=5.0,
            ssl_mode="prefer",
        )
        assert conn is not None
        assert len(captured_ssl_calls) == 2
        assert isinstance(captured_ssl_calls[0], ssl.SSLContext)
        assert captured_ssl_calls[1] is False


@pytest.mark.anyio
async def test_connect_postgres_ssl_disable_connects_plaintext() -> None:
    captured_ssl = None

    async def mock_connect(**kwargs):
        nonlocal captured_ssl
        captured_ssl = kwargs.get("ssl")
        return AsyncMock(spec=asyncpg.Connection)

    with patch("asyncpg.connect", side_effect=mock_connect):
        conn = await connect_postgres(
            host="127.0.0.1",
            port=5432,
            user="postgres",
            password="secret",
            database="testdb",
            timeout_sec=5.0,
            ssl_mode="disable",
        )
        assert conn is not None
        assert captured_ssl is False
