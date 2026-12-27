from __future__ import annotations

import argparse
import base64
import functools
import io
import json
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import uuid
from collections.abc import Callable, Collection, Sequence
from concurrent.futures import CancelledError, Future, ThreadPoolExecutor, wait
from contextlib import AbstractContextManager, ExitStack, suppress
from dataclasses import dataclass, field, replace
from datetime import date, datetime
from pathlib import Path
from typing import BinaryIO, TextIO, assert_never

from gct.contracts import SLIDE_TEXT, SPEAKER_NOTES
from gct.grounder.answer import Failed, Grounded, IntegrityFlagged, Partial, Refusal
from gct.grounder.example import MADE_UP, check_answer
from gct.grounder.guide import MOVES, GuideHint, Move, Turn
from gct.ingest.chunk import CHUNK_OVERLAP_WORDS, CHUNK_SIZE_WORDS
from gct.ingest.drawn import PagePicture
from gct.ingest.parse import NOTES_HEADING, split_slide
from gct.library import adding, cli, course_map, pictures, previews, usual
from gct.library.ask import (
    ERROR_KIND_REWRITE_UNUSABLE,
    AskResult,
    ExampleAsked,
    ask_example,
    example_exchange,
    exchange,
    saved_citations,
)
from gct.library.guided import guided_step
from gct.library.store import (
    FILE_GONE,
    Document,
    Exchange,
    Library,
    LibraryClass,
    LibraryError,
    Passage,
    ReviewQuestion,
    ReviewsComing,
    ReviewScope,
    SavedCitation,
    SavedFile,
    UnknownClassError,
    UnknownConversationError,
    UnknownDocumentError,
    UnknownPassageError,
)
from gct.providers.active import CLAUDE
from gct.providers.base import Generation, Sign, TellSign
from gct.providers.claude import (
    PART_MISSING,
    WINDOW_NOT_SIGNED_IN,
    ClaudeNotInstalledError,
    ClaudeNotSignedInError,
    SignInState,
    claude_program,
    sdk_installed,
    signed_in_state,
)
from gct.review import session
from gct.review.check import Unchecked
from gct.review.schedule import DAILY_QUESTIONS, estimated_minutes
from gct.search import meaning, model, pages
from gct.text_forms import storable

Message = dict[str, object]
SIGNED_OUT = "claude-signed-out"
STOPPED = "stopped"
NOT_FOUND_YET = "not-found-yet"
ANSWER_GONE = "answer-gone"
CHAT_GONE = "chat-gone"
STOPPED_ASKING = "This was stopped before it was finished, and nothing was saved."
MOST_UNSAVED_ANSWERS = 20
NOT_KEPT = "Fathom no longer has this answer, so it cannot be saved. Ask again to get a new one."
ASKS = (
    "ask",
    "guide",
    "check-answer",
    "review-start",
    "review-more",
    "review-check",
    "review-add",
)
UNCLEAR_FOLLOW_UP = (
    "Fathom could not tell what this follow-up is about, so nothing was searched or saved. "
    "Ask it as a full question by itself, without words like \u201cit\u201d or \u201cthat\u201d."
)
QUIET_SECONDS = 3.0
UNFINISHED = (
    "Something went wrong and this was not finished. "
    "Try again, and if it keeps happening, quit Fathom and open it again."
)
READS = (
    "list",
    "conversations",
    "questions",
    "find-pages",
    "show",
    "source",
    "map",
    "thumbnails",
    "page-picture",
    "preview",
    "page",
)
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
ON_THE_ASKER = (
    "ask",
    "guide",
    "check-answer",
    "review-start",
    "review-more",
    "review-check",
    "review-add",
    "review",
)
SECONDS_FOR_AN_IMPORT_TO_SAVE = 60.0
IN_THE_BACKGROUND = ("pictures", "pack")
LONG_WORK = ("import", *IN_THE_BACKGROUND)
WAITS_FOR_IMPORTS_TO_ITS_CLASS = ("rename-class", "delete-class")
SECONDS_BETWEEN_LOOKS = 0.05
MOST_THUMBNAILS = 24
THUMBNAIL_WIDTH = 240
COVER_LENGTH = 240
NOT_STARTED = "Not added: stopped before this file."
CHAT_NOT_MOVED = "Not deleted: a chat could not be moved out of this class first."
STOPPED_READING = "Not added: stopped while reading this file."
THREAD_SWITCH_SECONDS_AT_QUIT = 0.0001
SLOW_WORK_SECONDS_AT_QUIT = 0.25
PASSAGE_STRIDE = CHUNK_SIZE_WORDS - CHUNK_OVERLAP_WORDS
_BRACKETED = re.compile(r"\[(?:S(?P<ordinal>\d+)|[0-9]+)\]")


class _BadRequest(Exception):
    pass


class _StoppedReading(Exception):
    pass


class _StoppedSearching(Exception):
    pass


@dataclass
class _Reply:
    ok: bool = True
    result: Message = field(default_factory=dict)
    error: str | None = None
    error_kind: str | None = None


@dataclass
class _Asked:
    begun: bool = False
    stopped: bool = False
    model: cli._Watched | None = None
    answered: Future[None] | None = None


@dataclass(frozen=True)
class _Unsaved:
    class_id: str
    exchange: Exchange


@dataclass(frozen=True)
class _Request:
    id: str | int
    fields: dict[str, object]

    def text(self, name: str) -> str:
        value = self.fields.get(name)
        if not isinstance(value, str):
            raise _BadRequest(f"This request needs {name!r} as text.")
        return value

    def texts(self, name: str) -> list[str]:
        value = self.fields.get(name)
        if (
            not isinstance(value, list)
            or not value
            or not all(isinstance(each, str) for each in value)
        ):
            raise _BadRequest(f"This request needs {name!r} as a list of one or more paths.")
        return [str(each) for each in value]

    def optional_texts(self, name: str) -> list[str] | None:
        value = self.fields.get(name)
        if value is None:
            return None
        if not isinstance(value, list) or not all(isinstance(each, str) for each in value):
            raise _BadRequest(f"This request needs {name!r} as a list of file IDs.")
        return [str(each) for each in value]

    def mode(self) -> str:
        value = self.fields.get("mode", "answer")
        if value not in ("answer", "example", "practice"):
            raise _BadRequest("This request needs 'mode' to be answer, example or practice.")
        return str(value)

    def choice(self, name: str, allowed: tuple[str, ...]) -> str:
        value = self.fields.get(name)
        if not isinstance(value, str) or value not in allowed:
            raise _BadRequest(f"This request needs {name!r} to be one of {', '.join(allowed)}.")
        return value

    def turns(self, name: str) -> list[Turn]:
        value = self.fields.get(name)
        if not isinstance(value, list):
            raise _BadRequest(f"This request needs {name!r} as a list of earlier steps.")
        found: list[Turn] = []
        for each in value:
            said = each.get("said") if isinstance(each, dict) else None
            if not (
                isinstance(each, dict)
                and isinstance(each.get("hint"), str)
                and isinstance(each.get("question"), str)
                and (said is None or isinstance(said, str))
            ):
                raise _BadRequest(
                    f"Each of the {name!r} needs a hint, a question and what was said."
                )
            found.append(Turn(hint=each["hint"], question=each["question"], said=said))
        return found

    def numbers(self, name: str, *, most: int) -> list[int]:
        value = self.fields.get(name)
        if (
            not isinstance(value, list)
            or not all(isinstance(each, int) and not isinstance(each, bool) for each in value)
            or any(each < 1 for each in value)
            or len(value) > most
        ):
            raise _BadRequest(
                f"This request needs {name!r} as a list of at most {most} whole numbers from 1 up."
            )
        return [int(each) for each in value]

    def document_id(self) -> str | None:
        if "document_id" not in self.fields:
            return None
        identifier = self.text("document_id")
        if not identifier.strip():
            raise _BadRequest("This request needs a non-empty document ID.")
        return identifier

    def target(self, what: str) -> str | int:
        value = self.fields.get("target")
        if isinstance(value, bool) or not isinstance(value, str | int):
            raise _BadRequest(f"This request needs 'target' as the id of the {what} to stop.")
        return value

    def review_scope(self) -> ReviewScope | None:
        document_id = self.document_id()
        filename, first, last = (
            self.fields.get(name) for name in ("file", "first_page", "last_page")
        )
        if document_id is None and filename is None and first is None and last is None:
            return None
        if (
            isinstance(filename, str)
            and isinstance(first, int)
            and not isinstance(first, bool)
            and isinstance(last, int)
            and not isinstance(last, bool)
            and 1 <= first <= last
        ):
            return ReviewScope(filename, first, last, document_id)
        raise _BadRequest(
            "This request needs 'file' as text with 'first_page' and 'last_page' as whole "
            "numbers from 1 up, the first no later than the last, or none of the three."
        )

    def number_or_none(self, name: str) -> int | None:
        return None if self.fields.get(name) is None else self.number(name)

    def number(self, name: str) -> int:
        value = self.fields.get(name)
        if isinstance(value, bool) or not isinstance(value, int) or value < 1:
            raise _BadRequest(f"This request needs {name!r} as a whole number from 1 up.")
        return value

    def classes_named(self) -> set[str]:
        given = [self.fields.get("class"), self.fields.get("to")]
        if self.fields.get("op") in ("add-class", "rename-class"):
            given.append(self.fields.get("name"))
        return {_class_name(name) for name in given if isinstance(name, str)}


