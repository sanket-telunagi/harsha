from __future__ import annotations

import json
import os
import sys
import time
from typing import Any

from harsha_plugin_sdk import HarshaPluginApp, PluginRequest

app = HarshaPluginApp(name="{{PLUGIN_ID}}", version="0.1.0")
STATE_FILE = app.data_dir / "state.json"


def _load_items() -> list[dict[str, Any]]:
    if not STATE_FILE.is_file():
        return []
    try:
        data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, json.JSONDecodeError):
        return []


def _save_items(items: list[dict[str, Any]]) -> None:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(items, indent=2), encoding="utf-8")


@app.get("/summary")
async def get_summary(req: PluginRequest) -> dict[str, Any]:
    actor = req.actor
    return {
        "pluginId": app.plugin_id,
        "user": {
            "userId": actor.user_id if actor else None,
            "email": actor.email if actor else None,
            "teamId": actor.team_id if actor else None,
            "platformRole": actor.platform_role if actor else None,
        },
        "runtime": {
            "python": sys.version.split()[0],
            "dataDir": str(app.data_dir),
            "internalLibDir": os.environ.get("HARSHA_INTERNAL_LIB_DIR"),
            "externalLibDir": os.environ.get("HARSHA_EXTERNAL_LIB_DIR"),
            "pythonPathCount": len(sys.path),
        },
        "items": _load_items(),
    }


@app.post("/items")
async def create_item(req: PluginRequest) -> dict[str, Any]:
    payload = req.json()
    title = str(payload.get("title") or "").strip()
    if not title:
        return {"ok": False, "error": "Title is required."}
    items = _load_items()
    entry = {
        "id": f"item-{int(time.time() * 1000)}",
        "title": title,
        "notes": str(payload.get("notes") or ""),
        "createdBy": req.actor.email if req.actor else "unknown",
        "createdAt": int(time.time() * 1000),
    }
    items.insert(0, entry)
    _save_items(items[:100])
    return {"ok": True, "item": entry, "items": items[:100]}


if __name__ == "__main__":
    app.run()
