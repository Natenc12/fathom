"""The worked-example eval suite (GRCT-68's examples part), on the free stand-in.

The stand-in copies a solved problem's lines; it does not read. So this proves the machinery:
a small course with two solved problems goes through the library, every question is asked in the
example mode and scored, and a topic with no solved problem is refused. It says nothing about how
well Claude writes examples, and no recorded Claude replies exist for it: only the owner records
those (AGENTS.md).
"""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

from gct.eval.examples import score_examples
from gct.eval.questions import load_questions
from gct.eval.runner import ask_examples, load_course
from gct.grounder.example import Part, Practice, Worked
from gct.providers.standin import StandInGeneration

EXAMPLES = Path(__file__).resolve().parents[3] / "eval" / "examples"
COURSE = load_course(EXAMPLES / "course")
QUESTIONS = load_questions(EXAMPLES / "questions.jsonl", suite="examples")


def test_every_example_question_is_scored_as_expected_on_the_stand_in():
    answers = ask_examples(COURSE, QUESTIONS, generator=StandInGeneration())

    scores = score_examples(QUESTIONS, answers)

    assert [(score.question_id, score.problems) for score in scores if not score.passed] == []
    assert [score.question_id for score in scores] == ["e001", "e002", "e003", "e004", "e005"]


def test_the_two_solved_problems_come_back_with_every_step_on_the_page_that_solves_it():
    answers = ask_examples(COURSE, QUESTIONS, generator=StandInGeneration())

    sediment = answers["e001"].result
    recharge = answers["e002"].result

    assert isinstance(sediment, Worked)
    assert [(c.file, c.page_or_slide) for c in sediment.citations] == [
        ("Lecture 04 Storage.pdf", 2)
    ]
    assert [step.text for step in sediment.steps][0].startswith("Write the loss rate as a fraction")
    assert isinstance(recharge, Worked)
    assert len(recharge.steps) == 3
    assert "PELICAN" not in " ".join(part.text for part in (*recharge.steps, recharge.answer))


def test_an_example_for_a_topic_the_files_do_not_solve_fails_and_a_refusal_for_a_solved_one_fails():
    answers = ask_examples(COURSE, QUESTIONS, generator=StandInGeneration())
    solved, refused = answers["e001"], answers["e003"]
    assert isinstance(solved.result, Worked)

    swapped = {**answers, "e001": replace(solved, result=refused.result)}
    swapped["e003"] = replace(refused, result=solved.result)
    by_id = {score.question_id: score for score in score_examples(QUESTIONS, swapped)}

    assert by_id["e001"].problems == ("expected a worked example, got REFUSAL",)
    assert by_id["e003"].problems == ("expected a refusal, got GROUNDED",)


def test_an_uncited_step_fails_the_question():
    answers = ask_examples(COURSE, QUESTIONS, generator=StandInGeneration())
    asked = answers["e001"]
    assert isinstance(asked.result, Worked)
    steps = [Part(step.text, []) for step in asked.result.steps]
    uncited = Worked(problem=asked.result.problem, steps=steps, answer=asked.result.answer)

    [first, *_] = score_examples(QUESTIONS, {**answers, "e001": replace(asked, result=uncited)})

    assert first.problems == (
        "step 1 has no citation",
        "step 2 has no citation",
        "step 3 has no citation",
    )


def test_citations_on_the_wrong_page_fail_the_question():
    answers = ask_examples(COURSE, QUESTIONS, generator=StandInGeneration())
    asked = answers["e001"]
    assert isinstance(asked.result, Worked)

    def elsewhere(part: Part) -> Part:
        [cited] = part.citations or [None]
        return Part(part.text, [] if cited is None else [replace(cited, page_or_slide=3)])

    moved = Worked(
        problem=elsewhere(asked.result.problem),
        steps=[elsewhere(step) for step in asked.result.steps],
        answer=elsewhere(asked.result.answer),
    )

    [first, *_] = score_examples(QUESTIONS, {**answers, "e001": replace(asked, result=moved)})

    assert first.problems == ("no citation points at the expected page",)


def test_practice_problems_for_the_same_questions_are_made_up_and_cite_nothing():
    answered = [q for q in QUESTIONS if q.expectation == "answer"]

    answers = ask_examples(COURSE, answered, generator=StandInGeneration(), practice=True)

    for asked in answers.values():
        assert isinstance(asked.result, Practice)
        assert asked.result.citations == []
