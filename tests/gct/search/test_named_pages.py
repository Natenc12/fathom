"""A question that names a file and a slide or page brings that slide or page (#1146).

The course is made up: twelve decks written with python-pptx and a few PDFs written with reportlab,
read by Fathom's own reader and saved through the library. Slide 13 of lecture 10 holds a few words
and speaker notes, and slide 14 is only a picture.
"""

from __future__ import annotations

import io
import json
import signal
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from PIL import Image
from pptx import Presentation
from pptx.util import Inches
from reportlab.pdfgen import canvas

from gct.contracts import RetrievedChunk
from gct.ingest.chunk import chunk_units
from gct.ingest.parse import FileSnapshot, ParsedUnit, parse_file
from gct.library import Exchange, Library, adding, rewrite
from gct.library.ask import _SOLVED_PROBLEM_WORDS, ask, ask_example
from gct.library.guided import guided_step
from gct.providers.standin import StandInGeneration
from gct.search import combined, meaning, model
from gct.search.combined import MODEL_MISSING, NamedPage, find
from gct.search.named import MOST_LETTERS, Named, named
from gct.search.passages import ClassFile

EVAL = Path(__file__).resolve().parents[3] / "eval"
TOPICS = [
    "Sample spaces",
    "Counting",
    "Bayes",
    "Random variables",
    "Expectation",
    "Variance",
    "Binomial",
    "Normal curve",
    "Limit theorem",
    "Sampling",
    "Confidence",
    "Tests",
]
DECKS = [f"Lecture {number:02} {topic}.pptx" for number, topic in enumerate(TOPICS, start=1)]
SAMPLING, SYLLABUS, READER = DECKS[9], "STA150 Syllabus.pdf", "Reader Goods.pdf"
SLIDES = 16
GRAPH = "Heights of 30 plants"
SAID = "Speaker notes:\nPoint at the long tail on the right."
QUESTION = "What does slide 13 of Lecture 10 show?"
NOTHING_NAMED = "How is the spread of a random variable measured?"


def deck(name: str) -> bytes:
    made = Presentation()
    for number in range(1, SLIDES + 1):
        slide = made.slides.add_slide(made.slide_layouts[6])
        if (name, number) == (SAMPLING, 14):
            picture = io.BytesIO()
            Image.new("RGB", (40, 30), "navy").save(picture, "PNG")
            slide.shapes.add_picture(picture, Inches(1), Inches(1))
            continue
        words = (
            f"{name.removesuffix('.pptx')[11:]}, idea {number}: what a slide or lecture can show"
        )
        box = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1))
        box.text_frame.text = GRAPH if (name, number) == (SAMPLING, 13) else words
        if (name, number) == (SAMPLING, 13):
            slide.notes_slide.notes_text_frame.text = SAID.partition("\n")[2]
    written = io.BytesIO()
    made.save(written)
    return written.getvalue()


def pdf(pages: list[list[str]]) -> bytes:
    written = io.BytesIO()
    paper = canvas.Canvas(written, pagesize=(612, 1200), invariant=1)
    for lines in pages:
        for at, line in enumerate(lines):
            paper.drawString(40, 1160 - 14 * at, line)
        paper.showPage()
    paper.save()
    return written.getvalue()


SYLLABUS_PAGES = [
    ["Statistics 150 meets on Mondays."],
    ["The final counts for half of the grade."],
    [*["Bring a sharp pencil and your own paper to each quiz."] * 45, "Laptops stay closed."],
    ["Late work loses ten points a day."],
    ["Office hours are on Friday."],
]
READER_PAGES = [[f"Goods and prices, part {number}."] for number in range(1, 21)]


def save(library: Library, class_id: str, name: str, original: bytes) -> str:
    units = parse_file(FileSnapshot(name, original))
    pages = SLIDES if name.endswith(".pptx") else original.count(b"/Type /Page\n")
    return library.save_document(class_id, name, original, pages, units).document.id


def save_words(library: Library, class_id: str, name: str, pages: list[str]) -> str:
    units = [ParsedUnit(text, name, number) for number, text in enumerate(pages, start=1)]
    original = f"%PDF {name} {pages!r}".encode()
    return library.save_document(class_id, name, original, len(pages), units).document.id


class Course:
    def __init__(self, library: Library) -> None:
        self.library = library
        self.id = library.create_class("Statistics").id
        self.files = {name: save(library, self.id, name, deck(name)) for name in DECKS}
        self.files[SYLLABUS] = save(library, self.id, SYLLABUS, pdf(SYLLABUS_PAGES))
        self.files[READER] = save(library, self.id, READER, pdf(READER_PAGES))

    def find(self, question: str, *picked: str, **options) -> combined.Found:
        only = [self.files[name] for name in picked] or None
        return find(self.library, self.id, question, document_ids=only, **options)


@pytest.fixture(scope="module")
def course(tmp_path_factory) -> Iterator[Course]:
    with Library(tmp_path_factory.mktemp("course") / "course.sqlite3") as library:
        yield Course(library)


@pytest.fixture
def library(tmp_path: Path) -> Iterator[Library]:
    with Library(tmp_path / "small.sqlite3") as opened:
        yield opened


def missing() -> meaning.Embeds:
    raise model.ModelMissingError("The search model is not at /nowhere.")


def places(chunks: list[RetrievedChunk]) -> list[tuple[str, int]]:
    return [(chunk.file, chunk.page_or_slide) for chunk in chunks]


@pytest.mark.parametrize("load_model", [meaning.load_model, missing], ids=["model", "words only"])
def test_the_named_slide_comes_first_and_whole_with_its_notes(course, search_model, load_model):
    found = course.find(QUESTION, load_model=load_model)

    slide, notes, *others = found.passages
    assert places([slide, notes]) == [(SAMPLING, 13), (SAMPLING, 13)]
    assert (slide.text, slide.part) == (GRAPH, "slide")
    assert (notes.text, notes.part) == (SAID, "notes")
    assert len(others) == 3
    assert len(set(places(others))) == 3
    assert (SAMPLING, 13) not in places(others)
    assert found.named == (NamedPage(course.files[SAMPLING], SAMPLING, 13, (slide, notes)),)
    assert found.notice == (None if load_model is not missing else MODEL_MISSING)


