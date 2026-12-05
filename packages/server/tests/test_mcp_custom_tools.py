from litestar.testing import TestClient
from seed import ALL_SCOPES, Mcp, member, person, team, token

from server.app import create_app


def test_mcp_custom_tools_lifecycle() -> None:
    ada = person("ada-custom-tools@mcp.test")
    ada_team = team("Ada Custom Tools Team", ada.user_id)
    member(ada_team, ada.user_id, "owner")

    with TestClient(app=create_app()) as client:
        mcp = Mcp(client, token(ada, ALL_SCOPES, team_id=ada_team))

        # 1. Create tool with layout, script, and variables
        code = (
            "def convert(ctx):\n"
            "    tz_from = ctx.inputs.get('tz_from')\n"
            "    tz_to = ctx.inputs.get('tz_to')\n"
            "    print(f'Converting {tz_from} -> {tz_to}')\n"
            "    return {'converted': True, 'from': tz_from, 'to': tz_to}\n"
        )
        created = mcp.ok(
            "create_custom_tool",
            {
                "name": "Timezone Converter",
                "description": "Multi-zone time converter with world map",
                "icon": "clock",
                "visibility": "team",
                "layout": {
                    "id": "root_container",
                    "containerType": "stack",
                    "props": {"direction": "vertical", "gap": 16},
                    "children": [
                        {
                            "type": "widget",
                            "id": "time_widget_1",
                            "widgetId": "time-converter",
                            "config": {"density": "expanded"},
                        }
                    ],
                },
                "backendScript": {
                    "runtime": "python",
                    "code": code,
                    "timeoutSeconds": 10,
                },
                "variables": {
                    "defaultZone": {
                        "type": "string",
                        "defaultValue": "UTC",
                        "description": "Default timezone",
                        "required": False,
                    }
                },
                "variableValues": {"defaultZone": "America/New_York"},
            },
        )
        tool = created["tool"]
        tool_id = tool["id"]
        assert tool["name"] == "Timezone Converter"
        assert tool["description"] == "Multi-zone time converter with world map"
        assert tool["icon"] == "clock"
        assert tool["visibility"] == "team"
        assert tool["layout"]["containerType"] == "stack"
        assert len(tool["layout"]["children"]) == 1
        assert tool["layout"]["children"][0]["widgetId"] == "time-converter"
        assert "convert" in tool["actions"]
        assert tool["variableValues"]["defaultZone"] == "America/New_York"

        # 2. List tools
        listed = mcp.ok("list_custom_tools", {"search": "Timezone"})
        assert any(t["id"] == tool_id for t in listed["tools"])

        # 3. Get tool detail
        detail = mcp.ok("get_custom_tool", {"toolId": tool_id})
        assert detail["tool"]["id"] == tool_id
        assert detail["tool"]["name"] == "Timezone Converter"
        assert detail["tool"]["backendScript"]["code"] == code

        # 4. Update tool
        updated = mcp.ok(
            "update_custom_tool",
            {
                "toolId": tool_id,
                "name": "Global Time Converter",
                "description": "Updated interactive timezone converter",
                "variableValues": {"defaultZone": "Europe/London"},
            },
        )
        assert updated["tool"]["name"] == "Global Time Converter"
        assert (
            updated["tool"]["description"] == "Updated interactive timezone converter"
        )
        assert updated["tool"]["variableValues"]["defaultZone"] == "Europe/London"

        # 5. Run tool action
        run_res = mcp.ok(
            "run_custom_tool",
            {
                "toolId": tool_id,
                "action": "convert",
                "parameters": {"tz_from": "UTC", "tz_to": "Asia/Kolkata"},
            },
        )
        assert run_res["error"] is None, (
            f"Execution failed: {run_res['error']} - logs: {run_res.get('logs')}"
        )
        assert run_res["success"] is True
        assert run_res["result"] == {
            "converted": True,
            "from": "UTC",
            "to": "Asia/Kolkata",
        }
        assert any(
            "Converting UTC -> Asia/Kolkata" in log for log in run_res.get("logs", [])
        )

        # 6. Run unknown action fails cleanly
        unknown_res = mcp.fails(
            "run_custom_tool",
            {"toolId": tool_id, "action": "nonexistent_action"},
        )
        assert unknown_res["code"] == "custom_tools.unknown_action"

        # 7. List tools with visibility filter
        team_tools = mcp.ok("list_custom_tools", {"visibility": "team"})
        assert any(t["id"] == tool_id for t in team_tools["tools"])

        private_tools = mcp.ok("list_custom_tools", {"visibility": "private"})
        assert not any(t["id"] == tool_id for t in private_tools["tools"])

        # 8. Delete tool
        deleted = mcp.ok("delete_custom_tool", {"toolId": tool_id})
        assert deleted["deleted"] is True

        # Verify tool is gone
        fails = mcp.fails("get_custom_tool", {"toolId": tool_id})
        assert fails["code"] == "custom_tools.not_found"


def test_mcp_custom_tools_scope_and_permissions() -> None:
    ada = person("ada-scope@mcp.test")
    ada_team = team("Ada Scope Team", ada.user_id)
    member(ada_team, ada.user_id, "owner")

    bob = person("bob-stranger@mcp.test")
    bob_team = team("Bob Team", bob.user_id)
    member(bob_team, bob.user_id, "owner")

    with TestClient(app=create_app()) as client:
        # User without tools.execute scope cannot call create_custom_tool
        no_scope_mcp = Mcp(client, token(ada, "auth.me mcp.discover", team_id=ada_team))
        denied = no_scope_mcp.fails("create_custom_tool", {"name": "Test Tool"})
        assert denied["code"] == "auth.forbidden"
        assert "tools.execute" in denied["message"]

        # User with tools.execute creates private tool
        ada_mcp = Mcp(client, token(ada, ALL_SCOPES, team_id=ada_team))
        created = ada_mcp.ok(
            "create_custom_tool",
            {"name": "Ada Private Tool", "visibility": "private"},
        )
        tool_id = created["tool"]["id"]

        # Bob cannot read Ada's private tool
        bob_mcp = Mcp(client, token(bob, ALL_SCOPES, team_id=bob_team))
        bob_fails = bob_mcp.fails("get_custom_tool", {"toolId": tool_id})
        assert bob_fails["code"] == "custom_tools.not_found"

        # Bob cannot delete Ada's tool
        bob_del_fails = bob_mcp.fails("delete_custom_tool", {"toolId": tool_id})
        assert bob_del_fails["code"] in ("custom_tools.not_found", "auth.forbidden")

        # Cleanup
        ada_mcp.ok("delete_custom_tool", {"toolId": tool_id})
