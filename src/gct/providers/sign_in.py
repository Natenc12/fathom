from __future__ import annotations

import os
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
    try:
        while os.read(fathom.fileno(), 4096):
            pass
    except OSError, ValueError:
        pass
    child.terminate()


if __name__ == "__main__":
    raise SystemExit(main(sys.stdin.buffer))
