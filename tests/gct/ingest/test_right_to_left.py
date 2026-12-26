"""Pages in Arabic and Hebrew, which a PDF holds as letters placed from left to right."""

from __future__ import annotations

import re
import unicodedata
from io import BytesIO

import pytest
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    DictionaryObject,
    FloatObject,
    NameObject,
    NumberObject,
    StreamObject,
    TextStringObject,
)

from gct.ingest import parse, right_to_left
from gct.ingest.drawn import Box, WantedPassage
from gct.ingest.parse import FileSnapshot, FormUnit, parse_file
from gct.ingest.pictures import draw_pages

SIZE = 12
WIDTH, HEIGHT = 600, 800
RIGHT_EDGE = 540
LEFT_TO_RIGHT = re.compile(r"{(.*?)}")
MIRRORED = str.maketrans("()[]<>", ")(][><")

ARABIC = [
    "تتكون الخلية (الصورة {3}) من غشاء ونواة.",
    "تنمو البكتريا عند {37} درجة، وتموت عند {-5} درجة.",
    "يسمى الببتيدوكلايكان ({Murein}) ويشكل {50%} من الوزن.",
    "المصدر: {Campbell, Biology (2018)}، ص {12}.",
]
HEBREW = [
    "התא (ראו איור {3}) מורכב מקרום ומגרעין.",
    "הפונקציה {f(x) = 2x - 1} רציפה בקטע {[0, 1]}.",
    "הטמפרטורה ירדה ל {-5} מעלות, כלומר ב {50%}.",
    "הקבוצה {(A ∪ B) ∩ C} סופית.",
]


def said(line: str) -> str:
    return LEFT_TO_RIGHT.sub(r"\1", line)


def _placed(line: str) -> list[tuple[str, float]]:
    """Each letter as it is drawn, with its place: the line runs from the right edge to the
    left, and what stands in curly brackets runs left to right inside it."""
    drawn: list[tuple[str, float]] = []
    x = float(RIGHT_EDGE)
    for at, part in enumerate(LEFT_TO_RIGHT.split(line)):
        letters = part if at % 2 else part.translate(MIRRORED)
        if at % 2:
            x -= sum(map(_width, letters))
            left = x
            for letter in letters:
                drawn.append((letter, left))
                left += _width(letter)
        else:
            for letter in letters:
                x -= _width(letter)
                drawn.append((letter, x))
    return sorted(drawn, key=lambda each: each[1])


def _width(letter: str) -> float:
    if unicodedata.combining(letter):
        return 0
    return SIZE * (0.3 if letter == " " else 0.5)


def _font(writer: PdfWriter, letters: str) -> tuple[DictionaryObject, dict[str, int]]:
    codes = {letter: at for at, letter in enumerate(sorted(set(letters)), 1)}
    glyphs, pairs = DictionaryObject(), []
    for letter, code in codes.items():
        glyph = StreamObject()
        wide = round(_width(letter) / SIZE * 1000)
        glyph.set_data(f"{wide} 0 0 0 {max(wide, 100)} 700 d1 50 0 400 700 re f".encode())
        glyphs[NameObject(f"/g{code}")] = writer._add_object(glyph)
        pairs.append(f"<{code:02X}> <{letter.encode('utf-16-be').hex()}>")
    unicode = StreamObject()
    unicode.set_data(
        "/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n"
        "/CMapName /Letters def /CMapType 2 def\n"
        "1 begincodespacerange <00> <FF> endcodespacerange\n"
        f"{len(pairs)} beginbfchar\n{'\n'.join(pairs)}\nendbfchar\n"
        "endcmap end end".encode()
    )
    names = [each for code in codes.values() for each in (NumberObject(code), f"/g{code}")]
    font = {
        "/Type": NameObject("/Font"),
        "/Subtype": NameObject("/Type3"),
        "/FontBBox": ArrayObject(map(NumberObject, (0, 0, 1000, 1000))),
        "/FontMatrix": ArrayObject(map(FloatObject, (0.001, 0, 0, 0.001, 0, 0))),
        "/CharProcs": glyphs,
        "/Encoding": DictionaryObject(
            {
                NameObject("/Differences"): ArrayObject(
                    NameObject(each) if isinstance(each, str) else each for each in names
                )
            }
        ),
        "/FirstChar": NumberObject(1),
        "/LastChar": NumberObject(len(codes)),
        "/Widths": ArrayObject(NumberObject(round(_width(c) / SIZE * 1000)) for c in codes),
        "/ToUnicode": writer._add_object(unicode),
    }
    return DictionaryObject({NameObject(key): value for key, value in font.items()}), codes


def pdf(*pages: list[str], typed: str = "") -> bytes:
    """A PDF whose own font has a plain block for every letter, so no installed font matters."""
    writer = PdfWriter()
    font, codes = _font(writer, "".join(line for page in pages for line in page))
    for lines in pages:
        page = writer.add_blank_page(WIDTH, HEIGHT)
        drawn = ["BT"]
        for at, line in enumerate(lines):
            for letter, x in _placed(line):
                if letter != " ":
                    drawn.append(f"/F {SIZE} Tf 1 0 0 1 {x:.2f} {HEIGHT - 100 - 30 * at} Tm")
                    drawn.append(f"<{codes[letter]:02X}> Tj")
        content = StreamObject()
        content.set_data("\n".join([*drawn, "ET"]).encode())
        page[NameObject("/Contents")] = writer._add_object(content)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F"): font})}
        )
    if typed:
        _add_box(writer, typed)
    written = BytesIO()
    writer.write(written)
    return written.getvalue()


