"""Tests for encrypted backup bundles, DB attach, key rotation (rekey), and security."""

from __future__ import annotations

import base64
import io
import os
import secrets
import stat
import time
import zipfile
from pathlib import Path

import pytest
from couchbase_lab import USERNAME, FakeCouchbase
from litestar.testing import TestClient
from seed import WEB_HEADERS, execute, member, person, rows, sign_in, target, tunnel
from ssh_lab import SshLab

from server.app import create_app
from server.backup import (
    attach_database,
    encrypt_bytes_with_passphrase,
    export_bundle,
    import_bundle,
    inspect_bundle,
    rekey_database,
    snapshot_database,
    unwrap_data_key,
    verify_data_key,
    wrap_data_key,
)
from server.cli import main as cli_main
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.errors import TesterError
from server.paths import get_data_dir, get_db_path
from server.security.keys import derive_key, get_or_create_data_key
from server.security.passwords import hash_password
from server.security.tokens import hash_recovery_code
from server.security.totp import decrypt_secret, encrypt_secret, generate_totp_secret

ADMIN_PASS = "AdminBackupPassphrase#2026"
BUNDLE_PASS = "BundleSecretPassphrase#9876"


def _set_password(user_id: str, password: str) -> None:
    execute(
        "INSERT OR REPLACE INTO password_credentials (user_id, password_hash, changed_at) "
        "VALUES (?, ?, ?)",
        (user_id, hash_password(password), int(time.time() * 1000)),
    )


def test_crypto_envelope_rejects_weak_wrong_or_tampered_archives() -> None:
    with pytest.raises(TesterError) as weak_exc:
        encrypt_bytes_with_passphrase(b"hello", "short")
    assert weak_exc.value.code == "backup.weak_passphrase"

    raw_key = secrets.token_bytes(32)
    wrapped = wrap_data_key(raw_key, BUNDLE_PASS)
    assert unwrap_data_key(wrapped, BUNDLE_PASS) == raw_key

    with pytest.raises(TesterError) as wrong_exc:
        unwrap_data_key(wrapped, "WrongPassphrase#12345")
    assert wrong_exc.value.code == "backup.decrypt_failed"

    tampered = bytearray(wrapped)
    tampered[-1] ^= 0xFF
    with pytest.raises(TesterError) as tamper_exc:
        unwrap_data_key(bytes(tampered), BUNDLE_PASS)
    assert tamper_exc.value.code == "backup.decrypt_failed"


def test_import_rejects_zip_traversal_and_symlinks(tmp_path: Path) -> None:
    conn = open_connection(tmp_path / "target.sqlite3")
    run_migrations(conn)
    key = secrets.token_bytes(32)
    try:
        # 1. ZipSlip path traversal
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr(
                "manifest.json",
                '{"format_version": 1, "scopes": ["files"], "counts": {}}',
            )
            zf.writestr("data.msgpack", b"\x80")
            zf.writestr("files/../../evil.txt", b"pwned")
        enc_traversal = encrypt_bytes_with_passphrase(buf.getvalue(), BUNDLE_PASS)
        with pytest.raises(TesterError) as exc1:
            import_bundle(conn, key, enc_traversal, BUNDLE_PASS, data_dir=tmp_path)
        assert exc1.value.code == "backup.unsafe_archive"

        # 2. Symlink entry
        buf2 = io.BytesIO()
        with zipfile.ZipFile(buf2, "w") as zf:
            zf.writestr(
                "manifest.json",
                '{"format_version": 1, "scopes": ["files"], "counts": {}}',
            )
            zf.writestr("data.msgpack", b"\x80")
            zi = zipfile.ZipInfo("files/notebooks/link.txt")
            zi.external_attr = (stat.S_IFLNK | 0o777) << 16
            zf.writestr(zi, b"/etc/passwd")
        enc_sym = encrypt_bytes_with_passphrase(buf2.getvalue(), BUNDLE_PASS)
        with pytest.raises(TesterError) as exc2:
            import_bundle(conn, key, enc_sym, BUNDLE_PASS, data_dir=tmp_path)
        assert exc2.value.code == "backup.unsafe_archive"
    finally:
        conn.close()


