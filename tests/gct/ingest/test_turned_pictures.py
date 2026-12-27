"""Pictures and shapes that are turned or flipped on a slide are drawn as PowerPoint shows them."""

from __future__ import annotations

import io
import math
from pathlib import Path

import pytest
from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt

from gct.ingest import pictures

RED, GREEN, BLUE, BLACK = (200, 0, 0), (0, 150, 0), (0, 0, 200), (0, 0, 0)
WHITE = (255, 255, 255)
UPRIGHT = (RED, GREEN, BLACK, BLUE)


def photo(kind: str = "PNG", size: tuple[int, int] = (400, 200), camera: int | None = None):
    """Clockwise from the top left: red, green, black, blue."""
    image = Image.new("RGB", size, RED)
    across, down = size[0] // 2, size[1] // 2
    image.paste(GREEN, (across, 0, size[0], down))
    image.paste(BLACK, (across, down, *size))
    image.paste(BLUE, (0, down, across, size[1]))
    marks = Image.Exif()
    if camera is not None:
        marks[0x0112] = camera
    file = io.BytesIO()
    image.save(file, kind, exif=marks)
    file.seek(0)
    return file


def turned(shape, rot: int = 0, flips: str = ""):
    [placed] = shape._element.xpath("./p:spPr/a:xfrm | ./p:grpSpPr/a:xfrm")
    placed.set("rot", str(rot))
    for each in flips:
        placed.set(f"flip{each}", "1")
    return shape


def slide_drawn(tmp_path: Path, draw) -> Image.Image:
    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(10), Inches(7.5)
    draw(deck.slides.add_slide(deck.slide_layouts[6]).shapes)
    return drawn(tmp_path, deck)


def drawn(tmp_path: Path, deck) -> Image.Image:
    deck.save(str(tmp_path / "deck.pptx"))
    original = (tmp_path / "deck.pptx").read_bytes()
    [slide] = pictures.draw_pages(original, ".pptx", [1]).pictures
    return Image.open(io.BytesIO(slide.image)).convert("RGB")


def colour(image: Image.Image, x: float, y: float) -> tuple[int, int, int]:
    found = image.getpixel((round(x), round(y)))
    return min(
        (RED, GREEN, BLUE, BLACK, WHITE),
        key=lambda each: sum(abs(a - b) for a, b in zip(each, found, strict=True)),
    )


def quarters(image: Image.Image, middle: tuple[int, int], width: int, height: int):
    """The colours near the four corners, clockwise from the top left."""
    x, y, across, down = *middle, width / 2 - 15, height / 2 - 15
    corners = ((-across, -down), (across, -down), (across, down), (-across, down))
    return tuple(colour(image, x + dx, y + dy) for dx, dy in corners)


@pytest.mark.parametrize(
    ("degrees", "flips", "shown"),
    [
        (0, "", UPRIGHT),
        (90, "", (BLUE, RED, GREEN, BLACK)),
        (-90, "", (GREEN, BLACK, BLUE, RED)),
        (450, "", (BLUE, RED, GREEN, BLACK)),
        (180, "", (BLACK, BLUE, RED, GREEN)),
        (0, "H", (GREEN, RED, BLUE, BLACK)),
        (0, "V", (BLUE, BLACK, GREEN, RED)),
        (0, "HV", (BLACK, BLUE, RED, GREEN)),
        (90, "H", (BLACK, GREEN, RED, BLUE)),
    ],
)
def test_a_picture_is_flipped_and_then_turned_about_its_middle(
    tmp_path: Path, degrees: int, flips: str, shown
):
    image = slide_drawn(
        tmp_path,
        lambda shapes: turned(
            shapes.add_picture(photo(), Inches(3), Inches(2), Inches(4), Inches(2)),
            degrees * 60_000,
            flips,
        ),
    )
    lying = degrees % 180 == 0
    width, height = (400, 200) if lying else (200, 400)
    assert quarters(image, (500, 300), width, height) == shown
    assert colour(image, 500 + width / 2 + 5, 300) == WHITE
    assert colour(image, 500, 300 + height / 2 + 5) == WHITE


