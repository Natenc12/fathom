from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import assert_never

from gct.contracts import AskResult
from gct.eval.questions import EvalQuestion, ExpectedSource
from gct.grounder.answer import Citation, Failed, Grounded, IntegrityFlagged, Partial, Refusal


@dataclass(frozen=True)
class SourceCoverage:
    expected: tuple[ExpectedSource, ...]
    reached: tuple[ExpectedSource, ...]

    @property
    def missing(self) -> tuple[ExpectedSource, ...]:
        return tuple(source for source in self.expected if source not in self.reached)

    @property
    def complete(self) -> bool:
        return not self.missing


def source_coverage(
    expected_sources: Sequence[ExpectedSource], pages: Iterable[tuple[str, int]]
) -> SourceCoverage | None:
    if not expected_sources:
        return None
    seen = {ExpectedSource(file=file, page_or_slide=page) for file, page in pages}
    expected = tuple(expected_sources)
    return SourceCoverage(
        expected=expected, reached=tuple(source for source in expected if source in seen)
    )


@dataclass(frozen=True)
class QuestionCoverage:
    question_id: str
    retrieved: SourceCoverage | None
    cited: SourceCoverage | None


def _citations(asked: AskResult) -> list[Citation]:
    result = asked.result
    match result:
        case Grounded() | Partial() | IntegrityFlagged():
            return result.citations
        case Refusal() | Failed():
            return []
        case _:
            assert_never(result)


def measure_coverage(
    questions: Sequence[EvalQuestion], answers: Mapping[str, AskResult]
) -> tuple[QuestionCoverage, ...]:
    measured: list[QuestionCoverage] = []
    for question in questions:
        asked = answers[question.id]
        retrieved = (
            source_coverage(
                question.expected_sources,
                ((chunk.file, chunk.page_or_slide) for chunk in asked.retrieved),
            )
            if asked.retrieval_ran
            else None
        )
        cited = source_coverage(
            question.expected_sources,
            ((citation.file, citation.page_or_slide) for citation in _citations(asked)),
        )
        measured.append(QuestionCoverage(question_id=question.id, retrieved=retrieved, cited=cited))
    return tuple(measured)
