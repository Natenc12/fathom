"""The helper the desktop window will start (#341): `python -m gct.library.helper`.

It reads one JSON request per line on its standard input and writes one JSON reply per line, plus
progress while importing. Most tests start it as its own process on a temporary library, with the
free stand-in model; the ones that need a model that fails on purpose run it in this process.
"""

from __future__ import annotations

import io
import itertools
import json
import os
import queue
import re
import sqlite3
import subprocess
import sys
import threading
from collections.abc import Callable, Iterator, Sequence
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

import pytest
from lxml import etree
from old_library import undo_version_13
from PIL import Image
from pptx import Presentation
from pptx.util import Inches
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject
from reportlab.pdfgen import canvas

import gct.library.cli as cli
import gct.library.helper as helper_module
from gct.grounder.answer import GrounderState
from gct.ingest.chunk import CHUNK_OVERLAP_WORDS, CHUNK_SIZE_WORDS
from gct.library import rewrite, schema
from gct.library.helper import Helper, checked_claude_state
from gct.library.store import Exchange, Library, LibraryClass, SavedCitation
from gct.providers import active
from gct.providers.base import Generation, Message, TransientGenerationError
from gct.providers.claude import (
    NOT_SIGNED_IN,
    WINDOW_NOT_SIGNED_IN,
    ClaudeError,
    ClaudeNotSignedInError,
    SignInState,
)
from gct.providers.standin import StandInGeneration
from gct.search.combined import find
from gct.search.passages import class_passages

PDF_PAGES: list[str | None] = [
    "Hydrology studies how water moves over and under the land.",
    "The base flow of a river is the part of its flow fed by groundwater.",
    None,
    "Clay above an aquifer slows the recharge of the water table.",
]
PPTX_SLIDES = [
    "Rain that soaks into the ground recharges the aquifer.",
    "A stream gauge measures how much water flows past it.",
]
WAIT = 120
HYDROLOGY = {"class": "Hydrology"}
UNFINISHED = (
    "Something went wrong and this was not finished. Try again, and if it keeps happening, quit "
    "Fathom and open it again."
)
GEOLOGY = {"class": "Geology"}
LISTED = "Hydrology\n  groundwater-slides.pptx (2 slides)\n  hydrology-notes.pdf (4 pages)\n"

Reply = dict[str, object]


def write_pdf(path: Path, pages: Sequence[str | None]) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    for text in pages:
        if text is not None:
            pdf.drawString(72, 700, text)
        pdf.showPage()
    pdf.save()
    return path


def write_pptx(path: Path, slides: Sequence[str]) -> Path:
    deck = Presentation()
    for text in slides:
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1)).text_frame.text = text
    deck.save(str(path))
    return path


class Running:
    def __init__(self, library: Path) -> None:
        environment = {**os.environ, active.PROVIDERS_ENV: active.STANDIN}
        environment.pop(cli.LIBRARY_ENV, None)
        self.process = subprocess.Popen(
            [sys.executable, "-m", "gct.library.helper", "--library", str(library)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            env=environment,
        )
        self.lines: queue.Queue[str | None] = queue.Queue()
        self.ids = itertools.count(1)
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self) -> None:
        assert self.process.stdout is not None
        for line in self.process.stdout:
            self.lines.put(line)
        self.lines.put(None)

    def send(self, op: str, **fields: object) -> int:
        assert self.process.stdin is not None
        number = next(self.ids)
        self.process.stdin.write(json.dumps({"id": number, "op": op, **fields}) + "\n")
        self.process.stdin.flush()
        return number

    def send_raw(self, line: bytes) -> None:
        assert self.process.stdin is not None
        self.process.stdin.flush()
        self.process.stdin.buffer.write(line)
        self.process.stdin.buffer.flush()

    def messages(self) -> list[Reply]:
        found = []
        while True:
            line = self.lines.get(timeout=WAIT)
            if line is None:
                return found
            message = json.loads(line)
            found.append(message)
            if message["type"] == "reply":
                return found

    def rest(self) -> list[Reply]:
        found = []
        while (line := self.lines.get(timeout=WAIT)) is not None:
            found.append(json.loads(line))
        return found

    def request(self, op: str, **fields: object) -> tuple[list[Reply], Reply]:
        number = self.send(op, **fields)
        *progress, reply = self.messages()
        assert reply["type"] == "reply"
        assert [message["id"] for message in [*progress, reply]] == [number] * (len(progress) + 1)
        return progress, reply

    def close(self) -> int:
        assert self.process.stdin is not None
        self.process.stdin.close()
        return self.process.wait(timeout=WAIT)


@pytest.fixture
def start(tmp_path: Path) -> Iterator[Callable[[], Running]]:
    started: list[Running] = []

    def begin() -> Running:
        started.append(Running(tmp_path / "helper.sqlite3"))
        return started[-1]

    yield begin
    for running in started:
        if running.process.poll() is None:
            running.process.kill()
            running.process.wait(timeout=WAIT)


@pytest.fixture
def course(tmp_path: Path) -> tuple[Path, Path]:
    return (
        write_pdf(tmp_path / "hydrology-notes.pdf", PDF_PAGES),
        write_pptx(tmp_path / "groundwater-slides.pptx", PPTX_SLIDES),
    )


@pytest.fixture(autouse=True)
def home(tmp_path: Path, monkeypatch) -> Path:
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)
    monkeypatch.delenv(active.PROVIDERS_ENV, raising=False)
    return home


def terminal(
    library: Path, *argv: str, generator: Callable[[], Generation] = StandInGeneration
) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    code = cli.main(
        [argv[0], "--library", str(library), *argv[1:]], generator=generator, out=out, err=err
    )
    return code, out.getvalue().removeprefix(f"Library: {library}\n"), err.getvalue()


def result(reply: Reply) -> dict[str, object]:
    assert reply["ok"] is True, reply["error"]
    found = reply["result"]
    assert isinstance(found, dict)
    return found


def as_printed(exchange: dict[str, object]) -> str:
    printed = f"\n{exchange['state']}: {exchange['heading']}\n"
    if exchange["nothing_matched"]:
        return printed + "\nNothing in your files for this class matched this question.\n"
    if exchange["answer"]:
        printed += f"\n{exchange['answer']}\n"
    sources = exchange["sources"]
    assert isinstance(sources, list)
    if sources:
        printed += "\nSources:\n"
    for source in sources:
        numbers = ", ".join(str(number) for number in source["numbers"])
        label = " · speaker notes" if source.get("part") == "notes" else ""
        printed += (
            f"  [{numbers}] {source['file']}, {source['unit']} {source['page_or_slide']}{label}\n"
        )
    gaps = exchange["gaps"]
    assert isinstance(gaps, list)
    if gaps:
        printed += "\nNot covered by your files:\n" + "".join(f"  {gap}\n" for gap in gaps)
    return printed + f"\nAnswered by {exchange['answered_by']}.\n"


def test_every_step_through_the_helper_matches_the_tutor_command(
    start, course: tuple[Path, Path], tmp_path: Path
):
    pdf, pptx = course
    helper = start()
    by_hand = tmp_path / "terminal.sqlite3"

    made = result(helper.request("add-class", name="Hydrology")[1])
    code, out, _ = terminal(by_hand, "add-class", "Hydrology")
    assert code == 0
    assert made == {"class": "Hydrology", "pair": 0, "new_library": True}
    assert f"Made the class {made['class']}. " in out

    imported = result(helper.request("import", **HYDROLOGY, files=[str(pdf), str(pptx)])[1])
    code, out, _ = terminal(by_hand, "import", "Hydrology", str(pdf), str(pptx))
    assert code == 0
    files = imported["files"]
    assert isinstance(files, list)
    assert [each["imported"] for each in files] == [True, True]
    assert out.splitlines()[:2] == [each["message"] for each in files]
    assert out.splitlines()[:2] == [
        "Added hydrology-notes.pdf (4 pages).",
        "Added groundwater-slides.pptx (2 slides).",
    ]

    listed = result(helper.request("list")[1])
    code, out, _ = terminal(by_hand, "list")
    assert code == 0
    classes = listed["classes"]
    assert isinstance(classes, list)
    assert out == "".join(
        f"{each['name']}\n"
        + "".join(
            f"  {file['filename']} ({file['page_count']} {file['unit']}s)\n"
            for file in each["files"]
        )
        for each in classes
    )
    assert out == LISTED

    asked = result(helper.request("ask", **HYDROLOGY, question="What is base flow?")[1])
    code, out, _ = terminal(by_hand, "ask", "Hydrology", "What is base flow?")
    assert code == 0
    assert asked["state"] == "GROUNDED"
    assert asked["conversation"] == 1
    assert asked["answer"]
    assert asked["sources"]
    assert out.startswith(as_printed(asked))
    assert f"\nConversation {asked['conversation']}. To ask a follow-up: " in out

    follow = result(
        helper.request("ask", **HYDROLOGY, question="How is it measured?", conversation=1)[1]
    )
    code, out, _ = terminal(by_hand, "ask", "Hydrology", "How is it measured?", "--in", "1")
    assert code == 0
    assert follow["conversation"] == 1
    assert follow["understood_as"] is not None
    assert out.startswith(f"\nUnderstood as: {follow['understood_as']}\n{as_printed(follow)}")

    conversations = result(helper.request("conversations", **HYDROLOGY)[1])
    code, out, _ = terminal(by_hand, "conversations", "Hydrology")
    assert code == 0
    listed_conversations = conversations["conversations"]
    assert isinstance(listed_conversations, list)
    assert [each["number"] for each in listed_conversations] == [1]
    for each in listed_conversations:
        day = cli._day(datetime.fromisoformat(each["started_at"]))
        line = f"  {each['number']}. {day}, {each['questions']} questions: {each['first_question']}"
        assert line in out.splitlines()

    shown = result(helper.request("show", **HYDROLOGY, number=1)[1])
    code, out, _ = terminal(by_hand, "show", "Hydrology", "1")
    assert code == 0
    exchanges = shown["exchanges"]
    assert isinstance(exchanges, list)
    assert [each["question"] for each in exchanges] == ["What is base flow?", "How is it measured?"]
    day = cli._day(datetime.fromisoformat(exchanges[0]["asked_at"]))
    expected = f"Conversation 1 in Hydrology, started {day}.\n"
    for position, each in enumerate(exchanges, start=1):
        expected += f"\nQuestion {position}: {each['question']}\n"
        if each["understood_as"] is not None:
            expected += f"Understood as: {each['understood_as']}\n"
        expected += as_printed(each)
    assert out.startswith(expected)

    checked = result(helper.request("check")[1])
    code, out, _ = terminal(by_hand, "check")
    assert (code, out) == (0, "The library is in good order.\n")
    assert checked == {"problems": []}


