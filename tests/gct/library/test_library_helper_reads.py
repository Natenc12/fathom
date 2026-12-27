"""Looking things up while the helper is busy with an import, an answer or a review question.

The window asks for a chat, a source, the files or the map with short reads, and one slow request
can hold the helper for minutes. Reads get a thread of their own, so they are answered at once.
Everything that changes the library stays on one thread, in the order it was sent. Adding files and
drawing have a thread of their own, and a change goes past them unless it touches what is being
added. What asks Claude has a thread of its own too. It waits there for the last change sent before
it, and its place in the order is kept, so a change sent after a question waits for the answer.
A read keeps its place in that order when it cannot be answered at once, and a read and a change
are always answered in the order they were sent. When the app quits, the changes that still wait
are saved on the reads' thread instead, because the slow work may be ended before their turn comes.
"""

from __future__ import annotations

import base64
import contextlib
import io
import json
import queue
import sqlite3
import sys
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import Future
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, cast

import numpy as np
import numpy.typing as npt
import pytest
from reportlab.pdfgen import canvas

from gct.grounder.answer import GrounderState
from gct.ingest.parse import ParsedUnit
from gct.library import Library, LibraryError, adding, cli, helper, importer, pictures, store
from gct.library.helper import READS, Helper, _Reply, _Request
from gct.library.store import Exchange, SavedCitation
from gct.providers.base import Generation, Message, TellSign, TransientGenerationError
from gct.providers.standin import StandInGeneration
from gct.search import combined, meaning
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
    "save-answer",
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
            "find-pages": {**HYDROLOGY, "query": "recharg"},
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
        self.progress: list[Reply] = []
        self.helper = Helper(cli._place(str(path)), generator, self._sent, opener=lambda *_: None)
        self.thread = threading.Thread(
            target=self.helper.serve, args=(iter(self.lines.get, None),), daemon=True
        )
        self.thread.start()

    def _sent(self, text: str) -> None:
        message = json.loads(text)
        if message["type"] == "reply":
            self.replies.put(message)
        else:
            self.progress.append(message)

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


def one_at_a_time(monkeypatch: pytest.MonkeyPatch) -> list[bool]:
    """Say of each drawing, as it starts, whether another one was still under way."""
    under_way = threading.Lock()
    met: list[bool] = []
    real = pictures._draw

    def draw(*given: Any) -> Any:
        alone = under_way.acquire(blocking=False)
        met.append(not alone)
        try:
            time.sleep(0.05)
            return real(*given)
        finally:
            if alone:
                under_way.release()

    monkeypatch.setattr(pictures, "_draw", draw)
    return met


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


class TellingModel(StandInGeneration):
    """A model that says what Claude is doing before each reply, as Claude's does."""

    def tell(self, tell_sign: TellSign) -> None:
        self.tell_sign = tell_sign

    def generate(self, messages: Sequence[Message]) -> str:
        self.tell_sign("thinking")
        self.tell_sign("writing")
        return super().generate(messages)


