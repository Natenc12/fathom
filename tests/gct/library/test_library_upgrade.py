"""Opening an older library brings it up to the current version, or leaves it exactly as it was
(#290).

There is no real format change yet, so these tests make up later versions: they add a `notes`
table at version 3 and a column to it at version 4, with the upgrade steps that get there, and
open a library the real code made at today's version.
"""

from __future__ import annotations

import errno
import io
import json
import os
import shutil
import sqlite3
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

import pytest

import gct.library.cli as cli
from gct.ingest.parse import ParsedUnit
from gct.library import (
    Library,
    LibraryError,
    NewerLibraryError,
    OutdatedLibraryError,
    OutsideSandboxError,
    UpgradeError,
    schema,
    store,
)
from gct.search.keyword import search

TODAY = schema.VERSION
NOTES_V3 = "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL) STRICT"
NOTES_V4 = (
    "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL, "
    "pinned INTEGER NOT NULL DEFAULT 0) STRICT"
)
STEP_TO_V3 = (NOTES_V3, "INSERT INTO notes (body) SELECT filename FROM documents")
STEP_TO_V4 = ("ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",)
PAGES = [
    "Hydrology studies how water moves over and under the land.",
    "The base flow of a river is the part of its flow fed by groundwater.",
]
ORIGINAL = b"%PDF-1.7 lecture-01 " + bytes(range(256)) * 8

UPGRADE_THAT_WAITS_AFTER_ITS_COPY = """
import json, sys
from gct.library import Library, LibraryError, schema

path, future = sys.argv[1], json.loads(sys.argv[2])
schema.VERSION = future["version"]
schema.STATEMENTS = (*schema.STATEMENTS, *future["tables"])
schema.UPGRADES = {future["from"]: tuple(future["step"])}
real = Library._has_expected_shape

def wait_after_the_copy(library):
    print("copied", flush=True)
    sys.stdin.readline()
    return real(library)

Library._has_expected_shape = wait_after_the_copy
try:
    with Library(path) as library:
        print(json.dumps({"copy": str(library.upgraded.copy)}), flush=True)
except LibraryError as exc:
    print(json.dumps({"error": str(exc)}), flush=True)
"""


@pytest.fixture
def future(monkeypatch: pytest.MonkeyPatch) -> Callable[..., None]:
    """Pretend the tutor is at a later version, with the given upgrade steps."""

    def become(version: int, upgrades: dict[int, tuple[str, ...]]) -> None:
        tables = {TODAY: (), TODAY + 1: (NOTES_V3,), TODAY + 2: (NOTES_V4,)}[version]
        monkeypatch.setattr(schema, "VERSION", version)
        monkeypatch.setattr(schema, "STATEMENTS", (*schema.STATEMENTS, *tables))
        monkeypatch.setattr(schema, "UPGRADES", upgrades)

    return become


@pytest.fixture
def old_library(library_path: Path) -> Path:
    """A library made by today's code, holding one class with one two-page file."""
    with Library(library_path) as library:
        hydrology = library.create_class("Hydrology")
        library.save_document(
            hydrology.id,
            "lecture-01.pdf",
            ORIGINAL,
            len(PAGES),
            [
                ParsedUnit(text=text, file="lecture-01.pdf", page_or_slide=number)
                for number, text in enumerate(PAGES, start=1)
            ],
        )
    return library_path


def _version(path: Path) -> int:
    connection = sqlite3.connect(path)
    try:
        return int(connection.execute("PRAGMA user_version").fetchone()[0])
    finally:
        connection.close()


def _contents(library: Library) -> tuple[object, ...]:
    classes = library.list_classes()
    documents = [document for found in classes for document in library.list_documents(found.id)]
    pages = [library.document_pages(document.class_id, document.id) for document in documents]
    passages = sorted(
        (passage.chunk_id, passage.text, passage.file, passage.page_or_slide)
        for found in classes
        for passage in search(library, found.id, "base flow groundwater hydrology", k=50)
    )
    connection = sqlite3.connect(library.path)
    try:
        originals = connection.execute("SELECT id, original FROM documents ORDER BY id").fetchall()
    finally:
        connection.close()
    return classes, documents, pages, passages, originals


def _siblings(path: Path) -> list[str]:
    return sorted(p.name for p in path.parent.iterdir())


def _fails_unchanged(path: Path, error: type[Exception]) -> Exception:
    before = path.read_bytes()
    siblings = _siblings(path)
    with pytest.raises(error) as raised:
        Library(path)
    assert path.read_bytes() == before
    assert _siblings(path) == siblings
    return raised.value


