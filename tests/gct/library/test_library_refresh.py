"""Version 13 gives the files a library already holds the fixes that only new files had.

Slides are drawn better than they were, so the upgrade has every slide deck's pictures drawn again
in the background, and an earlier picture stays until its new one is saved. Search by meaning now
reads joined letters (such as fi in one character) as plain ones, so the passages that hold them
are prepared again. The word list that no search reads goes. Nothing else changes.
"""

from __future__ import annotations

import base64
import json
import sqlite3
from collections.abc import Sequence
from datetime import UTC, date, datetime
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pytest
from old_library import undo_version_13
from pptx import Presentation
from pptx.util import Inches
from reportlab.pdfgen import canvas

from gct.grounder.answer import GrounderState
from gct.ingest import pictures as drawing
from gct.ingest.parse import ParsedUnit
from gct.library import (
    Document,
    Exchange,
    Imported,
    Library,
    SavedCitation,
    cli,
    import_file,
    pictures,
    schema,
    store,
)
from gct.library.helper import Helper
from gct.providers.standin import StandInGeneration
from gct.search import meaning, model
from gct.search.keyword import search

SLIDES = 3
SLIDES_PER_STEP = 2
EARLIER = b"a slide as an earlier version drew it"
NOW = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
PLAIN = "Base flow is fed by groundwater."
JOINED = "In\ufb01ltration feeds the aquifer after e\ufb03cient \ufb02ow."
KEPT = (
    "classes",
    "documents",
    "document_added",
    "pages",
    "passages",
    "notes_passages",
    "earlier_passages",
    "passage_marks",
    "page_pictures",
    "conversations",
    "conversation_titles",
    "messages",
    "message_files",
    "citations",
    "understood_as",
    "worked_examples",
    "review_questions",
    "review_attempts",
)


class ByLength:
    """A stand-in search model that keeps the texts it was given."""

    def __init__(self) -> None:
        self.read: list[str] = []

    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
        self.read += texts
        vectors = np.zeros((len(texts), model.DIMENSIONS), dtype=np.float32)
        vectors[:, 0] = [len(text) for text in texts]
        return vectors


def write_deck(path: Path, slides: int = SLIDES) -> Path:
    deck = Presentation()
    for number in range(1, slides + 1):
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        box = slide.shapes.add_textbox(Inches(0.5), Inches(0.5), Inches(9), Inches(2))
        box.text_frame.text = f"Slide {number}: wells and springs."
        slide.notes_slide.notes_text_frame.text = f"Say why spring {number} runs dry."
    deck.save(str(path))
    return path


def write_pdf(path: Path) -> Path:
    pdf = canvas.Canvas(str(path))
    pdf.drawString(72, 700, PLAIN)
    pdf.showPage()
    pdf.save()
    return path


def documents(library: Library) -> dict[str, Document]:
    [hydrology] = library.list_classes()
    return {each.filename: each for each in library.list_documents(hydrology.id)}


def rows(path: Path, sql: str, *values: object) -> list[tuple[object, ...]]:
    connection = sqlite3.connect(path)
    try:
        return connection.execute(sql, values).fetchall()
    finally:
        connection.close()


def saved(path: Path) -> dict[str, list[tuple[object, ...]]]:
    """Every row, with each passage's words on one line: version 14 gives them the page's lines."""
    found = {table: rows(path, f"SELECT * FROM {table}") for table in KEPT}
    on_one_line = [
        " ".join(str(text).split()) for (text,) in rows(path, "SELECT text FROM passages")
    ]
    rest = rows(
        path,
        "SELECT id, stable_id, document_id, page_or_slide, ordinal, search_text FROM passages",
    )
    found["passages"] = [(*row, text) for row, text in zip(rest, on_one_line, strict=True)]
    return found


def stamp_version_12(path: Path) -> None:
    undo_version_13(path)
    connection = sqlite3.connect(path)
    connection.execute("PRAGMA user_version = 12")
    connection.close()


def images(library: Library, document: Document) -> list[bytes | None]:
    found = [library.page_picture(document.id, page) for page in range(1, document.page_count + 1)]
    return [None if each is None else each.image for each in found]


def drawn_today(library: Library, document: Document) -> list[bytes | None]:
    pages = range(1, document.page_count + 1)
    drawn = drawing.draw_pages(library.original(document.id), ".pptx", pages)
    return [each.image for each in drawn.pictures]


def fill(library: Library) -> None:
    for _ in range(10):
        if pictures.fill_some(library) == 0:
            return
    raise AssertionError("the drawing never finished")


