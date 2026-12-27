"""Self-contained JSON Schema generation for MCP tool argument structs.

`msgspec.json.schema()` emits nested structs under a top-level `$defs` table with
`$ref: "#/$defs/..."` pointers. Dropping `$defs` produces dangling refs that break
strict MCP clients (including Cursor). This module recursively inlines every
non-recursive `$ref` and guarantees a root `type: "object"` schema with
`additionalProperties: false`.
"""

from __future__ import annotations

import functools
from typing import Any, cast

import msgspec

_DEFS_PREFIX = "#/$defs/"


def _inline_node(
    node: Any,
    defs: dict[str, dict[str, Any]],
    active: frozenset[str],
    kept_defs: dict[str, dict[str, Any]],
) -> Any:
    if isinstance(node, list):
        return [_inline_node(item, defs, active, kept_defs) for item in node]
    if not isinstance(node, dict):
        return node

    mapping = cast(dict[str, Any], node)
    ref = mapping.get("$ref")
    if isinstance(ref, str) and ref.startswith(_DEFS_PREFIX):
        name = ref[len(_DEFS_PREFIX) :]
        target = defs.get(name)
        if target is not None:
            if name in active:
                # Preserve truly recursive types under `$defs`.
                if name not in kept_defs:
                    kept_defs[name] = {}
                    kept_defs[name] = _inline_node(
                        target, defs, active | {name}, kept_defs
                    )
                result: dict[str, Any] = {"$ref": ref}
                for key, val in mapping.items():
                    if key != "$ref":
                        result[key] = _inline_node(val, defs, active, kept_defs)
                return result
            inlined = _inline_node(target, defs, active | {name}, kept_defs)
            if isinstance(inlined, dict):
                merged = dict(inlined)
                for key, val in mapping.items():
                    if key != "$ref":
                        merged[key] = _inline_node(val, defs, active, kept_defs)
                return merged
            return inlined

    return {
        key: _inline_node(val, defs, active, kept_defs)
        for key, val in mapping.items()
        if key != "$defs"
    }


@functools.cache
def struct_input_schema(arguments: type[msgspec.Struct]) -> dict[str, Any]:
    """Generate a valid, self-contained JSON Schema object for an argument struct."""
    raw = msgspec.json.schema(arguments)
    ref = str(raw.get("$ref", ""))
    root_name = ref[len(_DEFS_PREFIX) :] if ref.startswith(_DEFS_PREFIX) else ""
    defs = cast(dict[str, dict[str, Any]], raw.get("$defs", {}))
    root = dict(defs.get(root_name, raw))

    kept_defs: dict[str, dict[str, Any]] = {}
    active = frozenset({root_name}) if root_name else frozenset()
    schema = cast(dict[str, Any], _inline_node(root, defs, active, kept_defs))
    schema.pop("title", None)
    if kept_defs:
        schema["$defs"] = kept_defs
    schema.setdefault("type", "object")
    if schema.get("type") == "object":
        schema.setdefault("properties", {})
        schema.setdefault("additionalProperties", False)
    return schema
