"""Every class keeps a number for its shape and colour, saved with it (FR-07).

The window draws five shapes in five colours, so 25 pairs. A new class takes the first number no
other class has, and version 15 gave the classes of older libraries theirs in the order the class
list had them, which is the order the window had numbered them in.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from old_library import undo_version_15

from gct.library import Library, schema


def pairs(library: Library) -> dict[str, int]:
    return {each.name: each.pair for each in library.list_classes()}


def rows(path: Path, sql: str) -> list[tuple[object, ...]]:
    connection = sqlite3.connect(path)
    try:
        return connection.execute(sql).fetchall()
    finally:
        connection.close()


@pytest.fixture
def version_14(library_path: Path) -> Path:
    with Library(library_path) as library:
        for name in ("geology", "Hydrology", "Biology", "chemistry", "Art", "Zoology"):
            library.create_class(name)
    undo_version_15(library_path)
    connection = sqlite3.connect(library_path)
    connection.execute("PRAGMA user_version = 14")
    connection.close()
    return library_path


def test_a_new_class_takes_the_first_number_no_other_class_has(library: Library):
    made = [library.create_class(name) for name in ("Zoology", "Geology", "Biology", "Art")]
    assert [each.pair for each in made] == [0, 1, 2, 3]

    library.delete_class(made[1].id)
    assert library.create_class("Music").pair == 1
    assert library.create_class("Dance").pair == 4


def test_a_class_keeps_its_number_when_classes_are_renamed_deleted_and_the_library_reopened(
    library: Library, library_path: Path
):
    for name in ("Hydrology", "Geology", "Biology", "Chemistry", "Art", "Music"):
        library.create_class(name)
    [hydrology] = [each for each in library.list_classes() if each.name == "Hydrology"]
    [biology] = [each for each in library.list_classes() if each.name == "Biology"]

    assert library.rename_class(hydrology.id, "Aquifers").pair == hydrology.pair == 0
    library.delete_class(biology.id)

    kept = {"Aquifers": 0, "Geology": 1, "Chemistry": 3, "Art": 4, "Music": 5}
    assert pairs(library) == kept
    library.close()
    with Library(library_path) as reopened:
        assert pairs(reopened) == kept
        assert reopened.check() == []


def test_past_twenty_five_classes_a_new_one_takes_the_number_the_fewest_have(library: Library):
    made = [library.create_class(f"Class {number}") for number in range(27)]
    assert [each.pair for each in made] == [*range(25), 0, 1]

    library.delete_class(made[7].id)
    assert library.create_class("Another").pair == 7
    assert library.create_class("And another").pair == 2


def test_an_older_library_gives_its_classes_the_numbers_the_window_showed_them_with(
    version_14: Path,
):
    in_order_written = rows(version_14, "SELECT id, name FROM classes ORDER BY rowid")

    with Library(version_14) as library:
        assert library.upgraded is not None
        assert (library.upgraded.from_version, library.upgraded.to_version) == (14, schema.VERSION)
        assert library.check() == []
        assert pairs(library) == {
            "Art": 0,
            "Biology": 1,
            "chemistry": 2,
            "geology": 3,
            "Hydrology": 4,
            "Zoology": 5,
        }
        assert library.create_class("Astronomy").pair == 6

    assert rows(version_14, "SELECT id, name FROM classes ORDER BY rowid")[:-1] == in_order_written


def test_an_older_library_with_more_than_twenty_five_classes_starts_again_at_the_first_number(
    library_path: Path,
):
    names = [f"Class {number:02}" for number in range(27)]
    with Library(library_path) as library:
        for name in reversed(names):
            library.create_class(name)
    undo_version_15(library_path)
    connection = sqlite3.connect(library_path)
    connection.execute("PRAGMA user_version = 14")
    connection.close()

    with Library(library_path) as library:
        assert pairs(library) == dict(zip(names, [*range(25), 0, 1], strict=True))
