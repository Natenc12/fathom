"""Claude Code PreToolUse hook: a builder's tutor command must use a sandbox library (#318).

With `GCT_LIBRARY` unset the tutor opens the owner's own library, `~/tutor.sqlite3`, and with
`GCT_PROVIDERS` unset a command that answers makes a real Claude call on the owner's login. So this
hook refuses any part of a Bash command that runs the tutor (`tutor`, `uv run tutor`, or
`python -m gct.library`) unless that same part starts with `GCT_LIBRARY=<an absolute path inside a
checkout's .work/ folder>` and `GCT_PROVIDERS=standin`. An `export` earlier in the command does not
count: when a `&&` chain fails before it, the export is skipped while a later `;` still runs the
tutor, which is how the owner's library was opened on 2026-12-06.

Input is the hook's JSON on standard input; the command is at `tool_input.command`. A refusal
exits 2 with its message on standard error, which blocks the call and shows the message to the
agent. Anything else exits 0 with no output, which leaves the normal permission flow in charge.

It runs under whatever `python3` the Mac has, so it keeps to the standard library and to syntax
that Python 3.9 accepts. It splits commands with `model_dir_guard.py` beside it, loaded by file
path so that it loads however the hook is started.
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
_SPEC = importlib.util.spec_from_file_location(
    "model_dir_guard", os.path.join(HERE, "model_dir_guard.py")
)
assert _SPEC is not None and _SPEC.loader is not None
shell = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(shell)

LIBRARY = "GCT_LIBRARY"
PROVIDERS = "GCT_PROVIDERS"
STANDIN = "standin"
MODULE = "gct.library"
PYTHON = re.compile(r"^python[0-9.]*$")
UV_RUN_VALUE_OPTIONS = {
    "--directory",
    "--env-file",
    "--extra",
    "--group",
    "--index",
    "--package",
    "--project",
    "--python",
    "--with",
    "--with-editable",
    "--with-requirements",
    "-p",
    "-w",
}
PREFIX = f"{LIBRARY}=<your sandbox>/.work/<ticket>/lib.sqlite3 {PROVIDERS}={STANDIN}"
REFUSAL = (
    "Blocked: this command runs the tutor without its own sandbox library and the stand-in model, "
    "so it could open the owner's real library (~/tutor.sqlite3) or make a real Claude call. Put "
    f"{PREFIX} (an absolute path) at the start of the same command part as the tutor; an export "
    f"earlier in the command does not count. For example: cd <your sandbox> && {PREFIX} uv run "
    "tutor list"
)


def module_after_dash_m(words: list[str]) -> str | None:
    for at, word in enumerate(words):
        if word == "-m" and at + 1 < len(words):
            return words[at + 1]
        if word.startswith("-m") and len(word) > 2:
            return word[2:]
    return None


def after_uv_run(words: list[str]) -> list[str]:
    """The command `uv run` runs: the words after `uv run` and its own options."""
    rest = words[2:]
    while rest and rest[0].startswith("-"):
        option = rest[0]
        rest = rest[1:]
        if option == "--":
            break
        if option in UV_RUN_VALUE_OPTIONS and rest:
            rest = rest[1:]
    return rest


def runs_tutor(words: list[str]) -> bool:
    """True when these words, once their leading assignments are taken off, run the tutor."""
    if len(words) >= 2 and words[0] == "uv" and words[1] == "run":
        words = after_uv_run(words)
    if not words:
        return False
    program = os.path.basename(words[0])
    if program == "tutor":
        return True
    if PYTHON.match(program):
        module = module_after_dash_m(words[1:])
        return module is not None and (module == MODULE or module.startswith(MODULE + "."))
    return False


def refused(command: str) -> bool:
    """True when some part of the command runs the tutor without the sandbox prefix."""
    for part in shell.split_commands(command):
        part = part.lstrip("({ \t")  # a subshell or group opens on the part it runs in
        prefix, rest = shell.take_assignments(shell.words_of(part))
        if not runs_tutor(rest):
            continue
        if not shell.in_sandbox_work(prefix.get(LIBRARY)) or prefix.get(PROVIDERS) != STANDIN:
            return True
    return False


def main() -> int:
    data = json.load(sys.stdin)
    if data.get("tool_name") != "Bash":
        return 0
    command = (data.get("tool_input") or {}).get("command") or ""
    if refused(command):
        print(REFUSAL, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
