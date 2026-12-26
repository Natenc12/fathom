"""Opening a library file: a new file gets the schema and its stamp; anything else that is not
this version's library is refused with a clear error and left exactly as it was (#226).

A file is never reset or rewritten to make it fit. An older version is brought forward only by
the upgrade steps in `schema.UPGRADES` (test_library_upgrade.py); with none written yet, an older
version is refused here like any other mismatch. The realistic failures are a file that is not a
library (a PDF renamed `.sqlite3`, another app's database), one made by a newer tutor, one whose
tables are not the expected ones, and a library cut short by a copy or a sync that did not finish.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from old_library import undo_version_13

from gct.library import (
    Library,
    LibraryError,
    NewerLibraryError,
    NotALibraryError,
    OutdatedLibraryError,
    OutsideSandboxError,
    UpgradeError,
)
from gct.library.schema import APPLICATION_ID, VERSION


def _stamp(path: Path) -> tuple[int, int]:
    connection = sqlite3.connect(path)
    try:
        return (
            connection.execute("PRAGMA application_id").fetchone()[0],
            connection.execute("PRAGMA user_version").fetchone()[0],
        )
    finally:
        connection.close()


def _refuses_untouched(path: Path, error: type[LibraryError]) -> LibraryError:
    before = path.read_bytes()
    siblings = sorted(p.name for p in path.parent.iterdir())
    with pytest.raises(error) as raised:
        Library(path)
    assert path.read_bytes() == before
    assert sorted(p.name for p in path.parent.iterdir()) == siblings
    return raised.value


def test_a_new_file_gets_the_schema_and_the_version_stamp(library_path: Path):
    with Library(library_path) as library:
        assert library.list_classes() == []
        assert library.check() == []

    assert _stamp(library_path) == (APPLICATION_ID, VERSION)


def test_reopening_keeps_the_classes(library_path: Path):
    with Library(library_path) as library:
        hydrology = library.create_class("Hydrology")
        geology = library.create_class("Geology")

    with Library(library_path) as library:
        assert library.list_classes() == [geology, hydrology]
        assert library.check() == []


def test_an_empty_existing_file_becomes_a_library(library_path: Path):
    library_path.touch()

    with Library(library_path) as library:
        assert library.list_classes() == []

    assert _stamp(library_path) == (APPLICATION_ID, VERSION)


def test_a_pdf_renamed_as_a_library_is_refused_and_left_untouched(library_path: Path):
    library_path.write_bytes(
        b"%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" + bytes(range(256)) * 40
    )

    error = _refuses_untouched(library_path, NotALibraryError)

    assert "not a class library" in str(error)


def test_a_library_cut_short_is_called_damaged_and_left_untouched(library_path: Path):
    with Library(library_path) as library:
        library.create_class("Hydrology")
    library_path.write_bytes(library_path.read_bytes()[:-4096])

    error = _refuses_untouched(library_path, LibraryError)

    assert not isinstance(error, NotALibraryError)
    assert str(error) == (
        f"Could not open {library_path}: the library file is damaged; restore it from a backup."
    )


def test_a_library_another_window_takes_before_its_tables_are_compared_says_so(
    library_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """The stamp still reads here; the comparison of the tables is what meets the other window."""
    Library(library_path).close()
    real = Library._has_expected_shape
    other_window = sqlite3.connect(library_path, isolation_level=None)

    def taken_first(library: Library) -> bool:
        other_window.execute("BEGIN EXCLUSIVE")
        return real(library)

    monkeypatch.setattr(Library, "_has_expected_shape", taken_first)
    try:
        with pytest.raises(LibraryError) as raised:
            Library(library_path, timeout=0.05)
    finally:
        other_window.close()

    assert str(raised.value) == (
        f"Could not open {library_path}: another window is using the library; "
        "close it and try again."
    )


def test_an_older_library_whose_word_list_is_damaged_is_called_damaged_and_left_untouched(
    library_path: Path, damage
):
    """Up to version 12 a library held a word list, which the upgrade to 13 has to read to drop."""
    Library(library_path).close()
    undo_version_13(library_path)
    connection = sqlite3.connect(library_path)
    connection.execute("PRAGMA user_version = 12")
    connection.close()
    damage(library_path, "passages_fts_config")

    error = _refuses_untouched(library_path, UpgradeError)

    assert str(error) == (
        f"The upgrade of {library_path} did not finish: the library file is damaged; restore it "
        "from a backup. The library is unchanged."
    )


def test_another_apps_database_is_refused_and_left_untouched(library_path: Path):
    connection = sqlite3.connect(library_path)
    connection.execute("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)")
    connection.execute("INSERT INTO notes (body) VALUES ('keep me')")
    connection.commit()
    connection.close()

    _refuses_untouched(library_path, NotALibraryError)


def test_a_library_from_a_newer_version_is_refused_and_left_untouched(library_path: Path):
    with Library(library_path) as library:
        library.create_class("Hydrology")
    connection = sqlite3.connect(library_path)
    connection.execute(f"PRAGMA user_version = {VERSION + 1}")
    connection.close()

    error = _refuses_untouched(library_path, NewerLibraryError)

    assert "newer version" in str(error)


@pytest.mark.parametrize(
    "change",
    [
        "DROP TABLE earlier_pictures",
        "DROP TRIGGER made_up_cites_nothing",
        "ALTER TABLE documents ADD COLUMN status TEXT",
        "CREATE TABLE extra (id INTEGER PRIMARY KEY)",
        "CREATE UNIQUE INDEX once ON passages_to_read (passage_id)",
    ],
)
def test_a_library_without_the_expected_tables_is_refused_and_left_untouched(
    library_path: Path, change: str
):
    Library(library_path).close()
    connection = sqlite3.connect(library_path)
    connection.execute(change)
    connection.commit()
    connection.close()

    _refuses_untouched(library_path, OutdatedLibraryError)


def test_a_library_stamped_with_an_older_version_is_refused(library_path: Path):
    Library(library_path).close()
    connection = sqlite3.connect(library_path)
    connection.execute("PRAGMA user_version = 0")
    connection.close()

    _refuses_untouched(library_path, OutdatedLibraryError)


def test_a_missing_folder_is_a_library_error(tmp_path: Path):
    with pytest.raises(LibraryError):
        Library(tmp_path / "no-such-folder" / "course.sqlite3")


def _rewrite_stored_schema(path: Path, where: str) -> None:
    connection = sqlite3.connect(path, isolation_level=None)
    connection.execute("PRAGMA writable_schema = ON")
    connection.execute(
        "UPDATE sqlite_schema SET sql = replace(replace(sql, char(10), ' '), '    ', '  ') "
        f"WHERE sql IS NOT NULL AND {where}"
    )
    connection.execute("PRAGMA writable_schema = OFF")
    connection.close()


def test_a_library_whose_stored_schema_text_is_reformatted_still_opens(
    library_path: Path,
):
    """Opening compares what the app relies on (tables, columns, types, keys, triggers), not the
    stored text, so reformatting it does not make a healthy library look damaged."""
    with Library(library_path) as library:
        hydrology = library.create_class("Hydrology")
    _rewrite_stored_schema(library_path, "1")

    with Library(library_path) as library:
        assert library.list_classes() == [hydrology]
        assert library.check() == []


def test_a_library_missing_a_column_is_refused_and_left_untouched(library_path: Path):
    Library(library_path).close()
    connection = sqlite3.connect(library_path)
    connection.execute("ALTER TABLE pages DROP COLUMN text")
    connection.commit()
    connection.close()

    _refuses_untouched(library_path, OutdatedLibraryError)


@pytest.mark.parametrize(
    ("name", "old", "new"),
    [
        ("pages", "BETWEEN 1 AND page_count", "BETWEEN 1 AND page_count + 1"),
        ("made_up_cites_nothing", "= 'MADE_UP'", "= 'REFUSAL'"),
        ("pages", "nullif(page_or_slide - 1, 0)", "nullif(page_or_slide - 2, 0)"),
    ],
    ids=["loosened check rule", "changed trigger body", "changed generated column"],
)
def test_a_library_with_an_outdated_rule_is_refused_and_left_untouched(
    library_path: Path, name: str, old: str, new: str
):
    """Before the first release the schema changes in place, so a library made by an earlier
    build can differ only in a rule's wording. It must be refused, not opened with old rules."""
    Library(library_path).close()
    connection = sqlite3.connect(library_path, isolation_level=None)
    assert (
        old
        in connection.execute("SELECT sql FROM sqlite_schema WHERE name = ?", (name,)).fetchone()[0]
    )
    connection.execute("PRAGMA writable_schema = ON")
    connection.execute(
        "UPDATE sqlite_schema SET sql = replace(sql, ?, ?) WHERE name = ?", (old, new, name)
    )
    connection.execute("PRAGMA writable_schema = OFF")
    connection.close()

    error = _refuses_untouched(library_path, OutdatedLibraryError)

    assert "early version of Fathom" in str(error)
    assert "make a class and add your course files again" in str(error)


