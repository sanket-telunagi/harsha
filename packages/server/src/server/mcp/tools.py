import functools
import json
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, cast

import apsw
import msgspec

from server.auth.throttle import record_audit
from server.errors import TesterError
from server.mcp import (
    api_client_tools,
    api_tools,
    custom_tool_tools,
    handlers,
    notebook_tools,
    resource_tools,
)
from server.mcp.context import ToolContext

logger = logging.getLogger(__name__)

PROTOCOL_VERSION = "2025-03-26"
SUPPORTED_VERSIONS = frozenset({PROTOCOL_VERSION, "2024-11-05"})

ToolResult = dict[str, Any]
Handler = Callable[[ToolContext, Any], Awaitable[Any]]

ME = frozenset({"auth.me"})
TUNNEL = frozenset({"tunnel.use"})
PRIVATE = frozenset({"workbook.private"})
TEAM = frozenset({"workbook.team"})
DATABASE = frozenset({"database.query", "database.write"})
DATABASE_WRITE = frozenset({"database.write"})
API = frozenset({"api.client"})
API_WRITE = frozenset({"api.write"})
LOADTEST = frozenset({"loadtest.read"})
MAIL = frozenset({"mail.send"})
CUSTOM_TOOLS = frozenset({"tools.execute"})
TABLE_READ = frozenset({"tables.read"})
TABLE_WRITE = frozenset({"tables.write"})
SEQUENCE_READ = frozenset({"sequences.read"})
SEQUENCE_WRITE = frozenset({"sequences.write"})
DATASET_READ = frozenset({"datasets.read"})
DATASET_WRITE = frozenset({"datasets.write"})
NOTEBOOK_READ = frozenset({"notebooks.read"})
NOTEBOOK_WRITE = frozenset({"notebooks.write"})


@dataclass(frozen=True)
class Tool:
    name: str
    title: str
    description: str
    requires: tuple[frozenset[str], ...]
    handler: Handler
    arguments: type[msgspec.Struct] | None = None
    read_only: bool = True
    destructive: bool = False
    open_world: bool = False
    # Only callable from a custom tool script (`tools.<name>`), never on /mcp.
    script_only: bool = False

    def allows(self, scopes: frozenset[str]) -> bool:
        return all(group & scopes for group in self.requires)

    @property
    def scope_label(self) -> str:
        return " + ".join(" | ".join(sorted(group)) for group in self.requires)

    def input_schema(self) -> dict[str, Any]:
        if self.arguments is None:
            return {"type": "object", "properties": {}, "additionalProperties": False}
        return _argument_schema(self.arguments)

    def descriptor(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "inputSchema": self.input_schema(),
            "annotations": {
                "title": self.title,
                "readOnlyHint": self.read_only,
                "destructiveHint": self.destructive,
                "openWorldHint": self.open_world,
            },
        }


@functools.cache
def _argument_schema(arguments: type[msgspec.Struct]) -> dict[str, Any]:
    raw = msgspec.json.schema(arguments)
    ref = str(raw.get("$ref", "")).rsplit("/", 1)[-1]
    defs = cast(dict[str, dict[str, Any]], raw.get("$defs", {}))
    schema = dict(defs.get(ref, raw))
    schema.pop("title", None)
    return schema


