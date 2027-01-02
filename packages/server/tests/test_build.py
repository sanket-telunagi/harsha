import os
import stat
from pathlib import Path

import pytest

from server.build import (
    BuildContext,
    _default_origin_for,
    _remove_tree,
    generate_docker,
    generate_linux_systemd,
    generate_target_readme,
    generate_windows_direct,
    generate_windows_proxy,
)


def test_remove_tree_clears_readonly_files(tmp_path: Path) -> None:
    target = tmp_path / "dist_out"
    dll_dir = target / "app" / "runtime" / "DLLs"
    dll_dir.mkdir(parents=True)
    dll_file = dll_dir / "libcrypto-3-x64.dll"
    dll_file.write_bytes(b"dll")
    os.chmod(dll_file, stat.S_IREAD)

    _remove_tree(target)
    assert not target.exists()


def test_remove_tree_reports_locking_process(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import shutil

    import server.build as build_mod

    target = tmp_path / "windows-direct"
    target.mkdir()
    real_rmtree = shutil.rmtree

    def _deny(path: object, *args: object, **kwargs: object) -> None:
        if Path(str(path)) == target:
            raise PermissionError(
                5, "Access is denied", str(target / "libcrypto-3-x64.dll")
            )
        real_rmtree(path, *args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(build_mod.shutil, "rmtree", _deny)
    monkeypatch.setattr(build_mod.time, "sleep", lambda _s: None)
    monkeypatch.setattr(
        build_mod,
        "_find_locking_processes",
        lambda _p: [(14132, "python.exe", str(target / "app" / "runtime" / "python.exe"))],
    )

    with pytest.raises(RuntimeError, match="PID 14132"):
        _remove_tree(target)


def test_all_targets_honor_custom_host_and_port(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import server.build as build_mod

    fake_dist = tmp_path / "fake_dist"
    fake_dist.mkdir()
    (fake_dist / "index.html").write_text("<html></html>", encoding="utf-8")

    monkeypatch.setattr(build_mod, "build_frontend", lambda *_a, **_kw: fake_dist)
    monkeypatch.setattr(
        build_mod,
        "build_wheel",
        lambda _root, dest: dest.mkdir(parents=True, exist_ok=True)
        or (dest / "server-0.1.0-py3-none-any.whl").write_bytes(b"whl")
        and (dest / "server-0.1.0-py3-none-any.whl"),
    )
    monkeypatch.setattr(
        build_mod,
        "build_windows_launcher",
        lambda _root, dest: (dest / "tester.exe").write_bytes(b"exe"),
    )

    port = 9443
    host = "10.20.30.40"
    origin = _default_origin_for(host, port)
    assert origin == "http://10.20.30.40:9443"

    ctx = BuildContext(
        repo_root=tmp_path,
        out_dir=tmp_path / "out",
        target="windows-direct",
        format="wheel",
        release=True,
        skip_frontend=True,
        zip_output=False,
        port=port,
        host=host,
        origin=origin,
    )

    win_dir = tmp_path / "out" / "windows-direct"
    generate_windows_direct(ctx, win_dir)
    generate_target_readme(win_dir, "windows-direct", "wheel", 1.0, 1024, port)

    for rel in (
        "scripts/install-task.ps1",
        "scripts/uninstall-task.ps1",
        "scripts/run-server.ps1",
        "scripts/setup-firewall.ps1",
        "scripts/setup-admin.ps1",
        "config/tester.toml.template",
        "README.md",
    ):
        text = (win_dir / rel).read_text(encoding="utf-8")
        assert "8787" not in text, f"Found hardcoded 8787 in {rel}"
        assert "9443" in text, f"Expected custom port 9443 in {rel}"

    toml_text = (win_dir / "config" / "tester.toml.template").read_text(encoding="utf-8")
    assert 'host = "10.20.30.40"' in toml_text
    assert 'origin = "http://10.20.30.40:9443"' in toml_text

    proxy_dir = tmp_path / "out" / "windows-proxy"
    generate_windows_proxy(ctx, proxy_dir)
    for rel in (
        "scripts/Caddyfile",
        "scripts/web.config",
        "scripts/install-service.ps1",
        "config/tester.toml.template",
    ):
        text = (proxy_dir / rel).read_text(encoding="utf-8")
        assert "8787" not in text, f"Found hardcoded 8787 in windows-proxy/{rel}"
        assert "9443" in text

    linux_dir = tmp_path / "out" / "linux-systemd"
    generate_linux_systemd(ctx, linux_dir)
    for rel in (
        "scripts/tester.service",
        "scripts/nginx.conf",
        "config/tester.toml.template",
    ):
        text = (linux_dir / rel).read_text(encoding="utf-8")
        assert "8787" not in text, f"Found hardcoded 8787 in linux-systemd/{rel}"
        assert "9443" in text

    docker_dir = tmp_path / "out" / "docker"
    generate_docker(ctx, docker_dir)
    for rel in (
        "scripts/Dockerfile",
        "scripts/docker-compose.yml",
        "config/tester.toml.template",
    ):
        text = (docker_dir / rel).read_text(encoding="utf-8")
        assert "8787" not in text, f"Found hardcoded 8787 in docker/{rel}"
        assert "9443" in text


def test_build_clean_removes_out_dir(tmp_path: Path) -> None:
    from server.build import run_build

    target = tmp_path / "target_out"
    (target / "release" / "nested").mkdir(parents=True)
    (target / "release" / "nested" / "artifact.bin").write_bytes(b"12345")

    rc = run_build(out_dir=target, clean=True, verbose=True)
    assert rc == 0
    assert not target.exists()

    # Running again when nothing exists is a clean no-op
    assert run_build(out_dir=target, clean=True) == 0


def test_archive_release_manifest_preserves_original_on_drift(tmp_path: Path) -> None:
    from server.build import _archive_release_manifest
    from server.update.manifest import ReleaseManifest

    m1 = ReleaseManifest(
        version="0.2.6+1b07c7d",
        base_version="0.2.6",
        git_sha="1b07c7d",
        build_seq=88,
        created_at="2027-01-02T16:25:00Z",
        platform="windows-x86_64",
        python_abi="cp312-win_amd64",
        runtime_hash="b3:aaa",
        frontend={"assets/old.js": {"blake3": "b3:111", "size": 10}},
    )
    m2_same = ReleaseManifest(
        version="0.2.6+1b07c7d",
        base_version="0.2.6",
        git_sha="1b07c7d",
        build_seq=88,
        created_at="2027-01-02T16:30:00Z",
        platform="windows-x86_64",
        python_abi="cp312-win_amd64",
        runtime_hash="b3:aaa",
        frontend={"assets/old.js": {"blake3": "b3:111", "size": 10}},
    )
    m3_drifted = ReleaseManifest(
        version="0.2.6+1b07c7d",
        base_version="0.2.6",
        git_sha="1b07c7d",
        build_seq=88,
        created_at="2027-01-02T16:47:00Z",
        platform="windows-x86_64",
        python_abi="cp312-win_amd64",
        runtime_hash="b3:aaa",
        frontend={"assets/new.js": {"blake3": "b3:222", "size": 20}},
    )

    p1 = _archive_release_manifest(tmp_path, m1)
    assert p1.name == "manifest-0.2.6+1b07c7d.json"

    # Same inventory keeps the canonical path untouched
    p2 = _archive_release_manifest(tmp_path, m2_same)
    assert p2 == p1

    # Different inventory MUST NOT overwrite the canonical shipped manifest
    p3 = _archive_release_manifest(tmp_path, m3_drifted)
    assert p3 != p1
    assert ".alt-" in p3.name
    assert ReleaseManifest.from_bytes(p1.read_bytes()).frontend == m1.frontend
    assert ReleaseManifest.from_bytes(p3.read_bytes()).frontend == m3_drifted.frontend


def test_verify_frontend_asset_refs_detects_missing(tmp_path: Path) -> None:
    from server.update.manifest import verify_frontend_asset_refs

    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "ok.js").write_text("export {};", encoding="utf-8")
    (tmp_path / "index.html").write_text(
        '<script type="module" src="/assets/ok.js"></script>'
        '<link rel="modulepreload" href="/assets/missing.js?v=1">',
        encoding="utf-8",
    )
    total, missing = verify_frontend_asset_refs(tmp_path)
    assert total == 2
    assert missing == ["assets/missing.js"]
