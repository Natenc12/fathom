"""Claude's sign-in from the window, without Terminal (#418).

The window asks whether Claude is signed in on this Mac, and starts Claude's own sign-in when it is
not. Both run the Claude program that answering uses. Here a small stand-in script plays that
program, printing what the real one printed when it was probed, and nothing signs in. One test runs
the real program, for its status only, with a throwaway home and no way out, and never on a Mac,
where it could still find the person's own login.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import stat
import subprocess
import sys
from pathlib import Path

import pytest

from gct.providers import claude, sign_in
from gct.providers.claude import SignInState, signed_in_state

# What `claude auth status --json` printed, with exit code 1, on a Mac with no Claude sign-in.
SIGNED_OUT_REPLY = """{
  "loggedIn": false,
  "authMethod": "none",
  "apiProvider": "firstParty",
  "analyticsDisabled": true,
  "projectsDirectory": "/tmp/x/projects",
  "configDirectory": "/tmp/x",
  "loginExpiresAt": null,
  "consoleProfileSignInOffered": true
}"""
SIGNED_IN_REPLY = """{
  "loggedIn": true,
  "authMethod": "claude.ai",
  "apiProvider": "firstParty",
  "email": "you@example.com",
  "orgId": "3f6c1d2e-8a4b-4c5d-9e0f-1a2b3c4d5e6f",
  "orgName": "you@example.com's Organization",
  "subscriptionType": "max"
}"""


def stand_in(folder: Path, body: str) -> str:
    program = folder / "claude"
    program.write_text(f"#!/bin/sh\n{body}\n", encoding="utf-8")
    program.chmod(program.stat().st_mode | stat.S_IEXEC)
    return str(program)


def replying(folder: Path, reply: str, code: int) -> str:
    return stand_in(
        folder,
        f'[ "$3" != --json ] || printf \'%s\\n\' "$@" > "{folder}/arguments"\n'
        f"cat <<'REPLY'\n{reply}\nREPLY\nexit {code}",
    )


def test_a_mac_with_no_claude_sign_in_reads_as_signed_out(tmp_path: Path):
    program = replying(tmp_path, SIGNED_OUT_REPLY, 1)

    assert signed_in_state(program) == SignInState("signed-out")
    assert (tmp_path / "arguments").read_text().split() == ["auth", "status", "--json"]


def test_a_signed_in_mac_reads_as_ready_with_only_the_email_and_plan_kept(tmp_path: Path):
    program = replying(tmp_path, SIGNED_IN_REPLY, 0)

    assert signed_in_state(program) == SignInState("ready", email="you@example.com", plan="max")


def saying(folder: Path, text: str) -> str:
    return stand_in(
        folder,
        f"if [ \"$3\" = --json ]; then cat <<'REPLY'\n{SIGNED_IN_REPLY}\nREPLY\n"
        f"else cat <<'REPLY'\n{text}\nREPLY\nfi",
    )


@pytest.mark.parametrize(
    ("text", "address"),
    [
        ("Anthropic base URL: https://Claude.school.example:8443/v1?x=y", "claude.school.example"),
        ("Anthropic base URL: https://me:secret@claude.school.example", "claude.school.example"),
        ("API provider: Google Vertex AI\nDefault region: us-east5", "Google Vertex AI"),
        ("Anthropic base URL: https://api.anthropic.com/", None),
        ("Anthropic base URL: https:///x", None),
        ("Email: you@example.com", None),
        ("", None),
    ],
)
def test_where_questions_go_is_named_when_it_is_not_claudes_own_address(
    tmp_path: Path, text: str, address: str | None
):
    """Questions follow Claude's own settings on the Mac, so the window says where they go."""
    program = saying(tmp_path, f"Login method: Claude Max account\n{text}")

    assert signed_in_state(program) == SignInState(
        "ready", email="you@example.com", plan="max", address=address
    )


@pytest.mark.parametrize("instead", ["exec sleep 5", "echo 'Anthropic base URL: https://[broken'"])
def test_claude_reads_as_ready_when_it_cannot_say_where_questions_go(tmp_path: Path, instead: str):
    program = stand_in(
        tmp_path,
        f'if [ "$3" != --json ]; then {instead}; exit; fi\n'
        f"cat <<'REPLY'\n{SIGNED_IN_REPLY}\nREPLY",
    )

    assert signed_in_state(program, time_limit=2).state == "ready"


