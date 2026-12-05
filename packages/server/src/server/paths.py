import os
import sys
from pathlib import Path
from typing import Any, cast

import platformdirs


def get_bundle_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPATH"):
        return Path(cast(Any, sys)._MEIPATH)
    return Path(__file__).resolve().parent.parent.parent.parent


def get_data_dir() -> Path:
    override = os.environ.get("HARSHA_DATA_DIR") or os.environ.get("TESTER_DATA_DIR")
    if override:
        return Path(override)
    if getattr(sys, "frozen", False):
        portable_data = Path(sys.executable).resolve().parent / "data"
        if portable_data.is_dir():
            return portable_data
    tester_dir = Path(platformdirs.user_data_dir("Tester", appauthor=False))
    if tester_dir.is_dir():
        return tester_dir
    return Path(platformdirs.user_data_dir("Harsha", appauthor=False))


def get_db_path() -> Path:
    override = os.environ.get("HARSHA_DB_PATH") or os.environ.get("TESTER_DB_PATH")
    if override:
        return Path(override)
    return get_data_dir() / "tester.sqlite3"


def get_config_path() -> Path:
    override = os.environ.get("HARSHA_CONFIG_FILE") or os.environ.get(
        "TESTER_CONFIG_FILE"
    )
    if override:
        return Path(override)
    return get_data_dir() / "tester.toml"


def get_tools_dir() -> Path:
    """Directory of in-tree tool packages (`<package>/tool.json`)."""
    override = os.environ.get("HARSHA_TOOLS_DIR") or os.environ.get("TESTER_TOOLS_DIR")
    if override:
        return Path(override)
    if getattr(sys, "frozen", False):
        return get_bundle_dir() / "tools"
    return Path(__file__).resolve().parents[4] / "tools"


def get_log_dir() -> Path:
    override = os.environ.get("HARSHA_LOG_DIR") or os.environ.get("TESTER_LOG_DIR")
    if override:
        return Path(override)
    return get_data_dir() / "logs"


def get_log_path() -> Path:
    return get_log_dir() / "tester.log"


def get_notebooks_dir() -> Path:
    override = os.environ.get("HARSHA_NOTEBOOKS_DIR") or os.environ.get(
        "TESTER_NOTEBOOKS_DIR"
    )
    if override:
        return Path(override)
    return get_data_dir() / "notebooks"
