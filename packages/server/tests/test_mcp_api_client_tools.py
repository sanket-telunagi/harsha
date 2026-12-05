from litestar.testing import TestClient
from seed import ALL_SCOPES, Mcp, member, person, team, token

from server.app import create_app


def test_mcp_api_client_collections() -> None:
    ada = person("ada-col@mcp.test")
    ada_team = team("Ada Team Col", ada.user_id)
    member(ada_team, ada.user_id, "owner")

    with TestClient(app=create_app()) as client:
        mcp = Mcp(client, token(ada, ALL_SCOPES, team_id=ada_team))

        # 1. Create collection
        created = mcp.ok(
            "create_api_client_collection",
            {"name": "Orders API", "description": "Microservice collection"},
        )
        assert created["collection"]["summary"]["name"] == "Orders API"
        assert (
            created["collection"]["summary"]["description"] == "Microservice collection"
        )
        col_id = created["collection"]["summary"]["id"]

        # 2. List collections
        listed = mcp.ok("list_api_client_collections")
        assert any(c["id"] == col_id for c in listed["collections"])

        # 3. Get collection detail
        detail = mcp.ok("get_api_client_collection", {"collectionId": col_id})
        assert detail["collection"]["summary"]["id"] == col_id
        assert detail["collection"]["summary"]["name"] == "Orders API"

        # 4. Update collection
        updated = mcp.ok(
            "update_api_client_collection",
            {"collectionId": col_id, "name": "Orders API v2"},
        )
        assert updated["collection"]["summary"]["name"] == "Orders API v2"

        # 5. Share collection
        shared = mcp.ok(
            "share_api_client_collection",
            {"collectionId": col_id, "teamAccess": "read"},
        )
        assert shared["collection"]["team_access"] == "read"

        # 6. Delete collection
        deleted = mcp.ok("delete_api_client_collection", {"collectionId": col_id})
        assert deleted["ok"] is True

        # Ensure collection is gone
        fails = mcp.fails("get_api_client_collection", {"collectionId": col_id})
        assert fails["code"] == "api_client.not_found"


def test_mcp_api_client_requests() -> None:
    ada = person("ada-req@mcp.test")
    with TestClient(app=create_app()) as client:
        mcp = Mcp(client, token(ada, ALL_SCOPES))

        # Create parent collection
        created_col = mcp.ok(
            "create_api_client_collection",
            {"name": "Billing API"},
        )
        col_id = created_col["collection"]["summary"]["id"]

        # 1. Create request
        req = mcp.ok(
            "create_api_client_request",
            {
                "collectionId": col_id,
                "name": "Get Invoices",
                "method": "GET",
                "url": "https://api.example.com/invoices",
                "headers": [
                    {"name": "Accept", "value": "application/json", "enabled": True}
                ],
            },
        )
        req_id = req["request"]["summary"]["id"]
        assert req["request"]["summary"]["name"] == "Get Invoices"
        assert req["request"]["summary"]["method"] == "GET"
        assert req["request"]["summary"]["url"] == "https://api.example.com/invoices"

        # 2. Get request
        fetched = mcp.ok("get_api_client_request", {"requestId": req_id})
        assert fetched["request"]["summary"]["id"] == req_id
        assert fetched["request"]["summary"]["collection_id"] == col_id

        # 3. Update request
        updated = mcp.ok(
            "update_api_client_request",
            {
                "requestId": req_id,
                "name": "Get Paid Invoices",
                "method": "GET",
                "url": "https://api.example.com/invoices?status=paid",
            },
        )
        assert updated["request"]["summary"]["name"] == "Get Paid Invoices"
        assert (
            updated["request"]["summary"]["url"]
            == "https://api.example.com/invoices?status=paid"
        )

        # 4. Delete request
        deleted = mcp.ok("delete_api_client_request", {"requestId": req_id})
        assert deleted["ok"] is True

        # Request should now fail to fetch
        fails = mcp.fails("get_api_client_request", {"requestId": req_id})
        assert fails["code"] == "api_client.not_found"


