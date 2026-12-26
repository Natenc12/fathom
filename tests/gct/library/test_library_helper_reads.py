"""Looking things up while the helper is busy with an import, an answer or a review question.

The window asks for a chat, a source, the files or the map with short reads, and one slow request
can hold the helper for minutes. Reads get a thread of their own, so they are answered at once.
Everything that changes the library, draws a picture or asks Claude stays on one thread, in the
order it was sent, and so does the review overview, which counts what a review has just written.
A read keeps its place in that order when it cannot be answered at once, and a read and a change
are always answered in the order they were sent. When the app quits, the changes that still wait
are saved on the reads' thread instead, because the slow work may be ended before their turn comes.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import queue
import sqlite3
import sys
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pytest
from reportlab.pdfgen import canvas

from gct.grounder.answer import GrounderState
from gct.ingest import pictures as drawing
from gct.ingest.parse import ParsedUnit
from gct.library import Library, LibraryError, cli, helper, importer, pictures, store
from gct.library.helper import READS, Helper, _Reply, _Request
from gct.library.store import Exchange, SavedCitation
from gct.providers.base import Generation, Message, TransientGenerationError
from gct.providers.standin import StandInGeneration
from gct.search import meaning
from gct.search.meaning import PASSAGES_PER_STEP
from gct.search.model import DIMENSIONS, MODEL_DIR_ENV, NAME, ModelMissingError

WAIT = 60
TODAY = datetime.now().astimezone().date()
PAGES = [
    "Base flow is fed by groundwater.",
    "Clay slows the recharge of the water table, because water moves slowly through its pores.",
]
HYDROLOGY = {"class": "Hydrology"}
NOTES = {**HYDROLOGY, "file": "notes.pdf"}
READS_GO_AHEAD_OF = (
    "import",
    "ask",
    "guide",
    "check-answer",
    "pictures",
    "pack",
    "review-start",
    "review-more",
    "review-check",
    "review-add",
    "review",
)
CHANGES = {
    "add-class",
    "check",
    "rename-class",
    "rename-file",
    "rename-conversation",
    "move-conversation",
    "delete-class",
    "delete-file",
    "delete-conversation",
}
NEVER_WAIT = {"library-file", "status", "stop-import", "stop-ask"}

Reply = dict[str, object]


def write_pdf(path: Path, pages: Sequence[str] = PAGES) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    for text in pages:
        pdf.drawString(72, 700, text)
        pdf.showPage()
    pdf.save()
    return path


def no_search_model():
    raise ModelMissingError("the search model is not needed here")


@dataclass(frozen=True)
class Course:
    path: Path
    passage: str
    file_id: str

    def reads(self) -> dict[str, dict[str, object]]:
        cited = {**NOTES, "passage": self.passage, "page": 1}
        return {
            "list": {},
            "conversations": HYDROLOGY,
            "questions": {},
            "show": {**HYDROLOGY, "number": 1},
            "source": {**HYDROLOGY, "passage": self.passage},
            "map": HYDROLOGY,
            "thumbnails": {**NOTES, "pages": [1, 2]},
            "page-picture": cited,
            "preview": cited,
            "page": {**HYDROLOGY, "file": self.file_id, "number": 2},
        }

    def forget_pictures(self) -> None:
        with sqlite3.connect(self.path) as connection:
            connection.execute("DELETE FROM page_pictures")
            connection.execute("DELETE FROM document_pictures")


@pytest.fixture
def course(tmp_path: Path) -> Course:
    path = tmp_path / "lib.sqlite3"
    with Library(path) as library:
        hydrology = library.create_class("Hydrology")
        notes = write_pdf(tmp_path / "notes.pdf")
        saved = importer.import_file(library, hydrology.id, notes, load_model=no_search_model)
        assert isinstance(saved, importer.Imported)
        passage = library.page_passages(hydrology.id)[saved.document.id][1]
        library.save_exchange(
            hydrology.id,
            Exchange(
                asked_at=datetime(2026, 12, 17, tzinfo=UTC),
                question="What feeds base flow?",
                state=GrounderState.GROUNDED,
                answer="Groundwater. [S1]",
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=(SavedCitation("S1", "notes.pdf", 1, passage),),
                answered_by="a test model",
            ),
            conversation=None,
        )
    return Course(path, passage, saved.document.id)


class Held:
    """Something the helper is in the middle of, for as long as a test needs."""

    def __init__(self) -> None:
        self.started = threading.Event()
        self.release = threading.Event()
        self.thread: int | None = None

    def wait(self) -> None:
        self.thread = threading.get_ident()
        self.started.set()
        assert self.release.wait(WAIT)


class HeldModel(Held):
    model_id = "held"

    def generate(self, messages: Sequence[Message]) -> str:
        self.wait()
        return StandInGeneration().generate(messages)


class Served:
    def __init__(self, path: Path, generator: Callable[[], Generation]) -> None:
        self.replies: queue.Queue[Reply] = queue.Queue()
        self.lines: queue.Queue[bytes | None] = queue.Queue()
        self.helper = Helper(cli._place(str(path)), generator, self._sent, opener=lambda *_: None)
        self.thread = threading.Thread(
            target=self.helper.serve, args=(iter(self.lines.get, None),), daemon=True
        )
        self.thread.start()

    def _sent(self, text: str) -> None:
        message = json.loads(text)
        if message["type"] == "reply":
            self.replies.put(message)

    def send(self, op: str, **fields: object) -> None:
        self.lines.put(json.dumps({"id": op, "op": op, **fields}).encode())

    def next(self) -> Reply:
        return self.replies.get(timeout=WAIT)

    def rest(self) -> list[Reply]:
        self.lines.put(None)
        self.thread.join(WAIT)
        assert not self.thread.is_alive()
        return [self.replies.get_nowait() for _ in range(self.replies.qsize())]


@pytest.fixture
def serve(course: Course) -> Iterator[Callable[..., Served]]:
    """A helper on the course that has answered its first request, as the window's has by the time
    anyone clicks: that one opens the library, and upgrades an older one."""

    def begin(generator: Callable[[], Generation] = StandInGeneration) -> Served:
        served = Served(course.path, generator)
        served.send("list")
        assert served.next()["ok"] is True
        return served

    usual = sys.getswitchinterval()
    yield begin
    sys.setswitchinterval(usual)


def hold(monkeypatch: pytest.MonkeyPatch, op: str) -> Held:
    """Stand in for one operation with work that ends only when the test says so."""
    held = Held()
    real = Helper._operations

    def slowly(request: _Request, notices: io.StringIO) -> _Reply:
        held.wait()
        return _Reply()

    monkeypatch.setattr(Helper, "_operations", lambda self: {**real(self), op: slowly})
    return held


def picture(reply: Reply) -> object:
    result = reply["result"]
    assert isinstance(result, dict)
    return result["picture"]


def test_every_operation_that_is_not_a_read_or_slow_work_is_a_change_reads_wait_for(
    serve: Callable[..., Served],
):
    """A change listed as slow work would let the list sent after it still show what it removed."""
    grouped = {*READS, *READS_GO_AHEAD_OF}
    assert set(helper.READS_GO_AHEAD_OF) == set(READS_GO_AHEAD_OF)
    assert set(serve().helper._operations()) - grouped == CHANGES | NEVER_WAIT


@pytest.mark.parametrize("running", READS_GO_AHEAD_OF)
def test_every_read_is_answered_while_slow_work_is_still_running(
    running: str,
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    served = serve()
    held = hold(monkeypatch, running)
    served.send(running)
    assert held.started.wait(WAIT)

    for op, fields in course.reads().items():
        served.send(op, **fields)
    early = [served.next() for _ in READS]
    held.release.set()

    assert [(each["id"], each["ok"]) for each in early] == [(op, True) for op in READS]
    assert [each["id"] for each in served.rest()] == [running]


def test_a_source_opens_while_a_file_is_imported_and_stop_still_stops_the_import(
    course: Course,
    serve: Callable[..., Served],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    served = serve()
    held = Held()
    real = pictures.draw_step

    def draw_step(library: Library, document_id: str, filename: str) -> bool:
        held.wait()
        return real(library, document_id, filename)

    monkeypatch.setattr(pictures, "draw_step", draw_step)
    served.send("add-class", name="Geology")
    served.next()
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("import", **{"class": "Geology", "files": [str(rocks)]})
    assert held.started.wait(WAIT)

    served.send("source", **HYDROLOGY, passage=course.passage)
    source = served.next()
    served.send("stop-import", target="import")
    stopping = served.next()
    held.release.set()
    imported = served.next()
    served.send("list")
    listed = served.next()

    assert (source["id"], source["ok"]) == ("source", True)
    assert picture(source) is not None
    assert stopping["result"] == {"target": "import", "stopping": True}
    assert imported["id"] == "import"
    result = listed["result"]
    assert isinstance(result, dict)
    assert {each["name"]: len(each["files"]) for each in result["classes"]} == {
        "Geology": 0,
        "Hydrology": 1,
    }
    assert served.rest() == []


def test_a_page_brings_its_picture_and_one_not_drawn_yet_is_read_without_waiting_for_it(
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    here = course.reads()["page"]
    served = serve()
    served.send("page", **here)
    drawn = picture(served.next())
    assert isinstance(drawn, dict)
    with Library(course.path) as library:
        saved = library.page_picture(course.file_id, 2)
    assert saved is not None
    assert base64.b64decode(drawn["data"]) == saved.image
    assert (drawn["width"], drawn["height"]) == (saved.width, saved.height)

    course.forget_pictures()
    held = hold(monkeypatch, "import")
    served.send("import")
    assert held.started.wait(WAIT)
    served.send("page", **here)
    plain = served.next()
    held.release.set()

    assert (plain["id"], plain["ok"]) == ("page", True)
    result = plain["result"]
    assert isinstance(result, dict)
    assert result["text"]
    assert "picture" not in result


class EndableModel(HeldModel):
    """A model whose running reply ends as soon as it is stopped, as Claude's does."""

    def __init__(self, failure: Exception) -> None:
        super().__init__()
        self.failure = failure
        self.asked = 0
        self.ended = False

    def stop(self) -> None:
        self.ended = True
        self.release.set()

    def generate(self, messages: Sequence[Message]) -> str:
        self.asked += 1
        self.wait()
        raise self.failure

    def was_stopped(self) -> bool:
        """Whether a stop reached it soon; it is let go either way, so a test fails, not hangs."""
        self.release.wait(5)
        self.release.set()
        return self.ended


