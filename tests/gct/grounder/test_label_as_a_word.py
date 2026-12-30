"""Claude's own name for a source ("S3"), used as a word, names the file and page (#1150)."""

from __future__ import annotations

from dataclasses import replace
from time import perf_counter

import pytest

from gct.contracts import SLIDE_TEXT, SPEAKER_NOTES, RetrievedChunk
from gct.grounder.answer import Grounded, IntegrityFlagged, Partial, Refusal, answer
from gct.grounder.example import Worked, practice_problem, worked_example
from gct.grounder.guide import GuideHint, Turn, guide
from gct.library.helper import _plain_brackets

QUESTION = "What lowers the water table?"


def _prose(chunks, scripted, prose: str, question: str = QUESTION) -> str:
    result = answer(question, chunks, "o", generator=scripted(f"{prose}\nCOVERAGE: complete"))
    assert isinstance(result, Grounded)
    return result.answer_prose


@pytest.mark.parametrize(
    ("written", "shown"),
    [
        (
            "It falls [S1]. S3 mentions evaporation only in passing [S3].",
            "It falls [S1]. Page 3 of lecture-3.pdf mentions evaporation only in passing [S3].",
        ),
        (
            "Pumping lowers it (S2 says the next page explains) [S1].",
            "Pumping lowers it (page 2 of lecture-2.pdf says the next page explains) [S1].",
        ),
        (
            "Note: Source S1 contains an order, and source S2 doesn't mention it [S1].",
            "Note: Page 1 of lecture-1.pdf contains an order, and page 2 of lecture-2.pdf doesn't "
            "mention it [S1].",
        ),
        (
            "The notice in S2 telling readers to stop is only quoted [S2].",
            "The notice in page 2 of lecture-2.pdf telling readers to stop is only quoted [S2].",
        ),
        (
            "S1, S2, and S3 mention rain, but S1 and S2 don't say when [S1].",
            "Page 1 of lecture-1.pdf, page 2 of lecture-2.pdf and page 3 of lecture-3.pdf mention "
            "rain, but page 1 of lecture-1.pdf and page 2 of lecture-2.pdf don't say when [S1].",
        ),
        (
            "According to S3 it falls, but S1 doesn't say why [S3].",
            "According to page 3 of lecture-3.pdf it falls, but page 1 of lecture-1.pdf doesn't "
            "say why [S3].",
        ),
        (
            "It falls [S1].\n- S2 lists the wells [S2].",
            "It falls [S1].\n- Page 2 of lecture-2.pdf lists the wells [S2].",
        ),
    ],
)
def test_a_label_that_speaks_as_a_source_names_the_page(chunks, scripted, written, shown):
    assert _prose(chunks(3), scripted, written) == shown


def test_two_passages_of_one_page_name_it_once(chunks, scripted):
    first, second = chunks(2)

    prose = _prose(
        [first, replace(first, chunk_id="b")], scripted, "Sources S1 and S2 say so [S1]."
    )

    assert prose == "Page 1 of lecture-1.pdf say so [S1]."
    assert _prose([first, second], scripted, "Sources S1 or S2 say so [S1].") == (
        "Page 1 of lecture-1.pdf or page 2 of lecture-2.pdf say so [S1]."
    )


def test_what_is_not_covered_names_the_page_too(chunks, scripted):
    reply = "It falls [S1].\nCOVERAGE: gaps: the yearly figure, since S2 gives only a daily one"

    result = answer(QUESTION, chunks(2), "o", generator=scripted(reply))

    assert isinstance(result, Partial)
    assert result.coverage.gaps == [
        "the yearly figure, since page 2 of lecture-2.pdf gives only a daily one"
    ]


def test_a_refusal_names_the_page_too(chunks, scripted):
    reply = "COVERAGE: gaps: S1 names the well but not its depth"

    result = answer(QUESTION, chunks(2), "o", generator=scripted(reply))

    assert isinstance(result, Refusal)
    assert result.coverage.gaps == ["Page 1 of lecture-1.pdf names the well but not its depth"]


def test_a_slide_and_its_speaker_notes_are_called_what_the_window_calls_them(chunks, scripted):
    slide, notes = (
        replace(each, file="Wells.pptx", page_or_slide=4, part=part)
        for each, part in zip(chunks(2), (SLIDE_TEXT, SPEAKER_NOTES), strict=True)
    )

    prose = _prose([slide, notes], scripted, "S1 states it, and S2 explains why [S1][S2].")

    assert prose == (
        "Slide 4 of Wells.pptx states it, and the speaker notes of slide 4 of Wells.pptx explains "
        "why [S1][S2]."
    )


