"""Built-in interactive documentation for the Tester Notebook SDK."""

from __future__ import annotations


class _MarkdownDoc(str):
    """String subclass that renders as rich Markdown in Marimo and Jupyter cells."""

    def _repr_markdown_(self) -> str:
        return str(self)


_TOPICS: dict[str, str] = {
    "overview": """# Harsha `tester` SDK Reference

Zero-secret, RBAC-enforced Python SDK bundled inside every Harsha Marimo notebook.

| Namespace | Purpose |
| --- | --- |
| `tester.whoami()` | Current authenticated user, active team, and scopes |
| `tester.connections` | Query shared/private Postgres, MySQL, MariaDB, Oracle, MSSQL, Couchbase |
| `tester.workbooks` | Query private & team SQLite workbooks |
| `tester.tables` | Notion-style Tables DB with schema evolution, DataFrames, & per-user RBAC |
| `tester.sequences` | Atomic ID / ticket / order sequence generators |
| `tester.datasets` | Store & load generated datasets |
| `tester.api_client` | Send HTTP requests using saved collections & environments |
| `tester.api_studio` | Query OpenAPI workspaces & operations |
| `tester.custom_tools` | Execute Gallery Custom Tools & read/write tool KV storage |
| `tester.notebooks` | List, share, and headlessly run other Marimo notebooks |
| `tester.packages` | Securely check & install shared Python packages (zero duplication) |
| `tester.tunnels` | List & probe SSH tunnel targets |
| `tester.downloads` | High-speed resumable remote file & folder downloads (SFTP multi-range + `tar+zstd`) |
| `tester.loadtest` | Inspect load-test runners, runs, and metrics |
| `tester.mail` | Send team emails via Harsha's mail server |
| `tester.tools` | Invoke any platform MCP tool directly (`tester.tools.list()`) |
| `tester.interop` | One-line cross-tool pipelines (`query_to_table`, `api_to_table`, etc.) |

Call `tester.help("<topic>")` for detailed examples (e.g. `tester.help("tables")`, `tester.help("packages")`, `tester.help("interop")`).
""",
    "tables": """# `tester.tables` — Notion-Style Tables DB & RBAC

```python
import tester

# Create or open a table
tbl = tester.tables.get_or_create("Release Checklist", visibility="private")

# Capture dicts, Polars/Pandas DataFrames, or QueryResults with auto-schema evolution
tbl.capture([
    {"service": "auth-api", "status": "ready", "owner": "alice@example.com"},
    {"service": "billing", "status": "pending", "owner": "bob@example.com"},
], upsert_by="service")

# Read as DataFrame (Polars -> Pandas -> list[dict])
df = tbl.to_df()

# Full RBAC: per-user direct sharing & team visibility
tbl.grant_share("bob@example.com", permission="write")   # 'read' | 'write' | 'admin'
tbl.set_sharing(visibility="team", team_access="read")   # 'private' | 'team' | 'public'
shares = tbl.list_shares()
tbl.revoke_share(shares[0].user_id)

# Export as CSV, JSON, NDJSON, SQL, or Markdown
csv_export = tbl.export("csv")
```
""",
    "packages": """# `tester.packages` — Secure, Deduplicated Package Installation

Packages are installed once into Harsha's shared `<data_dir>/lib/managed/site-packages`
using `uv` hardlinks and `--only-binary :all:` by default (never mutating the server `.venv`).

```python
import tester

# Check availability without installing
tester.packages.check("polars>=1.0", "plotly")

# Ensure packages are installed (skips already-satisfied host/managed packages)
tester.packages.ensure("polars", "plotly")

# Inspect active governance policy (admin_only | allowlist | open | disabled)
tester.packages.policy()
```
""",
    "interop": """# `tester.interop` — Cross-Tool Interoperability Pipelines

```python
import tester

# 1. SQL Connection -> Notion Table (with upsert)
tester.interop.query_to_table("prod-pg", "SELECT id, email FROM users LIMIT 100", "Users Snapshot", upsert_by="id")

# 2. QueryResult fluent helper
res = tester.connections.get("prod-pg").query("SELECT * FROM orders LIMIT 50")
res.to_table("Orders", upsert_by="order_id")

# 3. Sequence + Notion Table (atomic ID allocation)
tester.interop.allocate_and_capture("INC", "Incidents", [{"title": "Latency spike", "sev": "P2"}], id_column="ticket_id")

# 4. Notion Table -> Dataset snapshot
tester.interop.table_to_dataset("Orders", "Orders Q4 Dataset")

# 5. API Client -> Notion Table
tester.interop.api_to_table(url="https://api.example.com/items", records_path="data.items", table="API Items")

# 6. Headless Marimo Notebook -> Notion Table
tester.interop.notebook_to_table(notebook_id="...", table="Pipeline Output", params={"limit": 50})
```
""",
    "connections": """# `tester.connections` & `tester.workbooks`

```python
import tester

for c in tester.connections.list():
    print(c.name, c.engine, c.readonly)

db = tester.connections.get("Analytics DB")
schema = db.schema()
df = db.sql("SELECT * FROM events LIMIT 100")

# Private & team SQLite workbooks
wb_res = tester.workbooks.query("scratchpad", "SELECT 1 AS ok")
team_res = tester.workbooks.query_team("SELECT COUNT(*) AS n FROM sqlite_master")
```
""",
    "infra": """# `tester.ssh`, `tester.downloads`, `tester.kafka`, & `tester.k8s` (All SSH-Tunnel Routable)

Pass `tunnel_id="tunnel:<id>"` (SSH server origin — dynamic forwarding) or
`tunnel_target_id="target:<id>"` (pinned tunnel target) to route through the
exact same SSH tunnels used by Database Connections:

```python
import tester

# Discover SSH server origins & pinned targets
targets = tester.connections.list_route_targets()
tunnels = tester.tunnels.list_tunnels()

# 1. Audited SSH command execution & bounded file read
out = tester.ssh.exec(host="10.0.1.5", username="ubuntu", command="uptime", tunnel_id="tunnel:abc")
tail = tester.ssh.read_file(host="10.0.1.5", username="ubuntu", path="/var/log/app.log", tail=True, tunnel_id="tunnel:abc")

# 2. High-speed resumable file & folder downloads (multi-range SFTP + tar|zstd, zero SQLite overhead)
listing = tester.downloads.browse(host="10.0.1.5", username="ubuntu", path="/data", tunnel_id="tunnel:abc")
job = tester.downloads.start(host="10.0.1.5", username="ubuntu", remote_path="/data/dump.parquet", tunnel_id="tunnel:abc", max_connections=4)
jobs = tester.downloads.list()
tester.downloads.pause(job["id"])
tester.downloads.resume(job["id"])

# 3. Kafka (zero-dependency async wire protocol, direct or SSH-tunneled)
topics = tester.kafka.list_topics("kafka.internal:9092", tunnel_id="tunnel:abc")
msgs = tester.kafka.consume("kafka.internal:9092", "orders", limit=20, tunnel_id="tunnel:abc")
tester.kafka.produce("kafka.internal:9092", "orders", '{"id": 1}', key="ord-1", tunnel_id="tunnel:abc")

# 4. Kubernetes ConfigMaps & rollout monitoring (direct or SSH-tunneled)
info = tester.k8s.connect(url="https://k8s.internal:6443", token="...", tunnel_id="tunnel:abc")
cms = tester.k8s.list_configmaps(url="https://k8s.internal:6443", token="...", namespace="default", tunnel_id="tunnel:abc")
```
""",
}


def docs(topic: str | None = None) -> _MarkdownDoc:
    """Return Markdown documentation for the Tester SDK (renders natively in Marimo)."""
    key = (topic or "overview").strip().lower()
    if key in _TOPICS:
        return _MarkdownDoc(_TOPICS[key])
    available = ", ".join(sorted(_TOPICS))
    return _MarkdownDoc(
        f"Unknown topic `{topic}`. Available topics: {available}.\n\n"
        + _TOPICS["overview"]
    )


def help(topic: str | None = None) -> _MarkdownDoc:  # noqa: A001
    """Alias for `tester.docs(topic)`."""
    return docs(topic)
