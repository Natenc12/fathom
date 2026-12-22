"""Start Claude's own sign-in for the desktop window (#418), without Terminal.

The window's main process runs `python -m gct.providers.sign_in` with its input held open and its
output discarded. This runs the Claude program that answering uses, `auth login --claudeai`, with
the same environment, so the sign-in lands where answering reads it. That program opens Claude's
sign-in page in the browser and exits 0 once the person has signed in; its exit code is ours.
"""

from __future__ import annotations

import subprocess
import sys
import threading
from typing import BinaryIO

from gct.providers.claude import claude_environment, claude_program

NOT_STARTED = 1


def main(fathom: BinaryIO) -> int:
    program = claude_program()
    if program is None:
        return NOT_STARTED
    try:
        # Its input stays an open pipe nobody writes to: the program waits on it for a pasted
        # code, and an end of file there does not end it.
        child = subprocess.Popen(
            [program, "auth", "login", "--claudeai"],
            stdin=subprocess.PIPE,
            env=claude_environment(),
        )
    except OSError:
        return NOT_STARTED
    threading.Thread(target=_end_with_fathom, args=(fathom, child), daemon=True).start()
    return child.wait()


def _end_with_fathom(fathom: BinaryIO, child: subprocess.Popen[bytes]) -> None:
    # Fathom holds our input open and never writes to it, so its end means Fathom is gone, even
    # after a crash that sent no signal. Without this the sign-in program would wait forever.
    try:
        while fathom.read(4096):
            pass
    except OSError, ValueError:
        pass
    child.terminate()


if __name__ == "__main__":
    raise SystemExit(main(sys.stdin.buffer))
