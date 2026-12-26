"""Headless Marimo notebook runner for zero-iframe native React rendering.

Executes a managed `.py` notebook inside a short-lived isolated subprocess with
`TESTER_API_URL` and ephemeral `TESTER_TOKEN`, intercepts `mo.ui.*` elements so
submitted parameter values flow through `app.run()`, and emits structured JSON
controls + output blocks (stats, tables, callouts, markdown, tabs, JSON).
"""

from __future__ import annotations

import contextlib
import html as html_lib
import importlib.util
import io
import json
import re
import sys
import traceback
from pathlib import Path
from typing import Any

_MARIMO_STAT_RE = re.compile(r"<marimo-stat\b([^>]*)>", re.IGNORECASE)
_MARIMO_CALLOUT_RE = re.compile(r"<marimo-callout-output\b([^>]*)>", re.IGNORECASE)
_MARIMO_TABLE_RE = re.compile(r"<marimo-table\b([^>]*)>", re.IGNORECASE)
_MARIMO_UI_RE = re.compile(
    r"<marimo-ui-element\b.*?</marimo-ui-element>", re.IGNORECASE | re.DOTALL
)
_ATTR_RE = re.compile(r'([a-zA-Z0-9_-]+)=([\'"])(.*?)\2', re.DOTALL)
_TAG_RE = re.compile(r"<[^>]+>")


def _strip_html(raw: str) -> str:
    text = _TAG_RE.sub("", html_lib.unescape(raw))
    return " ".join(text.split()).strip()


def _parse_attrs(attr_str: str) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for match in _ATTR_RE.finditer(attr_str):
        key = match.group(1)
        if key.startswith("data-"):
            key = key[5:]
        val = html_lib.unescape(match.group(3))
        with contextlib.suppress(Exception):
            val = json.loads(val)
        out[key] = val
    return out


def _json_safe(value: Any, depth: int = 0) -> Any:
    if depth > 6:
        return str(value)
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, dict):
        return {str(k): _json_safe(v, depth + 1) for k, v in list(value.items())[:200]}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v, depth + 1) for v in list(value)[:500]]
    if hasattr(value, "to_dicts"):
        try:
            return _json_safe(value.to_dicts(), depth + 1)
        except Exception:
            pass
    if hasattr(value, "to_dict"):
        try:
            return _json_safe(value.to_dict(orient="records"), depth + 1)
        except Exception:
            pass
    return str(value)


def _describe_ui_element(el: Any, key_hint: str | None = None) -> dict[str, Any] | None:
    args = getattr(el, "_args", None)
    if args is None:
        return None
    comp = str(getattr(args, "component_name", "") or "")
    label = _strip_html(str(getattr(args, "label", "") or ""))
    el_args = dict(getattr(args, "args", {}) or {})
    object_id = str(getattr(el, "_id", "") or "")
    key = key_hint or label or object_id

    if comp == "marimo-slider":
        return {
            "id": object_id,
            "key": key,
            "kind": "slider",
            "label": label or key,
            "value": _json_safe(getattr(el, "value", args.initial_value)),
            "min": el_args.get("start", 0),
            "max": el_args.get("stop", 100),
            "step": el_args.get("step") or 1,
        }
    if comp == "marimo-number":
        return {
            "id": object_id,
            "key": key,
            "kind": "number",
            "label": label or key,
            "value": _json_safe(getattr(el, "value", args.initial_value)),
            "min": el_args.get("start"),
            "max": el_args.get("stop"),
            "step": el_args.get("step"),
        }
    if comp in ("marimo-text", "marimo-text-area"):
        return {
            "id": object_id,
            "key": key,
            "kind": "textarea" if comp == "marimo-text-area" else "text",
            "label": label or key,
            "value": str(getattr(el, "value", args.initial_value) or ""),
            "placeholder": el_args.get("placeholder") or "",
            "rows": el_args.get("rows") or 3,
        }
    if comp == "marimo-dropdown":
        val = getattr(el, "value", None)
        selected_key = ""
        if hasattr(el, "_selected_key") and el._selected_key is not None:
            selected_key = str(el._selected_key)
        elif isinstance(args.initial_value, list) and args.initial_value:
            selected_key = str(args.initial_value[0])
        elif val is not None:
            selected_key = str(val)
        return {
            "id": object_id,
            "key": key,
            "kind": "select",
            "label": label or key,
            "value": selected_key,
            "options": [str(o) for o in (el_args.get("options") or [])],
        }
    if comp in ("marimo-checkbox", "marimo-switch"):
        return {
            "id": object_id,
            "key": key,
            "kind": "boolean",
            "label": label or key,
            "value": bool(getattr(el, "value", args.initial_value)),
        }
    if comp == "marimo-form":
        inner = getattr(el, "element", None)
        fields: list[dict[str, Any]] = []
        inner_elements = getattr(inner, "elements", None)
        if isinstance(inner_elements, dict):
            for child_key, child_el in inner_elements.items():
                desc = _describe_ui_element(child_el, key_hint=str(child_key))
                if desc is not None:
                    fields.append(desc)
        return {
            "id": object_id,
            "key": key,
            "kind": "form",
            "label": label or "Parameters",
            "submitLabel": str(el_args.get("submit-button-label") or "Submit"),
            "submitted": getattr(el, "value", None) is not None,
            "fields": fields,
        }
    return None


