"""Strict single-statement SQL read-only validator for database connections."""

from __future__ import annotations

from server.errors import TesterError

_ALLOWED_READ_HEADS = frozenset(
    {"SELECT", "WITH", "SHOW", "EXPLAIN", "DESCRIBE", "DESC", "VALUES", "TABLE"}
)

_FORBIDDEN_KEYWORDS = frozenset(
    {
        "INSERT",
        "UPDATE",
        "DELETE",
        "MERGE",
        "UPSERT",
        "REPLACE",
        "CREATE",
        "ALTER",
        "DROP",
        "TRUNCATE",
        "RENAME",
        "GRANT",
        "REVOKE",
        "COPY",
        "CALL",
        "EXEC",
        "EXECUTE",
        "DO",
        "LOCK",
        "UNLOCK",
        "SET",
        "RESET",
        "VACUUM",
        "REINDEX",
        "CLUSTER",
        "COMMENT",
        "SECURITY",
        "IMPORT",
        "EXPORT",
        "LOAD",
        "HANDLER",
        "PURGE",
        "KILL",
        "SHUTDOWN",
        "FLUSH",
        "PREPARE",
        "DEALLOCATE",
        "ATTACH",
        "DETACH",
        "PRAGMA",
        "COMMIT",
        "ROLLBACK",
        "SAVEPOINT",
        "RELEASE",
        "BEGIN",
        "START",
        "USE",
        "OUTFILE",
        "DUMPFILE",
        "OPENROWSET",
        "OPENDATASOURCE",
        "BULK",
        "WRITETEXT",
        "UPDATETEXT",
    }
)


def _dollar_tag(sql: str, pos: int) -> str | None:
    """Match a PostgreSQL dollar-quote delimiter ($tag$ or $$) starting at pos."""
    n = len(sql)
    if pos >= n or sql[pos] != "$":
        return None
    j = pos + 1
    while j < n and (sql[j].isalnum() or sql[j] == "_"):
        j += 1
    if j < n and sql[j] == "$":
        return sql[pos : j + 1]
    return None