def test_an_import_reports_every_page_and_slide_before_each_files_result(
    start, course: tuple[Path, Path]
):
    pdf, pptx = course
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])

    progress, reply = helper.request("import", **HYDROLOGY, files=[str(pdf), str(pptx)])
    [listed] = result(helper.request("list")[1])["classes"]
    ids = {file["filename"]: file["id"] for file in listed["files"]}

    def steps(file: Path, unit: str, count: int, message: str, length: str) -> list[Reply]:
        return [
            {"type": "progress", "step": "started", "file": str(file)},
            *(
                {
                    "type": "progress",
                    "step": "read",
                    "file": str(file),
                    "unit": unit,
                    "number": number,
                    "of": count,
                }
                for number in range(1, count + 1)
            ),
            {
                "type": "progress",
                "step": "finished",
                "file": str(file),
                "imported": True,
                "message": message,
                "length": length,
                "added": ids[file.name],
            },
        ]

    counted = [each for each in progress if each["step"] != "ready"]
    assert [each["file"] for each in progress if each.get("percent") == 50] == [str(pdf), str(pptx)]
    assert [{k: v for k, v in each.items() if k != "id"} for each in counted] == [
        *steps(pdf, "page", len(PDF_PAGES), "Added hydrology-notes.pdf (4 pages).", "4 pages"),
        *steps(
            pptx,
            "slide",
            len(PPTX_SLIDES),
            "Added groundwater-slides.pptx (2 slides).",
            "2 slides",
        ),
    ]
    assert result(reply)["files"] == [
        {"file": str(pdf), "imported": True, "message": "Added hydrology-notes.pdf (4 pages)."},
        {
            "file": str(pptx),
            "imported": True,
            "message": "Added groundwater-slides.pptx (2 slides).",
        },
    ]


def test_a_file_added_under_a_new_name_is_reported_with_that_name(start, tmp_path: Path):
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])
    files = []
    for folder, pages in (("last year", 1), ("this year", 2)):
        (tmp_path / folder).mkdir()
        texts = [f"{folder} page {number}: base flow." for number in range(pages)]
        files.append(write_pdf(tmp_path / folder / "Week 1.pdf", texts))

    progress, reply = helper.request("import", **HYDROLOGY, files=[str(each) for each in files])

    messages = ["Added Week 1.pdf (1 page).", "Added Week 1 (2).pdf (2 pages)."]
    assert [each["message"] for each in progress if each["step"] == "finished"] == messages
    assert result(reply)["files"] == [
        {"file": str(file), "imported": True, "message": message}
        for file, message in zip(files, messages, strict=True)
    ]


def test_a_damaged_pdf_is_named_and_the_files_after_it_are_still_added(start, tmp_path: Path):
    before, broken, after = (
        write_pdf(tmp_path / f"{name}.pdf", [f"{name} the storm, base flow rises."])
        for name in ("Before", "Broken", "After")
    )
    whole = broken.read_bytes()
    assert whole.count(b"/Pages 6 0 R") == 1
    broken.write_bytes(whole.replace(b"/Pages 6 0 R", b"/Pages 9 0 R"))
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])

    reply = helper.request("import", **HYDROLOGY, files=[str(before), str(broken), str(after)])[1]

    refused = (
        "Broken.pdf could not be read. It may be damaged, only partly downloaded, or not really a "
        "PDF. Download it again, or open it and save a fresh copy, then add that copy."
    )
    assert reply["error"] == refused
    assert reply["result"] == {
        "class": "Hydrology",
        "files": [
            {"file": str(before), "imported": True, "message": "Added Before.pdf (1 page)."},
            {"file": str(broken), "imported": False, "message": refused},
            {"file": str(after), "imported": True, "message": "Added After.pdf (1 page)."},
        ],
    }


def test_a_failed_request_gets_the_windows_words_and_the_helper_answers_the_next(
    start, course: tuple[Path, Path], tmp_path: Path
):
    pdf, _ = course
    helper = start()
    library = tmp_path / "helper.sqlite3"
    result(helper.request("add-class", name="Hydrology")[1])

    _, unknown = helper.request("ask", **GEOLOGY, question="What is base flow?")
    code, out, err = terminal(library, "ask", "Geology", "What is base flow?")
    assert (code, out) == (1, "")
    assert unknown["ok"] is False
    unknown_example = helper.request(
        "ask",
        **HYDROLOGY,
        question="base flow",
        conversation=None,
        mode="example",
        files=["nope"],
    )[1]
    assert unknown_example["ok"] is False
    assert (
        unknown["error"]
        == "The class Geology no longer exists. It may have been renamed or deleted."
    )
    assert err.strip() == (
        "There is no class called 'Geology' in this library. Its classes are: Hydrology."
    )

    imported = result(helper.request("import", **HYDROLOGY, files=[str(pdf)])[1])
    assert imported["files"] == [
        {"file": str(pdf), "imported": True, "message": "Added hydrology-notes.pdf (4 pages)."}
    ]
    asked = result(helper.request("ask", **HYDROLOGY, question="What is base flow?")[1])
    assert asked["state"] == "GROUNDED"
    assert asked["sources"] == [
        {"numbers": [1], "file": "hydrology-notes.pdf", "unit": "page", "page_or_slide": 2}
    ]


def test_a_missing_file_is_refused_in_the_windows_words_while_the_terminal_keeps_its_own(
    start, course: tuple[Path, Path], tmp_path: Path
):
    pdf, _ = course
    missing = tmp_path / "field-trip-handout.pdf"
    helper = start()
    library = tmp_path / "helper.sqlite3"
    result(helper.request("add-class", name="Hydrology")[1])

    progress, refused = helper.request("import", **HYDROLOGY, files=[str(pdf), str(missing)])
    code, out, _ = terminal(library, "import", "Hydrology", str(missing))

    in_the_window = (
        f"There is no file at {missing}. It may have been moved, renamed or deleted since you "
        "chose it; add it again from where it is now."
    )
    in_the_terminal = (
        f"There is no file at {missing}. Check the file's name and folder, then try again; you "
        "can drag the file from Finder onto Terminal to type its path."
    )
    assert refused["ok"] is False
    assert refused["error"] == in_the_window
    assert refused["result"] == {
        "class": "Hydrology",
        "files": [
            {
                "file": str(pdf),
                "imported": True,
                "message": "Added hydrology-notes.pdf (4 pages).",
            },
            {"file": str(missing), "imported": False, "message": in_the_window},
        ],
    }
    assert {k: v for k, v in progress[-1].items() if k != "id"} == {
        "type": "progress",
        "step": "finished",
        "file": str(missing),
        "imported": False,
        "message": in_the_window,
        "length": None,
    }
    assert (code, out) == (1, f"{in_the_terminal}\n")


def test_each_listed_and_newly_added_file_carries_its_length_as_the_terminal_lists_it(
    start, course: tuple[Path, Path], tmp_path: Path
):
    pdf, _ = course
    single = write_pptx(tmp_path / "one-slide.pptx", PPTX_SLIDES[:1])
    missing = tmp_path / "not-there.pdf"
    helper = start()
    library = tmp_path / "helper.sqlite3"
    result(helper.request("add-class", name="Hydrology")[1])

    progress, _ = helper.request(
        "import", **HYDROLOGY, files=[str(pdf), str(single), str(missing), str(pdf)]
    )
    listed = result(helper.request("list")[1])
    code, out, _ = terminal(library, "list")

    finished = [each for each in progress if each["step"] == "finished"]
    assert [each["length"] for each in finished] == ["4 pages", "1 slide", None, None]
    assert finished[3]["message"] == (
        "hydrology-notes.pdf is already in this class, so nothing was added."
    )
    classes = listed["classes"]
    assert isinstance(classes, list)
    assert code == 0
    assert out == "".join(
        f"{each['name']}\n"
        + "".join(f"  {file['filename']} ({file['length']})\n" for file in each["files"])
        for each in classes
    )
    assert out == "Hydrology\n  hydrology-notes.pdf (4 pages)\n  one-slide.pptx (1 slide)\n"


def test_an_import_marks_only_the_file_whose_scanned_pages_search_cannot_find(
    start, course: tuple[Path, Path], tmp_path: Path
):
    pdf, _ = course
    reader, newer = tmp_path / "course-reader.pdf", tmp_path / "newer" / "course-reader.pdf"
    newer.parent.mkdir()
    for path, scans in ((reader, 3), (newer, 4)):
        page = canvas.Canvas(str(path))
        page.drawString(72, 700, "Readings for Hydrology")
        for _ in range(scans):
            page.showPage()
            page.drawInlineImage(Image.new("RGB", (200, 260), (235, 230, 220)), 36, 36)
        page.save()
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])

    files = [str(pdf), str(reader), str(reader), str(newer)]
    progress, _ = helper.request("import", **HYDROLOGY, files=files)

    plain, scanned, again, second = (each for each in progress if each["step"] == "finished")
    [listed] = result(helper.request("list")[1])["classes"]
    names = {file["id"]: file["filename"] for file in listed["files"]}
    assert names[scanned["partly_read"]] == "course-reader.pdf"
    assert "Search cannot find 3 of its pages" in str(scanned["message"])
    assert "partly_read" not in plain
    assert "partly_read" not in again
    assert second["partly_read"] != scanned["partly_read"]
    assert str(second["message"]).startswith(f"Added {names[second['partly_read']]} (")


