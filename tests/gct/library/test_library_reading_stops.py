"""A file that cannot be read to its end is refused, and Stop works while one page is being read."""

from __future__ import annotations

import errno
import sqlite3
import sys
import time
from pathlib import Path

import pytest
from pptx import Presentation
from reportlab.pdfgen.canvas import Canvas

from gct.ingest import apart
from gct.ingest.apart import Reader
from gct.ingest.parse import FileSnapshot
from gct.library import Library, importer
from gct.library.importer import Imported, RefusalReason, Refused

NEVER_ENDS = "while True: pass"
TAKES_MUCH_MEMORY = "kept = [bytearray(b'.') * 20_000_000 for _ in range(50)]; time.sleep(20)"
WAITS_FOR_EVER = "time.sleep(20)"
CRASHES = "os.abort()"

SLIDES = 4


def reader(
    *,
    at: int = 0,
    how: str = "pass",
    each: str = "pass",
    count: str = "pass",
    seconds: float = 1,
    stuck: float = 60,
    kept: int = 500_000_000,
    idle: float = 20,
    mark: str = "pass",
    mark_page: str = "pass",
    mark_each: str = "pass",
) -> Reader:
    """The real reading process, with low limits and a slide that goes wrong while it is read."""
    return Reader(
        [
            sys.executable,
            "-I",
            "-c",
            f"""
import os, time
from gct.ingest import apart, parse, pdf_text, pictures

real_file, real_count = parse.parse_file, pictures.count_with_pictures

real_mark = pdf_text.with_raised_numbers

def with_raised_numbers(*asked):
    {mark}
    return real_mark(*asked)

pdf_text.with_raised_numbers = with_raised_numbers

real_page = pdf_text._beside_typed

def beside_typed(text, *asked):
    {mark_each}
    if "page 3" in text:
        {mark_page}
    return real_page(text, *asked)

pdf_text._beside_typed = beside_typed

def count_with_pictures(*asked):
    {count}
    return real_count(*asked)

def work(seconds):
    ends = time.process_time() + seconds
    while time.process_time() < ends: pass

def parse_file(path, *, read):
    def each(number, total):
        read(number, total)
        {each}
        if number + 1 == {at}:
            go_wrong()
    if {at} == 1:
        go_wrong()
    return real_file(path, read=each)

def go_wrong():
    if True:
        {how}

parse.parse_file = parse_file
pictures.count_with_pictures = count_with_pictures
apart.READ_PAGE_SECONDS = {seconds}
apart.READ_STUCK_SECONDS = {stuck}
apart.MOST_KEPT_MEMORY = {kept}
apart.MOST_MEMORY = 500_000_000
apart.MARK_SECONDS = {seconds}
apart.MOST_MARK_MEMORY = 200_000_000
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
@pytest.mark.parametrize(
    ("how", "limits"),
    [
        (NEVER_ENDS, {"seconds": 1}),
        (WAITS_FOR_EVER, {"stuck": 1}),
        (TAKES_MUCH_MEMORY, {"seconds": 60}),
        (CRASHES, {}),
    ],
    ids=["never ends", "waits for ever", "takes much memory", "crashes"],
)
def test_a_file_that_stops_the_reading_is_refused_and_the_next_one_is_read(
    library: Library,
    class_id: str,
    deck: Path,
    monkeypatch: pytest.MonkeyPatch,
    how: str,
    limits: dict[str, float],
    at: int,
):
    seen: list[int] = []
    monkeypatch.setattr(importer, "_reader", reader(at=at, how=how, **limits))

    refused = importer.import_file(
        library, class_id, deck, read=lambda number, total: seen.append(number)
    )

    assert refused == Refused(
        RefusalReason.TOO_LONG,
        "wells.pptx took too much time or memory to read, so Fathom stopped. "
        "Split it into smaller decks and add each one. "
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


def test_a_long_file_is_read_when_each_slide_is_within_the_limit(
    library: Library, class_id: str, deck: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(importer, "_reader", reader(each="work(0.7)", seconds=1.5))

    assert isinstance(importer.import_file(library, class_id, deck), Imported)


def test_stop_ends_an_import_while_pages_without_text_are_being_counted(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    made = Presentation()
    made.slides.add_slide(made.slide_layouts[5]).shapes.title.text = "Wells"
    for _ in range(3):
        made.slides.add_slide(made.slide_layouts[6])
    made.save(str(tmp_path / "photos.pptx"))
    used = reader(count=NEVER_ENDS, seconds=15)
    monkeypatch.setattr(importer, "_reader", used)
    stops_at = time.monotonic() + 2

    class Stopped(Exception):
        pass

    def stop() -> None:
        if time.monotonic() > stops_at:
            raise Stopped

    with pytest.raises(Stopped):
        importer.import_file(library, class_id, tmp_path / "photos.pptx", stop=stop)

    assert 0 <= time.monotonic() - stops_at < 10
    assert library.list_documents(class_id) == []


def test_a_file_that_needed_much_memory_leaves_none_of_it_to_the_next(
    library: Library, class_id: str, deck: Path, monkeypatch: pytest.MonkeyPatch
):
    used = reader(kept=1)
    monkeypatch.setattr(importer, "_reader", used)
    assert isinstance(importer.import_file(library, class_id, deck), Imported)
    first = used._process
    assert first is not None
    assert first.wait(timeout=10) == 0

    other = library.create_class("Rivers").id
    assert isinstance(importer.import_file(library, other, deck), Imported)
    used.stop()


def test_a_reading_process_that_cannot_start_is_a_plain_refusal(
    library: Library, class_id: str, deck: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(importer, "_reader", Reader([str(tmp_path / "no-such-program")]))

    assert importer.import_file(library, class_id, deck) == Refused(
        RefusalReason.NO_WORKING_COPY,
        "Fathom could not start reading wells.pptx. "
        "Try again; if it keeps happening, restart the Mac.",
    )


@pytest.mark.parametrize(
    "library_name", ["pypdfium2", "lxml.etree", "PIL._imaging", "pptx", "pypdf._reader"]
)
@pytest.mark.parametrize("error", ["ImportError", "OSError", "SyntaxError"])
def test_with_a_damaged_install_every_file_is_refused_as_that_and_not_as_too_much(
    library: Library,
    class_id: str,
    deck: Path,
    monkeypatch: pytest.MonkeyPatch,
    library_name: str,
    error: str,
):
    """A library that is gone raises ImportError; one that is cut short can raise anything."""
    damaged = Reader(
        [
            sys.executable,
            "-I",
            "-c",
            f"""
import sys

class Damaged:
    def find_spec(self, name, path=None, target=None):
        if name == {library_name!r}:
            raise {error}("it will not load")

sys.meta_path.insert(0, Damaged())
from gct.ingest import apart
apart.main()
""",
        ]
    )
    monkeypatch.setattr(importer, "_reader", damaged)

    refused = [importer.import_file(library, class_id, deck) for _ in range(2)]
    damaged.stop()
    for each in refused:
        assert isinstance(each, Refused)
        assert each.reason is RefusalReason.INSTALL_INCOMPLETE
        assert "part of its own installation is missing" in each.message
    assert library.list_documents(class_id) == []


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


def write_page(page: Canvas, text: str = "The sample holds 10") -> None:
    page.setFont("Times-Roman", 12)
    page.drawString(72, 700, text)
    end = 72 + page.stringWidth(text, "Times-Roman", 12)
    page.setFont("Times-Roman", 8)
    page.drawString(end, 704.5, "23")
    page.setFont("Times-Roman", 12)
    page.drawString(end + 8, 700, " particles")


@pytest.fixture
def notes(tmp_path: Path) -> Path:
    page = Canvas(str(tmp_path / "notes.pdf"))
    write_page(page)
    page.save()
    return tmp_path / "notes.pdf"


def texts_after(
    library: Library, class_id: str, path: Path, stored: sqlite3.Connection
) -> list[str]:
    assert isinstance(importer.import_file(library, class_id, path), Imported)
    return [text for (text,) in stored.execute("SELECT text FROM passages")]


def test_a_raised_number_is_marked_after_the_file_is_read(
    library: Library,
    class_id: str,
    notes: Path,
    raw_connection: sqlite3.Connection,
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(importer, "_reader", reader())

    assert texts_after(library, class_id, notes, raw_connection) == [
        "The sample holds 10²³ particles"
    ]


@pytest.mark.parametrize(
    ("mark", "seconds"),
    [
        (NEVER_ENDS, 0.5),
        (WAITS_FOR_EVER, 0.5),
        (TAKES_MUCH_MEMORY, 20),
        (CRASHES, 1),
        ("raise ValueError", 1),
        ("raise MemoryError", 1),
    ],
    ids=["never ends", "waits for ever", "takes much memory", "crashes", "fails", "no memory"],
)
def test_a_file_whose_numbers_cannot_be_marked_is_added_with_its_plain_text(
    library: Library,
    class_id: str,
    notes: Path,
    deck: Path,
    raw_connection: sqlite3.Connection,
    monkeypatch: pytest.MonkeyPatch,
    mark: str,
    seconds: float,
):
    monkeypatch.setattr(importer, "_reader", reader(mark=mark, seconds=seconds))
    began = time.monotonic()

    assert texts_after(library, class_id, notes, raw_connection) == [
        "The sample holds 1023 particles"
    ]
    assert time.monotonic() - began < 15
    assert isinstance(importer.import_file(library, class_id, deck), Imported)


@pytest.mark.parametrize(
    ("mark_page", "seconds"),
    [(NEVER_ENDS, 1.5), (WAITS_FOR_EVER, 0.5), (TAKES_MUCH_MEMORY, 20), (CRASHES, 5)],
    ids=["never ends", "waits for ever", "takes much memory", "crashes"],
)
def test_the_pages_marked_before_the_marking_stops_keep_their_marks(
    library: Library,
    class_id: str,
    tmp_path: Path,
    raw_connection: sqlite3.Connection,
    monkeypatch: pytest.MonkeyPatch,
    mark_page: str,
    seconds: float,
):
    page = Canvas(str(tmp_path / "long.pdf"))
    for number in range(1, 5):
        write_page(page, f"On page {number} there are 10")
        page.showPage()
    page.save()
    monkeypatch.setattr(importer, "_reader", reader(mark_page=mark_page, seconds=seconds))

    assert texts_after(library, class_id, tmp_path / "long.pdf", raw_connection) == [
        "On page 1 there are 10²³ particles",
        "On page 2 there are 10²³ particles",
        "On page 3 there are 1023 particles",
        "On page 4 there are 1023 particles",
    ]


def test_stop_ends_an_import_while_its_numbers_are_being_marked(
    library: Library, class_id: str, notes: Path, monkeypatch: pytest.MonkeyPatch
):
    used = reader(mark=NEVER_ENDS, seconds=60)
    monkeypatch.setattr(importer, "_reader", used)
    stops_at = time.monotonic() + 2

    class Stopped(Exception):
        pass

    def stop() -> None:
        if time.monotonic() > stops_at:
            raise Stopped

    with pytest.raises(Stopped):
        importer.import_file(library, class_id, notes, stop=stop)

    assert time.monotonic() - stops_at < 10
    assert library.list_documents(class_id) == []
    assert used._process is None


def test_stop_ends_an_import_while_marked_pages_keep_coming(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    page = Canvas(str(tmp_path / "long.pdf"))
    for _ in range(100):
        write_page(page)
        page.showPage()
    page.save()
    used = reader(mark_each="time.sleep(0.1)", seconds=60)
    monkeypatch.setattr(importer, "_reader", used)
    stops_at = time.monotonic() + 3

    class Stopped(Exception):
        pass

    def stop() -> None:
        if time.monotonic() > stops_at:
            raise Stopped

    with pytest.raises(Stopped):
        importer.import_file(library, class_id, tmp_path / "long.pdf", stop=stop)

    assert time.monotonic() - stops_at < 3
    assert library.list_documents(class_id) == []
    assert used._process is None


def test_a_long_book_gets_more_time_for_its_marks_than_a_short_one():
    assert [apart.seconds_to_mark(pages) for pages in (0, 1000, 2000, 100_000)] == [5, 25, 45, 60]


def test_a_page_of_forms_within_forms_is_read(tmp_path: Path):
    page = Canvas(str(tmp_path / "forms.pdf"))
    write_page(page)
    page.showPage()
    page.beginForm("f0")
    page.drawString(1, 1, "x")
    page.endForm()
    for depth in range(1, 8):
        page.beginForm(f"f{depth}")
        for _ in range(12):
            page.doForm(f"f{depth - 1}")
        page.endForm()
    write_page(page)
    page.doForm("f7")
    page.save()

    snapshot = FileSnapshot("forms.pdf", (tmp_path / "forms.pdf").read_bytes())
    used = Reader()

    units = used.read(snapshot, lambda number, total: None)
    used.stop()

    assert len(units) == 2
    assert all("holds 10" in each.text for each in units)
