"""In-tree tool packages: `tools/<package>/tool.json` manifests, read on demand."""

from __future__ import annotations

import functools
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import msgspec

from server.custom_tools.models import PackageSummary, ToolManifest
from server.custom_tools.validation import decode_manifest
from server.errors import TesterError
from server.paths import get_tools_dir
from server.sandbox.runner import list_actions

logger = logging.getLogger(__name__)

MANIFEST_FILE = "tool.json"


@dataclass(frozen=True)
class LoadedPackage:
    manifest: ToolManifest
    path: Path


def load_manifest(path: Path) -> ToolManifest:
    """Read and validate one manifest file. Raises `custom_tools.invalid_manifest`."""
    try:
        raw = path.read_bytes()
    except OSError as exc:
        raise TesterError(
            "custom_tools.invalid_manifest", f"Cannot read {path}: {exc}", 400
        ) from exc
    return decode_manifest(raw)


def discover(root: Path | None = None) -> dict[str, LoadedPackage]:
    """Valid packages under `root`, by package id. Invalid ones are logged and skipped."""
    base = root or get_tools_dir()
    found: dict[str, LoadedPackage] = {}
    if not base.is_dir():
        return found
    for path in sorted(base.glob(f"*/{MANIFEST_FILE}")):
        try:
            manifest = load_manifest(path)
        except TesterError as exc:
            logger.warning("Skipping tool package %s: %s", path, exc.message)
            continue
        if manifest.id in found:
            logger.warning(
                "Skipping %s: package id '%s' is already used", path, manifest.id
            )
            continue
        found[manifest.id] = LoadedPackage(manifest, path)
    return found


def summarize(manifest: ToolManifest, source: str) -> PackageSummary:
    script = manifest.backend_script
    return PackageSummary(
        id=manifest.id,
        version=manifest.version,
        name=manifest.name,
        description=manifest.description,
        icon=manifest.icon,
        source=source,
        scopes=sorted(set(script.scopes)) if script else [],
        actions=list_actions(script.code) if script else [],
        mcp_actions=[a.name for a in script.actions if a.mcp] if script else [],
        variables=manifest.variables,
    )


@functools.cache
def manifest_schema() -> dict[str, Any]:
    """JSON Schema of `tool.json`, generated from `ToolManifest`."""
    schema = msgspec.json.schema(ToolManifest)
    schema["$id"] = "https://tester.dev/schemas/tool-manifest.v1.json"
    return schema
