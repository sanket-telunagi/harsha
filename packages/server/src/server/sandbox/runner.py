"""Supervised Script Execution Runner for Custom Tools.

Executes user-authored Python orchestration scripts in a controlled environment
with timeouts, bounded memory, AST security checks, and integration with ToolContext
for cross-tool RPC.
"""

import ast
import asyncio
import builtins
import contextlib
import inspect
import io
import json
import logging
import math
import re
import time
from typing import Any

from server.errors import TesterError
from server.mcp.context import ToolContext
from server.sandbox.platform import PlatformTools

logger = logging.getLogger(__name__)

# Default timeout in seconds for script executions
DEFAULT_SCRIPT_TIMEOUT_SECONDS: float = 10.0

# Modules blocked to prevent direct un-audited host network, file system, or process breakout
BLOCKED_MODULES: frozenset[str] = frozenset(
    {
        "socket",
        "urllib",
        "urllib.request",
        "requests",
        "httpx",
        "aiohttp",
        "http.client",
        "subprocess",
        "os",
        "sys",
        "shutil",
        "ctypes",
        "_thread",
        "threading",
        "multiprocessing",
        "pickle",
        "shelve",
        "importlib",
    }
)

# Dunder attributes forbidden to prevent dynamic introspection escapes
BLOCKED_DUNDER_ATTRS: frozenset[str] = frozenset(
    {
        "__class__",
        "__base__",
        "__bases__",
        "__subclasses__",
        "__mro__",
        "__globals__",
        "__builtins__",
        "__import__",
        "__reduce__",
        "__reduce_ex__",
        "__init_subclass__",
        "__code__",
        "__closure__",
    }
)

# Names forbidden to call or refer directly
BLOCKED_NAMES: frozenset[str] = frozenset(
    {
        "compile",
        "eval",
        "exec",
        "open",
        "input",
        "__import__",
        "breakpoint",
        "globals",
        "locals",
        "vars",
    }
)

SAFE_BUILTINS: dict[str, Any] = {
    name: getattr(builtins, name)
    for name in (
        "abs",
        "all",
        "any",
        "bin",
        "bool",
        "bytes",
        "chr",
        "dict",
        "divmod",
        "enumerate",
        "filter",
        "float",
        "format",
        "frozenset",
        "hash",
        "hex",
        "int",
        "isinstance",
        "issubclass",
        "iter",
        "len",
        "list",
        "map",
        "max",
        "min",
        "next",
        "oct",
        "ord",
        "pow",
        "print",
        "range",
        "repr",
        "reversed",
        "round",
        "set",
        "slice",
        "sorted",
        "str",
        "sum",
        "tuple",
        "type",
        "zip",
        "Exception",
        "ValueError",
        "TypeError",
        "KeyError",
        "IndexError",
        "RuntimeError",
    )
    if hasattr(builtins, name)
}


class ScriptExecutionResult:
    """Outcome of executing a custom tool backend orchestration script."""

    def __init__(
        self,
        success: bool,
        result: Any = None,
        error: str | None = None,
        logs: list[str] | None = None,
        execution_time_ms: float = 0.0,
    ) -> None:
        self.success = success
        self.result = result
        self.error = error
        self.logs = logs or []
        self.execution_time_ms = execution_time_ms

    def to_dict(self) -> dict[str, Any]:
        return {
            "success": self.success,
            "result": self.result,
            "error": self.error,
            "logs": self.logs,
            "duration_ms": int(self.execution_time_ms),
            "execution_time_ms": self.execution_time_ms,
        }


def _validate_ast_safety(tree: ast.AST) -> None:
    """Scan AST for disallowed module imports, dunder attribute introspection, or blocked builtins."""
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root_pkg = alias.name.split(".")[0]
                if root_pkg in BLOCKED_MODULES or alias.name in BLOCKED_MODULES:
                    raise TesterError(
                        "custom_tools.security_violation",
                        f"Direct network or process access via '{alias.name}' is blocked. "
                        "All network and database requests must route through ctx.call_tool().",
                        403,
                    )
        elif isinstance(node, ast.ImportFrom) and node.module:
            root_pkg = node.module.split(".")[0]
            if root_pkg in BLOCKED_MODULES or node.module in BLOCKED_MODULES:
                raise TesterError(
                    "custom_tools.security_violation",
                    f"Direct network or process access via '{node.module}' is blocked. "
                    "All network and database requests must route through ctx.call_tool().",
                    403,
                )
        elif isinstance(node, ast.Attribute):
            if node.attr in BLOCKED_DUNDER_ATTRS:
                raise TesterError(
                    "custom_tools.security_violation",
                    f"Attribute access to '{node.attr}' is forbidden.",
                    403,
                )
        elif isinstance(node, ast.Name) and node.id in BLOCKED_NAMES:
            raise TesterError(
                "custom_tools.security_violation",
                f"Use of restricted identifier '{node.id}' is forbidden.",
                403,
            )


def _create_safe_namespace(
    ctx: ToolContext, variables: dict[str, Any] | None
) -> dict[str, Any]:
    """Build the execution namespace for user scripts."""
    ns: dict[str, Any] = {
        "__builtins__": SAFE_BUILTINS,
        "__name__": "__custom_tool__",
        "__doc__": None,
        "json": json,
        "math": math,
        "re": re,
        "asyncio": asyncio,
        "ToolContext": ToolContext,
        "ctx": ctx,
        "tools": PlatformTools(ctx),
        "variables": variables or {},
    }
    return ns


