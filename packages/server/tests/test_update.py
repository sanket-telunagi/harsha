"""Tests for air-gapped delta patching, cryptographic verification, hardlink immutability, and rollback."""

from __future__ import annotations

import io
import json
import os
import zipfile
from datetime import UTC, datetime, timedelta
from pathlib import Path

import apsw
import pytest

from server.build import BuildContext, _default_origin_for, generate_windows_direct
from server.database.migrate import run_migrations
from server.tunnels.lock import SupervisorLock
from server.update import (
    EXIT_CRITICAL,
    EXIT_INCOMPATIBLE,
    EXIT_OK,
    EXIT_PREFLIGHT,
    EXIT_ROLLED_BACK,
    EXIT_SECURITY,
    UpdateError,
)
from server.update.applier import (
    _apply_wheel_removals,
    _extract_wheel_immutably,
    _poll_ready,
    apply_patch,
    rollback_release,
    verify_patch,
)
from server.update.builder import (
    build_release_manifest,
    create_patch,
    write_release_info,
)
from server.update.logging_utils import UpdateLogger, redact_secrets
from server.update.manifest import (
    compute_runtime_hash,
    is_migration_rollback_safe,
    validate_removed_path,
)
from server.update.signing import (
    TRUST_BUNDLE_FILENAME,
    TrustedKey,
    generate_keypair,
    save_trust_bundle,
    sign_manifest_bytes,
)
from server.update.state import ReleaseState, load_release_state, save_release_state


def _make_fake_release(root: Path, *, js_content: bytes, py_content: bytes, wasm_content: bytes = b"WASM" * 50) -> Path:
    app = root / "app"
    dist = app / "dist"
    (dist / "assets").mkdir(parents=True, exist_ok=True)
    (dist / "index.html").write_bytes(b"<html><script src='/assets/app.js'></script></html>")
    (dist / "assets" / "app.js").write_bytes(js_content)
    (dist / "assets" / "duckdb-mvp-123.wasm").write_bytes(wasm_content)

    srv = app / "runtime" / "Lib" / "site-packages" / "server"
    (srv / "database" / "migrations").mkdir(parents=True, exist_ok=True)
    (srv / "__init__.py").write_bytes(py_content)
    (srv / "database" / "migrations" / "0001_init.sql").write_text(
        "CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY);",
        encoding="utf-8",
    )
    return root


def _setup_install_and_keys(
    tmp_path: Path,
) -> tuple[Path, Path, Path, Path, Path]:
    """Return `(install_dir, data_dir, priv_key, trust_bundle, base_manifest_path)`."""
    install_dir = tmp_path / "install"
    data_dir = tmp_path / "data"
    install_dir.mkdir()
    data_dir.mkdir()

    priv_key = tmp_path / "release-priv.pem"
    trust_bundle = install_dir / TRUST_BUNDLE_FILENAME
    generate_keypair(priv_key, trust_bundle, key_id="k1")

    base_rel = install_dir / "releases" / "0.1.0+aaa1111"
    _make_fake_release(
        base_rel,
        js_content=b"console.log('v1');",
        py_content=b'__version__ = "0.1.0"\n',
    )
    base_manifest = build_release_manifest(
        base_rel,
        repo_root=tmp_path,
        base_version="0.1.0",
        git_sha="aaa1111",
        build_seq=10,
        runtime_hash="b3:runtime_same",
    )
    manifest_path = base_rel / "manifest.json"
    manifest_path.write_bytes(base_manifest.to_bytes())
    write_release_info(base_rel, base_manifest)

    save_release_state(
        install_dir,
        ReleaseState(
            active="0.1.0+aaa1111",
            last_known_good="0.1.0+aaa1111",
            highest_seen_seq=10,
        ),
    )

    # Seed a tiny SQLite database for online APSW backup tests.
    db_path = data_dir / "tester.sqlite3"
    conn = apsw.Connection(str(db_path))
    try:
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("CREATE TABLE items (id TEXT PRIMARY KEY);")
        conn.execute("INSERT INTO items VALUES ('one');")
    finally:
        conn.close()

    return install_dir, data_dir, priv_key, trust_bundle, manifest_path


def test_runtime_hash_ignores_dev_differences_and_is_order_independent(tmp_path: Path) -> None:
    h1 = compute_runtime_hash(
        tmp_path, python_abi="cp314-win_amd64", requirements_text="b==2.0\na==1.0\n# comment\n"
    )
    h2 = compute_runtime_hash(
        tmp_path, python_abi="cp314-win_amd64", requirements_text="a==1.0\nb==2.0\n"
    )
    h3 = compute_runtime_hash(
        tmp_path, python_abi="cp314-win_amd64", requirements_text="a==1.0\nb==2.1\n"
    )
    assert h1 == h2
    assert h1 != h3