@pytest.fixture
def old_library(tmp_path: Path, library_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """What version 12 kept: a deck and a PDF with their pictures, a reading with joined letters,
    every passage prepared, and a chat and a review question on the deck's second slide."""
    monkeypatch.setattr(pictures, "PAGES_PER_STEP", SLIDES_PER_STEP)
    with Library(library_path) as library:
        hydrology = library.create_class("Hydrology")
        for file in (write_deck(tmp_path / "Wells.PPTX"), write_pdf(tmp_path / "flow.pdf")):
            assert isinstance(import_file(library, hydrology.id, file), Imported)
        library.save_document(
            hydrology.id,
            "reading.pdf",
            b"%PDF-1.7 not really a pdf",
            3,
            [
                ParsedUnit(text, "reading.pdf", page)
                for page, text in ((1, PLAIN), (2, JOINED), (3, "x\u00b2 is a square."))
            ],
        )
        fill(library)
        [(slide,)] = rows(
            library_path,
            "SELECT stable_id FROM passages WHERE text LIKE 'Slide 2:%'",
        )
        library.save_exchange(
            hydrology.id,
            Exchange(
                asked_at=NOW,
                question="What is on slide 2?",
                state=GrounderState.GROUNDED,
                answer="Wells and springs. [S1]",
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=(SavedCitation("S1", "Wells.PPTX", 2, str(slide)),),
                answered_by="a stand-in",
            ),
            conversation=None,
        )
        library.add_review_question(
            hydrology.id,
            str(slide),
            question="What is on slide 2?",
            reference="wells and springs",
            written_by="a stand-in",
            source="pages",
            today=NOW.date(),
        )
        meaning.prepare(library, hydrology.id, ByLength())
        library._connection.execute(
            "UPDATE page_pictures SET image = ? WHERE document_id = ?",
            (EARLIER, documents(library)["Wells.PPTX"].id),
        )
    stamp_version_12(library_path)
    return library_path


def test_every_saved_row_is_as_it_was_and_a_copy_is_kept(old_library: Path):
    before = saved(old_library)
    original = old_library.read_bytes()
    filled = {"document_added", "passage_marks", "page_pictures", "citations", "review_questions"}
    assert all(before[table] for table in filled)

    with Library(old_library) as library:
        assert library.upgraded is not None
        assert (library.upgraded.from_version, library.upgraded.to_version) == (12, schema.VERSION)
        assert library.upgraded.copy.read_bytes() == original
        assert library.check() == []

    before["classes"] = [(*row, 0) for row in before["classes"]]
    assert saved(old_library) == before


def test_a_decks_earlier_pictures_stay_until_each_is_drawn_again_in_the_background(
    old_library: Path,
):
    with Library(old_library) as library:
        deck = documents(library)["Wells.PPTX"]
        assert library.documents_to_draw() == 1
        assert images(library, deck) == [EARLIER] * SLIDES

        pictures.fill_some(library)
        now = drawn_today(library, deck)
        assert images(library, deck) == [*now[:SLIDES_PER_STEP], EARLIER]
        opened = pictures.ensure_page(library, deck.id, deck.filename, SLIDES)
        assert opened is not None
        assert opened.image == EARLIER

        fill(library)
        assert images(library, deck) == now
        assert library.picture_state(deck.id) == "drawn"
        assert library.pages_without_pictures(deck.id) == []
        assert pictures.fill_some(library) == 0
        assert library.check() == []
    assert rows(old_library, "SELECT * FROM earlier_pictures") == []


def test_the_window_is_told_which_slides_still_show_an_earlier_picture(old_library: Path):
    [(slide,), (page,)] = rows(
        old_library,
        "SELECT stable_id FROM passages WHERE text LIKE 'Slide 2:%' OR text LIKE 'Base flow%' "
        "ORDER BY id LIMIT 2",
    )
    replies: list[str] = []
    helper = Helper(cli._place(str(old_library)), StandInGeneration, replies.append)

    def picture(passage: object) -> tuple[object, object]:
        asked = {"id": 1, "op": "source", "class": "Hydrology", "passage": passage}
        helper.handle(json.dumps(asked).encode())
        found = json.loads(replies[-1])["result"]["picture"]
        return found["earlier"], base64.b64decode(found["data"]) == EARLIER

    assert (picture(slide), picture(page)) == ((True, True), (False, False))
    with Library(old_library) as library:
        fill(library)
    assert (picture(slide), picture(page)) == ((False, False), (False, False))


@pytest.mark.usefixtures("draws_here")
def test_only_slide_decks_are_drawn_again(old_library: Path, monkeypatch: pytest.MonkeyPatch):
    asked: list[str] = []
    real = drawing.draw_pages

    def noting(original, suffix, pages, passages=()):
        asked.append(suffix)
        return real(original, suffix, pages, passages)

    monkeypatch.setattr(drawing, "draw_pages", noting)
    with Library(old_library) as library:
        flow = documents(library)["flow.pdf"]
        before = images(library, flow)
        fill(library)

        assert images(library, flow) == before
    assert asked == [".PPTX", ".PPTX"]


@pytest.mark.usefixtures("draws_here")
def test_a_slide_that_cannot_be_drawn_again_keeps_its_earlier_picture(
    old_library: Path, monkeypatch: pytest.MonkeyPatch
):
    real = drawing.draw_pages

    def all_but_the_second(original, suffix, pages, passages=()):
        return real(original, suffix, [page for page in pages if page != 2], passages)

    monkeypatch.setattr(drawing, "draw_pages", all_but_the_second)
    with Library(old_library) as library:
        fill(library)
        deck = documents(library)["Wells.PPTX"]
        first, second, *_ = images(library, deck)

        assert first not in (None, EARLIER)
        assert second == EARLIER
        assert library.picture_state(deck.id) == "drawn"
        assert not library.is_earlier_picture(deck.id, 2)
    assert rows(old_library, "SELECT * FROM earlier_pictures") == []


@pytest.mark.usefixtures("draws_here")
def test_a_deck_that_cannot_be_opened_again_keeps_every_earlier_picture(
    old_library: Path, monkeypatch: pytest.MonkeyPatch
):
    def damaged(*_: object):
        raise ValueError("this deck does not open any more")

    monkeypatch.setattr(drawing, "draw_pages", damaged)
    with Library(old_library) as library:
        fill(library)
        deck = documents(library)["Wells.PPTX"]
        opened = pictures.ensure_page(library, deck.id, deck.filename, 1)

        assert opened is not None
        assert opened.image == EARLIER
        assert images(library, deck) == [EARLIER] * SLIDES
        assert library.picture_state(deck.id) == "unavailable"
    assert rows(old_library, "SELECT * FROM earlier_pictures") == []


def test_a_later_version_can_draw_decks_again_while_some_slides_still_wait(old_library: Path):
    with Library(old_library) as library:
        deck = documents(library)["Wells.PPTX"]
        pictures.fill_some(library)
        waiting = library.pages_without_pictures(deck.id)
        store._redraw_slide_decks(library._connection)

        assert waiting == [SLIDES]
        assert library.pages_without_pictures(deck.id) == list(range(1, SLIDES + 1))
        fill(library)
        assert images(library, deck) == drawn_today(library, deck)
    assert rows(old_library, "SELECT * FROM earlier_pictures") == []


def test_a_slide_that_was_skipped_before_is_tried_again(old_library: Path):
    connection = sqlite3.connect(old_library)
    connection.execute("DELETE FROM page_pictures WHERE page_or_slide = 2")
    connection.execute("UPDATE document_pictures SET skipped = '[2]' WHERE state = 'drawn'")
    connection.commit()
    connection.close()

    with Library(old_library) as library:
        deck = documents(library)["Wells.PPTX"]
        fill(library)

        assert images(library, deck) == drawn_today(library, deck)


def test_only_passages_with_joined_letters_are_prepared_again(old_library: Path):
    embedder = ByLength()
    with Library(old_library) as library:
        [hydrology] = library.list_classes()
        assert meaning.prepare(library, hydrology.id, embedder) == 2
        assert meaning.prepare(library, hydrology.id, embedder) == 0

    assert embedder.read == [JOINED, "x\u00b2 is a square."]


def test_the_word_list_is_gone_and_files_are_still_added_found_and_deleted(old_library: Path):
    assert rows(old_library, "SELECT name FROM sqlite_schema WHERE name = 'passages_fts'")

    with Library(old_library) as library:
        [hydrology] = library.list_classes()
        added = library.save_document(
            hydrology.id, "new.pdf", b"%PDF new", 1, [ParsedUnit("Karst sinks.", "new.pdf", 1)]
        )
        assert [each.file for each in search(library, hydrology.id, "karst")] == ["new.pdf"]
        assert [each.file for each in search(library, hydrology.id, "infiltration")] == [
            "reading.pdf"
        ]
        library.delete_document(hydrology.id, added.document.id)
        assert search(library, hydrology.id, "karst") == []
        assert library.check() == []

    assert rows(old_library, "SELECT name FROM sqlite_schema WHERE name LIKE 'passages_fts%'") == []
    assert rows(old_library, "SELECT name FROM sqlite_schema WHERE type = 'trigger'") == [
        ("made_up_cites_nothing",)
    ]


def test_an_upgrade_stopped_while_it_lists_the_slides_leaves_the_library_unchanged(
    old_library: Path, monkeypatch: pytest.MonkeyPatch
):
    before = old_library.read_bytes()
    beside = sorted(each.name for each in old_library.parent.iterdir())

    def stopped(_: str) -> bool:
        raise KeyboardInterrupt

    monkeypatch.setattr(store, "is_slide_deck", stopped)
    with pytest.raises(KeyboardInterrupt):
        Library(old_library)

    assert old_library.read_bytes() == before
    assert sorted(each.name for each in old_library.parent.iterdir()) == beside


def test_the_review_question_and_the_citation_still_open_their_slide(old_library: Path):
    with Library(old_library) as library:
        [hydrology] = library.list_classes()
        fill(library)
        [question] = library.due_review_questions(hydrology.id, date(2027, 1, 1), 10)
        [exchange] = library.conversation(hydrology.id, 1)
        [citation] = exchange.citations

        assert citation.passage_id == question.passage_id
        cited = library.passage(hydrology.id, citation.passage_id)
        assert (cited.filename, cited.page_or_slide) == ("Wells.PPTX", 2)
        assert cited.text == "Slide 2: wells and springs."
