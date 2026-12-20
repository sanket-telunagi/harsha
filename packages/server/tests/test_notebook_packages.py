from __future__ import annotations

import importlib.metadata
from pathlib import Path
from typing import Any

import pytest
from litestar.testing import TestClient
from seed import WEB_HEADERS, member, person, team

from server.app import create_app
from server.errors import TesterError
from server.notebooks.packages import (
    PROTECTED_PACKAGES,
    NotebookPackageService,
    parse_pep723_dependencies,
    validate_package_spec,
)


def _as(client: TestClient[Any], session_token: str) -> None:
    client.cookies.clear()
    client.cookies["tester_session"] = session_token


def _seed_users() -> dict[str, Any]:
    admin = person("admin@example.com", with_team=False)
    alice = person("alice@example.com", with_team=False)
    tid = team("Eng", admin.user_id)
    member(tid, admin.user_id, "owner")
    member(tid, alice.user_id, "member")
    from seed import execute

    execute("UPDATE users SET platform_role = 'admin' WHERE id = ?", (admin.user_id,))
    execute(
        "UPDATE sessions SET team_id = ? WHERE user_id IN (?, ?)",
        (tid, admin.user_id, alice.user_id),
    )
    return {"admin": admin, "alice": alice, "team_id": tid}


def test_pep508_validation_blocks_security_hazards() -> None:
    norm, req = validate_package_spec("Polars>=1.0,<2.0")
    assert norm == "polars"
    assert req.name == "Polars"

    bad_specs = [
        "",
        "   ",
        "--index-url=https://evil.test/simple",
        "-e ./local_pkg",
        "-r requirements.txt",
        "pkg @ https://evil.test/pkg.whl",
        "git+https://github.com/evil/repo.git",
        "file:///etc/passwd",
        "../escape",
        "polars; os_name == 'nt'",
        "not a valid spec!!!",
    ]
    for bad in bad_specs:
        with pytest.raises(TesterError) as exc_info:
            validate_package_spec(bad)
        assert exc_info.value.status_code == 400, f"Failed for {bad!r}"

    for protected in (
        "server",
        "tester",
        "marimo",
        "litestar",
        "cryptography",
        "httpx",
    ):
        assert protected in PROTECTED_PACKAGES
        with pytest.raises(TesterError) as exc_info:
            validate_package_spec(protected)
        assert exc_info.value.status_code == 403
        assert exc_info.value.code == "notebook.package.protected"


def test_pep723_dependency_extraction() -> None:
    source = """# /// script
# requires-python = ">=3.14"
# dependencies = [
#   "marimo",
#   "polars>=1.0",
#   "plotly",
# ]
# ///
import marimo
"""
    deps = parse_pep723_dependencies(source)
    assert deps == ["marimo", "polars>=1.0", "plotly"]
    assert parse_pep723_dependencies("import marimo\n") == []