TOOLS: tuple[Tool, ...] = (
    Tool(
        "whoami",
        "Who am I",
        "Return the signed-in user, the team bound to this token, and the token "
        "scopes. Does not accept another user or team id.",
        (ME,),
        handlers.whoami,
    ),
    Tool(
        "list_teams",
        "List my teams",
        "List only the teams this user actively belongs to. Marks the team bound "
        "to this token.",
        (ME,),
        handlers.list_teams,
    ),
    Tool(
        "list_access",
        "List shared resources",
        "List resources this user owns or that are shared with this user in the "
        "token's team. Other teams and other users' private resources are omitted.",
        (ME,),
        handlers.list_access,
    ),
    Tool(
        "list_targets",
        "List tunnel targets",
        "List tunnel targets this user can use right now, with the granted access "
        "level, its expiry, and the tunnel state. Credentials and network paths "
        "are never returned.",
        (TUNNEL,),
        handlers.list_targets,
    ),
    Tool(
        "probe_target",
        "Probe a tunnel target",
        "Open and close one connection to a tunnel target through its bastions, "
        "and report how long the channel took to open. Sends no data.",
        (TUNNEL,),
        handlers.probe_target,
        handlers.ProbeTargetArguments,
        open_world=True,
    ),
    Tool(
        "list_access_requests",
        "List my access requests",
        "List this user's tunnel access requests and their decisions. Requests "
        "are created and cancelled in Tester from a browser.",
        (TUNNEL,),
        handlers.list_access_requests,
    ),
    Tool(
        "list_databases",
        "List databases",
        "List all databases available to this user, including private SQLite "
        "workbooks and external database connections (PostgreSQL, MySQL, MariaDB, "
        "Couchbase, Oracle, MSSQL).",
        (PRIVATE,),
        handlers.list_databases,
    ),
    Tool(
        "create_database",
        "Create a private database",
        "Create an empty private SQLite workbook database for this user.",
        (PRIVATE, DATABASE_WRITE),
        handlers.create_database,
        handlers.CreateDatabaseArguments,
        read_only=False,
    ),
    Tool(
        "describe_database",
        "Describe a database",
        "List the tables, views, columns, types, and keys of a database "
        "(private SQLite database or external database connection).",
        (PRIVATE,),
        handlers.describe_database,
        handlers.DatabaseArguments,
    ),
    Tool(
        "query_database",
        "Query a database",
        "Run one SQL statement against a database (private SQLite database or "
        "external database connection). Returns columns and rows, or the number "
        "of changed rows. Without database.write the statement runs with writes disabled.",
        (PRIVATE, DATABASE),
        handlers.query_database,
        handlers.QueryDatabaseArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "list_database_scripts",
        "List database scripts",
        "List the saved scripts of a private database.",
        (PRIVATE,),
        handlers.list_database_scripts,
        handlers.DatabaseArguments,
    ),
    Tool(
        "save_database_script",
        "Save a database script",
        "Save a new script for a private database, or overwrite one by id.",
        (PRIVATE,),
        handlers.save_database_script,
        handlers.SaveDatabaseScriptArguments,
        read_only=False,
    ),
    Tool(
        "describe_team_workbook",
        "Describe the team workbook",
        "List the tables and views of the shared workbook of the token's team.",
        (TEAM,),
        handlers.describe_team_workbook,
    ),
    Tool(
        "query_team_workbook",
        "Query the team workbook",
        "Run one SQLite statement against the shared workbook of the token's "
        "team. Without database.write the statement runs with writes disabled.",
        (TEAM, DATABASE),
        handlers.query_team_workbook,
        handlers.QueryTeamWorkbookArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "list_team_scripts",
        "List team scripts",
        "List the saved scripts of the token team's shared workbook.",
        (TEAM,),
        handlers.list_team_scripts,
    ),
    Tool(
        "save_team_script",
        "Save a team script",
        "Save a new script to the token team's shared workbook, or overwrite one "
        "by id.",
        (TEAM,),
        handlers.save_team_script,
        handlers.SaveTeamScriptArguments,
        read_only=False,
    ),
    Tool(
        "list_connections",
        "List database connections",
        "List this user's database connections (PostgreSQL, MySQL, MariaDB, "
        "Couchbase, Oracle, MSSQL) with engine, database, read-only mode, services, "
        "and route kinds. Passwords and network paths are never returned.",
        (PRIVATE,),
        handlers.list_connections,
    ),
    Tool(
        "describe_connection",
        "Describe a connection",
        "List the tables, views, and columns (PostgreSQL, MySQL, MariaDB, "
        "Oracle, MSSQL) or buckets, collections, and datasets (Couchbase) of a "
        "database connection.",
        (PRIVATE, DATABASE),
        handlers.describe_connection,
        handlers.DescribeConnectionArguments,
        open_world=True,
    ),
    Tool(
        "query_connection",
        "Query a connection",
        "Run one SQL or SQL++ statement on a database connection (PostgreSQL, "
        "MySQL, MariaDB, Couchbase, Oracle, MSSQL) through its fastest or "
        "preferred route, including tunnel routes. Cancel with notifications/cancelled.",
        (PRIVATE, DATABASE),
        handlers.query_connection,
        handlers.QueryConnectionArguments,
        read_only=False,
        destructive=True,
        open_world=True,
    ),
    Tool(
        "test_connection",
        "Test a connection",
        "Ping every route of a database connection and report each route's "
        "latency and reachability.",
        (PRIVATE, DATABASE),
        handlers.test_connection,
        handlers.ConnectionArguments,
        open_world=True,
    ),
    Tool(
        "list_connection_scripts",
        "List connection scripts",
        "List the saved scripts of a database connection.",
        (PRIVATE,),
        handlers.list_connection_scripts,
        handlers.ConnectionArguments,
    ),
    Tool(
        "save_connection_script",
        "Save a connection script",
        "Save a new script for a database connection, or overwrite one by id.",
        (PRIVATE,),
        handlers.save_connection_script,
        handlers.SaveConnectionScriptArguments,
        read_only=False,
    ),
    Tool(
        "list_api_workspaces",
        "List API workspaces",
        "List the API Studio workspaces this user owns or that the token's team "
        "shares, with this user's access level.",
        (API,),
        api_tools.list_api_workspaces,
    ),
    Tool(
        "get_api_workspace",
        "Get an API workspace",
        "Return a workspace's API descriptions (title, servers, operation count), "
        "environments, tunnel routes and settings. Secret variable values are "
        "never returned.",
        (API,),
        api_tools.get_api_workspace,
        api_tools.WorkspaceArguments,
    ),
    Tool(
        "list_api_operations",
        "List API operations",
        "List the operations of a workspace's API descriptions with their keys, "
        "methods, paths, summaries and tags. Filter with `search`.",
        (API,),
        api_tools.list_api_operations,
        api_tools.ListOperationsArguments,
    ),
    Tool(
        "describe_api_operation",
        "Describe an API operation",
        "Return one operation's parameters, request body and responses, the "
        "components it references, its servers, and its pre-request and "
        "post-response scripts.",
        (API,),
        api_tools.describe_api_operation,
        api_tools.DescribeOperationArguments,
    ),
    Tool(
        "send_api_request",
        "Send an API request",
        "Send one HTTP request through Tester's API proxy. {{variables}} are filled "
        "from the chosen environment, including this user's secrets. The workspace's "
        "tunnel route for the URL's origin is used unless `tunnelTargetId` or "
        "`useRoutes` says otherwise; tunnels need tunnel.use and http.request. "
        "Scripts are not run. Saved to history when the workspace keeps history.",
        (API,),
        api_tools.send_api_request,
        api_tools.SendRequestArguments,
        read_only=False,
        destructive=True,
        open_world=True,
    ),
    Tool(
        "describe_api_proxy_policy",
        "Describe the API proxy policy",
        "Return which networks the API proxy may reach and its size and time limits.",
        (API,),
        api_tools.describe_api_proxy_policy,
    ),
    Tool(
        "list_api_history",
        "List request history",
        "List this user's recent requests in a workspace, newest first. Secrets in "
        "headers and URLs are redacted.",
        (API,),
        api_tools.list_api_history,
        api_tools.HistoryArguments,
    ),
    Tool(
        "get_api_history_entry",
        "Get a history entry",
        "Return one recorded request and response with redacted headers and the "
        "stored bodies.",
        (API,),
        api_tools.get_api_history_entry,
        api_tools.HistoryEntryArguments,
    ),
    Tool(
        "clear_api_history",
        "Clear request history",
        "Delete one or all of this user's history entries in a workspace.",
        (API, API_WRITE),
        api_tools.clear_api_history,
        api_tools.ClearHistoryArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "create_api_workspace",
        "Create an API workspace",
        "Create a private workspace, optionally importing OpenAPI or Swagger "
        "documents. Scalar x-pre-request / x-post-response scripts are kept.",
        (API, API_WRITE),
        api_tools.create_api_workspace,
        api_tools.CreateWorkspaceArguments,
        read_only=False,
    ),
    Tool(
        "save_api_document",
        "Save an API document",
        "Add an OpenAPI or Swagger document to a workspace, or replace one by id. "
        "Needs write access to the workspace.",
        (API, API_WRITE),
        api_tools.save_api_document,
        api_tools.SaveDocumentArguments,
        read_only=False,
    ),
    Tool(
        "remove_api_document",
        "Remove an API document",
        "Remove one document and its scripts from a workspace.",
        (API, API_WRITE),
        api_tools.remove_api_document,
        api_tools.DocumentArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "set_api_variables",
        "Set environment variables",
        "Add, change or remove variables in a workspace environment, creating the "
        "environment by name if needed. Secret values are stored for this user only.",
        (API, API_WRITE),
        api_tools.set_api_variables,
        api_tools.SetVariablesArguments,
        read_only=False,
    ),
    Tool(
        "set_api_route",
        "Set a tunnel route",
        "Send requests for one origin through an http or https tunnel target, or "
        "remove that route. Access to the target is checked on every send.",
        (API, API_WRITE),
        api_tools.set_api_route,
        api_tools.SetRouteArguments,
        read_only=False,
    ),
    Tool(
        "update_api_settings",
        "Update workspace settings",
        "Change what happens when a pre-request script fails, whether requests are "
        "saved to history, and whether script-set variables are saved.",
        (API, API_WRITE),
        api_tools.update_api_settings,
        api_tools.SettingsArguments,
        read_only=False,
    ),
    Tool(
        "share_api_workspace",
        "Share an API workspace",
        "Set what the token team's members may do with a workspace. Only its owner "
        "or a team owner can change sharing.",
        (API, API_WRITE),
        api_tools.share_api_workspace,
        api_tools.ShareArguments,
        read_only=False,
    ),
    Tool(
        "list_loadtest_runners",
        "List load-test runners",
        "List the k6 runners this user can see, with their limits and whether a "
        "run is active. Credentials are never returned.",
        (LOADTEST,),
        api_tools.list_loadtest_runners,
    ),
    Tool(
        "list_loadtest_runs",
        "List load-test runs",
        "List load-test runs this user started, plus every run on runners they "
        "manage, with the latest metrics sample.",
        (LOADTEST,),
        api_tools.list_loadtest_runs,
        api_tools.RunsArguments,
    ),
    Tool(
        "get_loadtest_run",
        "Get a load-test run",
        "Return one run with its k6 end-of-test summary, log tail and script. "
        "Runs are started and stopped in Tester from a browser.",
        (LOADTEST,),
        api_tools.get_loadtest_run,
        api_tools.RunArguments,
    ),
    Tool(
        "get_loadtest_metrics",
        "Get load-test metrics",
        "Return a run's metric samples over time: virtual users, requests, "
        "requests per second, failure rate, latency percentiles and data volume.",
        (LOADTEST,),
        api_tools.get_loadtest_metrics,
        api_tools.MetricsArguments,
    ),
    # Tables and rows
    Tool(
        "list_tables",
        "List tables",
        "List tables visible to the caller with columns and row counts.",
        (TABLE_READ,),
        resource_tools.list_tables,
    ),
    Tool(
        "get_table",
        "Get table rows",
        "Read a table and up to 1,000 rows. Set maxRows to control response size.",
        (TABLE_READ,),
        resource_tools.get_table,
        resource_tools.TableArguments,
    ),
    Tool(
        "upsert_table",
        "Create or replace a table",
        "Create a table or replace its schema, views, metadata, and row snapshot.",
        (TABLE_READ, TABLE_WRITE),
        resource_tools.upsert_table,
        resource_tools.UpsertTableArguments,
        read_only=False,
    ),
    Tool(
        "update_table_row",
        "Update a table row",
        "Update selected cells or notes on one row without replacing other rows.",
        (TABLE_READ, TABLE_WRITE),
        resource_tools.update_table_row,
        resource_tools.UpdateTableRowArguments,
        read_only=False,
    ),
    Tool(
        "capture_table_records",
        "Capture table records",
        "Append or upsert up to 1,000 records into a table, optionally creating missing columns.",
        (TABLE_READ, TABLE_WRITE),
        resource_tools.capture_table_records,
        resource_tools.CaptureTableRecordsArguments,
        read_only=False,
    ),
    Tool(
        "export_table",
        "Export table rows",
        "Export up to 1,000 table rows as CSV, JSON, NDJSON, SQL, or Markdown.",
        (TABLE_READ,),
        resource_tools.export_table,
        resource_tools.ExportTableArguments,
    ),
    Tool(
        "delete_table",
        "Delete a table",
        "Permanently delete a table and all its rows.",
        (TABLE_READ, TABLE_WRITE),
        resource_tools.delete_table,
        resource_tools.TableRefArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "update_table_sharing",
        "Update table visibility and team access",
        "Update a table's visibility (private, team, public) and team access level (none, read, write).",
        (TABLE_READ, TABLE_WRITE),
        resource_tools.update_table_sharing,
        resource_tools.UpdateTableSharingArguments,
        read_only=False,
    ),
    Tool(
        "list_table_shares",
        "List table shares",
        "List per-user share grants on a table (requires owner or table admin).",
        (TABLE_READ,),
        resource_tools.list_table_shares,
        resource_tools.TableRefArguments,
    ),
    Tool(
        "grant_table_share",
        "Grant table share to a user",
        "Grant or update a user's direct read, write, or admin permission on a table.",
        (TABLE_READ, TABLE_WRITE),
        resource_tools.grant_table_share,
        resource_tools.GrantTableShareArguments,
        read_only=False,
    ),
    Tool(
        "revoke_table_share",
        "Revoke table share from a user",
        "Revoke a user's direct share grant on a table.",
        (TABLE_READ, TABLE_WRITE),
        resource_tools.revoke_table_share,
        resource_tools.RevokeTableShareArguments,
        read_only=False,
        destructive=True,
    ),
    # Sequences
    Tool(
        "list_sequences",
        "List sequences",
        "List sequence definitions visible to the caller.",
        (SEQUENCE_READ,),
        resource_tools.list_sequences,
    ),
    Tool(
        "create_sequence",
        "Create a sequence",
        "Create a sequence definition with optional formatting and prefix-pool settings.",
        (SEQUENCE_READ, SEQUENCE_WRITE),
        resource_tools.create_sequence,
        resource_tools.CreateSequenceArguments,
        read_only=False,
    ),
    Tool(
        "update_sequence",
        "Update a sequence",
        "Update sequence configuration. Allocation state is not changed unless reset is called.",
        (SEQUENCE_READ, SEQUENCE_WRITE),
        resource_tools.update_sequence,
        resource_tools.UpdateSequenceArguments,
        read_only=False,
    ),
    Tool(
        "next_sequence",
        "Allocate sequence values",
        "Atomically allocate between 1 and 1,000 values from a named sequence.",
        (SEQUENCE_READ, SEQUENCE_WRITE),
        resource_tools.next_sequence,
        resource_tools.NextSequenceArguments,
        read_only=False,
        open_world=True,
    ),
    Tool(
        "reset_sequence",
        "Reset a sequence",
        "Reset a sequence's allocation cursor to its initial value.",
        (SEQUENCE_READ, SEQUENCE_WRITE),
        resource_tools.reset_sequence,
        resource_tools.SequenceIdArguments,
        read_only=False,
    ),
    Tool(
        "delete_sequence",
        "Delete a sequence",
        "Permanently delete a sequence definition.",
        (SEQUENCE_READ, SEQUENCE_WRITE),
        resource_tools.delete_sequence,
        resource_tools.SequenceIdArguments,
        read_only=False,
        destructive=True,
    ),
    # Generated datasets
    Tool(
        "list_datasets",
        "List generated datasets",
        "List generated datasets owned by the caller.",
        (DATASET_READ,),
        resource_tools.list_datasets,
    ),
    Tool(
        "get_dataset",
        "Get generated dataset",
        "Read a generated dataset with up to 1,000 rows.",
        (DATASET_READ,),
        resource_tools.get_dataset,
        resource_tools.DatasetArguments,
    ),
    Tool(
        "upsert_dataset",
        "Store a generated dataset",
        "Store a new dataset artifact. Existing dataset ids are immutable.",
        (DATASET_READ, DATASET_WRITE),
        resource_tools.upsert_dataset,
        resource_tools.UpsertDatasetArguments,
        read_only=False,
    ),
    Tool(
        "delete_dataset",
        "Delete generated dataset",
        "Delete one generated dataset owned by the caller.",
        (DATASET_READ, DATASET_WRITE),
        resource_tools.delete_dataset,
        resource_tools.DatasetArguments,
        read_only=False,
        destructive=True,
    ),
    # Notebooks (execution and live sessions remain browser-only)
    Tool(
        "list_notebooks",
        "List notebooks",
        "List notebooks visible to the caller, optionally filtered by scope and search text.",
        (NOTEBOOK_READ,),
        notebook_tools.list_notebooks,
        notebook_tools.ListNotebooksArguments,
    ),
    Tool(
        "get_notebook",
        "Get notebook",
        "Read notebook metadata and up to 100,000 characters of source code.",
        (NOTEBOOK_READ,),
        notebook_tools.get_notebook,
        notebook_tools.NotebookArguments,
    ),
    Tool(
        "create_notebook",
        "Create notebook",
        "Create a Marimo notebook from a template or source code. Source code is stored but not run.",
        (NOTEBOOK_READ, NOTEBOOK_WRITE),
        notebook_tools.create_notebook,
        notebook_tools.CreateNotebookArguments,
        read_only=False,
    ),
    Tool(
        "update_notebook",
        "Update notebook",
        "Update notebook metadata or source code. Source code is stored but not run.",
        (NOTEBOOK_READ, NOTEBOOK_WRITE),
        notebook_tools.update_notebook,
        notebook_tools.UpdateNotebookArguments,
        read_only=False,
    ),
    Tool(
        "delete_notebook",
        "Delete notebook",
        "Permanently delete a notebook and stop its active sessions.",
        (NOTEBOOK_READ, NOTEBOOK_WRITE),
        notebook_tools.delete_notebook,
        notebook_tools.NotebookArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "export_notebook",
        "Export notebook source",
        "Export editable notebook source, truncated at 100,000 characters.",
        (NOTEBOOK_READ,),
        notebook_tools.export_notebook,
        notebook_tools.NotebookArguments,
    ),
    Tool(
        "update_notebook_sharing",
        "Update notebook sharing",
        "Change a notebook's team visibility and team access level.",
        (NOTEBOOK_READ, NOTEBOOK_WRITE),
        notebook_tools.update_notebook_sharing,
        notebook_tools.UpdateNotebookSharingArguments,
        read_only=False,
    ),
    Tool(
        "list_notebook_shares",
        "List notebook shares",
        "List direct user shares for a notebook you manage.",
        (NOTEBOOK_READ,),
        notebook_tools.list_notebook_shares,
        notebook_tools.NotebookArguments,
    ),
    Tool(
        "grant_notebook_share",
        "Share notebook with a user",
        "Grant a user run or edit access to a notebook you manage.",
        (NOTEBOOK_READ, NOTEBOOK_WRITE),
        notebook_tools.grant_notebook_share,
        notebook_tools.GrantNotebookShareArguments,
        read_only=False,
    ),
    Tool(
        "revoke_notebook_share",
        "Revoke notebook share",
        "Revoke a direct user share from a notebook you manage.",
        (NOTEBOOK_READ, NOTEBOOK_WRITE),
        notebook_tools.revoke_notebook_share,
        notebook_tools.RevokeNotebookShareArguments,
        read_only=False,
    ),
    # API Client: Collections
    Tool(
        "list_api_client_collections",
        "List API Client collections",
        "List all API Client collections visible to this user with request counts and access levels.",
        (API,),
        api_client_tools.list_api_client_collections,
    ),
    Tool(
        "get_api_client_collection",
        "Get an API Client collection",
        "Return full details of an API Client collection: folders, variables, headers, auth defaults, and requests.",
        (API,),
        api_client_tools.get_api_client_collection,
        api_client_tools.CollectionArguments,
    ),
    Tool(
        "create_api_client_collection",
        "Create an API Client collection",
        "Create a new API Client collection for organizing requests, folders, shared headers and variables.",
        (API, API_WRITE),
        api_client_tools.create_api_client_collection,
        api_client_tools.CreateCollectionArguments,
        read_only=False,
    ),
    Tool(
        "update_api_client_collection",
        "Update an API Client collection",
        "Update an API Client collection's name, description, folders, variables, or headers.",
        (API, API_WRITE),
        api_client_tools.update_api_client_collection,
        api_client_tools.UpdateCollectionArguments,
        read_only=False,
    ),
    Tool(
        "delete_api_client_collection",
        "Delete an API Client collection",
        "Permanently delete an API Client collection and all its requests.",
        (API, API_WRITE),
        api_client_tools.delete_api_client_collection,
        api_client_tools.CollectionArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "share_api_client_collection",
        "Share an API Client collection",
        "Change the team sharing access level ('none', 'read', 'write') of an API Client collection.",
        (API, API_WRITE),
        api_client_tools.share_api_client_collection,
        api_client_tools.ShareCollectionArguments,
        read_only=False,
    ),
    # API Client: Requests
    Tool(
        "get_api_client_request",
        "Get an API Client request",
        "Return full details of a saved request: method, URL, headers, query params, auth, body, timeout and scripts.",
        (API,),
        api_client_tools.get_api_client_request,
        api_client_tools.RequestArguments,
    ),
    Tool(
        "create_api_client_request",
        "Create an API Client request",
        "Create a new HTTP request under an API Client collection.",
        (API, API_WRITE),
        api_client_tools.create_api_client_request,
        api_client_tools.CreateRequestArguments,
        read_only=False,
    ),
    Tool(
        "update_api_client_request",
        "Update an API Client request",
        "Update a saved HTTP request's configuration, parameters, headers, body, or scripts.",
        (API, API_WRITE),
        api_client_tools.update_api_client_request,
        api_client_tools.UpdateRequestArguments,
        read_only=False,
    ),
    Tool(
        "delete_api_client_request",
        "Delete an API Client request",
        "Delete a saved HTTP request from an API Client collection.",
        (API, API_WRITE),
        api_client_tools.delete_api_client_request,
        api_client_tools.RequestArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "reorder_api_client_requests",
        "Reorder API Client requests",
        "Reorder requests inside an API Client collection and optionally move them into a folder.",
        (API, API_WRITE),
        api_client_tools.reorder_api_client_requests,
        api_client_tools.ReorderRequestsArguments,
        read_only=False,
    ),
    # API Client: Environments
    Tool(
        "list_api_client_environments",
        "List API Client environments",
        "List all API Client environments visible to the user.",
        (API,),
        api_client_tools.list_api_client_environments,
    ),
    Tool(
        "get_api_client_environment",
        "Get an API Client environment",
        "Return an environment's details and variables, merging the caller's personal secret values.",
        (API,),
        api_client_tools.get_api_client_environment,
        api_client_tools.EnvironmentArguments,
    ),
    Tool(
        "create_api_client_environment",
        "Create an API Client environment",
        "Create a new API Client environment with variables and team sharing access.",
        (API, API_WRITE),
        api_client_tools.create_api_client_environment,
        api_client_tools.CreateEnvironmentArguments,
        read_only=False,
    ),
    Tool(
        "update_api_client_environment",
        "Update an API Client environment",
        "Update an API Client environment's name and variable definitions.",
        (API, API_WRITE),
        api_client_tools.update_api_client_environment,
        api_client_tools.UpdateEnvironmentArguments,
        read_only=False,
    ),
    Tool(
        "delete_api_client_environment",
        "Delete an API Client environment",
        "Delete an API Client environment.",
        (API, API_WRITE),
        api_client_tools.delete_api_client_environment,
        api_client_tools.EnvironmentArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "set_api_client_environment_secrets",
        "Set personal environment secrets",
        "Store personal secret values for an environment (stored securely per-user).",
        (API,),
        api_client_tools.set_api_client_environment_secrets,
        api_client_tools.SetEnvironmentSecretsArguments,
        read_only=False,
    ),
    Tool(
        "share_api_client_environment",
        "Share an API Client environment",
        "Change the team sharing access level ('none', 'read', 'write') of an environment.",
        (API, API_WRITE),
        api_client_tools.share_api_client_environment,
        api_client_tools.ShareEnvironmentArguments,
        read_only=False,
    ),
    # API Client: Execution & Dispatch
    Tool(
        "send_api_client_request",
        "Send an HTTP request via API Client",
        "Execute an HTTP request with variable interpolation from environments/collections, auth inheritance, and history logging. Supports tunnels and proxy routing.",
        (API,),
        api_client_tools.send_api_client_request,
        api_client_tools.SendClientRequestArguments,
        read_only=False,
        destructive=True,
        open_world=True,
    ),
    # API Client: History
    Tool(
        "list_api_client_history",
        "List API Client history",
        "List recent HTTP execution history records for the current user.",
        (API,),
        api_client_tools.list_api_client_history,
        api_client_tools.ListHistoryArguments,
    ),
    Tool(
        "get_api_client_history_entry",
        "Get an API Client history entry",
        "Return full recorded details of a past request and response from history, including headers, bodies, duration, and status.",
        (API,),
        api_client_tools.get_api_client_history_entry,
        api_client_tools.HistoryDetailArguments,
    ),
    Tool(
        "clear_api_client_history",
        "Clear API Client history",
        "Clear one specific history entry or all history entries for the current user.",
        (API, API_WRITE),
        api_client_tools.clear_api_client_history,
        api_client_tools.ClearHistoryArguments,
        read_only=False,
        destructive=True,
    ),
    # Load Testing: Projects & Files
    Tool(
        "list_loadtest_projects",
        "List load-test projects",
        "List load-test projects visible to the user.",
        (LOADTEST,),
        api_tools.list_loadtest_projects,
    ),
    Tool(
        "get_loadtest_project",
        "Get a load-test project",
        "Return one load-test project with its file tree, environments, and metadata.",
        (LOADTEST,),
        api_tools.get_loadtest_project,
        api_tools.ProjectArguments,
    ),
    Tool(
        "create_loadtest_project",
        "Create a load-test project",
        "Create a new load-test project with an optional initial script scenario.",
        (LOADTEST, API_WRITE),
        api_tools.create_loadtest_project,
        api_tools.CreateProjectArguments,
        read_only=False,
    ),
    Tool(
        "update_loadtest_project",
        "Update a load-test project",
        "Update a load-test project's name or description.",
        (LOADTEST, API_WRITE),
        api_tools.update_loadtest_project,
        api_tools.UpdateProjectArguments,
        read_only=False,
    ),
    Tool(
        "delete_loadtest_project",
        "Delete a load-test project",
        "Permanently delete a load-test project and all its script files.",
        (LOADTEST, API_WRITE),
        api_tools.delete_loadtest_project,
        api_tools.ProjectArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "get_loadtest_project_file",
        "Get a load-test project file",
        "Return the content and metadata of a file within a load-test project.",
        (LOADTEST,),
        api_tools.get_loadtest_project_file,
        api_tools.ProjectFileArguments,
    ),
    Tool(
        "save_loadtest_project_file",
        "Save a load-test project file",
        "Create or update a script, module, or data file within a load-test project.",
        (LOADTEST, API_WRITE),
        api_tools.save_loadtest_project_file,
        api_tools.SaveProjectFileArguments,
        read_only=False,
    ),
    Tool(
        "delete_loadtest_project_file",
        "Delete a load-test project file",
        "Delete a file from a load-test project.",
        (LOADTEST, API_WRITE),
        api_tools.delete_loadtest_project_file,
        api_tools.ProjectFileArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "get_loadtest_run_traces",
        "Get load-test HTTP traces & aggregate report",
        "Return View Results Tree HTTP trace entries (redacted) and per-endpoint Aggregate Report rows for a run.",
        (LOADTEST,),
        api_tools.get_loadtest_run_traces,
        api_tools.RunArguments,
    ),
    Tool(
        "get_loadtest_run_extracted",
        "Get load-test extracted records",
        "Return extracted & validated iteration rows, stats (inserted/updated/dropped), and optional formatted export (json/ndjson/csv/custom_template) for a run.",
        (LOADTEST,),
        api_tools.get_loadtest_run_extracted,
        api_tools.RunExtractedArguments,
    ),
    Tool(
        "get_loadtest_extract_config",
        "Get load-test extraction config",
        "Return the saved extraction rules, customizable output config, and safety caps for a load-test project.",
        (LOADTEST,),
        api_tools.get_loadtest_extract_config,
        api_tools.ProjectArguments,
    ),
    Tool(
        "save_loadtest_extract_config",
        "Save load-test extraction config",
        "Update extraction rules, validation, transforms, Table sink, output format, and safety caps for a load-test project.",
        (API_WRITE,),
        api_tools.save_loadtest_extract_config,
        api_tools.SaveExtractConfigArguments,
    ),
    Tool(
        "get_loadtest_aggregate_report",
        "Get load-test aggregate report",
        "Return the per-endpoint Aggregate Report (samples, RPS, errors, min/avg/p50/p90/p95/p99/max) for a run.",
        (LOADTEST,),
        api_tools.get_loadtest_aggregate_report,
        api_tools.RunArguments,
    ),
    Tool(
        "start_loadtest_run",
        "Start a load-test run",
        "Start a k6 load test on a runner, optionally with trace capture (`off`, `errors_slow`, or `debug`).",
        (LOADTEST, API_WRITE),
        api_tools.start_loadtest_run,
        api_tools.StartLoadtestRunArguments,
        read_only=False,
    ),
    Tool(
        "cancel_loadtest_run",
        "Cancel a load-test run",
        "Immediately stop a running load test.",
        (LOADTEST, API_WRITE),
        api_tools.cancel_loadtest_run,
        api_tools.RunArguments,
        read_only=False,
    ),
    Tool(
        "list_loadtest_environments",
        "List load-test environments",
        "List a load-test project's environments and variable names (secret values remain masked).",
        (LOADTEST,),
        api_tools.list_loadtest_environments,
        api_tools.ProjectArguments,
    ),
    Tool(
        "save_loadtest_environment",
        "Save a load-test environment",
        "Create or update a load-test environment and its variables/encrypted secrets.",
        (LOADTEST, API_WRITE),
        api_tools.save_loadtest_environment,
        api_tools.SaveLoadtestEnvironmentArguments,
        read_only=False,
    ),
    Tool(
        "delete_loadtest_environment",
        "Delete a load-test environment",
        "Delete a load-test environment and its stored secrets.",
        (LOADTEST, API_WRITE),
        api_tools.delete_loadtest_environment,
        api_tools.DeleteLoadtestEnvironmentArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "list_loadtest_schedules",
        "List load-test schedules",
        "List recurring k6 load-test schedules visible to the user.",
        (LOADTEST,),
        api_tools.list_loadtest_schedules,
    ),
    # Mail
    Tool(
        "send_mail",
        "Send email",
        "Send a plain-text email through the platform mail server. Recipients must be "
        "active members of your current team; replies go to your address.",
        (MAIL,),
        custom_tool_tools.send_mail,
        custom_tool_tools.SendMailArguments,
        read_only=False,
        open_world=True,
    ),
    # Custom tools management: CRUD and execution
    Tool(
        "create_custom_tool",
        "Create custom tool",
        "Create a new custom tool with optional layout AST, orchestration script, and variable schemas.",
        (CUSTOM_TOOLS,),
        custom_tool_tools.create_custom_tool,
        custom_tool_tools.CreateCustomToolArguments,
        read_only=False,
    ),
    Tool(
        "list_custom_tools",
        "List custom tools",
        "List custom tools visible to the caller (owned, team, shared, or public).",
        (CUSTOM_TOOLS,),
        custom_tool_tools.list_custom_tools,
        custom_tool_tools.ListCustomToolsArguments,
        read_only=True,
    ),
    Tool(
        "get_custom_tool",
        "Get custom tool",
        "Get custom tool details including layout AST, backend script actions, and variable definitions.",
        (CUSTOM_TOOLS,),
        custom_tool_tools.get_custom_tool,
        custom_tool_tools.GetCustomToolArguments,
        read_only=True,
    ),
    Tool(
        "update_custom_tool",
        "Update custom tool",
        "Update custom tool name, description, layout AST, backend script, or variable schemas.",
        (CUSTOM_TOOLS,),
        custom_tool_tools.update_custom_tool,
        custom_tool_tools.UpdateCustomToolArguments,
        read_only=False,
    ),
    Tool(
        "delete_custom_tool",
        "Delete custom tool",
        "Permanently delete a custom tool owned by the caller.",
        (CUSTOM_TOOLS,),
        custom_tool_tools.delete_custom_tool,
        custom_tool_tools.DeleteCustomToolArguments,
        read_only=False,
        destructive=True,
    ),
    Tool(
        "run_custom_tool",
        "Run custom tool action",
        "Execute an action in a custom tool backend script with input parameters.",
        (CUSTOM_TOOLS,),
        custom_tool_tools.run_custom_tool,
        custom_tool_tools.RunCustomToolArguments,
        read_only=False,
        open_world=True,
    ),
    # Custom tool storage: per tool and per user, inside a tool run only.
    Tool(
        "tool_storage_get",
        "Read tool storage",
        "Read a JSON value this tool stored for you.",
        (ME,),
        custom_tool_tools.tool_storage_get,
        custom_tool_tools.StorageKeyArguments,
        script_only=True,
    ),
    Tool(
        "tool_storage_put",
        "Write tool storage",
        "Store a JSON value (up to 1 MiB) for this tool and user.",
        (ME,),
        custom_tool_tools.tool_storage_put,
        custom_tool_tools.StoragePutArguments,
        read_only=False,
        script_only=True,
    ),
    Tool(
        "tool_storage_list",
        "List tool storage",
        "List keys this tool stored for you, optionally by prefix.",
        (ME,),
        custom_tool_tools.tool_storage_list,
        custom_tool_tools.StorageListArguments,
        script_only=True,
    ),
    Tool(
        "tool_storage_delete",
        "Delete tool storage",
        "Delete one key this tool stored for you.",
        (ME,),
        custom_tool_tools.tool_storage_delete,
        custom_tool_tools.StorageKeyArguments,
        read_only=False,
        destructive=True,
        script_only=True,
    ),
)