def _serialize_output(obj: Any, depth: int = 0) -> list[dict[str, Any]]:
    if obj is None or depth > 5:
        return []
    if isinstance(obj, (list, tuple)):
        if obj and all(isinstance(item, dict) for item in obj):
            return [{"type": "table", "rows": _json_safe(obj)}]
        blocks: list[dict[str, Any]] = []
        for item in obj:
            blocks.extend(_serialize_output(item, depth + 1))
        return blocks

    args = getattr(obj, "_args", None)
    if args is not None:
        comp = str(getattr(args, "component_name", "") or "")
        el_args = dict(getattr(args, "args", {}) or {})
        if comp == "marimo-table":
            raw_data = el_args.get("data")
            rows: Any = []
            if isinstance(raw_data, str):
                with contextlib.suppress(Exception):
                    rows = json.loads(raw_data)
            elif isinstance(raw_data, list):
                rows = raw_data
            return [
                {
                    "type": "table",
                    "rows": _json_safe(rows if isinstance(rows, list) else []),
                    "totalRows": el_args.get("total-rows"),
                }
            ]
        if comp == "marimo-tabs":
            tabs_raw = el_args.get("tabs")
            tab_labels = [
                str(t) for t in (tabs_raw if isinstance(tabs_raw, list) else [])
            ]
            slotted = str(getattr(args, "slotted_html", "") or "")
            tab_items: list[dict[str, Any]] = []
            # If Marimo rendered Html children inside tabs, expose tab labels + parsed children
            inner_children = getattr(obj, "_children", None)
            if isinstance(inner_children, dict):
                for tab_name, child_obj in inner_children.items():
                    tab_items.append(
                        {
                            "label": str(tab_name),
                            "blocks": _serialize_output(child_obj, depth + 1),
                        }
                    )
            elif tab_labels:
                for lbl in tab_labels:
                    tab_items.append(
                        {
                            "label": lbl,
                            "blocks": _parse_html_blocks(slotted) if slotted else [],
                        }
                    )
            if tab_items:
                return [{"type": "tabs", "tabs": tab_items}]
        return []

    # Check DataFrames (Polars / Pandas)
    if hasattr(obj, "to_dicts") or hasattr(obj, "to_dict"):
        data = _json_safe(obj)
        if isinstance(data, list):
            return [{"type": "table", "rows": data}]

    if isinstance(obj, dict):
        return [{"type": "json", "data": _json_safe(obj)}]

    if isinstance(obj, (str, int, float, bool)):
        return [{"type": "text", "text": str(obj)}]

    text = getattr(obj, "text", None)
    if isinstance(text, str) and text.strip():
        return _parse_html_blocks(text)

    return [{"type": "text", "text": str(obj)}]