def test_a_named_pdf_page_is_brought_with_all_its_passages(course, search_model):
    found = course.find("What does page 3 of the syllabus say?")

    whole = chunk_units([ParsedUnit("\n".join(SYLLABUS_PAGES[2]), SYLLABUS, 3)])
    assert len(whole) == 3
    assert "Laptops" in whole[2].text
    assert [chunk.text for chunk in found.passages[:3]] == [each.text for each in whole]
    assert len(found.passages) == 5
    assert (SYLLABUS, 3) not in places(found.passages[3:])


CLASS = [
    *(ClassFile(name, name, SLIDES) for name in DECKS),
    *(
        ClassFile(name, name, pages)
        for name, pages in {
            SYLLABUS: 5,
            READER: 20,
            "Lecture 30 Review.pptx": 16,
            "Chapter 3 Dice.pdf": 14,
            "Basin Survey 2019.pdf": 30,
            "Notes.pdf": 6,
            "Exam 2 practice.pdf": 8,
            "HW3.pdf": 3,
            "HW 13.pdf": 3,
        }.items()
    ),
]


def read(question: str, listed=CLASS, picked=None) -> list[tuple[str, int]]:
    return [(file.filename, page) for file, page in named(question, listed, picked).pages]


@pytest.mark.parametrize(
    "question",
    [
        "slide 13 of lecture 10",
        "What does slide 13 of Lecture 10 show?",
        "Can you explain the graph on lecture 10 slide 13?",
        "Lec 10, slide 13",
        "LECTURE 10 SLIDE 13",
        "lec. 10 slide #13",
        "Lecture #10, slide no. 13",
        "Lecture 10's slide 13",
        "In lecture 10 (slide 13), what is the axis?",
        "From lecture 10: slide 13",
        "the lecture 10 deck, slide 13",
        "On slide 13, what does Lecture 10 say about plants?",
        "Lecture10 slide13",
        "Lecture 10 Sampling.pptx slide 13",
        "Lecture 10 Sampling slide 13",
        "sampling.pptx, slide 13",
        "Sampling slide 13",
        "slide 13 of the Sampling lecture",
        "13th slide of lecture 10",
        "slide thirteen of lecture ten",
        "On slide 13 of lecture 10 the variance is divided by n. Why?",
        "In lecture 10 the normal curve appears on slide 13",
        "In lecture 10 the variance appears on slide 13. Explain it",
        "slide 13 of lecture 10 of statistics",
        "slide 13 of lecture 10 variance",
        "lecture 10 variance slide 13",
        "L10 s13",
        "L10 slide 13",
        "l10s13",
        "lecture-10 slide-13",
        "(Lecture 10 Sampling.pptx, p.13)",
        "lecture 10 p. 13",
        "lecture 10 p13",
    ],
)
def test_ways_of_naming_one_slide(question):
    assert read(question) == [(SAMPLING, 13)]


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("page 4 of the syllabus", [(SYLLABUS, 4)]),
        ("page 4 of the course syllabus", [(SYLLABUS, 4)]),
        ("What does the syllabus say on page 4?", [(SYLLABUS, 4)]),
        ("syllabus p. 4", [(SYLLABUS, 4)]),
        ("pp. 2-4 of the syllabus", [(SYLLABUS, 2), (SYLLABUS, 3), (SYLLABUS, 4)]),
        ("pp 3\u20134, syllabus", [(SYLLABUS, 3), (SYLLABUS, 4)]),
        ("slides 3 to 5 of lecture 2", [(DECKS[1], 3), (DECKS[1], 4), (DECKS[1], 5)]),
        ("slides 3, 5 and 8 of lecture 2", [(DECKS[1], 3), (DECKS[1], 5), (DECKS[1], 8)]),
        ("slide 3 and slide 5 of lecture 2", [(DECKS[1], 3), (DECKS[1], 5)]),
        ("slides 15 to 20 of lecture 2", [(DECKS[1], 15), (DECKS[1], 16)]),
        ("ch 3 p 12", [("Chapter 3 Dice.pdf", 12)]),
        ("Ch. 3, page 12", [("Chapter 3 Dice.pdf", 12)]),
        ("ch3 p12", [("Chapter 3 Dice.pdf", 12)]),
        ("slides 1-2 of lectures 4 and 5", [(DECKS[n], page) for page in (1, 2) for n in (3, 4)]),
        ("lecture 3 slide 2", [(DECKS[2], 2)]),
        ("Lecture03.pptx slide 2", [(DECKS[2], 2)]),
        ("Lecture03 slide 2", [(DECKS[2], 2)]),
        ("notes.pdf page 2", [("Notes.pdf", 2)]),
        ("page 2 of the notes", [("Notes.pdf", 2)]),
        ("page 7 of the survey", [("Basin Survey 2019.pdf", 7)]),
        ("Basin Survey 2019 page 7", [("Basin Survey 2019.pdf", 7)]),
        ("page 7 of Goods", [(READER, 7)]),
        ("homework 3 page 2", [("HW3.pdf", 2)]),
        ("problem 3 on page 2 of homework 3", [("HW3.pdf", 2)]),
        (
            "Compare slide 3 of lecture 2 with slide 5 of lecture 4",
            [(DECKS[1], 3), (DECKS[3], 5)],
        ),
        ("lecture 2 slide 3, lecture 4 slide 5", [(DECKS[1], 3), (DECKS[3], 5)]),
        ("slide 3 lecture 2, slide 5 lecture 4", [(DECKS[1], 3), (DECKS[3], 5)]),
        ("from slide 3 to slide 5 of lecture 2", [(DECKS[1], n) for n in (3, 4, 5)]),
        ("Explain slide 3 of lecture 2 for exam 2", [(DECKS[1], 3)]),
        ("slides three to five of lecture two", [(DECKS[1], n) for n in (3, 4, 5)]),
        ("chapter 3 basin survey page 7", [("Basin Survey 2019.pdf", 7)]),
        ("How does lecture 10 differ from variance slide 3?", [(DECKS[5], 3)]),
        ("page 7 of the survey of plants", [("Basin Survey 2019.pdf", 7)]),
        ("page 7 of the 2019 survey", [("Basin Survey 2019.pdf", 7)]),
    ],
)
def test_other_ways_of_naming_pages(question, expected):
    assert read(question) == expected


