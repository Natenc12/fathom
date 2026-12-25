"""Version 14 gives the passages a library already holds the lines of their pages.

Every library up to version 13 kept a passage's words on one line, so Claude read code with its
lines run together. The upgrade lays each passage out again from the page text the library holds:
only the white space inside a passage changes. Search by meaning also reads twice as far into a
passage now, so passages that were cut short are read again in the background, and until then
their earlier numbers are used.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Sequence
from datetime import UTC, date, datetime
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pytest
from old_library import undo_version_14

from gct.grounder.answer import GrounderState
from gct.ingest.parse import NOTES_HEADING, ParsedUnit
from gct.library import Exchange, Library, SavedCitation, cli, schema
from gct.library.helper import Helper
from gct.providers.standin import StandInGeneration
from gct.search import meaning, model
from gct.search.combined import find
from gct.search.keyword import search

CODE = "def drain(wells):\n    for well in wells:\n        well.pump()\n    return len(wells)"
LONG = "\n".join(
    f"  Line {n} says how fast the water in well {n} fell that summer." for n in range(60)
)
SLIDE = f"Loops\n    for well in wells:\n        well.pump()\n\n{NOTES_HEADING}\nSay it\nslowly."
PROSE = "Base flow is fed by groundwater."
PASSAGES, CUT_SHORT = 8, 4
FILES = (("code.pdf", (CODE, LONG, "")), ("week1.pptx", (SLIDE,)), ("notes.pdf", (PROSE,)))
NOW = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)


class Reader:
    """A stand-in search model. It keeps the texts it reads, and was cut short past 100 words."""

    def __init__(self) -> None:
        self.read: list[str] = []

    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
        self.read += texts
        vectors = np.ones((len(texts), model.DIMENSIONS), dtype=np.float32)
        vectors[:, 0] = [len(text.split()) for text in texts]
        return vectors

    def was_cut_short(self, text: str) -> bool:
        return len(text.split()) > 100


def missing() -> Reader:
    raise model.ModelMissingError("The search model is not at /nowhere.")


def rows(path: Path, sql: str) -> list[tuple[object, ...]]:
    connection = sqlite3.connect(path)
    try:
        return connection.execute(sql).fetchall()
    finally:
        connection.close()


def everything(path: Path) -> dict[str, list[tuple[object, ...]]]:
    tables = rows(path, "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
    return {str(name): rows(path, f"SELECT * FROM {name} ORDER BY 1") for (name,) in tables}


def add_files(library: Library, class_id: str) -> None:
    for filename, pages in FILES:
        units = [ParsedUnit(text, filename, n) for n, text in enumerate(pages, start=1) if text]
        original = f"{filename} cannot be read again".encode()
        library.save_document(class_id, filename, original, len(pages), units)


@pytest.fixture
def today(library_path: Path) -> dict[str, list[tuple[object, ...]]]:
    """Every row of a library made today: three files with their passages prepared, a chat that
    cites the code and a review question about it."""
    with Library(library_path) as library:
        hydrology = library.create_class("Hydrology")
        add_files(library, hydrology.id)
        [(code,)] = rows(library_path, "SELECT stable_id FROM passages WHERE text LIKE 'def %'")
        library.save_exchange(
            hydrology.id,
            Exchange(
                asked_at=NOW,
                question="What does drain do?",
                state=GrounderState.GROUNDED,
                answer="It pumps each well. [S1]",
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=(SavedCitation("S1", "code.pdf", 1, str(code)),),
                answered_by="a stand-in",
            ),
            conversation=None,
        )
        library.add_review_question(
            hydrology.id,
            str(code),
            question="What does drain return?",
            reference="return len(wells)",
            written_by="a stand-in",
            source="pages",
            today=NOW.date(),
        )
        meaning.prepare(library, hydrology.id, Reader())
    return everything(library_path)


@pytest.fixture
def version_13(today, library_path: Path) -> Path:
    undo_version_14(library_path)
    connection = sqlite3.connect(library_path)
    connection.execute("PRAGMA user_version = 13")
    connection.close()
    return library_path


def test_an_upgraded_library_is_the_one_todays_import_makes(today, version_13: Path):
    before = everything(version_13)
    [(flat,)] = rows(version_13, "SELECT text FROM passages WHERE text LIKE 'def %'")
    assert flat == " ".join(CODE.split())

    with Library(version_13) as library:
        assert library.upgraded is not None
        assert (library.upgraded.from_version, library.upgraded.to_version) == (13, schema.VERSION)
        assert library.check() == []

    after = everything(version_13)
    waiting = after.pop("passages_to_read")
    assert today.pop("passages_to_read") == []
    assert after == today
    assert len(waiting) == len(after["passage_vectors"]) == len(after["passages"])
    assert {table for table in before if before[table] != after[table]} == {"classes", "passages"}
    assert after["classes"] == [(*row, 0) for row in before["classes"]]


def test_a_passages_id_is_the_one_it_always_had(library: Library, library_path: Path):
    """The class, the file, the page, the passage's place and its words, on one line."""
    hydrology = library.create_class("Hydrology")
    add_files(library, hydrology.id)

    saved = rows(
        library_path,
        "SELECT stable_id, sha256, page_or_slide, ordinal, text FROM passages "
        "JOIN documents ON documents.id = document_id",
    )

    assert len(saved) == PASSAGES
    for stable_id, sha256, page, ordinal, text in saved:
        identity = json.dumps([hydrology.id, sha256, page, ordinal, " ".join(str(text).split())])
        assert stable_id == hashlib.sha256(identity.encode("ascii")).hexdigest()


