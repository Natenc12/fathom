"""The search model download, run through a real shell from a copy of a git worktree.

Source: the owner's choice to build the model-folder rule into the app and retire the Claude Code
hook that did this job (tools/hooks/model_dir_guard.py, removed with its 21 tests; see git
history). Each test below names the hook case(s) it replaces. Nothing is
downloaded: an allowed folder shows up as the fetch failing at a dead proxy, a refused one as the
app's refusal. The shell gets a scratch HOME; the cases that depend on the account's real home
folder (the owner's app folder, a folder in home) are in test_model_folder_refusal.py, which
points the app at a fake home.

Hook cases with no test here, because the app never sees the command text (the hook's own
scope, retired with it): the three commands that do not mention the model, and the non-Bash tool.
Two differences from the hook stay, each pinned below: a folder outside the home folder (such as
/tmp) is allowed, and a relative folder is judged by where the shell's folder puts it.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

import gct

REFUSED = ("GCT_MODEL_DIR is not set", "which is not a folder inside the .work folder")
FETCH_ATTEMPT = "urlopen error"
RUN = f'"{sys.executable}" -m gct.search.model'


@pytest.fixture(scope="module")
def worktree(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """A copy of the gct package in a folder with a .git file, as a git worktree has."""
    root = tmp_path_factory.mktemp("worktree")
    shutil.copytree(
        Path(gct.__file__).parent,
        root / "src" / "gct",
        ignore=shutil.ignore_patterns("__pycache__"),
    )
    (root / ".git").write_text("gitdir: elsewhere\n")
    (root / ".work").mkdir()
    (root.parent / "scratch-home").mkdir(exist_ok=True)
    return root


def shell(worktree: Path, command: str) -> subprocess.CompletedProcess[str]:
    dead = "http://127.0.0.1:9"
    env = {
        "PATH": os.environ["PATH"],
        "HOME": str(worktree.parent / "scratch-home"),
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
    assert_allowed(shell(worktree, f'GCT_MODEL_DIR="{inside}" {RUN}'))


@pytest.mark.parametrize(
    "setting",
    [
        'export GCT_MODEL_DIR="{m}" && ',
        'GCT_MODEL_DIR="{m}"; export GCT_MODEL_DIR; ',
        'env GCT_MODEL_DIR="{m}" ',
    ],
)
def test_other_ways_of_setting_it_in_the_same_command(worktree: Path, setting: str) -> None:
    """Hook: the three other ways of setting it in the same command."""
    inside = worktree / ".work" / "204" / "models"
    assert_allowed(shell(worktree, setting.format(m=inside) + RUN))


def test_a_blank_folder_is_refused(worktree: Path) -> None:
    """Hook: the empty value. The home-folder values are in test_model_folder_refusal.py."""
    assert_refused(shell(worktree, f'GCT_MODEL_DIR="" {RUN}'))


@pytest.mark.parametrize(
    "command",
    [
        'GCT_MODEL_DIR="{m}" true && {run}',
        'GCT_MODEL_DIR="{m}"; {run}',
        'export GCT_MODEL_DIR="{m}"; GCT_MODEL_DIR="{w}/models"; {run}',
        'export GCT_MODEL_DIR="{m}"; unset GCT_MODEL_DIR; {run}',
    ],
)
def test_a_setting_that_does_not_reach_the_download_is_refused(
    worktree: Path, command: str
) -> None:
    """Hook: set for a different command, set but not exported, changed to a worktree folder after
    export, and unset before the download. The real shell decides what the download sees."""
    inside = worktree / ".work" / "204" / "models"
    assert_refused(shell(worktree, command.format(m=inside, w=worktree, run=RUN)))


@pytest.mark.parametrize(
    "value",
    [
        "{w}/models",
        "{w}/.work/../models",
        "{w}/elsewhere/.work/models",
        "{w}/.work",
    ],
)
def test_a_folder_in_the_worktree_outside_work_is_refused(worktree: Path, value: str) -> None:
    """Hook: the .work folder itself, a climb out of .work, a .work with no checkout beside it;
    and a plain folder in the worktree, which git does not ignore."""
    assert_refused(shell(worktree, f'GCT_MODEL_DIR="{value.format(w=worktree)}" {RUN}'))


def test_a_relative_folder_is_judged_where_the_shell_put_it(worktree: Path) -> None:
    """Hook: refused a relative folder because it could not know the shell's folder. The app sees
    where it lands: inside .work is allowed, a plain folder in the worktree is refused."""
    assert_allowed(shell(worktree, f'GCT_MODEL_DIR=".work/204/models" {RUN}'))
    assert_refused(shell(worktree, f'GCT_MODEL_DIR="models" {RUN}'))


def test_difference_a_folder_outside_the_home_folder_stays_allowed(worktree: Path) -> None:
    """Hook: refused /tmp (anything outside a .work folder). The app refuses the home folder and
    the worktree outside .work, and allows a folder elsewhere, as the library rule in AGENTS.md
    does for the tutor's library. Nothing in the owner's folder is reached."""
    where = worktree.parent / "gct-models-outside"
    assert_allowed(shell(worktree, f'GCT_MODEL_DIR="{where}" {RUN}'))