@pytest.mark.parametrize(
    "question",
    [
        "What happened in 1840?",
        "Explain step 3",
        "What are the 5 forces?",
        "What are goods?",
        "Take notes on sampling for me",
        "What is the normal curve?",
        "What is the binomial pdf?",
        "Is p = 0.05 or p .05 enough?",
        "What does p53 do?",
        "How much CH4 is in the air?",
        "What is the L2 norm?",
        "What is P(4)?",
        "What is part 2 of the question?",
        "slide 13",
        "page 25",
        "Explain slide 13 in more detail",
        "slide 3 of the lecture",
        "What does the variance mean on slide 3?",
        "Review page 4 and quiz me",
        "Is page 4 in the exam?",
        "Slide 3 shows CH4. Why?",
        "lecture 40 slide 3",
        "page 1,200 of the survey",
        "page one hundred of the survey",
        "page 3 of something.pdf",
        "What did the lecture two days ago cover?",
        "What did the lecture two people gave cover?",
        NOTHING_NAMED,
    ],
)
def test_a_question_that_names_nothing_for_sure_is_searched_as_before(
    course, search_model, question, monkeypatch
):
    assert named(question, CLASS, None) == Named()

    found = course.find(question)
    monkeypatch.setattr(combined, "may_name_a_file_or_page", lambda question: False)
    assert found == course.find(question)


def recorded_questions() -> list[str]:
    lines = [
        json.loads(line)
        for file in (EVAL / "synthetic", EVAL / "examples")
        for each in file.glob("*questions.jsonl")
        for line in each.read_text().splitlines()
    ]
    return [line["question"] for line in lines if "question" in line]


def test_no_question_of_the_recorded_exams_names_a_file_or_page():
    questions = recorded_questions()
    assert len(questions) > 100
    for folder in (EVAL / "synthetic" / "course", EVAL / "examples" / "course"):
        for course_folder in folder.iterdir():
            files = [json.loads(each.read_text()) for each in course_folder.glob("*.json")]
            listed = [ClassFile(each["file"], each["file"], len(each["pages"])) for each in files]
            assert listed
            for question in questions:
                assert named(question, listed, None) == Named(), question


@pytest.fixture
def unread(monkeypatch):
    """Runs a search the way it ran before names were read."""

    def search(find_it):
        with monkeypatch.context() as patched:
            patched.setattr(combined, "may_name_a_file_or_page", lambda question: False)
            return find_it()

    return search


@pytest.mark.parametrize(("k", "stay"), [(3, 3), (4, 3), (5, 3), (8, 6)])
def test_a_file_named_without_a_page_gets_the_last_two_places_and_the_best_three_stay(
    course, search_model, unread, k, stay
):
    question = "What does Lecture 10 say about the spread of a random variable?"
    found, before = course.find(question, k=k), unread(lambda: course.find(question, k=k))

    assert SAMPLING not in {file for file, _ in places(before.passages)}
    assert found.passages[:stay] == before.passages[:stay]
    assert [file for file, _ in places(found.passages[stay:])] == [SAMPLING] * (k - stay)
    assert len(set(places(found.passages))) == k
    assert found.named == ()


def test_a_file_named_beside_five_named_slides_takes_none_of_their_places(course, search_model):
    found = course.find("Compare slides 1 to 5 of lecture 2 with lecture 5")

    assert places(found.passages) == [(DECKS[1], number) for number in range(1, 6)]


@pytest.fixture(scope="module")
def titled(tmp_path_factory) -> Iterator[tuple[Library, str]]:
    with Library(tmp_path_factory.mktemp("titled") / "titled.sqlite3") as opened:
        class_id = opened.create_class("Statistics").id
        for name in ("Lecture 4 Spread.pptx", "Lecture 10 Sampling.pptx", "Chapter 3 Dice.pdf"):
            pages = [f"Page {number} on variance, idea {number}" for number in range(3, 9)]
            save_words(opened, class_id, name, ["Hello", "Today", *pages])
        save_words(opened, class_id, "Dates.pdf", [f"Lecture {n} is on day {n}" for n in range(9)])
        yield opened, class_id


@pytest.mark.parametrize("load_model", [meaning.load_model, missing], ids=["model", "words only"])
@pytest.mark.parametrize(
    ("question", "file"),
    [
        ("What is lecture 4 about?", "Lecture 4 Spread.pptx"),
        ("Summarize lecture 4", "Lecture 4 Spread.pptx"),
        ("What are the main ideas of chapter 3?", "Chapter 3 Dice.pdf"),
        ("Explain lecture 10 to me", "Lecture 10 Sampling.pptx"),
        ("Give me an overview of the Lecture 10 Sampling slides", "Lecture 10 Sampling.pptx"),
        ("What are lecture 4's 5 key points?", "Lecture 4 Spread.pptx"),
        ("lecture 4", "Lecture 4 Spread.pptx"),
        ("What was lecture four about?", "Lecture 4 Spread.pptx"),
        ("Quiz me on lecture 4", "Lecture 4 Spread.pptx"),
        ("Test me on lecture 4", "Lecture 4 Spread.pptx"),
        ("Can you review lecture 4 for me?", "Lecture 4 Spread.pptx"),
        ("Go over lecture 4", "Lecture 4 Spread.pptx"),
        ("Walk me through lecture 4", "Lecture 4 Spread.pptx"),
        ("Break down lecture 4", "Lecture 4 Spread.pptx"),
        ("Outline lecture 4", "Lecture 4 Spread.pptx"),
        ("I don't understand lecture 4", "Lecture 4 Spread.pptx"),
        ("I missed lecture 4. What are the takeaways?", "Lecture 4 Spread.pptx"),
        ("Explain lecture 4 in simple words", "Lecture 4 Spread.pptx"),
        ("Summarize lecture 4 in one paragraph", "Lecture 4 Spread.pptx"),
        ("Summarize lecture 4 in 3 bullet points", "Lecture 4 Spread.pptx"),
        ("What do I need to know from lecture 4?", "Lecture 4 Spread.pptx"),
    ],
)
def test_a_question_only_about_one_file_gets_its_first_two_pages_and_its_best_others(
    titled, search_model, question, file, load_model
):
    found = find(*titled, question, load_model=load_model)

    assert places(found.passages[:2]) == [(file, 1), (file, 2)]
    assert [chunk.file for chunk in found.passages] == [file] * 5
    assert len(set(places(found.passages))) == 5
    assert found.named == ()