def test_an_import_names_the_saved_file_only_when_it_added_one(
    start, course: tuple[Path, Path], tmp_path: Path
):
    pdf, _ = course
    newer = tmp_path / "newer" / pdf.name
    newer.parent.mkdir()
    page = canvas.Canvas(str(newer))
    page.drawString(72, 700, "Corrected")
    page.save()
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])

    files = [str(pdf), str(pdf), str(newer)]
    progress, _ = helper.request("import", **HYDROLOGY, files=files)

    first, again, corrected = (each for each in progress if each["step"] == "finished")
    [listed] = result(helper.request("list")[1])["classes"]
    names = {file["id"]: file["filename"] for file in listed["files"]}
    assert names[first["added"]] == pdf.name
    assert "added" not in again
    assert names[corrected["added"]] == f"{pdf.stem} (2).pdf"
    assert "name_taken_by" not in first
    assert corrected["name_taken_by"] == first["added"]


def test_an_import_marks_a_file_with_a_page_that_could_not_be_read(start, tmp_path: Path):
    path = tmp_path / "reader.pdf"
    page = canvas.Canvas(str(path))
    for number in range(1, 9):
        page.drawString(72, 700, f"Reading {number}")
        page.showPage()
    page.save()
    writer = PdfWriter(clone_from=path)
    packed = DecodedStreamObject()
    packed.set_data(b"words")
    packed[NameObject("/Filter")] = NameObject("/Unknown")
    writer.pages[4][NameObject("/Contents")] = writer._add_object(packed)
    writer.write(path)
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])

    progress, _ = helper.request("import", **HYDROLOGY, files=[str(path)])

    [finished] = [each for each in progress if each["step"] == "finished"]
    [listed] = result(helper.request("list")[1])["classes"]
    assert finished["partly_read"] == listed["files"][0]["id"]
    assert finished["message"] == (
        "Added reader.pdf (8 pages). Page 5 could not be read, so its words are not searchable."
    )


def test_an_import_marks_a_deck_with_an_equation_that_could_not_be_read(start, tmp_path: Path):
    made = Presentation()
    title = made.slides.add_slide(made.slide_layouts[5]).shapes.title
    title.text = "Flow "
    title.text_frame.paragraphs[0]._p.append(
        etree.fromstring(
            '<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" '
            'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">'
            "<m:oMath><m:new/></m:oMath></a14:m>"
        )
    )
    made.save(str(tmp_path / "wells.pptx"))
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])

    progress, _ = helper.request("import", **HYDROLOGY, files=[str(tmp_path / "wells.pptx")])

    [finished] = [each for each in progress if each["step"] == "finished"]
    [listed] = result(helper.request("list")[1])["classes"]
    assert finished["partly_read"] == listed["files"][0]["id"]


UNREADABLE = {
    "not JSON": b"this is not json",
    "not UTF-8": b'{"id": 1, "op": "list", "name": "\xff\xfe"}',
    # How deep the JSON parser reads depends on the stack. Homebrew's Python runs with a 16 MiB
    # stack and parses 100,000 levels, which would make the line readable and its id known. A
    # million levels overflows it at any stack up to 64 MiB, the most `ulimit -s` allows on macOS.
    "nested too deeply": b'{"id": 1, "op": ' + b"[" * 1_000_000 + b"]" * 1_000_000 + b"}",
    "a number past the digit limit": b'{"id": ' + b"7" * 5_000 + b', "op": "list"}',
    "not an object": b'["add-class", "Hydrology"]',
    "no id": b'{"op": "list"}',
}


@pytest.mark.parametrize("line", UNREADABLE.values(), ids=UNREADABLE.keys())
def test_a_line_the_helper_cannot_read_gets_the_unfinished_reply_and_the_next_is_answered(
    start, line: bytes
):
    helper = start()
    helper.send_raw(line + b"\n")

    unread = helper.messages()
    made = result(helper.request("add-class", name="Hydrology")[1])

    assert unread == [
        {
            "id": None,
            "type": "reply",
            "ok": False,
            "result": {},
            "error": UNFINISHED,
            "notice": None,
        }
    ]
    assert made["class"] == "Hydrology"


def test_the_status_operation_says_nothing_is_wrong_when_the_search_model_is_installed(
    start, search_model
):
    found = result(start().request("status")[1])

    assert found == {"search_problem": None, "claude": None}


def test_the_status_operation_says_what_is_wrong_when_the_search_model_is_missing(
    start, no_search_model
):
    problem = result(start().request("status")[1])["search_problem"]

    assert isinstance(problem, str)
    assert "search model is missing or damaged" in problem
    assert problem.endswith("Replace Fathom with a new copy, then open it again.")


def test_the_status_reads_the_search_model_once_however_often_the_window_asks(
    search_model, tmp_path: Path, monkeypatch
):
    """Review of #418: the window asks for the status on every return to it, and reading the
    search model hashes about 90 MB, so a helper reads it once."""
    from gct.search import model

    reads: list[Path | None] = []
    real = model.problem

    def counted(root: Path | None = None) -> str | None:
        reads.append(root)
        return real(root)

    monkeypatch.setattr(model, "problem", counted)
    written: list[str] = []
    helper = Helper(
        cli._place(str(tmp_path / "status.sqlite3")),
        StandInGeneration,
        written.append,
        claude_state=lambda: None,
    )

    for number in (1, 2, 3):
        helper.handle(json.dumps({"id": number, "op": "status"}).encode())

    replies = [json.loads(line) for line in written]
    assert [(reply["id"], result(reply)) for reply in replies] == [
        (number, {"search_problem": None, "claude": None}) for number in (1, 2, 3)
    ]
    assert len(reads) == 1


@pytest.mark.parametrize(
    ("found", "shown"),
    [
        (
            SignInState("ready", email="you@example.com", plan="max"),
            {"state": "ready", "email": "you@example.com", "plan": "max"},
        ),
        (
            SignInState("ready", address="claude.school.example"),
            {"state": "ready", "email": None, "plan": None, "address": "claude.school.example"},
        ),
        (SignInState("signed-out"), {"state": "signed-out"}),
        (SignInState("unknown"), {"state": "unknown"}),
    ],
    ids=["ready", "through another address", "signed-out", "unknown"],
)
def test_the_status_operation_says_whether_claude_is_signed_in_on_this_mac(
    search_model, tmp_path: Path, found: SignInState, shown: dict[str, object]
):
    """#418: the window's sign-in line and banner are drawn from this part of the status."""
    written: list[str] = []
    helper = Helper(
        cli._place(str(tmp_path / "status.sqlite3")),
        StandInGeneration,
        written.append,
        claude_state=lambda: found,
    )

    helper.handle(json.dumps({"id": 1, "op": "status"}).encode())

    assert result(json.loads(written[-1])) == {"search_problem": None, "claude": shown}


def test_from_a_sandbox_the_status_runs_no_claude_program_unless_claude_is_named(
    fake_sandbox, monkeypatch
):
    """#418, and the rule that a worktree never touches Claude unless it is named (#320)."""

    def ran(*_: object) -> SignInState:
        raise AssertionError("the Claude program was run")

    monkeypatch.setattr(helper_module, "signed_in_state", ran)

    assert checked_claude_state() is None


SIGNED_OUT_STATUS = (
    '{"loggedIn": false, "authMethod": "none", "apiProvider": "firstParty", '
    '"analyticsDisabled": true, "projectsDirectory": "/tmp/x/projects", '
    '"configDirectory": "/tmp/x", "loginExpiresAt": null, "consoleProfileSignInOffered": true}'
)


def test_where_claude_answers_the_status_asks_its_program_whether_it_is_signed_in(
    normal_checkout, tmp_path: Path, monkeypatch
):
    """#418: the startup check asks the same program answering uses; a stand-in plays it."""
    program = tmp_path / "claude"
    program.write_text(f"#!/bin/sh\necho '{SIGNED_OUT_STATUS}'\nexit 1\n", encoding="utf-8")
    program.chmod(0o755)
    monkeypatch.setattr(helper_module, "claude_program", lambda: str(program))

    assert checked_claude_state() == SignInState("signed-out")


@pytest.mark.parametrize(("provider", "loads"), [("claude", ["loaded"]), ("standin", [])])
def test_once_it_is_quiet_what_claude_answers_through_is_loaded_if_it_is_used(
    tmp_path: Path, monkeypatch, provider: str, loads: list[str]
):
    """Else the first question would wait for it."""
    monkeypatch.setenv("GCT_PROVIDERS", provider)
    monkeypatch.setattr(helper_module, "QUIET_SECONDS", 0.01)
    loaded: list[str] = []
    monkeypatch.setattr(helper_module, "sdk_installed", lambda: loaded.append("loaded"))
    done = threading.Event()
    load = helper_module._load_claude
    monkeypatch.setattr(helper_module, "_load_claude", lambda: (load(), done.set()))
    helper = Helper(cli._place(str(tmp_path / "ahead.sqlite3")), StandInGeneration, lambda _: None)
    lines, thread = serving(helper)
    assert done.wait(WAIT)
    lines.put(None)
    thread.join(WAIT)

    assert loaded == loads


def test_claude_is_loaded_while_the_window_only_has_quiet_work_done(tmp_path: Path, monkeypatch):
    """Making a long file ready takes minutes, and a question asked meanwhile would wait for it."""
    monkeypatch.setattr(helper_module, "QUIET_SECONDS", 0.5)
    loaded = threading.Event()
    monkeypatch.setattr(helper_module, "_load_claude", loaded.set)
    helper = Helper(cli._place(str(tmp_path / "ahead.sqlite3")), StandInGeneration, lambda _: None)
    lines, thread = serving(helper)
    for _ in range(100):
        lines.put(b'{"id": 1, "op": "pictures"}')
        if loaded.wait(0.05):
            break
    lines.put(None)
    thread.join(WAIT)

    assert loaded.is_set()


