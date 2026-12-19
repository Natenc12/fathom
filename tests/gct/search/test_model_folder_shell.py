"""The search model download, run through a real shell from a copy of a ticket's worktree.

Source: the owner's choice to build the model-folder rule into the app and retire
tools/hooks/model_dir_guard.py once these tests cover each of its 21 cases (tests/tools/
test_model_dir_guard.py). Each test below names its hook case(s). Nothing is downloaded: an
allowed folder shows up as the fetch failing at a dead proxy, a refused one as the app's refusal
before any write. A refusal in the home folder happens before anything is created there.

Hook cases with no test here, because the app never sees the command text (obsolete syntax
checks, the hook's own scope): the three that do not mention the model, and the non-Bash tool.
The five "outside .work" values that stay allowed are real behaviour differences, pinned below.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

import gct

REFUSED = ("GCT_MODEL_DIR is not set", "in your home folder outside the sandbox")
FETCH_ATTEMPT = "urlopen error"
RUN = f'"{sys.executable}" -m gct.search.model'


@pytest.fixture(scope="module")
def worktree(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """A copy of the gct package in a folder with a .git file, as a ticket's worktree has."""
    root = tmp_path_factory.mktemp("ticket")
    shutil.copytree(
        Path(gct.__file__).parent,
        root / "src" / "gct",
        ignore=shutil.ignore_patterns("__pycache__"),
    )
    (root / ".git").write_text("gitdir: elsewhere\n")
    (root / ".work").mkdir()
    return root


def shell(worktree: Path, command: str) -> subprocess.CompletedProcess[str]:
    dead = "http://127.0.0.1:9"
    env = {
        "PATH": os.environ["PATH"],
        "HOME": os.environ["HOME"],
        "PYTHONPATH": str(worktree / "src"),
        "GCT_PROVIDERS": "standin",
        "https_proxy": dead,
        "HTTPS_PROXY": dead,
    }
    return subprocess.run(
        ["/bin/sh", "-c", command],
        cwd=worktree,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


def assert_refused(result: subprocess.CompletedProcess[str]) -> None:
    assert result.returncode == 1, result
    assert any(words in result.stderr for words in REFUSED), result.stderr
    assert FETCH_ATTEMPT not in result.stderr


def assert_allowed(result: subprocess.CompletedProcess[str]) -> None:
    assert FETCH_ATTEMPT in result.stderr, result.stderr
    assert not any(words in result.stderr for words in REFUSED), result.stderr


def test_unset_is_refused(worktree: Path) -> None:
    """Hook: refuses the command the 204 builder ran."""
    assert_refused(shell(worktree, RUN))


def test_inside_the_work_folder_is_allowed(worktree: Path) -> None:
    """Hook: allows it with the model dir inside the sandbox work folder."""
    inside = worktree / ".work" / "204" / "models"
    assert_allowed(shell(worktree, f"GCT_MODEL_DIR={inside} {RUN}"))


@pytest.mark.parametrize(
    "setting",
    [
        "export GCT_MODEL_DIR={m} && ",
        "GCT_MODEL_DIR={m}; export GCT_MODEL_DIR; ",
        "env GCT_MODEL_DIR={m} ",
    ],
)
def test_other_ways_of_setting_it_in_the_same_command(worktree: Path, setting: str) -> None:
    """Hook: the three other ways of setting it in the same command."""
    inside = worktree / ".work" / "204" / "models"
    assert_allowed(shell(worktree, setting.format(m=inside) + RUN))


@pytest.mark.parametrize(
    "value",
    [
        "$HOME/Library/Application Support/Fathom/models",
        "$HOME/.work/models",
        "",
    ],
)
def test_the_owners_home_and_blank_are_refused(worktree: Path, value: str) -> None:
    """Hook: values ~/Library/..., $HOME/.work/models and the empty one."""
    assert_refused(shell(worktree, f'GCT_MODEL_DIR="{value}" {RUN}'))


@pytest.mark.parametrize(
    "command",
    [
        "GCT_MODEL_DIR={m} true && {run}",
        "GCT_MODEL_DIR={m}; {run}",
        "export GCT_MODEL_DIR={m}; GCT_MODEL_DIR=$HOME/models; {run}",
        "export GCT_MODEL_DIR={m}; unset GCT_MODEL_DIR; {run}",
    ],
)
def test_a_setting_that_does_not_reach_the_download_is_refused(
    worktree: Path, command: str
) -> None:
    """Hook: set for a different command, set but not exported, changed to a home folder after
    export, and unset before the download. The real shell decides what the download sees."""
    inside = worktree / ".work" / "204" / "models"
    assert_refused(shell(worktree, command.format(m=inside, run=RUN)))


@pytest.mark.parametrize(
    "value",
    [
        "/tmp/gct-models-elsewhere",
        ".work/204/models",
        "{w}/.work/../models",
        "{w}/elsewhere/.work/models",
    ],
)
def test_difference_a_folder_outside_the_home_folder_stays_allowed(
    worktree: Path, value: str
) -> None:
    """Hook: refused these (outside /tmp, a relative path, a climb out of .work, a .work with no
    checkout beside it). The app refuses only the owner's home folder, as the library does,
    because AGENTS.md allows a folder inside the worktree or outside the home folder."""
    folder = value.format(w=worktree)
    assert_allowed(shell(worktree, f'GCT_MODEL_DIR="{folder}" {RUN}'))
    shutil.rmtree("/tmp/gct-models-elsewhere", ignore_errors=True)


def test_difference_the_work_folder_itself_stays_allowed(worktree: Path) -> None:
    """Hook: refused the .work folder itself; the app allows any folder in the worktree."""
    assert_allowed(shell(worktree, f'GCT_MODEL_DIR="{worktree}/.work" {RUN}'))
