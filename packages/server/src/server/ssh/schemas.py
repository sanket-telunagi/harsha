"""Data contracts for audited SSH command execution and bounded file reads."""

from typing import Literal

import msgspec

AuthMethod = Literal["password", "key"]


class SshTargetFields(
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
    # Route through an existing SSH server origin (`tunnel:<id>` / `tunnelId`)
    # or a pinned tunnel target (`target:<id>` / `tunnelTargetId`).
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None


class SshExecRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, frozen=True, kw_only=True
):
    target: SshTargetFields
    command: str
    stdin: str | None = None
    timeout_seconds: float = 30.0
    max_output_bytes: int = 262_144


class SshExecResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    exit_code: int
    stdout: str
    stderr: str
    truncated: bool = False
    duration_ms: int = 0
    routed_via: str = "direct"


class SshReadFileRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, frozen=True, kw_only=True
):
    target: SshTargetFields
    path: str
    max_bytes: int = 262_144
    tail: bool = False
    timeout_seconds: float = 20.0


class SshReadFileResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    path: str
    content: str
    bytes_read: int
    truncated: bool = False
    routed_via: str = "direct"