TOOLS_BY_NAME = {tool.name: tool for tool in TOOLS}


def can_discover(scopes: frozenset[str]) -> bool:
    return "mcp.discover" in scopes or "auth.me" in scopes


def visible_tools(scopes: frozenset[str]) -> list[dict[str, Any]]:
    if not can_discover(scopes):
        return []
    return [
        tool.descriptor()
        for tool in TOOLS
        if tool.allows(scopes) and not tool.script_only
    ]


def custom_tool_descriptors(ctx: ToolContext) -> list[dict[str, Any]]:
    """MCP descriptors of custom tool actions this caller may run."""
    if not ctx.actor.scopes >= CUSTOM_TOOLS or ctx.custom_tools is None:
        return []
    return [
        {
            "name": export.name,
            "description": export.description,
            "inputSchema": export.input_schema,
            "annotations": {
                "title": f"{export.tool_name} · {export.action}",
                "readOnlyHint": export.read_only,
                "destructiveHint": export.destructive,
                "openWorldHint": True,
            },
        }
        for export in ctx.custom_tools.mcp_exports(ctx.actor)
    ]


async def _call_custom_tool(
    ctx: ToolContext, name: str, arguments: object
) -> ToolResult:
    if not ctx.actor.scopes >= CUSTOM_TOOLS or ctx.custom_tools is None:
        raise TesterError("auth.invalid_request", "Unknown tool.", 400)
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        raise TesterError(
            "auth.invalid_request", "Tool arguments must be an object.", 400
        )
    result = await ctx.custom_tools.call_mcp_export(
        ctx.actor, name, cast(dict[str, Any], arguments), ctx.request_id
    )
    if result is None:
        raise TesterError("auth.invalid_request", "Unknown tool.", 400)
    if not result.get("success"):
        payload = _error(
            "custom_tools.action_failed",
            str(result.get("error") or "The action failed."),
        )
        payload["structuredContent"]["logs"] = result.get("logs", [])
        return payload
    return _result({"result": result.get("result"), "logs": result.get("logs", [])})


