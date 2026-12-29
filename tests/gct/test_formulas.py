"""Formulas in LaTeX: every prompt whose words a student reads asks for them the same way, and
wherever a formula cannot be drawn it reads as text, the same as the window reads it."""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from gct import formulas
from gct.formulas import in_plain_words
from gct.grounder import answer, example, guide
from gct.review import write

READ_THE_SAME = json.loads(
    (Path(__file__).parents[1] / "formulas.json").read_text(encoding="utf-8")
)
FROM_THE_FILES = {
    "answers": answer._SYSTEM_PROMPT,
    "worked examples": example._EXAMPLE_PROMPT,
    "Guide me": guide._SHARED_RULES,
    "Review's questions": write.SYSTEM_PROMPT,
}
MADE_UP = {"practice problems": example._PRACTICE_PROMPT, "feedback": example._JUDGE_PROMPT}
ON_ONE_LINE = {"Guide me", "Review's questions", "feedback"}


@pytest.mark.parametrize("each", READ_THE_SAME, ids=lambda each: each["written"][:30])
def test_a_formula_reads_as_text_the_same_as_in_the_window(each):
    assert in_plain_words(each["written"]) == each["plain"]


@pytest.mark.parametrize("name", [*FROM_THE_FILES, *MADE_UP])
def test_every_prompt_whose_words_a_student_reads_asks_for_formulas_in_latex(name):
    prompt = {**FROM_THE_FILES, **MADE_UP}[name]

    assert formulas.AS_LATEX in prompt
    assert r"between \( and \), never with dollar signs" in prompt
    assert (formulas.IN_ONE_LINE in prompt) == (name in ON_ONE_LINE)
    assert (formulas.ON_ITS_OWN_LINE in prompt) == (name not in ON_ONE_LINE)


@pytest.mark.parametrize("name", ["answers", "worked examples", "Guide me"])
def test_a_formula_from_the_files_is_copied_and_a_garbled_one_is_never_passed_off_as_whole(name):
    assert formulas.AS_STATED in FROM_THE_FILES[name]
    for rule in ("do not correct or complete it", "write the clear part and say that the rest"):
        assert rule in formulas.AS_STATED


def test_a_review_question_copies_a_formula_and_never_asks_about_a_garbled_one():
    rule = "Copy a formula as the passage has it; do not correct or complete it, and do not ask"
    assert rule in write.SYSTEM_PROMPT


def test_guide_me_may_make_up_the_wrong_choices():
    before, rule = guide._SHARED_RULES.split(formulas.AS_STATED)

    assert before.endswith("In the HINT and QUESTION lines: ")
    assert "make them plausible" in before
    assert "never write" not in rule


def test_an_answer_may_put_numbers_into_a_formula_and_show_the_steps():
    assert formulas.WITH_STEPS in answer._SYSTEM_PROMPT


def test_a_formula_no_one_ended_and_a_long_reply_full_of_marks_are_left_as_written():
    for text in (r"\( x", r"a \) b \( c", r"\[ x \)", r"\\(x\\)", r"\( " * 20_000):
        assert in_plain_words(text) == text


@pytest.mark.parametrize(
    "text",
    [
        "\\(" + "{" * 50_000 + "x" + "}" * 50_000 + "\\)",
        "\\(" + "x^{" * 1_300 + "x" + "}" * 90 + "\\)",
        "\\(" + "{" * 1_900 + "x" + "}" * 1_900 + "\\)",
        "\\begin{align}" * 7_000,
        "\\[ \\( " * 15_000,
        "$\\a" * 30_000,
        "`" * 100_000,
        "\\(\\text{" * 12_000,
    ],
    ids=lambda text: text[:14],
)
def test_a_reply_made_to_be_slow_is_read_at_once(text):
    began = time.perf_counter()
    in_plain_words(text)
    assert time.perf_counter() - began < 1
