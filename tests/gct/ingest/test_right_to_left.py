"""Pages in Arabic and Hebrew, which a PDF holds as letters placed from left to right."""

from __future__ import annotations

import re
import sys
import time
import unicodedata
from collections.abc import Iterable, Mapping
from dataclasses import replace
from io import BytesIO

import pypdfium2 as pdfium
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

from gct.ingest import apart, parse, right_to_left
from gct.ingest.apart import Reader
from gct.ingest.drawn import Box, WantedPassage
from gct.ingest.parse import FileSnapshot, FormUnit, ParsedUnit, parse_file, with_right_to_left
from gct.ingest.pictures import draw_pages
from gct.ingest.right_to_left import reads_from_the_right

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
    if unicodedata.combining(letter[0]):
        return 0
    return SIZE * (0.3 if letter == " " else 0.5)


def _font(writer: PdfWriter, letters: Iterable[str]) -> tuple[DictionaryObject, dict[str, int]]:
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


type Glyph = tuple[str, float, float, float]


def glyphs(line: str, y: float = HEIGHT - 100) -> list[Glyph]:
    return [(letter, x, y, SIZE) for letter, x in _placed(line) if letter != " "]


def pdf(*pages: list[str], typed: Mapping[int, str] | None = None) -> bytes:
    placed = [
        [glyph for at, line in enumerate(lines) for glyph in glyphs(line, HEIGHT - 100 - 30 * at)]
        for lines in pages
    ]
    return drawn(*placed, typed=typed)


def drawn(
    *pages: list[Glyph], typed: Mapping[int, str] | None = None, turn: str = "", rotate: int = 0
) -> bytes:
    """A PDF whose own font has a plain block for every letter, so no installed font matters."""
    writer = PdfWriter()
    font, codes = _font(writer, [letter for page in pages for letter, *_ in page])
    for placed in pages:
        page = writer.add_blank_page(WIDTH, HEIGHT)
        steps = [turn, "BT"]
        for letter, x, y, size in placed:
            steps.append(f"/F {size} Tf 1 0 0 1 {x:.2f} {y:.2f} Tm <{codes[letter]:02X}> Tj")
        content = StreamObject()
        content.set_data("\n".join([*steps, "ET"]).encode())
        page[NameObject("/Contents")] = writer._add_object(content)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F"): font})}
        )
        if rotate:
            page[NameObject("/Rotate")] = NumberObject(rotate)
    _add_boxes(writer, typed or {})
    written = BytesIO()
    writer.write(written)
    return written.getvalue()


def _add_boxes(writer: PdfWriter, typed: Mapping[int, str]) -> None:
    """Filled form boxes on the first line, each with its left edge at the place given."""
    fields = ArrayObject()
    for left, value in typed.items():
        box = {
            "/Type": NameObject("/Annot"),
            "/Subtype": NameObject("/Widget"),
            "/FT": NameObject("/Tx"),
            "/T": TextStringObject(f"answer {left}"),
            "/V": TextStringObject(value),
            "/Rect": ArrayObject(map(NumberObject, (left, HEIGHT - 104, left + 140, HEIGHT - 88))),
        }
        fields.append(
            writer._add_object(DictionaryObject({NameObject(k): v for k, v in box.items()}))
        )
    if fields:
        writer.pages[0][NameObject("/Annots")] = fields
        form = DictionaryObject({NameObject("/Fields"): fields})
        writer.root_object[NameObject("/AcroForm")] = form


def units_of(data: bytes) -> list[ParsedUnit]:
    snapshot = FileSnapshot("page.pdf", data)
    turned: list[ParsedUnit] = []
    for unit in parse_file(snapshot):
        again = reads_from_the_right(unit.text)
        turned += with_right_to_left(snapshot, [unit]) if again else [unit]
    return turned


def first_text(data: bytes, page: int = 0) -> str:
    return PdfReader(BytesIO(data)).pages[page].extract_text()


def read(data: bytes) -> list[str]:
    return [unit.text for unit in units_of(data)]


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
    units = units_of(data)
    assert [unit.page_or_slide for unit in units] == [1, 2, 3]
    assert units[1].text == first_text(data, 1)
    assert units[2].text.split("\n") == [said(line) for line in HEBREW]


