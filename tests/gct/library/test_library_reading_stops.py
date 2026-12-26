"""A file that cannot be read to its end is refused, and Stop works while one page is being read."""

from __future__ import annotations

import errno
import sys
import time
from pathlib import Path

import pytest
from pptx import Presentation

from gct.ingest.apart import Reader
from gct.library import Library, importer
from gct.library.importer import Imported, RefusalReason, Refused

NEVER_ENDS = "while True: pass"
TAKES_ALL_MEMORY = "kept = [bytes(20_000_000)]\n        while True: kept.append(kept[0] + b'.')"
CRASHES = "os.abort()"

SLIDES = 4


def reader(*, at: int = 0, how: str = "pass", seconds: float = 1, idle: float = 20) -> Reader:
    """The real reading process, with low limits and a slide that goes wrong while it is read."""
    return Reader(
        [
            sys.executable,
            "-I",
            "-c",
            f"""
import os
from gct.ingest import apart, parse

real_file = parse.parse_file

def parse_file(path, *, read):
    def each(number, total):
        read(number, total)
        if number + 1 == {at}:
            go_wrong()
    if {at} == 1:
        go_wrong()
    return real_file(path, read=each)

def go_wrong():
    if True:
        {how}

parse.parse_file = parse_file
apart.READ_PAGE_SECONDS = {seconds}
apart.MOST_MEMORY = 500_000_000
apart.IDLE_SECONDS = {idle}
apart.main()
""",
        ]
    )


@pytest.fixture
def class_id(library: Library) -> str:
    return library.create_class("Hydrology").id


@pytest.fixture
def deck(tmp_path: Path) -> Path:
    made = Presentation()
    for number in range(1, SLIDES + 1):
        slide = made.slides.add_slide(made.slide_layouts[5])
        slide.shapes.title.text = f"Wells, slide {number}"
    made.save(str(tmp_path / "wells.pptx"))
    return tmp_path / "wells.pptx"


@pytest.mark.parametrize("at", [1, 3])
@pytest.mark.parametrize("how", [NEVER_ENDS, TAKES_ALL_MEMORY, CRASHES])
def test_a_file_that_stops_the_reading_is_refused_and_the_next_one_is_read(
    library: Library,
    class_id: str,
    deck: Path,
    monkeypatch: pytest.MonkeyPatch,
    how: str,
    at: int,
):
    seen: list[int] = []
    monkeypatch.setattr(importer, "_reader", reader(at=at, how=how))

    refused = importer.import_file(
        library, class_id, deck, read=lambda number, total: seen.append(number)
    )

    assert refused == Refused(
        RefusalReason.TOO_LONG,
        "wells.pptx took too much time or memory to read, so the tutor stopped. "
        "Split it into smaller decks and import each one. "
        "Saving a fresh copy first may also help.",
    )
    assert seen == list(range(1, at))
    assert library.list_documents(class_id) == []

    monkeypatch.setattr(importer, "_reader", reader())
    assert isinstance(importer.import_file(library, class_id, deck), Imported)


@pytest.mark.parametrize("at", [1, 3])
def test_stop_ends_an_import_while_one_slide_is_being_read(
    library: Library, class_id: str, deck: Path, monkeypatch: pytest.MonkeyPatch, at: int
):
    used = reader(at=at, how=NEVER_ENDS, seconds=60)
    monkeypatch.setattr(importer, "_reader", used)
    stops_at = time.monotonic() + 2

    class Stopped(Exception):
        pass

    def stop() -> None:
        if time.monotonic() > stops_at:
            raise Stopped

    with pytest.raises(Stopped):
        importer.import_file(library, class_id, deck, stop=stop)

    assert time.monotonic() - stops_at < 10
    assert library.list_documents(class_id) == []
    assert used._process is None


def test_a_reading_process_that_cannot_start_is_a_plain_refusal(
    library: Library, class_id: str, deck: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(importer, "_reader", Reader([str(tmp_path / "no-such-program")]))

    assert importer.import_file(library, class_id, deck) == Refused(
        RefusalReason.NO_WORKING_COPY,
        "The tutor could not start reading wells.pptx. "
        "Try again; if it keeps happening, restart the Mac.",
    )


@pytest.mark.parametrize(
    ("raised", "reason"),
    [
        (f"raise OSError({errno.ENOSPC}, 'No space left')", RefusalReason.DISK_FULL),
        (f"raise OSError({errno.EIO}, 'Input/output error')", RefusalReason.NO_WORKING_COPY),
        (
            "from pypdf.errors import DependencyError; raise DependencyError('gone')",
            RefusalReason.INSTALL_INCOMPLETE,
        ),
        ("raise parse.ParseError('protected', 'locked')", RefusalReason.PROTECTED),
        ("raise RecursionError", RefusalReason.UNPARSEABLE),
        ("raise MemoryError", RefusalReason.TOO_LONG),
    ],
)
def test_a_failure_in_the_reading_process_gives_the_same_refusal_as_before(
    library: Library,
    class_id: str,
    deck: Path,
    monkeypatch: pytest.MonkeyPatch,
    raised: str,
    reason: RefusalReason,
):
    monkeypatch.setattr(importer, "_reader", reader(at=1, how=raised))

    refused = importer.import_file(library, class_id, deck)

    assert isinstance(refused, Refused)
    assert refused.reason is reason


def test_the_reading_process_ends_when_idle_and_the_next_file_starts_another(
    library: Library, class_id: str, deck: Path, monkeypatch: pytest.MonkeyPatch
):
    used = reader(idle=0.1)
    monkeypatch.setattr(importer, "_reader", used)
    other = library.create_class("Rivers").id
    assert isinstance(importer.import_file(library, class_id, deck), Imported)
    first = used._process
    assert first is not None
    assert first.wait(timeout=10) == 0

    assert isinstance(importer.import_file(library, other, deck), Imported)

    assert used._process is not first
    used.stop()