ASKING = [
    ("ask", {"question": "What feeds base flow?"}),
    ("ask", {"question": "What feeds base flow?", "mode": "example"}),
    ("ask", {"question": "What feeds base flow?", "mode": "practice"}),
    ("ask", {"question": "Why?", "conversation": 1}),
    ("guide", {"question": "What feeds base flow?", "move": "next", "turns": []}),
]
ASKING_NAMES = ["answer", "example", "practice", "follow-up", "guide"]


def questions_saved(course: Course) -> list[int]:
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        return [each.questions for each in library.list_conversations(hydrology.id)]


@pytest.mark.parametrize(
    "failure", [RuntimeError("ended"), TransientGenerationError("busy")], ids=["ended", "retryable"]
)
@pytest.mark.parametrize(("op", "fields"), ASKING, ids=ASKING_NAMES)
def test_stopping_a_question_ends_the_running_reply_asks_for_no_other_and_saves_nothing(
    op: str,
    fields: dict[str, object],
    failure: Exception,
    course: Course,
    serve: Callable[..., Served],
):
    model = EndableModel(failure)
    served = serve(lambda: model)
    served.send(op, **HYDROLOGY, **fields)
    assert model.started.wait(WAIT)

    served.send("stop-ask", target=op)
    assert model.was_stopped()
    replies = {str(each["id"]): each for each in [served.next(), served.next()]}

    assert model.asked == 1
    assert replies["stop-ask"]["result"] == {"target": op, "stopping": True}
    assert (replies[op]["ok"], replies[op]["error_kind"]) == (False, "stopped")
    assert questions_saved(course) == [1]


@pytest.fixture
def due(course: Course) -> int:
    """A question of Hydrology that is due, in the course's library."""
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        [passage] = library.passages_to_ask_about(hydrology.id, 1)
        question, _ = library.add_review_question(
            hydrology.id,
            passage.id,
            question="What feeds base flow?",
            reference="groundwater",
            written_by="held",
            source="pages",
            today=TODAY,
        )
    return question.id


def due_now(course: Course) -> list[int]:
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        return [each.id for each in library.due_review_questions(hydrology.id, TODAY, 6)]