def test_rekey_and_attach_preserve_connections_tunnels_and_rbac(
    ssh_lab: SshLab, tmp_path: Path
) -> None:
    fake = FakeCouchbase(ssh_lab, password="cb-secret-value")
    admin = person("admin-rekey@example.com", platform_role="admin")
    editor = person("editor-rekey@example.com", platform_role="member")
    _set_password(admin.user_id, ADMIN_PASS)
    member(admin.team_id or "", editor.user_id, "member")

    with TestClient(app=create_app()) as client:
        sign_in(client, admin)
        tun_id = tunnel(client, ssh_lab, [fake.port], hop_password="hop-secret-value")
        tgt_id = target(client, tun_id, fake.port)
        conn_res = client.post(
            "/api/workbook/connections",
            headers=WEB_HEADERS,
            json={
                "name": "CB Prod",
                "couchbase": {
                    "username": USERNAME,
                    "query": {"routes": [{"kind": "tunnel", "targetId": tgt_id}]},
                    "analytics": {"routes": [{"kind": "tunnel", "targetId": tgt_id}]},
                    "bucket": "travel-sample",
                },
                "password": "cb-secret-value",
            },
        )
        assert conn_res.status_code == 201, conn_res.text
        conn_id = conn_res.json()["connection"]["id"]
        share_res = client.put(
            f"/api/workbook/connections/{conn_id}/sharing",
            headers=WEB_HEADERS,
            json={"visibility": "team", "teamAccess": "write"},
        )
        assert share_res.status_code == 200, share_res.text
        col_res = client.post(
            "/api/api-client/collections",
            headers=WEB_HEADERS,
            json={"name": "Core API", "team_access": "read"},
        )
        assert col_res.status_code == 201, col_res.text

    old_key = get_or_create_data_key()
    totp_secret = generate_totp_secret()
    execute(
        "INSERT INTO totp_credentials (user_id, secret_encrypted, key_version, confirmed_at, last_used_step) "
        "VALUES (?, ?, 1, 1000, 0)",
        (
            admin.user_id,
            encrypt_secret(
                totp_secret,
                derive_key(old_key, "totp secret encryption"),
                admin.user_id,
            ),
        ),
    )
    execute(
        "INSERT INTO recovery_codes (id, user_id, code_hash, generated_at) VALUES (?, ?, ?, 1000)",
        (
            "rec_1",
            admin.user_id,
            hash_recovery_code("ABCD-1234", derive_key(old_key, "recovery code hash")),
        ),
    )

    # Snapshot DB before rotating to test attach_database on a different key later
    source_snapshot = snapshot_database(
        get_db_path(), tmp_path / "source-snapshot.sqlite3"
    )

    # Rotate key in place
    new_key = secrets.token_bytes(32)
    conn = open_connection(get_db_path())
    try:
        assert verify_data_key(conn, old_key).ok
        assert not verify_data_key(conn, new_key).ok
        summary = rekey_database(conn, old_key, new_key)
        assert summary.reencrypted_rows >= 4
        assert summary.invalidated_recovery_codes == 1
        assert verify_data_key(conn, new_key).ok
        assert not verify_data_key(conn, old_key).ok
        totp_row = conn.execute(
            "SELECT secret_encrypted FROM totp_credentials WHERE user_id = ?",
            (admin.user_id,),
        ).fetchone()
        assert totp_row is not None
        assert (
            decrypt_secret(
                bytes(totp_row[0]),
                derive_key(new_key, "totp secret encryption"),
                admin.user_id,
            )
            == totp_secret
        )
    finally:
        conn.close()

    # Now attach source_snapshot (encrypted with old_key) into a brand-new isolated DB with key3
    target_db = tmp_path / "isolated" / "tester.sqlite3"
    key3_file = tmp_path / "isolated" / "data.key"
    key3_file.parent.mkdir(parents=True, exist_ok=True)
    key3 = secrets.token_bytes(32)
    key3_file.write_bytes(key3)
    prev_key_env = os.environ.get("TESTER_DATA_KEY_FILE")
    os.environ["TESTER_DATA_KEY_FILE"] = str(key3_file)
    try:
        attach_res = attach_database(
            source_snapshot,
            target_db_path=target_db,
            source_key=old_key,
            rekey=True,
        )
        assert attach_res.rekeyed is True
        assert attach_res.rekey_summary is not None
        assert attach_res.rekey_summary.reencrypted_rows >= 4
        attached_conn = open_connection(target_db)
        try:
            assert verify_data_key(attached_conn, key3).ok
            conn_cnt = attached_conn.execute(
                "SELECT COUNT(*) FROM workbook_connections"
            ).fetchone()
            assert conn_cnt is not None and conn_cnt[0] == 1
            role_row = attached_conn.execute(
                "SELECT role FROM team_members WHERE team_id = ? AND user_id = ?",
                (admin.team_id, editor.user_id),
            ).fetchone()
            assert role_row is not None and role_row[0] == "member"
        finally:
            attached_conn.close()
    finally:
        if prev_key_env is None:
            os.environ.pop("TESTER_DATA_KEY_FILE", None)
        else:
            os.environ["TESTER_DATA_KEY_FILE"] = prev_key_env


