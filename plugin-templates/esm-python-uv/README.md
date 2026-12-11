# {{PLUGIN_NAME}} (`{{PLUGIN_ID}}`)

Standalone private Harsha plugin with full custom React UI (ESM) and an isolated Python backend worker.

## Repository Independence

This project lives in its **own Git repository** completely outside `tester_rs`.

```powershell
git init
git add .
git commit -m "Initial commit"
```

## Development

1. Link this repo into Harsha (without copying files):
   ```powershell
   uv run harsha plugins link .
   ```
2. If you want `uv`-managed third-party wheels (e.g., `polars`, `kubernetes`, `confluent-kafka`, internal company SDKs):
   - Add dependencies to `pyproject.toml`
   - Change `"runtime": "uv"` and `"command": ["uv", "run", "--project", ".", "python", "-m", "backend.main"]` in `harsha-plugin.json`
3. Build or watch the React ESM UI bundle:
   ```powershell
   cd web
   bun install
   bun run build     # or: bun run dev:watch
   ```
4. Reload plugins in Harsha Tools -> Private Plugins (or restart `harsha`).
