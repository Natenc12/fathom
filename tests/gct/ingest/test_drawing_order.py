"""Arabic and Hebrew words on the picture of a slide."""

from __future__ import annotations

import io

import pytest
from PIL import ImageDraw
from pptx import Presentation
from pptx.util import Inches

from gct.ingest import pictures
from gct.ingest.drawing_order import in_drawing_order


def drawn_as(text: str, from_the_right: bool) -> str:
    return "".join(piece for piece, _ in in_drawing_order([(text, 0)], from_the_right))


@pytest.mark.parametrize(
    ("said", "from_the_right", "drawn"),
    [
        ("אבג דה.", True, ".הד גבא"),
        ("אבג דה.", False, "הד גבא."),
        ("אבג (ראו 12).", True, ".(12 ואר) גבא"),
        ("אבג (12).", False, "(12) גבא."),
        ("אבג Murein דה.", True, ".הד Murein גבא"),
        ("f(x) = 2x - 1 רציפה.", True, ".הפיצר f(x) = 2x - 1"),
        ("אבג 50% ו 3.5, 1,000", True, "1,000 ,3.5 ו 50% גבא"),
        ("The letter א is first.", False, "The letter א is first."),
        ("The cell (3).", True, ".The cell (3)"),
    ],
)
def test_letters_are_put_in_the_order_they_are_drawn(said, from_the_right, drawn):
    assert drawn_as(said, from_the_right) == drawn


def test_a_line_without_such_letters_is_left_as_it_is():
    pieces = [("x", 0), ("2", 1), (" (3).", 0)]
    assert in_drawing_order(pieces, False) == pieces


def test_arabic_letters_are_joined():
    assert drawn_as("خلية", True) == "\ufe94\ufef4\ufee0\ufea7"
    assert drawn_as("لا سلام", True) == "\ufee1\ufefc\ufeb3 \ufefb"


def test_a_vowel_mark_is_drawn_with_its_own_letter():
    assert drawn_as("בָּא", True) == "א\u05bc\u05b8ב"


def test_a_raised_number_stays_raised():
    pieces = [("אבג", 0), ("12", 1), (" דה", 0)]
    assert in_drawing_order(pieces, True) == [("הד ", 0), ("12", 1), ("גבא", 0)]


@pytest.fixture
def drawn(monkeypatch):
    words: list[tuple[str, float, float]] = []
    draw = ImageDraw.ImageDraw.text

    def text(self, xy, text, *args, font=None, **kwargs):
        words.append((text, xy[0], xy[0] + font.getlength(text)))
        return draw(self, xy, text, *args, font=font, **kwargs)

    monkeypatch.setattr(ImageDraw.ImageDraw, "text", text)
    return words


def drawn_body(drawn, *paragraphs: tuple[str, str | None], master: str = ""):
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    slide.shapes.title.text = ""
    body = slide.placeholders[1]
    body.left, body.top, body.width, body.height = map(Inches, (1, 1, 8, 5))
    for at, (words, mark) in enumerate(paragraphs):
        frame = body.text_frame
        paragraph = frame.add_paragraph() if at else frame.paragraphs[0]
        paragraph.text = words
        if mark is not None:
            paragraph._p.get_or_add_pPr().set("rtl", mark)
    if master:
        [style] = deck.slide_master._element.xpath("./p:txStyles/p:bodyStyle/a:lvl1pPr")
        style.set("rtl", master)
        style.set("algn", "r")
    file = io.BytesIO()
    deck.save(file)
    pictures.draw_pages(file.getvalue(), ".pptx", [1])
    return drawn


def test_a_paragraph_marked_right_to_left_has_its_bullet_on_the_right(drawn):
    text, bullet = drawn_body(drawn, ("אבג דה.", "1"))
    assert (text[0], bullet[0]) == (".הד גבא", "•")
    assert text[2] < bullet[1]


def test_the_other_paragraphs_keep_their_bullet_on_the_left(drawn):
    _, _, text, bullet = drawn_body(drawn, ("אבג דה.", "1"), ("The cell.", None))
    assert (text[0], bullet[0]) == ("The cell.", "•")
    assert bullet[2] < text[1]


@pytest.mark.parametrize(("mark", "is_right"), [(None, True), ("0", False)])
def test_a_template_written_from_right_to_left_counts_unless_a_paragraph_says_not(
    drawn, mark, is_right
):
    text, bullet = drawn_body(drawn, ("אבג דה.", mark), master="1")
    assert (text[1] < bullet[1]) == is_right
    assert (bullet[2] > 850) == is_right
