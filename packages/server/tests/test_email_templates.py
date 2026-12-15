import sqlite3
import uuid
from pathlib import Path

from litestar.testing import TestClient
from seed import person, sign_in

from server.app import create_app
from server.email_templates.mjml_serializer import compile_puck_email
from server.tables.schemas import TableColumnSpec, TableRowSpec, UserTableSpec


def test_compile_puck_email_with_table_and_outlook_vml() -> None:
    table = UserTableSpec(
        id="tbl_1",
        owner_user_id="usr_1",
        name="Orders",
        description="Captured API orders",
        columns=[
            TableColumnSpec(id="col_order", name="order_id", type="text"),
            TableColumnSpec(id="col_status", name="status", type="status"),
            TableColumnSpec(id="col_amount", name="amount", type="number"),
        ],
        rows=[
            TableRowSpec(
                id="r1",
                cells={
                    "col_order": "ORD-101<script>alert(1)</script>",
                    "col_status": "confirmed",
                    "col_amount": 149.5,
                },
                created_at="2026-12-13T00:00:00Z",
                updated_at="2026-12-13T00:00:00Z",
            )
        ],
        created_at=1,
        updated_at=1,
    )

    puck_data = {
        "root": {
            "props": {
                "subjectTemplate": "Report: {{table.name}} ({{table.row_count}} rows)",
                "previewText": "Summary for {{table.name}}",
                "bodyBackgroundColor": "#f1f5f9",
                "canvasWidth": 600,
                "fontFamily": "Arial, Helvetica, sans-serif",
            }
        },
        "content": [
            {
                "type": "CapturedTableReportPreset",
                "props": {
                    "id": "sec-1",
                    "backgroundColor": "#ffffff",
                    "paddingY": 24,
                    "paddingX": 24,
                    "content": [
                        {
                            "type": "Heading",
                            "props": {
                                "id": "h-1",
                                "text": "{{table.name}} Digest",
                                "level": "h2",
                                "color": "#0f172a",
                            },
                        },
                        {
                            "type": "RichText",
                            "props": {
                                "id": "rt-1",
                                "content": "<p>Total captured: <strong>{{table.row_count}}</strong></p><script>bad()</script>",
                            },
                        },
                        {
                            "type": "DataTableBlock",
                            "props": {
                                "id": "dt-1",
                                "columns": [
                                    {"key": "order_id", "label": "Order", "align": "left", "format": "text"},
                                    {"key": "status", "label": "Status", "align": "left", "format": "status_pill"},
                                    {"key": "amount", "label": "Amount", "align": "right", "format": "currency"},
                                ],
                                "maxRows": 25,
                                "striped": True,
                            },
                        },
                        {
                            "type": "Button",
                            "props": {
                                "id": "btn-1",
                                "label": "View Orders",
                                "href": "https://example.com/orders",
                                "backgroundColor": "#2563eb",
                                "borderRadius": 8,
                            },
                        },
                    ],
                },
            }
        ],
    }

    out = compile_puck_email(puck_data, table=table, outlook_vml_buttons=True)
    assert out["subject"] == "Report: Orders (1 rows)"
    assert out["resolved_row_count"] == 1
    assert "if mso | IE" in out["html"]
    assert "v:roundrect" in out["html"]
    assert "$149.50" in out["html"]
    assert "confirmed" in out["html"]
    assert "<script>" not in out["html"]
    assert "ORD-101&lt;script&gt;alert(1)&lt;/script&gt;" in out["html"]


def test_email_templates_migration_sql_is_valid() -> None:
    sql_path = (
        Path(__file__).resolve().parents[1]
        / "src"
        / "server"
        / "database"
        / "migrations"
        / "0035_email_templates.sql"
    )
    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE users (id TEXT PRIMARY KEY)")
    conn.execute("CREATE TABLE teams (id TEXT PRIMARY KEY)")
    conn.executescript(sql_path.read_text(encoding="utf-8"))
    cols = [r[1] for r in conn.execute("PRAGMA table_info(email_templates)").fetchall()]
    assert "puck_data_json" in cols
    assert "default_table_ref" in cols


