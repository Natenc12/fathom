from __future__ import annotations

import os
import re
import sqlite3
import stat
import subprocess
from collections.abc import Callable
from contextlib import closing, suppress
from datetime import datetime, timedelta
from pathlib import Path

from gct import app_folder
from gct.library.schema import APPLICATION_ID
from gct.library.store import Library, LibraryError, _transaction, keep_private
from gct.sandbox import library_refusal

OLD = "tutor.sqlite3"
NEW = f"{app_folder.IN_HOME}/{OLD}"
KEPT_FOR = timedelta(days=14)
LONGEST_LOOK = 3.0
_IN_ORDER_WRITTEN = (
    "SELECT id, id FROM classes ORDER BY rowid",
    "SELECT class_id, id FROM documents ORDER BY rowid",
)
_COPY = re.compile(r"tutor\.before-upgrade-to-v([0-9]+)(?:-[0-9]+)?\.sqlite3")
_FAILURES = (LibraryError, OSError, sqlite3.Error, subprocess.SubprocessError)


def old_place() -> Path:
    return Path.home() / OLD


def new_place() -> Path:
    return Path.home() / NEW


def current() -> Path:
    if os.path.lexists(old_place()) and not os.path.lexists(new_place()):
        return old_place()
    return new_place()


def moved_away(path: Path) -> bool:
    return path == old_place() and not os.path.lexists(path) and os.path.lexists(new_place())


def left_beside() -> Path | None:
    old, new = old_place(), new_place()
    if library_refusal(old) is None and current() == new:
        with suppress(*_FAILURES), closing(_connected(old, "mode=ro&immutable=1")) as found:
            if _number(found, "application_id") == APPLICATION_ID and not (
                new.exists() and old.samefile(new)
            ):
                return old
    return None


def opened(*, new: bool = False, timeout: float = 5.0) -> Library:
    place = current()
    if new and library_refusal(place) is None:
        with suppress(OSError):
            place.parent.mkdir(parents=True, exist_ok=True)
    try:
        library = Library(place, create=new, timeout=timeout)
    except LibraryError:
        if current() == place:
            raise
    else:
        if current() == place:
            return library
        library.close()
    return Library(current(), create=False, timeout=timeout)


def settle() -> None:
    old, new = old_place(), new_place()
    if library_refusal(old) is not None or library_refusal(new) is not None:
        return
    with suppress(*_FAILURES):
        if current() == old:
            _move(old, new)
        if not os.path.lexists(old) and _is_an_ordinary_file(new):
            for _, copy in _copies(old.parent, new, nothing_more=False):
                if not os.path.lexists(new.with_name(copy.name)):
                    with suppress(OSError):
                        copy.rename(new.with_name(copy.name))
        if current() == new and (not os.path.lexists(old) or left_beside() is not None):
            keep_private(old)


def clean_up(now: datetime, stop: Callable[[], bool]) -> bool:
    if stop():
        return False
    library = current()
    if library_refusal(library) is not None:
        return True
    try:
        spent = _spent(library, now) if _is_an_ordinary_file(library) else []
        if spent and _sound(library, stop):
            for copy in _spent(library, now):
                with suppress(OSError):
                    copy.unlink()
    except _FAILURES as failure:
        return getattr(failure, "sqlite_errorcode", None) != sqlite3.SQLITE_INTERRUPT
    return True


def _move(old: Path, new: Path) -> None:
    if not _is_an_ordinary_file(old):
        return
    with (
        closing(_connected(old, "mode=rw")) as held,
        _transaction(held, f"{old} was not moved", keep_others_out=True),
    ):
        if (
            _number(held, "application_id") == APPLICATION_ID
            and not _unfinished(old)
            and not _unfinished(new)
            and _open_only_here(old)
        ):
            new.parent.mkdir(parents=True, exist_ok=True)
            if not os.path.lexists(new):
                old.rename(new)


def _is_an_ordinary_file(path: Path) -> bool:
    return stat.S_ISREG(path.lstat().st_mode)


def _unfinished(path: Path) -> bool:
    return any(os.path.lexists(f"{path}{end}") for end in ("-journal", "-wal"))


def _open_only_here(path: Path) -> bool:
    listed = subprocess.run(
        ["lsof", "-t", str(path)],
        check=False,
        capture_output=True,
        stdin=subprocess.DEVNULL,
        text=True,
        timeout=LONGEST_LOOK,
    )
    return listed.stdout.split() == [str(os.getpid())]


def _connected(path: Path, how: str) -> sqlite3.Connection:
    return sqlite3.connect(f"{path.as_uri()}?{how}", uri=True, timeout=0, isolation_level=None)


def _number(connection: sqlite3.Connection, name: str) -> int:
    return int(connection.execute(f"PRAGMA {name}").fetchone()[0])


def _copies(folder: Path, library: Path, *, nothing_more: bool) -> list[tuple[float, Path]]:
    named = [(path, found) for path in folder.iterdir() if (found := _COPY.fullmatch(path.name))]
    if not named:
        return []
    with closing(_connected(library, "mode=ro")) as connection:
        held = {one for table in _IN_ORDER_WRITTEN for _, one in connection.execute(table)}
    copies: list[tuple[float, Path]] = []
    for path, found in named:
        with suppress(*_FAILURES):
            if _is_an_ordinary_file(path) and not _unfinished(path):
                shares, only_there = _beside_the_library(path, int(found[1]), held)
                if not only_there or (shares and not nothing_more):
                    copies.append((path.lstat().st_mtime, path))
    return sorted(copies)


def _beside_the_library(path: Path, upgraded_to: int, held: set[str]) -> tuple[bool, bool]:
    with closing(_connected(path, "mode=ro&immutable=1")) as copy:
        if (
            _number(copy, "application_id") != APPLICATION_ID
            or _number(copy, "user_version") >= upgraded_to
        ):
            return False, True
        tables = [copy.execute(table).fetchall() for table in _IN_ORDER_WRITTEN]
    from_the_library: set[str] = set()
    for rows in tables:
        last = max((at for at, (_, one) in enumerate(rows, 1) if one in held), default=0)
        from_the_library.update(class_id for class_id, _ in rows[:last])
    return bool(from_the_library), any(one not in from_the_library for one, _ in tables[0])


def _spent(library: Path, now: datetime) -> list[Path]:
    found = _copies(library.parent, library, nothing_more=True)
    copies = [each for each in found if each[0] <= now.timestamp()]
    kept_since = (now - KEPT_FOR).timestamp()
    return [path for made, path in copies if made <= kept_since or path != copies[-1][1]]


def _sound(library: Path, stop: Callable[[], bool]) -> bool:
    with Library(library, create=False), closing(_connected(library, "mode=ro")) as connection:
        connection.set_progress_handler(stop, 1)
        found: tuple[object, ...] = connection.execute("PRAGMA quick_check(1)").fetchone()
        return found == ("ok",)
