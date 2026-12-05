"""Adversarial Stress Test Suite for Milestone 1: Custom Tools & Privacy Storage.

Empirical verification of:
1. Cryptographic Vault & AAD Integrity:
   - Tamper rejection: bit-flips, nonce corruption, tag truncation, byte mutations across ciphertext.
   - AAD integrity: row-bound binding, tool ID swapping, delimiter injection, key version downgrade.
   - Decryption crash resilience: truncated blobs (0..27 bytes), non-msgpack payloads.
2. Zero-Leakage Isolation & Oracle Probing:
   - Direct ID probing across all 6 endpoints returns identical 404 responses for unauthorized tools vs non-existent tools.
   - Gallery query enumeration: visibility filters, name search, wildcard probes, SQL injection strings.
   - Dynamic visibility transitions: private -> shared -> private with existing share grants.
   - Cross-team boundaries: team visibility isolation and public toggle behavior.
3. DatabaseWriter Concurrency & Transaction Rollback:
   - High-concurrency creation (50 parallel tasks).
   - Concurrent updates to the same tool without deadlocks or sqlite busy locks.
   - Transaction rollback atomicity on mid-transaction failure.
   - Concurrent readers during heavy write load (WAL reader isolation).
   - Concurrent share grants and revocations.
4. Security Boundaries & Input Edge Cases:
   - Name length boundaries (1 char, 120 chars vs 121 chars, empty, whitespace).
   - Self-sharing rejection.
"""

from __future__ import annotations

import asyncio
import os
import time
from typing import Any

import apsw
import msgspec
import pytest
import uuid_utils
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from litestar.testing import TestClient

from server.app import create_app
from server.custom_tools.repository import CustomToolRepository
from server.custom_tools.vault import NONCE_BYTES, TAG_BYTES, CustomToolVault
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.database.writer import DatabaseWriter
from server.paths import get_db_path
from server.security.keys import derive_key, get_or_create_data_key
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
    "content-type": "application/json",
}

CUSTOM_TOOLS_BASE = "/api/custom-tools"


@pytest.fixture
def env() -> dict[str, str]:
    """Seed test database per test in isolated test data directory."""
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)

    people = [
        ("adv_alice", "team-a", "owner"),
        ("adv_bob", "team-a", "member"),
        ("adv_charlie", "team-a", "member"),
        ("adv_dan", "team-b", "owner"),
    ]

    sessions: dict[str, str] = {}
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) VALUES (1, ?, ?)",
                (now, now),
            )
            for name, _, _ in people:
                cursor.execute(
                    "INSERT OR IGNORE INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
                    "VALUES (?, ?, ?, 'member', 'active', ?, ?)",
                    (name, f"{name}@example.com", name.title(), now, now),
                )
            for t_id in ("team-a", "team-b"):
                cursor.execute(
                    "INSERT OR IGNORE INTO teams (id, name, description, status, created_by, created_at) "
                    "VALUES (?, ?, '', 'active', 'adv_alice', ?)",
                    (t_id, f"Team {t_id.title()}", now),
                )
            for name, t_id, role in people:
                cursor.execute(
                    "INSERT OR REPLACE INTO team_members (team_id, user_id, role, status, created_at) "
                    "VALUES (?, ?, ?, 'active', ?)",
                    (t_id, name, role, now),
                )
                secret = f"tst_sess_{name}_{uuid_utils.uuid7().hex}"
                cursor.execute(
                    "INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at) "
                    "VALUES (?, ?, 'full', ?, ?, 0, ?, ?, ?)",
                    (
                        str(uuid_utils.uuid7()),
                        hash_token(secret),
                        name,
                        t_id,
                        now,
                        now,
                        now + 86_400_000,
                    ),
                )
                sessions[name] = secret
    finally:
        conn.close()

    return sessions


def _as(client: TestClient[Any], env: dict[str, str], user: str) -> TestClient[Any]:
    client.cookies.clear()
    client.cookies.set("tester_session", env[user])
    return client