@pytest.mark.parametrize(
    "line", ["{The cell has a wall (3).}", "{The word }שלום{ means peace and is old.}"]
)
def test_a_page_not_written_from_right_to_left_reads_as_before(monkeypatch, line):
    again = []
    monkeypatch.setattr(parse, "in_reading_order", lambda *asked: again.append(asked))
    data = pdf([line])
    assert read(data) == [first_text(data)]
    assert not again


@pytest.mark.parametrize("gives", [None, right_to_left.Reading([("א", 0)], [])])
def test_a_page_that_cannot_be_read_again_keeps_its_first_text(monkeypatch, gives):
    monkeypatch.setattr(parse, "in_reading_order", lambda *_: gives)
    data = pdf(HEBREW[:1])
    assert read(data) == [first_text(data)]


def test_a_failure_on_one_page_keeps_that_page_and_the_next(monkeypatch):
    again = parse.in_reading_order
    calls = []

    def fails_once(text_page, told):
        calls.append(text_page)
        if len(calls) == 1:
            raise ValueError
        return again(text_page, told)

    monkeypatch.setattr(parse, "in_reading_order", fails_once)
    data = pdf(HEBREW, ARABIC)
    first, second = read(data)
    assert first == first_text(data)
    assert second.split("\n") == [said(line) for line in ARABIC]


def test_what_a_form_box_holds_follows_the_line_it_stands_on():
    data = pdf(["اسم الطالب:", *ARABIC], typed={60: "سارة"})
    [unit] = units_of(data)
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
    assert read(data) == [first_text(data)]


@pytest.mark.parametrize(
    "line",
    [
        "הפונקציה רציפה בקטע {(5, 6]} שלנו.",
        "הפונקציה רציפה בקטע {[0, ∞)} שלנו.",
        "ידוע כי {5 < 7} תמיד.",
        "ידוע כי {5-3=2} תמיד.",
        "ידוע כי {8 − 14 + 8 = 2} תמיד.",
        "הגודל הוא {10^-3} מטר.",
        "המרחק הוא {|5 - 3|} מטר.",
        "בשנת {2022-23} למדנו.",
        "בעיר גרים {1 000 000} איש.",
        "המחיר הוא {$50} בלבד.",
        "המחיר הוא {50$} בלבד.",
        "נכתב בשפת {C++} כולו.",
        "{1.} השאלה הראשונה.",
        "הערך {|-5| = 5} נכון.",
        "הסדרה {1, 2, 3, ...} אינסופית.",
        "الفترة هي {(5, 6]} فقط.",
        "الناتج هو {5 - 3 = 2} دائما.",
        "الموعد هو {12/05/2024} صباحا.",
        "عدد السكان {1 000 000} نسمة.",
    ],
)
def test_a_formula_or_number_inside_a_line_keeps_its_own_order(line):
    assert read(pdf([line])) == [said(line)]


@pytest.mark.parametrize(
    "line", ["בקטע {[−1, 1]} (אחרת אין מובן לטענה שהיא", "בקטע {[0, 1]} (אחרת אין מובן לטענה שהיא"]
)
def test_a_bracket_that_closes_on_the_next_line_leaves_the_interval_before_it_alone(line):
    lines = [line, "חסומה שם). למשל הפונקציה רציפה."]
    assert read(pdf(lines)) == ["\n".join(map(said, lines))]


@pytest.mark.parametrize("inside", ["5 - 3 = 2", "8 / 4"])
def test_a_formula_keeps_its_order_when_the_first_text_does_not_hold_it(inside):
    document = pdfium.PdfDocument(pdf([f"ידוע לכולם כי {{{inside}}} תמיד."]))
    reading = right_to_left.in_reading_order(document[0].get_textpage(), "")
    assert reading is not None
    assert reading.text == f"ידוע לכולם כי {inside} תמיד."


@pytest.mark.parametrize("joined", ["1939\u05be1945", "88\u05be133\u05be05"])
def test_numbers_joined_by_a_hebrew_hyphen_never_change_places(joined):
    told = f"המלחמה {joined} באירופה"
    turned = "\u05be".join(reversed(joined.split("\u05be")))
    assert right_to_left.changes_a_formula(told, f"המלחמה {turned} באירופה")
    assert not right_to_left.changes_a_formula(told, f"באירופה המלחמה {joined}")


