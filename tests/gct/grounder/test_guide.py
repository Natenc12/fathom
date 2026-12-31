"""Guide me (the plan's question 1: hints first, the full answer on request): pure and offline.

A guided step is a cited hint, one short question and two or three choices, and never the answer.
Scripted replies reach each branch; the stand-in and a real model are not needed.
"""

from __future__ import annotations

import pytest

from gct.grounder.answer import (
    ERROR_KIND_PROVIDER_TRANSIENT,
    MAX_GENERATION_ATTEMPTS,
    Failed,
    GrounderState,
    Refusal,
)
from gct.grounder.guide import (
    MAX_QUESTION_CHARS,
    GuideHint,
    Turn,
    build_messages,
    guide,
)
from gct.providers.base import TransientGenerationError

STEP = (
    "HINT: Look at what the passage says about how groundwater reaches a river [S1].\n"
    "QUESTION: Where does a river's base flow come from?\n"
    "CHOICE: Groundwater\n"
    "CHOICE: Last night's rain\n"
    "CHOICE: Melting snow\n"
    "COVERAGE: complete"
)


TAKEN_BACK = (
    "HINT: The sentence names two things, one for the feet and one for the head [S1].\n\n"
    "Wait — that gives away the kinds of items. Let me restate it.\n\n" + STEP
)


def run(scripted, chunks, reply=STEP, tries=1, **more):
    model = scripted(*[reply] * tries)
    return guide("What is base flow?", chunks(2), generator=model, **more), model


def _asking(question):
    return STEP.replace("Where does a river's base flow come from?", question)


def test_a_good_step_has_a_hint_cited_to_its_page_one_question_and_its_choices(scripted, chunks):
    result, _ = run(scripted, chunks)

    assert isinstance(result, GuideHint)
    assert (
        result.hint == "Look at what the passage says about how groundwater reaches a river [S1]."
    )
    assert [(c.label, c.file, c.page_or_slide) for c in result.citations] == [
        ("S1", "lecture-1.pdf", 1)
    ]
    assert result.question == "Where does a river's base flow come from?"
    assert result.choices == ["Groundwater", "Last night's rain", "Melting snow"]


@pytest.mark.parametrize(
    ("reply", "why"),
    [
        (STEP.replace(" [S1]", ""), "carries no citation label"),
        (
            STEP.replace(" [S1]", "").replace("CHOICE: Groundwater", "CHOICE: Groundwater [S1]"),
            "the hint carries no citation label",
        ),
        (STEP.replace("[S1]", "[S9]"), "were not in the 2 sources"),
        (STEP.replace("[S1]", "[S1] [S99999999999]"), "too long to be one of the 2 sources"),
        (STEP.replace("[S1]", "[S9999999999]"), "were not in the 2 sources"),
        (STEP.replace("come from?", "come from [S9]?"), "were not in the 2 sources"),
        (STEP.replace("Melting snow", "Melting snow [S7]"), "were not in the 2 sources"),
        (STEP.replace("Melting snow", "Melting snow [S77777777777]"), "too long to be one"),
        (
            STEP.replace("QUESTION: Where does a river's base flow come from?", "QUESTION: Think."),
            "question ending in a question mark",
        ),
        (STEP.replace("CHOICE: Last night's rain\nCHOICE: Melting snow\n", ""), "short choices"),
        (
            STEP.replace("CHOICE: Melting snow\n", "CHOICE: a\nCHOICE: b\nCHOICE: c\n"),
            "short choices",
        ),
        (STEP + "\nANSWER: Groundwater [S1]", "never states the answer"),
        (TAKEN_BACK, "more than one HINT line"),
        (
            STEP.replace("CHOICE: Groundwater", "QUESTION: Or from where?\nCHOICE: Groundwater"),
            "more than one QUESTION line",
        ),
        (TAKEN_BACK.replace("\n\nHINT:", "\n\nHINT 2:"), "HINT runs over more than one line"),
        (TAKEN_BACK.replace("\n\nHINT:", "\n\n## HINT:"), "HINT runs over more than one line"),
        (TAKEN_BACK.replace("\n\nHINT: ", "\n\n"), "HINT runs over more than one line"),
        (
            STEP.replace("base flow come from?", "base flow come from?\nWait. Is it groundwater?"),
            "QUESTION runs over more than one line",
        ),
        (
            STEP.replace("CHOICE: Groundwater", "CHOICE: Groundwater\nWait, that is the answer."),
            "CHOICE runs over more than one line",
        ),
        (STEP.replace("COVERAGE: complete", ""), "coverage marker"),
        ("COVERAGE: complete", "has no step"),
        ("I cannot help with that.", "coverage marker"),
        ("", "coverage marker"),
    ],
)
def test_a_step_that_breaks_the_form_is_flagged_after_one_more_try(scripted, chunks, reply, why):
    model = scripted(*[reply] * MAX_GENERATION_ATTEMPTS)

    result = guide("What is base flow?", chunks(2), generator=model)

    assert result.state is GrounderState.INTEGRITY_FLAGGED
    assert why in " ".join(result.integrity.reasons)
    assert len(model.calls) == MAX_GENERATION_ATTEMPTS