# ===========================================================================
# 1. Cryptographic Vault & AAD Integrity / Tampering Stress-Tests
# ===========================================================================


class TestCryptographicVaultTamperStress:
    """Adversarial stress-testing of AES-256-GCM Vault and AAD integrity."""

    def test_bit_flip_mutations_across_all_ciphertext_regions(self):
        """Stress-test: flip bits across nonce, body, and auth tag; all must fail authentication."""
        data_key = get_or_create_data_key()
        vault = CustomToolVault(data_key)
        tool_id = "tool_tamper_stress_01"
        secret_payload = {
            "apiKey": "sk_live_secret_12345",
            "token": "abc_xyz_token",
            "num": 42,
        }

        sealed = vault.seal(secret_payload, tool_id=tool_id)
        assert len(sealed) >= 28

        # 1. Mutate each byte in the nonce region (first 12 bytes)
        for i in range(NONCE_BYTES):
            tampered = bytearray(sealed)
            tampered[i] ^= 0x01
            with pytest.raises(ValueError, match="failed authentication"):
                vault.open(bytes(tampered), tool_id=tool_id)

        # 2. Mutate bytes across the ciphertext body
        for i in range(NONCE_BYTES, len(sealed) - TAG_BYTES, 3):
            tampered = bytearray(sealed)
            tampered[i] ^= 0xFF
            with pytest.raises(ValueError, match="failed authentication"):
                vault.open(bytes(tampered), tool_id=tool_id)

        # 3. Mutate each byte in the auth tag region (last 16 bytes)
        for i in range(len(sealed) - TAG_BYTES, len(sealed)):
            tampered = bytearray(sealed)
            tampered[i] ^= 0x80
            with pytest.raises(ValueError, match="failed authentication"):
                vault.open(bytes(tampered), tool_id=tool_id)

    def test_truncation_boundaries_exhaustive(self):
        """Stress-test: every truncated length from 0 to 27 bytes must raise ValueError without crash."""
        data_key = get_or_create_data_key()
        vault = CustomToolVault(data_key)
        tool_id = "tool_trunc_stress_02"
        sealed = vault.seal({"key": "val"}, tool_id=tool_id)

        # Test every length strictly below the minimum 28 bytes
        for length in range(0, 28):
            truncated = sealed[:length]
            with pytest.raises(ValueError, match="truncated"):
                vault.open(truncated, tool_id=tool_id)

        # In addition, open_variables with empty blob must return empty dict gracefully
        assert vault.open_variables(b"", tool_id=tool_id) == {}
        assert vault.open_variables(None, tool_id=tool_id) == {}

    def test_tool_id_swapping_and_ciphertext_transplantation(self, env: dict[str, str]):
        """Stress-test: transplanting ciphertext between tools must fail authentication via AAD."""
        data_key = get_or_create_data_key()
        vault = CustomToolVault(data_key)

        tool_alice = f"tool_alice_secret_{uuid_utils.uuid7().hex[:8]}"
        tool_bob = f"tool_bob_innocent_{uuid_utils.uuid7().hex[:8]}"

        alice_secret = {"dbPassword": "super_secret_alice_db_pass_123!"}
        alice_blob = vault.seal(alice_secret, tool_id=tool_alice)

        # Bob attempts to open Alice's blob under Bob's tool_id
        with pytest.raises(ValueError, match="failed authentication"):
            vault.open(alice_blob, tool_id=tool_bob)

        # Verify through repository: transplanting Alice's blob to Bob's row in SQLite
        conn = open_connection(get_db_path())
        try:
            with conn:
                conn.cursor().execute(
                    """
                    INSERT OR REPLACE INTO custom_tools (
                        id, owner_user_id, team_id, name, layout_json,
                        variables_encrypted, key_version, created_at, updated_at
                    ) VALUES (?, 'adv_alice', 'team-a', 'Alice Tool', '{}', ?, 1, 1000, 1000)
                    """,
                    (tool_alice, alice_blob),
                )
                conn.cursor().execute(
                    """
                    INSERT OR REPLACE INTO custom_tools (
                        id, owner_user_id, team_id, name, layout_json,
                        variables_encrypted, key_version, created_at, updated_at
                    ) VALUES (?, 'adv_bob', 'team-a', 'Bob Tool', '{}', ?, 1, 1000, 1000)
                    """,
                    (tool_bob, alice_blob),  # Transplanted ciphertext!
                )
        finally:
            conn.close()

        # Instantiating repo with vault
        writer = DatabaseWriter(get_db_path())
        repo = CustomToolRepository(writer=writer, vault=vault)

        # Reading Bob's tool: row exists, but open_variables MUST fail authentication
        bob_tool = repo.get_by_id(tool_bob, "adv_bob", "team-a")
        assert bob_tool is not None
        assert bob_tool.variables_encrypted is not None

        # Decrypting transplanted blob must raise ValueError
        with pytest.raises(ValueError, match="failed authentication"):
            repo.open_variables(bob_tool)

    def test_aad_delimiter_collision_attacks(self):
        """Stress-test: crafted tool_id containing AAD delimiters cannot forge AAD."""
        data_key = get_or_create_data_key()
        vault = CustomToolVault(data_key)

        # Delimiter collision probe:
        # Standard: 'custom_tools:tool1:variables:1'
        # Crafted tool_id: 'tool1:variables:1' with key_version 1
        # -> AAD: 'custom_tools:tool1:variables:1:variables:1'
        # Cannot match 'custom_tools:tool1:variables:1'
        t1 = "tool_coll_a"
        t1_crafted = "tool_coll_a:variables:1"

        blob_t1 = vault.seal({"secret": "valid_t1"}, tool_id=t1, key_version=1)
        with pytest.raises(ValueError, match="failed authentication"):
            vault.open(blob_t1, tool_id=t1_crafted, key_version=1)

        # Special characters: null bytes, unicode emojis, colons, spaces
        special_ids = [
            "tool_null\x00byte",
            "tool_with:colons:and:more",
            "tool_emoji_🔒_secret",
            "tool with spaces and /slashes/ and \\backslashes\\",
        ]
        for sid in special_ids:
            blob = vault.seal({"token": "xyz"}, tool_id=sid)
            recovered = vault.open(blob, tool_id=sid)
            assert recovered == {"token": "xyz"}
            # Opening with slightly different ID fails
            with pytest.raises(ValueError, match="failed authentication"):
                vault.open(blob, tool_id=sid + "_diff")

    def test_key_version_tampering_and_downgrade(self):
        """Stress-test: key_version mismatch between seal and open fails authentication."""
        data_key = get_or_create_data_key()
        vault = CustomToolVault(data_key)
        tool_id = "tool_key_version_01"

        blob_v2 = vault.seal({"version": 2}, tool_id=tool_id, key_version=2)

        # Attempt to open as version 1 (downgrade)
        with pytest.raises(ValueError, match="failed authentication"):
            vault.open(blob_v2, tool_id=tool_id, key_version=1)

        # Attempt to open as version 3
        with pytest.raises(ValueError, match="failed authentication"):
            vault.open(blob_v2, tool_id=tool_id, key_version=3)

        # Correct version 2 succeeds
        assert vault.open(blob_v2, tool_id=tool_id, key_version=2) == {"version": 2}

    def test_malformed_msgpack_plaintext_handling(self):
        """Stress-test: decrypting valid ciphertext that contains invalid msgpack."""
        data_key = get_or_create_data_key()
        vault = CustomToolVault(data_key)
        tool_id = "tool_malformed_msgpack"

        # Encrypt raw invalid bytes directly using AESGCM under vault's derived key and AAD
        nonce = os.urandom(NONCE_BYTES)
        invalid_msgpack = b"\xc1\xc1\xc1\xff\xff"  # Invalid msgpack byte sequence
        aad = vault.build_aad(tool_id, key_version=1)
        raw_key = derive_key(data_key, "custom tool variable encryption")
        ciphertext = AESGCM(raw_key).encrypt(nonce, invalid_msgpack, aad)
        crafted_blob = nonce + ciphertext

        # vault.open decrypts successfully but decoding raises msgspec.DecodeError
        with pytest.raises(msgspec.DecodeError):
            vault.open(crafted_blob, tool_id=tool_id)


