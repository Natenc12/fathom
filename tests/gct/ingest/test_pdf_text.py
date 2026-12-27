"""A number in a PDF is written as raised or lowered only where the page leaves no doubt.

Everywhere else the text is the one pypdf reads, letter for letter.
"""

from __future__ import annotations

import io
import random
from collections.abc import Sequence
from pathlib import Path

import pytest
from PIL import Image
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas

from gct.ingest.parse import parse_file
from gct.ingest.pdf_text import with_raised_numbers

Drawn = tuple[str, float, float, float]

FONT = "Times-Roman"
SIZE = 12.0


def small(text: str, rise: float, move: float = 0, size: float = 8) -> Drawn:
    return (text, size, rise, move)


def plain(text: str, move: float = 0, size: float = SIZE) -> Drawn:
    return (text, size, 0, move)


def back(*texts: Drawn) -> float:
    return -sum(stringWidth(text, FONT, size) + move for text, size, _, move in texts)


def draw(
    page: Canvas, x: float, y: float, pieces: list[Drawn], font: str = FONT, mode: int = 0
) -> None:
    for text, size, rise, move in pieces:
        x += move
        page.setFont(font, size)
        page.drawString(x, y + rise, text, mode=mode)
        x += stringWidth(text, font, size)


def read(path: Path) -> tuple[str, str]:
    [unit] = parse_file(path)
    return dict(with_raised_numbers(path.read_bytes(), {1: unit.text}))[1], unit.text


def drawn(path: Path, pieces: list[Drawn], **how: int) -> tuple[str, str]:
    page = Canvas(str(path), pagesize=(612, 792))
    draw(page, 200, 700, pieces, **how)
    page.save()
    return read(path)


THREE = small("3", 5)
TWO_N = small("2n", 5)


@pytest.mark.parametrize(
    ("pieces", "stated"),
    [
        ([plain("6.02 x 10"), small("23", 4), plain(" items")], "6.02 x 10²³ items"),
        ([plain("about 10"), small("-", 4), small("15", 4), plain(" m")], "about 10⁻¹⁵ m"),
        ([plain("CO"), small("2", -2), plain(" gas")], "CO₂ gas"),
        ([plain("SO"), small("4", -2), small("2-", 4), plain(" ion")], "SO₄²⁻ ion"),
        ([plain("m"), small("2", 4), plain("s"), small("2", 4), plain(" up")], "m²s² up"),
        ([plain("aquifer."), small("4", 4), plain(" Then")], "aquifer.⁴ Then"),
    ],
)
def test_a_small_number_set_against_its_base_reads_as_raised_or_lowered(tmp_path, pieces, stated):
    text, _ = drawn(tmp_path / "a.pdf", pieces)

    assert text.strip() == stated


@pytest.mark.parametrize(
    "pieces",
    [
        [plain("1024"), small("3", 4, move=-90)],
        [plain("210"), small("14", 4, move=60)],
        [plain("Room"), small("12", 4, move=4)],
        [plain("Room"), small("12", 0)],
        [plain("Room"), plain("12")],
        [plain("the 1"), small("st", 4), plain(" page")],
        [plain("A"), THREE, small("x", -5, back(THREE)), plain(" more")],
        [plain("A"), small("x", -5), small("3", 5, back(small("x", -5))), plain(" more")],
        [plain("2"), THREE, small("4", -5, back(THREE)), plain(" cups")],
        [plain("2"), THREE, small("4", -5), plain(" cups")],
        [plain("2"), THREE, plain("/"), small("4", -2), plain(" cups")],
        [plain("10"), small("2", 5), small("n", 5), plain(" up")],
        [plain("10"), small("2", 5), small("n", 5, size=7.5), plain(" up")],
        [plain("10"), small("2", 5), small("+", 5, 2), small("3", 5, 2), plain(" up")],
        [plain("10"), small("2", 5), small("3", 8, size=6), plain(" up")],
        [plain("10"), small("n", 5), small("3", 8, size=6), plain(" up")],
        [plain("10"), small("2", 5), small("3", 5, 2), plain(" up")],
        [plain("10"), small("n", 5, 3), small("3", 8, size=6), plain(" up")],
        [plain("5"), THREE, plain("√8"), plain(" up")],
        [plain("Room"), small("12", 4, move=3), plain(" now")],
        [plain("Room."), small("12", 4, move=2.7), plain(" now")],
        [plain("mean W"), small("2", 5, move=-3.5), plain(" up", 3)],
        [plain("1", size=30), small("998", 9, size=13), plain(" was wet")],
        [plain("1"), small("998", 1, size=10), plain(" was wet")],
    ],
    ids=[
        "to the left",
        "far to the right",
        "after a space",
        "on the line",
        "as large as its base",
        "letters",
        "over a letter",
        "over a letter drawn first",
        "a stacked fraction after a number",
        "a stepped fraction after a number",
        "a fraction with a slash after a number",
        "a letter follows in the exponent",
        "a letter in another size follows",
        "a sum in the exponent",
        "a power in the exponent",
        "a power of a letter in the exponent",
        "two numbers in the exponent",
        "a power of a letter set apart",
        "a root sign",
        "a small gap",
        "a small gap after a stop",
        "a number over the letter",
        "a large first digit",
        "uneven sizes",
    ],
)
def test_a_number_that_may_be_something_else_keeps_todays_text(tmp_path, pieces):
    text, today = drawn(tmp_path / "a.pdf", pieces)

    assert text == today