def test_a_gap_before_a_comma_is_not_a_space():
    word = [("א", 534, 700, 12), ("ב", 528, 700, 12), (",", 518, 700, 12)]
    data = drawn([*word, *glyphs(HEBREW[0], 670)])
    assert read(data)[0].split("\n")[0] == "אב,"


def cell(text: str, x: float, width: float = 6) -> right_to_left._Cell:
    step = width / len(text)
    pieces = [
        (each, 0, x + width - step * (at + 1), x + width - step * at)
        for at, each in enumerate(text)
    ]
    return right_to_left._Cell(x, 700, x, x + width, SIZE, 0, 0, pieces)


def spoken(*cells: right_to_left._Cell) -> str:
    tokens, _ = right_to_left._visual(cells)
    return "".join(token.text for token in reversed(tokens))


def test_a_digit_next_to_the_number_of_a_fraction_stays_apart():
    assert spoken(cell("ב", 540), cell("n", 520), replace(cell("1", 527), word=1)) == "ב 1 n"


def test_letters_almost_on_one_spot_keep_the_order_they_are_drawn_in():
    assert spoken(cell("ש", 528), cell("ו", 522), cell("ל", 522.5), cell("ם", 516)) == "שולם"


def test_a_fraction_inside_a_line_never_makes_another_number():
    line = [*glyphs("החלק של המים הוא"), *((c, 380 + 6 * at, 706, 9) for at, c in enumerate("12"))]
    line += [(c, 377 + 6 * at, 694, 9) for at, c in enumerate("345")]
    data = drawn(line)
    assert read(data) == [first_text(data)]


def test_a_hyphen_at_the_end_of_a_line_reads_as_a_hyphen():
    placed = [*glyphs(HEBREW[0]), *glyphs("{well-}", 600), *glyphs("{known fact}", 588)]
    assert read(drawn(placed)) == [f"{said(HEBREW[0])}\nwell-\nknown fact"]


@pytest.mark.parametrize("ends", ["(א)", "(3)", "94 (2010)"])
def test_brackets_a_file_stores_as_written_read_the_right_way_round(ends):
    line = f"התא {re.sub(r'(\d+)', r'{\1}', ends)} הוא חלק (קטן) מרקמה."
    stored = MIRRORED
    data = drawn([(letter.translate(stored), *place) for letter, *place in glyphs(line)])
    assert read(data) == [said(line)]


def test_a_note_number_stored_as_written_reads_right_beside_words_stored_as_drawn():
    line = "התא (קטן מאוד) הוא חלק {3} מרקמה."
    placed = glyphs(line)
    three = next(at for at, (letter, *_) in enumerate(placed) if letter == "3")
    left, right = placed[three][1] - 6, placed[three][1] + 6
    noted = [each for each in placed if not left - 4 <= each[1] <= right + 4 or each[0] == "3"]
    noted += [(")", left, *placed[three][2:]), ("(", right, *placed[three][2:])]
    assert "(3)" in read(drawn(noted, glyphs(HEBREW[0])))[0]


def test_brackets_stored_as_written_around_an_english_line_open_and_close():
    assert read(pdf([*HEBREW, "{]2[ )The wall( is thin.}"]))[0].endswith("[2] (The wall) is thin.")


def test_an_english_line_on_a_page_from_the_right_keeps_its_order():
    lines = [*HEBREW, "{The wall (3) is thin.}"]
    assert read(pdf(lines))[0].split("\n")[-1] == "The wall (3) is thin."
    stop, *rest = glyphs("{.The wall is thin}", 400)
    data = drawn([*glyphs(HEBREW[0]), stop, *rest])
    assert read(data)[0].split("\n")[-1] == "The wall is thin."


def test_raised_and_lowered_numbers_read_as_such():
    placed = [*glyphs("השטח בחדר {20 m } לפחות"), *glyphs("ובו {CO } מועט", 600)]
    for letter, y in (("m", 705), ("O", 598)):
        at, x = next((at, each[1]) for at, each in enumerate(placed) if each[0] == letter)
        placed.insert(at + 1, ("2", x + 6, y, 7))
    [text] = read(drawn(placed))
    assert text.split("\n") == ["השטח בחדר 20 m² לפחות", "ובו CO₂ מועט"]


def test_a_line_drawn_in_two_goes_reads_as_one():
    first, second = glyphs(HEBREW[0]), glyphs(said(HEBREW[3]).replace("∪", "ו"), 670)
    half = len(first) // 2
    data = drawn([*first[half:], *second, *first[:half]])
    assert read(data)[0].split("\n")[0] == said(HEBREW[0])


