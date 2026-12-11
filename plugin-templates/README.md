# Harsha Out-of-Tree Plugin Starter Templates

Build private, company-specific tools with **full custom UI** and **heavy Python/UV backend logic** in their own independent Git repositories—completely separate from `tester_rs`.

## JMeter-Style Library & Plugin Directory Layout

Under `<HARSHA_DATA_DIR>` (or `--dir <path>`):

| Directory | Env Override | JMeter Analog | Purpose |
| --- | --- | --- | --- |
| `lib/internal/` | `HARSHA_INTERNAL_LIB_DIR` | `lib/` | Platform-managed shared Python modules & wheels |
| `lib/ext/` | `HARSHA_PLUGINS_DIR` | `lib/ext/` | Installed out-of-tree plugins (`<id>/harsha-plugin.json`) |
| `lib/external/` | `HARSHA_EXTERNAL_LIB_DIR` | `user.classpath` | Company-proprietary shared SDKs, modules, `.whl`/`.zip` |
| `plugin_data/<id>/` | `HARSHA_PLUGIN_DATA_DIR` | workspace data | Mutable runtime storage per plugin (never in plugin Git) |

Extra directories can also be configured in `tester.toml`:

```toml
[plugins]
search_paths = ["D:/company-harsha-plugins"]
external_lib_paths = ["D:/company-shared-python-sdk"]
disabled = []

[[plugins.links]]
id = "acme-ops"
path = "D:/src/acme-ops"
enabled = true
```

## Available Starter Templates

1. **`esm-python-uv`** *(Recommended)*
   - Full React 19 + TypeScript custom UI compiled as an ESM bundle (`web/dist/index.js`) sharing Harsha's React singleton and `@harsha/plugin-sdk`.
   - Heavy backend worker (`backend/main.py`) with independent `pyproject.toml` (`uv` or `python` runtime), inheriting `lib/internal` and `lib/external`.
2. **`iframe-isolated`**
   - Framework-agnostic custom UI (`web/dist/index.html` + `app.js` + `styles.css`) running inside a strict opaque-origin sandboxed `<iframe>` (`sandbox="allow-scripts"`) communicating over `window.harsha.fetch(...)`.
3. **`marimo-notebook`**
   - Full interactive Marimo notebook (`app.py`) with reactive `mo.ui.*` controls, charts/tables, WebSocket kernel, and JMeter-style `lib/internal/` & `lib/external/` library inheritance (supports both built-in `marimo` and isolated `uv` projects).

## Quick Start

```powershell
# 1. Scaffold a new standalone private plugin repo outside tester_rs
uv run harsha plugins init my-internal-tool --template esm-python-uv --out ../my-internal-tool --link

# 2. Initialize its own independent Git repository
cd ../my-internal-tool
git init
git add .
git commit -m "Initial private tool"

# 3. Inspect JMeter-style library directories & discovered plugins
uv run harsha plugins dirs
uv run harsha plugins list
```