def test_email_templates_end_to_end_crud_and_table_render() -> None:
    app = create_app()
    owner = person(f"email-builder-{uuid.uuid4().hex}@mcp.test")

    with TestClient(app=app) as client:
        sign_in(client, owner)
        headers = {
            "X-Tester-Client": "web",
            "Content-Type": "application/json",
            "Origin": app.state.settings.origin,
        }

        # 1. Capture records into a table
        cap = client.post(
            "/api/tables/capture",
            headers=headers,
            json={
                "table": "Orders",
                "records": [
                    {"order_id": "ORD-901", "status": "confirmed", "amount": 250.0},
                    {"order_id": "ORD-902", "status": "pending", "amount": 99.5},
                ],
            },
        )
        assert cap.status_code == 201

        puck_data = {
            "root": {
                "props": {
                    "subjectTemplate": "Digest for {{table.name}} ({{table.row_count}})",
                    "previewText": "Summary preview",
                }
            },
            "content": [
                {
                    "type": "DataTableBlock",
                    "props": {
                        "id": "dt-1",
                        "tableRef": "Orders",
                        "columns": [
                            {"key": "order_id", "label": "Order", "align": "left", "format": "text"},
                            {"key": "status", "label": "Status", "align": "left", "format": "status_pill"},
                            {"key": "amount", "label": "Total", "align": "right", "format": "currency"},
                        ],
                    },
                },
                {
                    "type": "KeyValueCardBlock",
                    "props": {
                        "id": "kv-1",
                        "title": "Top Summary",
                        "items": [{"label": "Table", "value": "{{table.name}}"}],
                    },
                },
                {
                    "type": "RecordListBlock",
                    "props": {
                        "id": "rl-1",
                        "tableRef": "Orders",
                        "titleField": "order_id",
                        "subtitleField": "status",
                    },
                },
            ],
        }

        # 2. Save template
        saved = client.post(
            "/api/email-templates",
            headers=headers,
            json={
                "name": "Orders Digest",
                "puck_data": puck_data,
                "default_table_ref": "Orders",
            },
        )
        assert saved.status_code == 201
        tpl_id = saved.json()["id"]

        # 3. List templates
        listed = client.get("/api/email-templates", headers=headers)
        assert listed.status_code == 200
        assert any(t["id"] == tpl_id for t in listed.json())

        # 4. Render with real table data
        rendered = client.post(
            "/api/email-templates/render",
            headers=headers,
            json={"puck_data": puck_data, "table_ref": "Orders"},
        )
        assert rendered.status_code == 201
        body = rendered.json()
        assert body["subject"] == "Digest for Orders (2)"
        assert body["resolved_row_count"] == 2
        assert "ORD-901" in body["html"]
        assert "$250.00" in body["html"]
        assert "if mso | IE" in body["html"]

        # 5. Send returns explicit 400 when SMTP isn't configured in test env
        send_res = client.post(
            "/api/email-templates/send",
            headers=headers,
            json={"template_id": tpl_id, "to": ["ops@example.com"]},
        )
        assert send_res.status_code == 400

        # 6. Delete template
        deleted = client.delete(f"/api/email-templates/{tpl_id}", headers=headers)
        assert deleted.status_code == 204


def test_compile_all_prebuilt_sections_and_presets() -> None:
    puck_data = {
        "root": {
            "props": {
                "subjectTemplate": "All Sections Check",
                "previewText": "Preview line",
                "canvasWidth": 600,
            }
        },
        "content": [
            {
                "type": "HeaderLogoBarPreset",
                "props": {
                    "id": "h1",
                    "backgroundColor": "#0f172a",
                    "left": [{"type": "Heading", "props": {"id": "hb", "text": "Brand", "level": "h3", "color": "#fff"}}],
                    "right": [{"type": "RichText", "props": {"id": "hd", "content": "<p>{{now}}</p>", "color": "#94a3b8"}}],
                },
            },
            {
                "type": "HeroBannerPreset",
                "props": {
                    "id": "hero",
                    "backgroundColor": "#1e293b",
                    "content": [
                        {"type": "StatusBadge", "props": {"id": "sb", "text": "PASSED"}},
                        {"type": "Heading", "props": {"id": "hh", "text": "Hero", "level": "h1", "color": "#fff"}},
                        {"type": "Button", "props": {"id": "btn", "label": "Open", "href": "https://example.com", "borderRadius": 6}},
                    ],
                },
            },
            {
                "type": "KpiRowPreset",
                "props": {
                    "id": "kpi",
                    "backgroundColor": "#f8fafc",
                    "left": [{"type": "Heading", "props": {"id": "k1", "text": "{{table.row_count}}", "level": "h3"}}],
                    "center": [{"type": "Heading", "props": {"id": "k2", "text": "99%", "level": "h2"}}],
                    "right": [{"type": "Heading", "props": {"id": "k3", "text": "Ready", "level": "h2"}}],
                },
            },
            {
                "type": "AlertCalloutPreset",
                "props": {
                    "id": "alert",
                    "backgroundColor": "#eff6ff",
                    "accentBorderColor": "#2563eb",
                    "content": [{"type": "RichText", "props": {"id": "ap", "content": "<p>Alert text</p>"}}],
                },
            },
            {
                "type": "FooterPreset",
                "props": {
                    "id": "ftr",
                    "backgroundColor": "#f8fafc",
                    "content": [
                        {"type": "Divider", "props": {"id": "dv"}},
                        {"type": "Spacer", "props": {"id": "sp", "height": 12}},
                        {"type": "RichText", "props": {"id": "ft", "content": "<p>Footer</p>"}},
                    ],
                },
            },
        ],
    }
    out = compile_puck_email(puck_data)
    assert out["warnings"] == []
    assert "Brand" in out["html"]
    assert "PASSED" in out["html"]
    assert "v:roundrect" in out["html"]
    assert "Alert text" in out["html"]
    assert "Footer" in out["html"]


