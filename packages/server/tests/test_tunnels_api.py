import time
from typing import Any

import asyncssh
import uuid_utils
from litestar.testing import TestClient
from ssh_lab import SshLab, private_key_text

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
    "content-type": "application/json",
}


class Person:
    def __init__(
        self, user_id: str, email: str, session: str, team_id: str | None
    ) -> None:
        self.user_id = user_id
        self.email = email
        self.session = session
        self.team_id = team_id


def _now() -> int:
    return int(time.time() * 1000)


def _execute(sql: str, params: tuple[Any, ...]) -> None:
    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            conn.cursor().execute(sql, params)
    finally:
        conn.close()


def _team(name: str, created_by: str) -> str:
    team_id = str(uuid_utils.uuid7())
    _execute(
        """
        INSERT INTO teams (id, name, description, status, join_policy, allowed_domains,
          created_by, created_at)
        VALUES (?, ?, '', 'active', 'request', '', ?, ?)
        """,
        (team_id, name, created_by, _now()),
    )
    return team_id


def _member(team_id: str, user_id: str, role: str) -> None:
    _execute(
        "INSERT INTO team_members (team_id, user_id, role, status, created_at) "
        "VALUES (?, ?, ?, 'active', ?)",
        (team_id, user_id, role, _now()),
    )


def _person(
    email: str, *, platform_role: str = "member", team_id: str | None = None
) -> Person:
    user_id = str(uuid_utils.uuid7())
    now = _now()
    _execute(
        "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) VALUES (1, ?, ?)",
        (now, now),
    )
    _execute(
        """
        INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?)
        """,
        (user_id, email, email.split("@")[0].title(), platform_role, now, now),
    )
    session = "tst_sess_" + str(uuid_utils.uuid7()).replace("-", "")
    _execute(
        """
        INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures,
          created_at, last_seen_at, expires_at)
        VALUES (?, ?, 'full', ?, ?, 0, ?, ?, ?)
        """,
        (
            str(uuid_utils.uuid7()),
            hash_token(session),
            user_id,
            team_id,
            now,
            now,
            now + 86_400_000,
        ),
    )
    return Person(user_id, email, session, team_id)


def _token(person: Person, team_id: str, scopes: str) -> str:
    secret = "tst_at_" + str(uuid_utils.uuid7()).replace("-", "")
    now = _now()
    _execute(
        """
        INSERT INTO access_tokens (id, user_id, team_id, name, token_hash, token_prefix,
          scopes, created_at, expires_at)
        VALUES (?, ?, ?, 'cli', ?, ?, ?, ?, ?)
        """,
        (
            str(uuid_utils.uuid7()),
            person.user_id,
            team_id,
            hash_token(secret),
            secret[:12],
            scopes,
            now,
            now + 86_400_000,
        ),
    )
    return secret


def _as(client: TestClient[Any], person: Person) -> None:
    client.cookies.clear()
    client.cookies["tester_session"] = person.session


def _create_platform_tunnel(
    client: TestClient[Any], lab: SshLab
) -> tuple[str, int, dict[str, Any]]:
    echo_port = lab.echo()
    client_key = asyncssh.generate_private_key("ssh-ed25519")
    inner = lab.bastion(
        authorized_keys=[client_key], permit_open={("127.0.0.1", echo_port)}
    )
    outer = lab.bastion(password="pw", permit_open={("127.0.0.1", inner.port)})
    hops: list[dict[str, Any]] = [
        {
            "host": "127.0.0.1",
            "port": outer.port,
            "username": "tunnel",
            "authMethod": "password",
            "password": "pw",
        },
        {
            "host": "127.0.0.1",
            "port": inner.port,
            "username": "tunnel",
            "authMethod": "key",
            "privateKey": private_key_text(client_key),
        },
    ]

    check = client.post("/api/tunnels/check", json={"hops": hops}, headers=WEB_HEADERS)
    assert check.status_code == 200, check.text
    first = check.json()["hops"]
    assert first[0]["status"] == "host_key_unverified"
    assert first[0]["fingerprint"] == outer.fingerprint
    hops[0]["hostKey"] = first[0]["hostKey"]

    check = client.post("/api/tunnels/check", json={"hops": hops}, headers=WEB_HEADERS)
    second = check.json()["hops"]
    assert [hop["status"] for hop in second] == ["ok", "host_key_unverified"]
    hops[1]["hostKey"] = second[1]["hostKey"]

    check = client.post(
        "/api/tunnels/check",
        json={"hops": hops, "targetHost": "127.0.0.1", "targetPort": echo_port},
        headers=WEB_HEADERS,
    )
    body = check.json()
    assert body["ok"] is True, body
    assert body["target"]["status"] == "ok"

    unacknowledged = client.post(
        "/api/tunnels", json={"name": "Prod jump", "hops": hops}, headers=WEB_HEADERS
    )
    assert unacknowledged.status_code == 400
    assert unacknowledged.json()["error"]["code"] == "tunnel.invalid_request"

    created = client.post(
        "/api/tunnels",
        json={"name": "Prod jump", "hops": hops, "acknowledgeSharedIdentity": True},
        headers=WEB_HEADERS,
    )
    assert created.status_code == 201, created.text
    tunnel = created.json()["tunnel"]
    assert tunnel["ownerTeamId"] is None
    assert '"pw"' not in created.text and "PRIVATE KEY" not in created.text
    return tunnel["id"], echo_port, tunnel