def test_an_older_library_is_upgraded_with_its_class_file_and_passages_kept(
    old_library: Path, future
):
    with Library(old_library) as library:
        before = _contents(library)
    assert before[3], "the made-up library should have passages to keep"

    future(TODAY + 1, {TODAY: STEP_TO_V3})
    with Library(old_library) as library:
        assert library.upgraded is not None
        assert (library.upgraded.from_version, library.upgraded.to_version) == (TODAY, TODAY + 1)
        assert _contents(library) == before
        assert library.check() == []

    assert _version(old_library) == TODAY + 1
    with Library(old_library) as library:
        assert library.upgraded is None


def test_an_upgrade_starts_only_once_the_library_is_its_owners_and_clears_what_it_drops(
    old_library: Path, future, monkeypatch
):
    old_library.chmod(0o644)
    seen = []

    def step(connection: sqlite3.Connection) -> None:
        clearing = connection.execute("PRAGMA secure_delete").fetchone()[0]
        seen.append((old_library.stat().st_mode & 0o777, clearing))

    future(TODAY + 1, {TODAY: STEP_TO_V3})
    monkeypatch.setitem(store._PYTHON_STEPS, TODAY, step)
    with Library(old_library):
        pass

    assert seen == [(0o600, 1)]


def test_the_copy_beside_the_library_is_the_file_from_before_the_upgrade(old_library: Path, future):
    before = old_library.read_bytes()
    left_by_a_crash = old_library.with_name(
        f"course.before-upgrade-to-v{TODAY + 1}.sqlite3.partial"
    )
    left_by_a_crash.touch(0o644)

    future(TODAY + 1, {TODAY: STEP_TO_V3})
    with Library(old_library) as library:
        assert library.upgraded is not None
        copy = library.upgraded.copy

    assert copy == old_library.with_name(f"course.before-upgrade-to-v{TODAY + 1}.sqlite3")
    assert copy.read_bytes() == before
    assert copy.stat().st_mode & 0o777 == 0o600
    assert old_library.read_bytes() != before
    assert _siblings(old_library) == sorted([old_library.name, copy.name])


def test_the_copy_is_wholly_on_the_disk_before_it_gets_its_name(
    old_library: Path, future, monkeypatch
):
    size = old_library.stat().st_size
    copy = old_library.with_name(f"course.before-upgrade-to-v{TODAY + 1}.sqlite3")
    flushed: list[tuple[int, int, bool]] = []
    fsync = os.fsync

    def noted(file: int) -> None:
        fsync(file)
        found = os.fstat(file)
        flushed.append((found.st_ino, found.st_size, copy.exists()))

    monkeypatch.setattr(os, "fsync", noted)
    monkeypatch.setattr(shutil, "COPY_BUFSIZE", 4096)  # so the end waits in the write buffer
    future(TODAY + 1, {TODAY: STEP_TO_V3})
    with Library(old_library):
        pass

    assert (copy.stat().st_ino, size, False) in flushed


def test_a_library_two_versions_behind_runs_both_steps_in_order(old_library: Path, future):
    future(TODAY + 2, {TODAY: STEP_TO_V3, TODAY + 1: STEP_TO_V4})
    with Library(old_library) as library:
        assert library.upgraded is not None
        assert (library.upgraded.from_version, library.upgraded.to_version) == (TODAY, TODAY + 2)

    assert _version(old_library) == TODAY + 2
    connection = sqlite3.connect(old_library)
    try:
        assert connection.execute("SELECT body, pinned FROM notes").fetchall() == [
            ("lecture-01.pdf", 0)
        ]
    finally:
        connection.close()


def test_a_step_that_fails_part_way_leaves_the_library_byte_for_byte_unchanged(
    old_library: Path, future
):
    future(
        TODAY + 1,
        {TODAY: (NOTES_V3, "INSERT INTO notes (body) SELECT title FROM documents")},
    )

    error = _fails_unchanged(old_library, UpgradeError)

    assert "did not finish" in str(error)
    assert "The library is unchanged." in str(error)
    assert _version(old_library) == TODAY


def test_a_failing_second_step_undoes_the_first_one_too(old_library: Path, future):
    future(TODAY + 2, {TODAY: STEP_TO_V3, TODAY + 1: ("ALTER TABLE nothing ADD COLUMN x",)})

    _fails_unchanged(old_library, UpgradeError)

    assert _version(old_library) == TODAY


