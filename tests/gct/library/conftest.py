"""Fixtures for the library tests.

The schema tests put documents in with plain SQL through `raw_connection`, which switches foreign
keys on the way every writer to the file must, rather than through `Library.save_document`. The
rules under test live in the file's schema, so they hold for any writer, not only for the
`Library` methods.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import sys
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path

import pytest

from gct.ingest import pictures as drawing
from gct.ingest.apart import Attempt, Drawer, Reader
from gct.ingest.parse import FileSnapshot, parse_file
from gct.library import Library, importer, pictures, usual


@pytest.fixture(autouse=True)
def lsof_may_take_as_long_as_a_busy_machine_needs(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(usual, "LONGEST_LOOK", 60.0)


@pytest.fixture
def library_path(tmp_path: Path) -> Path:
    return tmp_path / "course.sqlite3"


@pytest.fixture
def library(library_path: Path) -> Iterator[Library]:
    with Library(library_path) as opened:
        yield opened


@pytest.fixture
def raw_connection(library: Library, library_path: Path) -> Iterator[sqlite3.Connection]:
    connection = sqlite3.connect(library_path, isolation_level=None)
    connection.execute("PRAGMA foreign_keys = ON")
    yield connection
    connection.close()


class DrawsHere:
    """Draws in this process, not in the separate one, so a test can replace how a page is drawn."""

    def draw(self, document_id, original, suffix, pages, passages=(), stop=None, words=None):
        return Attempt(drawing.draw_pages(original(), suffix, pages, passages), list(pages))


class ReadsHere:
    """Reads in this process, not in the separate one, so a test can replace how a file is read."""

    def __init__(self, parse=parse_file, count=drawing.count_with_pictures):
        self._parse, self._count = parse, count

    def read(self, snapshot: FileSnapshot, read, stop=None):
        return self._parse(snapshot, read=read)

    def count_with_pictures(self, snapshot: FileSnapshot, pages, stop=None, *, covering=False):
        return self._count(snapshot.data, Path(snapshot.name).suffix, pages, covering)


@pytest.fixture
def reads_here(monkeypatch: pytest.MonkeyPatch) -> Callable[..., None]:
    def replace(**parts: object) -> None:
        monkeypatch.setattr(importer, "_reader", ReadsHere(**parts))

    return replace


@pytest.fixture
def draws_here(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(pictures, "_drawer", DrawsHere())


_WATCHED = """
import json, os, runpy, sys
who, log = sys.argv[1], os.open(sys.argv[2], os.O_WRONLY | os.O_APPEND)
writes = os.O_WRONLY | os.O_RDWR | os.O_CREAT
makes = {"os.mkdir": 0, "os.rename": 1, "os.link": 1, "os.symlink": 1, "sqlite3.connect": 0}
starts = ("subprocess.", "os.system", "os.posix_spawn", "os.fork", "os.exec")
def watch(event, given):
    if event == "open" and given[2] & writes or event in makes:
        kind, what = "file", given[makes.get(event, 0)]
        if isinstance(what, int):
            return
        what = os.path.abspath(os.fsdecode(what))
    elif event.startswith("socket."):
        kind, what = "network", event
    elif event.startswith(starts):
        kind, what = "program", event
    else:
        return
    os.write(log, json.dumps([who, kind, what]).encode() + b"\\n")
sys.addaudithook(watch)
runpy.run_module("gct.ingest.apart", run_name="__main__")
"""


@dataclass(frozen=True)
class Seen:
    """The files, network use and programs that Python's audit events report in the processes that
    read and draw files. Native code, such as PDFium, and `multiprocessing` are not seen."""

    files: list[Path]
    network: list[str]
    programs: list[str]


@pytest.fixture
def seen_apart(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Callable[[], Seen]]:
    log = tmp_path / "seen-apart.jsonl"
    log.touch()

    def watched(who: str) -> tuple[str, ...]:
        return (sys.executable, "-I", "-B", "-c", _WATCHED, who, str(log))

    reader, drawer = Reader(watched("reader")), Drawer(watched("drawer"))
    monkeypatch.setattr(importer, "_reader", reader)
    monkeypatch.setattr(pictures, "_drawer", drawer)

    def seen() -> Seen:
        lines = [json.loads(line) for line in log.read_text().splitlines()]
        assert {who for who, _, _ in lines} == {"reader", "drawer"}, "a process was not watched"
        files, network, programs = (
            [what for _, kind, what in lines if kind == wanted]
            for wanted in ("file", "network", "program")
        )
        return Seen([Path(name) for name in files], network, programs)

    yield seen
    reader.stop()
    drawer.stop()


@pytest.fixture
def add_document(raw_connection: sqlite3.Connection):
    def add(class_id: str, pages: list[str], *, filename: str = "lecture-01.pdf") -> str:
        return _add_document(raw_connection, class_id, pages, filename=filename)

    return add


def _add_document(
    connection: sqlite3.Connection,
    class_id: str,
    pages: list[str],
    *,
    filename: str = "lecture-01.pdf",
) -> str:
    """Insert one complete document (every page, one passage per page with text) in a transaction.

    This is the shape `Library.save_document` writes: the document row, a row for each of its
    pages including pages without text, and passages only on pages that have text. The passage
    `stable_id` here is a stand-in for the derived id `save_document` gives.
    """
    document_id = str(uuid.uuid4())
    original = ("%PDF-1.7 " + filename + " ".join(pages)).encode()
    sha256 = hashlib.sha256(original).hexdigest()
    connection.execute("BEGIN IMMEDIATE")
    connection.execute(
        "INSERT INTO documents (id, class_id, filename, sha256, page_count, original) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (document_id, class_id, filename, sha256, len(pages), original),
    )
    for number, text in enumerate(pages, start=1):
        connection.execute(
            "INSERT INTO pages (document_id, page_count, page_or_slide, text) VALUES (?, ?, ?, ?)",
            (document_id, len(pages), number, text),
        )
        if text.strip():
            connection.execute(
                "INSERT INTO passages "
                "(stable_id, document_id, page_or_slide, ordinal, text, search_text) "
                "VALUES (?, ?, ?, 0, ?, ?)",
                (f"{class_id}:{sha256}:{number}:0", document_id, number, text, text),
            )
    connection.execute("COMMIT")
    return document_id


@pytest.fixture
def damage() -> Callable[[Path, str], None]:
    """Overwrite the first page of one table in a library file, as a failing disk would."""

    def overwrite(path: Path, table: str) -> None:
        connection = sqlite3.connect(path)
        size = connection.execute("PRAGMA page_size").fetchone()[0]
        page = connection.execute(
            "SELECT rootpage FROM sqlite_schema WHERE type = 'table' AND name = ?", (table,)
        ).fetchone()[0]
        connection.close()
        with path.open("r+b") as file:
            file.seek((page - 1) * size)
            file.write(b"\xff" * size)

    return overwrite


@pytest.fixture
def count(raw_connection: sqlite3.Connection):
    def rows(table: str) -> int:
        return raw_connection.execute(f"SELECT count(*) FROM {table}").fetchone()[0]

    return rows
