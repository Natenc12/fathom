"""Edges of the library a student would notice: the biggest file that is still taken, a file whose
first page was lost, renamed files, the days and strengths Review shows, which copy of the library
is kept, and what a guided step is told."""

from __future__ import annotations

import json
import os
import sqlite3
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest
from reportlab.pdfgen import canvas

from gct.grounder.answer import GrounderState
from gct.ingest.parse import ParsedUnit
from gct.library import (
    Document,
    Imported,
    Library,
    LibraryError,
    UnknownClassError,
    cli,
    import_file,
    importer,
    usual,
)
from gct.library.helper import Helper
from gct.library.store import Exchange, SavedCitation, SavedFile
from gct.providers.base import Message
from gct.search.keyword import search

NOON = datetime(2026, 12, 23, 12, tzinfo=UTC)
CHAT = Exchange(
    asked_at=NOON,
    question="What is base flow?",
    state=GrounderState.GROUNDED,
    answer="Fed by groundwater. [S1]",
    nothing_matched=False,
    gaps=(),
    unchecked_because=(),
    citations=(),
    answered_by="a test model",
)


def save(library: Library, class_id: str, filename: str, pages: list[str]) -> Document:
    units = [ParsedUnit(text, filename, number) for number, text in enumerate(pages, start=1)]
    original = f"%PDF {filename} {pages}".encode()
    return library.save_document(class_id, filename, original, len(pages), units).document


def write_pdf(path: Path) -> Path:
    pdf = canvas.Canvas(str(path))
    pdf.drawString(72, 700, "Base flow is fed by groundwater.")
    pdf.save()
    return path