def _parse_html_blocks(html_text: str) -> list[dict[str, Any]]:
    blocks: list[dict[str, Any]] = []

    for m in _MARIMO_STAT_RE.finditer(html_text):
        attrs = _parse_attrs(m.group(1))
        blocks.append(
            {
                "type": "stat",
                "label": str(attrs.get("label") or "Metric"),
                "value": str(attrs.get("value") or "—"),
                "caption": str(attrs.get("caption") or ""),
            }
        )

    for m in _MARIMO_CALLOUT_RE.finditer(html_text):
        attrs = _parse_attrs(m.group(1))
        raw_inner = str(attrs.get("html") or "")
        blocks.append(
            {
                "type": "callout",
                "kind": str(attrs.get("kind") or "info"),
                "text": _strip_html(raw_inner),
            }
        )

    for m in _MARIMO_TABLE_RE.finditer(html_text):
        attrs = _parse_attrs(m.group(1))
        raw_data = attrs.get("data")
        rows: Any = []
        if isinstance(raw_data, str):
            with contextlib.suppress(Exception):
                rows = json.loads(raw_data)
        elif isinstance(raw_data, list):
            rows = raw_data
        if isinstance(rows, list):
            blocks.append(
                {
                    "type": "table",
                    "rows": _json_safe(rows),
                    "totalRows": attrs.get("total-rows"),
                }
            )

    cleaned = _MARIMO_STAT_RE.sub("", html_text)
    cleaned = _MARIMO_CALLOUT_RE.sub("", cleaned)
    cleaned = _MARIMO_TABLE_RE.sub("", cleaned)
    cleaned = _MARIMO_UI_RE.sub("", cleaned)
    plain = _strip_html(cleaned)
    if plain:
        blocks.append({"type": "markdown", "text": plain})
    return blocks


def _extract_value_for_element(
    el: Any, params: dict[str, Any], key_hint: str | None = None
) -> Any:
    args = getattr(el, "_args", None)
    if args is None:
        return None
    label = _strip_html(str(getattr(args, "label", "") or ""))
    object_id = str(getattr(el, "_id", "") or "")
    for candidate in (key_hint, object_id, label):
        if candidate and candidate in params:
            return params[candidate]
    return None


def _apply_element_value(el: Any, raw_val: Any) -> None:
    if raw_val is None:
        return
    args = getattr(el, "_args", None)
    comp = str(getattr(args, "component_name", "") or "") if args else ""
    if comp == "marimo-dropdown":
        options = list((getattr(args, "args", {}) or {}).get("options") or [])
        target_key = str(raw_val)
        if (
            target_key not in options
            and hasattr(el, "options")
            and isinstance(el.options, dict)
        ):
            # Support matching by option value (e.g. connection ID) -> key
            for opt_k, opt_v in el.options.items():
                if str(opt_v) == target_key:
                    target_key = str(opt_k)
                    break
        if target_key in options:
            el._update([target_key])
        return
    if comp == "marimo-slider" or comp == "marimo-number":
        with contextlib.suppress(Exception):
            el._update(float(raw_val) if "." in str(raw_val) else int(raw_val))
        return
    if comp in ("marimo-checkbox", "marimo-switch"):
        el._update(bool(raw_val))
        return
    with contextlib.suppress(Exception):
        el._update(raw_val)


