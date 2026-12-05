"""In-memory agent store for the Cursor bridge.

The bridge's default store writes each run (prompts, tool results, replies) to plaintext
SQLite under ~/.cursor/projects. Tester already keeps the transcript encrypted per user and
replays history every turn, so agent state only has to live for the length of one turn.
The bridge calls these handlers from a threaded loopback server, hence the lock.
"""

from __future__ import annotations

import threading
from collections.abc import Mapping
from typing import Any

STORE_CONFIG = {"type": "custom"}


class _Rows:
    def __init__(self, store: MemoryAgentStore, row_key: str, id_key: str) -> None:
        self._store = store
        self._row_key = row_key
        self._id_key = id_key
        self.rows: dict[str, dict[str, Any]] = {}

    def get(self, payload: Mapping[str, Any]) -> dict[str, Any] | None:
        with self._store.lock:
            return self.rows.get(str(payload.get(self._id_key, "")))

    def create(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        row = dict(payload.get(self._row_key) or {})
        with self._store.lock:
            self.rows[str(row.get(self._id_key, ""))] = row
        return row

    update = create

    def delete(self, payload: Mapping[str, Any]) -> None:
        with self._store.lock:
            self.rows.pop(str(payload.get(self._id_key, "")), None)

    def list(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        agent_id = payload.get("agentId")
        with self._store.lock:
            items = [
                row
                for row in self.rows.values()
                if agent_id is None or row.get("agentId", agent_id) == agent_id
            ]
        return {"items": items}


class _RunEvents:
    def __init__(self, store: MemoryAgentStore) -> None:
        self._store = store
        self.events: dict[str, list[dict[str, Any]]] = {}

    def append(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        with self._store.lock:
            self.events.setdefault(str(payload.get("runId", "")), []).append(
                dict(payload)
            )
        return {}

    def list(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        with self._store.lock:
            return {"items": list(self.events.get(str(payload.get("runId", "")), []))}

    def delete(self, payload: Mapping[str, Any]) -> None:
        with self._store.lock:
            self.events.pop(str(payload.get("runId", "")), None)


class _Checkpoints:
    def __init__(self, store: MemoryAgentStore) -> None:
        self._store = store
        self.blobs: dict[tuple[str, str], str] = {}

    @staticmethod
    def _key(payload: Mapping[str, Any]) -> tuple[str, str]:
        return str(payload.get("agentId", "")), str(payload.get("blobId", ""))

    def get(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        with self._store.lock:
            data = self.blobs.get(self._key(payload))
        return {"found": True, "data": data} if data is not None else {"found": False}

    def create(self, payload: Mapping[str, Any]) -> None:
        with self._store.lock:
            self.blobs[self._key(payload)] = str(payload.get("data", ""))

    update = create

    def delete(self, payload: Mapping[str, Any]) -> None:
        with self._store.lock:
            self.blobs.pop(self._key(payload), None)

    def list(self, payload: Mapping[str, Any]) -> dict[str, Any]:
        agent_id = str(payload.get("agentId", ""))
        with self._store.lock:
            return {
                "items": [blob for (agent, blob) in self.blobs if agent == agent_id]
            }


class MemoryAgentStore:
    """A `cursor_sdk.LocalAgentStoreHandler` that never touches disk."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.agents = _Rows(self, "agent", "agentId")
        self.runs = _Rows(self, "run", "runId")
        self.run_events = _RunEvents(self)
        self.checkpoints = _Checkpoints(self)

    def forget(self, agent_id: str) -> None:
        with self.lock:
            self.agents.rows.pop(agent_id, None)
            run_ids = [
                rid
                for rid, run in self.runs.rows.items()
                if run.get("agentId") == agent_id
            ]
            for rid in run_ids:
                self.runs.rows.pop(rid, None)
                self.run_events.events.pop(rid, None)
            for key in [k for k in self.checkpoints.blobs if k[0] == agent_id]:
                del self.checkpoints.blobs[key]