def test_a_letter_stored_as_a_mark_reads_as_the_letter():
    word = [("ف", 526, 700, 12), ("\u064b", 524.5, 700, 12)]
    data = drawn([*word, *glyphs("تنمو الخلية هنا", 670)])
    assert read(data)[0].split("\n")[0] == "في"


@pytest.mark.parametrize("stored", ["لا", "ال"])
def test_two_letters_drawn_as_one_read_in_order(stored):
    data = drawn([("خ", 520, 700, 12), (stored, 526, 700, 12), *glyphs("تنمو الخلية هنا", 670)])
    assert read(data)[0].split("\n")[0] == "لاخ"


def test_marks_on_a_letter_read_in_one_order():
    data = drawn(
        [
            ("ب", 520, 700, 12),
            ("ر", 526, 700, 12),
            ("\u0651", 529, 700, 12),
            ("\u064e", 529, 700, 12),
            *glyphs("تنمو الخلية هنا", 670),
        ]
    )
    assert read(data)[0].split("\n")[0] == "ر\u064e\u0651ب"


def test_a_page_drawn_on_its_side_reads_as_it_was_written():
    placed = [glyph for at, line in enumerate(HEBREW) for glyph in glyphs(line, 560 - 30 * at)]
    data = drawn(placed, turn="0 1 -1 0 600 0 cm")
    assert read(data)[0].split("\n") == [said(line) for line in HEBREW]


def test_boxes_side_by_side_follow_the_line_from_the_right():
    line = [*glyphs("الاسم:"), *((letter, x - 220, *at) for letter, x, *at in glyphs("الصف:"))]
    rest = [glyph for at, line in enumerate(ARABIC) for glyph in glyphs(line, 600 - 30 * at)]
    data = drawn([*line, *rest], typed={130: "الثالث", 350: "سارة"})
    first = [line.strip() for line in read(data)[0].split("\n")[:4]]
    assert first == ["الاسم:", "سارة", "الصف:", "الثالث"]


def test_a_box_on_a_page_on_its_side_comes_after_the_text():
    placed = [glyph for at, line in enumerate(ARABIC) for glyph in glyphs(line, 700 - 30 * at)]
    data = drawn(placed, typed={60: "سارة"}, rotate=90)
    assert read(data)[0].split("\n") == [*(said(line) for line in ARABIC), "سارة"]


def test_a_page_whose_words_were_already_right_keeps_its_text(monkeypatch):
    data = pdf(HEBREW)
    text = "התא מורכב מקרום ומגרעין גדול (5)"
    again = right_to_left.Reading([(letter, 0) for letter in text.replace("(5)", ")5(")], [])
    monkeypatch.setattr(parse, "in_reading_order", lambda *_: again)
    unit = ParsedUnit(text, "page.pdf", 1)
    assert list(with_right_to_left(FileSnapshot("page.pdf", data), [unit])) == [unit]


@pytest.mark.parametrize(
    "mine, other",
    [
        ("تتكون الخلية من غشاء ونواة", "تنمو البكتريا عند درجة الحرارة"),
        ("התא מורכב מקרום ומגרעין", "הפונקציה רציפה בקטע הסגור"),
    ],
    ids=["Arabic", "Hebrew"],
)
def test_a_page_never_gets_the_words_of_another_page(mine, other):
    [unit] = parse_file(FileSnapshot("page.pdf", pdf([mine])))
    snapshot = FileSnapshot("page.pdf", pdf([other]))
    assert list(with_right_to_left(snapshot, [unit])) == [unit]


def test_a_file_with_an_unread_page_keeps_its_first_text():
    writer = PdfWriter(clone_from=BytesIO(pdf(HEBREW, HEBREW, HEBREW)))
    broken = StreamObject()
    broken.set_data(b"no such packing")
    broken[NameObject("/Filter")] = NameObject("/FlateDecode")
    writer.pages[1][NameObject("/Contents")] = writer._add_object(broken)
    writer.write(damaged := BytesIO())
    snapshot = FileSnapshot("page.pdf", damaged.getvalue())
    first = parse_file(snapshot)
    assert any(unit.unreadable for unit in first)
    reading = Reader()
    try:
        assert reading.read(snapshot, lambda *_: None) == first
    finally:
        reading.stop()