def test_a_picture_turned_by_an_odd_angle_shows_the_slide_past_its_corners(tmp_path: Path):
    def draw(shapes):
        under = shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, Inches(10), Inches(7.5))
        under.fill.solid()
        under.fill.fore_color.rgb = RGBColor(*BLUE)
        turned(shapes.add_picture(photo(), Inches(3), Inches(2), Inches(4), Inches(2)), 1_800_000)

    image = slide_drawn(tmp_path, draw)

    def at(across: float, down: float) -> tuple[int, int, int]:
        cosine, sine = math.cos(math.radians(30)), math.sin(math.radians(30))
        x, y = across * cosine - down * sine, across * sine + down * cosine
        return colour(image, 500 + x, 300 + y)

    assert [at(-190, -90), at(190, -90), at(190, 90), at(-190, 90)] == list(UPRIGHT)
    assert [at(-190, -110), at(210, -90), at(190, 110), at(-210, -90)] == [BLUE] * 4


def test_a_picture_is_cropped_before_it_is_turned(tmp_path: Path):
    def draw(shapes):
        picture = shapes.add_picture(photo(), Inches(4), Inches(2), Inches(2), Inches(2))
        picture.crop_right = 0.5
        turned(picture, 5_400_000)

    image = slide_drawn(tmp_path, draw)
    assert quarters(image, (500, 300), 200, 200) == (BLUE, RED, RED, BLUE)


@pytest.mark.parametrize(
    ("camera", "rot", "shown"),
    [(6, 0, UPRIGHT), (6, 5_400_000, (BLUE, RED, GREEN, BLACK)), (3, 0, UPRIGHT)],
)
def test_a_cameras_mark_does_not_turn_a_photo_a_second_time(
    tmp_path: Path, camera: int, rot: int, shown
):
    image = slide_drawn(
        tmp_path,
        lambda shapes: turned(
            shapes.add_picture(
                photo("JPEG", camera=camera), Inches(3), Inches(2), Inches(4), Inches(2)
            ),
            rot,
        ),
    )
    width, height = (200, 400) if rot else (400, 200)
    assert quarters(image, (500, 300), width, height) == shown


def test_a_group_turns_and_flips_what_is_in_it(tmp_path: Path):
    def draw(shapes):
        group = shapes.add_group_shape()
        turned(
            group.shapes.add_picture(photo(), Inches(3), Inches(2), Inches(2), Inches(1)),
            10_800_000,
        )
        block = group.shapes.add_shape(
            MSO_SHAPE.RECTANGLE, Inches(5), Inches(2), Inches(2), Inches(1)
        )
        block.fill.solid()
        block.fill.fore_color.rgb = RGBColor(*BLUE)
        line = group.shapes.add_connector(
            MSO_CONNECTOR.STRAIGHT, Inches(3), Inches(4), Inches(7), Inches(4)
        )
        line.line.color.rgb = RGBColor(*RED)
        line.line.width = Inches(0.1)
        turned(group, 5_400_000, "H")

    image = slide_drawn(tmp_path, draw)

    assert quarters(image, (550, 400), 100, 200) == (RED, BLUE, BLACK, GREEN)
    assert quarters(image, (550, 200), 100, 200) == (BLUE,) * 4
    assert {colour(image, 400, y) for y in (110, 300, 490)} == {RED}


def test_a_picture_on_its_side_grows_with_its_unevenly_stretched_group(tmp_path: Path):
    def draw(shapes):
        group = shapes.add_group_shape()
        turned(
            group.shapes.add_picture(photo(), Inches(2), Inches(2), Inches(2), Inches(1)),
            5_400_000,
        )
        group.width = Inches(6)

    image = slide_drawn(tmp_path, draw)
    assert quarters(image, (500, 250), 300, 200) == (BLUE, RED, GREEN, BLACK)


def test_a_picture_placeholder_is_turned_like_its_layout_unless_it_is_placed_itself(tmp_path: Path):
    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(10), Inches(7.5)
    layout = deck.slide_layouts[8]
    [holder] = [each for each in layout.placeholders if each.placeholder_format.idx == 1]
    holder.left, holder.top, holder.width, holder.height = map(Inches, (3, 2, 4, 2))
    turned(holder, 10_800_000)
    picture = deck.slides.add_slide(layout).placeholders[1].insert_picture(photo())
    assert quarters(drawn(tmp_path, deck), (500, 300), 400, 200) == (BLACK, BLUE, RED, GREEN)

    picture.left, picture.top, picture.width, picture.height = map(Inches, (3, 2, 4, 2))
    assert quarters(drawn(tmp_path, deck), (500, 300), 400, 200) == UPRIGHT


