from __future__ import annotations

import sqlite3
from collections.abc import Collection, Iterator
from contextlib import contextmanager
from dataclasses import dataclass

from gct.contracts import RetrievedChunk
from gct.library import schema
from gct.library.store import (
    Library,
    LibraryError,
    UnknownClassError,
    UnknownDocumentError,
    passage_part,
)

_CLASS_PASSAGES = f"""
    SELECT passages.stable_id, passages.text, passages.search_text, documents.id,
        documents.filename, passages.page_or_slide, passage_vectors.vector, {schema.IS_NOTES}
    FROM passages
    JOIN documents ON documents.id = passages.document_id
    LEFT JOIN passage_vectors ON passage_vectors.passage_id = passages.id
        AND passage_vectors.model = :model
        AND length(passage_vectors.vector) = :size
    WHERE documents.class_id = :class_id AND {schema.CURRENT}
    ORDER BY documents.filename, documents.sha256, passages.page_or_slide, {schema.IS_NOTES},
        passages.ordinal
"""


@dataclass(frozen=True)
class ClassPassage:
    stable_id: str
    text: str
    search_text: str
    document_id: str
    filename: str
    page_or_slide: int
    vector: bytes | None
    notes: bool = False

    @property
    def page(self) -> tuple[str, int]:
        return (self.document_id, self.page_or_slide)

    @property
    def place(self) -> tuple[str, int, bool]:
        """A slide's own text and its speaker notes are two places on one page (ruling 5)."""
        return (self.document_id, self.page_or_slide, self.notes)

    def chunk(self, score: float) -> RetrievedChunk:
        return RetrievedChunk(
            chunk_id=self.stable_id,
            text=self.text,
            file=self.filename,
            page_or_slide=self.page_or_slide,
            score=score,
            part=passage_part(self.filename, notes=self.notes, earlier=False),
        )


def class_passages(
    library: Library,
    class_id: str,
    *,
    document_id: str | None,
    model: str | None,
    dimensions: int,
    document_ids: Collection[str] | None = None,
) -> list[ClassPassage]:
    with _snapshot(library) as connection:
        if not connection.execute("SELECT 1 FROM classes WHERE id = ?", (class_id,)).fetchone():
            raise UnknownClassError("That class is not in this library; refresh the list.")
        if (
            document_id is not None
            and not connection.execute(
                "SELECT 1 FROM documents WHERE id = ? AND class_id = ?", (document_id, class_id)
            ).fetchone()
        ):
            raise UnknownDocumentError("That document is not in this class; refresh the list.")
        if document_ids is not None:
            held = {
                each
                for (each,) in connection.execute(
                    "SELECT id FROM documents WHERE class_id = ?", (class_id,)
                )
            }
            if not set(document_ids) <= held:
                raise UnknownDocumentError("That document is not in this class; refresh the list.")
        rows = connection.execute(
            _CLASS_PASSAGES, {"class_id": class_id, "model": model, "size": 4 * dimensions}
        )
        found = [_class_passage(row) for row in rows]
        if document_ids is None:
            return found
        return [each for each in found if each.document_id in set(document_ids)]


def _class_passage(row: tuple[str, str, str, str, str, int, bytes | None, int]) -> ClassPassage:
    stable_id, text, search_text, document_id, filename, page, vector, notes = row
    return ClassPassage(
        stable_id, text, search_text, document_id, filename, page, vector, notes=bool(notes)
    )


@contextmanager
def _snapshot(library: Library) -> Iterator[sqlite3.Connection]:
    failure = "The class could not be searched; try again, and run a check if it keeps happening."
    try:
        connection = sqlite3.connect(
            library.path.absolute().as_uri() + "?mode=rw",
            uri=True,
            timeout=5.0,
            isolation_level=None,
        )
    except sqlite3.Error as exc:
        raise LibraryError(failure) from exc
    try:
        connection.execute("PRAGMA query_only = ON")
        connection.execute("BEGIN")
        yield connection
    except sqlite3.Error as exc:
        raise LibraryError(failure) from exc
    finally:
        connection.close()
