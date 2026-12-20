from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import httpx
import pytest
from litestar.testing import TestClient
from seed import execute, member, person, team

from server.app import create_app
from server.auth.actor import Actor
from server.auth.service import ALLOWED_ACCESS_TOKEN_SCOPES

SDK_DIR = str(
    Path(__file__).resolve().parents[1] / "src" / "server" / "notebooks" / "sdk"
)
if SDK_DIR not in sys.path:
    sys.path.insert(0, SDK_DIR)

import tester  # noqa: E402


class _TestClientTransport(httpx.BaseTransport):
    """Bridges synchronous `tester` SDK httpx calls directly to Litestar's TestClient."""

    def __init__(self, test_client: TestClient[Any]) -> None:
        self._client = test_client

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        path = request.url.raw_path.decode("ascii")
        resp = self._client.request(
            request.method,
            path,
            headers=dict(request.headers),
            content=request.content,
        )
        return httpx.Response(
            status_code=resp.status_code,
            headers=resp.headers,
            content=resp.content,
            request=request,
        )


def _seed_team() -> dict[str, Any]:
    alice = person("alice@example.com", with_team=False)
    bob = person("bob@example.com", with_team=False)
    tid = team("SDK Team", alice.user_id)
    member(tid, alice.user_id, "owner")
    member(tid, bob.user_id, "member")
    execute(
        "UPDATE sessions SET team_id = ? WHERE user_id IN (?, ?)",
        (tid, alice.user_id, bob.user_id),
    )
    return {"alice": alice, "bob": bob, "team_id": tid}


def test_tester_sdk_tables_rbac_sequences_datasets_and_interop() -> None:
    env = _seed_team()
    alice = env["alice"]
    bob = env["bob"]
    tid = env["team_id"]

    app = create_app()
    with TestClient(app=app) as client:
        nb_svc = app.state.notebooks
        alice_actor = Actor(
            user_id=alice.user_id,
            email=alice.email,
            full_name="Alice",
            platform_role="member",
            team_id=tid,
            team_role="owner",
            credential="access_token",
            credential_id="test_alice",
            scopes=ALLOWED_ACCESS_TOKEN_SCOPES,
        )
        bob_actor = Actor(
            user_id=bob.user_id,
            email=bob.email,
            full_name="Bob",
            platform_role="member",
            team_id=tid,
            team_role="member",
            credential="access_token",
            credential_id="test_bob",
            scopes=ALLOWED_ACCESS_TOKEN_SCOPES,
        )
        alice_tok = nb_svc.supervisor.register_ephemeral_token(alice_actor)
        bob_tok = nb_svc.supervisor.register_ephemeral_token(bob_actor)
        transport = _TestClientTransport(client)

        try:
            tester.configure(
                api_url="http://127.0.0.1:8787",
                token=alice_tok,
                transport=transport,
            )

            # 1. Identity & built-in documentation
            me = tester.whoami()
            assert me["user"]["email"] == "alice@example.com"
            doc_overview = tester.help()
            assert "tester.tables" in doc_overview
            assert "tester.packages" in doc_overview
            assert "tester.interop" in doc_overview
            assert doc_overview._repr_markdown_() == str(doc_overview)
            assert "grant_share" in tester.docs("tables")

            # 2. Notion Tables DB CRUD + Capture + Export + RBAC via SDK
            tbl = tester.tables.create(
                "SDK Orders",
                description="Created from Marimo SDK",
                visibility="private",
            )
            cap = tbl.capture(
                [
                    {"order_id": "ORD-1", "amount": 42.5, "paid": True},
                    {"order_id": "ORD-2", "amount": 99.0, "paid": False},
                ],
                upsert_by="order_id",
            )
            assert cap.inserted == 2
            assert cap.total_rows == 2

            rows_dicts = tbl.to_dicts()
            assert len(rows_dicts) == 2
            assert {r["order_id"] for r in rows_dicts} == {"ORD-1", "ORD-2"}

            csv_exp = tbl.export("csv")
            assert "ORD-1" in csv_exp.content
            assert csv_exp.row_count == 2

            # 3. Sequence + Interop allocate_and_capture -> Notion Table
            seq = tester.sequences.create("TKT", prefix="TKT-", padding=3)
            assert seq["name"] == "TKT"
            seq_cap = tester.interop.allocate_and_capture(
                "TKT",
                "SDK Tickets",
                [{"summary": "Fix auth"}, {"summary": "Add charts"}],
                id_column="ticket_id",
            )
            assert seq_cap.inserted == 2
            tkt_tbl = tester.tables.get("SDK Tickets")
            tkt_ids = {r["ticket_id"] for r in tkt_tbl.to_dicts()}
            assert tkt_ids == {"TKT-001", "TKT-002"}

            # 4. Interop: Table -> Dataset -> Table round-trip
            ds = tester.interop.table_to_dataset(tbl.id, "Orders Dataset")
            assert ds["name"] == "Orders Dataset"
            ds_full = tester.datasets.get(ds["id"])
            assert len(ds_full["rows"]) == 2

            re_cap = tester.interop.dataset_to_table(
                ds["id"], "SDK Orders Archive", upsert_by="order_id"
            )
            assert re_cap.inserted == 2

            # 5. QueryResult.to_table() fluent interop
            qr = tester.QueryResult(
                kind="rows",
                columns=[{"name": "svc"}, {"name": "ok"}],
                rows=[["api", True], ["worker", True]],
                rows_affected=None,
                truncated=False,
                duration_ms=5,
            )
            qr_cap = qr.to_table("Health Checks", upsert_by="svc")
            assert qr_cap.inserted == 2

            # 6. Packages check via SDK
            checks = tester.packages.check("server", "polars")
            assert checks[0].status == "blocked"

            # 7. RBAC enforcement across users via SDK
            # Bob cannot see Alice's private table yet
            tester.configure(
                api_url="http://127.0.0.1:8787",
                token=bob_tok,
                transport=transport,
            )
            with pytest.raises(tester.TesterAPIError) as exc_info:
                tester.tables.get(tbl.id)
            assert exc_info.value.status_code == 404

            # Alice shares table with Bob (read-only)
            tester.configure(
                api_url="http://127.0.0.1:8787",
                token=alice_tok,
                transport=transport,
            )
            shares = tbl.grant_share("bob@example.com", permission="read")
            assert len(shares) == 1
            assert shares[0].permission == "read"

            # Bob can read via SDK, blocked from writing (403)
            tester.configure(
                api_url="http://127.0.0.1:8787",
                token=bob_tok,
                transport=transport,
            )
            bob_tbl = tester.tables.get(tbl.id)
            assert bob_tbl.effective_permission == "read"
            assert bob_tbl.can_write is False
            assert len(bob_tbl.to_dicts()) == 2
            with pytest.raises(tester.TesterAPIError) as write_err:
                bob_tbl.capture([{"order_id": "ORD-3", "amount": 10.0}])
            assert write_err.value.status_code == 403

            # 8. MCP platform tools list via SDK
            mcp_tools = tester.tools.list()
            tool_names = {t["name"] for t in mcp_tools}
            assert "grant_table_share" in tool_names
            assert "list_table_shares" in tool_names
            assert "update_table_sharing" in tool_names
        finally:
            tester.reset_config()
            nb_svc.supervisor.revoke_ephemeral_token(alice_tok)
            nb_svc.supervisor.revoke_ephemeral_token(bob_tok)