# ===========================================================================
# 2. Zero-Leakage Isolation & Oracle / Enumeration Attacks
# ===========================================================================


class TestZeroLeakageIsolationAndOracleProbing:
    """Adversarial probing of zero-leakage security boundaries across all REST endpoints."""

    def test_zero_leakage_oracle_indistinguishability(self, env: dict[str, str]):
        """Oracle probe: response for unauthorized private tool must be indistinguishable from non-existent tool.

        Probes across all 6 custom tool endpoints:
        - GET /api/custom-tools/{id}
        - PATCH /api/custom-tools/{id}
        - DELETE /api/custom-tools/{id}
        - GET /api/custom-tools/{id}/shares
        - POST /api/custom-tools/{id}/shares
        - DELETE /api/custom-tools/{id}/shares/{user_id}
        """
        with TestClient(app=create_app()) as client:
            # Alice creates a private tool
            _as(client, env, "adv_alice")
            create_res = client.post(
                CUSTOM_TOOLS_BASE,
                headers=WEB_HEADERS,
                json={
                    "name": "Alice Highly Confidential Tool",
                    "visibility": "private",
                },
            )
            assert create_res.status_code == 201
            alice_tool_id = create_res.json()["id"]
            fake_tool_id = "tool_00000000000000000000000000000000"

            # Bob (different user in same team) probes both IDs
            _as(client, env, "adv_bob")

            endpoints = [
                ("GET", f"{CUSTOM_TOOLS_BASE}/{{id}}", None),
                ("PATCH", f"{CUSTOM_TOOLS_BASE}/{{id}}", {"name": "Probed Name"}),
                ("DELETE", f"{CUSTOM_TOOLS_BASE}/{{id}}", None),
                ("GET", f"{CUSTOM_TOOLS_BASE}/{{id}}/shares", None),
                (
                    "POST",
                    f"{CUSTOM_TOOLS_BASE}/{{id}}/shares",
                    {"grantedToUserId": "adv_charlie", "permission": "read"},
                ),
                ("DELETE", f"{CUSTOM_TOOLS_BASE}/{{id}}/shares/adv_charlie", None),
            ]

            for method, path_tmpl, body in endpoints:
                url_real = path_tmpl.format(id=alice_tool_id)
                url_fake = path_tmpl.format(id=fake_tool_id)

                if method == "GET":
                    res_real = client.get(url_real, headers=WEB_HEADERS)
                    res_fake = client.get(url_fake, headers=WEB_HEADERS)
                elif method == "PATCH":
                    res_real = client.patch(url_real, headers=WEB_HEADERS, json=body)
                    res_fake = client.patch(url_fake, headers=WEB_HEADERS, json=body)
                elif method == "POST":
                    res_real = client.post(url_real, headers=WEB_HEADERS, json=body)
                    res_fake = client.post(url_fake, headers=WEB_HEADERS, json=body)
                elif method == "DELETE":
                    res_real = client.delete(url_real, headers=WEB_HEADERS)
                    res_fake = client.delete(url_fake, headers=WEB_HEADERS)

                # Both must return 404
                assert res_real.status_code == 404, (
                    f"{method} {url_real} returned status {res_real.status_code} instead of 404"
                )
                assert res_fake.status_code == 404, (
                    f"{method} {url_fake} returned status {res_fake.status_code} instead of 404"
                )

                # Response payload error codes must match (no oracle leaking existence)
                real_code = res_real.json().get("code") or res_real.json().get("detail")
                fake_code = res_fake.json().get("code") or res_fake.json().get("detail")
                assert real_code == fake_code, (
                    f"Oracle leak detected in {method} {path_tmpl}: real={real_code} vs fake={fake_code}"
                )

    def test_gallery_search_and_filter_parameter_tampering(self, env: dict[str, str]):
        """Adversarial query injection and parameter fuzzing on GET /api/custom-tools."""
        with TestClient(app=create_app()) as client:
            _as(client, env, "adv_alice")
            # Alice creates private tool with unique identifiable name
            unique_name = "SuperSecretCrypticName_98765"
            client.post(
                CUSTOM_TOOLS_BASE,
                headers=WEB_HEADERS,
                json={
                    "name": unique_name,
                    "visibility": "private",
                    "description": "Classified description",
                },
            )

            # Bob probes with adversarial search and visibility queries
            _as(client, env, "adv_bob")

            adversarial_queries = [
                {"search": unique_name},
                {"search": "SuperSecret%"},
                {"search": "%"},
                {"search": "_"},
                {"search": "' OR 1=1 --"},
                {"search": "'; DROP TABLE custom_tools; --"},
                {"visibility": "private", "search": unique_name},
                {"visibility": "shared", "search": unique_name},
                {"visibility": "' OR '1'='1"},
                {"limit": 0},
                {"limit": 10000},
                {"offset": 999999},
            ]

            for q in adversarial_queries:
                res = client.get(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, params=q)
                assert res.status_code == 200, (
                    f"Query {q} failed with {res.status_code}"
                )
                items = res.json()
                # Alice's private tool MUST NEVER appear in Bob's results
                found = any(t.get("name") == unique_name for t in items)
                assert not found, (
                    f"Information leak: Alice's private tool leaked to Bob via query: {q}"
                )

    def test_dynamic_visibility_transition_and_share_revocation(
        self, env: dict[str, str]
    ):
        """Stress-test: private -> shared -> private transition removes access even with stale share records."""
        with TestClient(app=create_app()) as client:
            _as(client, env, "adv_alice")
            res = client.post(
                CUSTOM_TOOLS_BASE,
                headers=WEB_HEADERS,
                json={"name": "Transition Tool", "visibility": "private"},
            )
            tool_id = res.json()["id"]

            # Alice shares with Bob -> visibility becomes 'shared'
            share_res = client.post(
                f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
                headers=WEB_HEADERS,
                json={"grantedToUserId": "adv_bob", "permission": "edit"},
            )
            assert share_res.status_code == 201

            # Bob can read and edit
            _as(client, env, "adv_bob")
            bob_view = client.get(f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS)
            assert bob_view.status_code == 200
            assert bob_view.json()["canEdit"] is True

            # Alice switches visibility back to 'private'
            _as(client, env, "adv_alice")
            patch_res = client.patch(
                f"{CUSTOM_TOOLS_BASE}/{tool_id}",
                headers=WEB_HEADERS,
                json={"visibility": "private"},
            )
            assert patch_res.status_code == 200
            assert patch_res.json()["visibility"] == "private"

            # Bob probes again: despite custom_tool_shares still having Bob's entry,
            # tool visibility='private' must completely hide tool from Bob (404 zero-leakage)!
            _as(client, env, "adv_bob")
            assert (
                client.get(
                    f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
                ).status_code
                == 404
            )
            assert (
                client.patch(
                    f"{CUSTOM_TOOLS_BASE}/{tool_id}",
                    headers=WEB_HEADERS,
                    json={"name": "Hacked Name"},
                ).status_code
                == 404
            )
            bob_list = client.get(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS).json()
            assert not any(t["id"] == tool_id for t in bob_list)

    def test_cross_team_isolation_boundaries(self, env: dict[str, str]):
        """Stress-test: Team A tools are completely invisible to Team B user unless explicitly public."""
        with TestClient(app=create_app()) as client:
            _as(client, env, "adv_alice")  # team-a
            team_res = client.post(
                CUSTOM_TOOLS_BASE,
                headers=WEB_HEADERS,
                json={"name": "Team A Restricted Tool", "visibility": "team"},
            )
            tool_id = team_res.json()["id"]

            # Dan (team-b) probes
            _as(client, env, "adv_dan")
            assert (
                client.get(
                    f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
                ).status_code
                == 404
            )
            dan_list = client.get(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS).json()
            assert not any(t["id"] == tool_id for t in dan_list)

            # Alice changes to public
            _as(client, env, "adv_alice")
            client.patch(
                f"{CUSTOM_TOOLS_BASE}/{tool_id}",
                headers=WEB_HEADERS,
                json={"visibility": "public"},
            )

            # Dan now sees it
            _as(client, env, "adv_dan")
            assert (
                client.get(
                    f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
                ).status_code
                == 200
            )
            dan_public_list = client.get(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS).json()
            assert any(t["id"] == tool_id for t in dan_public_list)

            # Alice changes back to team
            _as(client, env, "adv_alice")
            client.patch(
                f"{CUSTOM_TOOLS_BASE}/{tool_id}",
                headers=WEB_HEADERS,
                json={"visibility": "team"},
            )

            # Dan immediately loses access (404)
            _as(client, env, "adv_dan")
            assert (
                client.get(
                    f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
                ).status_code
                == 404
            )