def _add_box(writer: PdfWriter, typed: str) -> None:
    """A filled form box at the left end of the first line, over the gap the line leaves for it."""
    box = {
        "/Type": NameObject("/Annot"),
        "/Subtype": NameObject("/Widget"),
        "/FT": NameObject("/Tx"),
        "/T": TextStringObject("answer"),
        "/V": TextStringObject(typed),
        "/Rect": ArrayObject(map(NumberObject, (60, HEIGHT - 104, 200, HEIGHT - 88))),
    }
    field = writer._add_object(DictionaryObject({NameObject(k): v for k, v in box.items()}))
    writer.pages[0][NameObject("/Annots")] = ArrayObject([field])
    writer.root_object[NameObject("/AcroForm")] = DictionaryObject(
        {NameObject("/Fields"): ArrayObject([field])}
    )


def read(data: bytes) -> list[str]:
    return [unit.text for unit in parse_file(FileSnapshot("page.pdf", data))]


@pytest.mark.parametrize("lines", [ARABIC, HEBREW], ids=["Arabic", "Hebrew"])
def test_a_page_reads_as_it_was_written(lines):
    assert read(pdf(lines))[0].split("\n") == [said(line) for line in lines]


def test_tashkeel_stays_on_its_letter():
    line = "يُسمّى هذا الغِشاءُ غِشاءً خلويًّا."
    assert read(pdf([line])) == [line]


def test_the_letter_forms_a_file_draws_read_as_plain_letters():
    assert read(pdf(["\ufe8d\ufedf\ufea8\ufee0\ufef4\ufe94 \ufea3\ufef4\ufe94"])) == ["الخلية حية"]


def test_each_page_keeps_its_number_beside_a_page_in_english():
    data = pdf(ARABIC, ["{The cell has a wall.}"], HEBREW)
    units = parse_file(FileSnapshot("page.pdf", data))
    assert [unit.page_or_slide for unit in units] == [1, 2, 3]
    assert units[1].text == PdfReader(BytesIO(data)).pages[1].extract_text()
    assert units[2].text.split("\n") == [said(line) for line in HEBREW]


@pytest.mark.parametrize("line", ["{The cell has a wall (3).}", "{The letter }א{ is the first.}"])
def test_a_page_not_written_from_right_to_left_reads_as_before(monkeypatch, line):
    def refuse(_):
        raise AssertionError("read again")

    monkeypatch.setattr(parse, "in_reading_order", refuse)
    data = pdf([line])
    assert read(data) == [PdfReader(BytesIO(data)).pages[0].extract_text()]


@pytest.mark.parametrize("gives", [None, right_to_left.Reading([("א", 0)], [])])
def test_a_page_that_cannot_be_read_again_keeps_its_first_text(monkeypatch, gives):
    monkeypatch.setattr(parse, "in_reading_order", lambda _: gives)
    data = pdf(HEBREW)
    assert read(data) == [PdfReader(BytesIO(data)).pages[0].extract_text()]


def test_a_failure_on_one_page_keeps_that_page_and_the_next(monkeypatch):
    again = parse.in_reading_order
    calls = []

    def fails_once(text_page):
        calls.append(text_page)
        if len(calls) == 1:
            raise ValueError
        return again(text_page)

    monkeypatch.setattr(parse, "in_reading_order", fails_once)
    data = pdf(HEBREW, ARABIC)
    first, second = read(data)
    assert first == PdfReader(BytesIO(data)).pages[0].extract_text()
    assert second.split("\n") == [said(line) for line in ARABIC]


def test_what_a_form_box_holds_follows_the_line_it_stands_on():
    data = pdf(["اسم الطالب:", *ARABIC], typed="سارة")
    [unit] = parse_file(FileSnapshot("page.pdf", data))
    assert isinstance(unit, FormUnit)
    assert unit.text.split("\n") == ["اسم الطالب:", "سارة", *(said(line) for line in ARABIC)]
    text = "\n".join(["اسم الطالب:", "سارة", said(ARABIC[0])])
    boxes = draw_pages(data, ".pdf", [1], [WantedPassage(7, 1, 0, text)]).marks[7]
    assert len(boxes) == 3
    assert boxes[-1].x1 * WIDTH == pytest.approx(200, abs=3)


@pytest.mark.parametrize("lines", [ARABIC, HEBREW], ids=["Arabic", "Hebrew"])
def test_a_cited_passage_is_marked_on_its_own_lines(lines):
    data = pdf(lines)
    text = "\n".join(said(line) for line in lines[1:3])
    [boxes] = draw_pages(data, ".pdf", [1], [WantedPassage(7, 1, 0, text)]).marks.values()
    for at, box in zip((1, 2), boxes, strict=True):
        ink = [x for letter, x in _placed(lines[at]) if letter != " "]
        middle = 1 - (HEIGHT - 100 - 30 * at + SIZE / 3) / HEIGHT
        assert box.y0 < middle < box.y1
        assert box.x0 * WIDTH == pytest.approx(ink[0], abs=3)
        assert box.x1 * WIDTH == pytest.approx(ink[-1] + SIZE / 2, abs=3)


def test_part_of_a_line_is_marked_from_the_right():
    [box] = draw_pages(pdf([HEBREW[0]]), ".pdf", [1], [WantedPassage(7, 1, 0, "התא (ראו")]).marks[7]
    assert isinstance(box, Box)
    assert box.x1 * WIDTH == pytest.approx(RIGHT_EDGE, abs=3)
    assert box.x0 * WIDTH > RIGHT_EDGE - 60


def test_a_page_with_too_many_letters_is_left_alone(monkeypatch):
    monkeypatch.setattr(right_to_left, "MOST_CHARACTERS", 20)
    data = pdf(HEBREW)
    assert read(data) == [PdfReader(BytesIO(data)).pages[0].extract_text()]