def test_an_earlier_passage_is_not_read_again(version_13: Path):
    connection = sqlite3.connect(version_13)
    connection.execute(
        "INSERT INTO earlier_passages SELECT id FROM passages WHERE text LIKE 'def %'"
    )
    connection.commit()
    connection.close()

    with Library(version_13) as library:
        assert library.passages_left_to_read() == PASSAGES - 1
        assert CODE not in [text for _, text, _ in library.passages_to_read(PASSAGES)]


def test_the_chat_and_the_review_question_still_open_the_code_they_are_about(version_13: Path):
    with Library(version_13) as library:
        [hydrology] = library.list_classes()
        [exchange] = library.conversation(hydrology.id, 1)
        [question] = library.due_review_questions(hydrology.id, date(2027, 1, 1), 10)
        [citation] = exchange.citations

        assert library.passage(hydrology.id, citation.passage_id).text == CODE
        assert question.passage_id == citation.passage_id


def test_a_passage_that_does_not_match_its_page_keeps_its_words(version_13: Path):
    connection = sqlite3.connect(version_13)
    connection.execute("UPDATE pages SET text = 'Other words.' WHERE text LIKE 'def %'")
    connection.commit()
    connection.close()
    before = rows(version_13, "SELECT text FROM passages WHERE text LIKE 'def %'")

    Library(version_13).close()

    assert rows(version_13, "SELECT text FROM passages WHERE text LIKE 'def %'") == before


def test_the_next_question_waits_for_nothing_to_be_read_again(version_13: Path):
    reader = Reader()
    with Library(version_13) as library:
        [hydrology] = library.list_classes()
        found = find(library, hydrology.id, "wells", load_model=lambda: reader)

        assert found.notice is None
        assert reader.read == ["wells"]
        assert library.passages_left_to_read() == PASSAGES