def _class_name(given: object) -> str:
    return given.strip().casefold() if isinstance(given, str) else ""


def _next(coming: ReviewsComing, today: date) -> Message | None:
    if coming.next_on is None:
        return None
    return {
        "date": coming.next_on.isoformat(),
        "label": _next_label(coming.next_on, today),
        "count": coming.next_count,
    }


def _next_label(day: date, today: date) -> str:
    ahead = (day - today).days
    if ahead <= 0:
        return "today"
    if ahead == 1:
        return "tomorrow"
    if ahead <= 6:
        return day.strftime("%A")
    return f"in {ahead} days"


def _alike(name: object) -> str:
    return name.strip().casefold() if isinstance(name, str) else ""


@dataclass
class _Change:
    line: bytes
    waits_for: Sequence[Future[None]]
    begun: bool = False
    done: threading.Event = field(default_factory=threading.Event)


class _NotFoundYet(cli._Stop):
    pass


@dataclass(frozen=True)
class _Searched:
    class_name: str
    files: list[str] | None
    some_still_being_added: bool

    def refuse_unfinished(self, result: object) -> None:
        if self.some_still_being_added and isinstance(result, Refusal):
            raise _NotFoundYet(
                f"Not found in the files that are already in {self.class_name}. "
                "Some files are still being added, so ask again once they are in."
            )

    def with_true_gaps(self, saved: Exchange) -> Exchange:
        if not self.some_still_being_added:
            return saved
        gaps = tuple(f"{gap} (some files were still being added)" for gap in saved.gaps)
        return replace(saved, gaps=gaps)

    def notice(self, given: str | None) -> str | None:
        if not self.some_still_being_added:
            return given
        added = (
            f"Some files were still being added to {self.class_name}, "
            "so this may not use all of them."
        )
        return added if given is None else f"{given} {added}"


def _its_turn() -> None:
    return None


def _answers_before(
    change: _Request, answers: Sequence[tuple[Future[None], _Request]]
) -> list[Future[None]]:
    named = change.classes_named()
    return [
        answered
        for answered, request in answers
        if request.classes_named() and (not named or named & request.classes_named())
    ]


def _wait_even_if_cancelled(answers: Sequence[Future[None]]) -> None:
    for each in answers:
        with suppress(CancelledError):
            each.result()


def _imports_before(
    change: _Request, imports: Sequence[tuple[Future[None], _Request]]
) -> list[Future[None]]:
    if change.fields.get("op") not in (*WAITS_FOR_IMPORTS_TO_ITS_CLASS, "check"):
        return []
    named = change.classes_named()
    return [
        adding_files
        for adding_files, request in imports
        if not named or named & request.classes_named()
    ]


def _claude_answers() -> bool:
    try:
        return cli.provider() == CLAUDE
    except cli._Stop:
        return False


def checked_claude_state() -> SignInState | None:
    return signed_in_state(claude_program()) if _claude_answers() else None


def _load_claude() -> None:
    if _claude_answers():
        sdk_installed()


def _failed_answer(model: cli._Watched, error: str) -> _Reply:
    signed_out = isinstance(model.failure, ClaudeNotSignedInError)
    return _Reply(ok=False, error=error, error_kind=SIGNED_OUT if signed_out else None)


def _stopped_asking() -> _Reply:
    return _Reply(ok=False, error=STOPPED_ASKING, error_kind=STOPPED)


