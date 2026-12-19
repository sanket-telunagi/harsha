import json
import threading
import time
from typing import Any

from couchbase_lab import PASSWORD, USERNAME, FakeCouchbase
from litestar.testing import TestClient
from seed import (
    ALL_SCOPES,
    WEB_HEADERS,
    Mcp,
    http_tunnel_target,
    person,
    rows,
    sign_in,
    token,
)
from ssh_lab import SshLab

from server.app import create_app
from server.mcp.tools import TOOLS

ACCOUNT_TOOLS = ["whoami", "list_teams", "list_access"]


def _couchbase(
    client: TestClient[Any], name: str, route: dict[str, Any], **extra: Any
) -> str:
    created = client.post(
        "/api/workbook/connections",
        json={
            "name": name,
            "couchbase": {
                "username": USERNAME,
                "query": {"routes": [route]},
                "analytics": {"routes": [route]},
                "bucket": "travel-sample",
                "scope": "inventory",
                **extra,
            },
            "password": PASSWORD,
        },
        headers=WEB_HEADERS,
    )
    assert created.status_code == 201, created.text
    return created.json()["connection"]["id"]


def test_tool_list_follows_token_scopes() -> None:
    ada = person("ada@mcp.test")
    with TestClient(app=create_app()) as client:
        account = Mcp(client, token(ada, "auth.me mcp.discover"))
        assert [tool["name"] for tool in account.tools()] == ACCOUNT_TOOLS

        everything = Mcp(client, token(ada, ALL_SCOPES))
        listed = everything.tools()
        on_mcp = [tool.name for tool in TOOLS if not tool.script_only]
        assert [tool["name"] for tool in listed] == on_mcp
        for tool in listed:
            schema = tool["inputSchema"]
            assert schema["type"] == "object"
            assert schema["additionalProperties"] is False
            assert "title" not in schema
            assert tool["annotations"]["title"]
        query = next(tool for tool in listed if tool["name"] == "query_connection")
        assert query["inputSchema"]["required"] == ["connectionId", "statement"]
        assert query["inputSchema"]["properties"]["service"]["enum"] == [
            "analytics",
            "query",
        ]
        assert query["annotations"]["readOnlyHint"] is False

        browse = Mcp(client, token(ada, "auth.me workbook.private"))
        names = {tool["name"] for tool in browse.tools()}
        assert {"list_databases", "describe_database", "list_connections"} <= names
        assert "query_database" not in names
        assert "create_database" not in names
        missing = browse.fails("query_database", {"databaseId": "x", "sql": "SELECT 1"})
        assert missing["code"] == "auth.forbidden"
        assert "database.query | database.write" in missing["message"]

        hidden = Mcp(client, token(ada, "workbook.private"))
        assert (
            hidden.rpc("tools/list")["error"]["message"] == "Required scope is missing."
        )

        unknown = everything.call("drop_everything")
        assert unknown["rpcError"]["message"] == "Unknown tool."
        typed = everything.call("describe_database", {"databaseId": 7})
        assert "Expected `str`, got `int`" in typed["rpcError"]["message"]
        extra = everything.call("list_databases", {"userId": ada.user_id})
        assert extra["rpcError"]["message"] == "This tool does not accept arguments."
        unexpected = everything.call(
            "describe_database", {"databaseId": "x", "ownerId": "y"}
        )
        assert "unknown field `ownerId`" in unexpected["rpcError"]["message"]

        sign_in(client, ada)
        issued = client.post(
            "/api/access-tokens",
            json={
                "name": "agent",
                "scopes": ["auth.me", "workbook.team", "database.query"],
                "expiresInDays": 7,
            },
            headers=WEB_HEADERS,
        )
        assert issued.status_code == 201, issued.text

    audited = [
        (outcome, json.loads(details))
        for outcome, details in rows(
            "SELECT outcome, details_json FROM audit_events "
            "WHERE action = 'mcp.tool.call'"
        )
    ]
    assert ("denied", "query_database", "auth.forbidden") in [
        (outcome, details["tool"], details["code"]) for outcome, details in audited
    ]
    assert all(set(details) == {"tool", "code", "durationMs"} for _, details in audited)


