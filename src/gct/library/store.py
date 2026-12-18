from __future__ import annotations

import errno
import hashlib
import json
import os
import re
import shutil
import sqlite3
import uuid
from collections.abc import Iterator, Sequence
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import cache
from pathlib import Path

from gct.grounder.answer import GrounderState
from gct.ingest.chunk import chunk_units
from gct.ingest.parse import ParsedUnit
from gct.ingest.pictures import Box, PagePicture, WantedPassage
from gct.library import schema
from gct.library.schema import APPLICATION_ID
from gct.sandbox import library_refusal
from gct.text_forms import comparable


class LibraryError(Exception):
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


class DocumentContentError(LibraryError):
    pass


class UnknownConversationError(LibraryError):
    pass


@dataclass(frozen=True)
class Upgrade:
    from_version: int
    to_version: int
    copy: Path

    @property
    def message(self) -> str:
        return (
            "Your library was upgraded to work with this version of the tutor. A copy from "
            f"before the upgrade is at {self.copy}; you can delete it."
        )


@dataclass(frozen=True)
class LibraryClass:
    id: str
    name: str


@dataclass(frozen=True)
class Document:
    id: str
    class_id: str
    filename: str
    sha256: str
    page_count: int


@dataclass(frozen=True)
class SavedDocument:
    document: Document
    already_in_class: bool


@dataclass(frozen=True)
class Page:
    page_or_slide: int
    text: str


@dataclass(frozen=True)
class Passage:
    id: str
    document_id: str
    filename: str
    page_or_slide: int
    text: str
    ordinal: int


@dataclass(frozen=True)
class SavedCitation:
    label: str
    file: str
    page_or_slide: int
    passage_id: str


@dataclass(frozen=True)
class Exchange:
    asked_at: datetime
    question: str
    state: GrounderState
    answer: str | None
    nothing_matched: bool
    gaps: tuple[str, ...]
    unchecked_because: tuple[str, ...]
    citations: tuple[SavedCitation, ...]
    answered_by: str
    understood_as: str | None = None
    example: str | None = None


@dataclass(frozen=True)
class ConversationSummary:
    number: int
    started_at: datetime
    first_question: str
    questions: int


