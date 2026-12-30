from __future__ import annotations

import ctypes
import json
import os
import resource
import select
import signal
import struct
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Collection, Generator, Iterator, Mapping, Sequence
from contextlib import closing, contextmanager
from dataclasses import dataclass, field, replace
from itertools import takewhile
from pathlib import Path
from typing import TypedDict

from gct.ingest.drawn import Box, Drawn, PagePicture, WantedPassage
from gct.ingest.parse import FileSnapshot, FormUnit, ParsedUnit, ParseError, Read
from gct.ingest.pdf_text import may_hold_one
from gct.ingest.right_to_left import reads_from_the_right

PAGE_SECONDS = 20.0
STUCK_SECONDS = 120.0
READ_PAGE_SECONDS = 60.0
READ_STUCK_SECONDS = 240.0
MARK_SECONDS = 5.0
MARK_PAGE_SECONDS = 0.05
MOST_MARK_SECONDS = 60.0
MARK_STUCK_TIMES = 4
TURN_PAGE_SECONDS = 2.0
TURN_SECONDS = 60.0
TURN_SECONDS_A_PAGE = 0.25
MOST_TURN_SECONDS = 600.0
MOST_TURNS_LOST = 3
MOST_MEMORY = 3 * 1024**3
MOST_MARK_MEMORY = 512 * 1024**2
MOST_KEPT_MEMORY = 512 * 1024**2
IDLE_SECONDS = 20.0
STEP_SECONDS = 3.0
LOOK_SECONDS = 0.2
_LONGEST_NOTE = 16 * 1024 * 1024
_MOST_DATA = 64 * 1024 * 1024
_MOST_PRINTED = 1_000
_SIZES = struct.Struct(">II")
_TASK_INFO = 4


class _Asked(TypedDict):
    same: bool
    suffix: str
    pages: list[int]
    passages: list[tuple[int, int, int, str]]
    compare: bool


class _AskedToRead(TypedDict):
    read: str
    count_pictures_on: list[int] | None
    covering: bool


class _AskedToMark(TypedDict):
    mark: list[int]
    typed: list[tuple[int, ...]]


class _AskedToTurn(TypedDict):
    turn: list[int]
    forms: list[tuple[int, str]]


class _Turned(TypedDict, total=False):
    turning: int
    turned: int
    printed: str
    typed: list[int]


class _Marked(TypedDict, total=False):
    marked: int


class _Read(TypedDict, total=False):
    page: int
    of: int
    text_of: int
    printed: str
    typed: tuple[int, ...]
    found: int
    refused: str
    why: str
    missing: str
    errno: int


class _Told(TypedDict, total=False):
    page: int
    finished: int
    width: int
    height: int
    marks: list[tuple[int, list[tuple[float, float, float, float]]]]
    looking: bool
    words: bool
    done: bool
    failed: str
    missing: str


class DrawingStoppedError(Exception):
    pass


class ReadingStoppedError(Exception):
    pass


class NotStartedError(Exception):
    pass


class Interrupted(BaseException):
    pass


class _Ended(Exception):
    pass


@dataclass
class Attempt:
    drawn: Drawn = field(default_factory=lambda: Drawn([], {}))
    tried: list[int] = field(default_factory=list)
    stopped_at: int | None = None
    stopped_among: list[int] = field(default_factory=list)
    stopped_looking: bool = False


def _read_exactly(file: int, count: int) -> bytes:
    parts: list[bytes] = []
    while count:
        part = os.read(file, min(count, 1024 * 1024))
        if not part:
            raise _Ended
        parts.append(part)
        count -= len(part)
    return b"".join(parts)


def _receive(file: int, most_data: int) -> tuple[bytes, bytes]:
    note, data = _SIZES.unpack(_read_exactly(file, _SIZES.size))
    if note > _LONGEST_NOTE or data > most_data:
        raise _Ended
    return _read_exactly(file, note), _read_exactly(file, data)


def _send(file: int, note: Mapping[str, object], data: bytes = b"") -> None:
    text = json.dumps(note).encode()
    for part in (_SIZES.pack(len(text), len(data)) + text, data):
        left = memoryview(part)
        while left:
            left = left[os.write(file, left) :]


