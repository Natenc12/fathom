"""The hook that keeps the search model download inside a sandbox, tools/hooks/model_dir_guard.py.

Each test runs the script as Claude Code does: hook JSON on standard input, the decision in the
exit code (2 refuses, with the message on standard error). Nothing here runs the download.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "tools" / "hooks" / "model_dir_guard.py"
MODULE = "gct.search.model"


@pytest.fixture
def sandbox(tmp_path: Path) -> Path:
    """A checkout: a folder with a .git beside its .work/ (a worktree's .git is a file)."""
    root = tmp_path / "t204"
    (root / ".work" / "204").mkdir(parents=True)
    (root / ".git").write_text("gitdir: elsewhere\n")
    return root


def run_hook(command: str, tool: str = "Bash") -> subprocess.CompletedProcess[str]:
    payload = {
        "hook_event_name": "PreToolUse",
        "tool_name": tool,
        "tool_input": {"command": command, "description": "x"},
        "cwd": "/somewhere/else",
    }
    return subprocess.run(
        [sys.executable, str(SCRIPT)],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        check=False,
    )


def assert_refused(result: subprocess.CompletedProcess[str]) -> None:
    assert result.returncode == 2, result
    assert "GCT_MODEL_DIR=<your sandbox>/.work/<ticket>/models" in result.stderr


def assert_allowed(result: subprocess.CompletedProcess[str]) -> None:
    assert (result.returncode, result.stdout, result.stderr) == (0, "", "")


def test_refuses_the_command_the_204_builder_ran(sandbox: Path):
    assert_refused(run_hook(f"cd {sandbox} && uv run python -m gct.search.model"))


def test_allows_it_with_the_model_dir_inside_the_sandbox_work_folder(sandbox: Path):
    models = sandbox / ".work" / "204" / "models"
    command = f"cd {sandbox} && GCT_MODEL_DIR={models} uv run python -m gct.search.model"

    assert_allowed(run_hook(command))


@pytest.mark.parametrize(
    "setting",
    [
        "export GCT_MODEL_DIR={models} && ",
        "GCT_MODEL_DIR={models}; export GCT_MODEL_DIR; ",
        "env GCT_MODEL_DIR={models} ",
    ],
)
def test_allows_other_ways_of_setting_it_in_the_same_command(sandbox: Path, setting: str):
    models = sandbox / ".work" / "204" / "models"
    command = setting.format(models=models) + "uv run python -m gct.search.model 2>&1 | tail -3"

    assert_allowed(run_hook(command))


@pytest.mark.parametrize(
    "command",
    [
        'uv run pytest -m "not live" -q',
        "uv run ruff check && uv run mypy",
        "git log --oneline -5",
    ],
)
def test_allows_commands_that_do_not_mention_the_model(command: str):
    assert_allowed(run_hook(command))


def test_ignores_tools_other_than_bash():
    assert_allowed(run_hook("uv run python -m gct.search.model", tool="Read"))


@pytest.mark.parametrize(
    "value",
    [
        "~/Library/Application Support/Grounded Class Tutor/models",
        "/tmp/models",
        ".work/204/models",  # relative: where it lands depends on the shell's folder
        "{sandbox}/.work",  # the .work/ folder itself, not a folder inside it
        "{sandbox}/.work/../models",  # climbs back out
        "{sandbox}/elsewhere/.work/models",  # a .work/ with no checkout beside it
        "$HOME/.work/models",  # only known when the shell runs it
        "",
    ],
)
def test_refuses_a_model_dir_outside_a_sandbox_work_folder(sandbox: Path, value: str):
    value = value.format(sandbox=sandbox)
    command = f"GCT_MODEL_DIR='{value}' uv run python -m gct.search.model"

    assert_refused(run_hook(command))


def test_refuses_when_the_setting_belongs_to_a_different_command(sandbox: Path):
    models = sandbox / ".work" / "204" / "models"
    command = f"GCT_MODEL_DIR={models} true && uv run python -m gct.search.model"

    assert_refused(run_hook(command))


def test_refuses_when_set_but_not_exported(sandbox: Path):
    models = sandbox / ".work" / "204" / "models"

    assert_refused(run_hook(f"GCT_MODEL_DIR={models}; uv run python -m gct.search.model"))


def test_refuses_when_changed_after_export_to_a_folder_outside(sandbox: Path):
    models = sandbox / ".work" / "204" / "models"
    command = f"export GCT_MODEL_DIR={models}; GCT_MODEL_DIR=/tmp/models; uv run python -m {MODULE}"

    assert_refused(run_hook(command))


def test_refuses_when_unset_before_the_download(sandbox: Path):
    models = sandbox / ".work" / "204" / "models"
    command = f"export GCT_MODEL_DIR={models}; unset GCT_MODEL_DIR; uv run python -m {MODULE}"

    assert_refused(run_hook(command))
