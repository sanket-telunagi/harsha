from __future__ import annotations

from server.notebooks.schemas import NotebookTemplate


def render_notebook_template(
    template: NotebookTemplate,
    *,
    title: str,
    pinned_connection_ids: list[str] | None = None,
) -> str:
    safe_title = title.replace('"', '\\"')
    if template == "blank":
        return f'''import marimo

__generated_with = "0.26.0"
app = marimo.App(width="medium", app_title="{safe_title}")


@app.cell
def _():
    import marimo as mo
    return (mo,)


@app.cell
def _(mo):
    mo.md("# {safe_title}")
    return


if __name__ == "__main__":
    app.run()
'''

    if template == "tool_app":
        return f'''import marimo

__generated_with = "0.26.0"
app = marimo.App(width="full", app_title="{safe_title}")


@app.cell
def _():
    import marimo as mo
    import tester
    return mo, tester


@app.cell
def _(mo, tester):
    params = mo.query_params()
    me = tester.whoami()
    user_email = (me.get("user") or {{}}).get("email", "unknown")
    conns = tester.connections.list()
    conn_options = {{f"{{c.name}} ({{c.engine}})": c.id for c in conns}}

    form = (
        mo.md(
            """
            ### {safe_title}
            Configure inputs below and click **Run Tool** to execute.

            {{connection}}
            {{query}}
            {{limit}}
            """
        )
        .batch(
            connection=mo.ui.dropdown(
                options=conn_options or {{"(No connections available)": ""}},
                value=(
                    params.get("connection")
                    if params.get("connection") in conn_options
                    else next(iter(conn_options.keys()), "(No connections available)")
                ),
                label="Connection",
            ),
            query=mo.ui.text_area(
                value=params.get("query") or "SELECT 1 AS ok",
                label="SQL Query / Input",
                rows=3,
            ),
            limit=mo.ui.slider(10, 500, value=50, step=10, label="Row Limit"),
        )
        .form(submit_button_label="Run Tool")
    )
    mo.vstack([
        mo.hstack(
            [
                mo.stat(value=str(len(conns)), label="Connections"),
                mo.stat(value=user_email, label="Running As"),
            ],
            gap=1,
        ),
        form,
    ])
    return conn_options, conns, form, me, params, user_email


@app.cell
def _(form, mo, tester):
    if form.value is None:
        mo.callout("Adjust parameters above and click **Run Tool** to preview results.", kind="info")
    elif not form.value.get("connection"):
        mo.callout("No database connection selected. Add or share a connection under Databases -> Workbook.", kind="warn")
    else:
        _db = tester.connections.get(form.value["connection"])
        _res = _db.query(form.value["query"], max_rows=int(form.value.get("limit", 50)))
        _rows = _res.to_dicts()
        _table = mo.ui.table(_rows, selection="single", pagination=True)
        mo.tabs({{
            "Results": mo.vstack([
                mo.md(f"**{{len(_rows)}} rows** in **{{_res.duration_ms}} ms**"),
                _table,
            ]),
            "Platform Tools": mo.ui.table(
                [
                    {{"name": t["name"], "description": t.get("description", "")}}
                    for t in tester.tools.list()
                ],
                selection=None,
            ),
        }})
    return


if __name__ == "__main__":
    app.run()
'''

    if template == "analytics":
        return f'''import marimo

__generated_with = "0.26.0"
app = marimo.App(width="medium", app_title="{safe_title}")


@app.cell
def _():
    import marimo as mo
    import tester
    return mo, tester


@app.cell
def _(mo):
    row_limit = mo.ui.slider(10, 500, value=100, step=10, label="Row limit")
    mo.vstack([
        mo.md("# {safe_title}"),
        mo.md("Interactive reactive analysis backed by your Harsha connections & workbooks."),
        row_limit,
    ])
    return (row_limit,)


@app.cell
def _(mo, tester):
    conns = tester.connections.list()
    options = {{f"{{c.name}} ({{c.engine}})": c.id for c in conns}}
    picker = mo.ui.dropdown(options=options, label="Shared / Private Connection") if options else None
    picker if picker is not None else mo.callout("No database connections visible to your account yet.", kind="warn")
    return conns, options, picker


@app.cell
def _(mo, picker, row_limit, tester):
    if picker is None or not picker.value:
        mo.md("Select a connection above to run a reactive preview.")
    else:
        db = tester.connections.get(picker.value)
        schema = db.schema()
        mo.vstack([
            mo.md(f"**Connected:** `{{db.name}}` (`{{db.engine}}`, access=`{{'read-only' if db.readonly else 'read/write'}}`)"),
            mo.md(f"**Tables / Collections discovered:** {{len(schema.get('tables', []))}}"),
            mo.md(f"Selected row limit: **{{row_limit.value}}**"),
        ])
    return


if __name__ == "__main__":
    app.run()
'''

    # Default: "connections" starter showing shared connections & workbooks
    first_conn = pinned_connection_ids[0] if pinned_connection_ids else ""
    conn_hint = (
        f'db = tester.connections.get("{first_conn}")'
        if first_conn
        else '# db = tester.connections.get("your-connection-name")'
    )
    return f'''import marimo

__generated_with = "0.26.0"
app = marimo.App(width="medium", app_title="{safe_title}")


@app.cell
def _():
    import marimo as mo
    import tester
    return mo, tester


@app.cell
def _(mo, tester):
    conns = tester.connections.list()
    rows = [
        {{
            "name": c.name,
            "engine": c.engine,
            "visibility": c.visibility,
            "access": "read-only" if c.readonly else "read/write",
            "id": c.id,
        }}
        for c in conns
    ]
    mo.vstack([
        mo.md("# {safe_title}"),
        mo.md(
            "Use `tester.connections` to query private and team-shared connections "
            "through Harsha's encrypted vault and multi-hop SSH tunnels without exposing credentials."
        ),
        mo.ui.table(rows, selection=None) if rows else mo.callout("No connections shared with you yet. Add or share one under Databases -> Workbook.", kind="info"),
    ])
    return conns, rows


@app.cell
def _(tester):
    # Query any accessible shared or private connection by name or ID:
    {conn_hint}
    # result = db.query("SELECT 1 AS ok")
    # result.rows
    _ = tester.whoami()
    return


if __name__ == "__main__":
    app.run()
'''