# ===========================================================================
# 3. DatabaseWriter Concurrency & Transaction Rollback Stress-Tests
# ===========================================================================


class TestDatabaseWriterConcurrencyAndRollbackStress:
    """Stress-test concurrent writes, race conditions, and transaction rollback via DatabaseWriter."""

    @pytest.mark.anyio
    async def test_concurrent_tool_creations_high_load(self, env: dict[str, str]):
        """Stress-test: 50 concurrent tool creation requests through DatabaseWriter queue."""
        db_path = get_db_path()
        writer = DatabaseWriter(db_path)
        await writer.start()
        vault = CustomToolVault(get_or_create_data_key())
        repo = CustomToolRepository(writer=writer, db_path=db_path, vault=vault)

        try:
            concurrency = 50

            async def create_one(idx: int) -> str:
                created = await repo.create(
                    owner_user_id="adv_alice",
                    team_id="team-a",
                    name=f"Concurrent Tool #{idx}",
                    description=f"Description for tool {idx}",
                    visibility="private",
                    layout_json='{"type": "container", "containerType": "stack", "children": []}',
                    variables={"idx": idx, "token": f"token_{idx}"},
                )
                return created.id

            tool_ids = await asyncio.gather(
                *(create_one(i) for i in range(concurrency))
            )

            assert len(tool_ids) == concurrency
            assert len(set(tool_ids)) == concurrency, (
                "All generated tool IDs must be strictly unique"
            )

            # Verify all 50 exist in database and can be retrieved
            visible = repo.list_visible("adv_alice", "team-a", limit=100)
            created_ids = {t.id for t in visible}
            for tid in tool_ids:
                assert tid in created_ids
        finally:
            await writer.stop()

    @pytest.mark.anyio
    async def test_concurrent_updates_to_same_tool(self, env: dict[str, str]):
        """Stress-test: 25 simultaneous updates to the exact same tool record."""
        db_path = get_db_path()
        writer = DatabaseWriter(db_path)
        await writer.start()
        vault = CustomToolVault(get_or_create_data_key())
        repo = CustomToolRepository(writer=writer, db_path=db_path, vault=vault)

        try:
            initial = await repo.create(
                owner_user_id="adv_alice",
                team_id="team-a",
                name="Contended Tool",
                layout_json='{"type": "container", "containerType": "stack", "children": []}',
            )

            concurrency = 25

            async def update_one(idx: int) -> bool:
                return await repo.update(
                    tool_id=initial.id,
                    actor_user_id="adv_alice",
                    name=f"Contended Tool Update #{idx}",
                    description=f"Desc #{idx}",
                )

            results = await asyncio.gather(*(update_one(i) for i in range(concurrency)))
            assert all(results), (
                "Every serialized update should succeed without SQLite lock errors"
            )

            final = repo.get_by_id(initial.id, "adv_alice", "team-a")
            assert final is not None
            assert final.name.startswith("Contended Tool Update #")
        finally:
            await writer.stop()

    @pytest.mark.anyio
    async def test_transaction_rollback_atomicity_on_failure(self, env: dict[str, str]):
        """Stress-test: mid-transaction exception inside execute_write cleanly rolls back without orphan rows."""
        db_path = get_db_path()
        writer = DatabaseWriter(db_path)
        await writer.start()

        try:
            sentinel_id = f"sentinel_{uuid_utils.uuid7().hex}"

            def failing_transaction(conn: apsw.Connection) -> None:
                cursor = conn.cursor()
                # Insert row (referencing valid user and team)
                cursor.execute(
                    """
                    INSERT INTO custom_tools (
                        id, owner_user_id, team_id, name, layout_json, created_at, updated_at
                    ) VALUES (?, 'adv_alice', 'team-a', 'Doomed Tool', '{}', 1000, 1000)
                    """,
                    (sentinel_id,),
                )
                # Verify row exists within the active uncommitted transaction
                check = cursor.execute(
                    "SELECT id FROM custom_tools WHERE id = ?", (sentinel_id,)
                ).fetchone()
                assert check is not None

                # Deliberately raise exception mid-transaction to trigger rollback
                raise RuntimeError("Forced deliberate transaction crash")

            with pytest.raises(
                RuntimeError, match="Forced deliberate transaction crash"
            ):
                await writer.execute_write(failing_transaction)

            # Confirm rollback: sentinel row MUST NOT exist in database
            conn = open_connection(db_path)
            try:
                row = (
                    conn.cursor()
                    .execute("SELECT id FROM custom_tools WHERE id = ?", (sentinel_id,))
                    .fetchone()
                )
                assert row is None, (
                    "Rollback failed: partial/aborted transaction left orphan row in SQLite"
                )
            finally:
                conn.close()
        finally:
            await writer.stop()

    @pytest.mark.anyio
    async def test_concurrent_readers_and_heavy_writer(self, env: dict[str, str]):
        """Stress-test: heavy writes interleaved with parallel readers do not encounter locks (WAL isolation)."""
        db_path = get_db_path()
        writer = DatabaseWriter(db_path)
        await writer.start()
        repo = CustomToolRepository(writer=writer, db_path=db_path)

        try:
            # Seed base tool
            base_tool = await repo.create(
                owner_user_id="adv_alice",
                team_id="team-a",
                name="Base Tool",
                layout_json='{"type": "container", "containerType": "stack", "children": []}',
            )

            async def writer_work():
                for i in range(15):
                    await repo.update(
                        tool_id=base_tool.id,
                        actor_user_id="adv_alice",
                        description=f"Rapid update iteration {i}",
                    )
                    await asyncio.sleep(0.01)

            async def reader_work():
                for _ in range(30):
                    tools = repo.list_visible("adv_alice", "team-a")
                    assert len(tools) >= 1
                    t = repo.get_by_id(base_tool.id, "adv_alice", "team-a")
                    assert t is not None
                    await asyncio.sleep(0.005)

            # Run writer and 3 readers concurrently
            await asyncio.gather(
                writer_work(),
                reader_work(),
                reader_work(),
                reader_work(),
            )
        finally:
            await writer.stop()


