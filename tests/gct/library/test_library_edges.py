"""Edges of the library a student would notice: the biggest file that is still taken, renamed
files, the days and strengths Review shows, which copy of the library is kept, and what a guided
step is told."""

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
    UnknownClassError,
    cli,
    import_file,
    importer,
    usual,
)
from gct.library.helper import Helper
from gct.library.store import Exchange, ReviewOverview, SavedFile
from gct.providers.base import Message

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


TOPIC_PAGES = [
    "The Tamsk Aquifer is recharged at about 85 millimetres in every ordinary year of rain.",
    "The Kell Reservoir loses about 0.5 percent of its whole storage to sediment every year.",
]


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


def reviewed(library: Library, answers: list[tuple[int, date]]) -> ReviewOverview:
    """A class of one topic with a question for each streak and next date given."""
    class_id = library.create_class("Hydrology").id
    save(library, class_id, "lecture.pdf", TOPIC_PAGES[: len(answers)])
    passages = library.passages_to_ask_about(class_id, len(answers))
    for passage, (streak, due_on) in zip(passages, answers, strict=True):
        question, _ = library.add_review_question(
            class_id,
            passage.id,
            question="What does the page say?",
            reference=passage.text,
            written_by="a test model",
            source="answer",
            today=NOON.date(),
        )
        library.record_review(
            class_id,
            question.id,
            question.passage_id,
            after=None,
            outcome="remembered",
            given="",
            answered_at=NOON,
            streak=streak,
            due_on=due_on,
        )
    [overview] = library.review_overviews(NOON.date())
    return overview


def test_one_page_known_very_well_does_not_hide_another_that_is_hardly_known(library: Library):
    later = date(2027, 2, 1)

    [topic] = reviewed(library, [(9, later), (1, later)]).topics

    assert (topic.questions, topic.strength) == (2, 3)


def test_the_next_review_is_on_the_earliest_day_any_question_is_due(library: Library):
    first, later = date(2027, 1, 1), date(2027, 2, 1)

    overview = reviewed(library, [(2, later), (1, first)])

    assert (overview.next_on, overview.next_count) == (first, 1)


def test_a_file_can_take_a_name_that_a_file_in_another_class_has(library: Library):
    hydrology, geology = (library.create_class(name).id for name in ("Hydrology", "Geology"))
    save(library, geology, "week 1.pdf", ["Granite cools slowly."])
    lecture = save(library, hydrology, "lecture.pdf", ["Base flow is fed by groundwater."])

    assert library.rename_document(hydrology, lecture.id, "Week 1.pdf").filename == "Week 1.pdf"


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


GUIDING = {
    "id": 1,
    "op": "guide",
    "class": "Hydrology",
    "question": "How is the aquifer recharged?",
    "move": "next",
    "turns": [
        {"hint": "Look below.", "question": "Is it rain?", "said": "Perhaps melting snow"},
        {"hint": "Look deeper.", "question": "Is it snow?", "said": None},
    ],
}


def guided(library: Library, request: dict[str, object]) -> tuple[str | None, list[str]]:
    """Why the helper gave no step, if it gave none, and what Claude was told."""
    save(library, library.create_class("Hydrology").id, "lecture.pdf", TOPIC_PAGES)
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
    helper.handle(json.dumps(request).encode())
    [reply] = [found for found in map(json.loads, replies) if "ok" in found]
    return reply["error"], asked


def test_the_next_guided_step_is_told_what_the_student_said(library: Library):
    refused, [told] = guided(library, GUIDING)

    assert refused is None
    assert "Is it rain?" in told
    assert "Perhaps melting snow" in told


def test_a_blank_question_is_not_guided_and_says_to_type_one(library: Library):
    refused, told = guided(library, GUIDING | {"question": " "})

    assert refused == "Type a question to be guided through."
    assert told == []
