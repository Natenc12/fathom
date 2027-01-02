"""A reply with a long run of spaces or empty lines is read at once, like any other."""

from __future__ import annotations

import time

import pytest

from gct.grounder.answer import Failed, Grounded, Partial, answer
from gct.grounder.example import Judged, check_answer, worked_example
from gct.grounder.guide import GuideHint, guide

SPACES = " " * 60_000
SECONDS_ALLOWED = 2

ANSWER = "Base flow is fed by groundwater [S1].\nCOVERAGE: complete"
STEP = (
    "HINT: Look at the river [S1].\nQUESTION: From where?\n"
    "CHOICE: Groundwater\nCHOICE: Snow\nCOVERAGE: complete"
)


@pytest.mark.parametrize(
    ("ask", "whole", "shown", "asked_again"),
    [(answer, ANSWER, Grounded, []), (guide, STEP, GuideHint, [STEP])],
    ids=["an answer", "a guided step, which is asked again"],
)
@pytest.mark.parametrize(
    "odd", [f"{SPACES}x\n", f"COVERAGE{SPACES}x\n"], ids=["a line", "a broken coverage line"]
)
def test_a_reply_with_a_long_run_of_spaces_is_read_at_once(
    chunks, scripted, ask, whole: str, shown: type, asked_again: list[str], odd: str
):
    more = ("owner",) if ask is answer else ()
    model = scripted(whole.replace("COV", f"{odd}COV"), *asked_again)
    began = time.process_time()

    found = ask("q", chunks(1), *more, generator=model)

    assert time.process_time() - began < SECONDS_ALLOWED
    assert isinstance(found, shown)
    assert len(model.calls) == 1 + len(asked_again)


def test_a_coverage_line_with_a_long_run_of_spaces_is_read_at_once(chunks, scripted):
    reply = f"Base flow is fed by groundwater [S1].\nCOVERAGE: gaps: recharge{SPACES[:2000]}rates"
    began = time.process_time()

    found = answer("q", chunks(1), "owner", generator=scripted(reply))

    assert time.process_time() - began < SECONDS_ALLOWED
    assert isinstance(found, Partial)


def test_an_example_line_with_a_long_run_of_spaces_is_read_at_once(chunks, scripted):
    reply = f"ANSWER{SPACES}x"
    began = time.process_time()

    worked_example("q", chunks(1), generator=scripted(reply, reply))

    assert time.process_time() - began < SECONDS_ALLOWED


def test_an_example_with_very_many_empty_lines_is_read_at_once(chunks, scripted):
    reply = "ANSWER: 4 [S1]" + " \n" * 1_000_000 + "x"
    began = time.process_time()

    worked_example("q", chunks(1), generator=scripted(reply, reply))

    assert time.process_time() - began < 10


def test_a_check_with_many_empty_lines_is_read_at_once(scripted):
    lines = "\n" * 60_000
    without_verdict, words_after = f"{lines}x", f"VERDICT: not yet{lines}x"
    whole = f"x{lines}VERDICT: not yet{lines}"
    began = time.process_time()

    unsettled = check_answer("p", "4", "5", generator=scripted(without_verdict, words_after))
    judged = check_answer("p", "4", "5", generator=scripted(words_after, whole))

    assert time.process_time() - began < SECONDS_ALLOWED
    assert isinstance(unsettled, Failed)
    assert isinstance(judged, Judged)


def test_a_nudge_with_very_many_spaces_is_read_at_once(scripted):
    began = time.process_time()

    judged = check_answer(
        "p", "4", "5", generator=scripted(f"VERDICT: not yet\nFEEDBACK: a{SPACES}x")
    )

    assert time.process_time() - began < SECONDS_ALLOWED
    assert judged == Judged("not yet", f"a{SPACES}x")


def test_a_wrong_answer_with_a_blank_hint_gets_the_ready_one(scripted):
    judged = check_answer("p", "4", "5", generator=scripted("VERDICT: not yet\nFEEDBACK:  "))

    assert isinstance(judged, Judged)
    assert judged.feedback == "Not quite. Read the steps again and see where yours differs."


def test_a_practice_answer_that_cannot_be_checked_says_what_to_do_next(scripted):
    judged = check_answer("p", "4", "5", generator=scripted("no verdict", "none either"))

    assert isinstance(judged, Failed)
    assert judged.error.message == (
        "Your answer could not be checked this time. Press Check to try again."
    )
