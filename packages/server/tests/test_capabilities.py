from __future__ import annotations

import seed
from litestar.testing import TestClient

from server.app import create_app
from server.capabilities import capability_for_path


def test_capability_longest_prefix_matching() -> None:
    assert capability_for_path("/api/workbook/connections") == "connections"
    assert capability_for_path("/api/workbook/connections/abc/query") == "connections"
    assert capability_for_path("/api/workbook/tables") == "workbook"
    assert capability_for_path("/api/custom-tools") == "tools"
    assert capability_for_path("/api/schedules") == "scheduler"
    assert capability_for_path("/api/k8s-flags/connect") == "k8s_flags"
    assert capability_for_path("/api/api-studio/policy") == "api_client"
    assert capability_for_path("/api/auth/me") is None
    assert capability_for_path("/api/health") is None


def test_admin_capability_gating_enforced_and_reflected_in_me() -> None:
    admin = seed.person("cap-admin@test.local", platform_role="admin")
    member = seed.person("cap-member@test.local", platform_role="member")

    with TestClient(app=create_app()) as admin_client:
        seed.sign_in(admin_client, admin)

        listed = admin_client.get("/api/admin/capabilities")
        assert listed.status_code == 200, listed.text
        keys = {c["key"] for c in listed.json()["capabilities"]}
        assert {"tools", "api_client", "ide", "connections", "workbook", "tunnels"} <= keys

        # Set tools -> admin-only, connections -> disabled, workbook -> all
        updated = admin_client.put(
            "/api/admin/capabilities",
            json={"modes": {"tools": "admin", "connections": "disabled", "workbook": "all"}},
            headers=seed.WEB_HEADERS,
        )
        assert updated.status_code == 200, updated.text

        admin_me = admin_client.get("/api/auth/me").json()
        assert "tools" in admin_me["capabilities"]
        assert "connections" not in admin_me["capabilities"]
        assert "workbook" in admin_me["capabilities"]

        # Admin can still access tools, but disabled blocks even admin
        assert admin_client.get("/api/custom-tools").status_code == 200
        blocked_conn = admin_client.get("/api/workbook/connections")
        assert blocked_conn.status_code == 403
        assert blocked_conn.json()["error"]["code"] == "auth.capability_disabled"

    with TestClient(app=create_app()) as member_client:
        seed.sign_in(member_client, member)

        # Member cannot manage capabilities
        assert member_client.get("/api/admin/capabilities").status_code == 403
        assert (
            member_client.put(
                "/api/admin/capabilities",
                json={"modes": {"tools": "all"}},
                headers=seed.WEB_HEADERS,
            ).status_code
            == 403
        )

        # Member /api/auth/me omits admin-only and disabled capabilities
        member_me = member_client.get("/api/auth/me").json()
        assert "tools" not in member_me["capabilities"]
        assert "connections" not in member_me["capabilities"]
        assert "workbook" in member_me["capabilities"]

        # Member gets 403 on admin-only module route
        denied = member_client.get("/api/custom-tools")
        assert denied.status_code == 403
        assert denied.json()["error"]["code"] == "auth.capability_admin_only"

    # Reset back to all so other tests in the session are unaffected
    with TestClient(app=create_app()) as admin_client:
        seed.sign_in(admin_client, admin)
        admin_client.put(
            "/api/admin/capabilities",
            json={"modes": {"tools": "all", "connections": "all", "workbook": "all"}},
            headers=seed.WEB_HEADERS,
        )


def test_update_capabilities_rejects_unknown_key() -> None:
    admin = seed.person("cap-admin2@test.local", platform_role="admin")
    with TestClient(app=create_app()) as admin_client:
        seed.sign_in(admin_client, admin)
        bad = admin_client.put(
            "/api/admin/capabilities",
            json={"modes": {"nonexistent": "admin"}},
            headers=seed.WEB_HEADERS,
        )
        assert bad.status_code == 400
