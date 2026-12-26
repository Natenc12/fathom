from __future__ import annotations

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
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import closing
from dataclasses import dataclass, field
from itertools import takewhile
from typing import TypedDict

from gct.ingest.pictures import Box, Drawn, PagePicture, WantedPassage

PAGE_SECONDS = 20.0
STUCK_SECONDS = 120.0
MOST_MEMORY = 3 * 1024**3
REOPEN_ABOVE = 512 * 1024**2
IDLE_SECONDS = 20.0
STEP_SECONDS = 3.0
LOOK_SECONDS = 0.2
_LONGEST_NOTE = 16 * 1024 * 1024
_LARGEST_PICTURE = 64 * 1024 * 1024
_SIZES = struct.Struct(">II")


class _Asked(TypedDict):
    same: bool
    suffix: str
    pages: list[int]
    passages: list[tuple[int, int, int, str]]


class _Told(TypedDict, total=False):
    page: int
    finished: int
    width: int
    height: int
    marks: list[tuple[int, list[tuple[float, float, float, float]]]]
    done: bool
    failed: str


class DrawingStoppedError(Exception):
    pass


class DrawingNotStartedError(Exception):
    pass


class DrawingInterrupted(BaseException):
    pass


class _Ended(Exception):
    pass


@dataclass
class Attempt:
    drawn: Drawn = field(default_factory=lambda: Drawn([], {}))
    tried: list[int] = field(default_factory=list)
    stopped_at: int | None = None
    stopped_among: list[int] = field(default_factory=list)


def _read_exactly(file: int, count: int) -> bytes:
    parts: list[bytes] = []
    while count:
        part = os.read(file, min(count, 1024 * 1024))
        if not part:
            raise _Ended
        parts.append(part)
        count -= len(part)
    return b"".join(parts)


def _receive(file: int) -> tuple[_Asked, bytes]:
    note, data = _SIZES.unpack(_read_exactly(file, _SIZES.size))
    return json.loads(_read_exactly(file, note)), _read_exactly(file, data)


def _send(file: int, note: Mapping[str, object], data: bytes = b"") -> None:
    text = json.dumps(note).encode()
    for part in (_SIZES.pack(len(text), len(data)) + text, data):
        left = memoryview(part)
        while left:
            left = left[os.write(file, left) :]


_COMMAND = (sys.executable, "-I", "-B", "-m", "gct.ingest.apart")


class Drawer:
    def __init__(self, command: Sequence[str] = _COMMAND) -> None:
        self._command = command
        self._alone = threading.Lock()
        self._process: subprocess.Popen[bytes] | None = None
        self._holds: str | None = None
        self._alone_in: tuple[str, set[int]] = ("", set())

    def draw(
        self,
        document_id: str,
        original: Callable[[], bytes],
        suffix: str,
        pages: Sequence[int],
        passages: Sequence[WantedPassage] = (),
        stop: Callable[[], None] | None = None,
    ) -> Attempt:
        with self._alone:
            while True:
                reused = self._process is not None
                same = reused and self._holds == document_id
                data = b"" if same else original()
                note: _Asked = {
                    "same": same,
                    "suffix": suffix,
                    "pages": self._together(document_id, pages),
                    "passages": [(p.id, p.page_or_slide, p.ordinal, p.text) for p in passages],
                }
                self._holds = None
                attempt = self._ask(note, data, stop)
                if self._process is not None:
                    self._holds = document_id
                    return attempt
                if attempt.stopped_among:
                    before = self._alone_in[1] if self._alone_in[0] == document_id else set()
                    self._alone_in = document_id, before | {*attempt.stopped_among}
                if attempt.tried:
                    return attempt
                if not reused and not attempt.stopped_among:
                    raise DrawingStoppedError(
                        "Drawing this file was stopped before its first page."
                    )

    def _together(self, document_id: str, pages: Sequence[int]) -> list[int]:
        among = self._alone_in[1] if self._alone_in[0] == document_id else set()
        return [*takewhile(lambda page: page not in among, pages)] or [*pages[:1]]

    def _wait(self, replies: int, stop: Callable[[], None]) -> None:
        while not select.select([replies], [], [], LOOK_SECONDS)[0]:
            try:
                stop()
            except BaseException as exc:
                self.stop()
                raise DrawingInterrupted from exc

    def _ask(self, note: _Asked, data: bytes, stop: Callable[[], None] | None) -> Attempt:
        attempt = Attempt()
        begun: list[int] = []
        process = self._process or self._start()
        assert process.stdin is not None and process.stdout is not None
        try:
            _send(process.stdin.fileno(), note, data)
            while True:
                if stop is not None:
                    self._wait(process.stdout.fileno(), stop)
                sizes = _read_exactly(process.stdout.fileno(), _SIZES.size)
                note_size, picture_size = _SIZES.unpack(sizes)
                if note_size > _LONGEST_NOTE or picture_size > _LARGEST_PICTURE:
                    raise _Ended
                told: _Told = json.loads(_read_exactly(process.stdout.fileno(), note_size))
                picture = _read_exactly(process.stdout.fileno(), picture_size)
                if "failed" in told:
                    raise DrawingStoppedError(told["failed"])
                if "done" in told:
                    if told["done"]:
                        attempt.tried = note["pages"]
                    return attempt
                if "page" in told:
                    begun.append(int(told["page"]))
                    continue
                at = int(told["finished"])
                if at not in begun:
                    raise _Ended
                begun.remove(at)
                if picture:
                    width, height = int(told["width"]), int(told["height"])
                    attempt.drawn.pictures.append(PagePicture(at, width, height, picture))
                    attempt.drawn.marks.update(
                        {int(key): [Box(*box) for box in each] for key, each in told["marks"]}
                    )
                attempt.tried.append(at)
        except _Ended, OSError, ValueError, KeyError:
            self.stop()
            if len(begun) == 1:
                attempt.stopped_at = begun[0]
                attempt.tried += begun
            else:
                attempt.stopped_among = begun
            return attempt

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
            raise DrawingNotStartedError("The drawing process could not be started.") from exc
        return self._process

    def stop(self) -> None:
        process, self._process, self._holds = self._process, None, None
        if process is not None:
            process.kill()
            process.communicate()


def _memory() -> int:
    if sys.platform == "linux":
        with open("/proc/self/statm") as sizes:
            return int(sizes.read().split()[1]) * resource.getpagesize()
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss


def _keep_within(memory: int, parent: int) -> None:
    while _memory() <= memory and os.getppid() == parent:
        time.sleep(0.05)
    os._exit(1)


def _allow(seconds: float) -> None:
    signal.setitimer(signal.ITIMER_PROF, seconds)
    signal.setitimer(signal.ITIMER_REAL, seconds and STUCK_SECONDS)


def main() -> None:
    from gct.ingest.pictures import Original, draw_each

    requests, replies = os.dup(0), os.dup(1)
    with open(os.devnull, "r+b") as nothing:
        os.dup2(nothing.fileno(), 0)
        os.dup2(nothing.fileno(), 1)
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
            _allow(PAGE_SECONDS)
            _send(replies, {"page": page})
            yield page

    while select.select([requests], [], [], IDLE_SECONDS)[0]:
        asked, data = _receive(requests)
        if not asked["same"]:
            original.close()
            original = Original(data)
        del data
        passages = [WantedPassage(*each) for each in asked["passages"]]
        _allow(PAGE_SECONDS)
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
        if _memory() > REOPEN_ABOVE:
            original.close()


if __name__ == "__main__":
    try:
        main()
    except _Ended, BrokenPipeError:
        pass
