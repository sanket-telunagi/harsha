from __future__ import annotations

import asyncio
import contextlib
import json
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

import apsw

from server.api_client.service import ApiClientService
from server.api_studio.history import HistoryService
from server.api_studio.service import WorkspaceService
from server.auth.actor import Actor
from server.config import MailSettings
from server.connections.service import ConnectionService
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.datasets.service import DatasetService
from server.errors import TesterError
from server.loadtest.service import LoadTestService
from server.paths import get_db_path
from server.proxy.service import ProxyService
from server.sequences.service import SequenceService
from server.tunnels.service import TunnelService

if TYPE_CHECKING:
    from server.notebooks.service import NotebookService
    from server.tables.service import TableService

CancelHook = Callable[[], Awaitable[None]]


def _resolve_mcp_mail(settings: Any) -> MailSettings | None:
    from server.admin.mail_settings import resolve_mail_settings_from_disk

    return resolve_mail_settings_from_disk(settings)


def _service[T](state: Any, name: str, kind: type[T]) -> T | None:
    value = getattr(state, name, None)
    return value if isinstance(value, kind) else None


@dataclass
class ToolContext:
    """What one MCP message may use: the caller and the server's services."""

    actor: Actor
    request_id: str
    writer: DatabaseWriter | None = None
    tunnels: TunnelService | None = None
    connections: ConnectionService | None = None
    workspaces: WorkspaceService | None = None
    history: HistoryService | None = None
    proxy: ProxyService | None = None
    loadtest: LoadTestService | None = None
    api_client: ApiClientService | None = None
    tables: TableService | None = None
    sequences: SequenceService | None = None
    datasets: DatasetService | None = None
    notebooks: NotebookService | None = None
    k8s_flags: Any = None
    ssh_exec: Any = None
    kafka: Any = None
    downloads: Any = None
    on_cancel: CancelHook | None = None
    cancelled: bool = False
    task: asyncio.Task[Any] | None = field(default=None, repr=False)
    # Inputs of a custom tool run: variable values overlaid with call parameters.
    inputs: dict[str, Any] = field(default_factory=dict)
    # Set while a custom tool script runs: the tool, for per-tool storage.
    tool_id: str | None = None
    # CustomToolsService (typed loosely: custom_tools imports this module).
    custom_tools: Any = None
    mail_settings: MailSettings | None = None
    # Nesting of `ctx.call_tool` and of custom tools running other custom tools.
    call_depth: int = 0
    run_depth: int = 0

    @classmethod
    def from_state(cls, state: Any, actor: Actor, request_id: str) -> ToolContext:
        from server.notebooks.service import NotebookService
        from server.tables.service import TableService

        return cls(
            actor=actor,
            request_id=request_id,
            writer=_service(state, "db_writer", DatabaseWriter),
            tunnels=_service(state, "tunnels", TunnelService),
            connections=_service(state, "connections", ConnectionService),
            workspaces=_service(state, "api_workspaces", WorkspaceService),
            history=_service(state, "api_history", HistoryService),
            proxy=_service(state, "proxy", ProxyService),
            loadtest=_service(state, "loadtest", LoadTestService),
            api_client=_service(state, "api_client", ApiClientService),
            tables=_service(state, "tables", TableService),
            sequences=_service(state, "sequences", SequenceService),
            datasets=_service(state, "datasets", DatasetService),
            notebooks=_service(state, "notebooks", NotebookService),
            k8s_flags=getattr(state, "k8s_flags", None),
            ssh_exec=getattr(state, "ssh_exec", None),
            kafka=getattr(state, "kafka", None),
            downloads=getattr(state, "downloads", None),
            custom_tools=getattr(state, "custom_tools", None),
            mail_settings=_resolve_mcp_mail(getattr(state, "settings", None)),
        )

    def require_custom_tools(self) -> Any:
        if self.custom_tools is None:
            raise TesterError(
                "custom_tools.unavailable", "Custom tools are not ready.", 503
            )
        return self.custom_tools

    def require_k8s_flags(self) -> Any:
        if self.k8s_flags is None:
            raise TesterError(
                "k8s_flags.unavailable", "Kubernetes service is not ready.", 503
            )
        return self.k8s_flags

    def require_ssh_exec(self) -> Any:
        if self.ssh_exec is None:
            raise TesterError("ssh.unavailable", "SSH exec service is not ready.", 503)
        return self.ssh_exec

    def require_kafka(self) -> Any:
        if self.kafka is None:
            raise TesterError("kafka.unavailable", "Kafka service is not ready.", 503)
        return self.kafka

    def require_downloads(self) -> Any:
        if self.downloads is None:
            raise TesterError(
                "downloads.unavailable", "Downloads service is not ready.", 503
            )
        return self.downloads

    def require_tool_id(self) -> str:
        if self.tool_id is None:
            raise TesterError(
                "custom_tools.no_tool",
                "Tool storage is only available inside a custom tool run.",
                400,
            )
        return self.tool_id

    def read[T](self, fn: Callable[[apsw.Connection], T]) -> T:
        conn = open_connection(get_db_path())
        try:
            return fn(conn)
        finally:
            conn.close()

    def require_writer(self) -> DatabaseWriter:
        if self.writer is None:
            raise TesterError(
                "mcp.unavailable", "The database writer is not ready.", 503
            )
        return self.writer

    def require_tunnels(self) -> TunnelService:
        if self.tunnels is None:
            raise TesterError(
                "tunnel.supervisor_unavailable", "Tunnels are unavailable.", 503
            )
        return self.tunnels

    async def exec_tunnel_command(
        self,
        tunnel_id: str,
        command: str,
        *,
        timeout_seconds: float = 60.0,
    ) -> dict[str, Any]:
        """Run a shell command over an existing SSH tunnel with caller ACL."""
        tunnels = self.require_tunnels()
        return await tunnels.exec_command(
            self.actor,
            tunnel_id,
            command,
            self.request_id,
            timeout_seconds=timeout_seconds,
        )

    def require_connections(self) -> ConnectionService:
        if self.connections is None:
            raise TesterError(
                "connection.unavailable", "Database connections are not ready.", 503
            )
        return self.connections

    def require_workspaces(self) -> WorkspaceService:
        if self.workspaces is None:
            raise TesterError("api_studio.unavailable", "API Studio is not ready.", 503)
        return self.workspaces

    def require_history(self) -> HistoryService:
        if self.history is None:
            raise TesterError(
                "api_studio.unavailable", "Request history is not ready.", 503
            )
        return self.history

    def require_proxy(self) -> ProxyService:
        if self.proxy is None:
            raise TesterError(
                "proxy.unavailable", "The API client proxy is not ready.", 503
            )
        return self.proxy

    def require_loadtest(self) -> LoadTestService:
        if self.loadtest is None:
            raise TesterError("loadtest.unavailable", "Load testing is not ready.", 503)
        return self.loadtest

    def require_api_client(self) -> ApiClientService:
        if self.api_client is None:
            raise TesterError(
                "api_client.unavailable", "The API client service is not ready.", 503
            )
        return self.api_client

    def require_tables(self) -> TableService:
        if self.tables is None:
            raise TesterError("table.unavailable", "Tables are not ready.", 503)
        return self.tables

    def require_sequences(self) -> SequenceService:
        if self.sequences is None:
            raise TesterError("sequence.unavailable", "Sequences are not ready.", 503)
        return self.sequences

    def require_datasets(self) -> DatasetService:
        if self.datasets is None:
            raise TesterError("dataset.unavailable", "Datasets are not ready.", 503)
        return self.datasets

    def require_notebooks(self) -> NotebookService:
        if self.notebooks is None:
            raise TesterError(
                "notebook.unavailable", "Marimo notebook service is not ready.", 503
            )
        return self.notebooks

    async def call_tool(
        self,
        tool_id: str,
        action: str | None = None,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Programmatic internal cross-tool invocation RPC for backend orchestration scripts."""
        depth = self.call_depth
        if depth >= 5:
            raise TesterError(
                "mcp.recursion_limit",
                "Cross-tool invocation exceeded maximum recursion depth of 5.",
                400,
            )

        from server.mcp.tools import TOOLS, TOOLS_BY_NAME

        target_name = tool_id
        alias_map = {
            "core.database": "query_database",
            "core.sql-runner": "query_database",
            "core.http-requester": "send_api_client_request",
            "core.http_client": "send_api_client_request",
            "core.terminal": "probe_target",
        }
        if target_name in alias_map:
            target_name = alias_map[target_name]

        target = TOOLS_BY_NAME.get(target_name) or next(
            (t for t in TOOLS if t.name == target_name), None
        )
        if target is None:
            raise TesterError("mcp.tool_not_found", f"Tool '{tool_id}' not found.", 404)

        if not target.allows(self.actor.scopes):
            raise TesterError(
                "auth.forbidden",
                f"Actor lacks required scope ({target.scope_label}) for tool '{tool_id}'.",
                403,
            )

        child_ctx = ToolContext(
            actor=self.actor,
            request_id=self.request_id,
            writer=self.writer,
            tunnels=self.tunnels,
            connections=self.connections,
            workspaces=self.workspaces,
            history=self.history,
            proxy=self.proxy,
            loadtest=self.loadtest,
            api_client=self.api_client,
            tool_id=self.tool_id,
            custom_tools=self.custom_tools,
            mail_settings=self.mail_settings,
            call_depth=depth + 1,
            run_depth=self.run_depth,
        )

        audit_action = f"tool_invoke:{tool_id}" + (f":{action}" if action else "")
        start_time = time.perf_counter()
        outcome = "success"
        error_code = None
        try:
            from server.mcp.tools import _parse_arguments

            handler_args = _parse_arguments(target, payload or {})
            result = await target.handler(child_ctx, handler_args)
            if isinstance(result, dict):
                return result
            try:
                import msgspec

                return msgspec.to_builtins(result)
            except Exception:
                return {"result": result}
        except TesterError as exc:
            outcome = "error"
            error_code = exc.code
            raise
        except Exception as exc:
            outcome = "error"
            error_code = "server.internal_error"
            raise TesterError("server.internal_error", str(exc), 500) from exc
        finally:
            if self.writer is not None:
                import uuid_utils

                now_ms = int(time.time() * 1000)

                def _record(conn: apsw.Connection) -> None:
                    with conn:
                        conn.cursor().execute(
                            """
                            INSERT INTO audit_events (
                                id, occurred_at, actor_user_id, team_id, credential,
                                action, outcome, request_id, client_ip, details_json
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '127.0.0.1', ?)
                            """,
                            (
                                str(uuid_utils.uuid7()),
                                now_ms,
                                self.actor.user_id,
                                self.actor.team_id,
                                self.actor.credential,
                                audit_action,
                                outcome,
                                self.request_id,
                                json.dumps(
                                    {
                                        "tool_id": tool_id,
                                        "action": action,
                                        "code": error_code,
                                        "elapsed_ms": round(
                                            (time.perf_counter() - start_time) * 1000, 2
                                        ),
                                    }
                                ),
                            ),
                        )

                with contextlib.suppress(Exception):
                    await self.writer.execute_write(_record)


class CallRegistry:
    """In-flight `tools/call` requests, so `notifications/cancelled` can stop them."""

    def __init__(self) -> None:
        self._calls: dict[tuple[str, str], ToolContext] = {}

    @staticmethod
    def key(actor: Actor, request_id: object) -> tuple[str, str]:
        return actor.credential_id, json.dumps(request_id, sort_keys=True)

    def start(self, key: tuple[str, str], ctx: ToolContext) -> bool:
        if key in self._calls:
            return False
        self._calls[key] = ctx
        return True

    def finish(self, key: tuple[str, str], ctx: ToolContext) -> None:
        if self._calls.get(key) is ctx:
            del self._calls[key]

    async def cancel(self, key: tuple[str, str]) -> bool:
        ctx = self._calls.get(key)
        if ctx is None or ctx.cancelled:
            return False
        ctx.cancelled = True
        if ctx.on_cancel is not None:
            await ctx.on_cancel()
        elif ctx.task is not None:
            ctx.task.cancel()
        return True


RUNNING_CALLS = CallRegistry()
