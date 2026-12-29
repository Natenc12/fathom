"""Limits and retries in Review that a student would notice: when a question comes back, which
questions are fit to ask, and what a check shows when Claude's reply is not quite right."""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from gct.library import Library
from gct.providers.base import Message, TransientGenerationError
from gct.review import session
from gct.review.check import Checked, Unchecked, check
from gct.review.schedule import after_remembered
from gct.review.write import Unwritten, Written, judged, write

SENTENCE = "The Tamsk Aquifer is recharged at about 85 millimetres per year."
PAGE = f"Lecture 7: Recharge\n\n{SENTENCE}"
QUESTION = "At what rate is the aquifer recharged?"
WRITTEN = f"QUESTION: {QUESTION}\nANSWER: {SENTENCE}"
CHECKED = f"VERDICT: remembered\nQUOTE: {SENTENCE}"
TODAY = date(2026, 12, 18)


class Scripted:
    model_id = "scripted"

    def __init__(self, *replies: str | Exception) -> None:
        self.replies = list(replies)
        self.asked = 0

    def generate(self, messages: list[Message]) -> str:
        self.asked += 1
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


@pytest.mark.parametrize(("streak", "days"), [(0, 3), (1, 7), (2, 14), (3, 30), (4, 60), (5, 60)])
def test_each_time_a_question_is_remembered_it_stays_away_longer(streak: int, days: int):
    assert after_remembered(streak, TODAY) == (streak + 1, TODAY + timedelta(days=days))


@pytest.mark.parametrize(
    "reply",
    [
        pytest.param(f"QUESTION:\nANSWER: {SENTENCE}", id="no question"),
        pytest.param(f"QUESTION: {'a' * 301}\nANSWER: {SENTENCE}", id="a very long question"),
    ],
)
def test_a_blank_or_very_long_question_is_never_asked(reply: str):
    assert judged(reply, PAGE) == Unwritten("the question was empty or too long")


def test_a_question_without_an_answer_from_the_page_is_never_asked():
    assert judged(f"QUESTION: {QUESTION}\nANSWER:", PAGE) == Unwritten(
        "the answer was empty or too long"
    )


def test_a_question_of_300_letters_and_an_answer_of_45_words_are_the_longest_kept():
    words = [f"word{number}" for number in range(60)]
    page = " ".join(words)
    question = "a" * 300

    longest = " ".join(words[:45])
    assert judged(f"QUESTION: {question}\nANSWER: {longest}", page) == Written(question, longest)
    too_long = " ".join(words[:46])
    assert judged(f"QUESTION: {question}\nANSWER: {too_long}", page) == Unwritten(
        "the answer was empty or too long"
    )


def test_claude_is_asked_once_for_a_question_it_writes_well():
    model = Scripted(WRITTEN, WRITTEN)
    assert write(PAGE, model) == Written(QUESTION, SENTENCE)
    assert model.asked == 1


def test_a_declined_page_is_not_sent_twice_when_the_reply_ends_with_a_blank_line():
    model = Scripted("UNWRITABLE\n\n", WRITTEN)
    assert write(PAGE, model) == Unwritten("the passage holds nothing worth asking")
    assert model.asked == 1


def test_an_answer_is_still_checked_when_claude_is_busy_the_first_time():
    model = Scripted(TransientGenerationError("busy"), CHECKED)
    assert check(PAGE, QUESTION, SENTENCE, "85 mm", model) == Checked("remembered", SENTENCE)


def test_an_answer_claude_stays_too_busy_to_check_is_left_unchecked_with_the_last_reason():
    model = Scripted(TransientGenerationError("busy"), TransientGenerationError("still busy"))
    assert check(PAGE, QUESTION, SENTENCE, "85 mm", model) == Unchecked("still busy")


def test_a_check_that_quotes_nothing_shows_the_saved_answer_not_a_blank():
    model = Scripted("VERDICT: missed\nQUOTE:")
    assert check(PAGE, QUESTION, SENTENCE, "300", model) == Checked("missed", SENTENCE)


def test_a_verdict_with_a_capital_letter_or_a_space_after_it_counts():
    model = Scripted(f"VERDICT: Remembered \nQUOTE: {SENTENCE}")
    assert check(PAGE, QUESTION, SENTENCE, "85 mm", model) == Checked("remembered", SENTENCE)


def test_adding_a_page_with_nothing_worth_asking_says_so_and_adds_nothing(
    hydrology: tuple[Library, str],
):
    library, class_id = hydrology
    [page] = library.passages_to_ask_about(class_id, 1)

    added = session.add(
        library, class_id, page.id, Scripted("UNWRITABLE"), "scripted", "answer", TODAY
    )

    assert added == session.Added(None, False, "the passage holds nothing worth asking")
    assert library.review_question_on(class_id, page.id) is None


def test_a_question_with_a_formula_is_measured_and_compared_by_the_words_a_student_sees():
    formula = r"\(" + " + ".join([r"\frac{\sigma^{2}}{n}"] * 20) + r"\)"
    assert len(formula) > 300
    assert judged(f"QUESTION: What is {formula}?\nANSWER: {SENTENCE}", PAGE) == Written(
        f"What is {formula}?", SENTENCE
    )

    page = "The mean is x = 1/n."
    given = judged("QUESTION: Is it so that \\(x = \\frac{1}{n}\\)?\nANSWER: x = 1/n", page)
    assert given == Unwritten("the question already contained its whole answer")