def _tokenize_single_statement(sql: str) -> list[str]:
    """Strip comments/literals/quoted identifiers, reject >1 statement, return uppercase words/parens."""
    tokens: list[str] = []
    statements = 0
    has_token_in_stmt = False
    i = 0
    n = len(sql)

    while i < n:
        ch = sql[i]
        nxt = sql[i + 1] if i + 1 < n else ""

        if ch.isspace():
            i += 1
            continue

        # Line comment: -- ...
        if ch == "-" and nxt == "-":
            i += 2
            while i < n and sql[i] != "\n":
                i += 1
            continue

        # Hash line comment (MySQL): # ...
        if ch == "#":
            i += 1
            while i < n and sql[i] != "\n":
                i += 1
            continue

        # Block comment /* ... */ (supports nesting)
        if ch == "/" and nxt == "*":
            depth = 1
            i += 2
            while i < n and depth > 0:
                if sql[i] == "/" and i + 1 < n and sql[i + 1] == "*":
                    depth += 1
                    i += 2
                elif sql[i] == "*" and i + 1 < n and sql[i + 1] == "/":
                    depth -= 1
                    i += 2
                else:
                    i += 1
            if depth > 0:
                raise TesterError(
                    "connection.query_failed",
                    "Statement contains an unterminated block comment.",
                    400,
                )
            continue

        # Single-quoted string literal ('...' with '' or \')
        if ch == "'":
            has_token_in_stmt = True
            i += 1
            closed = False
            while i < n:
                if sql[i] == "\\" and i + 1 < n:
                    i += 2
                    continue
                if sql[i] == "'":
                    if i + 1 < n and sql[i + 1] == "'":
                        i += 2
                        continue
                    closed = True
                    i += 1
                    break
                i += 1
            if not closed:
                raise TesterError(
                    "connection.query_failed",
                    "Statement contains an unterminated string literal.",
                    400,
                )
            continue

        # Double-quoted identifier "..." or backtick `...`
        if ch in ('"', "`"):
            has_token_in_stmt = True
            quote_char = ch
            i += 1
            closed = False
            while i < n:
                if sql[i] == quote_char:
                    if i + 1 < n and sql[i + 1] == quote_char:
                        i += 2
                        continue
                    closed = True
                    i += 1
                    break
                i += 1
            if not closed:
                raise TesterError(
                    "connection.query_failed",
                    "Statement contains an unterminated quoted identifier.",
                    400,
                )
            continue

        # T-SQL bracketed identifier [...]
        if ch == "[":
            has_token_in_stmt = True
            i += 1
            closed = False
            while i < n:
                if sql[i] == "]":
                    if i + 1 < n and sql[i + 1] == "]":
                        i += 2
                        continue
                    closed = True
                    i += 1
                    break
                i += 1
            if not closed:
                raise TesterError(
                    "connection.query_failed",
                    "Statement contains an unterminated bracketed identifier.",
                    400,
                )
            continue

        # PostgreSQL dollar-quoted string $tag$...$tag$
        if ch == "$":
            tag = _dollar_tag(sql, i)
            if tag is not None:
                has_token_in_stmt = True
                end = sql.find(tag, i + len(tag))
                if end == -1:
                    raise TesterError(
                        "connection.query_failed",
                        "Statement contains an unterminated dollar-quoted literal.",
                        400,
                    )
                i = end + len(tag)
                continue

        if ch == ";":
            if has_token_in_stmt:
                statements += 1
                has_token_in_stmt = False
            i += 1
            continue

        if has_token_in_stmt is False and statements >= 1:
            raise TesterError(
                "connection.query_failed",
                "Connection is read-only. Multiple SQL statements are not permitted.",
                400,
            )

        if ch.isalpha() or ch == "_":
            has_token_in_stmt = True
            j = i + 1
            while j < n and (sql[j].isalnum() or sql[j] == "_"):
                j += 1
            tokens.append(sql[i:j].upper())
            i = j
            continue

        has_token_in_stmt = True
        tokens.append(ch)
        i += 1

    if has_token_in_stmt:
        statements += 1
    if statements == 0 or not tokens:
        raise TesterError(
            "connection.query_failed",
            "Connection is read-only. Enter a valid read query.",
            400,
        )
    if statements > 1:
        raise TesterError(
            "connection.query_failed",
            "Connection is read-only. Multiple SQL statements are not permitted.",
            400,
        )
    return tokens


def validate_readonly_sql(statement: str) -> None:
    """Reject mutating, multi-statement, or non-read SQL statements."""
    tokens = _tokenize_single_statement(statement)
    idx = 0
    while idx < len(tokens) and tokens[idx] == "(":
        idx += 1
    if idx >= len(tokens) or tokens[idx] not in _ALLOWED_READ_HEADS:
        raise TesterError(
            "connection.query_failed",
            "Connection is read-only. Mutation statements are not permitted.",
            400,
        )

    depth = 0
    for pos, tok in enumerate(tokens):
        if tok == "(":
            depth += 1
            continue
        if tok == ")":
            depth = max(0, depth - 1)
            continue
        if tok == "INTO" and depth == 0:
            raise TesterError(
                "connection.query_failed",
                "Connection is read-only. SELECT ... INTO statements are not permitted.",
                400,
            )
        if tok in _FORBIDDEN_KEYWORDS:
            raise TesterError(
                "connection.query_failed",
                "Connection is read-only. Mutation statements are not permitted.",
                400,
            )
        if tok == "ANALYZE" and (pos == 0 or tokens[pos - 1] != "EXPLAIN"):
            raise TesterError(
                "connection.query_failed",
                "Connection is read-only. ANALYZE statements are not permitted.",
                400,
            )