def test_steps_that_do_not_give_the_current_shape_are_undone(old_library: Path, future):
    future(TODAY + 1, {TODAY: ("CREATE TABLE notes (id INTEGER PRIMARY KEY) STRICT",)})

    error = _fails_unchanged(old_library, UpgradeError)

    assert "did not finish" in str(error)
    assert "The library is unchanged." in str(error)


def test_an_upgrade_interrupted_part_way_leaves_the_library_unchanged(
    old_library: Path, future, monkeypatch
):
    future(TODAY + 1, {TODAY: STEP_TO_V3})

    def interrupted(_: Library) -> bool:
        raise KeyboardInterrupt

    monkeypatch.setattr(Library, "_has_expected_shape", interrupted)

    _fails_unchanged(old_library, KeyboardInterrupt)

    assert _version(old_library) == TODAY


def test_when_the_copy_cannot_be_made_the_upgrade_does_not_start(
    old_library: Path, future, monkeypatch
):
    future(TODAY + 1, {TODAY: STEP_TO_V3})

    def disk_fills(source, target, *args, **kwargs) -> None:
        target.write(source.read(4096))
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(shutil, "copyfileobj", disk_fills)

    error = _fails_unchanged(old_library, UpgradeError)

    assert "a copy of it could not be saved" in str(error)
    assert "the disk is full" in str(error)
    assert "The library is unchanged." in str(error)
    assert _version(old_library) == TODAY


def test_a_copy_from_an_earlier_upgrade_is_not_overwritten(old_library: Path, future):
    earlier = old_library.with_name(f"course.before-upgrade-to-v{TODAY + 1}.sqlite3")
    earlier.write_bytes(b"an earlier copy the owner kept")
    before = old_library.read_bytes()

    future(TODAY + 1, {TODAY: STEP_TO_V3})
    with Library(old_library) as library:
        assert library.upgraded is not None
        copy = library.upgraded.copy

    assert earlier.read_bytes() == b"an earlier copy the owner kept"
    assert copy == old_library.with_name(f"course.before-upgrade-to-v{TODAY + 1}-2.sqlite3")
    assert copy.read_bytes() == before


def test_a_copy_left_by_an_upgrade_cut_off_part_way_is_used_again(old_library: Path, future):
    before = old_library.read_bytes()
    name = f"course.before-upgrade-to-v{TODAY + 1}"
    other = old_library.with_name(f"{name}.sqlite3")
    other.write_bytes(before[:-1] + b"?")
    left = old_library.with_name(f"{name}-2.sqlite3")
    left.write_bytes(before)
    left.chmod(0o644)
    os.utime(left, (1, 1))

    future(TODAY + 1, {TODAY: STEP_TO_V3})
    with Library(old_library) as library:
        assert library.upgraded is not None
        assert library.upgraded.copy == left

    assert left.read_bytes() == before
    assert left.stat().st_mode & 0o777 == 0o600
    assert left.stat().st_mtime > 1
    assert other.read_bytes() == before[:-1] + b"?"
    assert _siblings(old_library) == sorted([old_library.name, other.name, left.name])


def test_the_library_under_a_second_name_is_not_taken_for_a_copy(old_library: Path, future):
    before = old_library.read_bytes()
    linked = old_library.with_name(f"course.before-upgrade-to-v{TODAY + 1}.sqlite3")
    linked.hardlink_to(old_library)

    future(TODAY + 1, {TODAY: STEP_TO_V3})
    with Library(old_library) as library:
        assert library.upgraded is not None
        copy = library.upgraded.copy

    assert copy != linked
    assert copy.read_bytes() == before


def test_a_copy_used_again_stays_when_the_upgrade_fails(old_library: Path, future):
    left = old_library.with_name(f"course.before-upgrade-to-v{TODAY + 1}.sqlite3")
    left.write_bytes(old_library.read_bytes())
    future(TODAY + 1, {TODAY: ("ALTER TABLE nothing ADD COLUMN x",)})

    with pytest.raises(UpgradeError):
        Library(old_library)

    assert left.read_bytes() == old_library.read_bytes()
    assert _siblings(old_library) == sorted([old_library.name, left.name])


