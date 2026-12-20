"""Generated Datasets namespace for the Tester Notebook SDK."""

from __future__ import annotations

import builtins
import importlib
import json
import uuid
from datetime import UTC, datetime
from typing import Any

from ._client import request
from ._types import CaptureResult


class DatasetsNamespace:
    """List, read, store, and convert generated datasets with caller RBAC."""

    def list(self) -> builtins.list[dict[str, Any]]:
        data = request("GET", "/api/datasets")
        return list(data or [])

    def get(self, dataset_id: str) -> dict[str, Any]:
        return dict(request("GET", f"/api/datasets/{dataset_id}"))

    def upsert(
        self,
        *,
        name: str,
        records: builtins.list[dict[str, Any]],
        description: str = "",
        source_kind: str = "synthetic-seed",
        source_run_id: str | None = None,
        status: str = "completed",
        environment: str = "notebook",
        produced_by: str = "tester-sdk",
        dataset_id: str | None = None,
        is_snapshot: bool = True,
    ) -> dict[str, Any]:
        ds_id = dataset_id or f"ds_{uuid.uuid4().hex[:16]}"
        col_names: builtins.list[str] = []
        seen_cols: set[str] = set()
        for rec in records:
            for k in rec:
                if k not in seen_cols:
                    seen_cols.add(k)
                    col_names.append(str(k))
        columns = [{"name": c, "type": "string"} for c in col_names]
        raw_bytes = len(json.dumps(records, default=str).encode("utf-8"))
        now_iso = datetime.now(UTC).isoformat().replace("+00:00", "Z")
        payload: dict[str, Any] = {
            "id": ds_id,
            "name": name,
            "description": description,
            "source_kind": source_kind,
            "source_run_id": source_run_id or f"nb_{uuid.uuid4().hex[:12]}",
            "status": status,
            "produced_at": now_iso,
            "produced_by": produced_by,
            "environment": environment,
            "row_count": len(records),
            "column_count": len(columns),
            "size_bytes": raw_bytes,
            "is_snapshot": is_snapshot,
            "columns": columns,
            "rows": records,
        }
        return dict(request("PUT", "/api/datasets", json=payload))

    def delete(self, dataset_id: str) -> None:
        request("DELETE", f"/api/datasets/{dataset_id}")

    def to_df(self, dataset_id: str) -> Any:
        """Load a dataset's rows as a Polars/Pandas DataFrame (or list[dict])."""
        ds = self.get(dataset_id)
        records = list(ds.get("rows") or [])
        try:
            pl = importlib.import_module("polars")
            return pl.DataFrame(records)
        except ImportError:
            pass
        try:
            pd = importlib.import_module("pandas")
            return pd.DataFrame(records)
        except ImportError:
            return records

    def to_table(
        self,
        dataset_id: str,
        table: str,
        *,
        upsert_by: str | None = None,
        create_if_missing: bool = True,
        auto_add_columns: bool = True,
    ) -> CaptureResult:
        """Capture all rows of a Dataset directly into a Notion Table."""
        from .tables import tables

        ds = self.get(dataset_id)
        records = list(ds.get("rows") or [])
        return tables.capture(
            table,
            records,
            upsert_by=upsert_by,
            create_if_missing=create_if_missing,
            auto_add_columns=auto_add_columns,
            source={
                "kind": "dataset",
                "datasetId": dataset_id,
                "datasetName": ds.get("name", ""),
            },
        )


datasets = DatasetsNamespace()