def test_encrypted_bundle_export_import_preserves_rbac_connections_and_secrets(
    ssh_lab: SshLab, tmp_path: Path
) -> None:
    fake = FakeCouchbase(ssh_lab, password="cb-bundle-secret")
    admin = person("admin-bundle@example.com", platform_role="admin")
    teammate = person("teammate-bundle@example.com", platform_role="member")
    member(admin.team_id or "", teammate.user_id, "member")

    with TestClient(app=create_app()) as client:
        sign_in(client, admin)
        tun_id = tunnel(client, ssh_lab, [fake.port], hop_password="hop-bundle-secret")
        tgt_id = target(client, tun_id, fake.port)
        c_res = client.post(
            "/api/workbook/connections",
            headers=WEB_HEADERS,
            json={
                "name": "Analytics CB",
                "couchbase": {
                    "username": USERNAME,
                    "query": {"routes": [{"kind": "tunnel", "targetId": tgt_id}]},
                    "analytics": {"routes": [{"kind": "tunnel", "targetId": tgt_id}]},
                    "bucket": "travel-sample",
                },
                "password": "cb-bundle-secret",
            },
        )
        assert c_res.status_code == 201, c_res.text
        c_id = c_res.json()["connection"]["id"]
        assert (
            client.put(
                f"/api/workbook/connections/{c_id}/sharing",
                headers=WEB_HEADERS,
                json={"visibility": "team", "teamAccess": "query"},
            ).status_code
            == 200
        )
        env_res = client.post(
            "/api/api-client/environments",
            headers=WEB_HEADERS,
            json={
                "name": "PET1",
                "team_access": "read",
                "variables": [
                    {"key": "host", "value": "api.example.com"},
                    {"key": "apiSecret", "value": "top-secret-env-val", "secret": True},
                ],
            },
        )
        assert env_res.status_code == 201, env_res.text

    # Add a workspace notebook file to test file bundling
    nb_dir = get_data_dir() / "notebooks"
    nb_dir.mkdir(parents=True, exist_ok=True)
    (nb_dir / "sample.py").write_text("print('ok')\n", encoding="utf-8")

    src_key = get_or_create_data_key()
    src_conn = open_connection(get_db_path())
    try:
        bundle_bytes, counts = export_bundle(
            src_conn,
            src_key,
            BUNDLE_PASS,
            scopes=["all"],
            include_files=True,
        )
    finally:
        src_conn.close()

    assert counts["workbook_connections"] == 1
    assert counts["tunnels"] == 1
    assert counts["_files"] >= 1
    info = inspect_bundle(bundle_bytes, BUNDLE_PASS)
    assert "connections" in info["scopes"]
    assert "rbac" in info["scopes"]

    # Import into a completely separate DB with a DIFFERENT data key
    dest_dir = tmp_path / "dest_instance"
    dest_db = dest_dir / "tester.sqlite3"
    dest_key = secrets.token_bytes(32)
    dest_conn = open_connection(dest_db)
    try:
        # 1. Dry-run preview does not mutate DB
        preview = import_bundle(
            dest_conn,
            dest_key,
            bundle_bytes,
            BUNDLE_PASS,
            mode="merge",
            conflict="skip",
            dry_run=True,
            data_dir=dest_dir,
        )
        assert preview.dry_run is True
        assert preview.inserted["workbook_connections"] == 1
        assert preview.inserted["users"] == 2
        user_cnt = dest_conn.execute("SELECT COUNT(*) FROM users").fetchone()
        assert user_cnt is not None and user_cnt[0] == 0

        # 2. Real import (replace mode)
        report = import_bundle(
            dest_conn,
            dest_key,
            bundle_bytes,
            BUNDLE_PASS,
            mode="replace",
            dry_run=False,
            data_dir=dest_dir,
        )
        assert report.dry_run is False
        assert report.inserted["workbook_connections"] == 1
        assert report.inserted["tunnels"] == 1
        assert report.inserted["team_members"] >= 2
        assert (dest_dir / "notebooks" / "sample.py").read_text(
            encoding="utf-8"
        ) == "print('ok')\n"
        assert verify_data_key(dest_conn, dest_key).ok

        # 3. Merge with conflict=rename duplicates connection cleanly
        renamed = import_bundle(
            dest_conn,
            dest_key,
            bundle_bytes,
            BUNDLE_PASS,
            mode="merge",
            conflict="rename",
            dry_run=False,
            data_dir=dest_dir,
        )
        assert renamed.inserted["workbook_connections"] == 1
        names = [
            r[0]
            for r in dest_conn.execute(
                "SELECT name FROM workbook_connections ORDER BY name"
            ).fetchall()
        ]
        assert names == ["Analytics CB", "Analytics CB (imported)"]
        assert verify_data_key(dest_conn, dest_key).ok
    finally:
        dest_conn.close()


