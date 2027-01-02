import re
import time
from datetime import UTC, datetime
from typing import Any, cast

import apsw
import uuid_utils

from server.auth.actor import Actor
from server.auth.throttle import record_audit
from server.config import Settings
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.mail import (
    send_tunnel_access_decision_email,
    send_tunnel_access_request_email,
)
from server.paths import get_db_path
from server.tunnels.access import (
    Principal,
    can_request,
    effective_access,
    is_manager,
    now_ms,
    target_levels,
)
from server.tunnels.egress import validate_hop_host, validate_target_host
from server.tunnels.leases import TunnelManager
from server.tunnels.repository import (
    ACCESS_RANK,
    Access,
    TargetRow,
    TunnelRow,
    approver_emails,
    available_access,
    get_access_request,
    get_hops,
    get_target,
    get_tunnel,
    list_all_targets,
    list_reviewable_requests,
    list_shares,
    list_targets_for_tunnel,
    list_tunnels,
    list_user_grants,
    list_user_requests,
    member_team_ids,
    owned_team_ids,
    target_credentials,
)
from server.tunnels.schemas import (
    AccessRequestCreate,
    AccessRequestView,
    BastionConfigResponse,
    BastionHopConfig,
    ConnectionCheckRequest,
    ConnectionCheckResponse,
    CreateTunnelRequest,
    CredentialView,
    GrantView,
    HopCheckView,
    HopCredentialRequest,
    HopInput,
    HopView,
    HostKeyApproveRequest,
    ManagedTargetView,
    ProbeResponse,
    ReviewRequest,
    ShareRequest,
    ShareView,
    StoredCheckRequest,
    TargetAccessResponse,
    TargetCredentialRequest,
    TargetInput,
    TargetProbeView,
    TeamOption,
    TunnelsResponse,
    TunnelStatusView,
    TunnelView,
    UpdateTargetRequest,
    UpdateTunnelRequest,
    UserGrantRequest,
    UserTargetView,
)
from server.tunnels.supervisor import (
    HopConfig,
    TunnelError,
    check_hops,
    client_public_key,
    host_key_fingerprint,
)
from server.tunnels.vault import (
    KEY_VERSION,
    HopSecret,
    TargetSecret,
    TunnelVault,
    hop_row_id,
)

DAY_MS = 86_400_000
MAX_REQUEST_DAYS = 90
PENDING_DAYS = 14
MAX_PENDING_PER_USER = 10
REJECTION_COOLDOWN_MS = DAY_MS
DECISION_VISIBLE_MS = 7 * DAY_MS
MAX_KEY_TEXT = 16_384


def _invalid(message: str, field: str | None = None) -> TesterError:
    return TesterError(
        "tunnel.invalid_request", message, 400, {field: message} if field else None
    )


def _clean_text(
    value: str, field: str, *, minimum: int, maximum: int, label: str
) -> str:
    text = value.strip()
    if len(text) < minimum or len(text) > maximum:
        if minimum:
            raise _invalid(f"{label} must be {minimum} to {maximum} characters.", field)
        raise _invalid(f"{label} must be at most {maximum} characters.", field)
    if any(ord(char) < 32 for char in text):
        raise _invalid(f"{label} cannot contain control characters.", field)
    return text


def _check_port(port: int, field: str) -> int:
    if not 1 <= port <= 65535:
        raise _invalid("Port must be between 1 and 65535.", field)
    return port


def _check_range(value: int, low: int, high: int, field: str, label: str) -> int:
    if not low <= value <= high:
        raise _invalid(f"{label} must be between {low} and {high}.", field)
    return value


def _format_date(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=UTC).strftime("%Y-%m-%d %H:%M UTC")


def _permit(host: str, port: int) -> str:
    return f"[{host}]:{port}" if ":" in host else f"{host}:{port}"


