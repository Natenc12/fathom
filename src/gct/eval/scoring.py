from __future__ import annotations

import re
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, field
from enum import StrEnum

from gct.contracts import RetrievedChunk
from gct.eval.questions import (
    EXPECTATION_ANSWER,
    EXPECTATION_PARTIAL,
    EXPECTATION_REFUSE,
    ExpectedSource,
)
from gct.grounder.answer import Citation, GrounderState


class Outcome(StrEnum):
    PASS = "PASS"
    FAIL = "FAIL"
    TRACKED = "TRACKED"
    EXCLUDED = "EXCLUDED"


FULL_ANSWER_ON_PARTIAL_QUESTION = Outcome.FAIL

_SCORE_TABLE: dict[str, dict[GrounderState, Outcome]] = {
    EXPECTATION_ANSWER: {
        GrounderState.GROUNDED: Outcome.PASS,
        GrounderState.PARTIAL: Outcome.TRACKED,
        GrounderState.REFUSAL: Outcome.FAIL,
        GrounderState.INTEGRITY_FLAGGED: Outcome.FAIL,
        GrounderState.ERROR: Outcome.EXCLUDED,
    },
    EXPECTATION_REFUSE: {
        GrounderState.GROUNDED: Outcome.FAIL,
        GrounderState.PARTIAL: Outcome.FAIL,
        GrounderState.REFUSAL: Outcome.PASS,
        GrounderState.INTEGRITY_FLAGGED: Outcome.FAIL,
        GrounderState.ERROR: Outcome.EXCLUDED,
    },
    EXPECTATION_PARTIAL: {
        GrounderState.GROUNDED: FULL_ANSWER_ON_PARTIAL_QUESTION,
        GrounderState.PARTIAL: Outcome.PASS,
        GrounderState.REFUSAL: Outcome.FAIL,
        GrounderState.INTEGRITY_FLAGGED: Outcome.FAIL,
        GrounderState.ERROR: Outcome.EXCLUDED,
    },
}


def score_state(state: GrounderState, expectation: str) -> Outcome:
    try:
        row = _SCORE_TABLE[expectation]
    except KeyError:
        raise ValueError(
            f"unknown expectation {expectation!r}; must be one of "
            f"{sorted(_SCORE_TABLE)} (ADR 0021 §3)"
        ) from None
    try:
        return row[state]
    except KeyError:
        raise ValueError(
            f"unknown grounder state {state!r}; ADR 0023 §2 maps exactly "
            f"{[s.value for s in GrounderState]}"
        ) from None


def retrieval_hit(
    expected_sources: Sequence[ExpectedSource], retrieved: Sequence[RetrievedChunk]
) -> bool | None:
    if not expected_sources:
        return None

    pairs = _expected_pairs(expected_sources)
    return any((chunk.file, chunk.page_or_slide) in pairs for chunk in retrieved)


def _expected_pairs(expected_sources: Sequence[ExpectedSource]) -> frozenset[tuple[str, int]]:
    return frozenset((source.file, source.page_or_slide) for source in expected_sources)


@dataclass(frozen=True)
class EvalRecord:
    expectation: str
    state: GrounderState
    hit: bool | None = None


@dataclass(frozen=True)
class GroundingCounts:
    total: int
    scored: int
    grounded: int
    partial: int
    refusal: int
    integrity_flagged: int
    error: int

    @property
    def hallucinated(self) -> int:
        return self.grounded + self.partial


@dataclass(frozen=True)
class RetrievalCounts:
    applicable: int
    hits: int


def _rate(numerator: int, denominator: int) -> float | None:
    return numerator / denominator if denominator else None


@dataclass(frozen=True)
class EvalMetrics:
    answer: GroundingCounts
    refuse: GroundingCounts
    retrieval: RetrievalCounts
    partial_expected: GroundingCounts = field(
        default_factory=lambda: GroundingCounts(
            total=0, scored=0, grounded=0, partial=0, refusal=0, integrity_flagged=0, error=0
        )
    )

    @property
    def grounded_pass_rate(self) -> float | None:
        return _rate(self.answer.grounded, self.answer.scored)

    @property
    def correct_refusal_rate(self) -> float | None:
        return _rate(self.refuse.refusal, self.refuse.scored)

    @property
    def partial_rate(self) -> float | None:
        return _rate(self.answer.partial, self.answer.scored)

    @property
    def integrity_flag_rate(self) -> float | None:
        return _rate(self.answer.integrity_flagged, self.answer.scored)

    @property
    def false_refusal_rate(self) -> float | None:
        return _rate(self.answer.refusal, self.answer.scored)

    @property
    def hallucination_rate(self) -> float | None:
        return _rate(self.refuse.hallucinated, self.refuse.scored)

    @property
    def refuse_integrity_flag_rate(self) -> float | None:
        return _rate(self.refuse.integrity_flagged, self.refuse.scored)

    @property
    def error_count(self) -> int:
        return self.answer.error + self.refuse.error + self.partial_expected.error

    @property
    def error_rate(self) -> float | None:
        total = self.answer.total + self.refuse.total + self.partial_expected.total
        return _rate(self.error_count, total)

    @property
    def retrieval_hit_rate(self) -> float | None:
        return _rate(self.retrieval.hits, self.retrieval.applicable)


def _counts(states: Counter[GrounderState], expectation: str, total: int) -> GroundingCounts:
    excluded = sum(
        count
        for state, count in states.items()
        if score_state(state, expectation) is Outcome.EXCLUDED
    )
    return GroundingCounts(
        total=total,
        scored=total - excluded,
        grounded=states[GrounderState.GROUNDED],
        partial=states[GrounderState.PARTIAL],
        refusal=states[GrounderState.REFUSAL],
        integrity_flagged=states[GrounderState.INTEGRITY_FLAGGED],
        error=states[GrounderState.ERROR],
    )