def test_admin_backup_api_rbac_rekey_and_secret_hygiene(ssh_lab: SshLab) -> None:
    fake = FakeCouchbase(ssh_lab, password="cb-api-sentinel-pw")
    admin = person("admin-api@example.com", platform_role="admin")
    member_user = person("member-api@example.com", platform_role="member")
    _set_password(admin.user_id, ADMIN_PASS)

    with TestClient(app=create_app()) as client:
        # Non-admin denied
        sign_in(client, member_user)
        assert client.get("/api/admin/backup/status").status_code == 403
        assert (
            client.post(
                "/api/admin/backup/rekey",
                headers=WEB_HEADERS,
                json={"adminPassword": ADMIN_PASS},
            ).status_code
            == 403
        )

        # Admin status + connection creation
        sign_in(client, admin)
        tun_id = tunnel(
            client, ssh_lab, [fake.port], hop_password="hop-api-sentinel-pw"
        )
        tgt_id = target(client, tun_id, fake.port)
        c_res = client.post(
            "/api/workbook/connections",
            headers=WEB_HEADERS,
            json={
                "name": "Prod DB",
                "couchbase": {
                    "username": USERNAME,
                    "query": {"routes": [{"kind": "tunnel", "targetId": tgt_id}]},
                    "analytics": {"routes": [{"kind": "tunnel", "targetId": tgt_id}]},
                    "bucket": "travel-sample",
                },
                "password": "cb-api-sentinel-pw",
            },
        )
        assert c_res.status_code == 201
        conn_id = c_res.json()["connection"]["id"]

        status_res = client.get("/api/admin/backup/status")
        assert status_res.status_code == 200
        assert status_res.json()["vaultHealthy"] is True
        assert status_res.json()["counts"]["workbook_connections"] == 1

        # Wrong admin password rejected
        bad_exp = client.post(
            "/api/admin/backup/export",
            headers=WEB_HEADERS,
            json={
                "adminPassword": "WrongAdminPassword!",
                "passphrase": BUNDLE_PASS,
                "scopes": ["connections", "tunnels", "rbac"],
            },
        )
        assert bad_exp.status_code == 401

        # Export bundle + preview + key export
        exp_res = client.post(
            "/api/admin/backup/export",
            headers=WEB_HEADERS,
            json={
                "adminPassword": ADMIN_PASS,
                "passphrase": BUNDLE_PASS,
                "scopes": ["connections", "tunnels", "rbac"],
            },
        )
        assert exp_res.status_code == 200, exp_res.text
        bundle_b64 = exp_res.json()["bundleBase64"]
        assert "cb-api-sentinel-pw" not in exp_res.text
        assert BUNDLE_PASS not in exp_res.text

        prev_res = client.post(
            "/api/admin/backup/import/preview",
            headers=WEB_HEADERS,
            json={
                "passphrase": BUNDLE_PASS,
                "bundleBase64": bundle_b64,
                "mode": "merge",
                "conflict": "skip",
            },
        )
        assert prev_res.status_code == 200, prev_res.text
        assert prev_res.json()["dryRun"] is True
        assert prev_res.json()["skipped"]["workbook_connections"] == 1

        key_exp_res = client.post(
            "/api/admin/backup/key-export",
            headers=WEB_HEADERS,
            json={"adminPassword": ADMIN_PASS, "passphrase": BUNDLE_PASS},
        )
        assert key_exp_res.status_code == 200
        assert (
            unwrap_data_key(
                base64.b64decode(key_exp_res.json()["keyBase64"]), BUNDLE_PASS
            )
            == get_or_create_data_key()
        )

        # Rekey live running app and verify connection query STILL works immediately
        rekey_res = client.post(
            "/api/admin/backup/rekey",
            headers=WEB_HEADERS,
            json={"adminPassword": ADMIN_PASS},
        )
        assert rekey_res.status_code == 200, rekey_res.text
        assert rekey_res.json()["reencryptedRows"] >= 3

        q_res = client.post(
            f"/api/workbook/connections/{conn_id}/query",
            headers=WEB_HEADERS,
            json={"statement": "SELECT * FROM airline"},
        )
        assert q_res.status_code == 200, q_res.text

    # Audit events never leak passwords or passphrases
    audit = rows("SELECT action, details_json FROM audit_events")
    assert {a for a, _ in audit} >= {
        "backup.export",
        "backup.key_export",
        "backup.rekey",
    }
    for _, details in audit:
        assert ADMIN_PASS not in details
        assert BUNDLE_PASS not in details
        assert "cb-api-sentinel-pw" not in details


