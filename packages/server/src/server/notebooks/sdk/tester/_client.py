"""HTTP transport, zero-secret auth resolution, and structured errors for the Tester SDK."""

from __future__ import annotations

import os
import time
from typing import Any
from urllib.parse import urlsplit

import httpx

_override_api_url: str | None = None
_override_token: str | None = None
_override_transport: httpx.BaseTransport | None = None


class TesterAPIError(RuntimeError):
    """Structured error raised when a Harsha API or tool call fails."""

    def __init__(
        self,
        status_code: int,
        path: str,
        detail: str,
        *,
        code: str = "api.error",
        body: Any = None,
    ) -> None:
        super().__init__(f"Harsha API {status_code} ({path}): {detail}")
        self.status_code = status_code
        self.path = path
        self.detail = detail
        self.code = code
        self.body = body


def configure(
    *,
    api_url: str | None = None,
    token: str | None = None,
    transport: httpx.BaseTransport | None = None,
) -> None:
    """Override SDK API URL, token, or httpx transport (useful for scripts & tests)."""
    global _override_api_url, _override_token, _override_transport
    if api_url is not None:
        _override_api_url = api_url.rstrip("/") if api_url else None
    if token is not None:
        _override_token = token.strip() if token else None
    if transport is not None:
        _override_transport = transport


def reset_config() -> None:
    """Clear any programmatic overrides set via `configure()`."""
    global _override_api_url, _override_token, _override_transport
    _override_api_url = None
    _override_token = None
    _override_transport = None


def _marimo_cli_arg(name: str) -> str:
    """Read per-session config injected via Marimo `cli_args` for in-process kernels."""
    try:
        import marimo as mo

        val = mo.cli_args().get(name)
        if isinstance(val, str):
            return val.strip()
        if isinstance(val, list) and val and isinstance(val[0], str):
            return val[0].strip()
    except Exception:
        pass
    return ""


def _env_api_url() -> str:
    explicit = (
        os.environ.get("TESTER_API_URL") or os.environ.get("HARSHA_API_URL") or ""
    ).strip()
    if explicit:
        return explicit.rstrip("/")
    raw_host = (
        os.environ.get("TESTER_HOST") or os.environ.get("HARSHA_HOST") or ""
    ).strip()
    if raw_host in ("", "0.0.0.0", "::", "127.0.0.1", "localhost"):
        host_part = "127.0.0.1"
    elif raw_host == "::1":
        host_part = "[::1]"
    elif ":" in raw_host and not raw_host.startswith("["):
        host_part = f"[{raw_host}]"
    else:
        host_part = raw_host
    port = (
        os.environ.get("TESTER_PORT") or os.environ.get("HARSHA_PORT") or "8787"
    ).strip()
    return f"http://{host_part}:{port}"


def base_url() -> str:
    if _override_api_url is not None:
        return _override_api_url
    url = (_marimo_cli_arg("__tester_api_url__") or _env_api_url()).rstrip("/")
    return url


def auth_headers() -> dict[str, str]:
    token = (
        _override_token
        if _override_token is not None
        else (
            _marimo_cli_arg("__tester_token__")
            or os.environ.get("TESTER_TOKEN", "").strip()
        )
    )
    headers = {"accept": "application/json"}
    if token:
        headers["authorization"] = f"Bearer {token}"
    return headers


def _is_loopback_url(url: str) -> bool:
    host = (urlsplit(url).hostname or "").lower()
    return host in ("127.0.0.1", "localhost", "::1")


def request(
    method: str,
    path: str,
    *,
    json: Any = None,
    params: dict[str, Any] | None = None,
    timeout: float = 60.0,
    expect_json: bool = True,
) -> Any:
    """Execute an authenticated HTTP request against the Harsha API."""
    base = base_url()
    url = f"{base}{path}"
    trust_env = not _is_loopback_url(base)
    last_exc: httpx.ConnectError | None = None
    client_kwargs: dict[str, Any] = {"timeout": timeout, "trust_env": trust_env}
    if _override_transport is not None:
        client_kwargs["transport"] = _override_transport

    with httpx.Client(**client_kwargs) as client:
        for attempt in range(4):
            try:
                resp = client.request(
                    method, url, json=json, params=params, headers=auth_headers()
                )
                break
            except httpx.ConnectError as exc:
                last_exc = exc
                if attempt < 3:
                    time.sleep(0.3 * (attempt + 1))
        else:
            raise RuntimeError(
                f"Cannot connect to Harsha API at {url}: {last_exc}"
            ) from last_exc

    if resp.status_code >= 400:
        detail = resp.text
        code = "api.error"
        parsed_body: Any = None
        try:
            payload = resp.json()
            parsed_body = payload
            if isinstance(payload, dict) and isinstance(payload.get("error"), dict):
                err = payload["error"]
                code = str(err.get("code", code))
                detail = f"{code}: {err.get('message', detail)}"
        except Exception:
            pass
        raise TesterAPIError(
            resp.status_code, path, detail, code=code, body=parsed_body
        )

    if resp.status_code == 204 or not resp.content:
        return None
    if not expect_json:
        return resp.text
    return resp.json()


def call_tool(tool_name: str, /, **arguments: Any) -> Any:
    """Invoke a Harsha platform MCP tool under caller RBAC."""
    return request(
        "POST",
        f"/api/notebooks/sdk/tools/{tool_name}",
        json={"arguments": arguments},
    )
