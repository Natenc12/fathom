"""Search-only questions in other words, and how keyword search does on them (issue #283).

No model is asked and no recording is read: each test only saves the synthetic course into a
temporary library and runs search. A question counts as FOUND when its expected page is among the
passages search returns (`retrieval_hit`, top `DEFAULT_K`).

Search by meaning (#282) runs through the same `found` with its own search function. It is better
only if it finds every existing question keyword search finds, and more of the new ones.
"""

from __future__ import annotations

import sqlite3
from collections import Counter
from pathlib import Path

from gct.contracts import RetrievedChunk
from gct.eval.questions import EvalQuestion, load_questions
from gct.eval.runner import Search, load_course, search_all
from gct.eval.scoring import expected_placement, retrieval_hit
from gct.library import Library
from gct.search.combined import find
from gct.search.keyword import _words
from gct.search.keyword import search as keyword_search

SYNTHETIC = Path(__file__).resolve().parents[3] / "eval" / "synthetic"
COURSE = load_course(SYNTHETIC / "course")
EXISTING = [q for q in load_questions(SYNTHETIC / "questions.jsonl") if q.expected_sources]
NEW = load_questions(SYNTHETIC / "search_questions.jsonl")
PAGES = {(f.file, n): text for f in COURSE for n, text in enumerate(f.pages, start=1)}

PINNED = (
    "Keyword search's result on these questions changed. If search changed on purpose, update "
    "the pin and eval/FINDINGS.md in the same pull request and say why."
)


def combined_search(
    library: Library, class_id: str, question: str, *, k: int
) -> list[RetrievedChunk]:
    return find(library, class_id, question, k=k).passages


def found(questions: list[EvalQuestion], search: Search = keyword_search) -> set[str]:
    passages = search_all(COURSE, questions, search=search)
    return {q.id for q in questions if retrieval_hit(q.expected_sources, passages[q.id])}


def test_there_are_20_new_questions_10_per_class_each_on_a_real_page():
    assert len(NEW) == 20
    assert Counter(q.class_slug for q in NEW) == {"his-140": 10, "hyd-210": 10}
    assert len({q.id for q in NEW}) == 20
    assert not {q.id for q in NEW} & {q.id for q in EXISTING}
    for q in NEW:
        assert q.suites == ["search"] and q.expectation == "answer"
        assert q.expected_sources
        for source in q.expected_sources:
            assert (source.file, source.page_or_slide) in PAGES, q.id


def shared_search_words(question: EvalQuestion) -> list[str]:
    """The question's search words that also occur on its expected page, read the way the index
    reads them (same tokenizer, same stemming), so "lecturer" counts as "Lecture"."""
    db = sqlite3.connect(":memory:")
    db.execute("CREATE VIRTUAL TABLE page USING fts5 (text, tokenize = 'porter unicode61')")
    for source in question.expected_sources:
        db.execute("INSERT INTO page VALUES (?)", (PAGES[(source.file, source.page_or_slide)],))
    words = [f'"{word}"' for word in _words(question.question)]
    return [
        w for w in words if db.execute("SELECT 1 FROM page WHERE page MATCH ?", (w,)).fetchone()
    ]


def test_no_new_question_shares_a_search_word_with_its_expected_page():
    shared = {q.id: words for q in NEW if (words := shared_search_words(q))}
    assert shared == {}


def test_the_word_check_catches_a_shared_stem():
    question = EvalQuestion(
        id="x",
        question="What does the lecturer think?",
        class_slug="his-140",
        expectation="answer",
        expected_sources=next(q for q in NEW if q.id == "w008").expected_sources,
        answer_notes="",
        suites=["search"],
        tags=[],
        added="",
    )
    assert shared_search_words(question) == ['"lecturer"']


def test_keyword_search_ranks_every_existing_question_first_but_s033():
    assert len(EXISTING) == 72
    passages = search_all(COURSE, EXISTING)
    ranks = {q.id: expected_placement(q.expected_sources, passages[q.id]).rank for q in EXISTING}
    assert Counter(ranks.values()) == {1: 71, 3: 1}, PINNED
    assert ranks["s033"] == 3, PINNED


def test_keyword_search_finds_none_of_the_new_questions():
    assert found(NEW) == set(), PINNED


def test_found_runs_the_search_it_is_handed():
    def nothing(library: Library, class_id: str, question: str, *, k: int) -> list[RetrievedChunk]:
        return []

    assert found(EXISTING, nothing) == set()


def test_needs_the_model_search_by_meaning_finds_every_question_keyword_search_finds(
    search_model,
):
    assert found(EXISTING, keyword_search) == {q.id for q in EXISTING}
    assert found(EXISTING, combined_search) == {q.id for q in EXISTING}


def test_needs_the_model_search_by_meaning_finds_more_new_questions_than_keyword_search(
    search_model,
):
    by_keyword = found(NEW, keyword_search)
    by_meaning = found(NEW, combined_search)

    assert by_keyword <= by_meaning
    assert len(by_meaning) == 13, PINNED.replace("Keyword search", "Search")
