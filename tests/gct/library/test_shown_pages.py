"""Claude gets the picture of a slide or page that the question names (#1147).

The course is made up: one deck written with python-pptx and one PDF written with reportlab, read
and drawn by Fathom's own reader and drawer. Slide 3 holds a red picture and a title, slide 4 only
a picture, slide 5 a picture and speaker notes, and slide 6 a real chart. Claude is a script that
keeps what it was sent.
"""

from __future__ import annotations

import base64
import io
import itertools
import json
import re
import threading
import time
from collections.abc import Callable, Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, date, datetime

import pytest
from PIL import Image
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches
from reportlab.pdfgen import canvas

from gct.contracts import SLIDE_TEXT, SPEAKER_NOTES, RetrievedChunk
from gct.grounder.answer import Grounded, GrounderState, answer
from gct.grounder.example import Practice, Worked
from gct.grounder.guide import GuideHint
from gct.ingest import pictures as drawing
from gct.ingest.apart import Interrupted
from gct.ingest.parse import FileSnapshot, parse_file
from gct.library import Library, UnknownPassageError, cli, pictures, shown
from gct.library.ask import AskResult, ask, ask_example, exchange
from gct.library.guided import guided_step
from gct.library.helper import Helper
from gct.providers.base import (
    EXAMPLE_MODE,
    GUIDE_PROMPT_START,
    PRACTICE_MODE,
    PicturesRefusedError,
    TransientGenerationError,
)
from gct.review.session import NO_WORDS, add
from gct.search import model
from gct.search.combined import MODEL_MISSING, find

DECK, READER = "Lecture 10 Sampling.pptx", "Reader Goods.pdf"
SLIDES = 8
QUESTION = "Explain the graph on lecture 10 slide 3"
WORDS = {
    1: "Sampling, an overview of the lecture",
    2: "A sample is drawn from a population",
    3: "Areas under the curve",
    6: "Rain per month",
    7: "A graph of the sample means is narrower",
    8: "Next week the lecture is on confidence",
}
REPLY = "The curve falls on both sides. [S1]\nCOVERAGE: complete"
REPLIES = {
    EXAMPLE_MODE: "PROBLEM: Find it. [S1]\nSTEP 1: Look. [S1]\nANSWER: One. [S1]",
    PRACTICE_MODE: "PROBLEM: Find it.\nSTEP 1: Look.\nANSWER: One.",
    GUIDE_PROMPT_START: "HINT: Look at the curve. [S1]\nQUESTION: Where is it highest?\n"
    "CHOICE: In the middle\nCHOICE: On the left\nCOVERAGE: complete",
}


class Claude:
    """Keeps every message it is sent and gives one reply that cites the first source."""

    model_id = "scripted"

    def __init__(self, *replies: str | Exception) -> None:
        self.replies = list(replies)
        self.sent: list[list[dict[str, object]]] = []

    def generate(self, messages) -> str:
        self.sent.append(list(messages))
        reply = self.replies.pop(0) if self.replies else None
        if isinstance(reply, Exception):
            raise reply
        system = messages[0]["content"]
        return reply or next((REPLIES[m] for m in REPLIES if system.startswith(m)), REPLY)


def picture(colour: str) -> io.BytesIO:
    made = io.BytesIO()
    Image.new("RGB", (80, 60), colour).save(made, "PNG")
    return made


def deck() -> bytes:
    made = Presentation()
    for number in range(1, SLIDES + 1):
        slide = made.slides.add_slide(made.slide_layouts[6])
        if number in WORDS:
            box = slide.shapes.add_textbox(Inches(1), Inches(0.2), Inches(8), Inches(1))
            box.text_frame.text = WORDS[number]
        if number in (3, 4, 5):
            colour = {3: "red", 4: "navy", 5: "green"}[number]
            slide.shapes.add_picture(picture(colour), Inches(2), Inches(2), Inches(6), Inches(4))
        if number == 5:
            slide.notes_slide.notes_text_frame.text = "Point at the long tail."
        if number == 6:
            rain = CategoryChartData()
            rain.categories = ["May", "June"]
            rain.add_series("Rain", (3, 1))
            place = (Inches(2), Inches(2), Inches(6), Inches(4))
            slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, *place, rain)
    written = io.BytesIO()
    made.save(written)
    return written.getvalue()


def slides(made_of: Mapping[int, tuple[str, str, str]], count: int = 12) -> bytes:
    """A deck of `count` slides. A slide in `made_of` holds those words, a picture of that colour
    and those speaker notes, each only if it is not empty; every other slide holds words alone."""
    made = Presentation()
    for number in range(1, count + 1):
        slide = made.slides.add_slide(made.slide_layouts[6])
        words, colour, notes = made_of.get(number, (f"Idea {number} of the lecture", "", ""))
        if words:
            box = slide.shapes.add_textbox(Inches(1), Inches(0.2), Inches(8), Inches(1))
            box.text_frame.text = words
        if colour:
            slide.shapes.add_picture(picture(colour), Inches(2), Inches(2), Inches(6), Inches(4))
        if notes:
            slide.notes_slide.notes_text_frame.text = notes
    written = io.BytesIO()
    made.save(written)
    return written.getvalue()


def long_chapter() -> bytes:
    """Sixteen pages of about 570 words each, but page 14 is a figure without a single word."""
    written = io.BytesIO()
    paper = canvas.Canvas(written, invariant=1)
    for number in range(1, 17):
        if number == 14:
            paper.setFillColor("teal")
            paper.rect(100, 200, 400, 300, fill=1)
        else:
            for line in range(57):
                words = f"Trade {number} and tariffs lower the price of goods sold in town {line}."
                paper.drawString(40, 780 - 13 * line, words)
        paper.showPage()
    paper.save()
    return written.getvalue()


