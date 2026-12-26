"""Which words are marked on the picture of a PDF page when the cited passage repeats on it, or is
only partly there. A mark over the wrong words is worse than no mark."""

from __future__ import annotations

import io

from reportlab.pdfgen import canvas

from gct.ingest.pictures import Box, WantedPassage, draw_pages

REPEATED = "Base flow is groundwater that reaches the stream."
OPENING = "Infiltration begins when rain first reaches the dry soil surface."
CLOSING = "Runoff starts once the upper soil layer is completely saturated."
BETWEEN = [
    f"Station {number} recorded a stage of {number * 7} centimetres." for number in range(20)
]


def page_of(lines: list[str]) -> bytes:
    out = io.BytesIO()
    pdf = canvas.Canvas(out, pagesize=(612, 792))
    for at, line in enumerate(lines):
        pdf.drawString(72, 720 - 24 * at, line)
    pdf.save()
    return out.getvalue()


def marks(lines: list[str], *passages: str) -> dict[int, list[Box]]:
    wanted = [WantedPassage(at, 1, at, text) for at, text in enumerate(passages)]
    drawn = draw_pages(page_of(lines), ".pdf", [1], wanted)
    assert len(drawn.pictures) == 1
    return drawn.marks


def test_words_that_repeat_on_a_page_are_marked_where_the_cited_passage_is():
    found = marks([REPEATED, *BETWEEN, REPEATED], REPEATED, REPEATED)

    [first], [last] = found[0], found[1]
    assert first.y1 < 0.2
    assert last.y0 > 0.6


def test_nothing_is_marked_when_only_the_start_of_a_passage_is_on_the_page():
    other_ending = OPENING.replace("dry soil surface", "gravel under the old weir")

    assert marks([OPENING, *BETWEEN], other_ending) == {}


def test_nothing_is_marked_when_the_start_and_end_of_a_passage_are_far_apart_on_the_page():
    passage = f"{OPENING} It then slows. {CLOSING}"

    assert len(marks([OPENING, "It soon slows.", CLOSING], passage)[0]) == 3
    assert marks([OPENING, *BETWEEN, CLOSING], passage) == {}


def test_nothing_is_marked_when_the_long_middle_of_a_passage_is_not_on_the_page():
    passage = " ".join([OPENING, *BETWEEN, CLOSING])

    assert len(marks([OPENING, *BETWEEN, CLOSING], passage)[0]) == 22
    assert marks([OPENING, CLOSING], passage) == {}


def test_a_passage_whose_start_is_not_on_the_page_costs_the_other_passages_no_mark():
    assert list(marks([OPENING, *BETWEEN], f"{CLOSING} {OPENING}", BETWEEN[3])) == [1]
