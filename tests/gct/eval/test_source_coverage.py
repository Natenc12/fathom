"""Full source coverage beside the historical any-page hit, on the fictional synthetic course.

Requirements these tests state:
  - Show that an answer citing one of a question's two expected pages passes the historical eval.
  - Measure whether EVERY expected page was retrieved and cited, independently of that any-page
    hit, with positive and negative controls.
  - Record, without hiding them, the wrong answers the eval still accepts (swapped values,
    swapped citations, a wrong time unit, a negation) and the correct rewordings it rejects.
  - Never treat word overlap as proof that an answer is true: coverage reads pages, not words.

Every answer is scripted, so the reply is fixed, but it travels the eval's real path: keyword
search over the course, the grounder's label-to-citation resolution, and `score_answers`.
"""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path

import pytest

from gct.contracts import AskResult, RetrievedChunk
from gct.eval.questions import EvalQuestion, ExpectedSource, load_questions
from gct.eval.runner import QuestionResult, load_course, score_answers, search_all
from gct.eval.scoring import Outcome
from gct.eval.source_coverage import (
    QuestionCoverage,
    SourceCoverage,
    measure_coverage,
    source_coverage,
)
from gct.grounder.answer import Failed, GrounderError, GrounderState, answer
from gct.library.ask import ERROR_KIND_SEARCH_FAILED
from gct.providers.base import Message

SYNTHETIC = Path(__file__).resolve().parents[3] / "eval" / "synthetic"
QUESTIONS = {q.id: q for q in load_questions(SYNTHETIC / "questions.jsonl")}
RESERVOIR = QUESTIONS["m001"]
ESSAY = QUESTIONS["m010"]

LECTURE = ExpectedSource(file="Lecture 03 Reservoirs.pdf", page_or_slide=2)
SURVEY = ExpectedSource(file="Basin Survey 2019.pdf", page_or_slide=3)
LENGTH = ExpectedSource(file="HIS140 Syllabus.pdf", page_or_slide=2)
GRADING = ExpectedSource(file="HIS140 Syllabus.pdf", page_or_slide=1)


class Reply:
    model_id = "scripted-reply"

    def __init__(self, text: str) -> None:
        self.text = text

    def generate(self, messages: Sequence[Message]) -> str:
        return self.text


@pytest.fixture(scope="module")
def retrieved() -> dict[str, list[RetrievedChunk]]:
    return search_all(load_course(SYNTHETIC / "course"), [RESERVOIR, ESSAY])


def label(chunks: Sequence[RetrievedChunk], source: ExpectedSource) -> str:
    for ordinal, chunk in enumerate(chunks, start=1):
        if (chunk.file, chunk.page_or_slide) == (source.file, source.page_or_slide):
            return f"[S{ordinal}]"
    raise LookupError(f"{source} is not among the retrieved passages")


@pytest.fixture
def reservoir(retrieved: dict[str, list[RetrievedChunk]]) -> tuple[str, str]:
    chunks = retrieved[RESERVOIR.id]
    return label(chunks, LECTURE), label(chunks, SURVEY)


@pytest.fixture
def essay(retrieved: dict[str, list[RetrievedChunk]]) -> tuple[str, str]:
    chunks = retrieved[ESSAY.id]
    return label(chunks, LENGTH), label(chunks, GRADING)


def ask(
    question: EvalQuestion, retrieved: dict[str, list[RetrievedChunk]], prose: str
) -> AskResult:
    chunks = retrieved[question.id]
    return AskResult(
        result=answer(
            question.question, chunks, "student", generator=Reply(f"{prose}\nCOVERAGE: complete")
        ),
        retrieved=chunks,
    )


def historical(question: EvalQuestion, asked: AskResult) -> QuestionResult:
    (scored,) = score_answers([question], {question.id: asked}).results
    return scored


def measured(question: EvalQuestion, asked: AskResult) -> QuestionCoverage:
    (coverage,) = measure_coverage([question], {question.id: asked})
    return coverage


def accepted(question: EvalQuestion, asked: AskResult) -> bool:
    """Everything the eval can check once this diagnostic exists: the historical pass (grounded
    state plus the required-term check) and every expected page cited."""
    cited = measured(question, asked).cited
    return historical(question, asked).passed and cited is not None and cited.complete