def test_claude_is_not_loaded_while_the_window_asks_for_things_or_after_it_quits(
    tmp_path: Path, monkeypatch
):
    """Loading it takes most of a second, in which a click would wait."""
    loaded: list[int] = []
    helper = Helper(cli._place(str(tmp_path / "ahead.sqlite3")), StandInGeneration, lambda _: None)

    class Asked:
        def __init__(self, *turns: str) -> None:
            self.turns = list(turns)
            self.taken = 0

        def get(self, timeout: float) -> bool:
            turn = self.turns.pop(0)
            self.taken += 1
            if turn == "still answering":
                helper._pending.add(1)
            if turn == "answered":
                helper._pending.clear()
            if turn in ("still answering", "answered"):
                raise queue.Empty
            return turn == "asks"

    monkeypatch.setattr(helper_module, "_load_claude", lambda: loaded.append(asked.taken))

    asked = Asked("asks", "asks", "still answering", "still answering", "asks", "answered")
    helper._load_claude_when_quiet(asked)
    assert loaded == [6]

    asked = Asked("asks", "still answering", "quits")
    helper._load_claude_when_quiet(asked)
    assert loaded == [6]


class SlowCheck:
    """Plays Claude's sign-in check, answering only once released."""

    def __init__(self) -> None:
        self.checking = threading.Event()
        self.release = threading.Event()

    def __call__(self) -> SignInState:
        self.checking.set()
        assert self.release.wait(WAIT)
        return SignInState("signed-out")


def serving(helper: Helper) -> tuple[queue.Queue[bytes | None], threading.Thread]:
    lines: queue.Queue[bytes | None] = queue.Queue()
    thread = threading.Thread(target=helper.serve, args=(iter(lines.get, None),), daemon=True)
    thread.start()
    return lines, thread


def next_reply(replies: queue.Queue[Reply]) -> Reply:
    reply = replies.get(timeout=WAIT)
    while reply["type"] != "reply":
        reply = replies.get(timeout=WAIT)
    return reply


class Waiting:
    """Answers only once released, so an ask stays running for as long as a test needs."""

    model_id = "waiting"

    def __init__(self) -> None:
        self.asked = threading.Event()
        self.release = threading.Event()

    def generate(self, messages: Sequence[Message]) -> str:
        self.asked.set()
        assert self.release.wait(WAIT)
        return StandInGeneration().generate(messages)


def test_the_status_is_answered_while_an_ask_is_still_running(
    course: tuple[Path, Path], tmp_path: Path
):
    """#418: the window re-checks Claude's sign-in whenever it regains focus, often mid-ask."""
    pdf, _ = course
    library = tmp_path / "busy.sqlite3"
    assert terminal(library, "add-class", "Hydrology")[0] == 0
    assert terminal(library, "import", "Hydrology", str(pdf))[0] == 0
    waiting = Waiting()
    replies: queue.Queue[Reply] = queue.Queue()
    helper = Helper(
        cli._place(str(library)),
        lambda: waiting,
        lambda text: replies.put(json.loads(text)),
        claude_state=lambda: SignInState("signed-out"),
    )
    lines, thread = serving(helper)

    asking = {"id": "ask", "op": "ask", **HYDROLOGY, "question": "What is base flow?"}
    lines.put(json.dumps(asking).encode())
    assert waiting.asked.wait(WAIT)
    lines.put(json.dumps({"id": "status", "op": "status"}).encode())
    first = next_reply(replies)
    waiting.release.set()
    lines.put(None)
    thread.join(WAIT)
    later = [replies.get_nowait() for _ in range(replies.qsize())]

    assert first["id"] == "status"
    assert result(first)["claude"] == {"state": "signed-out"}
    assert [each["id"] for each in later if each["type"] == "reply"] == ["ask"]
    assert not thread.is_alive()


def test_an_ask_is_answered_while_the_status_is_still_checking_claude(
    course: tuple[Path, Path], tmp_path: Path
):
    """#418: checking Claude's sign-in runs a program for up to 20 seconds, on every return to the
    window, so it never holds up a question asked meanwhile."""
    pdf, _ = course
    library = tmp_path / "busy.sqlite3"
    assert terminal(library, "add-class", "Hydrology")[0] == 0
    assert terminal(library, "import", "Hydrology", str(pdf))[0] == 0
    check = SlowCheck()
    replies: queue.Queue[Reply] = queue.Queue()
    helper = Helper(
        cli._place(str(library)),
        StandInGeneration,
        lambda text: replies.put(json.loads(text)),
        claude_state=check,
    )
    lines, thread = serving(helper)

    lines.put(json.dumps({"id": "status", "op": "status"}).encode())
    assert check.checking.wait(WAIT)
    asking = {"id": "ask", "op": "ask", **HYDROLOGY, "question": "What is base flow?"}
    lines.put(json.dumps(asking).encode())
    answered = next_reply(replies)
    check.release.set()
    status = next_reply(replies)
    lines.put(None)
    thread.join(WAIT)

    assert (answered["id"], answered["ok"]) == ("ask", True)
    assert status["id"] == "status"
    assert not thread.is_alive()


def test_a_request_for_no_such_operation_gets_the_unfinished_reply_and_the_next_is_answered(
    start,
):
    helper = start()

    _, unknown = helper.request("delete-class", name="Hydrology")
    made = result(helper.request("add-class", name="Hydrology")[1])

    assert (unknown["ok"], unknown["error"]) == (False, UNFINISHED)
    assert made["class"] == "Hydrology"


def test_an_id_that_cannot_be_written_as_utf8_is_still_answered_and_the_next_is_too(start):
    helper = start()
    helper.send_raw(b'{"id": "\\ud800", "op": "add-class", "name": "Hydrology"}\n')

    (lone,) = helper.messages()
    listed = result(helper.request("list")[1])

    assert (lone["id"], lone["ok"]) == ("\ud800", True)
    assert listed["classes"] == [{"name": "Hydrology", "pair": 0, "pages_cited": 0, "files": []}]


class Failing:
    model_id = "failing"

    def __init__(self, failure: Exception) -> None:
        self.failure = failure

    def generate(self, messages: Sequence[Message]) -> str:
        raise self.failure


class Saying:
    model_id = "saying"

    def __init__(self, reply: str) -> None:
        self.reply = reply

    def generate(self, messages: Sequence[Message]) -> str:
        return self.reply


def in_process(place: cli._Place, generator: Callable[[], Generation]) -> Callable[..., Reply]:
    written: list[str] = []
    helper = Helper(place, generator, written.append)
    numbers = itertools.count(1)

    def request(op: str, **fields: object) -> Reply:
        helper.handle(json.dumps({"id": next(numbers), "op": op, **fields}).encode())
        return json.loads(written[-1])

    return request


KEYWORD_ONLY_MISSING = (
    "This answer used keyword search only, because the search model is not installed."
)
HYDROLOGY_LISTED = [
    {
        "name": "Hydrology",
        "pair": 0,
        "pages_cited": 0,
        "files": [
            {
                "first_page": PDF_PAGES[0],
                "filename": "hydrology-notes.pdf",
                "page_count": 4,
                "unit": "page",
                "length": "4 pages",
            }
        ],
    }
]


def without_identity(classes: object) -> object:
    """Drop each file's id and added time, which differ on every run."""
    assert isinstance(classes, list)
    return [
        {
            **each,
            "files": [
                {k: v for k, v in file.items() if k not in ("id", "added_at")}
                for file in each["files"]
            ],
        }
        for each in classes
    ]


def _signed_out(course: tuple[Path, Path], tmp_path: Path) -> tuple[Reply, int, str, Reply]:
    pdf, _ = course
    library = tmp_path / "signed-out.sqlite3"
    assert terminal(library, "add-class", "Hydrology")[0] == 0
    assert terminal(library, "import", "Hydrology", str(pdf))[0] == 0
    signed_out = Failing(ClaudeNotSignedInError(NOT_SIGNED_IN))
    request = in_process(cli._place(str(library)), lambda: signed_out)
    failed = request("ask", **HYDROLOGY, question="What is base flow?")
    code, out, _ = terminal(
        library, "ask", "Hydrology", "What is base flow?", generator=lambda: signed_out
    )
    return failed, code, out, request("list")


def test_signed_out_without_the_search_model_the_helper_adds_the_keyword_notice(
    no_search_model, course: tuple[Path, Path], tmp_path: Path
):
    failed, code, out, listed = _signed_out(course, tmp_path)

    assert code == 1
    assert failed["ok"] is False
    assert failed["error"] == (f"{WINDOW_NOT_SIGNED_IN}\n\n{KEYWORD_ONLY_MISSING}")
    assert out.strip() == (
        f"ERROR: no answer.\n\n{NOT_SIGNED_IN}\n\n{KEYWORD_ONLY_MISSING} To turn search by "
        "meaning on, run: uv run python -m gct.search.model"
    )
    assert without_identity(result(listed)["classes"]) == HYDROLOGY_LISTED


def test_signed_out_with_the_search_model_the_helper_says_only_the_sign_in_words(
    search_model, course: tuple[Path, Path], tmp_path: Path
):
    """#418: the window's words name no command, and the Terminal command keeps its own."""
    failed, code, out, listed = _signed_out(course, tmp_path)

    assert code == 1
    assert failed["ok"] is False
    assert failed["error"] == WINDOW_NOT_SIGNED_IN
    assert out.strip() == f"ERROR: no answer.\n\n{NOT_SIGNED_IN}"
    assert without_identity(result(listed)["classes"]) == HYDROLOGY_LISTED


@pytest.mark.parametrize("mode", ["answer", "example"])
def test_a_failure_without_words_of_its_own_still_gives_a_reason(
    course: tuple[Path, Path], tmp_path: Path, mode: str
):
    place = cli._place(str(imported(course, tmp_path)))
    failing = Failing(RuntimeError(" "))
    failed = in_process(place, lambda: failing)(
        "ask", **HYDROLOGY, question="What is base flow?", mode=mode
    )
    assert failed["ok"] is False
    assert str(failed["error"]).startswith("Something went wrong and this was not finished.")


def imported(course: tuple[Path, Path], tmp_path: Path) -> Path:
    pdf, _ = course
    library = tmp_path / "imported.sqlite3"
    assert terminal(library, "add-class", "Hydrology")[0] == 0
    assert terminal(library, "import", "Hydrology", str(pdf))[0] == 0
    return library


