"""The usual library lives in Fathom's folder, and one still in the home folder is moved there.

The library is the owner's only copy of their classes, chats and reviews, so most of these tests
are about the times nothing may be moved or deleted.
"""

from __future__ import annotations

import errno
import io
import json
import os
import queue
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from old_library import undo_version_13

from gct.ingest.parse import ParsedUnit
from gct.library import Library, LibraryError, cli, helper, schema, usual
from gct.providers.standin import StandInGeneration
from gct.sandbox import real_home

NOW = datetime(2026, 12, 23, 12, tzinfo=UTC)
THE_APPS_LONGEST_LOOK = usual.LONGEST_LOOK
HOLDS_IT_OPEN = """
import sys
from gct.library import Library
with Library(sys.argv[1]) as library:
    print("open", flush=True)
    sys.stdin.readline()
"""
STOPS_HALFWAY = """
import os, sqlite3, sys
connection = sqlite3.connect(sys.argv[1], isolation_level=None)
connection.execute("PRAGMA cache_size = 1")
connection.execute("PRAGMA cache_spill = 1")
connection.execute("BEGIN IMMEDIATE")
connection.execute("UPDATE classes SET name = 'Half written'")
connection.execute("CREATE TABLE filler (body BLOB)")
connection.executemany("INSERT INTO filler VALUES (?)", [(bytes(4000),)] * 500)
os._exit(1)
"""


@pytest.fixture
def home(monkeypatch: pytest.MonkeyPatch, tmp_path_factory: pytest.TempPathFactory) -> Path:
    home = tmp_path_factory.mktemp("someone")
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    return home


@pytest.fixture
def old(home: Path) -> Path:
    return home / "tutor.sqlite3"


@pytest.fixture
def new(home: Path) -> Path:
    return home / "Library" / "Application Support" / "Fathom" / "tutor.sqlite3"


