"""Practice pages long enough to be cut into several passages (#258).

Before #258 every practice page was shorter than one passage, so a change to how pages are cut
sent the model exactly the same text for every practice question. These tests hold the long pages
to the shape #258 decided: three pages of 400 to 700 words, a question whose fact sits in the
middle of one passage, one whose fact sits inside the overlap of two, and a refusal whose
near-miss wording sits on a long page.
"""

from __future__ import annotations

import functools
import json
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path

import pytest

import gct.library.store
from gct.eval.questions import load_questions
from gct.eval.runner import ask_each, load_course, search_all
from gct.ingest.chunk import (
    CHUNK_OVERLAP_WORDS,
    CHUNK_SIZE_WORDS,
    _word_windows,
    chunk_units,
)
from gct.providers.base import Message
from gct.providers.standin import StandInGeneration

SYNTHETIC = Path(__file__).resolve().parents[3] / "eval" / "synthetic"
TABLE = json.loads((SYNTHETIC / "facts.json").read_text(encoding="utf-8"))
FACTS = {fact["id"]: fact for fact in TABLE["facts"]}
COURSE = load_course(SYNTHETIC / "course")
QUESTIONS = load_questions(SYNTHETIC / "questions.jsonl")
PAGES = {(f.file, n): text for f in COURSE for n, text in enumerate(f.pages, start=1)}
LONG_PAGE_QUESTIONS = {"s041", "s042", "r031"}


def passages_per_page() -> dict[tuple[str, int], int]:
    counts: dict[tuple[str, int], int] = {}
    for chunk in chunk_units([unit for f in COURSE for unit in f.units()]):
        key = (chunk.file, chunk.page_or_slide)
        counts[key] = counts.get(key, 0) + 1
    return counts


def windows_holding(fact_id: str) -> tuple[list[int], list[int]]:
    """Which of its page's passages hold the whole fact, and which hold any word of it."""
    fact = FACTS[fact_id]
    words = PAGES[(fact["file"], fact["page"])].split()
    said = fact["statement"].split()
    start = next(i for i in range(len(words)) if words[i : i + len(said)] == said)
    end = start + len(said)
    windows = _word_windows(len(words), CHUNK_SIZE_WORDS, CHUNK_OVERLAP_WORDS)
    whole = [n for n, (lo, hi) in enumerate(windows) if lo <= start and end <= hi]
    touched = [n for n, (lo, hi) in enumerate(windows) if lo < end and start < hi]
    return whole, touched


def test_three_pages_are_cut_into_two_or_more_passages_at_todays_settings():
    cut = {page for page, n in passages_per_page().items() if n >= 2}

    assert (CHUNK_SIZE_WORDS, CHUNK_OVERLAP_WORDS) == (250, 40)
    assert cut == {
        ("Lecture 11 Snowmelt.pdf", 1),
        ("Lecture 11 Snowmelt.pdf", 2),
        ("Reader Harbour Book.pdf", 1),
    }
    for page in cut:
        assert 400 <= len(PAGES[page].split()) <= 700, page


def test_s041_asks_about_a_fact_in_the_middle_of_one_passage():
    question = next(q for q in QUESTIONS if q.id == "s041")
    whole, touched = windows_holding("F080")

    assert [(s.file, s.page_or_slide) for s in question.expected_sources] == [
        ("Lecture 11 Snowmelt.pdf", 1)
    ]
    assert whole == touched == [1]


def test_s042_asks_about_a_fact_inside_the_overlap_of_two_passages():
    question = next(q for q in QUESTIONS if q.id == "s042")
    whole, touched = windows_holding("F081")

    assert [(s.file, s.page_or_slide) for s in question.expected_sources] == [
        ("Lecture 11 Snowmelt.pdf", 2)
    ]
    assert whole == touched == [0, 1]


def test_r031_is_a_refusal_whose_near_miss_is_on_a_long_page():
    question = next(q for q in QUESTIONS if q.id == "r031")
    found = search_all(COURSE, [question])["r031"]

    assert question.expectation == "refuse"
    assert (found[0].file, found[0].page_or_slide) == ("Reader Harbour Book.pdf", 1)
    assert "mooring fee" in found[0].text


class SentToTheModel:
    """Plays the stand-in for every question and keeps every message it was sent, by question."""

    def __init__(self) -> None:
        self.sent: dict[str, list[tuple[Message, ...]]] = {}

    @contextmanager
    def question(self, question_id: str) -> Iterator[StandInGeneration]:
        sent = self.sent.setdefault(question_id, [])

        class Keeping(StandInGeneration):
            def generate(self, messages: Sequence[Message]) -> str:
                sent.append(tuple(dict(m) for m in messages))
                return super().generate(messages)

        yield Keeping()


def sent_with(monkeypatch: pytest.MonkeyPatch, size: int) -> dict[str, list[tuple[Message, ...]]]:
    with monkeypatch.context() as patch:
        cut = functools.partial(chunk_units, size=size, overlap=CHUNK_OVERLAP_WORDS)
        patch.setattr(gct.library.store, "chunk_units", cut)
        models = SentToTheModel()
        for asked in ask_each(COURSE, QUESTIONS, generator=models):
            assert not asked.replay_misses
        return models.sent


@pytest.mark.usefixtures("search_model")
def test_cutting_passages_at_120_words_instead_of_250_changes_what_is_sent(monkeypatch):
    at_250 = sent_with(monkeypatch, 250)
    at_120 = sent_with(monkeypatch, 120)

    changed = {q for q in at_250 if at_250[q] != at_120[q]}

    assert set(at_250) == set(at_120) == {q.id for q in QUESTIONS}
    assert LONG_PAGE_QUESTIONS <= changed
