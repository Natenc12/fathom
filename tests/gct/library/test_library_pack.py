"""Packing the library file after a large delete, so the Mac gets the space back.

SQLite keeps the pages a delete empties inside the file and fills them again later. `Library.pack`
writes the file afresh without them. It rewrites the person's only copy, so most of these tests
are about what must hold when it is not worth doing, is stopped, is refused, fails or is killed.
"""

from __future__ import annotations

import hashlib
import os
import resource
import shutil
import signal
import sqlite3
import subprocess
import sys
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest

from gct.ingest.parse import ParsedUnit
from gct.ingest.pictures import PagePicture
from gct.library import Library, LibraryError
from gct.library import store as store_module
from gct.library.schema import APPLICATION_ID, VERSION
from gct.library.store import LibraryUnavailableError

MB = 1_000_000
PAGES = ["Base flow is fed by groundwater.", "Clay slows the recharge of the water table."]


def never() -> bool:
    return False


def add_file(library: Library, class_id: str, name: str, size: int) -> str:
    units = [ParsedUnit(text=t, file=name, page_or_slide=n) for n, t in enumerate(PAGES, 1)]
    original = b"%PDF-1.7 " + os.urandom(size)
    document = library.save_document(class_id, name, original, len(PAGES), units).document
    library.save_pictures(
        document.id, [PagePicture(1, 100, 130, os.urandom(5000))], {}, state="drawing"
    )
    return document.id