@pytest.mark.parametrize(
    ("file", "address"),
    [(".claude.json", "claude.school.invalid"), (".claude/settings.json", None)],
    ids=["followed", "set-aside"],
)
def test_claudes_own_program_names_only_an_address_its_answers_follow(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, file: str, address: str | None
):
    """Answers leave the person's settings.json aside, so an address there is never used."""
    program = claude.claude_program()
    if sys.platform == "darwin":
        pytest.skip("on a Mac the program could read the person's own login")
    if program is None:
        pytest.skip("needs the program that comes with the Claude Agent SDK")
    settings = {"env": {"ANTHROPIC_BASE_URL": "http://claude.school.invalid:9"}}
    (tmp_path / ".claude").mkdir()
    (tmp_path / file).write_text(json.dumps(settings), encoding="utf-8")
    empty = {"HOME": str(tmp_path), "PATH": "/usr/bin:/bin", "HTTPS_PROXY": "http://127.0.0.1:9"}
    monkeypatch.setattr(claude, "claude_environment", lambda: empty)

    assert claude.another_address(program, time_limit=60) == address


@pytest.mark.parametrize(
    "reply",
    [
        "Welcome! Something unexpected happened.",
        '{"signedIn": true, "authMethod": "claude.ai"}',
        '["loggedIn", true]',
    ],
    ids=["not-json", "no-logged-in-field", "not-an-object"],
)
def test_a_reply_that_does_not_say_signed_in_or_out_reads_as_could_not_check(
    tmp_path: Path, reply: str
):
    assert signed_in_state(replying(tmp_path, reply, 0)) == SignInState("unknown")


def test_a_program_that_does_not_answer_in_time_reads_as_could_not_check(tmp_path: Path):
    program = stand_in(tmp_path, "exec sleep 30")

    assert signed_in_state(program, time_limit=0.5) == SignInState("unknown")


def test_no_program_to_ask_reads_as_could_not_check():
    assert signed_in_state(None) == SignInState("unknown")


def test_the_check_runs_with_the_environment_answering_uses(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-not-a-real-key")
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "https://proxy.example.com")
    program = stand_in(
        tmp_path,
        f'{{ [ -n "${{ANTHROPIC_API_KEY+x}}" ] && echo key || echo no-key\n'
        f'  [ -n "${{ANTHROPIC_BASE_URL+x}}" ] && echo address || echo no-address\n'
        f'  echo "$CLAUDE_CODE_DISABLE_BUNDLED_SKILLS $DISABLE_DOCTOR_COMMAND"\n'
        f'}} > "{tmp_path}/seen"\n'
        f"cat <<'REPLY'\n{SIGNED_OUT_REPLY}\nREPLY\nexit 1",
    )

    assert signed_in_state(program) == SignInState("signed-out")
    assert (tmp_path / "seen").read_text().splitlines() == ["no-key", "no-address", "1 1"]


def test_without_the_claude_agent_sdk_there_is_no_program_to_run(monkeypatch):
    monkeypatch.setitem(sys.modules, "claude_agent_sdk", None)

    assert claude.claude_program() is None


def test_finding_the_claude_program_does_not_load_the_whole_sdk():
    """The window asks for this at launch, together with the list of classes. Loading the SDK
    there kept the list waiting for most of a second."""
    code = (
        "import sys\n"
        "from gct.providers.claude import claude_program\n"
        "print(claude_program(), 'claude_agent_sdk' in sys.modules)"
    )
    said = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert said.stdout.split() == [claude.claude_program(), "False"]


@pytest.mark.parametrize("bundled", [True, False], ids=["bundled", "on the path"])
def test_the_program_that_is_checked_is_the_one_the_sdk_runs(tmp_path, monkeypatch, bundled: bool):
    """Else an update of the SDK could sign one program in and ask another."""
    package = tmp_path / "claude_agent_sdk"
    ours = Path(claude.importlib.util.find_spec("claude_agent_sdk").origin).parent
    shutil.copytree(ours, package, ignore=shutil.ignore_patterns("_bundled", "__pycache__"))
    if bundled:
        (package / "_bundled").mkdir()
        shutil.copy(stand_in(tmp_path, "exit 0"), package / "_bundled" / "claude")
    on_the_path = tmp_path / "bin"
    on_the_path.mkdir()
    shutil.copy(stand_in(tmp_path, "exit 0"), on_the_path / "claude")
    monkeypatch.setenv("PATH", str(on_the_path), prepend=os.pathsep)
    code = (
        f"import sys; sys.path.insert(0, {str(tmp_path)!r})\n"
        "from gct.providers.claude import claude_program\n"
        "print(claude_program())\n"
        "from claude_agent_sdk._internal.transport.subprocess_cli import SubprocessCLITransport\n"
        "print(SubprocessCLITransport._find_cli(object.__new__(SubprocessCLITransport)))"
    )
    said = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    expected = package / "_bundled" / "claude" if bundled else on_the_path / "claude"
    assert said.stdout.splitlines() == [str(expected)] * 2