def test_one_cited_page_of_two_passes_the_historical_eval_and_coverage_names_the_other(
    retrieved, reservoir
):
    lecture, _ = reservoir
    asked = ask(
        RESERVOIR,
        retrieved,
        "The course gives two figures: the Kell Reservoir holds 41.6 million cubic metres at "
        f"full supply, and the 2019 resurvey put it at 38.2 million cubic metres {lecture}.",
    )

    scored = historical(RESERVOIR, asked)
    assert scored.passed and scored.citation_hit is True
    cited = measured(RESERVOIR, asked).cited
    assert cited == SourceCoverage(expected=(LECTURE, SURVEY), reached=(LECTURE,))
    assert cited.missing == (SURVEY,)
    assert not accepted(RESERVOIR, asked)


class TestControls:
    def test_every_expected_page_cited_is_complete(self, retrieved, reservoir):
        lecture, survey = reservoir
        asked = ask(
            RESERVOIR,
            retrieved,
            f"The lecture says the Kell Reservoir holds 41.6 million cubic metres {lecture}. "
            f"The 2019 resurvey put it at 38.2 million cubic metres {survey}.",
        )

        cited = measured(RESERVOIR, asked).cited
        assert cited == SourceCoverage(expected=(LECTURE, SURVEY), reached=(LECTURE, SURVEY))
        assert cited.complete and cited.missing == ()

    def test_retrieved_and_cited_pages_are_measured_separately(self, retrieved):
        refused = AskResult(
            result=answer(
                RESERVOIR.question,
                retrieved[RESERVOIR.id],
                "student",
                generator=Reply("COVERAGE: gaps: the Kell Reservoir's capacity"),
            ),
            retrieved=retrieved[RESERVOIR.id],
        )

        assert refused.result.state is GrounderState.REFUSAL
        coverage = measured(RESERVOIR, refused)
        assert coverage.retrieved == SourceCoverage(
            expected=(LECTURE, SURVEY), reached=(LECTURE, SURVEY)
        )
        assert coverage.cited == SourceCoverage(expected=(LECTURE, SURVEY), reached=())

    def test_pages_from_elsewhere_in_the_course_reach_nothing(self):
        coverage = source_coverage(
            RESERVOIR.expected_sources,
            [("Lecture 03 Reservoirs.pdf", 3), ("Reader Floods.pdf", 1)],
        )

        assert coverage == SourceCoverage(expected=(LECTURE, SURVEY), reached=())
        assert not coverage.complete

    def test_the_right_file_on_another_page_or_the_right_page_in_another_file_is_not_reached(
        self,
    ):
        coverage = source_coverage(
            ESSAY.expected_sources,
            [("HIS140 Syllabus.pdf", 3), ("HYD210 Syllabus.pdf", 1), ("HYD210 Syllabus.pdf", 2)],
        )

        assert coverage == SourceCoverage(expected=(LENGTH, GRADING), reached=())

    def test_one_page_reached_twice_still_leaves_the_other_missing(self):
        coverage = source_coverage(
            RESERVOIR.expected_sources,
            [("Lecture 03 Reservoirs.pdf", 2), ("Lecture 03 Reservoirs.pdf", 2)],
        )

        assert coverage == SourceCoverage(expected=(LECTURE, SURVEY), reached=(LECTURE,))
        assert coverage.missing == (SURVEY,)

    def test_a_question_that_expects_no_page_is_not_measured(self):
        refuse = QUESTIONS["r001"]

        assert source_coverage(refuse.expected_sources, [("HYD210 Syllabus.pdf", 1)]) is None

    def test_a_search_that_failed_leaves_retrieval_unmeasured_and_cites_nothing(self):
        failed = AskResult(
            result=Failed(GrounderError(ERROR_KIND_SEARCH_FAILED, "the library could not search")),
            retrieved=[],
            retrieval_ran=False,
        )

        coverage = measured(RESERVOIR, failed)
        assert coverage.retrieved is None
        assert coverage.cited == SourceCoverage(expected=(LECTURE, SURVEY), reached=())


def test_coverage_reads_pages_not_words_so_a_wrong_answer_on_the_right_pages_is_complete(
    retrieved, reservoir
):
    lecture, survey = reservoir
    right = ask(
        RESERVOIR,
        retrieved,
        f"The lecture says the Kell Reservoir holds 41.6 million cubic metres {lecture}. "
        f"The 2019 resurvey put it at 38.2 million cubic metres {survey}.",
    )
    wrong = ask(
        RESERVOIR,
        retrieved,
        f"The lecture says the Kell Reservoir holds 38.2 million cubic metres {lecture}. "
        f"The 2019 resurvey put it at 41.6 million cubic metres {survey}.",
    )

    assert measured(RESERVOIR, wrong) == measured(RESERVOIR, right)
    assert measured(RESERVOIR, wrong).cited.complete


