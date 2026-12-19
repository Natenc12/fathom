"""The search model download refuses to reach the owner's own folder from a git worktree.

Source: AGENTS.md ("Never open `~/tutor.sqlite3`, the owner's real library", and the rule that
the tutor's scratch folders stay inside the worktree) and the owner's choice to build the
model-folder rule into the app. The worktree and the home folder are real folders under tmp_path,
the worktree inside the home folder as real ones are; only the place `gct.sandbox` thinks the code
lives and the home it reads are pointed at them.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from gct import sandbox as sandbox_module
from gct.search import model


@pytest.fixture
def places(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, Path]:
    """(worktree, home): a worktree's .git is a file; the owner's checkout's is a folder."""
    home = tmp_path / "home"
    worktree = home / "ticket"
    (worktree / "src").mkdir(parents=True)
    (worktree / ".git").write_text("gitdir: elsewhere\n")
    monkeypatch.setattr(sandbox_module, "_CODE", worktree / "src" / "model.py")
    monkeypatch.setattr(sandbox_module, "real_home", lambda: home)
    monkeypatch.setattr(Path, "home", lambda: home)
    monkeypatch.delenv(model.MODEL_DIR_ENV, raising=False)
    return worktree, home


def test_unset_folder_is_refused_in_a_worktree(places: tuple[Path, Path]) -> None:
    worktree, _ = places
    with pytest.raises(model.ModelFolderRefusedError) as refused:
        model.default_root()
    assert f"{worktree / '.work' / 'models'}" in str(refused.value)


def test_blank_folder_is_refused_in_a_worktree(
    places: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv(model.MODEL_DIR_ENV, "")
    with pytest.raises(model.ModelFolderRefusedError):
        model.default_root()


@pytest.mark.parametrize(
    "inside", ["Library/Application Support/Fathom/models", ".work/models", "models"]
)
def test_a_folder_in_home_outside_the_worktree_is_refused(
    places: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch, inside: str
) -> None:
    _, home = places
    monkeypatch.setenv(model.MODEL_DIR_ENV, str(home / inside))
    with pytest.raises(model.ModelFolderRefusedError):
        model.default_root()


def test_the_tilde_form_of_the_home_folder_is_refused(
    places: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("HOME", str(places[1]))
    monkeypatch.setenv(model.MODEL_DIR_ENV, "~/Library/Application Support/Fathom/models")
    with pytest.raises(model.ModelFolderRefusedError):
        model.default_root()


def test_a_folder_inside_the_worktree_work_folder_is_allowed(
    places: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    worktree, _ = places
    chosen = worktree / ".work" / "grct" / "models"
    monkeypatch.setenv(model.MODEL_DIR_ENV, str(chosen))
    assert model.default_root() == chosen


def test_a_folder_outside_the_home_folder_is_allowed(
    places: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    chosen = tmp_path / "elsewhere" / "models"
    monkeypatch.setenv(model.MODEL_DIR_ENV, str(chosen))
    assert model.default_root() == chosen


def test_the_owners_own_checkout_may_use_the_default(
    places: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    worktree, home = places
    (worktree / ".git").unlink()
    (worktree / ".git").mkdir()
    monkeypatch.delenv("XDG_CACHE_HOME", raising=False)
    assert home in model.default_root().parents


def test_the_download_command_refuses_and_writes_nothing(
    places: tuple[Path, Path], capsys: pytest.CaptureFixture[str]
) -> None:
    _, home = places
    assert model.main() == 1
    assert "GCT_MODEL_DIR is not set" in capsys.readouterr().err
    assert [each.name for each in home.iterdir()] == ["ticket"]
    assert sorted(each.name for each in (home / "ticket").iterdir()) == [".git", "src"]


def test_the_missing_model_report_does_not_raise_in_a_worktree(places: tuple[Path, Path]) -> None:
    assert model.problem() is not None


@pytest.mark.parametrize("inside", ["models", ".work", ".work/../models", "elsewhere/.work/models"])
def test_a_folder_in_the_worktree_outside_its_work_folder_is_refused(
    places: tuple[Path, Path], monkeypatch: pytest.MonkeyPatch, inside: str
) -> None:
    worktree, _ = places
    monkeypatch.setenv(model.MODEL_DIR_ENV, str(worktree / inside))
    with pytest.raises(model.ModelFolderRefusedError):
        model.default_root()
