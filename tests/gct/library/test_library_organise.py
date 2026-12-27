"""Organising a class library for the window: when files were added, deleting and moving chats,
naming chats, the pages answers cited, and a file's first page (schema version 9 and later).

Everything is generated here; no model is called.
"""

from __future__ import annotations

import sqlite3
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from old_library import undo_version_13

from gct.grounder.answer import GrounderState
from gct.ingest.parse import ParsedUnit
from gct.ingest.pictures import Box, PagePicture
from gct.library import (
    Library,
    LibraryError,
    UnknownClassError,
    UnknownConversationError,
    UnknownDocumentError,
    schema,
)
from gct.library.store import (
    TITLE_LIMIT,
    ConversationTitleError,
    Document,
    Exchange,
    SavedCitation,
    SavedFile,
)

NOTES = ["Hydrology studies water.", "Base flow is fed by groundwater.", "Clay slows recharge."]
SLIDES = ["The Ostren League began in 1204."]
FIRST = datetime(2026, 12, 6, 12, 0, tzinfo=UTC)


def _save(library: Library, class_id: str, filename: str, pages: list[str]) -> Document:
    return library.save_document(
        class_id,
        filename,
        f"%PDF-1.7 {filename} {pages!r}".encode(),
        len(pages),
        [
            ParsedUnit(text=text, file=filename, page_or_slide=number)
            for number, text in enumerate(pages, start=1)
        ],
    ).document


def _asked(
    question: str,
    minutes: int = 0,
    cites: tuple[tuple[str, int], ...] = (),
    state: GrounderState = GrounderState.GROUNDED,
) -> Exchange:
    return Exchange(
        asked_at=FIRST + timedelta(minutes=minutes),
        question=question,
        state=state,
        answer="An answer. [S1]",
        nothing_matched=False,
        gaps=("Not in the notes.",) if state is GrounderState.PARTIAL else (),
        unchecked_because=(
            ("[S9] is not one of the sources it was given.",)
            if state is GrounderState.INTEGRITY_FLAGGED
            else ()
        ),
        citations=tuple(
            SavedCitation(f"S{n}", file, page, f"passage-{file}-{page}")
            for n, (file, page) in enumerate(cites, start=1)
        ),
        answered_by="a test model",
    )


def _added(library: Library, class_id: str) -> dict[str, datetime]:
    covers = library.document_covers().get(class_id, [])
    return {each.id: each.added_at for each in covers if each.added_at is not None}


def _cited_places(library: Library, class_id: str) -> set[tuple[str, int]]:
    """The pages the Map shows as cited. Home counts as many while no two files share a name."""
    documents = library.list_documents(class_id)
    names = {each.id: each.filename for each in documents}
    cited = library.cited_document_pages(class_id, documents)
    places = {(names[document_id], page) for document_id, page, _ in cited}
    assert library.cited_page_counts(library.document_covers())[class_id] == len(places)
    return places


def _rows(path: Path, sql: str) -> list[tuple[object, ...]]:
    connection = sqlite3.connect(path)
    try:
        return connection.execute(sql).fetchall()
    finally:
        connection.close()


def test_a_newly_saved_file_is_dated_in_utc_to_the_second_and_a_repeat_keeps_its_date(
    library: Library,
):
    hydrology = library.create_class("Hydrology")
    before = datetime.now(UTC).replace(microsecond=0)

    document = _save(library, hydrology.id, "lecture-01.pdf", NOTES)
    again = _save(library, hydrology.id, "lecture-01.pdf", NOTES)

    added = _added(library, hydrology.id)
    assert again.id == document.id
    assert list(added) == [document.id]
    assert added[document.id].tzinfo is not None
    assert before <= added[document.id] <= datetime.now(UTC)
    assert added[document.id].microsecond == 0


def test_deleting_a_file_removes_its_date(library: Library, library_path: Path):
    hydrology = library.create_class("Hydrology")
    document = _save(library, hydrology.id, "lecture-01.pdf", NOTES)

    library.delete_document(hydrology.id, document.id)

    assert _added(library, hydrology.id) == {}
    assert _rows(library_path, "SELECT count(*) FROM document_added") == [(0,)]
    assert library.check() == []


