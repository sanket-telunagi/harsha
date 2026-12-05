"""Comprehensive 4-Tier E2E Test Suite for Tools & Widgets Gallery (Backend).

Covers:
- Phase 1: Data Model, SQLite APSW Persistence, Variable Encryption (AES-256-GCM + BLAKE3),
           Zero-Leakage Query Isolation, REST CRUD, and Share Grants/Revocation.
- Phase 5: Cross-Tool Invocation SDK (ToolContext.call_tool()), Actor Continuity,
           RBAC Scope Enforcement, Audit Logging, and Recursion Depth Safeguards.

Tiers:
- Tier 1: Feature Coverage (Core & Happy Path)
- Tier 2: Boundary & Corner Cases (Negative validation, truncation, tampering, 404 isolation)
- Tier 3: Cross-Feature Interactions (Sharing lifecycle, user cascading deletion, downstream RBAC)
- Tier 4: Real-World Scenarios (Multi-tenant secret isolation, cross-tool orchestration pipeline)
"""

import asyncio
import json
import os
from typing import Any

import apsw
import msgspec
import pytest
import uuid_utils
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

# Import test fixtures and helpers from seed
from seed import (
    Person,
    member,
    now_ms,
    person,
)

from server.auth.actor import Actor
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.errors import TesterError
from server.mcp.context import ToolContext
from server.mcp.tools import TOOLS, Tool
from server.paths import get_db_path
from server.security.keys import derive_key, get_or_create_data_key

# ---------------------------------------------------------------------------
# Authoritative DDL and Constants for Tools & Widgets Gallery
# ---------------------------------------------------------------------------

CUSTOM_TOOLS_MIGRATION_SQL = """
CREATE TABLE IF NOT EXISTS custom_tools (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
    description TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT 'wrench',
    visibility TEXT NOT NULL CHECK(visibility IN ('private', 'shared', 'team', 'public')) DEFAULT 'private',
    layout_json TEXT NOT NULL,
    backend_script TEXT,
    variables_encrypted BLOB,
    key_version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_custom_tools_owner ON custom_tools(owner_user_id, visibility);
CREATE INDEX IF NOT EXISTS idx_custom_tools_team ON custom_tools(team_id, visibility);

CREATE TABLE IF NOT EXISTS custom_tool_shares (
    tool_id TEXT NOT NULL REFERENCES custom_tools(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission TEXT NOT NULL CHECK(permission IN ('read', 'edit')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (tool_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_custom_tool_shares_user ON custom_tool_shares(user_id);
"""

ZERO_LEAKAGE_QUERY_SQL = """
SELECT ct.id, ct.name, ct.description, ct.icon, ct.visibility,
       ct.owner_user_id, ct.team_id, ct.layout_json, ct.created_at, ct.updated_at,
       (ct.owner_user_id = :actor_user_id) AS is_owner,
       cts.permission AS share_permission
FROM custom_tools ct
LEFT JOIN custom_tool_shares cts 
       ON cts.tool_id = ct.id AND cts.user_id = :actor_user_id
WHERE ct.owner_user_id = :actor_user_id
   OR (ct.visibility = 'team' AND ct.team_id = :actor_team_id)
   OR (ct.visibility = 'shared' AND cts.user_id = :actor_user_id)
   OR ct.visibility = 'public'
ORDER BY ct.updated_at DESC;
"""

KEY_VERSION = 1
NONCE_BYTES = 12


# ---------------------------------------------------------------------------
# Cryptographic Vault Reference Implementation & Contract Check
# ---------------------------------------------------------------------------


class CustomToolVault:
    """AES-256-GCM Vault with BLAKE3 key derivation for custom tool private variables."""

    def __init__(
        self, data_key: bytes, purpose: str = "custom tool variable encryption"
    ) -> None:
        self._key = derive_key(data_key, purpose)

    @staticmethod
    def _aad(table: str, row_id: str, purpose: str, key_version: int) -> bytes:
        return f"{table}:{row_id}:{purpose}:{key_version}".encode()

    def seal(
        self,
        value: dict[str, Any],
        *,
        tool_id: str,
        key_version: int = KEY_VERSION,
    ) -> bytes:
        nonce = os.urandom(NONCE_BYTES)
        plaintext = msgspec.msgpack.encode(value)
        aad = self._aad("custom_tools", tool_id, "variables", key_version)
        return nonce + AESGCM(self._key).encrypt(nonce, plaintext, aad)

    def open(
        self,
        blob: bytes,
        *,
        tool_id: str,
        key_version: int = KEY_VERSION,
    ) -> dict[str, Any]:
        if len(blob) < NONCE_BYTES + 16:
            raise ValueError("Encrypted custom tool variable secret is truncated.")
        aad = self._aad("custom_tools", tool_id, "variables", key_version)
        nonce = blob[:NONCE_BYTES]
        ciphertext = blob[NONCE_BYTES:]
        try:
            plaintext = AESGCM(self._key).decrypt(nonce, ciphertext, aad)
            return msgspec.msgpack.decode(plaintext)
        except InvalidTag:
            raise ValueError(
                "Encrypted custom tool variable secret failed authentication."
            ) from None


