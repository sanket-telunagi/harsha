# harsha

A local-first, multi-user developer workbench. Features run as trusted plugins,
and the identity model is shared by people in the browser and MCP clients.

## Layout

| Path | Contents |
| --- | --- |
| `packages/server` | Python server: Litestar on Granian, msgspec, SQLite. Provides the `tester` command. |
| `web/ui` | The design system: Tailwind tokens in `theme.css` and React Aria components |
| `web/app` | The Vite application: routes and screens composed from `ui` |
| `assets/design-system` | Reference boards and screen mockups |
| `docs` | Architecture, plan, design system, and build documents |

## Requirements

- [uv](https://docs.astral.sh/uv/), which installs Python 3.13 if needed
- [Bun](https://bun.sh/) 1.3 or later. Node is not required.

## Run

```powershell
uv run dev
```

`uv run dev` starts the API at `http://127.0.0.1:8787` and the app at
`http://127.0.0.1:5173`, watches both codebases, and stops both processes when
you press Ctrl+C. On the first run, uv syncs Python and the command installs
the locked Bun dependencies automatically.

To reset the database, keys, and local data and start fresh with a new setup token:

```powershell
uv run dev --reset
```

Control authenticator app OTP / MFA enforcement (`all`, `admin`, or `off`):

```powershell
uv run dev --totp admin    # OTP required only for platform administrators
uv run dev --totp off      # OTP disabled for all accounts
uv run dev --totp all      # OTP required for everyone (default)
uv run dev --reset --totp admin  # Reset and enforce OTP only for admins
```

Open `http://127.0.0.1:5173/design` for every component state and a link to
every screen.

## Data directory and environment

By default, Tester stores SQLite, logs, and optional `tester.toml` under the
OS app-data folder (on Windows, typically `%LOCALAPPDATA%\Tester`).

### Customizing Data Directory and Host via CLI

You can pass the `--dir` and `--host` flags directly to any CLI command:

```powershell
# Specify a custom data directory (like PocketBase's --dir):
uv run dev --dir D:\tester-data

# Expose across your local network / VM (bind to 0.0.0.0):
uv run dev --host 0.0.0.0

# Combine both:
uv run dev --dir D:\tester-data --host 0.0.0.0
```

Alternatively, override the location via environment variable:

```powershell
$env:TESTER_DATA_DIR = "D:\tester-data"
uv run dev
```

Use the same `--dir` or variable for CLI management commands (`tester setup --dir D:\tester-data`, `tester doctor --dir D:\tester-data`, etc.). Create the folder first; the server creates the database on first use. To move an existing install, copy the entire old data directory (including `tester.sqlite3`, `logs/`, and `tester.toml` if present).

| Flag / Variable | Purpose |
| --- | --- |
| `--dir <path>` / `TESTER_DATA_DIR` | Root for `tester.sqlite3`, `tester.toml`, and `logs/` |
| `--host <ip>` | Network interface to bind to (default: `127.0.0.1`, use `0.0.0.0` for LAN access) |
| `TESTER_DATA_KEY_FILE` | Path to a 32-byte file used instead of the OS keyring for encrypting TOTP secrets and recovery-code hashes (headless or CI). Passwords and sessions still work without it until you need those secrets. |
| `TESTER_TOTP_MODE` | Set TOTP enforcement (`all`, `admin`, or `off`). Overrides `tester.toml`. |
| `TESTER_NOTEBOOKS_DIR` / `HARSHA_NOTEBOOKS_DIR` | Root directory for stored Marimo `.py` notebooks (default: `<data>/notebooks`). |

Server bind address, origin, mail, Argon2, and `totp_mode` (`"all"`, `"admin"`, or `"off"`) settings can also live persistently in `<data>/tester.toml`. Note that changing `tester.toml` requires restarting the server process (`Restart-ScheduledTask -TaskName "TesterServer"` on Windows) to take effect. See [login.md §4.6](docs/building/login.md) and [production-deployment.md](docs/wiki/production-deployment.md) for full deployment details.

## Check

```powershell
uv run pytest
uv run ruff check
uv run ruff format --check
uv run pyright
bun run typecheck
bun run check                   # Biome; `bun run format` applies fixes
bun run build
```

## Documents

- [Architecture](docs/ARCHITECTURE.md): technology choices and the reasons for them
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md): phases and exit criteria
- [Design system](docs/design-system.md): tokens, components, and the review of the boards and mockups
- [Tables & Generated Datasets proposal](docs/features/table_workspace.md): Notion-style tables, script/test output datasets, access-control considerations, and grid-library research
- [Step 1: project setup, design system, and login](docs/building/login.md)
- [Authentication and access flows](docs/building/auth-flows.md)
- [MCP access](docs/building/mcp.md)
- [Onboarding and team access requests](docs/building/onboarding.md)
- [Marimo Reactive Notebooks Integration](docs/building/marimo-notebooks.md): notebook storage, MS-style sharing & RBAC, `tester.connections` SDK, and scheduled execution
- [Marimo Reactive Notebooks Research](docs/references/marimo_integration.md): architecture, feasibility, Anywidget bridging, and multi-hop tunnel connection integration
- [Universal Scheduler & Cron Engine](docs/references/scheduler_and_crons.md): engine evaluation, SQLite WAL lease queue, cross-subsystem adapters, and visual schedule management