@pytest.mark.parametrize(
    "sign",
    [
        [(208, 703), (210, 699), (212, 711), (219, 711)],
        [(203, 703), (208, 699), (211, 711), (219, 711)],
        [(212, 710), (219, 710)],
    ],
    ids=["whole", "beginning under its number", "only the line over it"],
)
def test_the_number_of_a_drawn_root_keeps_todays_text(tmp_path, sign):
    page = Canvas(str(tmp_path / "a.pdf"), pagesize=(612, 792))
    draw(page, 200, 700, [plain("5"), THREE, plain("8", 3)])
    line = page.beginPath()
    line.moveTo(*sign[0])
    for x, y in sign[1:]:
        line.lineTo(x, y)
    page.drawPath(line)
    page.save()

    text, today = read(tmp_path / "a.pdf")

    assert text == today


def test_a_script_on_a_tightly_set_next_line_does_not_count_against_one(tmp_path):
    page = Canvas(str(tmp_path / "a.pdf"), pagesize=(612, 792))
    for line in range(4):
        draw(page, 72, 700 - 12 * line, [plain("holds 10"), small("23", 4.5), plain(" items")])
    page.save()

    text, _ = read(tmp_path / "a.pdf")

    assert text.count("holds 10²³ items") == 4


def test_a_page_of_very_many_pieces_keeps_todays_text(tmp_path):
    page = Canvas(str(tmp_path / "a.pdf"), pagesize=(612, 792))
    for at in range(10_001):
        page.drawString(at % 600, 20 + at // 100, "a")
    draw(page, 72, 700, [plain("holds 10"), small("23", 4.5), plain(" items")])
    page.save()

    text, today = read(tmp_path / "a.pdf")

    assert text == today


def test_a_text_layer_nobody_sees_keeps_todays_text(tmp_path):
    pieces = [plain("6.02 x 10"), small("23", 4), plain(" items")]
    invisible, today = drawn(tmp_path / "a.pdf", pieces, mode=3)
    scan = io.BytesIO()
    Image.new("RGB", (20, 20), "white").save(scan, "PNG")
    page = Canvas(str(tmp_path / "b.pdf"), pagesize=(612, 792))
    draw(page, 200, 700, pieces)
    page.drawImage(ImageReader(scan), 0, 0, 612, 792)
    page.save()
    covered, _ = read(tmp_path / "b.pdf")

    assert (invisible, covered.strip()) == (today, today.strip())


def test_the_same_words_drawn_two_ways_keep_todays_text(tmp_path):
    page = Canvas(str(tmp_path / "a.pdf"), pagesize=(612, 792))
    draw(page, 72, 700, [plain("the value of x"), small("2", 5), plain(" is large")])
    draw(page, 72, 600, [plain("the value of x"), small("2", 0), plain(" is large")])
    page.save()

    text, today = read(tmp_path / "a.pdf")

    assert text == today


def random_line(
    chance: random.Random, font: str, sizes: Sequence[float] = (9, 10, 11, 12, 18)
) -> tuple[list[Drawn], str | None]:
    size = chance.choice(sizes)
    tiny = size * chance.uniform(0.5, 0.8)
    up, down = size * chance.uniform(0.25, 0.5), -size * chance.uniform(0.13, 0.4)
    base = chance.choice(["x", "10", "CO", "flow", "m", "k)", "2", "1998"])
    number = chance.choice(["", "", "-", "\u2212"]) + str(chance.randint(0, 99))
    other = chance.choice(["n", "7", "x+1", "31", "*", "√"])
    way = chance.choice([up, down])
    first: Drawn = (number, tiny, way, 0)
    against: Drawn = (other, tiny, down if way == up else up, 0)
    return_by = -stringWidth(number, font, tiny)
    start, end = plain(base, size=size), plain(" end", size=size)
    nested: Drawn = (other, tiny * 0.75, way * 1.5, 0)
    levels = dict(
        zip("0123456789-\u2212", "⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁻" if way > 0 else "₀₁₂₃₄₅₆₇₈₉₋₋", strict=True)
    )
    raised = "".join(levels[each] for each in number)
    both: str | None = None
    if other.isdigit() and len(number.strip("-\u2212") + other) < 4:
        both = f"{base}{raised}{''.join(levels[each] for each in other)} end"
    return chance.choice(
        [
            ([start, first, end], f"{base}{raised} end"),
            ([start, first, end], f"{base}{raised} end"),
            ([start, first, (*against[:3], return_by), end], None),
            ([start, first, (other, tiny, way, 0), end], both),
            ([start, first, (other, tiny, way, size * 0.3), end], None),
            ([start, first, nested, end], None),
            ([start, (number, tiny, way, chance.choice([-60, 0.4 * size, 50])), end], None),
            ([start, (number, tiny, 0, 0), end], None),
            ([start, (number, size, way, 0), end], None),
            ([start, (number, size * 0.3, way, 0), end], None),
            ([start, first, plain("√", size=size), end], None),
            ([start, ("*", tiny, way, 0), end], None),
            ([start, end], None),
        ]
    )


@pytest.mark.parametrize("seed", range(20))
def test_tightly_set_random_lines_state_what_is_drawn_or_todays_text(tmp_path, seed):
    chance = random.Random(seed)
    path = tmp_path / "tight.pdf"
    page = Canvas(str(path), pagesize=(612, 792))
    lines = [random_line(chance, FONT, sizes=[10]) for _ in range(20)]
    pitch = chance.uniform(11, 14)
    for at, (pieces, _) in enumerate(lines):
        draw(
            page, 72, 700 - pitch * at, [plain(f"L{at}: ", size=10), *pieces, plain(" ~", size=10)]
        )
    page.save()

    text, today = read(path)

    written, plainly = "".join(text.split()), "".join(today.split())
    assert len(written) == len(plainly)
    for (_, known), now, before in zip(lines, written.split("~"), plainly.split("~"), strict=False):
        if now != before:
            assert known is not None and now.split(":")[1] == "".join(known.split())


@pytest.mark.parametrize("seed", range(40))
def test_a_page_of_random_lines_states_what_is_drawn_or_todays_text(tmp_path, seed):
    chance = random.Random(seed)
    path = tmp_path / "random.pdf"
    page = Canvas(str(path), pagesize=(612, 792))
    font = chance.choice(["Times-Roman", "Times-Italic", "Helvetica", "Courier"])
    lines = [random_line(chance, font) for _ in range(14)]
    order = list(range(len(lines)))
    chance.shuffle(order)
    for at in order:
        name = f"line {'abcdefghijklmn'[at]} holds "
        page.setFont(font, 10)
        page.drawString(40, 740 - 50 * at, name)
        draw(page, 200, 740 - 50 * at, lines[at][0], font)
    page.save()

    text, today = read(path)

    written, plainly = text.split("line "), today.split("line ")
    assert len(written) == len(plainly) == len(lines) + 1
    said = 0
    for now, before in zip(written[1:], plainly[1:], strict=True):
        if now == before:
            continue
        known = lines["abcdefghijklmn".index(now[0])][1]
        assert known is not None and " ".join(now.split("holds ")[1].split()) == known
        said += 1
    assert said >= sum(known is not None for _, known in lines) - 3