@pytest.mark.parametrize(
    ("op", "fields"),
    [
        ("ask", {"question": "What is base flow?"}),
        ("ask", {"question": "What is base flow?", "mode": "example"}),
        ("ask", {"question": "What is base flow?", "mode": "practice"}),
        ("guide", {"question": "What is base flow?", "move": "next", "turns": []}),
    ],
    ids=["ask", "worked-example", "practice-problem", "guide"],
)
def test_a_signed_out_claude_reaches_the_window_as_its_own_kind_of_failure(
    course: tuple[Path, Path], tmp_path: Path, op: str, fields: dict[str, object]
):
    """#418: the window offers Sign in to Claude from this kind, so it never reads the words."""
    signed_out = Failing(ClaudeNotSignedInError(NOT_SIGNED_IN))
    request = in_process(cli._place(str(imported(course, tmp_path))), lambda: signed_out)

    failed = request(op, **HYDROLOGY, **fields)

    assert failed["ok"] is False
    assert failed["error_kind"] == "claude-signed-out"
    assert WINDOW_NOT_SIGNED_IN in str(failed["error"])


def test_any_other_failure_carries_no_kind(course: tuple[Path, Path], tmp_path: Path):
    stopped = Failing(ClaudeError("Claude stopped before answering: the connection closed."))
    request = in_process(cli._place(str(imported(course, tmp_path))), lambda: stopped)

    failed = request("ask", **HYDROLOGY, question="What is base flow?")

    assert failed["ok"] is False
    assert "error_kind" not in failed


def test_from_a_sandbox_the_helper_asks_no_claude_that_was_not_chosen(
    course: tuple[Path, Path], tmp_path: Path, fake_sandbox: Path, monkeypatch
):
    pdf, _ = course
    library = tmp_path / "sandboxed.sqlite3"
    assert terminal(library, "add-class", "Hydrology")[0] == 0
    assert terminal(library, "import", "Hydrology", str(pdf))[0] == 0

    def asked(self, messages):
        raise AssertionError("Claude was asked")

    monkeypatch.setattr("gct.providers.claude.ClaudeGeneration.generate", asked)
    request = in_process(cli._place(str(library)), cli.selected_generator)

    stopped = request("ask", **HYDROLOGY, question="What is base flow?")
    code, _, err = terminal(
        library, "ask", "Hydrology", "What is base flow?", generator=cli.selected_generator
    )

    assert code == 1
    assert stopped["ok"] is False
    assert stopped["error"] == err.strip()
    assert str(stopped["error"]).startswith(
        f"This copy of Fathom runs from the git worktree {fake_sandbox}"
    )
    assert result(request("conversations", **HYDROLOGY))["conversations"] == []


def test_a_library_whose_disk_is_missing_says_to_connect_it_before_anything_else(tmp_path: Path):
    library = tmp_path / "not connected" / "lib.sqlite3"
    request = in_process(cli._place(str(library)), StandInGeneration)
    missing = "because its folder is missing. If it is on another disk, connect the disk, then "

    assert request("list")["error"] == (
        f"There is no library at {library}, {missing}quit Fathom and open it again."
    )
    assert request("add-class", name="Hydrology")["error"] == (
        f"Could not open {library}, {missing}try again."
    )
    library.parent.mkdir()
    assert request("list")["error"] == (
        f"There is no library at {library}. Make a class to start a new one."
    )


@pytest.mark.parametrize("locked", ["the file", "its folder"])
def test_a_library_fathom_may_not_read_says_to_give_permission(tmp_path: Path, locked: str):
    if os.geteuid() == 0:
        pytest.skip("root can read a locked file")
    library = tmp_path / "study" / "lib.sqlite3"
    library.parent.mkdir()
    with Library(library) as opened:
        opened.create_class("Hydrology")
    target = library if locked == "the file" else library.parent
    request = in_process(cli._place(str(library)), StandInGeneration)

    target.chmod(0)
    try:
        listed, made = request("list"), request("add-class", name="Geology")
        shown = result(request("library-file"))
    finally:
        target.chmod(0o700)

    wanted = (
        f"Fathom does not have permission to open {target}. Allow it in Finder (File > Get Info, "
        "Sharing & Permissions) or in System Settings (Privacy & Security, Files & Folders), "
        "then quit Fathom and open it again."
    )
    assert (listed["error"], made["error"]) == (wanted, wanted)
    assert locked == "the file" or shown["missing"] == wanted
    assert [each["name"] for each in result(request("list"))["classes"]] == ["Hydrology"]


def test_from_a_sandbox_the_helper_does_not_open_the_library_in_the_owners_home(
    fake_sandbox: Path, owner_home: Path, monkeypatch
):
    monkeypatch.setenv("HOME", str(owner_home))
    before = sorted(owner_home.rglob("*"))
    request = in_process(cli._place(None), StandInGeneration)

    refused = request("add-class", name="Hydrology")

    assert refused["ok"] is False
    usual = owner_home / "Library/Application Support/Fathom/tutor.sqlite3"
    assert str(refused["error"]).startswith(f"{usual} was not opened")
    assert sorted(owner_home.rglob("*")) == before


def test_closing_the_helpers_input_ends_it_cleanly_and_leaves_the_library_sound(
    start, course: tuple[Path, Path], tmp_path: Path
):
    pdf, pptx = course
    helper = start()
    first = helper.send("add-class", name="Hydrology")
    second = helper.send("import", **HYDROLOGY, files=[str(pdf), str(pptx)])

    code = helper.close()
    replies = [message for message in helper.rest() if message["type"] == "reply"]

    assert code == 0
    assert [(reply["id"], reply["ok"]) for reply in replies] == [(first, True), (second, True)]
    assert terminal(tmp_path / "helper.sqlite3", "check") == (
        0,
        "The library is in good order.\n",
        "",
    )
    assert terminal(tmp_path / "helper.sqlite3", "list")[1] == (LISTED)


def test_quitting_while_a_long_file_is_read_deletes_the_waiting_classes_before_its_last_page(
    start, tmp_path: Path
):
    """The app ends the helper a few seconds after it says quit. Work that keeps Python busy could
    otherwise make one delete beside it take all of that time."""
    names = [f"Class {number}" for number in range(8)]
    pages = 500
    book = canvas.Canvas(str(tmp_path / "book.pdf"))
    for _ in range(pages):
        for row in range(100):
            book.drawString(72, 740 - row * 7, "water moves through clay")
        book.showPage()
    book.save()
    helper = start()
    for name in ("Hydrology", *names):
        result(helper.request("add-class", name=name)[1])
    helper.send("import", **HYDROLOGY, files=[str(tmp_path / "book.pdf")])
    while json.loads(helper.lines.get(timeout=WAIT) or "{}")["step"] != "read":
        pass
    waiting = [helper.send("delete-class", **{"class": name}) for name in names]
    helper.send("quit")

    deleted, page = [], 0
    while len(deleted) < len(waiting):
        message = json.loads(helper.lines.get(timeout=WAIT) or "{}")
        if message["type"] == "reply":
            deleted.append((message["id"], message["ok"]))
        elif message["step"] == "read":
            page = message["number"]

    assert sorted(deleted) == [(number, True) for number in waiting]
    assert page < pages


def test_a_request_that_hits_an_unexpected_fault_is_answered_and_the_helper_keeps_going(
    course: tuple[Path, Path], tmp_path: Path, capsys
):
    pdf, _ = course
    library = tmp_path / "faulty.sqlite3"
    assert terminal(library, "add-class", "Hydrology")[0] == 0
    assert terminal(library, "import", "Hydrology", str(pdf))[0] == 0

    def broken() -> Generation:
        raise RuntimeError("the model could not be built")

    request = in_process(cli._place(str(library)), broken)

    faulted = request("ask", **HYDROLOGY, question="What is base flow?")
    checked = request("check")

    assert faulted["ok"] is False
    assert faulted == {
        "id": 1,
        "type": "reply",
        "ok": False,
        "result": {},
        "error": UNFINISHED,
        "notice": None,
    }
    assert "RuntimeError: the model could not be built" in capsys.readouterr().err
    assert result(checked) == {"problems": []}


GAUGE_LOG = [
    f"Gauge {n} on the Tamar read {n % 5 + 1}.{n % 10} metres at dawn." for n in range(1, 51)
]
TIDE_LOG = ["The river rose and fell with the tide each day."] * 50
STRIDE = CHUNK_SIZE_WORDS - CHUNK_OVERLAP_WORDS
MISSING_PASSAGE = "That passage is not in this class; it may have been deleted."


def write_lines_pdf(path: Path, lines: Sequence[str]) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    for row, line in enumerate(lines):
        pdf.drawString(40, 760 - 14 * row, line)
    pdf.showPage()
    pdf.save()
    return path


def named(library: Library, name: str) -> LibraryClass:
    return next(each for each in library.list_classes() if each.name == name)


def page_and_passages(library_path: Path, name: str) -> tuple[str, list[str]]:
    with Library(library_path) as library:
        found = named(library, name)
        [document] = library.list_documents(found.id)
        [page] = library.document_pages(found.id, document.id)
        passages = class_passages(library, found.id, model=None, dimensions=0)
    return page.text, [each.stable_id for each in passages]


def one_page_class(tmp_path: Path, lines: Sequence[str]) -> tuple[Path, Callable[..., Reply]]:
    library = tmp_path / "source.sqlite3"
    pdf = write_lines_pdf(tmp_path / "gauge-log.pdf", lines)
    assert terminal(library, "add-class", "Hydrology")[0] == 0
    assert terminal(library, "import", "Hydrology", str(pdf))[0] == 0
    return library, in_process(cli._place(str(library)), StandInGeneration)


