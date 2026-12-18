from __future__ import annotations

import json
import tempfile
from collections.abc import Iterator, Mapping, Sequence
from contextlib import AbstractContextManager, contextmanager, nullcontext
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol, assert_never, runtime_checkable

from gct.contracts import AskResult, ExampleAsked, RetrievedChunk
from gct.eval.questions import EvalQuestion
from gct.eval.scoring import (
    AnswerAttribution,
    AttributionTotals,
    EvalMetrics,
    EvalRecord,
    Outcome,
    StringCheck,
    aggregate_attribution,
    check_strings,
    citation_hit,
    compute_metrics,
    measure_attribution,
    retrieval_hit,
    score_state,
)
from gct.grounder.answer import (
    Citation,
    Failed,
    Grounded,
    GrounderState,
    IntegrityFlagged,
    Partial,
    Refusal,
)
from gct.ingest.parse import ParsedUnit
from gct.library import Library
from gct.library.ask import ask, ask_example
from gct.providers.base import Generation, Message
from gct.providers.replay import ReplayMiss
from gct.search import DEFAULT_K
from gct.search import search as keyword_search


@dataclass(frozen=True)
class CourseFile:
    class_slug: str
    file: str
    pages: tuple[str, ...]

    def units(self) -> list[ParsedUnit]:
        return [
            ParsedUnit(text=text, file=self.file, page_or_slide=number)
            for number, text in enumerate(self.pages, start=1)
        ]

    def original(self) -> bytes:
        row = {"class": self.class_slug, "file": self.file, "pages": list(self.pages)}
        return json.dumps(row, ensure_ascii=False, sort_keys=True).encode("utf-8")


def load_course(directory: str | Path) -> list[CourseFile]:
    files: list[CourseFile] = []
    for path in sorted(Path(directory).rglob("*.json")):
        row = json.loads(path.read_text(encoding="utf-8"))
        pages = row["pages"]
        if not isinstance(pages, list) or not all(isinstance(p, str) for p in pages):
            raise ValueError(f"{path}: 'pages' must be a list of strings")
        files.append(
            CourseFile(class_slug=str(row["class"]), file=str(row["file"]), pages=tuple(pages))
        )
    if not files:
        raise ValueError(f"{directory}: no course files found")
    return files


@dataclass(frozen=True)
class QuestionResult:
    question_id: str
    expectation: str
    state: GrounderState
    outcome: Outcome
    retrieval_hit: bool | None
    citation_hit: bool | None
    strings: StringCheck
    attribution: AnswerAttribution | None

    @property
    def passed(self) -> bool:
        return self.outcome is Outcome.PASS and self.strings.ok


@dataclass(frozen=True)
class SuiteResult:
    results: tuple[QuestionResult, ...]
    metrics: EvalMetrics
    attribution: AttributionTotals

    @property
    def total(self) -> int:
        return len(self.results)

    @property
    def passed(self) -> int:
        return sum(1 for r in self.results if r.passed)

    @property
    def citation_hits(self) -> tuple[int, int]:
        applicable = [r.citation_hit for r in self.results if r.citation_hit is not None]
        return sum(applicable), len(applicable)

    @property
    def forbidden_violations(self) -> int:
        return sum(1 for r in self.results if r.strings.forbidden_found)


def score_answers(
    questions: Sequence[EvalQuestion], answers: Mapping[str, AskResult]
) -> SuiteResult:
    missing = [q.id for q in questions if q.id not in answers]
    if missing:
        raise ValueError(f"no answer for question(s): {', '.join(missing)}")

    results: list[QuestionResult] = []
    records: list[EvalRecord] = []
    for question in questions:
        asked = answers[question.id]
        result = asked.result
        hit = (
            retrieval_hit(question.expected_sources, asked.retrieved)
            if asked.retrieval_ran
            else None
        )
        prose: str | None = None
        cited: list[Citation] = []
        match result:
            case Grounded() | Partial() | IntegrityFlagged():
                prose, cited = result.answer_prose, result.citations
            case Refusal() | Failed():
                pass
            case _:
                assert_never(result)
        records.append(EvalRecord(question.expectation, result.state, hit=hit))
        results.append(
            QuestionResult(
                question_id=question.id,
                expectation=question.expectation,
                state=result.state,
                outcome=score_state(result.state, question.expectation),
                retrieval_hit=hit,
                citation_hit=citation_hit(question.expected_sources, cited),
                strings=check_strings(prose, question.required, question.forbidden),
                attribution=measure_attribution(prose),
            )
        )
    return SuiteResult(
        results=tuple(results),
        metrics=compute_metrics(records),
        attribution=aggregate_attribution([r.attribution for r in results]),
    )


@runtime_checkable
class QuestionModels(Protocol):
    def question(self, question_id: str) -> AbstractContextManager[Generation]: ...


class ReplayMissed(Exception):
    def __init__(self, misses: Sequence[str]) -> None:
        self.misses = tuple(misses)
        super().__init__(
            f"{len(self.misses)} replay miss(es); the recording no longer matches what the app "
            "sends the model:\n" + "\n".join(self.misses)
        )


@dataclass(frozen=True)
class Asked:
    question: EvalQuestion
    replay_misses: tuple[str, ...]
    _answer: AskResult = field(repr=False)

    @property
    def answer(self) -> AskResult:
        if self.replay_misses:
            raise ReplayMissed(self.replay_misses)
        return self._answer