def test_private_database_tools_and_read_only_tokens() -> None:
    ada = person("ada@sqlite.test")
    eve = person("eve@sqlite.test")
    with TestClient(app=create_app()) as client:
        writer = Mcp(client, token(ada, "auth.me workbook.private database.write"))
        reader = Mcp(client, token(ada, "auth.me workbook.private database.query"))
        stranger = Mcp(client, token(eve, ALL_SCOPES))

        assert reader.fails("create_database", {"name": "Nope"})["code"] == (
            "auth.forbidden"
        )
        database = writer.ok("create_database", {"name": "Scratch"})["database"]
        database_id = database["id"]
        assert writer.fails("create_database", {"name": "scratch"})["code"] == (
            "workbook.duplicate_database"
        )

        def run(mcp: Mcp, sql: str) -> dict[str, Any]:
            return mcp.call("query_database", {"databaseId": database_id, "sql": sql})

        created = run(writer, "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)")
        assert created["structuredContent"]["kind"] == "exec"
        inserted = run(writer, "INSERT INTO notes (body) VALUES ('one'), ('two')")
        assert inserted["structuredContent"]["rowsAffected"] == 2

        selected = reader.ok(
            "query_database",
            {
                "databaseId": database_id,
                "sql": "SELECT id, body FROM notes",
                "maxRows": 1,
            },
        )
        assert selected["rows"] == [[1, "one"]]
        assert selected["truncated"] is True
        assert [column["name"] for column in selected["columns"]] == ["id", "body"]

        for sql in (
            "INSERT INTO notes (body) VALUES ('three')",
            "WITH x AS (SELECT 'four' AS b) INSERT INTO notes (body) SELECT b FROM x",
            "PRAGMA user_version = 9",
        ):
            denied = run(reader, sql)
            assert denied["isError"] is True, (sql, denied)
            assert denied["structuredContent"]["error"]["code"] == "auth.forbidden"
        count = reader.ok(
            "query_database",
            {"databaseId": database_id, "sql": "SELECT count(*) FROM notes"},
        )
        assert count["rows"] == [[2]]

        invalid = run(writer, "SELEC nonsense")
        assert invalid["structuredContent"]["error"]["code"] == "workbook.invalid_sql"

        schema = reader.ok("describe_database", {"databaseId": database_id})
        assert [table["name"] for table in schema["tables"]] == ["notes"]
        assert schema["tables"][0]["columns"][0] == {
            "name": "id",
            "type": "INTEGER",
            "notNull": False,
            "pk": True,
            "default": None,
            "nullable": None,
            "primaryKey": None,
        }

        saved = reader.ok(
            "save_database_script",
            {"databaseId": database_id, "title": "Notes", "sqlText": "SELECT 1"},
        )["script"]
        reader.ok(
            "save_database_script",
            {
                "databaseId": database_id,
                "title": "Notes v2",
                "sqlText": "SELECT 2",
                "scriptId": saved["id"],
            },
        )
        scripts = reader.ok("list_database_scripts", {"databaseId": database_id})
        assert [(item["title"], item["sqlText"]) for item in scripts["scripts"]] == [
            ("Notes v2", "SELECT 2")
        ]
        listed = reader.ok("list_databases")["databases"]
        assert [item["name"] for item in listed] == ["Scratch"]

        assert stranger.ok("list_databases")["databases"] == []
        for name, arguments in (
            ("describe_database", {"databaseId": database_id}),
            ("query_database", {"databaseId": database_id, "sql": "SELECT 1"}),
            ("list_database_scripts", {"databaseId": database_id}),
        ):
            assert stranger.fails(name, arguments)["code"] == "workbook.not_found"