def test_a_turned_shape_takes_its_text_along_and_never_mirrors_it(tmp_path: Path):
    def label(rot: int, flips: str):
        def draw(shapes):
            box = shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(3), Inches(2), Inches(4), Inches(2))
            box.text = "Left ventricle"
            turned(box, rot, flips)

        return slide_drawn(tmp_path, draw)

    upright = label(0, "")
    ink = upright.convert("L").point(lambda light: 255 * (light < 128)).getbbox()
    on_its_side = label(5_400_000, "").convert("L").point(lambda light: 255 * (light < 128))
    left, top, right, bottom = on_its_side.getbbox()

    assert abs((bottom - top) - (ink[2] - ink[0])) <= 3
    assert abs((right - left) - (ink[3] - ink[1])) <= 3
    assert label(0, "H").tobytes() == upright.tobytes()
    assert label(0, "V").tobytes() == label(10_800_000, "").tobytes()


def test_raised_and_lowered_characters_turn_with_their_text(tmp_path: Path):
    def label(rot: int):
        def draw(shapes):
            box = shapes.add_textbox(Inches(3), Inches(2), Inches(4), Inches(2))
            paragraph = box.text_frame.paragraphs[0]
            for text, baseline in (("10", 0), ("23", 60_000), ("CO", 0), ("2", -60_000)):
                run = paragraph.add_run()
                run.text = text
                run.font.size = Pt(40)
                run._r.get_or_add_rPr().set("baseline", str(baseline))
            turned(box, rot)

        shown = slide_drawn(tmp_path, draw).convert("L")
        return shown.point(lambda light: 255 * (light < 128))

    upright, over = label(0), label(10_800_000).rotate(180)
    middle = (Inches(5) / Inches(10) * upright.width, Inches(3) / Inches(7.5) * upright.height)
    moved = (upright.width - 2 * middle[0], upright.height - 2 * middle[1])
    wanted, found = upright.getbbox(), over.getbbox()
    assert wanted is not None and found is not None
    shifted = [round(each - moved[n % 2]) for n, each in enumerate(found)]
    assert all(abs(a - b) <= 2 for a, b in zip(shifted, wanted, strict=True))


@pytest.mark.parametrize("rot", [5_400_000, 1_800_000])
def test_a_large_photo_is_made_small_before_it_is_turned(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, rot: int
):
    turned_sizes: list[tuple[int, int]] = []
    transform = Image.Image.transform

    def noting(self, *args, **named):
        turned_sizes.append(self.size)
        return transform(self, *args, **named)

    monkeypatch.setattr(Image.Image, "transform", noting)
    image = slide_drawn(
        tmp_path,
        lambda shapes: turned(
            shapes.add_picture(
                photo("JPEG", (4000, 3000)), Inches(-45), Inches(-20), Inches(100), Inches(50)
            ),
            rot,
        ),
    )
    assert turned_sizes
    assert all(max(size) <= 1300 for size in turned_sizes)
    assert colour(image, 500 + 200, 500 - 100) == (RED if rot == 5_400_000 else GREEN)


