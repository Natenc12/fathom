from __future__ import annotations

import errno
import glob
import hashlib
import itertools
import json
import os
import re
import shutil
import sqlite3
import stat
import uuid
from collections import Counter
from collections.abc import Callable, Collection, Iterator, Mapping, Sequence
from contextlib import ExitStack, closing, contextmanager, suppress
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from enum import StrEnum
from functools import cache
from pathlib import Path
from typing import BinaryIO

from gct.contracts import SLIDE_TEXT, SPEAKER_NOTES, Part
from gct.grounder.answer import GrounderState
from gct.ingest.chunk import chunk_units, cut_slide
from gct.ingest.drawn import Box, PagePicture, WantedPassage
from gct.ingest.parse import ParsedUnit, is_slide_deck
from gct.library import adding, schema
from gct.library.course_map import natural_key
from gct.library.schema import APPLICATION_ID
from gct.sandbox import library_refusal
from gct.text_forms import as_read, comparable, storable


class LibraryError(Exception):
    pass


class LibraryUnavailableError(LibraryError):
    pass


class NotALibraryError(LibraryError):
    pass


class NewerLibraryError(LibraryError):
    pass


class OutdatedLibraryError(LibraryError):
    pass


class UpgradeError(LibraryError):
    pass


class OutsideSandboxError(LibraryError):
    pass


class UnknownClassError(LibraryError):
    pass


class ClassNameError(LibraryError):
    pass


class UnknownDocumentError(LibraryError):
    pass


class UnknownPassageError(LibraryError):
    pass


class DocumentNameError(LibraryError):
    pass


class DocumentContentError(LibraryError):
    pass


class UnknownConversationError(LibraryError):
    pass


class ConversationTitleError(LibraryError):
    pass


STILL_SHOWN = "If you still see it, quit Fathom and open it again."
CLASS_GONE = f"That class is no longer in your library. {STILL_SHOWN}"
FILE_GONE = f"That file is no longer in this class. {STILL_SHOWN}"
TITLE_LIMIT = 120
PACK_FROM_BYTES = 50_000_000
PACK_FROM_SHARE = 0.1
_CHECKED_ANSWERS = {
    "grounded": GrounderState.GROUNDED.value,
    "partial": GrounderState.PARTIAL.value,
}
_CHECKED_CITATIONS = (
    "FROM citations JOIN messages ON messages.id = citations.message_id "
    "JOIN conversations ON conversations.id = messages.conversation_id "
    "LEFT JOIN passages ON passages.stable_id = citations.passage_id "
    f"LEFT JOIN documents AS cited ON cited.id = {schema.CITED_DOCUMENT} "
    "WHERE (cited.id IS NULL OR cited.class_id = conversations.class_id) "
    "AND messages.state IN (:grounded, :partial)"
)
_CLASS_CITATIONS = f"{_CHECKED_CITATIONS} AND conversations.class_id = :class"
_CITED_IN_THE_CLASS = (
    "EXISTS (SELECT 1 FROM citations JOIN messages ON messages.id = citations.message_id "
    "JOIN conversations ON conversations.id = messages.conversation_id "
    "WHERE citations.passage_id = :passage AND conversations.class_id = :class)"
)
PASSAGE_GONE = "That passage is not in this class; it may have been deleted."


@dataclass(frozen=True)
class Upgrade:
    from_version: int
    to_version: int
    copy: Path

    @property
    def message(self) -> str:
        return (
            "Your library was upgraded to work with this version of Fathom. A copy from "
            f"before the upgrade is at {self.copy}; you can delete it."
        )


@dataclass(frozen=True)
class LibraryClass:
    id: str
    name: str
    pair: int


@dataclass(frozen=True)
class Document:
    id: str
    class_id: str
    filename: str
    sha256: str
    page_count: int


@dataclass(frozen=True)
class DocumentCover:
    id: str
    filename: str
    page_count: int
    first_page: str
    added_at: datetime | None


@dataclass(frozen=True)
class SavedDocument:
    document: Document
    already_in_class: bool
    name_taken_by: str | None = None


@dataclass(frozen=True)
class Page:
    page_or_slide: int
    text: str


@dataclass(frozen=True)
class DocumentPage:
    document: Document
    page: Page | None


def passage_part(filename: str, *, notes: bool, earlier: bool) -> Part | None:
    if earlier or not is_slide_deck(filename):
        return None
    return SPEAKER_NOTES if notes else SLIDE_TEXT


@dataclass(frozen=True)
class Passage:
    id: str
    document_id: str
    filename: str
    page_or_slide: int
    text: str
    ordinal: int
    notes: bool = False
    earlier: bool = False

    @property
    def part(self) -> Part | None:
        return passage_part(self.filename, notes=self.notes, earlier=self.earlier)


@dataclass(frozen=True)
class SavedCitation:
    label: str
    file: str
    page_or_slide: int
    passage_id: str
    part: Part | None = None


@dataclass(frozen=True)
class SavedFile:
    document_id: str
    filename: str


class MadeUp(StrEnum):
    MADE_UP = "MADE_UP"


type SavedState = GrounderState | MadeUp


def _saved_state(text: str) -> SavedState:
    return MadeUp.MADE_UP if text == MadeUp.MADE_UP else GrounderState(text)


@dataclass(frozen=True)
class Exchange:
    asked_at: datetime
    question: str
    state: SavedState
    answer: str | None
    nothing_matched: bool
    gaps: tuple[str, ...]
    unchecked_because: tuple[str, ...]
    citations: tuple[SavedCitation, ...]
    answered_by: str
    understood_as: str | None = None
    example: str | None = None
    picked: tuple[SavedFile, ...] = ()

    def example_parts(self) -> list[tuple[str, list[str]]]:
        if self.example is None:
            return []
        saved = json.loads(self.example)
        parts = [saved["problem"], *saved["steps"], saved["answer"]]
        return [(part["text"], part["labels"]) for part in parts]


@dataclass(frozen=True)
class ConversationSummary:
    number: int
    started_at: datetime
    first_question: str
    questions: int
    last_asked_at: datetime
    title: str | None = None


@dataclass(frozen=True)
class AskedQuestion:
    class_name: str
    conversation: int
    reply: int
    question: str


@dataclass(frozen=True)
class ReviewQuestion:
    id: int
    class_id: str
    passage_id: str
    file: str
    page_or_slide: int
    question: str
    reference: str
    written_by: str
    source: str
    due_on: date
    streak: int
    part: Part | None = None
    document_id: str | None = None


@dataclass(frozen=True)
class ReviewAttempt:
    id: int
    outcome: str
    given: str


@dataclass(frozen=True)
class ReviewScope:
    filename: str
    first_page: int
    last_page: int
    document_id: str | None = None


@dataclass(frozen=True)
class ReviewsComing:
    due: int
    week: tuple[tuple[date, int], ...]
    next_on: date | None
    next_count: int


@dataclass(frozen=True)
class ReviewTopic:
    document_id: str
    file: str
    pages: int
    questions: int
    strength: int
    coming: ReviewsComing


@dataclass(frozen=True)
class ReviewOverview:
    class_id: str
    class_name: str
    coming: ReviewsComing
    topics: tuple[ReviewTopic, ...]

    @property
    def due(self) -> int:
        return self.coming.due

    @property
    def week(self) -> tuple[tuple[date, int], ...]:
        return self.coming.week

    @property
    def next_on(self) -> date | None:
        return self.coming.next_on

    @property
    def next_count(self) -> int:
        return self.coming.next_count


class UnknownReviewQuestionError(LibraryError):
    pass


_OWNED_TABLES = (
    "classes",
    "documents",
    "pages",
    "passages",
    "passage_vectors",
    "conversations",
    "messages",
    "citations",
    "understood_as",
    "worked_examples",
    "page_pictures",
    "passage_marks",
    "document_pictures",
    "review_questions",
    "review_attempts",
    "document_added",
    "conversation_titles",
    "message_files",
    "notes_passages",
    "earlier_passages",
    "earlier_pictures",
    "passages_to_read",
)

Shape = tuple[object, ...]


def _normalised(sql: str | None) -> str | None:
    if sql is None:
        return None
    return re.sub(r"\s*([(),=<>;'])\s*", r"\1", " ".join(sql.split()))


def _shape(connection: sqlite3.Connection) -> Shape:
    names = tuple(
        sorted(
            (kind, name, table, _normalised(sql))
            for kind, name, table, sql in connection.execute(
                "SELECT type, name, tbl_name, sql FROM sqlite_schema "
                "WHERE type <> 'index' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'"
            )
        )
    )
    tables = []
    for table in _OWNED_TABLES:
        unique_keys = sorted(
            (
                unique,
                origin,
                partial,
                tuple(row[2] for row in connection.execute(f"PRAGMA index_info('{index}')")),
            )
            for _, index, unique, origin, partial in connection.execute(
                f"PRAGMA index_list('{table}')"
            )
        )
        tables.append(
            (
                table,
                tuple(connection.execute(f"PRAGMA table_xinfo('{table}')")),
                tuple(connection.execute(f"PRAGMA foreign_key_list('{table}')")),
                tuple(unique_keys),
            )
        )
    return names, tuple(tables)


@cache
def _expected_shape(statements: tuple[str, ...]) -> Shape:
    connection = sqlite3.connect(":memory:")
    try:
        for statement in statements:
            connection.execute(statement)
        return _shape(connection)
    finally:
        connection.close()


def _is_damaged(exc: sqlite3.Error) -> bool:
    return getattr(exc, "sqlite_errorcode", 0) & 0xFF == sqlite3.SQLITE_CORRUPT


def barred(path: Path) -> Path | None:
    try:
        found = path.stat()
    except PermissionError:
        return path.parent
    except OSError:
        return None
    return path if stat.S_ISREG(found.st_mode) else None


