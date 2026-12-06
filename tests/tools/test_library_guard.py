"""The hook that keeps builders' tutor commands on a sandbox library, tools/hooks/library_guard.py.

Each test runs the script as Claude Code does: hook JSON on standard input, the decision in the
exit code (2 refuses, with the message on standard error). Nothing here runs the tutor.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "tools" / "hooks" / "library_guard.py"
PREFIX = "GCT_LIBRARY=<your sandbox>/.work/<ticket>/lib.sqlite3 GCT_PROVIDERS=standin"


@pytest.fixture
def sandbox(tmp_path: Path) -> Path:
    """A checkout: a folder with a .git beside its .work/ (a worktree's .git is a file)."""
    root = tmp_path / "t310"
    (root / ".work" / "310").mkdir(parents=True)
    (root / ".git").write_text("gitdir: elsewhere\n")
    return root


@pytest.fixture
def library(sandbox: Path) -> Path:
    return sandbox / ".work" / "310" / "lib.sqlite3"


def run_hook(command: str, tool: str = "Bash") -> subprocess.CompletedProcess[str]:
    payload = {
        "hook_event_name": "PreToolUse",
        "tool_name": tool,
        "tool_input": {"command": command, "description": "x"},
        "cwd": "/somewhere/else",
    }
    return subprocess.run(
        [sys.executable, "-I", str(SCRIPT)],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        check=False,
    )


def assert_refused(result: subprocess.CompletedProcess[str]) -> None:
    assert result.returncode == 2, result
    assert PREFIX in result.stderr
    assert "Any --library argument must also be an absolute path inside" in result.stderr
    assert result.stdout == ""


def assert_allowed(result: subprocess.CompletedProcess[str]) -> None:
    assert (result.returncode, result.stdout, result.stderr) == (0, "", "")


def test_refuses_the_command_the_310_builder_ran(sandbox: Path, library: Path):
    command = (
        f"cd {sandbox} && rm {sandbox}/.work/310/*.sqlite3 && export GCT_LIBRARY={library} "
        "&& export GCT_PROVIDERS=standin; uv run tutor conversations Hydrology"
    )

    result = run_hook(command)

    assert_refused(result)
    assert f"cd <your sandbox> && {PREFIX} uv run tutor list" in result.stderr


@pytest.mark.parametrize(
    "run",
    [
        "uv run tutor list",
        "uv run --extra dev tutor list",
        "tutor list",
        "uv run python -m gct.library list",
        "python3 -m gct.library list",
        ".venv/bin/tutor list",
    ],
)
def test_allows_a_tutor_command_led_by_both_settings(sandbox: Path, library: Path, run: str):
    command = f"cd {sandbox} && GCT_LIBRARY={library} GCT_PROVIDERS=standin {run} 2>&1 | tail -3"

    assert_allowed(run_hook(command))


@pytest.mark.parametrize(
    "form",
    [
        "env GCT_LIBRARY={library} GCT_PROVIDERS=standin uv run tutor list",
        "(GCT_LIBRARY={library} GCT_PROVIDERS=standin uv run tutor list)",
        "{{ GCT_LIBRARY={library} GCT_PROVIDERS=standin uv run tutor list; }}",
    ],
)
def test_allows_the_settings_through_env_or_a_group(library: Path, form: str):
    assert_allowed(run_hook(form.format(library=library)))


@pytest.mark.parametrize(
    "run",
    [
        "uv run tutor list",
        "uv run --extra dev tutor list",
        "tutor list",
        "uv run python -m gct.library list",
        "python3 -m gct.library list",
        "python -mgct.library list",
        ".venv/bin/tutor list",
        "(tutor list)",
        "{ tutor list; }",
    ],
)
def test_refuses_every_way_of_running_the_tutor_bare(sandbox: Path, run: str):
    assert_refused(run_hook(f"cd {sandbox} && {run}"))


def test_refuses_a_tutor_command_missing_the_library(sandbox: Path):
    assert_refused(run_hook(f"cd {sandbox} && GCT_PROVIDERS=standin uv run tutor list"))


def test_refuses_a_tutor_command_missing_the_stand_in(sandbox: Path, library: Path):
    assert_refused(run_hook(f"cd {sandbox} && GCT_LIBRARY={library} uv run tutor ask Hydrology x"))


@pytest.mark.parametrize("providers", ["claude", "Standin", "", "$GCT_PROVIDERS"])
def test_refuses_a_provider_other_than_the_stand_in(library: Path, providers: str):
    command = f"GCT_LIBRARY={library} GCT_PROVIDERS='{providers}' uv run tutor ask Hydrology x"

    assert_refused(run_hook(command))


@pytest.mark.parametrize(
    "value",
    [
        "~/tutor.sqlite3",
        "/tmp/lib.sqlite3",
        ".work/310/lib.sqlite3",  # relative: where it lands depends on the shell's folder
        "{sandbox}/.work",  # the .work/ folder itself, not a file inside it
        "{sandbox}/.work/../lib.sqlite3",  # climbs back out
        "{sandbox}/elsewhere/.work/lib.sqlite3",  # a .work/ with no checkout beside it
        "$HOME/.work/lib.sqlite3",  # only known when the shell runs it
        "",
    ],
)
def test_refuses_a_library_outside_a_sandbox_work_folder(sandbox: Path, value: str):
    value = value.format(sandbox=sandbox)
    command = f"GCT_LIBRARY='{value}' GCT_PROVIDERS=standin uv run tutor list"

    assert_refused(run_hook(command))


@pytest.mark.parametrize(
    "setting",
    [
        "export GCT_LIBRARY={library} GCT_PROVIDERS=standin && ",
        "export GCT_LIBRARY={library}; export GCT_PROVIDERS=standin; ",
        "GCT_LIBRARY={library} GCT_PROVIDERS=standin true && ",
    ],
)
def test_refuses_settings_made_on_an_earlier_part(library: Path, setting: str):
    command = setting.format(library=library) + "uv run tutor list"

    assert_refused(run_hook(command))


def test_refuses_when_only_one_of_two_tutor_parts_is_led_by_the_settings(library: Path):
    command = f"GCT_LIBRARY={library} GCT_PROVIDERS=standin uv run tutor list && uv run tutor list"

    assert_refused(run_hook(command))


@pytest.mark.parametrize(
    "command",
    [
        'uv run pytest -m "not live" -q',
        "GCT_MODEL_DIR=/x/.work/1/models GCT_REQUIRE_MODEL=1 uv run pytest -m 'not live' -q",
        "uv run python tools/drive.py",
        "uv run ruff check && uv run mypy",
        "git log --oneline -5",
        'git commit -m "tutor: list courses" -- src/gct/library/cli.py',
        "grep -rn tutor README.md",
        "uv run python -m gct.search.model",
    ],
)
def test_allows_commands_that_do_not_run_the_tutor(command: str):
    assert_allowed(run_hook(command))


def test_ignores_tools_other_than_bash():
    assert_allowed(run_hook("uv run tutor list", tool="Read"))


@pytest.mark.parametrize(
    "arguments",
    [
        "--library {outside} list",
        "--library={outside} list",
        "list --library {outside}",
        "list --library={outside}",
        "--lib {outside} list",  # the tutor's parser takes any unambiguous start of --library
        "--l={outside} list",
        "--library {inside} list --library={outside}",  # the last one given is the one used
        "list --library",  # no path: refused rather than guessed at
    ],
)
@pytest.mark.parametrize("run", ["uv run tutor", "python3 -m gct.library"])
@pytest.mark.parametrize("outside", ["~/tutor.sqlite3", "/tmp/lib.sqlite3", ".work/310/x.sqlite3"])
def test_refuses_a_library_argument_outside_a_sandbox_work_folder(
    library: Path, arguments: str, run: str, outside: str
):
    arguments = arguments.format(inside=library, outside=outside)
    command = f"GCT_LIBRARY={library} GCT_PROVIDERS=standin {run} {arguments}"

    assert_refused(run_hook(command))


@pytest.mark.parametrize("arguments", ["--library {inside} list", "list --library={inside}"])
def test_allows_a_library_argument_inside_a_sandbox_work_folder(library: Path, arguments: str):
    arguments = arguments.format(inside=library.with_name("other.sqlite3"))
    command = f"GCT_LIBRARY={library} GCT_PROVIDERS=standin uv run tutor {arguments}"

    assert_allowed(run_hook(command))


@pytest.mark.parametrize(
    "run",
    [
        "uv run -m gct.library list",
        "uv run --module gct.library list",
        "uv run --module=gct.library list",
        "uv run -m gct.library.cli list",
        "uv --directory {sandbox} run tutor list",
        "uv -q run tutor list",
        "uv run --index-url https://example.invalid/simple tutor list",
        "time uv run tutor list",
        "nohup tutor list",
        "env -i tutor list",
        "xargs tutor list",
    ],
)
def test_refuses_the_tutor_however_uv_or_a_wrapper_starts_it(sandbox: Path, run: str):
    assert_refused(run_hook(run.format(sandbox=sandbox)))


@pytest.mark.parametrize(
    "run",
    [
        "uv --directory {sandbox} run tutor --library ~/tutor.sqlite3 list",
        "uv run -m gct.library --library=/tmp/lib.sqlite3 list",
    ],
)
def test_refuses_a_library_argument_outside_however_the_tutor_is_started(
    sandbox: Path, library: Path, run: str
):
    command = f"GCT_LIBRARY={library} GCT_PROVIDERS=standin " + run.format(sandbox=sandbox)

    assert_refused(run_hook(command))


@pytest.mark.parametrize(
    "run",
    [
        "uv run -m gct.library list",
        "uv --directory {sandbox} run tutor list",
        "uv -q run tutor list",
        "uv run --index-url https://example.invalid/simple tutor list",
    ],
)
def test_allows_those_forms_led_by_both_settings(sandbox: Path, library: Path, run: str):
    command = f"GCT_LIBRARY={library} GCT_PROVIDERS=standin " + run.format(sandbox=sandbox)

    assert_allowed(run_hook(command))


@pytest.mark.parametrize(
    "command",
    [
        "grep -n tutor README.md",
        "git log --grep tutor",
        "rg -n gct.library src",
        "cat tools/hooks/library_guard.py | head -5 | tail -2",
        "sed -n 1,5p .venv/bin/tutor",
        "less src/gct/library/cli.py",
        "echo tutor",
        "printf '%s\\n' gct.library.cli",
        "/usr/bin/grep -c tutor README.md",
    ],
)
def test_allows_reading_or_printing_text_that_names_the_tutor(command: str):
    assert_allowed(run_hook(command))
