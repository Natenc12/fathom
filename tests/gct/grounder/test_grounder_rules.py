"""What a student is never shown when a reply is malformed: an example out of shape, a guided step
that is not one short question with short choices, or a check that ends without a usable word."""

from __future__ import annotations

import pytest

from gct.grounder.answer import IntegrityFlagged, Refusal, answer
from gct.grounder.example import (
    MAX_STEPS,
    Judged,
    Practice,
    Worked,
    check_answer,
    practice_problem,
    worked_example,
)
from gct.grounder.guide import MAX_CHOICE_CHARS, MAX_QUESTION_CHARS, GuideHint, guide

PROBLEM = "PROBLEM: How much water does the reservoir lose in a year? [S1]"
FIRST = "STEP 1: Write 0.5 percent as 0.005. [S1]"
SECOND = "STEP 2: Multiply 40 million by 0.005. [S1]"
RESULT = "ANSWER: 0.2 million cubic metres. [S2]"

HINT = "HINT: Look at how the passage says groundwater reaches a river [S1]."
QUESTION = "QUESTION: Where does base flow come from?"
CHOICES = ("CHOICE: Groundwater", "CHOICE: Melting snow")
COVERED = "COVERAGE: complete"


def lines(*parts: str) -> str:
    return "\n".join(parts)


@pytest.mark.parametrize(
    ("reply", "why"),
    [
        pytest.param(
            lines(PROBLEM, FIRST, PROBLEM, RESULT), "exactly one PROBLEM", id="two problems"
        ),
        pytest.param(
            lines(FIRST, PROBLEM, SECOND, RESULT),
            "start with exactly one PROBLEM",
            id="a step before the problem",
        ),
        pytest.param(lines(PROBLEM, FIRST, RESULT, RESULT), "exactly one ANSWER", id="two answers"),
        pytest.param(
            lines(PROBLEM, FIRST, RESULT, SECOND),
            "end with exactly one ANSWER",
            id="a step after the answer",
        ),
        pytest.param(
            lines(PROBLEM, FIRST, RESULT, "NO EXAMPLE: none is solved."),
            "mixed with an example",
            id="an example that also says there is none",
        ),
        pytest.param(lines(PROBLEM, RESULT), "no steps", id="no working at all"),
        pytest.param(
            lines(PROBLEM, "STEP 1:", SECOND, RESULT), "a part is empty", id="an empty step"
        ),
    ],
)
def test_a_worked_example_out_of_shape_is_never_shown(chunks, scripted, reply, why):
    found = worked_example("reservoirs", chunks(2), generator=scripted(reply, reply))

    assert isinstance(found, IntegrityFlagged)
    assert why in "; ".join(found.integrity.reasons)


def test_a_made_up_problem_with_an_empty_answer_is_never_shown(chunks, scripted):
    reply = "PROBLEM: How much is 0.5 percent of 60 million?\nSTEP 1: Multiply.\nANSWER:"

    found = practice_problem("reservoirs", chunks(2), generator=scripted(reply, reply))

    assert isinstance(found, IntegrityFlagged)


def test_an_example_with_the_most_steps_allowed_is_shown_whole(chunks, scripted):
    steps = [f"STEP {number}: Add 1. [S1]" for number in range(1, MAX_STEPS + 1)]

    found = worked_example("sums", chunks(2), generator=scripted(lines(PROBLEM, *steps, RESULT)))

    assert isinstance(found, Worked)
    assert len(found.steps) == MAX_STEPS


def test_a_practice_problem_is_not_made_up_when_no_page_was_found(scripted):
    model = scripted()

    found = practice_problem("reservoirs", [], generator=model)

    assert not isinstance(found, Practice)
    assert isinstance(found, Refusal)
    assert model.call_count == 0


def test_a_wrong_answer_is_still_told_so_when_no_hint_comes_with_the_verdict(scripted):
    found = check_answer("p", "0.2 million", "2", generator=scripted("VERDICT: not yet"))

    assert found == Judged(
        "not yet", "Not quite. Read the steps again and see where yours differs."
    )