def test_every_ask_and_show_reply_names_its_class_and_gives_each_citation_number_its_passage(
    start, course: tuple[Path, Path], tmp_path: Path
):
    pdf, pptx = course
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])
    result(helper.request("import", **HYDROLOGY, files=[str(pdf), str(pptx)])[1])

    asked = result(helper.request("ask", **HYDROLOGY, question="What is base flow?")[1])
    shown = result(helper.request("show", **HYDROLOGY, number=1)[1])
    with Library(tmp_path / "helper.sqlite3") as library:
        hydrology = named(library, "Hydrology").id
        [saved] = library.conversation(hydrology, 1)
        [citation] = saved.citations
        cited = library.passage(hydrology, citation.passage_id)

    assert (asked["class"], shown["class"]) == ("Hydrology", "Hydrology")
    assert asked["citations"] == [
        {
            "number": 1,
            "label": citation.label,
            "passage_id": citation.passage_id,
            "file": "hydrology-notes.pdf",
            "unit": "page",
            "page_or_slide": 2,
            "part": None,
        }
    ]
    assert (cited.filename, cited.page_or_slide, cited.text) == (
        "hydrology-notes.pdf",
        2,
        PDF_PAGES[1],
    )
    exchanges = shown["exchanges"]
    assert isinstance(exchanges, list)
    assert [each["citations"] for each in exchanges] == [asked["citations"]]
    assert asked["sources"] == [
        {"numbers": [1], "file": "hydrology-notes.pdf", "unit": "page", "page_or_slide": 2}
    ]


def test_an_ask_reports_searching_writing_and_checking_before_its_reply(
    start, course: tuple[Path, Path]
):
    """Task intent: the window's waiting line names the real stage of the ask."""
    pdf, pptx = course
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])
    result(helper.request("import", **HYDROLOGY, files=[str(pdf), str(pptx)])[1])

    progress, reply = helper.request("ask", **HYDROLOGY, question="What is base flow?")

    assert reply["ok"] is True
    assert [{k: v for k, v in each.items() if k != "id"} for each in progress] == [
        {"type": "progress", "step": "ask", "stage": "searching", "citations": None},
        {"type": "progress", "step": "ask", "stage": "writing", "citations": None},
        {"type": "progress", "step": "ask", "stage": "checking", "citations": 1},
    ]


def test_two_citations_on_one_page_keep_their_own_passages(tmp_path: Path):
    """Search keeps one passage per page, so today two arrive only from a saved answer."""
    library, request = one_page_class(tmp_path, GAUGE_LOG)
    _, [first, middle, _] = page_and_passages(library, "Hydrology")
    with Library(library) as opened:
        opened.save_exchange(
            named(opened, "Hydrology").id,
            Exchange(
                asked_at=datetime(2026, 12, 1, 9, 0, tzinfo=UTC),
                question="Which gauges read 5.4 metres?",
                state=GrounderState.GROUNDED,
                answer="Gauge 4 read 5.4 metres at dawn. [S1] So did gauge 24. [S2]",
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=(
                    SavedCitation("S1", "gauge-log.pdf", 1, first),
                    SavedCitation("S2", "gauge-log.pdf", 1, middle),
                ),
                answered_by=StandInGeneration.model_id,
            ),
            conversation=None,
        )

    [shown] = result(request("show", **HYDROLOGY, number=1))["exchanges"]
    opened_marks = [
        str(result(request("source", **HYDROLOGY, passage=each["passage_id"]))["marked"])
        for each in shown["citations"]
    ]

    assert shown["citations"] == [
        {
            "number": 1,
            "label": "S1",
            "passage_id": first,
            "file": "gauge-log.pdf",
            "unit": "page",
            "page_or_slide": 1,
            "part": None,
        },
        {
            "number": 2,
            "label": "S2",
            "passage_id": middle,
            "file": "gauge-log.pdf",
            "unit": "page",
            "page_or_slide": 1,
            "part": None,
        },
    ]
    assert shown["sources"] == [
        {"numbers": [1, 2], "file": "gauge-log.pdf", "unit": "page", "page_or_slide": 1}
    ]
    assert [mark.split("\n", 1)[0] for mark in opened_marks] == [GAUGE_LOG[0], GAUGE_LOG[21]]


def cited_numbers(text: object, plain_brackets: object) -> list[str]:
    """The numbers the window turns into source buttons."""
    assert isinstance(text, str) and isinstance(plain_brackets, list)
    bracketed = re.findall(r"\[[0-9]+\]", text)
    return [each for at, each in enumerate(bracketed) if at not in plain_brackets]


@pytest.mark.parametrize(
    ("written", "answer"),
    [
        (
            "The second is scores[1] and the third is scores[2] [S1].\n\nA gauge is 5.4 m [S2].",
            "The second is scores[1] and the third is scores[2] [1].\n\nA gauge is 5.4 m [2].",
        ),
        (
            "Lane [2] says so [S2], and x = [1] [S1]. [10] is a list.",
            "Lane [2] says so [1], and x = [1] [2]. [10] is a list.",
        ),
        (
            "**[1]** and a[**2**] [S01]; [\u0662] and [S9] stay, as does b[3] [S2].",
            "[1] and a[2] [1]; [\u0662] and [S9] stay, as does b[3] [2].",
        ),
        (
            "Gauge 4 read 5.4 m [S1]. So did gauge 24 [S2].",
            "Gauge 4 read 5.4 m [1]. So did gauge 24 [2].",
        ),
        (
            "Base flow [S1] and rain [S000000000001], then a gauge [S2].",
            "Base flow [1] and rain [S000000000001], then a gauge [2].",
        ),
    ],
)
def test_a_saved_answer_tells_its_citations_from_the_bracketed_numbers_in_its_own_words(
    written: str, answer: str, tmp_path: Path
):
    library, request = one_page_class(tmp_path, GAUGE_LOG)
    _, [first, middle, _] = page_and_passages(library, "Hydrology")
    with Library(library) as opened:
        opened.save_exchange(
            named(opened, "Hydrology").id,
            Exchange(
                asked_at=datetime(2026, 12, 1, 9, 0, tzinfo=UTC),
                question="Which gauges read 5.4 metres?",
                state=GrounderState.GROUNDED,
                answer=written,
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=(
                    SavedCitation("S1", "gauge-log.pdf", 1, first),
                    SavedCitation("S2", "gauge-log.pdf", 1, middle),
                ),
                answered_by=StandInGeneration.model_id,
            ),
            conversation=None,
        )

    [shown] = result(request("show", **HYDROLOGY, number=1))["exchanges"]  # type: ignore[misc]

    assert shown["answer"] == answer
    assert cited_numbers(shown["answer"], shown["plain_brackets"]) == ["[1]", "[2]"]


def test_a_cited_passage_opens_with_its_page_split_around_the_passage(tmp_path: Path):
    library, request = one_page_class(tmp_path, GAUGE_LOG)
    page, [_, middle, _] = page_and_passages(library, "Hydrology")
    words = " ".join(GAUGE_LOG).split()

    source = result(request("source", **HYDROLOGY, passage=middle))
    before, marked, after = source.pop("before"), source.pop("marked"), source.pop("after")
    source.pop("picture")

    with Library(library) as opened:
        [document] = opened.list_documents(named(opened, "Hydrology").id)
    assert source == {
        "class": "Hydrology",
        "passage": middle,
        "document_id": document.id,
        "file": "gauge-log.pdf",
        "unit": "page",
        "page_or_slide": 1,
        "part": None,
        "page_count": 1,
    }
    assert isinstance(before, str) and isinstance(marked, str) and isinstance(after, str)
    assert before + marked + after == page
    assert before.split() == words[:STRIDE]
    assert marked.split() == words[STRIDE : STRIDE + CHUNK_SIZE_WORDS]
    assert after.split() == words[STRIDE + CHUNK_SIZE_WORDS :]


def test_a_source_asked_for_in_words_only_is_the_same_without_drawing_or_sending_its_picture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    library, request = one_page_class(tmp_path, GAUGE_LOG)
    _, [_, middle, _] = page_and_passages(library, "Hydrology")
    whole = result(request("source", **HYDROLOGY, passage=middle))
    drawn: list[object] = []
    monkeypatch.setattr(helper_module.pictures, "ensure_page", lambda *given: drawn.append(given))

    words = result(request("source", **HYDROLOGY, passage=middle, words_only=True))

    assert whole["picture"] is not None
    assert words == {**whole, "picture": None, "words_only": True}
    assert drawn == []


def test_a_passage_across_lines_keeps_its_line_breaks_in_the_marked_text(tmp_path: Path):
    library, request = one_page_class(tmp_path, GAUGE_LOG)
    _, [first, middle, _] = page_and_passages(library, "Hydrology")

    opened = [result(request("source", **HYDROLOGY, passage=each)) for each in (first, middle)]

    assert [each["marked"] for each in opened] == [
        "\n".join(GAUGE_LOG[:25]),
        "\n".join(GAUGE_LOG[21:46]),
    ]


def test_the_second_passage_on_a_long_page_is_marked_where_it_starts(tmp_path: Path):
    library, request = one_page_class(tmp_path, TIDE_LOG)
    page, [first, second, _] = page_and_passages(library, "Hydrology")

    opened = [result(request("source", **HYDROLOGY, passage=each)) for each in (first, second)]

    assert first != second
    assert [len(str(each["before"]).split()) for each in opened] == [0, STRIDE]
    assert [each["marked"] for each in opened] == ["\n".join(TIDE_LOG[:25])] * 2
    assert [f"{each['before']}{each['marked']}{each['after']}" for each in opened] == [page] * 2


def test_a_passage_from_a_deleted_file_is_missing_in_the_stores_words(tmp_path: Path):
    library, request = one_page_class(tmp_path, GAUGE_LOG)
    _, [first, *_] = page_and_passages(library, "Hydrology")
    with Library(library) as opened:
        hydrology = named(opened, "Hydrology").id
        [document] = opened.list_documents(hydrology)
        opened.delete_document(hydrology, document.id)

    missing = request("source", **HYDROLOGY, passage=first)
    listed = request("list")

    assert {key: missing[key] for key in ("ok", "result", "error")} == {
        "ok": False,
        "result": {"class": "Hydrology", "passage": first, "missing": True},
        "error": MISSING_PASSAGE,
    }
    assert result(listed)["classes"] == [
        {"name": "Hydrology", "pair": 0, "pages_cited": 0, "files": []}
    ]