@pytest.mark.parametrize(
    "failure", [RuntimeError("ended"), TransientGenerationError("busy")], ids=["ended", "retryable"]
)
def test_stopping_an_answer_check_saves_no_grade_and_lets_the_next_request_run(
    failure: Exception, course: Course, due: int, serve: Callable[..., Served]
):
    model = EndableModel(failure)
    generators: list[Generation] = [model, StandInGeneration()]
    served = serve(lambda: generators.pop(0))
    served.send("review-check", **HYDROLOGY, question=due, answer="groundwater")
    assert model.started.wait(WAIT)
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")

    served.send("stop-ask", target="review-check")
    assert model.was_stopped()
    replies = {str(each["id"]): each for each in served.rest()}

    assert model.asked == 1
    assert replies["stop-ask"]["result"] == {"target": "review-check", "stopping": True}
    assert replies["review-check"]["error_kind"] == "stopped"
    assert replies["ask"]["ok"] is True
    assert due_now(course) == [due]


@pytest.mark.parametrize("op", ["review-start", "review-more"])
def test_stopping_a_review_question_being_written_saves_none(
    op: str, course: Course, serve: Callable[..., Served]
):
    model = EndableModel(TransientGenerationError("busy"))
    models: list[Generation] = [model, StandInGeneration()]
    served = serve(lambda: models.pop(0) if len(models) > 1 else models[0])
    served.send(op, **HYDROLOGY)
    assert model.started.wait(WAIT)

    served.send("stop-ask", target=op)
    replies = {str(each["id"]): each for each in (served.next(), served.next())}

    assert model.asked == 1
    assert replies[op]["error_kind"] == "stopped"
    assert due_now(course) == []
    served.send("review-start", **HYDROLOGY)
    assert [each["ok"] for each in served.rest()] == [True]
    assert len(due_now(course)) == 1, "the page it was stopped on is asked about again"


def test_a_grade_that_was_finished_when_stop_came_is_saved_and_sent(
    course: Course, due: int, serve: Callable[..., Served]
):
    model = HeldModel()
    served = serve(lambda: model)
    served.send("review-check", **HYDROLOGY, question=due, answer="groundwater")
    assert model.started.wait(WAIT)

    served.send("stop-ask", target="review-check")
    acknowledged = served.next()
    model.release.set()
    [graded] = served.rest()

    assert acknowledged["result"] == {"target": "review-check", "stopping": True}
    assert graded["ok"] is True
    assert due_now(course) == []


@pytest.fixture(params=["check-answer", "review-add", "review-start"])
def small_work(request: pytest.FixtureRequest, course: Course) -> tuple[str, dict[str, object]]:
    """A check of a worked example's answer, or a question for Review, each one call to Claude."""
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        library.save_exchange(
            hydrology.id,
            Exchange(
                asked_at=datetime(2026, 12, 17, tzinfo=UTC),
                question="How much is lost?",
                state=GrounderState.GROUNDED,
                answer="",
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=(),
                answered_by="a test model",
                example=json.dumps(
                    {"problem": {"text": "What is lost?"}, "answer": {"text": "2 million"}}
                ),
            ),
            conversation=1,
        )
    fields: dict[str, dict[str, object]] = {
        "check-answer": {"conversation": 1, "reply": 2, "answer": "3 million"},
        "review-add": {"passage": course.passage},
        "review-start": {},
    }
    return request.param, {**HYDROLOGY, **fields[request.param]}


@pytest.mark.parametrize(
    "failure", [RuntimeError("ended"), TransientGenerationError("busy")], ids=["ended", "retryable"]
)
def test_stopping_a_check_or_a_question_for_review_saves_nothing_and_lets_the_next_request_run(
    failure: Exception,
    course: Course,
    small_work: tuple[str, dict[str, object]],
    serve: Callable[..., Served],
):
    op, fields = small_work
    model = EndableModel(failure)
    generators: list[Generation] = [model, StandInGeneration()]
    served = serve(lambda: generators.pop(0))
    served.send(op, **fields)
    assert model.started.wait(WAIT)
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")

    served.send("stop-ask", target=op)
    assert model.was_stopped()
    replies = {str(each["id"]): each for each in served.rest()}

    assert model.asked == 1
    assert replies["stop-ask"]["result"] == {"target": op, "stopping": True}
    assert (replies[op]["ok"], replies[op]["error_kind"]) == (False, "stopped")
    assert replies["ask"]["ok"] is True
    assert due_now(course) == []


def test_a_check_or_a_question_for_review_that_was_finished_when_stop_came_is_kept(
    course: Course, small_work: tuple[str, dict[str, object]], serve: Callable[..., Served]
):
    op, fields = small_work
    model = HeldModel()
    served = serve(lambda: model)
    served.send(op, **fields)
    assert model.started.wait(WAIT)

    served.send("stop-ask", target=op)
    acknowledged = served.next()
    model.release.set()
    [finished] = served.rest()

    assert acknowledged["result"] == {"target": op, "stopping": True}
    assert finished["ok"] is True, finished
    assert len(due_now(course)) == (0 if op == "check-answer" else 1)


@pytest.mark.parametrize(("op", "fields"), ASKING, ids=ASKING_NAMES)
def test_a_reply_that_was_finished_when_stop_came_is_shown_and_saved(
    op: str, fields: dict[str, object], course: Course, serve: Callable[..., Served]
):
    model = HeldModel()
    served = serve(lambda: model)
    finishing = {**fields, "conversation": None} if "conversation" in fields else fields
    served.send(op, **HYDROLOGY, **finishing)
    assert model.started.wait(WAIT)

    served.send("stop-ask", target=op)
    assert served.next()["id"] == "stop-ask"
    model.release.set()
    [finished] = served.rest()

    assert (finished["id"], finished["ok"]) == (op, True)
    assert questions_saved(course) == ([1] if op == "guide" else [1, 1])


