import os
import shutil
import uuid
from collections.abc import Iterator
from pathlib import Path

import pytest
from ssh_lab import SshLab


@pytest.fixture
def ssh_lab() -> Iterator[SshLab]:
    lab = SshLab()
    try:
        yield lab
    finally:
        lab.close()


@pytest.fixture(autouse=True)
def isolated_test_data(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    override = os.environ.get("TEST_SCRATCH_DIR")
    test_scratch = Path(override) if override else Path.cwd() / ".test_scratch"
    test_scratch.mkdir(parents=True, exist_ok=True)
    unique_id = str(uuid.uuid4())[:8]
    tmp_dir = test_scratch / f"test_{unique_id}"
    data_dir = tmp_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    for key in (
        "HARSHA_DATA_DIR",
        "HARSHA_DATA_KEY_FILE",
        "HARSHA_DB_PATH",
        "HARSHA_CONFIG_FILE",
        "TESTER_DB_PATH",
        "TESTER_CONFIG_FILE",
    ):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    monkeypatch.setenv("TESTER_DATA_KEY_FILE", str(tmp_dir / "data-key"))
    try:
        yield
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