def test_a_closed_library_cannot_be_used(library_path: Path):
    """#203: `close()` really closes the file, so the desktop app can let go of a library."""
    library = Library(library_path)
    library.create_class("Hydrology")

    library.close()

    for use in (library.list_classes, library.check):
        with pytest.raises(sqlite3.ProgrammingError):
            use()


def _everything(folder: Path) -> list[str]:
    return sorted(found.relative_to(folder).as_posix() for found in folder.rglob("*"))


def _refusal(path: Path, sandbox: Path) -> str:
    return (
        f"{path} was not opened: this copy of Fathom runs from the git worktree {sandbox}, and "
        f"that library is in your home folder outside it. Use a library in "
        f"{sandbox / '.work'} instead."
    )


@pytest.mark.parametrize(
    "inside_home",
    ["tutor.sqlite3", "Documents/notes/other.sqlite3", "repos/fathom/lib.sqlite3"],
)
def test_from_a_sandbox_a_library_in_the_owners_home_is_refused_and_nothing_is_made(
    fake_sandbox: Path, owner_home: Path, inside_home: str
):
    path = owner_home / inside_home
    path.parent.mkdir(parents=True, exist_ok=True)
    before = _everything(owner_home)

    with pytest.raises(OutsideSandboxError) as refused:
        Library(path)

    assert str(refused.value) == _refusal(path, fake_sandbox)
    assert _everything(owner_home) == before