def test_migration_rollback_safety_static_check() -> None:
    assert is_migration_rollback_safe("ALTER TABLE t ADD COLUMN c TEXT;") is True
    assert is_migration_rollback_safe("-- DROP TABLE t;\nCREATE TABLE x (id TEXT);") is True
    assert is_migration_rollback_safe("DROP TABLE old_t;") is False
    assert is_migration_rollback_safe("ALTER TABLE t_new RENAME TO t;") is False


def test_removed_path_safety() -> None:
    assert validate_removed_path("app/dist/assets/old.js") == "app/dist/assets/old.js"
    for bad in ("tester.exe", "../data/tester.sqlite3", "app/runtime/python.exe", "/etc/passwd"):
        with pytest.raises(ValueError):
            validate_removed_path(bad)


def test_delta_patch_skips_wasm_applies_immutably_and_rolls_back(tmp_path: Path) -> None:
    install_dir, data_dir, priv_key, _trust, base_manifest_path = _setup_install_and_keys(tmp_path)

    target_src = tmp_path / "target_v2"
    _make_fake_release(
        target_src,
        js_content=b"console.log('v2-updated');",
        py_content=b'__version__ = "0.1.1"\n',
    )
    target_manifest = build_release_manifest(
        target_src,
        repo_root=tmp_path,
        base_version="0.1.1",
        git_sha="bbb2222",
        build_seq=11,
        runtime_hash="b3:runtime_same",
    )

    patch_path = tmp_path / "patch.tpatch"
    res = create_patch(
        base_manifest_path=base_manifest_path,
        target_dir=target_src,
        out_path=patch_path,
        repo_root=tmp_path,
        private_key_path=priv_key,
        key_id="k1",
        target_manifest=target_manifest,
    )
    # WASM unchanged -> skipped!
    with zipfile.ZipFile(patch_path, "r") as zf:
        names = set(zf.namelist())
    assert "frontend/assets/duckdb-mvp-123.wasm" not in names
    assert "frontend/assets/app.js" in names
    assert "backend/server/__init__.py" in names
    assert res.skipped_count >= 2

    # Apply patch (service_mode="none" so no real OS task needed).
    rc = apply_patch(
        patch_path,
        install_dir,
        data_dir=data_dir,
        service_mode="none",
        skip_preflight_import=True,
        verbose=True,
    )
    assert rc == EXIT_OK

    state = load_release_state(install_dir)
    assert state.active == "0.1.1+bbb2222"
    assert state.previous == "0.1.0+aaa1111"
    assert state.highest_seen_seq == 11

    # Hardlink immutability: old release files MUST remain untouched!
    old_js = install_dir / "releases" / "0.1.0+aaa1111" / "app" / "dist" / "assets" / "app.js"
    new_js = install_dir / "releases" / "0.1.1+bbb2222" / "app" / "dist" / "assets" / "app.js"
    assert old_js.read_bytes() == b"console.log('v1');"
    assert new_js.read_bytes() == b"console.log('v2-updated');"

    # Unchanged WASM file should be a hardlink (same inode) on NTFS/POSIX.
    old_wasm = install_dir / "releases" / "0.1.0+aaa1111" / "app" / "dist" / "assets" / "duckdb-mvp-123.wasm"
    new_wasm = install_dir / "releases" / "0.1.1+bbb2222" / "app" / "dist" / "assets" / "duckdb-mvp-123.wasm"
    assert os.stat(old_wasm).st_ino == os.stat(new_wasm).st_ino

    # Pre-upgrade APSW backup created cleanly.
    backups = list((data_dir / "backups").glob("pre-*.sqlite3"))
    assert len(backups) == 1

    # Rollback flips back cleanly.
    rb_rc = rollback_release(install_dir, data_dir=data_dir, service_mode="none")
    assert rb_rc == EXIT_OK
    assert load_release_state(install_dir).active == "0.1.0+aaa1111"