_COMMAND = (sys.executable, "-I", "-B", "-m", "gct.ingest.apart")


class _Apart:
    def __init__(self, command: Sequence[str] = _COMMAND) -> None:
        self._command = command
        self._alone = threading.Lock()
        self._process: subprocess.Popen[bytes] | None = None

    def _replies(
        self, note: Mapping[str, object], data: bytes, stop: Callable[[], None] | None
    ) -> Generator[tuple[bytes, bytes]]:
        process = self._process or self._start()
        assert process.stdin is not None and process.stdout is not None
        try:
            _send(process.stdin.fileno(), note, data)
            while True:
                if stop is not None:
                    self._wait(process.stdout.fileno(), stop)
                yield _receive(process.stdout.fileno(), _MOST_DATA)
        except OSError as exc:
            raise _Ended from exc

    def _wait(self, replies: int, stop: Callable[[], None]) -> None:
        while not select.select([replies], [], [], LOOK_SECONDS)[0]:
            self._look(stop)

    def _look(self, stop: Callable[[], None]) -> None:
        try:
            stop()
        except BaseException as exc:
            self.stop()
            raise Interrupted from exc

    @contextmanager
    def _in_turn(self, stop: Callable[[], None] | None) -> Iterator[None]:
        while not self._alone.acquire(timeout=-1 if stop is None else LOOK_SECONDS):
            try:
                if stop is not None:
                    stop()
            except BaseException as exc:
                raise Interrupted from exc
        try:
            yield
        finally:
            self._alone.release()

    def _start(self) -> subprocess.Popen[bytes]:
        try:
            self._process = subprocess.Popen(
                self._command,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env={},
                bufsize=0,
            )
        except OSError as exc:
            raise NotStartedError("The separate process could not be started.") from exc
        return self._process

    def stop(self) -> None:
        process, self._process = self._process, None
        if process is not None:
            process.kill()
            process.communicate()


