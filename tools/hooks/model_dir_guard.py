"""Claude Code PreToolUse hook: the search model download must target a sandbox (#297).

`python -m gct.search.model` downloads the search model into `GCT_MODEL_DIR`, or, when that is
unset, into the owner's own app folder. A builder's shell is not prepared by its sandbox, so this
hook refuses any Bash command that mentions `gct.search.model` unless the same command sets
`GCT_MODEL_DIR` to an absolute path inside the `.work/` folder of a checkout (a folder beside a
`.git`). A value from the session's environment does not count: the command must carry it.

Input is the hook's JSON on standard input; the command is at `tool_input.command`. A refusal
exits 2 with its message on standard error, which blocks the call and shows the message to the
agent. Anything else exits 0 with no output, which leaves the normal permission flow in charge.

It runs under whatever `python3` the Mac has, so it keeps to the standard library and to syntax
that Python 3.9 accepts.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import sys

MODULE = "gct.search.model"
VARIABLE = "GCT_MODEL_DIR"
ASSIGNMENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
REFUSAL = (
    f"Blocked: this command mentions {MODULE} but does not set {VARIABLE} to a folder inside "
    "your sandbox's .work/ folder, so the search model download would write to the owner's own "
    f"app folder. Add {VARIABLE}=<your sandbox>/.work/<ticket>/models (an absolute path) to the "
    f"same command, for example: cd <your sandbox> && {VARIABLE}=<your sandbox>/.work/<ticket>"
    f"/models uv run python -m {MODULE}"
)


def split_commands(command: str) -> list[str]:
    """Split on && || ; | & and newlines, but not inside quotes, $( ... ) or 2>&1 and &>."""
    parts: list[str] = []
    buf: list[str] = []
    quote = ""
    depth = 0
    i = 0
    while i < len(command):
        ch = command[i]
        redirect_before = i > 0 and command[i - 1] in "<>"
        if ch == "\\" and quote != "'" and i + 1 < len(command):
            buf.append(command[i : i + 2])
            i += 2
            continue
        if quote:
            if ch == quote:
                quote = ""
        elif ch in "'\"":
            quote = ch
        elif command.startswith("$(", i):
            depth += 1
            buf.append("$(")
            i += 2
            continue
        elif ch == ")" and depth:
            depth -= 1
        elif depth == 0 and (command.startswith("&&", i) or command.startswith("||", i)):
            parts.append("".join(buf))
            buf = []
            i += 2
            continue
        elif depth == 0 and ch == "&" and (redirect_before or command[i + 1 : i + 2] == ">"):
            buf.append(ch)
            i += 1
            continue
        elif depth == 0 and ch in ";|&\n":
            parts.append("".join(buf))
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    parts.append("".join(buf))
    return parts


def words_of(part: str) -> list[str]:
    try:
        return shlex.split(part)
    except ValueError:
        return part.split()


def take_assignments(words: list[str]) -> tuple[dict[str, str], list[str]]:
    """Split leading NAME=value words (and an `env` running with them) from the rest."""
    found: dict[str, str] = {}
    rest = list(words)
    while rest:
        if ASSIGNMENT.match(rest[0]):
            name, value = rest[0].split("=", 1)
            found[name] = value
            rest = rest[1:]
        elif rest[0] == "env" and len(rest) > 1 and ASSIGNMENT.match(rest[1]):
            rest = rest[1:]
        else:
            break
    return found, rest


def in_sandbox_work(value: str | None) -> bool:
    """True when value is an absolute path strictly inside the .work/ folder of a checkout."""
    if not value or "$" in value or "`" in value:
        return False
    path = os.path.expanduser(value)
    if not os.path.isabs(path):
        return False
    parts = os.path.normpath(path).split(os.sep)
    if ".work" not in parts:
        return False
    at = parts.index(".work")
    if at == len(parts) - 1:
        return False
    checkout = os.sep.join(parts[:at]) or os.sep
    return os.path.exists(os.path.join(checkout, ".git"))


def refused(command: str) -> bool:
    """True when some part of the command mentions the model without a sandbox GCT_MODEL_DIR."""
    if MODULE not in command:
        return False
    shell_value: str | None = None
    exported_value: str | None = None
    for part in split_commands(command):
        prefix, rest = take_assignments(words_of(part))
        if MODULE in part:
            value = prefix[VARIABLE] if VARIABLE in prefix else exported_value
            if not in_sandbox_work(value):
                return True
        if not rest:
            if VARIABLE in prefix:
                shell_value = prefix[VARIABLE]
                if exported_value is not None:
                    exported_value = shell_value
        elif rest[0] == "export":
            for word in rest[1:]:
                if word.startswith(VARIABLE + "="):
                    shell_value = exported_value = word.split("=", 1)[1]
                elif word == VARIABLE:
                    exported_value = shell_value
        elif rest[0] == "unset" and VARIABLE in rest[1:]:
            shell_value = exported_value = None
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