@pytest.mark.parametrize(
    "question",
    [
        "من أين يأتي الجريان الأساسي للنهر؟",
        "河流的基流来自哪里？",
        "川の基底流はどこから来ますか？",
    ],
    ids=["Arabic", "Chinese", "Japanese"],
)
def test_a_step_that_asks_with_its_own_script_s_question_mark_is_shown(scripted, chunks, question):
    result, model = run(scripted, chunks, _asking(question))

    assert isinstance(result, GuideHint), result
    assert result.question == question
    assert len(model.calls) == 1


@pytest.mark.parametrize(
    ("question", "why"),
    [
        ("من أين يأتي؟ ومتى؟", "one short question"),
        ("它来自哪里？什么时候？", "one short question"),
        ("What is it called, الجريان؟ And where from?", "one short question"),
        ("Where from? ومتى؟", "one short question"),
        ("它来自哪里？ And when?", "one short question"),
        ("من أين يأتي الجريان الأساسي للنهر.", "question ending in a question mark"),
        ("من أين؟ فكر في ذلك.", "question ending in a question mark"),
        ("Από πού έρχεται;", "question ending in a question mark"),
        ("م" * MAX_QUESTION_CHARS + "؟", "one short question"),
    ],
)
def test_two_questions_or_none_are_still_refused_whichever_marks_they_use(
    scripted, chunks, question, why
):
    result, _ = run(scripted, chunks, _asking(question), tries=MAX_GENERATION_ATTEMPTS)

    assert result.state is GrounderState.INTEGRITY_FLAGGED
    assert why in " ".join(result.integrity.reasons)


def test_a_step_whose_labels_are_in_bold_is_read_like_a_plain_one(scripted, chunks):
    bold = (
        STEP.replace("HINT:", "**HINT:**")
        .replace("QUESTION:", "**QUESTION**:")
        .replace("CHOICE:", "**CHOICE:**")
        .replace("COVERAGE: complete", "**COVERAGE: complete**")
    )

    result, _ = run(scripted, chunks, bold)

    assert isinstance(result, GuideHint)
    assert result.question == "Where does a river's base flow come from?"
    assert result.choices == ["Groundwater", "Last night's rain", "Melting snow"]
    assert result.coverage.complete


def test_a_retry_after_a_busy_model_can_still_give_the_step(scripted, chunks):
    model = scripted(TransientGenerationError("busy"), STEP)

    result = guide("What is base flow?", chunks(2), generator=model)

    assert isinstance(result, GuideHint)


@pytest.mark.parametrize("reply", ["I cannot help with that.", ""], ids=["no labels", "empty"])
def test_a_retry_after_a_reply_with_no_labels_can_still_give_the_step(scripted, chunks, reply):
    model = scripted(reply, STEP)

    result = guide("What is base flow?", chunks(2), generator=model)

    assert isinstance(result, GuideHint)
    assert len(model.calls) == 2