def _request_view(
    row: dict[str, Any], current_access: str | None = None
) -> AccessRequestView:
    return AccessRequestView(
        id=row["id"],
        target_id=row["target_id"],
        target_name=row["target_name"],
        environment=row["environment"],
        tunnel_name=row["tunnel_name"],
        user_id=row["user_id"],
        user_name=row["user_name"],
        user_email=row["user_email"],
        access=row["access"],
        duration_days=max(1, row["duration_seconds"] // 86_400),
        reason=row["reason"],
        status=row["status"],
        granted_access=row["granted_access"],
        granted_expires_at=row["granted_expires_at"],
        review_note=row["review_note"],
        created_at=row["created_at"],
        pending_until=row["pending_until"],
        reviewed_at=row["reviewed_at"],
        reviewer_name=row["reviewer_name"],
        current_access=current_access,
    )


class TunnelService:
    def __init__(
        self,
        writer: DatabaseWriter,
        settings: Settings,
        manager: TunnelManager,
        vault: TunnelVault,
    ) -> None:
        self.writer = writer
        self.settings = settings
        self.manager = manager
        self.vault = vault
        manager.on_sweep = self.sweep

    def _conn(self) -> apsw.Connection:
        return open_connection(get_db_path())

    # Authorization helpers

    def _require_owner_permission(
        self, conn: apsw.Connection, actor: Actor, owner_team_id: str | None
    ) -> None:
        if actor.platform_role == "admin":
            if owner_team_id is not None:
                team = (
                    conn.cursor()
                    .execute("SELECT status FROM teams WHERE id = ?", (owner_team_id,))
                    .fetchone()
                )
                if team is None or team[0] != "active":
                    raise _invalid("Choose an active team.", "ownerTeamId")
            return
        if owner_team_id is None:
            raise TesterError(
                "auth.forbidden",
                "Only platform administrators can create platform tunnels.",
                403,
            )
        if owner_team_id not in owned_team_ids(conn, actor.user_id):
            raise TesterError(
                "auth.forbidden",
                "Only owners of this team can create its tunnels.",
                403,
            )

    def _require_tunnel_manager(
        self, conn: apsw.Connection, actor: Actor, tunnel_id: str
    ) -> TunnelRow:
        tunnel = get_tunnel(conn, tunnel_id)
        if tunnel is None:
            raise TesterError("tunnel.not_found", "Tunnel not found.", 404)
        is_mgr = (
            actor.platform_role == "admin"
            or (tunnel.owner_team_id is None and tunnel.created_by == actor.user_id)
            or is_manager(
                conn, actor.user_id, actor.platform_role, tunnel.owner_team_id
            )
        )
        if not is_mgr:
            raise TesterError("tunnel.not_found", "Tunnel not found.", 404)
        return tunnel

    def _require_target_manager(
        self, conn: apsw.Connection, actor: Actor, target_id: str
    ) -> TargetRow:
        target = get_target(conn, target_id)
        if target is None:
            raise TesterError("tunnel.not_found", "Target not found.", 404)
        tunnel = get_tunnel(conn, target.tunnel_id)
        is_mgr = (
            actor.platform_role == "admin"
            or (
                tunnel is not None
                and tunnel.owner_team_id is None
                and tunnel.created_by == actor.user_id
            )
            or is_manager(
                conn, actor.user_id, actor.platform_role, target.owner_team_id
            )
        )
        if not is_mgr:
            raise TesterError("tunnel.not_found", "Target not found.", 404)
        return target

    async def _audit(
        self,
        actor: Actor,
        action: str,
        request_id: str,
        details: dict[str, Any],
        outcome: str = "success",
    ) -> None:
        await self.writer.execute_write(
            lambda conn: record_audit(
                conn,
                action,
                outcome,
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details=details,
            )
        )

    # Hops

    def _hop_config(
        self, hop: HopInput, position: int, *, allow_loopback: bool = False
    ) -> HopConfig:
        host = validate_hop_host(hop.host, allow_loopback=allow_loopback)
        _check_port(hop.port, f"hops.{position}.port")
        username = _clean_text(
            hop.username,
            f"hops.{position}.username",
            minimum=1,
            maximum=64,
            label="Username",
        )
        for value in (hop.private_key, hop.certificate, hop.password, hop.passphrase):
            if value is not None and len(value) > MAX_KEY_TEXT:
                raise _invalid("Credential text is too long.", f"hops.{position}")
        secret = HopSecret(
            private_key=hop.private_key.strip() + "\n" if hop.private_key else None,
            passphrase=hop.passphrase or None,
            certificate=hop.certificate.strip() if hop.certificate else None,
            password=hop.password or None,
        )
        host_key = hop.host_key.strip() if hop.host_key else None
        if host_key:
            host_key_fingerprint(host_key)
        return HopConfig(
            position=position,
            host=host,
            port=hop.port,
            username=username,
            auth_method=hop.auth_method,
            secret=secret,
            host_key_policy=hop.host_key_policy,
            host_key=host_key or None,
        )

    def _hop_configs(
        self, hops: list[HopInput], *, allow_loopback: bool = False
    ) -> list[HopConfig]:
        if not 1 <= len(hops) <= 4:
            raise _invalid("A tunnel has 1 to 4 hops.", "hops")
        return [
            self._hop_config(hop, index + 1, allow_loopback=allow_loopback)
            for index, hop in enumerate(hops)
        ]

    def _check_target_address(
        self, actor: Actor, host: str | None, port: int | None
    ) -> tuple[str, int] | None:
        if host is None or not host.strip():
            return None
        if port is None:
            raise _invalid("Enter a target port.", "targetPort")
        normalized = validate_target_host(
            host, allow_bastion_loopback=actor.platform_role == "admin"
        )
        return normalized, _check_port(port, "targetPort")

    async def check_connection(
        self, actor: Actor, data: ConnectionCheckRequest
    ) -> ConnectionCheckResponse:
        conn = self._conn()
        try:
            self._require_owner_permission(conn, actor, data.owner_team_id)
        finally:
            conn.close()
        configs = self._hop_configs(
            data.hops, allow_loopback=(actor.platform_role == "admin")
        )
        target = self._check_target_address(actor, data.target_host, data.target_port)
        try:
            results, probe = await check_hops(
                configs, self.manager.settings.runtime, target
            )
        except TunnelError as exc:
            raise TesterError(exc.code, exc.message, 400) from exc
        return self._check_response(results, probe)

    async def check_stored(
        self, actor: Actor, tunnel_id: str, data: StoredCheckRequest
    ) -> ConnectionCheckResponse:
        conn = self._conn()
        try:
            self._require_tunnel_manager(conn, actor, tunnel_id)
        finally:
            conn.close()
        spec = await self.manager.load_spec(tunnel_id)
        if spec is None:
            raise TesterError("tunnel.not_found", "Tunnel not found.", 404)
        hops = spec.hops
        if data.hop_position is not None:
            hop_index = next(
                (
                    index
                    for index, hop in enumerate(spec.hops)
                    if hop.position == data.hop_position
                ),
                None,
            )
            if hop_index is None:
                raise TesterError(
                    "tunnel.hop_not_found", "The requested SSH hop does not exist.", 400
                )
            hops = spec.hops[: hop_index + 1]
        target = self._check_target_address(actor, data.target_host, data.target_port)
        try:
            results, probe = await check_hops(
                hops, self.manager.settings.runtime, target
            )
        except TunnelError as exc:
            raise TesterError(exc.code, exc.message, 400) from exc
        return self._check_response(results, probe)

    @staticmethod
    def _check_response(results: list[Any], probe: Any) -> ConnectionCheckResponse:
        ok = all(result.status == "ok" for result in results) and (
            probe is None or probe.status == "ok"
        )
        return ConnectionCheckResponse(
            ok=ok,
            hops=[
                HopCheckView(
                    position=result.position,
                    status=result.status,
                    connection_ms=result.connection_ms,
                    fingerprint=result.fingerprint,
                    host_key=result.host_key,
                    message=result.message,
                )
                for result in results
            ],
            target=TargetProbeView(
                status=probe.status,
                channel_open_ms=probe.channel_open_ms,
                message=probe.message,
            )
            if probe is not None
            else None,
        )

    def _seal_hop(self, tunnel_id: str, hop: HopConfig) -> tuple[bytes, str | None]:
        if hop.auth_method == "password":
            if not hop.secret.password:
                raise _invalid(
                    f"Hop {hop.position} needs a password.", f"hops.{hop.position}"
                )
            public_sha = None
        else:
            try:
                public = client_public_key(hop)
            except TunnelError as exc:
                raise _invalid(exc.message, f"hops.{hop.position}") from exc
            if public is None:
                raise _invalid(
                    f"Hop {hop.position} needs a private key.", f"hops.{hop.position}"
                )
            if hop.auth_method == "certificate" and not hop.secret.certificate:
                raise _invalid(
                    f"Hop {hop.position} needs an OpenSSH certificate.",
                    f"hops.{hop.position}",
                )
            public_sha = public[1]
        blob = self.vault.seal(
            hop.secret,
            table="tunnel_hops",
            row_id=hop_row_id(tunnel_id, hop.position),
            purpose="hop_credential",
        )
        return blob, public_sha

    # Tunnels

    async def create_tunnel(
        self, actor: Actor, data: CreateTunnelRequest, request_id: str
    ) -> TunnelView:
        conn = self._conn()
        try:
            self._require_owner_permission(conn, actor, data.owner_team_id)
        finally:
            conn.close()
        if not data.acknowledge_shared_identity:
            raise _invalid(
                "Confirm that bastions log the tunnel's service account, not each user.",
                "acknowledgeSharedIdentity",
            )
        name = _clean_text(data.name, "name", minimum=1, maximum=80, label="Name")
        description = _clean_text(
            data.description, "description", minimum=0, maximum=200, label="Description"
        )
        _check_range(data.max_connections, 1, 4, "maxConnections", "SSH connections")
        _check_range(data.max_channels, 1, 512, "maxChannels", "Channels")
        configs = self._hop_configs(
            data.hops, allow_loopback=(actor.platform_role == "admin")
        )
        for hop in configs:
            if hop.host_key is None:
                raise TesterError(
                    "tunnel.host_key_required",
                    f"Approve hop {hop.position}'s host key before saving.",
                    400,
                    {
                        f"hops.{hop.position}.hostKey": "Run the connection check and confirm."
                    },
                )
        tunnel_id = str(uuid_utils.uuid7())
        sealed = [self._seal_hop(tunnel_id, hop) for hop in configs]
        now = now_ms()

        def write(conn: apsw.Connection) -> None:
            cursor = conn.cursor()
            try:
                cursor.execute(
                    """
                    INSERT INTO tunnels (id, owner_team_id, name, description, enabled,
                      keep_warm, max_connections, max_channels, created_by, created_at, updated_at)
                    VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tunnel_id,
                        data.owner_team_id,
                        name,
                        description,
                        int(data.keep_warm),
                        data.max_connections,
                        data.max_channels,
                        actor.user_id,
                        now,
                        now,
                    ),
                )
            except apsw.ConstraintError as exc:
                raise TesterError(
                    "tunnel.duplicate",
                    "A tunnel with this name already exists.",
                    409,
                    {"name": "A tunnel with this name already exists."},
                ) from exc
            for hop, (blob, public_sha) in zip(configs, sealed, strict=True):
                cursor.execute(
                    """
                    INSERT INTO tunnel_hops (tunnel_id, position, host, port, username,
                      auth_method, secret_encrypted, key_version, public_key_sha256,
                      host_key_policy, host_key, host_key_approved_by, host_key_approved_at,
                      rotated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tunnel_id,
                        hop.position,
                        hop.host,
                        hop.port,
                        hop.username,
                        hop.auth_method,
                        blob,
                        KEY_VERSION,
                        public_sha,
                        hop.host_key_policy,
                        hop.host_key,
                        actor.user_id,
                        now,
                        now,
                    ),
                )
            record_audit(
                conn,
                "tunnel.create",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "tunnelId": tunnel_id,
                    "ownerTeamId": data.owner_team_id,
                    "hops": len(configs),
                    "hostKeys": [
                        host_key_fingerprint(h.host_key or "") for h in configs
                    ],
                },
            )

        await self.writer.execute_write(write)
        await self.manager.tunnel_changed(tunnel_id)
        return self.get_tunnel_view(actor, tunnel_id)

    def _tunnel_view(self, conn: apsw.Connection, tunnel: TunnelRow) -> TunnelView:
        hops = get_hops(conn, tunnel.id)
        status = self.manager.status(tunnel.id)
        now = now_ms()
        return TunnelView(
            id=tunnel.id,
            owner_team_id=tunnel.owner_team_id,
            owner_team_name=tunnel.owner_team_name,
            name=tunnel.name,
            description=tunnel.description,
            enabled=tunnel.enabled,
            keep_warm=tunnel.keep_warm,
            max_connections=tunnel.max_connections,
            max_channels=tunnel.max_channels,
            created_at=tunnel.created_at,
            updated_at=tunnel.updated_at,
            hops=[
                HopView(
                    position=hop.position,
                    host=hop.host,
                    port=hop.port,
                    username=hop.username,
                    auth_method=hop.auth_method,
                    credential_configured=True,
                    public_key_sha256=hop.public_key_sha256,
                    host_key_policy=hop.host_key_policy,
                    host_key_fingerprint=_safe_fingerprint(hop.host_key),
                    host_key_approved_at=hop.host_key_approved_at,
                    rotated_at=hop.rotated_at,
                )
                for hop in hops
            ],
            targets=[
                self._managed_target(conn, target, now)
                for target in list_targets_for_tunnel(conn, tunnel.id)
            ],
            status=TunnelStatusView(
                state=status["state"],
                last_error_code=status["last_error_code"],
                last_error_message=status["last_error_message"],
                connections=status["connections"],
                channels=status["channels"],
                leases=status["leases"],
                connected_at=status["connected_at"],
            ),
        )

    def _managed_target(
        self, conn: apsw.Connection, target: TargetRow, now: int
    ) -> ManagedTargetView:
        credentials = target_credentials(conn, target.id)
        share_count = _count(
            conn,
            "SELECT count(*) FROM tunnel_target_shares "
            "WHERE target_id = ? AND (expires_at IS NULL OR expires_at > ?)",
            (target.id, now),
        )
        grant_count = _count(
            conn,
            "SELECT count(*) FROM tunnel_target_user_grants "
            "WHERE target_id = ? AND (expires_at IS NULL OR expires_at > ?)",
            (target.id, now),
        )
        pending = _count(
            conn,
            "SELECT count(*) FROM tunnel_access_requests "
            "WHERE target_id = ? AND status = 'pending' AND pending_until > ?",
            (target.id, now),
        )
        return ManagedTargetView(
            id=target.id,
            name=target.name,
            description=target.description,
            environment=target.environment,
            protocol=target.protocol,
            target_host=target.target_host,
            target_port=target.target_port,
            database_name=target.database_name,
            tls_mode=target.tls_mode,
            tls_server_name=target.tls_server_name,
            request_policy=target.request_policy,
            auto_access=target.auto_access,
            allow_bastion_loopback=target.allow_bastion_loopback,
            max_connections=target.max_connections,
            enabled=target.enabled,
            credentials=[
                CredentialView(
                    access=level,
                    username=value["username"],
                    rotated_at=value["rotated_at"],
                )
                for level, value in sorted(credentials.items())
            ],
            available_access=list(available_access(target.protocol, set(credentials))),
            share_count=share_count,
            grant_count=grant_count,
            pending_requests=pending,
        )

    def get_tunnel_view(self, actor: Actor, tunnel_id: str) -> TunnelView:
        conn = self._conn()
        try:
            tunnel = self._require_tunnel_manager(conn, actor, tunnel_id)
            return self._tunnel_view(conn, tunnel)
        finally:
            conn.close()

    def list_tunnels(self, actor: Actor) -> TunnelsResponse:
        conn = self._conn()
        try:
            owned = owned_team_ids(conn, actor.user_id)
            memberships = member_team_ids(conn, actor.user_id)
            accessible_teams = list(dict.fromkeys(owned + memberships))
            tunnels = list_tunnels(
                conn,
                owner_team_ids=None
                if actor.platform_role == "admin"
                else accessible_teams,
                user_id=actor.user_id,
            )
            teams = [
                TeamOption(id=row[0], name=row[1])
                for row in conn.cursor().execute(
                    "SELECT id, name FROM teams WHERE status = 'active' ORDER BY name COLLATE NOCASE"
                )
            ]
            return TunnelsResponse(
                tunnels=[self._tunnel_view(conn, tunnel) for tunnel in tunnels],
                teams=teams,
                owned_team_ids=owned,
                can_create_platform=actor.platform_role == "admin",
            )
        finally:
            conn.close()

    async def update_tunnel(
        self, actor: Actor, tunnel_id: str, data: UpdateTunnelRequest, request_id: str
    ) -> TunnelView:
        conn = self._conn()
        try:
            tunnel = self._require_tunnel_manager(conn, actor, tunnel_id)
        finally:
            conn.close()
        changes: dict[str, Any] = {}
        if data.name is not None:
            changes["name"] = _clean_text(
                data.name, "name", minimum=1, maximum=80, label="Name"
            )
        if data.description is not None:
            changes["description"] = _clean_text(
                data.description,
                "description",
                minimum=0,
                maximum=200,
                label="Description",
            )
        if data.enabled is not None:
            changes["enabled"] = int(data.enabled)
        if data.keep_warm is not None:
            changes["keep_warm"] = int(data.keep_warm)
        if data.max_connections is not None:
            changes["max_connections"] = _check_range(
                data.max_connections, 1, 4, "maxConnections", "SSH connections"
            )
        if data.max_channels is not None:
            changes["max_channels"] = _check_range(
                data.max_channels, 1, 512, "maxChannels", "Channels"
            )
        if changes:
            changes["updated_at"] = now_ms()

            def write(conn: apsw.Connection) -> None:
                assignments = ", ".join(f"{column} = ?" for column in changes)
                try:
                    conn.cursor().execute(
                        f"UPDATE tunnels SET {assignments} WHERE id = ? AND deleted_at IS NULL",
                        (*changes.values(), tunnel.id),
                    )
                except apsw.ConstraintError as exc:
                    raise TesterError(
                        "tunnel.duplicate",
                        "A tunnel with this name already exists.",
                        409,
                        {"name": "A tunnel with this name already exists."},
                    ) from exc
                record_audit(
                    conn,
                    "tunnel.update",
                    "success",
                    request_id,
                    actor_user_id=actor.user_id,
                    team_id=actor.team_id,
                    credential=actor.credential,
                    details={
                        "tunnelId": tunnel.id,
                        "fields": sorted(k for k in changes if k != "updated_at"),
                    },
                )

            await self.writer.execute_write(write)
            await self.manager.tunnel_changed(tunnel.id)
        return self.get_tunnel_view(actor, tunnel.id)

    async def delete_tunnel(
        self, actor: Actor, tunnel_id: str, request_id: str
    ) -> None:
        conn = self._conn()
        try:
            tunnel = self._require_tunnel_manager(conn, actor, tunnel_id)
        finally:
            conn.close()
        now = now_ms()

        def write(conn: apsw.Connection) -> None:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE tunnels SET deleted_at = ?, enabled = 0, updated_at = ? WHERE id = ?",
                (now, now, tunnel.id),
            )
            target_ids = [
                row[0]
                for row in cursor.execute(
                    "SELECT id FROM tunnel_targets WHERE tunnel_id = ? AND deleted_at IS NULL",
                    (tunnel.id,),
                )
            ]
            for target_id in target_ids:
                _soft_delete_target(cursor, target_id, now)
            cursor.execute("DELETE FROM tunnel_hops WHERE tunnel_id = ?", (tunnel.id,))
            record_audit(
                conn,
                "tunnel.delete",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={"tunnelId": tunnel.id, "targets": len(target_ids)},
            )

        await self.writer.execute_write(write)
        await self.manager.tunnel_deleted(tunnel.id)

    async def replace_hop_credential(
        self,
        actor: Actor,
        tunnel_id: str,
        position: int,
        data: HopCredentialRequest,
        request_id: str,
    ) -> TunnelView:
        conn = self._conn()
        try:
            tunnel = self._require_tunnel_manager(conn, actor, tunnel_id)
            hop = next(
                (h for h in get_hops(conn, tunnel.id) if h.position == position), None
            )
        finally:
            conn.close()
        if hop is None:
            raise TesterError("tunnel.not_found", "Hop not found.", 404)
        config = self._hop_config(
            HopInput(
                host=hop.host,
                port=hop.port,
                username=hop.username,
                auth_method=data.auth_method,
                private_key=data.private_key,
                passphrase=data.passphrase,
                certificate=data.certificate,
                password=data.password,
                host_key_policy=cast(Any, hop.host_key_policy),
                host_key=hop.host_key,
            ),
            position,
            allow_loopback=(actor.platform_role == "admin"),
        )
        blob, public_sha = self._seal_hop(tunnel.id, config)
        now = now_ms()

        def write(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                """
                UPDATE tunnel_hops SET auth_method = ?, secret_encrypted = ?, key_version = ?,
                  public_key_sha256 = ?, rotated_at = ?
                WHERE tunnel_id = ? AND position = ?
                """,
                (
                    config.auth_method,
                    blob,
                    KEY_VERSION,
                    public_sha,
                    now,
                    tunnel.id,
                    position,
                ),
            )
            record_audit(
                conn,
                "tunnel.credential.rotate",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "tunnelId": tunnel.id,
                    "hop": position,
                    "fingerprint": public_sha,
                },
            )

        await self.writer.execute_write(write)
        await self.manager.tunnel_changed(tunnel.id)
        return self.get_tunnel_view(actor, tunnel.id)

    async def approve_host_key(
        self,
        actor: Actor,
        tunnel_id: str,
        position: int,
        data: HostKeyApproveRequest,
        request_id: str,
    ) -> TunnelView:
        conn = self._conn()
        try:
            tunnel = self._require_tunnel_manager(conn, actor, tunnel_id)
            hop = next(
                (h for h in get_hops(conn, tunnel.id) if h.position == position), None
            )
        finally:
            conn.close()
        if hop is None:
            raise TesterError("tunnel.not_found", "Hop not found.", 404)
        host_key = data.host_key.strip()
        try:
            new_fingerprint = host_key_fingerprint(host_key)
        except TunnelError as exc:
            raise _invalid(exc.message, "hostKey") from exc
        old_fingerprint = _safe_fingerprint(hop.host_key)
        now = now_ms()

        def write(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                """
                UPDATE tunnel_hops SET host_key_policy = ?, host_key = ?,
                  host_key_approved_by = ?, host_key_approved_at = ?
                WHERE tunnel_id = ? AND position = ?
                """,
                (
                    data.host_key_policy,
                    host_key,
                    actor.user_id,
                    now,
                    tunnel.id,
                    position,
                ),
            )
            record_audit(
                conn,
                "tunnel.host_key.approve",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "tunnelId": tunnel.id,
                    "hop": position,
                    "oldFingerprint": old_fingerprint,
                    "newFingerprint": new_fingerprint,
                },
            )

        await self.writer.execute_write(write)
        await self.manager.tunnel_changed(tunnel.id)
        return self.get_tunnel_view(actor, tunnel.id)

    async def retry_tunnel(self, actor: Actor, tunnel_id: str) -> TunnelView:
        conn = self._conn()
        try:
            tunnel = self._require_tunnel_manager(conn, actor, tunnel_id)
        finally:
            conn.close()
        await self.manager.retry(tunnel.id)
        return self.get_tunnel_view(actor, tunnel.id)

    def bastion_config(self, actor: Actor, tunnel_id: str) -> BastionConfigResponse:
        conn = self._conn()
        try:
            tunnel = self._require_tunnel_manager(conn, actor, tunnel_id)
            hops = get_hops(conn, tunnel.id)
            targets = [t for t in list_targets_for_tunnel(conn, tunnel.id) if t.enabled]
        finally:
            conn.close()
        slug = re.sub(r"[^a-z0-9]+", "-", tunnel.name.lower()).strip("-") or "tunnel"
        result: list[BastionHopConfig] = []
        for index, hop in enumerate(hops):
            if index + 1 < len(hops):
                following = hops[index + 1]
                permit = [_permit(following.host, following.port)]
            else:
                permit = sorted(
                    {_permit(t.target_host, t.target_port) for t in targets}
                )
            line: str | None = None
            note: str | None = None
            if hop.auth_method == "password":
                note = (
                    "Password hops cannot carry authorized_keys options. Restrict this account "
                    f"in sshd_config: Match User {hop.username} / AllowTcpForwarding local / "
                    f"PermitTTY no / ForceCommand /bin/false / PermitOpen {' '.join(permit) or 'none'}"
                )
            else:
                try:
                    secret = self.vault.open(
                        hop.secret_encrypted,
                        HopSecret,
                        table="tunnel_hops",
                        row_id=hop_row_id(tunnel.id, hop.position),
                        purpose="hop_credential",
                        key_version=hop.key_version,
                    )
                    public = client_public_key(
                        HopConfig(
                            position=hop.position,
                            host=hop.host,
                            port=hop.port,
                            username=hop.username,
                            auth_method=hop.auth_method,
                            secret=secret,
                        )
                    )
                except (ValueError, TunnelError):
                    public = None
                if public is not None:
                    options = ",".join(
                        [
                            "restrict",
                            "port-forwarding",
                            *(f'permitopen="{p}"' for p in permit),
                        ]
                    )
                    key_part = " ".join(public[0].split()[:2])
                    line = f"{options} {key_part} tester-{slug}-hop{hop.position}"
                if not permit:
                    note = "Add a target before installing this line; it permits no forwarding yet."
            result.append(
                BastionHopConfig(
                    position=hop.position,
                    host=hop.host,
                    auth_method=hop.auth_method,
                    permit_open=permit,
                    authorized_keys_line=line,
                    note=note,
                )
            )
        return BastionConfigResponse(hops=result)

    # Targets

    def _validated_target(
        self,
        actor: Actor,
        tunnel_owner: str | None,
        merged: dict[str, Any],
    ) -> dict[str, Any]:
        merged["name"] = _clean_text(
            merged["name"], "name", minimum=1, maximum=80, label="Name"
        )
        merged["description"] = _clean_text(
            merged["description"],
            "description",
            minimum=0,
            maximum=200,
            label="Description",
        )
        merged["environment"] = _clean_text(
            merged["environment"],
            "environment",
            minimum=0,
            maximum=40,
            label="Environment",
        )
        if merged["allow_bastion_loopback"] and actor.platform_role != "admin":
            raise TesterError(
                "auth.forbidden",
                "Only platform administrators can allow loopback targets.",
                403,
            )
        merged["target_host"] = validate_target_host(
            merged["target_host"],
            allow_bastion_loopback=merged["allow_bastion_loopback"],
        )
        _check_port(merged["target_port"], "targetPort")
        _check_range(merged["max_connections"], 1, 256, "maxConnections", "Connections")
        if merged["protocol"] in ("postgres", "mysql"):
            if merged["database_name"]:
                merged["database_name"] = _clean_text(
                    merged["database_name"],
                    "databaseName",
                    minimum=1,
                    maximum=128,
                    label="Database",
                )
        else:
            merged["database_name"] = None
        if merged["tls_server_name"]:
            merged["tls_server_name"] = validate_target_host(
                merged["tls_server_name"], allow_bastion_loopback=True
            )
        else:
            merged["tls_server_name"] = None
        if merged["request_policy"] is None:
            merged["request_policy"] = "team" if tunnel_owner else "everyone"
        if tunnel_owner is None:
            if merged["request_policy"] == "team":
                raise _invalid(
                    "Platform tunnels have no owning team. Choose everyone or nobody.",
                    "requestPolicy",
                )
            if merged["auto_access"] != "none":
                raise _invalid(
                    "Platform tunnels have no owning team to grant automatically.",
                    "autoAccess",
                )
        return merged

    async def create_target(
        self, actor: Actor, tunnel_id: str, data: TargetInput, request_id: str
    ) -> ManagedTargetView:
        conn = self._conn()
        try:
            tunnel = self._require_tunnel_manager(conn, actor, tunnel_id)
        finally:
            conn.close()
        values = self._validated_target(
            actor,
            tunnel.owner_team_id,
            {
                "name": data.name,
                "description": data.description,
                "environment": data.environment,
                "protocol": data.protocol,
                "target_host": data.target_host,
                "target_port": data.target_port,
                "database_name": data.database_name,
                "tls_mode": data.tls_mode,
                "tls_server_name": data.tls_server_name,
                "request_policy": data.request_policy,
                "auto_access": data.auto_access,
                "allow_bastion_loopback": data.allow_bastion_loopback,
                "max_connections": data.max_connections,
                "enabled": data.enabled,
            },
        )
        target_id = str(uuid_utils.uuid7())
        now = now_ms()

        def write(conn: apsw.Connection) -> None:
            try:
                conn.cursor().execute(
                    """
                    INSERT INTO tunnel_targets (id, tunnel_id, name, description, environment,
                      protocol, target_host, target_port, database_name, tls_mode,
                      tls_server_name, request_policy, auto_access, allow_bastion_loopback,
                      max_connections, enabled, created_by, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        target_id,
                        tunnel.id,
                        values["name"],
                        values["description"],
                        values["environment"],
                        values["protocol"],
                        values["target_host"],
                        values["target_port"],
                        values["database_name"],
                        values["tls_mode"],
                        values["tls_server_name"],
                        values["request_policy"],
                        values["auto_access"],
                        int(values["allow_bastion_loopback"]),
                        values["max_connections"],
                        int(values["enabled"]),
                        actor.user_id,
                        now,
                        now,
                    ),
                )
            except apsw.ConstraintError as exc:
                raise TesterError(
                    "tunnel.duplicate",
                    "A target with this name already exists.",
                    409,
                    {"name": "A target with this name already exists."},
                ) from exc
            record_audit(
                conn,
                "tunnel.target.create",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "tunnelId": tunnel.id,
                    "targetId": target_id,
                    "protocol": values["protocol"],
                },
            )

        await self.writer.execute_write(write)
        return self.get_managed_target(actor, target_id)

    def get_managed_target(self, actor: Actor, target_id: str) -> ManagedTargetView:
        conn = self._conn()
        try:
            target = self._require_target_manager(conn, actor, target_id)
            return self._managed_target(conn, target, now_ms())
        finally:
            conn.close()

    async def update_target(
        self, actor: Actor, target_id: str, data: UpdateTargetRequest, request_id: str
    ) -> ManagedTargetView:
        conn = self._conn()
        try:
            target = self._require_target_manager(conn, actor, target_id)
        finally:
            conn.close()
        current = {
            "name": target.name,
            "description": target.description,
            "environment": target.environment,
            "protocol": target.protocol,
            "target_host": target.target_host,
            "target_port": target.target_port,
            "database_name": target.database_name,
            "tls_mode": target.tls_mode,
            "tls_server_name": target.tls_server_name,
            "request_policy": target.request_policy,
            "auto_access": target.auto_access,
            "allow_bastion_loopback": target.allow_bastion_loopback,
            "max_connections": target.max_connections,
            "enabled": target.enabled,
        }
        updates = {
            key: value
            for key, value in {
                "name": data.name,
                "description": data.description,
                "environment": data.environment,
                "target_host": data.target_host,
                "target_port": data.target_port,
                "database_name": data.database_name,
                "tls_mode": data.tls_mode,
                "tls_server_name": data.tls_server_name,
                "request_policy": data.request_policy,
                "auto_access": data.auto_access,
                "allow_bastion_loopback": data.allow_bastion_loopback,
                "max_connections": data.max_connections,
                "enabled": data.enabled,
            }.items()
            if value is not None
        }
        if (
            "allow_bastion_loopback" not in updates
            and current["allow_bastion_loopback"]
            and actor.platform_role != "admin"
            and "target_host" in updates
        ):
            updates["allow_bastion_loopback"] = False
        values = self._validated_target(
            actor, target.owner_team_id, {**current, **updates}
        )
        changed = sorted(key for key in values if values[key] != current[key])
        if changed:
            now = now_ms()

            def write(conn: apsw.Connection) -> None:
                assignments = ", ".join(f"{column} = ?" for column in changed)
                params = [
                    int(values[column])
                    if isinstance(values[column], bool)
                    else values[column]
                    for column in changed
                ]
                try:
                    conn.cursor().execute(
                        f"UPDATE tunnel_targets SET {assignments}, updated_at = ? WHERE id = ?",
                        (*params, now, target.id),
                    )
                except apsw.ConstraintError as exc:
                    raise TesterError(
                        "tunnel.duplicate",
                        "A target with this name already exists.",
                        409,
                        {"name": "A target with this name already exists."},
                    ) from exc
                record_audit(
                    conn,
                    "tunnel.target.update",
                    "success",
                    request_id,
                    actor_user_id=actor.user_id,
                    team_id=actor.team_id,
                    credential=actor.credential,
                    details={"targetId": target.id, "fields": changed},
                )

            await self.writer.execute_write(write)
            await self.manager.reauthorize(target_id=target.id)
        return self.get_managed_target(actor, target.id)

    async def delete_target(
        self, actor: Actor, target_id: str, request_id: str
    ) -> None:
        conn = self._conn()
        try:
            target = self._require_target_manager(conn, actor, target_id)
        finally:
            conn.close()
        now = now_ms()

        def write(conn: apsw.Connection) -> None:
            _soft_delete_target(conn.cursor(), target.id, now)
            record_audit(
                conn,
                "tunnel.target.delete",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={"targetId": target.id, "tunnelId": target.tunnel_id},
            )

        await self.writer.execute_write(write)
        await self.manager.reauthorize(target_id=target.id)

    async def set_target_credential(
        self,
        actor: Actor,
        target_id: str,
        access: Access,
        data: TargetCredentialRequest,
        request_id: str,
    ) -> ManagedTargetView:
        conn = self._conn()
        try:
            target = self._require_target_manager(conn, actor, target_id)
        finally:
            conn.close()
        if target.protocol not in ("postgres", "mysql"):
            raise _invalid("Only database targets have credentials.", "access")
        username = _clean_text(
            data.username, "username", minimum=1, maximum=128, label="Username"
        )
        if not data.password or len(data.password) > 1024:
            raise _invalid("Password must be 1 to 1024 characters.", "password")
        blob = self.vault.seal(
            TargetSecret(password=data.password),
            table="tunnel_target_credentials",
            row_id=f"{target.id}:{access}",
            purpose="target_credential",
        )
        now = now_ms()

        def write(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                """
                INSERT INTO tunnel_target_credentials
                  (target_id, access, username, secret_encrypted, key_version, rotated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (target_id, access) DO UPDATE SET
                  username = excluded.username,
                  secret_encrypted = excluded.secret_encrypted,
                  key_version = excluded.key_version,
                  rotated_at = excluded.rotated_at
                """,
                (target.id, access, username, blob, KEY_VERSION, now),
            )
            record_audit(
                conn,
                "tunnel.credential.rotate",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={"targetId": target.id, "access": access},
            )

        await self.writer.execute_write(write)
        return self.get_managed_target(actor, target.id)

    async def delete_target_credential(
        self, actor: Actor, target_id: str, access: Access, request_id: str
    ) -> ManagedTargetView:
        conn = self._conn()
        try:
            target = self._require_target_manager(conn, actor, target_id)
        finally:
            conn.close()

        def write(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                "DELETE FROM tunnel_target_credentials WHERE target_id = ? AND access = ?",
                (target.id, access),
            )
            record_audit(
                conn,
                "tunnel.credential.remove",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={"targetId": target.id, "access": access},
            )

        await self.writer.execute_write(write)
        await self.manager.reauthorize(target_id=target.id)
        return self.get_managed_target(actor, target.id)

    # Shares and grants

    def target_access(self, actor: Actor, target_id: str) -> TargetAccessResponse:
        conn = self._conn()
        try:
            target = self._require_target_manager(conn, actor, target_id)
            return TargetAccessResponse(
                shares=[ShareView(**row) for row in list_shares(conn, target.id)],
                grants=[GrantView(**row) for row in list_user_grants(conn, target.id)],
            )
        finally:
            conn.close()

    def _require_available(
        self, conn: apsw.Connection, target: TargetRow, access: str
    ) -> None:
        if access not in target_levels(conn, target):
            raise TesterError(
                "tunnel.access_unavailable",
                f"This target has no {access} credential configured.",
                409,
                {"access": f"Add a {access} credential first."},
            )

    async def put_share(
        self,
        actor: Actor,
        target_id: str,
        team_id: str,
        data: ShareRequest,
        request_id: str,
    ) -> TargetAccessResponse:
        conn = self._conn()
        try:
            target = self._require_target_manager(conn, actor, target_id)
            team = (
                conn.cursor()
                .execute("SELECT status FROM teams WHERE id = ?", (team_id,))
                .fetchone()
            )
            if team is None or team[0] != "active":
                raise TesterError("tunnel.not_found", "Team not found.", 404)
            if team_id == target.owner_team_id:
                raise _invalid(
                    "The owning team's access is set by automatic access on the target.",
                    "teamId",
                )
            self._require_available(conn, target, data.access)
        finally:
            conn.close()
        now = now_ms()
        expires_at = None
        if data.expires_in_days is not None:
            _check_range(data.expires_in_days, 1, 365, "expiresInDays", "Expiry")
            expires_at = now + data.expires_in_days * DAY_MS

        def write(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                """
                INSERT INTO tunnel_target_shares (target_id, team_id, access, granted_by, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (target_id, team_id) DO UPDATE SET
                  access = excluded.access, granted_by = excluded.granted_by,
                  created_at = excluded.created_at, expires_at = excluded.expires_at
                """,
                (target.id, team_id, data.access, actor.user_id, now, expires_at),
            )
            record_audit(
                conn,
                "tunnel.target.share",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "targetId": target.id,
                    "teamId": team_id,
                    "access": data.access,
                    "expiresAt": expires_at,
                },
            )

        await self.writer.execute_write(write)
        await self.manager.reauthorize(target_id=target.id)
        return self.target_access(actor, target.id)

    async def delete_share(
        self, actor: Actor, target_id: str, team_id: str, request_id: str
    ) -> TargetAccessResponse:
        conn = self._conn()
        try:
            target = self._require_target_manager(conn, actor, target_id)
        finally:
            conn.close()

        def write(conn: apsw.Connection) -> bool:
            conn.cursor().execute(
                "DELETE FROM tunnel_target_shares WHERE target_id = ? AND team_id = ?",
                (target.id, team_id),
            )
            removed = conn.changes() > 0
            if removed:
                record_audit(
                    conn,
                    "tunnel.target.unshare",
                    "success",
                    request_id,
                    actor_user_id=actor.user_id,
                    team_id=actor.team_id,
                    credential=actor.credential,
                    details={"targetId": target.id, "teamId": team_id},
                )
            return removed

        if not await self.writer.execute_write(write):
            raise TesterError("tunnel.not_found", "Share not found.", 404)
        await self.manager.reauthorize(target_id=target.id)
        return self.target_access(actor, target.id)

    async def add_user_grant(
        self, actor: Actor, target_id: str, data: UserGrantRequest, request_id: str
    ) -> TargetAccessResponse:
        conn = self._conn()
        try:
            target = self._require_target_manager(conn, actor, target_id)
            user = (
                conn.cursor()
                .execute(
                    "SELECT id FROM users WHERE email = ? COLLATE NOCASE AND status = 'active'",
                    (data.email.strip(),),
                )
                .fetchone()
            )
            if user is None:
                raise TesterError(
                    "tunnel.user_not_found",
                    "No active user has this email.",
                    404,
                    {"email": "No active user has this email."},
                )
            self._require_available(conn, target, data.access)
        finally:
            conn.close()
        user_id = cast(str, user[0])
        now = now_ms()
        expires_at = None
        if data.duration_days is not None:
            _check_range(data.duration_days, 1, 365, "durationDays", "Duration")
            expires_at = now + data.duration_days * DAY_MS

        def write(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                """
                INSERT INTO tunnel_target_user_grants
                  (target_id, user_id, access, source, request_id, granted_by, created_at, expires_at)
                VALUES (?, ?, ?, 'direct', NULL, ?, ?, ?)
                ON CONFLICT (target_id, user_id) DO UPDATE SET
                  access = excluded.access, source = 'direct', request_id = NULL,
                  granted_by = excluded.granted_by, created_at = excluded.created_at,
                  expires_at = excluded.expires_at
                """,
                (target.id, user_id, data.access, actor.user_id, now, expires_at),
            )
            record_audit(
                conn,
                "tunnel.target.grant.add",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "targetId": target.id,
                    "userId": user_id,
                    "access": data.access,
                    "source": "direct",
                    "expiresAt": expires_at,
                },
            )

        await self.writer.execute_write(write)
        await self.manager.reauthorize(target_id=target.id, user_id=user_id)
        return self.target_access(actor, target.id)

    async def delete_user_grant(
        self, actor: Actor, target_id: str, user_id: str, request_id: str
    ) -> TargetAccessResponse:
        conn = self._conn()
        try:
            target = self._require_target_manager(conn, actor, target_id)
        finally:
            conn.close()

        def write(conn: apsw.Connection) -> bool:
            conn.cursor().execute(
                "DELETE FROM tunnel_target_user_grants WHERE target_id = ? AND user_id = ?",
                (target.id, user_id),
            )
            removed = conn.changes() > 0
            if removed:
                record_audit(
                    conn,
                    "tunnel.target.grant.remove",
                    "success",
                    request_id,
                    actor_user_id=actor.user_id,
                    team_id=actor.team_id,
                    credential=actor.credential,
                    details={"targetId": target.id, "userId": user_id},
                )
            return removed

        if not await self.writer.execute_write(write):
            raise TesterError("tunnel.not_found", "Grant not found.", 404)
        await self.manager.reauthorize(target_id=target.id, user_id=user_id)
        return self.target_access(actor, target.id)

    # Users and requests

    def _reviewable_scope(
        self, conn: apsw.Connection, actor: Actor
    ) -> list[str] | None:
        return (
            None
            if actor.platform_role == "admin"
            else owned_team_ids(conn, actor.user_id)
        )

    def _pending_review_count(
        self, conn: apsw.Connection, actor: Actor, now: int
    ) -> int:
        if actor.credential != "session":
            return 0
        rows = list_reviewable_requests(
            conn,
            status="pending",
            owner_team_ids=self._reviewable_scope(conn, actor),
            now=now,
        )
        return sum(1 for row in rows if row["user_id"] != actor.user_id)

    def list_user_targets(self, actor: Actor) -> tuple[list[UserTargetView], int]:
        principal = Principal.from_actor(actor)
        now = now_ms()
        conn = self._conn()
        try:
            requests = list_user_requests(conn, actor.user_id)
            pending_by_target: dict[str, dict[str, Any]] = {}
            decision_by_target: dict[str, dict[str, Any]] = {}
            for row in requests:
                if row["status"] == "pending" and row["pending_until"] > now:
                    pending_by_target.setdefault(row["target_id"], row)
                elif (
                    row["status"] in ("approved", "rejected")
                    and (row["reviewed_at"] or 0) > now - DECISION_VISIBLE_MS
                ):
                    decision_by_target.setdefault(row["target_id"], row)
            views: list[UserTargetView] = []
            for target in list_all_targets(conn):
                level, expires = effective_access(conn, principal, target, now)
                requestable = (
                    actor.credential == "session"
                    and level is None
                    and can_request(conn, actor.user_id, target)
                )
                if level is None and (
                    actor.credential != "session"
                    or (not requestable and target.id not in pending_by_target)
                ):
                    continue
                if level is not None and not target.usable:
                    continue
                pending = pending_by_target.get(target.id)
                decision = decision_by_target.get(target.id)
                views.append(
                    UserTargetView(
                        id=target.id,
                        name=target.name,
                        description=target.description,
                        environment=target.environment,
                        protocol=target.protocol,
                        tunnel_name=target.tunnel_name,
                        effective_access=level,
                        access_expires_at=expires,
                        available_access=list(target_levels(conn, target)),
                        can_request=requestable
                        or (
                            actor.credential == "session"
                            and level == "read"
                            and "write" in target_levels(conn, target)
                            and can_request(conn, actor.user_id, target)
                        ),
                        manageable=is_manager(
                            conn,
                            actor.user_id,
                            actor.platform_role,
                            target.owner_team_id,
                        ),
                        state=self.manager.state(target.tunnel_id),
                        pending_request=_request_view(pending) if pending else None,
                        last_decision=_request_view(decision) if decision else None,
                    )
                )
            return views, self._pending_review_count(conn, actor, now)
        finally:
            conn.close()

    async def create_access_request(
        self, actor: Actor, target_id: str, data: AccessRequestCreate, request_id: str
    ) -> AccessRequestView:
        if actor.credential != "session":
            raise TesterError(
                "auth.forbidden",
                "Access requests must come from a person in a browser.",
                403,
            )
        principal = Principal.from_actor(actor)
        reason = _clean_text(
            data.reason, "reason", minimum=1, maximum=280, label="Reason"
        )
        _check_range(
            data.duration_days, 1, MAX_REQUEST_DAYS, "durationDays", "Duration (days)"
        )
        now = now_ms()
        conn = self._conn()
        try:
            target = get_target(conn, target_id)
            if target is None or not can_request(conn, actor.user_id, target):
                raise TesterError("tunnel.not_found", "Target not found.", 404)
            level, _expires = effective_access(conn, principal, target, now)
            if level is not None and ACCESS_RANK[level] >= ACCESS_RANK[data.access]:
                raise TesterError(
                    "tunnel.access_exists", f"You already have {level} access.", 409
                )
            self._require_available(conn, target, data.access)
            owner_team_id = target.owner_team_id
        finally:
            conn.close()

        new_id = str(uuid_utils.uuid7())

        def write(conn: apsw.Connection) -> list[str]:
            cursor = conn.cursor()
            if cursor.execute(
                """
                SELECT 1 FROM tunnel_access_requests
                WHERE target_id = ? AND user_id = ? AND status = 'pending' AND pending_until > ?
                """,
                (target.id, actor.user_id, now),
            ).fetchone():
                raise TesterError(
                    "tunnel.request_pending",
                    "You already have a pending request for this target.",
                    409,
                )
            cursor.execute(
                """
                UPDATE tunnel_access_requests SET status = 'expired'
                WHERE target_id = ? AND user_id = ? AND status = 'pending' AND pending_until <= ?
                """,
                (target.id, actor.user_id, now),
            )
            pending_total = _count(
                conn,
                """
                SELECT count(*) FROM tunnel_access_requests
                WHERE user_id = ? AND status = 'pending' AND pending_until > ?
                """,
                (actor.user_id, now),
            )
            if pending_total >= MAX_PENDING_PER_USER:
                raise TesterError(
                    "tunnel.request_limit",
                    "You have too many pending access requests.",
                    429,
                )
            if cursor.execute(
                """
                SELECT 1 FROM tunnel_access_requests
                WHERE target_id = ? AND user_id = ? AND status = 'rejected' AND reviewed_at > ?
                """,
                (target.id, actor.user_id, now - REJECTION_COOLDOWN_MS),
            ).fetchone():
                raise TesterError(
                    "tunnel.request_cooldown",
                    "This request was declined recently. Try again in 24 hours.",
                    429,
                )
            cursor.execute(
                """
                INSERT INTO tunnel_access_requests (id, target_id, user_id, access,
                  duration_seconds, reason, status, created_at, pending_until)
                VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
                """,
                (
                    new_id,
                    target.id,
                    actor.user_id,
                    data.access,
                    data.duration_days * 86_400,
                    reason,
                    now,
                    now + PENDING_DAYS * DAY_MS,
                ),
            )
            record_audit(
                conn,
                "tunnel.access_request.create",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "requestId": new_id,
                    "targetId": target.id,
                    "access": data.access,
                    "durationDays": data.duration_days,
                },
            )
            return [
                email
                for email in approver_emails(conn, owner_team_id)
                if email.lower() != actor.email.lower()
            ]

        emails = await self.writer.execute_write(write)
        from server.admin.mail_settings import resolve_mail_settings_from_disk

        resolved_mail = resolve_mail_settings_from_disk(self.settings)
        if resolved_mail and resolved_mail.host and emails:
            send_tunnel_access_request_email(
                resolved_mail,
                emails,
                target_name=target.name,
                environment=target.environment,
                requester_name=actor.full_name,
                requester_email=actor.email,
                access=data.access,
                duration_days=data.duration_days,
                reason=reason,
                review_url=f"{self.settings.origin}/tunnels?tab=requests",
            )
        conn = self._conn()
        try:
            row = get_access_request(conn, new_id)
        finally:
            conn.close()
        assert row is not None
        return _request_view(row)

    def my_requests(self, actor: Actor) -> list[AccessRequestView]:
        conn = self._conn()
        try:
            return [
                _request_view(row) for row in list_user_requests(conn, actor.user_id)
            ]
        finally:
            conn.close()

    async def cancel_request(
        self, actor: Actor, request_id_value: str, request_id: str
    ) -> None:
        def write(conn: apsw.Connection) -> None:
            cursor = conn.cursor()
            cursor.execute(
                """
                UPDATE tunnel_access_requests SET status = 'canceled'
                WHERE id = ? AND user_id = ? AND status = 'pending'
                """,
                (request_id_value, actor.user_id),
            )
            if conn.changes() == 0:
                raise TesterError("tunnel.not_found", "Pending request not found.", 404)
            record_audit(
                conn,
                "tunnel.access_request.cancel",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={"requestId": request_id_value},
            )

        await self.writer.execute_write(write)

    def reviewable_requests(self, actor: Actor, status: str) -> list[AccessRequestView]:
        if status not in ("pending", "approved", "rejected", "canceled", "expired"):
            raise _invalid("Unknown request status.", "status")
        now = now_ms()
        conn = self._conn()
        try:
            rows = list_reviewable_requests(
                conn,
                status=status,
                owner_team_ids=self._reviewable_scope(conn, actor),
                now=now,
            )
            views: list[AccessRequestView] = []
            for row in rows:
                if row["user_id"] == actor.user_id:
                    continue
                current: str | None = None
                target = get_target(conn, row["target_id"])
                if target is not None:
                    user = (
                        conn.cursor()
                        .execute(
                            "SELECT platform_role FROM users WHERE id = ?",
                            (row["user_id"],),
                        )
                        .fetchone()
                    )
                    requester = Principal(
                        user_id=row["user_id"],
                        platform_role=user[0] if user else "member",
                        team_id=None,
                        credential="session",
                        credential_id="",
                        scopes=frozenset(),
                    )
                    current, _ = effective_access(conn, requester, target, now)
                views.append(_request_view(row, current))
            return views
        finally:
            conn.close()

    async def review_request(
        self, actor: Actor, access_request_id: str, data: ReviewRequest, request_id: str
    ) -> AccessRequestView:
        if actor.credential != "session":
            raise TesterError(
                "auth.forbidden", "Reviews must come from a browser session.", 403
            )
        now = now_ms()
        conn = self._conn()
        try:
            row = get_access_request(conn, access_request_id)
            if row is None or not is_manager(
                conn, actor.user_id, actor.platform_role, row["owner_team_id"]
            ):
                raise TesterError("tunnel.not_found", "Request not found.", 404)
            if row["user_id"] == actor.user_id:
                raise TesterError(
                    "auth.forbidden", "You cannot review your own request.", 403
                )
            if row["status"] != "pending" or row["pending_until"] <= now:
                raise TesterError(
                    "tunnel.request_closed", "This request is no longer pending.", 409
                )
            target = get_target(conn, row["target_id"])
            if data.action == "approve":
                if target is None or not target.usable:
                    raise TesterError(
                        "tunnel.disabled", "The target is disabled or deleted.", 409
                    )
                access = data.access or row["access"]
                if ACCESS_RANK[access] > ACCESS_RANK[row["access"]]:
                    raise _invalid(
                        "You can lower the access level, not raise it.", "access"
                    )
                requested_days = max(1, row["duration_seconds"] // 86_400)
                days = data.duration_days or requested_days
                if not 1 <= days <= requested_days:
                    raise _invalid(
                        f"Duration must be between 1 and {requested_days} days.",
                        "durationDays",
                    )
                self._require_available(conn, target, access)
            else:
                access = None
                days = 0
        finally:
            conn.close()
        note = None
        if data.note:
            note = (
                _clean_text(data.note, "note", minimum=0, maximum=280, label="Note")
                or None
            )
        expires_at = now + days * DAY_MS if data.action == "approve" else None

        def write(conn: apsw.Connection) -> None:
            cursor = conn.cursor()
            if data.action == "approve":
                cursor.execute(
                    """
                    UPDATE tunnel_access_requests SET status = 'approved', granted_access = ?,
                      granted_expires_at = ?, review_note = ?, reviewed_at = ?, reviewed_by = ?
                    WHERE id = ? AND status = 'pending'
                    """,
                    (access, expires_at, note, now, actor.user_id, access_request_id),
                )
                if conn.changes() == 0:
                    raise TesterError(
                        "tunnel.request_closed",
                        "This request is no longer pending.",
                        409,
                    )
                cursor.execute(
                    """
                    INSERT INTO tunnel_target_user_grants
                      (target_id, user_id, access, source, request_id, granted_by, created_at, expires_at)
                    VALUES (?, ?, ?, 'request', ?, ?, ?, ?)
                    ON CONFLICT (target_id, user_id) DO UPDATE SET
                      access = excluded.access, source = 'request', request_id = excluded.request_id,
                      granted_by = excluded.granted_by, created_at = excluded.created_at,
                      expires_at = excluded.expires_at
                    """,
                    (
                        row["target_id"],
                        row["user_id"],
                        access,
                        access_request_id,
                        actor.user_id,
                        now,
                        expires_at,
                    ),
                )
            else:
                cursor.execute(
                    """
                    UPDATE tunnel_access_requests SET status = 'rejected', review_note = ?,
                      reviewed_at = ?, reviewed_by = ?
                    WHERE id = ? AND status = 'pending'
                    """,
                    (note, now, actor.user_id, access_request_id),
                )
                if conn.changes() == 0:
                    raise TesterError(
                        "tunnel.request_closed",
                        "This request is no longer pending.",
                        409,
                    )
            record_audit(
                conn,
                f"tunnel.access_request.{'approve' if data.action == 'approve' else 'reject'}",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "requestId": access_request_id,
                    "targetId": row["target_id"],
                    "requesterId": row["user_id"],
                    "access": access,
                    "expiresAt": expires_at,
                    "note": note,
                },
            )

        await self.writer.execute_write(write)
        from server.admin.mail_settings import resolve_mail_settings_from_disk

        resolved_mail = resolve_mail_settings_from_disk(self.settings)
        if resolved_mail and resolved_mail.host:
            send_tunnel_access_decision_email(
                resolved_mail,
                row["user_email"],
                target_name=row["target_name"],
                approved=data.action == "approve",
                access=access,
                expires_at_text=_format_date(expires_at) if expires_at else None,
                note=note,
                targets_url=f"{self.settings.origin}/tunnels",
            )
        conn = self._conn()
        try:
            updated = get_access_request(conn, access_request_id)
        finally:
            conn.close()
        assert updated is not None
        return _request_view(updated)

    async def probe(
        self, actor: Actor, target_id: str, access: Access | None, request_id: str
    ) -> ProbeResponse:
        principal = Principal.from_actor(actor)
        chosen: Access = "read"
        if access is not None:
            chosen = access
        else:
            conn = self._conn()
            try:
                target = get_target(conn, target_id)
                level = None
                levels: list[Access] = []
                if target is not None:
                    level, _ = effective_access(conn, principal, target, now_ms())
                    levels = target_levels(conn, target)
            finally:
                conn.close()
            usable: list[Access] = [
                item
                for item in levels
                if level is not None and ACCESS_RANK[item] <= ACCESS_RANK[level]
            ]
            if usable:
                chosen = usable[0]
        lease = await self.manager.acquire(
            principal, target_id, chosen, "probe", request_id
        )
        started = time.perf_counter()
        try:
            channel = await self.manager.connect(lease)
        except TesterError as exc:
            await self.manager.release(lease, "probe_failed")
            return ProbeResponse(
                ok=False, state=self.manager.state(lease.tunnel_id), message=exc.message
            )
        elapsed = int((time.perf_counter() - started) * 1000)
        channel.close()
        await self.manager.release(lease, "probe_complete")
        return ProbeResponse(
            ok=True, state=self.manager.state(lease.tunnel_id), channel_open_ms=elapsed
        )

    async def sweep(self) -> None:
        now = now_ms()
        sweep_id = str(uuid_utils.uuid7())

        def write(conn: apsw.Connection) -> set[str]:
            cursor = conn.cursor()
            affected: set[str] = set()
            for request_row in list(
                cursor.execute(
                    "SELECT id, user_id, target_id FROM tunnel_access_requests WHERE status = 'pending' AND pending_until <= ?",
                    (now,),
                )
            ):
                cursor.execute(
                    "UPDATE tunnel_access_requests SET status = 'expired' WHERE id = ?",
                    (request_row[0],),
                )
                record_audit(
                    conn,
                    "tunnel.access_request.expire",
                    "success",
                    sweep_id,
                    actor_user_id=request_row[1],
                    details={"requestId": request_row[0], "targetId": request_row[2]},
                )
            for grant_row in list(
                cursor.execute(
                    "SELECT target_id, user_id, access, source FROM tunnel_target_user_grants WHERE expires_at IS NOT NULL AND expires_at <= ?",
                    (now,),
                )
            ):
                cursor.execute(
                    "DELETE FROM tunnel_target_user_grants WHERE target_id = ? AND user_id = ?",
                    (grant_row[0], grant_row[1]),
                )
                affected.add(grant_row[0])
                record_audit(
                    conn,
                    "tunnel.target.grant.expire",
                    "success",
                    sweep_id,
                    actor_user_id=grant_row[1],
                    details={
                        "targetId": grant_row[0],
                        "access": grant_row[2],
                        "source": grant_row[3],
                    },
                )
            for share_row in list(
                cursor.execute(
                    "SELECT target_id, team_id, access FROM tunnel_target_shares WHERE expires_at IS NOT NULL AND expires_at <= ?",
                    (now,),
                )
            ):
                cursor.execute(
                    "DELETE FROM tunnel_target_shares WHERE target_id = ? AND team_id = ?",
                    (share_row[0], share_row[1]),
                )
                affected.add(share_row[0])
                record_audit(
                    conn,
                    "tunnel.target.share.expire",
                    "success",
                    sweep_id,
                    team_id=share_row[1],
                    details={"targetId": share_row[0], "access": share_row[2]},
                )
            return affected

        for target_id in await self.writer.execute_write(write):
            await self.manager.reauthorize(target_id=target_id)

    async def exec_command(
        self,
        actor: Actor,
        tunnel_id: str,
        command: str,
        request_id: str,
        *,
        timeout_seconds: float = 60.0,
    ) -> dict[str, Any]:
        """Execute a remote shell command on an existing SSH tunnel."""
        if self.manager is None:
            raise TesterError(
                "tunnel.unavailable",
                "Tunnel runtime manager is not active.",
                503,
            )
        return await self.manager.exec_command(
            Principal.from_actor(actor),
            tunnel_id,
            command,
            timeout_seconds=timeout_seconds,
            request_id=request_id,
        )

    def mcp_targets(self, actor: Actor) -> list[dict[str, Any]]:
        views, _ = self.list_user_targets(actor)
        return [
            {
                "id": view.id,
                "name": view.name,
                "environment": view.environment,
                "protocol": view.protocol,
                "access": view.effective_access,
                "accessExpiresAt": view.access_expires_at,
                "state": view.state,
            }
            for view in views
            if view.effective_access is not None
        ]


def _count(conn: apsw.Connection, sql: str, params: tuple[str | int, ...]) -> int:
    row = conn.cursor().execute(sql, params).fetchone()
    return int(cast(int, row[0])) if row else 0


def _safe_fingerprint(host_key: str | None) -> str | None:
    if not host_key:
        return None
    try:
        return host_key_fingerprint(host_key)
    except TunnelError:
        return None


def _soft_delete_target(cursor: apsw.Cursor, target_id: str, now: int) -> None:
    cursor.execute(
        "UPDATE tunnel_targets SET deleted_at = ?, enabled = 0, updated_at = ? WHERE id = ?",
        (now, now, target_id),
    )
    cursor.execute(
        "DELETE FROM tunnel_target_credentials WHERE target_id = ?", (target_id,)
    )
    cursor.execute("DELETE FROM tunnel_target_shares WHERE target_id = ?", (target_id,))
    cursor.execute(
        "DELETE FROM tunnel_target_user_grants WHERE target_id = ?", (target_id,)
    )
    cursor.execute(
        "UPDATE tunnel_access_requests SET status = 'expired' WHERE target_id = ? AND status = 'pending'",
        (target_id,),
    )