@pytest.mark.parametrize(
    "course_text",
    [
        "The first heart sound, S1, is louder than S2.",
        "Let S_(n) be the sum of the first n terms.",
        "S₃ is the third partial sum.",
        "Sₙ = a(1 − rⁿ)/(1 − r)",
        "The group S_3 has six elements, and so has S_{4}.",
        "S(k) holds for every k.",
        "Sources S 1 and S 2 are in step.",
        "The bucket is called 'S3'.",
    ],
)
def test_a_course_that_has_such_names_itself_keeps_them(chunks, scripted, course_text):
    first, *others = chunks(3)
    told = [replace(first, text=course_text), *others]

    assert _prose(told, scripted, "S3 says so [S1].") == "S3 says so [S1]."


@pytest.mark.parametrize(
    "course_text",
    [
        "The variance S² is 4.",
        "The sample variance s² is 4 m/s².",
        "So a well fills.",
        "NEWTON'S 2ND LAW",
        "SI units, Sr and 5 S.",
    ],
)
def test_ordinary_course_words_do_not_keep_the_label(chunks, scripted, course_text):
    first, *others = chunks(3)
    told = [replace(first, text=course_text), *others]

    assert _prose(told, scripted, "S3 says so [S1].") == "Page 3 of lecture-3.pdf says so [S1]."


def test_a_name_from_the_question_or_a_file_name_stays(chunks, scripted):
    kept = "S2 is louder, as S1 explains [S1]."

    assert _prose(chunks(2), scripted, kept, "When is S2 louder?") == kept
    first, second = chunks(2)
    assert _prose([replace(first, file="S2 field notes.pdf"), second], scripted, kept) == kept


@pytest.mark.parametrize(
    "written",
    [
        "The first heart sound (S1) is made by two valves. S2 follows. S1 says little [S1].",
        "S2 follows, when the aortic valve closes [S1].",
        "The S1 nerve root carries the ankle reflex, and S1 explains the pain [S1].",
        "Let S1 and S2 be the two sample standard deviations. S1 describes the first [S1].",
        "S1 = 3 and S2 = 3 + 4 = 7. So S2 is larger than S1, and S2 lists both [S1].",
        "P(S1 ∩ S2) is 0, as S1 states [S1].",
        r"Take \(\frac{S1}{S2}\) and \(\sqrt{S1}\), then \[ \text{S1} \] and $S1$ [S1].",
        "A company may store it in Amazon S3 or go into S1 [S1].",
        "A stage 3 (S3) sleeper is hard to wake, and S3 describes deep sleep [S1].",
        "S1, S2 and S9 say the same [S1].",
        "Use `S2` in the sheet [S1].",
        "It is listed as [S1, S2, S3], or [1–S2] [S1].",
        "S9 is no source, nor is HS2, S2b or S2.5 [S1].",
        "The buses S01 and s2 run hourly, S2-S3 too [S1].",
        "The depth is not given [source S9]. [S9 says nothing more.] [Sources S1, S9] [S1].",
        "The depth is not given [source S9 says] [S1].",
        "Waves from source S1 and source S2 meet. Where S1 is closer, S1 describes more [S1].",
        "Turn off source S2 and keep source S1. Source S1 gives 12 V [S1].",
        "S1 refers to the first heart sound and S2 refers to the second [S1].",
        "S1 describes the first heart sound [S1].",
        "The lowest singlet S1 state emits [S1].",
        "S1 explains 60% of the variance and S2 explains 25% [S1].",
        "S1 describes the spread of the first sample and S2 that of the second [S1].",
        "The section from S1 to S5 fuses into the sacrum [S1].",
        "Amazon S3 names must be unique, and a table in S3 is a file [S1].",
        "Neither S1 nor S2 mentions the depth [S1].",
        "Sources S1–S3 agree. S1 & S2 mention rain [S1].",
        r"The sums are \(S_1 = 3\) and \(S_2 = 7\). S2 gives only the first two terms [S1].",
        "The sums are S₁ = 3 and S₂ = 7. S2 gives only the first two terms [S1].",
        "לפי S3 המים יורדים, וגם ב-S2 [S1].",
    ],
)
def test_what_may_be_a_name_stays_as_written(chunks, scripted, written):
    assert _prose(chunks(3), scripted, written) == written


def _with_a_slide_that_is_only_a_picture(chunks) -> list[RetrievedChunk]:
    first, second, third = chunks(3)
    slide = replace(second, file="Waiting.pptx", page_or_slide=4, text="", picture=b"a bar chart")
    return [first, slide, third]