def test_strokes_that_stretch_a_line_are_not_letters_that_get_lost(monkeypatch):
    words = said(ARABIC[0]).split()
    stretched = ParsedUnit(" ".join(f"{word[:1]}{'ـ' * 9}{word[1:]}" for word in words), "", 1)
    again = right_to_left.Reading([(c, 0) for c in " ".join(reversed(words))], [])
    monkeypatch.setattr(parse, "in_reading_order", lambda *_: again)
    [found] = with_right_to_left(FileSnapshot("page.pdf", pdf(ARABIC)), [stretched])
    assert found.text == again.text


def test_a_page_keeps_its_text_when_letters_would_be_lost(monkeypatch):
    words = said(HEBREW[0]).split()
    snapshot = FileSnapshot("page.pdf", pdf(HEBREW))
    unit = ParsedUnit(" ".join(words), "page.pdf", 1)
    for kept, changes in ((5, False), (7, True)):
        again = right_to_left.Reading([(c, 0) for c in " ".join(words[:kept][::-1])], [])
        monkeypatch.setattr(parse, "in_reading_order", lambda *_, again=again: again)
        [found] = with_right_to_left(snapshot, [unit])
        assert (found != unit) == changes


@pytest.mark.parametrize(
    "first, again, is_kept",
    [
        ("הסכום ידוע 1 + 2 = 3 תמיד", "הסכום תמיד 3 = 2 + 1 ידוע", True),
        ("הסכום ידוע 1 + 2 = 3 תמיד", "הסכום תמיד 1+2=3 ידוע", False),
        (
            "כתובת www.a.il/x=1 של אתר האוניברסיטה העברית בירושלים כאן",
            "כאן בירושלים העברית כתובת אתר של האוניברסיטה",
            False,
        ),
        ("החלק 12 345 מהכל", "מהכל החלק 31425", True),
        ("בשנת 9102 למדנו", "למדנו בשנת 2019", False),
    ],
)
def test_a_page_that_would_change_a_formula_keeps_its_text(monkeypatch, first, again, is_kept):
    reading = right_to_left.Reading([(letter, 0) for letter in again], [])
    monkeypatch.setattr(parse, "in_reading_order", lambda *_: reading)
    snapshot = FileSnapshot("page.pdf", pdf(HEBREW))
    [unit] = with_right_to_left(snapshot, [ParsedUnit(first, "page.pdf", 1)])
    assert unit.text == (first if is_kept else again)


def test_a_page_with_a_very_long_line_is_left_alone(monkeypatch):
    monkeypatch.setattr(right_to_left, "MOST_ON_A_LINE", 20)
    data = pdf(HEBREW)
    assert read(data) == [first_text(data)]


@pytest.mark.parametrize("lines", [ARABIC, HEBREW], ids=["Arabic", "Hebrew"])
def test_a_passage_stored_as_it_is_drawn_is_still_marked(lines):
    text = "\n".join(said(line)[::-1] for line in lines)
    [boxes] = draw_pages(pdf(lines), ".pdf", [1], [WantedPassage(7, 1, 0, text)]).marks.values()
    assert len(boxes) == len(lines)


def test_a_passage_whose_formulas_were_stored_another_way_is_still_marked():
    data = pdf(HEBREW)
    text = said(HEBREW[1]).replace("[0, 1]", "]1 ,0[")
    [box] = draw_pages(data, ".pdf", [1], [WantedPassage(7, 1, 0, text)]).marks[7]
    middle = 1 - (HEIGHT - 130 + SIZE / 3) / HEIGHT
    assert box.y0 < middle < box.y1
    assert box.x1 * WIDTH == pytest.approx(RIGHT_EDGE, abs=3)


@pytest.mark.parametrize("ordinal, line", [(0, 0), (9, 5)])
def test_words_that_stand_twice_are_marked_at_the_nearest_place(ordinal, line):
    header = "אוניברסיטה המחלקה למתמטיקה"
    data = pdf([header, *HEBREW, header])
    wanted = WantedPassage(7, 1, ordinal, "למתמטיקה המחלקה אוניברסיטה")
    others = [WantedPassage(20 + at, 1, at, "x") for at in range(10)]
    [box] = draw_pages(data, ".pdf", [1], [wanted, *others]).marks[7]
    middle = 1 - (HEIGHT - 100 - 30 * line + SIZE / 3) / HEIGHT
    assert box.y0 < middle < box.y1


