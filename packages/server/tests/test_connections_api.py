import socket
import threading
import time
from typing import Any

import msgspec
import uuid_utils
from couchbase_lab import PASSWORD, USERNAME, FakeCouchbase
from litestar.testing import TestClient
from ssh_lab import SshLab

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
    "content-type": "application/json",
}


def _person(email: str, *, platform_role: str = "member") -> str:
    """Seed an active user with a full session and return the session token."""
    user_id = str(uuid_utils.uuid7())
    session = "tst_sess_" + str(uuid_utils.uuid7()).replace("-", "")
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) "
                "VALUES (1, ?, ?)",
                (now, now),
            )
            cursor.execute(
                "INSERT INTO users (id, email, full_name, platform_role, status, "
                "created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
                (user_id, email, email.split("@")[0], platform_role, now, now),
            )
            cursor.execute(
                "INSERT INTO sessions (id, token_hash, stage, user_id, team_id, "
                "mfa_failures, created_at, last_seen_at, expires_at) "
                "VALUES (?, ?, 'full', ?, NULL, 0, ?, ?, ?)",
                (
                    str(uuid_utils.uuid7()),
                    hash_token(session),
                    user_id,
                    now,
                    now,
                    now + 86_400_000,
                ),
            )
    finally:
        conn.close()
    return session


def _as(client: TestClient[Any], session: str) -> None:
    client.cookies.clear()
    client.cookies["tester_session"] = session


def _route(url: str, label: str = "") -> dict[str, Any]:
    return {"kind": "direct", "url": url, "label": label}


def _config(
    query: list[dict[str, Any]],
    analytics: list[dict[str, Any]] | None = None,
    **extra: Any,
) -> dict[str, Any]:
    config: dict[str, Any] = {
        "username": USERNAME,
        "query": {"routes": query},
        "analytics": {"routes": analytics} if analytics is not None else None,
        "bucket": "travel-sample",
        "scope": "inventory",
    }
    config.update(extra)
    return config


def _create(
    client: TestClient[Any], name: str, config: dict[str, Any], password: str = PASSWORD
) -> dict[str, Any]:
    response = client.post(
        "/api/workbook/connections",
        json={"name": name, "couchbase": config, "password": password},
        headers=WEB_HEADERS,
    )
    assert response.status_code == 201, response.text
    assert password not in response.text
    return response.json()["connection"]


def _query(
    client: TestClient[Any], connection_id: str, statement: str, **extra: Any
) -> Any:
    return client.post(
        f"/api/workbook/connections/{connection_id}/query",
        json={"statement": statement, **extra},
        headers=WEB_HEADERS,
    )


