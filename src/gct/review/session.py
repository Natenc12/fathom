from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime

from gct.library import Library, ReviewQuestion
from gct.providers.base import Generation
from gct.review.check import Outcome, Unchecked, check
from gct.review.schedule import DAILY_QUESTIONS, after_missed, after_remembered
from gct.review.write import Unwritten, write

SPARE_PASSAGES = 4


@dataclass(frozen=True)
class Started:
    questions: list[ReviewQuestion]
    total: int
    trouble: str | None


@dataclass(frozen=True)
class Next:
    question: ReviewQuestion | None
    trouble: str | None


@dataclass(frozen=True)
class Result:
    outcome: Outcome
    quote: str
    streak: int
    due_on: date


@dataclass(frozen=True)
class Added:
    question: ReviewQuestion | None
    created: bool
    trouble: str | None


def _write_one(
    library: Library,
    class_id: str,
    generator: Generation,
    written_by: str,
    today: date,
) -> Next:
    trouble: str | None = None
    for passage in library.passages_to_ask_about(class_id, SPARE_PASSAGES + 1):
        drafted = write(passage.text, generator)
        if isinstance(drafted, Unwritten):
            trouble = drafted.reason
            continue
        saved, created = library.add_review_question(
            class_id,
            passage.id,
            question=drafted.question,
            reference=drafted.reference,
            written_by=written_by,
            source="pages",
            today=today,
        )
        if created:
            return Next(saved, None)
    return Next(None, trouble)


def start(
    library: Library,
    class_id: str,
    generator: Generation,
    written_by: str,
    today: date,
    daily: int = DAILY_QUESTIONS,
) -> Started:
    questions = library.due_review_questions(class_id, today, daily)
    trouble: str | None = None
    if not questions:
        first = _write_one(library, class_id, generator, written_by, today)
        trouble = first.trouble
        if first.question is not None:
            questions.append(first.question)
    askable = len(library.passages_to_ask_about(class_id, daily - len(questions)))
    total = min(daily, len(questions) + askable) if questions else 0
    return Started(questions, total, None if questions else trouble)


def more(
    library: Library,
    class_id: str,
    generator: Generation,
    written_by: str,
    today: date,
) -> Next:
    return _write_one(library, class_id, generator, written_by, today)


def add(
    library: Library,
    class_id: str,
    passage_id: str,
    generator: Generation,
    written_by: str,
    source: str,
    today: date,
) -> Added:
    passage = library.passage(class_id, passage_id)
    drafted = write(passage.text, generator)
    if isinstance(drafted, Unwritten):
        return Added(None, False, drafted.reason)
    saved, created = library.add_review_question(
        class_id,
        passage_id,
        question=drafted.question,
        reference=drafted.reference,
        written_by=written_by,
        source=source,
        today=today,
    )
    return Added(saved, created, None)


def answer(
    library: Library,
    class_id: str,
    question_id: int,
    given: str,
    generator: Generation,
    now: datetime,
) -> Result | Unchecked:
    asked = library.review_question(class_id, question_id)
    passage = library.passage(class_id, asked.passage_id)
    verdict = check(passage.text, asked.question, asked.reference, given, generator)
    if isinstance(verdict, Unchecked):
        return verdict
    today = now.astimezone().date()
    streak, due_on = (
        after_remembered(asked.streak, today)
        if verdict.outcome == "remembered"
        else after_missed(today)
    )
    library.record_review(
        class_id,
        question_id,
        outcome=verdict.outcome,
        given=given.strip(),
        answered_at=now,
        streak=streak,
        due_on=due_on,
    )
    return Result(verdict.outcome, verdict.quote, streak, due_on)