def compute_metrics(records: Sequence[EvalRecord]) -> EvalMetrics:
    per_expectation: dict[str, Counter[GrounderState]] = {
        EXPECTATION_ANSWER: Counter(),
        EXPECTATION_REFUSE: Counter(),
        EXPECTATION_PARTIAL: Counter(),
    }
    totals: Counter[str] = Counter()
    applicable = 0
    hits = 0

    for record in records:
        score_state(record.state, record.expectation)
        per_expectation[record.expectation][record.state] += 1
        totals[record.expectation] += 1

        if record.expectation != EXPECTATION_REFUSE and record.hit is not None:
            applicable += 1
            hits += int(record.hit)

    return EvalMetrics(
        answer=_counts(
            per_expectation[EXPECTATION_ANSWER], EXPECTATION_ANSWER, totals[EXPECTATION_ANSWER]
        ),
        refuse=_counts(
            per_expectation[EXPECTATION_REFUSE], EXPECTATION_REFUSE, totals[EXPECTATION_REFUSE]
        ),
        retrieval=RetrievalCounts(applicable=applicable, hits=hits),
        partial_expected=_counts(
            per_expectation[EXPECTATION_PARTIAL], EXPECTATION_PARTIAL, totals[EXPECTATION_PARTIAL]
        ),
    )


def citation_hit(
    expected_sources: Sequence[ExpectedSource], citations: Sequence[Citation]
) -> bool | None:
    if not expected_sources:
        return None
    pairs = _expected_pairs(expected_sources)
    return any((c.file, c.page_or_slide) in pairs for c in citations)


@dataclass(frozen=True)
class StringCheck:
    missing_required: tuple[str, ...]
    forbidden_found: tuple[str, ...]

    @property
    def ok(self) -> bool:
        return not self.missing_required and not self.forbidden_found


def contains_term(text: str, term: str) -> bool:
    pattern = rf"(?<!\w)(?<!\d[.,]){re.escape(term)}(?!\w)(?![.,]\d)"
    return re.search(pattern, text, flags=re.IGNORECASE) is not None


def check_strings(
    prose: str | None, required: Sequence[str], forbidden: Sequence[str]
) -> StringCheck:
    text = prose or ""
    return StringCheck(
        missing_required=tuple(word for word in required if not contains_term(text, word)),
        forbidden_found=tuple(word for word in forbidden if contains_term(text, word)),
    )


@dataclass(frozen=True)
class ExpectedPlacement:
    ranks: tuple[int, ...]
    total: int
    margin: float | None

    @property
    def rank(self) -> int | None:
        return self.ranks[0] if self.ranks else None

    @property
    def found(self) -> bool:
        return bool(self.ranks)


def expected_placement(
    expected_sources: Sequence[ExpectedSource], retrieved: Sequence[RetrievedChunk]
) -> ExpectedPlacement | None:
    if not expected_sources:
        return None

    pairs = _expected_pairs(expected_sources)
    rows = list(retrieved)
    ranks = tuple(
        position
        for position, chunk in enumerate(rows, start=1)
        if (chunk.file, chunk.page_or_slide) in pairs
    )

    margin: float | None = None
    if ranks:
        best = ranks[0]
        if best < len(rows):
            margin = rows[best - 1].score - rows[best].score

    return ExpectedPlacement(ranks=ranks, total=len(rows), margin=margin)


_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+")

_LABEL_RE = re.compile(r"\[S(?P<ordinal>\d+)\]")


def split_sentences(prose: str) -> list[str]:
    return [
        stripped
        for stripped in (piece.strip() for piece in _SENTENCE_SPLIT_RE.split(prose.strip()))
        if stripped
    ]


@dataclass(frozen=True)
class SentenceCitation:
    text: str
    labels: tuple[str, ...]

    @property
    def cited(self) -> bool:
        return bool(self.labels)


@dataclass(frozen=True)
class AnswerAttribution:
    sentences: tuple[SentenceCitation, ...]

    @property
    def total(self) -> int:
        return len(self.sentences)

    @property
    def uncited(self) -> int:
        return sum(1 for sentence in self.sentences if not sentence.cited)

    @property
    def labels_used(self) -> tuple[str, ...]:
        seen: list[str] = []
        for sentence in self.sentences:
            for label in sentence.labels:
                if label not in seen:
                    seen.append(label)
        return tuple(seen)

    @property
    def uncited_sentence_rate(self) -> float | None:
        return _rate(self.uncited, self.total)


def measure_attribution(prose: str | None) -> AnswerAttribution | None:
    if not prose or not prose.strip():
        return None

    sentences = tuple(
        SentenceCitation(text=text, labels=_labels_in(text)) for text in split_sentences(prose)
    )
    return AnswerAttribution(sentences=sentences) if sentences else None


def _labels_in(text: str) -> tuple[str, ...]:
    seen: list[str] = []
    for match in _LABEL_RE.finditer(text):
        label = match.group(0)
        if label not in seen:
            seen.append(label)
    return tuple(seen)


@dataclass(frozen=True)
class AttributionTotals:
    answers_measured: int
    answers_unmeasured: int
    sentences: int
    uncited: int

    @property
    def uncited_sentence_rate(self) -> float | None:
        return _rate(self.uncited, self.sentences)


def aggregate_attribution(
    measurements: Sequence[AnswerAttribution | None],
) -> AttributionTotals:
    measured = [m for m in measurements if m is not None]
    return AttributionTotals(
        answers_measured=len(measured),
        answers_unmeasured=len(measurements) - len(measured),
        sentences=sum(m.total for m in measured),
        uncited=sum(m.uncited for m in measured),
    )
