"""Reading stored OpenAPI / Swagger sources on the server, the way the web client does."""

import json
from typing import Any, cast

import yaml

from server.api_studio.schemas import OperationScripts

HTTP_METHODS = ("get", "put", "post", "delete", "options", "head", "patch", "trace")
MAX_ALIASES = 100
MAX_DEPTH = 64

_yaml = cast(Any, yaml)


def operation_key(method: str, path: str) -> str:
    return f"{method.lower()} {path}"


def plain(value: object, depth: int = 0) -> Any:
    """JSON-safe copy: string keys, ISO dates, bounded depth."""
    if depth > MAX_DEPTH:
        return None
    if isinstance(value, dict):
        items = cast(dict[object, object], value).items()
        return {str(key): plain(item, depth + 1) for key, item in items}
    if isinstance(value, list):
        return [plain(item, depth + 1) for item in cast(list[object], value)]
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return str(value)


def parse_source(source: str) -> dict[str, Any]:
    """Parse JSON or YAML. Raises `ValueError` with a readable message."""
    text = source.strip()
    if not text:
        raise ValueError("The document is empty.")
    try:
        if text.startswith("{"):
            parsed: object = json.loads(text)
        else:
            events = _yaml.parse(text, Loader=_yaml.SafeLoader)
            aliases = sum(1 for event in events if isinstance(event, _yaml.AliasEvent))
            if aliases > MAX_ALIASES:
                raise ValueError(
                    f"The document uses more than {MAX_ALIASES} YAML aliases."
                )
            parsed = _yaml.load(text, Loader=_yaml.SafeLoader)
    except ValueError as exc:
        raise ValueError(
            f"The document is not valid JSON or YAML. {exc}".strip()
        ) from exc
    except _yaml.YAMLError as exc:
        first = str(exc).split("\n")[0]
        raise ValueError(f"The document is not valid JSON or YAML. {first}") from exc
    cleaned = plain(parsed)
    if not isinstance(cleaned, dict):
        raise ValueError("The document must be a JSON or YAML object.")
    return cast(dict[str, Any], cleaned)


def spec_version(doc: dict[str, Any]) -> str | None:
    if isinstance(doc.get("openapi"), str):
        return f"OpenAPI {doc['openapi']}"
    if isinstance(doc.get("swagger"), str):
        return f"Swagger {doc['swagger']}"
    return None


def document_title(doc: dict[str, Any], fallback: str) -> str:
    info = doc.get("info")
    title = cast(dict[str, Any], info).get("title") if isinstance(info, dict) else None
    text = title.strip() if isinstance(title, str) else ""
    return (text or fallback)[:120]


def _paths(doc: dict[str, Any]) -> dict[str, Any]:
    paths = doc.get("paths")
    return cast(dict[str, Any], paths) if isinstance(paths, dict) else {}


def operations(doc: dict[str, Any]) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    for path, item in _paths(doc).items():
        if not isinstance(item, dict):
            continue
        for method in HTTP_METHODS:
            operation = cast(dict[str, Any], item).get(method)
            if not isinstance(operation, dict):
                continue
            details = cast(dict[str, Any], operation)
            tags = details.get("tags")
            found.append(
                {
                    "key": operation_key(method, path),
                    "method": method.upper(),
                    "path": path,
                    "summary": details.get("summary")
                    if isinstance(details.get("summary"), str)
                    else "",
                    "operationId": details.get("operationId")
                    if isinstance(details.get("operationId"), str)
                    else None,
                    "tags": [
                        tag for tag in cast(list[Any], tags) if isinstance(tag, str)
                    ]
                    if isinstance(tags, list)
                    else [],
                }
            )
    return found


def find_operation(
    doc: dict[str, Any], key: str
) -> tuple[str, str, dict[str, Any], dict[str, Any]] | None:
    """(method, path, operation, path item) for an operation key like `get /orders`."""
    method, _, path = key.partition(" ")
    item = _paths(doc).get(path)
    if not isinstance(item, dict):
        return None
    path_item = cast(dict[str, Any], item)
    operation = path_item.get(method.lower())
    if not isinstance(operation, dict):
        return None
    return method.upper(), path, cast(dict[str, Any], operation), path_item


def servers(doc: dict[str, Any]) -> list[str]:
    raw = doc.get("servers")
    if isinstance(raw, list):
        entries = [
            cast(dict[str, Any], e) for e in cast(list[Any], raw) if isinstance(e, dict)
        ]
        return [entry["url"] for entry in entries if isinstance(entry.get("url"), str)]
    host = doc.get("host")
    if isinstance(host, str):
        schemes = doc.get("schemes")
        scheme = (
            cast(list[Any], schemes)[0]
            if isinstance(schemes, list) and schemes and isinstance(schemes[0], str)
            else "https"
        )
        base = doc.get("basePath") if isinstance(doc.get("basePath"), str) else ""
        return [f"{scheme}://{host}{base}"]
    return []


def _resolve(doc: dict[str, Any], ref: str) -> object:
    """The value at a local JSON pointer like `#/components/schemas/Order`, or None."""
    found: object = None
    mapping: dict[str, Any] | None = doc
    for part in ref[2:].split("/"):
        if mapping is None:
            return None
        value: object = mapping.get(part.replace("~1", "/").replace("~0", "~"))
        found = value
        mapping = cast(dict[str, Any], value) if isinstance(value, dict) else None
    return found


def referenced_components(
    doc: dict[str, Any], node: object, limit: int = 50
) -> dict[str, Any]:
    """Local `$ref` targets reachable from `node`, keyed by their JSON pointer."""
    found: dict[str, Any] = {}
    pending: list[object] = [node]
    while pending and len(found) < limit:
        current = pending.pop()
        if isinstance(current, dict):
            mapping = cast(dict[str, Any], current)
            ref = mapping.get("$ref")
            if isinstance(ref, str) and ref.startswith("#/") and ref not in found:
                target = _resolve(doc, ref)
                if target is not None:
                    found[ref] = target
                    pending.append(target)
            pending.extend(mapping.values())
        elif isinstance(current, list):
            pending.extend(cast(list[object], current))
    return found


def extract_scripts(doc: dict[str, Any]) -> dict[str, OperationScripts]:
    """Scalar's `x-pre-request` / `x-post-response` operation scripts."""
    scripts: dict[str, OperationScripts] = {}
    for ref in operations(doc):
        located = find_operation(doc, ref["key"])
        if located is None:
            continue
        operation = located[2]
        pre = operation.get("x-pre-request")
        post = operation.get("x-post-response")
        pre_text = pre if isinstance(pre, str) else ""
        post_text = post if isinstance(post, str) else ""
        if pre_text or post_text:
            scripts[ref["key"]] = OperationScripts(
                pre_request=pre_text, post_response=post_text
            )
    return scripts