def test_another_window_reading_during_an_upgrade_sees_the_old_library_whole(
    old_library: Path, future, monkeypatch
):
    """Keyword search opens its own connection (src/gct/search/keyword.py). A reader that opens
    while the steps have run but not yet been committed must see the old library, not half of
    the new one."""
    future(TODAY + 1, {TODAY: STEP_TO_V3})
    seen: list[tuple[int, list[str]]] = []
    real = Library._has_expected_shape

    def look_in_the_middle(library: Library) -> bool:
        reader = sqlite3.connect(old_library)
        try:
            version = reader.execute("PRAGMA user_version").fetchone()[0]
            tables = [row[0] for row in reader.execute("SELECT name FROM sqlite_schema")]
            seen.append((version, tables))
        finally:
            reader.close()
        return real(library)

    monkeypatch.setattr(Library, "_has_expected_shape", look_in_the_middle)
    Library(old_library).close()

    assert len(seen) == 1
    assert seen[0][0] == TODAY
    assert "notes" not in seen[0][1]
    assert _version(old_library) == TODAY + 1


def test_an_upgrade_that_cannot_finish_under_a_reader_is_undone(old_library: Path, future):
    future(TODAY + 1, {TODAY: STEP_TO_V3})
    before = old_library.read_bytes()
    siblings = _siblings(old_library)
    reader = sqlite3.connect(old_library, isolation_level=None)
    try:
        reader.execute("BEGIN")
        reader.execute("SELECT count(*) FROM passages").fetchone()
        with pytest.raises(UpgradeError) as raised:
            Library(old_library, timeout=0.1)
    finally:
        reader.close()

    assert "another window is using the library" in str(raised.value)
    assert "The library is unchanged." in str(raised.value)
    assert old_library.read_bytes() == before
    assert _siblings(old_library) == siblings


def test_a_library_another_window_upgraded_first_is_opened_without_a_second_upgrade(
    old_library: Path, future, monkeypatch
):
    """Two windows open the same old library at once: the second sees the old version, waits for
    the write lock, and by then the first has upgraded it."""
    future(TODAY + 1, {TODAY: STEP_TO_V3})
    Library(old_library).close()
    first_copy = old_library.with_name(f"course.before-upgrade-to-v{TODAY + 1}.sqlite3")
    siblings = _siblings(old_library)
    real = Library._stamp
    calls = 0

    def stale_first(library: Library) -> tuple[int, int, bool]:
        nonlocal calls
        calls += 1
        return (schema.APPLICATION_ID, TODAY, False) if calls == 1 else real(library)

    monkeypatch.setattr(Library, "_stamp", stale_first)
    with Library(old_library) as library:
        assert library.upgraded is None
        assert library.check() == []

    assert calls > 1
    assert first_copy.exists()
    assert _siblings(old_library) == siblings


