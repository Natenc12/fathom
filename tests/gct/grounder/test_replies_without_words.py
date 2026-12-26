"""A reply that holds citation labels but no words is asked for again, and never shown."""

from __future__ import annotations

import pytest

from gct.grounder.answer import Grounded, IntegrityFlagged, answer
from gct.grounder.example import Practice, Worked, practice_problem, worked_example
from gct.grounder.guide import GuideHint, guide

ANSWER = "Base flow is fed by groundwater [S1].\nCOVERAGE: complete"
STEP = (
    "HINT: Look at how groundwater reaches a river [S1].\nQUESTION: Where does it come from?\n"
    "CHOICE: Groundwater\nCHOICE: Snow\nCOVERAGE: complete"
)
EXAMPLE = "PROBLEM: What is 2 + 2? [S1]\nSTEP 1: Add. [S1]\nANSWER: 4 [S1]"

BARE = [
    "[S1]",
    "**[S1]**",
    "- [S1], [S2].",
    "([S1])",
    "`[S1]`",
    "“[S1]”",
    "> [S1]",
    "• [S1] — [S2]!",
    "[[S1]]",
    "# [S1]",
    '"[S1]"',
    "'[S1]'",
    "~~[S1]~~",
    "[S1]–[S2]; [S1]?",
    "[S1]\u00a0/ [S2]…",
    "‘[S1]’",
    "_[S1]_",
    "[S1]:",
    "\u200b[S1]",
]


@pytest.mark.parametrize("bare", BARE)
@pytest.mark.parametrize(
    ("ask", "whole", "words", "shown"),
    [
        (answer, ANSWER, "Base flow is fed by groundwater [S1].", Grounded),
        (guide, STEP, "Look at how groundwater reaches a river [S1].", GuideHint),
        (worked_example, EXAMPLE, "What is 2 + 2? [S1]", Worked),
        (worked_example, EXAMPLE, "Add. [S1]", Worked),
        (worked_example, EXAMPLE, "4 [S1]", Worked),
    ],
    ids=["an answer", "a hint", "a problem", "a step", "a result"],
)
def test_a_reply_of_labels_alone_is_asked_for_again_and_never_shown(
    chunks, scripted, ask, whole: str, words: str, shown: type, bare: str
):
    more = ("owner",) if ask is answer else ()
    empty = whole.replace(words, bare)

    assert isinstance(ask("q", chunks(2), *more, generator=scripted(empty, whole)), shown)

    flagged = ask("q", chunks(2), *more, generator=scripted(empty, empty))
    assert isinstance(flagged, IntegrityFlagged)
    [why] = flagged.integrity.reasons
    assert "no words" in why or why == "a part is empty"


@pytest.mark.parametrize(
    "short",
    [
        "4 [S1]",
        "∞ [S1]",
        "x² [S1]",
        "→ [S1]",
        "是 [S1]",
        "`*` [S1]",
        "`*`[S1]",
        "= [S1]",
        "-5 [S1]",
        "+ [S1]",
        '"-" [S1]',
    ],
)
def test_an_answer_of_one_number_sign_or_letter_is_still_an_answer(chunks, scripted, short: str):
    found = answer("q", chunks(1), "owner", generator=scripted(f"{short}\nCOVERAGE: complete"))

    assert isinstance(found, Grounded)
    assert found.answer_prose == short


def test_a_practice_problem_whose_answer_is_only_a_dash_is_asked_for_again(chunks, scripted):
    whole = "PROBLEM: What is 2 plus 2?\nANSWER: 4"
    model = scripted(whole.replace("4", "—"), whole)

    found = practice_problem("sums", chunks(1), generator=model)

    assert isinstance(found, Practice)
    assert len(model.calls) == 2


@pytest.mark.parametrize("sign", [">", "*", "/", "!", "-", "<", "="])
def test_a_practice_problem_whose_answer_is_a_sign_is_kept(chunks, scripted, sign: str):
    whole = f"PROBLEM: Which sign goes in the gap?\nANSWER: {sign}"
    model = scripted(whole)

    assert isinstance(practice_problem("signs", chunks(1), generator=model), Practice)
    assert len(model.calls) == 1
