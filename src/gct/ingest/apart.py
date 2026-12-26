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
from collections.abc import Callable, Mapping, Sequence
from typing import TypedDict

from gct.ingest.pictures import Box, Drawn, PagePicture, WantedPassage

PAGE_SECONDS = 20.0
STUCK_SECONDS = 120.0
MOST_MEMORY = 3 * 1024**3
IDLE_SECONDS = 20.0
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
    width: int
    height: int
    marks: list[tuple[int, list[tuple[float, float, float, float]]]]
    done: bool
    failed: str


class DrawingStoppedError(Exception):
    pass


class DrawingInterrupted(BaseException):
    pass


class _Ended(Exception):
    pass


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

    def draw(
        self,
        document_id: str,
        original: Callable[[], bytes],
        suffix: str,
        pages: Sequence[int],
        passages: Sequence[WantedPassage] = (),
        stop: Callable[[], None] | None = None,
    ) -> tuple[Drawn, int | None]:
        with self._alone:
            for reused in (self._process is not None, False):
                same = reused and self._holds == document_id
                data = b"" if same else original()
                note: _Asked = {
                    "same": same,
                    "suffix": suffix,
                    "pages": list(pages),
                    "passages": [(p.id, p.page_or_slide, p.ordinal, p.text) for p in passages],
                }
                self._holds = None
                drawn, at = self._ask(note, data, stop)
                if at is None:
                    self._holds = document_id
                    return drawn, None
                if at in pages:
                    return drawn, at
                if drawn.pictures:
                    return drawn, None
                if not reused:
                    break
            raise DrawingStoppedError("Drawing this file was stopped before its first page.")

    def _wait(self, replies: int, stop: Callable[[], None]) -> None:
        while not select.select([replies], [], [], LOOK_SECONDS)[0]:
            try:
                stop()
            except BaseException as exc:
                self.stop()
                raise DrawingInterrupted from exc

    def _ask(
        self, note: _Asked, data: bytes, stop: Callable[[], None] | None
    ) -> tuple[Drawn, int | None]:
        drawn = Drawn([], {})
        at = 0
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
                    return drawn, None
                if "page" in told:
                    at = int(told["page"])
                    continue
                if picture:
                    width, height = int(told["width"]), int(told["height"])
                    drawn.pictures.append(PagePicture(at, width, height, picture))
                    drawn.marks.update(
                        {int(key): [Box(*box) for box in each] for key, each in told["marks"]}
                    )
                at = 0
        except _Ended, OSError, ValueError:
            self.stop()
            return drawn, at

    def _start(self) -> subprocess.Popen[bytes]:
        self._process = subprocess.Popen(
            self._command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env={},
            bufsize=0,
        )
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
    from gct.ingest.pictures import draw_each

    requests, replies = os.dup(0), os.dup(1)
    with open(os.devnull, "r+b") as nothing:
        os.dup2(nothing.fileno(), 0)
        os.dup2(nothing.fileno(), 1)
    signal.signal(signal.SIGPROF, signal.SIG_DFL)
    signal.signal(signal.SIGALRM, signal.SIG_DFL)
    threading.Thread(target=_keep_within, args=(MOST_MEMORY, os.getppid()), daemon=True).start()
    original = b""

    def starting(page: int) -> None:
        _allow(PAGE_SECONDS)
        _send(replies, {"page": page})

    while select.select([requests], [], [], IDLE_SECONDS)[0]:
        asked, data = _receive(requests)
        if not asked["same"]:
            original = data
        del data
        passages = [WantedPassage(*each) for each in asked["passages"]]
        _allow(PAGE_SECONDS)
        try:
            each_page = draw_each(original, asked["suffix"], asked["pages"], passages, starting)
            for picture, marks in each_page:
                if picture is None:
                    _send(replies, {})
                    continue
                boxes = [
                    [key, [[b.x0, b.y0, b.x1, b.y1] for b in found]] for key, found in marks.items()
                ]
                size = {"width": picture.width, "height": picture.height}
                _send(replies, {**size, "marks": boxes}, picture.image)
        except Exception as exc:
            _send(replies, {"failed": f"{type(exc).__name__} while opening the file"})
        else:
            _send(replies, {"done": True})
        _allow(0)


if __name__ == "__main__":
    try:
        main()
    except _Ended, BrokenPipeError:
        pass