def make(path: Path, *classes: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with Library(path) as library:
        for name in classes:
            library.create_class(name)
    return path


def names(path: Path) -> list[str]:
    with Library(path, create=False) as library:
        return [each.name for each in library.list_classes()]


def save_file(library: Library, to: str) -> None:
    [found] = [each for each in library.list_classes() if each.name == to]
    units = [ParsedUnit(text="Base flow.", file="notes.pdf", page_or_slide=1)]
    library.save_document(found.id, "notes.pdf", b"%PDF-", 1, units)


def terminal(*argv: str) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    code = cli.main(list(argv), generator=StandInGeneration, out=out, err=err)
    return code, out.getvalue(), err.getvalue()


def helped(*ops: dict[str, object]) -> list[dict[str, object]]:
    lines = b"".join(json.dumps({"id": at, **op}).encode() + b"\n" for at, op in enumerate(ops))
    replies = io.StringIO()
    helper.main([], generator=StandInGeneration, requests=io.BytesIO(lines), replies=replies)
    found = [json.loads(line) for line in replies.getvalue().splitlines()]
    return sorted(found, key=lambda each: each["id"])


def upgrade_copy(library: Path, folder: Path, to: str, *, days: float, version: int = 11) -> Path:
    copy = folder / f"tutor.before-upgrade-to-v{to}.sqlite3"
    shutil.copyfile(library, copy)
    connection = sqlite3.connect(copy)
    connection.execute(f"PRAGMA user_version = {version}")
    connection.close()
    made = (NOW - timedelta(days=days)).timestamp()
    os.utime(copy, (made, made))
    return copy


def listing(folder: Path) -> list[str]:
    return sorted(each.name for each in folder.iterdir())


def test_no_test_can_reach_the_owners_home():
    assert Path.home() != real_home()


def test_asking_who_has_the_library_open_may_hold_up_a_start_for_a_few_seconds_at_most():
    assert 1 <= THE_APPS_LONGEST_LOOK <= 5


def test_the_first_terminal_command_moves_the_library_as_the_same_file(old: Path, new: Path):
    make(old, "Hydrology")
    before, file = old.read_bytes(), old.stat().st_ino

    code, out, err = terminal("list")

    assert (code, out, err) == (0, f"Library: {new}\nHydrology\n  (no files yet)\n", "")
    assert not os.path.lexists(old)
    assert (new.read_bytes(), new.stat().st_ino) == (before, file)


def test_the_first_start_of_the_window_moves_the_library(old: Path, new: Path):
    make(old, "Hydrology")

    [listed] = helped({"op": "list"})

    assert listed["ok"] is True
    assert not os.path.lexists(old)
    assert names(new) == ["Hydrology"]


@pytest.mark.parametrize("how", ["flag", "variable"])
def test_a_library_named_by_the_person_stays_where_it_is(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch, how: str
):
    make(old, "Hydrology")
    flag = ["--library", "~/tutor.sqlite3"] if how == "flag" else []
    if how == "variable":
        monkeypatch.setenv(cli.LIBRARY_ENV, "~/tutor.sqlite3")

    code, out, _ = terminal("list", *flag)

    assert (code, out.splitlines()[0]) == (0, f"Library: {old}")
    assert names(old) == ["Hydrology"]
    assert not os.path.lexists(new)


def _a_link(old: Path, new: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    elsewhere = old.with_name("elsewhere.sqlite3")
    old.rename(elsewhere)
    old.symlink_to(elsewhere)


def _a_journal_left(old: Path, new: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    Path(f"{old}-journal").write_bytes(bytes(512))


def _a_wal_left(old: Path, new: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    Path(f"{old}-wal").write_bytes(b"")


def _a_journal_waiting_in_the_new_place(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    new.parent.mkdir(parents=True)
    Path(f"{new}-journal").write_bytes(b"left by a library that is gone")


def _no_folder(old: Path, new: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    new.parent.parent.mkdir(parents=True)
    new.parent.write_text("a file where the folder should be")


def _another_disk(old: Path, new: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def refused(self: Path, target: Path) -> Path:
        raise OSError(errno.EXDEV, "Cross-device link")

    monkeypatch.setattr(Path, "rename", refused)


def _no_way_to_tell_who_has_it_open(old: Path, new: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PATH", str(old.parent))


def _no_answer_about_who_has_it_open(old: Path, new: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    programs = old.with_name("programs")
    programs.mkdir()
    (programs / "lsof").write_text("#!/bin/sh\nexit 1\n")
    (programs / "lsof").chmod(0o755)
    monkeypatch.setenv("PATH", str(programs))


def _a_slow_answer_about_who_has_it_open(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _no_answer_about_who_has_it_open(old, new, monkeypatch)
    slow = "#!/bin/sh\n/bin/sleep 4\necho $PPID\n"
    (old.with_name("programs") / "lsof").write_text(slow)
    monkeypatch.setattr(usual, "LONGEST_LOOK", 0.1)


@pytest.mark.parametrize(
    "arrange",
    [
        _a_link,
        _a_journal_left,
        _a_wal_left,
        _a_journal_waiting_in_the_new_place,
        _no_folder,
        _another_disk,
        _no_way_to_tell_who_has_it_open,
        _no_answer_about_who_has_it_open,
        _a_slow_answer_about_who_has_it_open,
    ],
)
def test_in_doubt_the_library_is_used_where_it_is(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch, arrange
):
    make(old, "Hydrology")
    arrange(old, new, monkeypatch)

    code, out, err = terminal("list")

    assert (code, err) == (0, "")
    assert out.startswith(f"Library: {old}\nHydrology\n")
    assert os.path.lexists(old)
    assert not os.path.lexists(new)


def test_a_file_that_is_not_a_library_is_left_and_no_library_is_made_beside_it(
    old: Path, new: Path
):
    old.write_bytes(b"someone else's notes " * 100)

    code, _, err = terminal("add-class", "Hydrology")

    assert (code, err) == (1, f"{old} is not a class library; choose another.\n")
    assert old.read_bytes() == b"someone else's notes " * 100
    assert not os.path.lexists(new)


def test_another_apps_database_of_the_same_name_is_left(old: Path, new: Path):
    connection = sqlite3.connect(old)
    connection.execute("CREATE TABLE recipes (name TEXT)")
    connection.commit()
    connection.close()

    usual.settle()

    assert usual.current() == old


def test_a_library_that_arrives_in_the_new_place_during_the_move_is_not_overwritten(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch
):
    make(old, "Hydrology")

    def arrives(_: Path) -> bool:
        make(new, "Geology")
        return True

    monkeypatch.setattr(usual, "_open_only_here", arrives)
    usual.settle()

    assert (names(old), names(new)) == (["Hydrology"], ["Geology"])


def test_nobody_can_start_using_the_library_while_it_moves(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch
):
    make(old, "Hydrology")
    refused: list[str] = []

    def looks(path: Path) -> bool:
        with (
            pytest.raises(LibraryError, match="is using the library") as met,
            Library(path, timeout=0),
        ):
            pass
        refused.append(str(met.value))
        return True

    monkeypatch.setattr(usual, "_open_only_here", looks)
    usual.settle()

    assert (len(refused), usual.current()) == (1, new)


def test_a_library_already_in_the_new_place_wins_and_the_old_one_is_untouched(old: Path, new: Path):
    make(old, "Hydrology")
    make(new, "Geology")
    before = old.read_bytes()

    _, out, _ = terminal("list")

    assert out.startswith(f"Library: {new}\n")
    assert out.endswith("\nGeology\n  (no files yet)\n")
    assert old.read_bytes() == before


def test_a_second_library_in_the_home_folder_is_named_in_terminal_and_in_the_window(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch
):
    make(old, "Hydrology")
    make(new, "Geology")

    _, out, _ = terminal("list")
    [status] = helped({"op": "status"})

    said = out.splitlines()[1]
    assert said.startswith(
        f"There are two Fathom libraries on this Mac. Fathom uses {new} and leaves {old} alone."
    )
    assert isinstance(status["result"], dict)
    assert status["result"]["second_library"] == said
    monkeypatch.setenv(cli.LIBRARY_ENV, str(new))
    assert terminal("list")[1] == f"Library: {new}\nGeology\n  (no files yet)\n"


def test_no_second_library_is_named_when_the_home_folder_holds_none(old: Path, new: Path):
    make(new, "Geology")
    said = [usual.left_beside()]
    old.write_bytes(b"someone else's notes " * 100)
    said.append(usual.left_beside())
    old.unlink()
    connection = sqlite3.connect(old)
    connection.execute("CREATE TABLE recipes (name TEXT)")
    connection.close()
    said.append(usual.left_beside())
    old.unlink()
    old.symlink_to(new)
    said.append(usual.left_beside())

    assert said == [None] * 4


def test_the_real_library_is_named_when_a_broken_link_is_in_the_new_place(old: Path, new: Path):
    make(old, "Hydrology")
    new.parent.mkdir(parents=True)
    new.symlink_to(old.with_name("a disk that is not connected"))

    assert usual.left_beside() == old


@pytest.mark.parametrize("command", [("list",), ("add-class", "Geology")])
def test_naming_the_old_place_after_the_move_says_where_the_library_is(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch, command: tuple[str, ...]
):
    make(new, "Hydrology")
    monkeypatch.setenv(cli.LIBRARY_ENV, "~/tutor.sqlite3")
    gone = f"There is no library at {old}. Fathom keeps yours at {new}. To use it, "

    code, _, err = terminal(*command)
    [refused] = helped({"op": command[0], "name": "Geology"})

    assert (code, err) == (1, f"{gone}leave out --library and GCT_LIBRARY.\n")
    assert refused["error"] == f"{gone}start Fathom without GCT_LIBRARY."
    assert not os.path.lexists(old)


def test_naming_the_old_place_with_no_library_anywhere_still_makes_one_there(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setenv(cli.LIBRARY_ENV, "~/tutor.sqlite3")

    assert terminal("add-class", "Hydrology")[0] == 0

    assert names(old) == ["Hydrology"]
    assert not os.path.lexists(new)


def test_a_new_users_first_class_in_the_window_makes_the_library_in_fathoms_folder(
    old: Path, new: Path
):
    made, _ = helped({"op": "add-class", "name": "Hydrology"}, {"op": "list"})

    assert made["ok"]
    assert made["result"] == {"class": "Hydrology", "pair": 0, "new_library": True}
    assert names(new) == ["Hydrology"]
    assert listing(old.parent) == ["Library"]


def test_a_library_on_a_disk_that_is_not_connected_is_never_replaced_by_a_new_one(
    old: Path, new: Path
):
    old.symlink_to(old.with_name("not connected") / "tutor.sqlite3")

    code, _, err = terminal("add-class", "Hydrology")

    assert code == 1
    assert err == (
        f"Could not open {old}, because its folder is missing. If it is on another disk, "
        "connect the disk, then try again.\n"
    )
    assert not os.path.lexists(new)


def test_a_library_locked_by_another_program_is_left_for_next_time(old: Path, new: Path):
    make(old, "Hydrology")
    other = sqlite3.connect(old, isolation_level=None)
    other.execute("BEGIN IMMEDIATE")

    usual.settle()
    other.close()

    assert usual.current() == old
    usual.settle()
    assert usual.current() == new


def test_a_library_another_fathom_has_open_but_idle_is_left_for_next_time(old: Path, new: Path):
    """While Claude answers, a Fathom keeps the library open with no lock on it. Moved then, it
    could not save the answer."""
    make(old, "Hydrology")
    other = subprocess.Popen(
        [sys.executable, "-c", HOLDS_IT_OPEN, str(old)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    try:
        assert other.stdout is not None
        assert other.stdout.readline() == "open\n"
        usual.settle()
        assert usual.current() == old
    finally:
        other.communicate("\n", timeout=60)

    usual.settle()
    assert usual.current() == new


def test_who_has_the_library_open_is_answered_within_the_apps_own_wait(
    old: Path, monkeypatch: pytest.MonkeyPatch
):
    make(old, "Hydrology")
    monkeypatch.setattr(usual, "LONGEST_LOOK", THE_APPS_LONGEST_LOOK)

    def answered() -> bool:
        try:
            return usual._open_only_here(old)
        except subprocess.TimeoutExpired:
            return False

    with old.open("rb"):
        in_time = any(answered() for _ in range(5))
    assert in_time, "no answer, or a wrong one, in five tries within the wait the app allows"


def test_a_write_cut_off_by_a_crash_is_undone_before_the_library_moves(old: Path, new: Path):
    make(old, "Hydrology")
    subprocess.run([sys.executable, "-c", STOPS_HALFWAY, str(old)], check=False)
    assert Path(f"{old}-journal").stat().st_size > 0

    usual.settle()

    assert listing(old.parent) == ["Library"]
    assert names(new) == ["Hydrology"]


@pytest.mark.parametrize("fails", [False, True])
def test_an_open_that_began_in_the_old_place_follows_the_library(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch, fails: bool
):
    """Another Fathom moves the library just before, or just after, this one opens the old path."""
    make(old, "Hydrology")
    new.parent.mkdir(parents=True)

    def opened(path: Path, *, create: bool, timeout: float) -> Library:
        if path == old and fails:
            old.rename(new)
        library = Library(path, create=create, timeout=timeout)
        if path == old:
            old.rename(new)
        return library

    monkeypatch.setattr(usual, "Library", opened)
    with usual.opened() as library:
        assert library.path == new
        assert [each.name for each in library.list_classes()] == ["Hydrology"]

    assert not os.path.lexists(old)


def test_a_helper_already_running_follows_a_library_another_fathom_moves(old: Path, new: Path):
    make(old, "Hydrology")
    written: list[str] = []
    running = helper.Helper(cli._place(None), StandInGeneration, written.append)
    running.handle(b'{"id": 1, "op": "list"}')

    usual.settle()
    running.handle(b'{"id": 2, "op": "add-class", "name": "Geology"}')

    assert [json.loads(each)["ok"] for each in written] == [True, True]
    assert not os.path.lexists(old)
    assert names(new) == ["Geology", "Hydrology"]


def test_opening_without_create_never_makes_a_library(tmp_path: Path):
    with pytest.raises(LibraryError, match="Could not open"):
        Library(tmp_path / "gone.sqlite3", create=False)

    assert listing(tmp_path) == []


def test_code_in_a_git_worktree_moves_and_deletes_nothing_in_the_owners_home(
    owner_home: Path, fake_sandbox: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    made = make(tmp_path / "made.sqlite3", "Hydrology")
    shutil.copyfile(made, owner_home / "tutor.sqlite3")
    for to in ("11", "12"):
        upgrade_copy(made, owner_home, to, days=60, version=10)
    monkeypatch.setenv("HOME", str(owner_home))
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    before = {each: each.stat().st_mtime for each in owner_home.rglob("*")}

    code, _, err = terminal("list")
    [refused] = helped({"op": "list"})
    monkeypatch.setattr(usual, "_connected", lambda *_: pytest.fail("a file was opened"))
    assert usual.clean_up(NOW, lambda: False) is True

    assert code == 1
    assert "was not opened: this copy of Fathom runs from the git worktree" in err
    assert "was not opened" in str(refused["error"])
    assert {each: each.stat().st_mtime for each in owner_home.rglob("*")} == before


@pytest.mark.parametrize("place", [usual.OLD, usual.NEW])
def test_code_in_a_git_worktree_leaves_copies_beside_a_link_in_the_owners_home(
    owner_home: Path,
    fake_sandbox: Path,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    place: str,
):
    made = make(tmp_path / "made.sqlite3", "Hydrology")
    link = owner_home / place
    link.parent.mkdir(parents=True, exist_ok=True)
    link.symlink_to(made)
    copy = upgrade_copy(made, link.parent, "12", days=60)
    monkeypatch.setenv("HOME", str(owner_home))

    usual.settle()
    assert usual.clean_up(NOW, lambda: False) is True

    assert copy.exists()


def test_code_in_a_git_worktree_never_looks_at_a_second_library_in_the_owners_home(
    owner_home: Path, fake_sandbox: Path, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    made = make(tmp_path / "made.sqlite3", "Hydrology")
    monkeypatch.setenv("HOME", str(owner_home))
    usual.new_place().parent.mkdir(parents=True)
    for place in (usual.old_place(), usual.new_place()):
        shutil.copyfile(made, place)
    monkeypatch.setattr(usual, "_connected", lambda *_: pytest.fail("a file was opened"))

    assert usual.left_beside() is None


def test_code_in_a_git_worktree_makes_no_folder_in_the_owners_home(
    owner_home: Path, fake_sandbox: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setenv("HOME", str(owner_home))
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    before = sorted(owner_home.rglob("*"))

    code, _, _ = terminal("add-class", "Hydrology")

    assert (code, sorted(owner_home.rglob("*"))) == (1, before)


def test_upgrade_copies_move_along_and_never_overwrite(old: Path, new: Path):
    make(old, "Hydrology")
    moved = upgrade_copy(old, old.parent, "12", days=3)
    taken = upgrade_copy(old, old.parent, "12-2", days=2)
    new.parent.mkdir(parents=True)
    (new.parent / taken.name).write_bytes(b"already here")
    (old.parent / "tutor.before-upgrade-to-v12 copy.sqlite3").write_bytes(b"not ours")

    usual.settle()

    assert names(new) == ["Hydrology"]
    assert listing(old.parent) == [
        "Library",
        "tutor.before-upgrade-to-v12 copy.sqlite3",
        taken.name,
    ]
    assert (new.parent / moved.name).exists()
    assert (new.parent / taken.name).read_bytes() == b"already here"


def test_a_copy_with_an_unfinished_write_beside_it_is_neither_moved_nor_deleted(
    old: Path, new: Path
):
    make(old, "Hydrology")
    left = upgrade_copy(old, old.parent, "12", days=60)
    Path(f"{left}-journal").write_bytes(b"what SQLite needs to undo the write")

    usual.settle()
    assert left.exists()
    there = left.rename(new.parent / left.name)
    Path(f"{left}-journal").rename(f"{there}-journal")

    assert usual.clean_up(NOW, lambda: False) is True
    assert there.exists()


def test_copies_left_behind_by_a_crash_move_the_next_time(old: Path, new: Path):
    make(new, "Hydrology")
    left = upgrade_copy(new, old.parent, "12", days=3)

    usual.settle()

    assert not left.exists()
    assert (new.parent / left.name).exists()


def test_copies_stay_in_the_home_folder_while_a_second_library_is_there(old: Path, new: Path):
    make(new, "Hydrology")
    shutil.copyfile(new, old)
    copy = upgrade_copy(old, old.parent, "12", days=1)

    usual.settle()

    assert listing(new.parent) == [new.name]
    assert copy.exists()


def test_what_stays_in_the_home_folder_is_its_owners_alone(old: Path, new: Path):
    make(new, "Hydrology")
    make(old, "Regolith")
    copy = upgrade_copy(old, old.parent, "12", days=1)
    cut_off = old.with_name("tutor.before-upgrade-to-v13.sqlite3.partial")
    cut_off.write_bytes(copy.read_bytes())
    unfinished = Path(f"{old}-journal")
    unfinished.write_bytes(b"")
    theirs = old.with_name("notes.txt")
    theirs.write_text("not Fathom's")
    before = old.read_bytes()
    for each in (old, copy, cut_off, unfinished, theirs):
        each.chmod(0o644)

    usual.settle()

    assert [each.stat().st_mode & 0o777 for each in (old, copy, cut_off, unfinished, theirs)] == [
        0o600,
        0o600,
        0o600,
        0o600,
        0o644,
    ]
    assert old.read_bytes() == before


def test_copies_left_with_no_library_beside_them_are_their_owners_alone(
    old: Path, new: Path, tmp_path: Path
):
    make(new, "Hydrology")
    other = make(tmp_path / "other.sqlite3", "Regolith")
    copy = upgrade_copy(other, old.parent, "12", days=1)
    copy.chmod(0o644)

    usual.settle()

    assert copy.exists()
    assert copy.stat().st_mode & 0o777 == 0o600


def test_a_strangers_file_in_the_old_place_is_left_as_it_is_and_copies_beside_it_are_not(
    old: Path, new: Path
):
    make(new, "Hydrology")
    old.write_text("not a library")
    copy = upgrade_copy(new, old.parent, "12", days=1)
    for each in (old, copy):
        each.chmod(0o644)

    usual.settle()

    assert old.stat().st_mode & 0o777 == 0o644
    assert copy.stat().st_mode & 0o777 == 0o600


def test_a_copy_that_a_linked_library_leads_to_never_moves(old: Path, new: Path):
    copy = old.with_name(f"tutor.before-upgrade-to-v{schema.VERSION + 1}.sqlite3")
    make(copy, "Hydrology")
    new.parent.mkdir(parents=True)
    new.symlink_to(copy)

    code, out, _ = terminal("list")

    assert (code, "Hydrology" in out) == (0, True)
    assert names(copy) == ["Hydrology"]


def test_stopping_terminal_during_the_move_ends_quietly(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch
):
    def stopped(_: Path) -> bool:
        raise KeyboardInterrupt

    make(old, "Hydrology")
    monkeypatch.setattr(usual, "_open_only_here", stopped)

    assert terminal("list") == (cli.INTERRUPTED, "", "Stopped.\n")
    assert names(old) == ["Hydrology"]
    assert not new.exists()


def test_older_copies_go_and_the_newest_stays_for_two_weeks(new: Path):
    make(new, "Hydrology")
    upgrade_copy(new, new.parent, "11", days=5, version=10)
    newest = upgrade_copy(new, new.parent, "12", days=3)
    ahead = upgrade_copy(new, new.parent, "12-2", days=-30)

    assert usual.clean_up(NOW, lambda: False) is True
    assert set(listing(new.parent)) == {newest.name, ahead.name, "tutor.sqlite3"}

    assert usual.clean_up(NOW + timedelta(days=10.9), lambda: False) is True
    assert newest.exists()
    assert usual.clean_up(NOW + timedelta(days=11), lambda: False) is True
    assert set(listing(new.parent)) == {ahead.name, "tutor.sqlite3"}
    assert names(new) == ["Hydrology"]


def test_a_copy_holding_a_class_the_library_lacks_moves_along_but_stays(old: Path, new: Path):
    """Someone can open a copy with the Fathom that fits it and work there. Such a copy does not
    count as the newer one either."""
    make(old, "Hydrology")
    earlier = upgrade_copy(old, old.parent, "11", days=40, version=10)
    newest = upgrade_copy(old, old.parent, "12", days=3)
    other = old.with_name("worked in")
    shutil.copyfile(old, other)
    with Library(other) as library:
        library.create_class("Only in the copy")
    next_version = schema.VERSION + 1
    worked_in = [
        upgrade_copy(other, old.parent, to, days=days, version=schema.VERSION)
        for to, days in ((f"{next_version}", 20), (f"{next_version}-2", 1))
    ]
    other.unlink()

    usual.settle()
    assert (new.parent / earlier.name).exists()
    assert usual.clean_up(NOW, lambda: False) is True

    kept = {each.name for each in (newest, *worked_in)}
    assert set(listing(new.parent)) == {*kept, "tutor.sqlite3"}
    assert listing(old.parent) == ["Library"]


def test_a_copy_of_another_library_stays_in_the_home_folder(old: Path, new: Path, tmp_path: Path):
    make(old, "Hydrology")
    another = make(tmp_path / "another.sqlite3", "Hydrology")
    copy = upgrade_copy(another, old.parent, "12", days=20)

    usual.settle()

    assert names(new) == ["Hydrology"]
    assert set(listing(old.parent)) == {"Library", copy.name}


def _a_later_class(library: Library) -> None:
    library.create_class("This term")


def _a_later_file_in_another_class(library: Library) -> None:
    save_file(library, "Hydrology")


def _nothing_later(_: Library) -> None:
    pass


@pytest.mark.parametrize(
    ("later", "goes"),
    [(_a_later_class, True), (_a_later_file_in_another_class, True), (_nothing_later, False)],
)
def test_a_copy_goes_although_it_holds_a_class_deleted_from_the_library_since(
    new: Path, later: Callable[[Library], None], goes: bool
):
    """What the library still holds was written into the copy after that class, so the class was in
    the library once. With nothing written later it could have been made in the copy."""
    make(new, "Hydrology", "Last term")
    with Library(new) as library:
        save_file(library, "Last term")
        later(library)
        copy = upgrade_copy(new, new.parent, "12", days=20)
        [last_term] = [each for each in library.list_classes() if each.name == "Last term"]
        library.delete_class(last_term.id)

    assert usual.clean_up(NOW, lambda: False) is True

    assert copy.exists() is not goes
    assert "Hydrology" in names(new)


@pytest.mark.parametrize("place", [usual.OLD, usual.NEW])
def test_a_library_that_is_a_link_to_an_upgrade_copy_is_never_deleted(home: Path, place: str):
    link = home / place
    copy = link.with_name(f"tutor.before-upgrade-to-v{schema.VERSION + 1}.sqlite3")
    make(copy, "Hydrology")
    os.utime(copy, (0, 0))
    link.symlink_to(copy)

    assert usual.clean_up(NOW, lambda: False) is True

    assert names(link) == ["Hydrology"]


def test_only_real_upgrade_copies_of_this_library_are_ever_deleted(new: Path, tmp_path: Path):
    make(new, "Hydrology")
    another = make(tmp_path / "another.sqlite3", "Hydrology")
    folder = new.parent
    kept = [
        upgrade_copy(another, folder, "3", days=90, version=2),
        upgrade_copy(new, folder, "4", days=90, version=schema.VERSION),
    ]
    for name in ("tutor.before-upgrade-to-v5.sqlite3.old", "my tutor.before-upgrade-to-v5.sqlite3"):
        kept.append(upgrade_copy(new, folder, "5", days=90, version=4).rename(folder / name))
    not_a_library = folder / "tutor.before-upgrade-to-v7.sqlite3"
    not_a_library.write_bytes(b"notes")
    os.utime(not_a_library, (0, 0))
    another_apps = upgrade_copy(new, folder, "9", days=90, version=8)
    connection = sqlite3.connect(another_apps)
    connection.execute("PRAGMA application_id = 0")
    connection.close()
    os.utime(another_apps, (0, 0))
    kept.append(another_apps)
    link = folder / "tutor.before-upgrade-to-v8.sqlite3"
    link.symlink_to(upgrade_copy(new, tmp_path, "8", days=90, version=7))
    os.utime(link, (0, 0), follow_symlinks=False)

    assert usual.clean_up(NOW, lambda: False) is True

    assert set(listing(folder)) == {each.name for each in [*kept, not_a_library, link, new]}


def test_nothing_is_deleted_while_the_library_fails_its_check(new: Path, damage):
    make(new, "Hydrology")
    copy = upgrade_copy(new, new.parent, "12", days=60)
    damage(new, "review_attempts")

    assert usual.clean_up(NOW, lambda: False) is True

    assert copy.exists()


def test_nothing_is_deleted_beside_a_library_only_a_newer_fathom_can_open(new: Path):
    make(new, "Hydrology")
    copy = upgrade_copy(new, new.parent, str(schema.VERSION + 1), days=60, version=schema.VERSION)
    connection = sqlite3.connect(new)
    connection.execute(f"PRAGMA user_version = {schema.VERSION + 1}")
    connection.close()

    assert usual.clean_up(NOW, lambda: False) is True

    assert copy.exists()


def test_the_library_is_checked_only_when_there_is_something_to_delete(
    new: Path, monkeypatch: pytest.MonkeyPatch
):
    make(new, "Hydrology")
    upgrade_copy(new, new.parent, "12", days=3)
    checked: list[Path] = []
    monkeypatch.setattr(usual, "_sound", lambda library, _: bool(checked.append(library)))

    usual.clean_up(NOW, lambda: False)
    assert checked == []
    usual.clean_up(NOW + timedelta(days=11), lambda: False)
    assert checked == [new]


@pytest.mark.parametrize("still_waiting", [True, False])
def test_a_check_someone_waits_for_stops_and_says_it_is_not_done(
    new: Path, monkeypatch: pytest.MonkeyPatch, still_waiting: bool
):
    make(new, "Hydrology")
    copy = upgrade_copy(new, new.parent, "12", days=60)
    asked = iter([False, True])

    assert usual.clean_up(NOW, lambda: next(asked, still_waiting)) is False

    assert copy.exists()


def test_the_check_can_stop_between_large_course_files(new: Path):
    """SQLite counts a saved file of any size as one step. A check that asked only once per hundred
    steps would run on through hundreds of megabytes while a last change waits to be saved."""
    files = 40
    make(new, "Hydrology")
    with Library(new) as library:
        [hydrology] = library.list_classes()
        for each in range(files):
            name = f"week {each}.pdf"
            units = [ParsedUnit(text="Base flow.", file=name, page_or_slide=1)]
            original = b"%PDF-" + bytes([each]) * 100_000
            library.save_document(hydrology.id, name, original, 1, units)
    copy = upgrade_copy(new, new.parent, "12", days=60)
    asked: list[bool] = []

    def stop() -> bool:
        asked.append(True)
        return False

    assert usual.clean_up(NOW, stop) is True

    assert len(asked) > files
    assert not copy.exists()


def test_the_copy_an_upgrade_makes_now_stays_however_old_the_library_is(new: Path):
    make(new, "Hydrology")
    undo_version_13(new)
    connection = sqlite3.connect(new)
    connection.execute("PRAGMA user_version = 12")
    connection.close()
    now = datetime.now(UTC)
    last_used = (now - timedelta(days=40)).timestamp()
    os.utime(new, (last_used, last_used))

    assert names(new) == ["Hydrology"]
    [copy] = set(listing(new.parent)) - {"tutor.sqlite3"}
    assert usual.clean_up(now, lambda: False) is True

    assert (new.parent / copy).exists()


def test_a_clean_up_that_upgrades_the_library_keeps_the_copy_the_upgrade_used(new: Path):
    make(new, "Rivers")
    undo_version_13(new)
    connection = sqlite3.connect(new)
    connection.execute("PRAGMA user_version = 12")
    connection.close()
    before = new.read_bytes()
    copy = new.with_name(f"tutor.before-upgrade-to-v{schema.VERSION}.sqlite3")
    copy.write_bytes(before)
    os.utime(copy, ((NOW - timedelta(days=60)).timestamp(),) * 2)

    assert usual.clean_up(NOW, lambda: False) is True

    assert new.read_bytes() != before
    assert copy.read_bytes() == before


def test_the_window_cleans_up_after_its_first_requests_and_a_named_library_is_left(
    new: Path, monkeypatch: pytest.MonkeyPatch
):
    make(new, "Hydrology")
    copy = upgrade_copy(new, new.parent, "12", days=60)
    waited: list[bool] = []
    real = usual.clean_up

    def cleaned(now: datetime, stop) -> bool:
        waited.append(stop())
        return real(NOW, lambda: False)

    monkeypatch.setattr(usual, "clean_up", cleaned)
    monkeypatch.setenv(cli.LIBRARY_ENV, str(new))
    helped({"op": "list"})
    assert (waited, copy.exists()) == ([], True)

    monkeypatch.delenv(cli.LIBRARY_ENV)
    helped({"op": "list"})
    assert (len(waited), copy.exists()) == (1, False)


def test_a_clean_up_goes_behind_waiting_requests_and_quitting_ends_it(
    new: Path, monkeypatch: pytest.MonkeyPatch
):
    make(new, "Hydrology")
    lines: queue.Queue[bytes | None] = queue.Queue()
    sent: queue.Queue[str] = queue.Queue()
    both_sent, stepped_aside, checking = (threading.Event() for _ in range(3))
    seen: list[str] = []
    real = Library.list_classes

    def listed(library: Library) -> object:
        assert both_sent.wait(60)
        if seen:
            assert stepped_aside.wait(20)
        seen.append("list")
        return real(library)

    def cleaned(now: datetime, stop: Callable[[], bool]) -> bool:
        if stop():
            seen.append("someone waits")
            stepped_aside.set()
            return False
        checking.set()
        deadline = time.monotonic() + 60
        while not stop() and time.monotonic() < deadline:
            time.sleep(0.01)
        seen.append("stopped")
        return False

    monkeypatch.setattr(Library, "list_classes", listed)
    monkeypatch.setattr(usual, "clean_up", cleaned)
    running = helper.Helper(cli._place(None), StandInGeneration, sent.put)
    serving = threading.Thread(target=running.serve, args=(iter(lines.get, None),), daemon=True)
    serving.start()
    try:
        for at in range(2):
            lines.put(b'{"id": %d, "op": "list"}' % at)
        lines.put(b'{"id": "last", "op": "library-file"}')
        assert json.loads(sent.get(timeout=20))["id"] == "last"
        both_sent.set()
        assert checking.wait(20)
    finally:
        both_sent.set()
        lines.put(None)
        serving.join(30)

    assert not serving.is_alive()
    assert seen == ["list", "someone waits", "list", "stopped"]


def test_a_clean_up_gets_its_turn_after_lookups_that_had_their_own_thread(
    new: Path, monkeypatch: pytest.MonkeyPatch
):
    make(new, "Hydrology")
    lines: queue.Queue[bytes | None] = queue.Queue()
    sent: queue.Queue[str] = queue.Queue()
    all_looked_up, had_its_turn = threading.Event(), threading.Event()

    def cleaned(now: datetime, stop: Callable[[], bool]) -> bool:
        time.sleep(0.01)
        if not all_looked_up.is_set() or stop():
            return False
        had_its_turn.set()
        return True

    monkeypatch.setattr(usual, "clean_up", cleaned)
    running = helper.Helper(cli._place(None), StandInGeneration, sent.put)
    serving = threading.Thread(target=running.serve, args=(iter(lines.get, None),), daemon=True)
    serving.start()
    try:
        for at in range(4):
            lines.put(b'{"id": %d, "op": "list"}' % at)
            assert json.loads(sent.get(timeout=20))["id"] == at
        all_looked_up.set()
        assert had_its_turn.wait(10)
    finally:
        lines.put(None)
        serving.join(30)


def test_the_helper_says_which_file_is_really_in_use(
    old: Path, new: Path, monkeypatch: pytest.MonkeyPatch
):
    assert helped({"op": "library-file"})[0]["result"] == {
        "file": str(new),
        "exists": False,
        "missing": f"There is no library at {new}. Make a class to start a new one.",
    }
    make(old, "Hydrology")
    assert helped({"op": "library-file"})[0]["result"] == {"file": str(new), "exists": True}
    monkeypatch.setenv(cli.LIBRARY_ENV, "~/term.sqlite3")
    term = old.with_name("term.sqlite3")
    named = {
        "file": str(term),
        "exists": False,
        "missing": f"There is no library at {term}. Make a class to start a new one.",
    }
    assert helped({"op": "library-file"})[0]["result"] == named
