"""Search by meaning (#282): passages prepared at import or at a class's first question, keyword
and meaning rankings combined, a plain keyword fallback, and classes that cannot affect each other.

Tests named `needs_the_model` use the real pinned model (see tests/conftest.py `search_model`).
The rest use `Counting`, a small stand-in that turns words into numbers, or no model at all.
"""

from __future__ import annotations

import hashlib
import sqlite3
from collections.abc import Iterator, Sequence
from pathlib import Path

import numpy as np
import numpy.typing as npt
import onnxruntime
import pytest
from old_library import undo_version_13
from onnxruntime.capi.onnxruntime_pybind11_state import Fail
from pptx import Presentation
from reportlab.pdfgen import canvas

from gct.contracts import RetrievedChunk
from gct.eval.questions import load_questions
from gct.eval.runner import CourseFile, load_course
from gct.ingest.parse import ParsedUnit
from gct.library import Imported, Library, UnknownClassError, import_file, schema
from gct.library.ask import ask
from gct.providers.standin import StandInGeneration
from gct.search import keyword, meaning, model
from gct.search.combined import Found, find
from gct.search.passages import class_passages

SYNTHETIC = Path(__file__).resolve().parents[3] / "eval" / "synthetic"
COURSE = load_course(SYNTHETIC / "course")
QUESTIONS = [
    *load_questions(SYNTHETIC / "questions.jsonl"),
    *load_questions(SYNTHETIC / "search_questions.jsonl"),
]
MISSING = "This answer used keyword search only, because the search model is not installed."
FAILED_CHECK = "This answer used keyword search only, because the search model failed its check."


class Counting:
    """A stand-in model: each word adds to one of its numbers. Counts the texts it is given."""

    def __init__(self) -> None:
        self.texts: list[str] = []

    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
        self.texts.extend(texts)
        result = np.zeros((len(texts), model.DIMENSIONS), dtype=np.float32)
        for row, text in enumerate(texts):
            for word in text.lower().split():
                result[row, hashlib.sha256(word.encode()).digest()[0]] += 1.0
            result[row] /= max(float(np.linalg.norm(result[row])), 1e-12)
        return result


def write_pdf(path: Path, pages: list[str]) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    for text in pages:
        pdf.drawString(72, 700, text)
        pdf.showPage()
    pdf.save()
    return path


def missing() -> Counting:
    raise model.ModelMissingError("The search model is not at /nowhere.")


def failing_check() -> Counting:
    raise model.ModelCheckError("model.onnx is not the pinned file.")


@pytest.fixture
def library(tmp_path: Path) -> Iterator[Library]:
    with Library(tmp_path / "course.sqlite3") as opened:
        yield opened


def save(library: Library, class_id: str, course_file: CourseFile, salt: str = "") -> None:
    library.save_document(
        class_id,
        course_file.file,
        course_file.original() + salt.encode(),
        len(course_file.pages),
        course_file.units(),
    )


def course_class(library: Library, slug: str, *, name: str | None = None) -> str:
    class_id = library.create_class(name or slug).id
    for course_file in COURSE:
        if course_file.class_slug == slug:
            save(library, class_id, course_file)
    return class_id


def shown(chunks: list[RetrievedChunk]) -> list[tuple[str, int, str, float]]:
    return [(c.file, c.page_or_slide, c.text, c.score) for c in chunks]


def results(library: Library, class_id: str, slug: str, load_model) -> dict[str, object]:
    return {
        q.id: shown(find(library, class_id, q.question, k=10, load_model=load_model).passages)
        for q in QUESTIONS
        if q.class_slug == slug
    }


def add_to_another_class(library: Library) -> str:
    other = library.create_class("Another class").id
    for course_file in COURSE:
        save(library, other, course_file, salt="another class")
    library.save_document(
        other,
        "extra.pdf",
        b"%PDF extra",
        1,
        [ParsedUnit("League council merchants harbour fleet amberwool decline.", "extra.pdf", 1)],
    )
    return other


def test_without_the_model_adding_files_to_another_class_changes_nothing_in_this_one(library):
    history = course_class(library, "his-140")
    before = results(library, history, "his-140", missing)
    assert any(before.values())

    add_to_another_class(library)

    assert results(library, history, "his-140", missing) == before


def test_needs_the_model_adding_files_to_another_class_changes_nothing_in_this_one(
    library, search_model
):
    history = course_class(library, "his-140")
    before = results(library, history, "his-140", meaning.load_model)
    assert all(before.values())

    other = add_to_another_class(library)
    assert meaning.prepare(library, other, search_model) > 0

    assert results(library, history, "his-140", meaning.load_model) == before