def test_team_workbook_tools() -> None:
    ada = person("ada@team.test")
    with TestClient(app=create_app()) as client:
        team = Mcp(client, token(ada, "auth.me workbook.team database.write"))
        reader = Mcp(client, token(ada, "auth.me workbook.team database.query"))
        private_only = Mcp(
            client, token(ada, "auth.me workbook.private database.write")
        )

        team.ok(
            "query_team_workbook", {"sql": "CREATE TABLE runs (id INTEGER, ok INT)"}
        )
        team.ok("query_team_workbook", {"sql": "INSERT INTO runs VALUES (1, 1)"})
        result = reader.ok("query_team_workbook", {"sql": "SELECT * FROM runs"})
        assert result["rows"] == [[1, 1]]
        denied = reader.fails("query_team_workbook", {"sql": "DELETE FROM runs"})
        assert denied["code"] == "auth.forbidden"

        tables = reader.ok("describe_team_workbook")["tables"]
        assert [table["name"] for table in tables] == ["runs"]

        team.ok("save_team_script", {"title": "Runs", "sqlText": "SELECT * FROM runs"})
        scripts = reader.ok("list_team_scripts")["scripts"]
        assert [item["title"] for item in scripts] == ["Runs"]

        sign_in(client, ada)
        shared = client.get("/api/workbook/scripts").json()["scripts"]
        assert [item["title"] for item in shared] == ["Runs"]

        assert private_only.fails("describe_team_workbook")["code"] == "auth.forbidden"


def test_couchbase_tools_and_tokens_through_a_tunnel(ssh_lab: SshLab) -> None:
    fake = FakeCouchbase(ssh_lab)
    admin = person("admin@cb.test", platform_role="admin")
    with TestClient(app=create_app()) as client:
        sign_in(client, admin)
        target_id = http_tunnel_target(client, ssh_lab, fake.port)
        route = {"kind": "tunnel", "targetId": target_id}
        read_only = _couchbase(client, "Travel", route)
        writable = _couchbase(client, "Writable", route, readonly=False)
        client.cookies.clear()

        reader_secret = token(
            admin, "auth.me workbook.private tunnel.use database.query"
        )
        reader = Mcp(client, reader_secret)
        writer = Mcp(
            client, token(admin, "auth.me workbook.private tunnel.use database.write")
        )
        no_tunnel = Mcp(client, token(admin, "auth.me workbook.private database.query"))
        no_database = token(admin, "auth.me workbook.private tunnel.use")

        targets = reader.ok("list_targets")["targets"]
        assert [(item["id"], item["access"]) for item in targets] == [
            (target_id, "write")
        ]
        probe = reader.ok("probe_target", {"targetId": target_id})
        assert probe["ok"] is True and probe["channelOpenMs"] is not None
        assert reader.ok("list_access_requests") == {"requests": []}

        listed = reader.call("list_connections")
        assert PASSWORD not in str(listed) and "127.0.0.1" not in str(listed)
        summaries = listed["structuredContent"]["connections"]
        assert {item["name"]: item["readonly"] for item in summaries} == {
            "Travel": True,
            "Writable": False,
        }
        assert summaries[0]["routes"]["query"] == [{"kind": "tunnel", "label": None}]

        tested = reader.ok("test_connection", {"connectionId": read_only})
        assert tested["ok"] is True
        assert [service["service"] for service in tested["services"]] == [
            "query",
            "analytics",
        ]

        schema = reader.ok("describe_connection", {"connectionId": read_only})
        assert "travel-sample.inventory.airline" in [
            table["name"] for table in schema["tables"]
        ]
        datasets = reader.ok(
            "describe_connection", {"connectionId": read_only, "service": "analytics"}
        )
        assert [table["kind"] for table in datasets["tables"]] == ["dataset"]

        result = reader.ok(
            "query_connection",
            {
                "connectionId": read_only,
                "statement": "SELECT * FROM airline",
                "maxRows": 2,
            },
        )
        assert result["route"]["kind"] == "tunnel"
        assert result["truncated"] is True
        assert result["rows"][0][:2] == [0, "Air 0"]
        assert fake.requests[-1]["readonly"] is True

        rest = client.post(
            f"/api/workbook/connections/{read_only}/query",
            json={"statement": "SELECT * FROM airline"},
            headers={"authorization": f"Bearer {reader_secret}"},
        )
        assert rest.status_code == 200, rest.text
        assert rest.json()["route"]["kind"] == "tunnel"

        downgraded = reader.fails(
            "query_connection", {"connectionId": writable, "statement": "INSERT 1"}
        )
        assert downgraded["code"] == "connection.query_failed"
        assert fake.requests[-1]["readonly"] is True
        wrote = writer.ok(
            "query_connection", {"connectionId": writable, "statement": "INSERT 1"}
        )
        assert wrote["kind"] == "exec" and wrote["rowsAffected"] == 2
        assert fake.requests[-1]["readonly"] is False

        blocked = no_tunnel.fails(
            "query_connection", {"connectionId": read_only, "statement": "SELECT 1"}
        )
        assert blocked["code"] == "auth.forbidden"
        rest_denied = client.post(
            f"/api/workbook/connections/{read_only}/query",
            json={"statement": "SELECT 1"},
            headers={"authorization": f"Bearer {no_database}"},
        )
        assert rest_denied.status_code == 403
        assert "database.query" in rest_denied.json()["error"]["message"]

        reader.ok(
            "save_connection_script",
            {"connectionId": read_only, "title": "Airlines", "sqlText": "SELECT 1"},
        )
        scripts = reader.ok("list_connection_scripts", {"connectionId": read_only})
        assert [item["title"] for item in scripts["scripts"]] == ["Airlines"]

        other = Mcp(client, token(person("other@cb.test"), ALL_SCOPES))
        assert other.ok("list_connections") == {"connections": []}
        assert (
            other.fails(
                "query_connection", {"connectionId": read_only, "statement": "SELECT 1"}
            )["code"]
            == "connection.not_found"
        )