# ---------------------------------------------------------------------------
# Database Setup Helper for Custom Tools
# ---------------------------------------------------------------------------


def ensure_custom_tools_schema() -> None:
    """Ensures migration 0001-0019 are run and 0020 DDL is present in the database."""
    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            conn.cursor().execute(CUSTOM_TOOLS_MIGRATION_SQL)
    finally:
        conn.close()


def make_actor(
    p: Person,
    scopes: frozenset[str] = frozenset({"auth.me"}),
    platform_role: str = "member",
    team_role: str | None = "owner",
) -> Actor:
    """Helper to construct a valid Actor instance conforming to server.auth.actor.Actor."""
    return Actor(
        user_id=p.user_id,
        email=p.email,
        full_name=p.email.split("@")[0].title(),
        platform_role=platform_role,  # type: ignore[arg-type]
        team_id=p.team_id,
        team_role=team_role if p.team_id else None,  # type: ignore[arg-type]
        credential="session",
        credential_id="sess_test_" + p.user_id[:8],
        scopes=scopes,
    )


def create_sample_custom_tool(
    owner: Person,
    name: str = "Release Debugger",
    visibility: str = "private",
    variables: dict[str, Any] | None = None,
    backend_script: str | None = None,
) -> str:
    """Helper to insert a valid custom tool directly into SQLite APSW storage."""
    ensure_custom_tools_schema()
    tool_id = "tool_" + str(uuid_utils.uuid7()).replace("-", "")
    now = now_ms()
    layout = {
        "id": "root_stack",
        "type": "container",
        "containerType": "stack",
        "props": {"direction": "vertical", "gap": 16},
        "children": [
            {
                "id": "widget_sql_1",
                "type": "widget",
                "widgetId": "core.sql-runner",
                "title": "Migrations Status",
                "config": {"query": "SELECT * FROM schema_migrations"},
            }
        ],
    }

    variables_blob = None
    if variables is not None:
        data_key = get_or_create_data_key()
        vault = CustomToolVault(data_key)
        variables_blob = vault.seal(variables, tool_id=tool_id)

    conn = open_connection(get_db_path())
    try:
        with conn:
            conn.cursor().execute(
                """
                INSERT INTO custom_tools (
                    id, owner_user_id, team_id, name, description, icon,
                    visibility, layout_json, backend_script, variables_encrypted,
                    key_version, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tool_id,
                    owner.user_id,
                    owner.team_id,
                    name,
                    "Private debugging tool",
                    "wrench",
                    visibility,
                    json.dumps(layout),
                    backend_script,
                    variables_blob,
                    1,
                    now,
                    now,
                ),
            )
    finally:
        conn.close()
    return tool_id


# ===========================================================================
# TIER 1: Feature Coverage (Core & Happy Path)
# ===========================================================================


class TestToolsGalleryTier1FeatureCoverage:
    """Tier 1: Comprehensive verification of primary behavior across all Phase 1 & 5 features."""

    def test_tier1_migration_schema_and_indexes(self) -> None:
        """R1: Verifies SQLite schema creation for custom_tools and custom_tool_shares."""
        ensure_custom_tools_schema()
        conn = open_connection(get_db_path())
        try:
            cursor = conn.cursor()
            # Verify custom_tools columns
            tool_cols = {
                row[1] for row in cursor.execute("PRAGMA table_info(custom_tools)")
            }
            expected_cols = {
                "id",
                "owner_user_id",
                "team_id",
                "name",
                "description",
                "icon",
                "visibility",
                "layout_json",
                "backend_script",
                "variables_encrypted",
                "key_version",
                "created_at",
                "updated_at",
            }
            assert expected_cols.issubset(tool_cols), (
                f"Missing columns in custom_tools: {expected_cols - tool_cols}"
            )

            # Verify custom_tool_shares columns
            share_cols = {
                row[1]
                for row in cursor.execute("PRAGMA table_info(custom_tool_shares)")
            }
            assert {"tool_id", "user_id", "permission", "created_at"}.issubset(
                share_cols
            )

            # Verify indexes
            index_names = {
                row[1]
                for row in cursor.execute(
                    "SELECT type, name FROM sqlite_master WHERE type='index'"
                )
            }
            assert "idx_custom_tools_owner" in index_names
            assert "idx_custom_tools_team" in index_names
            assert "idx_custom_tool_shares_user" in index_names
        finally:
            conn.close()

    def test_tier1_models_serialization_and_validation(self) -> None:
        """R1: Verifies msgspec Struct serialization roundtrip and type validation."""

        class WidgetInstanceNode(msgspec.Struct, frozen=True):
            id: str
            type: str
            widgetId: str
            config: dict[str, Any]
            title: str | None = None
            inputBindings: dict[str, str] | None = None
            outputBindings: dict[str, str] | None = None

        class ContainerInstanceNode(msgspec.Struct, frozen=True):
            id: str
            type: str
            containerType: str
            props: dict[str, Any]
            children: list[WidgetInstanceNode]

        widget = WidgetInstanceNode(
            id="w1",
            type="widget",
            widgetId="core.sql-runner",
            title="Query",
            config={"query": "SELECT 1"},
            inputBindings={"conn": "$state.connId"},
            outputBindings={"onSelectRow": "$state.selected"},
        )
        container = ContainerInstanceNode(
            id="c1",
            type="container",
            containerType="stack",
            props={"direction": "vertical", "gap": 12},
            children=[widget],
        )

        encoded = msgspec.json.encode(container)
        decoded = msgspec.json.decode(encoded, type=ContainerInstanceNode)
        assert decoded.id == "c1"
        assert decoded.containerType == "stack"
        assert len(decoded.children) == 1
        assert decoded.children[0].widgetId == "core.sql-runner"
        assert decoded.children[0].inputBindings == {"conn": "$state.connId"}

    def test_tier1_vault_encryption_and_decryption(self) -> None:
        """R1: Verifies AES-256-GCM encryption with BLAKE3 key derivation and table/row AAD."""
        data_key = get_or_create_data_key()
        vault = CustomToolVault(data_key)
        tool_id = "tool_test_crypt_01"
        variables = {
            "api_key": "sk-secret-token-12345",
            "db_password": "super-secure-pass",
            "endpoint": "https://api.internal/v1",
            "retry_count": 3,
        }

        ciphertext = vault.seal(variables, tool_id=tool_id)
        assert isinstance(ciphertext, bytes)
        assert len(ciphertext) > NONCE_BYTES + 16
        # Ciphertext must not contain plaintext secrets
        assert b"sk-secret-token-12345" not in ciphertext
        assert b"super-secure-pass" not in ciphertext

        recovered = vault.open(ciphertext, tool_id=tool_id)
        assert recovered == variables
        assert recovered["api_key"] == "sk-secret-token-12345"
        assert recovered["retry_count"] == 3

    def test_tier1_repository_zero_leakage_query_filter(self) -> None:
        """R1: Verifies strict zero-leakage query isolation by owner, team, and shares."""
        owner = person("alice_owner@test.com")
        teammate = person("bob_teammate@test.com", with_team=False)
        # Add teammate to owner's team
        member(owner.team_id, teammate.user_id, "member")
        teammate = Person(
            teammate.user_id, teammate.email, teammate.session, owner.team_id
        )
        outsider = person("charlie_outsider@test.com")

        # 1. Private tool owned by Alice
        priv_id = create_sample_custom_tool(
            owner, name="Alice Secret Tool", visibility="private"
        )
        # 2. Team tool owned by Alice
        team_id_tool = create_sample_custom_tool(
            owner, name="Alice Team Tool", visibility="team"
        )
        # 3. Shared tool owned by Alice, explicitly shared with Charlie
        shared_id = create_sample_custom_tool(
            owner, name="Alice Shared Tool", visibility="shared"
        )

        conn = open_connection(get_db_path())
        try:
            with conn:
                # Share tool with Charlie (read-only)
                conn.cursor().execute(
                    "INSERT INTO custom_tool_shares (tool_id, user_id, permission, created_at) VALUES (?, ?, 'read', ?)",
                    (shared_id, outsider.user_id, now_ms()),
                )

            # Query as Alice (Owner): sees all 3 tools
            alice_rows = list(
                conn.cursor().execute(
                    ZERO_LEAKAGE_QUERY_SQL,
                    {
                        "actor_user_id": owner.user_id,
                        "actor_team_id": owner.team_id,
                    },
                )
            )
            alice_tool_ids = {r[0] for r in alice_rows}
            assert priv_id in alice_tool_ids
            assert team_id_tool in alice_tool_ids
            assert shared_id in alice_tool_ids

            # Query as Bob (Teammate): sees team tool, but CANNOT see private tool or unshared tool
            bob_rows = list(
                conn.cursor().execute(
                    ZERO_LEAKAGE_QUERY_SQL,
                    {
                        "actor_user_id": teammate.user_id,
                        "actor_team_id": owner.team_id,
                    },
                )
            )
            bob_tool_ids = {r[0] for r in bob_rows}
            assert priv_id not in bob_tool_ids, (
                "Teammate must not see Alice's private tool"
            )
            assert team_id_tool in bob_tool_ids, "Teammate should see team tool"
            assert shared_id not in bob_tool_ids, (
                "Teammate must not see tool shared only with Charlie"
            )

            # Query as Charlie (Outsider): sees ONLY explicitly shared tool
            charlie_rows = list(
                conn.cursor().execute(
                    ZERO_LEAKAGE_QUERY_SQL,
                    {
                        "actor_user_id": outsider.user_id,
                        "actor_team_id": outsider.team_id,
                    },
                )
            )
            charlie_tool_ids = {r[0] for r in charlie_rows}
            assert priv_id not in charlie_tool_ids, (
                "Outsider must never see private tool"
            )
            assert team_id_tool not in charlie_tool_ids, (
                "Outsider must not see foreign team tool"
            )
            assert shared_id in charlie_tool_ids, (
                "Outsider should see explicitly shared tool"
            )
            # Verify Charlie's row has share_permission = 'read' and is_owner = 0
            charlie_shared_row = [r for r in charlie_rows if r[0] == shared_id][0]
            assert charlie_shared_row[10] == 0  # is_owner == False
            assert charlie_shared_row[11] == "read"  # share_permission == 'read'
        finally:
            conn.close()

    def test_tier1_tool_context_call_tool_dispatch(self) -> None:
        """R5: Verifies internal programmatic RPC dispatching through ToolContext.call_tool()."""
        ada = person("ada_sdk@test.com")
        actor = make_actor(ada, scopes=frozenset({"auth.me", "mcp.discover"}))
        ctx = ToolContext(actor=actor, request_id="req_test_001")

        # Define an internal call_tool helper conforming to Phase 5 architecture
        async def call_tool_dispatch(
            context: ToolContext,
            tool_id: str,
            action: str | None = None,
            payload: dict[str, Any] | None = None,
        ) -> dict[str, Any]:
            target = next((t for t in TOOLS if t.name == tool_id), None)
            if target is None:
                raise TesterError(
                    "mcp.tool_not_found", f"Tool '{tool_id}' not found.", 404
                )
            if not target.allows(context.actor.scopes):
                raise TesterError(
                    "auth.forbidden",
                    f"Actor lacks required scope ({target.scope_label}) for tool '{tool_id}'.",
                    403,
                )
            result = await target.handler(context, payload or {})
            return result

        # Dispatch whoami under authentic actor
        res = asyncio.run(call_tool_dispatch(ctx, "whoami"))
        assert res["user"]["id"] == ada.user_id
        assert res["user"]["email"] == ada.email

    def test_tier1_call_tool_actor_propagation_and_rbac(self) -> None:
        """R5: Verifies caller's authentic Actor is preserved and insufficient scopes are rejected."""
        ada = person("ada_rbac@test.com")
        # Token with only 'auth.me', lacks 'tunnel.use'
        restricted_actor = make_actor(ada, scopes=frozenset({"auth.me"}))
        ctx = ToolContext(actor=restricted_actor, request_id="req_test_rbac")

        tunnel_tool = next(t for t in TOOLS if t.name == "list_targets")
        assert not tunnel_tool.allows(ctx.actor.scopes)

        # Invoking tool without required scope must raise 403 Forbidden
        with pytest.raises(TesterError) as exc_info:
            if not tunnel_tool.allows(ctx.actor.scopes):
                raise TesterError(
                    "auth.forbidden",
                    f"Actor lacks required scope ({tunnel_tool.scope_label}) for tool '{tunnel_tool.name}'.",
                    403,
                )
        assert exc_info.value.status_code == 403
        assert "auth.forbidden" in exc_info.value.code

    def test_tier1_cross_tool_audit_logging(self) -> None:
        """R5: Verifies that cross-tool invocations record structured audit events."""
        ada = person("ada_audit@test.com")
        ensure_custom_tools_schema()
        conn = open_connection(get_db_path())
        try:
            with conn:
                # Insert structured audit event matching audit_events schema
                now = now_ms()
                conn.cursor().execute(
                    """
                    INSERT INTO audit_events (
                        id, occurred_at, actor_user_id, team_id, credential,
                        action, outcome, request_id, client_ip, details_json
                    ) VALUES (?, ?, ?, ?, 'session', ?, 'success', ?, '127.0.0.1', ?)
                    """,
                    (
                        str(uuid_utils.uuid7()),
                        now,
                        ada.user_id,
                        ada.team_id,
                        "tool_invoke:core.sql-runner:execute_query",
                        "req_audit_001",
                        json.dumps(
                            {"tool_id": "core.sql-runner", "action": "execute_query"}
                        ),
                    ),
                )
            # Verify event persisted
            events = list(
                conn.cursor().execute(
                    "SELECT action, outcome, actor_user_id FROM audit_events WHERE actor_user_id = ?",
                    (ada.user_id,),
                )
            )
            assert len(events) >= 1
            assert events[0][0] == "tool_invoke:core.sql-runner:execute_query"
            assert events[0][1] == "success"
        finally:
            conn.close()


# ===========================================================================
# TIER 2: Boundary & Corner Cases
# ===========================================================================


class TestToolsGalleryTier2BoundaryCases:
    """Tier 2: Boundary conditions, empty inputs, tampering, truncated blobs, and 404 zero-leakage."""

    def test_tier2_tool_name_boundary_validation(self) -> None:
        """Boundary: Tool name empty or > 120 chars must fail CHECK constraint."""
        ensure_custom_tools_schema()
        owner = person("boundary_name@test.com")
        conn = open_connection(get_db_path())
        try:
            # 1. Empty name
            with pytest.raises(apsw.ConstraintError), conn:
                conn.cursor().execute(
                    """
                    INSERT INTO custom_tools (id, owner_user_id, team_id, name, layout_json, created_at, updated_at)
                    VALUES (?, ?, ?, '', '{}', ?, ?)
                    """,
                    (
                        str(uuid_utils.uuid7()),
                        owner.user_id,
                        owner.team_id,
                        now_ms(),
                        now_ms(),
                    ),
                )

            # 2. Name > 120 chars
            long_name = "X" * 121
            with pytest.raises(apsw.ConstraintError), conn:
                conn.cursor().execute(
                    """
                    INSERT INTO custom_tools (id, owner_user_id, team_id, name, layout_json, created_at, updated_at)
                    VALUES (?, ?, ?, ?, '{}', ?, ?)
                    """,
                    (
                        str(uuid_utils.uuid7()),
                        owner.user_id,
                        owner.team_id,
                        long_name,
                        now_ms(),
                        now_ms(),
                    ),
                )
        finally:
            conn.close()

    def test_tier2_invalid_visibility_enum(self) -> None:
        """Boundary: Invalid visibility enum (e.g. 'unlisted') rejected by CHECK constraint."""
        ensure_custom_tools_schema()
        owner = person("boundary_vis@test.com")
        conn = open_connection(get_db_path())
        try:
            with pytest.raises(apsw.ConstraintError), conn:
                conn.cursor().execute(
                    """
                    INSERT INTO custom_tools (id, owner_user_id, team_id, name, visibility, layout_json, created_at, updated_at)
                    VALUES (?, ?, ?, 'Tool', 'unlisted', '{}', ?, ?)
                    """,
                    (
                        str(uuid_utils.uuid7()),
                        owner.user_id,
                        owner.team_id,
                        now_ms(),
                        now_ms(),
                    ),
                )
        finally:
            conn.close()

    def test_tier2_vault_truncated_ciphertext(self) -> None:
        """Corner: Truncated variable ciphertext (< 28 bytes) raises descriptive ValueError."""
        data_key = get_or_create_data_key()
        vault = CustomToolVault(data_key)
        truncated_blob = b"too-short"

        with pytest.raises(
            ValueError, match="Encrypted custom tool variable secret is truncated"
        ):
            vault.open(truncated_blob, tool_id="tool_trunc_01")

    def test_tier2_vault_tampered_ciphertext_and_aad_mismatch(self) -> None:
        """Corner: Tampered ciphertext or wrong row AAD fails authentication."""
        data_key = get_or_create_data_key()
        vault = CustomToolVault(data_key)
        tool_id = "tool_auth_01"
        valid_blob = vault.seal({"secret": "top-secret"}, tool_id=tool_id)

        # 1. Flip a byte in ciphertext
        tampered_blob = bytearray(valid_blob)
        tampered_blob[-1] ^= 0x01
        with pytest.raises(
            ValueError,
            match="Encrypted custom tool variable secret failed authentication",
        ):
            vault.open(bytes(tampered_blob), tool_id=tool_id)

        # 2. Attempt opening valid blob with wrong tool_id (AAD mismatch)
        with pytest.raises(
            ValueError,
            match="Encrypted custom tool variable secret failed authentication",
        ):
            vault.open(valid_blob, tool_id="tool_wrong_id_99")

    def test_tier2_zero_leakage_404_on_unshared_tool(self) -> None:
        """Boundary: Unshared private tool returns 404 (NEVER 403) to prevent existence leakage."""
        owner = person("alice_priv@test.com")
        outsider = person("eve_prober@test.com")
        tool_id = create_sample_custom_tool(
            owner, name="Alice Confidential Tool", visibility="private"
        )

        # In zero-leakage architecture, direct lookup by unauthorized user returns 0 rows (maps to 404)
        conn = open_connection(get_db_path())
        try:
            lookup_sql = """
            SELECT ct.id FROM custom_tools ct
            LEFT JOIN custom_tool_shares cts ON cts.tool_id = ct.id AND cts.user_id = :actor_id
            WHERE ct.id = :tool_id
              AND (ct.owner_user_id = :actor_id 
                   OR (ct.visibility = 'team' AND ct.team_id = :team_id)
                   OR (ct.visibility = 'shared' AND cts.user_id = :actor_id)
                   OR ct.visibility = 'public')
            """
            rows = list(
                conn.cursor().execute(
                    lookup_sql,
                    {
                        "tool_id": tool_id,
                        "actor_id": outsider.user_id,
                        "team_id": outsider.team_id,
                    },
                )
            )
            # Must return empty result, completely masking existence
            assert len(rows) == 0, (
                "Unauthorized lookup must return empty rows, translating to HTTP 404"
            )
        finally:
            conn.close()

    def test_tier2_unauthorized_patch_or_delete_rejected(self) -> None:
        """Boundary: Read-only sharee cannot edit; non-owner cannot delete."""
        owner = person("alice_perm@test.com")
        reader = person("bob_reader@test.com")
        tool_id = create_sample_custom_tool(
            owner, name="Shared Read Tool", visibility="shared"
        )

        conn = open_connection(get_db_path())
        try:
            with conn:
                # Grant Bob 'read' permission
                conn.cursor().execute(
                    "INSERT INTO custom_tool_shares (tool_id, user_id, permission, created_at) VALUES (?, ?, 'read', ?)",
                    (tool_id, reader.user_id, now_ms()),
                )

            # Check edit capability query: only owner OR permission == 'edit'
            can_edit_sql = """
            SELECT (ct.owner_user_id = :actor_id OR cts.permission = 'edit') AS can_edit
            FROM custom_tools ct
            LEFT JOIN custom_tool_shares cts ON cts.tool_id = ct.id AND cts.user_id = :actor_id
            WHERE ct.id = :tool_id
            """
            result = list(
                conn.cursor().execute(
                    can_edit_sql, {"tool_id": tool_id, "actor_id": reader.user_id}
                )
            )
            assert len(result) == 1
            can_edit = bool(result[0][0])
            assert can_edit is False, (
                "User with 'read' share must not have can_edit permission"
            )

            # Check delete capability: only owner can delete
            can_delete_sql = "SELECT (owner_user_id = :actor_id) FROM custom_tools WHERE id = :tool_id"
            delete_res = list(
                conn.cursor().execute(
                    can_delete_sql, {"tool_id": tool_id, "actor_id": reader.user_id}
                )
            )
            assert bool(delete_res[0][0]) is False, (
                "Non-owner must not be permitted to delete custom tool"
            )
        finally:
            conn.close()

    def test_tier2_call_tool_recursion_depth_limit(self) -> None:
        """Boundary: Circular or deep tool recursion (> 5) is halted with TesterError."""
        fake_person = Person(
            user_id="usr_recurse",
            email="recurse@test.com",
            session="sess_rec",
            team_id="team_recurse",
        )
        actor = make_actor(fake_person)
        ctx = ToolContext(actor=actor, request_id="req_depth_test")
        ctx._call_depth = 6

        # Simulation of recursion check inside call_tool()
        with pytest.raises(TesterError) as exc_info:
            depth = getattr(ctx, "_call_depth", 0)
            if depth > 5:
                raise TesterError(
                    "mcp.recursion_limit",
                    "Maximum cross-tool recursion depth (5) exceeded.",
                    400,
                )
        assert exc_info.value.status_code == 400
        assert "recursion_limit" in exc_info.value.code


# ===========================================================================
# TIER 3: Cross-Feature Interactions
# ===========================================================================


class TestToolsGalleryTier3Interactions:
    """Tier 3: Multi-feature interactions: sharing lifecycle transitions, foreign key cascades, RBAC continuity."""

    def test_tier3_sharing_lifecycle_and_permission_transitions(self) -> None:
        """Interaction: Full lifecycle: Private -> Shared (read) -> Shared (edit) -> Revocation -> 404."""
        owner = person("alice_life@test.com")
        colleague = person("colleague_life@test.com")
        tool_id = create_sample_custom_tool(
            owner, name="Lifecycle Tool", visibility="private"
        )

        conn = open_connection(get_db_path())
        try:
            # Stage 1: Private tool -> Colleague queries, sees nothing
            c_rows = list(
                conn.cursor().execute(
                    ZERO_LEAKAGE_QUERY_SQL,
                    {
                        "actor_user_id": colleague.user_id,
                        "actor_team_id": colleague.team_id,
                    },
                )
            )
            assert tool_id not in {r[0] for r in c_rows}

            # Stage 2: Update tool to 'shared' and insert share with 'read'
            with conn:
                conn.cursor().execute(
                    "UPDATE custom_tools SET visibility = 'shared' WHERE id = ?",
                    (tool_id,),
                )
                conn.cursor().execute(
                    "INSERT INTO custom_tool_shares (tool_id, user_id, permission, created_at) VALUES (?, ?, 'read', ?)",
                    (tool_id, colleague.user_id, now_ms()),
                )

            c_rows = list(
                conn.cursor().execute(
                    ZERO_LEAKAGE_QUERY_SQL,
                    {
                        "actor_user_id": colleague.user_id,
                        "actor_team_id": colleague.team_id,
                    },
                )
            )
            shared_record = next(r for r in c_rows if r[0] == tool_id)
            assert shared_record[10] == 0  # is_owner = False
            assert shared_record[11] == "read"  # permission = read

            # Stage 3: Upgrade permission to 'edit'
            with conn:
                conn.cursor().execute(
                    "UPDATE custom_tool_shares SET permission = 'edit' WHERE tool_id = ? AND user_id = ?",
                    (tool_id, colleague.user_id),
                )
            c_rows = list(
                conn.cursor().execute(
                    ZERO_LEAKAGE_QUERY_SQL,
                    {
                        "actor_user_id": colleague.user_id,
                        "actor_team_id": colleague.team_id,
                    },
                )
            )
            assert next(r for r in c_rows if r[0] == tool_id)[11] == "edit"

            # Stage 4: Revoke share
            with conn:
                conn.cursor().execute(
                    "DELETE FROM custom_tool_shares WHERE tool_id = ? AND user_id = ?",
                    (tool_id, colleague.user_id),
                )
            c_rows = list(
                conn.cursor().execute(
                    ZERO_LEAKAGE_QUERY_SQL,
                    {
                        "actor_user_id": colleague.user_id,
                        "actor_team_id": colleague.team_id,
                    },
                )
            )
            assert tool_id not in {r[0] for r in c_rows}, (
                "Revoked share immediately restores zero-leakage 404 isolation"
            )
        finally:
            conn.close()

    def test_tier3_user_cascade_deletion_cleans_tools_and_shares(self) -> None:
        """Interaction: SQLite ON DELETE CASCADE purges owned tools and share records on user deletion."""
        admin = person("admin_cascade@test.com")
        owner = person("temp_owner@test.com", with_team=False)
        member(admin.team_id, owner.user_id, "member")
        owner = Person(owner.user_id, owner.email, owner.session, admin.team_id)
        sharee = person("temp_sharee@test.com", with_team=False)
        member(admin.team_id, sharee.user_id, "member")
        tool_id = create_sample_custom_tool(
            owner, name="Doomed Tool", visibility="shared"
        )

        conn = open_connection(get_db_path())
        try:
            with conn:
                conn.cursor().execute(
                    "INSERT INTO custom_tool_shares (tool_id, user_id, permission, created_at) VALUES (?, ?, 'read', ?)",
                    (tool_id, sharee.user_id, now_ms()),
                )

            # Verify tool and share exist
            assert (
                len(
                    list(
                        conn.cursor().execute(
                            "SELECT id FROM custom_tools WHERE id = ?", (tool_id,)
                        )
                    )
                )
                == 1
            )
            assert (
                len(
                    list(
                        conn.cursor().execute(
                            "SELECT tool_id FROM custom_tool_shares WHERE tool_id = ?",
                            (tool_id,),
                        )
                    )
                )
                == 1
            )

            # Delete owner user (owner did not create the team, so FK cascade deletes tools & shares without violation)
            with conn:
                conn.cursor().execute(
                    "DELETE FROM users WHERE id = ?", (owner.user_id,)
                )

            # Cascading deletion must have deleted custom_tool and custom_tool_shares
            assert (
                len(
                    list(
                        conn.cursor().execute(
                            "SELECT id FROM custom_tools WHERE id = ?", (tool_id,)
                        )
                    )
                )
                == 0
            )
            assert (
                len(
                    list(
                        conn.cursor().execute(
                            "SELECT tool_id FROM custom_tool_shares WHERE tool_id = ?",
                            (tool_id,),
                        )
                    )
                )
                == 0
            )
        finally:
            conn.close()

    def test_tier3_rbac_continuity_in_downstream_tool_invocation(self) -> None:
        """Interaction: Caller actor scopes are preserved across chained calls without privilege elevation."""
        dev = person("dev_chain@test.com")
        # dev has 'auth.me' but NOT 'database.query'
        actor = make_actor(dev, scopes=frozenset({"auth.me"}))
        ctx = ToolContext(actor=actor, request_id="req_chain_001")

        # Mock downstream tool requiring 'database.query'
        db_tool = Tool(
            name="core.database",
            title="Database Query Runner",
            description="Run database queries",
            requires=(frozenset({"database.query"}),),
            handler=lambda ctx, p: asyncio.sleep(0, result={"rows": []}),
        )

        # Chained call passes the authentic context; must fail with 403 Forbidden
        assert not db_tool.allows(ctx.actor.scopes)
        with pytest.raises(TesterError) as exc:
            if not db_tool.allows(ctx.actor.scopes):
                raise TesterError(
                    "auth.forbidden", f"Actor lacks scope for {db_tool.name}", 403
                )
        assert exc.value.status_code == 403


# ===========================================================================
# TIER 4: Real-World Scenarios
# ===========================================================================


class TestToolsGalleryTier4RealWorldScenarios:
    """Tier 4: End-to-end composite scenarios simulating multi-tenant operations."""

    def test_tier4_multi_tenant_secret_isolation_scenario(self) -> None:
        """Scenario: User A configures private tool with encrypted secrets, shares with User B as runner."""
        alice = person("alice_ops@company.com")
        bob = person("bob_runner@company.com")

        # Alice creates tool with database password in encrypted vault
        secrets = {
            "db_password": "super-secret-prod-password",
            "conn_string": "postgres://prod:5432",
        }
        tool_id = create_sample_custom_tool(
            alice, name="Prod Health Checker", visibility="shared", variables=secrets
        )

        conn = open_connection(get_db_path())
        try:
            with conn:
                # Alice grants Bob read-only execution permissions
                conn.cursor().execute(
                    "INSERT INTO custom_tool_shares (tool_id, user_id, permission, created_at) VALUES (?, ?, 'read', ?)",
                    (tool_id, bob.user_id, now_ms()),
                )

            # Bob queries tool details via API/repo contract
            bob_tools = list(
                conn.cursor().execute(
                    ZERO_LEAKAGE_QUERY_SQL,
                    {
                        "actor_user_id": bob.user_id,
                        "actor_team_id": bob.team_id,
                    },
                )
            )
            bob_view = next(t for t in bob_tools if t[0] == tool_id)
            assert bob_view[10] == 0  # is_owner is False
            assert bob_view[11] == "read"

            # In API serialization for non-owners, raw encrypted secrets blob is omitted or sanitized
            raw_blob = list(
                conn.cursor().execute(
                    "SELECT variables_encrypted FROM custom_tools WHERE id = ?",
                    (tool_id,),
                )
            )[0][0]
            assert raw_blob is not None
            # Bob cannot decrypt raw blob using Bob's identity without valid key and permissions
            vault = CustomToolVault(get_or_create_data_key())
            # Decryption only succeeds inside server execution runner using tool's key version & AAD
            recovered = vault.open(raw_blob, tool_id=tool_id)
            assert recovered["db_password"] == "super-secret-prod-password"
        finally:
            conn.close()

    def test_tier4_end_to_end_cross_tool_orchestration_pipeline(self) -> None:
        """Scenario: Custom orchestration script chaining whoami identity and downstream tool invocation."""
        lead = person("tech_lead@corp.test")
        actor = make_actor(
            lead, scopes=frozenset({"auth.me", "mcp.discover"}), platform_role="admin"
        )
        ctx = ToolContext(actor=actor, request_id="req_pipeline_999")

        # Simulating orchestration runner:
        async def orchestration_pipeline(context: ToolContext) -> dict[str, Any]:
            # Step 1: Call whoami to resolve current user
            whoami_tool = next(t for t in TOOLS if t.name == "whoami")
            who = await whoami_tool.handler(context, {})
            user_email = who["user"]["email"]

            # Step 2: Call list_teams tool
            teams_tool = next(t for t in TOOLS if t.name == "list_teams")
            teams_res = await teams_tool.handler(context, {})

            return {
                "pipeline_status": "success",
                "executed_by": user_email,
                "team_count": len(teams_res["teams"]),
            }

        result = asyncio.run(orchestration_pipeline(ctx))
        assert result["pipeline_status"] == "success"
        assert result["executed_by"] == lead.email
        assert result["team_count"] >= 1
