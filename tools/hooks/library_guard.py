"""Claude Code PreToolUse hook: a builder's tutor command must use a sandbox library (#318).

With `GCT_LIBRARY` unset the tutor opens the owner's own library, `~/tutor.sqlite3`, and with
`GCT_PROVIDERS` unset a command that answers makes a real Claude call on the owner's login. So this
hook refuses any part of a Bash command that runs the tutor unless that same part starts with
`GCT_LIBRARY=<an absolute path inside a checkout's .work/ folder>` and `GCT_PROVIDERS=standin`.

It does not try to follow how uv, Python or a wrapper such as `time` starts the tutor. A part counts
as running it when any of its words names it: `tutor`, a path ending in `/tutor`, or `gct.library`
(with or without `.cli`, also as `-mgct.library` or `--module=gct.library`). The one exception is a
part whose program only reads or prints text (`git`, `grep`, `rg`, `cat`, `head`, `tail`, `sed`,
`less`, `echo`, `printf`), so searching for the word still works. Refusing a command that did not
need it is accepted (#318); the refusal says what to add.

An `export` earlier in the command does not
count: when a `&&` chain fails before it, the export is skipped while a later `;` still runs the
tutor, which is how the owner's library was opened on 2026-12-06. The tutor's own `--library`
argument wins over `GCT_LIBRARY`, so every `--library` it is given (`--library x`, `--library=x`, or
any start of the name its parser accepts, such as `--lib x`) must be inside a `.work/` folder too.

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
LIBRARY_OPTION = "--library"
TUTOR_MODULE = re.compile(r"(?:^|^-m|=)gct\.library(?:\.cli)?$")
READERS = {"git", "grep", "rg", "cat", "head", "tail", "sed", "less", "echo", "printf"}
PREFIX = f"{LIBRARY}=<your sandbox>/.work/<ticket>/lib.sqlite3 {PROVIDERS}={STANDIN}"
REFUSAL = (
    "Blocked: this command runs the tutor without its own sandbox library and the stand-in model, "
    "so it could open the owner's real library (~/tutor.sqlite3) or make a real Claude call. Put "
    f"{PREFIX} (an absolute path) at the start of the same command part as the tutor; an export "
    f"earlier in the command does not count. Any --library argument must also be an absolute path "
    f"inside <your sandbox>/.work/. For example: cd <your sandbox> && {PREFIX} uv run tutor list"
)


def names_tutor(word: str) -> bool:
    """True for `tutor`, a path ending in /tutor, or the module, also as `-mgct.library` or
    `--module=gct.library`."""
    return word == "tutor" or word.endswith("/tutor") or TUTOR_MODULE.search(word) is not None


def runs_tutor(words: list[str]) -> bool:
    """True when any word names the tutor, unless the program only reads or prints text."""
    if not words or os.path.basename(words[0]) in READERS:
        return False
    return any(names_tutor(word) for word in words)


def library_arguments(arguments: list[str]) -> list[str | None]:
    """Every --library in the words, in either form or any start of the name the tutor's parser
    accepts (`--lib`); None for one with no path after it."""
    found: list[str | None] = []
    for at, word in enumerate(arguments):
        name, equals, value = word.partition("=")
        if len(name) < len("--l") or not LIBRARY_OPTION.startswith(name):
            continue
        if equals:
            found.append(value)
        else:
            found.append(arguments[at + 1] if at + 1 < len(arguments) else None)
    return found


def refused(command: str) -> bool:
    """True when some part of the command runs the tutor on a library outside a sandbox, or
    without the sandbox prefix."""
    for part in shell.split_commands(command):
        part = part.lstrip("({ \t")  # a subshell or group opens on the part it runs in
        prefix, rest = shell.take_assignments(shell.words_of(part))
        if not runs_tutor(rest):
            continue
        if not shell.in_sandbox_work(prefix.get(LIBRARY)) or prefix.get(PROVIDERS) != STANDIN:
            return True
        if not all(shell.in_sandbox_work(value) for value in library_arguments(rest)):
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