@pytest.mark.parametrize(("op", "fields"), ASKING, ids=ASKING_NAMES)
def test_what_claude_is_doing_is_passed_on_between_writing_and_the_reply(
    op: str, fields: dict[str, object], course: Course, serve: Callable[..., Served]
):
    served = serve(TellingModel)
    served.send(op, **HYDROLOGY, **fields)
    assert served.next()["ok"] is True

    assert {each["id"] for each in served.progress} == {op}
    steps = [each.get("sign") or each["stage"] for each in served.progress]
    at = steps.index("writing", steps.index("searching"))
    assert steps[at : at + 3] == ["writing", "thinking", "writing"]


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
def test_a_question_waiting_behind_a_change_is_stopped_at_once_and_never_begins(
    op: str,
    fields: dict[str, object],
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    model = HeldModel()
    served = serve(lambda: model)
    held = hold(monkeypatch, "add-class")
    served.send("add-class")
    assert held.started.wait(WAIT)
    served.send(op, **HYDROLOGY, **fields)

    served.send("stop-ask", target=op)
    served.send("stop-ask", target=op)
    stopped, *acknowledged = [served.next() for _ in range(3)]
    held.release.set()

    assert (stopped["id"], stopped["ok"], stopped["error_kind"]) == (op, False, "stopped")
    assert [each["id"] for each in acknowledged] == ["stop-ask", "stop-ask"]
    assert [each["id"] for each in served.rest()] == ["add-class"]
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
    model.release.set()

    def generator() -> Generation:
        choosing.wait()
        return model

    served = serve(generator)
    served.send("ask", **HYDROLOGY, question="Why?", conversation=1)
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
    course: Course,
    unready: SlowReader,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    """A question starts beside this work, which stops at its next step to leave it the Mac."""
    served = serve()
    served.send("pictures")
    assert served.next()["result"] == {"remaining": 1}
    served.send("pictures")
    assert unready.second_step.started.wait(WAIT)

    asking = hold(monkeypatch, "ask")
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    assert asking.started.wait(WAIT)
    unready.second_step.release.set()

    quiet = served.next()
    assert (quiet["id"], quiet["result"]) == ("pictures", {"remaining": 1})
    assert len(unready.steps) == 2
    asking.release.set()
    assert served.next()["id"] == "ask"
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
    made, listed = served.next(), served.next()
    model.release.set()
    [asked] = served.rest()

    assert [made["id"], listed["id"], asked["id"]] == ["add-class", "list", "ask"]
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
    [("rename-class", {"name": "Water"}), ("delete-conversation", {"number": 1})],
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
def test_a_page_with_no_picture_yet_waits_for_the_import_and_is_never_drawn_beside_another(
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    """PDFium crashes when two threads draw at once, so only one page is ever drawn at a time."""
    served = serve()
    course.forget_pictures()
    draws = one_at_a_time(monkeypatch)
    held = hold(monkeypatch, "import")
    served.send("import")
    assert held.started.wait(WAIT)

    for op in ("source", "thumbnails", "page-picture", "list"):
        served.send(op, **course.reads()[op])
    served.lines.put(None)
    first = served.next()
    held.release.set()
    later = {str(each["id"]): each for each in served.rest()}

    assert first["id"] == "list"
    assert later.keys() == {"import", "source", "thumbnails", "page-picture"}
    assert picture(later["source"]) is not None
    assert picture(later["page-picture"]) is not None
    assert draws == [False] * len(draws) != []


@pytest.mark.usefixtures("draws_here")
def test_a_page_opened_while_pages_are_drawn_in_the_background_waits_for_that_drawing(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    course.forget_pictures()
    draws = one_at_a_time(monkeypatch)
    held = Held()
    real = pictures.fill_some

    def fill_some(library: Library) -> int:
        held.started.set()
        return real(library)

    monkeypatch.setattr(pictures, "fill_some", fill_some)
    served.send("pictures")
    assert held.started.wait(WAIT)
    for op in ("page-picture", "source"):
        served.send(op, **course.reads()[op])
    replies = {str(each["id"]): each for each in served.rest()}

    assert picture(replies["page-picture"]) is not None
    assert picture(replies["source"]) is not None
    assert draws == [False] * len(draws) != []


@pytest.mark.parametrize("op", ["delete-file", "delete-class"])
def test_a_file_deleted_while_its_pages_are_drawn_in_the_background_does_not_fail_the_drawing(
    op: str, course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    """The window stops asking for pictures until it is opened again once one ask has failed."""
    served = serve()
    course.forget_pictures()
    held = Held()
    real = pictures._draw

    def draw(*given: Any) -> Any:
        held.wait()
        return real(*given)

    monkeypatch.setattr(pictures, "_draw", draw)
    served.send("pictures")
    assert held.started.wait(WAIT)
    served.send(op, **HYDROLOGY, file=course.file_id)
    assert (served.next()["id"], held.release.is_set()) == (op, False)
    held.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [("pictures", True)]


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

    def opened(path: Path, **_: object) -> Library:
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

    assert {str(each["id"]): each["ok"] for each in served.rest()} == {"import": True, "show": True}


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
    served.send(running, **HYDROLOGY)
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

    saved = [(each["id"], each["ok"]) for each in early]
    assert sorted(saved) == sorted((op, True) for op, _ in changes)
    for name in ("Hydrology", "Geology"):
        in_order = [op for op, fields in changes if name in fields.values()]
        assert [op for op, _ in saved if op in in_order] == in_order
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


def test_a_file_deleted_while_it_is_added_again_stays_deleted_when_the_app_quits(
    course: Course, serve: Callable[..., Served], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = Held()
    real = importer._read

    def read(*given) -> bytes:
        held.wait()
        return real(*given)

    monkeypatch.setattr(importer, "_read", read)
    served.send("import", **HYDROLOGY, files=[str(tmp_path / "notes.pdf")])
    assert held.started.wait(WAIT)
    served.send("delete-file", **HYDROLOGY, file=course.file_id)
    served.send("quit")
    assert (served.next()["id"], held.release.is_set()) == ("delete-file", False)
    held.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [("import", True)]
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        assert library.list_documents(hydrology.id) == []


def test_a_file_renamed_while_another_is_added_never_shares_its_name(
    course: Course, serve: Callable[..., Served], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = Held()
    save = Library.save_document

    def save_document(*given, **named):
        held.wait()
        return save(*given, **named)

    monkeypatch.setattr(Library, "save_document", save_document)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("import", **HYDROLOGY, files=[str(rocks)])
    assert held.started.wait(WAIT)
    served.send("rename-file", **HYDROLOGY, file=course.file_id, name="Rocks.pdf")
    served.send("quit")
    assert served.next()["ok"] is True
    held.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [("import", True)]
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        names = [each.filename for each in library.list_documents(hydrology.id)]
        assert sorted(names) == ["Rocks.pdf", "rocks (2).pdf"]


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


def test_every_change_held_back_as_the_app_quits_is_saved_when_the_app_is_already_gone(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = hold(monkeypatch, "ask")
    served.send("ask", **HYDROLOGY)
    assert held.started.wait(WAIT)
    served.send("rename-class", **HYDROLOGY, name="Water")
    served.send("rename-conversation", **{"class": "Water"}, number=1, name="Rivers")
    served.send("delete-file", **{"class": "Water"}, file=course.file_id)

    def gone(message: dict[str, object]) -> None:
        raise BrokenPipeError

    monkeypatch.setattr(served.helper, "_send", gone)
    refusals = iter([LibraryError("The library is busy.")])
    refused = threading.Event()
    rename = Library.rename_class

    def rename_class(*given):
        for refusal in refusals:
            refused.set()
            raise refusal
        return rename(*given)

    monkeypatch.setattr(Library, "rename_class", rename_class)
    served.send("quit")
    assert refused.wait(WAIT)
    held.release.set()

    assert served.rest() == []
    with Library(course.path) as library:
        [water] = library.list_classes()
        assert water.name == "Water"
        assert [each.title for each in library.list_conversations(water.id)] == ["Rivers"]
        assert library.list_documents(water.id) == []


def test_every_change_behind_one_under_way_is_saved_when_the_app_is_already_gone(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    under_way = Held()
    rename = Library.rename_class

    def rename_class(*given):
        under_way.wait()
        return rename(*given)

    monkeypatch.setattr(Library, "rename_class", rename_class)
    served.send("list")
    assert served.next()["ok"]
    served.send("rename-class", **HYDROLOGY, name="Water")
    assert under_way.started.wait(WAIT)
    served.send("rename-conversation", **{"class": "Water"}, number=1, name="Rivers")
    served.send("delete-file", **{"class": "Water"}, file=course.file_id)

    def gone(message: dict[str, object]) -> None:
        raise BrokenPipeError

    monkeypatch.setattr(served.helper, "_send", gone)
    served.send("quit")
    under_way.release.set()

    assert served.rest() == []
    with Library(course.path) as library:
        [water] = library.list_classes()
        assert [each.title for each in library.list_conversations(water.id)] == ["Rivers"]
        assert library.list_documents(water.id) == []


def test_a_class_is_deleted_after_its_chat_has_moved_out_when_the_app_is_already_gone(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    with Library(course.path) as library:
        library.create_class("Geology")
    served = serve()
    held = hold(monkeypatch, "ask")
    served.send("ask", **HYDROLOGY)
    assert held.started.wait(WAIT)
    served.send("move-conversation", **HYDROLOGY, number=1, to="Geology")
    served.send("delete-class", **HYDROLOGY)

    def gone(message: dict[str, object]) -> None:
        raise BrokenPipeError

    monkeypatch.setattr(served.helper, "_send", gone)
    refusals = iter([LibraryError("The library is busy.")])
    moved = threading.Event()
    move = Library.move_conversation

    def move_conversation(*given):
        for refusal in refusals:
            raise refusal
        done = move(*given)
        moved.set()
        return done

    monkeypatch.setattr(Library, "move_conversation", move_conversation)
    served.send("quit")
    assert moved.wait(WAIT)
    held.release.set()

    assert served.rest() == []
    with Library(course.path) as library:
        [geology] = library.list_classes()
        assert geology.name == "Geology"
        assert len(library.list_conversations(geology.id)) == 1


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


def test_a_chat_that_could_not_move_to_a_class_that_reads_the_same_keeps_its_own_class_at_the_quit(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    composed, apart = "G\u00e9ologie", "Ge\u0301ologie"
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        library.rename_class(hydrology.id, composed)
        library.create_class(apart)
    served = serve()
    held = hold(monkeypatch, "ask")
    served.send("ask")
    assert held.started.wait(WAIT)

    def move_conversation(*_given):
        raise LibraryError("The library is busy.")

    monkeypatch.setattr(Library, "move_conversation", move_conversation)
    served.send("move-conversation", **{"class": composed}, number=1, to=apart)
    served.send("delete-class", **{"class": composed})
    served.send("quit")
    try:
        early = [served.replies.get(timeout=10) for _ in range(2)]
    finally:
        held.release.set()

    assert [(each["id"], each["ok"]) for each in early] == [
        ("move-conversation", False),
        ("delete-class", False),
    ]
    assert [each["id"] for each in served.rest()] == ["ask"]
    with Library(course.path) as library:
        [kept] = [each for each in library.list_classes() if each.name == composed]
        assert len(library.list_conversations(kept.id)) == 1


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


@pytest.mark.parametrize("move_comes_first", [False, True])
def test_a_class_deleted_as_the_app_quits_waits_for_the_chat_that_is_moving_out_of_it(
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
    move_comes_first: bool,
):
    with Library(course.path) as library:
        library.create_class("Geology")
        library.create_class("Physics")
    served = Served(course.path, StandInGeneration) if move_comes_first else serve()
    held = Held()
    move = Library.move_conversation

    def move_conversation(*given):
        held.wait()
        return move(*given)

    monkeypatch.setattr(Library, "move_conversation", move_conversation)
    if not move_comes_first:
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


@pytest.mark.parametrize("sent", [("pictures", "list"), ("list", "pictures"), ("import", "list")])
def test_only_one_thread_opens_the_library_until_the_first_request_has_upgraded_it(
    sent: tuple[str, str], course: Course, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """The window asks for pictures and the class list together as it opens. An upgrade copies the
    library first, so a second thread that met it could wait five seconds and be refused."""
    both_sent = threading.Event()
    opened: list[str] = []
    answering = Helper.handle

    def opens(path: Path, **_: object) -> Library:
        assert both_sent.wait(WAIT)
        opened.append("opened")
        return Library(path)

    def handle(self: Helper, line: bytes) -> None:
        answering(self, line)
        opened.append("answered")

    monkeypatch.setattr(cli, "Library", opens)
    monkeypatch.setattr(Helper, "handle", handle)
    served = Served(course.path, StandInGeneration)
    for op in sent:
        served.send(op, **HYDROLOGY, files=[str(tmp_path / "notes.pdf")])
    served.send("stop-import", target="nothing")
    assert served.next()["id"] == "stop-import"
    both_sent.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [(op, True) for op in sent]
    assert opened[:3] == ["opened", "answered", "opened"]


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
    model = HeldModel()
    served = serve(lambda: model)
    held = hold(monkeypatch, "import")
    changing = hold(monkeypatch, "rename-class")
    served.send("import")
    assert held.started.wait(WAIT)
    served.send("pack")
    served.send(behind, **HYDROLOGY, **fields)
    served.send("stop-import", target="nothing")
    before = [served.next() for _ in range(2 if behind == "list" else 1)]
    size = emptied.path.stat().st_size
    held.release.set()
    replies = list(before)
    while not any(each["id"] == "pack" for each in replies):
        replies.append(served.next())
    model.release.set()
    changing.release.set()
    replies += [served.next() for _ in range(4 - len(replies))]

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
    first = served.next()
    reading.release.set()
    [last] = served.rest()

    replies = {each["id"]: each for each in (first, last)}
    assert op != "map" or first["id"] == "pack"
    assert replies["pack"]["result"] == {"remaining": 1}
    assert replies[op]["ok"] is True


def test_quitting_stops_a_pack_that_is_running(
    serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    """The app gives the helper three seconds to finish before it is ended."""
    served = serve()
    started = pack_until_stopped(monkeypatch)
    served.send("pack")
    assert started.wait(WAIT)

    assert [(each["id"], each["result"]) for each in served.rest()] == [("pack", {"remaining": 1})]


QUESTION = {**HYDROLOGY, "question": "What feeds base flow?"}
Serve = Callable[..., Served]


@pytest.fixture
def importing(monkeypatch: pytest.MonkeyPatch) -> Held:
    """The next import saves its file, then waits before its pictures are made."""
    held = Held()
    real = pictures.draw_step

    def draw_step(library: Library, document_id: str, filename: str) -> bool:
        if threading.current_thread().name.startswith("ThreadPoolExecutor"):
            held.wait()
        return real(library, document_id, filename)

    monkeypatch.setattr(pictures, "draw_step", draw_step)
    return held


def add(served: Served, held: Held, path: Path, text: str, **where: str) -> None:
    file = write_pdf(path, [text])
    served.send("import", **{**HYDROLOGY, **where}, files=[str(file)])
    assert held.started.wait(WAIT)


SOLVED = [
    "Problem: The Kell Reservoir holds 40 million cubic metres and loses 0.5 percent a year.",
    "Step 1: Multiply the storage by the rate, 40 million times 0.005.",
    "Answer: The Kell Reservoir loses 0.2 million cubic metres of storage each year.",
]
LOSS = "How much storage does the Kell Reservoir lose each year?"


@pytest.mark.parametrize(
    ("op", "fields"),
    [
        ("ask", {"question": LOSS}),
        ("ask", {"question": LOSS, "mode": "example"}),
        ("ask", {"question": LOSS, "mode": "practice"}),
        ("ask", {"question": LOSS, "conversation": 1}),
        ("guide", {"question": LOSS, "move": "next", "turns": []}),
    ],
    ids=ASKING_NAMES,
)
def test_a_question_is_answered_and_saved_while_a_file_is_added_to_its_class(
    op: str,
    fields: dict[str, object],
    course: Course,
    serve: Serve,
    importing: Held,
    tmp_path: Path,
):
    solved = canvas.Canvas(str(tmp_path / "solved.pdf"), pagesize=(612, 792))
    for row, line in enumerate(SOLVED):
        solved.drawString(40, 760 - 14 * row, line)
    solved.save()
    with Library(course.path) as library:
        importer.import_file(library, library.list_classes()[0].id, tmp_path / "solved.pdf")
    served = serve()
    add(served, importing, tmp_path / "springs.pdf", "The Kell Reservoir loses storage each year.")

    served.send(op, **HYDROLOGY, **fields)
    answered = served.next()

    assert (answered["id"], answered["ok"]) == (op, True)
    result = answered["result"]
    assert isinstance(result, dict)
    cited = {each["file"] for each in result["citations"]}
    assert cited == (set() if fields.get("mode") == "practice" else {"solved.pdf"})
    assert MISSED in str(result["notice"])
    assert not importing.release.is_set()
    importing.release.set()
    [imported] = served.rest()
    assert (imported["id"], imported["ok"]) == ("import", True)
    assert sum(questions_saved(course)) == (1 if op == "guide" else 2)


def test_a_file_can_be_cited_once_it_is_in(
    course: Course, serve: Serve, importing: Held, tmp_path: Path
):
    served = serve()
    add(served, importing, tmp_path / "springs.pdf", "A karst spring drains limestone.")
    importing.release.set()
    assert served.next()["ok"] is True

    served.send("ask", **HYDROLOGY, question="What does a karst spring drain?")

    assert "springs.pdf" in str(served.next()["result"])
    assert adding.unfinished() == frozenset()


@pytest.mark.parametrize("op", ["ask", "guide"])
def test_a_class_whose_first_file_is_being_added_says_so_and_saves_nothing(
    op: str, course: Course, serve: Serve, importing: Held, tmp_path: Path
):
    served = serve()
    served.send("add-class", name="Geology")
    served.next()
    add(served, importing, tmp_path / "rocks.pdf", "Basalt is igneous.", **{"class": "Geology"})

    served.send(op, **{"class": "Geology"}, question="What is basalt?", move="hint", turns=[])
    refused = served.next()
    importing.release.set()
    served.rest()

    assert refused["error"] == (
        "The files to answer from are still being added to Geology. "
        "Ask again once one of them is in."
    )
    with sqlite3.connect(course.path) as connection:
        assert connection.execute("SELECT count(*) FROM messages").fetchone() == (1,)


NOT_YET = (
    "Not found in the files that are already in Hydrology. "
    "Some files are still being added, so ask again once they are in."
)
MISSED = "Some files were still being added to Hydrology, so this may not use all of them."


def ids(course: Course) -> dict[str, str]:
    with Library(course.path) as library:
        [hydrology] = library.list_classes()
        return {each.filename: each.id for each in library.list_documents(hydrology.id)}


@pytest.mark.parametrize("picks", [None, ["notes.pdf", "springs.pdf"]], ids=["all", "picked"])
@pytest.mark.parametrize(
    ("op", "mode"), [("ask", "answer"), ("ask", "example"), ("ask", "practice"), ("guide", None)]
)
def test_not_found_is_never_saved_while_the_answer_may_be_in_a_file_still_being_added(
    op: str,
    mode: str | None,
    picks: list[str] | None,
    course: Course,
    serve: Serve,
    importing: Held,
    tmp_path: Path,
):
    served = serve()
    add(served, importing, tmp_path / "springs.pdf", "A karst spring drains limestone.")
    fields: dict[str, object] = {"question": "What does a karst spring drain?"}
    if picks is not None:
        fields["files"] = [ids(course)[each] for each in picks]
    fields |= {"move": "hint", "turns": []} if op == "guide" else {"mode": mode}

    served.send(op, **HYDROLOGY, **fields)
    early = served.next()
    importing.release.set()
    served.rest()

    assert (early["ok"], early["result"], early["error"]) == (False, {}, NOT_YET)
    assert early["error_kind"] == "not-found-yet"
    assert questions_saved(course) == [1]


def test_not_found_is_not_saved_while_a_file_is_still_being_read(
    course: Course, serve: Serve, monkeypatch: pytest.MonkeyPatch
):
    """The file is not in the list yet, so nothing in the library shows that more is coming."""
    served = serve()
    held = hold(monkeypatch, "import")
    served.send("import", **{"class": " hydrology "}, files=[])
    assert held.started.wait(WAIT)

    served.send("ask", **HYDROLOGY, question="What does a karst spring drain?")
    early = served.next()
    held.release.set()
    served.next()
    served.send("ask", **HYDROLOGY, question="What does a karst spring drain?")

    assert early["error"] == NOT_YET
    [later] = served.rest()
    assert later["ok"] is True
    assert questions_saved(course) == [1, 1]


@pytest.mark.parametrize(
    ("op", "mode"), [("ask", "answer"), ("ask", "example"), ("ask", "practice"), ("guide", None)]
)
def test_not_found_is_never_saved_while_more_files_wait_to_be_sent(
    op: str, mode: str | None, course: Course, serve: Serve
):
    """The window holds those files, so the helper only knows of them from the question itself."""
    served = serve()
    fields: dict[str, object] = {"question": "What does a karst spring drain?"}
    fields |= {"move": "hint", "turns": []} if op == "guide" else {"mode": mode}

    served.send(op, **HYDROLOGY, **fields, files_waiting=True)
    early = served.next()
    served.send(op, **HYDROLOGY, **fields, files_waiting=True, files=[ids(course)["notes.pdf"]])
    picked = served.next()
    served.send("ask", **QUESTION, files_waiting=True)
    answered = served.next()
    served.send("ask", **QUESTION)
    whole = served.next()
    served.rest()

    assert (early["ok"], early["result"], early["error"]) == (False, {}, NOT_YET)
    assert early["error_kind"] == "not-found-yet"
    assert picked["ok"] is True
    assert "still being added" not in str(picked)
    result = answered["result"]
    assert isinstance(result, dict) and MISSED in str(result["notice"])
    assert MISSED not in str(whole["result"])


def test_the_map_leaves_out_a_file_that_is_still_being_added(
    course: Course, serve: Serve, importing: Held, tmp_path: Path
):
    def files(reply: Reply) -> list[object]:
        result: Any = reply["result"]
        return [each["filename"] for each in result["files"]]

    served = serve()
    add(served, importing, tmp_path / "springs.pdf", "A karst spring drains limestone.")
    served.send("map", **HYDROLOGY)
    during = served.next()
    importing.release.set()
    assert served.next()["id"] == "import"
    served.send("map", **HYDROLOGY)
    after = served.next()
    served.rest()

    assert files(during) == ["notes.pdf"]
    assert sorted(map(str, files(after))) == ["notes.pdf", "springs.pdf"]


def test_a_class_whose_files_all_wait_to_be_sent_says_they_are_being_added(serve: Serve):
    served = serve()
    served.send("add-class", name="Geology")
    served.next()
    served.send("ask", **{"class": "Geology"}, question="What is basalt?", files_waiting=True)
    refused = served.next()
    served.rest()

    assert refused["error"] == (
        "The files to answer from are still being added to Geology. "
        "Ask again once one of them is in."
    )


class HalfAnswer(StandInGeneration):
    def generate(self, messages: Sequence[Message]) -> str:
        return "Groundwater feeds base flow. [S1]\nCOVERAGE: gaps: what springs drain"


@pytest.mark.parametrize("while_adding", [True, False])
def test_what_a_partial_answer_leaves_out_is_saved_with_the_files_still_being_added(
    while_adding: bool, course: Course, serve: Serve, monkeypatch: pytest.MonkeyPatch
):
    served = serve(HalfAnswer)
    held = hold(monkeypatch, "import")
    served.send("import", **{"class": "Hydrology" if while_adding else "Geology"}, files=[])
    assert held.started.wait(WAIT)
    served.send("ask", **HYDROLOGY, question="What feeds base flow, and what do springs drain?")
    answered = served.next()
    held.release.set()
    served.rest()

    assert answered["ok"] is True
    with Library(course.path) as library:
        [saved] = library.conversation(library.list_classes()[0].id, 2)
    added = " (some files were still being added)" if while_adding else ""
    assert (saved.state, saved.gaps) == (GrounderState.PARTIAL, (f"what springs drain{added}",))


def test_a_file_added_to_another_class_changes_nothing_here(
    course: Course, serve: Serve, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = hold(monkeypatch, "import")
    served.send("import", **{"class": "Geology"}, files=[])
    assert held.started.wait(WAIT)
    served.send("ask", **HYDROLOGY, question="What does a karst spring drain?")
    refused = served.next()
    held.release.set()
    served.rest()

    assert refused["ok"] is True
    assert "still being added" not in str(refused)


def test_an_answer_made_while_files_are_added_says_so_and_lists_only_the_files_it_used(
    course: Course, serve: Serve, importing: Held, tmp_path: Path
):
    served = serve()
    add(served, importing, tmp_path / "springs.pdf", "Base flow feeds springs.")
    documents = ids(course)

    served.send("ask", **QUESTION, files=[documents["notes.pdf"], documents["springs.pdf"]])
    both = served.next()
    served.send("ask", **QUESTION, files=[documents["notes.pdf"]])
    one = served.next()
    importing.release.set()
    served.rest()

    result = both["result"]
    assert isinstance(result, dict) and MISSED in str(result["notice"])
    assert MISSED not in str(one["result"])
    with Library(course.path) as library:
        hydrology = library.list_classes()[0].id
        saved = [library.conversation(hydrology, number)[-1] for number in (2, 3)]
    assert [[each.filename for each in one.picked] for one in saved] == [["notes.pdf"]] * 2


def test_a_question_does_not_prepare_a_file_that_is_still_being_added(
    course: Course, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    left_out: list[bool] = []
    monkeypatch.setattr(
        combined.meaning,
        "prepare",
        lambda *_, leaving_out: left_out.append(leaving_out == adding.unfinished() != frozenset()),
    )
    with Library(course.path) as library, adding.new_document():
        with contextlib.suppress(Exception):
            hydrology = library.list_classes()[0].id
            combined.find(library, hydrology, "Base flow?", load_model=lambda: object())
    assert left_out == [True]


def test_a_question_waits_for_a_clean_up_that_has_begun(
    course: Course, serve: Serve, monkeypatch: pytest.MonkeyPatch
):
    cleaning = Held()
    monkeypatch.setattr(helper.usual, "clean_up", lambda *_: cleaning.wait() or True)
    served = serve()
    served.send("add-class", name="Geology")
    served.next()
    now: Future[None] = Future()
    now.set_result(None)
    clean_up = served.helper._clean_up
    threading.Thread(target=clean_up, args=(now, [], None, None), daemon=True).start()
    assert cleaning.started.wait(WAIT)

    served.send("ask", **QUESTION)
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    cleaning.release.set()

    assert served.next()["id"] == "ask"
    served.rest()


def test_review_writes_no_question_from_a_file_that_is_still_being_added(
    course: Course, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    long = "Springs drain limestone where the water table meets the ground surface in a valley."
    seen: list[tuple[int, int]] = []
    with Library(course.path) as library:
        hydrology = library.list_classes()[0].id

        def askable() -> tuple[int, int]:
            found = library.passages_to_ask_about(hydrology, 100)
            return len(found), library.passages_left_to_ask_about(hydrology, 100, set())

        before = askable()
        real = pictures.draw_step

        def draw_step(*given) -> bool:
            seen.append(askable())
            return real(*given)

        monkeypatch.setattr(pictures, "draw_step", draw_step)
        importer.import_file(library, hydrology, write_pdf(tmp_path / "springs.pdf", [long]))
        assert set(seen) == {before}
        assert askable() == (before[0] + 1, before[1] + 1)


def test_review_does_not_count_a_file_that_is_still_being_added(
    course: Course, serve: Serve, importing: Held, tmp_path: Path
):
    def files(reply: Reply) -> list[object]:
        result: Any = reply["result"]
        return [each["file"] for each in result["classes"][0]["topics"]]

    served = serve()
    add(served, importing, tmp_path / "springs.pdf", "A karst spring drains limestone.")
    served.send("review")
    during = served.next()
    importing.release.set()
    assert served.next()["id"] == "import"
    served.send("review")
    after = served.next()
    served.rest()

    assert files(during) == ["notes.pdf"]
    assert sorted(map(str, files(after))) == ["notes.pdf", "springs.pdf"]


@pytest.mark.parametrize("sent", ["rename-class", "import", "delete-class"])
def test_what_is_sent_after_a_question_waits_for_the_answer(
    sent: str, course: Course, serve: Serve, tmp_path: Path
):
    model = HeldModel()
    served = serve(lambda: model)
    served.send("ask", **QUESTION)
    assert model.started.wait(WAIT)

    rocks = str(write_pdf(tmp_path / "rocks.pdf", ["Basalt is igneous."]))
    served.send(sent, **HYDROLOGY, name="Water", files=[rocks])
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    model.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [("ask", True), (sent, True)]


def test_a_change_to_another_class_and_a_lookup_after_it_do_not_wait_for_an_answer(
    course: Course, serve: Serve
):
    model = HeldModel()
    served = serve(lambda: model)
    served.send("add-class", name="Geology")
    served.send("add-class", name="Biology")
    assert [served.next()["ok"], served.next()["ok"]] == [True, True]
    served.send("ask", **QUESTION)
    assert model.started.wait(WAIT)

    served.send("rename-class", **{"class": "Geology"}, name="Rocks")
    served.send("delete-class", **{"class": "Biology"})
    served.send("conversations", **HYDROLOGY)
    ahead = [served.next()["id"] for _ in range(3)]
    served.send("rename-class", **{"class": "Rocks"}, name="Hydrology")
    served.send("list")
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    model.release.set()

    assert ahead == ["rename-class", "delete-class", "conversations"]
    asked, refused, listed = served.rest()
    assert (asked["id"], asked["ok"], refused["ok"]) == ("ask", True, False)
    result = listed["result"]
    assert isinstance(result, dict)
    assert [each["name"] for each in result["classes"]] == ["Hydrology", "Rocks"]


def test_a_clean_up_waits_for_no_answer_that_waits_for_work_behind_it(
    course: Course, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """The answer waits for the rename, the rename for the import, and that for the clean-up."""
    monkeypatch.setattr(helper.usual, "clean_up", lambda *_: True)
    monkeypatch.setattr(helper.usual, "settle", lambda: None)
    monkeypatch.setattr(helper.usual, "current", lambda: course.path)
    monkeypatch.setattr(helper.usual, "left_beside", lambda: None)
    opening = Held()
    real = Helper._list

    def list_slowly(self: Helper, request: _Request, notices: io.StringIO) -> _Reply:
        opening.wait()
        return real(self, request, notices)

    monkeypatch.setattr(Helper, "_list", list_slowly)
    served = Served(course.path, StandInGeneration)
    served.helper._place = replace(served.helper._place, chosen=None)
    served.send("list")
    assert opening.started.wait(WAIT)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("import", **HYDROLOGY, files=[str(rocks)])
    served.send("rename-class", **HYDROLOGY, name="Water")
    served.send("ask", **{**QUESTION, "class": "Water"})
    served.send("stop-ask", target="nothing")
    assert served.next()["id"] == "stop-ask"
    opening.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [
        (op, True) for op in ("list", "import", "rename-class", "ask")
    ]


def test_a_review_overview_waiting_behind_an_answer_holds_no_change_up(
    course: Course, serve: Serve
):
    model = HeldModel()
    served = serve(lambda: model)
    served.send("ask", **QUESTION)
    assert model.started.wait(WAIT)
    served.send("review")
    served.send("add-class", name="Geology")
    served.send("review")
    served.send("rename-class", **{"class": "Geology"}, name="Rocks")

    ahead = [served.next()["id"] for _ in range(2)]
    model.release.set()

    assert ahead == ["add-class", "rename-class"]
    assert [each["id"] for each in served.rest()] == ["ask", "review", "review"]


@pytest.mark.parametrize("stopped_first", [True, False])
def test_a_question_stopped_before_its_turn_holds_no_change_up(
    course: Course, serve: Serve, stopped_first: bool
):
    with Library(course.path) as library:
        library.create_class("Geology")
    model = HeldModel()
    served = serve(lambda: model)
    served.send("ask", **QUESTION)
    assert model.started.wait(WAIT)
    served.send("review-start", **{"class": "Geology"})
    if stopped_first:
        served.send("stop-ask", target="review-start")
    served.send("rename-class", **{"class": "Geology"}, name="Rocks")
    if not stopped_first:
        served.send("stop-ask", target="review-start")

    ahead = {served.next()["id"] for _ in range(3)}
    model.release.set()

    assert ahead == {"review-start", "stop-ask", "rename-class"}
    assert [each["id"] for each in served.rest()] == ["ask"]


def test_quitting_ends_an_import_that_waits_for_an_answer_that_never_began(
    course: Course, serve: Serve, tmp_path: Path
):
    model = HeldModel()
    served = serve(lambda: model)
    served.send("ask", **QUESTION)
    assert model.started.wait(WAIT)
    served.send("ask", **QUESTION)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("import", **HYDROLOGY, files=[str(rocks)])
    served.send("quit")
    ends = time.monotonic() + WAIT
    while not served.helper._quitting and time.monotonic() < ends:
        time.sleep(0.01)
    model.release.set()

    served.thread.join(WAIT)

    assert not served.thread.is_alive()


def test_a_class_deleted_while_the_review_overview_is_made_is_left_out(
    course: Course, monkeypatch: pytest.MonkeyPatch
):
    with Library(course.path) as library:
        geology = library.create_class("Geology").id
    overviews = Library.review_overviews

    def then_deleted(self: Library, today: date) -> list[store.ReviewOverview]:
        found = overviews(self, today)
        with Library(course.path) as beside:
            beside.delete_class(geology)
        return found

    monkeypatch.setattr(Library, "review_overviews", then_deleted)
    served = Served(course.path, StandInGeneration)
    served.send("review")

    [reply] = served.rest()

    assert reply["ok"]
    assert [each["name"] for each in reply["result"]["classes"]] == ["Hydrology"]


def test_packing_the_library_waits_for_the_answer_and_for_nothing_that_went_ahead_of_it(
    course: Course, serve: Serve
):
    model = HeldModel()
    served = serve(lambda: model)
    served.send("ask", **QUESTION)
    assert model.started.wait(WAIT)
    served.send("add-class", name="Geology")
    served.send("pack")

    assert served.next()["id"] == "add-class"
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    model.release.set()

    assert [each["id"] for each in served.rest()] == ["ask", "pack"]


def test_a_question_waits_for_a_change_sent_before_it_and_not_for_the_import_sent_after_that(
    course: Course, serve: Serve, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    renaming, adding_files = hold(monkeypatch, "rename-class"), hold(monkeypatch, "import")
    served.send("rename-class")
    assert renaming.started.wait(WAIT)
    served.send("import")
    served.send("ask", **QUESTION)
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    renaming.release.set()

    assert [served.next()["id"], served.next()["id"]] == ["rename-class", "ask"]
    adding_files.release.set()
    assert [each["id"] for each in served.rest()] == ["import"]


def test_questions_are_answered_one_at_a_time_in_order(serve: Serve):
    model = HeldModel()
    served = serve(lambda: model)
    served.send("ask", **QUESTION)
    assert model.started.wait(WAIT)
    served.send("review")
    served.send("review-start", **HYDROLOGY)
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    model.release.set()

    assert [each["id"] for each in served.rest()] == ["ask", "review", "review-start"]


def test_a_question_waits_for_packing_that_has_begun_but_not_for_the_import_behind_it(
    course: Course, serve: Serve, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    packing = Held()
    monkeypatch.setattr(Library, "pack", lambda self, stop: packing.wait() or True)
    adding_files = hold(monkeypatch, "import")
    served.send("pack")
    assert packing.started.wait(WAIT)
    served.send("import")
    served.send("ask", **QUESTION)
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    packing.release.set()

    assert [served.next()["id"], served.next()["id"]] == ["pack", "ask"]
    adding_files.release.set()
    served.rest()


def test_an_answer_outlasts_a_large_file_that_is_being_saved(
    course: Course, serve: Serve, monkeypatch: pytest.MonkeyPatch
):
    """Saving a very large file can keep the library locked for longer than a lookup waits."""
    served = serve()
    saving = sqlite3.connect(course.path, isolation_level=None, check_same_thread=False)
    saving.execute("BEGIN EXCLUSIVE")
    served.send("ask", **QUESTION)
    time.sleep(6)
    saving.close()

    [answered] = served.rest()
    assert (answered["id"], answered["ok"]) == ("ask", True)
    assert questions_saved(course) == [1, 1]


@pytest.mark.parametrize("behind", ["ask", "rename-class"])
def test_quitting_drops_a_question_that_waits_and_saves_the_change_sent_after_it(
    behind: str, course: Course, serve: Serve, monkeypatch: pytest.MonkeyPatch
):
    asked: list[object] = []
    served = serve(lambda: asked.append(1) or StandInGeneration())
    held = hold(monkeypatch, behind)
    served.send(behind)
    assert held.started.wait(WAIT)
    served.send("guide", **QUESTION, move="hint", turns=[])
    served.send("add-class", name="Geology")
    served.send("quit")
    assert served.next()["id"] == "add-class"
    held.release.set()

    assert [each["id"] for each in served.rest()] == [behind]
    assert asked == []


@pytest.mark.parametrize("first", ["import", "answer"])
def test_quitting_ends_the_helper_with_an_import_an_answer_and_a_waiting_question_under_way(
    first: str, course: Course, serve: Serve, importing: Held, tmp_path: Path
):
    model = HeldModel()
    served = serve(lambda: model)
    add(served, importing, tmp_path / "springs.pdf", "Base flow feeds springs.")
    served.send("ask", **QUESTION)
    assert model.started.wait(WAIT)
    served.send("guide", **QUESTION, move="hint", turns=[])
    served.send("add-class", name="Geology")
    served.send("quit")
    assert served.next()["id"] == "add-class"

    ends = {"import": importing, "answer": model}
    ends.pop(first).release.set()
    done = served.next()
    ends.popitem()[1].release.set()

    assert (done["id"], done["ok"]) == ("import" if first == "import" else "ask", True)
    [last] = served.rest()
    assert {done["id"], last["id"]} == {"import", "ask"}
    assert last["ok"] is True


def test_a_change_refused_as_the_app_quits_waits_for_the_import_and_the_answer(
    course: Course, serve: Serve, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(helper, "SLOW_WORK_SECONDS_AT_QUIT", WAIT)
    model = HeldModel()
    served = serve(lambda: model)
    adding_files = hold(monkeypatch, "import")
    served.send("import", **HYDROLOGY, files=[])
    assert adding_files.started.wait(WAIT)
    served.send("ask", **{**QUESTION, "question": "What slows recharge of the water table?"})
    assert model.started.wait(WAIT)
    rename = Library.rename_class
    refusals = iter([LibraryError("The library is busy.")])

    def rename_class(*given):
        for refusal in refusals:
            raise refusal
        return rename(*given)

    monkeypatch.setattr(Library, "rename_class", rename_class)
    served.send("rename-class", **HYDROLOGY, name="Water")
    served.send("quit")
    adding_files.release.set()
    assert served.next()["id"] == "import"
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.5)
    model.release.set()

    replies = [(each["id"], each["ok"]) for each in served.rest()]
    assert replies == [("ask", True), ("rename-class", True)]


def test_a_review_begins_while_files_are_added(
    course: Course, serve: Serve, importing: Held, tmp_path: Path
):
    """The window says a review is being written then, and not that it waits for the files."""
    served = serve()
    add(served, importing, tmp_path / "springs.pdf", "Base flow feeds springs.")

    served.send("review-start", **HYDROLOGY)
    begun = served.next()

    assert not importing.release.is_set()
    importing.release.set()
    assert (begun["id"], begun["ok"]) == ("review-start", True)
    assert [(each["id"], each["ok"]) for each in served.rest()] == [("import", True)]
    assert len(due_now(course)) == 1


def test_an_answer_check_begins_and_can_be_stopped_while_files_are_added(
    course: Course, due: int, serve: Serve, importing: Held, tmp_path: Path
):
    model = EndableModel(RuntimeError("ended"))
    served = serve(lambda: model)
    add(served, importing, tmp_path / "springs.pdf", "Base flow feeds springs.")
    served.send("review-check", **HYDROLOGY, question=due, answer="groundwater")
    assert model.started.wait(WAIT)

    served.send("stop-ask", target="review-check")
    assert model.was_stopped()
    replies = {str(each["id"]): each for each in [served.next(), served.next()]}
    importing.release.set()

    assert replies["review-check"]["error_kind"] == "stopped"
    assert [(each["id"], each["ok"]) for each in served.rest()] == [("import", True)]
    assert due_now(course) == [due]


def test_stopping_the_import_leaves_an_answer_made_meanwhile_whole(
    course: Course, serve: Serve, importing: Held, tmp_path: Path
):
    model = HeldModel()
    served = serve(lambda: model)
    add(served, importing, tmp_path / "springs.pdf", "Base flow feeds springs.")
    served.send("ask", **QUESTION)
    assert model.started.wait(WAIT)
    served.send("stop-import", target="import")
    assert served.next()["id"] == "stop-import"
    importing.release.set()
    model.release.set()

    replies = {each["id"]: each for each in served.rest()}

    assert replies["ask"]["ok"] is True
    assert questions_saved(course) == [1, 1]
    with Library(course.path) as library:
        [kept] = library.list_documents(library.list_classes()[0].id)
        assert kept.filename == "notes.pdf"
        assert library.check() == []


def test_every_operation_that_asks_claude_has_the_thread_for_it():
    assert set(helper.ON_THE_ASKER) >= {*helper.ASKS, "check-answer"}
    assert set(helper.ON_THE_ASKER) == set(helper.READS_GO_AHEAD_OF) - {
        "import",
        "pictures",
        "pack",
    }


WHILE_FILES_ARE_ADDED: list[tuple[str, dict[str, object]]] = [
    ("add-class", {"name": "Botany"}),
    ("rename-class", {"class": "Geology", "name": "Rocks"}),
    ("delete-class", {"class": "Geology"}),
    ("rename-conversation", {**HYDROLOGY, "number": 1, "name": "Rivers"}),
    ("move-conversation", {**HYDROLOGY, "number": 1, "to": "Geology"}),
    ("delete-conversation", {**HYDROLOGY, "number": 1}),
    ("rename-file", {**HYDROLOGY, "name": "rivers.pdf"}),
    ("delete-file", HYDROLOGY),
]


def held_import(monkeypatch: pytest.MonkeyPatch) -> Held:
    held = Held()
    real = pictures.draw_step

    def draw_step(library: Library, document_id: str, filename: str) -> bool:
        held.wait()
        return real(library, document_id, filename)

    monkeypatch.setattr(pictures, "draw_step", draw_step)
    return held


def files_of(course: Course, name: str = "Hydrology") -> list[str]:
    with Library(course.path) as library:
        [target] = [each for each in library.list_classes() if each.name == name]
        return [each.filename for each in library.list_documents(target.id)]


@pytest.mark.parametrize(("op", "fields"), WHILE_FILES_ARE_ADDED, ids=lambda each: str(each)[:20])
def test_a_change_is_saved_while_files_are_added_and_what_is_sent_after_it_does_not_wait(
    op: str,
    fields: dict[str, object],
    course: Course,
    serve: Serve,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    """One rename used to put every later click and question behind the whole import."""
    served = serve()
    served.send("add-class", name="Geology")
    served.next()
    held = held_import(monkeypatch)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("import", **HYDROLOGY, files=[str(rocks)])
    assert held.started.wait(WAIT)

    served.send(op, **fields, **({"file": course.file_id} if op.endswith("-file") else {}))
    served.send("list")
    served.send("review")
    early = [served.next() for _ in range(3)]
    held.release.set()

    assert sorted((str(each["id"]), each["ok"]) for each in early) == sorted(
        [(op, True), ("list", True), ("review", True)]
    )
    assert [(each["id"], each["ok"]) for each in served.rest()] == [("import", True)]
    assert "rocks.pdf" in files_of(course)


@pytest.mark.parametrize("quits", [False, True])
@pytest.mark.parametrize("op", ["rename-class", "delete-class"])
def test_a_change_to_the_class_that_is_getting_files_waits_for_them_unless_the_app_quits(
    op: str,
    quits: bool,
    course: Course,
    serve: Serve,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    served = serve()
    held = held_import(monkeypatch)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("import", **HYDROLOGY, files=[str(rocks)])
    assert held.started.wait(WAIT)
    served.send(op, **HYDROLOGY, name="Water")
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.3)
    if quits:
        served.send("quit")
        assert (served.next()["id"], held.release.is_set()) == (op, False)
    held.release.set()

    assert [each["id"] for each in served.rest()] == (["import"] if quits else ["import", op])
    with Library(course.path) as library:
        assert [each.name for each in library.list_classes()] == (
            ["Water"] if op == "rename-class" else []
        )


def test_a_file_deleted_while_others_are_added_stays_deleted_when_it_comes_again_in_the_same_lot(
    course: Course, serve: Serve, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = held_import(monkeypatch)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("import", **HYDROLOGY, files=[str(rocks), str(tmp_path / "notes.pdf")])
    assert held.started.wait(WAIT)
    served.send("delete-file", **HYDROLOGY, file=course.file_id)
    assert (served.next()["id"], held.release.is_set()) == ("delete-file", False)
    held.release.set()
    assert served.next()["ok"] is True
    assert files_of(course) == ["rocks.pdf"]

    served.send("import", **HYDROLOGY, files=[str(tmp_path / "notes.pdf")])
    assert served.next()["ok"] is True
    served.rest()
    assert sorted(files_of(course)) == ["notes.pdf", "rocks.pdf"]


def test_deleting_the_file_that_is_being_added_waits_for_that_file_and_not_for_the_next(
    course: Course, serve: Serve, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    started: queue.Queue[str] = queue.Queue()
    go_on: queue.Queue[None] = queue.Queue()
    real = pictures.draw_step

    def draw_step(library: Library, document_id: str, filename: str) -> bool:
        if library.pages_without_pictures(document_id):
            started.put(document_id)
            go_on.get(timeout=WAIT)
        return real(library, document_id, filename)

    monkeypatch.setattr(pictures, "draw_step", draw_step)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    sand = write_pdf(tmp_path / "sand.pdf", ["Sand is worn quartz."])
    served.send("import", **HYDROLOGY, files=[str(rocks), str(sand)])
    first = started.get(timeout=WAIT)
    served.send("delete-file", **HYDROLOGY, file=first)
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.3)
    go_on.put(None)
    started.get(timeout=WAIT)
    assert (served.next()["id"], go_on.empty()) == ("delete-file", True)
    go_on.put(None)

    [imported] = served.rest()
    assert imported["ok"] is True
    assert sorted(files_of(course)) == ["notes.pdf", "sand.pdf"]


def test_a_page_with_no_picture_yet_is_never_drawn_beside_an_import_and_holds_no_change_up(
    course: Course, serve: Serve, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    course.forget_pictures()
    drawing_now = threading.Lock()
    real = pictures._draw

    def draw(*given):
        assert drawing_now.acquire(blocking=False)
        try:
            return real(*given)
        finally:
            drawing_now.release()

    monkeypatch.setattr(pictures, "_draw", draw)
    held = held_import(monkeypatch)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("import", **HYDROLOGY, files=[str(rocks)])
    assert held.started.wait(WAIT)
    served.send("page-picture", **course.reads()["page-picture"])
    served.send("add-class", name="Geology")
    assert (served.next()["id"], held.release.is_set()) == ("add-class", False)
    held.release.set()

    late = served.rest()
    assert [(each["id"], each["ok"]) for each in late] == [("import", True), ("page-picture", True)]
    assert picture(late[1]) is not None


def test_an_import_waits_for_the_change_sent_before_it(
    course: Course, serve: Serve, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = Held()
    create = Library.create_class

    def create_class(*given):
        held.wait()
        return create(*given)

    monkeypatch.setattr(Library, "create_class", create_class)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("add-class", name="Geology")
    served.send("import", **{"class": "Geology"}, files=[str(rocks)])
    assert held.started.wait(WAIT)
    held.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [
        ("add-class", True),
        ("import", True),
    ]
    assert files_of(course, "Geology") == ["rocks.pdf"]


def test_files_never_go_to_a_class_made_after_they_were_sent(
    course: Course, serve: Serve, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    served.send("add-class", name="Geology")
    served.next()
    held = hold(monkeypatch, "pictures")
    served.send("pictures")
    assert held.started.wait(WAIT)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("delete-class", **{"class": "Geology"})
    served.send("import", **{"class": "Geology"}, files=[str(rocks)])
    served.send("add-class", name="Geology")
    early = [served.next() for _ in range(2)]
    held.release.set()

    assert [(each["id"], each["ok"]) for each in early] == [
        ("delete-class", True),
        ("add-class", True),
    ]
    assert files_of(course, "Geology") == []
    [refused] = [each for each in served.rest() if each["id"] == "import"]
    assert (refused["ok"], refused["error"]) == (
        False,
        "The class Geology no longer exists. It may have been renamed or deleted.",
    )
    assert files_of(course, "Geology") == []


@pytest.mark.parametrize("change", ["renamed", "deleted"])
def test_files_that_wait_go_to_the_class_they_were_sent_to_whatever_another_window_does(
    change: str,
    course: Course,
    serve: Serve,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    served = serve()
    held = hold(monkeypatch, "pictures")
    served.send("pictures")
    assert held.started.wait(WAIT)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("import", **HYDROLOGY, files=[str(rocks)])
    served.send("add-class", name="Botany")
    assert served.next()["id"] == "add-class"
    with Library(course.path) as elsewhere:
        [hydrology] = [each for each in elsewhere.list_classes() if each.name == "Hydrology"]
        if change == "renamed":
            elsewhere.rename_class(hydrology.id, "Water")
        else:
            elsewhere.delete_class(hydrology.id)
        elsewhere.create_class("Hydrology")
    held.release.set()

    [imported] = [each for each in served.rest() if each["id"] == "import"]
    assert files_of(course) == []
    if change == "renamed":
        assert (imported["ok"], cast(Any, imported["result"])["class"]) == (True, "Water")
        assert files_of(course, "Water") == ["notes.pdf", "rocks.pdf"]
    else:
        assert (imported["ok"], imported["error"]) == (False, store.CLASS_GONE)


def test_files_go_to_a_class_renamed_by_a_change_that_still_waits(
    course: Course, serve: Serve, tmp_path: Path
):
    model = HeldModel()
    served = serve(lambda: model)
    served.send("ask", **HYDROLOGY, question="What feeds base flow?")
    assert model.started.wait(WAIT)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("rename-class", **HYDROLOGY, name="Water")
    served.send("import", **{"class": "Water"}, files=[str(rocks)])
    served.send("add-class", name="Hydrology")
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.3)
    model.release.set()

    assert all(each["ok"] for each in served.rest())
    assert files_of(course, "Water") == ["notes.pdf", "rocks.pdf"]
    assert files_of(course) == []


def test_a_change_under_way_as_the_app_quits_holds_the_next_back_until_it_is_done_and_no_longer(
    course: Course, serve: Serve, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """The app ends an import that takes too long, so what waited for its end would be lost."""
    served = serve()
    importing = hold(monkeypatch, "import")
    served.send("import", **HYDROLOGY, files=[])
    assert importing.started.wait(WAIT)
    held = Held()
    rename = Library.rename_conversation

    def rename_conversation(*given):
        held.wait()
        return rename(*given)

    monkeypatch.setattr(Library, "rename_conversation", rename_conversation)
    served.send("rename-conversation", **HYDROLOGY, number=1, name="Rivers")
    assert held.started.wait(WAIT)
    served.send("delete-class", **HYDROLOGY)
    served.send("quit")
    with pytest.raises(queue.Empty):
        served.replies.get(timeout=0.3)
    held.release.set()

    assert [served.next()["id"] for _ in range(2)] == ["rename-conversation", "delete-class"]
    importing.release.set()
    assert [each["id"] for each in served.rest()] == ["import"]
    with Library(course.path) as library:
        assert library.list_classes() == []


def test_a_file_added_again_right_after_it_was_deleted_is_added(
    course: Course, serve: Serve, tmp_path: Path
):
    """The window sends both together when files are added while a delete can still be undone."""
    served = serve()
    served.send("delete-file", **HYDROLOGY, file=course.file_id)
    served.send("import", **HYDROLOGY, files=[str(tmp_path / "notes.pdf")])

    deleted, imported = served.rest()
    assert (deleted["ok"], imported["ok"]) == (True, True)
    assert files_of(course) == ["notes.pdf"]


def test_a_file_deleted_during_one_import_and_added_again_by_a_later_one_is_added(
    course: Course, serve: Serve, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    held = held_import(monkeypatch)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    notes = str(tmp_path / "notes.pdf")
    served.send("import", **HYDROLOGY, files=[str(rocks), notes])
    assert held.started.wait(WAIT)
    served.send("delete-file", **HYDROLOGY, file=course.file_id)
    assert served.next()["id"] == "delete-file"
    again = {"id": "again", "op": "import", **HYDROLOGY, "files": [notes]}
    served.lines.put(json.dumps(again).encode())
    held.release.set()

    assert [(each["id"], each["ok"]) for each in served.rest()] == [
        ("import", True),
        ("again", True),
    ]
    assert files_of(course) == ["notes.pdf", "rocks.pdf"]


def test_a_file_is_listed_only_once_it_can_be_asked_about(
    course: Course, serve: Serve, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """The window opens a new class for questions as soon as its first file is listed."""

    def listed() -> list[str]:
        served.send("list")
        result: Any = served.next()["result"]
        return [each["filename"] for each in result["classes"][0]["files"]]

    served = serve()
    held = held_import(monkeypatch)
    rocks = write_pdf(tmp_path / "rocks.pdf", ["Basalt is an igneous rock."])
    served.send("import", **HYDROLOGY, files=[str(rocks)])
    assert held.started.wait(WAIT)
    assert files_of(course) == ["notes.pdf", "rocks.pdf"]
    assert listed() == ["notes.pdf"]
    held.release.set()

    assert served.next()["id"] == "import"
    assert listed() == ["notes.pdf", "rocks.pdf"]


@contextlib.contextmanager
def nothing_can_be_saved(path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Another program writes to the library for longer than the helper waits for it."""
    with monkeypatch.context() as patience:
        patience.setattr(helper, "SECONDS_FOR_AN_IMPORT_TO_SAVE", 0.1)
        patience.setattr(Helper, "_patience", lambda self: 0.1)
        with contextlib.closing(sqlite3.connect(path, isolation_level=None)) as other:
            other.execute("BEGIN IMMEDIATE")
            yield
            other.execute("ROLLBACK")


def ask_unsaved(served: Served, question: str, **fields: object) -> dict[str, Any]:
    served.send("ask", **{"class": "Hydrology", "question": question, **fields})
    asked: Any = served.next()
    assert (asked["ok"], "were not saved" in asked["error"]) == (False, True)
    return asked["result"]


def save_answer(served: Served, answer: object, **fields: object) -> Reply:
    served.send("save-answer", **{**HYDROLOGY, "conversation": None, "answer": answer, **fields})
    return served.next()


def chats_in(path: Path, name: str) -> dict[int, list[Exchange]]:
    with Library(path) as library:
        found = next(each for each in library.list_classes() if each.name == name)
        chats = library.list_conversations(found.id)
        return {each.number: library.conversation(found.id, each.number) for each in chats}


@pytest.mark.parametrize("mode", ["answer", "example"])
def test_an_answer_that_could_not_be_saved_is_saved_later_as_it_was_without_asking_again(
    mode: str, course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    asks: list[int] = []

    def generator() -> Generation:
        asks.append(1)
        return StandInGeneration()

    served = serve(generator)
    with nothing_can_be_saved(course.path, monkeypatch):
        shown = ask_unsaved(served, "What feeds base flow?", mode=mode)
        still: Any = save_answer(served, shown["unsaved"])
        assert (still["ok"], "were not saved" in still["error"]) == (False, True)
        assert "error_kind" not in still
    asked = len(asks)

    saved: Any = save_answer(served, shown["unsaved"])
    assert (saved["ok"], saved["result"]) == (True, {**HYDROLOGY, "conversation": 2})
    again = save_answer(served, shown["unsaved"])
    assert (again["ok"], again["error_kind"]) == (False, "answer-gone")
    served.send("show", **HYDROLOGY, number=2)
    reopened: Any = served.next()
    [exchange] = reopened["result"]["exchanges"]
    assert {name: exchange[name] for name in ("question", "answer", "citations", "example")} == {
        name: shown[name] for name in ("question", "answer", "citations", "example")
    }
    assert len(asks) == asked
    assert served.rest() == []


def test_two_unsaved_answers_of_one_new_chat_go_into_one_chat_after_its_class_was_renamed(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    with nothing_can_be_saved(course.path, monkeypatch):
        first = ask_unsaved(served, "What feeds base flow?")
        second = ask_unsaved(served, "What slows the recharge?")
    served.send("rename-class", **HYDROLOGY, name="Rivers")
    assert served.next()["ok"] is True

    kept: Any = save_answer(served, second["unsaved"])
    assert kept["result"] == {"class": "Rivers", "conversation": 2}
    other: Any = save_answer(served, first["unsaved"], conversation=2)
    assert other["result"] == {"class": "Rivers", "conversation": 2}
    served.rest()
    questions = [each.question for each in chats_in(course.path, "Rivers")[2]]
    assert questions == ["What slows the recharge?", "What feeds base flow?"]


def test_an_unsaved_answer_follows_its_chat_to_another_class(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    with nothing_can_be_saved(course.path, monkeypatch):
        shown = ask_unsaved(served, "What slows the recharge?", conversation=1)
    served.send("add-class", name="Geology")
    served.send("move-conversation", **HYDROLOGY, number=1, to="Geology")
    assert [served.next()["ok"], served.next()["ok"]] == [True, True]

    saved: Any = save_answer(served, shown["unsaved"], **{"class": "Geology", "conversation": 1})
    assert saved["result"] == {"class": "Geology", "conversation": 1}
    served.rest()
    assert len(chats_in(course.path, "Geology")[1]) == 2


@pytest.mark.parametrize("gone", ["chat", "class"])
def test_an_answer_whose_chat_or_class_is_gone_is_saved_nowhere_and_says_so(
    gone: str, course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    served = serve()
    with nothing_can_be_saved(course.path, monkeypatch):
        shown = ask_unsaved(
            served, "What slows the recharge?", conversation=1 if gone == "chat" else None
        )
    if gone == "chat":
        served.send("delete-conversation", **HYDROLOGY, number=1)
        assert served.next()["ok"] is True
    else:
        served.send("delete-class", **HYDROLOGY)
        served.send("add-class", name="Hydrology")
        assert [served.next()["ok"], served.next()["ok"]] == [True, True]

    lost: Any = save_answer(served, shown["unsaved"], conversation=1 if gone == "chat" else None)
    assert (lost["ok"], lost["error_kind"]) == (False, "chat-gone")
    assert lost["error"].startswith(f"That {gone} is no longer in ")
    served.rest()
    assert chats_in(course.path, "Hydrology") == {}


def test_only_the_last_unsaved_answers_are_kept_and_an_older_one_says_to_ask_again(
    course: Course, serve: Callable[..., Served], monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(helper, "MOST_UNSAVED_ANSWERS", 2)
    served = serve()
    with nothing_can_be_saved(course.path, monkeypatch):
        kept = [ask_unsaved(served, "What feeds base flow?")["unsaved"] for _ in range(3)]
    replies = [save_answer(served, each) for each in kept]
    assert [each["ok"] for each in replies] == [False, True, True]
    assert (replies[0]["error_kind"], replies[0]["error"]) == ("answer-gone", helper.NOT_KEPT)
    served.rest()


@pytest.mark.parametrize("can_save", [True, False])
def test_an_answer_saved_just_before_the_quit_is_saved_whole_and_once_or_not_at_all(
    can_save: bool,
    course: Course,
    serve: Callable[..., Served],
    monkeypatch: pytest.MonkeyPatch,
):
    model = HeldModel()
    model.release.set()
    served = serve(lambda: model)
    with nothing_can_be_saved(course.path, monkeypatch):
        shown = ask_unsaved(served, "What feeds base flow?")
        model.release.clear()
        model.started.clear()
        served.send("guide", **HYDROLOGY, question="What slows it?", move="next", turns=[])
        assert model.started.wait(WAIT)
        if not can_save:
            served.send("save-answer", **HYDROLOGY, conversation=None, answer=shown["unsaved"])
            served.send("quit")
            model.release.set()
            ended = served.rest()
    if can_save:
        served.send("save-answer", **HYDROLOGY, conversation=None, answer=shown["unsaved"])
        served.send("quit")
        first = served.next()
        model.release.set()
        ended = [first, *served.rest()]

    assert [each["ok"] for each in ended if each["id"] == "save-answer"] == [can_save]
    chats = chats_in(course.path, "Hydrology")
    assert [len(chats[number]) for number in sorted(chats)] == ([1, 1] if can_save else [1])
    if can_save:
        assert len(chats[2][0].citations) == len(shown["citations"]) > 0