def test_a_window_from_before_an_update_cannot_save_into_an_upgrade_running_in_another_process(
    old_library: Path,
):
    """The upgrade reads its copy through a file handle of its own, and POSIX locks belong to the
    process, not the handle, so that handle must stay open until the upgrade's transaction ends.
    Closing it earlier drops the upgrade's write lock and lets a window from before the update
    save into the unfinished upgrade, whose commit then fails, says the library is unchanged when
    it is not, and deletes the copy.

    The upgrade runs in a process of its own, as a second tutor would, and waits after its copy.
    This process is the window from before the update: it stays at today's version.
    """
    before = old_library.read_bytes()
    future = {"version": TODAY + 1, "tables": [NOTES_V3], "from": TODAY, "step": STEP_TO_V3}
    with Library(old_library, timeout=0.1) as window:
        upgrade = subprocess.Popen(
            [
                sys.executable,
                "-c",
                UPGRADE_THAT_WAITS_AFTER_ITS_COPY,
                str(old_library),
                json.dumps(future),
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        try:
            assert upgrade.stdout is not None
            assert upgrade.stdout.readline() == "copied\n", upgrade.communicate(timeout=60)
            with pytest.raises(LibraryError, match="another window is using the library"):
                window.create_class("Geology")
            assert [found.name for found in window.list_classes()] == ["Hydrology"]
            finished, problems = upgrade.communicate("go on\n", timeout=60)
        finally:
            if upgrade.poll() is None:
                upgrade.kill()
                upgrade.wait()
        copy = old_library.with_name(f"course.before-upgrade-to-v{TODAY + 1}.sqlite3")
        assert json.loads(finished) == {"copy": str(copy)}, problems
        window.create_class("Geology")

    assert copy.read_bytes() == before
    assert _siblings(old_library) == sorted([old_library.name, copy.name])
    connection = sqlite3.connect(old_library)
    try:
        assert connection.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert connection.execute("PRAGMA user_version").fetchone() == (TODAY + 1,)
        assert connection.execute("SELECT name FROM classes ORDER BY name").fetchall() == [
            ("Geology",),
            ("Hydrology",),
        ]
        assert connection.execute("SELECT body FROM notes").fetchall() == [("lecture-01.pdf",)]
    finally:
        connection.close()


def test_a_version_with_no_upgrade_step_is_still_refused_and_left_untouched(
    old_library: Path, future
):
    future(TODAY + 2, {TODAY + 1: STEP_TO_V4})

    error = _fails_unchanged(old_library, OutdatedLibraryError)

    assert "make a class and add your course files again" in str(error)


def test_a_newer_library_is_still_refused_when_upgrades_exist(old_library: Path, future):
    future(TODAY + 1, {TODAY: STEP_TO_V3})
    Library(old_library).close()
    future(TODAY, {})

    _fails_unchanged(old_library, NewerLibraryError)


def test_the_tutor_command_says_the_library_was_upgraded_and_where_the_copy_is(
    old_library: Path, future
):
    future(TODAY + 1, {TODAY: STEP_TO_V3})
    out, err = io.StringIO(), io.StringIO()

    code = cli.main(["list", "--library", str(old_library)], generator=_never, out=out, err=err)

    copy = old_library.with_name(f"course.before-upgrade-to-v{TODAY + 1}.sqlite3")
    assert code == 0
    assert err.getvalue() == ""
    assert out.getvalue().splitlines()[1] == (
        "Your library was upgraded to work with this version of Fathom. A copy from before "
        f"the upgrade is at {copy}; you can delete it."
    )
    assert "Hydrology" in out.getvalue()


def test_the_tutor_command_promises_no_deleting_for_a_library_the_person_names(
    old_library: Path, future, monkeypatch
):
    monkeypatch.setenv(cli.LIBRARY_ENV, str(old_library))
    future(TODAY + 1, {TODAY: STEP_TO_V3})
    out = io.StringIO()

    assert cli.main(["list"], generator=_never, out=out) == 0

    assert "you can delete it." in out.getvalue()
    assert "deletes it" not in out.getvalue()


def test_the_tutor_command_says_the_app_deletes_the_usual_librarys_copy_by_itself(
    old_library: Path, future, monkeypatch, tmp_path_factory
):
    home = tmp_path_factory.mktemp("someone")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    usual = home / "Library" / "Application Support" / "Fathom" / "tutor.sqlite3"
    shutil.copyfile(old_library, home / "tutor.sqlite3")
    future(TODAY + 1, {TODAY: STEP_TO_V3})
    out = io.StringIO()

    assert cli.main(["list"], generator=_never, out=out) == 0

    copy = usual.with_name(f"tutor.before-upgrade-to-v{TODAY + 1}.sqlite3")
    assert out.getvalue().splitlines()[1:3] == [
        "Your library was upgraded to work with this version of Fathom. A copy from before "
        f"the upgrade is at {copy}; you can delete it.",
        "If you leave the copy, the Fathom app deletes it once it is two weeks old.",
    ]
    assert copy.exists()


def test_the_tutor_command_says_a_failed_upgrade_left_the_library_unchanged(
    old_library: Path, future
):
    future(TODAY + 1, {TODAY: ("CREATE TABLE notes (id INTEGER PRIMARY KEY) STRICT",)})
    out, err = io.StringIO(), io.StringIO()

    code = cli.main(["list", "--library", str(old_library)], generator=_never, out=out, err=err)

    assert code == 1
    assert out.getvalue() == f"Library: {old_library}\n"
    assert err.getvalue() == (
        f"The upgrade of {old_library} did not finish: the upgraded library did not come out "
        "as this version expects. The library is unchanged.\n"
    )


def _never():
    raise AssertionError("listing must not build a model")


def test_from_a_sandbox_an_older_library_in_the_owners_home_is_refused_and_not_upgraded(
    old_library: Path, future, fake_sandbox: Path, owner_home: Path
):
    owners = owner_home / "tutor.sqlite3"
    shutil.copyfile(old_library, owners)
    future(TODAY + 1, {TODAY: STEP_TO_V3})

    refused = _fails_unchanged(owners, OutsideSandboxError)

    assert str(owners) in str(refused)
    assert _version(owners) == TODAY


def test_from_a_sandbox_an_older_library_in_its_work_folder_is_still_upgraded(
    old_library: Path, future, fake_sandbox: Path
):
    work = fake_sandbox / ".work"
    work.mkdir()
    shutil.copyfile(old_library, work / "lib.sqlite3")
    future(TODAY + 1, {TODAY: STEP_TO_V3})

    with Library(work / "lib.sqlite3") as library:
        assert library.upgraded is not None

    assert _version(work / "lib.sqlite3") == TODAY + 1