def test_a_right_answer_counts_whatever_the_capitals_of_the_verdict(scripted):
    found = check_answer("p", "0.2 million", "a fifth", generator=scripted("Verdict: Correct"))

    assert found == Judged("correct", "")


def test_a_hint_that_names_an_answer_of_words_alone_is_replaced(scripted):
    reply = "VERDICT: not yet\nFEEDBACK: Rivers in a drought live on base flow."

    found = check_answer("p", "Base flow", "Runoff", generator=scripted(reply))

    assert isinstance(found, Judged)
    assert found.verdict == "not yet"
    assert "base flow" not in found.feedback


ONE_SHORT = "one short question"
SHORT_CHOICES = "short choices"


@pytest.mark.parametrize(
    ("reply", "why"),
    [
        pytest.param(lines(QUESTION, *CHOICES, COVERED), "no hint", id="no hint"),
        pytest.param(
            lines(HINT, f"{QUESTION} And when?", *CHOICES, COVERED),
            ONE_SHORT,
            id="two questions at once",
        ),
        pytest.param(
            lines(HINT, f"QUESTION: {'a' * MAX_QUESTION_CHARS}?", *CHOICES, COVERED),
            ONE_SHORT,
            id="a very long question",
        ),
        pytest.param(
            lines(HINT, QUESTION, *CHOICES, f"CHOICE: {'a' * (MAX_CHOICE_CHARS + 1)}", COVERED),
            SHORT_CHOICES,
            id="a very long choice",
        ),
        pytest.param(
            lines(HINT, QUESTION, *CHOICES, "CHOICE:", COVERED), SHORT_CHOICES, id="a blank choice"
        ),
        pytest.param(
            lines(*CHOICES, "COVERAGE: gaps: base flow"), "no hint", id="choices for no question"
        ),
    ],
)
def test_a_guided_step_a_student_could_not_use_is_never_shown(chunks, scripted, reply, why):
    found = guide("What is base flow?", chunks(2), generator=scripted(reply, reply))

    assert isinstance(found, IntegrityFlagged)
    assert why in "; ".join(found.integrity.reasons)


def test_the_longest_question_and_choice_allowed_are_shown_whole(chunks, scripted):
    question, choice = "a" * (MAX_QUESTION_CHARS - 1) + "?", "b" * MAX_CHOICE_CHARS
    reply = lines(HINT, f"QUESTION: {question}", *CHOICES, f"CHOICE: {choice}", COVERED)

    found = guide("What is base flow?", chunks(2), generator=scripted(reply))

    assert isinstance(found, GuideHint)
    assert (found.question, found.choices[-1]) == (question, choice)


def test_a_guided_step_says_when_it_is_written_and_when_its_sources_are_checked(chunks, scripted):
    stages: list[tuple[str, int | None]] = []
    reply = lines(HINT, QUESTION, *CHOICES, COVERED)

    guide(
        "What is base flow?",
        chunks(2),
        generator=scripted(reply),
        on_stage=lambda stage, cited: stages.append((stage, cited)),
    )

    assert stages == [("writing", None), ("checking", 1)]


def test_sources_are_listed_in_the_order_of_their_numbers(chunks, scripted):
    order = [33, 17, 2]
    prose = " ".join(f"Claim [S{number}]." for number in order)

    found = answer("q", chunks(33), "owner", generator=scripted(f"{prose}\n{COVERED}"))

    assert not isinstance(found, Refusal)
    assert [each.label for each in found.citations] == [f"S{number}" for number in sorted(order)]


def test_an_answer_that_could_not_be_checked_still_names_what_the_files_leave_out(chunks, scripted):
    reply = "Base flow is steady [S9].\nCOVERAGE: gaps: how fast it falls"

    found = answer("q", chunks(2), "owner", generator=scripted(reply, reply))

    assert isinstance(found, IntegrityFlagged)
    assert found.coverage.gaps == ["how fast it falls"]