def no_permission(path: Path) -> str:
    return (
        f"Fathom does not have permission to open {path}. Allow it in Finder (File > Get Info, "
        "Sharing & Permissions) or in System Settings (Privacy & Security, Files & Folders), "
        "then quit Fathom and open it again."
    )


def folder_missing(path: Path) -> bool:
    return not path.resolve().parent.exists()


def _could_not_open(path: Path) -> str:
    refused = barred(path)
    if refused is not None:
        return no_permission(refused)
    if folder_missing(path):
        return (
            f"Could not open {path}, because its folder is missing. If it is on another disk, "
            "connect the disk, then try again."
        )
    return (
        f"Could not open {path}; check that it is a library file and that you can save files in "
        "its folder."
    )


def _cause(exc: sqlite3.Error) -> str:
    if _is_damaged(exc):
        return "the library file is damaged; restore it from a backup"
    if getattr(exc, "sqlite_errorcode", 0) == sqlite3.SQLITE_READONLY_DBMOVED:
        return (
            "the library file was moved or replaced while Fathom had it open; put it back, or quit "
            "Fathom and open it again"
        )
    text = str(exc).lower()
    if "locked" in text or "busy" in text:
        return "another window is using the library; close it and try again"
    if "readonly" in text or "read-only" in text:
        return "the library file is read-only; make it writable and try again"
    if "disk is full" in text:
        return "the disk is full; free some space and try again"
    return (
        "something went wrong; try again, and if it keeps happening, quit Fathom and open it again"
    )


def _os_cause(exc: OSError) -> str:
    if exc.errno in (errno.ENOSPC, errno.EDQUOT):
        return "the disk is full; free some space and try again"
    if exc.errno in (errno.EACCES, errno.EPERM, errno.EROFS):
        return "the library's folder cannot be written to; make it writable and try again"
    return f"{exc.strerror or exc}; try again"


_PASSING_CODES = (
    sqlite3.SQLITE_BUSY,
    sqlite3.SQLITE_LOCKED,
    sqlite3.SQLITE_READONLY,
    sqlite3.SQLITE_FULL,
)

_NOT_NOW_CODES = (sqlite3.SQLITE_INTERRUPT, sqlite3.SQLITE_BUSY)


def _library_error(failure: str, exc: sqlite3.Error) -> LibraryError:
    passing = getattr(exc, "sqlite_errorcode", 0) & 0xFF in _PASSING_CODES
    kind = LibraryUnavailableError if passing else LibraryError
    return kind(f"{failure}: {_cause(exc)}.")


def _copy_names(library: Path, version: int) -> Iterator[Path]:
    stem = f"{library.stem}.before-upgrade-to-v{version}"
    yield library.with_name(f"{stem}{library.suffix}")
    for number in itertools.count(2):
        yield library.with_name(f"{stem}-{number}{library.suffix}")


def _only_for_me(path: str, flags: int) -> int:
    file = os.open(path, flags, 0o600)
    with suppress(OSError):
        os.fchmod(file, 0o600)
    return file


def _made_private(path: Path) -> None:
    if str(path) != ":memory:":
        with suppress(OSError):
            os.close(os.open(os.path.realpath(path), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))


def keep_private(library: Path, *, only_copies: bool = False) -> None:
    ends = () if only_copies else ("", "-journal", "-wal")
    beside = [Path(f"{library}{end}") for end in ends]
    copies = f"{glob.escape(library.stem)}.before-upgrade-to-v*{glob.escape(library.suffix)}*"
    for path in (*beside, *library.parent.glob(copies)):
        with suppress(OSError):
            mode = (path.stat() if path in beside else path.lstat()).st_mode
            if stat.S_ISREG(mode) and mode & 0o077:
                path.chmod(mode & 0o700)


def _same_bytes(copy: Path, source: BinaryIO) -> bool:
    if not stat.S_ISREG(copy.lstat().st_mode):
        return False
    source.seek(0)
    with copy.open("rb") as kept:
        ours, theirs = os.fstat(kept.fileno()), os.fstat(source.fileno())
        if os.path.samestat(ours, theirs) or ours.st_size != theirs.st_size:
            return False
        while part := kept.read(1024 * 1024):
            if part != source.read(len(part)):
                return False
    return True


def _save_copy(
    library: Path, version: int, closed_after_the_transaction: ExitStack
) -> tuple[Path, bool]:
    source = closed_after_the_transaction.enter_context(library.open("rb"))
    for copy in _copy_names(library, version):
        if not os.path.lexists(copy):
            break
        with suppress(OSError):
            if _same_bytes(copy, source):
                copy.chmod(0o600)
                os.utime(copy)
                return copy, False
    source.seek(0)
    partial = copy.with_name(f"{copy.name}.partial")
    try:
        with open(partial, "wb", opener=_only_for_me) as target:
            shutil.copyfileobj(source, target)
            target.flush()
            os.fsync(target.fileno())
        os.replace(partial, copy)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    return copy, True


_NAMES_THE_WINDOW_CANNOT_SHOW = frozenset(
    "constructor hasOwnProperty isPrototypeOf propertyIsEnumerable toLocaleString toString valueOf "
    "__defineGetter__ __defineSetter__ __lookupGetter__ __lookupSetter__ __proto__".split()
)


def _checked_name(name: object) -> str:
    if not isinstance(name, str) or not name.strip():
        raise ClassNameError("Give the class a name with at least one visible character.")
    if name.strip() in _NAMES_THE_WINDOW_CANNOT_SHOW:
        raise ClassNameError(
            f"Fathom cannot use {name.strip()!r} as a class name; add another word to it."
        )
    try:
        name.encode("utf-8")
    except UnicodeEncodeError:
        raise ClassNameError(
            "Retype the class name; it contains characters that cannot be saved."
        ) from None
    if "\x00" in name:
        raise ClassNameError("Retype the class name; it contains characters that cannot be saved.")
    return name.strip()


def _page_texts(page_count: int, units: Sequence[ParsedUnit]) -> list[str]:
    if type(page_count) is not int or page_count < 1:
        raise DocumentContentError("A document needs at least one page.")
    texts = [""] * page_count
    seen: set[int] = set()
    for unit in units:
        page = unit.page_or_slide
        if type(page) is not int or not 1 <= page <= page_count or page in seen:
            raise DocumentContentError(
                f"Page {page!r} does not fit a document of {page_count} pages, or appears twice."
            )
        try:
            unit.text.encode("utf-8")
        except UnicodeEncodeError:
            raise DocumentContentError(
                f"Page {page} contains characters that cannot be saved."
            ) from None
        seen.add(page)
        texts[page - 1] = unit.text
    return texts


def _on_one_line(text: str) -> str:
    return " ".join(text.split())


def _search_text(text: str) -> str:
    return comparable(_on_one_line(text))


def _stable_id(class_id: str, sha256: str, page: int, ordinal: int, text: str) -> str:
    identity = json.dumps([class_id, sha256, page, ordinal, _on_one_line(text)], ensure_ascii=True)
    return hashlib.sha256(identity.encode("ascii")).hexdigest()


@dataclass(frozen=True)
class _Cut:
    stable_id: str
    text: str
    notes: bool


def _slide_cut(class_id: str, sha256: str, page: int, text: str) -> list[_Cut]:
    return [
        _Cut(
            _stable_id(class_id, sha256, page, each.position, each.text),
            each.text,
            each.notes,
        )
        for each in cut_slide(text)
    ]


def _insert_passages(
    connection: sqlite3.Connection, document_id: str, page: int, cut: Sequence[_Cut], first: int
) -> None:
    for ordinal, each in enumerate(cut, start=first):
        connection.execute(
            "INSERT INTO passages "
            "(stable_id, document_id, page_or_slide, ordinal, text, search_text) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (each.stable_id, document_id, page, ordinal, each.text, _search_text(each.text)),
        )
        if each.notes:
            _mark_notes(connection, each.stable_id)


def _mark_notes(connection: sqlite3.Connection, stable_id: str) -> None:
    connection.execute(
        "INSERT OR IGNORE INTO notes_passages (passage_id) "
        "SELECT id FROM passages WHERE stable_id = ?",
        (stable_id,),
    )


def _recut_slide_decks(connection: sqlite3.Connection) -> None:
    decks = [
        row
        for row in connection.execute("SELECT id, class_id, sha256, filename FROM documents")
        if is_slide_deck(row[3])
    ]
    for document_id, class_id, sha256, _ in decks:
        pages = connection.execute(
            "SELECT page_or_slide, text FROM pages WHERE document_id = ? ORDER BY page_or_slide",
            (document_id,),
        ).fetchall()
        for page, text in pages:
            cut = _slide_cut(class_id, sha256, page, text)
            held = dict(
                connection.execute(
                    "SELECT stable_id, id FROM passages "
                    "WHERE document_id = ? AND page_or_slide = ?",
                    (document_id, page),
                ).fetchall()
            )
            wanted = {each.stable_id for each in cut}
            connection.executemany(
                "INSERT INTO earlier_passages (passage_id) VALUES (?)",
                [(row,) for stable_id, row in held.items() if stable_id not in wanted],
            )
            for each in cut:
                if each.stable_id in held and each.notes:
                    _mark_notes(connection, each.stable_id)
            new = [each for each in cut if each.stable_id not in held]
            first = connection.execute(
                "SELECT coalesce(max(ordinal), -1) + 1 FROM passages "
                "WHERE document_id = ? AND page_or_slide = ?",
                (document_id, page),
            ).fetchone()[0]
            _insert_passages(connection, document_id, page, new, first)


def _redraw_slide_decks(connection: sqlite3.Connection) -> None:
    decks = [
        (document_id,)
        for document_id, filename in connection.execute("SELECT id, filename FROM documents")
        if is_slide_deck(filename)
    ]
    connection.executemany(
        "INSERT OR IGNORE INTO earlier_pictures (document_id, page_or_slide) "
        "SELECT document_id, page_or_slide FROM page_pictures WHERE document_id = ?",
        decks,
    )
    connection.executemany("DELETE FROM document_pictures WHERE document_id = ?", decks)


