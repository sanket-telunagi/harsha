# {{PLUGIN_NAME}} (`{{PLUGIN_ID}}`)

Framework-agnostic private Harsha plugin using an opaque-origin sandboxed `<iframe>` UI (`sandbox="allow-scripts"`) and an isolated Python backend worker.

Use this template when your custom UI uses Vue, Svelte, vanilla JS, or custom CSS/JS that you want strictly isolated from Harsha's DOM.

## Setup

```powershell
git init
git add .
git commit -m "Initial private iframe plugin"
uv run harsha plugins link .
```
