# {{PLUGIN_NAME}} (`{{PLUGIN_ID}}`)

Full interactive **Marimo** notebook packaged as an out-of-tree private Harsha plugin.

## Features
- Lives in its **own private Git repository**, completely outside `tester_rs`.
- Full reactive Marimo runtime (`mo.ui.*`, tables, charts, SQL cells, WebSocket kernel) mounted under `/tools/p/{{PLUGIN_ID}}`.
- Automatically inherits Python modules/wheels from JMeter-style `lib/internal/` and `lib/external/` directories.
- Persistent runtime storage in `HARSHA_PLUGIN_DATA_DIR`.

## Independent `uv` Environment (Optional)

To bundle heavy proprietary wheels inside this plugin's own `.venv`:
1. Add dependencies to `pyproject.toml` (including `marimo`).
2. Set `"backend": { "runtime": "uv" }` in `harsha-plugin.json`.

## Setup

```powershell
git init
git add .
git commit -m "Initial Marimo plugin"
uv run harsha plugins link .
```
