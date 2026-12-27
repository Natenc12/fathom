from __future__ import annotations

import os
import re
import shutil
import stat
import tempfile
import time
from contextlib import suppress
from pathlib import Path

START = "fathom-preview-"
KEPT_FOR_SECONDS = 24 * 60 * 60
_MADE_HERE = re.compile(rf"{START}[a-z0-9_]{{8}}")


def new_folder() -> Path:
    return Path(tempfile.mkdtemp(prefix=START))


def clear_old() -> None:
    kept_since = time.time() - KEPT_FOR_SECONDS
    with suppress(OSError), os.scandir(tempfile.gettempdir()) as entries:
        for entry in entries:
            if _MADE_HERE.fullmatch(entry.name) is None:
                continue
            with suppress(OSError):
                found = entry.stat(follow_symlinks=False)
                private = stat.S_ISDIR(found.st_mode) and stat.S_IMODE(found.st_mode) == 0o700
                if private and found.st_uid == os.getuid() and found.st_mtime < kept_since:
                    shutil.rmtree(entry.path, ignore_errors=True)