def test_keyword_scores_ignore_every_other_class(library):
    history = course_class(library, "his-140")
    before = shown(keyword.search(library, history, "How often did the League council meet?"))

    add_to_another_class(library)

    assert shown(keyword.search(library, history, "How often did the League council meet?")) == (
        before
    )


@pytest.mark.parametrize(
    ("load_model", "line"), [(missing, MISSING), (failing_check, FAILED_CHECK)]
)
def test_with_the_model_missing_or_failing_its_check_search_is_keyword_search_and_says_so(
    library, load_model, line
):
    history = course_class(library, "his-140")
    question = "How often did the League council meet?"

    found = find(library, history, question, load_model=load_model)

    assert found.passages == keyword.search(library, history, question)
    assert found.passages
    assert found.notice == line


def test_the_answer_carries_the_fallback_line_and_still_comes(library):
    history = course_class(library, "his-140")

    asked = ask(
        library,
        history,
        "How often did the League council meet?",
        generator=StandInGeneration(),
        load_model=missing,
    )

    assert asked.notice == MISSING
    assert asked.retrieved and asked.result.answer_prose


def test_a_model_that_does_not_run_falls_back_with_its_own_line(library):
    class Broken(Counting):
        def embed(self, texts):
            raise model.ModelRunError("The search model did not run: onnxruntime failed")

    history = course_class(library, "his-140")

    found = find(library, history, "Who founded the League?", load_model=Broken)

    assert (
        found.notice
        == "This answer used keyword search only, because the search model did not run."
    )
    assert found.passages == keyword.search(library, history, "Who founded the League?")


def test_a_model_file_that_cannot_be_read_falls_back_like_a_damaged_one(
    library, tmp_path, monkeypatch
):
    history = course_class(library, "his-140")
    pdf = write_pdf(tmp_path / "lecture.pdf", ["Base flow is fed by groundwater."])
    read_bytes = Path.read_bytes

    def refused(path: Path) -> bytes:
        if path.name == model.MODEL.local:
            raise PermissionError(13, "Permission denied", str(path))
        return read_bytes(path)

    monkeypatch.setenv(model.MODEL_DIR_ENV, str(tmp_path / "models"))
    monkeypatch.setattr(Path, "read_bytes", refused)

    assert isinstance(import_file(library, history, pdf), Imported)
    found = find(library, history, "Who founded the League?")
    assert found.notice == FAILED_CHECK
    assert found.passages == keyword.search(library, history, "Who founded the League?")
    assert "missing or damaged" in (model.problem() or "")


def test_with_the_model_there_is_no_fallback_line(library):
    history = course_class(library, "his-140")

    assert find(library, history, "Who founded the League?", load_model=Counting).notice is None


def test_importing_a_file_prepares_its_passages(library, tmp_path):
    hydrology = library.create_class("Hydrology").id
    pdf = write_pdf(tmp_path / "lecture.pdf", ["Base flow is fed by groundwater.", "Rain."])
    embedder = Counting()

    import_file(library, hydrology, pdf, load_model=lambda: embedder)

    assert len(embedder.texts) == 2
    assert library.unprepared_passages(hydrology, model.NAME, model.DIMENSIONS) == []


def test_an_import_with_the_model_missing_still_imports_and_the_first_question_prepares(
    library, tmp_path
):
    hydrology = library.create_class("Hydrology").id
    pdf = write_pdf(tmp_path / "lecture.pdf", ["Base flow is fed by groundwater.", "Rain."])

    assert import_file(library, hydrology, pdf, load_model=missing).already_in_class is False
    assert len(library.unprepared_passages(hydrology, model.NAME, model.DIMENSIONS)) == 2

    still_missing = find(library, hydrology, "What is base flow?", load_model=missing)
    assert still_missing.notice == MISSING
    assert len(library.unprepared_passages(hydrology, model.NAME, model.DIMENSIONS)) == 2

    embedder = Counting()
    found = find(library, hydrology, "What is base flow?", load_model=lambda: embedder)
    assert found.notice is None
    assert library.unprepared_passages(hydrology, model.NAME, model.DIMENSIONS) == []
    asked = len(embedder.texts)
    find(library, hydrology, "What is base flow?", load_model=lambda: embedder)
    assert len(embedder.texts) == asked + 1, "only the question is embedded the second time"


