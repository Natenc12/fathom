"""Worked examples and practice problems.

The captain's words: a solved problem from the class's own files, laid out step by step with every
step cited; and, as a separate kind, practice problems that Claude makes up, always marked as
such and never cited. Replies are scripted, so each test reaches one way a model's reply can go
wrong, which a real model would never produce on demand.
"""

from __future__ import annotations

import pytest

from gct.grounder.answer import (
    ERROR_KIND_PROVIDER_TRANSIENT,
    Failed,
    GrounderState,
    IntegrityFlagged,
    Refusal,
)
from gct.grounder.example import (
    MAX_STEPS,
    Judged,
    Practice,
    Worked,
    check_answer,
    practice_problem,
    worked_example,
)
from gct.providers.base import TransientGenerationError

SOLVED = (
    "PROBLEM: A reservoir holds 40 million cubic metres and loses 0.5 percent a year. "
    "How much is lost in a year? [S1]\n"
    "STEP 1: Write 0.5 percent as 0.005. [S1]\n"
    "STEP 2: Multiply 40 million by 0.005 to get 0.2 million. [S1][S2]\n"
    "ANSWER: 0.2 million cubic metres a year. [S2]"
)


def test_a_cited_example_comes_back_whole_with_each_part_resolved_to_its_chunk(chunks, scripted):
    found = worked_example("sediment", chunks(2), generator=scripted(SOLVED))

    assert isinstance(found, Worked)
    assert found.problem.text.startswith("A reservoir holds 40 million")
    assert [step.text for step in found.steps] == [
        "Write 0.5 percent as 0.005.",
        "Multiply 40 million by 0.005 to get 0.2 million.",
    ]
    assert found.answer.text == "0.2 million cubic metres a year."
    assert [c.chunk_id for c in found.steps[1].citations] == ["chunk-1", "chunk-2"]
    assert [(c.label, c.file, c.page_or_slide) for c in found.citations] == [
        ("S1", "lecture-1.pdf", 1),
        ("S2", "lecture-2.pdf", 2),
    ]
    assert found.state is GrounderState.GROUNDED


def test_the_model_is_told_to_refuse_and_a_refusal_shows_no_example(chunks, scripted):
    found = worked_example(
        "pumping tests",
        chunks(2),
        generator=scripted("NO EXAMPLE: no pumping test is solved in the sources."),
    )

    assert isinstance(found, Refusal)
    assert found.coverage.gaps == ["no pumping test is solved in the sources."]


def test_nothing_retrieved_refuses_without_asking_the_model(chunks, scripted):
    model = scripted()

    found = worked_example("anything", [], generator=model)

    assert isinstance(found, Refusal)
    assert model.call_count == 0


def test_a_step_with_no_citation_is_retried_and_the_second_try_is_shown(chunks, scripted):
    uncited = SOLVED.replace(
        "STEP 1: Write 0.5 percent as 0.005. [S1]", "STEP 1: Write it as 0.005."
    )
    model = scripted(uncited, SOLVED)

    found = worked_example("sediment", chunks(2), generator=model)

    assert isinstance(found, Worked)
    assert model.call_count == 2


def test_two_replies_with_a_made_up_label_show_nothing_and_say_why(chunks, scripted):
    invented = SOLVED.replace("[S2]", "[S9]")

    found = worked_example("sediment", chunks(2), generator=scripted(invented, invented))

    assert isinstance(found, IntegrityFlagged)
    assert found.answer_prose is None
    assert found.citations == []
    assert any("[S9]" in reason for reason in found.integrity.reasons)


@pytest.mark.parametrize("labels", ["[S99999999999]", "[S1] [S99999999999]"])
def test_a_step_with_a_label_too_long_to_be_a_source_is_never_shown(chunks, scripted, labels):
    invented = SOLVED.replace("0.005. [S1]", f"0.005. {labels}")

    found = worked_example("sediment", chunks(2), generator=scripted(invented, invented))

    assert isinstance(found, IntegrityFlagged)
    [why] = found.integrity.reasons
    assert "STEP 1" in why and "too long" in why


def test_steps_out_of_order_or_a_missing_answer_are_never_shown(chunks, scripted):
    jumbled = SOLVED.replace("STEP 2", "STEP 3")
    headless = SOLVED.rsplit("\n", 1)[0]

    for reply in (jumbled, headless):
        found = worked_example("sediment", chunks(2), generator=scripted(reply, reply))
        assert isinstance(found, IntegrityFlagged)