def _version_5_library(path: Path, monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """A library with a class, an old file, a chat and a citation, made as version 5 was."""
    with monkeypatch.context() as before_6:
        before_6.setattr(schema, "VERSION", 5)
        later = (
            *schema.PICTURES,
            *schema.REVIEW,
            schema.WORKED_EXAMPLES,
            schema.DOCUMENT_ADDED,
            schema.CONVERSATION_TITLES,
            schema.MESSAGE_FILES,
            *schema.SLIDE_PASSAGES,
            schema.MADE_UP_CITES_NOTHING,
        )
        before_6.setattr(
            schema, "STATEMENTS", tuple(s for s in schema.STATEMENTS if s not in later)
        )
        before_6.setattr(schema, "UPGRADES", {})
        with Library(path) as old:
            hydrology = old.create_class("Hydrology")
            old.create_class("Geology")
        connection = sqlite3.connect(path)
        try:
            connection.execute("PRAGMA foreign_keys = ON")
            connection.execute(
                "INSERT INTO documents (id, class_id, filename, sha256, page_count, original) "
                "VALUES ('old-file', ?, 'lecture-01.pdf', ?, 1, x'25504446')",
                (hydrology.id, "a" * 64),
            )
            connection.execute(
                "INSERT INTO pages (document_id, page_count, page_or_slide, text) "
                "VALUES ('old-file', 1, 1, 'Hydrology studies water.')"
            )
            connection.commit()
        finally:
            connection.close()
        with Library(path) as old:
            old.save_exchange(
                hydrology.id,
                _asked("What is hydrology?", cites=(("lecture-01.pdf", 1),)),
                conversation=None,
            )
    undo_version_13(path)
    return [hydrology.id]


def test_a_version_5_library_is_upgraded_in_place_with_a_copy_and_old_files_have_no_date(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    folder = tmp_path / "library"
    folder.mkdir()
    path = folder / "tutor.sqlite3"
    [hydrology_id] = _version_5_library(path, monkeypatch)
    assert _rows(path, "PRAGMA user_version") == [(5,)]
    assert _rows(path, "SELECT name FROM sqlite_schema WHERE name = 'document_added'") == []
    assert _rows(path, "SELECT name FROM sqlite_schema WHERE name = 'page_pictures'") == []
    before = path.read_bytes()

    with Library(path) as upgraded:
        assert upgraded.upgraded is not None
        assert (upgraded.upgraded.from_version, upgraded.upgraded.to_version) == (5, schema.VERSION)
        copy = upgraded.upgraded.copy
        assert upgraded.check() == []
        assert [c.name for c in upgraded.list_classes()] == ["Geology", "Hydrology"]
        [document] = upgraded.list_documents(hydrology_id)
        assert document.filename == "lecture-01.pdf"
        assert _added(upgraded, hydrology_id) == {}
        [summary] = upgraded.list_conversations(hydrology_id)
        assert (summary.first_question, summary.title) == ("What is hydrology?", None)
        assert _cited_places(upgraded, hydrology_id) == {("lecture-01.pdf", 1)}
        assert upgraded.documents_to_draw() == 1
        assert upgraded.picture_state("old-file") is None

    assert copy == folder / f"tutor.before-upgrade-to-v{schema.VERSION}.sqlite3"
    assert copy.read_bytes() == before
    assert _rows(path, "PRAGMA user_version") == [(schema.VERSION,)]
    assert _rows(path, "SELECT name FROM sqlite_schema WHERE name = 'page_pictures'") == [
        ("page_pictures",)
    ]


def _version_6_library(path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[str, str]:
    """A library as version 6 made it: pictures and marks kept, but no dates or chat names."""
    with monkeypatch.context() as before_7:
        before_7.setattr(schema, "VERSION", 6)
        later = (
            *schema.REVIEW,
            schema.WORKED_EXAMPLES,
            schema.CONVERSATION_TITLES,
            schema.MADE_UP_CITES_NOTHING,
        )
        before_7.setattr(
            schema, "STATEMENTS", tuple(s for s in schema.STATEMENTS if s not in later)
        )
        before_7.setattr(schema, "UPGRADES", {})
        with Library(path) as old:
            hydrology = old.create_class("Hydrology")
            document = _save(old, hydrology.id, "lecture-01.pdf", NOTES)
            [wanted, *_] = old.passages_to_place(document.id, [1])
            old.save_pictures(
                document.id,
                [PagePicture(1, 20, 30, b"first-page-picture")],
                {wanted.id: [Box(0.1, 0.2, 0.5, 0.6)]},
                state="drawn",
                skipped=[3],
            )
            old.save_exchange(
                hydrology.id,
                _asked("What is hydrology?", cites=(("lecture-01.pdf", 1),)),
                conversation=None,
            )
    connection = sqlite3.connect(path)
    try:
        connection.execute("DROP TABLE document_added")
        connection.execute("DROP TABLE message_files")
        connection.execute("DROP TABLE notes_passages")
        connection.execute("DROP TABLE earlier_passages")
        connection.commit()
    finally:
        connection.close()
    undo_version_13(path)
    return hydrology.id, document.id


def test_a_version_6_library_is_upgraded_in_place_and_keeps_its_pictures_and_marks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    folder = tmp_path / "library"
    folder.mkdir()
    path = folder / "tutor.sqlite3"
    hydrology_id, document_id = _version_6_library(path, monkeypatch)
    assert _rows(path, "PRAGMA user_version") == [(6,)]
    assert _rows(path, "SELECT name FROM sqlite_schema WHERE name = 'conversation_titles'") == []
    before = path.read_bytes()

    with Library(path) as upgraded:
        assert upgraded.upgraded is not None
        assert (upgraded.upgraded.from_version, upgraded.upgraded.to_version) == (6, schema.VERSION)
        copy = upgraded.upgraded.copy
        assert upgraded.check() == []
        [document] = upgraded.list_documents(hydrology_id)
        assert document.id == document_id
        picture = upgraded.page_picture(document_id, 1)
        assert picture == PagePicture(1, 20, 30, b"first-page-picture")
        assert upgraded.picture_state(document_id) == "drawn"
        assert upgraded.pages_without_pictures(document_id) == [2]
        [passage] = [
            found
            for found in (
                upgraded.passage(hydrology_id, pid)
                for (pid,) in sqlite3.connect(path).execute("SELECT stable_id FROM passages")
            )
            if found.page_or_slide == 1
        ]
        assert upgraded.marks_in_document(passage.document_id, passage.id) == [
            Box(0.1, 0.2, 0.5, 0.6)
        ]
        assert _added(upgraded, hydrology_id) == {}
        [summary] = upgraded.list_conversations(hydrology_id)
        assert (summary.first_question, summary.title) == ("What is hydrology?", None)
        assert _cited_places(upgraded, hydrology_id) == {("lecture-01.pdf", 1)}
        upgraded.rename_conversation(hydrology_id, 1, "Water")
        assert upgraded.list_conversations(hydrology_id)[0].title == "Water"

    assert copy == folder / f"tutor.before-upgrade-to-v{schema.VERSION}.sqlite3"
    assert copy.read_bytes() == before
    assert _rows(path, "PRAGMA user_version") == [(schema.VERSION,)]
    assert _rows(path, "SELECT name FROM sqlite_schema WHERE name = 'review_questions'") == [
        ("review_questions",)
    ]


def _version_7_library(path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[str, str]:
    """A library as version 7 made it: review questions kept, but no dates or chat names."""
    with monkeypatch.context() as before_8:
        before_8.setattr(schema, "VERSION", 7)
        later = (
            schema.WORKED_EXAMPLES,
            schema.CONVERSATION_TITLES,
            schema.MADE_UP_CITES_NOTHING,
        )
        before_8.setattr(
            schema, "STATEMENTS", tuple(s for s in schema.STATEMENTS if s not in later)
        )
        before_8.setattr(schema, "UPGRADES", {})
        with Library(path) as old:
            hydrology = old.create_class("Hydrology")
            document = _save(old, hydrology.id, "lecture-01.pdf", NOTES)
            [passage] = [
                found
                for found in (
                    old.passage(hydrology.id, pid)
                    for (pid,) in sqlite3.connect(path).execute("SELECT stable_id FROM passages")
                )
                if found.page_or_slide == 1
            ]
            old.add_review_question(
                hydrology.id,
                passage.id,
                question="What does hydrology study?",
                reference="Hydrology studies water.",
                written_by="a stand-in",
                source="pages",
                today=datetime(2026, 12, 18).date(),
            )
            old.save_exchange(
                hydrology.id,
                _asked("What is hydrology?", cites=(("lecture-01.pdf", 1),)),
                conversation=None,
            )
    connection = sqlite3.connect(path)
    try:
        connection.execute("DROP TABLE document_added")
        connection.execute("DROP TABLE message_files")
        connection.execute("DROP TABLE notes_passages")
        connection.execute("DROP TABLE earlier_passages")
        connection.commit()
    finally:
        connection.close()
    undo_version_13(path)
    return hydrology.id, document.id


def test_a_version_7_library_is_upgraded_in_place_and_keeps_its_review_questions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    folder = tmp_path / "library"
    folder.mkdir()
    path = folder / "tutor.sqlite3"
    hydrology_id, document_id = _version_7_library(path, monkeypatch)
    assert _rows(path, "PRAGMA user_version") == [(7,)]
    assert _rows(path, "SELECT name FROM sqlite_schema WHERE name = 'document_added'") == []
    before = path.read_bytes()

    with Library(path) as upgraded:
        assert upgraded.upgraded is not None
        assert (upgraded.upgraded.from_version, upgraded.upgraded.to_version) == (7, schema.VERSION)
        copy = upgraded.upgraded.copy
        assert upgraded.check() == []
        [document] = upgraded.list_documents(hydrology_id)
        assert document.id == document_id
        assert _added(upgraded, hydrology_id) == {}
        [question] = upgraded.due_review_questions(hydrology_id, datetime(2026, 12, 18).date(), 10)
        assert question.question == "What does hydrology study?"
        [summary] = upgraded.list_conversations(hydrology_id)
        assert (summary.first_question, summary.title) == ("What is hydrology?", None)
        upgraded.rename_conversation(hydrology_id, 1, "Water")
        assert upgraded.list_conversations(hydrology_id)[0].title == "Water"

    assert copy == folder / f"tutor.before-upgrade-to-v{schema.VERSION}.sqlite3"
    assert copy.read_bytes() == before
    assert _rows(path, "PRAGMA user_version") == [(schema.VERSION,)]


def _version_8_library(path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[str, str]:
    """A library as version 8 made it: review and example tables, no dates or chat names."""
    with monkeypatch.context() as before_9:
        before_9.setattr(schema, "VERSION", 8)
        later = (schema.CONVERSATION_TITLES, schema.MADE_UP_CITES_NOTHING)
        before_9.setattr(
            schema, "STATEMENTS", tuple(s for s in schema.STATEMENTS if s not in later)
        )
        before_9.setattr(schema, "UPGRADES", {})
        with Library(path) as old:
            hydrology = old.create_class("Hydrology")
            document = _save(old, hydrology.id, "lecture-01.pdf", NOTES)
            [passage] = [
                found
                for found in (
                    old.passage(hydrology.id, pid)
                    for (pid,) in sqlite3.connect(path).execute("SELECT stable_id FROM passages")
                )
                if found.page_or_slide == 1
            ]
            old.add_review_question(
                hydrology.id,
                passage.id,
                question="What does hydrology study?",
                reference="Hydrology studies water.",
                written_by="a stand-in",
                source="pages",
                today=datetime(2026, 12, 18).date(),
            )
            old.save_exchange(
                hydrology.id,
                _asked("What is hydrology?", cites=(("lecture-01.pdf", 1),)),
                conversation=None,
            )
    connection = sqlite3.connect(path)
    try:
        connection.execute("DROP TABLE document_added")
        connection.execute("DROP TABLE message_files")
        connection.execute("DROP TABLE notes_passages")
        connection.execute("DROP TABLE earlier_passages")
        connection.commit()
    finally:
        connection.close()
    undo_version_13(path)
    return hydrology.id, document.id


def test_a_version_8_library_is_upgraded_in_place_and_keeps_its_review_and_examples_tables(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    folder = tmp_path / "library"
    folder.mkdir()
    path = folder / "tutor.sqlite3"
    hydrology_id, document_id = _version_8_library(path, monkeypatch)
    assert _rows(path, "PRAGMA user_version") == [(8,)]
    assert _rows(path, "SELECT name FROM sqlite_schema WHERE name = 'document_added'") == []
    before = path.read_bytes()

    with Library(path) as upgraded:
        assert upgraded.upgraded is not None
        assert (upgraded.upgraded.from_version, upgraded.upgraded.to_version) == (8, schema.VERSION)
        copy = upgraded.upgraded.copy
        assert upgraded.check() == []
        [document] = upgraded.list_documents(hydrology_id)
        assert document.id == document_id
        assert _added(upgraded, hydrology_id) == {}
        [question] = upgraded.due_review_questions(hydrology_id, datetime(2026, 12, 18).date(), 10)
        assert question.question == "What does hydrology study?"
        [summary] = upgraded.list_conversations(hydrology_id)
        assert (summary.first_question, summary.title) == ("What is hydrology?", None)
        upgraded.rename_conversation(hydrology_id, 1, "Water")
        assert upgraded.list_conversations(hydrology_id)[0].title == "Water"

    assert copy == folder / f"tutor.before-upgrade-to-v{schema.VERSION}.sqlite3"
    assert copy.read_bytes() == before
    assert _rows(path, "PRAGMA user_version") == [(schema.VERSION,)]


def test_a_files_first_page_is_listed_whole_under_its_own_class_only(library: Library):
    hydrology = library.create_class("Hydrology")
    library.create_class("Geology")
    _save(library, hydrology.id, "lecture-01.pdf", NOTES)

    covers = library.document_covers()

    assert {
        class_id: [each.first_page for each in listed] for class_id, listed in covers.items()
    } == {hydrology.id: [NOTES[0]]}


def test_a_conversation_lists_its_newest_question_time_and_the_order_is_unchanged(
    library: Library,
):
    hydrology = library.create_class("Hydrology")
    library.save_exchange(hydrology.id, _asked("One?", 0), conversation=None)
    library.save_exchange(hydrology.id, _asked("Two?", 5), conversation=None)
    library.save_exchange(hydrology.id, _asked("One again?", 30), conversation=1)

    first, second = library.list_conversations(hydrology.id)

    assert (first.number, first.started_at, first.last_asked_at) == (
        1,
        FIRST,
        FIRST + timedelta(minutes=30),
    )
    assert (second.number, second.started_at, second.last_asked_at) == (
        2,
        FIRST + timedelta(minutes=5),
        FIRST + timedelta(minutes=5),
    )


def test_words_that_hold_half_a_character_are_saved_with_a_replacement_mark_and_nothing_is_lost(
    library: Library, library_path: Path
):
    hydrology = library.create_class("Hydrology")
    _save(library, hydrology.id, "lecture-01.pdf", NOTES)
    [(passage,)] = _rows(library_path, "SELECT stable_id FROM passages WHERE page_or_slide = 1")
    cut = replace(
        _asked("Why \ud83d? \U0001f30a"),
        understood_as="Why \ud83d is it?",
        answer="Because \udc00. [S1]",
        gaps=("Half \ud83d",),
    )

    library.save_exchange(hydrology.id, cut, conversation=None)
    card, _ = library.add_review_question(
        hydrology.id,
        str(passage),
        question="What \ud83d?",
        reference="Water \ud83d",
        written_by="a stand-in",
        source="pages",
        today=FIRST.date(),
    )
    library.record_review(
        hydrology.id,
        card.id,
        outcome="missed",
        given="Rain \ud83d",
        answered_at=FIRST,
        streak=0,
        due_on=FIRST.date(),
    )

    [saved] = library.conversation(hydrology.id, 1)
    assert saved.question == "Why \ufffd? \U0001f30a"
    assert (saved.understood_as, saved.answer) == ("Why \ufffd is it?", "Because \ufffd. [S1]")
    assert (card.question, card.reference) == ("What \ufffd?", "Water \ufffd")
    assert _rows(library_path, "SELECT given FROM review_attempts") == [("Rain \ufffd",)]


def test_deleting_a_conversation_removes_its_messages_and_citations_and_keeps_the_others(
    library: Library, library_path: Path
):
    hydrology = library.create_class("Hydrology")
    _save(library, hydrology.id, "lecture-01.pdf", NOTES)
    cites = (("lecture-01.pdf", 2),)
    library.save_exchange(hydrology.id, _asked("One?", cites=cites), conversation=None)
    library.save_exchange(hydrology.id, _asked("Two?", cites=cites), conversation=None)

    library.delete_conversation(hydrology.id, 1)

    assert [c.number for c in library.list_conversations(hydrology.id)] == [2]
    assert _rows(library_path, "SELECT question FROM messages") == [("Two?",)]
    assert _rows(library_path, "SELECT count(*) FROM citations") == [(1,)]
    assert library.check() == []


def test_deleting_an_unknown_conversation_or_class_is_refused_in_the_stores_words(
    library: Library,
):
    hydrology = library.create_class("Hydrology")

    with pytest.raises(UnknownConversationError, match="That chat is no longer in this class"):
        library.delete_conversation(hydrology.id, 4)
    with pytest.raises(UnknownClassError, match="That class is no longer in your library"):
        library.delete_conversation("no-such-class", 1)


def test_moving_a_conversation_numbers_it_after_the_targets_and_keeps_its_messages(
    library: Library,
):
    hydrology = library.create_class("Hydrology")
    geology = library.create_class("Geology")
    library.save_exchange(geology.id, _asked("Rocks?"), conversation=None)
    library.save_exchange(hydrology.id, _asked("Water?", 1), conversation=None)
    library.save_exchange(hydrology.id, _asked("Rivers?", 2), conversation=None)
    library.save_exchange(hydrology.id, _asked("More water?", 3), conversation=1)
    library.rename_conversation(hydrology.id, 1, "Water basics")
    kept = library.conversation(hydrology.id, 1)

    moved = library.move_conversation(hydrology.id, 1, geology.id)

    assert moved == 2
    assert library.conversation(geology.id, 2) == kept
    assert [(c.number, c.title) for c in library.list_conversations(geology.id)] == [
        (1, None),
        (2, "Water basics"),
    ]
    assert [c.number for c in library.list_conversations(hydrology.id)] == [2]
    assert library.check() == []


def test_a_new_chat_never_gets_the_number_of_one_that_was_deleted_or_moved_away(
    library: Library, library_path: Path
):
    hydrology = library.create_class("Hydrology")
    geology = library.create_class("Geology")
    library.save_exchange(hydrology.id, _asked("Water?"), conversation=None)
    library.save_exchange(hydrology.id, _asked("Rivers?"), conversation=None)

    library.delete_conversation(hydrology.id, 2)
    with Library(library_path) as reopened:
        assert reopened.save_exchange(hydrology.id, _asked("Lakes?"), conversation=None) == 3
        assert reopened.move_conversation(hydrology.id, 3, geology.id) == 1
        assert reopened.save_exchange(hydrology.id, _asked("Snow?"), conversation=None) == 4
        with pytest.raises(UnknownConversationError):
            reopened.delete_conversation(hydrology.id, 3)
        assert reopened.move_conversation(geology.id, 1, hydrology.id, want=3) == 3
        assert reopened.move_conversation(hydrology.id, 1, geology.id) == 2


def test_a_deleted_chats_number_stays_taken_when_the_delete_has_to_be_done_again(
    library: Library,
):
    hydrology = library.create_class("Hydrology")
    library.save_exchange(hydrology.id, _asked("Water?"), conversation=None)
    library.save_exchange(hydrology.id, _asked("Rivers?"), conversation=None)
    connection = library._connection
    refused: list[str] = []

    class NoRoomToClear:
        in_transaction = property(lambda self: connection.in_transaction)

        def execute(self, sql: str, *values: object):
            clearing = connection.execute("PRAGMA secure_delete").fetchone() == (1,)
            if sql == "COMMIT" and clearing:
                refused.append(sql)
                full = sqlite3.OperationalError("database or disk is full")
                full.sqlite_errorcode = sqlite3.SQLITE_FULL
                raise full
            return connection.execute(sql, *values)

    library._connection = NoRoomToClear()  # type: ignore[assignment]
    try:
        library.delete_conversation(hydrology.id, 2)
    finally:
        library._connection = connection

    assert refused == ["COMMIT"]
    assert [each.number for each in library.list_conversations(hydrology.id)] == [1]
    assert library.save_exchange(hydrology.id, _asked("Lakes?"), conversation=None) == 3
    assert library.save_exchange(hydrology.id, _asked("Snow?"), conversation=None) == 4


def test_a_move_to_the_same_class_or_between_unknown_classes_changes_nothing(library: Library):
    hydrology = library.create_class("Hydrology")
    library.save_exchange(hydrology.id, _asked("Water?"), conversation=None)

    with pytest.raises(LibraryError, match="already in this class"):
        library.move_conversation(hydrology.id, 1, hydrology.id)
    with pytest.raises(UnknownClassError):
        library.move_conversation(hydrology.id, 1, "no-such-class")
    with pytest.raises(UnknownClassError):
        library.move_conversation("no-such-class", 1, hydrology.id)
    geology = library.create_class("Geology")
    with pytest.raises(UnknownConversationError):
        library.move_conversation(hydrology.id, 9, geology.id)

    assert [c.number for c in library.list_conversations(hydrology.id)] == [1]
    assert library.list_conversations(geology.id) == []


def test_renaming_a_conversation_trims_the_title_and_a_second_rename_replaces_it(
    library: Library,
):
    hydrology = library.create_class("Hydrology")
    library.save_exchange(hydrology.id, _asked("Water?"), conversation=None)

    assert library.rename_conversation(hydrology.id, 1, "  Exam prep  ") == "Exam prep"
    assert library.rename_conversation(hydrology.id, 1, "Final exam") == "Final exam"

    [summary] = library.list_conversations(hydrology.id)
    assert (summary.title, summary.first_question) == ("Final exam", "Water?")


@pytest.mark.parametrize(
    ("title", "message"),
    [
        ("   ", "at least one visible character"),
        ("x" * (TITLE_LIMIT + 1), f"{TITLE_LIMIT} characters or fewer"),
        ("\ud800", "cannot be saved"),
    ],
)
def test_a_bad_conversation_title_is_refused_and_the_old_one_stays(
    library: Library, title: str, message: str
):
    hydrology = library.create_class("Hydrology")
    library.save_exchange(hydrology.id, _asked("Water?"), conversation=None)
    library.rename_conversation(hydrology.id, 1, "Kept")

    with pytest.raises(ConversationTitleError, match=message):
        library.rename_conversation(hydrology.id, 1, title)

    assert library.list_conversations(hydrology.id)[0].title == "Kept"


def test_a_title_of_exactly_the_limit_is_accepted(library: Library):
    hydrology = library.create_class("Hydrology")
    library.save_exchange(hydrology.id, _asked("Water?"), conversation=None)

    assert library.rename_conversation(hydrology.id, 1, "y" * TITLE_LIMIT) == "y" * TITLE_LIMIT


def test_renaming_an_unknown_conversation_is_refused_and_deleting_the_chat_drops_its_title(
    library: Library, library_path: Path
):
    hydrology = library.create_class("Hydrology")
    library.save_exchange(hydrology.id, _asked("Water?"), conversation=None)
    with pytest.raises(UnknownConversationError):
        library.rename_conversation(hydrology.id, 2, "Nope")
    library.rename_conversation(hydrology.id, 1, "Gone soon")

    library.delete_conversation(hydrology.id, 1)

    assert _rows(library_path, "SELECT count(*) FROM conversation_titles") == [(0,)]


def test_cited_pages_count_each_place_once_and_only_while_the_file_and_page_exist(
    library: Library,
):
    hydrology = library.create_class("Hydrology")
    geology = library.create_class("Geology")
    lecture = _save(library, hydrology.id, "lecture-01.pdf", NOTES)
    _save(library, hydrology.id, "deck.pptx", SLIDES)
    library.save_exchange(
        hydrology.id,
        _asked("A?", cites=(("lecture-01.pdf", 2), ("deck.pptx", 1), ("gone.pdf", 1))),
        conversation=None,
    )
    library.save_exchange(
        hydrology.id,
        _asked("B?", cites=(("lecture-01.pdf", 2), ("lecture-01.pdf", 3))),
        conversation=None,
    )
    library.save_exchange(
        geology.id, _asked("C?", cites=(("lecture-01.pdf", 1),)), conversation=None
    )

    assert _cited_places(library, hydrology.id) == {
        ("lecture-01.pdf", 2),
        ("lecture-01.pdf", 3),
        ("deck.pptx", 1),
    }
    assert _cited_places(library, geology.id) == set()
    library.delete_document(hydrology.id, lecture.id)
    assert _cited_places(library, hydrology.id) == {("deck.pptx", 1)}


def test_pages_only_an_unchecked_answer_cited_are_not_counted_as_cited(library: Library):
    hydrology = library.create_class("Hydrology")
    _save(library, hydrology.id, "lecture-01.pdf", NOTES)
    library.save_exchange(
        hydrology.id, _asked("A?", 0, (("lecture-01.pdf", 1),)), conversation=None
    )
    library.save_exchange(
        hydrology.id,
        _asked("B?", 1, (("lecture-01.pdf", 2),), GrounderState.PARTIAL),
        conversation=None,
    )
    library.save_exchange(
        hydrology.id,
        _asked(
            "C?", 2, (("lecture-01.pdf", 1), ("lecture-01.pdf", 3)), GrounderState.INTEGRITY_FLAGGED
        ),
        conversation=None,
    )

    assert _cited_places(library, hydrology.id) == {
        ("lecture-01.pdf", 1),
        ("lecture-01.pdf", 2),
    }
    [unchecked] = library.conversation(hydrology.id, 3)
    assert [(each.file, each.page_or_slide) for each in unchecked.citations] == [
        ("lecture-01.pdf", 1),
        ("lecture-01.pdf", 3),
    ]


def _cites(library: Library, document: Document, *pages: int) -> Exchange:
    passages = library.page_passages(document.class_id)[document.id]
    return replace(
        _asked("Water?"),
        citations=tuple(
            SavedCitation(f"S{n}", document.filename, page, passages[page])
            for n, page in enumerate(pages, start=1)
        ),
        picked=(SavedFile(document.id, document.filename),),
    )


def _names(library: Library, class_id: str) -> list[tuple[list[str], list[str]]]:
    return [
        ([each.file for each in saved.citations], [each.filename for each in saved.picked])
        for saved in library.conversation(class_id, 1)
    ]


def _credited(library: Library, class_id: str) -> set[tuple[str, int]]:
    files = library.list_documents(class_id)
    names = {each.id: each.filename for each in files}
    marked = {
        (names[document_id], page)
        for document_id, page, _ in library.cited_document_pages(class_id, files)
    }
    assert marked == library.pages_cited_once(class_id)
    assert len(marked) == library.cited_page_counts(library.document_covers())[class_id]
    return marked


def test_a_deleted_files_answers_keep_its_last_name_and_credit_no_file_with_its_first_name(
    library: Library,
):
    hydrology = library.create_class("Hydrology")
    used = _save(library, hydrology.id, "week1.pdf", NOTES)
    library.save_exchange(hydrology.id, _cites(library, used, 1, 2), conversation=None)
    library.rename_document(hydrology.id, used.id, "Chapter one")
    _save(library, hydrology.id, "week1.pdf", NOTES[::-1])
    original = library.original(used.id)
    assert _credited(library, hydrology.id) == {("Chapter one.pdf", 1), ("Chapter one.pdf", 2)}

    library.delete_document(hydrology.id, used.id)

    assert _names(library, hydrology.id) == [(["Chapter one.pdf"] * 2, ["Chapter one.pdf"])]
    assert _credited(library, hydrology.id) == set()

    units = [ParsedUnit(text, "Lecture 1.pdf", page) for page, text in enumerate(NOTES, start=1)]
    again = library.save_document(hydrology.id, "Lecture 1.pdf", original, len(NOTES), units)
    assert _names(library, hydrology.id) == [(["Lecture 1.pdf"] * 2, ["Chapter one.pdf"])]
    assert again.document.id != used.id
    assert _credited(library, hydrology.id) == {("Lecture 1.pdf", 1), ("Lecture 1.pdf", 2)}


def test_a_file_renamed_back_and_two_files_that_swapped_names_keep_their_own_answers(
    library: Library,
):
    hydrology = library.create_class("Hydrology")
    one = _save(library, hydrology.id, "one.pdf", NOTES)
    two = _save(library, hydrology.id, "two.pdf", NOTES[::-1])
    library.save_exchange(hydrology.id, _cites(library, one, 1), conversation=None)
    library.save_exchange(hydrology.id, _cites(library, two, 2), conversation=1)
    for document, name in ((one, "x"), (two, "one"), (one, "two"), (one, "y"), (one, "two")):
        library.rename_document(hydrology.id, document.id, name)
    swapped = [(["two.pdf"], ["two.pdf"]), (["one.pdf"], ["one.pdf"])]
    assert _names(library, hydrology.id) == swapped

    library.delete_document(hydrology.id, one.id)

    assert _names(library, hydrology.id) == swapped
    assert _credited(library, hydrology.id) == {("one.pdf", 2)}


@pytest.mark.parametrize("whole_class", [False, True])
def test_a_moved_chat_keeps_the_last_name_of_a_file_deleted_from_its_first_class(
    library: Library, whole_class: bool
):
    hydrology = library.create_class("Hydrology")
    geology = library.create_class("Geology")
    used = _save(library, hydrology.id, "week1.pdf", NOTES)
    _save(library, geology.id, "week1.pdf", NOTES[::-1])
    library.save_exchange(hydrology.id, _cites(library, used, 1), conversation=None)
    library.move_conversation(hydrology.id, 1, geology.id)
    library.rename_document(hydrology.id, used.id, "Chapter one")

    if whole_class:
        library.delete_class(hydrology.id)
    else:
        library.delete_document(hydrology.id, used.id)

    assert _names(library, geology.id) == [(["Chapter one.pdf"], ["Chapter one.pdf"])]
    assert _credited(library, geology.id) == set()


def test_a_delete_that_fails_leaves_the_names_saved_with_answers_alone(
    library: Library, library_path: Path
):
    hydrology = library.create_class("Hydrology")
    geology = library.create_class("Geology")
    used = _save(library, hydrology.id, "week1.pdf", NOTES)
    library.save_exchange(hydrology.id, _cites(library, used, 1), conversation=None)
    library.rename_document(hydrology.id, used.id, "Chapter one")

    with pytest.raises(UnknownDocumentError):
        library.delete_document(geology.id, used.id)

    assert _rows(library_path, "SELECT file FROM citations") == [("week1.pdf",)]
    assert _names(library, hydrology.id) == [(["Chapter one.pdf"], ["Chapter one.pdf"])]
