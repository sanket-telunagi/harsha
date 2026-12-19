"""Checks a tool definition must pass before it is saved, imported, or installed."""

from __future__ import annotations

from typing import Any

import msgspec

from server.auth.service import ALLOWED_ACCESS_TOKEN_SCOPES
from server.custom_tools.models import BackendScriptConfig, ToolManifest
from server.errors import TesterError
from server.sandbox.runner import list_actions, validate_script_ast


def script_problems(script: BackendScriptConfig | None) -> dict[str, str]:
    """Field path -> problem, for a backend script config. Empty when valid."""
    if script is None:
        return {}
    problems: dict[str, str] = {}
    unknown = sorted(set(script.scopes) - ALLOWED_ACCESS_TOKEN_SCOPES)
    if unknown:
        problems["backendScript.scopes"] = f"Unknown scopes: {', '.join(unknown)}."

    try:
        validate_script_ast(script.code)
    except TesterError as exc:
        problems["backendScript.code"] = exc.message
    except SyntaxError as exc:
        problems["backendScript.code"] = f"Syntax error at line {exc.lineno}: {exc.msg}"

    defined = set(list_actions(script.code))
    seen: set[str] = set()
    for index, spec in enumerate(script.actions):
        path = f"backendScript.actions[{index}]"
        if spec.name in seen:
            problems[f"{path}.name"] = f"Action '{spec.name}' is described twice."
        seen.add(spec.name)
        callable_name = spec.name in defined or (
            spec.name == "run" and "main" in defined
        )
        if not callable_name:
            problems[f"{path}.name"] = (
                f"The script does not define 'async def {spec.name}(ctx)'."
            )
        if spec.input_schema and spec.input_schema.get("type") != "object":
            problems[f"{path}.inputSchema"] = 'Input schema must have "type": "object".'
        if spec.mcp and not spec.description.strip():
            problems[f"{path}.description"] = (
                "Actions exposed to MCP need a description."
            )
    return problems


def validate_script(script: BackendScriptConfig | None) -> None:
    problems = script_problems(script)
    if problems:
        only_scopes = set(problems) == {"backendScript.scopes"}
        raise TesterError(
            "custom_tools.invalid_scope"
            if only_scopes
            else "custom_tools.invalid_script",
            "; ".join(problems.values()),
            400,
            fields=problems,
        )


def decode_manifest(raw: bytes | str | dict[str, Any]) -> ToolManifest:
    """Parse and fully validate a manifest. Raises `custom_tools.invalid_manifest`."""
    try:
        if isinstance(raw, dict):
            manifest = msgspec.convert(raw, ToolManifest)
        else:
            manifest = msgspec.json.decode(raw, type=ToolManifest)
    except (msgspec.ValidationError, msgspec.DecodeError) as exc:
        raise TesterError(
            "custom_tools.invalid_manifest", f"Invalid tool manifest: {exc}", 400
        ) from exc
    problems = script_problems(manifest.backend_script)
    if problems:
        raise TesterError(
            "custom_tools.invalid_manifest",
            "; ".join(problems.values()),
            400,
            fields=problems,
        )
    return manifest