def label(tmp_path: Path, width: float = 4, height: float = 2, turn=(0, ""), body=(), text=None):
    def draw(shapes):
        size = Inches(width), Inches(height)
        box = shapes.add_textbox(Inches(5) - size[0] // 2, Inches(3) - size[1] // 2, *size)
        box.text = text or "Left ventricle"
        box.text_frame.word_wrap = True
        for name, value in dict(body).items():
            box.text_frame._txBody.bodyPr.set(name, value)
        turned(box, *turn)

    return slide_drawn(tmp_path, draw)


def ink(image: Image.Image) -> tuple[int, int]:
    """How wide and how high the dark part of the slide is."""
    dark = image.convert("L").point(lambda light: 255 * (light < 128))
    left, top, right, bottom = dark.getbbox() or (0, 0, 0, 0)
    return right - left, bottom - top


@pytest.mark.parametrize(
    ("turn", "body"),
    [
        ((10_800_000, ""), {"rot": "10800000"}),
        ((0, "V"), {"rot": "10800000"}),
        ((10_800_000, ""), {"upright": "1"}),
        ((0, "V"), {"upright": "1"}),
        ((1_800_000, ""), {"rot": "-1800000"}),
        ((1_800_000, ""), {"upright": "1"}),
    ],
)
def test_text_that_is_turned_back_reads_as_on_an_unturned_shape(tmp_path: Path, turn, body):
    assert label(tmp_path, turn=turn, body=body).tobytes() == label(tmp_path).tobytes()


@pytest.mark.parametrize(
    ("turn", "body"),
    [
        (5_400_000, {"vert": "vert270"}),
        (16_200_000, {"vert": "vert"}),
        (5_400_000, {"upright": "1"}),
        (3_600_000, {"upright": "1"}),
    ],
)
def test_text_turned_back_on_a_shape_on_its_side_uses_the_shapes_new_sides(
    tmp_path: Path, turn: int, body
):
    text = "The left ventricle pumps blood"
    shown = label(tmp_path, turn=(turn, ""), body=body, text=text)
    assert shown.tobytes() == label(tmp_path, 2, 4, text=text).tobytes()


@pytest.mark.parametrize("size", [(0, 2), (0.02, 2), (0.1, 2), (2, 0), (2, 0.02), (2, 0.1)])
@pytest.mark.parametrize("rot", [5_400_000, 10_800_000])
def test_text_larger_than_its_turned_box_is_drawn_in_full(
    tmp_path: Path, size: tuple[float, float], rot: int
):
    upright = ink(label(tmp_path, *size))
    found = ink(label(tmp_path, *size, turn=(rot, "")))
    wanted = upright if rot == 10_800_000 else upright[::-1]
    assert min(wanted) > 1
    assert all(abs(a - b) <= 2 for a, b in zip(found, wanted, strict=True))


@pytest.mark.parametrize("rot", ["5400000.0", "abc", "", "9" * 400])
def test_a_turn_that_cannot_be_read_counts_as_none(tmp_path: Path, rot: str):
    assert label(tmp_path, turn=(rot, "")).tobytes() == label(tmp_path).tobytes()
    odd = label(tmp_path, turn=(10_800_000, ""), body={"rot": rot})
    assert odd.tobytes() == label(tmp_path, turn=(10_800_000, "")).tobytes()


def test_a_table_stays_upright(tmp_path: Path):
    def table(rot: str):
        def draw(shapes):
            shown = shapes.add_table(1, 2, Inches(3), Inches(2), Inches(4), Inches(1))
            shown.table.cell(0, 0).text = "Left"
            shown._element.xfrm.set("rot", rot)

        return slide_drawn(tmp_path, draw)

    assert table("5400000").tobytes() == table("0").tobytes()


def test_only_so_much_of_a_slide_is_turned_and_the_rest_is_drawn_unturned(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "MOST_PIXELS_TURNED", 100_000)

    def draw(shapes):
        for top in (1, 4):
            turned(
                shapes.add_picture(photo(), Inches(3), Inches(top), Inches(4), Inches(2)),
                10_800_000,
            )
        for top, colour_of in ((1, RED), (4, GREEN)):
            block = shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, Inches(top), Inches(2), Inches(1))
            block.fill.solid()
            block.fill.fore_color.rgb = RGBColor(*colour_of)
            turned(block, 5_400_000)

    image = slide_drawn(tmp_path, draw)
    assert quarters(image, (500, 200), 400, 200) == (BLACK, BLUE, RED, GREEN)
    assert quarters(image, (500, 500), 400, 200) == (BLACK, BLUE, RED, GREEN)
    assert quarters(image, (100, 150), 200, 100) == (RED,) * 4
    assert quarters(image, (100, 450), 200, 100) == (GREEN,) * 4


@pytest.mark.parametrize(("degrees", "swapped"), [(44, False), (46, True), (134, True)])
def test_a_picture_swaps_its_stretch_from_45_degrees_on(
    tmp_path: Path, degrees: int, swapped: bool
):
    def draw(shapes):
        group = shapes.add_group_shape()
        turned(
            group.shapes.add_picture(photo(), Inches(3), Inches(3), Inches(1), Inches(1)),
            degrees * 60_000,
        )
        group.left, group.width = Inches(3), Inches(4)

    image = slide_drawn(tmp_path, draw)
    along = math.radians(degrees)
    x, y = 150 * math.cos(along), 150 * math.sin(along)
    assert (colour(image, 500 + x, 350 + y) == WHITE) is swapped
    assert (colour(image, 500 - y, 350 + x) == WHITE) is not swapped


