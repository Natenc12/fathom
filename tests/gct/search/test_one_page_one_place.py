"""One long page must not crowd other pages out of what Claude is shown (#334).

Two rules: a page takes at most one of the places combined search hands over, and keyword search
judges how rare a word is by the pages that hold it, so a page cut into several overlapping
passages counts once.
"""

from __future__ import annotations

import hashlib
import sqlite3
from collections.abc import Iterator, Sequence
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pytest

from gct.contracts import RetrievedChunk
from gct.eval.questions import load_questions
from gct.eval.runner import load_course
from gct.ingest.parse import ParsedUnit
from gct.library import Library
from gct.search import keyword, model
from gct.search.combined import find
from gct.search.passages import class_passages

SYNTHETIC = Path(__file__).resolve().parents[3] / "eval" / "synthetic"
COURSE = load_course(SYNTHETIC / "course")
QUESTIONS = [
    *load_questions(SYNTHETIC / "questions.jsonl"),
    *load_questions(SYNTHETIC / "search_questions.jsonl"),
]


class Counting:
    """A stand-in model: each word adds to one of its numbers."""

    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
        result = np.zeros((len(texts), model.DIMENSIONS), dtype=np.float32)
        for row, text in enumerate(texts):
            for word in text.lower().split():
                result[row, hashlib.sha256(word.encode()).digest()[0]] += 1.0
            result[row] /= max(float(np.linalg.norm(result[row])), 1e-12)
        return result


def missing() -> Counting:
    raise model.ModelMissingError("The search model is not at /nowhere.")


LOADERS = pytest.mark.parametrize(
    "load_model", [missing, Counting], ids=["keyword fallback", "with a model"]
)


@pytest.fixture
def library(tmp_path: Path) -> Iterator[Library]:
    with Library(tmp_path / "course.sqlite3") as opened:
        yield opened


def save(library: Library, class_id: str, filename: str, pages: list[str]) -> str:
    units = [ParsedUnit(text, filename, number) for number, text in enumerate(pages, start=1)]
    original = f"%PDF {filename} {pages!r}".encode()
    return library.save_document(class_id, filename, original, len(pages), units).document.id


def places(chunks: list[RetrievedChunk]) -> list[tuple[str, int]]:
    return [(chunk.file, chunk.page_or_slide) for chunk in chunks]


def long_page(words: dict[int, str], length: int = 600) -> str:
    """`length` filler words, with the given words put in at the given places."""
    return " ".join(words.get(n, f"filler{n % 37}") for n in range(length))


AQUIFER_EVERYWHERE = long_page({n: "aquifer" for n in range(0, 600, 3)})


@LOADERS
def test_a_long_page_takes_one_place_and_the_short_pages_get_the_rest(library, load_model):
    class_id = library.create_class("Hydrology").id
    save(library, class_id, "reader.pdf", [AQUIFER_EVERYWHERE])
    save(library, class_id, "notes.pdf", ["An aquifer stores water.", "Each aquifer recharges."])

    found = find(library, class_id, "What is an aquifer?", k=3, load_model=load_model).passages

    assert len(class_passages(library, class_id, document_id=None, model=None, dimensions=0)) == 5
    assert sorted(places(found)) == [("notes.pdf", 1), ("notes.pdf", 2), ("reader.pdf", 1)]


@LOADERS
def test_with_fewer_pages_than_places_each_page_still_comes_once(library, load_model):
    class_id = library.create_class("Hydrology").id
    save(library, class_id, "reader.pdf", [AQUIFER_EVERYWHERE])
    save(library, class_id, "notes.pdf", ["An aquifer stores water."])

    found = find(library, class_id, "What is an aquifer?", k=5, load_model=load_model).passages

    assert sorted(places(found)) == [("notes.pdf", 1), ("reader.pdf", 1)]


