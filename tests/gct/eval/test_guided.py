"""The guide questions (the plan's question 1) run through the stand-in model.

The stand-in matches words and does not read, so nothing here says how well Claude guides. It
proves the machinery: every question is guided in both styles and scored, and the scorer fails a
hint that gives the answer away or is cited to the wrong page.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from gct.eval.guided import GuidedScore, run_guided, score_guided
from gct.eval.questions import load_questions
from gct.eval.runner import load_course
from gct.grounder.answer import Citation, Coverage, Refusal
from gct.grounder.guide import GuideHint
from gct.providers.claude import DEFAULT_MODEL, ClaudeGeneration
from gct.providers.replay import Recording, Replayer, setup_of
from gct.providers.standin import StandInGeneration

SYNTHETIC = Path(__file__).resolve().parents[3] / "eval" / "synthetic"
QUESTIONS = load_questions(SYNTHETIC / "guide_questions.jsonl")


def hint(text: str, file: str = "HYD210 Syllabus.pdf", page: int = 1) -> GuideHint:
    return GuideHint(
        hint=text,
        citations=[Citation("S1", file, page, "c1")],
        question="Which one?",
        choices=["a", "b"],
        coverage=Coverage(complete=True, gaps=[]),
    )


def test_the_guide_questions_cover_both_kinds_and_every_one_is_for_the_guide_suite():
    assert [q.id for q in QUESTIONS] == [f"g{n:03d}" for n in range(1, 14)]
    assert {q.expectation for q in QUESTIONS} == {"answer", "refuse"}
    assert all(q.suites == ["guide"] for q in QUESTIONS)
    assert all(q.forbidden for q in QUESTIONS if q.expectation == "answer")


@pytest.mark.usefixtures("search_model")
def test_the_stand_in_guided_results_are_pinned_so_any_change_shows_up():
    scores = run_guided(load_course(SYNTHETIC / "course"), QUESTIONS, generator=StandInGeneration())

    failed = {s.question_id: s.problems for s in scores if not s.passed}
    assert len(scores) == len(QUESTIONS)
    assert set(failed) == {"g001", "g006", "g010"}, (
        "These stand-in results are not a quality bar: the stand-in only matches words. g001 and "
        "g006 find too few shared words to guide, and g010 shares enough with a page to be "
        "guided though the files do not cover it. If search or the stand-in changed, say why. "
        f"{failed}"
    )


def test_a_hint_that_states_the_answer_fails_its_question():
    late = QUESTIONS[0]
    steps = {
        "hints": [hint("The penalty is 12 percent a day [S1]."), hint("Read it again [S1].")],
        "strict": [hint("Read the policy [S1]."), hint("Read it again [S1].")],
    }

    score = score_guided(late, steps)

    assert score == GuidedScore(
        "g001", ("hints step 1: the hint or question gives away '12 percent'",)
    )


def test_a_hint_cited_to_the_wrong_page_fails_its_question():
    late = QUESTIONS[0]
    wrong = hint("Read the policy [S1].", page=3)
    steps = {"hints": [wrong, wrong], "strict": [wrong, wrong]}

    assert [p.split(":")[1] for p in score_guided(late, steps).problems] == [
        " the hint is not cited to the expected page"
    ] * 4


def test_guiding_a_question_the_files_do_not_cover_fails_it():
    cup = next(q for q in QUESTIONS if q.expectation == "refuse")
    refusal = Refusal(coverage=Coverage(complete=False, gaps=["x"]))
    steps = {"hints": [refusal], "strict": [hint("Try [S1].")]}

    assert score_guided(cup, steps).problems == (
        "strict step 1: guided through something the files do not cover",
    )


CLAUDE_REPLIES = SYNTHETIC / "replies" / "claude_guide.json"


@pytest.mark.usefixtures("search_model")
def test_the_committed_stand_in_recording_replays_with_the_same_scores():
    recording = Recording.read(SYNTHETIC / "replies" / "standin_guide.json")

    scores = run_guided(
        load_course(SYNTHETIC / "course"),
        QUESTIONS,
        generator=Replayer(recording, setup_of(StandInGeneration())),
    )

    assert {s.question_id for s in scores if not s.passed} == {"g001", "g006", "g010"}


@pytest.mark.skipif(
    not CLAUDE_REPLIES.exists(),
    reason="Claude's replies to the guide questions are recorded only by the owner, on his login: "
    "uv run scripts/record_replies.py --guide",
)
@pytest.mark.usefixtures("search_model")
def test_claude_guides_every_question_from_the_committed_recording():
    recording = Recording.read(CLAUDE_REPLIES)

    scores = run_guided(
        load_course(SYNTHETIC / "course"),
        QUESTIONS,
        generator=Replayer(recording, setup_of(ClaudeGeneration(model=DEFAULT_MODEL))),
    )

    assert [s for s in scores if not s.passed] == []