def test_preparing_cut_short_keeps_what_was_done_and_the_next_time_does_only_the_rest(library):
    class BreaksOnTheSecondStep(Counting):
        def embed(self, texts):
            if self.texts:
                raise model.ModelRunError("The search model did not run: it was cut short")
            return super().embed(texts)

    hydrology = library.create_class("Hydrology").id
    pages = [f"Page {number} on base flow." for number in range(meaning.PASSAGES_PER_STEP * 2 + 1)]
    units = [ParsedUnit(text, "notes.pdf", number) for number, text in enumerate(pages, start=1)]
    library.save_document(hydrology, "notes.pdf", b"%PDF notes", len(pages), units)

    with pytest.raises(model.ModelRunError):
        meaning.prepare(library, hydrology, BreaksOnTheSecondStep())
    again = Counting()
    meaning.prepare(library, hydrology, again)

    assert again.texts == pages[meaning.PASSAGES_PER_STEP :]
    assert library.unprepared_passages(hydrology, model.NAME, model.DIMENSIONS) == []


def test_a_file_that_takes_the_place_of_one_deleted_during_preparing_is_still_to_be_prepared(
    library,
):
    hydrology = library.create_class("Hydrology").id

    def add(name: str, text: str) -> str:
        units = [ParsedUnit(text, name, 1)]
        return library.save_document(hydrology, name, text.encode(), 1, units).document.id

    old = add("old.pdf", "Base flow is fed by groundwater.")
    [(place, _)] = library.unprepared_passages(hydrology, model.NAME, model.DIMENSIONS)

    class SwapsTheFile(Counting):
        def embed(self, texts):
            library.delete_document(hydrology, old)
            add("new.pdf", "Loess is silt laid down by wind.")
            return super().embed(texts)

    meaning.prepare(library, hydrology, SwapsTheFile())

    assert library.unprepared_passages(hydrology, model.NAME, model.DIMENSIONS) == [
        (place, "Loess is silt laid down by wind.")
    ]


def test_the_first_question_prepares_only_its_own_class(library):
    history = course_class(library, "his-140")
    hydrology = course_class(library, "hyd-210")

    find(library, history, "Who founded the League?", load_model=Counting)

    assert library.unprepared_passages(history, model.NAME, model.DIMENSIONS) == []
    assert library.unprepared_passages(hydrology, model.NAME, model.DIMENSIONS)


def test_a_class_another_window_prepares_first_is_still_searched_by_meaning(library):
    history = library.create_class("his-140").id
    first, *rest = [each for each in COURSE if each.class_slug == "his-140"]
    save(library, history, first)
    meaning.prepare(library, history, Counting())
    for each in rest:
        save(library, history, each)

    def prepared_elsewhere_meanwhile() -> Counting:
        with Library(library.path) as another_window:
            meaning.prepare(another_window, history, Counting())
        return Counting()

    found = find(library, history, LEAGUE, load_model=prepared_elsewhere_meanwhile)

    assert found == find(library, history, LEAGUE, load_model=Counting)


def test_a_passage_found_only_by_meaning_is_returned(library):
    class Pointing(Counting):
        def embed(self, texts):
            vectors = np.zeros((len(texts), model.DIMENSIONS), dtype=np.float32)
            for row, text in enumerate(texts):
                vectors[row, 0 if "aquifer" in text or "?" in text else 1] = 1.0
            return vectors

    hydrology = library.create_class("Hydrology").id
    library.save_document(
        hydrology,
        "notes.pdf",
        b"%PDF notes",
        2,
        [
            ParsedUnit("Rivers carry rain to the sea.", "notes.pdf", 1),
            ParsedUnit("An aquifer stores water underground.", "notes.pdf", 2),
        ],
    )

    by_words = keyword.search(library, hydrology, "Where do rivers go?")
    found = find(library, hydrology, "Where do rivers go?", load_model=Pointing)

    assert [c.page_or_slide for c in by_words] == [1]
    assert [c.page_or_slide for c in found.passages] == [1, 2]


FILLER_ONLY = "What is this about?"


def test_a_question_of_only_filler_words_is_searched_by_meaning(library):
    history = course_class(library, "his-140")
    embedder = Counting()

    found = find(library, history, FILLER_ONLY, load_model=lambda: embedder)

    assert keyword.search(library, history, FILLER_ONLY) == []
    assert found.notice is None
    assert len(found.passages) == keyword.DEFAULT_K
    assert embedder.texts[-1] == FILLER_ONLY


def test_with_the_model_missing_a_question_of_only_filler_words_says_so(library):
    history = course_class(library, "his-140")

    found = find(library, history, FILLER_ONLY, load_model=missing)

    assert found == Found([], MISSING)