def test_a_file_exactly_as_big_as_the_limit_is_added(
    library: Library, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    class_id = library.create_class("Hydrology").id
    path = write_pdf(tmp_path / "lecture.pdf")
    monkeypatch.setattr(importer, "MAX_FILE_BYTES", path.stat().st_size)

    added = import_file(library, class_id, path)

    assert isinstance(added, Imported)


def test_a_file_whose_saved_first_page_is_lost_is_not_listed_with_a_blank_cover(
    library: Library, library_path: Path, add_document
):
    class_id = library.create_class("Hydrology").id
    document_id = add_document(class_id, ["Base flow is fed by groundwater."])
    assert library.document_covers()[class_id][0].first_page == "Base flow is fed by groundwater."
    damaged = sqlite3.connect(library_path)
    with damaged:
        damaged.execute("DELETE FROM pages WHERE document_id = ?", (document_id,))
    damaged.close()

    with pytest.raises(LibraryError):
        library.document_covers()


def test_a_chat_in_a_class_deleted_meanwhile_says_the_class_is_gone(library: Library):
    class_id = library.create_class("Hydrology").id
    library.delete_class(class_id)

    with pytest.raises(UnknownClassError):
        library.save_exchange(class_id, CHAT, conversation=None)


def test_a_chat_shows_the_files_it_was_asked_of_by_their_new_names_and_a_deleted_one_by_its_last(
    library: Library,
):
    class_id = library.create_class("Hydrology").id
    lecture = save(library, class_id, "lecture.pdf", ["Base flow is fed by groundwater."])
    notes = save(library, class_id, "notes.pdf", ["Clay slows recharge."])
    picked = tuple(SavedFile(each.id, each.filename) for each in (notes, lecture))
    number = library.save_exchange(class_id, replace(CHAT, picked=picked), conversation=None)

    library.rename_document(class_id, lecture.id, "week 1.pdf")
    library.delete_document(class_id, notes.id)

    [shown] = library.conversation(class_id, number)
    assert [each.filename for each in shown.picked] == ["notes.pdf", "week 1.pdf"]


def test_a_page_known_very_well_does_not_hide_one_not_known_at_all_which_comes_first(
    library: Library,
):
    class_id = library.create_class("Hydrology").id
    pages = [
        "The Tamsk Aquifer is recharged at about 85 millimetres in every ordinary year of rain.",
        "The Kell Reservoir loses about 0.5 percent of its whole storage to sediment every year.",
    ]
    save(library, class_id, "lecture.pdf", pages)
    today = NOON.date()
    for passage, streak in zip(library.passages_to_ask_about(class_id, 2), (9, 0), strict=True):
        question, _ = library.add_review_question(
            class_id,
            passage.id,
            question="What does the page say?",
            reference=passage.text,
            written_by="a test model",
            source="answer",
            today=today,
        )
        library.record_review(
            class_id,
            question.id,
            outcome="remembered" if streak else "missed",
            given="",
            answered_at=NOON,
            streak=streak,
            due_on=date(2027, 2, 1) if streak else date(2027, 1, 1),
        )

    [overview] = library.review_overviews(today)
    [topic] = overview.topics
    assert (overview.next_on, overview.next_count) == (date(2027, 1, 1), 1)
    assert (topic.questions, topic.strength) == (2, 2)


def test_a_file_can_take_a_name_that_a_file_in_another_class_has(library: Library):
    hydrology, geology = (library.create_class(name).id for name in ("Hydrology", "Geology"))
    save(library, geology, "week 1.pdf", ["Granite cools slowly."])
    lecture = save(library, hydrology, "lecture.pdf", ["Base flow is fed by groundwater."])

    assert library.rename_document(hydrology, lecture.id, "Week 1.pdf").filename == "Week 1.pdf"


def test_the_pages_answers_cited_are_listed_under_the_files_new_name(library: Library):
    class_id = library.create_class("Hydrology").id
    lecture = save(library, class_id, "lecture.pdf", ["Base flow is fed by groundwater."])
    [found] = search(library, class_id, "groundwater")
    cited = SavedCitation("S1", "lecture.pdf", 1, found.chunk_id)
    library.save_exchange(class_id, replace(CHAT, citations=(cited,)), conversation=None)

    library.rename_document(class_id, lecture.id, "week 1.pdf")

    assert [(name, page) for name, page, _ in library.cited_pages(class_id)] == [("week 1.pdf", 1)]


def test_the_copy_kept_after_an_upgrade_is_the_newest_whatever_the_copies_are_called(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setenv("HOME", str(tmp_path))
    place = usual.new_place()
    place.parent.mkdir(parents=True)
    with Library(place) as library:
        library.create_class("Hydrology")
    names = [f"tutor.before-upgrade-to-v{to}.sqlite3" for to in ("11", "12", "12-2")]

    for newest in names:
        for name in names:
            copy = place.with_name(name)
            copy.write_bytes(place.read_bytes())
            connection = sqlite3.connect(copy)
            connection.execute("PRAGMA user_version = 10")
            connection.close()
            made = (NOON - timedelta(days=1 if name == newest else 3)).timestamp()
            os.utime(copy, (made, made))

        assert usual.clean_up(NOON, lambda: False) is True
        assert {each.name for each in place.parent.iterdir()} == {place.name, newest}


def test_the_next_guided_step_is_told_what_the_student_said_and_needs_a_question(library: Library):
    class_id = library.create_class("Hydrology").id
    save(library, class_id, "lecture.pdf", ["Base flow is fed by groundwater."])
    asked: list[str] = []

    class Listening:
        model_id = "a test model"

        def generate(self, messages: list[Message]) -> str:
            asked.append(messages[-1]["content"])
            return (
                "HINT: It comes from below [S1].\nQUESTION: From where?\n"
                "CHOICE: Groundwater\nCHOICE: Rain\nCOVERAGE: complete"
            )

    replies: list[str] = []
    helper = Helper(cli._place(str(library.path)), Listening, replies.append)
    earlier = [
        {"hint": "Look below.", "question": "Is it rain?", "said": "Perhaps melting snow"},
        {"hint": "Look deeper.", "question": "Is it snow?", "said": None},
    ]
    request = {
        "id": 1,
        "op": "guide",
        "class": "Hydrology",
        "question": "What is base flow?",
        "move": "next",
        "turns": earlier,
    }

    helper.handle(json.dumps(request).encode())

    helper.handle(json.dumps(request | {"id": 2, "question": " "}).encode())

    told = [found for found in map(json.loads, replies) if "ok" in found]
    assert [each["ok"] for each in told] == [True, False]
    assert told[1]["error"] == "Type a question to be guided through."
    assert len(asked) == 1
    assert "Perhaps melting snow" in asked[0]
    assert "Is it rain?" in asked[0]