def test_compile_directory_table_format() -> None:
    puck_data = {
        "root": {"props": {"subjectTemplate": "User Directory", "canvasWidth": 640}},
        "content": [
            {
                "type": "DirectoryTablePreset",
                "props": {
                    "id": "dir-sec",
                    "backgroundColor": "#f8fafc",
                    "content": [
                        {
                            "type": "DirectoryTableBlock",
                            "props": {
                                "id": "dir-1",
                                "title": "All Users",
                                "actionLabel": "View Directory",
                                "actionHref": "https://example.com/users",
                                "columns": [
                                    {
                                        "key": "name",
                                        "label": "User Details",
                                        "secondaryKey": "email",
                                        "format": "user_profile",
                                    },
                                    {"key": "ip_address", "label": "IP Address", "format": "mono"},
                                    {"key": "email_status", "label": "Email Status", "format": "verified_pill"},
                                    {"key": "account_status", "label": "Account Status", "format": "outline_status_pill"},
                                    {"key": "registered", "label": "Registered", "format": "date"},
                                ],
                            },
                        }
                    ],
                },
            }
        ],
    }
    rows = [
        {
            "name": "Vernon Rolfson",
            "email": "serenity@example.com",
            "ip_address": "19.4.206.172",
            "email_status": "Verified",
            "account_status": "Active",
            "registered": "January 16, 2026",
        },
        {
            "name": "Tamara Ritchie<script>",
            "email": "benjamin@example.com",
            "ip_address": "147.5.226.79",
            "email_status": "Unverified",
            "account_status": "Inactive",
            "registered": "October 31, 2026",
        },
    ]
    out = compile_puck_email(puck_data, rows_override=rows)
    assert out["warnings"] == []
    assert out["resolved_row_count"] == 2
    assert "Vernon Rolfson" in out["html"]
    assert "serenity@example.com" in out["html"]
    assert "19.4.206.172" in out["html"]
    assert "Verified" in out["html"]
    assert "Active" in out["html"]
    assert "Unverified" in out["html"]
    assert "Inactive" in out["html"]
    assert "<script>" not in out["html"]
    assert "if mso | IE" in out["html"]


def test_compile_semantic_tag_variants_and_tag_group() -> None:
    puck_data = {
        "root": {"props": {"subjectTemplate": "Tag Variants", "canvasWidth": 600}},
        "content": [
            {
                "type": "Section",
                "props": {
                    "id": "sec-dark",
                    "backgroundColor": "#09090b",
                    "content": [
                        {
                            "type": "StatusBadge",
                            "props": {
                                "id": "sb-solid",
                                "text": "Blocked",
                                "tone": "red",
                                "variant": "solid",
                                "surface": "dark",
                                "icon": "block",
                            },
                        },
                        {
                            "type": "TagGroupBlock",
                            "props": {
                                "id": "tg-1",
                                "variant": "outlined",
                                "surface": "dark",
                                "tags": [
                                    {"text": "Verified", "tone": "indigo", "variant": "soft", "icon": "check"},
                                    {"text": "Active", "tone": "green", "variant": "outlined", "icon": "check"},
                                    {"text": "Inactive", "tone": "neutral", "variant": "outlined", "icon": "minus"},
                                    {"text": "Unverified", "tone": "amber", "variant": "solid", "icon": "spinner"},
                                ],
                            },
                        },
                    ],
                },
            }
        ],
    }
    out = compile_puck_email(puck_data)
    assert out["warnings"] == []
    assert "Blocked" in out["html"]
    assert "#dc2626" in out["html"]
    assert "#1e1b4b" in out["html"]
    assert "#052e16" in out["html"]
    assert "#ea580c" in out["html"]
    assert "if mso | IE" in out["html"]