def run_notebook_headless(
    notebook_path: Path, params: dict[str, Any]
) -> dict[str, Any]:
    from server.paths import ensure_marimo_xdg_env

    ensure_marimo_xdg_env()
    import marimo as mo
    from marimo._plugins.ui._core.ui_element import UIElement
    from marimo._plugins.ui._impl.input import form as MarimoForm

    collected_controls: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    orig_ui_init = UIElement.__init__
    orig_query_params = mo.query_params

    class _HeadlessQueryParams(dict):
        def set(self, k: str, v: Any) -> None:
            self[k] = v

    qp = _HeadlessQueryParams(
        {str(k): str(v) for k, v in params.items() if v is not None}
    )
    mo_mod: Any = mo
    mo_mod.query_params = lambda: qp

    def _patched_init(self: Any, *args: Any, **kwargs: Any) -> None:
        orig_ui_init(self, *args, **kwargs)
        comp = str(getattr(getattr(self, "_args", None), "component_name", "") or "")
        if comp == "marimo-form":
            inner = getattr(self, "element", None)
            inner_elements = getattr(inner, "elements", None)
            submitted_dict: dict[str, Any] = {}
            has_any = bool(params.get("__submit__"))
            if isinstance(inner_elements, dict):
                for child_key, child_el in inner_elements.items():
                    c_val = _extract_value_for_element(
                        child_el, params, key_hint=str(child_key)
                    )
                    if c_val is not None:
                        _apply_element_value(child_el, c_val)
                        has_any = True
                    submitted_dict[str(child_key)] = getattr(child_el, "value", None)
            if has_any:
                # Populate form.value so downstream reactive cells execute!
                with contextlib.suppress(Exception):
                    self._value = submitted_dict
                    self._initialized = True
        else:
            val = _extract_value_for_element(self, params)
            if val is not None:
                _apply_element_value(self, val)

    UIElement.__init__ = _patched_init  # type: ignore[method-assign]

    stdout_buf = io.StringIO()
    stderr_buf = io.StringIO()
    try:
        spec = importlib.util.spec_from_file_location(
            "harsha_headless_nb", notebook_path
        )
        if spec is None or spec.loader is None:
            raise RuntimeError(f"Cannot load notebook module from {notebook_path}")
        module = importlib.util.module_from_spec(spec)
        with (
            contextlib.redirect_stdout(stdout_buf),
            contextlib.redirect_stderr(stderr_buf),
        ):
            spec.loader.exec_module(module)
            app = getattr(module, "app", None)
            if app is None:
                raise RuntimeError("Notebook does not define a top-level `app`.")
            outputs, defs = app.run()
    except Exception as exc:
        return {
            "success": False,
            "error": f"{type(exc).__name__}: {exc}",
            "traceback": traceback.format_exc(),
            "stdout": stdout_buf.getvalue(),
            "stderr": stderr_buf.getvalue(),
            "controls": [],
            "blocks": [],
        }
    finally:
        UIElement.__init__ = orig_ui_init  # type: ignore[method-assign]
        mo_mod.query_params = orig_query_params

    # Collect named UI controls from defs (and avoid duplicating batch children inside forms)
    form_child_ids: set[str] = set()
    for val in defs.values():
        if isinstance(val, MarimoForm):
            inner = getattr(val, "element", None)
            inner_elements = getattr(inner, "elements", None)
            if isinstance(inner_elements, dict):
                for child_el in inner_elements.values():
                    cid = str(getattr(child_el, "_id", "") or "")
                    if cid:
                        form_child_ids.add(cid)

    for var_name, val in defs.items():
        if isinstance(val, UIElement):
            oid = str(getattr(val, "_id", "") or "")
            if oid in form_child_ids or oid in seen_ids:
                continue
            desc = _describe_ui_element(val, key_hint=str(var_name))
            if desc is not None:
                seen_ids.add(oid)
                collected_controls.append(desc)

    blocks: list[dict[str, Any]] = []
    for out in outputs:
        blocks.extend(_serialize_output(out))

    return {
        "success": True,
        "error": None,
        "stdout": stdout_buf.getvalue(),
        "stderr": stderr_buf.getvalue(),
        "controls": collected_controls,
        "blocks": blocks,
    }


def main() -> int:
    raw = sys.stdin.read()
    payload = json.loads(raw) if raw.strip() else {}
    nb_path = Path(str(payload["notebookPath"]))
    params = payload.get("params") or {}
    if not isinstance(params, dict):
        params = {}
    res = run_notebook_headless(nb_path, params)
    sys.stdout.write(json.dumps(res))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