@pytest.mark.parametrize("question", ["", "   ", "?!"])
def test_a_question_with_no_words_finds_nothing_and_asks_no_model(library, question):
    history = course_class(library, "his-140")

    def never() -> Counting:
        raise AssertionError("the model was loaded")

    assert find(library, history, question, load_model=never) == Found([])
    with pytest.raises(UnknownClassError):
        find(library, "no-such-class", question, load_model=never)


def test_deleting_a_file_deletes_its_passages_numbers(library):
    history = course_class(library, "his-140")
    find(library, history, "Who founded the League?", load_model=Counting)

    for document in library.list_documents(history):
        library.delete_document(history, document.id)

    connection = sqlite3.connect(library.path)
    try:
        assert connection.execute("SELECT count(*) FROM passage_vectors").fetchone() == (0,)
    finally:
        connection.close()
    assert library.check() == []


def test_needs_the_model_a_library_from_before_282_is_searchable_by_meaning_after_the_upgrade(
    tmp_path, monkeypatch, search_model
):
    path = tmp_path / "before.sqlite3"
    with monkeypatch.context() as before_282:
        before_282.setattr(schema, "VERSION", 2)
        before_282.setattr(schema, "UPGRADES", {})
        before_282.setattr(
            schema,
            "STATEMENTS",
            tuple(
                s
                for s in schema.STATEMENTS
                if s
                not in (
                    schema.PASSAGE_VECTORS,
                    *schema.CONVERSATIONS,
                    schema.UNDERSTOOD_AS,
                    *schema.PICTURES,
                    *schema.REVIEW,
                    schema.WORKED_EXAMPLES,
                    schema.CONVERSATION_TITLES,
                    schema.MADE_UP_CITES_NOTHING,
                )
            ),
        )
        with Library(path) as old:
            history = course_class(old, "his-140")
    undo_version_13(path)
    connection = sqlite3.connect(path)
    try:
        connection.execute("DROP TABLE document_added")
        connection.execute("DROP TABLE message_files")
        connection.execute("DROP TABLE notes_passages")
        connection.execute("DROP TABLE earlier_passages")
        connection.commit()
        assert connection.execute("PRAGMA user_version").fetchone() == (2,)
        assert connection.execute(
            "SELECT count(*) FROM sqlite_schema WHERE name = 'passage_vectors'"
        ).fetchone() == (0,)
    finally:
        connection.close()

    question = next(q for q in QUESTIONS if q.id == "w001")
    with Library(path) as upgraded:
        assert upgraded.upgraded is not None
        assert upgraded.upgraded.from_version == 2
        by_words = keyword.search(upgraded, history, question.question)
        found = find(upgraded, history, question.question)
        assert found.notice is None
    page = ("Lecture 02 Founding.pdf", 1)
    assert page not in [(c.file, c.page_or_slide) for c in by_words]
    assert page in [(c.file, c.page_or_slide) for c in found.passages]
    with Library(path) as upgraded:
        assert upgraded.unprepared_passages(history, model.NAME, model.DIMENSIONS) == []
        assert upgraded.check() == []


DID_NOT_RUN = "This answer used keyword search only, because the search model did not run."
LEAGUE = "How often did the League council meet?"


def onnxruntime_fails(*_: object, **__: object) -> None:
    raise Fail("[ONNXRuntimeError] : 1 : FAIL : a stand-in for a real runtime failure")


def test_needs_the_model_onnxruntime_failing_while_preparing_falls_back_to_keywords(
    library, tmp_path, search_model, monkeypatch
):
    history = course_class(library, "his-140")
    monkeypatch.setattr(onnxruntime.InferenceSession, "run", onnxruntime_fails)

    found = find(library, history, LEAGUE)
    by_words = keyword.search(library, history, LEAGUE)
    asked = ask(library, history, LEAGUE, generator=StandInGeneration())
    pdf = write_pdf(tmp_path / "lecture.pdf", ["Base flow is fed by groundwater."])
    imported = import_file(library, history, pdf)

    assert found.notice == DID_NOT_RUN
    assert found.passages == by_words
    assert asked.notice == DID_NOT_RUN and asked.retrieved
    assert isinstance(imported, Imported)
    assert len(library.unprepared_passages(history, model.NAME, model.DIMENSIONS)) > 0


def test_needs_the_model_onnxruntime_failing_on_the_question_falls_back_to_keywords(
    library, search_model, monkeypatch
):
    history = course_class(library, "his-140")
    meaning.prepare(library, history, search_model)
    monkeypatch.setattr(onnxruntime.InferenceSession, "run", onnxruntime_fails)

    found = find(library, history, LEAGUE)

    assert found.notice == DID_NOT_RUN
    assert found.passages == keyword.search(library, history, LEAGUE)


