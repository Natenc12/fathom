from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

EXPECTATION_ANSWER = "answer"
EXPECTATION_REFUSE = "refuse"
EXPECTATION_PARTIAL = "partial"
EXPECTATIONS = frozenset({EXPECTATION_ANSWER, EXPECTATION_REFUSE, EXPECTATION_PARTIAL})

_REQUIRED_KEYS = (
    "id",
    "question",
    "class",
    "expectation",
    "expected_sources",
    "answer_notes",
    "suites",
    "tags",
    "added",
)


@dataclass(frozen=True)
class ExpectedSource:
    file: str
    page_or_slide: int


@dataclass(frozen=True)
class EvalQuestion:
    id: str
    question: str
    class_slug: str
    expectation: str
    expected_sources: list[ExpectedSource]
    answer_notes: str
    suites: list[str]
    tags: list[str]
    added: str
    required: list[str] = field(default_factory=list)
    forbidden: list[str] = field(default_factory=list)


def _fail(path: Path, lineno: int, qid: object, problem: str) -> ValueError:
    label = qid if isinstance(qid, str) and qid else "<unknown>"
    return ValueError(f"{path}:{lineno}: question {label!r}: {problem}")


def _parse_expected_sources(
    raw: object, path: Path, lineno: int, qid: object
) -> list[ExpectedSource]:
    if not isinstance(raw, list):
        raise _fail(
            path, lineno, qid, f"'expected_sources' must be a list, got {type(raw).__name__}"
        )

    sources: list[ExpectedSource] = []
    for position, entry in enumerate(raw):
        if not isinstance(entry, dict):
            raise _fail(path, lineno, qid, f"expected_sources[{position}] must be an object")
        if "file" not in entry or "page_or_slide" not in entry:
            raise _fail(
                path,
                lineno,
                qid,
                f"expected_sources[{position}] needs both 'file' and 'page_or_slide'",
            )
        page = entry["page_or_slide"]
        if isinstance(page, bool) or not isinstance(page, int):
            raise _fail(
                path,
                lineno,
                qid,
                f"expected_sources[{position}].page_or_slide must be an int, got {page!r}",
            )
        sources.append(ExpectedSource(file=str(entry["file"]), page_or_slide=page))
    return sources


def _parse_str_list(raw: object, field: str, path: Path, lineno: int, qid: object) -> list[str]:
    if not isinstance(raw, list) or any(not isinstance(item, str) for item in raw):
        raise _fail(path, lineno, qid, f"'{field}' must be a list of strings, got {raw!r}")
    return list(raw)


def load_questions(path: str | Path, *, suite: str | None = None) -> list[EvalQuestion]:
    path = Path(path)
    questions: list[EvalQuestion] = []

    for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue

        try:
            row = json.loads(line)
        except json.JSONDecodeError as err:
            raise _fail(path, lineno, None, f"not valid JSON: {err}") from err

        if not isinstance(row, dict):
            raise _fail(path, lineno, None, f"must be a JSON object, got {type(row).__name__}")

        qid = row.get("id")
        missing = [key for key in _REQUIRED_KEYS if key not in row]
        if missing:
            raise _fail(path, lineno, qid, f"missing required field(s): {', '.join(missing)}")

        expectation = row["expectation"]
        if not isinstance(expectation, str) or expectation not in EXPECTATIONS:
            raise _fail(
                path,
                lineno,
                qid,
                f"'expectation' must be one of {sorted(EXPECTATIONS)}, got {expectation!r}",
            )

        question = EvalQuestion(
            id=str(row["id"]),
            question=str(row["question"]),
            class_slug=str(row["class"]),
            expectation=expectation,
            expected_sources=_parse_expected_sources(row["expected_sources"], path, lineno, qid),
            answer_notes=str(row["answer_notes"]),
            suites=_parse_str_list(row["suites"], "suites", path, lineno, qid),
            tags=_parse_str_list(row["tags"], "tags", path, lineno, qid),
            added=str(row["added"]),
            required=_parse_str_list(row.get("required", []), "required", path, lineno, qid),
            forbidden=_parse_str_list(row.get("forbidden", []), "forbidden", path, lineno, qid),
        )

        if suite is None or suite in question.suites:
            questions.append(question)

    return questions