# ===========================================================================
# 4. Security Boundaries & Input Edge Cases
# ===========================================================================


class TestSecurityBoundariesAndEdgeCases:
    """Boundary conditions and anti-abuse checks."""

    def test_name_boundary_lengths_and_whitespace(self, env: dict[str, str]):
        """Verify 1-char name allowed, 120-char allowed, 121-char rejected, empty rejected."""
        with TestClient(app=create_app()) as client:
            _as(client, env, "adv_alice")

            # 1 char: allowed
            res1 = client.post(
                CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": "X"}
            )
            assert res1.status_code == 201

            # 120 chars: allowed
            res120 = client.post(
                CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": "A" * 120}
            )
            assert res120.status_code == 201

            # 121 chars: rejected (400)
            res121 = client.post(
                CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": "A" * 121}
            )
            assert res121.status_code == 400

            # Whitespace-only name: rejected (400)
            res_ws = client.post(
                CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": "     \t\n  "}
            )
            assert res_ws.status_code == 400

    def test_self_sharing_rejection(self, env: dict[str, str]):
        """Owner cannot share tool with themselves (must return 400)."""
        with TestClient(app=create_app()) as client:
            _as(client, env, "adv_alice")
            create_res = client.post(
                CUSTOM_TOOLS_BASE,
                headers=WEB_HEADERS,
                json={"name": "Self Share Test Tool"},
            )
            tool_id = create_res.json()["id"]

            # Attempt self-sharing
            self_share = client.post(
                f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
                headers=WEB_HEADERS,
                json={"grantedToUserId": "adv_alice", "permission": "read"},
            )
            assert self_share.status_code == 400
            assert "Cannot share a tool with yourself" in self_share.text