def test_needs_the_model_a_page_whose_pdf_joins_letters_is_found_by_meaning(library, search_model):
    joined = "Su\ufb03cient in\ufb01ltration re\ufb01lls the con\ufb01ned aquifer."
    others = ["Rocks are sorted by size.", "Snow is measured with a pole.", "Maps show height."]
    hydrology = library.create_class("Hydrology").id
    units = [ParsedUnit(text, "l.pdf", n) for n, text in enumerate([*others, joined], start=1)]
    library.save_document(hydrology, "l.pdf", b"%PDF joined letters", len(units), units)
    question = "How does water soak into soil?"

    found = find(library, hydrology, question)

    assert keyword.search(library, hydrology, question) == []
    assert found.passages[0].text == joined


def raised_and_lowered_deck(path: Path) -> Path:
    deck = Presentation()
    for runs in (
        [("The dam was finished in 1923 after 10 years", 0)],
        [("The course lists 3 exams and 12 labs in room 1024", 0)],
        [("One gram of sand holds 10", 0), ("2", 30000), (" grains", 0)],
        [("Ozone is O", 0), ("3", -25000), (" and methane is CH", 0), ("4", -25000)],
        [("One mole holds 6.02 × 10", 0), ("23", 30000), (" particles", 0)],
        [("Rivers carry CO", 0), ("2", -25000), (" to the sea", 0)],
        [("A molecule of H", 0), ("2", -25000), ("O is bent", 0)],
    ):
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        paragraph = slide.shapes.add_textbox(0, 0, 100, 100).text_frame.paragraphs[0]
        for text, baseline in runs:
            run = paragraph.add_run()
            run.text = text
            run._r.get_or_add_rPr().set("baseline", str(baseline))
    deck.save(str(path))
    return path


TYPED_PLAINLY = pytest.mark.parametrize(
    ("question", "slide"),
    [("10^23", 5), ("10²³", 5), ("1023", 5), ("CO2", 6), ("CO₂", 6), ("H2O", 7), ("H₂O", 7)],
)


@TYPED_PLAINLY
def test_a_raised_or_lowered_number_typed_plainly_is_found_by_its_words(
    library, tmp_path, question, slide
):
    chemistry = library.create_class("Chemistry").id
    import_file(
        library, chemistry, raised_and_lowered_deck(tmp_path / "d.pptx"), load_model=missing
    )

    found = find(library, chemistry, question, load_model=missing)

    assert [each.page_or_slide for each in found.passages] == [slide]


@TYPED_PLAINLY
def test_needs_the_model_a_raised_or_lowered_number_typed_plainly_is_found_by_meaning(
    library, tmp_path, search_model, question, slide
):
    chemistry = library.create_class("Chemistry").id
    import_file(library, chemistry, raised_and_lowered_deck(tmp_path / "d.pptx"))
    passages = class_passages(library, chemistry, model=model.NAME, dimensions=model.DIMENSIONS)

    ranked = meaning.rank(passages, question, search_model)
    found = find(library, chemistry, question)

    assert slide in [passages[index].page_or_slide for index, _ in ranked[:3]]
    assert found.passages[0].page_or_slide == slide


def test_a_stored_vector_of_the_wrong_length_is_made_again_not_a_crash(library):
    history = course_class(library, "his-140")
    find(library, history, LEAGUE, load_model=Counting)
    connection = sqlite3.connect(library.path)
    try:
        connection.execute("UPDATE passage_vectors SET vector = zeroblob(8) WHERE passage_id = 1")
        connection.commit()
    finally:
        connection.close()
    embedder = Counting()

    found = find(library, history, LEAGUE, load_model=lambda: embedder)

    assert found.notice is None and found.passages
    assert len(embedder.texts) == 2, "the damaged passage and the question"
    assert library.unprepared_passages(history, model.NAME, model.DIMENSIONS) == []


NOT_PREPARED = (
    "This answer used keyword search only, because this class's files could not be prepared for it."
)


def test_a_class_another_window_is_writing_to_is_searched_by_keyword_and_says_so(tmp_path):
    with Library(tmp_path / "course.sqlite3", timeout=0.1) as library:
        history = course_class(library, "his-140")
        writer = sqlite3.connect(library.path, isolation_level=None)
        try:
            writer.execute("BEGIN IMMEDIATE")
            found = find(library, history, LEAGUE, load_model=Counting)
        finally:
            writer.close()

        assert found.notice == NOT_PREPARED
        assert found.passages
        assert found.passages == keyword.search(library, history, LEAGUE)
        assert library.unprepared_passages(history, model.NAME, model.DIMENSIONS)
