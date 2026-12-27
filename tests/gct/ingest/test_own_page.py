"""The picture of a page shows the page its words came from, also when the list of pages is damaged.

pypdf reads the words and PDFium draws the pictures. In a damaged file they can put the pages in
another order. A file that is only read a little differently by the two keeps every picture.
"""

from __future__ import annotations

import io
from collections.abc import Callable

import pytest
from pypdf import PdfReader, PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject
from reportlab.pdfgen import canvas

from gct.ingest.drawn import Drawn, WantedPassage
from gct.ingest.parse import FileSnapshot, parse_file
from gct.ingest.pictures import draw_pages


def _lines(name: str) -> list[str]:
    return [f"river{name}bed", f"Notes: lake{name}side, hill{name}top and moor{name}land"]


def _object(number: int, content: str) -> bytes:
    return f"{number} 0 obj\n{content}\nendobj\n".encode()


def _stream(name: str) -> str:
    first, second = _lines(name)
    words = f"BT /F1 6 Tf 20 100 Td ({first}) Tj 0 -20 Td ({second}) Tj ET"
    return f"<</Length {len(words)}>>stream\n{words}\nendstream"


def _list(pages: str, count: int, more: str = "/Parent 3 0 R") -> str:
    kids = " ".join(f"{page} 0 R" for page in pages.split())
    return f"<</Type/Pages/Kids[{kids}]/Count {count}{more}>>"


def _saved(*versions: dict[int, str]) -> bytes:
    """A PDF saved once for each version, each save adding its own objects at the end."""
    out = bytearray(b"%PDF-1.4\n")
    before = ""
    for objects in versions:
        rows = []
        for number, content in objects.items():
            rows.append(f"{number} 1\n{len(out):010} 00000 n \n")
            out += _object(number, content)
        start = len(out)
        out += f"xref\n0 1\n0000000000 65535 f \n{''.join(rows)}".encode()
        out += f"trailer\n<</Size 60/Root 1 0 R{before}>>\n".encode()
        out += f"startxref\n{start}\n%%EOF\n".encode()
        before = f"/Prev {start}"
    return bytes(out)


def _first_version() -> dict[int, str]:
    objects = {
        1: "<</Type/Catalog/Pages 3 0 R>>",
        2: "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
        3: _list("4 5", 6, "/Resources<</Font<</F1 2 0 R>>>>"),
        4: _list("11 12 13", 3),
        5: _list("14 15 16", 3),
    }
    for page in range(1, 7):
        objects[10 + page] = (
            f"<</Type/Page/MediaBox[0 0 200 200]/Contents {20 + page} 0 R"
            f"/Parent {4 if page < 4 else 5} 0 R>>"
        )
        objects[20 + page] = _stream(str(page))
    return objects


def _with_the_end_cut_after_three_saves() -> bytes:
    whole = _saved(
        _first_version(), {4: _list("13 11 12", 3)}, {5: _list("16 14 15", 3), 26: _stream("new")}
    )
    return whole[:-5]


def _with_a_page_listed_as_a_list() -> bytes:
    objects = _first_version()
    objects[12] = objects[12].replace("/Type/Page", "/Type/Page/Kids[]")
    return _saved(objects)


def _with_a_list_that_says_it_is_a_page() -> bytes:
    objects = _first_version()
    objects[4] = objects[4].replace("/Type/Pages", "/Type/Page")
    return _saved(objects)


DAMAGED = [
    (_with_the_end_cut_after_three_saves, {4}),
    (_with_a_page_listed_as_a_list, {2}),
    (_with_a_list_that_says_it_is_a_page, set()),
]


def _read(original: bytes) -> dict[int, str]:
    units = parse_file(FileSnapshot("notes.pdf", original))
    return {unit.page_or_slide: unit.text for unit in units}


def _draw(original: bytes, words: dict[int, str], *, compare: bool = True) -> Drawn:
    wanted = [WantedPassage(page, page, 0, text) for page, text in words.items() if text]
    return draw_pages(original, ".pdf", list(words), wanted, (lambda: words) if compare else None)


def _pictures(drawn: Drawn) -> dict[int, bytes]:
    return {each.page_or_slide: each.image for each in drawn.pictures}


def _alone(text: str) -> bytes:
    """The picture of a page with these words, from a file with nothing wrong."""
    objects = _first_version()
    objects[21] = _stream(text.split("bed")[0].removeprefix("river"))
    return _pictures(_draw(_saved(objects), {1: ""}))[1]


