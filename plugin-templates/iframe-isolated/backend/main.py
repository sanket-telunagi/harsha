from __future__ import annotations

import sys
import time
from typing import Any

from harsha_plugin_sdk import HarshaPluginApp, PluginRequest

app = HarshaPluginApp(name="{{PLUGIN_ID}}", version="0.1.0")


@app.get("/info")
async def get_info(req: PluginRequest) -> dict[str, Any]:
    return {
        "pluginId": app.plugin_id,
        "python": sys.version.split()[0],
        "user": req.actor.email if req.actor else None,
        "timestamp": int(time.time() * 1000),
        "dataDir": str(app.data_dir),
    }


@app.post("/echo")
async def post_echo(req: PluginRequest) -> dict[str, Any]:
    payload = req.json()
    return {
        "echo": payload,
        "handledBy": app.plugin_id,
        "actor": req.actor.user_id if req.actor else None,
    }


if __name__ == "__main__":
    app.run()
