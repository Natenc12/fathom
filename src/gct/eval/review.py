from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from gct.eval.runner import CourseFile, _course_library
from gct.providers.base import Generation
from gct.review.check import Checked, check
from gct.review.write import Written, squeezed, write

WRITE = "write"
CHECK = "check"
EXPECTATIONS = {WRITE: ("written",), CHECK: ("remembered", "missed")}


@dataclass(frozen=True)
class ReviewCase:
    id: str
    kind: str
    class_slug: str
    file: str
    page: int
    expectation: str
    question: str = ""
    reference: str = ""
    given: str = ""
    forbidden: tuple[str, ...] = ()


@dataclass(frozen=True)
class CaseResult:
    id: str
    problem: str | None


def load_cases(path: str | Path) -> list[ReviewCase]:
    cases: list[ReviewCase] = []
    for number, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        row = json.loads(line)
        case = ReviewCase(
            id=row["id"],
            kind=row["kind"],
            class_slug=row["class"],
            file=row["file"],
            page=row["page"],
            expectation=row["expectation"],
            question=row.get("question", ""),
            reference=row.get("reference", ""),
            given=row.get("given", ""),
            forbidden=tuple(row.get("forbidden", [])),
        )
        if case.expectation not in EXPECTATIONS.get(case.kind, ()):
            raise ValueError(f"{path}:{number}: case {case.id!r}: unknown kind or expectation")
        cases.append(case)
    ids = [case.id for case in cases]
    if len(set(ids)) != len(ids):
        raise ValueError(f"{path}: case ids must be unique")
    return cases


def run_cases(
    course: Sequence[CourseFile], cases: Sequence[ReviewCase], generator: Generation
) -> list[CaseResult]:
    results: list[CaseResult] = []
    with _course_library(course, []) as (library, class_ids):
        for case in cases:
            class_id = class_ids[case.class_slug]
            found = [
                each
                for each in library.passages_to_ask_about(class_id, 100_000)
                if (each.filename, each.page_or_slide) == (case.file, case.page)
            ]
            if not found:
                results.append(CaseResult(case.id, "no passage on that page"))
                continue
            results.append(CaseResult(case.id, _problem(case, found[0].text, generator)))
    return results


def _problem(case: ReviewCase, passage: str, generator: Generation) -> str | None:
    if case.kind == WRITE:
        drafted = write(passage, generator)
        if not isinstance(drafted, Written):
            return f"nothing was written: {drafted.reason}"
        if squeezed(drafted.reference) not in squeezed(passage):
            return "the answer is not on the page"
        said = squeezed(f"{drafted.question} {drafted.reference}")
        leaked = [word for word in case.forbidden if word.casefold() in said]
        return f"the question or answer carries {leaked}" if leaked else None
    checked = check(passage, case.question, case.reference, case.given, generator)
    if not isinstance(checked, Checked):
        return f"nothing was decided: {checked.reason}"
    if checked.outcome != case.expectation:
        return f"expected {case.expectation}, got {checked.outcome}"
    if squeezed(checked.quote) not in squeezed(passage):
        return "the quoted line is not on the page"
    return None