def test_mcp_api_client_environments() -> None:
    ada = person("ada-env@mcp.test")
    ada_team = team("Ada Team Env", ada.user_id)
    member(ada_team, ada.user_id, "owner")

    with TestClient(app=create_app()) as client:
        mcp = Mcp(client, token(ada, ALL_SCOPES, team_id=ada_team))

        # 1. Create environment
        env = mcp.ok(
            "create_api_client_environment",
            {
                "name": "Staging",
                "variables": [
                    {
                        "key": "BASE_URL",
                        "value": "https://staging.example.com",
                        "enabled": True,
                    }
                ],
            },
        )
        env_id = env["environment"]["summary"]["id"]
        assert env["environment"]["summary"]["name"] == "Staging"
        assert len(env["environment"]["variables"]) == 1

        # 2. List environments
        envs = mcp.ok("list_api_client_environments")
        assert any(e["id"] == env_id for e in envs["environments"])

        # 3. Get environment
        fetched = mcp.ok("get_api_client_environment", {"environmentId": env_id})
        assert fetched["environment"]["summary"]["id"] == env_id

        # 4. Update environment
        updated = mcp.ok(
            "update_api_client_environment",
            {"environmentId": env_id, "name": "Staging EU"},
        )
        assert updated["environment"]["summary"]["name"] == "Staging EU"

        # 5. Set secrets
        secrets = mcp.ok(
            "set_api_client_environment_secrets",
            {
                "environmentId": env_id,
                "values": [{"key": "API_SECRET", "value": "super-secret"}],
            },
        )
        assert secrets["environment"]["summary"]["name"] == "Staging EU"

        # 6. Share environment
        shared = mcp.ok(
            "share_api_client_environment",
            {"environmentId": env_id, "teamAccess": "read"},
        )
        assert shared["environment"]["team_access"] == "read"

        # 7. Delete environment
        deleted = mcp.ok("delete_api_client_environment", {"environmentId": env_id})
        assert deleted["ok"] is True


def test_mcp_api_client_execution_and_history() -> None:
    ada = person("ada-exec@mcp.test")
    with TestClient(app=create_app()) as client:
        mcp = Mcp(client, token(ada, ALL_SCOPES))

        # 1. Execute request via send_api_client_request
        response = mcp.ok(
            "send_api_client_request",
            {
                "method": "GET",
                "url": "http://127.0.0.1:8000/api/health",
                "headers": [
                    {
                        "name": "X-Client-Timestamp",
                        "value": "{{$timestamp}}",
                        "enabled": True,
                    }
                ],
                "timeoutSeconds": 1.0,
            },
        )
        assert "response" in response
        assert "status" in response["response"]
        assert "duration_ms" in response["response"]

        # 2. List history
        history = mcp.ok("list_api_client_history", {"limit": 10})
        assert "history" in history
        assert len(history["history"]) >= 1
        latest = history["history"][0]
        assert latest["method"] == "GET"

        # 3. Get history entry detail
        hist_entry = mcp.ok(
            "get_api_client_history_entry",
            {"historyId": latest["id"]},
        )
        assert "detail" in hist_entry

        # 4. Clear history
        cleared = mcp.ok("clear_api_client_history")
        assert cleared["ok"] is True

        # Check history is cleared
        history_after = mcp.ok("list_api_client_history", {"limit": 10})
        assert len(history_after["history"]) == 0


def test_mcp_loadtest_projects() -> None:
    ada = person("ada-lt@mcp.test")
    with TestClient(app=create_app()) as client:
        mcp = Mcp(client, token(ada, ALL_SCOPES))

        # 1. Create project
        project = mcp.ok(
            "create_loadtest_project",
            {"name": "Checkout Load Test", "description": "E-commerce load tests"},
        )
        proj_id = project["project"]["id"]
        assert project["project"]["name"] == "Checkout Load Test"

        # 2. List projects
        projects = mcp.ok("list_loadtest_projects")
        assert any(p["id"] == proj_id for p in projects["projects"])

        # 3. Get project
        fetched = mcp.ok("get_loadtest_project", {"projectId": proj_id})
        assert fetched["project"]["id"] == proj_id

        # 4. Save file
        saved_file = mcp.ok(
            "save_loadtest_project_file",
            {
                "projectId": proj_id,
                "path": "scenarios/test.js",
                "content": "export default function() {}",
            },
        )
        assert saved_file["file"]["path"] == "scenarios/test.js"
        file_id = saved_file["file"]["id"]

        # 5. Get file
        fetched_file = mcp.ok(
            "get_loadtest_project_file",
            {"projectId": proj_id, "fileId": file_id},
        )
        assert fetched_file["file"]["path"] == "scenarios/test.js"
        assert "export default" in fetched_file["file"]["content"]

        # 6. Delete file
        del_file = mcp.ok(
            "delete_loadtest_project_file",
            {"projectId": proj_id, "fileId": file_id},
        )
        assert del_file["ok"] is True

        # 7. Update project
        updated = mcp.ok(
            "update_loadtest_project",
            {"projectId": proj_id, "name": "Checkout Load Test v2"},
        )
        assert updated["project"]["name"] == "Checkout Load Test v2"

        # 8. Delete project
        del_proj = mcp.ok("delete_loadtest_project", {"projectId": proj_id})
        assert del_proj["ok"] is True

        # Verify not found
        fails = mcp.fails("get_loadtest_project", {"projectId": proj_id})
        assert fails["code"] == "loadtest.not_found"