def test_a_word_stored_with_another_form_of_its_letters_is_marked():
    data = pdf(["في مبنى كبير هنا"])
    text = "مبنی فی کبیر"
    assert draw_pages(data, ".pdf", [1], [WantedPassage(7, 1, 0, text)]).marks[7]


def test_words_that_are_not_on_the_page_are_not_marked():
    text = "המים זורמים בנהר הגדול אל הים מורכב מקרום"
    assert not draw_pages(pdf(HEBREW), ".pdf", [1], [WantedPassage(7, 1, 0, text)]).marks


def reader(how: str, *, budget: float = 60, limit: float = 0.5) -> Reader:
    """The real reading process, in which reading page 2 again goes wrong."""
    return Reader(
        [
            sys.executable,
            "-I",
            "-c",
            f"""
import os, time
from gct.ingest import apart, parse
real, calls = parse.in_reading_order, []
def in_reading_order(page, told):
    if "7" in told:
        {how}
    return real(page, told)
parse.in_reading_order = in_reading_order
apart.TURN_PAGE_SECONDS = {limit}
apart.MOST_MARK_MEMORY = 200_000_000
apart.MARK_STUCK_TIMES = {2 if budget == 60 else 200}
apart.main()
""",
        ]
    )


PAGES = [HEBREW, ["הפרק הוא {7} בספר שלנו.", *HEBREW], HEBREW]


@pytest.mark.parametrize("how", ["os.abort()", "while True: pass", "time.sleep(60)"])
def test_a_page_that_ends_the_second_reading_keeps_its_first_text(how):
    data = pdf(*PAGES)
    read = reader(how)
    try:
        units = read.read(FileSnapshot("page.pdf", data), lambda *_: None)
    finally:
        read.stop()
    whole = "\n".join(map(said, HEBREW))
    assert [unit.page_or_slide for unit in units] == [1, 2, 3]
    assert [unit.text for unit in units] == [whole, first_text(data, 1), whole]


def test_after_three_pages_that_end_it_the_second_reading_stops():
    bad = [f"הפרק הוא {{7{at}}} בספר שלנו." for at in range(4)]
    data = pdf(*([line, *HEBREW] for line in bad[:3]), HEBREW)
    read = reader("os.abort()")
    try:
        units = read.read(FileSnapshot("page.pdf", data), lambda *_: None)
    finally:
        read.stop()
    assert [unit.text for unit in units] == [first_text(data, at) for at in range(4)]


def test_a_page_that_takes_much_memory_keeps_its_first_text():
    data = pdf(*PAGES)
    read = reader(
        "kept = [bytearray(b'.') * 20_000_000 for _ in range(30)]; time.sleep(60)", limit=5
    )
    started = time.monotonic()
    try:
        units = read.read(FileSnapshot("page.pdf", data), lambda *_: None)
    finally:
        read.stop()
    assert units[1].text == first_text(data, 1)
    assert units[2].text.split("\n") == [said(line) for line in HEBREW]
    assert time.monotonic() - started < 8


def test_a_longer_file_has_longer_up_to_a_limit():
    few, many = apart.seconds_to_turn(10), apart.seconds_to_turn(1000)
    assert few < many < apart.seconds_to_turn(100_000) == apart.MOST_TURN_SECONDS


def test_a_file_is_read_again_only_for_so_long(monkeypatch):
    monkeypatch.setattr(apart, "MOST_TURN_SECONDS", 0.0)
    data = pdf(*PAGES)
    read = reader("pass")
    try:
        units = read.read(FileSnapshot("page.pdf", data), lambda *_: None)
    finally:
        read.stop()
    assert [unit.text for unit in units] == [first_text(data, at) for at in range(3)]


def test_stop_ends_the_second_reading_at_once():
    class Stopped(Exception):
        pass

    stops_at = time.monotonic() + 2

    def stop() -> None:
        if time.monotonic() > stops_at:
            raise Stopped

    read = reader("time.sleep(60)", budget=0, limit=30)
    with pytest.raises(Stopped):
        read.read(FileSnapshot("page.pdf", pdf(*PAGES)), lambda *_: None, stop)
    assert time.monotonic() - stops_at < 2