def _keep_line_breaks(connection: sqlite3.Connection) -> None:
    documents = connection.execute(
        "SELECT id, class_id, sha256, filename FROM documents"
    ).fetchall()
    for document_id, class_id, sha256, filename in documents:
        pages = connection.execute(
            "SELECT page_or_slide, text FROM pages WHERE document_id = ?", (document_id,)
        ).fetchall()
        for page, text in pages:
            windows = chunk_units([ParsedUnit(text, filename, page)])
            cut = [(ordinal, window.text) for ordinal, window in enumerate(windows)]
            if is_slide_deck(filename):
                cut += [(each.position, each.text) for each in cut_slide(text)]
            connection.executemany(
                "UPDATE passages SET text = ? WHERE stable_id = ?",
                [(kept, _stable_id(class_id, sha256, page, at, kept)) for at, kept in cut],
            )


_PYTHON_STEPS: Mapping[int, Callable[[sqlite3.Connection], None]] = {
    10: _recut_slide_decks,
    12: _redraw_slide_decks,
    13: _keep_line_breaks,
}


def _ending(filename: str) -> str:
    for ending in (".pdf", ".pptx"):
        if filename.lower().endswith(ending):
            return filename[-len(ending) :]
    return ""


def _passage(row: tuple[str, str, str, int, str, int, int, int]) -> Passage:
    stable_id, document_id, filename, page, text, ordinal, notes, earlier = row
    return Passage(
        stable_id, document_id, filename, page, text, ordinal, bool(notes), bool(earlier)
    )


_FILE_ORDER = "documents.filename COLLATE NUMBERED, documents.filename, documents.sha256"


def _natural_order(one: str, other: str) -> int:
    first, second = natural_key(one), natural_key(other)
    return (first > second) - (first < second)


_LEFT_OUT = " AND documents.id NOT IN (SELECT value FROM json_each(?))"
_ASKABLE = (
    "FROM passages JOIN documents ON documents.id = passages.document_id "
    "WHERE documents.class_id = ? AND length(passages.search_text) >= 80 "
    f"AND {schema.CURRENT} AND NOT EXISTS ("
    "SELECT 1 FROM review_questions "
    "JOIN passages AS asked ON asked.id = review_questions.passage_id "
    "JOIN earlier_passages ON earlier_passages.passage_id = asked.id "
    "WHERE review_questions.class_id = documents.class_id "
    "AND asked.document_id = passages.document_id "
    "AND asked.page_or_slide = passages.page_or_slide)"
)
_LEFT_NUMBERS: dict[str, int] = {}

_NOT_ASKED = "id NOT IN (SELECT passage_id FROM review_questions WHERE class_id = ?)"


def _in_scope(scope: ReviewScope | None) -> tuple[str, tuple[object, ...]]:
    if scope is None:
        return "", ()
    column, value = (
        ("filename", scope.filename) if scope.document_id is None else ("id", scope.document_id)
    )
    return (
        f" AND documents.{column} = ? AND passages.page_or_slide BETWEEN ? AND ?",
        (value, scope.first_page, scope.last_page),
    )


def _askable_in(scope: ReviewScope | None) -> tuple[str, tuple[object, ...]]:
    where, values = _in_scope(scope)
    return where + _LEFT_OUT, (*values, json.dumps(list(adding.unfinished())))


def _week(due_days: Sequence[date], today: date) -> Iterator[tuple[date, int]]:
    yield today, sum(1 for day in due_days if day <= today)
    for offset in range(1, 7):
        day = today + timedelta(days=offset)
        yield day, sum(1 for each in due_days if each == day)


def _coming(due_days: Sequence[date], today: date) -> ReviewsComing:
    week = tuple(_week(due_days, today))
    next_on = min((day for day in due_days if day > today), default=None)
    next_count = 0 if next_on is None else due_days.count(next_on)
    return ReviewsComing(week[0][1], week, next_on, next_count)


@contextmanager
def _transaction(
    connection: sqlite3.Connection, failure: str, *, keep_others_out: bool = False
) -> Iterator[None]:
    try:
        try:
            connection.execute("BEGIN EXCLUSIVE" if keep_others_out else "BEGIN IMMEDIATE")
            yield
            connection.execute("COMMIT")
        finally:
            if connection.in_transaction:
                connection.execute("ROLLBACK")
    except sqlite3.Error as exc:
        raise _library_error(failure, exc) from exc