def test_package_policy_rbac_and_deduplication(monkeypatch: pytest.MonkeyPatch) -> None:
    env = _seed_users()
    admin = env["admin"]
    alice = env["alice"]

    uv_calls: list[list[str]] = []

    async def _fake_uv_install(
        self: NotebookPackageService,
        *,
        specs: list[str],
        managed_dir: Path,
        cache_dir: Path,
        policy: Any,
        upgrade: bool,
    ) -> None:
        uv_calls.append(list(specs))
        # Simulate wheel installation by writing a minimal .dist-info metadata folder
        for spec in specs:
            name = spec.split(">=")[0].split("==")[0].strip().lower()
            dist_info = managed_dir / f"{name.replace('-', '_')}-1.2.3.dist-info"
            dist_info.mkdir(parents=True, exist_ok=True)
            (dist_info / "METADATA").write_text(
                f"Metadata-Version: 2.1\nName: {name}\nVersion: 1.2.3\n",
                encoding="utf-8",
            )
            (dist_info / "RECORD").write_text("", encoding="utf-8")

    monkeypatch.setattr(NotebookPackageService, "_run_uv_install", _fake_uv_install)

    with TestClient(app=create_app()) as client:
        # 1. Default policy is admin_only: regular user cannot install
        _as(client, alice.session)
        res = client.post(
            "/api/notebooks/packages/install",
            headers=WEB_HEADERS,
            json={"packages": ["tabulate>=0.9"]},
        )
        assert res.status_code == 403, res.text

        # Regular user cannot update policy
        pol_deny = client.put(
            "/api/notebooks/packages/policy",
            headers=WEB_HEADERS,
            json={"mode": "open"},
        )
        assert pol_deny.status_code == 403

        # 2. Admin switches policy to allowlist
        _as(client, admin.session)
        pol_res = client.put(
            "/api/notebooks/packages/policy",
            headers=WEB_HEADERS,
            json={
                "mode": "allowlist",
                "allowlist": ["tabulate", "polars"],
                "onlyBinary": True,
            },
        )
        assert pol_res.status_code == 200, pol_res.text
        assert pol_res.json()["mode"] == "allowlist"
        assert pol_res.json()["onlyBinary"] is True

        # 3. Regular user can install allowlisted package, blocked from non-allowlisted
        _as(client, alice.session)
        blocked_res = client.post(
            "/api/notebooks/packages/install",
            headers=WEB_HEADERS,
            json={"packages": ["some-unlisted-pkg"]},
        )
        assert blocked_res.status_code == 403

        ok_res = client.post(
            "/api/notebooks/packages/install",
            headers=WEB_HEADERS,
            json={"packages": ["tabulate>=0.9"]},
        )
        assert ok_res.status_code == 200, ok_res.text
        body = ok_res.json()
        assert len(body["installed"]) == 1
        assert body["installed"][0]["name"] == "tabulate"
        assert body["installed"][0]["version"] == "1.2.3"
        assert len(uv_calls) == 1

        # 4. Deduplication: second install of same package does NOT invoke uv again!
        dedup_res = client.post(
            "/api/notebooks/packages/install",
            headers=WEB_HEADERS,
            json={"packages": ["tabulate>=0.9"]},
        )
        assert dedup_res.status_code == 200, dedup_res.text
        dedup_body = dedup_res.json()
        assert dedup_body["installed"] == []
        assert len(dedup_body["alreadySatisfied"]) == 1
        assert dedup_body["alreadySatisfied"][0]["location"] == "managed"
        assert len(uv_calls) == 1  # Zero duplicate uv calls!

        # 5. Check endpoint reports installed_managed, blocked, invalid accurately
        chk = client.post(
            "/api/notebooks/packages/check",
            headers=WEB_HEADERS,
            json={"packages": ["tabulate>=0.9", "server", "git+https://evil/x.git"]},
        )
        assert chk.status_code == 200, chk.text
        statuses = {r["spec"]: r["status"] for r in chk.json()["results"]}
        assert statuses["tabulate>=0.9"] == "installed_managed"
        assert statuses["server"] == "blocked"
        assert statuses["git+https://evil/x.git"] == "invalid"

        # 6. Notebook PEP 723 dependencies check endpoint
        nb_res = client.post(
            "/api/notebooks",
            headers=WEB_HEADERS,
            json={
                "title": "Deps NB",
                "sourceCode": '# /// script\n# dependencies = ["tabulate>=0.9", "polars"]\n# ///\nimport marimo\n',
            },
        )
        assert nb_res.status_code == 201
        nb_id = nb_res.json()["notebook"]["id"]
        deps_res = client.get(f"/api/notebooks/{nb_id}/dependencies")
        assert deps_res.status_code == 200, deps_res.text
        dep_map = {r["name"]: r["status"] for r in deps_res.json()["results"]}
        assert dep_map["tabulate"] == "installed_managed"
        assert dep_map["polars"] in ("missing", "installed_host", "installed_managed")

        # 7. Uninstall requires admin
        assert (
            client.delete(
                "/api/notebooks/packages/tabulate", headers=WEB_HEADERS
            ).status_code
            == 403
        )
        _as(client, admin.session)
        uninst = client.delete("/api/notebooks/packages/tabulate", headers=WEB_HEADERS)
        assert uninst.status_code == 200, uninst.text
        importlib.invalidate_caches()