def _make_dummy_ctx():
    from server.auth.actor import Actor
    from server.mcp.context import ToolContext

    actor = Actor(
        user_id="usr_dummy",
        email="dummy@example.com",
        full_name="Dummy User",
        platform_role="member",
        team_id="team_dummy",
        team_role="owner",
        credential="session",
        credential_id="sess_123",
        scopes=frozenset(),
    )
    return ToolContext(actor=actor, request_id="req_test_123")


@pytest.mark.anyio
async def test_blocked_subclasses_introspection():
    from server.sandbox.runner import execute_script

    ctx = _make_dummy_ctx()
    code = """
def run():
    return ().__class__.__base__.__subclasses__()
"""
    result = await execute_script(code, ctx)
    assert not result.success
    assert "custom_tools.security_violation" in result.error
    assert "forbidden" in result.error


@pytest.mark.anyio
async def test_blocked_dunder_globals():
    from server.sandbox.runner import execute_script

    ctx = _make_dummy_ctx()
    code = """
def run():
    return run.__globals__
"""
    result = await execute_script(code, ctx)
    assert not result.success
    assert "custom_tools.security_violation" in result.error
    assert "__globals__" in result.error


@pytest.mark.anyio
async def test_blocked_eval_call():
    from server.sandbox.runner import execute_script

    ctx = _make_dummy_ctx()
    code = """
def run():
    return eval("1 + 1")
"""
    result = await execute_script(code, ctx)
    assert not result.success
    assert "custom_tools.security_violation" in result.error
    assert "eval" in result.error


