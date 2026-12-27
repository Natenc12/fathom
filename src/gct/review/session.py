from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime

from gct.library import Library, Passage, ReviewQuestion, ReviewScope
from gct.providers.base import Generation, TransientGenerationError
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


def _askable(
    library: Library,
    class_id: str,
    limit: int,
    declined: set[str],
    scope: ReviewScope | None = None,
) -> list[Passage]:
    found = library.passages_to_ask_about(class_id, limit + len(declined), scope)
    return [each for each in found if each.id not in declined][:limit]


def size(
    library: Library,
    class_id: str,
    due: int,
    declined: set[str],
    daily: int = DAILY_QUESTIONS,
    scope: ReviewScope | None = None,
) -> int:
    left = library.passages_left_to_ask_about(class_id, daily, declined, scope)
    return min(daily, due + left)


def _write_one(
    library: Library,
    class_id: str,
    generator: Generation,
    written_by: str,
    today: date,
    declined: set[str],
    scope: ReviewScope | None = None,
) -> Next:
    trouble: str | None = None
    for passage in _askable(library, class_id, SPARE_PASSAGES + 1, declined, scope):
        drafted = write(passage.text, generator)
        if isinstance(drafted, Unwritten):
            if drafted.busy:
                raise TransientGenerationError(drafted.reason)
            declined.add(passage.id)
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
    declined: set[str] | None = None,
    daily: int = DAILY_QUESTIONS,
    scope: ReviewScope | None = None,
) -> Started:
    declined = set() if declined is None else declined
    questions = library.due_review_questions(class_id, today, daily, scope)
    trouble: str | None = None
    if not questions:
        first = _write_one(library, class_id, generator, written_by, today, declined, scope)
        trouble = first.trouble
        if first.question is not None:
            questions.append(first.question)
    total = size(library, class_id, len(questions), declined, daily, scope) if questions else 0
    return Started(questions, total, None if questions else trouble)


def more(
    library: Library,
    class_id: str,
    generator: Generation,
    written_by: str,
    today: date,
    declined: set[str] | None = None,
    scope: ReviewScope | None = None,
) -> Next:
    declined = set() if declined is None else declined
    return _write_one(library, class_id, generator, written_by, today, declined, scope)


def add(
    library: Library,
    class_id: str,
    passage_id: str,
    generator: Generation,
    written_by: str,
    source: str,
    today: date,
) -> Added:
    existing = library.review_question_on(class_id, passage_id)
    if existing is not None:
        return Added(existing, False, None)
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


def _saved(answered: ReviewQuestion) -> Result:
    outcome: Outcome = "remembered" if answered.streak else "missed"
    return Result(outcome, answered.reference, answered.streak, answered.due_on)


def answer(
    library: Library,
    class_id: str,
    question_id: int,
    given: str,
    generator: Generation,
    now: datetime,
) -> Result | Unchecked:
    last = library.last_review_attempt(question_id)
    asked = library.review_question(class_id, question_id)
    today = now.astimezone().date()
    if last is not None and asked.due_on > today and (asked.streak or last.given == given.strip()):
        return _saved(asked)
    passage = library.passage(class_id, asked.passage_id)
    verdict = check(passage.text, asked.question, asked.reference, given, generator)
    if isinstance(verdict, Unchecked):
        return verdict
    while True:
        streak, due_on = (
            after_remembered(asked.streak, today)
            if verdict.outcome == "remembered"
            else after_missed(today)
        )
        counted = library.record_review(
            class_id,
            question_id,
            after=last,
            outcome=verdict.outcome,
            given=given.strip(),
            answered_at=now,
            streak=streak,
            due_on=due_on,
        )
        if counted:
            return Result(verdict.outcome, verdict.quote, streak, due_on)
        last = library.last_review_attempt(question_id)
        asked = library.review_question(class_id, question_id)
        if asked.streak or last is None or last.given == given.strip():
            return _saved(asked)
