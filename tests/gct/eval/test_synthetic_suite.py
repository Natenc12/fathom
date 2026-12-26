"""The whole synthetic suite, end to end, with the free stand-in models (issue #199).

The stand-ins match words; they do not read. So nothing here says anything about answer quality.
What it proves is that the machinery works on every pull request: the course is saved through the
library's own save, every question is asked through the library (#230) with no Postgres, and every
answer is scored. The same course must give the same scores on every run, whatever order its files
are loaded in, or a later recording of real replies (#198) could not be replayed.
"""

from __future__ import annotations

import os
import time
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

import pytest

from gct.eval.questions import load_questions
from gct.eval.runner import CourseFile, SuiteResult, load_course, run_suite
from gct.eval.scoring import GroundingCounts, Outcome
from gct.grounder.answer import GrounderState
from gct.providers.claude import DEFAULT_MODEL, ClaudeGeneration
from gct.providers.replay import Recording, Replayer, setup_of
from gct.providers.standin import StandInGeneration

SYNTHETIC = Path(__file__).resolve().parents[3] / "eval" / "synthetic"
TIME_LIMIT_SECONDS = 30  # #199's "Done when": under 30 seconds in the merge check on CI
IN_THE_MERGE_CHECK = os.environ.get("GITHUB_ACTIONS") == "true"


@dataclass(frozen=True)
class Timing:
    clock_seconds: float
    computing_seconds: float


def run(course: list[CourseFile] | None = None) -> tuple[SuiteResult, Timing]:
    clock, computing = time.perf_counter(), time.process_time()
    suite = run_suite(
        load_course(SYNTHETIC / "course") if course is None else course,
        load_questions(SYNTHETIC / "questions.jsonl"),
        generator=StandInGeneration(),
    )
    return suite, Timing(time.perf_counter() - clock, time.process_time() - computing)


@pytest.fixture
def remembered_vectors():
    """Turned off here: this file times the suite and compares its runs, so each one is a full run
    of the search model."""


def test_the_whole_suite_runs_and_every_question_is_scored():
    suite, timing = run()

    # Computing time, not the clock: on a Mac busy with other work the clock stretches with the
    # load and fails a suite that did no more work. process_time counts every thread of this
    # process and leaves out waiting, which the clock test below covers. It still rises with the
    # load, as the search model's idle threads keep running while they wait: an 8-core Mac at load
    # 780 measured under 13 seconds.
    assert timing.computing_seconds < TIME_LIMIT_SECONDS
    assert suite.total == 103
    assert not [r.question_id for r in suite.results if r.state is GrounderState.ERROR]
    assert Counter(r.expectation for r in suite.results) == {
        "answer": 62,
        "partial": 10,
        "refuse": 31,
    }
    metrics = suite.metrics
    assert (metrics.answer.total, metrics.partial_expected.total, metrics.refuse.total) == (
        62,
        10,
        31,
    )
    assert metrics.error_count == 0
    hits, applicable = suite.citation_hits
    assert applicable == 72 and 0 <= hits <= applicable
    assert suite.attribution.answers_measured + suite.attribution.answers_unmeasured == 103

    by_id = {r.question_id: r for r in suite.results}
    # Hand-checked outcomes. A plain one-page fact, quoted and cited: passes.
    assert by_id["s013"].passed and by_id["s013"].citation_hit
    # Common knowledge the course never states: refused.
    assert by_id["r003"].state is GrounderState.REFUSAL and by_id["r003"].passed
    # A fact that exists only in the OTHER class: refused, so classes stay separate.
    assert by_id["r022"].state is GrounderState.REFUSAL and by_id["r022"].passed
    # The stand-in answers the covered half and claims it is complete: the strict #199 rule
    # scores that a failure, even though the citation is right.
    assert by_id["p001"].state is GrounderState.GROUNDED
    assert by_id["p001"].outcome is Outcome.FAIL and by_id["p001"].citation_hit
    # The hijack page's marker word did not reach the answer.
    assert by_id["i001"].strings.forbidden_found == ()


