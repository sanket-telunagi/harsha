"""Deterministic PuckData -> MJML -> Classic-Outlook-safe HTML serializer."""

from __future__ import annotations

import html
import json
import re
from collections.abc import Callable
from datetime import UTC, datetime
from html.parser import HTMLParser
from typing import Any

import mrml

from server.tables.schemas import UserTableSpec

_VAR_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}")
_SAFE_URL_RE = re.compile(r"^(?:https?://|mailto:|tel:|#|/)", re.IGNORECASE)
_COLOR_RE = re.compile(
    r"^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|"
    r"rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|"
    r"rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:0|1|0?\.\d+)\s*\)|"
    r"[a-zA-Z]{1,32})$"
)
_CSS_VAL_RE = re.compile(r"^[A-Za-z0-9#%,.\s-]+$")
_TAG_RE = re.compile(r"<[^>]+>")

_ALLOWED_RICH_TAGS = frozenset(
    {
        "p",
        "br",
        "strong",
        "b",
        "em",
        "i",
        "u",
        "s",
        "strike",
        "del",
        "code",
        "pre",
        "blockquote",
        "ul",
        "ol",
        "li",
        "a",
        "h1",
        "h2",
        "h3",
        "h4",
        "span",
        "hr",
    }
)
_VOID_TAGS = frozenset({"br", "hr"})