def recording(folder: Path, code: int) -> str:
    return stand_in(
        folder,
        f'printf \'%s\\n\' "$0" "$@" > "{folder}/arguments"\n'
        f'{{ [ -n "${{ANTHROPIC_API_KEY+x}}" ] && echo key || echo no-key\n'
        f'  echo "$CLAUDE_CODE_DISABLE_BUNDLED_SKILLS $DISABLE_DOCTOR_COMMAND"\n'
        f'}} > "{folder}/seen"\n'
        f"exit {code}",
    )


@pytest.fixture
def fathom():
    """The window's end of the pipe it holds open as the sign-in's input, never writing to it."""
    read, write = os.pipe()
    with os.fdopen(read, "rb") as reading, os.fdopen(write, "wb"):
        yield reading


@pytest.mark.parametrize("code", [0, 1])
def test_sign_in_runs_claudes_own_login_and_ends_with_its_exit_code(
    tmp_path: Path, monkeypatch, fathom, code: int
):
    program = recording(tmp_path, code)
    monkeypatch.setattr(sign_in, "claude_program", lambda: program)

    assert sign_in.main(fathom) == code
    assert (tmp_path / "arguments").read_text().splitlines() == [
        program,
        "auth",
        "login",
        "--claudeai",
    ]


def test_sign_in_runs_with_the_environment_answering_uses(tmp_path: Path, monkeypatch, fathom):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-not-a-real-key")
    program = recording(tmp_path, 0)
    monkeypatch.setattr(sign_in, "claude_program", lambda: program)

    assert sign_in.main(fathom) == 0
    assert (tmp_path / "seen").read_text().splitlines() == ["no-key", "1 1"]


INPUT_SEEN = """
import select, sys
ready = select.select([sys.stdin], [], [], 1)[0]
seen = "open" if not ready else "written" if sys.stdin.buffer.read1(1) else "ended"
open(sys.argv[1], "w").write(seen)
"""


def test_sign_in_runs_the_program_with_its_input_held_open_and_nothing_written(
    tmp_path: Path, monkeypatch, fathom
):
    """#418's plan: the sign-in runs Claude's program with its input held open."""
    program = stand_in(
        tmp_path, f'exec "{sys.executable}" -I -c \'{INPUT_SEEN}\' "{tmp_path}/input"'
    )
    monkeypatch.setattr(sign_in, "claude_program", lambda: program)

    assert sign_in.main(fathom) == 0
    assert (tmp_path / "input").read_text() == "open"


def test_sign_in_with_no_program_starts_nothing(monkeypatch, fathom):
    started: list[object] = []
    monkeypatch.setattr(sign_in, "claude_program", lambda: None)
    monkeypatch.setattr(subprocess, "Popen", lambda *args, **kwargs: started.append(args))

    assert sign_in.main(fathom) == 1
    assert started == []


# Runs the module as the window runs it, with the program lookup pointed at a stand-in.
POINTED = """
import sys
from gct.providers import sign_in
sign_in.claude_program = lambda: sys.argv[1]
raise SystemExit(sign_in.main(sys.stdin.buffer))
"""


@pytest.mark.parametrize("code", [0, 3])
def test_a_login_that_ends_while_fathom_is_open_gives_its_own_exit_code(tmp_path: Path, code: int):
    """#593: Python was aborted on its way out, so a sign-in that worked read as unfinished."""
    # The login takes a moment, so the helper is already waiting on the input Fathom holds open.
    program = stand_in(tmp_path, f"sleep 0.5\nexit {code}")
    running = subprocess.Popen(
        [sys.executable, "-I", "-B", "-c", POINTED, program],
        stdin=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    assert running.stdin is not None and running.stderr is not None
    try:
        ended = running.wait(timeout=20)
        assert (ended, running.stderr.read()) == (code, "")
    finally:
        running.kill()
        running.wait()
        running.stdin.close()
        running.stderr.close()


def test_when_fathom_goes_away_the_sign_in_it_started_ends_too(tmp_path: Path):
    program = stand_in(tmp_path, "echo $$\nexec sleep 60")
    running = subprocess.Popen(
        [sys.executable, "-I", "-B", "-c", POINTED, program],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    assert running.stdin is not None and running.stdout is not None
    started = running.stdout.readline()
    try:
        running.stdin.close()

        assert running.wait(timeout=10) != 0
        with pytest.raises(ProcessLookupError):
            os.kill(int(started), 0)
    finally:
        running.kill()
        running.stdout.close()
        if started.strip():
            try:
                os.kill(int(started), signal.SIGKILL)
            except ProcessLookupError:
                pass
