import asyncio

from server.sync_events import SyncEventHub, resource_for_mutation


def test_resource_for_mutation_uses_feature_scopes() -> None:
    assert resource_for_mutation("/api/tables/tbl_1") == "tables"
    assert resource_for_mutation("/api/tunnel-targets") == "tunnels"
    assert resource_for_mutation("/api/workbook/connections") == "workbook:connections"
    assert resource_for_mutation("/api/api-client/execute") == "api-client:history"
    assert resource_for_mutation("/api/loadtest/projects") == "loadtest:projects"
    assert resource_for_mutation("/api/datasets") == "datasets"
    assert resource_for_mutation("/assets/app.js") is None


def test_sync_events_are_coalesced_scoped_and_skip_the_origin_client() -> None:
    async def scenario() -> None:
        hub = SyncEventHub()
        own_tab = hub.stream("user-1", "team-1", "tab-1")
        other_tab = hub.stream("user-1", "team-1", "tab-2")
        other_user = hub.stream("user-2", "team-2", "tab-3")
        teammate = hub.stream("user-2", "team-1", "tab-4")

        own_wait = asyncio.create_task(anext(own_tab))
        other_wait = asyncio.create_task(anext(other_tab))
        user_wait = asyncio.create_task(anext(other_user))
        team_wait = asyncio.create_task(anext(teammate))
        await asyncio.sleep(0)

        hub.publish("user-1", "team-1", "tab-1", "tables")
        hub.publish("user-1", "team-1", "tab-1", "tables")
        hub.publish("user-1", "team-1", "tab-1", "notebooks")

        assert await asyncio.wait_for(other_wait, timeout=1) == ("notebooks", "tables")
        assert await asyncio.wait_for(team_wait, timeout=1) == ("notebooks", "tables")
        assert not own_wait.done()
        assert not user_wait.done()
        for task in (own_wait, user_wait):
            task.cancel()
        await asyncio.gather(own_wait, user_wait, return_exceptions=True)
        await own_tab.aclose()
        await other_tab.aclose()
        await other_user.aclose()
        await teammate.aclose()

    asyncio.run(scenario())
