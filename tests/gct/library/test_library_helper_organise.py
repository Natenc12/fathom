"""The helper's operations for organising a library, and stopping an import (schema version 9).

These run the helper in this process on a temporary library, with the free stand-in model for any
answer and a fixed clock for saved questions.
"""

from __future__ import annotations

import itertools
import json
import sqlite3
import threading
from collections.abc import Callable, Iterator, Sequence
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pytest
from reportlab.pdfgen import canvas

import gct.library.cli as cli
from gct.grounder.answer import GrounderState
from gct.ingest.parse import ParsedUnit
from gct.ingest.pictures import Box, PagePicture
from gct.library import Library, LibraryError, importer, pictures
from gct.library.helper import COVER_LENGTH, NOT_STARTED, STOPPED_READING, Helper
from gct.library.store import Exchange, MadeUp, SavedCitation
from gct.providers import active
from gct.providers.base import Message
from gct.providers.standin import StandInGeneration
from gct.search import meaning, model

Reply = dict[str, object]
PAGES = ["Hydrology studies\nhow water   moves.", "Base flow is fed by groundwater."]
LONG_PAGE = "word " * 100
EXAMPLE = {
    "kind": "practice",
    "problem": {"text": "Find the base flow.", "labels": []},
    "steps": [],
    "answer": {"text": "2 cubic metres a second.", "labels": []},
}
ASKED = datetime(2026, 12, 6, 12, 0, tzinfo=UTC)

FILE_GONE = (
    "That file is no longer in this class. If you still see it, quit Fathom and open it again."
)