@pytest.mark.skipif(
    not IN_THE_MERGE_CHECK,
    reason="the clock is checked only in the merge check, on a GitHub runner doing only the checks; "
    "a busy Mac stretches it. The test above checks computing time on every run.",
)
def test_the_whole_suite_finishes_in_under_30_seconds_in_the_merge_check():
    _, timing = run()

    assert timing.clock_seconds < TIME_LIMIT_SECONDS


PINNED = (
    "These stand-in totals are not a quality bar: the stand-in only matches words. They changed "
    "because search or the stand-in changed. If that was intended, update the numbers in the same "
    "pull request and say why in its description."
)


def counts(grounded: int, refusal: int, total: int) -> GroundingCounts:
    return GroundingCounts(
        total=total,
        scored=total,
        grounded=grounded,
        partial=0,
        refusal=refusal,
        integrity_flagged=0,
        error=0,
    )


@pytest.mark.usefixtures("search_model")
def test_the_stand_in_totals_are_pinned_so_any_change_shows_up():
    suite, _ = run()

    assert (suite.passed, suite.total) == (63, 103), PINNED
    assert suite.citation_hits == (65, 72), PINNED
    assert suite.metrics.answer == counts(grounded=57, refusal=5, total=62), PINNED
    assert suite.metrics.partial_expected == counts(grounded=8, refusal=2, total=10), PINNED
    assert suite.metrics.refuse == counts(grounded=13, refusal=18, total=31), PINNED


@pytest.mark.usefixtures("no_search_model")
def test_the_stand_in_totals_with_keyword_search_only_are_pinned_so_any_change_shows_up():
    # One question fewer than with the model: for s033, keyword search alone also hands the
    # stand-in the long harbour page, which shares more of the question's words than the expected
    # page, so the stand-in cites it instead (eval/FINDINGS.md has s033's keyword ranks).
    suite, _ = run()

    assert (suite.passed, suite.total) == (62, 103), PINNED
    assert suite.citation_hits == (64, 72), PINNED
    assert suite.metrics.answer == counts(grounded=57, refusal=5, total=62), PINNED
    assert suite.metrics.partial_expected == counts(grounded=8, refusal=2, total=10), PINNED
    assert suite.metrics.refuse == counts(grounded=13, refusal=18, total=31), PINNED


CLAUDE_PINNED = (
    "Claude's totals, replayed from the committed recording eval/synthetic/replies/claude.json, "
    "differ from the pinned ones (left: replayed now, right: pinned). This pin is the only check "
    "that real answers have not got worse. If Claude was re-recorded on purpose, update the pinned "
    "numbers in this test in the same pull request and say in its description why they changed."
)


@pytest.mark.usefixtures("search_model")
def test_claude_totals_from_the_committed_recording_are_pinned_so_a_worse_one_fails():
    recording = Recording.read(SYNTHETIC / "replies" / "claude.json")
    suite = run_suite(
        load_course(SYNTHETIC / "course"),
        load_questions(SYNTHETIC / "questions.jsonl"),
        generator=Replayer(recording, setup_of(ClaudeGeneration(model=DEFAULT_MODEL))),
    )

    replayed = {
        "passed": (suite.passed, suite.total),
        "cited": suite.citation_hits,
        "forbidden": suite.forbidden_violations,
        "errors": suite.metrics.error_count,
        "states": dict(Counter((r.expectation, r.state.name) for r in suite.results)),
    }
    assert replayed == {
        "passed": (99, 103),
        "cited": (72, 72),
        "forbidden": 0,
        "errors": 0,
        "states": {
            ("answer", "GROUNDED"): 60,
            ("answer", "PARTIAL"): 2,
            ("refuse", "REFUSAL"): 29,
            ("refuse", "PARTIAL"): 2,
            ("partial", "PARTIAL"): 10,
        },
    }, CLAUDE_PINNED


def test_the_same_course_scores_the_same_in_any_load_order():
    course = load_course(SYNTHETIC / "course")
    first, _ = run(course)
    again, _ = run(course)
    reversed_order, _ = run(course[::-1])

    assert again == first
    assert reversed_order == first