def test_security_rejects_tampered_sig_smuggled_pth_downgrade_and_runtime_mismatch(
    tmp_path: Path,
) -> None:
    install_dir, _data_dir, priv_key, trust_bundle, base_manifest_path = _setup_install_and_keys(tmp_path)
    target_src = tmp_path / "target_v2"
    _make_fake_release(target_src, js_content=b"v2", py_content=b'__version__ = "0.1.1"\n')
    target_manifest = build_release_manifest(
        target_src,
        repo_root=tmp_path,
        base_version="0.1.1",
        git_sha="bbb2222",
        build_seq=11,
        runtime_hash="b3:runtime_same",
    )
    patch_path = tmp_path / "valid.tpatch"
    create_patch(
        base_manifest_path=base_manifest_path,
        target_dir=target_src,
        out_path=patch_path,
        repo_root=tmp_path,
        private_key_path=priv_key,
        key_id="k1",
        target_manifest=target_manifest,
    )

    # 1. Smuggled unmanifested .pth entry must be rejected (EXIT_SECURITY).
    smuggled = tmp_path / "smuggled.tpatch"
    with zipfile.ZipFile(patch_path, "r") as src, zipfile.ZipFile(smuggled, "w") as dst:
        for info in src.infolist():
            dst.writestr(info, src.read(info.filename))
        dst.writestr("backend/evil.pth", b"import os; os.system('calc')")
    with pytest.raises(UpdateError) as exc_info:
        verify_patch(smuggled, install_dir, trust_bundle_path=trust_bundle)
    assert exc_info.value.exit_code == EXIT_SECURITY

    # 2. Tampered manifest bytes fail raw Ed25519 signature check (EXIT_SECURITY).
    tampered = tmp_path / "tampered.tpatch"
    with zipfile.ZipFile(patch_path, "r") as src, zipfile.ZipFile(tampered, "w") as dst:
        for info in src.infolist():
            data = src.read(info.filename)
            if info.filename == "manifest.json":
                data = data + b" "  # whitespace change still invalidates raw signature!
            dst.writestr(info, data)
    with pytest.raises(UpdateError) as exc_info:
        verify_patch(tampered, install_dir, trust_bundle_path=trust_bundle)
    assert exc_info.value.exit_code == EXIT_SECURITY

    # 3. Expired key rejected (EXIT_SECURITY).
    expired_bundle = tmp_path / "expired-keys.json"
    expired_key = TrustedKey(
        key_id="k1",
        public_key_b64=json.loads(trust_bundle.read_text(encoding="utf-8"))["keys"][0]["public_key_b64"],
        valid_until=(datetime.now(UTC) - timedelta(days=1)).isoformat().replace("+00:00", "Z"),
    )
    save_trust_bundle(expired_bundle, {"k1": expired_key})
    with pytest.raises(UpdateError) as exc_info:
        verify_patch(patch_path, install_dir, trust_bundle_path=expired_bundle)
    assert exc_info.value.exit_code == EXIT_SECURITY

    # 4. Downgrade (build_seq <= highest_seen_seq) rejected (EXIT_SECURITY).
    downgrade_manifest = build_release_manifest(
        target_src,
        repo_root=tmp_path,
        base_version="0.1.0",
        git_sha="ccc3333",
        build_seq=9,
        runtime_hash="b3:runtime_same",
    )
    downgrade_patch = tmp_path / "downgrade.tpatch"
    create_patch(
        base_manifest_path=base_manifest_path,
        target_dir=target_src,
        out_path=downgrade_patch,
        repo_root=tmp_path,
        private_key_path=priv_key,
        key_id="k1",
        target_manifest=downgrade_manifest,
    )
    with pytest.raises(UpdateError) as exc_info:
        verify_patch(downgrade_patch, install_dir, trust_bundle_path=trust_bundle)
    assert exc_info.value.exit_code == EXIT_SECURITY

    # 5. runtime_hash mismatch rejected (EXIT_INCOMPATIBLE).
    bad_rt_patch = tmp_path / "bad_rt.tpatch"
    rt_manifest_data = json.loads(
        zipfile.ZipFile(patch_path).read("manifest.json").decode("utf-8")
    )
    rt_manifest_data["runtime_hash"] = "b3:different_runtime"
    raw_rt = (json.dumps(rt_manifest_data, indent=2, sort_keys=True) + "\n").encode("utf-8")
    sig_rt = sign_manifest_bytes(raw_rt, priv_key, key_id="k1")
    with zipfile.ZipFile(patch_path, "r") as src, zipfile.ZipFile(bad_rt_patch, "w") as dst:
        for info in src.infolist():
            if info.filename == "manifest.json":
                dst.writestr("manifest.json", raw_rt)
            elif info.filename == "manifest.sig":
                dst.writestr("manifest.sig", sig_rt)
            else:
                dst.writestr(info, src.read(info.filename))
    with pytest.raises(UpdateError) as exc_info:
        verify_patch(bad_rt_patch, install_dir, trust_bundle_path=trust_bundle)
    assert exc_info.value.exit_code == EXIT_INCOMPATIBLE