@pytest.fixture(autouse=True)
def providers(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(active.PROVIDERS_ENV, active.STANDIN)
    monkeypatch.delenv(cli.LIBRARY_ENV, raising=False)


@pytest.fixture
def path(tmp_path: Path) -> Path:
    return tmp_path / "organise.sqlite3"


@pytest.fixture
def request_(path: Path) -> Callable[..., Reply]:
    written: list[str] = []
    helper = Helper(cli._place(str(path)), StandInGeneration, written.append)
    numbers = itertools.count(1)

    def send(op: str, **fields: object) -> Reply:
        helper.handle(json.dumps({"id": next(numbers), "op": op, **fields}).encode())
        return json.loads(written[-1])

    return send


def _ok(reply: Reply) -> dict[str, object]:
    assert reply["ok"] is True, reply["error"]
    found = reply["result"]
    assert isinstance(found, dict)
    return found


def _units(filename: str, pages: list[str]) -> list[ParsedUnit]:
    return [ParsedUnit(text=t, file=filename, page_or_slide=n) for n, t in enumerate(pages, 1)]


def _exchange(
    question: str,
    minute: int,
    cites: tuple[tuple[str, int], ...] = (),
    state: GrounderState = GrounderState.GROUNDED,
) -> Exchange:
    return Exchange(
        asked_at=ASKED.replace(minute=minute),
        question=question,
        state=state,
        answer="Fed by groundwater. [S1]",
        nothing_matched=False,
        gaps=(),
        unchecked_because=(),
        citations=tuple(
            SavedCitation(f"S{i}", f, p, f"id-{f}-{p}") for i, (f, p) in enumerate(cites, 1)
        ),
        answered_by="a test model",
    )


@pytest.fixture
def seeded(path: Path) -> dict[str, str]:
    """Hydrology with a two-page file and a long-page file and two chats; an empty Geology."""
    with Library(path) as library:
        hydrology = library.create_class("Hydrology")
        library.create_class("Geology")
        notes = library.save_document(
            hydrology.id, "notes.pdf", b"%PDF-1.7 notes", len(PAGES), _units("notes.pdf", PAGES)
        ).document
        long = library.save_document(
            hydrology.id, "long.pdf", b"%PDF-1.7 long", 1, _units("long.pdf", [LONG_PAGE])
        ).document
        library.save_exchange(
            hydrology.id, _exchange("What is base flow?", 1, (("notes.pdf", 2),)), conversation=None
        )
        library.save_exchange(hydrology.id, _exchange("And recharge?", 9), conversation=1)
        library.save_exchange(hydrology.id, _exchange("What is a gauge?", 3), conversation=None)
    return {"notes": notes.id, "long": long.id}


def test_every_new_operation_is_listed(
    request_: Callable[..., Reply], capsys: pytest.CaptureFixture[str]
):
    assert request_("no-such-operation")["ok"] is False
    listed = capsys.readouterr().err.split("The operations are ")[1].strip().rstrip(".")
    assert {
        "rename-class",
        "delete-class",
        "delete-file",
        "delete-conversation",
        "rename-conversation",
        "move-conversation",
        "page",
        "rename-file",
        "stop-import",
        "stop-ask",
    } <= set(listed.split(", "))


def test_the_list_gives_each_class_its_cited_page_count_and_each_file_its_cover_and_date(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    [geology, hydrology] = _ok(request_("list"))["classes"]

    assert (geology["name"], geology["pages_cited"], geology["files"]) == ("Geology", 0, [])
    assert (hydrology["name"], hydrology["pages_cited"]) == ("Hydrology", 1)
    long, notes = hydrology["files"]
    assert notes["id"] == seeded["notes"]
    assert notes["first_page"] == "Hydrology studies how water moves."
    assert notes["filename"] == "notes.pdf"
    assert notes["page_count"] == 2
    assert long["first_page"] == ("word " * 100).strip()[:COVER_LENGTH]
    assert len(long["first_page"]) == COVER_LENGTH
    assert datetime.fromisoformat(notes["added_at"]).tzinfo is not None


def test_a_file_from_before_dates_were_kept_lists_a_null_added_at(
    request_: Callable[..., Reply], path: Path, seeded: dict[str, str]
):
    with Library(path) as library:
        library._connection.execute("DELETE FROM document_added")

    [_, hydrology] = _ok(request_("list"))["classes"]

    assert [file["added_at"] for file in hydrology["files"]] == [None, None]


def test_listing_more_classes_and_files_needs_no_extra_queries_and_keeps_each_cover_with_its_file(
    request_: Callable[..., Reply],
    path: Path,
    seeded: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
):
    statements: list[str] = []
    enter = Library.__enter__

    def traced(library: Library) -> Library:
        library._connection.set_trace_callback(statements.append)
        return enter(library)

    monkeypatch.setattr(Library, "__enter__", traced)
    [_, original] = _ok(request_("list"))["classes"]
    before = len(statements)
    assert before > 0

    expected = {}
    with Library(path) as library:
        library.create_class("Physics")
        for course in library.list_classes():
            for number in range(8):
                name = f"lesson-{number}.pdf"
                text = f"{course.name}   lesson\n{number}" if number else ""
                pages = [text, "This second page should never be on the cover."]
                saved = library.save_document(
                    course.id, name, name.encode(), len(pages), _units(name, pages)
                )
                expected[saved.document.id] = (course.name, " ".join(text.split()))
        library.create_class("Zoology")

    statements.clear()
    classes = _ok(request_("list"))["classes"]
    assert len(statements) <= before
    assert classes[-1] == {"name": "Zoology", "pair": 3, "pages_cited": 0, "files": []}
    assert [file for file in classes[1]["files"] if file["id"] in seeded.values()] == original[
        "files"
    ]
    assert {
        file["id"]: (course["name"], file["first_page"])
        for course in classes
        for file in course["files"]
        if file["id"] not in seeded.values()
    } == expected


def test_the_list_counts_a_page_once_a_checked_answer_cites_it_and_not_before(
    request_: Callable[..., Reply], seeded: dict[str, str], path: Path
):
    def hydrology_cited() -> object:
        [_, hydrology] = _ok(request_("list"))["classes"]
        return hydrology["pages_cited"]

    with Library(path) as library:
        hydrology = next(each for each in library.list_classes() if each.name == "Hydrology")
        library.save_exchange(
            hydrology.id,
            _exchange(
                "What is hydrology?", 5, (("notes.pdf", 1),), GrounderState.INTEGRITY_FLAGGED
            ),
            conversation=None,
        )
    assert hydrology_cited() == 1

    with Library(path) as library:
        library.save_exchange(
            hydrology.id,
            _exchange("What does hydrology study?", 6, (("notes.pdf", 1),), GrounderState.PARTIAL),
            conversation=None,
        )
    assert hydrology_cited() == 2


def test_conversations_carry_the_newest_question_time_and_a_title_or_null(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    _ok(request_("rename-conversation", **{"class": "Hydrology", "number": 2, "name": " Gauges "}))

    listed = _ok(request_("conversations", **{"class": "Hydrology"}))["conversations"]

    assert [
        (each["number"], each["first_question"], each["last_asked_at"], each["title"])
        for each in listed
    ] == [
        (1, "What is base flow?", "2026-12-06T12:09:00+00:00", None),
        (2, "What is a gauge?", "2026-12-06T12:03:00+00:00", "Gauges"),
    ]


def test_the_questions_of_every_class_come_with_their_chat_and_reply_and_without_made_up_problems(
    request_: Callable[..., Reply], path: Path, seeded: dict[str, str]
):
    with Library(path) as library:
        hydrology, geology = (
            next(each for each in library.list_classes() if each.name == name)
            for name in ("Hydrology", "Geology")
        )
        made_up = replace(
            _exchange("base flow", 10), state=MadeUp.MADE_UP, example=json.dumps(EXAMPLE)
        )
        library.save_exchange(hydrology.id, made_up, conversation=1)
        library.save_exchange(hydrology.id, _exchange("And in winter?", 11), conversation=1)
        library.save_exchange(geology.id, _exchange("What is a fault?", 12), conversation=None)

    asked = _ok(request_("questions"))["questions"]

    assert [
        (each["class"], each["conversation"], each["reply"], each["question"]) for each in asked
    ] == [
        ("Geology", 1, 1, "What is a fault?"),
        ("Hydrology", 1, 1, "What is base flow?"),
        ("Hydrology", 1, 2, "And recharge?"),
        ("Hydrology", 1, 4, "And in winter?"),
        ("Hydrology", 2, 1, "What is a gauge?"),
    ]
    shown = _ok(request_("show", **{"class": "Hydrology", "number": 1}))["exchanges"]
    assert shown[3]["question"] == "And in winter?"


def test_renaming_a_class_replies_with_the_trimmed_name_and_a_blank_one_is_refused(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    renamed = _ok(request_("rename-class", **{"class": "Geology", "name": " Earth science "}))
    blank = request_("rename-class", **{"class": "Hydrology", "name": "  "})

    assert renamed == {"class": "Earth science"}
    assert blank["ok"] is False
    assert blank["error"] == "Give the class a name with at least one visible character."


def test_a_name_that_is_already_taken_exactly_is_refused_with_the_stores_message(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    taken = request_("rename-class", **{"class": "Geology", "name": "Hydrology"})

    assert taken["ok"] is False
    assert taken["error"] == "A class called 'Hydrology' already exists; choose another name."


def test_a_rename_differing_only_in_capitals_from_another_class_is_refused_but_not_from_itself(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    clash = request_("rename-class", **{"class": "Geology", "name": "hydrology"})
    own = _ok(request_("rename-class", **{"class": "Hydrology", "name": "HYDROLOGY"}))

    assert clash["ok"] is False
    assert clash["error"] == (
        "There is already a class called 'Hydrology', which reads the same as this name. "
        "Choose another name."
    )
    assert own == {"class": "HYDROLOGY"}
    assert [each["name"] for each in _ok(request_("list"))["classes"]] == ["Geology", "HYDROLOGY"]


def test_two_classes_that_already_read_the_same_both_stay_usable(
    request_: Callable[..., Reply], seeded: dict[str, str], path: Path
):
    composed, apart = "G\u00e9ologie", "Ge\u0301ologie"
    with Library(path) as library:
        kept = library.create_class(composed)
        library.create_class(apart)
        library.save_exchange(kept.id, _exchange("What is strata?", 1), conversation=None)

    assert _ok(request_("delete-class", **{"class": apart})) == {"class": apart}
    for op, more in (
        ("delete-class", {}),
        ("rename-class", {"name": "Rocks"}),
        ("delete-conversation", {"number": 1}),
        ("rename-conversation", {"number": 1, "name": "Rocks"}),
    ):
        assert "no longer exists" in str(request_(op, **{"class": apart, **more})["error"]), op
    listed = _ok(request_("conversations", **{"class": composed}))["conversations"]
    assert [(each["number"], each["title"]) for each in listed] == [(1, None)]
    with Library(path) as library:
        library.create_class(apart)
    assert _ok(request_("rename-class", **{"class": apart, "name": "Rocks"})) == {"class": "Rocks"}
    assert _ok(request_("rename-class", **{"class": composed, "name": "Maps"})) == {"class": "Maps"}


def test_deleting_a_class_removes_it_and_an_unknown_one_is_refused(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    deleted = _ok(request_("delete-class", **{"class": "Hydrology"}))
    again = request_("delete-class", **{"class": "Hydrology"})

    assert deleted == {"class": "Hydrology"}
    assert again["ok"] is False
    assert [each["name"] for each in _ok(request_("list"))["classes"]] == ["Geology"]


def test_deleting_a_file_by_its_id_removes_only_that_file(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    deleted = _ok(request_("delete-file", **{"class": "Hydrology", "file": seeded["long"]}))
    again = request_("delete-file", **{"class": "Hydrology", "file": seeded["long"]})

    assert deleted == {"class": "Hydrology", "file": seeded["long"]}
    assert again["ok"] is False
    assert "That file is no longer in this class" in str(again["error"])
    [_, hydrology] = _ok(request_("list"))["classes"]
    assert [file["filename"] for file in hydrology["files"]] == ["notes.pdf"]


def test_deleting_a_conversation_replies_with_its_number_and_an_unknown_one_is_refused(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    deleted = _ok(request_("delete-conversation", **{"class": "Hydrology", "number": 1}))
    unknown = request_("delete-conversation", **{"class": "Hydrology", "number": 1})
    zero = request_("delete-conversation", **{"class": "Hydrology", "number": 0})

    assert deleted == {"class": "Hydrology", "conversation": 1}
    assert unknown["error"] == (
        "That chat is no longer in this class. If you still see it, quit Fathom and open it again."
    )
    assert zero["ok"] is False


def test_renaming_a_conversation_replies_with_the_trimmed_title(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    renamed = _ok(
        request_("rename-conversation", **{"class": "Hydrology", "number": 1, "name": "  Exam  "})
    )
    blank = request_("rename-conversation", **{"class": "Hydrology", "number": 1, "name": " "})

    assert renamed == {"class": "Hydrology", "conversation": 1, "name": "Exam"}
    assert blank["ok"] is False


def test_moving_a_conversation_names_both_classes_and_both_numbers_and_keeps_its_title(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    request_("rename-conversation", **{"class": "Hydrology", "number": 2, "name": "Gauges"})
    first = _ok(
        request_("move-conversation", **{"class": "Hydrology", "number": 2, "to": "Geology"})
    )
    second = _ok(
        request_("move-conversation", **{"class": "Hydrology", "number": 1, "to": "geology"})
    )
    same = request_("move-conversation", **{"class": "Geology", "number": 1, "to": "Geology"})

    assert first == {"class": "Geology", "from": "Hydrology", "conversation": 1, "number": 2}
    assert second == {"class": "Geology", "from": "Hydrology", "conversation": 2, "number": 1}
    assert same["ok"] is False
    moved = _ok(request_("conversations", **{"class": "Geology"}))["conversations"]
    assert [(each["number"], each["title"]) for each in moved] == [(1, "Gauges"), (2, None)]
    shown = _ok(request_("show", **{"class": "Geology", "number": 2}))
    assert [each["question"] for each in shown["exchanges"]] == [
        "What is base flow?",
        "And recharge?",
    ]


def test_a_page_is_given_whole_with_its_place_and_a_missing_one_is_refused(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    page = _ok(request_("page", **{"class": "Hydrology", "file": seeded["notes"], "number": 1}))
    past = request_("page", **{"class": "Hydrology", "file": seeded["notes"], "number": 3})
    unknown = request_("page", **{"class": "Hydrology", "file": "no-such-file", "number": 1})
    elsewhere = request_("page", **{"class": "Geology", "file": seeded["notes"], "number": 1})

    assert page == {
        "class": "Hydrology",
        "file": "notes.pdf",
        "id": seeded["notes"],
        "unit": "page",
        "page_or_slide": 1,
        "page_count": 2,
        "text": PAGES[0],
    }
    assert past["error"] == "notes.pdf has no page 3; it has 2 pages."
    assert unknown["error"] == FILE_GONE
    assert elsewhere["ok"] is False


class _Lines:
    """Requests handed to `serve` one at a time, each released by the test."""

    def __init__(self) -> None:
        self.queue: list[bytes | None] = []
        self.ready = threading.Semaphore(0)

    def put(self, line: bytes | None) -> None:
        self.queue.append(line)
        self.ready.release()

    def __iter__(self) -> Iterator[bytes]:
        index = 0
        while True:
            assert self.ready.acquire(timeout=30)
            line = self.queue[index]
            index += 1
            if line is None:
                return
            yield line


def _serve(path: Path) -> tuple[Helper, _Lines, list[Reply], threading.Thread]:
    written: list[Reply] = []
    lock = threading.Lock()

    def send(text: str) -> None:
        with lock:
            written.append(json.loads(text))

    helper = Helper(cli._place(str(path)), StandInGeneration, send)
    lines = _Lines()
    thread = threading.Thread(target=helper.serve, args=(lines,), daemon=True)
    thread.start()
    return helper, lines, written, thread


def _line(identifier: object, op: str, **fields: object) -> bytes:
    return json.dumps({"id": identifier, "op": op, **fields}).encode() + b"\n"


def test_stopping_an_import_between_files_keeps_the_finished_ones_and_lists_the_rest_unstarted(
    path: Path, monkeypatch: pytest.MonkeyPatch
):
    with Library(path) as library:
        library.create_class("Hydrology")
    helper, lines, written, thread = _serve(path)
    first_running = threading.Event()
    imported: list[str] = []

    release = threading.Event()

    def import_a_file(library: Library, target: object, file: Path, **_: object):
        imported.append(file.name)
        first_running.set()
        release.wait(30)
        return True, f"Added {file.name} (1 page).", "1 page"

    monkeypatch.setattr(cli, "_import_one", import_a_file)

    lines.put(
        _line("import-1", "import", **{"class": "Hydrology", "files": ["a.pdf", "b.pdf", "c.pdf"]})
    )
    assert first_running.wait(30)
    lines.put(_line("stop-1", "stop-import", target="import-1"))
    while not helper._stop_requested("import-1"):
        threading.Event().wait(0.01)
    release.set()
    lines.put(_line("after", "list"))
    lines.put(None)
    thread.join(60)

    replies = {each["id"]: each for each in written if each["type"] == "reply"}
    assert imported == ["a.pdf"]
    assert replies["stop-1"]["ok"] is True
    assert replies["stop-1"]["result"] == {"target": "import-1", "stopping": True}
    assert replies["import-1"]["ok"] is True
    assert replies["import-1"]["result"] == {
        "class": "Hydrology",
        "stopped": True,
        "files": [
            {"file": "a.pdf", "imported": True, "message": "Added a.pdf (1 page)."},
            {"file": "b.pdf", "imported": False, "message": NOT_STARTED},
            {"file": "c.pdf", "imported": False, "message": NOT_STARTED},
        ],
    }
    assert NOT_STARTED == "Not added: stopped before this file."
    order = [each["id"] for each in written if each["type"] == "reply"]
    assert order.index("import-1") < order.index("after")


def test_an_import_nobody_stops_reports_every_file_and_no_stopped_field(
    path: Path, monkeypatch: pytest.MonkeyPatch
):
    with Library(path) as library:
        library.create_class("Hydrology")
    helper, lines, written, thread = _serve(path)
    monkeypatch.setattr(
        cli,
        "_import_one",
        lambda library, target, file, **_: (True, f"Added {file.name}.", "1 page"),
    )

    lines.put(_line(7, "import", **{"class": "Hydrology", "files": ["a.pdf", "b.pdf"]}))
    lines.put(None)
    thread.join(60)

    [reply] = [each for each in written if each["type"] == "reply"]
    assert reply["ok"] is True
    assert reply["result"] == {
        "class": "Hydrology",
        "files": [
            {"file": "a.pdf", "imported": True, "message": "Added a.pdf."},
            {"file": "b.pdf", "imported": True, "message": "Added b.pdf."},
        ],
    }


def test_stopping_an_import_that_is_not_running_does_nothing_and_a_bad_target_is_refused(
    path: Path,
):
    helper, lines, written, thread = _serve(path)

    lines.put(_line("s1", "stop-import", target="finished-long-ago"))
    lines.put(_line("s2", "stop-import"))
    lines.put(None)
    thread.join(60)

    replies = {each["id"]: each for each in written}
    assert replies["s1"]["result"] == {"target": "finished-long-ago", "stopping": False}
    assert replies["s2"]["ok"] is False
    assert "needs 'target'" in str(replies["s2"]["error"])
    assert helper._stops == set()


def _a_file(folder: Path, name: str) -> Path:
    file = folder / name
    file.write_bytes(b"%PDF-1.7 " + name.encode())
    return file


def test_stopping_within_one_file_abandons_it_unsaved_and_lists_it_with_the_files_after_it(
    path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    with Library(path) as library:
        library.create_class("Hydrology")
    files = [_a_file(tmp_path, name) for name in ("a.pdf", "b.pdf", "c.pdf")]
    helper, lines, written, thread = _serve(path)
    midway = threading.Event()
    go = threading.Event()
    saved: list[str] = []

    def importing(library: Library, class_id: str, file: Path, *, read=None, **_: object):
        for number in (1, 2, 3):
            if file.name == "b.pdf" and number == 3:
                midway.set()
                assert go.wait(30)
            read(number, 3)
        saved.append(file.name)
        document = library.save_document(
            class_id, file.name, file.read_bytes(), 1, _units(file.name, ["Words " + file.name])
        ).document
        return cli.Imported(document, already_in_class=False)

    monkeypatch.setattr(cli, "import_file", importing)

    lines.put(
        _line("import-1", "import", **{"class": "Hydrology", "files": [str(f) for f in files]})
    )
    assert midway.wait(30)
    lines.put(_line("stop-1", "stop-import", target="import-1"))
    while not helper._stop_requested("import-1"):
        threading.Event().wait(0.01)
    go.set()
    lines.put(None)
    thread.join(60)

    [reply] = [each for each in written if each["id"] == "import-1" and each["type"] == "reply"]
    assert reply["ok"] is True
    result = reply["result"]
    assert isinstance(result, dict)
    assert result["stopped"] is True
    outcomes = [(Path(each["file"]).name, each["imported"]) for each in result["files"]]
    assert outcomes == [("a.pdf", True), ("b.pdf", False), ("c.pdf", False)]
    assert result["files"][1]["message"] == STOPPED_READING
    assert result["files"][2]["message"] == NOT_STARTED
    assert STOPPED_READING == "Not added: stopped while reading this file."
    assert saved == ["a.pdf"]
    with Library(path) as library:
        [hydrology] = library.list_classes()
        assert [each.filename for each in library.list_documents(hydrology.id)] == ["a.pdf"]


@pytest.mark.parametrize("at", ["looking for it", "reading it"])
def test_stop_works_while_a_file_is_still_on_its_way_to_this_mac(
    path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, at: str
):
    with Library(path) as library:
        library.create_class("Hydrology")
    helper, lines, written, thread = _serve(path)
    waiting, arrived = threading.Event(), threading.Event()

    chosen = _a_file(tmp_path, "a.pdf")
    slow, step = (importer, "_contents") if at == "reading it" else (Path, "exists")
    at_once = getattr(slow, step)

    def on_its_way(file: Path) -> object:
        if file == chosen:
            waiting.set()
            assert arrived.wait(60)
        return at_once(file)

    monkeypatch.setattr(slow, step, on_its_way)
    lines.put(
        _line(
            "import-1",
            "import",
            **{"class": "Hydrology", "files": [str(chosen)]},
        )
    )
    assert waiting.wait(30)
    lines.put(_line("stop-1", "stop-import", target="import-1"))
    lines.put(_line("add-1", "add-class", name="Biology"))
    lines.put(None)
    thread.join(20)
    ended = not thread.is_alive()
    arrived.set()
    thread.join(60)

    assert ended
    replies = {each["id"]: each for each in written if each["type"] == "reply"}
    assert replies["import-1"]["result"]["stopped"] is True
    [outcome] = replies["import-1"]["result"]["files"]
    assert (outcome["imported"], outcome["message"]) == (False, STOPPED_READING)
    assert replies["add-1"]["ok"] is True


def _citing_the_file(path: Path) -> tuple[str, str]:
    with Library(path) as library:
        hydrology = library.create_class("Hydrology")
        library.create_class("Geology")
        saved = library.save_document(
            hydrology.id, "notes.pdf", b"%PDF-1.7 notes", 2, _units("notes.pdf", PAGES)
        ).document
        library.save_document(
            hydrology.id, "other.pdf", b"%PDF-1.7 other", 1, _units("other.pdf", ["Other."])
        )
    with sqlite3.connect(path) as connection:
        [stable] = connection.execute(
            "SELECT stable_id FROM passages WHERE page_or_slide = 2"
        ).fetchone()
    with Library(path) as library:
        library.save_exchange(
            hydrology.id,
            Exchange(
                asked_at=ASKED,
                question="What is base flow?",
                state=GrounderState.GROUNDED,
                answer="Fed by groundwater. [S1]",
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=(SavedCitation("S1", "notes.pdf", 2, stable),),
                answered_by="a test model",
            ),
            conversation=None,
        )
    return saved.id, stable


def test_renaming_a_file_replies_with_its_new_name_and_old_chats_and_the_cited_count_follow_it(
    request_: Callable[..., Reply], path: Path
):
    notes, stable = _citing_the_file(path)

    renamed = _ok(
        request_("rename-file", **{"class": "Hydrology", "file": notes, "name": "  Week 1.PDF "})
    )

    assert renamed == {"class": "Hydrology", "file": notes, "name": "Week 1.PDF"}
    [_, hydrology] = _ok(request_("list"))["classes"]
    assert hydrology["pages_cited"] == 1
    assert sorted(each["filename"] for each in hydrology["files"]) == ["Week 1.PDF", "other.pdf"]
    [exchange] = _ok(request_("show", **{"class": "Hydrology", "number": 1}))["exchanges"]
    assert [(c["file"], c["page_or_slide"]) for c in exchange["citations"]] == [("Week 1.PDF", 2)]
    assert [s["file"] for s in exchange["sources"]] == ["Week 1.PDF"]
    source = _ok(request_("source", **{"class": "Hydrology", "passage": stable}))
    assert source["file"] == "Week 1.PDF"


def test_renaming_a_file_refuses_a_blank_a_changed_ending_a_clash_and_a_file_not_in_the_class(
    request_: Callable[..., Reply], path: Path
):
    notes, _ = _citing_the_file(path)

    def attempt(name: str, cls: str = "Hydrology") -> str:
        reply = request_("rename-file", **{"class": cls, "file": notes, "name": name})
        assert reply["ok"] is False
        return str(reply["error"])

    assert attempt("   ") == "Give the file a name with at least one visible character."
    assert attempt("notes.pptx") == (
        "Keep the file's ending, .pdf, so Fathom still knows what kind of file it is."
    )
    for only_dots in (".pdf", ".", "..pdf", ". .", ". ..PDF"):
        assert attempt(only_dots) == (
            "Give the file a name before its ending, .pdf, with more than dots and spaces."
        )
    assert (
        attempt("Other.PDF")
        == "A file called 'Other.PDF' is already in this class; choose another name."
    )
    assert (
        attempt("Other")
        == "A file called 'Other.pdf' is already in this class; choose another name."
    )
    _ok(request_("rename-file", **{"class": "Hydrology", "file": notes, "name": "\u00e9.pdf"}))
    other = next(
        each["id"]
        for cls in _ok(request_("list"))["classes"]
        for each in cls["files"]
        if each["filename"] == "other.pdf"
    )
    for alike in ("e\u0301.pdf", "\u00c9.pdf"):
        refused = request_("rename-file", **{"class": "Hydrology", "file": other, "name": alike})
        assert "is already in this class" in str(refused["error"])
    assert "slashes" in attempt("a/b.pdf")
    assert attempt("x.pdf", "Geology") == FILE_GONE
    assert request_("rename-file", **{"class": "Hydrology", "file": notes})["ok"] is False
    same = _ok(
        request_("rename-file", **{"class": "Hydrology", "file": notes, "name": "notes.pdf"})
    )
    assert same["name"] == "notes.pdf"


@pytest.mark.parametrize(
    ("typed", "saved"),
    [
        ("Lecture 1", "Lecture 1.pdf"),
        ("Lecture 1.5", "Lecture 1.5.pdf"),
        ("notes", "notes.pdf"),
        ("Lecture 1.PDF", "Lecture 1.PDF"),
    ],
)
def test_a_file_renamed_without_its_ending_keeps_it(
    request_: Callable[..., Reply], path: Path, typed: str, saved: str
):
    notes, _ = _citing_the_file(path)

    renamed = _ok(request_("rename-file", **{"class": "Hydrology", "file": notes, "name": typed}))

    assert renamed["name"] == saved
    [_, hydrology] = _ok(request_("list"))["classes"]
    assert saved in [each["filename"] for each in hydrology["files"]]


def test_a_slide_deck_renamed_without_its_ending_keeps_it_and_cannot_become_a_pdf(
    request_: Callable[..., Reply], path: Path
):
    with Library(path) as library:
        hydrology = library.create_class("Hydrology")
        units = [ParsedUnit("Rivers carry water.", "slides.pptx", 1)]
        deck = library.save_document(hydrology.id, "slides.pptx", b"deck", 1, units).document.id

    def rename(name: str) -> Reply:
        return request_("rename-file", **{"class": "Hydrology", "file": deck, "name": name})

    assert _ok(rename("Lecture 1"))["name"] == "Lecture 1.pptx"
    refused = rename("Lecture 1.pdf")
    assert (refused["ok"], refused["error"]) == (
        False,
        "Keep the file's ending, .pptx, so Fathom still knows what kind of file it is.",
    )


def test_a_moved_chat_can_still_open_its_sources_from_the_file_left_behind(
    request_: Callable[..., Reply], path: Path
):
    _, stable = _citing_the_file(path)
    elsewhere = request_("source", **{"class": "Geology", "passage": stable})
    assert elsewhere["ok"] is False

    _ok(request_("move-conversation", **{"class": "Hydrology", "number": 1, "to": "Geology"}))
    opened = _ok(request_("source", **{"class": "Geology", "passage": stable}))
    again = _ok(request_("source", **{"class": "Hydrology", "passage": stable}))

    assert opened["file"] == "notes.pdf"
    assert opened["page_or_slide"] == 2
    assert opened["page_count"] == 2
    assert opened["marked"] == "Base flow is fed by groundwater."
    assert opened["passage"] == again["passage"] == stable


def test_listing_counts_checked_pages_in_their_own_class_after_a_move_and_for_legacy_citations(
    request_: Callable[..., Reply], path: Path
):
    def counts() -> dict[str, int]:
        return {each["name"]: each["pages_cited"] for each in _ok(request_("list"))["classes"]}

    _citing_the_file(path)
    with Library(path) as library:
        geology, hydrology = library.list_classes()
        for content, pages in [(b"longer", PAGES), (b"short", PAGES[:1])]:
            library.save_document(
                geology.id, "notes.pdf", content, len(pages), _units("notes.pdf", pages)
            )
    assert counts() == {"Geology": 0, "Hydrology": 1}
    _ok(request_("move-conversation", **{"class": "Hydrology", "number": 1, "to": "Geology"}))
    assert counts() == {"Geology": 0, "Hydrology": 0}

    with Library(path) as library:
        for course in [geology, hydrology]:
            library.save_exchange(
                course.id,
                _exchange("What is base flow?", 3, (("notes.pdf", 1), ("missing.pdf", 1))),
                conversation=None,
            )
        library.save_exchange(
            geology.id,
            _exchange(
                "What about recharge?",
                4,
                (("notes.pdf", 1), ("notes.pdf", 2), ("notes.pdf", 3), ("Notes.pdf", 1)),
                GrounderState.PARTIAL,
            ),
            conversation=None,
        )
    assert counts() == {"Geology": 2, "Hydrology": 1}


def _namesakes(path: Path, first_pages: list[str]) -> tuple[str, str, str]:
    with Library(path) as library:
        hydro = library.create_class("Hydrology")
        first, second = [
            library.save_document(
                hydro.id, "notes.pdf", data, len(pages), _units("notes.pdf", pages)
            ).document.id
            for data, pages in [(b"first", first_pages), (b"second", PAGES)]
        ]
    return hydro.id, first, second


def _cite_page(path: Path, course: str, document: str, page: int, state: GrounderState) -> None:
    with Library(path) as library:
        passage = library.page_passages(course)[document][page]
        answer = replace(
            _exchange("What is base flow?", 2, state=state),
            citations=(SavedCitation("S1", "notes.pdf", page, passage),),
        )
        library.save_exchange(course, answer, conversation=None)


def _progress(request_: Callable[..., Reply]) -> tuple[int, dict[str, tuple[int, int]]]:
    [hydrology] = _ok(request_("list"))["classes"]
    files = _ok(request_("map", **{"class": "Hydrology"}))["files"]
    return hydrology["pages_cited"], {
        each["document_id"]: (
            sum(topic["pages_cited"] for topic in each["topics"]),
            sum(topic["questions"] for topic in each["topics"]),
        )
        for each in files
    }


def test_namesake_progress_counts_known_pages_by_document_before_and_after_a_rename(request_, path):
    hydro, first, second = _namesakes(path, PAGES)
    _cite_page(path, hydro, first, 2, GrounderState.GROUNDED)
    assert _progress(request_) == (1, {first: (1, 1), second: (0, 0)})

    _cite_page(path, hydro, second, 2, GrounderState.PARTIAL)
    assert _progress(request_) == (2, {first: (1, 1), second: (1, 1)})

    _cite_page(path, hydro, second, 2, GrounderState.GROUNDED)
    expected = (2, {first: (1, 1), second: (1, 2)})
    assert _progress(request_) == expected
    _ok(request_("rename-file", **{"class": "Hydrology", "file": first, "name": "Week 1.pdf"}))
    assert _progress(request_) == expected


def test_namesake_progress_counts_old_pages_once_and_only_marks_an_unambiguous_topic(
    request_, path
):
    hydro, short, long = _namesakes(path, PAGES[:1])
    with Library(path) as library:
        legacy = _exchange("Old question?", 1, (("notes.pdf", 1), ("notes.pdf", 2)))
        library.save_exchange(hydro, legacy, conversation=None)
    assert _progress(request_) == (2, {short: (0, 0), long: (1, 1)})

    _cite_page(path, hydro, short, 1, GrounderState.GROUNDED)
    assert _progress(request_) == (2, {short: (1, 1), long: (1, 1)})
    _cite_page(path, hydro, long, 1, GrounderState.GROUNDED)
    assert _progress(request_) == (3, {short: (1, 1), long: (2, 2)})


def test_a_chat_moved_back_with_a_wanted_number_takes_it_only_when_it_is_free(
    request_: Callable[..., Reply], seeded: dict[str, str]
):
    hydrology: dict[str, object] = {"class": "Hydrology", "to": "Geology"}
    geology: dict[str, object] = {"class": "Geology", "to": "Hydrology"}
    _ok(request_("move-conversation", **hydrology, number=1))

    back = _ok(request_("move-conversation", **geology, number=1, want=1))
    _ok(request_("move-conversation", **hydrology, number=1))
    taken = _ok(request_("move-conversation", **geology, number=2, want=2))
    bad = request_("move-conversation", **hydrology, number=1, want=0)

    assert back == {"class": "Hydrology", "from": "Geology", "conversation": 1, "number": 1}
    assert taken == {"class": "Hydrology", "from": "Geology", "conversation": 3, "number": 2}
    assert bad["ok"] is False
    numbers = _ok(request_("conversations", **{"class": "Hydrology"}))["conversations"]
    assert [each["number"] for each in numbers] == [2, 3]


@pytest.mark.parametrize(
    ("op", "fields"),
    [
        ("ask", {"mode": "answer", "conversation": None}),
        ("ask", {"mode": "example", "conversation": None}),
        ("guide", {"move": "hint", "turns": []}),
    ],
)
def test_half_a_character_in_a_question_is_replaced_before_anything_searches_or_answers(
    path: Path, seeded: dict[str, str], op: str, fields: dict[str, object]
):
    sent: list[str] = []

    class Recording(StandInGeneration):
        def generate(self, messages: Sequence[Message]) -> str:
            sent.extend(message["content"] for message in messages)
            return super().generate(messages)

    replies: list[str] = []
    asked = {"id": 1, "op": op, "class": "Hydrology", "question": "Base flow \ud83d?", **fields}
    Helper(cli._place(str(path)), Recording, replies.append).handle(json.dumps(asked).encode())

    reply = json.loads(replies[-1])
    assert reply["ok"] is True, reply["error"]
    assert any("Base flow \ufffd?" in text for text in sent)
    assert "\ud83d" not in "".join(sent) + str(reply)


def test_a_page_is_one_read_not_the_whole_file(
    request_: Callable[..., Reply], seeded: dict[str, str], monkeypatch: pytest.MonkeyPatch
):
    def refuse(*_: object, **__: object) -> None:
        raise AssertionError("the page op read every page")

    monkeypatch.setattr(Library, "document_pages", refuse)

    page = _ok(request_("page", **{"class": "Hydrology", "file": seeded["notes"], "number": 2}))

    assert page["text"] == PAGES[1]
    assert page["page_count"] == 2


def test_a_moved_chats_citation_keeps_the_marks_of_the_page_it_cites(
    request_: Callable[..., Reply], path: Path
):
    with Library(path) as library:
        hydrology = library.create_class("Hydrology")
        library.create_class("Geology")
        notes = library.save_document(
            hydrology.id, "notes.pdf", b"%PDF-1.7 notes", 2, _units("notes.pdf", PAGES)
        ).document
        [wanted] = library.passages_to_place(notes.id, [2])
        library.save_pictures(
            notes.id,
            [PagePicture(1, 20, 30, b"one"), PagePicture(2, 20, 30, b"two")],
            {wanted.id: [Box(0.1, 0.2, 0.5, 0.6), Box(0.1, 0.62, 0.4, 0.7)]},
            state="drawn",
        )
    with sqlite3.connect(path) as connection:
        [stable] = connection.execute(
            "SELECT stable_id FROM passages WHERE page_or_slide = 2"
        ).fetchone()
    with Library(path) as library:
        library.save_exchange(
            hydrology.id,
            Exchange(
                asked_at=ASKED,
                question="What is base flow?",
                state=GrounderState.GROUNDED,
                answer="Fed by groundwater. [S1]",
                nothing_matched=False,
                gaps=(),
                unchecked_because=(),
                citations=(SavedCitation("S1", "notes.pdf", 2, stable),),
                answered_by="a test model",
            ),
            conversation=None,
        )
    before = _ok(request_("source", **{"class": "Hydrology", "passage": stable}))

    _ok(request_("move-conversation", **{"class": "Hydrology", "number": 1, "to": "Geology"}))
    after = _ok(request_("source", **{"class": "Geology", "passage": stable}))

    assert isinstance(before["picture"], dict) and isinstance(after["picture"], dict)
    assert before["picture"]["marks"] == [[0.1, 0.2, 0.5, 0.6], [0.1, 0.62, 0.4, 0.7]]
    assert after["picture"]["marks"] == before["picture"]["marks"]


def _written_pdf(file: Path, pages: int) -> Path:
    pdf = canvas.Canvas(str(file), pagesize=(612, 792))
    for number in range(pages):
        pdf.drawString(72, 700, f"Page {number + 1} says base flow is fed by groundwater.")
        pdf.showPage()
    pdf.save()
    return file


def _stopped_after(
    path: Path, file: Path, monkeypatch: pytest.MonkeyPatch, *, when_finished: bool
) -> dict[str, object]:
    with Library(path) as library:
        library.create_class("Hydrology")
    written: list[str] = []
    helper = Helper(cli._place(str(path)), StandInGeneration, written.append)
    real = pictures.draw_step
    prepared: list[str] = []

    def drawing(library: Library, document_id: str, filename: str) -> bool:
        more = real(library, document_id, filename)
        if more != when_finished:
            helper._stops.add("import-1")
        return more

    monkeypatch.setattr(pictures, "draw_step", drawing)
    monkeypatch.setattr(
        importer, "_prepare_for_search_by_meaning", lambda *_args: prepared.append("prepared")
    )
    helper.handle(_line("import-1", "import", **{"class": "Hydrology", "files": [str(file)]}))
    replies = [json.loads(each) for each in written]
    [reply] = [each for each in replies if each["type"] == "reply"]
    assert prepared == []
    assert reply["ok"] is True
    result = reply["result"]
    assert isinstance(result, dict)
    return result


def _nothing_kept(path: Path) -> None:
    with Library(path) as library:
        [hydrology] = library.list_classes()
        assert library.list_documents(hydrology.id) == []
    with sqlite3.connect(path) as connection:
        for table in (
            "documents",
            "pages",
            "passages",
            "page_pictures",
            "passage_marks",
            "document_pictures",
            "document_added",
            "passage_vectors",
        ):
            assert connection.execute(f"SELECT count(*) FROM {table}").fetchone() == (0,), table


def test_stopping_while_the_pictures_are_drawn_drops_the_saved_file(
    path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    pages = pictures.PAGES_PER_STEP * 2 + 1
    result = _stopped_after(
        path, _written_pdf(tmp_path / "long.pdf", pages), monkeypatch, when_finished=False
    )

    assert result["stopped"] is True
    [outcome] = result["files"]
    assert outcome["imported"] is False
    assert outcome["message"] == STOPPED_READING
    _nothing_kept(path)


def test_stopping_after_the_pictures_and_before_search_is_prepared_drops_the_saved_file(
    path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    result = _stopped_after(
        path, _written_pdf(tmp_path / "short.pdf", 2), monkeypatch, when_finished=True
    )

    assert result["stopped"] is True
    [outcome] = result["files"]
    assert (outcome["imported"], outcome["message"]) == (False, STOPPED_READING)
    _nothing_kept(path)


def _stopped_while_preparing(path: Path, file: Path, monkeypatch: pytest.MonkeyPatch) -> list[int]:
    written: list[str] = []
    helper = Helper(cli._place(str(path)), StandInGeneration, written.append)
    embedded: list[int] = []

    class StopPressed:
        def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
            embedded.append(len(texts))
            helper._stops.add("import-1")
            return np.zeros((len(texts), model.DIMENSIONS), dtype=np.float32)

    monkeypatch.setattr(meaning, "load_model", StopPressed)
    helper.handle(_line("import-1", "import", **{"class": "Hydrology", "files": [str(file)]}))
    [reply] = [each for each in map(json.loads, written) if each["type"] == "reply"]
    result = _ok(reply)
    assert result["stopped"] is True
    [outcome] = result["files"]
    assert (outcome["imported"], outcome["message"]) == (False, STOPPED_READING)
    return embedded


@pytest.mark.parametrize("steps", [1, 3])
def test_stopping_while_search_is_prepared_ends_at_the_next_step_and_drops_the_saved_file(
    path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, steps: int
):
    with Library(path) as library:
        library.create_class("Hydrology")
    file = _written_pdf(tmp_path / "long.pdf", meaning.PASSAGES_PER_STEP * steps)

    embedded = _stopped_while_preparing(path, file, monkeypatch)

    assert embedded == [meaning.PASSAGES_PER_STEP]
    _nothing_kept(path)


def test_stopping_while_search_is_prepared_keeps_a_file_that_was_already_in_the_class(
    path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    def missing() -> meaning.Embeds:
        raise model.ModelMissingError("The search model is not at /nowhere.")

    file = _written_pdf(tmp_path / "long.pdf", meaning.PASSAGES_PER_STEP + 1)
    with Library(path) as library:
        hydrology = library.create_class("Hydrology").id
        importer.import_file(library, hydrology, file, load_model=missing)

    _stopped_while_preparing(path, file, monkeypatch)

    with Library(path) as library:
        assert [each.filename for each in library.list_documents(hydrology)] == ["long.pdf"]
        left = library.unprepared_passages(hydrology, model.NAME, model.DIMENSIONS)
        assert len(left) == 1, "what was prepared before the stop is kept too"


def _refusing_to_delete(monkeypatch: pytest.MonkeyPatch, times: int) -> None:
    real = Library.delete_document
    refusals = iter(range(times))

    def delete_document(library: Library, class_id: str, document_id: str) -> None:
        if next(refusals, None) is not None:
            raise LibraryError("The file was not deleted: the disk is full.")
        real(library, class_id, document_id)

    monkeypatch.setattr(Library, "delete_document", delete_document)


def _files_held(path: Path) -> list[str]:
    with Library(path) as library:
        [hydrology] = library.list_classes()
        return [each.filename for each in library.list_documents(hydrology.id)]


@pytest.mark.parametrize(
    ("pages", "when_finished"),
    [(pictures.PAGES_PER_STEP * 2 + 1, False), (2, True)],
    ids=["while pictures are drawn", "after the pictures"],
)
def test_a_file_that_stop_could_not_take_out_again_is_reported_as_added(
    path: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    pages: int,
    when_finished: bool,
):
    _refusing_to_delete(monkeypatch, times=1000)
    file = _written_pdf(tmp_path / "long.pdf", pages)
    result = _stopped_after(path, file, monkeypatch, when_finished=when_finished)

    [outcome] = result["files"]
    assert outcome["imported"] is True
    assert outcome["message"].endswith(f" long.pdf ({pages} pages).")
    assert _files_held(path) == ["long.pdf"]


def test_a_file_that_can_be_taken_out_at_the_second_try_is_not_added(
    path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    _refusing_to_delete(monkeypatch, times=1)
    file = _written_pdf(tmp_path / "long.pdf", pictures.PAGES_PER_STEP * 2 + 1)
    result = _stopped_after(path, file, monkeypatch, when_finished=False)

    [outcome] = result["files"]
    assert (outcome["imported"], outcome["message"]) == (False, STOPPED_READING)
    _nothing_kept(path)


def test_a_file_someone_else_deleted_before_stop_took_it_out_is_not_added(
    path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    real = Library.delete_document

    def deleted_already(library: Library, class_id: str, document_id: str) -> None:
        real(library, class_id, document_id)
        real(library, class_id, document_id)

    monkeypatch.setattr(Library, "delete_document", deleted_already)
    file = _written_pdf(tmp_path / "short.pdf", 2)
    result = _stopped_after(path, file, monkeypatch, when_finished=True)

    [outcome] = result["files"]
    assert (outcome["imported"], outcome["message"]) == (False, STOPPED_READING)
    _nothing_kept(path)


def test_a_file_that_stop_could_not_take_out_while_search_is_prepared_is_reported_as_added(
    path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    with Library(path) as library:
        library.create_class("Hydrology")
    _refusing_to_delete(monkeypatch, times=1000)
    written: list[str] = []
    helper = Helper(cli._place(str(path)), StandInGeneration, written.append)
    embedded: list[int] = []

    class StopPressed:
        def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
            embedded.append(len(texts))
            helper._stops.add("import-1")
            return np.zeros((len(texts), model.DIMENSIONS), dtype=np.float32)

    monkeypatch.setattr(meaning, "load_model", StopPressed)
    pages = meaning.PASSAGES_PER_STEP * 2
    files = [str(_written_pdf(tmp_path / name, pages)) for name in ("long.pdf", "next.pdf")]
    helper.handle(_line("import-1", "import", **{"class": "Hydrology", "files": files}))

    [reply] = [each for each in map(json.loads, written) if each["type"] == "reply"]
    result = _ok(reply)
    assert embedded == [meaning.PASSAGES_PER_STEP]
    assert result["stopped"] is True
    kept, not_started = result["files"]
    assert kept["imported"] is True
    assert kept["message"].endswith(f" long.pdf ({pages} pages).")
    assert (not_started["imported"], not_started["message"]) == (False, NOT_STARTED)
    assert _files_held(path) == ["long.pdf"]


def test_the_map_counts_the_pages_a_renamed_file_was_cited_for(
    request_: Callable[..., Reply], path: Path
):
    notes, _ = _citing_the_file(path)

    def cited() -> dict[str, int]:
        files = _ok(request_("map", **{"class": "Hydrology"}))["files"]
        return {
            each["filename"]: sum(topic["pages_cited"] for topic in each["topics"])
            for each in files
        }

    assert cited() == {"notes.pdf": 1, "other.pdf": 0}

    _ok(request_("rename-file", **{"class": "Hydrology", "file": notes, "name": "Week 1.pdf"}))

    assert cited() == {"Week 1.pdf": 1, "other.pdf": 0}


def test_a_file_being_made_ready_says_how_far_it_is(
    path: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    class Embeds:
        def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
            return np.ones((len(texts), model.DIMENSIONS), dtype=np.float32)

    monkeypatch.setattr(meaning, "load_model", Embeds)
    with Library(path) as library:
        library.create_class("Hydrology")
    written: list[str] = []
    helper = Helper(cli._place(str(path)), StandInGeneration, written.append)
    file = _written_pdf(tmp_path / "long.pdf", pictures.PAGES_PER_STEP * 4)
    helper.handle(_line("import-1", "import", **{"class": "Hydrology", "files": [str(file)]}))

    steps = [each for each in map(json.loads, written) if each["type"] == "progress"]
    kinds = [each["step"] for each in steps]
    ready = [each["percent"] for each in steps if each["step"] == "ready"]
    assert kinds == sorted(kinds, key=["started", "read", "ready", "finished"].index)
    assert ready == sorted(set(ready))
    assert (ready[-1], 50 in ready) == (100, True)
    assert len([each for each in ready if each < 50]) >= 3
    assert len([each for each in ready if each > 50]) >= 3