class Helper:
    def __init__(
        self,
        place: cli._Place,
        generator: Callable[[], Generation],
        send: Callable[[str], None],
        clock: Callable[[], datetime] = cli.now,
        opener: Callable[[Path, bool], None] | None = None,
        *,
        claude_state: Callable[[], SignInState | None] = checked_claude_state,
    ) -> None:
        self._place = place
        self._opener = _open_on_the_mac if opener is None else opener
        self._generator = generator
        self._write = send
        self._clock = clock
        self._claude_state = claude_state
        self._search_problem = functools.cache(model.problem)
        self._pages = pages.PageFinder()
        self._declined: set[str] = set()
        self._unusable: list[str] = []
        self._quitting = False
        self._started_quiet_work = False
        self._writing = threading.Lock()
        self._stopping = threading.Lock()
        self._tidying = threading.Lock()
        self._drawing = threading.Lock()
        self._pending: set[str | int] = set()
        self._stops: set[str | int] = set()
        self._asks: dict[str | int, _Asked] = {}
        self._imports: dict[str | int, str] = {}
        self._goes_to: dict[str | int, tuple[Future[LibraryClass], io.StringIO]] = {}
        self._sent_during: dict[str | int, frozenset[str | int]] = {}
        self._deleted: dict[str, dict[str, tuple[Document, frozenset[str | int]]]] = {}
        self._unsaved: dict[str, _Unsaved] = {}
        self._ending = False
        self._answering: list[Future[None]] = []
        self._outline: (
            tuple[
                tuple[list[tuple[str, str]], dict[str, dict[int, str]]],
                course_map.CourseMap,
            ]
            | None
        ) = None

    def serve(self, lines: BinaryIO) -> None:
        with (
            ThreadPoolExecutor(max_workers=1) as adder,
            ThreadPoolExecutor(max_workers=1) as worker,
            ThreadPoolExecutor(max_workers=1, initializer=pictures.never_draw_here) as asker,
            ThreadPoolExecutor(max_workers=1) as checker,
            ThreadPoolExecutor(max_workers=1, initializer=pictures.never_draw_here) as reader,
        ):
            checker.submit(previews.clear_old)
            asked: queue.SimpleQueue[bool] = queue.SimpleQueue()
            threading.Thread(
                target=self._load_claude_when_quiet, args=(asked,), daemon=True
            ).start()
            reads_wait_for: Future[None] | None = None
            changes: list[_Change] = []
            imports: list[tuple[Future[None], _Request]] = []
            answers: list[tuple[Future[None], _Request]] = []
            for line in lines:
                if not line.strip():
                    continue
                try:
                    parsed: _Request | None = _parsed(line)
                except Exception:
                    parsed = None
                if parsed is None or parsed.fields.get("op") not in IN_THE_BACKGROUND:
                    asked.put(True)
                if parsed is not None and parsed.fields.get("op") == "quit":
                    self._save_waiting_changes(adder, worker, asker, reader, changes)
                    break
                if parsed is not None and parsed.fields.get("op") == "stop-import":
                    self._stop_import(parsed)
                    continue
                if parsed is not None and parsed.fields.get("op") == "stop-ask":
                    self._stop_ask(parsed)
                    continue
                if parsed is not None and parsed.fields.get("op") == "library-file":
                    self._answer_aside(self._library_file, parsed)
                    continue
                if parsed is not None and parsed.fields.get("op") == "status":
                    checker.submit(self._answer_aside, self._status, parsed)
                    continue
                op = None if parsed is None else parsed.fields.get("op")
                if parsed is not None and op not in IN_THE_BACKGROUND:
                    with self._stopping:
                        self._pending.add(parsed.id)
                        if op in ASKS:
                            self._asks[parsed.id] = _Asked()
                        if op == "import":
                            self._imports[parsed.id] = _alike(parsed.fields.get("class"))
                        if op == "delete-file":
                            self._sent_during[parsed.id] = frozenset(self._imports)
                may_read_now = reads_wait_for is not None and reads_wait_for.done()
                imports = [each for each in imports if not each[0].done()]
                answers = [each for each in answers if not each[0].done()]
                self._answering = [answered for answered, _ in answers]
                under_way = [adding_files for adding_files, _ in imports]
                is_change = parsed is not None and op not in READS + READS_GO_AHEAD_OF
                if parsed is not None and is_change:
                    change = _Change(
                        line,
                        [*_imports_before(parsed, imports), *_answers_before(parsed, answers)],
                    )
                    changes.append(change)
                    sent = worker.submit(self._change, change)
                elif parsed is not None and op in LONG_WORK:
                    if op == "import" and reads_wait_for is not None:
                        sent = self._import_after_what_was_sent(worker, adder, line, parsed)
                    else:
                        sent = self._after_what_was_sent(worker, adder, line)
                    if op == "import":
                        imports.append((sent, parsed))
                    if reads_wait_for is None:
                        worker.submit(sent.result)
                elif parsed is not None and op in ON_THE_ASKER and reads_wait_for is not None:
                    answered = asker.submit(self._answer_after, reads_wait_for, line)
                    answers.append((answered, parsed))
                    with self._stopping:
                        if parsed.id in self._asks:
                            self._asks[parsed.id].answered = answered
                    self._answering = [*self._answering, answered]
                    continue
                elif parsed is not None and op in READS and reads_wait_for is not None:
                    read = reader.submit(self._read, parsed) if may_read_now else None
                    worker.submit(self._finish_read, read, line, under_way, adder)
                    continue
                else:
                    sent = worker.submit(self.handle, line)
                if reads_wait_for is None and self._place.chosen is None:
                    self._clean_up_after_what_was_sent(worker, adder)
                if is_change or reads_wait_for is None:
                    reads_wait_for = sent
            asked.put(False)
            with self._stopping:
                self._ending = True

    def _load_claude_when_quiet(self, asked: queue.SimpleQueue[bool]) -> None:
        quiet = False
        while not quiet or self._someone_waits():
            try:
                quiet = False
                if not asked.get(timeout=QUIET_SECONDS):
                    return
            except queue.Empty:
                quiet = True
        _load_claude()

    def _stop_import(self, request: _Request) -> None:
        reply = _Reply()
        try:
            target = request.target("import")
            with self._stopping:
                running = target in self._pending
                if running:
                    self._stops.add(target)
            reply = _Reply(result={"target": target, "stopping": running})
        except _BadRequest as exc:
            reply = _Reply(ok=False, error=str(exc))
        self._reply_to(request.id, reply, io.StringIO())

    def _stop_ask(self, request: _Request) -> None:
        try:
            target = request.target("question")
        except _BadRequest as exc:
            self._reply_to(request.id, _Reply(ok=False, error=str(exc)), io.StringIO())
            return
        with self._stopping:
            asked = self._asks.get(target)
            waiting = asked is not None and not asked.begun and not asked.stopped
            if asked is not None:
                asked.stopped = True
            if waiting:
                self._pending.discard(target)
            model = None if asked is None else asked.model
            if waiting and asked is not None and asked.answered and asked.answered.cancel():
                del self._asks[target]
        if model is not None:
            model.stop()
        if waiting:
            self._reply_to(target, _stopped_asking(), io.StringIO())
        reply = _Reply(result={"target": target, "stopping": asked is not None})
        self._reply_to(request.id, reply, io.StringIO())

    def _begins(self, request: str | int) -> bool:
        with self._stopping:
            asked = self._asks.get(request)
            if asked is None:
                return True
            if asked.stopped:
                del self._asks[request]
                return False
            asked.begun = True
            return True

    def _model_for(self, request: _Request) -> cli._Watched:
        model = self._watched()
        if request.fields.get("op") in ("ask", "guide"):
            model.tell(self._signs(request))
        with self._stopping:
            asked = self._asks.get(request.id)
            if asked is not None:
                asked.model = model
            stopped = asked is not None and asked.stopped
        if stopped:
            model.stop()
        return model

    def _failed_asking(self, request: _Request, model: cli._Watched, error: str) -> _Reply:
        return self._unless_stopped(request, _failed_answer(model, error))

    def _unless_stopped(self, request: _Request, failed: _Reply) -> _Reply:
        return _stopped_asking() if self._asking_stopped(request) else failed

    def _asking_stopped(self, request: _Request) -> bool:
        with self._stopping:
            asked = self._asks.get(request.id)
            return asked is not None and asked.stopped

    def _while_wanted(self, request: _Request) -> Callable[[], None]:
        def check() -> None:
            if self._quitting or self._asking_stopped(request):
                raise _StoppedSearching

        return check

    def _failed_review(self, request: _Request, model: cli._Watched, exc: Exception) -> _Reply:
        if isinstance(exc, LibraryError) or model.failure is None:
            raise exc
        return self._failed_asking(request, model, _said(model.failure))

    def _answer_after(self, change: Future[None], line: bytes) -> None:
        try:
            change.result()
        except CancelledError:
            return
        with self._tidying:
            pass
        if not self._quitting:
            self.handle(line)

    def _after_what_was_sent(
        self, worker: ThreadPoolExecutor, adder: ThreadPoolExecutor, line: bytes
    ) -> Future[None]:
        return adder.submit(self._long_work, worker.submit(_its_turn), self._answering, line)

    def _import_after_what_was_sent(
        self, worker: ThreadPoolExecutor, adder: ThreadPoolExecutor, line: bytes, request: _Request
    ) -> Future[None]:
        notices = io.StringIO()
        found = worker.submit(self._class_named, request, notices)
        with self._stopping:
            self._goes_to[request.id] = found, notices
        return adder.submit(self._long_work, found, self._answering, line)

    def _class_named(self, request: _Request, notices: io.StringIO) -> LibraryClass:
        class_name = request.text("class")
        with self._tidying:
            pass
        with self._existing(notices) as library:
            return cli._class(library, self._place, class_name)

    def _class_sent_to(
        self, library: Library, request: _Request, notices: io.StringIO
    ) -> LibraryClass:
        with self._stopping:
            sent = self._goes_to.get(request.id)
        if sent is None:
            return cli._class(library, self._place, request.text("class"))
        found, said = sent
        notices.write(said.getvalue())
        target = found.result()
        return next((each for each in library.list_classes() if each.id == target.id), target)

    def _long_work(
        self,
        turn: Future[None] | Future[LibraryClass],
        answers: Sequence[Future[None]],
        line: bytes,
    ) -> None:
        turn.exception()
        _wait_even_if_cancelled(answers)
        if self._quitting:
            return
        with self._drawing:
            self.handle(line)

    def _change(self, change: _Change) -> None:
        while not all(each.done() for each in change.waits_for):
            if self._quitting:
                return
            wait(change.waits_for, timeout=SECONDS_BETWEEN_LOOKS)
        with self._tidying:
            pass
        with self._stopping:
            if self._quitting:
                return
            change.begun = True
        try:
            self.handle(change.line)
        finally:
            change.done.set()

    def _clean_up_after_what_was_sent(
        self, worker: ThreadPoolExecutor, adder: ThreadPoolExecutor
    ) -> None:
        adder.submit(self._clean_up, worker.submit(_its_turn), self._answering, worker, adder)

    def _clean_up(
        self,
        turn: Future[None],
        answers: Sequence[Future[None]],
        worker: ThreadPoolExecutor,
        adder: ThreadPoolExecutor,
    ) -> None:
        turn.result()
        _wait_even_if_cancelled(answers)
        with self._tidying:
            finished = usual.clean_up(self._clock(), self._someone_waits)
        if not finished:
            with self._stopping:
                if not self._ending:
                    self._clean_up_after_what_was_sent(worker, adder)

    def _answer_aside(
        self, run: Callable[[_Request, io.StringIO], _Reply], request: _Request
    ) -> None:
        try:
            reply = run(request, io.StringIO())
        except Exception:
            traceback.print_exc(file=sys.stderr)
            reply = _Reply(ok=False, error=UNFINISHED)
        self._reply_to(request.id, reply, io.StringIO())

    def _save_waiting_changes(
        self,
        adder: ThreadPoolExecutor,
        worker: ThreadPoolExecutor,
        asker: ThreadPoolExecutor,
        reader: ThreadPoolExecutor,
        changes: Sequence[_Change],
    ) -> None:
        with self._stopping:
            self._quitting = True
        sys.setswitchinterval(THREAD_SWITCH_SECONDS_AT_QUIT)
        adder.shutdown(wait=False, cancel_futures=True)
        worker.shutdown(wait=False, cancel_futures=True)
        asker.shutdown(wait=False, cancel_futures=True)
        waiting = [each.line for each in changes if not each.begun]
        held: list[bytes] = []
        held_classes: set[str] = set()
        under_way = [each for each in changes if each.begun and not each.done.is_set()]
        for each in under_way:
            held_classes |= _parsed(each.line).classes_named()
        for line in waiting:
            reader.submit(self._save_or_hold, line, held, held_classes)
        for each in under_way:
            reader.submit(each.done.wait)
            reader.submit(self._save_or_hold_again, held)
        until = time.monotonic() + SLOW_WORK_SECONDS_AT_QUIT
        for slow in (worker, asker, adder):
            reader.submit(self._wait_for_slow_work, slow, held, until)
        reader.submit(self._save_held, held)

    def _save_or_hold(self, line: bytes, held: list[bytes], held_classes: set[str]) -> None:
        request = _parsed(line)
        classes = request.classes_named()
        if classes & held_classes or not self._read(request):
            held.append(line)
            held_classes |= classes

    def _save_or_hold_again(self, held: list[bytes]) -> None:
        again = list(held)
        held.clear()
        held_classes: set[str] = set()
        for line in again:
            self._save_or_hold(line, held, held_classes)

    def _save_held(self, held: Sequence[bytes]) -> None:
        still_with_a_chat: set[str] = set()
        for line in held:
            request = _parsed(line)
            op = request.fields.get("op")
            named = request.classes_named()
            if op == "delete-class" and named & still_with_a_chat:
                self._finished(request.id)
                kept = _Reply(ok=False, error=CHAT_NOT_MOVED)
                self._tell(request.id, kept, io.StringIO())
                continue
            done = self._done(line)
            if op == "move-conversation" and not done:
                still_with_a_chat |= named - {_class_name(request.fields.get("to"))}
            elif op == "rename-class" and named & still_with_a_chat:
                still_with_a_chat |= named

    def _wait_for_slow_work(
        self, working: ThreadPoolExecutor, held: Sequence[bytes], until: float
    ) -> None:
        ending = threading.Thread(target=working.shutdown)
        ending.start()
        ending.join(max(0.0, until - time.monotonic()) if held else None)

    def _read(self, request: _Request) -> bool:
        notices = io.StringIO()
        try:
            reply = self._reply(request, notices)
        except Exception, pictures.NotDrawnYet:
            reply = _Reply(ok=False)
        if reply.ok:
            self._finished(request.id)
            self._tell(request.id, reply, notices)
        return reply.ok

    def _finish_read(
        self,
        answered: Future[bool] | None,
        line: bytes,
        imports: Sequence[Future[None]],
        adder: ThreadPoolExecutor,
    ) -> None:
        if answered is not None and answered.result():
            return
        with self._tidying:
            pass
        if all(each.done() for each in imports):
            with self._drawing:
                self.handle(line)
            return
        try:
            with pictures.no_drawing():
                self.handle(line)
        except pictures.NotDrawnYet:
            adder.submit(self._draw_and_read, line)

    def _draw_and_read(self, line: bytes) -> None:
        with self._drawing:
            self.handle(line)

    def _finished(self, request: str | int) -> None:
        with self._stopping:
            self._pending.discard(request)
            self._stops.discard(request)
            self._asks.pop(request, None)
            self._sent_during.pop(request, None)
            self._imports.pop(request, None)
            self._goes_to.pop(request, None)
            if not self._imports:
                self._deleted = {}

    def _someone_waits(self) -> bool:
        with self._stopping:
            return self._ending or bool(self._pending)

    def _stop_requested(self, request: str | int) -> bool:
        with self._stopping:
            return request in self._stops

    def handle(self, line: bytes) -> None:
        self._done(line)

    def _done(self, line: bytes) -> bool:
        notices = io.StringIO()
        request: str | int | None = None
        try:
            parsed = _parsed(line)
            request = parsed.id
            if not self._begins(request):
                return False
            reply = self._reply(parsed, notices)
        except _StoppedSearching:
            if self._quitting:
                return False
            reply = _stopped_asking()
        except Exception:
            traceback.print_exc(file=sys.stderr)
            reply = _Reply(ok=False, error=UNFINISHED)
        if request is not None:
            self._finished(request)
        self._tell(request, reply, notices)
        return reply.ok

    def _tell(self, request: str | int | None, reply: _Reply, notices: io.StringIO) -> None:
        try:
            self._reply_to(request, reply, notices)
        except OSError:
            if not self._quitting:
                raise

    def _reply_to(self, request: str | int | None, reply: _Reply, notices: io.StringIO) -> None:
        message: Message = {
            "id": request,
            "type": "reply",
            "ok": reply.ok,
            "result": reply.result,
            "error": reply.error,
            "notice": notices.getvalue().strip() or None,
        }
        if reply.error_kind is not None:
            message["error_kind"] = reply.error_kind
        self._send(message)

    def _send(self, message: Message) -> None:
        with self._writing:
            self._write(json.dumps(message) + "\n")

    def _reply(self, request: _Request, notices: io.StringIO) -> _Reply:
        operation = request.fields.get("op")
        operations = self._operations()
        run = operations.get(operation) if isinstance(operation, str) else None
        if run is None:
            raise _BadRequest(
                f"There is no operation called {operation!r}. The operations are "
                f"{', '.join(operations)}."
            )
        try:
            return run(request, notices)
        except _NotFoundYet as exc:
            return _Reply(ok=False, error=exc.window, error_kind=NOT_FOUND_YET)
        except cli._Stop as exc:
            return _Reply(ok=False, error=exc.window)
        except LibraryError as exc:
            return _Reply(ok=False, error=str(exc))

    def _operations(self) -> dict[str, Callable[[_Request, io.StringIO], _Reply]]:
        return {
            "add-class": self._add_class,
            "list": self._list,
            "import": self._import,
            "ask": self._ask,
            "save-answer": self._save_answer,
            "guide": self._guide,
            "conversations": self._conversations,
            "questions": self._questions,
            "find-pages": self._find_pages,
            "show": self._show,
            "source": self._source,
            "check": self._check,
            "check-answer": self._check_answer,
            "status": self._status,
            "library-file": self._library_file,
            "pictures": self._pictures,
            "pack": self._pack,
            "map": self._map,
            "thumbnails": self._thumbnails,
            "page-picture": self._page_picture,
            "preview": self._preview,
            "review": self._review,
            "review-start": self._review_start,
            "review-more": self._review_more,
            "review-check": self._review_check,
            "review-add": self._review_add,
            "rename-class": self._rename_class,
            "delete-class": self._delete_class,
            "delete-file": self._delete_file,
            "delete-conversation": self._delete_conversation,
            "rename-conversation": self._rename_conversation,
            "move-conversation": self._move_conversation,
            "page": self._page,
            "rename-file": self._rename_file,
            "stop-import": self._stop_import_here,
            "stop-ask": self._stop_ask_here,
        }

    def _today(self) -> date:
        return self._clock().astimezone().date()

    def _review(self, request: _Request, notices: io.StringIO) -> _Reply:
        today = self._today()
        with self._beside_an_import(notices) as library:
            overviews = []
            for each in library.review_overviews(today):
                with suppress(UnknownClassError):
                    total = session.size(library, each.class_id, each.due, self._declined)
                    left = session.files_left(library, each, self._declined)
                    overviews.append((each, total, left))
        return _Reply(
            result={
                "classes": [
                    {
                        "name": each.class_name,
                        "due": each.due,
                        "minutes": estimated_minutes(min(each.due, DAILY_QUESTIONS)),
                        "total": total,
                        "total_minutes": estimated_minutes(total),
                        "daily": DAILY_QUESTIONS,
                        "week": [
                            {"date": day.isoformat(), "label": day.strftime("%a"), "count": count}
                            for day, count in each.week
                        ],
                        "next": _next(each.coming, today),
                        "minutes_for": [
                            estimated_minutes(count) for count in range(DAILY_QUESTIONS + 1)
                        ],
                        "topics": [
                            {
                                "document_id": topic.document_id,
                                "file": topic.file,
                                "pages": topic.pages,
                                "questions": topic.questions,
                                "strength": topic.strength,
                                "due": topic.coming.due,
                                "left": left[topic.document_id],
                                "week": [count for _, count in topic.coming.week],
                                "next": _next(topic.coming, today),
                            }
                            for topic in each.topics
                        ],
                    }
                    for each, total, left in overviews
                ]
            }
        )

    def _watched(self) -> cli._Watched:
        return cli._Watched(self._generator())

    def _review_start(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        scope = request.review_scope()
        model = self._model_for(request)
        with self._beside_an_import(notices) as library:
            target = cli._class(library, self._place, class_name)
            try:
                started = session.start(
                    library,
                    target.id,
                    model,
                    model.answered_by,
                    self._today(),
                    self._declined,
                    unusable=self._unusable,
                    scope=scope,
                )
            except Exception as exc:
                return self._failed_review(request, model, exc)
        return _Reply(
            result={
                "class": target.name,
                "questions": [_card(each) for each in started.questions],
                "total": started.total,
                "trouble": started.trouble,
                "again": started.again,
            }
        )

    def _review_more(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        scope = request.review_scope()
        model = self._model_for(request)
        with self._beside_an_import(notices) as library:
            target = cli._class(library, self._place, class_name)
            try:
                found = session.more(
                    library,
                    target.id,
                    model,
                    model.answered_by,
                    self._today(),
                    self._declined,
                    unusable=self._unusable,
                    scope=scope,
                )
            except Exception as exc:
                return self._failed_review(request, model, exc)
        return _Reply(
            result={
                "class": target.name,
                "question": None if found.question is None else _card(found.question),
                "trouble": found.trouble,
                "again": found.again,
            }
        )

    def _review_check(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        number = request.number("question")
        passage_id = request.text("passage") if "passage" in request.fields else None
        given = request.fields.get("answer")
        if given is not None and not isinstance(given, str):
            raise _BadRequest("This request needs 'answer' as text, or nothing.")
        model = self._model_for(request)
        now = self._clock()
        with self._beside_an_import(notices) as library:
            target = cli._class(library, self._place, class_name)
            asked = library.review_question(target.id, number)
            try:
                result = session.answer(
                    library, target.id, number, given or "", model, now, passage_id
                )
            except Exception as exc:
                return self._failed_review(request, model, exc)
        if isinstance(result, Unchecked):
            return self._failed_asking(
                request,
                model,
                f"Your answer could not be checked ({result.reason}). Nothing was saved; "
                "try Check again.",
            )
        return _Reply(
            result={
                "class": target.name,
                "question": number,
                "outcome": result.outcome,
                "quote": result.quote,
                **_review_source(asked),
                "days": (result.due_on - now.astimezone().date()).days,
            }
        )

    def _review_add(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        passage_id = request.text("passage")
        model = self._model_for(request)
        with self._beside_an_import(notices) as library:
            target = cli._class(library, self._place, class_name)
            try:
                added = session.add(
                    library,
                    target.id,
                    passage_id,
                    model,
                    model.answered_by,
                    "answer",
                    self._today(),
                )
            except Exception as exc:
                return self._failed_review(request, model, exc)
        if added.trouble is not None:
            return self._unless_stopped(
                request,
                _Reply(
                    ok=False,
                    error=f"A question could not be written from that page ({added.trouble}).",
                ),
            )
        return _Reply(result={"class": target.name, "added": added.created})

    def _existing(self, notices: io.StringIO) -> AbstractContextManager[Library]:
        return cli._existing(self._place, notices, timeout=self._patience())

    def _patience(self) -> float:
        with self._stopping:
            return SECONDS_FOR_AN_IMPORT_TO_SAVE if self._imports else 5.0

    def _beside_an_import(self, notices: io.StringIO) -> AbstractContextManager[Library]:
        return cli._existing(self._place, notices, timeout=SECONDS_FOR_AN_IMPORT_TO_SAVE)

    def _searched(self, library: Library, target: LibraryClass, request: _Request) -> _Searched:
        with self._stopping:
            adding_here = _alike(target.name) in self._imports.values()
        held = {each.id for each in library.list_documents(target.id)}
        unfinished = adding.unfinished()
        picked = request.optional_texts("files")
        if picked is None:
            files, waiting = None, adding_here or request.fields.get("files_waiting") is True
            nothing_yet = held <= unfinished
        else:
            files = [each for each in picked if each not in unfinished]
            waiting = len(files) < len(picked)
            nothing_yet = held.isdisjoint(files)
        if waiting and nothing_yet:
            raise cli._Stop(
                f"The files to answer from are still being added to {target.name}. "
                "Ask again once one of them is in."
            )
        return _Searched(target.name, files, waiting)

    def _add_class(self, request: _Request, notices: io.StringIO) -> _Reply:
        name = request.text("name")
        new = not self._place.path.exists()
        with cli._opened(self._place, notices, new=new, timeout=self._patience()) as library:
            new = new or not library.list_classes()
            made = cli._new_class(library, name)
        return _Reply(result={"class": made.name, "pair": made.pair, "new_library": new})

    def _list(self, request: _Request, notices: io.StringIO) -> _Reply:
        with self._existing(notices) as library:
            covers = library.document_covers()
            unfinished = adding.unfinished()
            classes = library.list_classes()
            cited = library.cited_page_counts(covers)
        return _Reply(
            result={
                "classes": [
                    {
                        "name": found.name,
                        "pair": found.pair,
                        "pages_cited": cited[found.id],
                        "files": [
                            {
                                "id": document.id,
                                "added_at": (
                                    document.added_at.isoformat() if document.added_at else None
                                ),
                                "first_page": " ".join(document.first_page.split())[:COVER_LENGTH],
                                "filename": document.filename,
                                "page_count": document.page_count,
                                "unit": cli._unit(document.filename),
                                "length": cli._units(document.filename, document.page_count),
                            }
                            for document in covers.get(found.id, [])
                            if document.id not in unfinished
                        ],
                    }
                    for found in classes
                ]
            }
        )

    def _import(self, request: _Request, notices: io.StringIO) -> _Reply:
        files = request.texts("files")
        outcomes: list[Message] = []
        refused: list[str] = []
        stopped = False
        with self._existing(notices) as library:
            target = self._class_sent_to(library, request, notices)
            for at, file in enumerate(files):
                if self._quitting or self._stop_requested(request.id):
                    stopped = True
                    outcomes += [
                        {"file": left, "imported": False, "message": NOT_STARTED}
                        for left in files[at:]
                    ]
                    break
                imported, message = self._import_file(library, target, request.id, file)
                outcomes.append({"file": file, "imported": imported, "message": message})
                if message == STOPPED_READING:
                    stopped = True
                elif not imported:
                    refused.append(message)
        result: Message = {"class": target.name, "files": outcomes}
        if stopped:
            result["stopped"] = True
        return _Reply(ok=not refused, result=result, error="\n".join(refused) or None)

    def _import_file(
        self, library: Library, target: LibraryClass, request: str | int, file: str
    ) -> tuple[bool, str]:
        path = Path(file).expanduser()
        unit = cli._unit(path.name)

        def report(step: str, **details: object) -> None:
            self._send({"id": request, "type": "progress", "step": step, "file": file, **details})

        def check() -> None:
            if self._stop_requested(request):
                raise _StoppedReading

        def read(number: int, total: int) -> None:
            check()
            report("read", unit=unit, number=number, of=total)

        shown = -1

        def ready(share: float) -> None:
            nonlocal shown
            if (percent := int(share * 100)) > shown:
                shown = percent
                report("ready", percent=percent)

        report("started")
        length = None
        saved: dict[str, str] = {}

        def added(document_id: str, partly: bool, name_taken_by: str | None) -> None:
            saved["added"] = document_id
            if partly:
                saved["partly_read"] = document_id
            if name_taken_by is not None:
                saved["name_taken_by"] = name_taken_by

        try:
            imported, message, length = cli._import_one(
                library,
                target,
                path,
                read=read,
                missing=_no_chosen_file,
                stop=check,
                ready=ready,
                incomplete=_cannot_open,
                added=added,
                deleted=lambda sha256: self._deleted_meanwhile(request, target, sha256),
            )
        except _StoppedReading:
            imported, message = False, STOPPED_READING
        report("finished", imported=imported, message=message, length=length, **saved)
        return imported, message

    def _ask(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        question = storable(request.text("question")).strip()
        conversation = request.number_or_none("conversation")
        mode = request.mode()
        if mode != "answer":
            return self._ask_example(request, notices, class_name, question, conversation, mode)
        with self._beside_an_import(notices) as library:
            target = cli._class(library, self._place, class_name)
            searched = self._searched(library, target, request)

            asked, model = cli._asked(
                library,
                self._place,
                target,
                question,
                conversation,
                lambda: self._model_for(request),
                self._stages(request),
                searched.files,
                self._while_wanted(request),
            )
            result = asked.result
            match result:
                case Failed():
                    return self._failed_asking(request, model, _not_answered(asked, result, model))
                case Grounded() | Partial() | Refusal() | IntegrityFlagged():
                    pass
                case _:
                    assert_never(result)
            searched.refuse_unfinished(result)
            saved = exchange(
                asked,
                question,
                model.answered_by,
                cli.now(),
                _picked(library, target.id, searched.files),
            )
            saved = searched.with_true_gaps(saved)
            answered = {
                "class": target.name,
                "notice": searched.notice(asked.notice),
                **_exchange(saved),
            }
            return self._saved(library, target.id, saved, conversation, answered)

    def _ask_example(
        self,
        request: _Request,
        notices: io.StringIO,
        class_name: str,
        question: str,
        conversation: int | None,
        mode: str,
    ) -> _Reply:
        with self._beside_an_import(notices) as library:
            target = cli._class(library, self._place, class_name)
            searched = self._searched(library, target, request)
            earlier = cli._earlier(library, self._place, target, question, conversation)
            model = self._model_for(request)
            asked = ask_example(
                library,
                target.id,
                question,
                generator=model,
                practice=mode == "practice",
                earlier=earlier,
                document_ids=searched.files,
                on_stage=self._stages(request),
                stop=self._while_wanted(request),
            )
            if isinstance(asked.result, Failed):
                words = _not_answered(asked, asked.result, model)
                return self._failed_asking(request, model, words)
            searched.refuse_unfinished(asked.result)
            saved = example_exchange(
                asked,
                question,
                model.answered_by,
                cli.now(),
                _picked(library, target.id, searched.files),
            )
            saved = searched.with_true_gaps(saved)
            answered = {
                "class": target.name,
                "notice": searched.notice(asked.notice),
                **_exchange(saved),
            }
            return self._saved(library, target.id, saved, conversation, answered)

    def _saved(
        self,
        library: Library,
        class_id: str,
        saved: Exchange,
        conversation: int | None,
        answered: Message,
    ) -> _Reply:
        try:
            number = library.save_exchange(class_id, saved, conversation=conversation)
        except (UnknownClassError, UnknownConversationError) as exc:
            return _Reply(ok=False, result=answered, error=str(exc))
        except LibraryError as exc:
            kept = self._kept(_Unsaved(class_id, saved))
            return _Reply(ok=False, result={**answered, "unsaved": kept}, error=str(exc))
        return _Reply(result={"conversation": number, **answered})

    def _kept(self, unsaved: _Unsaved) -> str:
        name = uuid.uuid4().hex
        with self._stopping:
            self._unsaved[name] = unsaved
            while len(self._unsaved) > MOST_UNSAVED_ANSWERS:
                del self._unsaved[next(iter(self._unsaved))]
        return name

    def _no_longer_kept(self, name: str) -> None:
        with self._stopping:
            self._unsaved.pop(name, None)

    def _save_answer(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        conversation = request.number_or_none("conversation")
        name = request.text("answer")
        with self._stopping:
            unsaved = self._unsaved.get(name)
        if unsaved is None:
            return _Reply(ok=False, error=NOT_KEPT, error_kind=ANSWER_GONE)
        with self._existing(notices) as library:
            names = {each.id: each.name for each in library.list_classes()}
            moved_to = [each for each, named in names.items() if named == class_name]
            class_id = (
                unsaved.class_id if conversation is None else (*moved_to, unsaved.class_id)[0]
            )
            try:
                number = library.save_exchange(
                    class_id, unsaved.exchange, conversation=conversation
                )
            except (UnknownClassError, UnknownConversationError) as exc:
                self._no_longer_kept(name)
                return _Reply(ok=False, error=str(exc), error_kind=CHAT_GONE)
            self._no_longer_kept(name)
        return _Reply(result={"class": names[class_id], "conversation": number})

    def _stages(self, request: _Request) -> Callable[[str, int | None], None]:
        def report(stage: str, citations: int | None) -> None:
            self._send(
                {
                    "id": request.id,
                    "type": "progress",
                    "step": "ask",
                    "stage": stage,
                    "citations": citations,
                }
            )

        return report

    def _signs(self, request: _Request) -> TellSign:
        def report(sign: Sign) -> None:
            self._send({"id": request.id, "type": "progress", "step": "claude", "sign": sign})

        return report

    def _check_answer(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        number = request.number("conversation")
        position = request.number("reply")
        given = storable(request.text("answer")).strip()
        if not given:
            raise cli._Stop("Type your answer before checking it.")
        with self._beside_an_import(notices) as library:
            target = cli._class(library, self._place, class_name)
            cli._refuse_unknown_conversation(library, self._place, target, number)
            exchanges = library.conversation(target.id, number)
        saved = exchanges[position - 1] if position <= len(exchanges) else None
        if saved is None or saved.example is None:
            raise cli._Stop("That reply is not a worked example or a practice problem.")
        payload = json.loads(saved.example)
        model = self._model_for(request)
        judged = check_answer(
            payload["problem"]["text"],
            payload["answer"]["text"],
            given,
            generator=model,
        )
        if isinstance(judged, Failed):
            return self._failed_asking(request, model, _why(judged, model))
        return _Reply(result={"verdict": judged.verdict, "feedback": judged.feedback})

    def _guide(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        question = storable(request.text("question")).strip()
        move: Move = "next" if request.choice("move", MOVES) == "next" else "hint"
        turns = request.turns("turns")
        conversation = request.number_or_none("conversation")
        with self._beside_an_import(notices) as library:
            target = cli._class(library, self._place, class_name)
            searched = self._searched(library, target, request)
            if not question or not library.list_documents(target.id):
                return _Reply(
                    ok=False,
                    error=(
                        f"The class {target.name} has no files yet, so there is nothing to guide "
                        "you through."
                        if question
                        else "Type a question to be guided through."
                    ),
                )

            earlier = cli._earlier(library, self._place, target, question, conversation)
            model = self._model_for(request)
            step = guided_step(
                library,
                target.id,
                question,
                generator=model,
                move=move,
                turns=turns,
                earlier=earlier,
                document_ids=searched.files,
                on_stage=self._stages(request),
                stop=self._while_wanted(request),
            )
            result = step.result
            if isinstance(result, Failed):
                return self._failed_asking(request, model, _why(result, model))
            searched.refuse_unfinished(result)
            shown: Message = {
                "class": target.name,
                "notice": searched.notice(step.notice),
                "understood_as": step.understood_as,
                "answered_by": model.answered_by,
                "gaps": [],
                "unchecked_because": [],
                "hint": None,
                "citations": [],
                "question": None,
                "choices": [],
            }
            if isinstance(result, GuideHint):
                sources = {
                    each.label: each for each in saved_citations(result.citations, step.retrieved)
                }
                numbers = cli._numbers(result.hint, sources)
                shown |= {
                    "shown": "hint",
                    "hint": cli._printable(result.hint, numbers),
                    "plain_brackets": _plain_brackets(result.hint, numbers),
                    "citations": [
                        _citation(number, sources[label]) for label, number in numbers.items()
                    ],
                    "question": result.question,
                    "choices": result.choices,
                    "gaps": result.coverage.gaps,
                }
            elif isinstance(result, Refusal):
                shown |= {"shown": "refusal", "gaps": result.coverage.gaps}
            else:
                shown |= {"shown": "unchecked", "unchecked_because": result.integrity.reasons}
        return _Reply(result=shown)

    def _conversations(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            found = library.list_conversations(target.id)
        return _Reply(
            result={
                "class": target.name,
                "conversations": [
                    {
                        "number": each.number,
                        "started_at": each.started_at.isoformat(),
                        "questions": each.questions,
                        "first_question": each.first_question,
                        "last_asked_at": each.last_asked_at.isoformat(),
                        "title": each.title,
                    }
                    for each in found
                ],
            }
        )

    def _questions(self, request: _Request, notices: io.StringIO) -> _Reply:
        with self._existing(notices) as library:
            asked = library.asked_questions()
        return _Reply(
            result={
                "questions": [
                    {
                        "class": each.class_name,
                        "conversation": each.conversation,
                        "reply": each.reply,
                        "question": each.question,
                    }
                    for each in asked
                ]
            }
        )

    def _find_pages(self, request: _Request, notices: io.StringIO) -> _Reply:
        query = request.text("query")
        here = request.text("class") if "class" in request.fields else None
        without = request.optional_texts("without") or []
        with self._existing(notices) as library:
            found = self._pages.find(library, query, here, without)
        return _Reply(
            result={
                "pages": [
                    {
                        "file": each.document_id,
                        "page_or_slide": each.page,
                        "title": each.title,
                        "snippet": each.snippet,
                    }
                    for each in found
                ]
            }
        )

    def _stop_import_here(self, request: _Request, notices: io.StringIO) -> _Reply:
        raise _BadRequest("Stopping an import is handled as the request arrives.")

    def _stop_ask_here(self, request: _Request, notices: io.StringIO) -> _Reply:
        raise _BadRequest("Stopping a question is handled as the request arrives.")

    def _rename_class(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        name = request.text("name")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            others = [each for each in library.list_classes() if each.id != target.id]
            cli._refuse_capitals_clash(others, name.strip())
            renamed = library.rename_class(target.id, name)
        return _Reply(result={"class": renamed.name})

    def _delete_class(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            library.delete_class(target.id)
        return _Reply(result={"class": target.name})

    def _delete_file(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        file = request.text("file")
        while file in adding.unfinished() and not self._quitting:
            time.sleep(SECONDS_BETWEEN_LOOKS)
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            self._stays_deleted(request, target, library.list_documents(target.id))
            library.delete_document(target.id, file)
        return _Reply(result={"class": target.name, "file": file})

    def _stays_deleted(
        self, request: _Request, target: LibraryClass, documents: Sequence[Document]
    ) -> None:
        file = request.text("file")
        with self._stopping:
            sent_before = self._sent_during.get(request.id, frozenset()) & self._imports.keys()
            if sent_before:
                gone = self._deleted.setdefault(target.id, {})
                gone.update(
                    {each.sha256: (each, sent_before) for each in documents if each.id == file}
                )

    def _deleted_meanwhile(
        self, importing: str | int, target: LibraryClass, sha256: str
    ) -> Document | None:
        with self._stopping:
            document, sent_before = self._deleted.get(target.id, {}).get(sha256, (None, ()))
            return document if importing in sent_before else None

    def _delete_conversation(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        number = request.number("number")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            library.delete_conversation(target.id, number)
        return _Reply(result={"class": target.name, "conversation": number})

    def _rename_conversation(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        number = request.number("number")
        name = request.text("name")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            title = library.rename_conversation(target.id, number, name)
        return _Reply(result={"class": target.name, "conversation": number, "name": title})

    def _move_conversation(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        number = request.number("number")
        to_name = request.text("to")
        want = request.number_or_none("want")
        with self._existing(notices) as library:
            source = cli._class(library, self._place, class_name)
            target = cli._class(library, self._place, to_name)
            moved = library.move_conversation(source.id, number, target.id, want)
        return _Reply(
            result={
                "class": target.name,
                "from": source.name,
                "conversation": moved,
                "number": number,
            }
        )

    def _page(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        file = request.text("file")
        number = request.number("number")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            read = library.read_page(target.id, file, number)
            picture = library.page_picture(read.document.id, number)
        document = read.document
        unit = cli._unit(document.filename)
        if read.page is None:
            count = document.page_count
            raise cli._Stop(
                f"{document.filename} has no {unit} {number}; it has {count} "
                f"{unit}{'' if count == 1 else 's'}."
            )
        return _Reply(
            result={
                "class": target.name,
                "file": document.filename,
                "id": document.id,
                "unit": unit,
                "page_or_slide": number,
                "page_count": document.page_count,
                "text": read.page.text,
                **({} if picture is None else {"picture": _picture(picture)}),
            }
        )

    def _rename_file(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        file = request.text("file")
        name = request.text("name")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            renamed = library.rename_document(target.id, file, name)
        return _Reply(result={"class": target.name, "file": renamed.id, "name": renamed.filename})

    def _show(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        number = request.number("number")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            cli._refuse_unknown_conversation(library, self._place, target, number)
            exchanges = library.conversation(target.id, number)
        return _Reply(
            result={
                "class": target.name,
                "conversation": number,
                "exchanges": [_exchange(saved) for saved in exchanges],
            }
        )

    def _source(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        passage_id = request.text("passage")
        words_only = request.fields.get("words_only") is True
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            try:
                passage, page, page_count = library.passage_page(target.id, passage_id)
            except (UnknownPassageError, UnknownDocumentError) as exc:
                return _Reply(
                    ok=False,
                    result={"class": target.name, "passage": passage_id, "missing": True},
                    error=str(exc),
                )
            picture, marks, earlier = None, [], False
            if not words_only:
                try:
                    earlier = library.is_earlier_picture(passage.document_id, passage.page_or_slide)
                    picture = pictures.ensure_page(
                        library, passage.document_id, passage.filename, passage.page_or_slide
                    )
                    marks = library.marks_in_document(passage.document_id, passage_id)
                except Exception:
                    picture, marks, earlier = None, [], False
        start, end = _marked(page.text, passage)
        return _Reply(
            result={
                "class": target.name,
                "passage": passage.id,
                "document_id": passage.document_id,
                "file": passage.filename,
                "unit": cli._unit(passage.filename),
                "page_or_slide": passage.page_or_slide,
                "part": passage.part,
                "page_count": page_count,
                "before": page.text[:start],
                "marked": page.text[start:end],
                "after": page.text[end:],
                "picture": None
                if picture is None
                else {
                    **_picture(picture),
                    "marks": [[box.x0, box.y0, box.x1, box.y1] for box in marks],
                    "earlier": earlier,
                },
                **({"words_only": True} if words_only else {}),
            }
        )

    def _map(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            documents = library.list_documents(target.id)
            unfinished = adding.unfinished()
            documents = [each for each in documents if each.id not in unfinished]
            outline = self._map_outline(library, target.id, documents)
            cited = library.cited_document_pages(target.id, documents)
        built = course_map.counted(outline, [document.id for document in documents], cited)
        places: dict[str, int] = {}
        for place, topic in enumerate(topic for _, topics in built.files for topic in topics):
            places.setdefault(topic.id, place)
        return _Reply(
            result={
                "class": target.name,
                "files": [
                    {
                        "document_id": document.id,
                        "filename": document.filename,
                        "unit": cli._unit(document.filename),
                        "page_count": document.page_count,
                        "topics": [
                            {
                                "id": topic.id,
                                "title": topic.title,
                                "first_page": topic.first_page,
                                "last_page": topic.last_page,
                                "pages": [
                                    {"page": each.page, "passage": each.passage}
                                    for each in topic.pages
                                ],
                                "pages_cited": topic.pages_cited,
                                "questions": topic.questions,
                            }
                            for topic in topics
                        ],
                    }
                    for document, (_, topics) in zip(documents, built.files, strict=True)
                ],
                "links": [
                    number
                    for link in built.links
                    for number in (places[link.source], places[link.target], link.page)
                ],
            }
        )

    def _map_outline(
        self, library: Library, class_id: str, documents: Sequence[Document]
    ) -> course_map.CourseMap:
        passages = library.page_passages(class_id)
        made_of = [(document.id, document.filename) for document in documents], passages
        kept = self._outline
        if kept is None or kept[0] != made_of:
            files = [
                course_map.MapFile(
                    document.filename,
                    [
                        course_map.MapPage(
                            page.page_or_slide,
                            page.text,
                            passages.get(document.id, {}).get(page.page_or_slide),
                        )
                        for page in library.document_pages(class_id, document.id)
                    ],
                    document_id=document.id,
                )
                for document in documents
            ]
            self._outline = kept = made_of, course_map.outline(files)
        return kept[1]

    def _thumbnails(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        file = request.text("file")
        document_id = request.document_id()
        wanted = request.numbers("pages", most=MOST_THUMBNAILS)
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            documents = library.list_documents(target.id)
            if document_id is None:
                document = next((each for each in documents if each.filename == file), None)
            else:
                document = next((each for each in documents if each.id == document_id), None)
            if document is None:
                raise UnknownDocumentError(FILE_GONE)
            drawn: list[Message] = []
            for page in dict.fromkeys(wanted):
                try:
                    picture = pictures.ensure_page(library, document.id, document.filename, page)
                    small = None if picture is None else _thumbnail(picture.image)
                except Exception:
                    small = None
                if small is not None:
                    drawn.append({"page": page, **small})
        return _Reply(result={"thumbnails": drawn})

    def _page_picture(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        passage_id = request.text("passage")
        page = request.number("page")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            cited = library.passage(target.id, passage_id)
            try:
                picture = pictures.ensure_page(library, cited.document_id, cited.filename, page)
            except Exception:
                picture = None
        if picture is None:
            return _Reply(ok=False, error="That page could not be drawn.")
        return _Reply(
            result={
                "class": target.name,
                "file": cited.filename,
                "page_or_slide": page,
                "picture": _picture(picture),
            }
        )

    def _preview(self, request: _Request, notices: io.StringIO) -> _Reply:
        class_name = request.text("class")
        passage_id = request.text("passage")
        page = request.number("page")
        with self._existing(notices) as library:
            target = cli._class(library, self._place, class_name)
            cited = library.passage(target.id, passage_id)
            original = library.original(cited.document_id)
        file = cited.filename
        in_preview = Path(file).suffix.lower() == ".pdf"
        try:
            with ExitStack() as on_failure:
                folder = previews.new_folder()
                on_failure.callback(shutil.rmtree, folder, ignore_errors=True)
                copy = folder / Path(file).name
                copy.write_bytes(original)
                copy.chmod(0o400)
                self._opener(copy, in_preview)
                on_failure.pop_all()
        except OSError:
            return _Reply(
                ok=False,
                error=(
                    "The file could not be opened in Preview."
                    if in_preview
                    else "The file could not be opened."
                ),
            )
        return _Reply(result={"class": target.name, "file": file, "page_or_slide": page})

    def _pictures(self, request: _Request, notices: io.StringIO) -> _Reply:
        with self._beside_an_import(notices) as library:
            remaining = pictures.fill_some(library)
            if not remaining and not self._started_quiet_work:
                remaining = 1
            elif not remaining:
                try:
                    remaining = meaning.prepare_some(
                        library, self._someone_waits
                    ) or meaning.read_some_further(library)
                except model.ModelError:
                    pass
        self._started_quiet_work = True
        return _Reply(result={"remaining": remaining})

    def _pack(self, request: _Request, notices: io.StringIO) -> _Reply:
        with self._tidying, self._existing(notices) as library:
            packed = library.pack(self._someone_waits)
        return _Reply(result={"remaining": 0 if packed else 1})

    def _status(self, request: _Request, notices: io.StringIO) -> _Reply:
        result: Message = {
            "search_problem": self._search_problem(),
            "claude": _claude(self._claude_state()),
        }
        if (second := self._place.second_library) is not None:
            result["second_library"] = second
        return _Reply(result=result)

    def _library_file(self, request: _Request, notices: io.StringIO) -> _Reply:
        file = self._place.path.absolute()
        if file.exists():
            return _Reply(result={"file": str(file), "exists": True})
        missing = cli._no_library(self._place)
        return _Reply(result={"file": str(file), "exists": False, "missing": missing})

    def _check(self, request: _Request, notices: io.StringIO) -> _Reply:
        with self._existing(notices) as library:
            problems = library.check()
        listed = "".join(f"\n  {problem}" for problem in problems)
        return _Reply(
            ok=not problems,
            result={"problems": list(problems)},
            error=f"The library has problems:{listed}" if problems else None,
        )


def _open_on_the_mac(path: Path, in_preview: bool) -> None:
    command = (
        ["/usr/bin/open", "-a", "Preview", str(path)]
        if in_preview
        else ["/usr/bin/open", str(path)]
    )
    done = subprocess.run(
        command,
        check=False,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if done.returncode != 0:
        raise OSError(f"open exited with {done.returncode}")


def _claude(found: SignInState | None) -> Message | None:
    if found is None:
        return None
    if found.state == "ready":
        named = {} if found.address is None else {"address": found.address}
        return {"state": "ready", "email": found.email, "plan": found.plan, **named}
    return {"state": found.state}


def _picture(picture: PagePicture) -> Message:
    return {
        "mime": "image/webp",
        "width": picture.width,
        "height": picture.height,
        "data": base64.b64encode(picture.image).decode("ascii"),
        "marks": [],
    }


def _thumbnail(image: bytes) -> Message:
    from PIL import Image

    with Image.open(io.BytesIO(image)) as full:
        width = min(full.width, THUMBNAIL_WIDTH)
        height = max(1, round(full.height * width / full.width))
        small = full.convert("RGB").resize((width, height), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    small.save(out, format="WEBP", quality=70)
    return {
        "width": width,
        "height": height,
        "data": base64.b64encode(out.getvalue()).decode("ascii"),
    }


def _review_source(each: ReviewQuestion) -> Message:
    return {
        "file": each.file,
        "unit": cli._unit(each.file),
        "page_or_slide": each.page_or_slide,
        "passage_id": each.passage_id,
        "part": each.part,
    }


def _card(each: ReviewQuestion) -> Message:
    return {
        "id": each.id,
        "question": each.question,
        "document_id": each.document_id,
        **_review_source(each),
    }


def _said(failure: Exception) -> str:
    if isinstance(failure, ClaudeNotInstalledError):
        return PART_MISSING
    if isinstance(failure, ClaudeNotSignedInError):
        return WINDOW_NOT_SIGNED_IN
    return str(failure).strip() or UNFINISHED


def _why(failed: Failed, model: cli._Watched) -> str:
    if model.failure is not None:
        return _said(model.failure)
    if failed.error.kind == ERROR_KIND_REWRITE_UNUSABLE:
        return UNCLEAR_FOLLOW_UP
    return failed.error.message


def _not_answered(asked: AskResult | ExampleAsked, failed: Failed, model: cli._Watched) -> str:
    understood = asked.understood_as and f"Understood as: {asked.understood_as}"
    return "\n\n".join(part for part in (_why(failed, model), understood, asked.notice) if part)


def _cannot_open(name: str) -> str:
    return (
        f"Fathom could not open {name} because part of Fathom is missing; the file itself is "
        "fine. Put a fresh copy of Fathom on this Mac, then add the file again."
    )


def _no_chosen_file(file: Path) -> str:
    return (
        f"There is no file at {file}. It may have been moved, renamed or deleted since you chose "
        "it; add it again from where it is now."
    )


def _parsed(line: bytes) -> _Request:
    found: object = json.loads(line.decode("utf-8"))
    if not isinstance(found, dict):
        raise _BadRequest("A request must be one JSON object on one line.")
    fields = {str(key): value for key, value in found.items()}
    identifier = fields.get("id")
    if isinstance(identifier, bool) or not isinstance(identifier, str | int):
        raise _BadRequest("Every request needs an id, as text or a whole number.")
    return _Request(identifier, fields)


def _word_spans(text: str) -> list[tuple[int, int]]:
    return [word.span() for word in re.finditer(r"\S+", text)]


def _marked(page: str, passage: Passage) -> tuple[int, int]:
    spans = _word_spans(page)
    words = [page[start:end] for start, end in spans]
    wanted = passage.text.split()
    found = [
        at for at in range(len(words) - len(wanted) + 1) if words[at : at + len(wanted)] == wanted
    ]
    if not found:
        raise LookupError(f"Passage {passage.id} is not among the words of its page.")
    near, heading = _where_it_starts(page, passage)
    first = min(found, key=lambda at: abs(at - near))
    return spans[first + heading][0], spans[first + len(wanted) - 1][1]


def _where_it_starts(page: str, passage: Passage) -> tuple[int, int]:
    if passage.part == SPEAKER_NOTES:
        return len(split_slide(page)[0].split()), len(NOTES_HEADING.split())
    if passage.part == SLIDE_TEXT:
        return 0, 0
    return passage.ordinal * PASSAGE_STRIDE, 0


def _citation(number: int, citation: SavedCitation) -> Message:
    return {
        "number": number,
        "label": citation.label,
        "passage_id": citation.passage_id,
        "file": citation.file,
        "unit": cli._unit(citation.file),
        "page_or_slide": citation.page_or_slide,
        "part": citation.part,
    }


def _plain_brackets(prose: str, cited: Collection[str]) -> list[int]:
    plain = [
        found["ordinal"] is None
        for found in _BRACKETED.finditer(cli._printable(prose, {}))
        if found["ordinal"] is None or cli._label(found) in cited
    ]
    return [at for at, each in enumerate(plain) if each]


def _example(saved: Exchange, numbered: list[Message]) -> Message | None:
    if saved.example is None:
        return None
    payload = json.loads(saved.example)
    by_label = {str(each["label"]): each["number"] for each in numbered}

    def part(found: dict[str, object]) -> Message:
        labels = found["labels"]
        assert isinstance(labels, list)
        return {
            "text": found["text"],
            "citations": [by_label[label] for label in labels if label in by_label],
        }

    return {
        "kind": payload["kind"],
        "problem": part(payload["problem"]),
        "steps": [part(each) for each in payload["steps"]],
        "answer": part(payload["answer"]),
    }


def _picked(
    library: Library, class_id: str, document_ids: Collection[str] | None
) -> tuple[SavedFile, ...]:
    if not document_ids:
        return ()
    names = {each.id: each.filename for each in library.list_documents(class_id)}
    return tuple(SavedFile(each, names[each]) for each in document_ids if each in names)


def _exchange(saved: Exchange) -> Message:
    saved = cli._as_shown(saved)
    shown = cli._shown(saved)
    numbered = [_citation(number, source) for number, source in shown.citations]
    example = _example(saved, numbered)
    made_up = cli._made_up(saved)
    return {
        "question": saved.question,
        "asked_at": saved.asked_at.isoformat(),
        "understood_as": saved.understood_as,
        "state": saved.state.value,
        "heading": MADE_UP if made_up else cli.state_heading(saved.state),
        "example": example,
        "nothing_matched": saved.nothing_matched,
        "answer": shown.prose,
        "plain_brackets": _plain_brackets(
            saved.answer or "", {each.label for each in saved.citations}
        ),
        "citations": numbered,
        "unchecked_because": list(saved.unchecked_because),
        "sources": [
            {
                "numbers": numbers,
                "file": file,
                "unit": cli._unit(file),
                "page_or_slide": page_or_slide,
                **({"part": part} if part is not None else {}),
            }
            for (file, page_or_slide, part), numbers in shown.places.items()
        ],
        "gaps": list(saved.gaps),
        "answered_by": saved.answered_by,
        "picked_files": [each.filename for each in saved.picked],
    }


def main(
    argv: Sequence[str],
    *,
    generator: Callable[[], Generation],
    requests: BinaryIO,
    replies: TextIO,
) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m gct.library.helper",
        description="Serve one tutor library over standard input and output, one JSON object "
        "per line.",
    )
    parser.add_argument("--library", metavar="PATH", default=None)
    arguments = parser.parse_args(list(argv))

    def send(text: str) -> None:
        replies.write(text)
        replies.flush()

    place = cli._place(arguments.library)
    place.settle()
    Helper(place, generator, send).serve(requests)
    return 0


def run() -> int:
    requests = sys.stdin.buffer
    replies = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    sys.stdout = sys.stderr
    return main(sys.argv[1:], generator=cli.selected_generator, requests=requests, replies=replies)


if __name__ == "__main__":
    raise SystemExit(run())