@LOADERS
def test_one_page_number_in_two_documents_is_two_pages(library, load_model):
    class_id = library.create_class("Hydrology").id
    save(library, class_id, "notes.pdf", ["An aquifer stores water."])
    library.save_document(
        class_id,
        "notes.pdf",
        b"%PDF a second notes.pdf",
        1,
        [ParsedUnit("An aquifer stores water.", "notes.pdf", 1)],
    )

    found = find(library, class_id, "What is an aquifer?", k=5, load_model=load_model).passages

    assert places(found) == [("notes.pdf", 1), ("notes.pdf", 1)]


@LOADERS
def test_no_practice_question_is_handed_two_passages_from_one_page(library, load_model):
    crowded: dict[str, list[tuple[str, int]]] = {}
    for slug in ("his-140", "hyd-210"):
        class_id = library.create_class(slug).id
        for course_file in COURSE:
            if course_file.class_slug == slug:
                library.save_document(
                    class_id,
                    course_file.file,
                    course_file.original(),
                    len(course_file.pages),
                    course_file.units(),
                )
        for q in QUESTIONS:
            if q.class_slug == slug:
                shown = places(find(library, class_id, q.question, load_model=load_model).passages)
                if len(set(shown)) != len(shown):
                    crowded[q.id] = shown

    assert crowded == {}


def council_page(*, spread: bool) -> str:
    """A 600-word page cut into three passages. "council" is in one of them, or in all three."""
    others = {330: "council", 550: "council"} if spread else {330: "meeting", 550: "meeting"}
    return long_page({100: "council", **others})


def short_page_score(library: Library, *, spread: bool) -> float:
    class_id = library.create_class(f"History {spread}").id
    save(library, class_id, "reader.pdf", [council_page(spread=spread)])
    save(
        library,
        class_id,
        "lecture.pdf",
        [
            "The council met each spring.",
            "Merchants paid harbour dues.",
            "The fleet sailed in autumn.",
            "Amberwool was traded inland.",
        ],
    )
    (passage,) = [
        c for c in keyword.search(library, class_id, "council", k=10) if c.file == "lecture.pdf"
    ]
    return passage.score


def test_a_page_cut_into_several_passages_counts_once_for_word_rarity(library):
    counted_once = short_page_score(library, spread=False)
    in_every_passage = short_page_score(library, spread=True)

    assert in_every_passage == pytest.approx(counted_once, rel=1e-12)


def fts5_bm25(texts: list[str], question: str) -> list[tuple[int, float]]:
    """What SQLite's own bm25() gives, for a class where every page is one passage."""
    index = sqlite3.connect(":memory:")
    index.execute("CREATE VIRTUAL TABLE t USING fts5 (search_text, tokenize = 'porter unicode61')")
    index.executemany("INSERT INTO t (rowid, search_text) VALUES (?, ?)", enumerate(texts))
    rows = index.execute(
        "SELECT rowid, bm25(t) FROM t WHERE t MATCH ? ORDER BY bm25(t), rowid",
        (" OR ".join(f'"{word}"' for word in keyword._words(question)),),
    ).fetchall()
    index.close()
    return [(rowid, -score) for rowid, score in rows]


@pytest.mark.parametrize("slug", ["his-140", "hyd-210"])
def test_where_every_page_is_one_passage_scores_are_sqlites_own_bm25(library, slug):
    class_id = library.create_class(slug).id
    for course_file in COURSE:
        if course_file.class_slug == slug and course_file.file not in {
            "Lecture 11 Snowmelt.pdf",
            "Reader Harbour Book.pdf",
        }:
            library.save_document(
                class_id,
                course_file.file,
                course_file.original(),
                len(course_file.pages),
                course_file.units(),
            )
    passages = class_passages(library, class_id, document_id=None, model=None, dimensions=0)
    assert len({(p.document_id, p.page_or_slide) for p in passages}) == len(passages)

    for q in QUESTIONS:
        if q.class_slug == slug:
            ours = keyword.rank(passages, q.question)
            sqlites = fts5_bm25([p.search_text for p in passages], q.question)
            assert [n for n, _ in ours] == [n for n, _ in sqlites], q.id
            assert [s for _, s in ours] == pytest.approx([s for _, s in sqlites], rel=1e-9), q.id