def test_a_passage_from_another_class_is_missing(tmp_path: Path):
    library, request = one_page_class(tmp_path, GAUGE_LOG)
    _, [first, *_] = page_and_passages(library, "Hydrology")
    assert terminal(library, "add-class", "Geology")[0] == 0

    elsewhere = request("source", **GEOLOGY, passage=first)
    unknown = request("source", **{"class": "Botany"}, passage=first)
    here = request("source", **HYDROLOGY, passage=first)

    assert {key: elsewhere[key] for key in ("ok", "result", "error")} == {
        "ok": False,
        "result": {"class": "Geology", "passage": first, "missing": True},
        "error": MISSING_PASSAGE,
    }
    assert result(here)["marked"] == "\n".join(GAUGE_LOG[:25])
    assert {key: unknown[key] for key in ("ok", "result", "error")} == {
        "ok": False,
        "result": {},
        "error": "The class Botany no longer exists. It may have been renamed or deleted.",
    }


def test_a_guide_step_is_a_cited_hint_with_one_question_and_choices_and_saves_nothing(
    start, course: tuple[Path, Path], tmp_path: Path
):
    """Plan question 1 (hints first): the window's Guide me asks the helper for one step."""
    pdf, pptx = course
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])
    result(helper.request("import", **HYDROLOGY, files=[str(pdf), str(pptx)])[1])

    progress, reply = helper.request(
        "guide", **HYDROLOGY, question="What is base flow?", move="next", turns=[]
    )

    step = result(reply)
    assert [each["stage"] for each in progress] == ["searching", "writing", "checking"]
    assert step["shown"] == "hint"
    assert step["hint"] == "Read the passage on base flow again with the question in mind. [1]"
    assert step["citations"] == [
        {
            "number": 1,
            "label": "S1",
            "passage_id": step["citations"][0]["passage_id"],  # type: ignore[index]
            "file": "hydrology-notes.pdf",
            "unit": "page",
            "page_or_slide": 2,
            "part": None,
        }
    ]
    assert step["question"] == "Which idea in that passage fits the question?"
    assert step["choices"] == [PDF_PAGES[1], "Something the passage does not say"]
    with Library(tmp_path / "helper.sqlite3") as library:
        assert library.list_conversations(named(library, "Hydrology").id) == []


def test_a_hint_tells_its_citation_from_a_bracketed_number_in_its_own_words(tmp_path: Path):
    library, _ = one_page_class(tmp_path, GAUGE_LOG)
    reply = (
        "HINT: See what readings[1] is [S1], not readings[2].\nQUESTION: Which gauge is it?\n"
        "CHOICE: Gauge 1\nCHOICE: Gauge 2\nCOVERAGE: complete"
    )
    request = in_process(cli._place(str(library)), lambda: Saying(reply))

    step = result(
        request("guide", **HYDROLOGY, question="Which gauge read 5.4?", move="next", turns=[])
    )

    assert step["hint"] == "See what readings[1] is [1], not readings[2]."
    assert step["plain_brackets"] == [0, 2]


def test_a_guide_step_for_something_the_files_do_not_cover_is_a_refusal_with_its_gaps(
    start, course: tuple[Path, Path]
):
    pdf, pptx = course
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])
    result(helper.request("import", **HYDROLOGY, files=[str(pdf), str(pptx)])[1])

    step = result(
        helper.request("guide", **HYDROLOGY, question="Who won the cup?", move="next", turns=[])[1]
    )

    assert step["shown"] == "refusal"
    assert step["hint"] is None and step["choices"] == []
    assert step["gaps"] == ["Who won the cup?"]


def test_a_guide_step_and_an_ask_limited_to_picked_files_search_only_those_files(
    start, course: tuple[Path, Path]
):
    """AS-11: files picked in the + menu limit Guide me and Answer now to those files."""
    pdf, pptx = course
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])
    result(helper.request("import", **HYDROLOGY, files=[str(pdf), str(pptx)])[1])
    listed = result(helper.request("list")[1])
    classes = listed["classes"]
    assert isinstance(classes, list)
    files = {each["filename"]: each["id"] for each in classes[0]["files"]}

    def guided(picked: str) -> dict[str, object]:
        return result(
            helper.request(
                "guide",
                **HYDROLOGY,
                question="What is base flow?",
                move="next",
                turns=[],
                files=[files[picked]],
            )[1]
        )

    covered = guided(pdf.name)
    assert covered["shown"] == "hint"
    assert {each["file"] for each in covered["citations"]} == {pdf.name}  # type: ignore[attr-defined, union-attr]
    assert guided(pptx.name)["shown"] == "refusal"
    unknown = helper.request(
        "ask", **HYDROLOGY, question="What is base flow?", conversation=None, files=["nope"]
    )[1]
    assert unknown["ok"] is False


def test_guide_me_inside_a_chat_works_on_the_full_question_and_saves_nothing(
    start, course: tuple[Path, Path], tmp_path: Path
):
    """The owner's yes: after "What is base flow?", Guide me understands "How is it measured?"."""
    pdf, _ = course
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])
    result(helper.request("import", **HYDROLOGY, files=[str(pdf)])[1])
    chat = result(helper.request("ask", **HYDROLOGY, question="What is base flow?")[1])

    def guided(question: str, **fields: object) -> tuple[list[object], dict[str, object]]:
        progress, reply = helper.request(
            "guide", **HYDROLOGY, question=question, move="next", turns=[], **fields
        )
        return [each["stage"] for each in progress], result(reply)

    stages, step = guided("How is it measured?", conversation=chat["conversation"])
    assert stages == ["reading", "searching", "writing", "checking"]
    assert step["understood_as"] == "How is base flow measured?"
    assert (step["shown"], step["citations"][0]["page_or_slide"]) == ("hint", 2)  # type: ignore[index]

    stages, alone = guided("How is it measured?")
    assert stages == ["searching", "writing", "checking"]
    assert (alone["shown"], alone["understood_as"]) == ("refusal", None)

    _, uncovered = guided(
        "Who sold it to the harbour towns in winter?", conversation=chat["conversation"]
    )
    full = "Who sold base flow to the harbour towns in winter?"
    assert uncovered["shown"] == "refusal"
    assert (uncovered["understood_as"], uncovered["gaps"]) == (full, [full])
    with Library(tmp_path / "helper.sqlite3") as library:
        [saved] = library.list_conversations(named(library, "Hydrology").id)
    assert saved.questions == 1


class Recording(StandInGeneration):
    def __init__(self) -> None:
        self.sent: list[list[Message]] = []

    def generate(self, messages: Sequence[Message]) -> str:
        self.sent.append(list(messages))
        return super().generate(messages)


def test_guide_me_asks_claude_once_more_only_when_it_starts_inside_a_chat(
    course: tuple[Path, Path], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    model = Recording()
    request = in_process(cli._place(str(imported(course, tmp_path))), lambda: model)
    chat = result(request("ask", **HYDROLOGY, question="What is base flow?"))
    searched: list[str] = []

    def recorded(library, class_id, question, **options):
        searched.append(question)
        return find(library, class_id, question, **options)

    monkeypatch.setattr("gct.library.guided.find", recorded)
    model.sent.clear()

    def guided(question: str, *turns: dict[str, object], **fields: object) -> dict[str, object]:
        asked = {"question": question, "move": "next", "turns": list(turns), **fields}
        return result(request("guide", **HYDROLOGY, **asked))

    first = guided("How is it measured?", conversation=chat["conversation"])
    full = str(first["understood_as"])
    said = {"hint": first["hint"], "question": first["question"], "said": "By a gauge"}
    guided(full, said)
    guided("What is base flow?")

    rewrites = [sent[0]["content"] == rewrite.SYSTEM_PROMPT for sent in model.sent]
    assert rewrites == [True, False, False, False]
    assert "Question 1: What is base flow?" in model.sent[0][-1]["content"]
    worked_on = [sent[-1]["content"].rpartition("\n\nQUESTION\n")[2] for sent in model.sent[1:]]
    assert worked_on == searched == [full, full, "What is base flow?"]
    assert full == "How is base flow measured?"


def test_a_practice_problem_inside_a_chat_is_never_made_into_a_full_question_first(
    course: tuple[Path, Path], tmp_path: Path
):
    model = Recording()
    request = in_process(cli._place(str(imported(course, tmp_path))), lambda: model)
    chat = result(request("ask", **HYDROLOGY, question="What is base flow?"))
    model.sent.clear()

    fields = {"question": "How is it measured?", "mode": "practice"}
    practice = result(request("ask", **HYDROLOGY, **fields, conversation=chat["conversation"]))

    assert practice["understood_as"] is None
    [asked] = model.sent
    assert asked[-1]["content"].endswith("\n\nTOPIC\nHow is it measured?")


@pytest.mark.parametrize(
    "model",
    [
        Saying("How is base flow measured?\nHow is it measured in dry weather?"),
        Failing(TransientGenerationError("The model is busy. Try again in a minute.")),
        Failing(ClaudeNotSignedInError(NOT_SIGNED_IN)),
    ],
    ids=["two-lines", "busy", "signed-out"],
)
def test_a_guide_question_that_cannot_be_made_full_fails_in_an_asks_words_before_any_search(
    course: tuple[Path, Path], tmp_path: Path, monkeypatch: pytest.MonkeyPatch, model: Generation
):
    place = cli._place(str(imported(course, tmp_path)))
    chat = result(in_process(place, StandInGeneration)("ask", **HYDROLOGY, question="Base flow?"))
    fields = {**HYDROLOGY, "question": "How is it measured?", "conversation": chat["conversation"]}
    searched: list[object] = []
    monkeypatch.setattr("gct.library.guided.find", lambda *asked, **_: searched.append(asked))
    request = in_process(place, lambda: model)

    asked = request("ask", **fields)
    guided = request("guide", **fields, move="next", turns=[])

    assert (guided["ok"], guided["result"], searched) == (False, {}, [])
    assert asked["error"] == guided["error"]
    assert guided.get("error_kind") == asked.get("error_kind")


def test_an_unclear_follow_up_says_in_the_window_what_to_do_and_not_what_the_model_replied(
    course: tuple[Path, Path], tmp_path: Path
):
    place = cli._place(str(imported(course, tmp_path)))
    chat = result(in_process(place, StandInGeneration)("ask", **HYDROLOGY, question="Base flow?"))
    fields = {**HYDROLOGY, "question": "How is it measured?", "conversation": chat["conversation"]}
    request = in_process(place, lambda: Saying("One line.\nAnother line."))

    for mode in ("answer", "example"):
        assert request("ask", **fields, mode=mode)["error"] == (
            "Fathom could not tell what this follow-up is about, so nothing was searched or saved. "
            "Ask it as a full question by itself, without words like \u201cit\u201d or "
            "\u201cthat\u201d."
        )


@pytest.mark.parametrize(
    ("fields", "words"),
    [
        (
            {"question": "How is it measured?", "conversation": 9},
            "This chat is no longer in Hydrology.",
        ),
        ({"question": "???"}, "Type a question with words in it."),
    ],
    ids=["chat-gone", "no-words"],
)
def test_guide_me_refuses_what_an_ask_refuses_before_claude_is_asked(
    course: tuple[Path, Path], tmp_path: Path, fields: dict[str, object], words: str
):
    model = Recording()
    request = in_process(cli._place(str(imported(course, tmp_path))), lambda: model)

    guided = request("guide", **HYDROLOGY, **fields, move="next", turns=[])

    assert guided["ok"] is False
    assert str(guided["error"]).startswith(words)
    assert guided["error"] == request("ask", **HYDROLOGY, **fields)["error"]
    assert model.sent == []


def _shown_picks(helper: Running, number: int) -> list[list[str]]:
    shown = result(helper.request("show", **HYDROLOGY, number=number)[1])
    exchanges = shown["exchanges"]
    assert isinstance(exchanges, list)
    return [each["picked_files"] for each in exchanges]


def test_the_files_an_answer_was_limited_to_survive_closing_and_reopening_the_library(
    start, course: tuple[Path, Path], tmp_path: Path
):
    """AS-11, the owner's choice: a reopened answer still names the files it searched."""
    pdf, pptx = course
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])
    result(helper.request("import", **HYDROLOGY, files=[str(pdf), str(pptx)])[1])
    classes = result(helper.request("list")[1])["classes"]
    assert isinstance(classes, list)
    ids = {each["filename"]: each["id"] for each in classes[0]["files"]}

    def ask(question: str, files: list[str] | None, conversation: int | None) -> dict[str, object]:
        extra = {} if files is None else {"files": files}
        return result(
            helper.request(
                "ask", **HYDROLOGY, question=question, conversation=conversation, **extra
            )[1]
        )

    first = ask("What is base flow?", [ids[pptx.name]], None)
    assert first["picked_files"] == [pptx.name]
    ask("How is it measured?", [ids[pdf.name], ids[pptx.name]], 1)
    ask("What about rain?", None, 1)
    helper.close()

    reopened = start()
    assert _shown_picks(reopened, 1) == [[pptx.name], [pdf.name, pptx.name], []]
    result(reopened.request("delete-file", **HYDROLOGY, file=ids[pptx.name])[1])
    assert _shown_picks(reopened, 1) == [[pptx.name], [pdf.name, pptx.name], []]
    reopened.close()