@pytest.mark.parametrize(
    "question",
    [
        "What does lecture 4 say about variance?",
        "What does lecture 4 say about spread?",
        "When is lecture 4?",
        "Is lecture 4 on the exam?",
        "What do I have to know for lecture 4?",
        "What do I need to know about lecture 4?",
        "What are lecture 4 and lecture 40 about?",
        "What does lecture 4 say about 1948?",
        "Is lecture 4 important?",
        "Was lecture 4 important?",
        "Will lecture 4 cover this?",
        "What is a lecture 4?",
    ],
)
def test_one_word_of_substance_keeps_the_best_three_pages(titled, search_model, unread, question):
    found = find(*titled, question)

    assert {chunk.file for chunk in found.passages[:3]} != {"Lecture 4 Spread.pptx"}
    assert found.passages[:3] == unread(lambda: find(*titled, question)).passages[:3]


@pytest.mark.parametrize(
    "name", ["Exam 2 practice", "Midterm 2", "Quiz 2", "HW2", "Assignment 2", "Problem Set 2"]
)
def test_work_to_hand_in_is_answered_by_the_usual_pages_first(library, unread, name):
    class_id = library.create_class("Statistics").id
    work = name.removesuffix(" practice").replace("HW", "Homework ")
    save_words(library, class_id, f"{name}.pdf", ["Draw a tree", "Roll the dice", "Toss a coin"])
    save_words(library, class_id, "Dates.pdf", [f"{work} covers week {n}" for n in range(1, 7)])

    def search():
        return find(library, class_id, f"What does {work} cover?", load_model=missing).passages

    assert search()[:3] == unread(search)[:3]
    assert [chunk.file for chunk in search()] == [*["Dates.pdf"] * 3, *[f"{name}.pdf"] * 2]


@pytest.mark.parametrize(
    ("question", "files"),
    [
        ("Summarize lectures 4 and 10", ["Lecture 4 Spread.pptx", "Lecture 10 Sampling.pptx"]),
        ("Compare lecture 4 and lecture 10", ["Lecture 4 Spread.pptx", "Lecture 10 Sampling.pptx"]),
        (
            "What are lecture 4, lecture 10 and chapter 3 about?",
            ["Lecture 4 Spread.pptx", "Lecture 10 Sampling.pptx", "Chapter 3 Dice.pdf"],
        ),
    ],
)
def test_a_question_only_about_two_or_three_files_shares_the_places(
    titled, search_model, question, files
):
    found = find(*titled, question)

    assert places(found.passages[: len(files)]) == [(file, 1) for file in files]
    assert len(set(places(found.passages))) == 5
    assert {chunk.file for chunk in found.passages} == set(files)
    assert min([chunk.file for chunk in found.passages].count(file) for file in files) == (
        5 // len(files)
    )


def test_a_short_file_is_followed_by_the_usual_pages(library):
    class_id = library.create_class("Statistics").id
    save_words(library, class_id, "Lecture 3.pdf", ["Draw a tree", "Roll the dice"])
    save_words(library, class_id, "Dates.pdf", [f"Lecture 3, part {n}" for n in range(1, 7)])

    found = find(library, class_id, "What is lecture 3 about?", load_model=missing)

    assert places(found.passages[:2]) == [("Lecture 3.pdf", 1), ("Lecture 3.pdf", 2)]
    assert [chunk.file for chunk in found.passages[2:]] == ["Dates.pdf"] * 3


def test_two_files_named_without_a_page_share_the_last_two_places(course, search_model, unread):
    question = "Which spread of a random variable do lecture 3 and lecture 8 use?"
    found, before = course.find(question), unread(lambda: course.find(question))

    assert not {DECKS[2], DECKS[7]} & {file for file, _ in places(before.passages[:3])}
    assert found.passages[:3] == before.passages[:3]
    assert {file for file, _ in places(found.passages[3:])} == {DECKS[2], DECKS[7]}


@pytest.mark.parametrize(
    ("own", "after"),
    [
        (0, ["Dates.pdf"] * 3 + ["Lecture 6.pptx"] * 2),
        (1, ["Lecture 6.pptx"] + ["Dates.pdf"] * 3 + ["Lecture 6.pptx"]),
        (2, ["Lecture 6.pptx"] * 2 + ["Dates.pdf"] * 3),
    ],
)
def test_a_named_file_among_the_best_three_is_filled_up_to_two_places(library, unread, own, after):
    class_id = library.create_class("Statistics").id
    save_words(library, class_id, "Dates.pdf", [f"Variance on day {n}" for n in range(1, 7)])
    slides = ["Variance, lecture 6"] * own + ["Hello"] * (3 - own)
    save_words(library, class_id, "Lecture 6.pptx", slides)

    def search():
        question = "What does lecture 6 say about variance?"
        return find(library, class_id, question, load_model=missing).passages

    assert search()[:3] == unread(search)[:3]
    assert [chunk.file for chunk in search()] == after


@pytest.mark.parametrize(
    ("question", "files"),
    [
        ("Summarise lecture 3", [DECKS[2]]),
        ("Summarise the Lecture 03 slides", [DECKS[2]]),
        ("Summarise lecture 30", ["Lecture 30 Review.pptx"]),
        ("Compare lectures 3 to 5", DECKS[2:5]),
        ("Compare lectures 3-5", DECKS[2:5]),
        ("What are lecture 3's 5 key points?", [DECKS[2]]),
        ("What does chapter 3 say about p2 and p3?", ["Chapter 3 Dice.pdf"]),
        ("Is p.05 or p. 05 enough in lecture 3?", [DECKS[2]]),
        ("Explain slide twenty-one of lecture 3", [DECKS[2]]),
        ("What does the syllabus say about late work?", [SYLLABUS]),
        ("What is in reader goods.pdf?", [READER]),
        ("What is on exam 2?", ["Exam 2 practice.pdf"]),
        ("When is homework 13 due?", ["HW 13.pdf"]),
        ("Slide 3 of lecture 2 against lecture 5", [DECKS[4]]),
        ("What is in lecture 10, Bayes or counting?", [SAMPLING]),
    ],
)
def test_ways_of_naming_a_file_alone(question, files):
    found = named(question, CLASS, None)

    assert [file.filename for file in found.files] == files
    assert (len(found.pages), found.past_the_end) == ("Slide 3 of" in question, ())


def test_a_page_that_does_not_exist_brings_no_other_page_in_its_place(course, search_model):
    found = course.find("What does slide 40 of Lecture 10 show?")

    assert found.named == ()
    assert found.notice == f"{SAMPLING} has 16 slides, so it has no slide 40."
    assert len(found.passages) == 5
    assert course.find("page 9 of the syllabus").notice == (
        f"{SYLLABUS} has 5 pages, so it has no page 9."
    )