def test_cancelled_notification_stops_a_running_query(ssh_lab: SshLab) -> None:
    fake = FakeCouchbase(ssh_lab)
    ada = person("ada@cancel.test", platform_role="admin")
    with TestClient(app=create_app()) as client:
        sign_in(client, ada)
        connection_id = _couchbase(client, "Slow", {"kind": "direct", "url": fake.url})
        client.cookies.clear()
        mcp = Mcp(client, token(ada, ALL_SCOPES))
        outcome: dict[str, Any] = {}

        def run() -> None:
            outcome["reply"] = mcp.rpc(
                "tools/call",
                {
                    "name": "query_connection",
                    "arguments": {"connectionId": connection_id, "statement": "SLEEP"},
                },
                rpc_id="slow-1",
            )

        worker = threading.Thread(target=run)
        worker.start()
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and not any(
            item.get("statement") == "SLEEP" for item in fake.requests
        ):
            time.sleep(0.02)

        duplicate = mcp.rpc(
            "tools/call",
            {"name": "whoami", "arguments": {}},
            rpc_id="slow-1",
        )
        assert duplicate["error"]["message"] == "This request id is already running."

        assert mcp.notify("notifications/cancelled", {"requestId": "slow-1"}) == 202
        worker.join(10)
        assert outcome["reply"]["error"] == {
            "code": -32800,
            "message": "Request cancelled.",
        }
        sleep = next(item for item in fake.requests if item.get("statement") == "SLEEP")
        assert sleep["client_context_id"] in fake.deletes
        assert mcp.notify("notifications/cancelled", {"requestId": "gone"}) == 202

    canceled = [
        json.loads(details)
        for (details,) in rows(
            "SELECT details_json FROM audit_events "
            "WHERE action = 'mcp.tool.call' AND outcome = 'error'"
        )
    ]
    assert [(item["tool"], item["code"]) for item in canceled] == [
        ("query_connection", "mcp.cancelled")
    ]


def test_admin_console_runs_every_tool_as_the_admin() -> None:
    admin = person("root@console.test", platform_role="admin")
    headers = {**WEB_HEADERS, "cookie": f"tester_session={admin.session}"}
    with TestClient(app=create_app()) as client:
        listed = client.get("/api/admin/mcp/tools", headers=headers).json()["tools"]
        assert len(listed) == sum(1 for tool in TOOLS if not tool.script_only)
        scopes = {item["name"]: item["scope"] for item in listed}
        assert scopes["query_connection"] == (
            "workbook.private + database.query | database.write"
        )

        def run(tool: str, arguments: dict[str, Any] | None = None) -> dict[str, Any]:
            response = client.post(
                "/api/admin/mcp/run",
                json={"tool": tool, "arguments": arguments or {}},
                headers=headers,
            )
            assert response.status_code == 200, response.text
            return response.json()

        created = run("create_database", {"name": "Console"})
        assert created["isError"] is False, created
        database_id = created["structuredContent"]["database"]["id"]
        run("query_database", {"databaseId": database_id, "sql": "CREATE TABLE t (x)"})
        inserted = run(
            "query_database",
            {"databaseId": database_id, "sql": "INSERT INTO t VALUES (1)"},
        )
        assert inserted["structuredContent"]["rowsAffected"] == 1
        assert run("list_connections")["structuredContent"] == {"connections": []}
        assert run("list_targets")["isError"] is False
        assert run("describe_team_workbook")["isError"] is False