class Reader(_Apart):
    def read(
        self, snapshot: FileSnapshot, read: Read, stop: Callable[[], None] | None = None
    ) -> list[ParsedUnit]:
        units, _ = self._ask(snapshot, None, False, read, stop)
        if Path(snapshot.name).suffix.lower() == ".pdf":
            if not any(unit.unreadable for unit in units):
                units = self._with_right_to_left(snapshot, units, stop)
            return self._with_raised_numbers(snapshot, units, stop)
        return units

    def count_with_pictures(
        self,
        snapshot: FileSnapshot,
        pages: Collection[int],
        stop: Callable[[], None] | None = None,
        *,
        covering: bool = False,
    ) -> int:
        return self._ask(snapshot, sorted(pages), covering, None, stop)[1]

    def _with_right_to_left(
        self, snapshot: FileSnapshot, units: list[ParsedUnit], stop: Callable[[], None] | None
    ) -> list[ParsedUnit]:
        waiting = {
            each.page_or_slide: each
            for each in units
            if reads_from_the_right(each.printed if isinstance(each, FormUnit) else each.text)
        }
        turned: dict[int, ParsedUnit] = {}
        lost = 0
        ends_at = time.monotonic() + seconds_to_turn(len(waiting))
        with self._alone:
            while waiting and lost < MOST_TURNS_LOST and time.monotonic() < ends_at:
                reused, begun, finished = self._process is not None, 0, False
                try:
                    for text, data in self._replies(*_to_turn(snapshot, waiting), stop):
                        told: _Turned = json.loads(text)
                        if "turning" in told:
                            begun = told["turning"]
                        elif "turned" in told:
                            unit = replace(waiting.pop(begun), text=data.decode())
                            if isinstance(unit, FormUnit):
                                typed = tuple(told["typed"])
                                unit = replace(unit, printed=told["printed"], typed_lines=typed)
                            turned[begun] = unit
                        else:
                            finished = True
                            waiting.clear()
                            break
                        if stop is not None:
                            self._look(stop)
                        if time.monotonic() > ends_at:
                            break
                except _Ended, NotStartedError, ValueError, KeyError:
                    if begun:
                        waiting.pop(begun, None)
                        lost += 1
                    elif not reused:
                        break
                except Interrupted as interrupted:
                    assert interrupted.__cause__ is not None
                    raise interrupted.__cause__ from None
                finally:
                    if not finished:
                        self.stop()
        return [turned.get(each.page_or_slide, each) for each in units]

    def _with_raised_numbers(
        self, snapshot: FileSnapshot, units: list[ParsedUnit], stop: Callable[[], None] | None
    ) -> list[ParsedUnit]:
        asked = {each.page_or_slide: each for each in units if may_hold_one(each.text)}
        pages = {number: each.text for number, each in asked.items()}
        if not pages:
            return units
        texts = json.dumps(list(pages.values())).encode()
        note: _AskedToMark = {
            "mark": [len(texts), *pages],
            "typed": [
                each.typed_lines if isinstance(each, FormUnit) else () for each in asked.values()
            ],
        }
        marked: dict[int, str] = {}
        with self._alone:
            for reused in (self._process is not None, False):
                begun = finished = False
                try:
                    replies = self._replies(note, texts + snapshot.data, stop)
                    next(replies)
                    begun = True
                    for text, data in replies:
                        told: _Marked = json.loads(text)
                        if "marked" not in told:
                            finished = True
                            break
                        marked[told["marked"]] = data.decode()
                        if stop is not None:
                            stop()
                    break
                except _Ended, ValueError, NotStartedError:
                    if begun or not reused:
                        break
                except Interrupted as interrupted:
                    assert interrupted.__cause__ is not None
                    raise interrupted.__cause__ from None
                finally:
                    if not finished:
                        self.stop()
        return [
            replace(each, text=marked.get(each.page_or_slide, each.text)) if each.text else each
            for each in units
        ]

    def _ask(
        self,
        snapshot: FileSnapshot,
        count_pictures_on: list[int] | None,
        covering: bool,
        read: Read | None,
        stop: Callable[[], None] | None,
    ) -> tuple[list[ParsedUnit], int]:
        note: _AskedToRead = {
            "read": snapshot.name,
            "count_pictures_on": count_pictures_on,
            "covering": covering,
        }
        with self._alone:
            for reused in (self._process is not None, False):
                units: list[ParsedUnit] = []
                heard = finished = False
                try:
                    for text, page_text in self._replies(note, snapshot.data, stop):
                        told: _Read = json.loads(text)
                        heard = True
                        if "text_of" in told:
                            given = page_text.decode(), snapshot.name, told["text_of"]
                            units.append(
                                FormUnit(*given, told["printed"], tuple(told["typed"]))
                                if "printed" in told
                                else ParsedUnit(*given)
                            )
                        elif "page" in told:
                            if read is not None:
                                read(told["page"], told["of"])
                        else:
                            finished = True
                            if "found" not in told:
                                raise _theirs(told)
                            return units, told["found"]
                except _Ended:
                    if heard or not reused:
                        break
                except Interrupted as interrupted:
                    assert interrupted.__cause__ is not None
                    raise interrupted.__cause__ from None
                finally:
                    if not finished:
                        self.stop()
            raise ReadingStoppedError("Reading this file was stopped.")


def seconds_to_turn(pages: int) -> float:
    return min(TURN_SECONDS + TURN_SECONDS_A_PAGE * pages, MOST_TURN_SECONDS)


def _to_turn(snapshot: FileSnapshot, units: Mapping[int, ParsedUnit]) -> tuple[_AskedToTurn, bytes]:
    texts = json.dumps([each.text for each in units.values()]).encode()
    forms = [(number, each.printed) for number, each in units.items() if isinstance(each, FormUnit)]
    return {"turn": [len(texts), *units], "forms": forms}, texts + snapshot.data


def _theirs(told: _Read) -> Exception:
    if "refused" in told:
        return ParseError(told["refused"], told["why"])
    if "missing" in told:
        from pypdf.errors import DependencyError

        return DependencyError(told["missing"])
    return OSError(told["errno"], told["why"])