def test_only_passages_that_were_cut_short_are_read_again(
    version_13: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(meaning, "PASSAGES_PER_STEP", 2)
    reader = Reader()
    with Library(version_13) as library:
        library._connection.execute("UPDATE passage_vectors SET vector = zeroblob(length(vector))")
        long = [text for _, text, _ in library.passages_to_read(100) if len(text.split()) > 100]
        assert len(long) == CUT_SHORT

        left = [meaning.read_some_further(library, lambda: reader) for _ in range(3)]

        assert left == [5, 3, 0]
        assert reader.read == long
        assert library.check() == []
    read_again = rows(
        version_13,
        "SELECT passages.text FROM passages JOIN passage_vectors ON passage_id = passages.id "
        "WHERE vector <> zeroblob(length(vector)) ORDER BY passages.id",
    )
    assert read_again == [(text,) for text in long]


def test_a_passage_with_no_numbers_is_the_first_one_read(version_13: Path):
    """An upgrade from version 12 takes away the numbers of passages with joined letters."""
    connection = sqlite3.connect(version_13)
    connection.execute(
        "DELETE FROM passage_vectors WHERE passage_id = (SELECT id FROM passages WHERE text = ?)",
        (PROSE,),
    )
    connection.commit()
    connection.close()
    reader = Reader()

    with Library(version_13) as library:
        [hydrology] = library.list_classes()
        left = meaning.read_some_further(library, lambda: reader)

        assert reader.read[0] == PROSE
        assert len(reader.read) == 1 + CUT_SHORT
        assert left == 0
        assert library.unprepared_passages(hydrology.id, model.NAME, model.DIMENSIONS) == []


def test_a_long_look_through_short_passages_is_cut_into_steps(
    version_13: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(meaning, "PASSAGES_PER_LOOK", 3)
    with Library(version_13) as library:
        left = [meaning.read_some_further(library, Reader) for _ in range(4)]

    assert left == [5, 2, 0, 0]


def test_a_file_deleted_before_it_is_read_again_leaves_nothing_to_do(version_13: Path):
    with Library(version_13) as library:
        [hydrology] = library.list_classes()
        for document in library.list_documents(hydrology.id):
            library.delete_document(hydrology.id, document.id)

        assert library.passages_left_to_read() == 0
        assert meaning.read_some_further(library, missing) == 0


def test_a_file_added_after_the_upgrade_is_never_read_twice(version_13: Path):
    with Library(version_13) as library:
        left = [meaning.read_some_further(library, Reader) for _ in range(PASSAGES)][-1]
        other = library.create_class("Another class")
        add_files(library, other.id)
        meaning.prepare(library, other.id, Reader())

        assert (left, library.passages_left_to_read()) == (0, 0)


def test_the_window_has_the_cut_passages_read_again_once_its_pictures_are_done(
    version_13: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(meaning, "PASSAGES_PER_STEP", 2)
    monkeypatch.setattr("gct.library.pictures.fill_some", lambda _: next(drawing))
    reader = Reader()
    monkeypatch.setattr(meaning.read_some_further, "__defaults__", (lambda: reader,))
    drawing = iter([1, 0, 0, 0])
    replies: list[str] = []
    helper = Helper(cli._place(str(version_13)), StandInGeneration, replies.append)

    def step() -> tuple[object, int]:
        helper.handle(b'{"id": 1, "op": "pictures"}')
        reply = json.loads(replies[-1])
        assert reply["ok"]
        return reply["result"]["remaining"], len(reader.read)

    assert [step() for _ in range(3)] == [(1, 0), (5, 2), (3, 4)]


def test_without_the_search_model_the_background_work_ends_and_waits_for_it(
    version_13: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(meaning.read_some_further, "__defaults__", (missing,))
    replies: list[str] = []
    helper = Helper(cli._place(str(version_13)), StandInGeneration, replies.append)

    for _ in FILES:
        helper.handle(b'{"id": 1, "op": "pictures"}')

    reply = json.loads(replies[-1])
    assert (reply["ok"], reply["result"]) == (True, {"remaining": 0})
    with Library(version_13) as library:
        assert library.passages_left_to_read() == PASSAGES


def test_the_words_a_search_reads_stay_on_one_line(library: Library, library_path: Path):
    hydrology = library.create_class("Hydrology")
    add_files(library, hydrology.id)

    assert [each.text for each in search(library, hydrology.id, "drain")] == [CODE]
    for text, searched in rows(library_path, "SELECT text, search_text FROM passages"):
        assert searched == " ".join(str(text).split())


def test_indents_do_not_make_a_short_passage_long_enough_to_ask_about(library: Library):
    hydrology = library.create_class("Hydrology")
    indented = "\n".join(" " * 30 + line for line in ("x = 1", "y = 2", "z = 3"))
    units = [ParsedUnit(indented, "code.pdf", 1), ParsedUnit(LONG, "code.pdf", 2)]
    library.save_document(hydrology.id, "code.pdf", b"%PDF code", 2, units)

    found = library.passages_to_ask_about(hydrology.id, 10)

    assert {each.page_or_slide for each in found} == {2}
