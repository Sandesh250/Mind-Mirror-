"""Shared test setup: keep runtime state out of backend/data/.

The app persists its debt counter, blame log, decision history and Q-table as
JSON files under backend/data/. Tests point all four at a temporary directory,
so every test starts from a clean state and a run never touches the working
tree.
"""
from __future__ import annotations

import atexit
import tempfile
from pathlib import Path

import pytest

from backend import config
from backend.engines import rl_agent


def _use_state_dir(set_attr, state_dir: Path) -> None:
    for name in ("DEBT_PATH", "BLAME_PATH", "HISTORY_PATH"):
        set_attr(config, name, state_dir / getattr(config, name).name)
    set_attr(rl_agent, "Q_TABLE_PATH", state_dir / rl_agent.Q_TABLE_PATH.name)
    rl_agent.reset()


# backend.main creates the history file as it is imported, which happens while
# pytest collects the test modules, before any fixture has run.
_collection_dir = tempfile.TemporaryDirectory(prefix="mindmirror-tests-")
atexit.register(_collection_dir.cleanup)
_use_state_dir(setattr, Path(_collection_dir.name))


@pytest.fixture(autouse=True)
def isolated_state(tmp_path, monkeypatch):
    """Give each test its own empty state directory and a fresh Q-table."""
    _use_state_dir(monkeypatch.setattr, tmp_path)
