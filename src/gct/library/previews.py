from __future__ import annotations

import os
import shutil
import stat
import tempfile
import time
from collections.abc import Callable, Iterable
from contextlib import suppress
from pathlib import Path

START = "fathom-preview-"
KEPT_FOR_SECONDS = 24 * 60 * 60


def new_folder(document_id: str) -> Path:
    return Path(tempfile.mkdtemp(prefix=f"{START}{document_id}-"))


def clear_old() -> None:
    kept_since = time.time() - KEPT_FOR_SECONDS
    _clear(lambda name, made: made < kept_since)


def clear_deleted(document_ids: Iterable[str]) -> None:
    starts = tuple(f"{START}{each}-" for each in document_ids)
    _clear(lambda name, made: name.startswith(starts))


def _clear(unwanted: Callable[[str, float], bool]) -> None:
    with suppress(OSError), os.scandir(tempfile.gettempdir()) as entries:
        for entry in entries:
            if not entry.name.startswith(START):
                continue
            with suppress(OSError):
                found = entry.stat(follow_symlinks=False)
                ours = stat.S_ISDIR(found.st_mode) and found.st_uid == os.getuid()
                if ours and unwanted(entry.name, found.st_mtime):
                    shutil.rmtree(entry.path, ignore_errors=True)