def pdf() -> bytes:
    written = io.BytesIO()
    paper = canvas.Canvas(written, invariant=1)
    for number in range(1, 6):
        paper.drawString(40, 700, f"Goods and prices, part {number}.")
        paper.showPage()
    paper.save()
    return written.getvalue()


def missing():
    raise model.ModelMissingError("The search model is not at /nowhere.")


class Course:
    def __init__(self, library: Library) -> None:
        self.library = library
        self.id = library.create_class("Statistics").id
        self.deck = self.save(DECK, deck(), SLIDES)
        self.reader = self.save(READER, pdf(), 5)

    def save(self, name: str, original: bytes, pages: int, read: bytes = b"") -> str:
        units = parse_file(FileSnapshot(name, read or original))
        saved = self.library.save_document(self.id, name, original, pages, units)
        return saved.document.id

    def add_slides(self, name: str, made_of: Mapping[int, tuple[str, str, str]]) -> str:
        return self.save(name, slides(made_of), 12)

    def ask(self, question: str, claude: Claude, **options) -> AskResult:
        options.setdefault("load_model", missing)
        return ask(self.library, self.id, question, generator=claude, **options)

    def save_answer(self, question: str, asked: AskResult) -> int:
        saved = exchange(asked, question, "scripted", datetime.now(UTC))
        return self.library.save_exchange(self.id, saved, conversation=None)

    def drawn(self, page: int, document_id: str = "") -> bytes | None:
        found = self.library.page_picture(document_id or self.deck, page)
        return None if found is None else found.image


@pytest.fixture
def course(library: Library, draws_here: None) -> Course:
    return Course(library)


def pictures_in(message) -> list[bytes]:
    return [each.webp for each in message.get("pictures", ())]


def without_pictures(chunks: list[RetrievedChunk]) -> list[RetrievedChunk]:
    return [replace(chunk, picture=None) for chunk in chunks]


