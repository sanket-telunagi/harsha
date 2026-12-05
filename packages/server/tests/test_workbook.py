import time

from litestar.testing import TestClient

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
}


def _seed_full_session(email: str = "wb@test.local") -> str:
    import uuid_utils

    now = int(time.time() * 1000)
    user_id = str(uuid_utils.uuid7())
    team_id = str(uuid_utils.uuid7())
    session_token = "tst_sess_" + str(uuid_utils.uuid7()).replace("-", "")
    session_h = hash_token(session_token)

    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO installation (id, created_at, initialized_at)
                VALUES (1, ?, ?)
                ON CONFLICT(id) DO UPDATE SET initialized_at = excluded.initialized_at
                """,
                (now, now),
            )
            cursor.execute(
                """
                INSERT OR REPLACE INTO users (id, email, full_name, platform_role, status, created_at, updated_at)
                VALUES (?, ?, 'Workbook User', 'member', 'active', ?, ?)
                """,
                (user_id, email, now, now),
            )
            cursor.execute(
                """
                INSERT OR REPLACE INTO teams (id, name, description, status, join_policy, allowed_domains, created_by, created_at)
                VALUES (?, ?, '', 'active', 'request', '', ?, ?)
                """,
                (team_id, f"WB Team {email}", user_id, now),
            )
            cursor.execute(
                """
                INSERT OR REPLACE INTO team_members (team_id, user_id, role, status, created_at)
                VALUES (?, ?, 'owner', 'active', ?)
                """,
                (team_id, user_id, now),
            )
            cursor.execute(
                """
                INSERT OR REPLACE INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at)
                VALUES (?, ?, 'full', ?, ?, 0, ?, ?, ?)
                """,
                (
                    str(uuid_utils.uuid7()),
                    session_h,
                    user_id,
                    team_id,
                    now,
                    now,
                    now + 86400000,
                ),
            )
        return session_token
    finally:
        conn.close()


def test_workbook_query_and_schema() -> None:
    token = _seed_full_session()

    with TestClient(app=create_app()) as client:
        client.cookies["tester_session"] = token

        create = client.post(
            "/api/workbook/query",
            json={
                "sql": "CREATE TABLE pets (id INTEGER PRIMARY KEY, name TEXT NOT NULL)"
            },
            headers=WEB_HEADERS,
        )
        assert create.status_code in (200, 201), create.text

        insert = client.post(
            "/api/workbook/query",
            json={"sql": "INSERT INTO pets (name) VALUES ('Ada')"},
            headers=WEB_HEADERS,
        )
        assert insert.status_code in (200, 201)
        assert insert.json()["rowsAffected"] == 1

        select = client.post(
            "/api/workbook/query",
            json={"sql": "SELECT id, name FROM pets ORDER BY id"},
            headers=WEB_HEADERS,
        )
        assert select.status_code in (200, 201)
        body = select.json()
        assert body["kind"] == "rows"
        assert body["rows"] == [[1, "Ada"]]

        schema = client.get("/api/workbook/schema")
        assert schema.status_code == 200
        tables = {t["name"] for t in schema.json()["tables"]}
        assert "pets" in tables


def test_schema_infers_types_for_untyped_sqlite_columns(tmp_path) -> None:
    from server.workbook.engine import introspect_schema

    db_path = tmp_path / "schema.sqlite3"
    conn = open_connection(db_path)
    try:
        conn.execute(
            """
            CREATE TABLE inferred (
                id,
                title,
                price,
                mixed,
                empty_value,
                declared_text TEXT
            )
            """
        )
        conn.execute(
            """
            INSERT INTO inferred VALUES
                (1, 'first', 12, 1, NULL, 42),
                (2, 'second', 12.5, 'mixed', NULL, 43)
            """
        )
    finally:
        conn.close()

    schema = introspect_schema(db_path)
    columns = {
        column["name"]: column["type"] for column in schema["tables"][0]["columns"]
    }
    assert columns == {
        "id": "INTEGER",
        "title": "TEXT",
        "price": "REAL",
        "mixed": "ANY",
        "empty_value": "ANY",
        "declared_text": "TEXT",
    }


def test_private_workbook_databases_are_isolated_per_user() -> None:
    owner_token = _seed_full_session("owner@test.local")
    other_token = _seed_full_session("other@test.local")

    with TestClient(app=create_app()) as client:
        client.cookies["tester_session"] = owner_token
        created = client.post(
            "/api/workbook/databases",
            json={"name": "Personal recipes"},
            headers=WEB_HEADERS,
        )
        assert created.status_code == 201, created.text
        database_id = created.json()["database"]["id"]

        for table_name in ("recipes", "ingredients"):
            result = client.post(
                f"/api/workbook/databases/{database_id}/query",
                json={"sql": f"CREATE TABLE {table_name} (id INTEGER PRIMARY KEY)"},
                headers=WEB_HEADERS,
            )
            assert result.status_code in (200, 201), result.text

        script = client.post(
            f"/api/workbook/databases/{database_id}/scripts",
            json={"title": "List recipes", "sqlText": "SELECT * FROM recipes"},
            headers=WEB_HEADERS,
        )
        assert script.status_code == 201, script.text
        own_schema = client.get(f"/api/workbook/databases/{database_id}/schema")
        assert {table["name"] for table in own_schema.json()["tables"]} == {
            "recipes",
            "ingredients",
        }

    with TestClient(app=create_app()) as other_client:
        other_client.cookies["tester_session"] = other_token
        assert other_client.get("/api/workbook/databases").json()["databases"] == []
        assert (
            other_client.get(
                f"/api/workbook/databases/{database_id}/schema"
            ).status_code
            == 404
        )
        assert (
            other_client.post(
                f"/api/workbook/databases/{database_id}/query",
                json={"sql": "SELECT * FROM recipes"},
                headers=WEB_HEADERS,
            ).status_code
            == 404
        )
        assert (
            other_client.get(
                f"/api/workbook/databases/{database_id}/scripts"
            ).status_code
            == 404
        )


def test_private_workbook_syntax_error_and_dot_commands() -> None:
    owner_token = _seed_full_session("dots@test.local")

    with TestClient(app=create_app()) as client:
        client.cookies["tester_session"] = owner_token
        created = client.post(
            "/api/workbook/databases",
            json={"name": "Dot test db"},
            headers=WEB_HEADERS,
        )
        assert created.status_code == 201, created.text
        database_id = created.json()["database"]["id"]

        # Create table
        client.post(
            f"/api/workbook/databases/{database_id}/query",
            json={"sql": "CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT)"},
            headers=WEB_HEADERS,
        )

        # 1. Test .tables dot-command
        res_tables = client.post(
            f"/api/workbook/databases/{database_id}/query",
            json={"sql": ".tables"},
            headers=WEB_HEADERS,
        )
        assert res_tables.status_code in (200, 201), res_tables.text
        body = res_tables.json()
        assert body["kind"] == "rows"
        table_names = [row[0] for row in body["rows"]]
        assert "items" in table_names

        # 2. Test .schema dot-command
        res_schema = client.post(
            f"/api/workbook/databases/{database_id}/query",
            json={"sql": ".schema items"},
            headers=WEB_HEADERS,
        )
        assert res_schema.status_code in (200, 201), res_schema.text
        assert "CREATE TABLE items" in res_schema.json()["rows"][0][0]

        # 3. Test invalid SQL with dot (e.g. "SELECT .", "near '.': syntax error")
        res_err = client.post(
            f"/api/workbook/databases/{database_id}/query",
            json={"sql": "SELECT ."},
            headers=WEB_HEADERS,
        )
        assert res_err.status_code == 400, res_err.text
        err_json = res_err.json()
        assert err_json["error"]["code"] == "workbook.invalid_sql"
        assert "syntax error" in err_json["error"]["message"].lower()

        # 4. Test unsupported dot command
        res_unsupported = client.post(
            f"/api/workbook/databases/{database_id}/query",
            json={"sql": ".unknown_command"},
            headers=WEB_HEADERS,
        )
        assert res_unsupported.status_code == 400
        assert (
            "Unknown SQLite dot-command" in res_unsupported.json()["error"]["message"]
        )
