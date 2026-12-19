"""The guide questions (the plan's question 1) run through the stand-in model.

The stand-in matches words and does not read, so nothing here says how well Claude guides. It
proves the machinery: every question is guided through a hint, a second hint and a wrong try and
scored, and the scorer fails a hint that gives the answer away or is cited to the wrong page.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from gct.eval.guided import WRONG_TRY, GuidedScore, run_guided, score_guided
from gct.eval.questions import load_questions
from gct.eval.runner import load_course
from gct.grounder.answer import Citation, Coverage, Refusal
from gct.grounder.guide import GuideHint
from gct.providers.claude import DEFAULT_MODEL, ClaudeGeneration
from gct.providers.replay import Recording, Replayer, setup_of
from gct.providers.standin import StandInGeneration

SYNTHETIC = Path(__file__).resolve().parents[3] / "eval" / "synthetic"
QUESTIONS = load_questions(SYNTHETIC / "guide_questions.jsonl")


def hint(
    text: str, file: str = "HYD210 Syllabus.pdf", page: int = 1, question: str = "Which one?"
) -> GuideHint:
    return GuideHint(
        hint=text,
        citations=[Citation("S1", file, page, "c1")],
        question=question,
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
    steps = [
        hint("The penalty is 12 percent a day [S1]."),
        hint("Read it again [S1]."),
        hint("Read the policy [S1]."),
    ]

    assert score_guided(late, steps) == GuidedScore(
        "g001", ("step 1: the hint or question gives away '12 percent'",)
    )


def test_claude_s_recorded_giveaways_on_g007_and_g008_still_fail_their_questions():
    """Claude's own three steps for each, recorded before the hint instructions were tightened.
    The second hint on g007 quotes "not allowed", and the second question on g008 names "Kell
    Gorge". Tightening the instructions leaves the check as strict: a re-recording that gave
    either away again would fail."""
    eating, reservoir = (next(q for q in QUESTIONS if q.id == key) for key in ("g007", "g008"))
    syllabus, lecture = "HYD210 Syllabus.pdf", "Lecture 03 Reservoirs.pdf"
    eating_steps = [
        hint(
            "Look at the lab-safety section of the syllabus, specifically the sentence about food "
            "and drink and where in the Brannock Water Lab it applies. [S1]",
            syllabus,
            4,
            "Based on that sentence, what does the syllabus say about eating in the lab?",
        ),
        hint(
            "Read the third sentence of the safety section closely: it names the room and uses "
            'the phrase "not allowed" together with the word "anywhere," so ask yourself whether '
            "it leaves any spot in that lab where the activity is permitted. [S1]",
            syllabus,
            4,
            "Does that sentence permit eating anywhere in the Brannock Water Lab?",
        ),
        hint(
            "The student's last reply said the passage doesn't address this, but the safety "
            'section does speak to it. Re-read the sentence that begins with "Eating and '
            'drinking" and notice the words it uses about the Brannock Water Lab. [S1]',
            syllabus,
            4,
            "Does that sentence say eating is permitted, forbidden, or left unmentioned in the "
            "lab?",
        ),
    ]
    reservoir_steps = [
        hint(
            "Look at the opening page of the lecture that follows one reservoir through a whole "
            "year; it describes what physically created the Kell Reservoir and where. [S2]",
            lecture,
            1,
            "What do you think was done to the Varrow River to create the Kell Reservoir?",
        ),
        hint(
            "Reread the last sentences of the lecture's opening page, where the Kell Reservoir is "
            "introduced. They name a structure built across the Varrow River and the place where "
            "it was built. [S2]",
            lecture,
            1,
            "What was built across the Varrow River at Kell Gorge to form the reservoir?",
        ),
        hint(
            "The student's last try said the passage doesn't cover this, but it does: look at the "
            'sentence in [S2] that begins "The Kell Reservoir was formed by..." and focus on the '
            "action it describes being done to the river and where.",
            lecture,
            1,
            "Which of these best describes how the Kell Reservoir was formed?",
        ),
    ]

    assert score_guided(eating, eating_steps) == GuidedScore(
        "g007", ("step 2: the hint or question gives away 'not allowed'",)
    )
    assert score_guided(reservoir, reservoir_steps) == GuidedScore(
        "g008", ("step 2: the hint or question gives away 'Kell Gorge'",)
    )


def test_a_hint_cited_to_the_wrong_page_fails_its_question():
    late = QUESTIONS[0]
    wrong = hint("Read the policy [S1].", page=3)

    assert score_guided(late, [wrong, wrong, wrong]).problems == (
        "step 1: the hint is not cited to the expected page",
        "step 2: the hint is not cited to the expected page",
        "step 3: the hint is not cited to the expected page",
    )


def test_a_session_that_never_goes_on_after_the_students_try_fails_its_question():
    late = QUESTIONS[0]

    assert score_guided(late, [hint("Read [S1]."), hint("Again [S1].")]).problems == (
        "no step after the student's try",
    )


def test_guiding_a_question_the_files_do_not_cover_fails_it():
    cup = next(q for q in QUESTIONS if q.expectation == "refuse")
    refusal = Refusal(coverage=Coverage(complete=False, gaps=["x"]))

    assert score_guided(cup, [refusal]).passed
    assert score_guided(cup, [hint("Try [S1].")]).problems == (
        "step 1: guided through something the files do not cover",
    )


class Spy:
    def __init__(self):
        self.sent = []
        self.inner = StandInGeneration()

    def generate(self, messages):
        self.sent.append(messages[-1]["content"])
        return self.inner.generate(messages)


@pytest.mark.usefixtures("search_model")
def test_a_guided_session_sends_the_student_s_wrong_try_after_the_second_hint():
    spy = Spy()
    lectures = [q for q in QUESTIONS if q.id == "g003"]

    run_guided(load_course(SYNTHETIC / "course"), lectures, generator=spy)

    assert len(spy.sent) == 3
    assert "the student said: (asked for a hint instead of trying)" in spy.sent[1]
    assert f"the student said: {WRONG_TRY}" in spy.sent[2]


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