def test_platform_tunnel_request_and_approval_flow(ssh_lab: SshLab) -> None:
    admin = _person("admin@test.local", platform_role="admin")
    team_id = _team("Payments", admin.user_id)
    loner = _person("loner@test.local")
    teammate = _person("mate@test.local", team_id=team_id)
    _member(team_id, teammate.user_id, "member")

    with TestClient(app=create_app()) as client:
        _as(client, teammate)
        denied = client.post(
            "/api/tunnels",
            json={
                "name": "Mine",
                "hops": [
                    {"host": "10.0.0.1", "username": "x", "authMethod": "password"}
                ],
                "acknowledgeSharedIdentity": True,
            },
            headers=WEB_HEADERS,
        )
        assert denied.status_code == 403

        _as(client, admin)
        tunnel_id, echo_port, _ = _create_platform_tunnel(client, ssh_lab)

        hop_check = client.post(
            f"/api/tunnels/{tunnel_id}/check",
            json={"hopPosition": 1},
            headers=WEB_HEADERS,
        )
        assert hop_check.status_code == 200, hop_check.text
        assert hop_check.json()["ok"] is True
        assert len(hop_check.json()["hops"]) == 1
        assert hop_check.json()["hops"][0]["connectionMs"] >= 0

        invalid_hop = client.post(
            f"/api/tunnels/{tunnel_id}/check",
            json={"hopPosition": 99},
            headers=WEB_HEADERS,
        )
        assert invalid_hop.status_code == 400
        assert invalid_hop.json()["error"]["code"] == "tunnel.hop_not_found"

        loopback_member = client.post(
            f"/api/tunnels/{tunnel_id}/targets",
            json={
                "name": "Echo",
                "protocol": "tcp",
                "targetHost": "169.254.169.254",
                "targetPort": 80,
                "requestPolicy": "everyone",
            },
            headers=WEB_HEADERS,
        )
        assert loopback_member.status_code == 400
        assert loopback_member.json()["error"]["code"] == "tunnel.target_blocked"

        target = client.post(
            f"/api/tunnels/{tunnel_id}/targets",
            json={
                "name": "Echo",
                "environment": "prod",
                "protocol": "tcp",
                "targetHost": "127.0.0.1",
                "targetPort": echo_port,
                "requestPolicy": "everyone",
                "allowBastionLoopback": True,
            },
            headers=WEB_HEADERS,
        )
        assert target.status_code == 201, target.text
        target_id = target.json()["target"]["id"]
        assert target.json()["target"]["availableAccess"] == ["write"]

        admin_probe = client.post(
            f"/api/tunnel-targets/{target_id}/probe", json={}, headers=WEB_HEADERS
        )
        assert admin_probe.status_code == 200, admin_probe.text
        assert admin_probe.json()["ok"] is True

        _as(client, loner)
        listing = client.get("/api/targets").json()
        assert [item["id"] for item in listing["targets"]] == [target_id]
        assert listing["targets"][0]["effectiveAccess"] is None
        assert listing["targets"][0]["canRequest"] is True
        assert "targetHost" not in listing["targets"][0]

        blocked = client.post(
            f"/api/tunnel-targets/{target_id}/probe", json={}, headers=WEB_HEADERS
        )
        assert blocked.status_code == 403
        assert blocked.json()["error"]["code"] == "tunnel.access_required"

        assert client.get(f"/api/tunnels/{tunnel_id}").status_code == 404

        requested = client.post(
            f"/api/tunnel-targets/{target_id}/access-requests",
            json={
                "access": "write",
                "reason": "Investigate incident 42",
                "durationDays": 7,
            },
            headers=WEB_HEADERS,
        )
        assert requested.status_code == 201, requested.text
        request_id = requested.json()["request"]["id"]

        duplicate = client.post(
            f"/api/tunnel-targets/{target_id}/access-requests",
            json={"access": "write", "reason": "Again"},
            headers=WEB_HEADERS,
        )
        assert duplicate.status_code == 409

        self_review = client.post(
            f"/api/tunnel-access-requests/{request_id}/review",
            json={"action": "approve"},
            headers=WEB_HEADERS,
        )
        assert self_review.status_code in (403, 404)

        _as(client, teammate)
        assert client.get("/api/tunnel-access-requests").json()["requests"] == []
        assert (
            client.post(
                f"/api/tunnel-access-requests/{request_id}/review",
                json={"action": "approve"},
                headers=WEB_HEADERS,
            ).status_code
            == 404
        )

        _as(client, admin)
        queue = client.get("/api/tunnel-access-requests").json()["requests"]
        assert [item["id"] for item in queue] == [request_id]
        assert client.get("/api/targets").json()["pendingReviews"] == 1

        longer = client.post(
            f"/api/tunnel-access-requests/{request_id}/review",
            json={"action": "approve", "durationDays": 30},
            headers=WEB_HEADERS,
        )
        assert longer.status_code == 400

        approved = client.post(
            f"/api/tunnel-access-requests/{request_id}/review",
            json={"action": "approve", "durationDays": 1, "note": "One day only"},
            headers=WEB_HEADERS,
        )
        assert approved.status_code == 200, approved.text
        assert approved.json()["request"]["status"] == "approved"

        _as(client, loner)
        mine = client.get("/api/targets").json()["targets"][0]
        assert mine["effectiveAccess"] == "write"
        assert mine["accessExpiresAt"] is not None
        probe = client.post(
            f"/api/tunnel-targets/{target_id}/probe", json={}, headers=WEB_HEADERS
        )
        assert probe.status_code == 200, probe.text
        assert probe.json()["ok"] is True

        _as(client, admin)
        access = client.get(f"/api/tunnel-targets/{target_id}/access").json()
        assert [grant["userEmail"] for grant in access["grants"]] == [loner.email]
        assert access["grants"][0]["source"] == "request"
        revoked = client.delete(
            f"/api/tunnel-targets/{target_id}/user-grants/{loner.user_id}",
            headers=WEB_HEADERS,
        )
        assert revoked.status_code == 200

        _as(client, loner)
        again = client.post(
            f"/api/tunnel-targets/{target_id}/probe", json={}, headers=WEB_HEADERS
        )
        assert again.status_code == 403

        _as(client, admin)
        direct = client.post(
            f"/api/tunnel-targets/{target_id}/user-grants",
            json={"email": teammate.email, "access": "write", "durationDays": 3},
            headers=WEB_HEADERS,
        )
        assert direct.status_code == 200, direct.text
        token = _token(teammate, team_id, "auth.me tunnel.use")
        no_scope = _token(teammate, team_id, "auth.me")

    with TestClient(app=create_app()) as client:
        listed = client.get(
            "/api/targets", headers={"authorization": f"Bearer {token}"}
        )
        assert listed.status_code == 200, listed.text
        assert [item["id"] for item in listed.json()["targets"]] == [target_id]
        forbidden = client.get(
            "/api/targets", headers={"authorization": f"Bearer {no_scope}"}
        )
        assert forbidden.status_code == 403
        cannot_request = client.post(
            f"/api/tunnel-targets/{target_id}/access-requests",
            json={"access": "write", "reason": "token"},
            headers={"authorization": f"Bearer {token}"},
        )
        assert cannot_request.status_code in (401, 403)

        mcp = client.post(
            "/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "list_targets", "arguments": {}},
            },
            headers={"authorization": f"Bearer {token}"},
        )
        assert mcp.status_code == 200, mcp.text
        payload = mcp.json()["result"]["structuredContent"]
        assert [item["id"] for item in payload["targets"]] == [target_id]
        assert "127.0.0.1" not in mcp.text