@pytest.mark.parametrize(
    ("written", "shown"),
    [
        ("S2 says most wait briefly [S2].", "Slide 4 of Waiting.pptx says most wait briefly [S2]."),
        ("S2 shows five bars [S2].", "Slide 4 of Waiting.pptx shows five bars [S2]."),
        (
            "Five bars. Source S2 only shows counts. [S2]",
            "Five bars. Slide 4 of Waiting.pptx only shows counts. [S2]",
        ),
        (
            "The picture of source S2 has five bars [S2]. S2 doesn't state a mean.",
            "The picture of slide 4 of Waiting.pptx has five bars [S2]. Slide 4 of Waiting.pptx "
            "doesn't state a mean.",
        ),
        (
            "The bars in the graph in S2 fall [S2], and S1 says why [S1].",
            "The bars in the graph in slide 4 of Waiting.pptx fall [S2], and page 1 of "
            "lecture-1.pdf says why [S1].",
        ),
        (
            "The chart in source S2 contains five bars [S2].",
            "The chart in slide 4 of Waiting.pptx contains five bars [S2].",
        ),
        (
            "Picture of source [S2]: five bars. S2 says no more.",
            "Picture of source [S2]: five bars. Slide 4 of Waiting.pptx says no more.",
        ),
    ],
)
def test_a_slide_that_is_only_a_picture_is_named_too(chunks, scripted, written, shown):
    told = _with_a_slide_that_is_only_a_picture(chunks)

    assert _prose(told, scripted, written) == shown


@pytest.mark.parametrize(
    "written",
    [
        "S3 shows the wells [S3].",
        "S2 and S3 show the wells [S2][S3].",
        "The graph in S3 falls [S3].",
        "The graph of S2 falls [S2].",
        "S2 shows a gap to S0, the ground state [S2].",
        "Five bars [S2]. S2 shows counts.",
    ],
)
def test_words_for_a_picture_are_read_so_only_where_claude_saw_one(chunks, scripted, written):
    told = _with_a_slide_that_is_only_a_picture(chunks)

    assert _prose(told, scripted, written) == written
    assert _prose(chunks(3), scripted, written) == written


@pytest.mark.parametrize(
    "written",
    [
        "The graph has two supply curves [S1]. S1 shows supply before the frost, and S2 shows "
        "supply after it [S1].",
        "The graph has two supply curves [S1]. S2 shows supply after the frost [S1].",
        "S2 shows supply after the frost. It rose [S2].",
        "The curves differ [S1][S2].\nS1 shows supply before the frost\nIt fell [S1].",
        "S1 and S2 show supply before and after the frost [S1]. S1 says no more [S1].",
    ],
)
def test_a_curve_called_like_a_label_keeps_its_name_where_another_source_is_cited(
    chunks, scripted, written
):
    first, second, third = _with_a_slide_that_is_only_a_picture(chunks)
    told = [replace(first, picture=b"two supply curves"), second, third]

    assert _prose(told, scripted, written) == written


def test_a_graph_in_a_source_without_a_picture_is_still_named_by_what_the_source_says(
    chunks, scripted
):
    for told in (chunks(3), _with_a_slide_that_is_only_a_picture(chunks)):
        assert _prose(told, scripted, "The graph in S3 says so [S3].") == (
            "The graph in page 3 of lecture-3.pdf says so [S3]."
        )


def test_guided_steps_and_worked_examples_name_a_slide_that_is_only_a_picture(chunks, scripted):
    told = _with_a_slide_that_is_only_a_picture(chunks)
    example = "PROBLEM: Count. [S2]\nSTEP 1: S2 shows nine. [S2]\nANSWER: 9 [S2]"

    step = guide(QUESTION, told, generator=scripted(STEP))
    worked = worked_example("waiting", told, generator=scripted(example))

    assert isinstance(step, GuideHint)
    assert step.hint == "Look at what slide 4 of Waiting.pptx says. [S2]"
    assert isinstance(worked, Worked)
    assert worked.steps[0].text == "Slide 4 of Waiting.pptx shows nine."


def test_the_citations_stay_the_same(chunks, scripted):
    result = answer(
        QUESTION,
        chunks(3),
        "o",
        generator=scripted("It falls [S1]. S3 is silent.\nCOVERAGE: complete"),
    )

    assert isinstance(result, Grounded)
    assert [each.label for each in result.citations] == ["S1"]


def test_an_answer_that_cites_nothing_is_still_not_shown_as_an_answer(chunks, scripted):
    reply = "S1 says it falls.\nCOVERAGE: complete"

    result = answer(QUESTION, chunks(2), "o", generator=scripted(reply, reply))

    assert isinstance(result, IntegrityFlagged)


