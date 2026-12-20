from __future__ import annotations

from typing import Any

from litestar.testing import TestClient
from seed import WEB_HEADERS, execute, member, person, team

from server.app import create_app


def _as(client: TestClient[Any], session_token: str) -> None:
    client.cookies.clear()
    client.cookies["tester_session"] = session_token


def _seed_team() -> dict[str, Any]:
    alice = person("alice@example.com", with_team=False)
    bob = person("bob@example.com", with_team=False)
    carol = person("carol@example.com", with_team=False)
    outsider = person("dave@example.com", with_team=True)

    tid = team("Platform", alice.user_id)
    member(tid, alice.user_id, "owner")
    member(tid, bob.user_id, "member")
    member(tid, carol.user_id, "member")

    execute(
        "UPDATE sessions SET team_id = ? WHERE user_id IN (?, ?, ?)",
        (tid, alice.user_id, bob.user_id, carol.user_id),
    )
    return {
        "team_id": tid,
        "alice": alice,
        "bob": bob,
        "carol": carol,
        "outsider": outsider,
    }


def test_table_per_user_rbac_shares_and_zero_leakage() -> None:
    env = _seed_team()
    alice = env["alice"]
    bob = env["bob"]
    carol = env["carol"]
    outsider = env["outsider"]

    with TestClient(app=create_app()) as client:
        # Alice creates a private Notion Table
        _as(client, alice.session)
        create_res = client.post(
            "/api/tables",
            headers=WEB_HEADERS,
            json={
                "name": "Incident Tracker",
                "visibility": "private",
                "columns": [
                    {"id": "col_title", "name": "Title", "type": "text"},
                    {"id": "col_sev", "name": "Severity", "type": "text"},
                ],
                "rows": [],
            },
        )
        assert create_res.status_code == 201, create_res.text
        table = create_res.json()
        tid = table["id"]
        assert table["effective_permission"] == "owner"
        assert table["can_manage"] is True

        # Zero-leakage: Bob, Carol, and Outsider get 404 (not 403) and don't see it in list
        for u in (bob, carol, outsider):
            _as(client, u.session)
            assert client.get(f"/api/tables/{tid}").status_code == 404
            assert all(t["id"] != tid for t in client.get("/api/tables").json())

        # Alice grants Bob direct 'read' share on the private table
        _as(client, alice.session)
        grant_res = client.post(
            f"/api/tables/{tid}/shares",
            headers=WEB_HEADERS,
            json={"user_id_or_email": "bob@example.com", "permission": "read"},
        )
        assert grant_res.status_code == 200, grant_res.text
        shares = grant_res.json()
        assert len(shares) == 1
        assert shares[0]["email"] == "bob@example.com"
        assert shares[0]["permission"] == "read"

        # Bob can read, cannot write, cannot manage
        _as(client, bob.session)
        bob_tbl = client.get(f"/api/tables/{tid}")
        assert bob_tbl.status_code == 200
        assert bob_tbl.json()["effective_permission"] == "read"
        assert bob_tbl.json()["can_read"] is True
        assert bob_tbl.json()["can_write"] is False
        assert bob_tbl.json()["can_manage"] is False

        assert (
            client.post(
                f"/api/tables/{tid}/rows",
                headers=WEB_HEADERS,
                json={"cells": {"col_title": "Should fail"}},
            ).status_code
            == 403
        )
        assert client.get(f"/api/tables/{tid}/shares").status_code == 403

        # Carol still gets 404
        _as(client, carol.session)
        assert client.get(f"/api/tables/{tid}").status_code == 404

        # Alice upgrades Bob to 'write' and grants Carol 'admin'
        _as(client, alice.session)
        client.post(
            f"/api/tables/{tid}/shares",
            headers=WEB_HEADERS,
            json={"user_id_or_email": "bob@example.com", "permission": "write"},
        )
        client.post(
            f"/api/tables/{tid}/shares",
            headers=WEB_HEADERS,
            json={"user_id_or_email": "carol@example.com", "permission": "admin"},
        )

        # Bob can now write rows & capture, still cannot manage shares
        _as(client, bob.session)
        add_res = client.post(
            f"/api/tables/{tid}/rows",
            headers=WEB_HEADERS,
            json={"cells": {"col_title": "DB Latency", "col_sev": "P2"}},
        )
        assert add_res.status_code == 201, add_res.text
        assert client.get(f"/api/tables/{tid}/shares").status_code == 403

        # Carol (admin share) CAN manage shares and revoke Bob
        _as(client, carol.session)
        carol_shares = client.get(f"/api/tables/{tid}/shares")
        assert carol_shares.status_code == 200
        assert len(carol_shares.json()) == 2

        rev_res = client.delete(
            f"/api/tables/{tid}/shares/{bob.user_id}", headers=WEB_HEADERS
        )
        assert rev_res.status_code == 200, rev_res.text
        assert len(rev_res.json()) == 1

        # Bob loses access immediately (404 zero-leakage)
        _as(client, bob.session)
        assert client.get(f"/api/tables/{tid}").status_code == 404

        # Alice updates general visibility to team read; Bob regains read access
        _as(client, alice.session)
        upd_vis = client.put(
            f"/api/tables/{tid}/sharing",
            headers=WEB_HEADERS,
            json={"visibility": "team", "team_access": "read"},
        )
        assert upd_vis.status_code == 200, upd_vis.text
        assert upd_vis.json()["visibility"] == "team"
        assert upd_vis.json()["team_access"] == "read"

        _as(client, bob.session)
        bob_team_tbl = client.get(f"/api/tables/{tid}")
        assert bob_team_tbl.status_code == 200
        assert bob_team_tbl.json()["effective_permission"] == "read"
        assert bob_team_tbl.json()["can_write"] is False

        # Outsider still gets 404
        _as(client, outsider.session)
        assert client.get(f"/api/tables/{tid}").status_code == 404
