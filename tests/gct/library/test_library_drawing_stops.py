"""A page that cannot be drawn costs its own picture, and never the library or the next start."""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

import pytest
from pptx import Presentation
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, NameObject
from reportlab.pdfgen import canvas

from gct.ingest import apart
from gct.ingest.apart import Drawer
from gct.library import Library, importer, pictures

NEVER_ENDS = "while True: pass"
TAKES_MUCH_MEMORY = "kept = [bytearray(b'.') * 20_000_000 for _ in range(50)]; time.sleep(20)"
CRASHES = "os.abort()"
WAITS_FOR_NOTHING = "time.sleep(60)"

SLIDES = 5


def drawer(
    *,
    stops_at: tuple[int, ...] = (),
    how: str = "pass",
    ends_after: int = 0,
    idle: float = 20,
    seconds: float = 1,
    step: float = 3,
    stuck: float = 60,
) -> Drawer:
    """The real drawing process, with low limits and slides that go wrong once drawing begins."""
    return Drawer(
        [
            sys.executable,
            "-I",
            "-c",
            f"""
import os, time
from gct.ingest import apart, pictures

real = pictures.draw_each

def draw_each(original, suffix, pages, passages):
    for page in pages:
        if page in {stops_at!r}:
            {how}
        yield from real(original, suffix, [page], passages)
        if page == {ends_after}:
            os.abort()

pictures.draw_each = draw_each
apart.PAGE_SECONDS = {seconds}
apart.STUCK_SECONDS = {stuck}
apart.MOST_MEMORY = 500_000_000
apart.IDLE_SECONDS = {idle}
apart.STEP_SECONDS = {step}
apart.main()
""",
        ]
    )


@pytest.fixture
def class_id(library: Library) -> str:
    return library.create_class("Hydrology").id


def add_deck(
    library: Library,
    class_id: str,
    folder: Path,
    name: str = "wells.pptx",
    stop: Callable[[], None] | None = None,
) -> str:
    deck = Presentation()
    for number in range(1, SLIDES + 1):
        slide = deck.slides.add_slide(deck.slide_layouts[5])
        slide.shapes.title.text = f"{name}, slide {number}"
    deck.save(str(folder / name))
    imported = importer.import_file(library, class_id, folder / name, stop=stop)
    assert isinstance(imported, importer.Imported)
    return imported.document.id


def drawn(library: Library, document_id: str) -> list[int]:
    pages = range(1, SLIDES + 1)
    return [page for page in pages if library.page_picture(document_id, page) is not None]


@pytest.mark.parametrize(
    ("how", "seconds"),
    [(NEVER_ENDS, 1), (TAKES_MUCH_MEMORY, 60), (CRASHES, 1)],
    ids=["never ends", "takes much memory", "crashes"],
)
def test_a_slide_that_stops_the_drawing_costs_only_its_own_picture(
    library: Library,
    class_id: str,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    how: str,
    seconds: float,
):
    monkeypatch.setattr(pictures, "_drawer", drawer(stops_at=(2, 4), how=how, seconds=seconds))

    document_id = add_deck(library, class_id, tmp_path)

    assert drawn(library, document_id) == [1, 3, 5]
    assert library.picture_state(document_id) == "drawn"
    assert pictures.fill_some(library) == 0


def drawer_where(changes: str) -> Drawer:
    """The real drawing process, several slides at a time, with parts of the drawing replaced."""
    return Drawer(
        [
            sys.executable,
            "-I",
            "-c",
            f"""
import gc, os, time, weakref
from gct.ingest import apart, pictures

os.process_cpu_count = lambda: 4
paint, pack, open_deck = pictures._paint_slide, pictures._picture, pictures.Presentation
apart.PAGE_SECONDS = 1

def title(slide):
    return slide.shapes.title.text

def busy(seconds):
    ends = time.thread_time() + seconds
    while time.thread_time() < ends:
        pass

{changes}
apart.main()
""",
        ]
    )


