"""Slides with outsized or unusual pictures and shapes are drawn within limits."""

from __future__ import annotations

import io
import zipfile
import zlib
from pathlib import Path

import pytest
from PIL import Image, ImageChops, ImageStat
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches

from gct.ingest import pictures

RED, BLUE, WHITE = (200, 0, 0), (0, 0, 200), (255, 255, 255)


def picture_file(kind: str = "PNG", size: tuple[int, int] = (400, 200)) -> io.BytesIO:
    """The left half is red and the right half blue."""
    image = Image.new("RGB", size, BLUE)
    image.paste(RED, (0, 0, size[0] // 2, size[1]))
    file = io.BytesIO()
    image.save(file, kind)
    file.seek(0)
    return file


def deck_with(tmp_path: Path, draw, *, height: float = 7.5) -> bytes:
    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(10), Inches(height)
    draw(deck.slides.add_slide(deck.slide_layouts[6]).shapes)
    deck.save(str(tmp_path / "deck.pptx"))
    return (tmp_path / "deck.pptx").read_bytes()


def drawn(deck: bytes) -> Image.Image:
    [slide] = pictures.draw_pages(deck, ".pptx", [1]).pictures
    image = Image.open(io.BytesIO(slide.image)).convert("RGB")
    assert image.size == (slide.width, slide.height)
    return image


def is_colour(image: Image.Image, at: tuple[int, int], colour: tuple[int, int, int]) -> bool:
    found = image.getpixel(at)
    return all(abs(a - b) < 40 for a, b in zip(found, colour, strict=True))


@pytest.mark.parametrize("kind", ["PNG", "JPEG", "GIF", "BMP", "TIFF"])
def test_ordinary_picture_files_are_drawn(tmp_path: Path, kind: str):
    deck = deck_with(
        tmp_path,
        lambda shapes: shapes.add_picture(
            picture_file(kind), Inches(2), Inches(2), Inches(6), Inches(3)
        ),
    )
    image = drawn(deck)
    assert is_colour(image, (300, 350), RED)
    assert is_colour(image, (700, 350), BLUE)


def test_only_ordinary_kinds_of_picture_file_are_opened(tmp_path: Path):
    deck = deck_with(
        tmp_path,
        lambda shapes: shapes.add_picture(
            picture_file(), Inches(2), Inches(2), Inches(6), Inches(3)
        ),
    )
    swapped = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(deck)) as old, zipfile.ZipFile(swapped, "w") as new:
        for part in old.infolist():
            is_picture = part.filename == "ppt/media/image1.png"
            new.writestr(part, picture_file("PPM").read() if is_picture else old.read(part))

    assert not is_colour(drawn(swapped.getvalue()), (300, 400), RED)


def test_a_picture_reaching_far_past_the_slide_shows_its_part_in_the_right_place(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    made: list[tuple[int, int]] = []
    resize = Image.Image.resize

    def noting(self, size, *args, **named):
        made.append(tuple(size))
        return resize(self, size, *args, **named)

    monkeypatch.setattr(Image.Image, "resize", noting)
    deck = deck_with(
        tmp_path,
        lambda shapes: shapes.add_picture(
            picture_file(), Inches(-45), Inches(-20), Inches(100), Inches(50)
        ),
    )

    image = drawn(deck)

    assert is_colour(image, (450, 400), RED)
    assert is_colour(image, (550, 400), BLUE)
    assert set(made) == {(1000, 750)}


def test_a_picture_wholly_off_the_slide_draws_nothing(tmp_path: Path):
    deck = deck_with(
        tmp_path,
        lambda shapes: shapes.add_picture(picture_file(), Inches(11), Inches(1), Inches(4)),
    )
    assert drawn(deck).getcolors() == [(750_000, WHITE)]


@pytest.mark.parametrize(("kind", "shown"), [("PNG", False), ("JPEG", True)])
def test_a_picture_with_too_many_pixels_is_opened_smaller_or_shown_as_a_box(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, kind: str, shown: bool
):
    monkeypatch.setattr(pictures, "MOST_PIXELS", 2_000_000)
    monkeypatch.setattr(pictures, "MAX_PICTURE_SIDE", 1000)
    deck = deck_with(
        tmp_path,
        lambda shapes: shapes.add_picture(
            picture_file(kind, (4000, 2000)), Inches(2), Inches(2), Inches(6), Inches(3)
        ),
    )
    assert is_colour(drawn(deck), (300, 400), RED) is shown


def test_a_very_tall_slide_is_drawn_within_the_longest_side(tmp_path: Path):
    deck = deck_with(
        tmp_path,
        lambda shapes: shapes.add_picture(picture_file(), 0, 0, Inches(10), Inches(40)),
        height=40,
    )
    image = drawn(deck)
    assert image.size == (500, pictures.MAX_PICTURE_SIDE)
    assert is_colour(image, (100, 1900), RED)
    assert is_colour(image, (400, 1900), BLUE)


def test_a_shape_many_times_the_slide_is_left_out_and_the_rest_is_drawn(tmp_path: Path):
    def draw(shapes):
        for left, width, colour in ((0, 1000, RED), (2, 3, BLUE)):
            shape = shapes.add_shape(
                MSO_SHAPE.RECTANGLE, Inches(left), Inches(2), Inches(width), Inches(3)
            )
            shape.fill.solid()
            shape.fill.fore_color.rgb = RGBColor(*colour)

    image = drawn(deck_with(tmp_path, draw))
    assert is_colour(image, (350, 350), BLUE)
    assert is_colour(image, (800, 350), WHITE)


def photo() -> io.BytesIO:
    rows = [[(x * 60 + y * 90) % 256 for x in range(16)] for y in range(12)]
    grid = Image.new("L", (16, 12))
    grid.putdata([value for row in rows for value in row])
    colours = Image.merge(
        "RGB", [grid, grid.rotate(180), grid.transpose(Image.Transpose.FLIP_LEFT_RIGHT)]
    )
    file = io.BytesIO()
    colours.resize((4000, 3000), Image.Resampling.BICUBIC).save(file, "JPEG", quality=90)
    file.seek(0)
    return file


@pytest.mark.parametrize(
    ("crop", "inches", "read"),
    [
        ((0, 0), (8, 6), (2000, 1500)),
        ((0.45, 0.45), (8, 6), (4000, 3000)),
        ((-1, -1), (8, 6), (2000, 1500)),
        ((0.25, 0.25), (8, 1), (4000, 3000)),
        ((0.25, 0.25), (4, 1), (2000, 1500)),
    ],
)
def test_a_photo_is_read_only_as_large_as_it_needs_and_looks_the_same(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, crop, inches, read
):
    def draw(shapes) -> None:
        picture = shapes.add_picture(photo(), Inches(1), Inches(1), *map(Inches, inches))
        picture.crop_left, picture.crop_right = crop

    deck = deck_with(tmp_path, draw)
    opened: list[tuple[int, int]] = []
    crop_to = Image.Image.crop

    def noting(self, *args, **named):
        opened.append(self.size)
        return crop_to(self, *args, **named)

    monkeypatch.setattr(Image.Image, "crop", noting)
    small = drawn(deck)
    assert opened == [read]

    monkeypatch.setattr("PIL.JpegImagePlugin.JpegImageFile.draft", lambda *_: None)
    difference = ImageStat.Stat(ImageChops.difference(small, drawn(deck)))
    assert opened == [read, (4000, 3000)]
    assert max(difference.mean) < 2
    assert max(high for _, high in difference.extrema) < 32


def test_the_slide_shows_through_the_clear_part_of_a_picture(tmp_path: Path):
    clear = Image.new("RGBA", (400, 200), (*BLUE, 0))
    clear.paste((*RED, 255), (0, 0, 200, 200))
    file = io.BytesIO()
    clear.save(file, "PNG")

    def draw(shapes) -> None:
        shapes.add_picture(file, Inches(2), Inches(2), Inches(6), Inches(3))

    image = drawn(deck_with(tmp_path, draw))
    assert is_colour(image, (300, 350), RED)
    assert is_colour(image, (700, 350), WHITE)


def test_a_png_that_says_late_which_colour_is_clear_is_still_see_through(tmp_path: Path):
    plain = picture_file().read()
    kind = b"tRNS" + b"".join(value.to_bytes(2) for value in BLUE)
    late = (6).to_bytes(4) + kind + zlib.crc32(kind).to_bytes(4)

    def draw(shapes) -> None:
        file = io.BytesIO(plain[:-12] + late + plain[-12:])
        shapes.add_picture(file, Inches(2), Inches(2), Inches(6), Inches(3))

    image = drawn(deck_with(tmp_path, draw))
    assert is_colour(image, (300, 350), RED)
    assert is_colour(image, (700, 350), WHITE)