def after_a_delete(path: Path, *, kept: int, deleted: int) -> None:
    """Old was added first, so everything Kept has to move when its space is given back."""
    with Library(path) as library:
        old = library.create_class("Old")
        add_file(library, old.id, "old.pdf", deleted)
        new = library.create_class("Kept")
        add_file(library, new.id, "b.pdf", kept // 2)
        add_file(library, new.id, "a.pdf", kept // 2)
        library.delete_class(old.id)


def saved(path: Path) -> dict[str, list[tuple[object, ...]]]:
    connection = sqlite3.connect(path)
    tables = connection.execute(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'passages_fts_%'"
    ).fetchall()
    rows = {name: connection.execute(f"SELECT * FROM {name}").fetchall() for (name,) in tables}
    connection.close()
    return rows


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def worth_packing_from_1_mb(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(store_module, "PACK_FROM_BYTES", 1 * MB)


def test_deleting_a_large_class_and_packing_gives_its_space_back(library_path: Path):
    after_a_delete(library_path, kept=20 * MB, deleted=60 * MB)
    before = saved(library_path)
    assert library_path.stat().st_size > 80 * MB

    with Library(library_path) as library:
        assert library.pack(never) is True

    assert library_path.stat().st_size < 21 * MB
    assert saved(library_path) == before


def test_a_packed_library_is_still_a_whole_library_of_this_version(
    library_path: Path, worth_packing_from_1_mb: None
):
    after_a_delete(library_path, kept=2 * MB, deleted=4 * MB)

    with Library(library_path) as library:
        next_to_draw = library.document_to_draw()
        assert library.pack(never) is True
        assert library.check() == []
        assert library.document_to_draw() == next_to_draw
        [kept] = library.list_classes()
        library.delete_class(kept.id)
        assert library.check() == []

    assert not any(saved(library_path)[name] for name in ("documents", "pages", "passages"))
    connection = sqlite3.connect(library_path)
    stamp = [
        connection.execute(f"PRAGMA {n}").fetchone() for n in ("application_id", "user_version")
    ]
    connection.close()
    assert stamp == [(APPLICATION_ID,), (VERSION,)]
    with Library(library_path) as library:
        assert library.upgraded is None


def test_a_delete_of_a_little_over_a_tenth_of_the_file_is_worth_packing(
    library_path: Path, worth_packing_from_1_mb: None
):
    after_a_delete(library_path, kept=30 * MB, deleted=4 * MB)

    with Library(library_path) as library:
        assert library.pack(never) is True

    assert library_path.stat().st_size < 31 * MB


def test_a_delete_of_a_little_under_50_mb_leaves_the_file_as_it_is(library_path: Path):
    after_a_delete(library_path, kept=5 * MB, deleted=48 * MB)
    before = library_path.stat().st_size

    with Library(library_path) as library:
        assert library.pack(never) is True

    assert library_path.stat().st_size == before


@pytest.mark.parametrize(
    ("kept", "deleted"),
    [
        pytest.param(1 * MB, 900_000, id="under-the-amount"),
        pytest.param(30 * MB, 2 * MB, id="under-a-tenth-of-the-file"),
    ],
)
def test_a_small_delete_leaves_the_file_as_it_is_for_new_files_to_fill(
    library_path: Path, worth_packing_from_1_mb: None, kept: int, deleted: int
):
    after_a_delete(library_path, kept=kept, deleted=deleted)
    before = digest(library_path)

    with Library(library_path) as library:
        assert library.pack(never) is True

    assert digest(library_path) == before


def test_a_pack_asked_to_stop_leaves_the_file_as_it_was_and_can_be_tried_again(
    library_path: Path, worth_packing_from_1_mb: None
):
    after_a_delete(library_path, kept=2 * MB, deleted=4 * MB)
    before = digest(library_path)
    asked = iter([False] * 20)

    with Library(library_path) as library:
        assert library.pack(lambda: next(asked, True)) is False
        assert digest(library_path) == before
        assert library.pack(never) is True

    assert library_path.stat().st_size < 3 * MB


@pytest.mark.parametrize("using", ["BEGIN", "BEGIN IMMEDIATE"])
def test_a_library_another_program_is_using_is_left_alone_at_once_and_can_be_tried_again(
    library_path: Path, worth_packing_from_1_mb: None, using: str
):
    after_a_delete(library_path, kept=2 * MB, deleted=4 * MB)
    before = digest(library_path)
    other = sqlite3.connect(library_path, isolation_level=None)
    other.execute(using)
    other.execute("SELECT count(*) FROM classes").fetchone()

    with Library(library_path) as library:
        started = time.monotonic()
        assert library.pack(never) is False
        assert time.monotonic() - started < 2
        assert digest(library_path) == before
        other.close()
        assert library.pack(never) is True


def test_another_program_with_the_library_open_goes_on_using_it_after_a_pack(
    library_path: Path, worth_packing_from_1_mb: None
):
    after_a_delete(library_path, kept=2 * MB, deleted=4 * MB)

    with Library(library_path) as other, Library(library_path) as library:
        other.list_classes()
        assert library.pack(never) is True
        other.create_class("Made after")
        assert [each.name for each in library.list_classes()] == ["Kept", "Made after"]
        assert library.check() == []


def test_a_disk_without_room_for_two_copies_of_what_is_kept_is_not_filled_up(
    library_path: Path, worth_packing_from_1_mb: None, monkeypatch: pytest.MonkeyPatch
):
    after_a_delete(library_path, kept=2 * MB, deleted=4 * MB)
    before = digest(library_path)
    free = 4 * MB
    monkeypatch.setattr(shutil, "disk_usage", lambda _: SimpleNamespace(free=free))

    with Library(library_path) as library:
        with pytest.raises(LibraryUnavailableError, match="does not have enough free space"):
            library.pack(never)
        assert digest(library_path) == before
        free = 5 * MB
        assert library.pack(never) is True


def test_a_damaged_library_is_not_rewritten(
    library_path: Path, worth_packing_from_1_mb: None, damage: Callable[[Path, str], None]
):
    after_a_delete(library_path, kept=2 * MB, deleted=4 * MB)
    damage(library_path, "pages")
    before = digest(library_path)

    with Library(library_path) as library, pytest.raises(LibraryError, match="is damaged"):
        library.pack(never)

    assert digest(library_path) == before


def test_a_pack_flushes_to_the_disk_itself_and_seldom_enough_not_to_be_slow(
    library_path: Path, worth_packing_from_1_mb: None, monkeypatch: pytest.MonkeyPatch
):
    """Only macOS has this flush, so elsewhere all that can be checked is that it is asked for."""
    after_a_delete(library_path, kept=2 * MB, deleted=4 * MB)
    real = sqlite3.connect
    ran: list[str] = []

    def connect(path: Path, *, timeout: float, isolation_level: None) -> sqlite3.Connection:
        connection = real(path, timeout=timeout, isolation_level=isolation_level)
        connection.set_trace_callback(ran.append)
        return connection

    with Library(library_path) as library:
        monkeypatch.setattr(sqlite3, "connect", connect)
        assert library.pack(never) is True

    before = ran[: ran.index("VACUUM")]
    assert {"PRAGMA fullfsync = ON", "PRAGMA cache_size = -64000"} <= set(before)


@pytest.fixture(scope="module")
def large(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Large enough that a pack writes over part of the file before its own notes are complete."""
    path = tmp_path_factory.mktemp("large") / "large.sqlite3"
    after_a_delete(path, kept=80 * MB, deleted=60 * MB)
    return path


def kept_bytes(path: Path) -> int:
    """No file of a pack is longer than this except SQLite's journal, which holds the old bytes of
    every page it writes over and a few bytes more for each. So with this limit on the length of a
    file, a pack fails near the end, with much of the library already written over."""
    connection = sqlite3.connect(path)
    pages, empty, size = (
        connection.execute(f"PRAGMA {name}").fetchone()[0]
        for name in ("page_count", "freelist_count", "page_size")
    )
    connection.close()
    return (pages - empty) * size


@contextmanager
def no_file_longer_than(size: int) -> Iterator[None]:
    before = resource.getrlimit(resource.RLIMIT_FSIZE)
    resource.setrlimit(resource.RLIMIT_FSIZE, (size, before[1]))
    try:
        yield
    finally:
        resource.setrlimit(resource.RLIMIT_FSIZE, before)


def test_a_pack_that_runs_out_of_room_while_writing_the_file_puts_it_back(
    large: Path, library_path: Path
):
    shutil.copy(large, library_path)
    before = digest(library_path)

    with Library(library_path) as library:
        with no_file_longer_than(kept_bytes(library_path)), pytest.raises(LibraryError):
            library.pack(never)
        assert digest(library_path) == before
        assert library.check() == []

    assert [each.name for each in library_path.parent.iterdir()] == [library_path.name]


def test_a_pack_killed_while_writing_the_file_loses_nothing_once_the_library_is_opened(
    large: Path, library_path: Path
):
    """A crash, a power cut or a quit that would not wait: the next opening puts the file back."""
    shutil.copy(large, library_path)
    before = digest(library_path)
    killed_near_the_end = f"""
import resource, signal
from gct.library import Library
resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
most = resource.getrlimit(resource.RLIMIT_FSIZE)[1]
resource.setrlimit(resource.RLIMIT_FSIZE, ({kept_bytes(library_path)}, most))
signal.signal(signal.SIGXFSZ, signal.SIG_DFL)
Library({str(library_path)!r}).pack(lambda: False)
"""
    ended = subprocess.run([sys.executable, "-c", killed_near_the_end], check=False)
    assert ended.returncode == -signal.SIGXFSZ
    assert digest(library_path) != before

    with Library(library_path) as library:
        assert library.check() == []

    assert digest(library_path) == before
    assert [each.name for each in library_path.parent.iterdir()] == [library_path.name]