def test_unsafe_migration_blocks_auto_rollback_with_exit_critical(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_dir, data_dir, priv_key, _trust, base_manifest_path = _setup_install_and_keys(tmp_path)
    target_src = tmp_path / "target_v2_destructive"
    _make_fake_release(target_src, js_content=b"v2", py_content=b'__version__ = "0.1.1"\n')
    (
        target_src
        / "app"
        / "runtime"
        / "Lib"
        / "site-packages"
        / "server"
        / "database"
        / "migrations"
        / "0002_drop.sql"
    ).write_text("DROP TABLE items;\n", encoding="utf-8")

    target_manifest = build_release_manifest(
        target_src,
        repo_root=tmp_path,
        base_version="0.1.1",
        git_sha="ddd4444",
        build_seq=12,
        runtime_hash="b3:runtime_same",
    )
    patch_path = tmp_path / "destructive.tpatch"
    create_patch(
        base_manifest_path=base_manifest_path,
        target_dir=target_src,
        out_path=patch_path,
        repo_root=tmp_path,
        private_key_path=priv_key,
        key_id="k1",
        target_manifest=target_manifest,
    )

    import server.update.applier as applier_mod

    monkeypatch.setattr(applier_mod.ServiceController, "stop", lambda *_a, **_k: None)
    monkeypatch.setattr(applier_mod.ServiceController, "start", lambda *_a, **_k: None)
    monkeypatch.setattr(applier_mod, "_poll_ready", lambda *_a, **_k: False)

    rc = apply_patch(
        patch_path,
        install_dir,
        data_dir=data_dir,
        service_mode="windows-task",
        skip_preflight_import=True,
    )
    assert rc == EXIT_CRITICAL


def test_safe_migration_failure_auto_rolls_back_exit_6(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    install_dir, data_dir, priv_key, _trust, base_manifest_path = _setup_install_and_keys(tmp_path)
    target_src = tmp_path / "target_v2_safe"
    _make_fake_release(target_src, js_content=b"v2", py_content=b'__version__ = "0.1.1"\n')
    target_manifest = build_release_manifest(
        target_src,
        repo_root=tmp_path,
        base_version="0.1.1",
        git_sha="eee5555",
        build_seq=13,
        runtime_hash="b3:runtime_same",
    )
    patch_path = tmp_path / "safe.tpatch"
    create_patch(
        base_manifest_path=base_manifest_path,
        target_dir=target_src,
        out_path=patch_path,
        repo_root=tmp_path,
        private_key_path=priv_key,
        key_id="k1",
        target_manifest=target_manifest,
    )

    import server.update.applier as applier_mod

    monkeypatch.setattr(applier_mod.ServiceController, "stop", lambda *_a, **_k: None)
    monkeypatch.setattr(applier_mod.ServiceController, "start", lambda *_a, **_k: None)
    monkeypatch.setattr(applier_mod, "_poll_ready", lambda *_a, **_k: False)

    rc = apply_patch(
        patch_path,
        install_dir,
        data_dir=data_dir,
        service_mode="windows-task",
        skip_preflight_import=True,
    )
    assert rc == EXIT_ROLLED_BACK
    assert load_release_state(install_dir).active == "0.1.0+aaa1111"


def test_update_lock_blocks_concurrent_apply(tmp_path: Path) -> None:
    install_dir, data_dir, priv_key, _trust, base_manifest_path = _setup_install_and_keys(tmp_path)
    target_src = tmp_path / "target_v2"
    _make_fake_release(target_src, js_content=b"v2", py_content=b'__version__ = "0.1.1"\n')
    patch_path = tmp_path / "p.tpatch"
    create_patch(
        base_manifest_path=base_manifest_path,
        target_dir=target_src,
        out_path=patch_path,
        repo_root=tmp_path,
        private_key_path=priv_key,
        key_id="k1",
        target_manifest=build_release_manifest(
            target_src,
            repo_root=tmp_path,
            base_version="0.1.1",
            git_sha="fff6666",
            build_seq=14,
            runtime_hash="b3:runtime_same",
        ),
    )

    lock = SupervisorLock(install_dir / "update.lock")
    assert lock.acquire()
    try:
        rc = apply_patch(
            patch_path,
            install_dir,
            data_dir=data_dir,
            service_mode="none",
            skip_preflight_import=True,
        )
        assert rc == EXIT_PREFLIGHT
    finally:
        lock.release()


def test_wheel_overlay_cleans_old_record_without_mutating_hardlink(tmp_path: Path) -> None:
    old_sp = tmp_path / "old_sp"
    new_sp = tmp_path / "new_sp"
    (old_sp / "pkg").mkdir(parents=True)
    (old_sp / "pkg-1.0.dist-info").mkdir(parents=True)
    old_mod = old_sp / "pkg" / "legacy.py"
    old_mod.write_bytes(b"# old")
    (old_sp / "pkg-1.0.dist-info" / "RECORD").write_text("pkg/legacy.py,,\n", encoding="utf-8")

    # Hardlink into new_sp
    (new_sp / "pkg").mkdir(parents=True)
    (new_sp / "pkg-1.0.dist-info").mkdir(parents=True)
    os.link(old_mod, new_sp / "pkg" / "legacy.py")
    os.link(
        old_sp / "pkg-1.0.dist-info" / "RECORD",
        new_sp / "pkg-1.0.dist-info" / "RECORD",
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("pkg/modern.py", b"# new")
        zf.writestr("pkg-2.0.dist-info/RECORD", "pkg/modern.py,,\n")

    logger = UpdateLogger(verbose=False)
    _apply_wheel_removals(new_sp, ["pkg-1.0.dist-info"], logger)
    _extract_wheel_immutably(buf.getvalue(), new_sp, logger)

    assert old_mod.read_bytes() == b"# old"
    assert not (new_sp / "pkg" / "legacy.py").exists()
    assert (new_sp / "pkg" / "modern.py").read_bytes() == b"# new"


def test_poll_ready_rejects_stale_version_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _FakeResp:
        status = 200

        def __enter__(self) -> _FakeResp:
            return self

        def __exit__(self, *_a: object) -> None:
            pass

        def read(self) -> bytes:
            return json.dumps(
                {"status": "ready", "version": "0.1.0+old", "build_seq": 10}
            ).encode("utf-8")

    monkeypatch.setattr("urllib.request.urlopen", lambda *_a, **_k: _FakeResp())
    logger = UpdateLogger(verbose=False)
    assert (
        _poll_ready(
            "http://127.0.0.1:8787/api/ready",
            expected_version="0.1.1+new",
            expected_seq=11,
            timeout_s=0.3,
            logger=logger,
        )
        is False
    )


def test_secret_redaction_in_verbose_logs() -> None:
    sample = "token=tst_st_abc123 password=supersecret data_key=deadbeef api_key='xyz'"
    redacted = redact_secrets(sample)
    assert "tst_st_abc123" not in redacted
    assert "supersecret" not in redacted
    assert "deadbeef" not in redacted
    assert "xyz" not in redacted


def test_run_server_ps1_does_not_override_static_dir_when_launcher_present(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import server.build as build_mod

    fake_dist = tmp_path / "fake_dist"
    fake_dist.mkdir()
    (fake_dist / "index.html").write_text("<html></html>", encoding="utf-8")
    monkeypatch.setattr(build_mod, "build_frontend", lambda *_a, **_kw: fake_dist)
    monkeypatch.setattr(
        build_mod,
        "build_windows_launcher",
        lambda _root, dest: (dest / "tester.exe").write_bytes(b"exe"),
    )
    monkeypatch.setattr(
        build_mod,
        "build_wheel",
        lambda _root, dest: dest.mkdir(parents=True, exist_ok=True)
        or (dest / "server-0.1.0-py3-none-any.whl").write_bytes(b"whl")
        and (dest / "server-0.1.0-py3-none-any.whl"),
    )

    ctx = BuildContext(
        repo_root=tmp_path,
        out_dir=tmp_path / "out",
        target="windows-direct",
        format="wheel",
        release=True,
        skip_frontend=True,
        zip_output=False,
        port=8787,
        host="0.0.0.0",
        origin=_default_origin_for("0.0.0.0", 8787),
    )
    win_dir = tmp_path / "out" / "windows-direct"
    generate_windows_direct(ctx, win_dir)

    run_ps1 = (win_dir / "scripts" / "run-server.ps1").read_text(encoding="utf-8")
    install_ps1 = (win_dir / "scripts" / "install-task.ps1").read_text(encoding="utf-8")
    # TESTER_STATIC_DIR must only be set in the fallback `else` branch (no tester.exe).
    before_else_run = run_ps1.split("} else {", 1)[0]
    before_else_install = install_ps1.split("} else {", 1)[0]
    assert "TESTER_STATIC_DIR" not in before_else_run
    assert "TESTER_STATIC_DIR" not in before_else_install


def test_migrate_fk_off_runs_outside_transaction(tmp_path: Path) -> None:
    db_path = tmp_path / "fk_test.sqlite3"
    conn = apsw.Connection(str(db_path))
    try:
        conn.execute("PRAGMA foreign_keys = ON;")
        run_migrations(conn)
        assert not conn.in_transaction
        fk_status = conn.execute("PRAGMA foreign_keys;").fetchone()
        assert fk_status and fk_status[0] == 1
    finally:
        conn.close()


def test_update_doctor_healthy_and_detects_bitrot_stray_pth_and_bad_script(
    tmp_path: Path,
) -> None:
    from server.update.doctor import run_update_doctor

    install_dir, data_dir, _priv, _trust, _manifest = _setup_install_and_keys(tmp_path)
    # Seed schema_migrations matching manifest schema_version (1)
    conn = apsw.Connection(str(data_dir / "tester.sqlite3"))
    try:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at INTEGER);"
        )
        conn.execute(
            "INSERT INTO schema_migrations VALUES (1, '0001_init.sql', 0);"
        )
    finally:
        conn.close()

    report_ok = run_update_doctor(
        install_dir, data_dir=data_dir, verify_files=True, check_live=False
    )
    assert report_ok.ok, report_ok.to_dict()

    # Introduce bit-rot on an unchanged WASM file, a stray .pth file, and a bad run-server.ps1
    rel_dir = install_dir / "releases" / "0.1.0+aaa1111"
    (rel_dir / "app" / "dist" / "assets" / "duckdb-mvp-123.wasm").write_bytes(b"CORRUPT")
    (rel_dir / "app" / "runtime" / "Lib" / "site-packages" / "rogue.pth").write_text(
        "import os\n", encoding="utf-8"
    )
    (install_dir / "tester.exe").write_bytes(b"exe")
    (install_dir / "run-server.ps1").write_text(
        '$env:TESTER_STATIC_DIR = "C:\\bad"\n& "$InstallDir\\tester.exe"\n',
        encoding="utf-8",
    )

    report_bad = run_update_doctor(
        install_dir, data_dir=data_dir, verify_files=True, check_live=False
    )
    assert not report_bad.ok
    names = {c.name for c in report_bad.errors}
    assert "file_integrity" in names
    assert "static_dir_script" in names
    fi_msg = next(c.message for c in report_bad.errors if c.name == "file_integrity")
    assert "modified=1" in fi_msg
    assert "stray_pth=1" in fi_msg


def test_update_doctor_and_status_flag_expiring_key_and_stuck_pending(
    tmp_path: Path,
) -> None:
    from server.update.doctor import collect_status_warnings, run_update_doctor

    install_dir, data_dir, _priv, trust_bundle, _manifest = _setup_install_and_keys(tmp_path)
    pub_b64 = json.loads(trust_bundle.read_text(encoding="utf-8"))["keys"][0]["public_key_b64"]
    save_trust_bundle(
        trust_bundle,
        {
            "k1": TrustedKey(
                key_id="k1",
                public_key_b64=pub_b64,
                valid_until=(datetime.now(UTC) + timedelta(days=10)).isoformat().replace("+00:00", "Z"),
            )
        },
    )
    st = load_release_state(install_dir)
    st.pending = st.active
    st.boot_attempts = 1
    save_release_state(install_dir, st)
    (install_dir / "releases" / ".staging-old").mkdir(parents=True)
    (install_dir / "current.txt").write_text("0.0.9+wrong\n", encoding="utf-8")

    warnings = collect_status_warnings(install_dir)
    joined = "\n".join(warnings)
    assert "pending" in joined
    assert "expires in" in joined
    assert ".staging-old" in joined
    assert "disagrees" in joined

    report = run_update_doctor(install_dir, data_dir=data_dir, check_live=False)
    warn_names = {c.name for c in report.warnings}
    assert "pending_state" in warn_names
    assert "stray_staging" in warn_names
    assert "current_mirror" in warn_names
    assert "trust_key:k1" in warn_names


def test_full_verify_catches_corrupted_unchanged_hardlinked_file(tmp_path: Path) -> None:
    install_dir, data_dir, priv_key, _trust, base_manifest_path = _setup_install_and_keys(tmp_path)
    target_src = tmp_path / "target_v2"
    _make_fake_release(
        target_src,
        js_content=b"console.log('v2');",
        py_content=b'__version__ = "0.1.1"\n',
    )
    patch_path = tmp_path / "p.tpatch"
    create_patch(
        base_manifest_path=base_manifest_path,
        target_dir=target_src,
        out_path=patch_path,
        repo_root=tmp_path,
        private_key_path=priv_key,
        key_id="k1",
        target_manifest=build_release_manifest(
            target_src,
            repo_root=tmp_path,
            base_version="0.1.1",
            git_sha="bbb2222",
            build_seq=11,
            runtime_hash="b3:runtime_same",
        ),
    )

    # Corrupt an UNCHANGED file inside the active release (not touched by the delta!).
    (
        install_dir
        / "releases"
        / "0.1.0+aaa1111"
        / "app"
        / "dist"
        / "assets"
        / "duckdb-mvp-123.wasm"
    ).write_bytes(b"BITROT")

    rc = apply_patch(
        patch_path,
        install_dir,
        data_dir=data_dir,
        service_mode="none",
        full_verify=True,
        skip_preflight_import=True,
    )
    assert rc == EXIT_SECURITY
    assert load_release_state(install_dir).active == "0.1.0+aaa1111"


def test_post_switch_smoke_check_detects_bad_html_and_schema_lag(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from server.update.applier import _run_post_switch_smoke_checks

    data_dir = tmp_path / "data"
    data_dir.mkdir()
    conn = apsw.Connection(str(data_dir / "tester.sqlite3"))
    try:
        conn.execute(
            "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at INTEGER);"
        )
        conn.execute("INSERT INTO schema_migrations VALUES (1, '0001_init.sql', 0);")
    finally:
        conn.close()

    def _fake_get(url: str, timeout: float = 3.0) -> tuple[int, str]:
        if url.endswith("/api/ready"):
            return 200, json.dumps({"status": "ready", "version": "0.1.1+new", "build_seq": 11})
        return 200, "<html><body>ok</body></html>"

    monkeypatch.setattr("server.update.doctor._http_get_text", _fake_get)
    logger = UpdateLogger(verbose=False)
    assert (
        _run_post_switch_smoke_checks(
            "http://127.0.0.1:8787/api/ready",
            data_dir,
            expected_version="0.1.1+new",
            expected_seq=11,
            expected_schema_version=1,
            logger=logger,
        )
        is True
    )
    # Schema lag fails smoke check
    assert (
        _run_post_switch_smoke_checks(
            "http://127.0.0.1:8787/api/ready",
            data_dir,
            expected_version="0.1.1+new",
            expected_seq=11,
            expected_schema_version=2,
            logger=logger,
        )
        is False
    )
    # Broken GET / HTML fails smoke check
    def _fake_bad_root(url: str, timeout: float = 3.0) -> tuple[int, str]:
        if url.endswith("/api/ready"):
            return 200, json.dumps({"status": "ready", "version": "0.1.1+new", "build_seq": 11})
        return 404, "not found"

    monkeypatch.setattr("server.update.doctor._http_get_text", _fake_bad_root)
    assert (
        _run_post_switch_smoke_checks(
            "http://127.0.0.1:8787/api/ready",
            data_dir,
            expected_version="0.1.1+new",
            expected_seq=11,
            expected_schema_version=1,
            logger=logger,
        )
        is False
    )


def test_resolve_service_config_uses_manifest_and_discovery(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from server.update.service_control import resolve_service_config

    install_dir = tmp_path / "CustomApp"
    install_dir.mkdir()
    custom_data = tmp_path / "CustomData"
    custom_data.mkdir()

    # 1. Reads custom task_name + data_dir even with UTF-8 BOM manifest
    (install_dir / "install-manifest.json").write_bytes(
        b"\xef\xbb\xbf"
        + json.dumps(
            {
                "mode": "service",
                "task_name": "HarshaProdTask",
                "data_dir": str(custom_data),
            }
        ).encode("utf-8")
    )
    mode, name, resolved_data = resolve_service_config(install_dir)
    assert mode in ("windows-task", "systemd")
    assert name == ("HarshaProdTask.service" if mode == "systemd" else "HarshaProdTask")
    assert resolved_data == custom_data.resolve()

    # 2. Explicit CLI overrides win over manifest
    mode2, name2, data2 = resolve_service_config(
        install_dir,
        service_mode="windows-task",
        service_name="OverrideTask",
        data_dir=tmp_path / "OtherData",
    )
    assert mode2 == "windows-task"
    assert name2 == "OverrideTask"
    assert data2 == (tmp_path / "OtherData").resolve()

    # 3. Portable mode disables automatic service stop/start
    (install_dir / "install-manifest.json").write_text(
        json.dumps({"mode": "portable", "data_dir": str(custom_data)}),
        encoding="utf-8",
    )
    mode3, _name3, data3 = resolve_service_config(install_dir)
    assert mode3 == "none"
    assert data3 == custom_data.resolve()

    # 4. Falls back to OS task discovery when manifest has no task_name
    (install_dir / "install-manifest.json").unlink()
    monkeypatch.setattr(
        "server.update.service_control.discover_windows_task",
        lambda _dir: "DiscoveredHarshaTask",
    )
    mode4, name4, _ = resolve_service_config(install_dir, service_mode="windows-task")
    assert mode4 == "windows-task"
    assert name4 == "DiscoveredHarshaTask"


def test_replace_launcher_updates_both_tester_and_harsha_exe(tmp_path: Path) -> None:
    from server.update.applier import _replace_launcher

    install_dir = tmp_path / "App"
    install_dir.mkdir()
    (install_dir / "tester.exe").write_bytes(b"OLD_T")
    (install_dir / "harsha.exe").write_bytes(b"OLD_H")

    logger = UpdateLogger(verbose=False)
    _replace_launcher(install_dir, b"NEW_BIN", "0.1.0+old", logger)

    assert (install_dir / "tester.exe").read_bytes() == b"NEW_BIN"
    assert (install_dir / "harsha.exe").read_bytes() == b"NEW_BIN"
    assert (install_dir / "tester.exe.0.1.0-old.old").read_bytes() == b"OLD_T"
    assert (install_dir / "harsha.exe.0.1.0-old.old").read_bytes() == b"OLD_H"


def test_start_scheduled_task_missing_gives_actionable_hint(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import subprocess

    from server.update.service_control import ServiceController

    def _fake_run(*_args, **_kwargs):
        return subprocess.CompletedProcess(
            args=[],
            returncode=1,
            stdout="",
            stderr="Start-ScheduledTask : The system cannot find the file specified. HRESULT 0x80070002",
        )

    monkeypatch.setattr("server.update.service_control.subprocess.run", _fake_run)
    ctrl = ServiceController(
        mode="windows-task",
        install_dir=tmp_path,
        data_dir=tmp_path,
        ready_url="http://0.0.0.0:9090/api/ready",
        service_name="MyMissingTask",
    )
    assert ctrl._ready_host_port() == ("127.0.0.1", 9090)
    with pytest.raises(RuntimeError) as exc:
        ctrl.start(UpdateLogger(verbose=False))
    assert "--service-name" in str(exc.value)
    assert "--no-restart" in str(exc.value)


def test_apply_patch_rolls_back_state_and_launcher_on_start_exception(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from server.update.service_control import ServiceController

    install_dir, data_dir, priv_key, trust_bundle, base_manifest_path = (
        _setup_install_and_keys(tmp_path)
    )
    (install_dir / "tester.exe").write_bytes(b"OLD_LAUNCHER")

    target_rel = tmp_path / "target_rel"
    _make_fake_release(
        target_rel,
        js_content=b"console.log('v2');",
        py_content=b'__version__ = "0.1.0"\nVALUE = 2\n',
    )
    (target_rel / "tester.exe").write_bytes(b"NEW_LAUNCHER")

    target_manifest = build_release_manifest(
        target_rel,
        repo_root=tmp_path,
        base_version="0.1.0",
        git_sha="bbb2222",
        build_seq=11,
        runtime_hash="b3:runtime_same",
    )
    patch_path = tmp_path / "upgrade.tpatch"
    create_patch(
        base_manifest_path=base_manifest_path,
        target_manifest=target_manifest,
        target_dir=target_rel,
        repo_root=tmp_path,
        out_path=patch_path,
        private_key_path=priv_key,
        key_id="k1",
        cumulative=True,
    )

    # Also prove a cumulative patch applies even when active release differs from base_version
    save_release_state(
        install_dir,
        ReleaseState(
            active="0.1.0+aaa1111",
            last_known_good="0.1.0+aaa1111",
            highest_seen_seq=10,
        ),
    )

    start_calls: list[int] = []

    def _fail_first_start(self, _logger) -> None:
        start_calls.append(1)
        if len(start_calls) == 1:
            raise RuntimeError("Simulated Start-ScheduledTask failure")

    monkeypatch.setattr(ServiceController, "stop", lambda self, _logger: None)
    monkeypatch.setattr(ServiceController, "start", _fail_first_start)

    rc = apply_patch(
        patch_path,
        install_dir,
        data_dir=data_dir,
        trust_bundle_path=trust_bundle,
        service_mode="windows-task",
        service_name="CustomTask",
        skip_preflight_import=True,
        skip_db_backup=True,
    )
    assert rc == EXIT_ROLLED_BACK
    st = load_release_state(install_dir)
    assert st.pending is None
    assert st.active == "0.1.0+aaa1111"
    assert st.highest_seen_seq == 10
    assert st.last_update_result == "rolled_back"
    assert (install_dir / "tester.exe").read_bytes() == b"OLD_LAUNCHER"
    assert len(start_calls) == 2


def test_rollback_supports_flat_app_fallback_and_validates_restore_db_before_stop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from server.update import EXIT_BAD_INPUT
    from server.update.applier import rollback_release
    from server.update.service_control import ServiceController

    install_dir = tmp_path / "inst"
    data_dir = tmp_path / "data"
    install_dir.mkdir()
    data_dir.mkdir()
    (install_dir / "app").mkdir()
    (install_dir / "releases" / "0.1.0+aaa1111" / "app").mkdir(parents=True)
    save_release_state(
        install_dir,
        ReleaseState(
            active="0.1.0+aaa1111",
            previous="",
            last_known_good="0.1.0+aaa1111",
            highest_seen_seq=10,
        ),
    )

    stopped = False

    def _fake_stop(self, _logger) -> None:
        nonlocal stopped
        stopped = True

    monkeypatch.setattr(ServiceController, "stop", _fake_stop)

    # 1. Missing --restore-db must fail BEFORE stopping the service
    rc_bad = rollback_release(
        install_dir,
        data_dir=data_dir,
        restore_db_path=tmp_path / "missing.sqlite3",
        service_mode="windows-task",
    )
    assert rc_bad == EXIT_BAD_INPUT
    assert stopped is False

    # 2. Empty `previous` with flat <install>/app rolls back cleanly to flat app/
    rc_ok = rollback_release(
        install_dir,
        data_dir=data_dir,
        service_mode="none",
    )
    assert rc_ok == EXIT_OK
    st = load_release_state(install_dir)
    assert st.active == ""
    assert st.previous == "0.1.0+aaa1111"
    assert st.last_update_result == "manual_rollback"