def test_more_steps_than_the_limit_are_refused(chunks, scripted):
    many = "\n".join(
        ["PROBLEM: A problem. [S1]"]
        + [f"STEP {n}: Do a thing. [S1]" for n in range(1, MAX_STEPS + 2)]
        + ["ANSWER: Done. [S1]"]
    )

    found = worked_example("anything", chunks(1), generator=scripted(many, many))

    assert isinstance(found, IntegrityFlagged)


def test_prose_before_the_example_is_not_accepted(chunks, scripted):
    chatty = f"Sure, here is one.\n{SOLVED}"

    found = worked_example("sediment", chunks(2), generator=scripted(chatty, chatty))

    assert isinstance(found, IntegrityFlagged)


def test_a_step_can_run_over_several_lines(chunks, scripted):
    wrapped = SOLVED.replace(
        "Write 0.5 percent as 0.005. [S1]", "Write 0.5 percent\nas 0.005. [S1]"
    )

    found = worked_example("sediment", chunks(2), generator=scripted(wrapped))

    assert isinstance(found, Worked)
    assert found.steps[0].text == "Write 0.5 percent\nas 0.005."


def test_a_provider_that_is_busy_twice_is_a_failure_not_a_refusal(chunks, scripted):
    busy = TransientGenerationError("busy")

    found = worked_example("sediment", chunks(2), generator=scripted(busy, busy))

    assert isinstance(found, Failed)


def test_a_busy_provider_after_a_made_up_label_is_a_failure_and_not_a_flag(chunks, scripted):
    invented = SOLVED.replace("[S2]", "[S9]")

    found = worked_example(
        "sediment",
        chunks(2),
        generator=scripted(invented, TransientGenerationError("busy")),
    )

    assert isinstance(found, Failed)
    assert found.error.kind == ERROR_KIND_PROVIDER_TRANSIENT


def test_the_example_reports_writing_then_how_many_sources_it_cites(chunks, scripted):
    stages: list[tuple[str, int | None]] = []

    worked_example(
        "sediment",
        chunks(2),
        generator=scripted(SOLVED),
        on_stage=lambda stage, cited: stages.append((stage, cited)),
    )

    assert stages == [("writing", None), ("checking", 2)]


MADE_UP = (
    "PROBLEM: A lake holds 60 million cubic metres and loses 0.5 percent a year. How much?\n"
    "STEP 1: Write 0.5 percent as 0.005.\n"
    "STEP 2: Multiply 60 million by 0.005.\n"
    "ANSWER: 0.3 million cubic metres a year."
)


def test_a_practice_problem_has_no_citations_and_no_source_to_point_at(chunks, scripted):
    found = practice_problem("sediment", chunks(2), generator=scripted(MADE_UP))

    assert isinstance(found, Practice)
    assert found.citations == []
    assert all(part.citations == [] for part in (found.problem, *found.steps, found.answer))
    assert found.answer.text == "0.3 million cubic metres a year."


def test_a_practice_problem_that_cites_a_source_is_rejected_so_it_cannot_pass_as_course_material(
    chunks, scripted
):
    posing = MADE_UP.replace("How much?", "How much? [S1]")

    found = practice_problem("sediment", chunks(2), generator=scripted(posing, posing))

    assert isinstance(found, IntegrityFlagged)
    assert any("source label" in reason for reason in found.integrity.reasons)


def test_a_practice_problem_may_have_no_steps(chunks, scripted):
    found = practice_problem(
        "sediment",
        chunks(1),
        generator=scripted("PROBLEM: What is 2 plus 2?\nANSWER: 4"),
    )

    assert isinstance(found, Practice)
    assert found.steps == []


def test_the_same_answer_written_with_other_punctuation_is_correct_without_asking(scripted):
    model = scripted()

    judged = check_answer(
        "p", "17 million cubic metres a year", "17.0 Million cubic metres, a year.", generator=model
    )

    assert not isinstance(judged, Failed)
    assert judged.verdict == "correct"
    assert model.call_count == 0


@pytest.mark.parametrize(
    ("expected", "given"),
    [
        ("-5 m/s", "\u22125 m/s"),
        ("5\u201310", "5-10"),
        ("(1, 2)", "(1,2)"),
        ("(3, -5)", "(3,\u22125)"),
        ("1,500.50 m", "1500.5 m"),
    ],
)
def test_a_minus_sign_or_spacing_typed_another_way_is_correct_without_asking(
    expected, given, scripted
):
    model = scripted()

    judged = check_answer("p", expected, given, generator=model)

    assert not isinstance(judged, Failed)
    assert judged.verdict == "correct"
    assert model.call_count == 0