def test_slides_still_being_packed_when_a_later_one_stops_the_drawing_are_drawn_again(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    used = drawer_where("""
def paint_slide(image, slide, frame):
    if title(slide).endswith("slide 4"):
        os.abort()
    paint(image, slide, frame)

def pack_slowly(number, image):
    time.sleep(0.2)
    return pack(number, image)

pictures._paint_slide, pictures._picture = paint_slide, pack_slowly
""")
    monkeypatch.setattr(pictures, "_drawer", used)

    document_id = add_deck(library, class_id, tmp_path)

    assert drawn(library, document_id) == [1, 2, 3, 5]
    assert library.picture_state(document_id) == "drawn"
    used.stop()


@pytest.mark.parametrize("how", ["os.abort()", "busy(60)"])
def test_a_slide_that_stops_the_drawing_while_it_is_packed_costs_only_its_own_picture(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, how: str
):
    used = drawer_where(f"""
def pack_or_stop(number, image):
    time.sleep(0.1)
    if number == 1:
        {how}
    return pack(number, image)

pictures._picture = pack_or_stop
""")
    monkeypatch.setattr(pictures, "_drawer", used)

    document_id = add_deck(library, class_id, tmp_path)

    assert drawn(library, document_id) == [2, 3, 4, 5]
    assert library.picture_state(document_id) == "drawn"
    used.stop()


def test_each_slide_has_the_whole_time_limit_to_itself(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    used = drawer_where("""
def paint_slowly(image, slide, frame):
    busy(0.4)
    paint(image, slide, frame)

pictures._paint_slide = paint_slowly
""")
    monkeypatch.setattr(pictures, "_drawer", used)

    document_id = add_deck(library, class_id, tmp_path)

    assert drawn(library, document_id) == [1, 2, 3, 4, 5]
    assert used._process is not None and used._alone_in == ("", set())
    used.stop()


def test_a_process_that_holds_too_much_after_a_slide_costs_no_slide_its_picture(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    used = drawer_where("""
apart._keep_within = lambda memory, parent: None
apart._memory = lambda: apart.MOST_MEMORY + 1
""")
    monkeypatch.setattr(pictures, "_drawer", used)

    document_id = add_deck(library, class_id, tmp_path)

    assert drawn(library, document_id) == [1, 2, 3, 4, 5]
    assert library.picture_state(document_id) == "drawn"
    used.stop()


class Stopped(BaseException):
    pass


def test_a_page_that_waits_for_its_turn_can_be_stopped_and_leaves_the_turn_to_the_next(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """A long file being drawn holds the drawer, and a question must not wait for all of it."""
    used = drawer(idle=60)
    monkeypatch.setattr(pictures, "_drawer", used)
    started = time.monotonic()

    def stop() -> None:
        if time.monotonic() - started > 0.2:
            raise Stopped

    ended: list[BaseException | None] = []

    def draw() -> None:
        try:
            used.draw("d", lambda: b"", ".pptx", [1], stop=stop)
        except apart.Interrupted as interrupted:
            ended.append(interrupted.__cause__)

    waiting = threading.Thread(target=draw, daemon=True)
    with used._alone:
        waiting.start()
        waiting.join(5)
        assert [type(each) for each in ended] == [Stopped]

    document_id = add_deck(library, class_id, tmp_path)
    assert drawn(library, document_id) == [1, 2, 3, 4, 5]
    used.stop()


GIVES_BACK = """
import mmap, sys
from gct.ingest import apart
apart._memory_now()
before = apart._memory_now()
block = mmap.mmap(-1, int(sys.argv[1]))
for at in range(0, len(block), 4096):
    block[at] = 1
held = apart._memory_now()
block.close()
print(before, held, apart._memory_now())
"""


def test_memory_that_was_given_back_is_not_counted_against_the_file_kept_open():
    """Counting the most ever held, the drawing process would open every file again at each step
    after one big one."""
    big = 200 * 1024**2
    said = subprocess.run(
        [sys.executable, "-c", GIVES_BACK, str(big)], capture_output=True, text=True, check=True
    )
    before, held, after = map(int, said.stdout.split())
    assert held - before > 0.9 * big
    assert after - before < 0.1 * big


@pytest.mark.parametrize(("above", "times"), [("512 * 1024**2", 1), ("0", 3)])
def test_a_deck_is_opened_once_and_let_go_when_it_holds_much_memory_or_another_comes(
    library: Library,
    class_id: str,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    above: str,
    times: int,
):
    said = tmp_path / "said.txt"
    used = drawer_where(f"""
gc.disable()
apart.MOST_KEPT_MEMORY = {above}
opened = []

def open_and_say(file):
    held = sum(each() is not None for each in opened)
    deck = open_deck(file)
    opened.append(weakref.ref(deck.part.package))
    with open({str(said)!r}, "a") as saying:
        saying.write(f"{{held}} ")
    return deck

pictures.Presentation = open_and_say
""")
    monkeypatch.setattr(pictures, "_drawer", used)
    monkeypatch.setattr(pictures, "PAGES_PER_STEP", 2)

    add_deck(library, class_id, tmp_path)
    assert said.read_text().split() == ["0"] * times
    add_deck(library, class_id, tmp_path, "rivers.pptx")
    assert said.read_text().split() == ["0"] * times * 2, "the deck before is still in memory"
    used.stop()


def test_a_file_that_keeps_stopping_the_drawing_is_left_without_the_rest_of_its_pictures(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "_drawer", drawer(stops_at=(2, 3, 4), how=CRASHES))

    document_id = add_deck(library, class_id, tmp_path)

    assert drawn(library, document_id) == [1]
    assert library.picture_state(document_id) == "unavailable"
    assert pictures.fill_some(library) == 0


def test_a_slide_that_hangs_without_working_is_stopped_too(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """The limit on working time never comes for it, so there is one on the time itself."""
    used = drawer(stops_at=(3,), how=WAITS_FOR_NOTHING, stuck=4)
    monkeypatch.setattr(pictures, "_drawer", used)

    document_id = add_deck(library, class_id, tmp_path)

    assert drawn(library, document_id) == [1, 2, 4, 5]
    used.stop()


DRAWN = {"finished": 1, "width": 1, "height": 1, "marks": []}


@pytest.mark.parametrize(
    "said",
    [
        json.dumps({**DRAWN, "more": "x" * 100}),
        json.dumps({**DRAWN, "finished": 7}),
        json.dumps({"finished": 1}),
        json.dumps({**DRAWN, "width": None}),
        "{]}",
        "{}",
        "[]",
    ],
    ids=[
        "a note too long",
        "a page not begun",
        "no size",
        "a size of nothing",
        "no JSON",
        "nothing known",
        "a list",
    ],
)
def test_a_drawing_process_that_says_something_wrong_is_ended_and_costs_one_page(
    monkeypatch: pytest.MonkeyPatch, said: str
):
    monkeypatch.setattr(apart, "_LONGEST_NOTE", 100)
    assert one_reply(said, b"x") == ([], [1], 1)


def test_a_picture_bigger_than_the_limit_is_not_taken(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(apart, "_MOST_DATA", 10)
    assert one_reply(json.dumps(DRAWN), b"x" * 11) == ([], [1], 1)
    assert one_reply(json.dumps(DRAWN), b"x" * 10) == ([b"x" * 10], [1], None)


def one_reply(said: str, picture: bytes) -> tuple[list[bytes], list[int], int | None]:
    """What is made of a process that begins page 1, says this, and ends."""
    used = Drawer(
        [
            sys.executable,
            "-c",
            f"""
import os
from gct.ingest.apart import _SIZES
os.read(0, 1)
for note, data in [(b'{{"page": 1}}', b""), ({said.encode()!r}, {picture!r})]:
    os.write(1, _SIZES.pack(len(note), len(data)) + note + data)
""",
        ]
    )
    attempt = used.draw("deck", lambda: b"", ".pptx", [1, 2])
    assert used._process is None
    return [each.image for each in attempt.drawn.pictures], attempt.tried, attempt.stopped_at


def test_a_process_that_ends_between_two_slides_costs_no_slide_its_picture(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "_drawer", drawer(ends_after=2))

    document_id = add_deck(library, class_id, tmp_path)

    assert drawn(library, document_id) == [1, 2, 3, 4, 5]
    assert library.picture_state(document_id) == "drawn"


def test_slow_slides_are_saved_every_few_seconds(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "_drawer", drawer(step=0))
    left: list[int] = []
    real = pictures.draw_step

    def draw_step(library: Library, document_id: str, filename: str) -> bool:
        left.append(len(library.pages_without_pictures(document_id)))
        return real(library, document_id, filename)

    monkeypatch.setattr(pictures, "draw_step", draw_step)

    document_id = add_deck(library, class_id, tmp_path)

    assert left == [5, 4, 3, 2, 1, 0]
    assert drawn(library, document_id) == [1, 2, 3, 4, 5]


def test_a_drawing_process_that_cannot_start_is_tried_again_later(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "_drawer", Drawer([str(tmp_path / "no-such-program")]))
    document_id = add_deck(library, class_id, tmp_path)
    assert drawn(library, document_id) == []

    monkeypatch.setattr(pictures, "_drawer", drawer())

    assert pictures.fill_some(library) == 0
    assert drawn(library, document_id) == [1, 2, 3, 4, 5]


def test_stop_ends_an_import_while_one_slide_is_being_drawn(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    used = drawer(stops_at=(2,), how=NEVER_ENDS, seconds=60)
    monkeypatch.setattr(pictures, "_drawer", used)
    stops_at: list[float] = []

    class Stopped(Exception):
        pass

    def stop() -> None:
        if used._process is not None and not stops_at:
            stops_at.append(time.monotonic() + 1)
        if stops_at and time.monotonic() > stops_at[0]:
            raise Stopped

    with pytest.raises(Stopped):
        add_deck(library, class_id, tmp_path, stop=stop)

    assert time.monotonic() - stops_at[0] < 10
    assert library.list_documents(class_id) == []
    assert used._process is None


def test_a_file_that_stops_the_drawing_before_its_first_slide_still_imports(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "_drawer", Drawer([sys.executable, "-c", "raise SystemExit(1)"]))

    document_id = add_deck(library, class_id, tmp_path)

    assert library.picture_state(document_id) == "unavailable"
    assert pictures.fill_some(library) == 0


def test_the_drawing_process_ends_when_idle_and_the_next_page_starts_another(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    used = drawer(idle=0.1)
    monkeypatch.setattr(pictures, "_drawer", used)
    add_deck(library, class_id, tmp_path)
    first = used._process
    assert first is not None
    assert first.wait(timeout=10) == 0

    document_id = add_deck(library, class_id, tmp_path, "rivers.pptx")

    assert drawn(library, document_id) == [1, 2, 3, 4, 5]
    assert used._process is not first
    used.stop()


def test_the_drawing_process_ends_with_the_app():
    used = drawer()
    process = used._start()
    assert process.stdin is not None
    process.stdin.close()

    assert process.wait(timeout=10) != 0
    used.stop()


def test_a_file_that_will_not_open_never_lends_its_pages_to_another(tmp_path: Path):
    used = drawer()
    deck = Presentation()
    deck.slides.add_slide(deck.slide_layouts[5]).shapes.title.text = "The first file"
    deck.save(str(tmp_path / "first.pptx"))
    first = (tmp_path / "first.pptx").read_bytes()
    before = used.draw("first", lambda: first, ".pptx", [1])

    with pytest.raises(Exception, match="opening the file"):
        used.draw("damaged", lambda: b"not a deck", ".pptx", [1])
    sent: list[bytes] = []

    def again() -> bytes:
        sent.append(first)
        return first

    after = used.draw("first", again, ".pptx", [1])

    assert sent == [first]
    assert [each.image for each in after.drawn.pictures] == [
        each.image for each in before.drawn.pictures
    ]
    used.stop()


def add_disordered(library: Library, class_id: str, folder: Path) -> str:
    """Five pages that PDFium finds in another order than pypdf, as in a damaged file."""
    pages = [[f"river{page}bed", f"lake{page}side and hill{page}top"] for page in range(1, 6)]
    file = folder / "notes.pdf"
    pdf = canvas.Canvas(str(file))
    for lines in pages:
        for at, line in enumerate(lines):
            pdf.drawString(50, 700 - 20 * at, line)
        pdf.showPage()
    pdf.save()
    writer = PdfWriter(clone_from=PdfReader(file))
    writer.pages[1][NameObject("/Kids")] = ArrayObject()
    writer.write(file)
    imported = importer.import_file(library, class_id, file)
    assert isinstance(imported, importer.Imported)
    return imported.document.id


def marked(library: Library) -> list[int]:
    return [
        page
        for (page,) in library._connection.execute(
            "SELECT DISTINCT page_or_slide FROM passage_marks "
            "JOIN passages ON passages.id = passage_id ORDER BY page_or_slide"
        )
    ]


def test_a_damaged_file_shows_and_marks_the_pages_its_words_came_from(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    used = Drawer()
    monkeypatch.setattr(pictures, "_drawer", used)

    document_id = add_disordered(library, class_id, tmp_path)

    assert drawn(library, document_id) == marked(library) == [1, 3, 4, 5]
    assert library.picture_state(document_id) == "drawn"
    used.stop()


@pytest.mark.parametrize("how", [CRASHES, NEVER_ENDS, TAKES_MUCH_MEMORY])
def test_comparing_the_pages_costs_no_picture_when_it_stops_the_drawing(
    library: Library, class_id: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, how: str
):
    used = drawer_where(f"""
from gct.ingest import own_page

def find_places(document, stored):
    {how}

apart.MOST_MEMORY = 500_000_000
own_page._find_places = find_places
""")
    monkeypatch.setattr(pictures, "_drawer", used)

    document_id = add_disordered(library, class_id, tmp_path)

    assert drawn(library, document_id) == [1, 2, 3, 4], "the four pages that PDFium finds"
    assert library.picture_state(document_id) == "drawn"
    used.stop()