def test_a_slide_that_is_only_a_picture_is_named_without_a_passage(course, search_model):
    found = course.find("Explain slide 14 of lecture 10")

    assert found.named == (NamedPage(course.files[SAMPLING], SAMPLING, 14, ()),)
    assert (SAMPLING, 14) not in places(found.passages)
    assert found.notice is None, "its picture may still be used, so the step after this one says"
    both = course.find("Explain slides 13 and 14 of lecture 10")
    assert [(each.page_or_slide, len(each.passages)) for each in both.named] == [(13, 2), (14, 0)]


def test_picked_files_stay_a_limit(course, search_model):
    inside = course.find("What does slide 13 show?", SAMPLING)
    outside = course.find(QUESTION, DECKS[8])
    either = course.find("What does slide 13 show?", SAMPLING, DECKS[8])

    assert places(inside.passages[:2]) == [(SAMPLING, 13)] * 2
    assert {file for file, _ in places(outside.passages)} == {DECKS[8]}
    assert outside.named == ()
    assert outside.notice is None
    assert either.named == ()


def test_a_page_number_alone_counts_only_where_one_file_is_searched(course, search_model):
    assert course.find("What is on page 18?").named == ()
    assert places(course.find("What is on page 18?", READER).passages[:1]) == [(READER, 18)]


@pytest.mark.parametrize("k", [1, 2, 3, 5, 8])
@pytest.mark.parametrize(
    "question",
    [
        QUESTION,
        "slides 11 to 16 of lecture 10",
        "page 3 of the syllabus",
        "Compare lectures 1 to 9",
    ],
)
def test_never_more_passages_than_asked_for(course, search_model, question, k):
    found = course.find(question, k=k)

    assert len(found.passages) == k
    assert len({chunk.chunk_id for chunk in found.passages}) == k


def test_many_named_slides_each_get_a_place_before_the_notes_of_one(course, search_model):
    found = course.find("What do slides 12, 13, 15 and 16 of lecture 10 say?", k=4)

    assert places(found.passages) == [(SAMPLING, number) for number in (12, 13, 15, 16)]
    assert GRAPH in [chunk.text for chunk in found.passages]


def test_a_named_slide_without_a_place_is_still_listed_with_its_words(course, search_model):
    found = course.find("What do slides 11, 13, 15 and 16 of lecture 10 say?", k=2)

    assert places(found.passages) == [(SAMPLING, 11), (SAMPLING, 13)]
    assert [each.page_or_slide for each in found.named] == [11, 13, 15, 16]
    assert all(each.passages for each in found.named)


def test_a_long_named_page_with_too_few_places_keeps_what_the_question_is_about(
    course, search_model
):
    found = course.find("What does page 3 of the syllabus say about laptops?", k=1)

    assert "Laptops" in found.passages[0].text


@pytest.mark.parametrize(
    ("question", "files"),
    [
        ("week 3 slide 2", ["Week 3 slides.pptx", "Week 3 old slides.pptx"]),
        ("week 3 page 2", ["Week 3 reading.pdf"]),
        ("week 3 reading, page 2", ["Week 3 reading.pdf"]),
        ("week 4 page 2", ["Week 4 slides.pptx"]),
    ],
)
def test_a_name_that_fits_several_files_brings_the_page_of_each_of_the_kind_asked_for(
    library, question, files
):
    class_id = library.create_class("Statistics").id
    for name in ("Week 3 old slides", "Week 3 slides", "Week 4 slides"):
        save_words(library, class_id, f"{name}.pptx", ["First words.", f"Second page of {name}"])
    save_words(library, class_id, "Week 3 reading.pdf", ["First words.", "Second page"])

    found = find(library, class_id, question, load_model=missing)

    assert places(found.passages[: len(files)]) == [(file, 2) for file in files]
    assert [each.file for each in found.named] == files


PARTS = [
    *("Part 1 Intro.pdf", "Part 2 Methods.pdf", "Section 2.pptx", "Section 3.pptx"),
    *("Vorlesung 3.pdf", "Vorlesung 4.pdf", "Lecture One.pptx", "Lecture Two.pptx"),
    *("CS101_L03_Trees.pdf", "CS101_L04_Graphs.pdf", "CS101-Lec05.pdf", "Part 4 Drills 2.pdf"),
    *("Module 2 Week 3.pptx", "Module 2 Week 4.pptx", "Week 3 Day 1.pptx", "Week 3 Day 2.pptx"),
]


@pytest.mark.parametrize(
    ("question", "file"),
    [
        ("What is on page 3 of part 2?", "Part 2 Methods.pdf"),
        ("Explain slide 3 of section 3", "Section 3.pptx"),
        ("section 2 slide 3", "Section 2.pptx"),
        ("What is on page 3 of Vorlesung 4?", "Vorlesung 4.pdf"),
        ("Vorlesung 4, page 3", "Vorlesung 4.pdf"),
        ("page 3 of CS 101 lecture 4", "CS101_L04_Graphs.pdf"),
        ("page 3 of CS101 lecture 5", "CS101-Lec05.pdf"),
        ("module 2 week 3 slide 3", "Module 2 Week 3.pptx"),
        ("Explain slide 3 of module 2 week 3", "Module 2 Week 3.pptx"),
        ("week 3 day 2 slide 3", "Week 3 Day 2.pptx"),
        ("slide 3 of lecture 2", "Lecture Two.pptx"),
        ("slide three of lecture one", "Lecture One.pptx"),
    ],
)
def test_a_number_in_a_name_has_to_fit(question, file):
    listed = [ClassFile(each, each, 9) for each in PARTS]

    assert read(question, listed) == [(file, 3)]


@pytest.mark.parametrize(
    "question",
    ["page 3 of part 5", "slide 3 of section 7", "page 3 of Vorlesung 9", "week 3 day 7 slide 3"],
)
def test_a_number_that_fits_no_name_brings_no_page_and_says_so(question):
    asked = named(question, [ClassFile(each, each, 9) for each in PARTS], None)

    assert (asked.pages, asked.files) == ((), ())
    assert asked.unclear == ("page 3" if "page" in question else "slide 3",)


def test_the_words_after_a_name_that_fits_two_decks_cast_no_doubt_on_it():
    names = ["Lecture 10 Sampling.pptx", "Lecture 10 Extra.pptx", "Lecture 6 Variance.pptx"]
    listed = [ClassFile(name, name, 9) for name in names]

    found = read("On slide 3 of lecture 10 the variance is divided by n. Why?", listed)

    assert sorted(found) == [(names[1], 3), (names[0], 3)]


