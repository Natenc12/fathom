"""Where the search model lives by default: Fathom's folder, or the old app's if only it exists.

Source: the rename of Grounded Class Tutor to Fathom, which must not make Terminal runs download
the 91 MB model a second time.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

from gct.search import model

pytestmark = pytest.mark.skipif(sys.platform != "darwin", reason="the Application Support folders")


@pytest.fixture
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.delenv(model.MODEL_DIR_ENV, raising=False)
    monkeypatch.setattr(model, "sandbox", lambda: None)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    return tmp_path / "Library" / "Application Support"


def test_new_folder_when_neither_exists(home: Path) -> None:
    assert model.default_root() == home / "Fathom" / "models"


def test_old_folder_reused_when_only_it_exists(home: Path) -> None:
    (home / "Grounded Class Tutor" / "models").mkdir(parents=True)
    assert model.default_root() == home / "Grounded Class Tutor" / "models"


def test_new_folder_wins_when_both_exist(home: Path) -> None:
    (home / "Grounded Class Tutor" / "models").mkdir(parents=True)
    (home / "Fathom" / "models").mkdir(parents=True)
    assert model.default_root() == home / "Fathom" / "models"