def _closed_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def test_couchbase_connection_direct_flow(ssh_lab: SshLab) -> None:
    fake = FakeCouchbase(ssh_lab)
    owner = _person("owner@test.local", platform_role="admin")
    other = _person("other@test.local")

    with TestClient(app=create_app()) as client:
        _as(client, owner)
        blocked = client.post(
            "/api/workbook/connections",
            json={
                "name": "Metadata",
                "couchbase": _config([_route("http://169.254.169.254")]),
                "password": PASSWORD,
            },
            headers=WEB_HEADERS,
        )
        assert blocked.status_code == 400
        assert blocked.json()["error"]["fields"] == {
            "query.routes.0.url": "This address is reserved for metadata or link-local use."
        }

        tested = client.post(
            "/api/workbook/connections/test",
            json={
                "couchbase": _config([_route(fake.url)], [_route(fake.url)]),
                "password": PASSWORD,
            },
            headers=WEB_HEADERS,
        )
        assert tested.status_code == 200, tested.text
        report = tested.json()
        assert report["ok"] is True
        assert [item["service"] for item in report["services"]] == [
            "query",
            "analytics",
        ]
        assert report["services"][0]["routes"][0]["latencyMs"] is not None

        connection = _create(
            client,
            "Travel",
            _config([_route(fake.url, "Node 1")], [_route(f"127.0.0.1:{fake.port}")]),
        )
        assert connection["couchbase"]["query"]["routes"][0]["url"] == fake.url
        assert connection["couchbase"]["analytics"]["routes"][0]["url"] == fake.url
        connection_id = connection["id"]

        duplicate = client.post(
            "/api/workbook/connections",
            json={
                "name": "travel",
                "couchbase": _config([_route(fake.url)]),
                "password": PASSWORD,
            },
            headers=WEB_HEADERS,
        )
        assert duplicate.status_code == 409

        result = _query(client, connection_id, "SELECT * FROM airline", maxRows=3)
        assert result.status_code == 200, result.text
        body = result.json()
        assert body["kind"] == "rows"
        assert [column["name"] for column in body["columns"]] == ["id", "name", "geo"]
        assert body["rows"][0] == [0, "Air 0", '{"lat":0,"lon":0}']
        assert body["truncated"] is True
        assert body["route"] == {"index": 0, "label": "Node 1", "kind": "direct"}
        assert "5000: Index scan was used" in body["warnings"]
        assert any("Output capped" in w for w in body["warnings"])

        # Test both camelCase, snake_case, and extra field compatibility
        snake_res = _query(client, connection_id, "SELECT * FROM airline", max_rows=2)
        assert snake_res.status_code == 200, snake_res.text
        assert len(snake_res.json()["rows"]) == 2

        both_res = _query(
            client,
            connection_id,
            "SELECT * FROM airline",
            maxRows=2,
            max_rows=2,
        )
        assert both_res.status_code == 200, both_res.text
        assert len(both_res.json()["rows"]) == 2
        sent = fake.requests[-1]
        assert sent["readonly"] is True
        assert sent["query_context"] == "default:`travel-sample`.`inventory`"
        assert sent["scan_consistency"] == "not_bounded"
        assert sent["pretty"] is False

        warm = fake.connections
        for _ in range(3):
            assert (
                _query(client, connection_id, "SELECT * FROM airline").status_code
                == 200
            )
        assert fake.connections == warm

        readonly = _query(client, connection_id, "UPDATE airline SET x = 1")
        assert readonly.status_code == 400
        assert readonly.json()["error"]["code"] == "connection.query_failed"
        assert "read-only" in readonly.json()["error"]["message"]

        syntax = _query(client, connection_id, "BAD statement")
        assert syntax.json()["error"]["message"] == "3000: syntax error - line 1"

        schema = client.get(f"/api/workbook/connections/{connection_id}/schema")
        assert schema.status_code == 200, schema.text
        tables = schema.json()["tables"]
        assert [(t["name"], t["kind"], t["qualifiedName"]) for t in tables] == [
            ("beer-sample", "bucket", "`beer-sample`"),
            (
                "travel-sample.inventory.airline",
                "collection",
                "`travel-sample`.`inventory`.`airline`",
            ),
        ]
        datasets = client.get(
            f"/api/workbook/connections/{connection_id}/schema?service=analytics"
        ).json()["tables"]
        assert datasets[0]["qualifiedName"] == "`travel-sample`.`inventory`.`airline`"

        analytics = _query(client, connection_id, "SELECT 2", service="analytics")
        assert analytics.status_code == 200
        assert fake.requests[-1]["path"] == "/analytics/service"

        saved = client.post(
            f"/api/workbook/connections/{connection_id}/scripts",
            json={"title": "Airlines", "sqlText": "SELECT * FROM airline"},
            headers=WEB_HEADERS,
        )
        assert saved.status_code == 200, saved.text
        scripts = client.get(
            f"/api/workbook/connections/{connection_id}/scripts"
        ).json()
        assert [item["title"] for item in scripts["scripts"]] == ["Airlines"]

        writable = _config([_route(fake.url)], readonly=False)
        updated = client.put(
            f"/api/workbook/connections/{connection_id}",
            json={"name": "Travel", "couchbase": writable},
            headers=WEB_HEADERS,
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["connection"]["couchbase"]["analytics"] is None
        mutation = _query(client, connection_id, "UPDATE airline SET x = 1")
        assert mutation.json()["kind"] == "exec"
        assert mutation.json()["rowsAffected"] == 2
        no_analytics = _query(client, connection_id, "SELECT 1", service="analytics")
        assert no_analytics.status_code == 409

        bad_password = client.put(
            f"/api/workbook/connections/{connection_id}",
            json={"name": "Travel", "couchbase": writable, "password": "nope"},
            headers=WEB_HEADERS,
        )
        assert bad_password.status_code == 200
        denied = _query(client, connection_id, "SELECT 1")
        assert denied.status_code == 422
        assert denied.json()["error"]["code"] == "connection.auth_failed"

        _as(client, other)
        assert client.get("/api/workbook/connections").json()["connections"] == []
        assert _query(client, connection_id, "SELECT 1").status_code == 404

        _as(client, owner)
        removed = client.delete(
            f"/api/workbook/connections/{connection_id}", headers=WEB_HEADERS
        )
        assert removed.status_code == 200
        assert client.get("/api/workbook/connections").json()["connections"] == []


def test_couchbase_routing_failover_and_fastest(ssh_lab: SshLab) -> None:
    fast = FakeCouchbase(ssh_lab)
    slow = FakeCouchbase(ssh_lab, delay=0.4)
    dead = f"http://127.0.0.1:{_closed_port()}"
    owner = _person("router@test.local", platform_role="admin")

    with TestClient(app=create_app()) as client:
        _as(client, owner)
        ordered = _create(
            client,
            "Ordered",
            _config(
                [_route(dead, "Down node"), _route(fast.url, "Up node")],
                routing={"strategy": "ordered"},
            ),
        )
        result = _query(client, ordered["id"], "SELECT * FROM airline")
        assert result.status_code == 200, result.text
        assert result.json()["route"]["label"] == "Up node"

        only_dead = _create(client, "Dead", _config([_route(dead, "Down node")]))
        failed = _query(client, only_dead["id"], "SELECT 1")
        assert failed.status_code == 502
        assert failed.json()["error"]["code"] == "connection.unreachable"

        fastest = _create(
            client,
            "Fastest",
            _config(
                [_route(slow.url, "Slow"), _route(fast.url, "Fast")],
                routing={"strategy": "fastest", "scanConsistency": "request_plus"},
            ),
        )
        picked = _query(client, fastest["id"], "SELECT * FROM airline")
        assert picked.status_code == 200, picked.text
        assert picked.json()["route"]["label"] == "Fast"
        assert fast.requests[-1]["scan_consistency"] == "request_plus"


def test_couchbase_query_cancel(ssh_lab: SshLab) -> None:
    fake = FakeCouchbase(ssh_lab)
    owner = _person("cancel@test.local", platform_role="admin")

    with TestClient(app=create_app()) as client:
        _as(client, owner)
        connection = _create(client, "Slow", _config([_route(fake.url)]))
        context_id = str(uuid_utils.uuid7())
        outcome: dict[str, Any] = {}

        def run() -> None:
            outcome["response"] = _query(
                client, connection["id"], "SELECT SLEEP", clientContextId=context_id
            )

        worker = threading.Thread(target=run)
        worker.start()
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and not any(
            "SLEEP" in item.get("statement", "") for item in fake.requests
        ):
            time.sleep(0.02)
        canceled = client.post(
            f"/api/workbook/connections/{connection['id']}/cancel",
            json={"clientContextId": context_id},
            headers=WEB_HEADERS,
        )
        worker.join(10)
        assert canceled.status_code == 200, canceled.text
        assert canceled.json()["ok"] is True
        response = outcome["response"]
        assert response.status_code == 409, response.text
        assert response.json()["error"]["code"] == "connection.canceled"
        assert f"tester-{context_id}" in fake.deletes


def _tunnel_to(client: TestClient[Any], lab: SshLab, port: int) -> str:
    bastion = lab.bastion(password="pw", permit_open={("127.0.0.1", port)})
    hops: list[dict[str, Any]] = [
        {
            "host": "127.0.0.1",
            "port": bastion.port,
            "username": "tunnel",
            "authMethod": "password",
            "password": "pw",
        }
    ]
    check = client.post("/api/tunnels/check", json={"hops": hops}, headers=WEB_HEADERS)
    hops[0]["hostKey"] = check.json()["hops"][0]["hostKey"]
    created = client.post(
        "/api/tunnels",
        json={
            "name": "Couchbase jump",
            "hops": hops,
            "acknowledgeSharedIdentity": True,
        },
        headers=WEB_HEADERS,
    )
    assert created.status_code == 201, created.text
    tunnel_id = created.json()["tunnel"]["id"]
    target = client.post(
        f"/api/tunnels/{tunnel_id}/targets",
        json={
            "name": "Couchbase query",
            "protocol": "http",
            "targetHost": "127.0.0.1",
            "targetPort": port,
            "requestPolicy": "everyone",
            "allowBastionLoopback": True,
        },
        headers=WEB_HEADERS,
    )
    assert target.status_code == 201, target.text
    return target.json()["target"]["id"]


def test_couchbase_through_tunnel_target(ssh_lab: SshLab) -> None:
    fake = FakeCouchbase(ssh_lab)
    admin = _person("cb-admin@test.local", platform_role="admin")
    loner = _person("cb-loner@test.local")

    with TestClient(app=create_app()) as client:
        _as(client, admin)
        target_id = _tunnel_to(client, ssh_lab, fake.port)
        options = client.get("/api/workbook/connections/route-targets").json()
        assert [item["id"] for item in options["targets"]] == [target_id]
        target_opt = options["targets"][0]
        assert target_opt.get("tunnelName") == "Couchbase jump"
        assert target_opt.get("targetHost") == "127.0.0.1"
        assert target_opt.get("targetPort") == fake.port

        tunnel_route = {"kind": "tunnel", "targetId": target_id}
        connection = _create(client, "Private cluster", _config([tunnel_route]))
        first = _query(client, connection["id"], "SELECT * FROM airline")
        assert first.status_code == 200, first.text
        assert first.json()["route"]["kind"] == "tunnel"
        assert first.json()["route"]["label"] == "Couchbase query (tunnel)"
        warm = fake.connections
        for _ in range(3):
            assert _query(client, connection["id"], "SELECT 1").status_code == 200
        assert fake.connections == warm

        _as(client, loner)
        mine = _create(client, "Borrowed", _config([tunnel_route]))
        needs_access = _query(client, mine["id"], "SELECT 1")
        assert needs_access.status_code == 403
        assert needs_access.json()["error"]["code"] == "tunnel.access_required"

        hidden = client.post(
            "/api/workbook/connections",
            json={
                "name": "Guess",
                "couchbase": _config([{"kind": "tunnel", "targetId": "nope"}]),
                "password": PASSWORD,
            },
            headers=WEB_HEADERS,
        )
        assert hidden.status_code == 400
        assert "query.routes.0.targetId" in hidden.json()["error"]["fields"]


def test_couchbase_proxy_path_prefix(ssh_lab: SshLab) -> None:
    fake = FakeCouchbase(ssh_lab)
    admin = _person("cb-proxy@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        _as(client, admin)
        conn = _create(
            client,
            "Console proxy",
            _config(
                [_route(f"{fake.url}/_p/query/query/service/")],
                [{"kind": "direct", "url": fake.url, "path": "/_p/cbas/"}],
            ),
        )
        query_route = conn["couchbase"]["query"]["routes"][0]
        assert (query_route["url"], query_route["path"]) == (fake.url, "/_p/query")
        assert conn["couchbase"]["analytics"]["routes"][0]["path"] == "/_p/cbas"

        assert _query(client, conn["id"], "SELECT 1 AS x").status_code == 200
        assert fake.requests[-1]["path"] == "/_p/query/query/service"
        analytics = _query(client, conn["id"], "SELECT 1 AS x", service="analytics")
        assert analytics.status_code == 200, analytics.text
        assert fake.requests[-1]["path"] == "/_p/cbas/analytics/service"

        defaulted = _create(
            client,
            "Proxy default port",
            _config([_route("https://cb.example.com/_p/query")]),
        )
        assert defaulted["couchbase"]["query"]["routes"][0]["url"] == (
            "https://cb.example.com:443"
        )
        plain = _create(
            client, "Plain default port", _config([_route("https://cb.example.com")])
        )
        assert plain["couchbase"]["query"]["routes"][0]["url"] == (
            "https://cb.example.com:18093"
        )

        for bad in ("/_p/../admin", "/_p//query", "/_p/qu ery"):
            rejected = client.post(
                "/api/workbook/connections",
                json={
                    "name": "Bad path",
                    "couchbase": _config([_route(f"{fake.url}{bad}")]),
                    "password": PASSWORD,
                },
                headers=WEB_HEADERS,
            )
            assert rejected.status_code == 400, bad
            assert "query.routes.0.url" in rejected.json()["error"]["fields"]


def test_couchbase_n1ql_rest_path_auto_normalization(ssh_lab: SshLab) -> None:
    fake = FakeCouchbase(ssh_lab)
    admin = _person("cb-norm@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        _as(client, admin)
        # Direct URL with full /query/service endpoint should auto-normalize cleanly
        direct_route = {
            "kind": "direct",
            "url": f"http://127.0.0.1:{fake.port}/query/service",
        }
        conn = _create(client, "Auto Normalized N1QL", _config([direct_route]))
        res = _query(client, conn["id"], "SELECT 1")
        assert res.status_code == 200, res.text


SEALED_BUCKET = "orders-ledger-bucket"
SEALED_SQL = "SELECT secret_column FROM payroll"


def _raw_rows() -> tuple[list[tuple[Any, ...]], list[tuple[Any, ...]]]:
    conn = open_connection(get_db_path())
    try:
        connections = list(
            conn.cursor().execute(
                "SELECT id, config, config_encrypted FROM workbook_connections"
            )
        )
        scripts = list(
            conn.cursor().execute(
                "SELECT id, sql_text, sql_text_encrypted FROM workbook_connection_scripts"
            )
        )
        return connections, scripts
    finally:
        conn.close()


def test_new_connections_and_scripts_store_no_plaintext() -> None:
    owner = _person("sealed@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        _as(client, owner)
        connection = _create(
            client,
            "Ledger",
            _config([_route("http://127.0.0.1:8093")], bucket=SEALED_BUCKET),
        )
        saved = client.post(
            f"/api/workbook/connections/{connection['id']}/scripts",
            json={"title": "Payroll", "sqlText": SEALED_SQL},
            headers=WEB_HEADERS,
        )
        assert saved.status_code == 200, saved.text

        connections, scripts = _raw_rows()
        assert [(row[1], row[2] is not None) for row in connections] == [("{}", True)]
        assert SEALED_BUCKET.encode() not in connections[0][2]
        assert [(row[1], row[2] is not None) for row in scripts] == [("", True)]
        assert SEALED_SQL.encode() not in scripts[0][2]

        listed = client.get("/api/workbook/connections").json()["connections"]
        assert listed[0]["couchbase"]["bucket"] == SEALED_BUCKET
        texts = client.get(
            f"/api/workbook/connections/{connection['id']}/scripts"
        ).json()
        assert [item["sqlText"] for item in texts["scripts"]] == [SEALED_SQL]


def test_startup_seals_plaintext_rows_saved_before_encryption() -> None:
    owner = _person("legacy@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        _as(client, owner)
        connection = _create(
            client,
            "Legacy",
            _config([_route("http://127.0.0.1:8093")], bucket=SEALED_BUCKET),
        )
        listed = client.get("/api/workbook/connections").json()["connections"][0]

    plaintext = msgspec.json.encode(listed["couchbase"]).decode()
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE workbook_connections SET config = ?, config_encrypted = NULL "
                "WHERE id = ?",
                (plaintext, connection["id"]),
            )
            cursor.execute(
                "INSERT INTO workbook_connection_scripts (id, connection_id, owner_user_id, "
                "title, sql_text, sql_text_encrypted, created_at, updated_at) "
                "SELECT ?, id, owner_user_id, 'Old', ?, NULL, ?, ? "
                "FROM workbook_connections WHERE id = ?",
                (str(uuid_utils.uuid7()), SEALED_SQL, now, now, connection["id"]),
            )
    finally:
        conn.close()

    with TestClient(app=create_app()) as client:
        connections, scripts = _raw_rows()
        assert all(row[1] == "{}" and row[2] is not None for row in connections)
        assert all(row[1] == "" and row[2] is not None for row in scripts)

        _as(client, owner)
        reloaded = client.get("/api/workbook/connections").json()["connections"]
        assert reloaded[0]["couchbase"]["bucket"] == SEALED_BUCKET
        texts = client.get(
            f"/api/workbook/connections/{connection['id']}/scripts"
        ).json()
        assert [item["sqlText"] for item in texts["scripts"]] == [SEALED_SQL]


def test_postgres_and_oracle_connection_lifecycle() -> None:
    owner = _person("pg_oracle_owner@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        _as(client, owner)
        # Create Postgres connection
        pg_resp = client.post(
            "/api/workbook/connections",
            json={
                "name": "Production Postgres",
                "engine": "postgres",
                "password": "secret_pg_password",
                "postgres": {
                    "host": "127.0.0.1",
                    "port": 5432,
                    "database": "app_db",
                    "username": "postgres_user",
                    "sslMode": "prefer",
                    "readonly": False,
                    "timeoutSeconds": 30,
                },
            },
            headers=WEB_HEADERS,
        )
        assert pg_resp.status_code == 201, pg_resp.text
        pg_conn = pg_resp.json()["connection"]
        assert pg_conn["engine"] == "postgres"
        assert pg_conn["name"] == "Production Postgres"
        assert pg_conn["postgres"]["database"] == "app_db"
        assert "password" not in pg_resp.text

        # Create Oracle connection
        ora_resp = client.post(
            "/api/workbook/connections",
            json={
                "name": "Warehouse Oracle",
                "engine": "oracle",
                "password": "secret_ora_password",
                "oracle": {
                    "host": "127.0.0.1",
                    "port": 1521,
                    "serviceName": "ORCLPDB1",
                    "username": "system",
                    "readonly": True,
                    "timeoutSeconds": 15,
                },
            },
            headers=WEB_HEADERS,
        )
        assert ora_resp.status_code == 201, ora_resp.text
        ora_conn = ora_resp.json()["connection"]
        assert ora_conn["engine"] == "oracle"
        assert ora_conn["oracle"]["serviceName"] == "ORCLPDB1"

        # List connections
        list_resp = client.get("/api/workbook/connections", headers=WEB_HEADERS)
        assert list_resp.status_code == 200
        conns = list_resp.json()["connections"]
        names = [c["name"] for c in conns]
        assert "Production Postgres" in names
        assert "Warehouse Oracle" in names

        # Test schema
        pg_schema = client.get(
            f"/api/workbook/connections/{pg_conn['id']}/schema", headers=WEB_HEADERS
        )
        assert pg_schema.status_code == 200
        assert "tables" in pg_schema.json()
        assert pg_schema.json()["database"] == "Production Postgres (app_db)"

        ora_schema = client.get(
            f"/api/workbook/connections/{ora_conn['id']}/schema", headers=WEB_HEADERS
        )
        assert ora_schema.status_code == 200
        assert "tables" in ora_schema.json()
        assert ora_schema.json()["database"] == "Warehouse Oracle (ORCLPDB1)"

        # Test query
        pg_query = client.post(
            f"/api/workbook/connections/{pg_conn['id']}/query",
            json={"statement": "SELECT current_database(), current_user, version();"},
            headers=WEB_HEADERS,
        )
        assert pg_query.status_code == 200
        assert pg_query.json()["kind"] == "rows"
        assert pg_query.json()["rows"][0][0] == "app_db"

        ora_query = client.post(
            f"/api/workbook/connections/{ora_conn['id']}/query",
            json={"statement": "SELECT * FROM dual;"},
            headers=WEB_HEADERS,
        )
        assert ora_query.status_code == 200
        assert ora_query.json()["kind"] == "rows"
        assert ora_query.json()["rows"] == [[1]]


def test_mysql_and_mariadb_connection_lifecycle() -> None:
    owner = _person("mysql_maria_owner@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        _as(client, owner)
        # Create MySQL connection
        mysql_resp = client.post(
            "/api/workbook/connections",
            json={
                "name": "Production MySQL",
                "engine": "mysql",
                "password": "secret_mysql_password",
                "mysql": {
                    "host": "127.0.0.1",
                    "port": 3306,
                    "database": "my_shop",
                    "username": "mysql_user",
                    "sslMode": "prefer",
                    "readonly": False,
                    "timeoutSeconds": 30,
                },
            },
            headers=WEB_HEADERS,
        )
        assert mysql_resp.status_code == 201, mysql_resp.text
        mysql_conn = mysql_resp.json()["connection"]
        assert mysql_conn["engine"] == "mysql"
        assert mysql_conn["name"] == "Production MySQL"
        assert mysql_conn["mysql"]["database"] == "my_shop"
        assert "password" not in mysql_resp.text

        # Create MariaDB connection
        maria_resp = client.post(
            "/api/workbook/connections",
            json={
                "name": "Warehouse MariaDB",
                "engine": "mariadb",
                "password": "secret_maria_password",
                "mariadb": {
                    "host": "127.0.0.1",
                    "port": 3306,
                    "database": "analytics_db",
                    "username": "maria_user",
                    "sslMode": "prefer",
                    "readonly": True,
                    "timeoutSeconds": 20,
                },
            },
            headers=WEB_HEADERS,
        )
        assert maria_resp.status_code == 201, maria_resp.text
        maria_conn = maria_resp.json()["connection"]
        assert maria_conn["engine"] == "mariadb"
        assert maria_conn["mariadb"]["database"] == "analytics_db"

        # List connections
        list_resp = client.get("/api/workbook/connections", headers=WEB_HEADERS)
        assert list_resp.status_code == 200
        conns = list_resp.json()["connections"]
        names = [c["name"] for c in conns]
        assert "Production MySQL" in names
        assert "Warehouse MariaDB" in names

        # Test schema
        mysql_schema = client.get(
            f"/api/workbook/connections/{mysql_conn['id']}/schema", headers=WEB_HEADERS
        )
        assert mysql_schema.status_code == 200
        assert "tables" in mysql_schema.json()
        assert mysql_schema.json()["database"] == "Production MySQL (my_shop)"

        maria_schema = client.get(
            f"/api/workbook/connections/{maria_conn['id']}/schema", headers=WEB_HEADERS
        )
        assert maria_schema.status_code == 200
        assert "tables" in maria_schema.json()
        assert maria_schema.json()["database"] == "Warehouse MariaDB (analytics_db)"

        # Test query
        mysql_query = client.post(
            f"/api/workbook/connections/{mysql_conn['id']}/query",
            json={"statement": "SELECT current_database(), current_user, version();"},
            headers=WEB_HEADERS,
        )
        assert mysql_query.status_code == 200
        assert mysql_query.json()["kind"] == "rows"
        assert mysql_query.json()["rows"][0][0] == "my_shop"

        maria_query = client.post(
            f"/api/workbook/connections/{maria_conn['id']}/query",
            json={"statement": "SELECT 1;"},
            headers=WEB_HEADERS,
        )
        assert maria_query.status_code == 200
        assert maria_query.json()["kind"] == "rows"
        assert maria_query.json()["rows"] == [[1]]


def test_mssql_connection_lifecycle() -> None:
    owner = _person("mssql_owner@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        _as(client, owner)
        # Create MSSQL connection
        mssql_resp = client.post(
            "/api/workbook/connections",
            json={
                "name": "Enterprise SQL Server",
                "engine": "mssql",
                "password": "secret_mssql_password",
                "mssql": {
                    "host": "127.0.0.1",
                    "port": 1433,
                    "database": "enterprise_dw",
                    "username": "sa",
                    "readonly": False,
                    "timeoutSeconds": 30,
                },
            },
            headers=WEB_HEADERS,
        )
        assert mssql_resp.status_code == 201, mssql_resp.text
        mssql_conn = mssql_resp.json()["connection"]
        assert mssql_conn["engine"] == "mssql"
        assert mssql_conn["mssql"]["database"] == "enterprise_dw"

        # List connections
        list_resp = client.get("/api/workbook/connections", headers=WEB_HEADERS)
        assert list_resp.status_code == 200
        conns = list_resp.json()["connections"]
        names = [c["name"] for c in conns]
        assert "Enterprise SQL Server" in names

        # Test schema
        mssql_schema = client.get(
            f"/api/workbook/connections/{mssql_conn['id']}/schema", headers=WEB_HEADERS
        )
        assert mssql_schema.status_code == 200
        assert "tables" in mssql_schema.json()
        assert (
            mssql_schema.json()["database"] == "Enterprise SQL Server (enterprise_dw)"
        )

        # Test query
        mssql_query = client.post(
            f"/api/workbook/connections/{mssql_conn['id']}/query",
            json={
                "statement": "SELECT DB_NAME() AS [Database], SYSTEM_USER AS [User], @@VERSION AS [Version];"
            },
            headers=WEB_HEADERS,
        )
        assert mssql_query.status_code == 200
        assert mssql_query.json()["kind"] == "rows"
        assert mssql_query.json()["rows"][0][0] == "enterprise_dw"
        assert "SQL Server" in mssql_query.json()["rows"][0][2]

        # Test SELECT 1
        query_one = client.post(
            f"/api/workbook/connections/{mssql_conn['id']}/query",
            json={"statement": "SELECT 1;"},
            headers=WEB_HEADERS,
        )
        assert query_one.status_code == 200
        assert query_one.json()["kind"] == "rows"
        assert query_one.json()["rows"] == [[1]]


def test_connection_sharing_rbac_and_readonly_flow() -> None:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)

    alice_sess = f"tst_sess_alice_{uuid_utils.uuid7().hex}"
    bob_sess = f"tst_sess_bob_{uuid_utils.uuid7().hex}"
    charlie_sess = f"tst_sess_charlie_{uuid_utils.uuid7().hex}"

    people = [
        ("alice", "team-a", "owner", alice_sess),
        ("bob", "team-a", "member", bob_sess),
        ("charlie", "team-b", "owner", charlie_sess),
    ]

    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) VALUES (1, ?, ?)",
                (now, now),
            )
            for name, _, _, _ in people:
                cursor.execute(
                    "INSERT OR IGNORE INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
                    "VALUES (?, ?, ?, 'member', 'active', ?, ?)",
                    (name, f"{name}@example.com", name.title(), now, now),
                )
            for team in ("team-a", "team-b"):
                cursor.execute(
                    "INSERT OR IGNORE INTO teams (id, name, description, status, created_by, created_at) "
                    "VALUES (?, ?, '', 'active', 'alice', ?)",
                    (team, team, now),
                )
            for name, team, role, sess in people:
                cursor.execute(
                    "INSERT OR REPLACE INTO team_members (team_id, user_id, role, status, created_at) "
                    "VALUES (?, ?, ?, 'active', ?)",
                    (team, name, role, now),
                )
                cursor.execute(
                    "INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at) "
                    "VALUES (?, ?, 'full', ?, ?, 0, ?, ?, ?)",
                    (
                        str(uuid_utils.uuid7()),
                        hash_token(sess),
                        name,
                        team,
                        now,
                        now,
                        now + 86_400_000,
                    ),
                )
    finally:
        conn.close()

    with TestClient(app=create_app()) as client:
        # 1. Alice creates a postgres connection
        _as(client, alice_sess)
        create_res = client.post(
            "/api/workbook/connections",
            json={
                "name": "Team Analytics DB",
                "engine": "postgres",
                "postgres": {
                    "host": "10.20.30.40",
                    "port": 5432,
                    "database": "analytics",
                    "username": "analytics_user",
                    "readonly": False,
                    "timeoutSeconds": 1,
                },
                "password": "secret_password",
            },
            headers=WEB_HEADERS,
        )
        assert create_res.status_code == 201, create_res.text
        created = create_res.json()["connection"]
        connection_id = created["id"]
        assert created["isOwner"] is True
        assert created["visibility"] == "private"
        assert created["teamAccess"] == "none"

        # Non-admin member cannot connect directly to loopback
        _as(client, bob_sess)
        loopback_create = client.post(
            "/api/workbook/connections",
            json={
                "name": "Local Loopback",
                "engine": "postgres",
                "postgres": {
                    "host": "127.0.0.1",
                    "port": 5432,
                    "database": "analytics",
                    "username": "postgres",
                },
                "password": "secret",
            },
            headers=WEB_HEADERS,
        )
        assert loopback_create.status_code == 400

        # Bob (same team) does not see private connection
        _as(client, bob_sess)
        bob_list = client.get("/api/workbook/connections")
        assert bob_list.status_code == 200
        assert not any(c["id"] == connection_id for c in bob_list.json()["connections"])

        bob_get = client.get(f"/api/workbook/connections/{connection_id}")
        assert bob_get.status_code == 404

        # 3. Alice shares connection with team (defaulting to readonly/query)
        _as(client, alice_sess)
        share_res = client.put(
            f"/api/workbook/connections/{connection_id}/sharing",
            json={"visibility": "team"},  # team_access defaults to 'query'
            headers=WEB_HEADERS,
        )
        assert share_res.status_code == 200, share_res.text
        shared_view = share_res.json()["connection"]
        assert shared_view["visibility"] == "team"
        assert shared_view["teamAccess"] == "query"
        assert shared_view["isOwner"] is True

        # 4. Bob now sees the shared connection as non-owner with readonly/query access
        _as(client, bob_sess)
        bob_list2 = client.get("/api/workbook/connections")
        assert bob_list2.status_code == 200
        bob_matching = [
            c for c in bob_list2.json()["connections"] if c["id"] == connection_id
        ]
        assert len(bob_matching) == 1
        bob_conn = bob_matching[0]
        assert bob_conn["isOwner"] is False
        assert bob_conn["visibility"] == "team"
        assert bob_conn["teamAccess"] == "query"

        # 5. Bob can run read-only queries (e.g. SELECT 1)
        bob_query = client.post(
            f"/api/workbook/connections/{connection_id}/query",
            json={"statement": "SELECT 1;"},
            headers=WEB_HEADERS,
        )
        assert bob_query.status_code == 200, bob_query.text
        assert bob_query.json()["kind"] == "rows"

        # 6. Bob cannot run mutation queries because default is readonly
        # (including CTE, comment-prefixed, and multi-statement bypass attempts)
        for bad_sql in (
            "UPDATE users SET active = false;",
            "/* comment */ DELETE FROM users;",
            "WITH x AS (DELETE FROM users RETURNING *) SELECT * FROM x;",
            "SELECT 1; DROP TABLE users;",
        ):
            bob_mutation = client.post(
                f"/api/workbook/connections/{connection_id}/query",
                json={"statement": bad_sql},
                headers=WEB_HEADERS,
            )
            assert bob_mutation.status_code == 400, bad_sql
            assert "read-only" in bob_mutation.json()["error"]["message"].lower()

        # Bob cannot reuse the saved team connection password against another host in /test
        bob_exfil = client.post(
            "/api/workbook/connections/test",
            json={
                "engine": "postgres",
                "connectionId": connection_id,
                "postgres": {
                    "host": "10.20.30.41",
                    "port": 5432,
                    "database": "analytics",
                    "username": "analytics_user",
                },
            },
            headers=WEB_HEADERS,
        )
        assert bob_exfil.status_code == 403

        # 7. Bob cannot edit, delete, or re-share connection (RBAC protected)
        bob_edit = client.put(
            f"/api/workbook/connections/{connection_id}",
            json={
                "name": "Hacked DB",
                "postgres": {
                    "host": "10.20.30.40",
                    "port": 5432,
                    "database": "analytics",
                    "username": "hacker",
                    "readonly": False,
                },
            },
            headers=WEB_HEADERS,
        )
        assert bob_edit.status_code == 403

        bob_del = client.delete(
            f"/api/workbook/connections/{connection_id}",
            headers=WEB_HEADERS,
        )
        assert bob_del.status_code == 403

        bob_share = client.put(
            f"/api/workbook/connections/{connection_id}/sharing",
            json={"visibility": "private"},
            headers=WEB_HEADERS,
        )
        assert bob_share.status_code == 403

        # 8. Charlie (in team-b) cannot see or query the connection
        _as(client, charlie_sess)
        charlie_list = client.get("/api/workbook/connections")
        assert not any(
            c["id"] == connection_id for c in charlie_list.json()["connections"]
        )
        charlie_query = client.post(
            f"/api/workbook/connections/{connection_id}/query",
            json={"statement": "SELECT 1;"},
            headers=WEB_HEADERS,
        )
        assert charlie_query.status_code == 404

        # 9. Alice unshares connection back to private
        _as(client, alice_sess)
        unshare_res = client.put(
            f"/api/workbook/connections/{connection_id}/sharing",
            json={"visibility": "private"},
            headers=WEB_HEADERS,
        )
        assert unshare_res.status_code == 200
        assert unshare_res.json()["connection"]["visibility"] == "private"
        assert unshare_res.json()["connection"]["teamAccess"] == "none"

        # Bob no longer sees it
        _as(client, bob_sess)
        bob_list3 = client.get("/api/workbook/connections")
        assert not any(
            c["id"] == connection_id for c in bob_list3.json()["connections"]
        )
