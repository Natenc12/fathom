from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime

import pytest

from gct.contracts import RetrievedChunk
from gct.grounder.answer import GrounderState, Refusal, answer
from gct.library import Exchange, rewrite
from gct.providers.claude import MODEL_ENV, ClaudeGeneration
from gct.providers.standin import StandInGeneration

WATER = RetrievedChunk(
    chunk_id="c1",
    text="Residence time is how long a water molecule stays in one part of the cycle. "
    "In the atmosphere it is about nine days.",
    file="water.pdf",
    page_or_slide=3,
    score=0.9,
)
ROCKS = RetrievedChunk(
    chunk_id="c2",
    text="Granite is an igneous rock. It cools slowly below the surface.",
    file="rocks.pdf",
    page_or_slide=7,
    score=0.2,
)


def test_a_covered_question_is_grounded_and_cites_only_the_source_that_covers_it():
    result = answer(
        "How long is residence time in the atmosphere?",
        [ROCKS, WATER],
        "owner",
        generator=StandInGeneration(),
    )
    assert result.state is GrounderState.GROUNDED
    assert [(c.label, c.file, c.page_or_slide) for c in result.citations] == [
        ("S2", "water.pdf", 3)
    ]
    assert result.answer_prose.startswith("Residence time is how long")


def test_a_sentence_over_two_lines_of_a_page_is_answered_on_one():
    laid_out = replace(WATER, text=WATER.text.replace(" a water", "\n    a water"))

    result = answer(
        "How long is residence time in the atmosphere?",
        [laid_out],
        "owner",
        generator=StandInGeneration(),
    )

    assert result.state is GrounderState.GROUNDED
    assert result.answer_prose.startswith("Residence time is how long a water molecule stays")


def test_an_uncovered_question_is_refused_with_no_citations():
    result = answer(
        "What were the main causes of the French Revolution?",
        [ROCKS, WATER],
        "owner",
        generator=StandInGeneration(),
    )
    assert result.state is GrounderState.REFUSAL
    assert type(result) is Refusal


def test_stand_in_model_ids_can_never_be_mistaken_for_the_real_ones(monkeypatch):
    for model in (None, "sonnet", "opus"):
        if model is None:
            monkeypatch.delenv(MODEL_ENV, raising=False)
        else:
            monkeypatch.setenv(MODEL_ENV, model)
        assert StandInGeneration.model_id != ClaudeGeneration().model_id
    assert not StandInGeneration.model_id.startswith("claude")


def _asked(question: str) -> Exchange:
    return Exchange(
        asked_at=datetime(2026, 12, 6, tzinfo=UTC),
        question=question,
        state=GrounderState.GROUNDED,
        answer="Some answer. [S1]",
        nothing_matched=False,
        gaps=(),
        unchecked_because=(),
        citations=(),
        answered_by="the free stand-in model",
    )


@pytest.mark.parametrize(
    ("earlier", "follow_up", "reply"),
    [
        (["What is base flow?"], "How is it measured?", "How is base flow measured?"),
        (["Who founded the Ostren League?"], "When was this?", "When was Ostren League?"),
        (
            ["What is base flow?", "What is residence time?"],
            "Why is it long?",
            "Why is residence time long?",
        ),
        (["What is base flow?"], "What does hydrology study?", "What does hydrology study?"),
        (["Base flow, please."], "How is it measured?", "How is it measured?"),
    ],
)
def test_the_stand_in_rewrites_a_pointing_back_word_with_the_last_questions_subject(
    earlier, follow_up, reply
):
    """It does not really read: it puts the subject of the last question (what follows its
    question word, verb and article) in place of the first "it", "they", "them" or "this"."""
    asked = rewrite.messages([_asked(question) for question in earlier], follow_up)

    assert StandInGeneration().generate(asked) == reply
