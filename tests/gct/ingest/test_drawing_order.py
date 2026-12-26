"""Arabic and Hebrew words on the picture of a slide."""

from __future__ import annotations

import io
from dataclasses import dataclass

import pytest
from PIL import ImageDraw, ImageFont
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE
from pptx.oxml.xmlchemy import OxmlElement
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
        ("١٠ + ٢٠ = ٣٠", False, "٣٠ = ٢٠ + ١٠"),
        ("درجة -5% و 5-7", True, "7-5 \ufeed %5- \ufe94\ufe9f\ufead\ufea9"),
        ("אבג 5-7", True, "5-7 גבא"),
        ("١٢ - ٣٤", True, "٣٤ - ١٢"),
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


def test_a_stretched_letter_is_joined_to_its_stretch():
    assert drawn_as("بـب", True) == "\ufe90ـ\ufe91"


def test_a_joined_letter_that_the_font_lacks_is_drawn_plain():
    def lacks(*missing: str) -> str:
        drawn = in_drawing_order([("سلام", 0)], True, lambda form: form not in missing)
        return "".join(piece for piece, _ in drawn)

    assert lacks("\ufeb3") == "\ufee1\ufefcس"
    assert lacks("\ufefc") == "\ufee1\ufe8e\ufee0\ufeb3"


def test_the_picture_leaves_out_joined_letters_that_its_font_lacks(drawn, monkeypatch):
    [text, _] = drawn_body(drawn, ("خلية", "1"))
    assert text.text == "\ufe94\ufef4\ufee0\ufea7"
    lacking = ImageFont.load_default(24)
    assert isinstance(lacking, ImageFont.FreeTypeFont)
    monkeypatch.setattr(pictures, "_font", lambda *_: lacking)
    pictures._has_form.cache_clear()
    drawn.clear()
    try:
        [text, _] = drawn_body(drawn, ("خلية", "1"))
    finally:
        pictures._has_form.cache_clear()
    assert text.text == "ةيلخ"


def test_a_vowel_mark_is_drawn_with_its_own_letter():
    assert drawn_as("בָּא", True) == "א\u05bc\u05b8ב"


def test_a_raised_number_stays_raised():
    pieces = [("אבג", 0), ("12", 1), (" דה", 0)]
    assert in_drawing_order(pieces, True) == [("הד ", 0), ("12", 1), ("גבא", 0)]


@dataclass(frozen=True)
class Word:
    text: str
    left: float
    right: float
    top: float
    font: ImageFont.FreeTypeFont


@pytest.fixture
def drawn(monkeypatch):
    words: list[Word] = []
    draw = ImageDraw.ImageDraw.text

    def text(self, xy, text, *args, font=None, **kwargs):
        words.append(Word(text, xy[0], xy[0] + font.getlength(text), xy[1], font))
        return draw(self, xy, text, *args, font=font, **kwargs)

    monkeypatch.setattr(ImageDraw.ImageDraw, "text", text)
    return words


BOX_LEFT, BOX_RIGHT = 107, 893
LINE = "אבג דה."
AS_DRAWN = ".הד גבא"


def drawn_slide(drawn, prepare, layout: int = 6) -> list[Word]:
    deck = Presentation()
    prepare(deck, deck.slides.add_slide(deck.slide_layouts[layout]))
    file = io.BytesIO()
    deck.save(file)
    pictures.draw_pages(file.getvalue(), ".pptx", [1])
    return drawn


def fill(shape, *paragraphs: tuple[str, str | None], **properties: str) -> None:
    shape.left, shape.top, shape.width, shape.height = map(Inches, (1, 1, 8, 5))
    for at, (words, mark) in enumerate(paragraphs):
        frame = shape.text_frame
        paragraph = frame.add_paragraph() if at else frame.paragraphs[0]
        paragraph.text = words
        given = dict(properties) if mark is None else {**properties, "rtl": mark}
        for name, value in given.items():
            paragraph._p.get_or_add_pPr().set(name, value)


def style(element, path: str, **properties: str) -> None:
    [found] = element.xpath(path)
    for name, value in properties.items():
        found.set(name, value)


def add_list_style(shape, **properties: str) -> None:
    [styles] = shape._element.xpath("./p:txBody/a:lstStyle")
    styles.clear()
    level = OxmlElement("a:lvl1pPr")
    styles.insert(0, level)
    for name, value in properties.items():
        level.set(name, value)


def drawn_body(drawn, *paragraphs: tuple[str, str | None], **properties: str) -> list[Word]:
    return drawn_slide(
        drawn, lambda _, slide: fill(slide.placeholders[1], *paragraphs, **properties), layout=1
    )


def drawn_box(drawn, *paragraphs: tuple[str, str | None], **properties: str) -> list[Word]:
    return drawn_slide(
        drawn,
        lambda _, slide: fill(slide.shapes.add_textbox(0, 0, 1, 1), *paragraphs, **properties),
    )


def test_a_paragraph_marked_right_to_left_has_its_bullet_on_the_right(drawn):
    text, bullet = drawn_body(drawn, (LINE, "1"))
    assert (text.text, bullet.text) == (AS_DRAWN, "•")
    assert text.right < bullet.left


