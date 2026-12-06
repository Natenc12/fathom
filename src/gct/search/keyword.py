from __future__ import annotations

import re
import sqlite3
from collections.abc import Sequence

from gct.contracts import RetrievedChunk
from gct.library.store import Library, LibraryError
from gct.search.passages import ClassPassage, class_passages
from gct.text_forms import comparable

DEFAULT_K = 5

_WORD = re.compile(r"[^\W_]+")

_STOP_WORDS = frozenset(
    """
    a about an and any are as at be been being but by could did do does doing for from had has
    have he her here hers him his how i if in into is its me my of on or our ours she should so
    than that the their theirs them then there these they this those to was we were what when
    where which who whom whose why with would you your yours
    """.split()
)

_RANKED = """
    SELECT rowid, bm25(class_index) FROM class_index WHERE class_index MATCH ?
    ORDER BY bm25(class_index), rowid
"""


def search(
    library: Library,
    class_id: str,
    question: str,
    *,
    k: int = DEFAULT_K,
    document_id: str | None = None,
) -> list[RetrievedChunk]:
    check_k(k)
    passages = class_passages(library, class_id, document_id=document_id, model=None, dimensions=0)
    ranked = rank(passages, question, document_id=document_id)
    return [passages[index].chunk(score) for index, score in ranked[:k]]


def check_k(k: int) -> None:
    if type(k) is not int or k < 1:
        raise ValueError("Ask for at least one passage.")


def rank(
    passages: Sequence[ClassPassage], question: str, *, document_id: str | None = None
) -> list[tuple[int, float]]:
    expression = _expression(question)
    if not expression or not passages:
        return []
    index = sqlite3.connect(":memory:")
    try:
        index.execute(
            "CREATE VIRTUAL TABLE class_index "
            "USING fts5 (search_text, tokenize = 'porter unicode61')"
        )
        index.executemany(
            "INSERT INTO class_index (rowid, search_text) VALUES (?, ?)",
            [(number, passage.search_text) for number, passage in enumerate(passages)],
        )
        rows = index.execute(_RANKED, (expression,)).fetchall()
    except sqlite3.Error as exc:
        raise LibraryError(
            "The class could not be searched; try again, and run a check if it keeps happening."
        ) from exc
    finally:
        index.close()
    return [
        (number, -bm25)
        for number, bm25 in rows
        if document_id is None or passages[number].document_id == document_id
    ]


def has_words(question: str) -> bool:
    return bool(_WORD.search(comparable(question)))


def _expression(question: str) -> str:
    words: dict[str, str] = {}
    for word in _WORD.findall(comparable(question)):
        if word.lower() not in _STOP_WORDS or (len(word) > 1 and word.isupper()):
            words.setdefault(word.lower(), word)
    return " OR ".join(f'"{word}"' for word in words.values())
