from __future__ import annotations

import math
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

_CONTRACTION = re.compile(
    r"\b(?![A-Z]{2,}['\u2019][a-z])(?i:"
    r"(?:ai|are|ca|could|did|do|does|had|has|have|is|might|must|need|sha|should|was|were|wo|would)"
    r"n['\u2019]t"
    r"|(?:he|here|how|i|it|let|she|that|there|they|we|what|when|where|who|why|you)"
    r"['\u2019](?:d|ll|m|re|s|ve)"
    r"|(?:could|might|must|should|would)['\u2019]ve"
    r")\b"
)

_K1 = 1.2
_B = 0.75
_LEAST_RARITY = 1e-6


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
    words = _words(question)
    if not words or not passages:
        return []
    index = sqlite3.connect(":memory:")
    try:
        index.execute(
            "CREATE VIRTUAL TABLE class_index "
            "USING fts5 (search_text, tokenize = 'porter unicode61')"
        )
        index.execute("CREATE VIRTUAL TABLE class_tokens USING fts5vocab (class_index, instance)")
        index.execute("CREATE VIRTUAL TABLE asked USING fts5 (word, tokenize = 'porter unicode61')")
        index.execute("CREATE VIRTUAL TABLE asked_tokens USING fts5vocab (asked, instance)")
        index.executemany(
            "INSERT INTO class_index (rowid, search_text) VALUES (?, ?)",
            [(number, passage.search_text) for number, passage in enumerate(passages)],
        )
        index.executemany("INSERT INTO asked (rowid, word) VALUES (?, ?)", list(enumerate(words)))
        lengths = dict(index.execute("SELECT doc, count(*) FROM class_tokens GROUP BY doc"))
        counts = [_occurrences(index, number) for number in range(len(words))]
    except sqlite3.Error as exc:
        raise LibraryError(
            "The class could not be searched; try again, and run a check if it keeps happening."
        ) from exc
    finally:
        index.close()

    pages = len({passage.page for passage in passages})
    average = sum(lengths.values()) / len(passages)
    rarities = [_rarity(pages, len({passages[n].page for n in count})) for count in counts]
    scores: dict[int, float] = {}
    for number in sorted({n for count in counts for n in count}):
        squeeze = _K1 * (1 - _B + _B * lengths[number] / average)
        score = 0.0
        for rarity, count in zip(rarities, counts, strict=True):
            found = float(count.get(number, 0))
            score += rarity * ((found * (_K1 + 1.0)) / (found + squeeze))
        scores[number] = score
    return [
        (number, scores[number])
        for number in sorted(scores, key=lambda n: (-scores[n], n))
        if document_id is None or passages[number].document_id == document_id
    ]


def _occurrences(index: sqlite3.Connection, word_number: int) -> dict[int, int]:
    terms = [
        term
        for (term,) in index.execute(
            "SELECT term FROM asked_tokens WHERE doc = ? ORDER BY offset", (word_number,)
        )
    ]
    if not terms:
        return {}
    places = [
        set(index.execute("SELECT doc, offset FROM class_tokens WHERE term = ?", (term,)))
        for term in terms
    ]
    found: dict[int, int] = {}
    for doc, offset in places[0]:
        if all((doc, offset + step) in places[step] for step in range(1, len(terms))):
            found[doc] = found.get(doc, 0) + 1
    return found


def _rarity(pages: int, pages_with_word: int) -> float:
    rarity = math.log((pages - pages_with_word + 0.5) / (pages_with_word + 0.5))
    return rarity if rarity > 0.0 else _LEAST_RARITY


def has_words(question: str) -> bool:
    return bool(_WORD.search(comparable(question)))


def _expression(question: str) -> str:
    return " OR ".join(f'"{word}"' for word in _words(question))


def _words(question: str) -> list[str]:
    words: dict[str, str] = {}
    for word in _WORD.findall(_CONTRACTION.sub(" ", comparable(question))):
        if word.lower() not in _STOP_WORDS or (len(word) > 1 and word.isupper()):
            words.setdefault(word.lower(), word)
    return list(words.values())