def _parse_arguments(tool: Tool, arguments: object) -> Any:
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        raise TesterError(
            "auth.invalid_request", "Tool arguments must be an object.", 400
        )
    if tool.arguments is None:
        if arguments:
            raise TesterError(
                "auth.invalid_request", "This tool does not accept arguments.", 400
            )
        return None
    try:
        return msgspec.convert(arguments, tool.arguments)
    except msgspec.ValidationError as exc:
        raise TesterError(
            "auth.invalid_request", f"Invalid arguments: {exc}", 400
        ) from exc


def _result(payload: Any) -> ToolResult:
    structured = msgspec.to_builtins(payload)
    return {
        "content": [{"type": "text", "text": json.dumps(structured)}],
        "isError": False,
        "structuredContent": structured,
    }


def _error(code: str, message: str, fields: dict[str, str] | None = None) -> ToolResult:
    error: dict[str, Any] = {"code": code, "message": message}
    if fields:
        error["fields"] = fields
    return {
        "content": [{"type": "text", "text": message}],
        "isError": True,
        "structuredContent": {"error": error},
    }


async def _audit(
    ctx: ToolContext, tool: str, outcome: str, code: str | None, started: float
) -> None:
    if ctx.writer is None:
        return
    actor = ctx.actor
    details = {
        "tool": tool,
        "code": code,
        "durationMs": int((time.perf_counter() - started) * 1000),
    }

    def write(conn: apsw.Connection) -> None:
        record_audit(
            conn,
            "mcp.tool.call",
            outcome,
            ctx.request_id,
            actor_user_id=actor.user_id,
            team_id=actor.team_id,
            credential=actor.credential,
            details=details,
        )

    await ctx.writer.execute_write(write)


async def call_tool(ctx: ToolContext, name: str, arguments: object) -> ToolResult:
    tool = TOOLS_BY_NAME.get(name)
    if tool is None and name.startswith("ct_"):
        return await _call_custom_tool(ctx, name, arguments)
    if tool is None or tool.script_only:
        raise TesterError("auth.invalid_request", "Unknown tool.", 400)
    started = time.perf_counter()
    if not tool.allows(ctx.actor.scopes):
        await _audit(ctx, name, "denied", "auth.forbidden", started)
        return _error(
            "auth.forbidden", f"Required scope is missing: {tool.scope_label}."
        )
    parsed = _parse_arguments(tool, arguments)
    outcome, code = "error", None
    try:
        payload = await tool.handler(ctx, parsed)
        outcome = "success"
        return _result(payload)
    except TesterError as exc:
        code = exc.code
        return _error(exc.code, exc.message, exc.fields)
    except Exception:
        logger.exception("MCP tool %s failed", name)
        code = "server.internal_error"
        return _error(code, "An internal error occurred.")
    finally:
        if ctx.cancelled:
            outcome, code = "error", "mcp.cancelled"
        await _audit(ctx, name, outcome, code, started)
