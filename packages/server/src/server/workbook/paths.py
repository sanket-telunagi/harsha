import re
from contextlib import suppress
from pathlib import Path

from server.paths import get_data_dir


def team_workbook_db_path(team_id: str) -> Path:
    safe = team_id.replace("/", "").replace("\\", "").replace("..", "")
    return get_data_dir() / "teams" / safe / "workbook.sqlite3"


_UUID7 = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
)


def private_workbook_db_path(owner_user_id: str, database_id: str) -> Path:
    if not _UUID7.fullmatch(owner_user_id) or not _UUID7.fullmatch(database_id):
        raise ValueError("Invalid private workbook database identifier.")
    owner_dir = get_data_dir() / "users" / owner_user_id / "databases"
    owner_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    with suppress(OSError):
        owner_dir.chmod(0o700)
    return owner_dir / f"{database_id}.sqlite3"


def get_user_database_storage_bytes(owner_user_id: str) -> int:
    if not _UUID7.fullmatch(owner_user_id):
        return 0
    owner_dir = get_data_dir() / "users" / owner_user_id / "databases"
    if not owner_dir.exists():
        return 0
    total = 0
    for p in owner_dir.rglob("*"):
        if p.is_file():
            with suppress(OSError):
                total += p.stat().st_size
    return total


def get_database_file_size_bytes(db_path: Path) -> int:
    total = 0
    for suffix in ("", "-wal", "-shm"):
        p = Path(f"{db_path}{suffix}")
        if p.exists():
            with suppress(OSError):
                total += p.stat().st_size
    return total


def remove_private_workbook_db_files(owner_user_id: str, database_id: str) -> None:
    import gc
    import time

    from server.workbook.engine import close_workbook_connection

    db_path = private_workbook_db_path(owner_user_id, database_id)
    close_workbook_connection(db_path)
    gc.collect()

    for suffix in ("", "-wal", "-shm"):
        p = Path(f"{db_path}{suffix}")
        if p.exists():
            for _ in range(5):
                try:
                    p.unlink(missing_ok=True)
                    break
                except OSError:
                    gc.collect()
                    time.sleep(0.05)
