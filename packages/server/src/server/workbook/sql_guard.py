import re

MAX_SQL_LENGTH = 65_536
FORBIDDEN = re.compile(
    r"\b(attach|detach|load_extension|fts3_tokenizer|readfile|writefile|zeroblob|randomblob)\b",
    re.IGNORECASE,
)

READONLY_PRAGMAS = frozenset(
    {
        "table_info",
        "table_xinfo",
        "index_list",
        "index_info",
        "index_xinfo",
        "foreign_key_list",
        "database_list",
        "collation_list",
        "compile_options",
        "encoding",
        "page_size",
        "schema_version",
        "user_version",
        "journal_mode",
        "query_only",
        "foreign_keys",
    }
)
_PRAGMA_READ_RE = re.compile(
    r"^PRAGMA\s+(?:[A-Za-z_][A-Za-z0-9_]*\s*\.\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^=)]*\))?\s*;?\s*$",
    re.IGNORECASE,
)


def split_sql_statements(sql: str) -> list[str]:
    """Splits a multi-statement SQL script into individual executable statements,

    correctly ignoring semicolons inside string literals, quoted identifiers, and comments.
    """
    statements: list[str] = []
    current: list[str] = []
    in_single_quote = False
    in_double_quote = False
    in_line_comment = False
    in_block_comment = False

    i = 0
    n = len(sql)
    while i < n:
        c = sql[i]
        next_c = sql[i + 1] if i + 1 < n else ""

        # Line comment: -- to end of line
        if in_line_comment:
            current.append(c)
            if c == "\n":
                in_line_comment = False
            i += 1
            continue

        # Block comment: /* to */
        if in_block_comment:
            current.append(c)
            if c == "*" and next_c == "/":
                current.append(next_c)
                in_block_comment = False
                i += 2
                continue
            i += 1
            continue

        # Check comment starts
        if not in_single_quote and not in_double_quote:
            if c == "-" and next_c == "-":
                current.append(c)
                current.append(next_c)
                in_line_comment = True
                i += 2
                continue
            if c == "/" and next_c == "*":
                current.append(c)
                current.append(next_c)
                in_block_comment = True
                i += 2
                continue

        # Single-quote strings (with '' escape support)
        if c == "'" and not in_double_quote:
            if in_single_quote and next_c == "'":
                current.append("''")
                i += 2
                continue
            in_single_quote = not in_single_quote
            current.append(c)
            i += 1
            continue

        # Double-quote identifiers
        if c == '"' and not in_single_quote:
            in_double_quote = not in_double_quote
            current.append(c)
            i += 1
            continue

        # Semicolon outside strings/comments delimits statements
        if c == ";" and not in_single_quote and not in_double_quote:
            stmt = "".join(current).strip()
            if stmt:
                statements.append(stmt)
            current = []
            i += 1
            continue

        current.append(c)
        i += 1

    if in_single_quote or in_double_quote or in_block_comment:
        raise ValueError("SQL contains an unterminated string, identifier, or comment.")

    last_stmt = "".join(current).strip()
    if last_stmt:
        statements.append(last_stmt)

    return statements


def validate_workbook_sql(sql: str) -> list[str]:
    text = sql.strip()
    if not text:
        raise ValueError("SQL is empty.")
    if len(text) > MAX_SQL_LENGTH:
        raise ValueError("SQL exceeds the maximum length.")

    statements = split_sql_statements(text)
    if not statements:
        raise ValueError("SQL is empty.")

    for stmt in statements:
        if FORBIDDEN.search(stmt):
            raise ValueError("This statement uses a disallowed SQLite feature.")

    return statements


def is_read_query(sql: str) -> bool:
    # Strip leading comments and whitespace
    clean = re.sub(r"^(\s*(--[^\n]*\n|/\*[\s\S]*?\*/\s*))+", "", sql).strip()
    head = clean.lstrip("(").strip().upper()
    if head.startswith("PRAGMA"):
        match = _PRAGMA_READ_RE.match(clean)
        return bool(match and match.group(1).lower() in READONLY_PRAGMAS)
    return head.startswith(("SELECT", "WITH", "EXPLAIN"))