class Scripted:
    model_id = "scripted"

    def __init__(self, reply: str) -> None:
        self.reply = reply

    def generate(self, messages: Sequence[Message]) -> str:
        return self.reply


def test_an_answer_that_could_not_be_checked_reopens_as_a_notice_and_keeps_its_saved_text(
    course: tuple[Path, Path], tmp_path: Path
):
    """The vision's trust principle and the owner's ruling: an answer whose citations cannot be
    checked is not shown, when it is asked or reopened, and nothing saved is rewritten."""
    pdf, _ = course
    library = tmp_path / "unchecked.sqlite3"
    assert terminal(library, "add-class", "Hydrology")[0] == 0
    assert terminal(library, "import", "Hydrology", str(pdf))[0] == 0
    unchecked = "Base flow is fed by groundwater [S1], not by rain [S9].\nCOVERAGE: complete"
    request = in_process(cli._place(str(library)), lambda: Scripted(unchecked))

    asked = result(request("ask", **HYDROLOGY, question="What feeds base flow?"))
    reopened = result(request("show", **HYDROLOGY, number=1))["exchanges"]
    assert isinstance(reopened, list)
    with Library(library) as opened:
        [saved] = opened.conversation(named(opened, "Hydrology").id, 1)

    for shown in (asked, *reopened):
        assert shown["state"] == "INTEGRITY_FLAGGED"
        assert shown["heading"] == (
            "not shown, because it could not be checked against your files."
        )
        assert (shown["answer"], shown["citations"], shown["sources"], shown["gaps"]) == (
            "",
            [],
            [],
            [],
        )
    assert len(reopened) == 1
    assert saved.answer == "Base flow is fed by groundwater [S1], not by rain [S9]."
    assert [each.label for each in saved.citations] == ["S1"]


def test_a_guide_step_with_a_label_too_long_to_be_a_source_is_not_shown(
    course: tuple[Path, Path], tmp_path: Path
):
    """A label too long to count is never read as a shorter label. A guide step with one could not
    be checked, so, like an answer with one, it is not shown."""
    pdf, _ = course
    library = tmp_path / "guide.sqlite3"
    assert terminal(library, "add-class", "Hydrology")[0] == 0
    assert terminal(library, "import", "Hydrology", str(pdf))[0] == 0
    step = (
        "HINT: Look at what the notes say about base flow [S1] and rain [S000000000001].\n"
        "QUESTION: Where does a river's base flow come from?\n"
        "CHOICE: Groundwater\n"
        "CHOICE: Last night's rain\n"
        "COVERAGE: complete"
    )
    request = in_process(cli._place(str(library)), lambda: Scripted(step))

    shown = result(
        request("guide", **HYDROLOGY, question="What is base flow?", move="next", turns=[])
    )

    assert shown["shown"] == "unchecked"
    assert shown["hint"] is None
    assert "too long to be one of the" in str(shown["unchecked_because"])


def test_a_version_9_library_is_upgraded_with_a_backup_and_its_old_answers_name_no_files(
    start, course: tuple[Path, Path], tmp_path: Path
):
    """AS-11, the owner's choice: the one-time upgrade keeps every saved answer."""
    pdf, _ = course
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])
    result(helper.request("import", **HYDROLOGY, files=[str(pdf)])[1])
    result(helper.request("ask", **HYDROLOGY, question="What is base flow?", conversation=None)[1])
    helper.close()
    path = tmp_path / "helper.sqlite3"
    undo_version_13(path)
    connection = sqlite3.connect(path)
    connection.execute("DROP TRIGGER made_up_cites_nothing")
    connection.execute("DROP TABLE message_files")
    connection.execute("DROP TABLE notes_passages")
    connection.execute("DROP TABLE earlier_passages")
    connection.execute("PRAGMA user_version = 9")
    connection.commit()
    connection.close()

    reopened = start()
    assert _shown_picks(reopened, 1) == [[]]
    reopened.close()
    connection = sqlite3.connect(path)
    assert connection.execute("PRAGMA user_version").fetchone()[0] == schema.VERSION
    assert connection.execute("SELECT count(*) FROM message_files").fetchone()[0] == 0
    connection.close()
    backups = [each for each in tmp_path.iterdir() if each != path and "helper" in each.name]
    assert backups, "the upgrade saved a backup copy beside the library"


@pytest.mark.parametrize(
    "fields",
    [
        {"move": "skip", "turns": []},
        {"move": "next", "turns": [{"hint": "h"}]},
    ],
)
def test_a_guide_request_with_an_unknown_move_or_unfinished_step_is_refused(start, fields):
    helper = start()
    result(helper.request("add-class", name="Hydrology")[1])

    _, reply = helper.request("guide", **HYDROLOGY, question="What is base flow?", **fields)

    assert reply["ok"] is False
    assert reply["error"] == UNFINISHED


def test_the_first_class_of_a_library(start):
    helper = start()
    assert helper.request("add-class", name=" ")[1]["ok"] is False

    first = result(helper.request("add-class", name="Hydrology")[1])
    second = result(helper.request("add-class", name="Geology")[1])

    assert (first["new_library"], second["new_library"]) == (True, False)


def test_opening_the_app_loads_nothing_that_only_adding_or_asking_needs(library_path: Path):
    with Library(library_path) as library:
        library.create_class("Hydrology")
    opened = """
import io, sys
from gct.library import cli, helper

requests = io.BytesIO(b'{"id": 1, "op": "list"}')
helper.main(
    sys.argv[1:], generator=cli.selected_generator, requests=requests, replies=sys.stderr
)
heavy = {"PIL", "lxml", "numpy", "onnxruntime", "pptx", "pypdf", "pypdfium2", "tokenizers"}
print(*sorted(heavy & sys.modules.keys()))
"""
    done = subprocess.run(
        [sys.executable, "-c", opened, "--library", str(library_path)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert '"name": "Hydrology"' in done.stderr
    assert (done.returncode, done.stdout) == (0, "\n"), "these were loaded before they were needed"


def test_a_file_whose_first_page_is_lost_hides_no_class_and_is_listed_with_a_blank_cover(
    tmp_path: Path,
):
    library = tmp_path / "damaged.sqlite3"
    whole = write_pdf(tmp_path / "whole.pdf", ["Clay slows recharge."])
    lost = write_pdf(tmp_path / "lost.pdf", ["Base flow is fed by groundwater."])
    for name, file in (("Geology", whole), ("Hydrology", lost)):
        assert terminal(library, "add-class", name)[0] == 0
        assert terminal(library, "import", name, str(file))[0] == 0
    with closing(sqlite3.connect(library)) as damaged, damaged:
        damaged.execute(
            "DELETE FROM pages WHERE document_id IN "
            "(SELECT id FROM documents WHERE filename = 'lost.pdf')"
        )
    written: list[str] = []
    asked = Helper(cli._place(str(library)), StandInGeneration, written.append)

    asked.handle(json.dumps({"id": 1, "op": "list"}).encode())

    listed = result(json.loads(written[-1]))["classes"]
    assert [
        (each["name"], [(file["filename"], file["first_page"]) for file in each["files"]])
        for each in listed
    ] == [("Geology", [("whole.pdf", "Clay slows recharge.")]), ("Hydrology", [("lost.pdf", "")])]