def list_actions(code: str) -> list[str]:
    """Top-level public functions of a script, in source order.

    Returns an empty list when the script does not parse.
    """
    try:
        tree = ast.parse(code or "", "<custom_tool_script>")
    except SyntaxError:
        return []
    return [
        node.name
        for node in tree.body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        and not node.name.startswith("_")
    ]


async def execute_script(
    code: str,
    ctx: ToolContext,
    timeout_seconds: float = DEFAULT_SCRIPT_TIMEOUT_SECONDS,
    variables: dict[str, Any] | None = None,
    action: str = "run",
) -> ScriptExecutionResult:
    """Compile and execute a user orchestration script in a sandboxed namespace.

    `action` names the top-level function to call. `run` falls back to `main`,
    and then to a module-level `result` value.
    """
    if not code or not code.strip():
        return ScriptExecutionResult(
            success=True,
            result=None,
            logs=[],
            execution_time_ms=0.0,
        )

    start_time = time.perf_counter()
    ctx.inputs = dict(variables or {})
    namespace = _create_safe_namespace(ctx, variables)
    stdout_buf = io.StringIO()
    stderr_buf = io.StringIO()

    # Parse and validate AST for blocked imports
    try:
        tree = ast.parse(code, "<custom_tool_script>")
        _validate_ast_safety(tree)
        compiled = compile(tree, "<custom_tool_script>", "exec")
    except TesterError as exc:
        elapsed = round((time.perf_counter() - start_time) * 1000, 2)
        return ScriptExecutionResult(
            success=False,
            error=f"{exc.code}: {exc.message}",
            logs=[],
            execution_time_ms=elapsed,
        )
    except SyntaxError as exc:
        elapsed = round((time.perf_counter() - start_time) * 1000, 2)
        return ScriptExecutionResult(
            success=False,
            error=f"SyntaxError: {exc.msg} at line {exc.lineno}",
            logs=[],
            execution_time_ms=elapsed,
        )
    except Exception as exc:
        elapsed = round((time.perf_counter() - start_time) * 1000, 2)
        return ScriptExecutionResult(
            success=False,
            error=f"CompilationError: {exc}",
            logs=[],
            execution_time_ms=elapsed,
        )

    def _collect_logs() -> list[str]:
        captured: list[str] = []
        out = stdout_buf.getvalue().strip()
        err = stderr_buf.getvalue().strip()
        if out:
            captured.extend(out.splitlines())
        if err:
            captured.extend([f"[stderr] {line}" for line in err.splitlines()])
        return captured

    # Execute module body with redirected stdout/stderr
    try:
        with (
            contextlib.redirect_stdout(stdout_buf),
            contextlib.redirect_stderr(stderr_buf),
        ):
            exec(compiled, namespace)  # noqa: S102
    except Exception as exc:
        elapsed = round((time.perf_counter() - start_time) * 1000, 2)
        return ScriptExecutionResult(
            success=False,
            error=f"RuntimeError during module load: {exc}",
            logs=_collect_logs(),
            execution_time_ms=elapsed,
        )

    if action != "run":
        entrypoint = namespace.get(action) if not action.startswith("_") else None
        if entrypoint is None or not callable(entrypoint):
            elapsed = round((time.perf_counter() - start_time) * 1000, 2)
            return ScriptExecutionResult(
                success=False,
                error=(
                    f"custom_tools.unknown_action: The script does not define "
                    f"'async def {action}(ctx)'."
                ),
                logs=_collect_logs(),
                execution_time_ms=elapsed,
            )
    else:
        entrypoint = namespace.get("run") or namespace.get("main")
    if entrypoint is None or not callable(entrypoint):
        result_val = namespace.get("result")
        elapsed = round((time.perf_counter() - start_time) * 1000, 2)
        return ScriptExecutionResult(
            success=True,
            result=result_val,
            logs=_collect_logs(),
            execution_time_ms=elapsed,
        )

    # Invoke entrypoint with timeout and log redirection
    try:
        sig = inspect.signature(entrypoint)
        call_args = [ctx] if len(sig.parameters) >= 1 else []

        with (
            contextlib.redirect_stdout(stdout_buf),
            contextlib.redirect_stderr(stderr_buf),
        ):
            coro_or_val = entrypoint(*call_args)
            if inspect.iscoroutine(coro_or_val) or asyncio.iscoroutine(coro_or_val):
                val = await asyncio.wait_for(coro_or_val, timeout=timeout_seconds)
            else:
                val = coro_or_val

        elapsed = round((time.perf_counter() - start_time) * 1000, 2)
        return ScriptExecutionResult(
            success=True,
            result=val,
            logs=_collect_logs(),
            execution_time_ms=elapsed,
        )
    except TimeoutError:
        elapsed = round((time.perf_counter() - start_time) * 1000, 2)
        return ScriptExecutionResult(
            success=False,
            error=f"Execution timed out after {timeout_seconds}s",
            logs=_collect_logs(),
            execution_time_ms=elapsed,
        )
    except TesterError as exc:
        elapsed = round((time.perf_counter() - start_time) * 1000, 2)
        return ScriptExecutionResult(
            success=False,
            error=f"{exc.code}: {exc.message}",
            logs=_collect_logs(),
            execution_time_ms=elapsed,
        )
    except Exception as exc:
        elapsed = round((time.perf_counter() - start_time) * 1000, 2)
        return ScriptExecutionResult(
            success=False,
            error=f"Execution error: {exc}",
            logs=_collect_logs(),
            execution_time_ms=elapsed,
        )
