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
import threading
import time
from collections.abc import Callable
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
    TransientGenerationError,
)
from gct.review.session import NO_WORDS, add
from gct.search import model
from gct.search.combined import MODEL_MISSING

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
        f"This answer uses only the words of slides 2 and 3 of {DECK}, not their pictures."
    )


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
        "Slide 4 of Lecture 11 Tests.pptx has no text Fathom can search, so this answer does not "
        "use it."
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
