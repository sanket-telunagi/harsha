from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from dataclasses import dataclass, field


@dataclass(eq=False, slots=True)
class _Subscriber:
    client_id: str
    queue: asyncio.Queue[None] = field(default_factory=lambda: asyncio.Queue(maxsize=1))
    pending: set[str] = field(default_factory=set)


class SyncEventHub:
    """Coalesced, process-local change notifications with no retained event history."""

    def __init__(self) -> None:
        self._topics: dict[tuple[str, str], set[_Subscriber]] = {}

    async def stream(
        self,
        user_id: str,
        team_id: str | None,
        client_id: str,
        heartbeat_seconds: float = 25,
    ) -> AsyncIterator[tuple[str, ...] | None]:
        subscriber = _Subscriber(client_id=client_id[:128])
        topics = {("user", user_id)}
        if team_id:
            topics.add(("team", team_id))
        for topic in topics:
            self._topics.setdefault(topic, set()).add(subscriber)

        try:
            while True:
                try:
                    await asyncio.wait_for(
                        subscriber.queue.get(), timeout=heartbeat_seconds
                    )
                except TimeoutError:
                    yield None
                    continue
                changes = tuple(sorted(subscriber.pending))
                subscriber.pending.clear()
                if changes:
                    yield changes
        finally:
            for topic in topics:
                members = self._topics.get(topic)
                if members is not None:
                    members.discard(subscriber)
                    if not members:
                        self._topics.pop(topic, None)

    def publish(
        self,
        user_id: str,
        team_id: str | None,
        client_id: str,
        resource: str,
    ) -> None:
        topics = {("user", user_id)}
        if team_id:
            topics.add(("team", team_id))
        for topic in topics:
            for subscriber in self._topics.get(topic, ()):
                if subscriber.client_id == client_id:
                    continue
                subscriber.pending.add(resource)
                if subscriber.queue.empty():
                    subscriber.queue.put_nowait(None)


def resource_for_mutation(path: str) -> str | None:
    parts = [part for part in path.split("/") if part]
    if len(parts) < 2 or parts[0] != "api":
        return None
    resource = parts[1]
    if resource == "plugins":
        if len(parts) > 3 and parts[3] == "api":
            return None
        return "plugins"
    if resource == "ide":
        if len(parts) > 4 and parts[4] == "preview":
            return None
        return "ide"
    if resource == "api-client":
        if len(parts) < 3:
            return resource
        section = parts[2]
        if section == "execute":
            return "api-client:history"
        return f"api-client:{section}"
    if resource == "loadtest":
        return f"loadtest:{parts[2]}" if len(parts) > 2 else resource
    if resource == "workbook":
        if len(parts) > 2 and parts[2] == "connections":
            if parts[-1] in {"query", "cancel", "schema"}:
                return None
            return "workbook:connections"
        return f"workbook:{parts[2]}" if len(parts) > 2 else resource
    return {
        "targets": "tunnels",
        "tunnel-targets": "tunnels",
        "tunnel-access-requests": "tunnels",
        "connections": "workbook",
    }.get(resource, resource)