class Drawer(_Apart):
    def __init__(self, command: Sequence[str] = _COMMAND) -> None:
        super().__init__(command)
        self._holds: str | None = None
        self._alone_in: tuple[str, set[int]] = ("", set())
        self._stopped_looking_in: str | None = None

    def draw(
        self,
        document_id: str,
        original: Callable[[], bytes],
        suffix: str,
        pages: Sequence[int],
        passages: Sequence[WantedPassage] = (),
        stop: Callable[[], None] | None = None,
        words: Callable[[], Mapping[int, str]] | None = None,
    ) -> Attempt:
        with self._in_turn(stop):
            while True:
                reused = self._process is not None
                same = reused and self._holds == document_id
                data = b"" if same else original()
                note: _Asked = {
                    "same": same,
                    "suffix": suffix,
                    "pages": self._together(document_id, pages),
                    "passages": [(p.id, p.page_or_slide, p.ordinal, p.text) for p in passages],
                    "compare": words is not None and self._stopped_looking_in != document_id,
                }
                self._holds = None
                attempt = self._ask(note, data, stop, words or dict)
                if self._process is not None:
                    self._holds = document_id
                    return attempt
                if attempt.stopped_among:
                    before = self._alone_in[1] if self._alone_in[0] == document_id else set()
                    self._alone_in = document_id, before | {*attempt.stopped_among}
                if attempt.stopped_looking:
                    self._stopped_looking_in = document_id
                if attempt.tried:
                    return attempt
                if attempt.stopped_looking:
                    continue
                if not reused and not attempt.stopped_among:
                    raise DrawingStoppedError(
                        "Drawing this file was stopped before its first page."
                    )

    def _together(self, document_id: str, pages: Sequence[int]) -> list[int]:
        among = self._alone_in[1] if self._alone_in[0] == document_id else set()
        return [*takewhile(lambda page: page not in among, pages)] or [*pages[:1]]

    def _ask(
        self,
        note: _Asked,
        data: bytes,
        stop: Callable[[], None] | None,
        words: Callable[[], Mapping[int, str]],
    ) -> Attempt:
        attempt = Attempt()
        begun: list[int] = []
        looking = False
        try:
            for text, picture in self._replies(note, data, stop):
                told: _Told = json.loads(text)
                if "missing" in told:
                    raise NotStartedError(told["missing"])
                if "failed" in told:
                    raise DrawingStoppedError(told["failed"])
                if "done" in told:
                    if told["done"]:
                        attempt.tried = note["pages"]
                    return attempt
                if "looking" in told:
                    looking = told["looking"]
                    if told.get("words"):
                        self._tell(words)
                    continue
                if "page" in told:
                    begun.append(int(told["page"]))
                    continue
                at = int(told["finished"])
                if at not in begun:
                    raise _Ended
                if picture:
                    width, height = int(told["width"]), int(told["height"])
                    attempt.drawn.pictures.append(PagePicture(at, width, height, picture))
                    attempt.drawn.marks.update(
                        {int(key): [Box(*box) for box in each] for key, each in told["marks"]}
                    )
                begun.remove(at)
                attempt.tried.append(at)
            raise _Ended
        except _Ended, ValueError, KeyError, TypeError:
            self.stop()
            if looking:
                attempt.stopped_looking = True
            elif len(begun) == 1:
                attempt.stopped_at = begun[0]
                attempt.tried += begun
            else:
                attempt.stopped_among = begun
            return attempt

    def _tell(self, words: Callable[[], Mapping[int, str]]) -> None:
        try:
            told = json.dumps(dict(words())).encode()
        except BaseException:
            self.stop()
            raise
        assert self._process is not None and self._process.stdin is not None
        try:
            _send(self._process.stdin.fileno(), {}, told)
        except OSError as exc:
            raise _Ended from exc

    def stop(self) -> None:
        super().stop()
        self._holds = None


def _memory_now() -> int:
    if sys.platform == "linux":
        with open("/proc/self/statm") as sizes:
            return int(sizes.read().split()[1]) * resource.getpagesize()
    figures = (ctypes.c_uint64 * 12)()
    size = ctypes.sizeof(figures)
    asked = os.getpid(), _TASK_INFO, ctypes.c_uint64(0), figures, size
    return figures[1] if ctypes.CDLL(None).proc_pidinfo(*asked) == size else _memory()


def _memory() -> int:
    if sys.platform == "linux":
        return _memory_now()
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss


def _keep_within(memory: int, parent: int) -> None:
    while _memory() <= memory and os.getppid() == parent:
        time.sleep(0.05)
    os._exit(1)


def _keep_marking_within(memory: int, marked: threading.Event) -> None:
    while not marked.wait(0.02):
        if _memory_now() > memory:
            os._exit(1)


def seconds_to_mark(pages: int) -> float:
    return min(MARK_SECONDS + MARK_PAGE_SECONDS * pages, MOST_MARK_SECONDS)


def _mark(replies: int, asked: _AskedToMark, data: bytes) -> None:
    from gct.ingest.pdf_text import with_raised_numbers

    _send(replies, {})
    size, *numbers = asked["mark"]
    pages = dict(zip(numbers, json.loads(data[:size]), strict=True))
    seconds = seconds_to_mark(len(pages))
    marked = threading.Event()
    limit = _memory_now() + MOST_MARK_MEMORY
    threading.Thread(target=_keep_marking_within, args=(limit, marked), daemon=True).start()
    _allow(seconds, MARK_STUCK_TIMES * seconds)
    try:
        typed = dict(zip(numbers, asked["typed"], strict=True))
        for number, text in with_raised_numbers(data[size:], pages, typed):
            if text != pages[number]:
                _send(replies, {"marked": number}, text.encode())
    except _Ended, BrokenPipeError:
        raise
    except Exception:
        pass
    marked.set()
    _allow(0)
    _send(replies, {})


def _turn(replies: int, asked: _AskedToTurn, data: bytes) -> None:
    from gct.ingest.parse import with_right_to_left

    size, *numbers = asked["turn"]
    forms = dict(asked["forms"])
    snapshot = FileSnapshot("", data[size:])
    turned = threading.Event()
    limit = _memory_now() + MOST_MARK_MEMORY
    threading.Thread(target=_keep_marking_within, args=(limit, turned), daemon=True).start()

    def each_page() -> Iterator[ParsedUnit]:
        for number, text in zip(numbers, json.loads(data[:size]), strict=True):
            _allow(TURN_PAGE_SECONDS, MARK_STUCK_TIMES * TURN_PAGE_SECONDS)
            _send(replies, {"turning": number})
            printed = forms.get(number)
            unit = ParsedUnit(text, "", number)
            yield unit if printed is None else FormUnit(text, "", number, printed)

    _allow(MARK_SECONDS, MARK_STUCK_TIMES * MARK_SECONDS)
    try:
        for unit in with_right_to_left(snapshot, each_page()):
            note: _Turned = {"turned": unit.page_or_slide}
            if isinstance(unit, FormUnit):
                note["printed"] = unit.printed[:_MOST_PRINTED]
                note["typed"] = list(unit.typed_lines)
            _send(replies, note, unit.text.encode())
    except _Ended, MemoryError, BrokenPipeError:
        raise
    except Exception:
        pass
    turned.set()
    _allow(0)
    _send(replies, {})


def _allow(seconds: float, stuck_seconds: float = 0) -> None:
    signal.setitimer(signal.ITIMER_PROF, seconds)
    signal.setitimer(signal.ITIMER_REAL, stuck_seconds)


def _read_file(replies: int, asked: _AskedToRead, original: bytes) -> None:
    try:
        import pypdf.errors
    except Exception as exc:
        _send(replies, {"missing": str(exc)})
        return

    from gct.ingest.parse import parse_file
    from gct.ingest.pictures import count_with_pictures

    name, pages = asked["read"], asked["count_pictures_on"]

    def read(number: int, total: int) -> None:
        _allow(READ_PAGE_SECONDS, READ_STUCK_SECONDS)
        _send(replies, {"page": number, "of": total})

    _allow(READ_PAGE_SECONDS, READ_STUCK_SECONDS)
    found = 0
    try:
        if pages is None:
            for unit in parse_file(FileSnapshot(name, original), read=read):
                note: _Read = {"text_of": unit.page_or_slide}
                if isinstance(unit, FormUnit):
                    note["printed"] = unit.printed[:_MOST_PRINTED]
                    note["typed"] = unit.typed_lines
                _send(replies, note, unit.text.encode())
        else:
            suffix, covering = Path(name).suffix, asked["covering"]
            found = count_with_pictures(original, suffix, pages, covering)
    except ParseError as exc:
        _send(replies, {"refused": exc.reason, "why": str(exc)})
    except pypdf.errors.DependencyError as exc:
        _send(replies, {"missing": str(exc)})
    except _Ended, MemoryError, BrokenPipeError:
        raise
    except OSError as exc:
        _send(replies, {"errno": exc.errno or 0, "why": exc.strerror or str(exc)})
    except Exception as exc:
        why = f"{type(exc).__name__} while reading the file"
        _send(replies, {"refused": "unparseable", "why": why})
    else:
        _send(replies, {"found": found})
    _allow(0)


