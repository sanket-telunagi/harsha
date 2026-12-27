"""Unit tests for the high-speed remote file & folder downloader."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import pytest

from server.auth.actor import Actor
from server.downloads.engine import build_tar_stream_command
from server.downloads.resume import (
    append_folder_manifest,
    atomic_write_json,
    cleanup_part_files,
    clear_folder_manifest,
    compute_fingerprint,
    fingerprint_matches,
    load_folder_manifest,
    load_part_meta,
    plan_chunks,
    safe_join_dest,
    sanitize_segment,
    save_part_meta,
)
from server.downloads.schemas import (
    CreateDownloadRequest,
    DownloadOptions,
    RemoteSource,
)
from server.downloads.service import DownloadService
from server.errors import TesterError
from server.mcp import tools as mcp_tools
from server.notebooks.sdk import tester
from server.ssh.service import normalize_tunnel_route


def _actor(user_id: str, role: str = "member") -> Actor:
    return Actor(
        user_id=user_id,
        email=f"{user_id}@example.com",
        full_name=user_id,
        platform_role=role,  # type: ignore[arg-type]
        team_id="team-1",
        team_role="owner",
        credential="session",
        credential_id="sess-1",
        scopes=frozenset(),
    )


def test_sanitize_segment_handles_ntfs_and_invalid_chars() -> None:
    assert sanitize_segment("normal-file_1.tar.gz") == "normal-file_1.tar.gz"
    assert sanitize_segment("CON") == "_CON"
    assert sanitize_segment("nul.txt") == "_nul.txt"
    assert sanitize_segment("COM1") == "_COM1"
    assert sanitize_segment("lpt9.log") == "_lpt9.log"
    assert sanitize_segment("bad:name*with?chars") == "bad_name_with_chars"
    assert sanitize_segment("trailing. .") == "trailing"
    assert sanitize_segment("..") == "_"
    assert sanitize_segment("...") == "_"


def test_safe_join_dest_blocks_traversal_and_zip_slip(tmp_path: Path) -> None:
    root = tmp_path / "dl"
    root.mkdir()
    assert safe_join_dest(root, "../../etc/passwd") is None
    assert safe_join_dest(root, "a/../../outside.txt") is None
    assert safe_join_dest(root, "..\\..\\windows\\system32") is None
    assert safe_join_dest(root, "") is None
    assert safe_join_dest(root, ".") is None

    ok = safe_join_dest(root, "nested/dir/CON.txt")
    assert ok is not None
    assert ok.is_relative_to(root.resolve())
    assert ok.name == "_CON.txt"

    abs_like = safe_join_dest(root, "/leading/slash/file.bin")
    assert abs_like is not None
    assert abs_like.is_relative_to(root.resolve())
    assert abs_like.name == "file.bin"


def test_plan_chunks_covers_full_range() -> None:
    assert plan_chunks(0, 16 * 1024 * 1024) == []
    small = plan_chunks(500, 16 * 1024 * 1024)
    assert small == [(0, 0, 500)]

    mb = 1024 * 1024
    chunks = plan_chunks(35 * mb, 16 * mb)
    assert chunks == [
        (0, 0, 16 * mb),
        (1, 16 * mb, 16 * mb),
        (2, 32 * mb, 3 * mb),
    ]
    assert sum(c[2] for c in chunks) == 35 * mb


def test_fingerprint_and_part_meta_roundtrip(tmp_path: Path) -> None:
    fp1 = compute_fingerprint(b"hello-head", b"world-tail", 1024, 999)
    fp2 = compute_fingerprint(b"hello-head", b"world-tail", 1024, 999)
    fp_changed = compute_fingerprint(b"hello-head", b"DIFF-tail!", 1024, 999)
    assert fingerprint_matches(fp1, fp2) is True
    assert fingerprint_matches(fp1, fp_changed) is False

    final_path = tmp_path / "dump.parquet"
    meta_payload = {"remotePath": "/data/dump.parquet", "chunkSize": 16, "completedChunks": [0, 2]}
    save_part_meta(final_path, meta_payload)
    assert load_part_meta(final_path) == meta_payload

    part_path = final_path.with_name(final_path.name + ".part")
    part_path.write_bytes(b"partial")
    cleanup_part_files(final_path, remove_part=True)
    assert load_part_meta(final_path) is None
    assert not part_path.exists()

    json_path = tmp_path / "custom.json"
    atomic_write_json(json_path, {"ok": True})
    assert json_path.read_text(encoding="utf-8") == '{"ok":true}'


def test_folder_manifest_append_load_clear(tmp_path: Path) -> None:
    dest = tmp_path / "folder"
    assert load_folder_manifest(dest) == set()
    append_folder_manifest(dest, ["a/1.txt", "b/2.txt"])
    append_folder_manifest(dest, ["c/3.txt"])
    assert load_folder_manifest(dest) == {"a/1.txt", "b/2.txt", "c/3.txt"}
    clear_folder_manifest(dest)
    assert load_folder_manifest(dest) == set()


def test_build_tar_stream_command_escapes_shell_metachars() -> None:
    cmd_zstd = build_tar_stream_command("/var/data/my dir; rm -rf x", use_zstd=True)
    assert "tar -cf - -C /var/data 'my dir; rm -rf x'" in cmd_zstd
    assert "zstd -T0 -3 -c" in cmd_zstd

    cmd_plain = build_tar_stream_command("/opt/logs", use_zstd=False)
    assert cmd_plain == "tar -cf - -C /opt logs"


def test_normalize_tunnel_route_handles_both_prefixes() -> None:
    assert normalize_tunnel_route("target:t1", None) == ("t1", None)
    assert normalize_tunnel_route("tunnel:o1", None) == (None, "o1")
    assert normalize_tunnel_route(None, "tunnel:o2") == (None, "o2")
    assert normalize_tunnel_route(None, "target:t2") == ("t2", None)
    assert normalize_tunnel_route("raw-t", None) == ("raw-t", None)
    assert normalize_tunnel_route(None, "raw-o") == (None, "raw-o")


def test_download_service_lifecycle_and_rbac(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def _run() -> None:
        started = asyncio.Event()

        async def _fake_download_file(
            *args: Any, stop_event: asyncio.Event, on_stats: Any, **kwargs: Any
        ) -> tuple[str | None, bool, str]:
            on_stats(total_bytes=1024, chunks_total=1, chunks_done=0, workers=2)
            started.set()
            await stop_event.wait()
            from server.downloads.engine import TransferPaused

            raise TransferPaused()

        monkeypatch.setattr(
            "server.downloads.service.download_file_resumable",
            _fake_download_file,
        )

        svc = DownloadService()
        alice = _actor("alice")
        bob = _actor("bob")
        admin = _actor("admin", role="admin")

        req = CreateDownloadRequest(
            source=RemoteSource(host="10.0.0.5", username="ubuntu"),
            remote_path="/data/big.bin",
            kind="file",
            options=DownloadOptions(destination_dir=str(tmp_path)),
        )
        view = await svc.create_job(alice, req, "req-1")
        await asyncio.wait_for(started.wait(), timeout=2.0)

        assert len(svc.list_jobs(alice)) == 1
        assert svc.list_jobs(bob) == []
        assert len(svc.list_jobs(admin)) == 1

        with pytest.raises(TesterError):
            svc.pause(bob, view.id)

        paused = svc.pause(alice, view.id)
        assert paused.state == "paused"

        cancelled = svc.cancel(alice, view.id)
        assert cancelled.state == "cancelled"

        svc.delete(alice, view.id)
        assert svc.list_jobs(alice) == []
        await svc.close()

    asyncio.run(_run())


def test_mcp_download_tools_and_sdk_exports() -> None:
    tool_names = {t.name for t in mcp_tools.TOOLS}
    expected = {
        "download_browse",
        "download_start",
        "download_list",
        "download_pause",
        "download_resume",
        "download_cancel",
    }
    assert expected.issubset(tool_names)
    assert hasattr(tester, "downloads")
    assert "tester.downloads" in str(tester.help("infra"))
