from __future__ import annotations

import os
import pwd
from pathlib import Path

from gct.providers.active import CLAUDE, PROVIDERS_ENV

_CODE = Path(__file__)


def real_home() -> Path:
    return Path(pwd.getpwuid(os.getuid()).pw_dir)


def sandbox() -> Path | None:
    for folder in _CODE.resolve().parents:
        marker = folder / ".git"
        if marker.is_file():
            return folder
        if marker.exists():
            return None
    return None


def _identity(path: Path) -> tuple[int, int] | None:
    try:
        found = path.stat()
    except OSError:
        return None
    return found.st_dev, found.st_ino


def _within(target: Path, folder: Path) -> bool:
    wanted = _identity(folder)
    return wanted is not None and any(
        _identity(each) == wanted for each in (target, *target.parents)
    )


def _has_other_names(target: Path) -> bool:
    try:
        return target.stat().st_nlink > 1
    except OSError:
        return False


def library_refusal(path: Path) -> str | None:
    where = sandbox()
    if where is None or str(path) in ("", ":memory:"):
        return None
    target = path.resolve()
    if _has_other_names(target):
        reason = "that file has other names (hard links), so it may be a library outside it"
    elif _within(target, real_home()) and not _within(target, where):
        reason = "that library is in your home folder outside it"
    else:
        return None
    return (
        f"{path} was not opened: this tutor runs from the ticket sandbox {where}, and {reason}. "
        f"Use a library in {where / '.work'} instead."
    )


def claude_unrequested() -> Path | None:
    where = sandbox()
    if where is None:
        return None
    if os.environ.get(PROVIDERS_ENV, "").strip().casefold() == CLAUDE:
        return None
    return where