@pytest.mark.parametrize(("damaged", "nowhere"), DAMAGED, ids=["cut", "a page", "a list"])
def test_every_page_of_a_damaged_file_is_drawn_and_marked_as_the_page_that_was_read(
    damaged: Callable[[], bytes], nowhere: set[int]
):
    """PDFium finds the words of the pages in ``nowhere`` on no page, so they have no picture."""
    original = damaged()
    words = _read(original)
    pictures = {page: _alone(text) for page, text in words.items() if page not in nowhere}
    before = _pictures(_draw(original, words, compare=False))

    drawn = _draw(original, words)

    assert any(before.get(page) != picture for page, picture in pictures.items()), (
        "nothing is wrong in this file"
    )
    assert _pictures(drawn) == pictures
    assert set(drawn.marks) == set(pictures)


def test_a_page_without_words_has_no_picture_once_the_pages_are_known_to_be_out_of_order():
    original = _with_a_page_listed_as_a_list()
    words = {**_read(original), 4: ""}

    assert set(_pictures(_draw(original, words))) == {1, 3, 5, 6}


def _pdf(*pages: list[str]) -> bytes:
    out = io.BytesIO()
    pdf = canvas.Canvas(out, pagesize=(300, 300), invariant=True)
    for lines in pages:
        for at, line in enumerate(lines):
            pdf.drawString(20, 270 - 20 * at, line)
        pdf.rect(20, 20, 10 + len(pages), 20)
        pdf.showPage()
    pdf.save()
    return out.getvalue()


SLIDES = _lines("1") + _lines("2") + _lines("3")
ORDINARY = {
    "slides that build up": [SLIDES[: at + 1] for at in range(len(SLIDES))],
    "the same heading again and again": [["Figures"], ["Figures"], ["Figures", "Rivers"], []],
    "blank pages between": [_lines("1"), [], _lines("2"), [], ["7"], _lines("3")],
    "the same page twice": [_lines("1"), _lines("2"), _lines("1"), _lines("2")],
}
READ_AS: dict[str, Callable[[int, str], str]] = {
    "the same": lambda page, text: text,
    "without spaces": lambda page, text: text.replace(" ", ""),
    "in the other direction": lambda page, text: text[::-1],
    "with other letters": lambda page, text: text.translate({at: at + 1 for at in range(48, 122)}),
    "only on every second page": lambda page, text: text if page % 2 else "",
    "in part": lambda page, text: text[: len(text) // 2],
    "as the page before, in one place": lambda page, text: _lines("1")[1] if page == 2 else text,
}


@pytest.mark.parametrize("read_as", READ_AS.values(), ids=READ_AS.keys())
@pytest.mark.parametrize("pages", ORDINARY.values(), ids=ORDINARY.keys())
def test_an_ordinary_file_keeps_every_picture_and_mark_however_its_words_were_read(
    pages: list[list[str]], read_as: Callable[[int, str], str]
):
    original = _pdf(*pages)
    words = {page: read_as(page, text) for page, text in _read(original).items()}
    words = {page: words.get(page, "") for page in range(1, len(pages) + 1)}

    assert _draw(original, words) == _draw(original, words, compare=False)


def test_a_font_that_only_one_of_the_two_reads_right_changes_no_picture():
    writer = PdfWriter(
        clone_from=PdfReader(io.BytesIO(_pdf(*[_lines(str(at)) for at in range(5)])))
    )
    table = DecodedStreamObject()
    pairs = " ".join(f"<{at:02X}> <{at + 1:04X}>" for at in range(48, 122))
    table.set_data(
        "1 begincodespacerange <00> <FF> endcodespacerange "
        f"74 beginbfchar {pairs} endbfchar".encode()
    )
    [font] = writer.pages[0]["/Resources"]["/Font"].values()
    font.get_object()[NameObject("/ToUnicode")] = writer._add_object(table)
    out = io.BytesIO()
    writer.write(out)
    words = {page: "\n".join(_lines(str(page - 1))) for page in range(1, 6)}

    assert _draw(out.getvalue(), words) == _draw(out.getvalue(), words, compare=False)


def test_the_words_of_the_whole_file_are_not_asked_for_when_each_page_shows_its_own():
    original = _pdf(*[_lines(str(at)) for at in range(5)], [])
    words = _read(original)
    wanted = [WantedPassage(page, page, 0, text) for page, text in words.items() if text]

    def never() -> dict[int, str]:
        raise AssertionError("the words of the file were asked for")

    drawn = draw_pages(original, ".pdf", range(1, 7), wanted, never)

    assert len(drawn.pictures) == 6