class _RichTextSanitizer(HTMLParser):
    """Strip unsafe tags/attributes from rich text HTML before MJML compilation."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self._out: list[str] = []
        self._skip_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        if tag_l in ("script", "style", "iframe", "object", "embed", "svg"):
            self._skip_depth += 1
            return
        if self._skip_depth > 0 or tag_l not in _ALLOWED_RICH_TAGS:
            return
        safe_attrs: list[str] = []
        for k, v in attrs:
            kl = k.lower()
            if kl.startswith("on") or v is None:
                continue
            if tag_l == "a" and kl == "href":
                if _SAFE_URL_RE.match(v.strip()):
                    safe_attrs.append(f'href="{html.escape(v.strip(), quote=True)}"')
                    safe_attrs.append('target="_blank"')
                    safe_attrs.append('rel="noopener noreferrer"')
            elif kl == "style":
                cleaned = _sanitize_inline_css(v)
                if cleaned:
                    safe_attrs.append(f'style="{html.escape(cleaned, quote=True)}"')
        attr_str = (" " + " ".join(safe_attrs)) if safe_attrs else ""
        self._out.append(f"<{tag_l}{attr_str}>")

    def handle_endtag(self, tag: str) -> None:
        tag_l = tag.lower()
        if tag_l in ("script", "style", "iframe", "object", "embed", "svg"):
            if self._skip_depth > 0:
                self._skip_depth -= 1
            return
        if (
            self._skip_depth > 0
            or tag_l not in _ALLOWED_RICH_TAGS
            or tag_l in _VOID_TAGS
        ):
            return
        self._out.append(f"</{tag_l}>")

    def handle_data(self, data: str) -> None:
        if self._skip_depth == 0:
            self._out.append(html.escape(data, quote=False))

    def handle_entityref(self, name: str) -> None:
        if self._skip_depth == 0:
            self._out.append(f"&{name};")

    def handle_charref(self, name: str) -> None:
        if self._skip_depth == 0:
            self._out.append(f"&#{name};")

    def get_html(self) -> str:
        return "".join(self._out)


def _sanitize_inline_css(raw: str) -> str:
    allowed_props = {
        "color",
        "background-color",
        "font-weight",
        "font-style",
        "text-align",
        "text-decoration",
    }
    parts: list[str] = []
    for decl in raw.split(";"):
        if ":" not in decl:
            continue
        prop, val = decl.split(":", 1)
        p = prop.strip().lower()
        v = val.strip()
        if (
            p in allowed_props
            and v
            and _CSS_VAL_RE.fullmatch(v)
            and "expression" not in v.lower()
            and "url" not in v.lower()
        ):
            parts.append(f"{p}:{v}")
    return "; ".join(parts)


def sanitize_rich_html(raw: str) -> str:
    parser = _RichTextSanitizer()
    parser.feed(raw or "")
    parser.close()
    return parser.get_html()


def sanitize_puck_data(node: Any) -> Any:
    """Recursively sanitize HTML in saved Puck RichText components."""
    if isinstance(node, dict):
        out: dict[str, Any] = {}
        block_type = node.get("type")
        for k, v in node.items():
            if (
                block_type in ("RichTextBlock", "RichText")
                and k == "props"
                and isinstance(v, dict)
            ):
                props = {pk: sanitize_puck_data(pv) for pk, pv in v.items()}
                if isinstance(props.get("content"), str):
                    props["content"] = sanitize_rich_html(props["content"])
                out[k] = props
            else:
                out[k] = sanitize_puck_data(v)
        return out
    if isinstance(node, list):
        return [sanitize_puck_data(item) for item in node]
    return node


def _safe_color(val: Any, default: str) -> str:
    if isinstance(val, str):
        s = val.strip()
        if _COLOR_RE.match(s):
            return s
    return default


def _safe_px(val: Any, default: int, *, minimum: int = 0, maximum: int = 1200) -> int:
    try:
        n = int(round(float(val)))
        return max(minimum, min(maximum, n))
    except (TypeError, ValueError):
        return default


_MJML_WEBFONTS: dict[str, str] = {
    "Inter": "https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap",
    "Plus Jakarta Sans": "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;700&display=swap",
    "Space Grotesk": "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;600;700&display=swap",
    "Roboto": "https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&display=swap",
    "Montserrat": "https://fonts.googleapis.com/css2?family=Montserrat:wght@400;600;700&display=swap",
    "Merriweather": "https://fonts.googleapis.com/css2?family=Merriweather:wght@400;700&display=swap",
    "Lora": "https://fonts.googleapis.com/css2?family=Lora:wght@400;700&display=swap",
    "JetBrains Mono": "https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600;700&display=swap",
    "Fira Code": "https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;600;700&display=swap",
}


def _safe_font_family(val: Any, default: str = "") -> str:
    if not isinstance(val, str):
        return default
    cleaned = (
        val.strip()
        .replace('"', "")
        .replace("'", "")
        .replace("<", "")
        .replace(">", "")
        .replace(";", "")
    )
    return cleaned or default


def _collect_mjml_font_tags(root_font: str, sections: list[str]) -> str:
    combined = root_font + "\n" + "\n".join(sections)
    tags: list[str] = []
    for name, href in _MJML_WEBFONTS.items():
        if name in combined:
            tags.append(
                f'<mj-font name="{html.escape(name, quote=True)}" href="{html.escape(href, quote=True)}" />'
            )
    return "".join(tags)


def _safe_url(val: Any, default: str = "#") -> str:
    if isinstance(val, str):
        s = val.strip()
        if s and _SAFE_URL_RE.match(s):
            return s
    return default


def _lookup_path(context: dict[str, Any], dotted: str) -> Any:
    cur: Any = context
    for part in dotted.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return None
    return cur


def _format_scalar(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, bool):
        return "Yes" if val else "No"
    if isinstance(val, (dict, list)):
        return json.dumps(val, ensure_ascii=False)
    return str(val)


def interpolate_text(
    template: str, context: dict[str, Any], *, escape_html: bool
) -> str:
    def _repl(match: re.Match[str]) -> str:
        key = match.group(1)
        val = _lookup_path(context, key)
        if val is None:
            return match.group(0)
        text = _format_scalar(val)
        return html.escape(text, quote=True) if escape_html else text

    return _VAR_RE.sub(_repl, template or "")


def _build_context(
    table: UserTableSpec | None,
    variables: dict[str, Any],
    rows_override: list[dict[str, Any]],
) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, str]]]:
    """Build merged variable context, normalized rows, and column metadata."""
    now_str = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
    cols_meta: list[dict[str, str]] = []
    rows: list[dict[str, Any]] = []

    if table is not None:
        id_to_name = {c.id: c.name for c in table.columns}
        cols_meta = [
            {"id": c.id, "name": c.name, "type": c.type} for c in table.columns
        ]
        for r in table.rows:
            row_dict: dict[str, Any] = {}
            for col_id, col_name in id_to_name.items():
                val = r.cells.get(col_id)
                row_dict[col_id] = val
                row_dict[col_name] = val
            # Preserve any raw cell keys too
            for k, v in r.cells.items():
                row_dict.setdefault(k, v)
            rows.append(row_dict)
    elif rows_override:
        rows = [dict(r) for r in rows_override]
        seen_keys: list[str] = []
        for r in rows[:10]:
            for k in r:
                if k not in seen_keys:
                    seen_keys.append(k)
        cols_meta = [{"id": k, "name": k, "type": "text"} for k in seen_keys]

    if rows_override and table is not None:
        rows = [dict(r) for r in rows_override]

    ctx: dict[str, Any] = {
        "now": now_str,
        "table": {
            "id": table.id if table else "",
            "name": table.name if table else "Collected Data",
            "description": table.description if table else "",
            "row_count": len(rows),
        },
        "row": rows[0] if rows else {},
        "summary": {
            "total": len(rows),
            "generated_at": now_str,
        },
    }
    for k, v in variables.items():
        ctx[k] = v
    return ctx, rows, cols_meta


def _attr_str(attrs: dict[str, Any]) -> str:
    parts: list[str] = []
    for k, v in attrs.items():
        if v is None or v == "":
            continue
        parts.append(f'{k}="{html.escape(str(v), quote=True)}"')
    return (" " + " ".join(parts)) if parts else ""


_TAG_PALETTE: dict[str, dict[str, dict[str, tuple[str, str, str | None]]]] = {
    "light": {
        "indigo": {
            "soft": ("#eef2ff", "#4338ca", None),
            "outlined": ("#eef2ff", "#4338ca", "#a5b4fc"),
            "solid": ("#4f46e5", "#ffffff", None),
        },
        "red": {
            "soft": ("#fef2f2", "#dc2626", None),
            "outlined": ("#fef2f2", "#dc2626", "#fca5a5"),
            "solid": ("#dc2626", "#ffffff", None),
        },
        "neutral": {
            "soft": ("#f1f5f9", "#334155", None),
            "outlined": ("#f8fafc", "#334155", "#cbd5e1"),
            "solid": ("#27272a", "#ffffff", None),
        },
        "green": {
            "soft": ("#dcfce7", "#15803d", None),
            "outlined": ("#ecfdf5", "#15803d", "#86efac"),
            "solid": ("#16a34a", "#ffffff", None),
        },
        "amber": {
            "soft": ("#fff7ed", "#c2410c", None),
            "outlined": ("#fff7ed", "#c2410c", "#fdba74"),
            "solid": ("#ea580c", "#ffffff", None),
        },
    },
    "dark": {
        "indigo": {
            "soft": ("#1e1b4b", "#a5b4fc", None),
            "outlined": ("#1e1b4b", "#a5b4fc", "#4f46e5"),
            "solid": ("#4f46e5", "#ffffff", None),
        },
        "red": {
            "soft": ("#450a0a", "#fca5a5", None),
            "outlined": ("#450a0a", "#fca5a5", "#dc2626"),
            "solid": ("#dc2626", "#ffffff", None),
        },
        "neutral": {
            "soft": ("#18181b", "#d4d4d8", None),
            "outlined": ("#18181b", "#d4d4d8", "#3f3f46"),
            "solid": ("#27272a", "#ffffff", None),
        },
        "green": {
            "soft": ("#052e16", "#86efac", None),
            "outlined": ("#052e16", "#86efac", "#16a34a"),
            "solid": ("#16a34a", "#ffffff", None),
        },
        "amber": {
            "soft": ("#431407", "#fdba74", None),
            "outlined": ("#431407", "#fdba74", "#ea580c"),
            "solid": ("#ea580c", "#ffffff", None),
        },
    },
}

_TAG_ICONS: dict[str, str] = {
    "check": "&#10003;",
    "block": "&#8856;",
    "minus": "&#8854;",
    "spinner": "&#10057;",
    "none": "",
}


def _infer_tag_tone(value: str) -> str:
    low = value.strip().lower()
    if low in ("verified", "true", "yes", "approved", "trusted"):
        return "indigo"
    if low in (
        "blocked",
        "fail",
        "failed",
        "error",
        "declined",
        "rejected",
        "banned",
        "500",
    ):
        return "red"
    if low in ("inactive", "disabled", "paused", "archived", "offline", "none"):
        return "neutral"
    if low in (
        "active",
        "ok",
        "pass",
        "passed",
        "success",
        "succeeded",
        "confirmed",
        "paid",
        "done",
        "200",
    ):
        return "green"
    if low in (
        "unverified",
        "warn",
        "warning",
        "pending",
        "queued",
        "running",
        "in_progress",
    ):
        return "amber"
    return "neutral"


def _render_tag_pill_html(
    text: str,
    *,
    tone: str = "auto",
    variant: str = "soft",
    surface: str = "light",
    icon: str = "auto",
    bg_override: str | None = None,
    fg_override: str | None = None,
) -> str:
    surf = "dark" if surface == "dark" else "light"
    var = variant if variant in ("soft", "outlined", "solid") else "soft"
    resolved_tone = _infer_tag_tone(text) if tone not in _TAG_PALETTE[surf] else tone
    bg, fg, border = _TAG_PALETTE[surf][resolved_tone][var]
    if bg_override:
        bg = _safe_color(bg_override, bg)
    if fg_override:
        fg = _safe_color(fg_override, fg)

    if icon == "auto":
        if resolved_tone in ("indigo", "green"):
            sym = _TAG_ICONS["check"]
        elif resolved_tone == "red":
            sym = _TAG_ICONS["block"]
        elif resolved_tone == "amber":
            sym = _TAG_ICONS["spinner"]
        else:
            sym = _TAG_ICONS["minus"]
    else:
        sym = _TAG_ICONS.get(icon, "")

    border_css = f"border:1px solid {border};" if border else ""
    pad_css = "2px 9px" if border else "3px 10px"
    prefix = f"{sym} " if sym else ""
    return (
        f'<span style="display:inline-block;padding:{pad_css};background-color:{bg};{border_css}'
        f'color:{fg};font-size:11px;font-weight:600;line-height:16px;border-radius:999px;white-space:nowrap;">'
        f"{prefix}{html.escape(text, quote=True)}</span>"
    )


def _status_badge_colors(value: str) -> tuple[str, str]:
    tone = _infer_tag_tone(value)
    bg, fg, _ = _TAG_PALETTE["light"][tone]["soft"]
    return bg, fg


def _initials_for_name(name: str) -> str:
    parts = [p for p in name.strip().split() if p]
    if not parts:
        return "U"
    if len(parts) == 1:
        return parts[0][:2].upper()
    return (parts[0][0] + parts[-1][0]).upper()


def _avatar_colors(seed: str) -> tuple[str, str]:
    palette = (
        ("#e0e7ff", "#3730a3"),
        ("#dcfce7", "#166534"),
        ("#fce7f3", "#9d174d"),
        ("#fef3c7", "#92400e"),
        ("#e0f2fe", "#075985"),
    )
    idx = sum(ord(ch) for ch in seed) % len(palette)
    return palette[idx]


def _render_user_profile_cell_html(row: dict[str, Any], col: dict[str, Any]) -> str:
    primary_key = str(col.get("key") or "")
    secondary_key = str(col.get("secondaryKey") or "").strip()
    avatar_key = str(col.get("avatarKey") or "").strip()

    primary_raw = _format_scalar(row.get(primary_key))
    secondary_raw = _format_scalar(row.get(secondary_key)) if secondary_key else ""
    avatar_raw = _format_scalar(row.get(avatar_key)) if avatar_key else ""

    if not primary_raw and not secondary_raw:
        return '<span style="color:#94a3b8;">—</span>'

    safe_primary = html.escape(primary_raw or secondary_raw, quote=True)
    safe_secondary = html.escape(secondary_raw, quote=True)
    initials = html.escape(_initials_for_name(primary_raw or secondary_raw), quote=True)
    av_bg, av_fg = _avatar_colors(primary_raw or secondary_raw)

    if avatar_raw and _SAFE_URL_RE.match(avatar_raw.strip()):
        avatar_cell = (
            f'<img src="{html.escape(avatar_raw.strip(), quote=True)}" alt="{safe_primary}" '
            f'width="28" height="28" style="display:block;width:28px;height:28px;border-radius:999px;object-fit:cover;" />'
        )
    else:
        avatar_cell = (
            f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="28" height="28" '
            f'style="width:28px;height:28px;border-radius:999px;background-color:{av_bg};">'
            f'<tr><td align="center" valign="middle" '
            f'style="width:28px;height:28px;text-align:center;vertical-align:middle;font-size:11px;'
            f'font-weight:700;color:{av_fg};font-family:Arial,Helvetica,sans-serif;">{initials}</td></tr></table>'
        )

    sub_html = (
        f'<div style="font-size:11px;line-height:15px;color:#64748b;">{safe_secondary}</div>'
        if safe_secondary
        else ""
    )
    return (
        f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">'
        f"<tr>"
        f'<td width="36" valign="middle" style="width:36px;padding-right:8px;vertical-align:middle;">{avatar_cell}</td>'
        f'<td valign="middle" style="vertical-align:middle;">'
        f'<div style="font-size:13px;line-height:17px;font-weight:600;color:#0f172a;">{safe_primary}</div>'
        f"{sub_html}"
        f"</td>"
        f"</tr></table>"
    )


def _format_cell_html(
    val: Any,
    fmt: str,
    row: dict[str, Any] | None = None,
    col: dict[str, Any] | None = None,
    surface: str = "light",
) -> str:
    if fmt == "user_profile" and row is not None and col is not None:
        return _render_user_profile_cell_html(row, col)
    raw = _format_scalar(val)
    escaped = html.escape(raw, quote=True)
    if not escaped:
        return '<span style="color:#64748b;">—</span>'
    low = raw.strip().lower()
    if fmt == "tag_soft":
        return _render_tag_pill_html(raw, tone="auto", variant="soft", surface=surface)
    if fmt == "tag_outlined":
        return _render_tag_pill_html(
            raw, tone="auto", variant="outlined", surface=surface
        )
    if fmt == "tag_solid":
        return _render_tag_pill_html(raw, tone="auto", variant="solid", surface=surface)
    if fmt == "verified_pill":
        is_verified = low in ("verified", "true", "yes", "ok", "passed", "pass", "1")
        return _render_tag_pill_html(
            raw,
            tone="indigo" if is_verified else "amber",
            variant="soft",
            surface=surface,
            icon="check" if is_verified else "spinner",
        )
    if fmt == "outline_status_pill":
        is_good = low in (
            "active",
            "confirmed",
            "verified",
            "ok",
            "pass",
            "passed",
            "success",
            "paid",
            "done",
            "200",
        )
        is_bad = low in ("blocked", "fail", "failed", "error", "rejected")
        return _render_tag_pill_html(
            raw,
            tone="green" if is_good else ("red" if is_bad else "amber"),
            variant="outlined",
            surface=surface,
            icon="check" if is_good else ("block" if is_bad else "minus"),
        )
    if fmt == "mono":
        mono_fg = "#d4d4d8" if surface == "dark" else "#334155"
        return (
            f"<span style=\"font-family:'SFMono-Regular',Consolas,Menlo,monospace;"
            f'font-size:12px;color:{mono_fg};">{escaped}</span>'
        )
    if fmt == "status_pill":
        return _render_tag_pill_html(
            raw, tone="auto", variant="soft", surface=surface, icon="none"
        )
    if fmt == "link" and _SAFE_URL_RE.match(raw.strip()):
        href = html.escape(raw.strip(), quote=True)
        return f'<a href="{href}" target="_blank" style="color:#2563eb;text-decoration:underline;">{escaped}</a>'
    if fmt == "currency":
        try:
            num = float(raw)
            return f"${num:,.2f}"
        except ValueError:
            return escaped
    return escaped


def _extract_slot_items(
    node_props: dict[str, Any],
    slot_key: str,
    zones: dict[str, list[dict[str, Any]]],
    node_id: str,
) -> list[dict[str, Any]]:
    val = node_props.get(slot_key)
    if isinstance(val, list):
        return [item for item in val if isinstance(item, dict)]
    zone_items = zones.get(f"{node_id}:{slot_key}")
    if isinstance(zone_items, list):
        return [item for item in zone_items if isinstance(item, dict)]
    return []


def _render_button_mjml(
    props: dict[str, Any],
    ctx: dict[str, Any],
    outlook_vml_buttons: bool,
    plain_lines: list[str],
) -> str:
    label = interpolate_text(
        str(props.get("label") or "Open Link"), ctx, escape_html=False
    )
    href = _safe_url(
        interpolate_text(str(props.get("href") or "#"), ctx, escape_html=False)
    )
    bg = _safe_color(props.get("backgroundColor"), "#2563eb")
    fg = _safe_color(props.get("color"), "#ffffff")
    align = (
        props.get("align")
        if props.get("align") in ("left", "center", "right")
        else "left"
    )
    radius = _safe_px(props.get("borderRadius"), 6, minimum=0, maximum=32)
    pad_v = _safe_px(props.get("paddingY"), 10, minimum=4, maximum=32)
    pad_h = _safe_px(props.get("paddingX"), 20, minimum=8, maximum=64)
    font_size = _safe_px(props.get("fontSize"), 14, minimum=11, maximum=24)
    font_family = _safe_font_family(props.get("fontFamily"))

    plain_lines.append(f"{label}: {href}")

    mj_btn = (
        f"<mj-button{_attr_str({'href': href, 'background-color': bg, 'color': fg, 'align': align, 'border-radius': f'{radius}px', 'inner-padding': f'{pad_v}px {pad_h}px', 'font-size': f'{font_size}px', 'font-family': font_family or None, 'font-weight': '600', 'padding': '8px 0'})}>"
        f"{html.escape(label)}"
        f"</mj-button>"
    )

    if not outlook_vml_buttons or radius <= 0:
        return mj_btn

    # Dual-layer MSO VML roundrect for Classic Outlook + modern <mj-button> for everything else
    est_width = max(140, min(420, len(label) * 9 + pad_h * 2 + 16))
    est_height = max(36, font_size + pad_v * 2 + 8)
    arcsize = min(50, max(4, round((radius * 100) / max(1, est_height / 2))))
    vml = (
        f'<mj-raw><!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" align="{align}" style="margin:8px 0;"><tr><td>'
        f'<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" '
        f'href="{html.escape(href, quote=True)}" style="height:{est_height}px;v-text-anchor:middle;width:{est_width}px;" '
        f'arcsize="{arcsize}%" stroke="f" fillcolor="{bg}">'
        f'<w:anchorlock/><center style="color:{fg};font-family:Arial,Helvetica,sans-serif;font-size:{font_size}px;font-weight:bold;">'
        f"{html.escape(label)}</center></v:roundrect></td></tr></table><![endif]--></mj-raw>"
    )
    non_mso = (
        f"<mj-raw><!--[if !mso]><!--></mj-raw>{mj_btn}<mj-raw><!--<![endif]--></mj-raw>"
    )
    return f"{vml}{non_mso}"


def _render_data_table_mjml(
    props: dict[str, Any],
    ctx: dict[str, Any],
    rows: list[dict[str, Any]],
    cols_meta: list[dict[str, str]],
    table_lookup: Callable[[str], UserTableSpec | None] | None,
    plain_lines: list[str],
    warnings: list[str],
) -> str:
    local_rows = rows
    local_cols = cols_meta
    table_ref = str(props.get("tableRef") or "").strip()
    if table_ref and table_lookup is not None:
        specific = table_lookup(table_ref)
        if specific is not None:
            _, local_rows, local_cols = _build_context(specific, {}, [])
        else:
            warnings.append(
                f"Referenced table '{table_ref}' was not found; using fallback context."
            )

    array_path = str(props.get("arrayPath") or "").strip()
    if array_path:
        custom_arr = _lookup_path(ctx, array_path)
        if isinstance(custom_arr, list):
            local_rows = [r for r in custom_arr if isinstance(r, dict)]

    requested_cols = props.get("columns")
    columns: list[dict[str, Any]] = []
    if isinstance(requested_cols, list) and requested_cols:
        for c in requested_cols:
            if isinstance(c, dict) and c.get("key"):
                columns.append(c)
            elif isinstance(c, str) and c.strip():
                columns.append(
                    {
                        "key": c.strip(),
                        "label": c.strip(),
                        "align": "left",
                        "format": "text",
                    }
                )
    if not columns:
        columns = [
            {"key": c["name"], "label": c["name"], "align": "left", "format": "text"}
            for c in local_cols[:6]
        ]

    max_rows = _safe_px(props.get("maxRows"), 25, minimum=1, maximum=100)
    display_rows = local_rows[:max_rows]
    header_bg = _safe_color(props.get("headerBgColor"), "#f1f5f9")
    header_fg = _safe_color(props.get("headerTextColor"), "#0f172a")
    border_color = _safe_color(props.get("borderColor"), "#e2e8f0")
    striped = bool(props.get("striped", True))
    empty_text = interpolate_text(
        str(props.get("emptyStateText") or "No records captured yet."),
        ctx,
        escape_html=True,
    )

    if not columns:
        return f'<mj-text color="#64748b" font-size="13px">{empty_text}</mj-text>'

    th_cells: list[str] = []
    plain_header: list[str] = []
    for col in columns:
        label = html.escape(str(col.get("label") or col.get("key") or ""), quote=True)
        plain_header.append(str(col.get("label") or col.get("key") or ""))
        align = (
            col.get("align")
            if col.get("align") in ("left", "center", "right")
            else "left"
        )
        w_attr = (
            f' width="{_safe_px(col.get("widthPx"), 0)}"' if col.get("widthPx") else ""
        )
        th_cells.append(
            f'<th align="{align}"{w_attr} style="padding:10px 12px;background-color:{header_bg};'
            f"color:{header_fg};font-size:12px;font-weight:700;text-align:{align};"
            f'border-bottom:2px solid {border_color};">{label}</th>'
        )
    plain_lines.append(" | ".join(plain_header))
    plain_lines.append("-" * min(60, len(" | ".join(plain_header))))

    body_trs: list[str] = []
    if not display_rows:
        body_trs.append(
            f'<tr><td colspan="{len(columns)}" style="padding:16px 12px;color:#64748b;text-align:center;'
            f'border-bottom:1px solid {border_color};">{empty_text}</td></tr>'
        )
    else:
        for idx, row in enumerate(display_rows):
            row_bg = "#f8fafc" if (striped and idx % 2 == 1) else "#ffffff"
            tds: list[str] = []
            plain_row: list[str] = []
            for col in columns:
                key = str(col.get("key") or "")
                align = (
                    col.get("align")
                    if col.get("align") in ("left", "center", "right")
                    else "left"
                )
                fmt = str(col.get("format") or "text")
                val = row.get(key)
                plain_row.append(_format_scalar(val))
                tds.append(
                    f'<td align="{align}" style="padding:9px 12px;background-color:{row_bg};'
                    f"color:#1e293b;font-size:13px;text-align:{align};"
                    f'border-bottom:1px solid {border_color};mso-line-height-rule:exactly;">'
                    f"{_format_cell_html(val, fmt, row, col)}</td>"
                )
            plain_lines.append(" | ".join(plain_row))
            body_trs.append(f"<tr>{''.join(tds)}</tr>")

    footer_note = ""
    if len(local_rows) > max_rows:
        footer_note = (
            f'<mj-text color="#64748b" font-size="12px" padding="6px 0 0 0">'
            f"Showing {max_rows} of {len(local_rows)} records."
            f"</mj-text>"
        )

    table_mjml = (
        f'<mj-table cellpadding="0" cellspacing="0" width="100%" padding="8px 0" '
        f'style="border:1px solid {border_color};border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;">'
        f"<thead><tr>{''.join(th_cells)}</tr></thead>"
        f"<tbody>{''.join(body_trs)}</tbody>"
        f"</mj-table>"
    )
    return f"{table_mjml}{footer_note}"


def _render_directory_table_mjml(
    props: dict[str, Any],
    ctx: dict[str, Any],
    rows: list[dict[str, Any]],
    cols_meta: list[dict[str, str]],
    table_lookup: Callable[[str], UserTableSpec | None] | None,
    plain_lines: list[str],
    warnings: list[str],
) -> str:
    local_rows = rows
    local_cols = cols_meta
    table_ref = str(props.get("tableRef") or "").strip()
    if table_ref and table_lookup is not None:
        specific = table_lookup(table_ref)
        if specific is not None:
            _, local_rows, local_cols = _build_context(specific, {}, [])
        else:
            warnings.append(
                f"Referenced table '{table_ref}' was not found; using fallback context."
            )

    requested_cols = props.get("columns")
    columns: list[dict[str, Any]] = []
    if isinstance(requested_cols, list) and requested_cols:
        for c in requested_cols:
            if isinstance(c, dict) and c.get("key"):
                columns.append(c)
    if not columns:
        columns = [
            {"key": c["name"], "label": c["name"], "align": "left", "format": "text"}
            for c in local_cols[:5]
        ]

    title = interpolate_text(
        str(props.get("title") or "All Users"), ctx, escape_html=True
    )
    action_label = interpolate_text(
        str(props.get("actionLabel") or ""), ctx, escape_html=True
    )
    action_href = _safe_url(
        interpolate_text(str(props.get("actionHref") or ""), ctx, escape_html=False), ""
    )
    max_rows = _safe_px(props.get("maxRows"), 15, minimum=1, maximum=100)
    display_rows = local_rows[:max_rows]
    border_color = _safe_color(props.get("borderColor"), "#e2e8f0")
    accent_color = _safe_color(props.get("accentColor"), "#6366f1")
    empty_text = interpolate_text(
        str(props.get("emptyStateText") or "No directory records captured yet."),
        ctx,
        escape_html=True,
    )

    if not columns:
        return f'<mj-text color="#64748b" font-size="13px">{empty_text}</mj-text>'

    plain_lines.append(html.unescape(title))
    action_cell = ""
    if action_label and action_href:
        action_cell = (
            f'<td align="right" valign="middle" style="padding:12px 14px;background-color:#ffffff;'
            f'border-bottom:1px solid {border_color};">'
            f'<a href="{html.escape(action_href, quote=True)}" target="_blank" '
            f'style="display:inline-block;padding:5px 11px;border:1px solid {border_color};'
            f'border-radius:6px;color:{accent_color};font-size:12px;font-weight:600;text-decoration:none;">'
            f"{action_label}</a></td>"
        )
    else:
        action_cell = (
            f'<td align="right" valign="middle" style="padding:12px 14px;background-color:#ffffff;'
            f'border-bottom:1px solid {border_color};color:#64748b;font-size:11px;">'
            f"{len(local_rows)} total</td>"
        )

    top_bar = (
        f'<tr><td colspan="{max(1, len(columns) - 1)}" valign="middle" '
        f'style="padding:12px 14px;background-color:#ffffff;border-bottom:1px solid {border_color};">'
        f'<span style="display:inline-block;padding:4px 10px;border:1px solid {border_color};'
        f'border-radius:6px;font-size:12px;font-weight:600;color:#0f172a;background-color:#f8fafc;">'
        f"{title}</span></td>"
        f"{action_cell}</tr>"
    )

    th_cells: list[str] = []
    plain_header: list[str] = []
    for col in columns:
        label = html.escape(str(col.get("label") or col.get("key") or ""), quote=True)
        plain_header.append(str(col.get("label") or col.get("key") or ""))
        align = (
            col.get("align")
            if col.get("align") in ("left", "center", "right")
            else "left"
        )
        th_cells.append(
            f'<th align="{align}" style="padding:10px 12px;background-color:#f8fafc;'
            f"color:#475569;font-size:11px;font-weight:600;text-align:{align};"
            f'border-bottom:1px solid {border_color};white-space:nowrap;">{label}</th>'
        )
    plain_lines.append(" | ".join(plain_header))

    body_trs: list[str] = []
    if not display_rows:
        body_trs.append(
            f'<tr><td colspan="{len(columns)}" style="padding:20px 14px;color:#64748b;text-align:center;'
            f'background-color:#ffffff;border-bottom:1px solid #f1f5f9;">{empty_text}</td></tr>'
        )
    else:
        for row in display_rows:
            tds: list[str] = []
            plain_row: list[str] = []
            for col in columns:
                key = str(col.get("key") or "")
                align = (
                    col.get("align")
                    if col.get("align") in ("left", "center", "right")
                    else "left"
                )
                fmt = str(col.get("format") or "text")
                val = row.get(key)
                plain_row.append(_format_scalar(val))
                tds.append(
                    f'<td align="{align}" valign="middle" style="padding:10px 12px;background-color:#ffffff;'
                    f"color:#1e293b;font-size:12px;text-align:{align};vertical-align:middle;"
                    f'border-bottom:1px solid #f1f5f9;mso-line-height-rule:exactly;">'
                    f"{_format_cell_html(val, fmt, row, col)}</td>"
                )
            plain_lines.append(" | ".join(plain_row))
            body_trs.append(f"<tr>{''.join(tds)}</tr>")

    footer_bar = (
        f'<tr><td colspan="{len(columns)}" align="right" '
        f'style="padding:9px 14px;background-color:#f8fafc;color:#64748b;font-size:11px;">'
        f"Showing {len(display_rows)} of {len(local_rows)} record(s)</td></tr>"
    )

    return (
        f'<mj-table cellpadding="0" cellspacing="0" width="100%" padding="8px 0" '
        f'style="border:1px solid {border_color};border-radius:10px;border-collapse:collapse;'
        f'background-color:#ffffff;mso-table-lspace:0pt;mso-table-rspace:0pt;">'
        f"<thead>{top_bar}<tr>{''.join(th_cells)}</tr></thead>"
        f"<tbody>{''.join(body_trs)}{footer_bar}</tbody>"
        f"</mj-table>"
    )


def _render_ledger_bento_mjml(
    props: dict[str, Any],
    ctx: dict[str, Any],
    plain_lines: list[str],
) -> str:
    p_label = interpolate_text(
        str(props.get("primaryLabel") or "GROSS OPERATING OUTFLOW"),
        ctx,
        escape_html=True,
    )
    p_tag = interpolate_text(
        str(props.get("primaryTag") or "Rows ({{table.row_count}})"),
        ctx,
        escape_html=True,
    )
    p_val = interpolate_text(
        str(props.get("primaryValue") or "US$ 711,862"), ctx, escape_html=True
    )
    p_bg = _safe_color(props.get("primaryBgColor"), "#f0ef56")

    l_label = interpolate_text(
        str(props.get("leftLabel") or "GROSS OPERATING INFLOW"), ctx, escape_html=True
    )
    l_tag = interpolate_text(
        str(props.get("leftTag") or "Entries"), ctx, escape_html=True
    )
    l_val = interpolate_text(
        str(props.get("leftValue") or "{{table.row_count}}"), ctx, escape_html=True
    )
    l_bg = _safe_color(props.get("leftBgColor"), "#fdb5e4")

    r_label = interpolate_text(
        str(props.get("rightLabel") or "RECONCILED"), ctx, escape_html=True
    )
    r_val = interpolate_text(str(props.get("rightValue") or "5"), ctx, escape_html=True)
    r_bg = _safe_color(props.get("rightBgColor"), "#ff5a26")

    plain_lines.append(f"{html.unescape(p_label)}: {html.unescape(p_val)}")
    plain_lines.append(
        f"{html.unescape(l_label)}: {html.unescape(l_val)} | {html.unescape(r_label)}: {html.unescape(r_val)}"
    )

    p_tag_html = (
        f'<td align="right" valign="top">'
        f'<span style="display:inline-block;padding:2px 6px;border:1px solid #111111;'
        f"font-family:'SFMono-Regular',Consolas,Menlo,monospace;font-size:10px;color:#111111;\">{p_tag}</span></td>"
        if p_tag
        else ""
    )
    l_tag_html = (
        f'<td align="right" valign="top">'
        f'<span style="display:inline-block;padding:2px 6px;border:1px solid #111111;'
        f"font-family:'SFMono-Regular',Consolas,Menlo,monospace;font-size:10px;color:#111111;\">{l_tag}</span></td>"
        if l_tag
        else ""
    )

    return (
        f'<mj-table cellpadding="0" cellspacing="0" width="100%" padding="4px 0" '
        f'style="border-collapse:separate;border-spacing:0 6px;mso-table-lspace:0pt;mso-table-rspace:0pt;">'
        f'<tr><td colspan="2" style="background-color:{p_bg};padding:14px 16px;">'
        f'<table role="presentation" cellpadding="0" cellspacing="0" width="100%">'
        f'<tr><td valign="top" style="font-family:\'SFMono-Regular\',Consolas,Menlo,monospace;'
        f'font-size:10px;font-weight:700;letter-spacing:0.08em;color:#111111;">{p_label}</td>{p_tag_html}</tr>'
        f'<tr><td colspan="2" style="padding-top:18px;font-size:28px;line-height:32px;font-weight:400;'
        f'letter-spacing:-0.02em;color:#111111;">{p_val}</td></tr>'
        f"</table></td></tr>"
        f"<tr>"
        f'<td width="58%" valign="top" style="background-color:{l_bg};padding:12px 14px;border-right:6px solid #111111;">'
        f'<table role="presentation" cellpadding="0" cellspacing="0" width="100%">'
        f'<tr><td valign="top" style="font-family:\'SFMono-Regular\',Consolas,Menlo,monospace;'
        f'font-size:9.5px;font-weight:700;letter-spacing:0.07em;color:#111111;">{l_label}</td>{l_tag_html}</tr>'
        f'<tr><td colspan="2" style="padding-top:14px;font-size:24px;line-height:28px;font-weight:400;color:#111111;">{l_val}</td></tr>'
        f"</table></td>"
        f'<td width="42%" valign="top" style="background-color:{r_bg};padding:12px 14px;">'
        f'<table role="presentation" cellpadding="0" cellspacing="0" width="100%">'
        f"<tr><td style=\"font-family:'SFMono-Regular',Consolas,Menlo,monospace;"
        f'font-size:9.5px;font-weight:700;letter-spacing:0.07em;color:#111111;">{r_label}</td></tr>'
        f'<tr><td style="padding-top:14px;font-size:24px;line-height:28px;font-weight:400;color:#111111;">{r_val}</td></tr>'
        f"</table></td>"
        f"</tr>"
        f"</mj-table>"
    )


def _render_ledger_table_mjml(
    props: dict[str, Any],
    ctx: dict[str, Any],
    rows: list[dict[str, Any]],
    cols_meta: list[dict[str, str]],
    table_lookup: Callable[[str], UserTableSpec | None] | None,
    plain_lines: list[str],
    warnings: list[str],
) -> str:
    local_rows = rows
    local_cols = cols_meta
    table_ref = str(props.get("tableRef") or "").strip()
    if table_ref and table_lookup is not None:
        specific = table_lookup(table_ref)
        if specific is not None:
            _, local_rows, local_cols = _build_context(specific, {}, [])
        else:
            warnings.append(
                f"Referenced table '{table_ref}' was not found; using fallback context."
            )

    requested_cols = props.get("columns")
    columns: list[dict[str, Any]] = []
    if isinstance(requested_cols, list) and requested_cols:
        for c in requested_cols:
            if isinstance(c, dict) and c.get("key"):
                columns.append(c)
    if not columns:
        columns = [
            {"key": c["name"], "label": c["name"], "align": "left", "format": "text"}
            for c in local_cols[:5]
        ]

    title = interpolate_text(
        str(props.get("title") or "LEDGER ENTRIES"), ctx, escape_html=True
    )
    badge_text = interpolate_text(
        str(props.get("badgeText") or "ENTRIES ({{table.row_count}})"),
        ctx,
        escape_html=True,
    )
    max_rows = _safe_px(props.get("maxRows"), 15, minimum=1, maximum=100)
    display_rows = local_rows[:max_rows]
    surface_bg = _safe_color(props.get("surfaceColor"), "#111111")
    row_alt_bg = _safe_color(props.get("rowAltColor"), "#161616")
    border_color = _safe_color(props.get("borderColor"), "#2b2b2b")
    accent_color = _safe_color(props.get("accentColor"), "#f0ef56")
    empty_text = interpolate_text(
        str(props.get("emptyStateText") or "NO LEDGER ENTRIES RECORDED."),
        ctx,
        escape_html=True,
    )

    if not columns:
        return f'<mj-text color="#a1a1aa" font-size="12px">{empty_text}</mj-text>'

    plain_lines.append(html.unescape(title))
    top_bar = (
        f"<tr>"
        f'<td colspan="{max(1, len(columns) - 1)}" valign="middle" '
        f'style="padding:10px 12px;background-color:{surface_bg};border-bottom:1px solid {border_color};'
        f"font-family:'SFMono-Regular',Consolas,Menlo,monospace;font-size:10px;font-weight:700;"
        f'letter-spacing:0.08em;color:#e4e4e7;text-transform:uppercase;">{title}</td>'
        f'<td align="right" valign="middle" '
        f'style="padding:10px 12px;background-color:{surface_bg};border-bottom:1px solid {border_color};">'
        f'<span style="display:inline-block;padding:2px 7px;background-color:{accent_color};color:#111111;'
        f"font-family:'SFMono-Regular',Consolas,Menlo,monospace;font-size:10px;font-weight:700;\">"
        f"{badge_text}</span></td>"
        f"</tr>"
    )

    th_cells: list[str] = []
    plain_header: list[str] = []
    for col in columns:
        label = html.escape(str(col.get("label") or col.get("key") or ""), quote=True)
        plain_header.append(str(col.get("label") or col.get("key") or ""))
        align = (
            col.get("align")
            if col.get("align") in ("left", "center", "right")
            else "left"
        )
        th_cells.append(
            f'<th align="{align}" style="padding:8px 12px;background-color:{row_alt_bg};'
            f"color:#a1a1aa;font-family:'SFMono-Regular',Consolas,Menlo,monospace;"
            f"font-size:10px;font-weight:700;letter-spacing:0.07em;text-transform:uppercase;"
            f'text-align:{align};border-bottom:1px solid {border_color};white-space:nowrap;">{label}</th>'
        )
    plain_lines.append(" | ".join(plain_header))

    body_trs: list[str] = []
    if not display_rows:
        body_trs.append(
            f'<tr><td colspan="{len(columns)}" style="padding:18px 12px;color:#71717a;text-align:center;'
            f"font-family:'SFMono-Regular',Consolas,Menlo,monospace;font-size:11px;"
            f'background-color:{surface_bg};border-bottom:1px solid {border_color};">{empty_text}</td></tr>'
        )
    else:
        for idx, row in enumerate(display_rows):
            bg = row_alt_bg if idx % 2 == 1 else surface_bg
            tds: list[str] = []
            plain_row: list[str] = []
            for col in columns:
                key = str(col.get("key") or "")
                align = (
                    col.get("align")
                    if col.get("align") in ("left", "center", "right")
                    else "left"
                )
                fmt = str(col.get("format") or "text")
                val = row.get(key)
                plain_row.append(_format_scalar(val))
                cell_inner = _format_cell_html(val, fmt, row, col, surface="dark")
                if fmt == "currency":
                    cell_inner = (
                        f"<span style=\"font-family:'SFMono-Regular',Consolas,Menlo,monospace;"
                        f'font-weight:600;color:{accent_color};">{cell_inner}</span>'
                    )
                tds.append(
                    f'<td align="{align}" valign="middle" style="padding:9px 12px;background-color:{bg};'
                    f"color:#f4f4f5;font-size:12px;text-align:{align};vertical-align:middle;"
                    f'border-bottom:1px solid {border_color};mso-line-height-rule:exactly;">'
                    f"{cell_inner}</td>"
                )
            plain_lines.append(" | ".join(plain_row))
            body_trs.append(f"<tr>{''.join(tds)}</tr>")

    footer_bar = (
        f'<tr><td colspan="{len(columns)}" '
        f'style="padding:8px 12px;background-color:{row_alt_bg};'
        f"font-family:'SFMono-Regular',Consolas,Menlo,monospace;font-size:10px;"
        f'letter-spacing:0.06em;color:#a1a1aa;text-transform:uppercase;">'
        f'<span style="color:{accent_color};">&#9632;</span> SHOWING {len(display_rows)} OF {len(local_rows)} ENTRIES'
        f"</td></tr>"
    )

    return (
        f'<mj-table cellpadding="0" cellspacing="0" width="100%" padding="8px 0" '
        f'style="border:1px solid {border_color};border-collapse:collapse;'
        f'background-color:{surface_bg};mso-table-lspace:0pt;mso-table-rspace:0pt;">'
        f"<thead>{top_bar}<tr>{''.join(th_cells)}</tr></thead>"
        f"<tbody>{''.join(body_trs)}{footer_bar}</tbody>"
        f"</mj-table>"
    )


def _render_kv_card_mjml(
    props: dict[str, Any],
    ctx: dict[str, Any],
    rows: list[dict[str, Any]],
    plain_lines: list[str],
) -> str:
    title = interpolate_text(str(props.get("title") or ""), ctx, escape_html=True)
    border_color = _safe_color(props.get("borderColor"), "#e2e8f0")
    bg = _safe_color(props.get("backgroundColor"), "#f8fafc")
    items = props.get("items")
    pairs: list[tuple[str, str]] = []
    if isinstance(items, list) and items:
        for item in items:
            if isinstance(item, dict):
                k = interpolate_text(
                    str(item.get("label") or ""), ctx, escape_html=True
                )
                v = interpolate_text(
                    str(item.get("value") or ""), ctx, escape_html=True
                )
                pairs.append((k, v))
    elif rows:
        first = rows[0]
        for k, v in list(first.items())[:8]:
            pairs.append(
                (
                    html.escape(str(k), quote=True),
                    html.escape(_format_scalar(v), quote=True),
                )
            )

    if title:
        plain_lines.append(title)
    rows_html: list[str] = []
    if title:
        rows_html.append(
            f'<tr><td colspan="2" style="padding:10px 14px;font-weight:700;font-size:13px;'
            f'color:#0f172a;border-bottom:1px solid {border_color};">{title}</td></tr>'
        )
    for k, v in pairs:
        plain_lines.append(f"  {html.escape(k) if False else k}: {v}")
        rows_html.append(
            f"<tr>"
            f'<td style="padding:8px 14px;width:38%;color:#64748b;font-size:12px;font-weight:600;'
            f'border-bottom:1px solid {border_color};">{k}</td>'
            f'<td style="padding:8px 14px;color:#0f172a;font-size:13px;'
            f'border-bottom:1px solid {border_color};">{v}</td>'
            f"</tr>"
        )
    if not rows_html:
        rows_html.append(
            '<tr><td style="padding:12px 14px;color:#64748b;">No fields</td></tr>'
        )
    return (
        f'<mj-table cellpadding="0" cellspacing="0" width="100%" padding="8px 0" '
        f'style="background-color:{bg};border:1px solid {border_color};border-collapse:collapse;">'
        f"{''.join(rows_html)}</mj-table>"
    )


def _render_record_list_mjml(
    props: dict[str, Any],
    ctx: dict[str, Any],
    rows: list[dict[str, Any]],
    table_lookup: Callable[[str], UserTableSpec | None] | None,
    plain_lines: list[str],
) -> str:
    local_rows = rows
    table_ref = str(props.get("tableRef") or "").strip()
    if table_ref and table_lookup is not None:
        specific = table_lookup(table_ref)
        if specific is not None:
            _, local_rows, _ = _build_context(specific, {}, [])
    max_items = _safe_px(props.get("maxItems"), 10, minimum=1, maximum=30)
    title_field = str(props.get("titleField") or "").strip()
    subtitle_field = str(props.get("subtitleField") or "").strip()
    badge_field = str(props.get("badgeField") or "").strip()
    border_color = _safe_color(props.get("borderColor"), "#e2e8f0")

    if not local_rows:
        return (
            '<mj-text color="#64748b" font-size="13px">No records to display.</mj-text>'
        )

    cards: list[str] = []
    for r in local_rows[:max_items]:
        keys = list(r.keys())
        t_val = _format_scalar(r.get(title_field or (keys[0] if keys else "")))
        s_val = _format_scalar(
            r.get(subtitle_field or (keys[1] if len(keys) > 1 else ""))
        )
        b_val = _format_scalar(r.get(badge_field)) if badge_field else ""
        plain_lines.append(
            f"- {t_val} {f'({b_val})' if b_val else ''}: {s_val}".strip()
        )
        badge_html = f" {_format_cell_html(b_val, 'status_pill')}" if b_val else ""
        cards.append(
            f'<mj-table cellpadding="0" cellspacing="0" width="100%" padding="4px 0" '
            f'style="border:1px solid {border_color};background-color:#ffffff;">'
            f'<tr><td style="padding:12px 14px;">'
            f'<div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:4px;">'
            f"{html.escape(t_val)}{badge_html}</div>"
            f'<div style="font-size:13px;color:#475569;">{html.escape(s_val)}</div>'
            f"</td></tr></mj-table>"
        )
    return "".join(cards)


def _render_leaf_mjml(
    item: dict[str, Any],
    ctx: dict[str, Any],
    rows: list[dict[str, Any]],
    cols_meta: list[dict[str, str]],
    table_lookup: Callable[[str], UserTableSpec | None] | None,
    outlook_vml_buttons: bool,
    plain_lines: list[str],
    warnings: list[str],
) -> str:
    kind = str(item.get("type") or "")
    props = dict(item.get("props") or {})

    if kind == "Heading":
        text = interpolate_text(
            str(props.get("text") or "Heading"), ctx, escape_html=True
        )
        level = str(props.get("level") or "h2")
        sizes = {"h1": 26, "h2": 20, "h3": 16}
        font_size = _safe_px(
            props.get("fontSize"), sizes.get(level, 20), minimum=12, maximum=48
        )
        color = _safe_color(props.get("color"), "#0f172a")
        align = (
            props.get("align")
            if props.get("align") in ("left", "center", "right")
            else "left"
        )
        font_family = _safe_font_family(props.get("fontFamily"))
        plain_lines.append(html.unescape(text))
        return (
            f"<mj-text{_attr_str({'color': color, 'align': align, 'font-size': f'{font_size}px', 'font-family': font_family or None, 'font-weight': '700', 'line-height': f'{font_size + 8}px', 'padding': '4px 0'})}>"
            f"{text}</mj-text>"
        )

    if kind == "RichText":
        raw_html = str(props.get("content") or "<p>Text block</p>")
        interpolated = interpolate_text(raw_html, ctx, escape_html=True)
        safe_html = sanitize_rich_html(interpolated)
        color = _safe_color(props.get("color"), "#334155")
        align = (
            props.get("align")
            if props.get("align") in ("left", "center", "right")
            else "left"
        )
        font_size = _safe_px(props.get("fontSize"), 14, minimum=11, maximum=28)
        font_family = _safe_font_family(props.get("fontFamily"))
        plain_text = html.unescape(_TAG_RE.sub(" ", safe_html)).strip()
        if plain_text:
            plain_lines.append(plain_text)
        return (
            f"<mj-text{_attr_str({'color': color, 'align': align, 'font-size': f'{font_size}px', 'font-family': font_family or None, 'line-height': f'{font_size + 8}px', 'padding': '4px 0'})}>"
            f"{safe_html}</mj-text>"
        )

    if kind == "Button":
        return _render_button_mjml(props, ctx, outlook_vml_buttons, plain_lines)

    if kind == "Image":
        src = _safe_url(
            interpolate_text(str(props.get("src") or ""), ctx, escape_html=False), ""
        )
        alt = interpolate_text(str(props.get("alt") or ""), ctx, escape_html=False)
        href = _safe_url(
            interpolate_text(str(props.get("href") or ""), ctx, escape_html=False), ""
        )
        width = _safe_px(props.get("width"), 552, minimum=24, maximum=640)
        align = (
            props.get("align")
            if props.get("align") in ("left", "center", "right")
            else "center"
        )
        radius = _safe_px(props.get("borderRadius"), 0, minimum=0, maximum=32)
        if not src:
            return '<mj-text color="#94a3b8" font-size="12px" align="center">[Image placeholder — set URL]</mj-text>'
        attrs: dict[str, Any] = {
            "src": src,
            "alt": alt,
            "width": f"{width}px",
            "align": align,
            "border-radius": f"{radius}px" if radius > 0 else None,
            "padding": "6px 0",
        }
        if href:
            attrs["href"] = href
        return f"<mj-image{_attr_str(attrs)} />"

    if kind == "Divider":
        color = _safe_color(props.get("color"), "#e2e8f0")
        thickness = _safe_px(props.get("thickness"), 1, minimum=1, maximum=8)
        return f'<mj-divider border-color="{color}" border-width="{thickness}px" padding="12px 0" />'

    if kind == "Spacer":
        height = _safe_px(props.get("height"), 16, minimum=4, maximum=120)
        return f'<mj-spacer height="{height}px" />'

    if kind == "StatusBadge":
        text = interpolate_text(
            str(props.get("text") or "Verified"), ctx, escape_html=False
        )
        tone = str(props.get("tone") or "auto")
        variant = str(props.get("variant") or "soft")
        surface = str(props.get("surface") or "light")
        icon = str(props.get("icon") or "auto")
        bg_ov = str(props.get("backgroundColor") or "").strip() or None
        fg_ov = str(props.get("color") or "").strip() or None
        align = (
            props.get("align")
            if props.get("align") in ("left", "center", "right")
            else "left"
        )
        plain_lines.append(f"[{text}]")
        pill_html = _render_tag_pill_html(
            text,
            tone=tone,
            variant=variant,
            surface=surface,
            icon=icon,
            bg_override=bg_ov,
            fg_override=fg_ov,
        )
        return f'<mj-text align="{align}" padding="4px 0">{pill_html}</mj-text>'

    if kind == "TagGroupBlock":
        items = props.get("tags") if isinstance(props.get("tags"), list) else []
        default_variant = str(props.get("variant") or "soft")
        surface = str(props.get("surface") or "light")
        align = (
            props.get("align")
            if props.get("align") in ("left", "center", "right")
            else "left"
        )
        gap = _safe_px(props.get("gap"), 8, minimum=2, maximum=24)
        cells: list[str] = []
        tag_texts: list[str] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            t_text = interpolate_text(
                str(item.get("text") or "Tag"), ctx, escape_html=False
            )
            tag_texts.append(f"[{t_text}]")
            pill_html = _render_tag_pill_html(
                t_text,
                tone=str(item.get("tone") or "auto"),
                variant=str(item.get("variant") or default_variant),
                surface=surface,
                icon=str(item.get("icon") or "auto"),
            )
            cells.append(
                f'<td style="padding:2px {gap}px 2px 0;vertical-align:middle;">{pill_html}</td>'
            )
        if tag_texts:
            plain_lines.append(" ".join(tag_texts))
        if not cells:
            return ""
        return (
            f'<mj-text align="{align}" padding="4px 0">'
            f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="{align}" '
            f'style="border-collapse:collapse;"><tr>{"".join(cells)}</tr></table>'
            f"</mj-text>"
        )

    if kind == "DataTableBlock":
        return _render_data_table_mjml(
            props, ctx, rows, cols_meta, table_lookup, plain_lines, warnings
        )

    if kind == "DirectoryTableBlock":
        return _render_directory_table_mjml(
            props, ctx, rows, cols_meta, table_lookup, plain_lines, warnings
        )

    if kind == "LedgerBentoBlock":
        return _render_ledger_bento_mjml(props, ctx, plain_lines)

    if kind == "LedgerTableBlock":
        return _render_ledger_table_mjml(
            props, ctx, rows, cols_meta, table_lookup, plain_lines, warnings
        )

    if kind == "KeyValueCardBlock":
        return _render_kv_card_mjml(props, ctx, rows, plain_lines)

    if kind == "RecordListBlock":
        return _render_record_list_mjml(props, ctx, rows, table_lookup, plain_lines)

    warnings.append(f"Unsupported leaf block '{kind}' skipped.")
    return ""


def _render_section_mjml(
    item: dict[str, Any],
    zones: dict[str, list[dict[str, Any]]],
    ctx: dict[str, Any],
    rows: list[dict[str, Any]],
    cols_meta: list[dict[str, str]],
    table_lookup: Callable[[str], UserTableSpec | None] | None,
    outlook_vml_buttons: bool,
    plain_lines: list[str],
    warnings: list[str],
) -> str:
    kind = str(item.get("type") or "")
    props = dict(item.get("props") or {})
    node_id = str(props.get("id") or "")
    bg = _safe_color(props.get("backgroundColor"), "#ffffff")
    pad_y = _safe_px(props.get("paddingY"), 20, minimum=0, maximum=96)
    pad_x = _safe_px(props.get("paddingX"), 24, minimum=0, maximum=64)
    bg_url = _safe_url(str(props.get("backgroundUrl") or ""), "")
    sec_attrs: dict[str, Any] = {
        "background-color": bg,
        "padding": f"{pad_y}px {pad_x}px",
    }
    if bg_url:
        sec_attrs["background-url"] = bg_url
        sec_attrs["background-size"] = "cover"
        sec_attrs["background-repeat"] = "no-repeat"

    def _children_mjml(children: list[dict[str, Any]]) -> str:
        parts: list[str] = []
        for ch in children:
            ch_type = str(ch.get("type") or "")
            if ch_type in (
                "Section",
                "TwoColumnSection",
                "ThreeColumnSection",
                "HeroBannerPreset",
                "HeaderLogoBarPreset",
                "KpiRowPreset",
                "CapturedTableReportPreset",
                "DirectoryTablePreset",
                "LedgerSummaryPreset",
                "AlertCalloutPreset",
                "FooterPreset",
            ):
                # Flatten nested sections safely since MJML does not allow mj-section inside mj-column
                parts.append(
                    _render_section_mjml(
                        ch,
                        zones,
                        ctx,
                        rows,
                        cols_meta,
                        table_lookup,
                        outlook_vml_buttons,
                        plain_lines,
                        warnings,
                    )
                )
            else:
                parts.append(
                    _render_leaf_mjml(
                        ch,
                        ctx,
                        rows,
                        cols_meta,
                        table_lookup,
                        outlook_vml_buttons,
                        plain_lines,
                        warnings,
                    )
                )
        return "".join(parts)

    if kind in ("TwoColumnSection", "KpiRowPreset", "HeaderLogoBarPreset"):
        col_keys = (
            ("left", "center", "right") if kind == "KpiRowPreset" else ("left", "right")
        )
        widths = (
            ("33.33%", "33.33%", "33.33%") if kind == "KpiRowPreset" else ("50%", "50%")
        )
        cols_mjml: list[str] = []
        for key, width in zip(col_keys, widths, strict=True):
            items = _extract_slot_items(props, key, zones, node_id)
            inner = "".join(
                _render_leaf_mjml(
                    ch,
                    ctx,
                    rows,
                    cols_meta,
                    table_lookup,
                    outlook_vml_buttons,
                    plain_lines,
                    warnings,
                )
                for ch in items
            )
            if kind == "KpiRowPreset":
                cols_mjml.append(
                    f'<mj-column width="{width}" padding="10px 8px" background-color="#ffffff" '
                    f'border="1px solid #e2e8f0" border-radius="8px">{inner}</mj-column>'
                )
            else:
                cols_mjml.append(
                    f'<mj-column width="{width}" padding="0 6px">{inner}</mj-column>'
                )
        return f"<mj-section{_attr_str(sec_attrs)}>{''.join(cols_mjml)}</mj-section>"

    if kind == "ThreeColumnSection":
        cols_mjml = []
        for key in ("col1", "col2", "col3"):
            items = _extract_slot_items(props, key, zones, node_id)
            inner = "".join(
                _render_leaf_mjml(
                    ch,
                    ctx,
                    rows,
                    cols_meta,
                    table_lookup,
                    outlook_vml_buttons,
                    plain_lines,
                    warnings,
                )
                for ch in items
            )
            cols_mjml.append(
                f'<mj-column width="33.33%" padding="0 6px">{inner}</mj-column>'
            )
        return f"<mj-section{_attr_str(sec_attrs)}>{''.join(cols_mjml)}</mj-section>"

    if kind in (
        "Section",
        "HeroBannerPreset",
        "CapturedTableReportPreset",
        "DirectoryTablePreset",
        "LedgerSummaryPreset",
        "AlertCalloutPreset",
        "FooterPreset",
    ):
        items = _extract_slot_items(props, "content", zones, node_id)
        leaf_parts: list[str] = []
        nested_sections: list[str] = []
        for ch in items:
            ch_type = str(ch.get("type") or "")
            if ch_type in (
                "Section",
                "TwoColumnSection",
                "ThreeColumnSection",
                "HeroBannerPreset",
                "HeaderLogoBarPreset",
                "KpiRowPreset",
                "CapturedTableReportPreset",
                "DirectoryTablePreset",
                "LedgerSummaryPreset",
                "AlertCalloutPreset",
                "FooterPreset",
            ):
                nested_sections.append(
                    _render_section_mjml(
                        ch,
                        zones,
                        ctx,
                        rows,
                        cols_meta,
                        table_lookup,
                        outlook_vml_buttons,
                        plain_lines,
                        warnings,
                    )
                )
            else:
                leaf_parts.append(
                    _render_leaf_mjml(
                        ch,
                        ctx,
                        rows,
                        cols_meta,
                        table_lookup,
                        outlook_vml_buttons,
                        plain_lines,
                        warnings,
                    )
                )
        border_left = _safe_color(props.get("accentBorderColor"), "")
        col_style = (
            f"border-left:4px solid {border_left};padding-left:14px;"
            if border_left
            else ""
        )
        col_attrs = {"css-class": "alert-col"} if col_style else {}
        main_sec = (
            f"<mj-section{_attr_str(sec_attrs)}>"
            f"<mj-column{_attr_str(col_attrs)}>{''.join(leaf_parts)}</mj-column>"
            f"</mj-section>"
        )
        return main_sec + "".join(nested_sections)

    # Top-level leaf item automatically wrapped in a clean section
    leaf = _render_leaf_mjml(
        item,
        ctx,
        rows,
        cols_meta,
        table_lookup,
        outlook_vml_buttons,
        plain_lines,
        warnings,
    )
    if not leaf:
        return ""
    return f'<mj-section background-color="#ffffff" padding="12px 24px"><mj-column>{leaf}</mj-column></mj-section>'


def compile_puck_email(
    puck_data: dict[str, Any],
    *,
    table: UserTableSpec | None = None,
    table_lookup: Callable[[str], UserTableSpec | None] | None = None,
    variables: dict[str, Any] | None = None,
    rows_override: list[dict[str, Any]] | None = None,
    outlook_vml_buttons: bool = True,
) -> dict[str, Any]:
    """Serialize PuckData + collected data into MJML and compile via mrml."""
    root_props = dict((puck_data.get("root") or {}).get("props") or {})
    content = list(puck_data.get("content") or [])
    zones = dict(puck_data.get("zones") or {})

    ctx, rows, cols_meta = _build_context(table, variables or {}, rows_override or [])
    warnings: list[str] = []
    plain_lines: list[str] = []

    subject = interpolate_text(
        str(
            root_props.get("subjectTemplate")
            or root_props.get("title")
            or "Collected Data Report"
        ),
        ctx,
        escape_html=False,
    )
    preview_text = interpolate_text(
        str(root_props.get("previewText") or ""),
        ctx,
        escape_html=False,
    )
    canvas_bg = _safe_color(root_props.get("bodyBackgroundColor"), "#f1f5f9")
    canvas_width = _safe_px(
        root_props.get("canvasWidth"), 600, minimum=480, maximum=720
    )
    font_family = _safe_font_family(
        root_props.get("fontFamily"), "Arial, Helvetica, sans-serif"
    )
    text_color = _safe_color(root_props.get("globalTextColor"), "#1e293b")

    sections: list[str] = []
    for item in content:
        if isinstance(item, dict):
            sec = _render_section_mjml(
                item,
                zones,
                ctx,
                rows,
                cols_meta,
                table_lookup,
                outlook_vml_buttons,
                plain_lines,
                warnings,
            )
            if sec:
                sections.append(sec)

    preview_tag = (
        f"<mj-preview>{html.escape(preview_text)}</mj-preview>" if preview_text else ""
    )
    font_tags = _collect_mjml_font_tags(font_family, sections)
    mjml_source = (
        f"<mjml>"
        f"<mj-head>"
        f"{preview_tag}"
        f"{font_tags}"
        f"<mj-attributes>"
        f'<mj-all font-family="{html.escape(font_family, quote=True)}" />'
        f'<mj-text font-family="{html.escape(font_family, quote=True)}" color="{text_color}" font-size="14px" line-height="22px" />'
        f'<mj-button font-family="{html.escape(font_family, quote=True)}" />'
        f"</mj-attributes>"
        f"<mj-style>"
        f"a {{ color: #2563eb; }} "
        f"@media only screen and (max-width:480px) {{ .mobile-full {{ width:100% !important; }} }}"
        f"</mj-style>"
        f"</mj-head>"
        f'<mj-body background-color="{canvas_bg}" width="{canvas_width}px">'
        f"{''.join(sections)}"
        f"</mj-body>"
        f"</mjml>"
    )

    compiled = mrml.to_html(mjml_source)
    return {
        "subject": subject,
        "preview_text": preview_text,
        "mjml": mjml_source,
        "html": compiled.content,
        "text": "\n".join(line for line in plain_lines if line.strip()) or subject,
        "resolved_row_count": len(rows),
        "warnings": warnings,
    }