def test_a_picture_that_cannot_be_opened_leaves_a_box_in_its_place(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "PICTURE_FORMATS", ("BMP",))
    boxes: list[tuple[float, ...]] = []
    placeholder = pictures._paint_placeholder

    def noting(draw, box, label):
        boxes.append(box)
        placeholder(draw, box, label)

    monkeypatch.setattr(pictures, "_paint_placeholder", noting)
    for rot in (0, 5_400_000):
        slide_drawn(
            tmp_path,
            lambda shapes, rot=rot: turned(
                shapes.add_picture(photo(), Inches(3.004), Inches(2.004), Inches(4), Inches(2)),
                rot,
            ),
        )
    upright, on_its_side = boxes
    assert upright == pytest.approx((300.4, 200.4, 700.4, 400.4), abs=0.01)
    assert on_its_side == (400, 100, 601, 501)


@pytest.mark.parametrize("rot", [5_400_000, 10_800_000, 16_200_000])
def test_a_picture_turned_a_quarter_has_no_dark_edge(tmp_path: Path, rot: int):
    pale = io.BytesIO()
    Image.new("RGB", (400, 200), (230, 230, 230)).save(pale, "PNG")
    image = slide_drawn(
        tmp_path,
        lambda shapes: turned(
            shapes.add_picture(pale, Inches(3), Inches(2), Inches(4.01), Inches(2)), rot
        ),
    )
    assert image.convert("L").getextrema()[0] > 200


@pytest.mark.parametrize("degrees", [90, 180, 270])
def test_turned_text_keeps_all_its_ink_at_any_size_and_place(tmp_path: Path, degrees: int):
    places = [(points, step) for points in range(8, 33, 3) for step in range(6)]

    def letters(turn_by: int) -> list[Image.Image]:
        deck = Presentation()
        deck.slide_width, deck.slide_height = Inches(10), Inches(7.5)
        for points, step in places:
            shapes = deck.slides.add_slide(deck.slide_layouts[6]).shapes
            across, down = Inches(3 + step * 0.0137), Inches(3 + step * 0.0173)
            box = shapes.add_textbox(across, down, Inches(2.013), Inches(1.007 + step * 0.0031))
            box.text = "270H l"
            box.text_frame.vertical_anchor = MSO_ANCHOR.MIDDLE
            box.text_frame.paragraphs[0].alignment = PP_ALIGN.CENTER
            box.text_frame.paragraphs[0].runs[0].font.size = Pt(points)
            turned(box, turn_by * 60_000)
        deck.save(str(tmp_path / "deck.pptx"))
        original = (tmp_path / "deck.pptx").read_bytes()
        slides = pictures.draw_pages(original, ".pptx", range(1, len(places) + 1)).pictures
        return [Image.open(io.BytesIO(each.image)).convert("L") for each in slides]

    def weight(image: Image.Image) -> float:
        return sum((255 - light) * count for light, count in enumerate(image.histogram()))

    for place, upright, shown in zip(places, letters(0), letters(degrees), strict=True):
        assert weight(shown) == pytest.approx(weight(upright), rel=0.04), place


def test_shapes_that_are_not_drawn_leave_the_turning_to_the_others(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "MOST_PIXELS_TURNED", 100_000)

    def draw(shapes):
        for _ in range(3):
            path = shapes.build_freeform(Inches(1), Inches(1))
            path.add_line_segments([(Inches(8), Inches(1)), (Inches(8), Inches(6))])
            turned(path.convert_to_shape(), 1_800_000)
        turned(shapes.add_picture(photo(), Inches(3), Inches(2), Inches(4), Inches(2)), 10_800_000)

    assert quarters(slide_drawn(tmp_path, draw), (500, 300), 400, 200) == (BLACK, BLUE, RED, GREEN)


def test_past_the_limit_what_is_in_a_turned_group_still_stands_where_the_group_puts_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(pictures, "MOST_PIXELS_TURNED", 0)

    def draw(shapes):
        group = shapes.add_group_shape()
        group.shapes.add_picture(photo(), Inches(2), Inches(3), Inches(2), Inches(1))
        block = group.shapes.add_shape(
            MSO_SHAPE.RECTANGLE, Inches(6), Inches(3), Inches(2), Inches(1)
        )
        block.fill.solid()
        block.fill.fore_color.rgb = RGBColor(*RED)
        turned(group, 10_800_000)

    image = slide_drawn(tmp_path, draw)
    assert quarters(image, (700, 350), 200, 100) == UPRIGHT
    assert quarters(image, (300, 350), 200, 100) == (RED,) * 4