@pytest.mark.parametrize(
    ("expected", "given"),
    [
        ("\u22125 m/s", "5 m/s"),
        ("a + b", "a \u2212 b"),
        ("x > 5", "x < 5"),
        ("x ≥ 3", "x ≤ 3"),
        ("3/4", "3 4"),
        ("1:2", "1 2"),
        ("(3, -5)", "(3 - 5)"),
        ("3, √2", "3√2"),
        ("√2", "2"),
        ("50%", "50"),
        ("5!", "5"),
        ("x²", "x"),
        ("x^2 + 3", "x + 2^3"),
        ("5 × 10⁻³ mol", "5 × 10³ mol"),
        ("6.02 × 10²³", "6.02 × 10²⁴"),
        ("12345678901234567", "12345678901234568"),
        (".5", "5"),
        ("50 m", "5 m"),
        ("12", "1,2"),
        ("{1, 2, 3, ...}", "{1, 2, 3}"),
        ("[1 2; 3 4]", "[1 2 3 4]"),
        ("12 μg", "12 g"),
        ("5 mW", "5 MW"),
        ("5 mbar", "5 Mbar"),
        ("Bb", "BB"),
        ("AaBb", "AABB"),
        ("Aabbcc", "aabbcc"),
        ("AaBbCcDd", "AABBCCDD"),
        ("p ∧ q", "p ∨ q"),
        ("¬P", "P"),
        ("f'(x)", "f(x)"),
        ("__init__", "init"),
        ("β", "α"),
        ("Вода", "Огонь"),
        ("水", "火"),
    ],
)
def test_an_answer_that_differs_by_a_sign_a_symbol_or_a_letter_is_judged_not_waved_through(
    expected, given, scripted
):
    model = scripted("VERDICT: not yet\nFEEDBACK: Look at the last step again.")

    judged = check_answer("p", expected, given, generator=model)

    assert not isinstance(judged, Failed)
    assert judged.verdict == "not yet"
    assert model.call_count == 1


def test_a_wrong_answer_gets_a_nudge_and_never_the_correct_answer(scripted):
    model = scripted("VERDICT: not yet\nFEEDBACK: Look at step 2 again.")

    judged = check_answer("p", "0.2 million", "2 million", generator=model)

    assert not isinstance(judged, Failed)
    assert (judged.verdict, judged.feedback) == ("not yet", "Look at step 2 again.")


def test_feedback_that_gives_the_answer_away_is_replaced(scripted):
    model = scripted("VERDICT: not yet\nFEEDBACK: The answer is 0.2 million.")

    judged = check_answer("p", "0.2 million", "2 million", generator=model)

    assert not isinstance(judged, Failed)
    assert judged.verdict == "not yet"
    assert "0.2" not in judged.feedback


def test_a_nudge_that_states_the_result_is_replaced_even_when_the_answer_is_a_whole_sentence(
    scripted,
):
    sentence = "The Kell Reservoir loses 0.2 million cubic metres of storage each year."
    model = scripted("VERDICT: not yet\nFEEDBACK: You should get 0.2 million.")

    judged = check_answer("p", sentence, "2 million", generator=model)

    assert not isinstance(judged, Failed)
    assert judged.verdict == "not yet"
    assert "0.2" not in judged.feedback


@pytest.mark.parametrize(
    ("expected", "nudge"),
    [("x = -5", "It should be \u22125, not 5."), ("x = \u22125", "You should get -5.")],
)
def test_a_nudge_that_states_a_negative_result_is_replaced_whichever_minus_sign_it_uses(
    expected, nudge, scripted
):
    model = scripted(f"VERDICT: not yet\nFEEDBACK: {nudge}")

    judged = check_answer("p", expected, "7", generator=model)

    assert not isinstance(judged, Failed)
    assert judged.verdict == "not yet"
    assert "5" not in judged.feedback


def test_a_nudge_that_names_only_a_step_number_is_kept_when_the_answer_has_other_numbers(scripted):
    model = scripted("VERDICT: not yet\nFEEDBACK: Check your arithmetic in step 3.")

    judged = check_answer("p", "0.2 million", "2 million", generator=model)

    assert not isinstance(judged, Failed)
    assert judged.feedback == "Check your arithmetic in step 3."


def test_bold_part_headers_are_read_with_the_colon_inside_or_outside_the_bold(chunks, scripted):
    bold = (
        "**PROBLEM:** A reservoir loses 0.5 percent a year. [S1]\n"
        "**STEP 1**: Write 0.5 percent as 0.005. [S1]\n"
        "**ANSWER**: 0.2 million. [S1]"
    )

    found = worked_example("sediment", chunks(1), generator=scripted(bold))

    assert isinstance(found, Worked)
    assert [step.text for step in found.steps] == ["Write 0.5 percent as 0.005."]