def test_only_whole_numbers_up_to_twenty_are_read_in_words():
    listed = [ClassFile("a", "Lecture 2.pptx", 40)]

    assert read("slide twenty of lecture two", listed) == [("Lecture 2.pptx", 20)]
    for number in ("twenty one", "twenty-one", "two hundred"):
        assert read(f"slide {number} of lecture two", listed) == []


def test_a_page_the_name_is_not_beside_is_no_page_the_file_lacks():
    question = "For homework 3 I have to read page 45. What is it about?"
    asked = named(question, CLASS, None)

    assert (asked.pages, asked.past_the_end) == ((), ())
    assert [file.filename for file in asked.files] == ["HW3.pdf"]
    assert named("page 45 of homework 3", CLASS, None).past_the_end[0][1] == 45


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Explain slides 3 to 5", [3, 4, 5]),
        ("What do slides 3 and 4 say?", [3, 4]),
        ("Explain slides 3, 4 and 6", [3, 4, 6]),
        ("Explain pages 3 to 5", [3, 4, 5]),
        ("With pages 7, 0, 1, 2, 0, 3 and three frames, what is evicted?", []),
        ("Pages 1, 2, 3, 4, 1, 2, 5 are referenced.", []),
        ("The block slides 3 to 5 metres", []),
        ("The block slides 3 and stops", []),
    ],
)
def test_several_pages_are_read_where_one_file_is_searched(question, expected):
    assert [page for _, page in read(question, picked=[SAMPLING])] == expected


@pytest.mark.parametrize(
    "question",
    [
        "Is page 4 in memory?",
        "What happens with page 4 when the frame is full?",
        "What does page 3 map to?",
        "What do pages 3 and 4 map to?",
    ],
)
def test_a_page_number_alone_leaves_the_best_three_pages_in_place(
    library, search_model, unread, question
):
    class_id = library.create_class("Machines").id
    memory = ["Frames hold memory pages", "A full frame evicts a page", "A table maps each page"]
    pages = ["Contents", "Tables", "Loans and banks. " * 200, "Trade\n\nTaxes", *memory, "End"]
    save_words(library, class_id, "Machine notes.pdf", pages)

    found = find(library, class_id, question)
    before = unread(lambda: find(library, class_id, question))

    kept = {chunk.chunk_id for chunk in found.passages}
    assert {chunk.chunk_id for chunk in before.passages[:3]} <= kept
    assert found.passages[0].page_or_slide == (4 if "page 4" in question else 3)
    assert len(found.passages) == 5


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("lecture 3.2 slide 2", ["Unit 1 Lecture 3.2.pptx"]),
        ("lecture 3 slide 2", ["Unit 1 Lecture 3.1.pptx", "Unit 1 Lecture 3.2.pptx"]),
        ("lecture 3.4 slide 2", []),
        ("unit 2 lecture 5, slide 2", ["Unit 2 Lecture 5.pptx"]),
        ("slide 2 of lecture 5 of unit 1", ["Unit 1 Lecture 5.pptx"]),
        ("slide 2 of lecture 3 of unit 2", []),
        ("lecture 7b slide 2", ["Lecture 7b.pptx"]),
        ("Lecture 9.pdf p. 2", ["Lecture 9.pdf"]),
        ("lecture 9 slide 2", ["Lecture 9.pptx"]),
        ("lecture 9 page 2", ["Lecture 9.pdf"]),
        ("lecture 10 slide 2", []),
        ("lecture 10-12 slide 2", ["Lecture 10-12.pptx"]),
    ],
)
def test_names_that_are_almost_the_same_are_told_apart(question, expected):
    names = """
        Unit 1 Lecture 3.1.pptx|Unit 1 Lecture 3.2.pptx|Unit 1 Lecture 5.pptx|Unit 2 Lecture 5.pptx
        Lecture 7a.pptx|Lecture 7b.pptx|Lecture 9.pptx|Lecture 9.pdf|Lecture 10-12.pptx
    """.strip()
    listed = [ClassFile(each, each, 9) for each in names.replace("\n        ", "|").split("|")]

    assert [file for file, _ in read(question, listed)] == expected


def test_decks_with_only_a_number_in_front_are_the_lectures():
    listed = [ClassFile(str(n), f"{n:02} - {topic}.pptx", 16) for n, topic in enumerate(TOPICS, 1)]

    assert read("lecture 3 slide 2", listed) == [("03 - Bayes.pptx", 2)]


def test_a_file_still_being_added_stays_out(library):
    class_id = library.create_class("Statistics").id
    save_words(library, class_id, "Reader.pdf", ["Prices of salt."])
    with adding.new_document() as document_id:
        units = [ParsedUnit("Heights of plants", "Lecture 10.pptx", 1)]
        library.save_document(
            class_id, "Lecture 10.pptx", b"deck", 1, units, document_id=document_id
        )
        during = find(library, class_id, "lecture 10 slide 1", load_model=missing)
        past = find(library, class_id, "lecture 10 slide 9", load_model=missing)
    after = find(library, class_id, "lecture 10 slide 1", load_model=missing)

    assert during == past == combined.Found([], MODEL_MISSING)
    assert places(after.passages) == [("Lecture 10.pptx", 1)]


def test_an_earlier_reading_of_a_named_slide_stays_out(library):
    class_id = library.create_class("Statistics").id
    save_words(library, class_id, "Lecture 10.pptx", ["Heights\n\nSpeaker notes:\nThe tail"])
    old = library._connection.execute("SELECT id FROM passages ORDER BY ordinal").fetchone()[0]
    library._connection.execute("INSERT INTO earlier_passages (passage_id) VALUES (?)", (old,))

    found = find(library, class_id, "lecture 10 slide 1", load_model=missing)

    assert [chunk.part for chunk in found.passages] == ["notes"]