def test_compile_ledger_bento_and_dark_table() -> None:
    puck_data = {
        "root": {
            "props": {
                "subjectTemplate": "FY 2026 Ledger ({{table.row_count}})",
                "bodyBackgroundColor": "#09090b",
                "canvasWidth": 640,
            }
        },
        "content": [
            {
                "type": "LedgerSummaryPreset",
                "props": {
                    "id": "ldg-sec",
                    "backgroundColor": "#111111",
                    "content": [
                        {
                            "type": "LedgerBentoBlock",
                            "props": {
                                "id": "bento-1",
                                "primaryLabel": "GROSS OPERATING OUTFLOW",
                                "primaryTag": "Receipts ({{table.row_count}})",
                                "primaryValue": "US$ 711,862",
                                "leftLabel": "GROSS OPERATING INFLOW",
                                "leftValue": "{{table.row_count}}",
                                "rightLabel": "RECONCILED",
                                "rightValue": "5",
                            },
                        },
                        {
                            "type": "LedgerTableBlock",
                            "props": {
                                "id": "ldg-tbl-1",
                                "title": "LEDGER ENTRIES",
                                "badgeText": "ENTRIES ({{table.row_count}})",
                                "columns": [
                                    {"key": "entry_id", "label": "ENTRY", "format": "mono"},
                                    {"key": "status", "label": "STATUS", "format": "tag_soft"},
                                    {"key": "amount", "label": "AMOUNT", "align": "right", "format": "currency"},
                                ],
                            },
                        },
                    ],
                },
            }
        ],
    }
    rows = [
        {"entry_id": "LDG-096", "status": "Verified", "amount": 21200},
        {"entry_id": "LDG-095", "status": "Blocked", "amount": 3190},
    ]
    out = compile_puck_email(puck_data, rows_override=rows)
    assert out["warnings"] == []
    assert out["subject"] == "FY 2026 Ledger (2)"
    assert "#f0ef56" in out["html"]
    assert "#fdb5e4" in out["html"]
    assert "#ff5a26" in out["html"]
    assert "LDG-096" in out["html"]
    assert "$21,200.00" in out["html"]
    assert "if mso | IE" in out["html"]


def test_compile_multiple_webfonts_and_block_overrides() -> None:
    puck_data = {
        "root": {
            "props": {
                "subjectTemplate": "Multi-Font Check",
                "fontFamily": "'Inter', 'Segoe UI', Arial, sans-serif",
            }
        },
        "content": [
            {
                "type": "Section",
                "props": {
                    "id": "s1",
                    "content": [
                        {
                            "type": "RichText",
                            "props": {
                                "id": "rt0",
                                "content": "<p>Inherited root Inter copy</p>",
                            },
                        },
                        {
                            "type": "Heading",
                            "props": {
                                "id": "h1",
                                "text": "Serif Headline",
                                "fontFamily": "'Merriweather', Georgia, serif",
                            },
                        },
                        {
                            "type": "RichText",
                            "props": {
                                "id": "rt1",
                                "content": "<p>Monospace note</p>",
                                "fontFamily": "'JetBrains Mono', Consolas, 'Courier New', monospace",
                            },
                        },
                        {
                            "type": "Button",
                            "props": {
                                "id": "b1",
                                "label": "Space Button",
                                "href": "https://example.com",
                                "fontFamily": "'Space Grotesk', Arial, Helvetica, sans-serif",
                            },
                        },
                    ],
                },
            }
        ],
    }
    out = compile_puck_email(puck_data)
    assert out["warnings"] == []
    assert '<mj-font name="Inter"' in out["mjml"]
    assert '<mj-font name="Merriweather"' in out["mjml"]
    assert '<mj-font name="JetBrains Mono"' in out["mjml"]
    assert '<mj-font name="Space Grotesk"' in out["mjml"]
    assert "Inter" in out["html"]
    assert "Merriweather" in out["html"]
    assert "JetBrains Mono" in out["html"]
    assert "Space Grotesk" in out["html"]