def test_a_judge_that_will_not_follow_the_format_is_a_failure_not_a_verdict(scripted):
    model = scripted("Looks fine to me!", "I think so")

    judged = check_answer("p", "0.2 million", "2 million", generator=model)

    assert isinstance(judged, Failed)


@pytest.mark.parametrize(
    ("reply", "expected"),
    [
        (
            "VERDICT: not yet\nFEEDBACK: Look at step 2.\n\nWait, 1/5 is 0.2.\n\nVERDICT: correct",
            Judged("correct", ""),
        ),
        ("VERDICT: not yet, or is it?\nVERDICT: correct", Judged("correct", "")),
        ("**VERDICT: not yet**\nWait, 1/5 is 0.2.\nVERDICT: correct", Judged("correct", "")),
        (
            "VERDICT: correct\nWait, the unit is wrong.\nVERDICT: not yet\nFEEDBACK: See the unit.",
            Judged("not yet", "See the unit."),
        ),
        (
            "VERDICT: not yet\nFEEDBACK: Divide by five.\nWait, that says too much.\n"
            "VERDICT: not yet\nFEEDBACK: Look at step 2.",
            Judged("not yet", "Look at step 2."),
        ),
    ],
)
def test_the_last_verdict_counts_when_the_judge_changes_its_mind(reply, expected, scripted):
    model = scripted(reply)

    assert check_answer("p", "0.2 million", "a fifth of a million", generator=model) == expected
    assert model.call_count == 1


WORDS_AFTER = [
    "VERDICT: not yet\nFEEDBACK: Look at step 2.\nWait, 1/5 is 0.2. That is right after all.",
    "VERDICT: not yet\nWait, 1/5 is 0.2. That is right after all.",
    "VERDICT: correct\nWait, the unit is wrong.",
    "VERDICT: not yet\nWait, 1/5 is 0.2.\n**VERDICT: correct**",
    "VERDICT: not yet\nWait, 1/5 is 0.2.\nVERDICT (revised): correct",
    "VERDICT: not yet\nWait, 1/5 is 0.2. Corrected verdict: correct",
    "VERDICT: not yet\n## Verdict\ncorrect",
    "VERDICT: not yet\nFEEDBACK: Divide by five.\nWait, too much.\nFEEDBACK: Look at step 2.",
    "VERDICT: not yet\nFEEDBACK: Divide by five.\n**FEEDBACK:** Look at step 2.",
    "VERDICT: not yet\nFEEDBACK:\nWait, that is right after all.",
]


@pytest.mark.parametrize("unsettled", WORDS_AFTER)
@pytest.mark.parametrize(
    ("second", "expected"),
    [
        ("VERDICT: correct", Judged("correct", "")),
        ("VERDICT: not yet\nFEEDBACK: Look at step 3.", Judged("not yet", "Look at step 3.")),
    ],
)
def test_a_judge_that_writes_on_after_its_verdict_is_asked_again(
    unsettled, second, expected, scripted
):
    model = scripted(unsettled, second)

    assert check_answer("p", "0.2 million", "a fifth of a million", generator=model) == expected
    assert model.call_count == 2


@pytest.mark.parametrize("unsettled", WORDS_AFTER)
def test_a_judge_that_writes_on_after_its_verdict_twice_is_a_failure_not_a_verdict(
    unsettled, scripted
):
    model = scripted(unsettled, unsettled)

    judged = check_answer("p", "0.2 million", "a fifth of a million", generator=model)

    assert isinstance(judged, Failed)
    assert model.call_count == 2


@pytest.mark.parametrize(
    ("reply", "expected"),
    [
        ("The student wrote a fifth, which is 0.2.\nVERDICT: correct", Judged("correct", "")),
        (
            'The student wrote "Verdict: reject H0", which matches.\nVERDICT: correct\n',
            Judged("correct", ""),
        ),
        ("VERDICT: correct\nFEEDBACK: Well done.", Judged("correct", "")),
        ("Verdict: Not yet\nFeedback: Look at step 2.", Judged("not yet", "Look at step 2.")),
        (
            "VERDICT: not yet\r\n\r\nFEEDBACK: Your verdict: 'reject' does not follow.\r\n",
            Judged("not yet", "Your verdict: 'reject' does not follow."),
        ),
    ],
)
def test_one_clear_verdict_at_the_end_counts_at_once(reply, expected, scripted):
    model = scripted(reply)

    assert check_answer("p", "0.2 million", "a fifth of a million", generator=model) == expected
    assert model.call_count == 1