def test_cli_db_workflow(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    src_dir = tmp_path / "cli_src"
    dst_dir = tmp_path / "cli_dst"
    src_key = src_dir / "master.key"
    dst_key = dst_dir / "master.key"
    src_key.parent.mkdir(parents=True, exist_ok=True)
    dst_key.parent.mkdir(parents=True, exist_ok=True)
    src_key.write_bytes(secrets.token_bytes(32))
    dst_key.write_bytes(secrets.token_bytes(32))

    monkeypatch.setenv("TESTER_DATA_DIR", str(src_dir))
    monkeypatch.setenv("TESTER_DATA_KEY_FILE", str(src_key))
    monkeypatch.setenv("TESTER_BACKUP_PW", BUNDLE_PASS)

    # Seed source DB via person()
    person("cli-admin@example.com", platform_role="admin")

    bundle_path = tmp_path / "cli.testerbundle"
    key_backup_path = tmp_path / "cli.testerkey"
    snap_path = tmp_path / "cli-snap.sqlite3"

    with pytest.raises(SystemExit) as e1:
        cli_main(["db", "status"])
    assert e1.value.code == 0

    with pytest.raises(SystemExit) as e2:
        cli_main(["db", "snapshot", "--out", str(snap_path)])
    assert e2.value.code == 0
    assert snap_path.is_file()

    with pytest.raises(SystemExit) as e3:
        cli_main(
            [
                "db",
                "key",
                "export",
                "--out",
                str(key_backup_path),
                "--passphrase-env",
                "TESTER_BACKUP_PW",
            ]
        )
    assert e3.value.code == 0

    with pytest.raises(SystemExit) as e4:
        cli_main(
            [
                "db",
                "export",
                "--out",
                str(bundle_path),
                "--scope",
                "all",
                "--passphrase-env",
                "TESTER_BACKUP_PW",
            ]
        )
    assert e4.value.code == 0

    # Attach snapshot into dst_dir using wrapped key backup
    monkeypatch.setenv("TESTER_DATA_DIR", str(dst_dir))
    monkeypatch.setenv("TESTER_DATA_KEY_FILE", str(dst_key))
    with pytest.raises(SystemExit) as e5:
        cli_main(
            [
                "db",
                "attach",
                str(snap_path),
                "--key-file",
                str(key_backup_path),
                "--passphrase-env",
                "TESTER_BACKUP_PW",
            ]
        )
    assert e5.value.code == 0
    assert (dst_dir / "tester.sqlite3").is_file()