_OWNED_TABLES = (
    "classes",
    "documents",
    "pages",
    "passages",
    "passages_fts",
    "passage_vectors",
    "conversations",
    "messages",
    "citations",
    "understood_as",
    "worked_examples",
    "page_pictures",
    "passage_marks",
    "document_pictures",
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
                "WHERE type <> 'index' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' "
                "AND NOT (type = 'table' AND name LIKE 'passages\\_fts\\_%' ESCAPE '\\')"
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


def _cause(exc: sqlite3.Error) -> str:
    text = str(exc).lower()
    if "locked" in text or "busy" in text:
        return "another window is using the library; close it and try again"
    if "readonly" in text or "read-only" in text:
        return "the library file is read-only; make it writable and try again"
    if "disk is full" in text:
        return "the disk is full; free some space and try again"
    return "something went wrong; try again, and run a check if it keeps happening"


def _os_cause(exc: OSError) -> str:
    if exc.errno in (errno.ENOSPC, errno.EDQUOT):
        return "the disk is full; free some space and try again"
    if exc.errno in (errno.EACCES, errno.EPERM, errno.EROFS):
        return "the library's folder cannot be written to; make it writable and try again"
    return f"{exc.strerror or exc}; try again"


def _unused_copy_path(library: Path, version: int) -> Path:
    stem = f"{library.stem}.before-upgrade-to-v{version}"
    candidate = library.with_name(f"{stem}{library.suffix}")
    number = 2
    while candidate.exists():
        candidate = library.with_name(f"{stem}-{number}{library.suffix}")
        number += 1
    return candidate


def _save_copy(library: Path, version: int, closed_after_the_transaction: ExitStack) -> Path:
    copy = _unused_copy_path(library, version)
    partial = copy.with_name(f"{copy.name}.partial")
    try:
        source = closed_after_the_transaction.enter_context(library.open("rb"))
        with partial.open("wb") as target:
            shutil.copyfileobj(source, target)
            target.flush()
            os.fsync(target.fileno())
        os.replace(partial, copy)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    return copy


def _checked_name(name: object) -> str:
    if not isinstance(name, str) or not name.strip():
        raise ClassNameError("Give the class a name with at least one visible character.")
    try:
        name.encode("utf-8")
    except UnicodeEncodeError:
        raise ClassNameError(
            "Retype the class name; it contains characters that cannot be saved."
        ) from None
    if "\x00" in name:
        raise ClassNameError("Remove the NUL character from the class name.")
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


def _stable_id(class_id: str, sha256: str, page: int, ordinal: int, text: str) -> str:
    identity = json.dumps([class_id, sha256, page, ordinal, text], ensure_ascii=True)
    return hashlib.sha256(identity.encode("ascii")).hexdigest()


class Library:
    def __init__(self, path: str | Path, *, timeout: float = 5.0) -> None:
        self.path = Path(path)
        self.upgraded: Upgrade | None = None
        refusal = library_refusal(self.path)
        if refusal is not None:
            raise OutsideSandboxError(refusal)
        try:
            self._connection = sqlite3.connect(self.path, timeout=timeout, isolation_level=None)
        except sqlite3.Error as exc:
            raise LibraryError(f"Could not open {self.path}; check the folder exists.") from exc
        try:
            self._connection.execute("PRAGMA foreign_keys = ON")
            if self._connection.execute("PRAGMA foreign_keys").fetchone() != (1,):
                raise LibraryError("This Python's SQLite cannot enforce foreign keys.")
            self._prepare()
        except BaseException:
            self._connection.close()
            raise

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
        except sqlite3.OperationalError as exc:
            raise LibraryError(f"Could not open {self.path}: {_cause(exc)}.") from exc
        except sqlite3.DatabaseError as exc:
            raise NotALibraryError(f"{self.path} is not a class library; choose another.") from exc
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
                f"{self.path} was made by a newer version of the tutor; "
                "update the tutor to open it."
            )
        if version < schema.VERSION and all(
            step in schema.UPGRADES for step in range(version, schema.VERSION)
        ):
            self._upgrade(version)
            return
        if version != schema.VERSION or not self._has_expected_shape():
            raise OutdatedLibraryError(
                f"{self.path} was made by an earlier build of the tutor and cannot be opened; "
                "create a new library and import your course files again."
            )

    def _has_expected_shape(self) -> bool:
        return _shape(self._connection) == _expected_shape(tuple(schema.STATEMENTS))

    def _upgrade(self, version: int) -> None:
        unchanged = "The library is unchanged."
        copy: Path | None = None
        upgraded: Upgrade | None = None
        try:
            with (
                ExitStack() as closed_after_the_transaction,
                self._transaction(f"The upgrade of {self.path} did not finish"),
            ):
                if self._stamp()[1] == version:
                    try:
                        copy = _save_copy(self.path, schema.VERSION, closed_after_the_transaction)
                    except OSError as exc:
                        raise UpgradeError(
                            f"{self.path} was not upgraded, because a copy of it could not be "
                            f"saved first: {_os_cause(exc)}. {unchanged}"
                        ) from exc
                    for step in range(version, schema.VERSION):
                        for statement in schema.UPGRADES[step]:
                            self._connection.execute(statement)
                    if not self._has_expected_shape():
                        raise UpgradeError(
                            f"The upgrade of {self.path} did not finish: the upgraded library "
                            f"did not come out as this version expects. {unchanged}"
                        )
                    self._connection.execute(f"PRAGMA user_version = {schema.VERSION}")
                    upgraded = Upgrade(version, schema.VERSION, copy)
        except BaseException as exc:
            if copy is not None and not self._connection.in_transaction:
                copy.unlink(missing_ok=True)
                copy = None
            if isinstance(exc, LibraryError) and not isinstance(exc, UpgradeError):
                kept = f" A copy from before the upgrade is at {copy}." if copy else ""
                raise UpgradeError(f"{exc} {unchanged}{kept}") from exc
            raise
        if upgraded is None:
            self._prepare()
            return
        self.upgraded = upgraded

    @contextmanager
    def _transaction(self, failure: str = "The change was not saved") -> Iterator[None]:
        try:
            try:
                self._connection.execute("BEGIN IMMEDIATE")
                yield
                self._connection.execute("COMMIT")
            finally:
                if self._connection.in_transaction:
                    self._connection.execute("ROLLBACK")
        except sqlite3.Error as exc:
            raise LibraryError(f"{failure}: {_cause(exc)}.") from exc

    def _refuse_taken_name(self, name: str, *, except_id: str | None = None) -> None:
        taken = self._connection.execute(
            "SELECT 1 FROM classes WHERE name = ? AND id IS NOT ?", (name, except_id)
        ).fetchone()
        if taken is not None:
            raise ClassNameError(f"A class called {name!r} already exists; choose another name.")

    def create_class(self, name: str) -> LibraryClass:
        created = LibraryClass(id=str(uuid.uuid4()), name=_checked_name(name))
        with self._transaction():
            self._refuse_taken_name(created.name)
            self._connection.execute(
                "INSERT INTO classes (id, name) VALUES (?, ?)", (created.id, created.name)
            )
        return created

    def list_classes(self) -> list[LibraryClass]:
        rows = self._connection.execute(
            "SELECT id, name FROM classes ORDER BY name COLLATE NOCASE, name, id"
        )
        return [LibraryClass(id=row[0], name=row[1]) for row in rows]

    def rename_class(self, class_id: str, name: str) -> LibraryClass:
        renamed = LibraryClass(id=class_id, name=_checked_name(name))
        with self._transaction():
            self._refuse_taken_name(renamed.name, except_id=renamed.id)
            cursor = self._connection.execute(
                "UPDATE classes SET name = ? WHERE id = ?", (renamed.name, renamed.id)
            )
            if cursor.rowcount == 0:
                raise UnknownClassError("That class is not in this library; refresh the list.")
        return renamed

    def delete_class(self, class_id: str) -> None:
        with self._transaction():
            cursor = self._connection.execute("DELETE FROM classes WHERE id = ?", (class_id,))
            if cursor.rowcount == 0:
                raise UnknownClassError("That class is not in this library; refresh the list.")

    @contextmanager
    def _reading(self, failure: str) -> Iterator[None]:
        try:
            yield
        except sqlite3.Error as exc:
            raise LibraryError(f"{failure}: {_cause(exc)}.") from exc

    def _refuse_unknown_class(self, class_id: str) -> None:
        if self._connection.execute("SELECT 1 FROM classes WHERE id = ?", (class_id,)).fetchone():
            return
        raise UnknownClassError("That class is not in this library; refresh the list.")

    def _document(self, class_id: str, document_id: str) -> Document:
        row = self._connection.execute(
            "SELECT id, class_id, filename, sha256, page_count FROM documents "
            "WHERE id = ? AND class_id = ?",
            (document_id, class_id),
        ).fetchone()
        if row is None:
            raise UnknownDocumentError("That document is not in this class; refresh the list.")
        return Document(*row)

    def save_document(
        self,
        class_id: str,
        filename: str,
        original: bytes,
        page_count: int,
        units: Sequence[ParsedUnit],
    ) -> SavedDocument:
        if not isinstance(filename, str) or not filename.strip():
            raise DocumentContentError("A document needs a filename.")
        if not isinstance(original, bytes) or not original:
            raise DocumentContentError("A document needs the original file's bytes.")
        texts = _page_texts(page_count, units)
        if not any(text.strip() for text in texts):
            raise DocumentContentError(f"{filename} has no text to search.")
        sha256 = hashlib.sha256(original).hexdigest()
        chunks = chunk_units(
            [
                ParsedUnit(text=text, file=filename, page_or_slide=page)
                for page, text in enumerate(texts, start=1)
            ]
        )
        saved = Document(
            id=str(uuid.uuid4()),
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
                    comparable(chunk.text),
                )
            )
        with self._transaction(f"{filename} was not saved"):
            self._refuse_unknown_class(class_id)
            existing = self._connection.execute(
                "SELECT id FROM documents WHERE class_id = ? AND sha256 = ?", (class_id, sha256)
            ).fetchone()
            if existing is not None:
                return SavedDocument(self._document(class_id, existing[0]), already_in_class=True)
            self._connection.execute(
                "INSERT INTO documents (id, class_id, filename, sha256, page_count, original) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (saved.id, class_id, filename, sha256, page_count, original),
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
        return SavedDocument(saved, already_in_class=False)

    def list_documents(self, class_id: str) -> list[Document]:
        with self._reading("The documents could not be listed"):
            rows = self._connection.execute(
                "SELECT documents.id, classes.id, documents.filename, documents.sha256, "
                "documents.page_count "
                "FROM classes LEFT JOIN documents ON documents.class_id = classes.id "
                "WHERE classes.id = ? "
                "ORDER BY documents.filename COLLATE NOCASE, documents.filename, documents.sha256",
                (class_id,),
            ).fetchall()
        if not rows:
            raise UnknownClassError("That class is not in this library; refresh the list.")
        return [Document(*row) for row in rows if row[0] is not None]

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
            raise UnknownDocumentError("That document is not in this class; refresh the list.")
        return [Page(*row) for row in rows]

    def page_passages(self, class_id: str) -> dict[str, dict[int, str]]:
        with self._reading("The pages could not be read"):
            rows = self._connection.execute(
                "SELECT passages.document_id, passages.page_or_slide, passages.stable_id, "
                "min(passages.ordinal) FROM passages JOIN documents "
                "ON documents.id = passages.document_id WHERE documents.class_id = ? "
                "GROUP BY passages.document_id, passages.page_or_slide",
                (class_id,),
            ).fetchall()
        found: dict[str, dict[int, str]] = {}
        for document_id, page, stable_id, _ in rows:
            found.setdefault(document_id, {})[page] = stable_id
        return found

    def cited_pages(self, class_id: str) -> list[tuple[str, int, int]]:
        with self._reading("The citations could not be read"):
            self._refuse_unknown_class(class_id)
            rows = self._connection.execute(
                "SELECT DISTINCT citations.file, citations.page_or_slide, messages.id "
                "FROM citations JOIN messages ON messages.id = citations.message_id "
                "JOIN conversations ON conversations.id = messages.conversation_id "
                "WHERE conversations.class_id = ? ORDER BY messages.id, citations.file, "
                "citations.page_or_slide",
                (class_id,),
            ).fetchall()
        return [(file, page, message) for file, page, message in rows]

    def delete_document(self, class_id: str, document_id: str) -> None:
        with self._transaction("The document was not deleted"):
            cursor = self._connection.execute(
                "DELETE FROM documents WHERE id = ? AND class_id = ?", (document_id, class_id)
            )
            if cursor.rowcount == 0:
                raise UnknownDocumentError("That document is not in this class; refresh the list.")

    def passage(self, class_id: str, passage_id: str) -> Passage:
        with self._reading("The passage could not be read"):
            row = self._connection.execute(
                "SELECT passages.stable_id, documents.id, documents.filename, "
                "passages.page_or_slide, passages.text, passages.ordinal "
                "FROM passages JOIN documents ON documents.id = passages.document_id "
                "WHERE passages.stable_id = ? AND documents.class_id = ?",
                (passage_id, class_id),
            ).fetchone()
        if row is None:
            raise UnknownPassageError(
                "That passage is not in this class; it may have been deleted."
            )
        return Passage(*row)

    def document_to_draw(self) -> tuple[str, str, int] | None:
        with self._reading("The documents could not be listed"):
            row = self._connection.execute(
                "SELECT documents.id, documents.filename, documents.page_count FROM documents "
                "LEFT JOIN document_pictures ON document_pictures.document_id = documents.id "
                "WHERE document_pictures.state IS NULL OR document_pictures.state = 'drawing' "
                "ORDER BY documents.rowid LIMIT 1"
            ).fetchone()
        return None if row is None else (row[0], row[1], row[2])

    def documents_to_draw(self) -> int:
        with self._reading("The documents could not be listed"):
            return int(
                self._connection.execute(
                    "SELECT count(*) FROM documents WHERE NOT EXISTS (SELECT 1 FROM "
                    "document_pictures WHERE document_id = documents.id AND state <> 'drawing')"
                ).fetchone()[0]
            )

    def pages_without_pictures(self, document_id: str) -> list[int]:
        with self._reading("The pages could not be listed"):
            rows = self._connection.execute(
                "SELECT pages.page_or_slide FROM pages "
                "LEFT JOIN page_pictures ON page_pictures.document_id = pages.document_id "
                "AND page_pictures.page_or_slide = pages.page_or_slide "
                "WHERE pages.document_id = ? AND page_pictures.document_id IS NULL "
                "ORDER BY pages.page_or_slide",
                (document_id,),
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
            raise UnknownDocumentError("That document is not in this library.")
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
                raise UnknownDocumentError("That document is not in this library.")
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

    def page_picture(self, document_id: str, page_or_slide: int) -> PagePicture | None:
        with self._reading("The page picture could not be read"):
            row = self._connection.execute(
                "SELECT width, height, image FROM page_pictures "
                "WHERE document_id = ? AND page_or_slide = ?",
                (document_id, page_or_slide),
            ).fetchone()
        return None if row is None else PagePicture(page_or_slide, row[0], row[1], bytes(row[2]))

    def passage_marks(self, class_id: str, passage_id: str) -> list[Box]:
        with self._reading("The passage's place could not be read"):
            rows = self._connection.execute(
                "SELECT passage_marks.x0, passage_marks.y0, passage_marks.x1, passage_marks.y1 "
                "FROM passage_marks JOIN passages ON passages.id = passage_marks.passage_id "
                "JOIN documents ON documents.id = passages.document_id "
                "WHERE passages.stable_id = ? AND documents.class_id = ? "
                "ORDER BY passage_marks.position",
                (passage_id, class_id),
            ).fetchall()
        return [Box(*row) for row in rows]

    def unprepared_passages(
        self, class_id: str, model: str, dimensions: int
    ) -> list[tuple[int, str]]:
        with self._reading("The class could not be prepared for search by meaning"):
            self._refuse_unknown_class(class_id)
            rows = self._connection.execute(
                "SELECT passages.id, passages.text "
                "FROM passages JOIN documents ON documents.id = passages.document_id "
                "LEFT JOIN passage_vectors ON passage_vectors.passage_id = passages.id "
                "AND passage_vectors.model = ? AND length(passage_vectors.vector) = ? "
                "WHERE documents.class_id = ? AND passage_vectors.passage_id IS NULL "
                "ORDER BY passages.id",
                (model, 4 * dimensions, class_id),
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

    def save_exchange(self, class_id: str, exchange: Exchange, *, conversation: int | None) -> int:
        with self._transaction("The question and its answer were not saved"):
            self._refuse_unknown_class(class_id)
            if conversation is None:
                number = self._connection.execute(
                    "SELECT coalesce(max(number), 0) + 1 FROM conversations WHERE class_id = ?",
                    (class_id,),
                ).fetchone()[0]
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
                    "question": exchange.question,
                    "state": exchange.state.value,
                    "answer": exchange.answer,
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
                    (message_id, exchange.understood_as),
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
            raise UnknownConversationError(
                f"There is no conversation {number} in this class; refresh the list."
            )
        return int(row[0])

    def list_conversations(self, class_id: str) -> list[ConversationSummary]:
        with self._reading("The conversations could not be listed"):
            self._refuse_unknown_class(class_id)
            rows = self._connection.execute(
                "SELECT conversations.number, first.asked_at, first.question, "
                "(SELECT count(*) FROM messages WHERE conversation_id = conversations.id) "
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
            )
            for row in rows
        ]

    def conversation(self, class_id: str, number: int) -> list[Exchange]:
        with self._reading("The conversation could not be read"):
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
            for message_id, label, file, page_or_slide, passage_id in self._connection.execute(
                "SELECT citations.message_id, citations.label, citations.file, "
                "citations.page_or_slide, citations.passage_id "
                "FROM citations JOIN messages ON messages.id = citations.message_id "
                "WHERE messages.conversation_id = ? ORDER BY citations.message_id, "
                "citations.ordinal",
                (conversation_id,),
            ):
                citations.setdefault(message_id, []).append(
                    SavedCitation(label, file, page_or_slide, passage_id)
                )
        return [
            Exchange(
                asked_at=datetime.fromisoformat(asked_at),
                question=question,
                state=GrounderState(state),
                answer=answer,
                nothing_matched=bool(nothing_matched),
                gaps=tuple(json.loads(gaps)),
                unchecked_because=tuple(json.loads(unchecked_because)),
                citations=tuple(citations.get(message_id, [])),
                answered_by=answered_by,
                understood_as=understood_as,
                example=example,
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

    def check(self) -> list[str]:
        try:
            problems = [
                f"SQLite integrity check: {row[0]}"
                for row in self._connection.execute("PRAGMA integrity_check")
                if row[0] != "ok"
            ]
            problems += [
                f"A row in {table} points at a {parent} row that does not exist."
                for table, _, parent, _ in self._connection.execute("PRAGMA foreign_key_check")
            ]
            try:
                self._connection.execute(
                    "INSERT INTO passages_fts (passages_fts, rank) VALUES ('integrity-check', 1)"
                )
            except sqlite3.OperationalError:
                raise
            except sqlite3.DatabaseError:
                problems.append("The keyword-search index does not match the passages.")
        except sqlite3.OperationalError as exc:
            raise LibraryError(f"The check could not run: {_cause(exc)}.") from exc
        return problems