def test_from_a_sandbox_the_owners_library_is_left_byte_for_byte(
    fake_sandbox: Path, owner_home: Path
):
    owners = owner_home / "tutor.sqlite3"
    Library(fake_sandbox / "made.sqlite3").close()
    owners.write_bytes((fake_sandbox / "made.sqlite3").read_bytes())
    before = _everything(owner_home)

    with pytest.raises(OutsideSandboxError):
        Library(owners)

    assert owners.read_bytes() == (fake_sandbox / "made.sqlite3").read_bytes()
    assert _everything(owner_home) == before


def test_from_a_sandbox_a_link_inside_it_to_the_owners_library_is_refused(
    fake_sandbox: Path, owner_home: Path
):
    owners = owner_home / "tutor.sqlite3"
    owners.write_bytes(b"")
    link = fake_sandbox / ".work" / "lib.sqlite3"
    link.parent.mkdir()
    link.symlink_to(owners)

    with pytest.raises(OutsideSandboxError):
        Library(link)

    assert owners.read_bytes() == b""


def test_from_a_sandbox_the_folder_it_is_run_from_does_not_change_the_answer(
    fake_sandbox: Path, owner_home: Path, monkeypatch: pytest.MonkeyPatch
):
    main_checkout = owner_home / "repos" / "fathom"
    (main_checkout / ".git").mkdir(parents=True)
    monkeypatch.chdir(main_checkout)

    with pytest.raises(OutsideSandboxError):
        Library(Path("tutor.sqlite3"))

    assert _everything(main_checkout) == [".git"]


@pytest.mark.parametrize("where", ["sandbox", "outside home"])
def test_from_a_sandbox_a_library_in_it_or_outside_the_home_folder_opens(
    fake_sandbox: Path, tmp_path: Path, where: str
):
    folder = fake_sandbox / ".work" if where == "sandbox" else tmp_path / "elsewhere"
    folder.mkdir()

    with Library(folder / "lib.sqlite3") as library:
        library.create_class("Hydrology")

    assert _stamp(folder / "lib.sqlite3") == (APPLICATION_ID, VERSION)


def test_from_a_normal_checkout_a_library_in_the_owners_home_opens_as_before(
    normal_checkout: Path, owner_home: Path
):
    with Library(owner_home / "tutor.sqlite3") as library:
        library.create_class("Hydrology")

    assert _stamp(owner_home / "tutor.sqlite3") == (APPLICATION_ID, VERSION)


def _same_folder_written_otherwise(owner_home: Path) -> list[tuple[str, Path]]:
    ways = [
        ("other capitals", Path(str(owner_home).swapcase())),
        ("macOS firmlink", Path("/System/Volumes/Data") / owner_home.relative_to("/")),
    ]
    return [(way, path) for way, path in ways if path.exists() and path.samefile(owner_home)]


@pytest.mark.parametrize("way", ["other capitals", "macOS firmlink"])
def test_from_a_sandbox_the_owners_home_written_another_way_is_still_refused(
    fake_sandbox: Path, owner_home: Path, way: str
):
    written = dict(_same_folder_written_otherwise(owner_home)).get(way)
    if written is None:
        pytest.skip(f"this disk has no {way} for the same folder")
    before = _everything(owner_home)

    with pytest.raises(OutsideSandboxError):
        Library(written / "tutor.sqlite3")

    assert _everything(owner_home) == before