def test_blank_lines_between_the_parts_of_a_step_do_not_break_its_form(scripted, chunks):
    result, model = run(scripted, chunks, STEP.replace("\n", "\r\n\r\n"))

    assert isinstance(result, GuideHint)
    assert len(model.calls) == 1


def test_a_hint_the_model_took_back_is_never_shown_and_it_is_asked_once_more(scripted, chunks):
    model = scripted(TAKEN_BACK, STEP)

    result = guide("What is base flow?", chunks(2), generator=model)

    assert isinstance(result, GuideHint)
    assert (
        result.hint == "Look at what the passage says about how groundwater reaches a river [S1]."
    )
    assert len(model.calls) == 2


def test_a_busy_model_after_a_step_that_broke_the_form_is_a_failure_and_not_a_flag(
    scripted, chunks
):
    model = scripted(STEP.replace("[S1]", "[S9]"), TransientGenerationError("busy"))

    result = guide("What is base flow?", chunks(2), generator=model)

    assert isinstance(result, Failed)
    assert result.error.kind == ERROR_KIND_PROVIDER_TRANSIENT


def test_when_the_files_do_not_cover_the_question_it_is_a_refusal_not_a_hint(scripted, chunks):
    result, _ = run(scripted, chunks, "COVERAGE: gaps: anything about volcanoes")

    assert isinstance(result, Refusal)
    assert result.coverage.gaps == ["anything about volcanoes"]


def test_with_nothing_found_it_refuses_without_asking_the_model(scripted):
    model = scripted()

    result = guide("What is base flow?", [], generator=model)

    assert isinstance(result, Refusal)
    assert model.calls == []


def test_a_provider_failure_is_an_error_not_a_refusal(scripted, chunks):
    model = scripted(RuntimeError("boom"))

    result = guide("What is base flow?", chunks(2), generator=model)

    assert isinstance(result, Failed)


def test_the_prompt_leaves_the_answer_to_the_student_and_never_writes_it():
    prompt = build_messages("What is base flow?", "ctx", "next", [])[0]["content"]

    assert "The student can ask for the full answer themselves" in prompt
    assert "Never state the final answer" in prompt


@pytest.mark.parametrize(
    ("move", "turns"),
    [
        ("next", []),
        ("hint", [Turn(hint="Look at the passage [S1].", question="Which one?", said=None)]),
        ("next", [Turn(hint="Look at the passage [S1].", question="Which one?", said="Snow")]),
    ],
    ids=["first step", "asked for a hint", "after a wrong try"],
)
def test_every_move_tells_the_model_no_part_of_the_answer_goes_in_the_hint_or_question(
    scripted, chunks, move, turns
):
    """Claude's recorded hints gave answers away: g007 quoted "not allowed" from the page, and
    g008's question named "Kell Gorge". A hint never states any part of the answer, on any move."""
    _, model = run(scripted, chunks, move=move, turns=turns)

    system, user = (message["content"] for message in model.calls[0])
    assert "The answer may appear only in CHOICE lines." in system
    assert "Never quote the sources' words for the answer" in system
    assert "The question must not hand the student part of the answer as given" in system
    assert "with no part of the answer in the hint or the question." in user


def test_earlier_steps_and_the_student_s_words_reach_the_model_as_quoted_material(scripted, chunks):
    turns = [
        Turn(hint="Check [S1].", question="Which one?", said="Melting snow"),
        Turn(hint="Look again [S1].", question="And now?", said=None),
    ]
    _, model = run(scripted, chunks, turns=turns, move="hint")

    sent = model.calls[0][-1]["content"]
    assert "Step 1: the student said: Melting snow" in sent
    assert "Step 2: the student said: (asked for a hint instead of trying)" in sent
    assert "asked for a hint on your last question" in sent
    assert build_messages("q", "ctx", "next", [])[1]["content"].startswith("SOURCES\nctx")