def test_a_number_in_brackets_in_a_file_name_is_not_drawn_as_a_citation(chunks, scripted):
    first, second = chunks(2)

    prose = _prose([first, replace(second, file="Notes [1].pdf")], scripted, "S2 says so [S2].")

    assert prose == "Page 2 of Notes [1].pdf says so [S2]."
    assert _plain_brackets(prose, ["S2"]) == [0]


def test_a_worked_example_names_the_page(chunks, scripted):
    reply = "PROBLEM: Find Q. [S1]\nSTEP 1: S2 gives only K; take it. [S2]\nANSWER: 20 [S1]"

    result = worked_example("flow", chunks(2), generator=scripted(reply))

    assert isinstance(result, Worked)
    assert result.steps[0].text == "Page 2 of lecture-2.pdf gives only K; take it."
    refused = worked_example("flow", chunks(2), generator=scripted("NO EXAMPLE: S1 only names it"))
    assert isinstance(refused, Refusal)
    assert refused.coverage.gaps == ["Page 1 of lecture-1.pdf only names it"]


def test_a_name_that_one_step_defines_is_kept_in_all_of_them(chunks, scripted):
    reply = (
        "PROBLEM: Add up. [S1]\nSTEP 1: S2 = 3 + 4. [S1]\nSTEP 2: S2 gives no rest. [S1]\n"
        "ANSWER: 7 [S1]"
    )

    result = worked_example("sums", chunks(2), generator=scripted(reply))

    assert isinstance(result, Worked)
    assert [each.text for each in result.steps] == ["S2 = 3 + 4.", "S2 gives no rest."]


def test_a_practice_problem_that_cannot_be_made_names_the_page(chunks, scripted):
    reply = scripted("NO EXAMPLE: S1 only names it")

    refused = practice_problem("flow", chunks(2), generator=reply)

    assert isinstance(refused, Refusal)
    assert refused.coverage.gaps == ["Page 1 of lecture-1.pdf only names it"]


STEP = (
    "HINT: Look at what source S2 says. [S2]\nQUESTION: What wells does S2 mention?\n"
    "CHOICE: Rain\nCHOICE: Pumping\nCOVERAGE: complete"
)


def test_a_guided_step_names_the_page(chunks, scripted):
    earlier = [Turn(hint="Start with the wells. [S1]", question="Which one?", said="The first")]

    for turns in ([], earlier):
        step = guide(QUESTION, chunks(2), generator=scripted(STEP), move="next", turns=turns)

        assert isinstance(step, GuideHint)
        assert step.hint == "Look at what page 2 of lecture-2.pdf says. [S2]"
        assert step.question == "What wells does page 2 of lecture-2.pdf mention?"


def test_the_choices_of_a_guided_step_name_the_page_too(chunks, scripted):
    reply = STEP.replace("CHOICE: Rain", "CHOICE: S1 says it fell")

    step = guide(QUESTION, chunks(2), generator=scripted(reply))

    assert isinstance(step, GuideHint)
    assert step.choices == ["Page 1 of lecture-1.pdf says it fell", "Pumping"]


@pytest.mark.parametrize("typed", ["S2 is the aortic valve", "s2 is it", "S 2 is it"])
def test_a_guided_step_keeps_a_name_the_student_typed(chunks, scripted, typed):
    earlier = [Turn(hint="Listen. [S1]", question="Which valve?", said=typed)]

    step = guide(QUESTION, chunks(2), generator=scripted(STEP), move="next", turns=earlier)

    assert isinstance(step, GuideHint)
    assert step.hint == "Look at what source S2 says. [S2]"


@pytest.mark.parametrize(
    "hostile",
    [
        *("[", "S1 and ", "S1, ", "source S1 or ", "`", "S1 only ", "!", "graph in "),
        *("S1 shows it [S1]. ", "S1 shows it. ", "[S1] ", "graph in S1, "),
    ],
)
def test_a_long_reply_is_read_quickly(chunks, scripted, hostile):
    started = perf_counter()

    _prose(chunks(5), scripted, f"It falls [S1]. {hostile * 20000}")
    seen = [replace(each, picture=b"a graph") for each in chunks(5)]
    _prose(seen, scripted, f"It falls [S1]. {hostile * 2000}")

    assert perf_counter() - started < 2


def test_many_labels_are_named(chunks, scripted):
    many: list[RetrievedChunk] = chunks(5)

    prose = _prose(many, scripted, "S3 says so. " * 5000 + "[S1]")

    assert prose.count("Page 3 of lecture-3.pdf says so.") == 5000