_STEPS: dict[str, Callable] = {"read": _read_file, "turn": _turn, "mark": _mark}


def main() -> None:
    requests, replies = os.dup(0), os.dup(1)
    with open(os.devnull, "r+b") as nothing:
        os.dup2(nothing.fileno(), 0)
        os.dup2(nothing.fileno(), 1)
    try:
        from gct.ingest.own_page import OwnPages
        from gct.ingest.pictures import Original, draw_each
    except Exception as exc:
        _receive(requests, sys.maxsize)
        _send(replies, {"missing": str(exc)})
        return
    signal.signal(signal.SIGPROF, signal.SIG_DFL)
    signal.signal(signal.SIGALRM, signal.SIG_DFL)
    threading.Thread(target=_keep_within, args=(MOST_MEMORY, os.getppid()), daemon=True).start()
    original = Original(b"")
    done = True

    def begun_in_time(pages: Sequence[int]) -> Iterator[int]:
        nonlocal done
        ends_at: float | None = None
        for page in pages:
            if ends_at is not None and time.monotonic() > ends_at:
                done = False
                return
            ends_at = ends_at or time.monotonic() + STEP_SECONDS
            _allow(PAGE_SECONDS, STUCK_SECONDS)
            _send(replies, {"page": page})
            yield page

    @contextmanager
    def looking() -> Iterator[None]:
        _allow(PAGE_SECONDS, STUCK_SECONDS)
        _send(replies, {"looking": True})
        yield
        _send(replies, {"looking": False})
        _allow(PAGE_SECONDS, STUCK_SECONDS)

    def words() -> dict[int, str]:
        _send(replies, {"looking": True, "words": True})
        told = json.loads(_receive(requests, sys.maxsize)[1])
        return {int(page): text for page, text in told.items()}

    while select.select([requests], [], [], IDLE_SECONDS)[0]:
        text, data = _receive(requests, sys.maxsize)
        step = next((each for name, each in _STEPS.items() if name in json.loads(text)), None)
        if step is not None:
            step(replies, json.loads(text), data)
            del data
            if _memory_now() > MOST_KEPT_MEMORY:
                return
            continue
        asked: _Asked = json.loads(text)
        if not asked["same"]:
            original.close()
            original = Original(data, OwnPages(words, looking))
        if not asked["compare"]:
            original.own_pages = None
        del data
        passages = [WantedPassage(*each) for each in asked["passages"]]
        _allow(PAGE_SECONDS, STUCK_SECONDS)
        done = True
        try:
            pages = begun_in_time(asked["pages"])
            with closing(draw_each(original, asked["suffix"], pages, passages)) as each_page:
                for page, picture, marks in each_page:
                    if picture is None:
                        _send(replies, {"finished": page})
                    else:
                        boxes = [
                            [key, [[b.x0, b.y0, b.x1, b.y1] for b in found]]
                            for key, found in marks.items()
                        ]
                        size = {"width": picture.width, "height": picture.height}
                        _send(replies, {"finished": page, **size, "marks": boxes}, picture.image)
                    if _memory() > MOST_MEMORY:
                        _send(replies, {"done": False})
                        return
        except Exception as exc:
            _send(replies, {"failed": f"{type(exc).__name__} while opening the file"})
        else:
            _send(replies, {"done": done})
        _allow(0)
        if _memory_now() > MOST_KEPT_MEMORY:
            original.close()


if __name__ == "__main__":
    try:
        main()
    except _Ended, BrokenPipeError:
        pass
