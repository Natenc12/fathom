"""The library file is the student's alone, and what they delete leaves it."""

from __future__ import annotations

import os
import sqlite3
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import pytest

from gct.grounder.answer import GrounderState
from gct.ingest.parse import ParsedUnit
from gct.library import Library, NotALibraryError
from gct.library.store import Exchange

ORIGINAL = b"the-file-itself " * 4_000
PAGE = "Saprolite is weathered rock that keeps the texture of the rock below it. " * 40
QUESTION = "What is saprolite made of?"


def _permissions(path: Path) -> int:
    return path.stat().st_mode & 0o777


def _filled(library: Library) -> tuple[str, str, int]:
    made = library.create_class("Regolith 210")
    units = [ParsedUnit(PAGE, "rocks.pdf", number) for number in (1, 2, 3)]
    document = library.save_document(made.id, "rocks.pdf", ORIGINAL, 3, units).document
    asked = Exchange(
        asked_at=datetime(2026, 9, 1, tzinfo=UTC),
        question=QUESTION,
        state=GrounderState.REFUSAL,
        answer=None,
        nothing_matched=False,
        gaps=("what saprolite is made of",),
        unchecked_because=(),
        citations=(),
        answered_by="stand-in",
    )
    return made.id, document.id, library.save_exchange(made.id, asked, conversation=None)


def test_a_new_library_is_its_owners_alone_before_anything_is_written(
    library_path: Path, monkeypatch: pytest.MonkeyPatch
):
    seen: list[int] = []
    prepare = Library._prepare

    def looked_at(library: Library) -> None:
        seen.append(_permissions(library_path))
        prepare(library)

    monkeypatch.setattr(Library, "_prepare", looked_at)
    usual = os.umask(0o022)
    try:
        Library(library_path).close()
    finally:
        os.umask(usual)

    assert seen == [0o600]


def test_a_new_library_is_for_its_owner_only(library_path: Path):
    with Library(library_path) as library:
        _filled(library)
        assert _permissions(library_path) == 0o600


@pytest.mark.parametrize(("before", "after"), [(0o644, 0o600), (0o666, 0o600), (0o444, 0o400)])
def test_an_existing_library_becomes_its_owners_only_when_it_opens(
    library_path: Path, before: int, after: int
):
    with Library(library_path):
        pass
    library_path.chmod(before)

    with Library(library_path) as library:
        assert library.list_classes() == []
        assert _permissions(library_path) == after


def test_copies_kept_by_earlier_upgrades_become_their_owners_only_when_the_library_opens(
    library_path: Path,
):
    copies = [
        library_path.with_name(f"course.before-upgrade-to-v{name}.sqlite3") for name in ("7", "8-2")
    ]
    notes = library_path.with_name("notes.sqlite3")
    for path in (*copies, notes):
        path.write_bytes(b"an earlier library")
        path.chmod(0o644)

    with Library(library_path):
        pass

    assert [_permissions(path) for path in (*copies, notes)] == [0o600, 0o600, 0o644]


def test_a_file_that_is_not_a_library_keeps_its_permissions(library_path: Path):
    library_path.write_text("notes, not a library " * 100)
    library_path.chmod(0o644)

    with pytest.raises(NotALibraryError):
        Library(library_path)

    assert _permissions(library_path) == 0o644


def _delete_the_class(library: Library, class_id: str, document_id: str, chat: int) -> None:
    library.delete_class(class_id)


def _delete_the_file_and_the_chat(
    library: Library, class_id: str, document_id: str, chat: int
) -> None:
    library.delete_document(class_id, document_id)
    library.delete_conversation(class_id, chat)


@pytest.mark.parametrize("delete", [_delete_the_class, _delete_the_file_and_the_chat])
def test_deleted_course_text_and_questions_are_gone_from_the_file(
    library_path: Path, delete: Callable[[Library, str, str, int], None]
):
    secrets = (b"the-file-itself", b"Saprolite", b"saprolite")
    with Library(library_path) as library:
        ids = _filled(library)
    assert all(each in library_path.read_bytes() for each in secrets)

    with Library(library_path) as library:
        delete(library, *ids)
        assert library.check() == []

    assert [each for each in secrets if each in library_path.read_bytes()] == []


def test_deleting_still_works_when_there_is_no_room_to_clear_the_text(library: Library):
    ids = _filled(library)
    connection = library._connection
    refused: list[int] = []

    class NoRoomToClear:
        in_transaction = property(lambda self: connection.in_transaction)

        def execute(self, sql: str, *values: object):
            clearing = connection.execute("PRAGMA secure_delete").fetchone() == (1,)
            if sql.startswith("DELETE") and clearing:
                refused.append(1)
                full = sqlite3.OperationalError("database or disk is full")
                full.sqlite_errorcode = sqlite3.SQLITE_FULL
                raise full
            return connection.execute(sql, *values)

    library._connection = NoRoomToClear()  # type: ignore[assignment]
    try:
        library.delete_class(ids[0])
    finally:
        library._connection = connection

    assert refused == [1]
    assert library.list_classes() == []
    assert connection.execute("PRAGMA secure_delete").fetchone() == (1,)
