"""The picture of a page shows the page its words came from, also when the list of pages is damaged.

pypdf reads the words and PDFium draws the pictures. In a damaged file they can count the pages
differently, so each page here carries a word of its own.
"""

from __future__ import annotations

import io
import random
import re
from collections.abc import Callable
from contextlib import suppress
from pathlib import Path

import pypdfium2 as pdfium
import pytest
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, NameObject, NumberObject
from reportlab.pdfgen import canvas

from gct.ingest.drawn import WantedPassage
from gct.ingest.page_order import in_page_order
from gct.ingest.parse import FileSnapshot, ParseError, parse_file
from gct.ingest.pdf_text import with_raised_numbers
from gct.ingest.pictures import count_with_pictures, draw_pages

PAGES = 7
LISTS = {"first": (1, 2, 3), "second": (4, 5), "third": (6, 7)}
WORD = re.compile(r"river(\d+)bed")


class _File:
    """A PDF as numbered objects, so that a test can damage any of them before it is written."""

    def __init__(self) -> None:
        self.objects: dict[int, str] = {2: "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"}
        self.lists = {"all": 3, "first": 4, "second": 5, "third": 6}
        for name, pages in LISTS.items():
            for page in pages:
                words = f"BT /F1 12 Tf 20 100 Td (river{page}bed) Tj ET"
                self.objects[20 + page] = f"<</Length {len(words)}>>stream\n{words}\nendstream"
                self.objects[10 + page] = (
                    f"<</Type/Page/MediaBox[0 0 200 200]/Contents {20 + page} 0 R"
                    f"/Parent {self.lists[name]} 0 R>>"
                )
            self.list_pages(name, [f"{10 + page} 0 R" for page in pages], len(pages))
        self.list_pages("all", ["4 0 R", "5 0 R", "6 0 R"], PAGES)
        self.objects[1] = "<</Type/Catalog/Pages 3 0 R>>"

    def list_pages(self, name: str, kids: list[str], count: object) -> None:
        parent = "/Resources<</Font<</F1 2 0 R>>>>" if name == "all" else "/Parent 3 0 R"
        self.objects[self.lists[name]] = (
            f"<</Type/Pages/Kids[{' '.join(kids)}]/Count {count}{parent}>>"
        )

    def change(self, number: int, old: str, new: str) -> None:
        assert old in self.objects[number]
        self.objects[number] = self.objects[number].replace(old, new)

    def written(self) -> bytes:
        out = bytearray(b"%PDF-1.4\n")
        table = ["0000000000 65535 f \n"]
        for number in range(1, max(self.objects) + 1):
            if number in self.objects:
                table.append(f"{len(out):010} 00000 n \n")
                out += f"{number} 0 obj\n{self.objects[number]}\nendobj\n".encode()
            else:
                table.append("0000000000 65535 f \n")
        start, size = len(out), len(table)
        out += f"xref\n0 {size}\n{''.join(table)}trailer\n<</Size {size}/Root 1 0 R>>\n".encode()
        return bytes(out + f"startxref\n{start}\n%%EOF\n".encode())


def _pages_drawn(original: bytes) -> dict[int, int | None]:
    """For each numbered page, the page whose word stands on its picture."""
    shown: dict[int, int | None] = {}
    with pdfium.PdfDocument(in_page_order(original)) as document:
        for at in range(len(document)):
            shown[at + 1] = None
            with suppress(pdfium.PdfiumError):
                found = WORD.search(document[at].get_textpage().get_text_range())
                shown[at + 1] = int(found[1]) if found else None
    return shown


def _pages_read(original: bytes) -> dict[int, int]:
    return {
        unit.page_or_slide: int(found[1])
        for unit in parse_file(FileSnapshot("damaged.pdf", original))
        if (found := WORD.search(unit.text))
    }


DAMAGE: dict[str, Callable[[_File], None]] = {
    "a page is gone": lambda file: file.objects.__delitem__(12),
    "a page is a number": lambda file: file.objects.update({12: "7"}),
    "a page has no fields": lambda file: file.objects.update({12: "<<>>"}),
    "a page has a list of pages": lambda file: file.change(12, "/Type/Page", "/Type/Page/Kids[]"),
    "a page says it is a font": lambda file: file.change(12, "/Type/Page", "/Type/Font"),
    "a page says it is a list": lambda file: file.change(12, "/Type/Page", "/Type/Pages"),
    "a page does not say what it is": lambda file: file.change(12, "/Type/Page", ""),
    "a list says it is a page": lambda file: file.change(4, "/Type/Pages", "/Type/Page"),
    "a list is gone": lambda file: file.objects.__delitem__(4),
    "a list is empty": lambda file: file.list_pages("first", [], 3),
    "a list counts too few": lambda file: file.change(4, "/Count 3", "/Count 1"),
    "a list counts too many": lambda file: file.change(4, "/Count 3", "/Count 5"),
    "a list counts none": lambda file: file.change(4, "/Count 3", ""),
    "the whole list counts too few": lambda file: file.change(3, "/Count 7", "/Count 5"),
    "the whole list counts too many": lambda file: file.change(3, "/Count 7", "/Count 9"),
    "a list names nothing": lambda file: file.change(4, "12 0 R", "null 12 0 R"),
    "a list names a lost page": lambda file: file.change(4, "12 0 R", "99 0 R 12 0 R"),
    "a list names a page twice": lambda file: file.change(4, "12 0 R", "12 0 R 12 0 R"),
    "a list names a list twice": lambda file: file.change(3, "4 0 R", "4 0 R 4 0 R"),
    "a list has lost its end": lambda file: file.change(4, "/Parent 3 0 R>>", "/Parent 3 0 R"),
}


