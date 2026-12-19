from pathlib import Path

import apsw


def open_connection(db_path: Path) -> apsw.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = apsw.Connection(str(db_path))
    # High-Performance SQLite Pragmas
    cursor = conn.cursor()
    cursor.execute("PRAGMA trusted_schema = OFF;")
    if hasattr(conn, "config") and hasattr(apsw, "SQLITE_DBCONFIG_DEFENSIVE"):
        conn.config(apsw.SQLITE_DBCONFIG_DEFENSIVE, 1)
    cursor.execute("PRAGMA journal_mode = WAL;")
    cursor.execute("PRAGMA synchronous = NORMAL;")
    cursor.execute("PRAGMA foreign_keys = ON;")
    cursor.execute("PRAGMA busy_timeout = 5000;")
    cursor.execute("PRAGMA temp_store = MEMORY;")
    cursor.execute(
        "PRAGMA cache_size = -64000;"
    )  # 64 MB in-memory page cache (negative value = KiB)
    cursor.execute("PRAGMA mmap_size = 268435456;")  # 256 MB memory-mapped I/O
    cursor.execute("PRAGMA threads = 4;")  # Enable multi-threaded worker threads
    return conn