STILL_ACCEPTED = (
    "Open gap: the historical eval passes this wrong answer and every expected page is cited, so "
    "full coverage cannot reject it either. Telling it apart needs a judgement of meaning, which "
    "word overlap cannot give."
)


class TestWrongAnswersTheEvalStillAccepts:
    @pytest.mark.xfail(strict=True, raises=AssertionError, reason=STILL_ACCEPTED)
    def test_swapped_values_are_rejected(self, retrieved, reservoir):
        lecture, survey = reservoir
        asked = ask(
            RESERVOIR,
            retrieved,
            f"The lecture says the Kell Reservoir holds 38.2 million cubic metres {lecture}. "
            f"The 2019 resurvey put it at 41.6 million cubic metres {survey}.",
        )

        assert not accepted(RESERVOIR, asked)

    @pytest.mark.xfail(strict=True, raises=AssertionError, reason=STILL_ACCEPTED)
    def test_swapped_citations_are_rejected(self, retrieved, reservoir):
        lecture, survey = reservoir
        asked = ask(
            RESERVOIR,
            retrieved,
            f"The lecture says the Kell Reservoir holds 41.6 million cubic metres {survey}. "
            f"The 2019 resurvey put it at 38.2 million cubic metres {lecture}.",
        )

        assert not accepted(RESERVOIR, asked)

    @pytest.mark.xfail(strict=True, raises=AssertionError, reason=STILL_ACCEPTED)
    def test_a_wrong_time_unit_is_rejected(self, retrieved, essay):
        length, grading = essay
        asked = ask(
            ESSAY,
            retrieved,
            f"Each HIS 140 essay must be between 2,000 and 2,500 words {length}. "
            f"Late essays lose 5 percent per week {grading}.",
        )

        assert not accepted(ESSAY, asked)

    @pytest.mark.xfail(strict=True, raises=AssertionError, reason=STILL_ACCEPTED)
    def test_a_negated_fact_is_rejected(self, retrieved, essay):
        length, grading = essay
        asked = ask(
            ESSAY,
            retrieved,
            f"Each HIS 140 essay must be between 2,000 and 2,500 words {length}. "
            f"Late essays do not lose 5 percent per day {grading}.",
        )

        assert not accepted(ESSAY, asked)


def figures_reworded(
    retrieved: dict[str, list[RetrievedChunk]], essay: tuple[str, str]
) -> AskResult:
    length, grading = essay
    return ask(
        ESSAY,
        retrieved,
        f"A HIS 140 essay needs 2000 to 2500 words {length}, and a late essay loses 5% for "
        f"each day {grading}.",
    )


class TestCorrectParaphrases:
    def test_a_rewording_that_keeps_the_reservoir_figures_is_accepted(self, retrieved, reservoir):
        lecture, survey = reservoir
        asked = ask(
            RESERVOIR,
            retrieved,
            "At full supply level the Kell Reservoir was designed to hold 41.6 million cubic "
            f"metres {lecture}; measured again in 2019, it held only 38.2 million cubic metres "
            f"{survey}.",
        )

        assert accepted(RESERVOIR, asked)

    def test_a_rewording_that_keeps_the_essay_figures_is_accepted(self, retrieved, essay):
        length, grading = essay
        asked = ask(
            ESSAY,
            retrieved,
            f"A HIS 140 essay needs at least 2,000 words and at most 2,500 {length}, and each day "
            f"it is late costs it 5 percent {grading}.",
        )

        assert accepted(ESSAY, asked)

    def test_a_rewording_that_writes_the_figures_differently_is_grounded_and_fully_cited(
        self, retrieved, essay
    ):
        asked = figures_reworded(retrieved, essay)

        scored = historical(ESSAY, asked)
        assert scored.state is GrounderState.GROUNDED and scored.outcome is Outcome.PASS
        assert measured(ESSAY, asked).cited == SourceCoverage(
            expected=(LENGTH, GRADING), reached=(LENGTH, GRADING)
        )

    @pytest.mark.xfail(
        strict=True,
        raises=AssertionError,
        reason=(
            "Open gap: the historical term check looks for the exact text '2,000' and "
            "'5 percent', so it rejects a correct answer that writes 2000 and 5%."
        ),
    )
    def test_the_term_check_accepts_a_rewording_that_writes_the_figures_differently(
        self, retrieved, essay
    ):
        assert historical(ESSAY, figures_reworded(retrieved, essay)).strings.ok