def test_team_tunnel_owner_manages_and_reviews() -> None:
    owner = _person("owner@test.local")
    team_id = _team("Data", owner.user_id)
    _member(team_id, owner.user_id, "owner")
    teammate = _person("teammate@test.local", team_id=team_id)
    _member(team_id, teammate.user_id, "member")
    outsider = _person("outsider@test.local")
    admin = _person("root@test.local", platform_role="admin")

    tunnel_id = str(uuid_utils.uuid7())
    target_id = str(uuid_utils.uuid7())
    now = _now()
    _execute(
        """
        INSERT INTO tunnels (id, owner_team_id, name, description, enabled, keep_warm,
          max_connections, max_channels, created_by, created_at, updated_at)
        VALUES (?, ?, 'Data jump', '', 1, 0, 1, 64, ?, ?, ?)
        """,
        (tunnel_id, team_id, owner.user_id, now, now),
    )
    _execute(
        """
        INSERT INTO tunnel_targets (id, tunnel_id, name, description, environment, protocol,
          target_host, target_port, tls_mode, request_policy, auto_access,
          allow_bastion_loopback, max_connections, enabled, created_by, created_at, updated_at)
        VALUES (?, ?, 'Warehouse', '', 'prod', 'tcp', 'db.internal', 5432, 'prefer', 'team',
          'none', 0, 16, 1, ?, ?, ?)
        """,
        (target_id, tunnel_id, owner.user_id, now, now),
    )

    with TestClient(app=create_app()) as client:
        _as(client, owner)
        tunnels = client.get("/api/tunnels").json()
        assert [tunnel["id"] for tunnel in tunnels["tunnels"]] == [tunnel_id]
        assert tunnels["canCreatePlatform"] is False
        loopback = client.patch(
            f"/api/tunnel-targets/{target_id}",
            json={"targetHost": "127.0.0.1", "allowBastionLoopback": True},
            headers=WEB_HEADERS,
        )
        assert loopback.status_code == 403

        _as(client, outsider)
        assert client.get("/api/targets").json()["targets"] == []
        assert (
            client.post(
                f"/api/tunnel-targets/{target_id}/access-requests",
                json={"access": "write", "reason": "please"},
                headers=WEB_HEADERS,
            ).status_code
            == 404
        )

        _as(client, teammate)
        listed = client.get("/api/targets").json()["targets"]
        assert [item["canRequest"] for item in listed] == [True]
        requested = client.post(
            f"/api/tunnel-targets/{target_id}/access-requests",
            json={"access": "write", "reason": "Backfill"},
            headers=WEB_HEADERS,
        )
        assert requested.status_code == 201, requested.text
        request_id = requested.json()["request"]["id"]

        _as(client, admin)
        assert [
            r["id"]
            for r in client.get("/api/tunnel-access-requests").json()["requests"]
        ] == [request_id]

        _as(client, owner)
        rejected = client.post(
            f"/api/tunnel-access-requests/{request_id}/review",
            json={"action": "reject", "note": "Use the replica"},
            headers=WEB_HEADERS,
        )
        assert rejected.status_code == 200, rejected.text
        assert rejected.json()["request"]["status"] == "rejected"

        _as(client, teammate)
        view = client.get("/api/targets").json()["targets"][0]
        assert view["effectiveAccess"] is None
        assert view["lastDecision"]["reviewNote"] == "Use the replica"

        _as(client, owner)
        shared = client.put(
            f"/api/tunnel-targets/{target_id}/shares/{team_id}",
            json={"access": "write"},
            headers=WEB_HEADERS,
        )
        assert shared.status_code == 400

        auto = client.patch(
            f"/api/tunnel-targets/{target_id}",
            json={"autoAccess": "write"},
            headers=WEB_HEADERS,
        )
        assert auto.status_code == 200, auto.text

        _as(client, teammate)
        assert (
            client.get("/api/targets").json()["targets"][0]["effectiveAccess"]
            == "write"
        )