def test_mcp_tools_list_and_access_all_datasources() -> None:
    ada = person("ada@datasources.test", platform_role="admin")
    with TestClient(app=create_app()) as client:
        sign_in(client, ada)

        # Create connections for postgres, mysql, mariadb, oracle, and mssql
        pg_res = client.post(
            "/api/workbook/connections",
            json={
                "name": "My Postgres",
                "engine": "postgres",
                "postgres": {
                    "host": "localhost",
                    "port": 5432,
                    "database": "app_db",
                    "username": "pguser",
                    "readonly": False,
                },
                "password": "secret_pg_pass",
            },
            headers=WEB_HEADERS,
        )
        assert pg_res.status_code == 201, pg_res.text
        pg_id = pg_res.json()["connection"]["id"]

        my_res = client.post(
            "/api/workbook/connections",
            json={
                "name": "My MySQL",
                "engine": "mysql",
                "mysql": {
                    "host": "localhost",
                    "port": 3306,
                    "database": "my_db",
                    "username": "root",
                    "readonly": False,
                },
                "password": "secret_my_pass",
            },
            headers=WEB_HEADERS,
        )
        assert my_res.status_code == 201, my_res.text
        my_res.json()["connection"]["id"]

        client.cookies.clear()

        mcp_client = Mcp(
            client,
            token(ada, "auth.me workbook.private database.query database.write"),
        )

        # 1. Create a private sqlite database
        sqlite_db = mcp_client.ok("create_database", {"name": "Local SQLite"})[
            "database"
        ]
        sqlite_db["id"]

        # 2. list_databases returns both private SQLite databases and datasource connections
        dbs = mcp_client.ok("list_databases")["databases"]
        names = {db["name"] for db in dbs}
        assert "Local SQLite" in names
        assert "My Postgres" in names
        assert "My MySQL" in names

        pg_in_dbs = next(db for db in dbs if db["id"] == pg_id)
        assert pg_in_dbs["engine"] == "postgres"
        assert pg_in_dbs["database"] == "app_db"
        assert pg_in_dbs["isConnection"] is True

        # 3. list_connections returns the external connections
        conns = mcp_client.ok("list_connections")["connections"]
        assert len(conns) == 2
        conn_engines = {conn["engine"] for conn in conns}
        assert conn_engines == {"postgres", "mysql"}

        pg_conn = next(conn for conn in conns if conn["id"] == pg_id)
        assert pg_conn["database"] == "app_db"
        assert pg_conn["username"] == "pguser"
        assert pg_conn["services"] == ["query"]

        # 4. describe_connection on postgres
        desc_conn = mcp_client.ok("describe_connection", {"connectionId": pg_id})
        assert "tables" in desc_conn

        # 5. describe_database with datasource connection id routes to connection schema
        desc_db = mcp_client.ok("describe_database", {"databaseId": pg_id})
        assert "tables" in desc_db

        # 6. query_connection on postgres
        query_conn_res = mcp_client.ok(
            "query_connection",
            {"connectionId": pg_id, "statement": "SELECT 1"},
        )
        assert "rows" in query_conn_res

        # 7. query_database with datasource connection id routes to connection query
        query_db_res = mcp_client.ok(
            "query_database",
            {"databaseId": pg_id, "sql": "SELECT 1"},
        )
        assert "rows" in query_db_res

        # 8. test_connection on postgres (does not crash with couchbase config error)
        test_res = mcp_client.ok("test_connection", {"connectionId": pg_id})
        assert "ok" in test_res
