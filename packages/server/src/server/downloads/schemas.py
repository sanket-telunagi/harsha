"""Pure msgspec data contracts for the high-speed remote file & folder downloader."""

from typing import Literal

import msgspec

AuthMethod = Literal["password", "key"]
FolderMode = Literal["auto_hybrid", "tar_zstd", "sftp"]
JobState = Literal[
    "queued", "connecting", "running", "paused", "completed", "failed", "cancelled"
]
EntryKind = Literal["file", "dir", "symlink", "other"]


class RemoteSource(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, frozen=True, kw_only=True
):
    host: str
    port: int = 22
    username: str
    auth_method: AuthMethod = "password"
    password: str | None = None
    private_key: str | None = None
    passphrase: str | None = None
    host_key: str | None = None
    # Reuse existing SSH server origin (`tunnel:<id>`) or pinned target (`target:<id>`).
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None
    label: str = ""


class RemoteBrowseRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, frozen=True, kw_only=True
):
    source: RemoteSource
    path: str = "."


class RemoteEntry(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    name: str
    path: str
    kind: EntryKind
    size: int = 0
    mtime_ns: int = 0
    mode: int = 0


class RemoteBrowseResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    path: str
    parent: str | None
    entries: list[RemoteEntry]
    routed_via: str = "direct"


class DownloadOptions(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, frozen=True, kw_only=True
):
    # Empty = default OS Downloads/tester-downloads folder.
    destination_dir: str = ""
    chunk_size_mb: int = 16
    max_connections: int = 4
    folder_mode: FolderMode = "auto_hybrid"
    hybrid_large_mb: int = 16
    verify_blake3: bool = True
    follow_symlinks: bool = False


class CreateDownloadRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, frozen=True, kw_only=True
):
    source: RemoteSource
    remote_path: str
    kind: Literal["file", "dir", "auto"] = "auto"
    options: DownloadOptions = msgspec.field(default_factory=DownloadOptions)


class DownloadJobView(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    name: str
    remote_path: str
    local_path: str
    kind: Literal["file", "dir"]
    state: JobState
    mode_used: str = "sftp"
    routed_via: str = "direct"
    source_host: str = ""
    total_bytes: int = 0
    downloaded_bytes: int = 0
    speed_bps: float = 0.0
    eta_seconds: float | None = None
    files_total: int = 1
    files_done: int = 0
    chunks_total: int = 0
    chunks_done: int = 0
    workers: int = 1
    resumed: bool = False
    blake3: str | None = None
    error: str | None = None
    created_at: int = 0
    started_at: int | None = None
    finished_at: int | None = None


class DownloadJobsResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    jobs: list[DownloadJobView]
    default_dir: str


class DownloadJobResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    job: DownloadJobView