def test_the_other_paragraphs_keep_their_bullet_on_the_left(drawn):
    _, _, text, bullet = drawn_body(drawn, (LINE, "1"), ("The cell.", None))
    assert (text.text, bullet.text) == ("The cell.", "•")
    assert bullet.right < text.left


def test_it_stands_at_the_left_of_its_box_when_nothing_aligns_it(drawn):
    text, bullet = drawn_body(drawn, (LINE, "1"))
    assert text.left == pytest.approx(BOX_LEFT, abs=1)


def test_it_stands_at_the_left_in_a_deck_without_default_styles(drawn):
    def prepare(deck, slide):
        [default] = deck.part._element.xpath("./p:defaultTextStyle")
        default.getparent().remove(default)
        fill(slide.shapes.add_textbox(0, 0, 1, 1), (LINE, "true"))

    [text] = drawn_slide(drawn, prepare)
    assert text.text == AS_DRAWN
    assert text.left == pytest.approx(BOX_LEFT, abs=1)


def test_a_right_aligned_paragraph_leaves_room_for_its_bullet_at_the_right_edge(drawn):
    text, bullet = drawn_body(drawn, (LINE, "1"), algn="r")
    assert text.right < bullet.left < bullet.right <= BOX_RIGHT
    assert bullet.right > BOX_RIGHT - 20


@pytest.mark.parametrize("alignment", ["just", "justLow", "dist"])
def test_a_justified_paragraph_from_the_right_stands_at_the_right(drawn, alignment):
    [text] = drawn_box(drawn, (LINE, "1"), algn=alignment)
    assert text.right == pytest.approx(BOX_RIGHT, abs=1)


def test_a_justified_paragraph_from_the_left_stays_at_the_left(drawn):
    [text] = drawn_box(drawn, ("The cell.", None), algn="just")
    assert text.left == pytest.approx(BOX_LEFT, abs=1)


def test_a_justified_style_counts_for_a_paragraph_from_the_right(drawn):
    def prepare(_, slide):
        fill(slide.placeholders[1], (LINE, "1"))
        add_list_style(slide.placeholders[1], algn="just")

    _, bullet = drawn_slide(drawn, prepare, layout=1)
    assert BOX_RIGHT - 20 < bullet.right <= BOX_RIGHT


@pytest.mark.parametrize("holder", ["shape", "layout"])
def test_the_list_style_of_a_shape_or_its_layout_can_turn_a_paragraph(drawn, holder):
    def prepare(_, slide):
        fill(slide.placeholders[1], (LINE, None))
        owner = slide if holder == "shape" else slide.slide_layout
        add_list_style(owner.placeholders[1], rtl="1")

    text, bullet = drawn_slide(drawn, prepare, layout=1)
    assert text.text == AS_DRAWN
    assert text.right < bullet.left


@pytest.mark.parametrize(("mark", "is_right"), [(None, True), ("0", False)])
def test_a_template_written_from_right_to_left_counts_unless_a_paragraph_says_not(
    drawn, mark, is_right
):
    def prepare(deck, slide):
        master = deck.slide_master._element
        style(master, "./p:txStyles/p:bodyStyle/a:lvl1pPr", rtl="1", algn="r")
        fill(slide.placeholders[1], (LINE, mark))

    text, bullet = drawn_slide(drawn, prepare, layout=1)
    assert (text.left < bullet.left) == is_right
    assert (bullet.right > 850) == is_right


def test_a_title_follows_the_title_style_and_not_the_body_style(drawn):
    def prepare(deck, slide):
        master = deck.slide_master._element
        style(master, "./p:txStyles/p:titleStyle/a:lvl1pPr", rtl="1", algn="r")
        fill(slide.shapes.title, (LINE, None))

    [text] = drawn_slide(drawn, prepare, layout=5)
    assert text.text == AS_DRAWN
    assert text.right == pytest.approx(BOX_RIGHT, abs=1)


def test_a_text_box_follows_the_default_style_of_the_deck(drawn):
    def prepare(deck, slide):
        style(deck.part._element, "./p:defaultTextStyle/a:lvl1pPr", rtl="1", algn="r")
        fill(slide.shapes.add_textbox(0, 0, 1, 1), (LINE, None))

    [text] = drawn_slide(drawn, prepare)
    assert text.text == AS_DRAWN
    assert text.right == pytest.approx(BOX_RIGHT, abs=1)


def test_the_words_of_a_drawn_shape_stay_in_its_middle(drawn):
    def prepare(_, slide):
        shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, 1, 1)
        fill(shape, (LINE, "1"))
        shape.text_frame.paragraphs[0].alignment = None

    [text] = drawn_slide(drawn, prepare)
    assert (text.left + text.right) / 2 == pytest.approx(500, abs=1)


def test_a_word_alone_on_the_next_line_is_in_drawing_order_too(drawn):
    long = "א" * 60
    first, second = drawn_box(drawn, (f"{long} (בג).", "1"))
    assert (first.text, second.text) == (long, ".(גב)")
    assert first.top < second.top


@pytest.mark.parametrize("line", [LINE, "خلية", "١٠ + ٢٠ = ٣٠", "x = ١٢ - ٣٤"])
@pytest.mark.parametrize("mark", ["1", None])
def test_a_line_put_in_drawing_order_is_not_put_in_order_again(drawn, line, mark):
    [text] = drawn_box(drawn, (line, mark))
    assert text.font.layout_engine == ImageFont.Layout.BASIC