def test_a_very_long_paste_is_searched_as_before(course, search_model):
    pasted = "a plant grows " * (MOST_LETTERS // 14)

    assert course.find(f"{pasted} {QUESTION}").named == ()


class Recording(StandInGeneration):
    def __init__(self, rewritten: str = "") -> None:
        self.sent: list[list[dict[str, str]]] = []
        self.rewritten = rewritten

    def generate(self, messages) -> str:
        if messages[0]["content"] == rewrite.SYSTEM_PROMPT:
            return self.rewritten
        self.sent.append(list(messages))
        return super().generate(messages)


def test_claude_is_given_the_named_slide_first_in_every_way_of_asking(course, search_model):
    generators = [Recording() for _ in range(4)]
    asked, example, practice, step = (
        ask(course.library, course.id, QUESTION, generator=generators[0]),
        ask_example(course.library, course.id, QUESTION, generator=generators[1]),
        ask_example(course.library, course.id, QUESTION, generator=generators[2], practice=True),
        guided_step(course.library, course.id, QUESTION, generator=generators[3]),
    )

    first = f"[S1] ({SAMPLING}, p.13)\n{GRAPH}\n\n[S2] ({SAMPLING}, p.13)\n{SAID}\n\n[S3]"
    for each, generator in zip((asked, example, practice, step), generators, strict=True):
        assert first in generator.sent[0][-1]["content"]
        assert len({chunk.chunk_id for chunk in each.retrieved}) == len(each.retrieved)


def test_a_follow_up_is_searched_by_the_name_in_its_full_question(course, search_model):
    before = ask(course.library, course.id, QUESTION, generator=Recording())
    earlier = [
        Exchange(
            asked_at=None,
            question=QUESTION,
            state=before.result.state,
            answer="A histogram.",
            nothing_matched=False,
            gaps=(),
            unchecked_because=(),
            citations=(),
            answered_by="standin",
        )
    ]

    asked = ask(
        course.library,
        course.id,
        "And slide 12?",
        generator=Recording("What does slide 12 of Lecture 10 show?"),
        earlier=earlier,
    )

    assert places(asked.retrieved[:1]) == [(SAMPLING, 12)]


def test_the_words_fathom_adds_for_an_example_name_no_file(library):
    class_id = library.create_class("Statistics").id
    names = ["Lecture 10 worked examples.pptx", "Lecture 10 sampling.pptx"]
    for name in names:
        save_words(library, class_id, name, ["Plants", "More plants"])
    steps = [f"Worked example {n} with its solution, step by step" for n in range(1, 7)]
    save_words(library, class_id, "Solution steps.pdf", steps)

    asked = ask_example(library, class_id, "lecture 10", generator=Recording(), load_model=missing)

    assert {chunk.file for chunk in asked.retrieved[3:5]} == set(names)
    assert _SOLVED_PROBLEM_WORDS.startswith("worked example")


def test_an_example_asked_for_with_a_sign_alone_still_gets_its_passages(library):
    class_id = library.create_class("Statistics").id
    save_words(library, class_id, "Sums.pdf", ["A worked example of a sum", "A problem with steps"])

    for sign in ("\u2211", "???"):
        asked = ask_example(library, class_id, sign, generator=Recording(), load_model=missing)
        assert len(asked.retrieved) == 2


CHAPTERS = {
    f"Chapter 3.{number} {topic}.pdf": [f"{topic}: idea {n}" for n in range(1, 7)]
    for number, topic in enumerate(
        ["Limits", "Slopes", "Powers", "Sines", "The chain rule", "Related rates"], start=1
    )
}
WEEKS = {
    f"Week {week} Lecture {turn} {topic}.pptx": [f"{topic}: idea {n}" for n in range(1, 7)]
    for (week, turn), topic in zip(
        [(week, turn) for week in range(1, 5) for turn in (1, 2)],
        "Cells Enzymes Membranes Mendel Photosynthesis Mitosis Viruses Climate".split(),
        strict=True,
    )
}
MACHINE = {
    "Machine notes.pdf": [
        "Contents",
        "A page fault reads the page from disk.",
        "LRU evicts the page used longest ago. Count the page faults of a string of pages.",
        "A block that slides down a ramp loses speed to friction.",
        "Taxes and growth",
        "The end",
    ]
}
BLOCK = {**MACHINE, "Block.pdf": ["Block, part 1"] * 6}
HISTORY = {
    "Chapter 3 Rebuilding.pdf": [f"Rebuilding, part {number}" for number in range(1, 7)],
    "Miller Diary.pdf": [f"Chapter {n}. Miller keeps horses, day {n}." for n in range(1, 7)],
}
LAW = {
    "Chapter 7 Contracts.pdf": [f"Contracts, part {number}" for number in range(1, 7)],
    "Chapter 11 Harm.pdf": [f"Harm, part {number}" for number in range(1, 7)],
    "Bankruptcy.pdf": [f"Chapter {n} bankruptcy, a plan." for n in (7, 9, 11, 12, 13, 15)],
    "Syllabus LAW 201.pdf": ["Class meets on Mondays.", "Read Marlow against Reed."],
    "Marlow against Reed.pdf": [f"The syllabus of Marlow, part {n}" for n in range(1, 7)],
}
BIRTH = {
    "Week 5 Labor.pptx": [f"Labor, stage {number}" for number in range(1, 7)],
    "Week 7 Growth.pptx": [f"Week {n} of pregnancy: the baby grows." for n in range(3, 9)],
}


@pytest.mark.parametrize(
    ("files", "question"),
    [
        (CHAPTERS, "What does chapter 3 say about the chain rule?"),
        (CHAPTERS, "What is a common mistake with the chain rule in chapter 3?"),
        (WEEKS, "What did lecture 1 say about photosynthesis?"),
        (MACHINE, "Pages 1, 2, 3, 4, 1, 2, 5 are referenced. How many page faults with LRU?"),
        (MACHINE, "What happens if page 4 is not in memory?"),
        (MACHINE, "Virtual page 4096 is not in the table. What happens?"),
        (MACHINE, "A block slides 5 m down a ramp with friction. How fast is it?"),
        (MACHINE, "A block slides 45 m down a ramp with friction. How fast is it?"),
        (MACHINE, "How far does the block slide 3 seconds later?"),
        (MACHINE, "Smith (2010, p. 5) argues that taxes hurt growth. Is that so?"),
        (MACHINE, "I am on page 5 of a novel about taxes. What is growth?"),
        (BLOCK, "The block slides 3 m. How fast is it?"),
        (BLOCK, "The block slides 3 to 5 m. How fast is it?"),
        (HISTORY, "What happens in chapter 3 of the Miller diary?"),
        (HISTORY, "What does page 2 of chapter 3 of the Miller diary say?"),
        (LAW, "What is chapter 11 bankruptcy?"),
        (LAW, "Compare chapter 7 and chapter 11 bankruptcy"),
        (LAW, "What is the syllabus of Marlow?"),
        (BIRTH, "What happens in week 5 of pregnancy?"),
        (BIRTH, "Explain how the baby grows, not week 5 though"),
        ({"Lecture 9-12.pptx": ["Dice"] * 6, **BIRTH}, "What does lecture 9 say on labor?"),
    ],
)
def test_a_question_whose_name_is_not_clear_keeps_the_pages_it_had(
    library, search_model, unread, files, question
):
    class_id = library.create_class("Mixed").id
    for name, pages in files.items():
        save_words(library, class_id, name, pages)

    found = find(library, class_id, question)
    before = unread(lambda: find(library, class_id, question))

    listed = [ClassFile(name, name, len(pages)) for name, pages in files.items()]
    read_as = named(question, listed, None)
    assert (read_as.pages, read_as.files, read_as.past_the_end) == ((), (), ())
    assert found.passages == before.passages
    assert found.named == ()
    unsure = "Fathom could not tell which file page 2 is in, so it searched by the words of the "
    assert found.notice == (f"{unsure}question." if "page 2 of" in question else None)


def test_a_slide_of_a_name_that_fits_many_files_is_not_taken_from_each(library, unread):
    class_id = library.create_class("Biology").id
    for name, pages in WEEKS.items():
        save_words(library, class_id, name, pages)

    def search(question):
        return find(library, class_id, question, load_model=missing)

    for unclear in (
        "What does slide 3 of lecture 1 show?",
        "week 1 lecture 1 slide 3 and slide 5 of week 2 lecture 2",
    ):
        assert search(unclear).passages[:3] == unread(lambda q=unclear: search(q)).passages[:3]
        assert search(unclear).named == ()
        assert "Fathom could not tell which file slide 3 is in" in (search(unclear).notice or "")
    for clear in (
        "What does slide 3 of lecture 1 on photosynthesis show?",
        "What does slide 3 of the photosynthesis lecture show?",
        "week 3 lecture 1 slide 3",
        "slide 3 of lecture 1 in week 3",
    ):
        found = search(clear)
        assert [(each.file, each.page_or_slide) for each in found.named] == [
            ("Week 3 Lecture 1 Photosynthesis.pptx", 3)
        ]
        assert found.notice == MODEL_MISSING


def test_each_file_without_the_page_is_said_and_the_other_is_brought(library):
    class_id = library.create_class("Statistics").id
    save_words(library, class_id, "Lecture 2.pptx", ["Dice", "Coins"])
    save_words(library, class_id, "Lecture 2 (old).pptx", ["Dice", "Coins", "Cards"])

    found = find(library, class_id, "Explain slide 3 of lecture 2", load_model=missing)
    beyond = find(library, class_id, "Explain slides 2 to 9 of lecture 2", load_model=missing)

    assert places(found.passages[:1]) == [("Lecture 2 (old).pptx", 3)]
    assert found.notice == f"{MODEL_MISSING} Lecture 2.pptx has 2 slides, so it has no slide 3."
    assert beyond.notice == (
        f"{MODEL_MISSING} Lecture 2.pptx has 2 slides, so it has no slide 9. "
        "Lecture 2 (old).pptx has 3 slides, so it has no slide 9."
    )


def test_a_page_number_printed_on_another_page_brings_both(library):
    class_id = library.create_class("Economics").id
    book = ["Cover", "Contents", *(f"Idea {n} of the book\n{n}" for n in range(1, 9))]
    save_words(library, class_id, "Economics textbook.pdf", book)
    save_words(library, class_id, "Reader.pdf", [f"Part {n}\n{n}" for n in range(1, 9)])

    found = find(library, class_id, "page 5 of the textbook", load_model=missing)
    same = find(library, class_id, "page 5 of the reader", load_model=missing)
    save_words(library, class_id, "Drills.pdf", ["One", "Two", "Three", "Four\n2", "Five\n2"])
    twice = find(library, class_id, "page 2 of the drills", load_model=missing)
    several = find(library, class_id, "pages 4 to 5 of the textbook", load_model=missing)

    assert places(found.passages[:2]) == [
        ("Economics textbook.pdf", 5),
        ("Economics textbook.pdf", 7),
    ]
    assert [each.page_or_slide for each in found.named] == [5, 7]
    assert found.notice == (
        f"{MODEL_MISSING} Economics textbook.pdf prints the number 5 on page 7, so this answer "
        "looks at pages 5 and 7 of the file."
    )
    assert [each.page_or_slide for each in same.named] == [5]
    assert [each.page_or_slide for each in twice.named] == [2]
    assert [each.page_or_slide for each in several.named] == [4, 5]
    assert same.notice == twice.notice == several.notice == MODEL_MISSING


def test_a_number_of_thousands_of_digits_is_no_trouble():
    digits = "9" * 4500

    for question in (f"{digits}.pdf page 2", f"page {digits}.pdf", f"lecture {digits} slide 3"):
        assert named(question, [ClassFile("a", f"{digits}.pdf", 3), *CLASS], None) is not None


@contextmanager
def seconds(limit: float) -> Iterator[None]:
    def give_up(number, frame):
        raise TimeoutError(f"still reading the names after {limit} s")

    before = signal.signal(signal.SIGALRM, give_up)
    signal.setitimer(signal.ITIMER_REAL, limit)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, before)


@pytest.mark.parametrize(
    "sign", ["#", "no.", "no. ", "notes ", "_-. ", "(", "lecture ", "3.", "0", "0 "]
)
def test_no_file_name_or_question_can_freeze_the_search(sign):
    many = [ClassFile(str(n), f"Lecture {n} Topic {n}.pptx", 90) for n in range(200)]
    listed = [ClassFile("odd", f"Lecture {sign * (200 // len(sign))}.pdf", 9), *many]

    with seconds(5):
        files = named("What does lecture 3 say?", listed, None).files
        assert "Lecture 3 Topic 3.pptx" in [each.filename for each in files]
        named(f"Read {listed[0].filename.removesuffix('.pdf') * 9}.pdf page 2", listed, None)
        named(f"lecture {'0' * 300} x.pdf", listed, None)
        for start in ("lecture ", "slide ", "slide 3 of ", "lecture 3 slide 3, "):
            named((start + sign * MOST_LETTERS)[:MOST_LETTERS], listed, None)
            named((f"{start}{sign} " * MOST_LETTERS)[:MOST_LETTERS], listed, None)