class Library:
    def __init__(self, path: str | Path, *, timeout: float = 5.0, create: bool = True) -> None:
        self.path = Path(path)
        self.timeout = timeout
        self.upgraded: Upgrade | None = None
        refusal = library_refusal(self.path)
        if refusal is not None:
            raise OutsideSandboxError(refusal)
        if create:
            _made_private(self.path)
        try:
            self._connection = sqlite3.connect(
                self.path if create else f"{self.path.absolute().as_uri()}?mode=rw",
                uri=not create,
                timeout=timeout,
                isolation_level=None,
            )
        except sqlite3.Error as exc:
            raise LibraryError(_could_not_open(self.path)) from exc
        try:
            self._enforce_foreign_keys()
            self._connection.create_collation("NUMBERED", _natural_order)
            self._connection.execute("PRAGMA secure_delete = ON")
            self._prepare()
        except BaseException:
            self._connection.close()
            raise

    def _enforce_foreign_keys(self) -> None:
        self._connection.execute("PRAGMA foreign_keys = ON")
        if self._connection.execute("PRAGMA foreign_keys").fetchone() != (1,):
            raise LibraryError("This Python's SQLite cannot enforce foreign keys.")

    def __enter__(self) -> Library:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def close(self) -> None:
        self._connection.close()

    def _stamp(self) -> tuple[int, int, bool]:
        application_id = self._connection.execute("PRAGMA application_id").fetchone()[0]
        version = self._connection.execute("PRAGMA user_version").fetchone()[0]
        empty = self._connection.execute("SELECT count(*) FROM sqlite_schema").fetchone() == (0,)
        return application_id, version, empty

    def _prepare(self) -> None:
        try:
            stamp = self._stamp()
        except sqlite3.DatabaseError as exc:
            if exc.sqlite_errorcode == sqlite3.SQLITE_NOTADB:
                raise NotALibraryError(
                    f"{self.path} is not a class library; choose another."
                ) from exc
            raise LibraryError(f"Could not open {self.path}: {_cause(exc)}.") from exc
        if stamp == (0, 0, True):
            with self._transaction(f"Could not create a library at {self.path}"):
                stamp = self._stamp()
                if stamp == (0, 0, True):
                    for statement in schema.STATEMENTS:
                        self._connection.execute(statement)
                    self._connection.execute(f"PRAGMA application_id = {APPLICATION_ID}")
                    self._connection.execute(f"PRAGMA user_version = {schema.VERSION}")
                    stamp = (APPLICATION_ID, schema.VERSION, False)
        application_id, version, _ = stamp
        if application_id != APPLICATION_ID:
            raise NotALibraryError(f"{self.path} is not a class library; choose another.")
        if version > schema.VERSION:
            raise NewerLibraryError(
                f"{self.path} was made by a newer version of Fathom; update Fathom to open it."
            )
        keep_private(self.path)
        if version < schema.VERSION and all(
            step in schema.UPGRADES for step in range(version, schema.VERSION)
        ):
            self._upgrade(version)
            return
        with self._reading(f"Could not open {self.path}"):
            expected = version == schema.VERSION and self._has_expected_shape()
        if not expected:
            raise OutdatedLibraryError(
                f"{self.path} was made by an early version of Fathom and cannot be opened. "
                "Move that file to another folder, then make a class and add your course files "
                "again."
            )

    def _has_expected_shape(self) -> bool:
        return _shape(self._connection) == _expected_shape(tuple(schema.STATEMENTS))

    def _strays(self) -> Counter[tuple[str, str]]:
        found = self._connection.execute("PRAGMA foreign_key_check")
        return Counter((table, parent) for table, _, parent, _ in found)

    def _upgrade(self, version: int) -> None:
        unchanged = "The library is unchanged."
        copy: Path | None = None
        made = False
        upgraded: Upgrade | None = None
        try:
            self._connection.execute("PRAGMA foreign_keys = OFF")
            with (
                ExitStack() as closed_after_the_transaction,
                self._transaction(f"The upgrade of {self.path} did not finish"),
            ):
                if self._stamp()[1] == version:
                    try:
                        copy, made = _save_copy(
                            self.path, schema.VERSION, closed_after_the_transaction
                        )
                    except OSError as exc:
                        raise UpgradeError(
                            f"{self.path} was not upgraded, because a copy of it could not be "
                            f"saved first: {_os_cause(exc)}. {unchanged}"
                        ) from exc
                    strays = self._strays()
                    for step in range(version, schema.VERSION):
                        for statement in schema.UPGRADES[step]:
                            self._connection.execute(statement)
                        python_step = _PYTHON_STEPS.get(step)
                        if python_step is not None:
                            python_step(self._connection)
                    if not self._has_expected_shape():
                        raise UpgradeError(
                            f"The upgrade of {self.path} did not finish: the upgraded library "
                            f"did not come out as this version expects. {unchanged}"
                        )
                    if self._strays() - strays:
                        raise UpgradeError(
                            f"The upgrade of {self.path} did not finish: a saved row in the "
                            f"upgraded library lost what it belongs to. {unchanged}"
                        )
                    self._connection.execute(f"PRAGMA user_version = {schema.VERSION}")
                    upgraded = Upgrade(version, schema.VERSION, copy)
        except BaseException as exc:
            if copy is not None and made and not self._connection.in_transaction:
                copy.unlink(missing_ok=True)
                copy = None
            if isinstance(exc, LibraryError) and not isinstance(exc, UpgradeError):
                kept = f" A copy from before the upgrade is at {copy}." if copy else ""
                raise UpgradeError(f"{exc} {unchanged}{kept}") from exc
            raise
        finally:
            self._enforce_foreign_keys()
        if upgraded is None:
            self._prepare()
            return
        self.upgraded = upgraded

    @contextmanager
    def _transaction(self, failure: str = "The change was not saved") -> Iterator[None]:
        with _transaction(self._connection, failure):
            yield

    def _delete(self, work: Callable[[], None], failure: str = "The change was not saved") -> None:
        try:
            with self._transaction(failure):
                work()
        except LibraryUnavailableError as exc:
            if getattr(exc.__cause__, "sqlite_errorcode", 0) & 0xFF != sqlite3.SQLITE_FULL:
                raise
            self._connection.execute("PRAGMA secure_delete = OFF")
            try:
                with self._transaction(failure):
                    work()
            finally:
                self._connection.execute("PRAGMA secure_delete = ON")

    def _refuse_taken_name(self, name: str, *, except_id: str | None = None) -> None:
        taken = self._connection.execute(
            "SELECT 1 FROM classes WHERE name = ? AND id IS NOT ?", (name, except_id)
        ).fetchone()
        if taken is not None:
            raise ClassNameError(f"A class called {name!r} already exists; choose another name.")

    def create_class(self, name: str) -> LibraryClass:
        name = _checked_name(name)
        with self._transaction():
            self._refuse_taken_name(name)
            used = Counter(pair for (pair,) in self._connection.execute("SELECT pair FROM classes"))
            pair = min(range(schema.PAIRS), key=used.__getitem__)
            created = LibraryClass(str(uuid.uuid4()), name, pair)
            self._connection.execute(
                "INSERT INTO classes (id, name, pair) VALUES (?, ?, ?)",
                (created.id, created.name, created.pair),
            )
        return created

    def list_classes(self) -> list[LibraryClass]:
        with self._reading("The classes could not be listed"):
            rows = self._connection.execute(
                "SELECT id, name, pair FROM classes ORDER BY name COLLATE NOCASE, name, id"
            ).fetchall()
        return [LibraryClass(*row) for row in rows]

    def rename_class(self, class_id: str, name: str) -> LibraryClass:
        name = _checked_name(name)
        with self._transaction():
            self._refuse_taken_name(name, except_id=class_id)
            row = self._connection.execute(
                "UPDATE classes SET name = ? WHERE id = ? RETURNING pair", (name, class_id)
            ).fetchone()
            if row is None:
                raise UnknownClassError(CLASS_GONE)
        return LibraryClass(class_id, name, row[0])

    def delete_class(self, class_id: str) -> None:
        def work() -> None:
            self._keep_last_names("documents.class_id = ?", (class_id,))
            cursor = self._connection.execute("DELETE FROM classes WHERE id = ?", (class_id,))
            if cursor.rowcount == 0:
                raise UnknownClassError(CLASS_GONE)

        self._delete(work)

    @contextmanager
    def _reading(self, failure: str) -> Iterator[None]:
        try:
            yield
        except sqlite3.ProgrammingError:
            raise
        except sqlite3.Error as exc:
            raise _library_error(failure, exc) from exc

    def _refuse_unknown_class(self, class_id: str) -> None:
        if self._connection.execute("SELECT 1 FROM classes WHERE id = ?", (class_id,)).fetchone():
            return
        raise UnknownClassError(CLASS_GONE)

    def _document(self, class_id: str, document_id: str) -> Document:
        row = self._connection.execute(
            "SELECT id, class_id, filename, sha256, page_count FROM documents "
            "WHERE id = ? AND class_id = ?",
            (document_id, class_id),
        ).fetchone()
        if row is None:
            raise UnknownDocumentError(FILE_GONE)
        return Document(*row)

    def _free_filename(self, class_id: str, filename: str) -> tuple[str, str | None]:
        names = self._connection.execute(
            "SELECT filename, id FROM documents WHERE class_id = ?", (class_id,)
        )
        taken: dict[str, list[str]] = {}
        for name, document_id in names:
            taken.setdefault(as_read(name), []).append(document_id)
        path, free, number = Path(filename), filename, 2
        while as_read(free) in taken:
            free = f"{path.stem} ({number}){path.suffix}"
            number += 1
        holders = taken.get(as_read(filename), [])
        return free, holders[0] if len(holders) == 1 else None

    def save_document(
        self,
        class_id: str,
        filename: str,
        original: bytes,
        page_count: int,
        units: Sequence[ParsedUnit],
        *,
        document_id: str | None = None,
        number_a_taken_name: bool = False,
    ) -> SavedDocument:
        if not isinstance(filename, str) or not filename.strip():
            raise DocumentContentError("A document needs a filename.")
        if not isinstance(original, bytes) or not original:
            raise DocumentContentError("A document needs the original file's bytes.")
        texts = _page_texts(page_count, units)
        if not any(text.strip() for text in texts):
            raise DocumentContentError(f"{filename} has no text to search.")
        sha256 = hashlib.sha256(original).hexdigest()
        deck = is_slide_deck(filename)
        chunks = (
            []
            if deck
            else chunk_units(
                [
                    ParsedUnit(text=text, file=filename, page_or_slide=page)
                    for page, text in enumerate(texts, start=1)
                ]
            )
        )
        saved = Document(
            id=document_id or str(uuid.uuid4()),
            class_id=class_id,
            filename=filename,
            sha256=sha256,
            page_count=page_count,
        )
        ordinals: dict[int, int] = {}
        passages = []
        for chunk in chunks:
            ordinal = ordinals.get(chunk.page_or_slide, 0)
            ordinals[chunk.page_or_slide] = ordinal + 1
            passages.append(
                (
                    _stable_id(class_id, sha256, chunk.page_or_slide, ordinal, chunk.text),
                    saved.id,
                    chunk.page_or_slide,
                    ordinal,
                    chunk.text,
                    _search_text(chunk.text),
                )
            )
        with self._transaction(f"{filename} was not saved"):
            self._refuse_unknown_class(class_id)
            existing = self._connection.execute(
                "SELECT id FROM documents WHERE class_id = ? AND sha256 = ?", (class_id, sha256)
            ).fetchone()
            if existing is not None:
                return SavedDocument(self._document(class_id, existing[0]), already_in_class=True)
            taken_by = None
            if number_a_taken_name:
                free, taken_by = self._free_filename(class_id, filename)
                saved = replace(saved, filename=free)
            self._connection.execute(
                "INSERT INTO documents (id, class_id, filename, sha256, page_count, original) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (saved.id, class_id, saved.filename, sha256, page_count, original),
            )
            self._connection.execute(
                "INSERT INTO document_added (document_id, added_at) VALUES (?, ?)",
                (saved.id, datetime.now(UTC).isoformat(timespec="seconds")),
            )
            self._connection.executemany(
                "INSERT INTO pages (document_id, page_count, page_or_slide, text) "
                "VALUES (?, ?, ?, ?)",
                [(saved.id, page_count, page, text) for page, text in enumerate(texts, start=1)],
            )
            self._connection.executemany(
                "INSERT INTO passages "
                "(stable_id, document_id, page_or_slide, ordinal, text, search_text) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                passages,
            )
            if deck:
                for page, text in enumerate(texts, start=1):
                    cut = _slide_cut(class_id, sha256, page, text)
                    _insert_passages(self._connection, saved.id, page, cut, 0)
        return SavedDocument(saved, already_in_class=False, name_taken_by=taken_by)

    def list_documents(self, class_id: str) -> list[Document]:
        with self._reading("The files could not be listed"):
            rows = self._connection.execute(
                "SELECT documents.id, classes.id, documents.filename, documents.sha256, "
                "documents.page_count "
                "FROM classes LEFT JOIN documents ON documents.class_id = classes.id "
                "WHERE classes.id = ? "
                f"ORDER BY {_FILE_ORDER}",
                (class_id,),
            ).fetchall()
        if not rows:
            raise UnknownClassError(CLASS_GONE)
        return [Document(*row) for row in rows if row[0] is not None]

    def document_covers(self) -> dict[str, list[DocumentCover]]:
        covers: dict[str, list[DocumentCover]] = {}
        with self._reading("The files could not be listed"):
            rows = self._connection.execute(
                "SELECT documents.class_id, documents.id, documents.filename, "
                "documents.page_count, ifnull(pages.text, ''), document_added.added_at "
                "FROM documents LEFT JOIN pages ON pages.document_id = documents.id "
                "AND pages.page_or_slide = 1 "
                "LEFT JOIN document_added ON document_added.document_id = documents.id "
                f"ORDER BY documents.class_id, {_FILE_ORDER}"
            )
            for class_id, document_id, filename, count, text, added in rows:
                covers.setdefault(class_id, []).append(
                    DocumentCover(
                        document_id,
                        filename,
                        count,
                        text,
                        datetime.fromisoformat(added) if added is not None else None,
                    )
                )
        return covers

    def cited_page_counts(self, covers: Mapping[str, Sequence[DocumentCover]]) -> Counter[str]:
        last_page: dict[tuple[str, str], int] = {}
        for class_id, documents in covers.items():
            for document in documents:
                key = class_id, document.filename
                last_page[key] = max(last_page.get(key, 0), document.page_count)

        counts: Counter[str] = Counter()
        with self._reading("The cited pages could not be read"):
            rows = self._connection.execute(
                "SELECT class_id, filename, page, count(document_id) FROM ("
                "SELECT DISTINCT conversations.class_id, "
                "coalesce(cited.filename, citations.file) AS filename, "
                f"citations.page_or_slide AS page, cited.id AS document_id {_CHECKED_CITATIONS}"
                ") GROUP BY class_id, filename, page",
                _CHECKED_ANSWERS,
            )
            for class_id, filename, page, documents_cited in rows:
                if page <= last_page.get((class_id, filename), 0):
                    counts[class_id] += max(1, documents_cited)
        return counts

    def read_page(self, class_id: str, document_id: str, number: int) -> DocumentPage:
        with self._reading("The page could not be read"):
            row = self._connection.execute(
                "SELECT documents.id, documents.class_id, documents.filename, documents.sha256, "
                "documents.page_count, pages.text FROM documents "
                "LEFT JOIN pages ON pages.document_id = documents.id "
                "AND pages.page_or_slide = ? "
                "WHERE documents.id = ? AND documents.class_id = ?",
                (number, document_id, class_id),
            ).fetchone()
        if row is None:
            raise UnknownDocumentError(FILE_GONE)
        page = None if row[5] is None else Page(number, row[5])
        return DocumentPage(Document(*row[:5]), page)

    def rename_document(self, class_id: str, document_id: str, name: str) -> Document:
        wanted = name.strip() if isinstance(name, str) else ""
        if not wanted:
            raise DocumentNameError("Give the file a name with at least one visible character.")
        if "/" in wanted or "\\" in wanted or "\x00" in wanted:
            raise DocumentNameError(
                "Remove the slashes and other special characters from the file's name."
            )
        try:
            wanted.encode("utf-8")
        except UnicodeEncodeError:
            raise DocumentNameError(
                "Retype the file's name; it contains characters that cannot be saved."
            ) from None
        with self._transaction("The file was not renamed"):
            self._refuse_unknown_class(class_id)
            current = self._document(class_id, document_id)
            ending = _ending(current.filename)
            if not _ending(wanted):
                wanted += ending
            if not wanted.lower().endswith(ending.lower()):
                raise DocumentNameError(
                    f"Keep the file's ending, {ending.lower()}, so Fathom still knows what kind "
                    "of file it is."
                )
            if not wanted[: len(wanted) - len(ending)].replace(".", "").strip():
                raise DocumentNameError(
                    f"Give the file a name before its ending, {ending.lower()}, with more than "
                    "dots and spaces."
                )
            others = self._connection.execute(
                "SELECT filename FROM documents WHERE class_id = ? AND id <> ?",
                (class_id, document_id),
            ).fetchall()
            if as_read(wanted) in {as_read(name) for (name,) in others}:
                raise DocumentNameError(
                    f"A file called {wanted!r} is already in this class; choose another name."
                )
            self._connection.execute(
                "UPDATE documents SET filename = ? WHERE id = ?", (wanted, document_id)
            )
        return Document(current.id, current.class_id, wanted, current.sha256, current.page_count)

    def document_pages(self, class_id: str, document_id: str) -> list[Page]:
        with self._reading("The pages could not be read"):
            rows = self._connection.execute(
                "SELECT pages.page_or_slide, pages.text "
                "FROM documents JOIN pages ON pages.document_id = documents.id "
                "WHERE documents.id = ? AND documents.class_id = ? "
                "ORDER BY pages.page_or_slide",
                (document_id, class_id),
            ).fetchall()
        if not rows:
            raise UnknownDocumentError(FILE_GONE)
        return [Page(*row) for row in rows]

    def page_passages(self, class_id: str) -> dict[str, dict[int, str]]:
        with self._reading("The pages could not be read"):
            rows = self._connection.execute(
                "SELECT passages.document_id, passages.page_or_slide, passages.stable_id "
                "FROM passages JOIN documents ON documents.id = passages.document_id "
                f"WHERE documents.class_id = ? AND {schema.CURRENT} "
                f"ORDER BY {schema.IS_NOTES}, passages.ordinal",
                (class_id,),
            ).fetchall()
        found: dict[str, dict[int, str]] = {}
        for document_id, page, stable_id in rows:
            found.setdefault(document_id, {}).setdefault(page, stable_id)
        return found

    def _page_citations(self, class_id: str) -> Iterator[tuple[str, int, int, str | None]]:
        with self._reading("The citations could not be read"):
            self._refuse_unknown_class(class_id)
            rows = self._connection.execute(
                "SELECT DISTINCT coalesce(cited.filename, citations.file), "
                "citations.page_or_slide, messages.id, cited.id "
                f"{_CLASS_CITATIONS} "
                "ORDER BY messages.id, 1, citations.page_or_slide",
                {"class": class_id, **_CHECKED_ANSWERS},
            )
            yield from rows

    def cited_document_pages(
        self, class_id: str, documents: Sequence[Document]
    ) -> set[tuple[str, int, int]]:
        by_name: dict[str, list[Document]] = {}
        for document in documents:
            if document.class_id == class_id:
                by_name.setdefault(document.filename, []).append(document)
        found = set()
        for name, page, message, document_id in self._page_citations(class_id):
            if document_id is None:
                matches = [each.id for each in by_name.get(name, []) if page <= each.page_count]
                if len(matches) != 1:
                    continue
                [document_id] = matches
            found.add((document_id, page, message))
        return found

    def _keep_last_names(self, going: str, values: tuple[str, ...]) -> None:
        self._connection.execute(
            "UPDATE citations SET file = documents.filename "
            "FROM passages JOIN documents ON documents.id = passages.document_id "
            "WHERE passages.stable_id = citations.passage_id "
            f"AND citations.file <> documents.filename AND {going}",
            values,
        )
        self._connection.execute(
            "UPDATE citations SET file = documents.filename FROM documents "
            f"WHERE {schema.OF_WHOLE_PAGE} "
            f"AND citations.file <> documents.filename AND {going}",
            values,
        )
        self._connection.execute(
            "UPDATE message_files SET filename = documents.filename FROM documents "
            "WHERE documents.id = message_files.document_id "
            f"AND message_files.filename <> documents.filename AND {going}",
            values,
        )

    def delete_document(self, class_id: str, document_id: str) -> None:
        def work() -> None:
            self._keep_last_names(
                "documents.id = ? AND documents.class_id = ?", (document_id, class_id)
            )
            cursor = self._connection.execute(
                "DELETE FROM documents WHERE id = ? AND class_id = ?", (document_id, class_id)
            )
            if cursor.rowcount == 0:
                raise UnknownDocumentError(FILE_GONE)

        self._delete(work, "The file was not deleted")

    def pack(self, stop: Callable[[], bool]) -> bool:
        failure = "The library file was not packed"
        with self._reading(failure):
            empty, pages, page_size = (
                self._connection.execute(f"PRAGMA {name}").fetchone()[0]
                for name in ("freelist_count", "page_count", "page_size")
            )
        if empty * page_size < PACK_FROM_BYTES or empty < pages * PACK_FROM_SHARE:
            return True
        if shutil.disk_usage(self.path.parent).free < 2 * (pages - empty) * page_size:
            raise LibraryUnavailableError(f"{failure}: the disk does not have enough free space.")
        try:
            with closing(sqlite3.connect(self.path, timeout=0, isolation_level=None)) as connection:
                connection.execute("PRAGMA fullfsync = ON")
                connection.execute("PRAGMA cache_size = -64000")
                connection.set_progress_handler(stop, 1)
                connection.execute("VACUUM")
        except sqlite3.Error as exc:
            if getattr(exc, "sqlite_errorcode", 0) & 0xFF in _NOT_NOW_CODES:
                return False
            raise _library_error(failure, exc) from exc
        return True

    def whole_page(self, class_id: str, document_id: str, page: int) -> str:
        with self._reading("The page could not be read"):
            document = self._document(class_id, document_id)
        return f"page:{document.sha256}:{document.class_id}:{page}"

    def _whole_page(self, class_id: str, passage_id: str, asked: re.Match[str]) -> Passage:
        with self._reading("The page could not be read"):
            row = self._connection.execute(
                "SELECT documents.id, documents.filename, pages.page_or_slide "
                "FROM documents JOIN pages ON pages.document_id = documents.id "
                "WHERE documents.sha256 = :sha256 AND documents.class_id = :held_in "
                "AND pages.page_or_slide = :page "
                f"AND (documents.class_id = :class OR {_CITED_IN_THE_CLASS})",
                {
                    "sha256": asked["sha256"],
                    "held_in": asked["class_id"],
                    "page": int(asked["page"]),
                    "passage": passage_id,
                    "class": class_id,
                },
            ).fetchone()
        if row is None:
            raise UnknownPassageError(PASSAGE_GONE)
        document_id, filename, page = row
        return Passage(passage_id, document_id, filename, page, text="", ordinal=0)

    def passage(self, class_id: str, passage_id: str) -> Passage:
        asked = schema.WHOLE_PAGE.fullmatch(passage_id)
        if asked is not None:
            return self._whole_page(class_id, passage_id, asked)
        with self._reading("The passage could not be read"):
            row = self._connection.execute(
                "SELECT passages.stable_id, documents.id, documents.filename, "
                "passages.page_or_slide, passages.text, passages.ordinal, "
                f"{schema.IS_NOTES}, {schema.IS_EARLIER} "
                "FROM passages JOIN documents ON documents.id = passages.document_id "
                "WHERE passages.stable_id = :passage "
                f"AND (documents.class_id = :class OR {_CITED_IN_THE_CLASS})",
                {"passage": passage_id, "class": class_id},
            ).fetchone()
        if row is None:
            raise UnknownPassageError(PASSAGE_GONE)
        return _passage(row)

    def _own_passage(self, class_id: str, passage_id: str) -> int:
        self.passage(class_id, passage_id)
        row = self._connection.execute(
            "SELECT passages.id FROM passages "
            "JOIN documents ON documents.id = passages.document_id "
            "WHERE passages.stable_id = ? AND documents.class_id = ?",
            (passage_id, class_id),
        ).fetchone()
        if row is None:
            raise UnknownPassageError(
                "This page is in another class, so it cannot be added to this class's Review."
            )
        return int(row[0])

    def document_to_draw(self) -> tuple[str, str, int] | None:
        with self._reading("The files could not be listed"):
            row = self._connection.execute(
                "SELECT documents.id, documents.filename, documents.page_count FROM documents "
                "LEFT JOIN document_pictures ON document_pictures.document_id = documents.id "
                "WHERE document_pictures.state IS NULL OR document_pictures.state = 'drawing' "
                "ORDER BY documents.rowid LIMIT 1"
            ).fetchone()
        return None if row is None else (row[0], row[1], row[2])

    def documents_to_draw(self) -> int:
        with self._reading("The files could not be listed"):
            return int(
                self._connection.execute(
                    "SELECT count(*) FROM documents WHERE NOT EXISTS (SELECT 1 FROM "
                    "document_pictures WHERE document_id = documents.id AND state <> 'drawing')"
                ).fetchone()[0]
            )

    def pages_without_pictures(self, document_id: str) -> list[int]:
        with self._reading("The pages could not be listed"):
            rows = self._connection.execute(
                "SELECT page_or_slide FROM pages WHERE document_id = :document "
                "EXCEPT SELECT page_or_slide FROM page_pictures WHERE document_id = :document "
                "AND page_or_slide NOT IN "
                "(SELECT page_or_slide FROM earlier_pictures WHERE document_id = :document) "
                "ORDER BY page_or_slide",
                {"document": document_id},
            ).fetchall()
            skipped = self._skipped(document_id)
        return [row[0] for row in rows if row[0] not in skipped]

    def _skipped(self, document_id: str) -> set[int]:
        row = self._connection.execute(
            "SELECT skipped FROM document_pictures WHERE document_id = ?", (document_id,)
        ).fetchone()
        return set() if row is None else set(json.loads(row[0]))

    def picture_state(self, document_id: str) -> str | None:
        with self._reading("The page pictures could not be read"):
            row = self._connection.execute(
                "SELECT state FROM document_pictures WHERE document_id = ?", (document_id,)
            ).fetchone()
        return None if row is None else str(row[0])

    def original(self, document_id: str) -> bytes:
        with self._reading("The file could not be read"):
            row = self._connection.execute(
                "SELECT original FROM documents WHERE id = ?", (document_id,)
            ).fetchone()
        if row is None:
            raise UnknownDocumentError("That file is no longer in your library.")
        return bytes(row[0])

    def passages_to_place(self, document_id: str, pages: Sequence[int]) -> list[WantedPassage]:
        with self._reading("The passages could not be read"):
            rows = self._connection.execute(
                "SELECT id, page_or_slide, ordinal, text FROM passages WHERE document_id = ? "
                "AND page_or_slide IN (SELECT value FROM json_each(?)) "
                "ORDER BY page_or_slide, ordinal",
                (document_id, json.dumps(list(pages))),
            ).fetchall()
        return [WantedPassage(*row) for row in rows]

    def words_of_pages(self, document_id: str) -> dict[int, str]:
        with self._reading("The words of the pages could not be read"):
            rows = self._connection.execute(
                "SELECT page_or_slide, text FROM pages WHERE document_id = ?", (document_id,)
            ).fetchall()
        return dict(rows)

    def save_pictures(
        self,
        document_id: str,
        pictures: Sequence[PagePicture],
        marks: dict[int, list[Box]],
        *,
        state: str,
        skipped: Sequence[int] = (),
    ) -> None:
        with self._transaction("The page pictures were not saved"):
            if (
                self._connection.execute(
                    "SELECT 1 FROM documents WHERE id = ?", (document_id,)
                ).fetchone()
                is None
            ):
                raise UnknownDocumentError("That file is no longer in your library.")
            self._connection.executemany(
                "INSERT OR REPLACE INTO page_pictures "
                "(document_id, page_or_slide, width, height, image) VALUES (?, ?, ?, ?, ?)",
                [
                    (document_id, each.page_or_slide, each.width, each.height, each.image)
                    for each in pictures
                ],
            )
            for passage_id, boxes in marks.items():
                self._connection.execute(
                    "DELETE FROM passage_marks WHERE passage_id = ?", (passage_id,)
                )
                self._connection.executemany(
                    "INSERT INTO passage_marks (passage_id, position, x0, y0, x1, y1) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    [
                        (passage_id, position, box.x0, box.y0, box.x1, box.y1)
                        for position, box in enumerate(boxes)
                    ],
                )
            left_out = sorted(self._skipped(document_id) | set(skipped))
            self._connection.execute(
                "INSERT OR REPLACE INTO document_pictures (document_id, state, skipped) "
                "VALUES (?, ?, ?)",
                (document_id, state, json.dumps(left_out)),
            )
            if state != "drawing":
                self._connection.execute(
                    "DELETE FROM earlier_pictures WHERE document_id = ?", (document_id,)
                )

    def page_picture(self, document_id: str, page_or_slide: int) -> PagePicture | None:
        with self._reading("The page picture could not be read"):
            row = self._connection.execute(
                "SELECT width, height, image FROM page_pictures "
                "WHERE document_id = ? AND page_or_slide = ?",
                (document_id, page_or_slide),
            ).fetchone()
        return None if row is None else PagePicture(page_or_slide, row[0], row[1], bytes(row[2]))

    def is_earlier_picture(self, document_id: str, page_or_slide: int) -> bool:
        with self._reading("The page picture could not be read"):
            row = self._connection.execute(
                "SELECT 1 FROM earlier_pictures WHERE document_id = ? AND page_or_slide = ?",
                (document_id, page_or_slide),
            ).fetchone()
        return row is not None

    def marks_in_document(self, document_id: str, passage_id: str) -> list[Box]:
        with self._reading("The passage's place could not be read"):
            rows = self._connection.execute(
                "SELECT passage_marks.x0, passage_marks.y0, passage_marks.x1, passage_marks.y1 "
                "FROM passage_marks JOIN passages ON passages.id = passage_marks.passage_id "
                "WHERE passages.stable_id = ? AND passages.document_id = ? "
                "ORDER BY passage_marks.position",
                (passage_id, document_id),
            ).fetchall()
        return [Box(*row) for row in rows]

    def passage_page(self, class_id: str, passage_id: str) -> tuple[Passage, Page, int]:
        found = self.passage(class_id, passage_id)
        with self._reading("The page could not be read"):
            row = self._connection.execute(
                "SELECT pages.text, pages.page_count FROM pages "
                "WHERE pages.document_id = ? AND pages.page_or_slide = ?",
                (found.document_id, found.page_or_slide),
            ).fetchone()
        if row is None:
            raise UnknownDocumentError(FILE_GONE)
        return found, Page(found.page_or_slide, row[0]), int(row[1])

    def unprepared_passages(
        self, class_id: str, model: str, dimensions: int, leaving_out: Collection[str] = ()
    ) -> list[tuple[int, str]]:
        with self._reading("The class could not be prepared for search by meaning"):
            self._refuse_unknown_class(class_id)
            rows = self._connection.execute(
                "SELECT passages.id, passages.text "
                "FROM passages JOIN documents ON documents.id = passages.document_id "
                "LEFT JOIN passage_vectors ON passage_vectors.passage_id = passages.id "
                "AND passage_vectors.model = ? AND length(passage_vectors.vector) = ? "
                "WHERE documents.class_id = ? AND passage_vectors.passage_id IS NULL "
                f"AND {schema.CURRENT}{_LEFT_OUT} ORDER BY passages.id",
                (model, 4 * dimensions, class_id, json.dumps(list(leaving_out))),
            ).fetchall()
        return [(row[0], row[1]) for row in rows]

    def some_unprepared_passages(
        self, model: str, dimensions: int, limit: int
    ) -> list[tuple[int, str]]:
        with self._reading("The passages could not be read"):
            rows = self._connection.execute(
                "SELECT passages.id, passages.text FROM passages "
                "LEFT JOIN passage_vectors ON passage_vectors.passage_id = passages.id "
                "AND passage_vectors.model = ? AND length(passage_vectors.vector) = ? "
                "WHERE passage_vectors.passage_id IS NULL "
                f"AND {schema.CURRENT} ORDER BY passages.id LIMIT ?",
                (model, 4 * dimensions, limit),
            ).fetchall()
        return [(row[0], row[1]) for row in rows]

    def save_vectors(self, model: str, vectors: Sequence[tuple[int, str, bytes]]) -> None:
        with self._transaction("The class was not prepared for search by meaning"):
            self._connection.executemany(
                "INSERT INTO passage_vectors (passage_id, model, vector) "
                "SELECT id, :model, :vector FROM passages WHERE id = :id AND text = :text "
                "ON CONFLICT (passage_id) DO UPDATE "
                "SET model = excluded.model, vector = excluded.vector",
                [
                    {"id": passage_id, "text": text, "model": model, "vector": vector}
                    for passage_id, text, vector in vectors
                ],
            )
            self._was_read([passage_id for passage_id, _, _ in vectors])

    def passages_to_read(self, limit: int) -> list[tuple[int, str, bool]]:
        with self._reading("The passages could not be read"):
            rows = self._connection.execute(
                "SELECT passages.id, passages.text, passage_vectors.passage_id IS NOT NULL AS made "
                "FROM passages_to_read JOIN passages ON passages.id = passages_to_read.passage_id "
                "LEFT JOIN passage_vectors ON passage_vectors.passage_id = passages.id "
                "ORDER BY made, passages.id LIMIT ?",
                (limit,),
            ).fetchall()
        return [(row[0], row[1], bool(row[2])) for row in rows]

    def passages_left_to_read(self) -> int:
        with self._reading("The passages could not be read"):
            return int(
                self._connection.execute("SELECT count(*) FROM passages_to_read").fetchone()[0]
            )

    def keep_vectors(self, passage_ids: Sequence[int]) -> None:
        with self._transaction("The class was not prepared for search by meaning"):
            self._was_read(passage_ids)

    def _was_read(self, passage_ids: Sequence[int]) -> None:
        self._connection.executemany(
            "DELETE FROM passages_to_read WHERE passage_id = ?", [(each,) for each in passage_ids]
        )

    def save_exchange(self, class_id: str, exchange: Exchange, *, conversation: int | None) -> int:
        with self._transaction("The question and its answer were not saved"):
            self._refuse_unknown_class(class_id)
            if conversation is None:
                number = self._next_number(class_id)
                conversation_id = self._connection.execute(
                    "INSERT INTO conversations (class_id, number) VALUES (?, ?) RETURNING id",
                    (class_id, number),
                ).fetchone()[0]
            else:
                number = conversation
                conversation_id = self._conversation_id(class_id, number)
            message_id = self._connection.execute(
                "INSERT INTO messages (conversation_id, position, asked_at, question, state, "
                "answer, nothing_matched, gaps, unchecked_because, answered_by) "
                "SELECT :conversation, coalesce(max(position), 0) + 1, :asked_at, :question, "
                ":state, :answer, :nothing_matched, :gaps, :unchecked_because, :answered_by "
                "FROM messages WHERE conversation_id = :conversation RETURNING id",
                {
                    "conversation": conversation_id,
                    "asked_at": exchange.asked_at.astimezone(UTC).isoformat(timespec="seconds"),
                    "question": storable(exchange.question),
                    "state": exchange.state.value,
                    "answer": None if exchange.answer is None else storable(exchange.answer),
                    "nothing_matched": int(exchange.nothing_matched),
                    "gaps": json.dumps(list(exchange.gaps)),
                    "unchecked_because": json.dumps(list(exchange.unchecked_because)),
                    "answered_by": exchange.answered_by,
                },
            ).fetchone()[0]
            self._connection.executemany(
                "INSERT INTO citations "
                "(message_id, ordinal, label, file, page_or_slide, passage_id) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                [
                    (
                        message_id,
                        ordinal,
                        citation.label,
                        citation.file,
                        citation.page_or_slide,
                        citation.passage_id,
                    )
                    for ordinal, citation in enumerate(exchange.citations, start=1)
                ],
            )
            if exchange.understood_as is not None:
                self._connection.execute(
                    "INSERT INTO understood_as (message_id, question) VALUES (?, ?)",
                    (message_id, storable(exchange.understood_as)),
                )
            if exchange.picked:
                self._connection.executemany(
                    "INSERT INTO message_files (message_id, ordinal, document_id, filename) "
                    "VALUES (?, ?, ?, ?)",
                    [
                        (message_id, ordinal, each.document_id, each.filename)
                        for ordinal, each in enumerate(exchange.picked, start=1)
                    ],
                )
            if exchange.example is not None:
                self._connection.execute(
                    "INSERT INTO worked_examples (message_id, payload) VALUES (?, ?)",
                    (message_id, exchange.example),
                )
        return int(number)

    def _conversation_id(self, class_id: str, number: int) -> int:
        row = self._connection.execute(
            "SELECT id FROM conversations WHERE class_id = ? AND number = ?", (class_id, number)
        ).fetchone()
        if row is None:
            raise UnknownConversationError(f"That chat is no longer in this class. {STILL_SHOWN}")
        return int(row[0])

    def delete_conversation(self, class_id: str, number: int) -> None:
        def work() -> None:
            self._refuse_unknown_class(class_id)
            conversation_id = self._conversation_id(class_id, number)
            self._connection.execute("DELETE FROM conversations WHERE id = ?", (conversation_id,))
            self._number_left(class_id, number)

        self._delete(work, "The chat was not deleted")

    def rename_conversation(self, class_id: str, number: int, title: str) -> str:
        wanted = title.strip() if isinstance(title, str) else ""
        if not wanted:
            raise ConversationTitleError(
                "Give the chat a name with at least one visible character."
            )
        if len(wanted) > TITLE_LIMIT:
            raise ConversationTitleError(
                f"Shorten the chat's name to {TITLE_LIMIT} characters or fewer; "
                f"this one has {len(wanted)}."
            )
        try:
            savable = b"\x00" not in wanted.encode("utf-8")
        except UnicodeEncodeError:
            savable = False
        if not savable:
            raise ConversationTitleError(
                "Retype the chat's name; it contains characters that cannot be saved."
            )
        with self._transaction("The chat was not renamed"):
            self._refuse_unknown_class(class_id)
            conversation_id = self._conversation_id(class_id, number)
            self._connection.execute(
                "INSERT INTO conversation_titles (conversation_id, title) VALUES (?, ?) "
                "ON CONFLICT (conversation_id) DO UPDATE SET title = excluded.title",
                (conversation_id, wanted),
            )
        return wanted

    def move_conversation(
        self, class_id: str, number: int, to_class_id: str, want: int | None = None
    ) -> int:
        with self._transaction("The chat was not moved"):
            self._refuse_unknown_class(class_id)
            self._refuse_unknown_class(to_class_id)
            if class_id == to_class_id:
                raise LibraryError("That chat is already in this class; choose another class.")
            conversation_id = self._conversation_id(class_id, number)
            moved = self._next_number(to_class_id)
            if (
                want is not None
                and want >= 1
                and self._connection.execute(
                    "SELECT 1 FROM conversations WHERE class_id = ? AND number = ?",
                    (to_class_id, want),
                ).fetchone()
                is None
            ):
                moved = want
            self._connection.execute(
                "UPDATE conversations SET class_id = ?, number = ? WHERE id = ?",
                (to_class_id, moved, conversation_id),
            )
            self._number_left(class_id, number)
        return moved

    def _next_number(self, class_id: str) -> int:
        highest = self._connection.execute(
            "SELECT coalesce(max(number), 0) FROM conversations WHERE class_id = ?", (class_id,)
        ).fetchone()[0]
        return max(int(highest), _LEFT_NUMBERS.get(class_id, 0)) + 1

    def _number_left(self, class_id: str, number: int) -> None:
        _LEFT_NUMBERS[class_id] = max(number, _LEFT_NUMBERS.get(class_id, 0))

    def list_conversations(self, class_id: str) -> list[ConversationSummary]:
        with self._reading("The chats could not be listed"):
            self._refuse_unknown_class(class_id)
            rows = self._connection.execute(
                "SELECT conversations.number, first.asked_at, first.question, "
                "(SELECT count(*) FROM messages WHERE conversation_id = conversations.id), "
                "(SELECT max(asked_at) FROM messages WHERE conversation_id = conversations.id), "
                "(SELECT title FROM conversation_titles "
                "WHERE conversation_id = conversations.id) "
                "FROM conversations JOIN messages AS first "
                "ON first.conversation_id = conversations.id AND first.position = "
                "(SELECT min(position) FROM messages WHERE conversation_id = conversations.id) "
                "WHERE conversations.class_id = ? ORDER BY conversations.number",
                (class_id,),
            ).fetchall()
        return [
            ConversationSummary(
                number=row[0],
                started_at=datetime.fromisoformat(row[1]),
                first_question=row[2],
                questions=row[3],
                last_asked_at=datetime.fromisoformat(row[4]),
                title=row[5],
            )
            for row in rows
        ]

    def asked_questions(self) -> list[AskedQuestion]:
        with self._reading("The questions could not be read"):
            rows = self._connection.execute(
                "SELECT name, number, reply, question FROM ("
                "SELECT classes.name, conversations.number, messages.question, messages.state, "
                "row_number() OVER (PARTITION BY conversation_id ORDER BY position) AS reply "
                "FROM messages JOIN conversations ON conversations.id = conversation_id "
                "JOIN classes ON classes.id = conversations.class_id) "
                "WHERE state <> 'MADE_UP' ORDER BY name, number, reply"
            ).fetchall()
        return [AskedQuestion(*row) for row in rows]

    def conversation(self, class_id: str, number: int) -> list[Exchange]:
        with self._reading("The chat could not be read"):
            self._refuse_unknown_class(class_id)
            conversation_id = self._conversation_id(class_id, number)
            messages = self._connection.execute(
                "SELECT messages.id, asked_at, messages.question, state, answer, nothing_matched, "
                "gaps, unchecked_because, answered_by, understood_as.question, "
                "worked_examples.payload FROM messages "
                "LEFT JOIN understood_as ON understood_as.message_id = messages.id "
                "LEFT JOIN worked_examples ON worked_examples.message_id = messages.id "
                "WHERE conversation_id = ? ORDER BY position",
                (conversation_id,),
            ).fetchall()
            citations: dict[int, list[SavedCitation]] = {}
            for (
                message_id,
                label,
                file,
                page_or_slide,
                passage_id,
                held,
                notes,
                earlier,
            ) in self._connection.execute(
                "SELECT citations.message_id, citations.label, "
                "coalesce(documents.filename, citations.file), "
                "citations.page_or_slide, citations.passage_id, documents.id IS NOT NULL, "
                f"{schema.IS_NOTES}, {schema.IS_EARLIER} "
                "FROM citations JOIN messages ON messages.id = citations.message_id "
                "LEFT JOIN passages ON passages.stable_id = citations.passage_id "
                f"LEFT JOIN documents ON documents.id = {schema.CITED_DOCUMENT} "
                "WHERE messages.conversation_id = ? ORDER BY citations.message_id, "
                "citations.ordinal",
                (conversation_id,),
            ):
                part = (
                    passage_part(file, notes=bool(notes), earlier=bool(earlier)) if held else None
                )
                citations.setdefault(message_id, []).append(
                    SavedCitation(label, file, page_or_slide, passage_id, part)
                )
            picked: dict[int, list[SavedFile]] = {}
            for message_id, document_id, filename in self._connection.execute(
                "SELECT message_files.message_id, message_files.document_id, "
                "coalesce(documents.filename, message_files.filename) "
                "FROM message_files JOIN messages ON messages.id = message_files.message_id "
                "LEFT JOIN documents ON documents.id = message_files.document_id "
                "WHERE messages.conversation_id = ? ORDER BY message_files.message_id, "
                "message_files.ordinal",
                (conversation_id,),
            ):
                picked.setdefault(message_id, []).append(SavedFile(document_id, filename))
        return [
            Exchange(
                asked_at=datetime.fromisoformat(asked_at),
                question=question,
                state=_saved_state(state),
                answer=answer,
                nothing_matched=bool(nothing_matched),
                gaps=tuple(json.loads(gaps)),
                unchecked_because=tuple(json.loads(unchecked_because)),
                citations=tuple(citations.get(message_id, [])),
                answered_by=answered_by,
                understood_as=understood_as,
                example=example,
                picked=tuple(picked.get(message_id, [])),
            )
            for (
                message_id,
                asked_at,
                question,
                state,
                answer,
                nothing_matched,
                gaps,
                unchecked_because,
                answered_by,
                understood_as,
                example,
            ) in messages
        ]

    def add_review_question(
        self,
        class_id: str,
        passage_id: str,
        *,
        question: str,
        reference: str,
        written_by: str,
        source: str,
        today: date,
    ) -> tuple[ReviewQuestion, bool]:
        with self._transaction("The review question was not saved"):
            self._refuse_unknown_class(class_id)
            passage = self._own_passage(class_id, passage_id)
            cursor = self._connection.execute(
                "INSERT OR IGNORE INTO review_questions (class_id, passage_id, question, "
                "reference, written_by, source, created_on, due_on, streak) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)",
                (
                    class_id,
                    passage,
                    storable(question),
                    storable(reference),
                    written_by,
                    source,
                    today.isoformat(),
                    today.isoformat(),
                ),
            )
            created = cursor.rowcount == 1
            found = self._review_where(
                "review_questions.class_id = ? AND passages.stable_id = ?", (class_id, passage_id)
            )
        return found[0], created

    def review_question_on(self, class_id: str, passage_id: str) -> ReviewQuestion | None:
        with self._reading("The review question could not be read"):
            self._own_passage(class_id, passage_id)
            found = self._review_where(
                "review_questions.class_id = ? AND passages.stable_id = ?", (class_id, passage_id)
            )
        return found[0] if found else None

    def review_question(
        self, class_id: str, question_id: int, passage_id: str | None = None
    ) -> ReviewQuestion:
        with self._reading("The review question could not be read"):
            found = self._review_where(
                "review_questions.class_id = ? AND review_questions.id = ?",
                (class_id, question_id),
            )
        if not found or passage_id not in (None, found[0].passage_id):
            raise UnknownReviewQuestionError(
                "That review question is not in this class; it may have been deleted."
            )
        return found[0]

    def _review_where(self, where: str, values: Sequence[object]) -> list[ReviewQuestion]:
        rows = self._connection.execute(
            "SELECT review_questions.id, review_questions.class_id, passages.stable_id, "
            "documents.filename, passages.page_or_slide, review_questions.question, "
            "review_questions.reference, review_questions.written_by, review_questions.source, "
            "review_questions.due_on, review_questions.streak, "
            f"{schema.IS_NOTES}, {schema.IS_EARLIER}, documents.id FROM review_questions "
            "JOIN passages ON passages.id = review_questions.passage_id "
            "JOIN documents ON documents.id = passages.document_id "
            "AND documents.class_id = review_questions.class_id "
            f"WHERE {where} ORDER BY review_questions.due_on, review_questions.id",
            tuple(values),
        ).fetchall()
        return [
            ReviewQuestion(
                id=row[0],
                class_id=row[1],
                passage_id=row[2],
                file=row[3],
                page_or_slide=row[4],
                question=row[5],
                reference=row[6],
                written_by=row[7],
                source=row[8],
                due_on=date.fromisoformat(row[9]),
                streak=row[10],
                part=passage_part(row[3], notes=bool(row[11]), earlier=bool(row[12])),
                document_id=row[13],
            )
            for row in rows
        ]

    def due_review_questions(
        self, class_id: str, today: date, limit: int, scope: ReviewScope | None = None
    ) -> list[ReviewQuestion]:
        where, values = _in_scope(scope)
        with self._reading("The review questions could not be read"):
            self._refuse_unknown_class(class_id)
            return self._review_where(
                f"review_questions.class_id = ? AND review_questions.due_on <= ?{where}",
                (class_id, today.isoformat(), *values),
            )[:limit]

    def passages_to_ask_about(
        self, class_id: str, limit: int, scope: ReviewScope | None = None
    ) -> list[Passage]:
        where, values = _askable_in(scope)
        with self._reading("The passages could not be read"):
            self._refuse_unknown_class(class_id)
            rows = self._connection.execute(
                "SELECT stable_id, document_id, filename, page_or_slide, text, ordinal, notes "
                "FROM (SELECT passages.id, passages.stable_id, documents.id AS document_id, "
                "documents.filename, passages.page_or_slide, passages.text, passages.ordinal, "
                f"{schema.IS_NOTES} AS notes, "
                "row_number() OVER (PARTITION BY documents.id ORDER BY "
                f"passages.page_or_slide, {schema.IS_NOTES}, passages.ordinal) AS place "
                f"{_ASKABLE}{where}) WHERE {_NOT_ASKED} "
                "ORDER BY place, filename COLLATE NUMBERED, filename LIMIT ?",
                (class_id, *values, class_id, limit),
            ).fetchall()
        return [_passage((*row, 0)) for row in rows]

    def passages_left_to_ask_about(
        self,
        class_id: str,
        limit: int,
        declined: set[str],
        scope: ReviewScope | None = None,
    ) -> int:
        where, values = _askable_in(scope)
        with self._reading("The passages could not be read"):
            self._refuse_unknown_class(class_id)
            (left,) = self._connection.execute(
                f"SELECT count(*) FROM (SELECT 1 {_ASKABLE}{where} AND passages.{_NOT_ASKED} "
                "AND passages.stable_id NOT IN (SELECT value FROM json_each(?)) LIMIT ?)",
                (class_id, *values, class_id, json.dumps(list(declined)), limit),
            ).fetchone()
        return int(left)

    def last_review_attempt(self, question_id: int) -> ReviewAttempt | None:
        with self._reading("The review question could not be read"):
            row = self._connection.execute(
                "SELECT id, outcome, given FROM review_attempts WHERE question_id = ? "
                "ORDER BY id DESC LIMIT 1",
                (question_id,),
            ).fetchone()
        return None if row is None else ReviewAttempt(*row)

    def record_review(
        self,
        class_id: str,
        question_id: int,
        passage_id: str,
        *,
        after: ReviewAttempt | None,
        outcome: str,
        given: str,
        answered_at: datetime,
        streak: int,
        due_on: date,
    ) -> bool:
        with self._transaction("The result was not saved"):
            if self.last_review_attempt(question_id) != after:
                return False
            cursor = self._connection.execute(
                "UPDATE review_questions SET streak = ?, due_on = ? WHERE id = ? AND class_id = ? "
                "AND passage_id IN (SELECT id FROM passages WHERE stable_id = ?)",
                (streak, due_on.isoformat(), question_id, class_id, passage_id),
            )
            if cursor.rowcount == 0:
                raise UnknownReviewQuestionError(
                    "That review question is not in this class; it may have been deleted."
                )
            self._connection.execute(
                "INSERT INTO review_attempts (question_id, answered_at, outcome, given) "
                "VALUES (?, ?, ?, ?)",
                (
                    question_id,
                    answered_at.astimezone(UTC).isoformat(timespec="seconds"),
                    outcome,
                    storable(given),
                ),
            )
        return True

    def review_overviews(self, today: date) -> list[ReviewOverview]:
        with self._reading("The review could not be read"):
            overviews = []
            for found in self.list_classes():
                asked = [
                    (document_id, date.fromisoformat(due_on))
                    for document_id, due_on in self._connection.execute(
                        "SELECT documents.id, review_questions.due_on FROM review_questions "
                        "JOIN passages ON passages.id = review_questions.passage_id "
                        "JOIN documents ON documents.id = passages.document_id "
                        "AND documents.class_id = review_questions.class_id "
                        "WHERE review_questions.class_id = ?",
                        (found.id,),
                    )
                ]
                topics = tuple(
                    ReviewTopic(
                        document_id,
                        file,
                        pages,
                        questions,
                        round(strength or 0),
                        _coming([day for owner, day in asked if owner == document_id], today),
                    )
                    for document_id, file, pages, questions, strength in self._connection.execute(
                        "SELECT documents.id, documents.filename, documents.page_count, "
                        "count(review_questions.id), avg(min(review_questions.streak, 5)) "
                        "FROM documents "
                        "LEFT JOIN passages ON passages.document_id = documents.id "
                        "LEFT JOIN review_questions ON review_questions.passage_id = passages.id "
                        "AND review_questions.class_id = documents.class_id "
                        f"WHERE documents.class_id = ?{_LEFT_OUT} GROUP BY documents.id "
                        f"ORDER BY {_FILE_ORDER}",
                        (found.id, json.dumps(list(adding.unfinished()))),
                    )
                )
                overviews.append(
                    ReviewOverview(
                        class_id=found.id,
                        class_name=found.name,
                        coming=_coming([day for _, day in asked], today),
                        topics=topics,
                    )
                )
        return overviews

    def check(self) -> list[str]:
        problems: list[str] = []
        stopped: str | None = None

        def rows(statement: str) -> Iterator[tuple[object, ...]]:
            nonlocal stopped
            try:
                yield from self._connection.execute(statement)
            except sqlite3.OperationalError as exc:
                raise LibraryError(f"The check could not run: {_cause(exc)}.") from exc
            except sqlite3.DatabaseError as exc:
                if not _is_damaged(exc):
                    raise
                stopped = f"The check stopped early: {_cause(exc)}."

        for (found,) in rows("PRAGMA integrity_check"):
            if found != "ok":
                problems.append(f"SQLite integrity check: {found}")
        checks = ["PRAGMA foreign_key_check"]
        if problems or stopped:
            checks = [f"PRAGMA foreign_key_check('{name}')" for name in _OWNED_TABLES]
        for statement in checks:
            for table, _, parent, _ in rows(statement):
                problems.append(f"A row in {table} points at a {parent} row that does not exist.")
        if stopped:
            problems.append(stopped)
        return problems