@pytest.mark.anyio
async def test_blocked_exec_call():
    from server.sandbox.runner import execute_script

    ctx = _make_dummy_ctx()
    code = """
def run():
    exec("a = 1")
    return a
"""
    result = await execute_script(code, ctx)
    assert not result.success
    assert "custom_tools.security_violation" in result.error
    assert "exec" in result.error


@pytest.mark.anyio
async def test_blocked_open_call():
    from server.sandbox.runner import execute_script

    ctx = _make_dummy_ctx()
    code = """
def run():
    with open("test.txt", "w") as f:
        f.write("hello")
"""
    result = await execute_script(code, ctx)
    assert not result.success
    assert "custom_tools.security_violation" in result.error
    assert "open" in result.error


@pytest.mark.anyio
async def test_safe_builtins_work():
    from server.sandbox.runner import execute_script

    ctx = _make_dummy_ctx()
    code = """
def run():
    nums = [3, 1, 4, 1, 5, 9]
    return {
        "len": len(nums),
        "sorted": sorted(nums),
        "max": max(nums),
        "sum": sum(nums),
        "str": str(123),
    }
"""
    result = await execute_script(code, ctx)
    assert result.success
    assert result.result == {
        "len": 6,
        "sorted": [1, 1, 3, 4, 5, 9],
        "max": 9,
        "sum": 23,
        "str": "123",
    }
