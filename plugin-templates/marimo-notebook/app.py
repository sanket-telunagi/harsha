import marimo

__generated_with = "0.26.0"
app = marimo.App(width="medium", app_title="{{PLUGIN_NAME}}")


@app.cell
def _():
    import os
    import sys

    import marimo as mo

    plugin_id = os.environ.get("HARSHA_PLUGIN_ID", "{{PLUGIN_ID}}")
    data_dir = os.environ.get("HARSHA_PLUGIN_DATA_DIR", ".")
    return data_dir, mo, os, plugin_id, sys


@app.cell
def _(data_dir, mo, plugin_id, sys):
    mo.md(
        f"""
        # {{PLUGIN_NAME}}

        Running as out-of-tree Marimo plugin **`{plugin_id}`** on Python `{sys.version.split()[0]}`.

        - **Isolated Data Dir:** `{data_dir}`
        - **PYTHONPATH Entries:** `{len(sys.path)}` (includes `lib/internal` & `lib/external`)
        """
    )
    return


@app.cell
def _(mo):
    query_input = mo.ui.text(label="Filter / Query", value="service-api")
    sample_limit = mo.ui.slider(
        start=5, stop=100, step=5, value=25, label="Sample Size"
    )
    mo.hstack([query_input, sample_limit], justify="start", gap=1.5)
    return query_input, sample_limit


@app.cell
def _(mo, query_input, sample_limit):
    rows = [
        {"idx": i + 1, "target": f"{query_input.value}-{i + 1}", "status": "ok"}
        for i in range(sample_limit.value)
    ]
    mo.vstack(
        [
            mo.callout(
                f"Generated {len(rows)} reactive rows for '{query_input.value}'.",
                kind="info",
            ),
            mo.ui.table(rows),
        ]
    )
    return (rows,)


if __name__ == "__main__":
    app.run()
