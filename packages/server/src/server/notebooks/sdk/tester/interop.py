"""Cross-tool interoperability pipelines connecting all Harsha tools."""

from __future__ import annotations

import builtins
from typing import Any

from ._types import CaptureResult
from .api_client import api_client
from .connections import ConnectionClient, connections
from .custom_tools import custom_tools
from .datasets import datasets
from .notebooks import notebooks
from .sequences import sequences
from .tables import _records_from_input, tables


class InteropNamespace:
    """High-level cross-tool data pipelines with full RBAC enforcement.

    Connects Databases, Workbooks, Notion Tables, Datasets, Sequences,
    API Client, Custom Tools, and Marimo Notebooks in single-line flows.
    """

    def records_from(self, data: Any) -> builtins.list[dict[str, Any]]:
        """Normalize QueryResult, DataFrame (Polars/Pandas), dict, or list[dict] into list[dict]."""
        return _records_from_input(data)

    def query_to_table(
        self,
        connection: str | ConnectionClient,
        sql: str,
        table: str,
        *,
        upsert_by: str | None = None,
        max_rows: int = 5000,
        create_if_missing: bool = True,
        auto_add_columns: bool = True,
        notes: str = "",
    ) -> CaptureResult:
        """Execute SQL on a connection and capture the results into a Notion Table."""
        client = (
            connection
            if isinstance(connection, ConnectionClient)
            else connections.get(connection)
        )
        return client.query_to_table(
            sql,
            table,
            upsert_by=upsert_by,
            max_rows=max_rows,
            create_if_missing=create_if_missing,
            auto_add_columns=auto_add_columns,
            notes=notes,
        )

    def table_to_dataset(
        self,
        table_ref: str,
        dataset_name: str | None = None,
        *,
        description: str = "",
        status: str = "completed",
        dataset_id: str | None = None,
    ) -> dict[str, Any]:
        """Snapshot a Notion Table into a Harsha Dataset."""
        tbl = tables.get(table_ref, include_rows=False)
        return tbl.to_dataset(
            name=dataset_name,
            description=description,
            status=status,
            dataset_id=dataset_id,
        )

    def dataset_to_table(
        self,
        dataset_id: str,
        table: str,
        *,
        upsert_by: str | None = None,
        create_if_missing: bool = True,
        auto_add_columns: bool = True,
    ) -> CaptureResult:
        """Capture a Harsha Dataset directly into a Notion Table."""
        return datasets.to_table(
            dataset_id,
            table,
            upsert_by=upsert_by,
            create_if_missing=create_if_missing,
            auto_add_columns=auto_add_columns,
        )

    def api_to_table(
        self,
        *,
        table: str,
        method: str = "GET",
        url: str | None = None,
        request_id: str | None = None,
        environment_id: str | None = None,
        headers: dict[str, str] | None = None,
        query: dict[str, str] | None = None,
        body: Any = None,
        records_path: str | None = None,
        upsert_by: str | None = None,
        create_if_missing: bool = True,
    ) -> CaptureResult:
        """Send an API Client request and capture its JSON response into a Notion Table."""
        resp = api_client.send(
            method=method,
            url=url,
            request_id=request_id,
            environment_id=environment_id,
            headers=headers,
            query=query,
            body=body,
        )
        payload = resp.get("json")
        if payload is None:
            payload = resp.get("body", resp)
        if records_path and isinstance(payload, dict):
            current: Any = payload
            for key in records_path.split("."):
                if isinstance(current, dict):
                    current = current.get(key)
                else:
                    current = None
                    break
            payload = current
        recs = _records_from_input(payload)
        return tables.capture(
            table,
            recs,
            upsert_by=upsert_by,
            create_if_missing=create_if_missing,
            source={
                "kind": "api_client",
                "url": url or "",
                "requestId": request_id or "",
            },
        )

    def custom_tool_to_table(
        self,
        tool_id: str,
        table: str,
        *,
        action: str = "run",
        parameters: dict[str, Any] | None = None,
        upsert_by: str | None = None,
        create_if_missing: bool = True,
    ) -> CaptureResult:
        """Run a Custom Tool action and capture its structured result into a Notion Table."""
        res = custom_tools.run(tool_id, action=action, **(parameters or {}))
        output = res.get("result", res)
        recs = _records_from_input(output)
        return tables.capture(
            table,
            recs,
            upsert_by=upsert_by,
            create_if_missing=create_if_missing,
            source={"kind": "custom_tool", "toolId": tool_id, "action": action},
        )

    def notebook_to_table(
        self,
        notebook_id: str,
        table: str,
        *,
        params: dict[str, Any] | None = None,
        upsert_by: str | None = None,
        create_if_missing: bool = True,
    ) -> CaptureResult:
        """Run another Marimo notebook headlessly and capture its table/JSON blocks into a Notion Table."""
        res = notebooks.run_headless(notebook_id, params=params)
        if not res.get("success"):
            raise RuntimeError(
                f"Notebook {notebook_id!r} failed: {res.get('error', 'unknown error')}"
            )
        extracted: builtins.list[dict[str, Any]] = []
        for block in res.get("blocks") or []:
            btype = block.get("type")
            if btype == "table" and isinstance(block.get("rows"), list):
                extracted.extend(r for r in block["rows"] if isinstance(r, dict))
            elif btype == "json" and isinstance(block.get("data"), dict):
                extracted.append(block["data"])
        if not extracted:
            raise ValueError(
                f"Notebook {notebook_id!r} produced no table or JSON blocks to capture."
            )
        return tables.capture(
            table,
            extracted,
            upsert_by=upsert_by,
            create_if_missing=create_if_missing,
            source={"kind": "notebook_headless", "notebookId": notebook_id},
        )

    def allocate_and_capture(
        self,
        sequence_name: str,
        table: str,
        records: builtins.list[dict[str, Any]],
        *,
        id_column: str = "id",
        upsert_by: str | None = None,
        create_if_missing: bool = True,
    ) -> CaptureResult:
        """Allocate atomic IDs from a Harsha Sequence, stamp each record, and capture into a Notion Table."""
        if not records:
            raise ValueError("At least one record is required.")
        allocated = sequences.next(sequence_name, count=len(records))
        if isinstance(allocated, dict) and "items" in allocated:
            values = [
                item.get("formatted") or item.get("value")
                for item in allocated["items"]
            ]
        elif isinstance(allocated, dict):
            values = [allocated.get("formatted") or allocated.get("value")]
        else:
            values = [allocated]
        stamped = [
            {id_column: val, **rec} for val, rec in zip(values, records, strict=False)
        ]
        return tables.capture(
            table,
            stamped,
            upsert_by=upsert_by or id_column,
            create_if_missing=create_if_missing,
            source={"kind": "sequence_capture", "sequence": sequence_name},
        )


interop = InteropNamespace()