@pytest.mark.parametrize(("op", "fields"), ASKING, ids=ASKING_NAMES)
def test_a_question_waiting_behind_an_import_is_stopped_at_once_and_never_begins(
    op: str,
    fields: dict[str, object],
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    model = HeldModel()
    served = serve(lambda: model)
    held = hold(monkeypatch, "import")
    served.send("import")
    assert held.started.wait(WAIT)
    served.send(op, **HYDROLOGY, **fields)

    served.send("stop-ask", target=op)
    served.send("stop-ask", target=op)
    stopped, *acknowledged = [served.next() for _ in range(3)]
    held.release.set()

    assert (stopped["id"], stopped["ok"], stopped["error_kind"]) == (op, False, "stopped")
    assert [each["id"] for each in acknowledged] == ["stop-ask", "stop-ask"]
    assert [each["id"] for each in served.rest()] == ["import"]
    assert not model.started.is_set()
    assert questions_saved(course) == [1]


def test_a_review_waiting_behind_an_answer_is_stopped_at_once_and_never_begins(
    course: Course, serve: Callable[..., Served]
):
    model = HeldModel()
    generators: list[Generation] = [model]
    served = serve(lambda: generators.pop(0))
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    assert model.started.wait(WAIT)
    served.send("review-start", **HYDROLOGY)

    served.send("stop-ask", target="review-start")
    stopped, acknowledged = served.next(), served.next()
    model.release.set()

    assert (stopped["id"], stopped["error_kind"]) == ("review-start", "stopped")
    assert acknowledged["result"] == {"target": "review-start", "stopping": True}
    assert [(each["id"], each["ok"]) for each in served.rest()] == [("ask", True)]
    assert due_now(course) == []


def test_a_stop_for_a_question_already_answered_says_there_is_nothing_to_stop(
    serve: Callable[..., Served],
):
    served = serve()
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    assert served.next()["ok"] is True

    served.send("stop-ask", target="ask")
    assert served.next()["result"] == {"target": "ask", "stopping": False}


def test_a_question_sent_right_after_a_stop_is_answered_and_a_late_stop_leaves_it_alone(
    course: Course, serve: Callable[..., Served]
):
    model = EndableModel(RuntimeError("ended"))
    generators: list[Generation] = [model, StandInGeneration()]
    served = serve(lambda: generators.pop(0))
    served.send("ask", **HYDROLOGY, id=1, question="What feeds base flow?")
    assert model.started.wait(WAIT)

    served.send("stop-ask", id=2, target=1)
    served.send("ask", **HYDROLOGY, id=3, question="What feeds base flow?")
    served.send("stop-ask", id=4, target=1)
    replies = {each["id"]: each for each in served.rest()}

    assert replies[1]["error_kind"] == "stopped"
    assert replies[3]["ok"] is True
    assert replies[4]["ok"] is True
    assert questions_saved(course) == [1, 1]


def test_stopping_a_question_that_is_not_there_changes_nothing(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = hold(monkeypatch, "import")
    served.send("import")
    assert held.started.wait(WAIT)

    for target in ("nothing", "import"):
        served.send("stop-ask", target=target)
        assert served.next()["result"] == {"target": target, "stopping": False}
    served.send("stop-ask")
    assert served.next()["ok"] is False
    held.release.set()
    assert [(each["id"], each["ok"]) for each in served.rest()] == [("import", True)]


def test_a_question_stopped_as_it_begins_never_reaches_the_model(serve: Callable[..., Served]):
    choosing, model = Held(), EndableModel(RuntimeError("asked"))

    def generator() -> Generation:
        choosing.wait()
        return model

    served = serve(generator)
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    assert choosing.started.wait(WAIT)
    served.send("stop-ask", target="ask")
    assert served.next()["id"] == "stop-ask"
    choosing.release.set()
    [stopped] = served.rest()

    assert (stopped["id"], stopped["error_kind"]) == ("ask", "stopped")
    assert model.asked == 0


class SlowReader:
    """A search model that is in the middle of its second step until the test lets it go on."""

    def __init__(self) -> None:
        self.second_step = Held()
        self.steps: list[list[str]] = []

    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
        self.steps.append(list(texts))
        if len(self.steps) == 2:
            self.second_step.wait()
        return np.full((len(texts), DIMENSIONS), DIMENSIONS**-0.5, dtype=np.float32)


@pytest.fixture
def unready(course: Course, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SlowReader:
    """Hydrology with four steps of pages not made ready to search, as a kill in an import leaves
    them, and the model that makes them ready."""
    pages = [f"Base flow at gauge {number}." for number in range(4 * PASSAGES_PER_STEP - 2)]
    units = [ParsedUnit(text, "gauges.pdf", at) for at, text in enumerate(pages, start=1)]
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        library.save_document(hydrology.id, "gauges.pdf", b"%PDF gauges", len(pages), units)
    assert len(left_to_make_ready(course)) == 4 * PASSAGES_PER_STEP
    reader = SlowReader()
    monkeypatch.setenv(MODEL_DIR_ENV, str(tmp_path / "models"))
    monkeypatch.setattr(meaning, "_load", lambda _: reader)
    return reader


def left_to_make_ready(course: Course) -> list[str]:
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        left = library.unprepared_passages(hydrology.id, NAME, DIMENSIONS)
    return [text for _, text in left]


SEARCHES = [each for each in ASKING if "conversation" not in each[1]]


@pytest.mark.parametrize(("op", "fields"), SEARCHES, ids=["answer", "example", "practice", "guide"])
def test_a_question_stopped_while_its_files_are_made_ready_ends_there_and_the_next_goes_on(
    op: str,
    fields: dict[str, object],
    course: Course,
    unready: SlowReader,
    serve: Callable[..., Served],
):
    """After Fathom was killed in an import, this work can take minutes for a long file."""
    passages = left_to_make_ready(course)
    served = serve()
    served.send(op, **HYDROLOGY, **fields)
    assert unready.second_step.started.wait(WAIT)

    served.send("stop-ask", target=op)
    assert served.next()["result"] == {"target": op, "stopping": True}
    unready.second_step.release.set()
    stopped = served.next()

    assert (stopped["id"], stopped["ok"], stopped["error_kind"]) == (op, False, "stopped")
    assert unready.steps == [
        passages[:PASSAGES_PER_STEP],
        passages[PASSAGES_PER_STEP : 2 * PASSAGES_PER_STEP],
    ]
    assert left_to_make_ready(course) == passages[2 * PASSAGES_PER_STEP :]
    assert questions_saved(course) == [1]

    served.send(op, **HYDROLOGY, **fields)
    [answered] = served.rest()
    assert answered["ok"] is True, answered
    assert [text for step in unready.steps[:4] for text in step] == passages
    assert left_to_make_ready(course) == []


def test_quitting_ends_the_making_ready_of_files_and_sends_no_reply_to_the_question(
    course: Course, unready: SlowReader, serve: Callable[..., Served]
):
    """The window keeps a question that had no reply, and brings it back at the next start."""
    served = serve()
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    assert unready.second_step.started.wait(WAIT)

    served.send("add-class", name="Geology")
    served.send("quit")
    assert served.next()["id"] == "add-class"
    unready.second_step.release.set()

    assert served.rest() == []
    assert len(unready.steps) == 2
    with Library(course.path) as library:
        hydrology = next(each for each in library.list_classes() if each.name == "Hydrology")
        left = library.unprepared_passages(hydrology.id, NAME, DIMENSIONS)
    assert len(left) == 2 * PASSAGES_PER_STEP


def pictures_until_none_remain(served: Served) -> int:
    """What the window does after it starts; the number of requests it took."""
    for asked in range(1, 100):
        served.send("pictures")
        reply = served.next()
        assert (reply["id"], reply["ok"]) == ("pictures", True)
        if reply["result"] == {"remaining": 0}:
            return asked
    raise AssertionError("the quiet work never ended")


@pytest.mark.parametrize("already", [0, 11], ids=["none ready", "some ready"])
def test_files_a_kill_left_unready_are_made_ready_after_the_start_and_no_question_waits(
    already: int, course: Course, unready: SlowReader, serve: Callable[..., Served]
):
    passages = left_to_make_ready(course)
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        done = library.unprepared_passages(hydrology.id, NAME, DIMENSIONS)[:already]
        library.save_vectors(NAME, [(at, text, b"\0" * 4 * DIMENSIONS) for at, text in done])
        words = library.page_passages(hydrology.id)
    unready.second_step.release.set()
    served = serve()

    assert pictures_until_none_remain(served) <= 6
    assert [text for step in unready.steps for text in step] == passages[already:]
    assert left_to_make_ready(course) == []

    unready.steps.clear()
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    [answered] = served.rest()
    assert answered["ok"] is True
    assert unready.steps == [["What feeds base flow?"]]
    with Library(course.path) as library:
        assert library.page_passages(hydrology.id) == words


def test_the_first_look_at_the_library_does_not_wait_for_files_being_made_ready(
    unready: SlowReader, serve: Callable[..., Served]
):
    """The window asks for its classes right after the first of these, and waits for both."""
    served = serve()
    served.send("pictures")

    assert served.next()["result"] == {"remaining": 1}
    assert unready.steps == []


def test_making_files_ready_after_the_start_gives_way_to_a_question(
    course: Course, unready: SlowReader, serve: Callable[..., Served]
):
    served = serve()
    served.send("add-class", name="Geology")
    assert served.next()["ok"] is True
    served.send("pictures")
    assert served.next()["result"] == {"remaining": 1}
    served.send("pictures")
    assert unready.second_step.started.wait(WAIT)

    served.send("ask", **{"class": "Geology", "question": "What is basalt?"})
    while not served.helper._someone_waits():
        time.sleep(0.01)
    unready.second_step.release.set()

    quiet, answered = served.next(), served.next()
    assert (quiet["id"], quiet["result"]) == ("pictures", {"remaining": 1})
    assert answered["id"] == "ask"
    assert len(unready.steps) == 2
    pictures_until_none_remain(served)
    assert served.rest() == []


def test_quitting_stops_making_files_ready_after_the_start(
    course: Course, unready: SlowReader, serve: Callable[..., Served]
):
    served = serve()
    before = len(left_to_make_ready(course))
    served.send("pictures")
    assert served.next()["result"] == {"remaining": 1}
    served.send("pictures")
    assert unready.second_step.started.wait(WAIT)

    served.send("quit")
    while not served.helper._ending:
        time.sleep(0.01)
    unready.second_step.release.set()

    assert [each["id"] for each in served.rest()] == ["pictures"]
    assert len(unready.steps) == 2
    assert len(left_to_make_ready(course)) == before - sum(map(len, unready.steps))


def test_words_an_earlier_reading_left_behind_are_not_made_ready(
    course: Course, unready: SlowReader, serve: Callable[..., Served]
):
    unready.second_step.release.set()
    with sqlite3.connect(course.path) as connection:
        connection.execute(
            "INSERT INTO earlier_passages SELECT id FROM passages WHERE text LIKE '%gauge 3.'"
        )
    pictures_until_none_remain(serve())

    read = [text for step in unready.steps for text in step]
    assert "Base flow at gauge 4." in read
    assert "Base flow at gauge 3." not in read


def test_a_read_sent_after_a_change_waits_for_it_even_while_claude_is_answering(
    serve: Callable[..., Served],
):
    """Making a class sends the class and a fresh list together, and the list must hold it."""
    model = HeldModel()
    served = serve(lambda: model)
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    assert model.started.wait(WAIT)

    served.send("add-class", name="Geology")
    served.send("list")
    served.send("status")
    assert served.next()["id"] == "status"
    model.release.set()
    asked, made, listed = served.rest()

    assert [asked["id"], made["id"], listed["id"]] == ["ask", "add-class", "list"]
    assert asked["ok"] is True
    result = listed["result"]
    assert isinstance(result, dict)
    assert [each["name"] for each in result["classes"]] == ["Geology", "Hydrology"]


def test_the_review_overview_counts_a_question_that_was_still_being_written_when_it_was_sent(
    serve: Callable[..., Served],
):
    """Closing a review asks for the counts once, and its next question may still be on the way."""
    model = HeldModel()
    served = serve(lambda: model)
    served.send("review-more", **HYDROLOGY)
    assert model.started.wait(WAIT)

    served.send("review")
    served.send("list")
    first = served.next()
    model.release.set()
    [written, overview] = served.rest()

    assert first["id"] == "list"
    assert [written["id"], overview["id"]] == ["review-more", "review"]
    result = overview["result"]
    assert isinstance(result, dict)
    assert [each["due"] for each in result["classes"]] == [1]


def test_a_change_sent_after_a_read_waits_for_it(
    serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    """Otherwise a read from before a rename could reach the window after it, with the old name."""
    served = serve()
    reading = hold(monkeypatch, "source")
    served.send("source")
    assert reading.started.wait(WAIT)

    served.send("rename-class", **HYDROLOGY, name="Water")
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    reading.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [
        ("source", True),
        ("rename-class", True),
    ]


@pytest.mark.parametrize(
    ("after", "fields"),
    [("rename-class", {"name": "Water"}), ("ask", {"question": "What feeds base flow?"})],
)
def test_a_read_that_cannot_be_answered_at_once_keeps_its_place_before_what_was_sent_after_it(
    after: str,
    fields: dict[str, object],
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    """Behind the rename, the source would be refused because its class has a new name."""
    served = serve()
    course.forget_pictures()
    both_sent = threading.Event()
    real = pictures.ensure_page

    def ensure_page(*given):
        assert both_sent.wait(WAIT)
        return real(*given)

    monkeypatch.setattr(pictures, "ensure_page", ensure_page)
    served.send("source", **course.reads()["source"])
    served.send(after, **HYDROLOGY, **fields)
    served.send("stop-import", target="nothing")
    assert served.next()["id"] == "stop-import"
    both_sent.set()
    source, later = served.rest()

    assert (source["id"], source["ok"]) == ("source", True)
    assert picture(source) is not None
    assert (later["id"], later["ok"]) == (after, True)


@pytest.mark.usefixtures("draws_here")
def test_a_page_with_no_picture_yet_waits_and_is_drawn_on_the_thread_that_draws_the_others(
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    """PDFium crashes when two threads draw at once, so only one thread ever draws."""
    served = serve()
    course.forget_pictures()
    drew: list[int] = []
    real = drawing.draw_pages

    def draw_pages(*given, **named):
        drew.append(threading.get_ident())
        return real(*given, **named)

    monkeypatch.setattr(drawing, "draw_pages", draw_pages)
    held = hold(monkeypatch, "ask")
    served.send("ask")
    assert held.started.wait(WAIT)

    for op in ("source", "thumbnails", "page-picture", "list"):
        served.send(op, **course.reads()[op])
    served.lines.put(None)
    first = served.next()
    held.release.set()
    asked, source, thumbnails, page = served.rest()

    assert first["id"] == "list"
    assert [asked["id"], source["id"], thumbnails["id"]] == ["ask", "source", "thumbnails"]
    assert picture(source) is not None
    assert picture(page) is not None
    assert set(drew) == {held.thread}


def test_a_read_that_meets_a_locked_library_is_answered_in_turn_instead_of_refused(
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    """Saving a large file locks the library for a moment, which can outlast a read's wait."""
    served = serve()
    held = hold(monkeypatch, "import")
    served.send("import")
    assert held.started.wait(WAIT)
    refused = threading.Event()

    def opened(path: Path) -> Library:
        try:
            return Library(path, timeout=0.05)
        except LibraryError:
            refused.set()
            raise

    monkeypatch.setattr(cli, "Library", opened)
    saving = sqlite3.connect(course.path, isolation_level=None)
    saving.execute("BEGIN EXCLUSIVE")
    served.send("show", **HYDROLOGY, number=1)
    assert refused.wait(WAIT)
    saving.close()
    held.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [
        ("import", True),
        ("show", True),
    ]


@pytest.mark.parametrize(("running", "waiting"), [("ask", "import"), ("import", "ask")])
def test_quitting_saves_each_waiting_change_once_in_order_and_starts_nothing_else(
    running: str,
    waiting: str,
    course: Course,
    serve: Callable[..., Served],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    """The window has already said a class is deleted, and the app ends slow work after a few
    seconds, so a change that waited for its turn would be lost and the class would be back."""
    served = serve()
    held = hold(monkeypatch, running)
    served.send(running)
    assert held.started.wait(WAIT)
    rocks = str(write_pdf(tmp_path / "rocks.pdf"))
    changes: list[tuple[str, dict[str, object]]] = [
        ("add-class", {"name": "Geology"}),
        ("rename-file", {**HYDROLOGY, "file": course.file_id, "name": "rivers.pdf"}),
        ("rename-conversation", {**HYDROLOGY, "number": 1, "name": "Rivers"}),
        ("move-conversation", {**HYDROLOGY, "number": 1, "to": "Geology"}),
        ("delete-file", {**HYDROLOGY, "file": course.file_id}),
        ("rename-class", {"class": "Geology", "name": "Rocks"}),
        ("delete-class", HYDROLOGY),
    ]
    for op, fields in changes:
        served.send(op, **fields)
    served.send(waiting, **{"class": "Rocks", "files": [rocks], "question": "What is basalt?"})
    served.send("quit")
    early = [served.next() for _ in changes]
    held.release.set()

    assert [(each["id"], each["ok"]) for each in early] == [(op, True) for op, _ in changes]
    assert [each["id"] for each in served.rest()] == [running]
    with Library(course.path) as library:
        [left] = library.list_classes()
        assert left.name == "Rocks"
        assert library.list_documents(left.id) == []
        assert [each.title for each in library.list_conversations(left.id)] == ["Rivers"]


def test_quitting_lets_the_file_being_added_finish_and_starts_none_of_the_files_after_it(
    course: Course, serve: Callable[..., Served], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = Held()
    real = pictures.draw_step

    def draw_step(library: Library, document_id: str, filename: str) -> bool:
        held.wait()
        return real(library, document_id, filename)

    monkeypatch.setattr(pictures, "draw_step", draw_step)
    files = [str(write_pdf(tmp_path / name)) for name in ("rocks.pdf", "sand.pdf", "clay.pdf")]
    served.send("import", **HYDROLOGY, files=files)
    assert held.started.wait(WAIT)
    served.send("add-class", name="Geology")
    served.send("quit")
    assert served.next()["id"] == "add-class"
    held.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [("import", True)]
    with Library(course.path) as library:
        hydrology = next(each for each in library.list_classes() if each.name == "Hydrology")
        added = [each.filename for each in library.list_documents(hydrology.id)]
        assert added == ["notes.pdf", "rocks.pdf"]
        assert library.documents_to_draw() == 0


def test_quitting_still_saves_an_answer_that_ends_in_time(
    course: Course, serve: Callable[..., Served]
):
    model = HeldModel()
    served = serve(lambda: model)
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    assert model.started.wait(WAIT)
    served.send("add-class", name="Geology")
    served.send("quit")
    assert served.next()["id"] == "add-class"
    model.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [("ask", True)]
    with Library(course.path) as library:
        hydrology = next(each for each in library.list_classes() if each.name == "Hydrology")
        assert len(library.list_conversations(hydrology.id)) == 2


def test_a_change_that_needs_the_one_still_running_as_the_app_quits_is_done_after_it(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    """The class has its new name only once the rename ends."""
    served = serve()
    held = Held()
    rename = Library.rename_class

    def rename_class(*given):
        held.wait()
        return rename(*given)

    monkeypatch.setattr(Library, "rename_class", rename_class)
    served.send("rename-class", **HYDROLOGY, name="Water")
    assert held.started.wait(WAIT)
    served.send("delete-class", **{"class": "Water"})
    served.send("quit")
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    held.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [
        ("rename-class", True),
        ("delete-class", True),
    ]
    with Library(course.path) as library:
        assert library.list_classes() == []


def test_a_change_refused_as_the_app_quits_holds_back_only_the_later_changes_to_its_classes(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    """A class deleted before its chat has moved out takes the chat with it."""
    monkeypatch.setattr(helper, "SLOW_WORK_SECONDS_AT_QUIT", WAIT)
    with Library(course.path) as library:
        library.create_class("Geology")
        library.create_class("Physics")
    served = serve()
    held = hold(monkeypatch, "ask")
    served.send("ask")
    assert held.started.wait(WAIT)
    move = Library.move_conversation
    refusals = iter([LibraryError("The library is busy.")])

    def move_conversation(*given):
        for refusal in refusals:
            raise refusal
        return move(*given)

    monkeypatch.setattr(Library, "move_conversation", move_conversation)
    served.send("move-conversation", **HYDROLOGY, number=1, to="Geology")
    served.send("delete-class", **{"class": "hydrology "})
    served.send("rename-class", **{"class": "Geology", "name": "Rocks"})
    served.send("rename-conversation", **{"class": "Rocks", "number": 1, "name": "Rivers"})
    served.send("delete-class", **{"class": "Physics"})
    served.send("quit")
    early = served.next()
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    held.release.set()

    assert (early["id"], early["ok"]) == ("delete-class", True)
    assert [(each["id"], each["ok"]) for each in served.rest()] == [
        ("ask", True),
        ("move-conversation", True),
        ("delete-class", True),
        ("rename-class", True),
        ("rename-conversation", True),
    ]
    with Library(course.path) as library:
        [left] = library.list_classes()
        assert left.name == "Rocks"
        assert [each.title for each in library.list_conversations(left.id)] == ["Rivers"]


@pytest.mark.parametrize("renamed", [False, True])
def test_a_class_is_not_deleted_at_the_quit_while_a_chat_could_not_move_out_of_it(
    renamed: bool,
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    with Library(course.path) as library:
        library.create_class("Geology")
        library.create_class("Physics")
    served = serve()
    held = hold(monkeypatch, "ask")
    served.send("ask")
    assert held.started.wait(WAIT)

    def move_conversation(*_given):
        raise LibraryError("The library is busy.")

    monkeypatch.setattr(Library, "move_conversation", move_conversation)
    served.send("move-conversation", **HYDROLOGY, number=1, to="Geology")
    if renamed:
        served.send("rename-class", **HYDROLOGY, name="Rivers")
    left_behind = "Rivers" if renamed else "Hydrology"
    served.send("delete-class", **{"class": left_behind})
    served.send("delete-class", **{"class": "Geology"})
    served.send("quit")
    try:
        early = [served.replies.get(timeout=10) for _ in range(4 if renamed else 3)]
    finally:
        held.release.set()

    assert [each["ok"] for each in early if each["id"] == "delete-class"] == [False, True]
    assert [each["id"] for each in served.rest()] == ["ask"]
    with Library(course.path) as library:
        kept = {each.name: each.id for each in library.list_classes()}
        assert set(kept) == {left_behind, "Physics"}
        assert len(library.list_conversations(kept[left_behind])) == 1


def _quit_with_a_refused_rename_and_a_delete(served: Served) -> None:
    served.send("rename-class", **HYDROLOGY, name="Geology")
    served.send("delete-conversation", **HYDROLOGY, number=1)
    served.send("quit")


@pytest.fixture
def geology(course: Course) -> None:
    with Library(course.path) as library:
        library.create_class("Geology")


def _hydrology_chats(course: Course) -> list[str]:
    with Library(course.path) as library:
        hydrology = next(each for each in library.list_classes() if each.name == "Hydrology")
        return [each.first_question for each in library.list_conversations(hydrology.id)]


@pytest.mark.usefixtures("geology")
@pytest.mark.parametrize("running", ["ask", "guide", "review-start", "import"])
def test_a_delete_behind_a_refused_change_does_not_wait_for_slow_work_at_the_quit(
    running: str, course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = hold(monkeypatch, running)
    served.send(running)
    assert held.started.wait(WAIT)
    _quit_with_a_refused_rename_and_a_delete(served)
    try:
        early = [served.replies.get(timeout=10) for _ in range(2)]
        assert _hydrology_chats(course) == []
    finally:
        held.release.set()

    assert [(each["id"], each["ok"]) for each in early] == [
        ("rename-class", False),
        ("delete-conversation", True),
    ]
    assert [(each["id"], each["ok"]) for each in served.rest()] == [(running, True)]


@pytest.mark.usefixtures("geology")
def test_an_answer_that_ends_after_a_refused_change_was_tried_again_is_still_saved(
    course: Course, serve: Callable[..., Served]
):
    class Answers(EndableModel):
        def generate(self, messages: Sequence[Message]) -> str:
            self.wait()
            return StandInGeneration().generate(messages)

    model = Answers(RuntimeError("never raised"))
    served = serve(lambda: model)
    served.send("ask", **HYDROLOGY, question="What slows the recharge?")
    assert model.started.wait(WAIT)
    served.send("rename-class", **HYDROLOGY, name="Geology")
    served.send("quit")
    model.release.wait(2.5)
    model.release.set()

    assert not model.ended
    replies = {each["id"]: each["ok"] for each in served.rest()}
    assert replies == {"rename-class": False, "ask": True}
    assert "What slows the recharge?" in _hydrology_chats(course)


@pytest.mark.usefixtures("geology")
def test_an_answer_that_ends_soon_after_the_quit_is_saved_before_the_changes_behind_it(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(helper, "SLOW_WORK_SECONDS_AT_QUIT", WAIT)
    model = HeldModel()
    served = serve(lambda: model)
    served.send("ask", **HYDROLOGY, question="What slows the recharge?")
    assert model.started.wait(WAIT)
    _quit_with_a_refused_rename_and_a_delete(served)
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    model.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [
        ("ask", True),
        ("rename-class", False),
        ("delete-conversation", True),
    ]
    assert _hydrology_chats(course) == ["What slows the recharge?"]


def test_quitting_does_not_stop_an_answer_that_no_change_waits_for(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(helper, "SLOW_WORK_SECONDS_AT_QUIT", 0.0)
    model = EndableModel(RuntimeError("ended"))
    served = serve(lambda: model)
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    assert model.started.wait(WAIT)
    served.send("add-class", name="Geology")
    served.send("quit")
    assert served.next()["id"] == "add-class"
    stopped = model.release.wait(0.5)
    model.release.set()
    served.rest()

    assert not stopped


def test_a_class_deleted_as_the_app_quits_waits_for_the_chat_that_is_moving_out_of_it(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    with Library(course.path) as library:
        library.create_class("Geology")
        library.create_class("Physics")
    served = serve()
    held = Held()
    move = Library.move_conversation

    def move_conversation(*given):
        held.wait()
        return move(*given)

    monkeypatch.setattr(Library, "move_conversation", move_conversation)
    served.send("list")
    assert served.next()["ok"]
    served.send("move-conversation", **HYDROLOGY, number=1, to="Geology")
    assert held.started.wait(WAIT)
    served.send("delete-class", **HYDROLOGY)
    served.send("delete-class", **{"class": "Physics"})
    served.send("quit")
    early = served.next()
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    held.release.set()

    assert (early["id"], early["ok"]) == ("delete-class", True)
    assert [(each["id"], each["ok"]) for each in served.rest()] == [
        ("move-conversation", True),
        ("delete-class", True),
    ]
    with Library(course.path) as library:
        [left] = library.list_classes()
        assert left.name == "Geology"
        assert len(library.list_conversations(left.id)) == 1


@pytest.mark.parametrize("sent", [("pictures", "list"), ("list", "pictures")])
def test_only_one_thread_opens_the_library_until_the_first_request_has_upgraded_it(
    sent: tuple[str, str], course: Course, monkeypatch: pytest.MonkeyPatch
):
    """The window asks for pictures and the class list together as it opens. An upgrade copies the
    library first, so a second thread that met it could wait five seconds and be refused."""
    both_sent = threading.Event()
    opened_by: list[int] = []

    def opened(path: Path) -> Library:
        assert both_sent.wait(WAIT)
        opened_by.append(threading.get_ident())
        return Library(path)

    monkeypatch.setattr(cli, "Library", opened)
    served = Served(course.path, StandInGeneration)
    for op in sent:
        served.send(op)
    served.send("stop-import", target="nothing")
    assert served.next()["id"] == "stop-import"
    both_sent.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [(op, True) for op in sent]
    assert len(opened_by) == 2
    assert len(set(opened_by)) == 1


@pytest.fixture
def emptied(course: Course, monkeypatch: pytest.MonkeyPatch) -> Course:
    """The course after a delete that left most of its file empty, worth packing at any size."""
    monkeypatch.setattr(store, "PACK_FROM_BYTES", 1)
    with Library(course.path) as library:
        old = library.create_class("Old")
        text = [ParsedUnit(text=PAGES[0], file="old.pdf", page_or_slide=1)]
        library.save_document(old.id, "old.pdf", b"%PDF-1.7 " + bytes(3_000_000), 1, text)
        library.delete_class(old.id)
    assert course.path.stat().st_size > 3_000_000
    return course


def test_a_pack_asked_for_after_a_delete_gives_the_space_back_and_says_none_is_left(
    emptied: Course, serve: Callable[..., Served]
):
    served = serve()
    served.send("pack")
    packed = served.next()

    assert (packed["ok"], packed["result"]) == (True, {"remaining": 0})
    assert emptied.path.stat().st_size < 1_000_000


@pytest.mark.parametrize(
    ("behind", "fields", "remaining"),
    [
        ("rename-class", {"name": "Water"}, 1),
        ("ask", {"question": "What feeds base flow?"}, 1),
        ("pictures", {}, 0),
        ("list", {}, 0),
    ],
)
def test_a_pack_that_comes_up_with_the_person_waiting_behind_it_is_put_off(
    behind: str,
    fields: dict[str, object],
    remaining: int,
    emptied: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    """Drawing the next pages can wait for a pack, and the list was answered during the import."""
    served = serve()
    held = hold(monkeypatch, "import")
    served.send("import")
    assert held.started.wait(WAIT)
    served.send("pack")
    served.send(behind, **HYDROLOGY, **fields)
    served.send("stop-import", target="nothing")
    before = [served.next() for _ in range(2 if behind == "list" else 1)]
    size = emptied.path.stat().st_size
    held.release.set()
    replies = [*before, *(served.next() for _ in range(4 - len(before)))]

    assert {str(each["id"]) for each in replies} == {"import", "pack", behind, "stop-import"}
    assert all(each["ok"] for each in replies)
    [packed] = [each["result"] for each in replies if each["id"] == "pack"]
    assert packed == {"remaining": remaining}
    assert (emptied.path.stat().st_size < size) is (remaining == 0)


def test_a_question_stopped_while_it_waited_does_not_put_a_pack_off(
    emptied: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = hold(monkeypatch, "import")
    served.send("import")
    assert held.started.wait(WAIT)
    served.send("pack")
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    served.send("stop-ask", target="ask")
    assert {str(served.next()["id"]) for _ in range(2)} == {"ask", "stop-ask"}
    held.release.set()
    replies = {str(each["id"]): each["result"] for each in [served.next(), served.next()]}

    assert replies["pack"] == {"remaining": 0}


def pack_until_stopped(monkeypatch: pytest.MonkeyPatch) -> threading.Event:
    started = threading.Event()

    def pack(self: Library, stop: Callable[[], bool]) -> bool:
        assert not stop()
        started.set()
        give_up = time.monotonic() + WAIT
        while not stop():
            assert time.monotonic() < give_up
            time.sleep(0.001)
        return False

    monkeypatch.setattr(Library, "pack", pack)
    return started


@pytest.mark.parametrize(("op", "fields"), [("map", {}), ("rename-class", {"name": "Water"})])
def test_a_pack_already_running_stops_for_whatever_the_person_does_next(
    op: str,
    fields: dict[str, object],
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    served = serve()
    started = pack_until_stopped(monkeypatch)
    served.send("pack")
    assert started.wait(WAIT)
    reading = hold(monkeypatch, "map")
    served.send(op, **HYDROLOGY, **fields)
    packed = served.next()
    reading.release.set()
    [done] = served.rest()

    assert (packed["id"], packed["result"]) == ("pack", {"remaining": 1})
    assert (done["id"], done["ok"]) == (op, True)


def test_quitting_stops_a_pack_that_is_running(
    serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    """The app gives the helper three seconds to finish before it is ended."""
    served = serve()
    started = pack_until_stopped(monkeypatch)
    served.send("pack")
    assert started.wait(WAIT)

    assert [(each["id"], each["result"]) for each in served.rest()] == [("pack", {"remaining": 1})]


@pytest.fixture
def pdf_reader_log() -> Iterator[logging.Logger]:
    log = logging.getLogger("pypdf")
    original = log.level
    log.setLevel(logging.WARNING)
    yield log
    log.setLevel(original)


def test_a_read_that_ends_after_slow_work_leaves_the_pdf_readers_log_level_as_it_was(
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
    pdf_reader_log: logging.Logger,
):
    served = serve()
    asking = hold(monkeypatch, "ask")
    reading = hold(monkeypatch, "map")
    served.send("ask")
    assert asking.started.wait(WAIT)
    served.send("map")
    assert reading.started.wait(WAIT)
    asking.release.set()
    asked = served.next()
    reading.release.set()

    assert (asked["id"], asked["ok"]) == ("ask", True)
    assert [each["id"] for each in served.rest()] == ["map"]
    assert pdf_reader_log.level == logging.WARNING