@pytest.mark.parametrize("damage", DAMAGE.values(), ids=DAMAGE.keys())
def test_every_page_read_is_drawn_as_itself(damage: Callable[[_File], None]) -> None:
    file = _File()
    damage(file)
    original = file.written()

    read = _pages_read(original)

    drawn = _pages_drawn(original)
    assert read
    assert {number: drawn[number] for number in read} == read


def test_no_page_is_drawn_as_another_whatever_part_of_the_file_is_lost() -> None:
    whole = _File().written()
    chance = random.Random(8)
    pages = blank = 0
    for _ in range(200):
        start, size = chance.randrange(9, len(whole)), chance.choice([6, 30, 80, 200])
        original = whole[:start] + bytes(len(whole[start : start + size])) + whole[start + size :]
        try:
            read = _pages_read(original)
        except ParseError:
            continue
        drawn = _pages_drawn(original)
        for number, page in read.items():
            assert drawn[number] in (page, None), (start, size)
            pages += 1
            blank += drawn[number] is None
    assert pages > 800
    assert blank < 10


def test_a_list_that_only_one_of_the_two_readers_finds_does_not_move_the_pages_after_it() -> None:
    whole = _File().written()
    row = b"%010d 00000 n" % whole.index(b"4 0 obj")
    original = whole.replace(row, row[:10] + bytes(len(row) - 10))

    read = _pages_read(original)

    assert read == {number: number for number in range(1, PAGES + 1)}
    assert _pages_drawn(original) == read


def test_a_page_that_is_gone_has_no_picture_and_the_others_keep_their_words_marked() -> None:
    file = _File()
    file.objects[12] = "7"
    file.change(14, "/Type/Page", "/Type/Page/Kids[]")
    words = {number: f"river{page}bed" for number, page in _pages_read(file.written()).items()}
    wanted = [WantedPassage(number, number, 0, text) for number, text in words.items()]

    drawn = draw_pages(file.written(), ".pdf", range(1, PAGES + 1), wanted)

    assert [picture.page_or_slide for picture in drawn.pictures] == [1, 3, 4, 5, 6, 7]
    assert set(drawn.marks) == {1, 3, 4, 5, 6, 7}


def test_a_file_whose_pages_are_in_order_is_drawn_from_the_very_bytes_it_holds() -> None:
    original = _File().written()

    assert in_page_order(original) is original


def _with_the_second_page_listed_as_a_list(path: Path, password: str | None = None) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(path))
    writer.pages[1][NameObject("/Kids")] = ArrayObject()
    writer.root_object["/Pages"][NameObject("/Count")] = NumberObject(len(writer.pages) + 1)
    if password is not None:
        writer.encrypt(password, algorithm="AES-256")
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


@pytest.mark.parametrize("password", [None, ""])
def test_what_was_typed_into_a_damaged_form_is_still_drawn(
    tmp_path: Path, password: str | None
) -> None:
    pdf = canvas.Canvas(str(tmp_path / "form.pdf"), pagesize=(300, 300))
    for page in range(1, 4):
        pdf.drawString(20, 200, f"river{page}bed")
        pdf.acroForm.textfield(
            name=f"f{page}", x=20, y=100, width=200, height=20, value=f"typed{page}"
        )
        pdf.showPage()
    pdf.save()
    original = _with_the_second_page_listed_as_a_list(tmp_path / "form.pdf", password)
    wanted = [WantedPassage(page, page, 0, f"typed{page}") for page in range(1, 4)]

    drawn = draw_pages(original, ".pdf", [1, 2, 3], wanted)

    assert [len(drawn.marks[page]) for page in range(1, 4)] == [1, 1, 1]


def test_pages_that_hold_only_a_picture_are_counted_by_their_own_number() -> None:
    file = _File()
    file.change(12, "/Type/Page", "/Type/Page/Kids[]")
    image = "q 100 0 0 100 0 0 cm BI /W 1 /H 1 /CS /G /BPC 8 ID x EI Q"
    file.objects[25] = f"<</Length {len(image)}>>stream\n{image}\nendstream"

    counted = [count_with_pictures(file.written(), ".pdf", [page]) for page in range(1, PAGES + 1)]

    assert counted == [0, 0, 0, 0, 1, 0, 0]


def test_a_raised_number_is_looked_for_on_the_page_its_words_came_from() -> None:
    file = _File()
    file.change(12, "/Type/Page", "/Type/Page/Kids[]")
    words = "BT /F1 12 Tf 20 100 Td (about 10) Tj /F1 8 Tf 45.4 5 Td (23) Tj ET"
    file.objects[25] = f"<</Length {len(words)}>>stream\n{words}\nendstream"

    assert dict(with_raised_numbers(file.written(), {5: "about 1023"})) == {5: "about 10²³"}
