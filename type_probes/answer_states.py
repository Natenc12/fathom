"""Answers that must not type-check (#193).

Each line builds or reads an answer the product must never hold, and carries the one mypy error
that refuses it. mypy runs with warn_unused_ignores, so if a change to the answer types lets any
line through, its ignore goes unused and the merge check fails. Nothing here is ever run.
"""

from __future__ import annotations

from gct.grounder.answer import (
    Citation,
    Coverage,
    Failed,
    Grounded,
    GrounderError,
    IntegrityFlagged,
    Partial,
    Refusal,
)

CITATION = Citation(label="S1", file="lecture.pdf", page_or_slide=1, chunk_id="chunk-1")
COMPLETE = Coverage(complete=True, gaps=[])


def an_error_without_an_error_object() -> None:
    Failed()  # type: ignore[call-arg]


def an_error_with_prose() -> None:
    Failed(GrounderError("search_failed", "x"), answer_prose="An answer [S1].")  # type: ignore[call-arg]


def an_error_of_a_kind_that_does_not_exist() -> None:
    GrounderError("no_such_kind", "x")  # type: ignore[arg-type]


def a_refusal_with_citations() -> None:
    Refusal(coverage=COMPLETE, citations=[CITATION])  # type: ignore[call-arg]


def a_refusal_with_prose() -> None:
    Refusal(coverage=COMPLETE, answer_prose="An answer [S1].")  # type: ignore[call-arg]


def a_refusal_with_an_error() -> None:
    Refusal(coverage=COMPLETE, error=GrounderError("search_failed", "x"))  # type: ignore[call-arg]


def a_grounded_answer_with_no_prose() -> None:
    Grounded(answer_prose=None, citations=[CITATION], coverage=COMPLETE)  # type: ignore[arg-type]


def a_partial_answer_with_an_error() -> None:
    Partial(
        answer_prose="An answer [S1].",
        citations=[CITATION],
        coverage=COMPLETE,
        error=GrounderError("search_failed", "x"),  # type: ignore[call-arg]
    )


def a_flagged_answer_with_no_reasons_object() -> None:
    IntegrityFlagged(answer_prose=None, citations=[], coverage=COMPLETE)  # type: ignore[call-arg]


def reading_an_errors_citations(failed: Failed) -> list[Citation]:
    return failed.citations  # type: ignore[attr-defined]


def reading_a_refusals_prose(refusal: Refusal) -> str | None:
    return refusal.answer_prose  # type: ignore[attr-defined]