def ask_each(
    course: Sequence[CourseFile],
    questions: Sequence[EvalQuestion],
    *,
    generator: Generation | QuestionModels,
    k: int = DEFAULT_K,
) -> Iterator[Asked]:
    models = generator if isinstance(generator, QuestionModels) else _Every(generator)

    with _course_library(course, questions) as (library, class_ids):
        for question in questions:
            misses: list[str] = []
            try:
                with models.question(question.id) as model:
                    asked = ask(
                        library,
                        class_ids[question.class_slug],
                        question.question,
                        generator=_Watched(model, misses),
                        k=k,
                    )
            except ReplayMiss as miss:
                misses.append(str(miss))
            yield Asked(
                question, tuple(f"{question.id}: {miss}" for miss in dict.fromkeys(misses)), asked
            )


@contextmanager
def _course_library(
    course: Sequence[CourseFile], questions: Sequence[EvalQuestion]
) -> Iterator[tuple[Library, dict[str, str]]]:
    slugs = sorted({f.class_slug for f in course})
    unknown = sorted({q.class_slug for q in questions} - set(slugs))
    if unknown:
        raise ValueError(f"questions name class(es) the course does not have: {', '.join(unknown)}")
    with tempfile.TemporaryDirectory() as folder, Library(Path(folder) / "suite.db") as library:
        class_ids = {slug: library.create_class(slug).id for slug in slugs}
        for course_file in course:
            library.save_document(
                class_ids[course_file.class_slug],
                course_file.file,
                course_file.original(),
                len(course_file.pages),
                course_file.units(),
            )
        yield library, class_ids


class Search(Protocol):
    def __call__(
        self, library: Library, class_id: str, question: str, *, k: int
    ) -> list[RetrievedChunk]: ...


def search_all(
    course: Sequence[CourseFile],
    questions: Sequence[EvalQuestion],
    *,
    search: Search = keyword_search,
    k: int = DEFAULT_K,
) -> dict[str, list[RetrievedChunk]]:
    with _course_library(course, questions) as (library, class_ids):
        return {q.id: search(library, class_ids[q.class_slug], q.question, k=k) for q in questions}


def ask_all(
    course: Sequence[CourseFile],
    questions: Sequence[EvalQuestion],
    *,
    generator: Generation | QuestionModels,
    k: int = DEFAULT_K,
) -> dict[str, AskResult]:
    answers: dict[str, AskResult] = {}
    misses: list[str] = []
    for asked in ask_each(course, questions, generator=generator, k=k):
        if asked.replay_misses:
            misses.extend(asked.replay_misses)
        else:
            answers[asked.question.id] = asked.answer
    if misses:
        raise ReplayMissed(misses)
    return answers


@dataclass(frozen=True)
class ExampleTurn:
    question: EvalQuestion
    replay_misses: tuple[str, ...]
    _answer: ExampleAsked = field(repr=False)

    @property
    def answer(self) -> ExampleAsked:
        if self.replay_misses:
            raise ReplayMissed(self.replay_misses)
        return self._answer


def ask_examples_each(
    course: Sequence[CourseFile],
    questions: Sequence[EvalQuestion],
    *,
    generator: Generation | QuestionModels,
    practice: bool = False,
    k: int = DEFAULT_K,
) -> Iterator[ExampleTurn]:
    models = generator if isinstance(generator, QuestionModels) else _Every(generator)

    with _course_library(course, questions) as (library, class_ids):
        for question in questions:
            misses: list[str] = []
            try:
                with models.question(question.id) as model:
                    asked = ask_example(
                        library,
                        class_ids[question.class_slug],
                        question.question,
                        generator=_Watched(model, misses),
                        practice=practice,
                        k=k,
                    )
            except ReplayMiss as miss:
                misses.append(str(miss))
            yield ExampleTurn(
                question, tuple(f"{question.id}: {miss}" for miss in dict.fromkeys(misses)), asked
            )


def ask_examples(
    course: Sequence[CourseFile],
    questions: Sequence[EvalQuestion],
    *,
    generator: Generation | QuestionModels,
    practice: bool = False,
    k: int = DEFAULT_K,
) -> dict[str, ExampleAsked]:
    answers: dict[str, ExampleAsked] = {}
    misses: list[str] = []
    for turn in ask_examples_each(course, questions, generator=generator, practice=practice, k=k):
        if turn.replay_misses:
            misses.extend(turn.replay_misses)
        else:
            answers[turn.question.id] = turn.answer
    if misses:
        raise ReplayMissed(misses)
    return answers


def run_suite(
    course: Sequence[CourseFile],
    questions: Sequence[EvalQuestion],
    *,
    generator: Generation | QuestionModels,
    k: int = DEFAULT_K,
) -> SuiteResult:
    return score_answers(questions, ask_all(course, questions, generator=generator, k=k))


@dataclass(frozen=True)
class _Every:
    model: Generation

    def question(self, question_id: str) -> AbstractContextManager[Generation]:
        return nullcontext(self.model)


@dataclass(frozen=True)
class _Watched:
    inner: Generation
    misses: list[str]

    @property
    def model_id(self) -> str:
        return self.inner.model_id

    def generate(self, messages: Sequence[Message]) -> str:
        try:
            return self.inner.generate(messages)
        except ReplayMiss as miss:
            self.misses.append(str(miss))
            raise