def colour_at_the_middle(webp: bytes) -> tuple[int, ...]:
    image = Image.open(io.BytesIO(webp))
    assert (image.format, image.width) == ("WEBP", drawing.PICTURE_WIDTH)
    return image.convert("RGB").getpixel((image.width // 2, image.height * 2 // 3))


def test_claude_gets_the_picture_of_the_named_slide_beside_the_same_words(course: Course):
    claude, words_only = Claude(), Claude()

    asked = course.ask(QUESTION, claude)
    answer(QUESTION, without_pictures(asked.retrieved), "local", generator=words_only)

    [[system, user]], [[same_system, same_user]] = claude.sent, words_only.sent
    assert system == same_system
    assert {"role": user["role"], "content": user["content"]} == same_user
    [image] = pictures_in(user)
    assert image == course.drawn(3)
    red, green, blue = colour_at_the_middle(image)
    assert red > 200 and green < 60 and blue < 60
    assert user["pictures"][0].words.startswith("PICTURES\n")
    assert user["pictures"][0].words.endswith(f"\n\nPicture of source [S1] ({DECK}, p.3):")
    assert asked.notice == MODEL_MISSING
    [cited] = asked.result.citations
    assert (cited.file, cited.page_or_slide) == (DECK, 3)


def test_every_way_of_asking_sends_it(course: Course):
    options = {"load_model": missing}
    ways: list[Callable[[Claude], object]] = [
        lambda claude: course.ask(QUESTION, claude),
        lambda claude: guided_step(
            course.library, course.id, QUESTION, generator=claude, **options
        ),
        lambda claude: ask_example(
            course.library, course.id, QUESTION, generator=claude, **options
        ),
        lambda claude: ask_example(
            course.library, course.id, QUESTION, generator=claude, practice=True, **options
        ),
    ]
    for way in ways:
        claude = Claude()
        way(claude)
        assert [pictures_in(messages[-1]) for messages in claude.sent] == [[course.drawn(3)]]
        assert "pictures" not in claude.sent[0][0]


@pytest.mark.parametrize(
    "question",
    [
        "What is the graph of the sample means like?",
        "What does lecture 10 say about a sample?",
        "What is lecture 10 about?",
        "Explain slide 40 of lecture 10",
    ],
)
def test_a_question_that_names_no_page_there_is_sends_words_alone(
    course: Course, monkeypatch: pytest.MonkeyPatch, question: str
):
    monkeypatch.setattr(pictures, "drawn_by", None)
    claude = Claude()

    asked = course.ask(question, claude)

    assert asked.retrieved and all(chunk.picture is None for chunk in asked.retrieved)
    [[system, user]] = claude.sent
    assert [sorted(system), sorted(user)] == [["content", "role"]] * 2


def test_the_one_retry_sends_the_picture_again(course: Course):
    uncited = "The curve falls.\nCOVERAGE: complete"

    for first in (uncited, TransientGenerationError("busy")):
        claude = Claude(first)
        assert course.ask(QUESTION, claude).result.state is GrounderState.GROUNDED
        assert claude.sent == [claude.sent[0]] * 2
        assert len(pictures_in(claude.sent[1][-1])) == 1


def test_a_slide_that_is_only_a_picture_is_cited_saved_opened_and_follows_a_new_name(
    course: Course,
):
    claude = Claude()
    asked = course.ask("Explain slide 4 of lecture 10", claude)

    first = asked.retrieved[0]
    assert (first.text, first.page_or_slide, first.picture) == ("", 4, course.drawn(4))
    [user] = [messages[-1] for messages in claude.sent]
    assert user["content"].startswith(f"SOURCES\n[S1] ({DECK}, p.4)\n\n\n[S2]")
    assert "It has no text of its own, so this picture is all there is of it:" in (
        user["pictures"][0].words
    )
    assert "no text" not in (asked.notice or "")
    [cited] = asked.result.citations
    assert (cited.chunk_id, cited.page_or_slide) == (first.chunk_id, 4)

    chat = course.save_answer("Explain slide 4 of lecture 10", asked)
    [asked_before] = course.library.asked_questions()
    assert (asked_before.conversation, asked_before.question) == (
        chat,
        "Explain slide 4 of lecture 10",
    )
    opened = course.library.passage(course.id, cited.chunk_id)
    assert (opened.document_id, opened.page_or_slide, opened.text) == (course.deck, 4, "")

    course.library.rename_document(course.id, course.deck, "Lecture 10 Means.pptx")
    assert saved_citation(course, chat) == ("Lecture 10 Means.pptx", 4)
    assert course.library.passage(course.id, cited.chunk_id).filename == "Lecture 10 Means.pptx"

    course.library.delete_document(course.id, course.deck)
    assert saved_citation(course, chat) == ("Lecture 10 Means.pptx", 4)
    with pytest.raises(UnknownPassageError):
        course.library.passage(course.id, cited.chunk_id)


def test_a_label_claude_used_as_a_word_for_a_picture_names_its_slide(course: Course):
    reply = (
        "The picture of source S1 has two colours [S1]. S1 does not say why.\nCOVERAGE: complete"
    )

    asked = course.ask("Explain slide 4 of lecture 10", Claude(reply))

    assert isinstance(asked.result, Grounded)
    assert asked.result.answer_prose == (
        f"The picture of slide 4 of {DECK} has two colours [S1]. "
        f"Slide 4 of {DECK} does not say why."
    )


def saved_citation(course: Course, chat: int) -> tuple[str, int]:
    [saved] = course.library.conversation(course.id, chat)
    [cited] = saved.citations
    return cited.file, cited.page_or_slide


def test_the_page_of_another_class_is_not_opened_unless_an_answer_here_cites_it(course: Course):
    other = course.library.create_class("Biology").id
    whole = course.library.whole_page(course.id, course.deck, 4)

    for asked_in, passage_id in (
        (other, whole),
        (course.id, whole.replace(":4", ":99")),
        (course.id, whole.replace("page:", "page:0")),
        (course.id, whole + "9" * 30),
    ):
        with pytest.raises(UnknownPassageError):
            course.library.passage(asked_in, passage_id)


def test_a_slide_with_notes_alone_is_a_source_of_its_own_before_its_notes(course: Course):
    claude = Claude()
    asked = course.ask("Explain slide 5 of lecture 10", claude)

    first, second = asked.retrieved[:2]
    assert (first.text, first.part, first.picture) == ("", SLIDE_TEXT, course.drawn(5))
    assert (second.page_or_slide, second.part, second.picture) == (5, SPEAKER_NOTES, None)
    assert len(pictures_in(claude.sent[0][-1])) == 1


def test_three_pictures_at_most_the_wordless_slides_first_and_the_rest_is_said(course: Course):
    claude = Claude()
    asked = course.ask("Explain slides 1 to 5 of lecture 10", claude)

    shown_pages = [chunk.page_or_slide for chunk in asked.retrieved if chunk.picture]
    assert shown_pages == [1, 4, 5]
    assert len(pictures_in(claude.sent[0][-1])) == shown.MOST_PICTURES
    assert [each.words.count("PICTURES\n") for each in claude.sent[0][-1]["pictures"]] == [1, 0, 0]
    assert {chunk.page_or_slide for chunk in asked.retrieved} == {1, 2, 3, 4, 5}
    assert asked.notice is not None and asked.notice.endswith(
        "Claude gets 3 pictures at most, so this answer uses only the words of slides 2 and 3 of "
        f"{DECK}, not their pictures."
    )


TREES = "Lecture 12 Trees.pptx"
ONLY_PICTURES = {
    number: ("", colour, "")
    for number, colour in {3: "red", 4: "navy", 5: "green", 6: "gold"}.items()
}


def shown_as(asked: AskResult) -> list[tuple[int, str | None, bool]]:
    return [(each.page_or_slide, each.part, each.picture is not None) for each in asked.retrieved]


def test_every_named_slide_gets_a_source_before_one_gets_its_notes_or_a_second(course: Course):
    course.add_slides(
        TREES,
        {
            4: ("", "red", "Say why the tree is balanced."),
            5: ("A tree with five leaves", "navy", "Count the leaves aloud."),
            6: ("", "green", ""),
        },
    )

    middle = course.ask("Explain slides 4 to 8 of lecture 12", Claude())
    first = course.ask("Explain slides 1 to 6 of lecture 12", Claude())
    two = course.ask("Explain slides 4 and 5 of lecture 12", Claude())

    assert shown_as(middle) == [
        (4, SLIDE_TEXT, True),
        (5, SLIDE_TEXT, True),
        (6, SLIDE_TEXT, True),
        (7, SLIDE_TEXT, False),
        (8, SLIDE_TEXT, False),
    ]
    assert middle.notice == (
        f"{MODEL_MISSING} Claude gets 3 pictures at most, so this answer uses only the words of "
        f"slides 7 and 8 of {TREES}, not their pictures."
    )
    assert shown_as(first) == [
        (1, SLIDE_TEXT, True),
        (2, SLIDE_TEXT, True),
        (3, SLIDE_TEXT, False),
        (4, SLIDE_TEXT, True),
        (5, SLIDE_TEXT, False),
    ]
    assert first.notice == (
        f"{MODEL_MISSING} Claude gets 3 pictures at most, so this answer uses only the words of "
        f"slides 3 and 5 of {TREES}, not their pictures. "
        f"An answer uses 5 passages at most, so this one leaves out slide 6 of {TREES}."
    )
    assert shown_as(two)[:4] == [
        (4, SLIDE_TEXT, True),
        (4, SPEAKER_NOTES, False),
        (5, SLIDE_TEXT, True),
        (5, SPEAKER_NOTES, False),
    ]
    assert len(two.retrieved) == 5 and two.retrieved[4].page_or_slide not in (4, 5)


def test_a_page_that_is_only_a_figure_is_not_pushed_out_by_the_long_pages_beside_it(
    course: Course,
):
    name = "Chapter 7 Trade.pdf"
    chapter = course.save(name, long_chapter(), 16)

    asked = course.ask("Explain pages 12 to 14 of chapter 7", Claude())

    seen = {each.page_or_slide: each.picture for each in asked.retrieved if each.picture}
    assert seen == {number: course.drawn(number, chapter) for number in (12, 13, 14)}
    assert asked.notice == MODEL_MISSING
    pages = [each.page_or_slide for each in asked.retrieved]
    assert pages == [12, 12, 13, 13, 14]


def test_a_page_left_out_for_the_limit_of_pictures_is_said_with_that_reason(course: Course):
    course.add_slides(TREES, ONLY_PICTURES)

    asked = course.ask("Explain slides 3 to 6 of lecture 12", Claude())

    assert [page for page, _, seen in shown_as(asked) if seen] == [3, 4, 5]
    assert asked.notice == (
        f"{MODEL_MISSING} Claude gets 3 pictures at most, so this answer does not use slide 6 of "
        f"{TREES}, which is only a picture."
    )


def test_a_place_a_wordless_page_cannot_use_goes_to_the_next_named_page(course: Course):
    course.add_slides(TREES, ONLY_PICTURES)

    asked = course.ask("Explain slides 3 to 12 of lecture 12", Claude())

    assert [each.page_or_slide for each in asked.retrieved] == [3, 4, 5, 7, 8]
    assert (asked.notice or "").endswith(
        f"this answer does not use slide 6 of {TREES}, which is only a picture. "
        f"An answer uses 5 passages at most, so this one leaves out slides 9 to 12 of {TREES}."
    )


def test_a_worked_example_has_room_for_ten_passages_and_says_ten(course: Course):
    def example(question: str) -> tuple[list[int], str]:
        asked = ask_example(
            course.library, course.id, question, generator=Claude(), load_model=missing
        )
        return [each.page_or_slide for each in asked.retrieved], asked.notice or ""

    course.add_slides(TREES, {})
    pages, notice = example("Explain slides 1 to 12 of lecture 12")

    assert pages == list(range(1, 11))
    assert (
        f"An answer uses 10 passages at most, so this one leaves out slides 11 and 12 of {TREES}."
        in (notice)
    )


LECTURES = {
    10: "Lecture 10 Sampling.pptx",
    11: "Lecture 11 Tests.pptx",
    12: "Lecture 12 Trees.pptx",
    13: "Lecture 13 Queues.pptx",
}


@pytest.fixture
def lectures(library: Library, draws_here: None) -> Course:
    """Four decks of twelve slides. In lecture 10, slides 4 to 6 are only pictures, and slides 2 and
    9 have speaker notes."""
    course = Course.__new__(Course)
    course.library, course.id = library, library.create_class("Statistics").id
    for number, name in LECTURES.items():
        about = "how the picture on a slide can fit" if number == 10 else "one more slide"
        own = {slide: (f"{name[11:-5]}, idea {slide}: {about}", "", "") for slide in range(1, 13)}
        if number == 10:
            own |= {
                slide: ("", colour, "") for slide, colour in ((4, "red"), (5, "navy"), (6, "gold"))
            }
            own |= {
                slide: (*own[slide][:2], f"Say why the picture {slide} fits") for slide in (2, 9)
            }
        course.add_slides(name, own)
    return course


def said_left_out(notice: str) -> tuple[set[tuple[str, int]], set[str]]:
    """The pages and the whole files that a notice says the answer does not use."""
    left = re.sub(r"uses only the words of .+?\.pptx, not", "", notice)
    pages, files = set(), set()
    for name in LECTURES.values():
        one_or_more = r"slides? ((?:\d+|, | and | to )+) of " + re.escape(name)
        for listed in re.findall(one_or_more, left, re.I):
            for part in re.split(r", | and ", listed):
                first, _, last = part.partition(" to ")
                pages |= {(name, number) for number in range(int(first), int(last or first) + 1)}
        if name in re.sub(one_or_more, "", left, flags=re.I):
            files.add(name)
    return pages, files


PAGES_ASKED = {
    "slide 2": [2],
    "slide 4": [4],
    "slides 2 and 9": [2, 9],
    "slides 4 and 5": [4, 5],
    "slides 2, 4 and 5": [2, 4, 5],
    "slides 4 to 6": [4, 5, 6],
    "slides 3 to 6": [3, 4, 5, 6],
    "slides 3 to 7": [3, 4, 5, 6, 7],
    "slides 1 to 8": list(range(1, 9)),
    "slides 1 to 12": list(range(1, 13)),
}
FILES_ASKED = {
    "lecture 11": [11],
    "lecture 12 and lecture 13": [12, 13],
    "lecture 11, lecture 12 and lecture 13": [11, 12, 13],
}


@pytest.mark.parametrize("way", ["answer", "example"])
@pytest.mark.parametrize("files", FILES_ASKED)
def test_no_named_page_or_file_is_lost_without_a_word(lectures: Course, files: str, way: str):
    lost: list[str] = []
    for asked_pages, numbers in PAGES_ASKED.items():
        for form in ("How does {} of lecture 10 fit with {}?", "Compare {} of lecture 10 with {}"):
            question = form.format(asked_pages, files)
            if way == "answer":
                most, asked = 5, lectures.ask(question, Claude())
            else:
                most, asked = (
                    10,
                    ask_example(
                        lectures.library,
                        lectures.id,
                        question,
                        generator=Claude(),
                        load_model=missing,
                    ),
                )
            promised = find(lectures.library, lectures.id, question, load_model=missing)
            pages = {(LECTURES[10], number) for number in numbers}
            named = {LECTURES[number] for number in FILES_ASKED[files]}
            used = [(each.file, each.page_or_slide) for each in asked.retrieved]
            without, files_without = said_left_out(asked.notice or "")
            used_files = {file for file, _ in used}
            unnamed = [each for each in used if each not in pages and each[0] not in named]
            second = len([each for each in used if each in pages]) > len(pages & set(used))
            fewer_than_search_found = any(
                [file for file, _ in used].count(name)
                < [each.file for each in promised.passages].count(name)
                for name in named
            )
            if (
                len(used) > most
                or pages - set(used) != without
                or named - used_files != files_without
                or (fewer_than_search_found and (unnamed or second))
                or ("An answer uses" in (asked.notice or "") and (unnamed or len(set(used)) < most))
            ):
                lost.append(f"{question} -> {used} | {asked.notice}")
    assert lost == []


def test_a_question_that_names_files_and_no_page_gets_just_what_the_search_found(
    lectures: Course,
):
    without_a_file = 0
    for files in FILES_ASKED:
        for form in (
            "How do {} treat the picture on a slide?",
            "Which picture on a slide of {} can fit?",
            "Compare {}",
        ):
            question = form.format(files)
            found = find(lectures.library, lectures.id, question, load_model=missing)
            claude, same = Claude(), Claude()

            asked = lectures.ask(question, claude)
            answer(question, found.passages, "local", generator=same)

            assert found.named == ()
            assert (asked.retrieved, asked.notice) == (found.passages, found.notice)
            assert claude.sent == same.sent
            named = {LECTURES[number] for number in FILES_ASKED[files]}
            without_a_file += not named <= {each.file for each in found.passages}
    assert without_a_file, "a question whose files do not all fit shows that nothing is added"


@pytest.mark.parametrize(
    ("question", "pages", "files", "left_out"),
    [
        (
            "Compare the picture on slide 4 of lecture 10 with lecture 11",
            [4],
            [10, 10, 10, 11, 11],
            "",
        ),
        (
            "Compare the picture on slides 2 and 9 of lecture 10 with lecture 11",
            [2, 2, 9, 9],
            [10, 10, 10, 10, 11],
            "",
        ),
        (
            "Compare the picture on slides 2, 4 and 5 of lecture 10 with lecture 11",
            [2, 4, 5],
            [10, 10, 10, 11, 11],
            "",
        ),
        (
            "How does the picture on slide 4 of lecture 10 fit with lecture 11 and lecture 12?",
            [4],
            [10, 10, 10, 11, 12],
            "",
        ),
        (
            "Compare the pictures on slides 4 and 5 of lecture 10 with lecture 11 and lecture 12",
            [4, 5],
            [10, 10, 10, 11, 12],
            "",
        ),
        (
            "Compare the picture on slides 1 to 4 of lecture 10 with lecture 11 and lecture 12",
            [1, 2, 3, 4],
            [10, 10, 10, 10, 11],
            LECTURES[12],
        ),
        (
            "Compare the picture on slides 1 to 7 of lecture 10 with lecture 11 and lecture 12",
            [1, 2, 3, 4, 5],
            [10] * 5,
            f"slides 6 and 7 of {LECTURES[10]}, {LECTURES[11]} and {LECTURES[12]}",
        ),
        (
            "Compare the picture on slides 1 to 5 of lecture 10 with all of lecture 10 and "
            "lecture 11",
            [1, 2, 3, 4, 5],
            [10] * 5,
            LECTURES[11],
        ),
        (
            "Compare the picture on slides 2 and 9 of lecture 10 with lecture 11 and lecture 12",
            [2, 2, 9],
            [10, 10, 10, 11, 12],
            "",
        ),
        (
            "Compare the picture on slides 2 and 9 of lecture 10 with lecture 11, lecture 12 and "
            "lecture 13",
            [2, 9],
            [10, 10, 11, 12, 13],
            "",
        ),
    ],
)
def test_a_file_named_beside_a_slide_keeps_its_place_before_slides_nobody_named(
    lectures: Course, question: str, pages: list[int], files: list[int], left_out: str
):
    asked = lectures.ask(question, Claude())

    assert [each.page_or_slide for each in asked.retrieved[: len(pages)]] == pages
    assert [each.file for each in asked.retrieved] == [LECTURES[number] for number in files]
    said = f" An answer uses 5 passages at most, so this one leaves out {left_out}."
    assert (asked.notice or "").endswith(said if left_out else MODEL_MISSING)


def labelled_pictures(message) -> dict[tuple[str, int], bytes]:
    """The picture that stands under each label, by the file and page the SOURCES give the label."""
    listed = {
        label: (file, int(page))
        for label, file, page in re.findall(
            r"^\[(S\d+)\] \((.+), p\.(\d+)\)$", message["content"], re.M
        )
    }
    found: dict[tuple[str, int], bytes] = {}
    for each in message["pictures"]:
        [(label, file, page)] = re.findall(
            r"Picture of source \[(S\d+)\] \((.+), p\.(\d+)\)", each.words
        )
        assert listed[label] == (file, int(page))
        found[file, int(page)] = each.webp
    assert len(found) == len(message["pictures"])
    return found


def test_each_picture_stands_under_the_label_of_its_own_page(course: Course):
    trees = course.add_slides(TREES, ONLY_PICTURES)

    for question, expected in {
        "Explain slides 1 to 5 of lecture 10": [(DECK, course.deck, n) for n in (1, 4, 5)],
        "Explain slides 4 to 6 of lecture 12": [(TREES, trees, n) for n in (4, 5, 6)],
        "Compare slide 3 of lecture 10 and slide 4 of lecture 12": [
            (DECK, course.deck, 3),
            (TREES, trees, 4),
        ],
    }.items():
        claude = Claude()
        course.ask(question, claude)

        shown_there = labelled_pictures(claude.sent[0][-1])
        assert shown_there == {
            (file, number): course.drawn(number, document) for file, document, number in expected
        }
        assert len(set(shown_there.values())) == len(expected), "the pictures are all different"


def test_every_wordless_page_that_could_not_be_drawn_is_said_by_its_own_file(course: Course):
    for name in ("Lecture 11 Tests.pptx", TREES):
        course.save(name, f"PK {name}, not a deck".encode(), 12, read=slides(ONLY_PICTURES))

    several = course.ask("Explain slides 3 to 5 of lecture 11", Claude())
    in_two = course.ask("Compare slide 3 of lecture 11 and slides 3 and 7 of lecture 12", Claude())

    assert several.notice == (
        f"{MODEL_MISSING} Slides 3, 4 and 5 of Lecture 11 Tests.pptx have no text Fathom can "
        "search and their pictures could not be used, so this answer does not use them."
    )
    assert in_two.notice == (
        f"{MODEL_MISSING} This answer uses only the words of slide 7 of {TREES}, not its picture. "
        "Slide 3 of Lecture 11 Tests.pptx has no text Fathom can search and its picture could not "
        "be used, so this answer does not use it. "
        f"Slide 3 of {TREES} has no text Fathom can search and its picture could not be used, so "
        "this answer does not use it."
    )


def test_the_same_slide_number_in_two_files_is_not_mixed_up_in_what_is_said(course: Course):
    course.save("Lecture 11 Tests.pptx", b"PK not a deck", 12, read=slides(ONLY_PICTURES))
    course.add_slides(TREES, {})

    asked = course.ask("Compare slide 3 of lecture 11 and slide 3 of lecture 12", Claude())

    assert [(each.file, each.page_or_slide) for each in asked.retrieved if each.picture] == [
        (TREES, 3)
    ]
    assert asked.notice == (
        f"{MODEL_MISSING} Slide 3 of Lecture 11 Tests.pptx has no text Fathom can search and its "
        "picture could not be used, so this answer does not use it."
    )


def test_the_same_slide_of_two_files_comes_once_from_each_with_its_own_picture(course: Course):
    trees = course.add_slides(TREES, {3: ("A tree with three leaves", "gold", "")})

    asked = course.ask("Compare slide 3 of lecture 10 and slide 3 of lecture 12", Claude())

    assert [(each.file, each.page_or_slide, each.picture) for each in asked.retrieved[:2]] == [
        (DECK, 3, course.drawn(3)),
        (TREES, 3, course.drawn(3, trees)),
    ]
    assert course.drawn(3) != course.drawn(3, trees)
    assert len({each.chunk_id for each in asked.retrieved}) == len(asked.retrieved) == 5


def test_a_file_in_two_classes_is_cited_and_opened_in_the_class_that_was_asked(course: Course):
    here = course.id, course.deck
    course.id = course.library.create_class("Biology").id
    there = course.id, course.save(DECK, deck(), SLIDES)
    question = "Explain slide 4 of lecture 10"
    chats = {}
    for class_id, document_id in (here, there):
        course.id = class_id
        asked = course.ask(question, Claude())
        [cited] = asked.result.citations
        opened = course.library.passage(class_id, cited.chunk_id)
        assert (opened.document_id, opened.page_or_slide) == (document_id, 4)
        chats[class_id] = course.save_answer(question, asked), cited.chunk_id
    third = course.library.create_class("Chemistry").id
    for class_id, (_, passage_id) in chats.items():
        other = there[0] if class_id == here[0] else here[0]
        for asked_in in (other, third):
            with pytest.raises(UnknownPassageError):
                course.library.passage(asked_in, passage_id)

    course.library.rename_document(*there, "Lecture 10 Cells.pptx")

    course.id = here[0]
    assert saved_citation(course, chats[here[0]][0]) == (DECK, 4)
    assert course.library.passage(here[0], chats[here[0]][1]).filename == DECK
    course.id = there[0]
    assert saved_citation(course, chats[there[0]][0]) == ("Lecture 10 Cells.pptx", 4)
    assert course.library.passage(there[0], chats[there[0]][1]).filename == "Lecture 10 Cells.pptx"
    counts = course.library.cited_page_counts(course.library.document_covers())
    assert counts == {here[0]: 1, there[0]: 1}


def test_claude_is_told_a_picture_is_all_there_is_only_of_a_slide_without_notes(course: Course):
    alone, with_notes, no_room_for_them = Claude(), Claude(), Claude()

    course.ask("Explain slide 4 of lecture 10", alone)
    course.ask("Explain slide 5 of lecture 10", with_notes)
    course.ask("Explain slide 5 of lecture 10", no_room_for_them, k=1)

    [[picture_4], [picture_5], [cut]] = [
        [each.words for each in claude.sent[0][-1]["pictures"]]
        for claude in (alone, with_notes, no_room_for_them)
    ]
    assert picture_4.endswith(
        f"({DECK}, p.4). It has no text of its own, so this picture is all there is of it:"
    )
    assert picture_5.endswith(f"\n\nPicture of source [S1] ({DECK}, p.5):")
    assert cut == picture_5


def test_never_more_passages_than_before(course: Course):
    for question in ("Explain slide 4 of lecture 10", "Explain slides 1 to 6 of lecture 10"):
        for k in (1, 3, 5):
            assert len(course.ask(question, Claude(), k=k).retrieved) <= k


def test_a_page_that_cannot_be_drawn_is_answered_from_its_words(course: Course):
    damaged = course.save("Lecture 11 Tests.pptx", b"PK not a deck", SLIDES, read=deck())
    claude = Claude()

    asked = course.ask("Explain slide 3 of lecture 11", claude)

    assert course.drawn(3, damaged) is None
    assert asked.result.state is GrounderState.GROUNDED
    assert (asked.retrieved[0].file, asked.retrieved[0].text) == ("Lecture 11 Tests.pptx", WORDS[3])
    assert "pictures" not in claude.sent[0][-1]
    assert asked.notice is not None and asked.notice.endswith(
        "This answer uses only the words of slide 3 of Lecture 11 Tests.pptx, not its picture."
    )
    wordless = course.ask("Explain slide 4 of lecture 11", Claude())
    assert all(chunk.page_or_slide != 4 for chunk in wordless.retrieved if chunk.text == "")
    assert wordless.notice is not None and wordless.notice.endswith(
        "Slide 4 of Lecture 11 Tests.pptx has no text Fathom can search and its picture could not "
        "be used, so this answer does not use it."
    )


@pytest.mark.parametrize("when", ["before its page is drawn", "after its page is drawn"])
def test_a_file_deleted_between_the_search_and_the_answer_costs_only_the_picture(
    course: Course, monkeypatch: pytest.MonkeyPatch, when: str
):
    real = pictures.drawn_by

    def delete() -> None:
        course.library.delete_document(course.id, course.deck)

    def drawn_by(*given, **also):
        if when.startswith("before"):
            delete()
            return real(*given, **also)
        found = real(*given, **also)
        delete()
        return found

    monkeypatch.setattr(pictures, "drawn_by", drawn_by)
    asked = course.ask(QUESTION, Claude())

    assert asked.result.state is GrounderState.GROUNDED
    assert all(chunk.picture is None for chunk in asked.retrieved)


def test_the_thread_that_asks_draws_a_page_not_drawn_yet_and_still_draws_nothing_else(
    course: Course,
):
    assert course.drawn(3) is None

    def asks() -> tuple[int, str]:
        with Library(course.library.path) as here:
            asked = ask(here, course.id, QUESTION, generator=Claude(), load_model=missing)
            try:
                pictures.ensure_page(here, course.deck, DECK, 7)
            except pictures.NotDrawnYet:
                return sum(chunk.picture is not None for chunk in asked.retrieved), "not drawn"
        return 0, "drawn"

    with ThreadPoolExecutor(max_workers=1, initializer=pictures.never_draw_here) as asker:
        assert asker.submit(asks).result(60) == (1, "not drawn")
    assert course.drawn(3) is not None


@pytest.mark.parametrize("way", ["answer", "guide", "example", "practice"])
def test_pictures_claude_refuses_are_left_out_and_the_question_is_asked_once_more(
    course: Course, way: str
):
    refusing, words_only = Claude(PicturesRefusedError("Could not process image")), Claude()
    options = {"load_model": missing}

    def ask_in_this_way(question: str, claude: Claude):
        given = course.library, course.id, question
        if way == "answer":
            return course.ask(question, claude)
        if way == "guide":
            return guided_step(*given, generator=claude, **options)
        return ask_example(*given, generator=claude, practice=way == "practice", **options)

    asked = ask_in_this_way(QUESTION, refusing)
    with pytest.MonkeyPatch.context() as patched:
        patched.setattr(pictures, "drawn_by", lambda *given, **also: None)
        same_words = ask_in_this_way(QUESTION, words_only)

    assert asked.result == same_words.result
    assert isinstance(asked.result, (Grounded, GuideHint, Worked, Practice))
    with_picture, without = refusing.sent
    assert len(pictures_in(with_picture[-1])) == 1
    assert without == words_only.sent[0]
    assert "pictures" not in without[-1]
    assert asked.retrieved == same_words.retrieved
    assert asked.notice == (
        f"{MODEL_MISSING} This answer uses only the words of slide 3 of {DECK}, not its picture."
    )


def test_a_refused_picture_of_a_slide_without_words_is_no_source_any_more(course: Course):
    claude = Claude(PicturesRefusedError("Could not process image"))

    asked = course.ask("Explain slide 4 of lecture 10", claude)

    assert asked.retrieved and all(each.text for each in asked.retrieved)
    assert (asked.notice or "").endswith(
        f"Slide 4 of {DECK} has no text Fathom can search and its picture could not be used, so "
        "this answer does not use it."
    )
    alone = course.ask("Explain slide 4 of lecture 10", Claude(PicturesRefusedError("no")), k=1)
    assert [each.text != "" for each in alone.retrieved] == [True]


class Slow:
    """A drawer that never finishes, but looks at the clock and the Stop button as the real one."""

    def __init__(self) -> None:
        self.waiting = threading.Event()

    def draw(self, document_id, original, suffix, pages, passages=(), stop=None, words=None):
        self.waiting.set()
        ends = time.monotonic() + 8
        while time.monotonic() < ends:
            time.sleep(0.01)
            if stop is not None:
                try:
                    stop()
                except BaseException as exc:
                    raise Interrupted from exc


class Breaks:
    def draw(self, *given, **also):
        raise RuntimeError("the drawing went wrong in a way nobody thought of")


def test_trouble_nobody_thought_of_in_the_drawing_costs_only_the_picture(
    course: Course, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "_drawer", Breaks())

    asked = course.ask(QUESTION, Claude())

    assert asked.result.state is GrounderState.GROUNDED
    assert "only the words of slide 3" in (asked.notice or "")


def test_a_page_that_takes_too_long_to_draw_is_answered_from_its_words(
    course: Course, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "_drawer", Slow())
    monkeypatch.setattr(shown, "SECONDS_TO_DRAW", 0.2)
    started = time.monotonic()

    asked = course.ask("Explain slides 1 to 3 of lecture 10", Claude())

    assert time.monotonic() - started < 5, "one time limit for all the pages together"
    assert asked.result.state is GrounderState.GROUNDED
    assert "only the words of slides 1, 2 and 3" in (asked.notice or "")


class Stopped(BaseException):
    pass


def test_stop_ends_a_question_that_waits_for_a_picture(
    course: Course, monkeypatch: pytest.MonkeyPatch
):
    slow = Slow()
    monkeypatch.setattr(pictures, "_drawer", slow)
    claude = Claude()

    def stop() -> None:
        if slow.waiting.is_set():
            raise Stopped

    with pytest.raises(Stopped):
        course.ask(QUESTION, claude, stop=stop)
    assert claude.sent == []


def test_the_window_opens_a_slide_without_words_at_its_picture_with_nothing_quoted(
    course: Course, search_model
):
    written: list[str] = []
    place = cli._place(str(course.library.path))
    helper = Helper(place, lambda: Claude(), written.append)
    numbers = itertools.count(1)

    def request(op: str, **fields: object) -> dict:
        helper.handle(json.dumps({"id": next(numbers), "op": op, **fields}).encode())
        return json.loads(written[-1])["result"]

    statistics = {"class": "Statistics"}
    asked = request("ask", **statistics, question="Explain slide 4 of lecture 10")
    [cited] = asked["citations"]
    assert (cited["file"], cited["page_or_slide"]) == (DECK, 4)

    source = request("source", **statistics, passage=cited["passage_id"])
    assert (source["page_or_slide"], source["page_count"]) == (4, SLIDES)
    assert (source["before"], source["marked"], source["after"]) == ("", "", "")
    assert source["picture"]["marks"] == []
    assert base64.b64decode(source["picture"]["data"]) == course.drawn(4)

    course.library.delete_document(course.id, course.deck)
    assert request("source", **statistics, passage=cited["passage_id"])["missing"] is True


def test_a_page_cited_by_its_picture_counts_as_a_cited_page_on_home(course: Course):
    asked = course.ask("Explain slide 4 of lecture 10", Claude())
    course.save_answer("Explain slide 4 of lecture 10", asked)
    course.library.rename_document(course.id, course.deck, "Lecture 10 Means.pptx")

    counts = course.library.cited_page_counts(course.library.document_covers())
    cited = course.library.cited_document_pages(course.id, course.library.list_documents(course.id))
    assert counts == {course.id: 1}
    assert [(document_id, page) for document_id, page, _ in cited] == [(course.deck, 4)]


def test_a_slide_without_words_is_not_added_to_review(course: Course):
    claude = Claude()
    whole = course.library.whole_page(course.id, course.deck, 4)

    added = add(course.library, course.id, whole, claude, "scripted", "added", date(2026, 3, 2))

    assert (added.question, added.trouble) == (None, NO_WORDS)
    assert claude.sent == []


def test_a_real_chart_is_only_a_grey_box_and_claude_is_told_what_that_means(course: Course):
    claude = Claude()
    course.ask("Explain the chart on slide 6 of lecture 10", claude)

    [sent] = claude.sent[0][-1]["pictures"]
    colour = colour_at_the_middle(sent.webp)
    assert max(colour) - min(colour) < 12, "the bars of the chart are not drawn"
    assert "A grey box that holds only\n   the word Chart" in sent.words
    assert "say that the chart itself cannot be seen" in sent.words


def test_a_pdf_page_is_shown_too(course: Course):
    claude = Claude()
    asked = course.ask("Explain page 2 of the goods reader", claude)

    assert (asked.retrieved[0].file, asked.retrieved[0].page_or_slide) == (READER, 2)
    assert pictures_in(claude.sent[0][-1]) == [course.drawn(2, course.reader)]
