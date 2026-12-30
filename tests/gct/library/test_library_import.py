"""Importing a PDF or PowerPoint file into a class (#229).

Every file here is generated in the test. A refusal must leave the library exactly as it was, so
each refusal test starts from a library that already holds one document and checks it again after.
"""

from __future__ import annotations

import dataclasses
import errno
import io
import os
import sqlite3
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import pypdfium2 as pdfium
import pytest
from lxml import etree
from PIL import Image
from pptx import Presentation
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pypdf import PdfReader, PdfWriter, apply_configuration
from pypdf.generic import DecodedStreamObject, NameObject, NullObject, NumberObject
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

import gct.ingest.parse as parse
from gct.ingest import apart
from gct.ingest.apart import ReadingStoppedError
from gct.ingest.parse import ParsedUnit
from gct.ingest.pictures import count_with_pictures
from gct.library import Imported, Library, RefusalReason, Refused, import_file, importer, pictures
from gct.library.importer import MAX_FILE_BYTES, MAX_PDF_PAGES, MAX_SLIDES
from gct.library.store import LibraryUnavailableError
from gct.search import keyword

OLE_SIGNATURE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"


def write_pdf(path: Path, pages: list[str | None]) -> Path:
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=(612, 792))
    for text in pages:
        if text is not None:
            pdf.drawString(72, 700, text)
        pdf.showPage()
    pdf.save()
    path.write_bytes(buffer.getvalue())
    return path


def write_scanned_pdf(path: Path, page_count: int) -> Path:
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=(612, 792))
    scan = ImageReader(Image.new("RGB", (200, 260), (235, 230, 220)))
    for _ in range(page_count):
        pdf.drawImage(scan, 36, 36, width=540, height=720)
        pdf.showPage()
    pdf.save()
    path.write_bytes(buffer.getvalue())
    return path


SCAN = object()
SCAN_IN_FORMS = object()
LINE = object()
INK = object()
INK_IN_NO_WRAPPER = object()
SCAN_IN_GROUP = object()
LINES_IN_GROUP = object()
EMPTY_TABLE = object()
OBJECT_WITH_NO_PICTURE = object()
PICTURE_WITH_WORDS = object()
PICTURE_FILL = object()
PICTURE_BULLET = object()

_MC_URI = "http://schemas.openxmlformats.org/markup-compatibility/2006"
_P_URI = "http://schemas.openxmlformats.org/presentationml/2006/main"
_A_URI = "http://schemas.openxmlformats.org/drawingml/2006/main"
_R_URI = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def write_part_scanned_pdf(path: Path, pages: list[object]) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    scan = ImageReader(Image.new("RGB", (200, 260), (235, 230, 220)))
    pdf.beginForm("scan")
    pdf.drawImage(scan, 36, 36, width=540, height=720)
    pdf.endForm()
    pdf.beginForm("stamped")
    pdf.line(36, 20, 576, 20)
    pdf.doForm("scan")
    pdf.endForm()
    for page in pages:
        if page is SCAN:
            pdf.drawImage(scan, 36, 36, width=540, height=720)
        elif page is SCAN_IN_FORMS:
            pdf.doForm("stamped")
        elif page is not None:
            pdf.drawString(72, 700, str(page))
        pdf.showPage()
    pdf.save()
    return path


def write_part_picture_pptx(path: Path, slides: list[object]) -> Path:
    deck = Presentation()
    photo = io.BytesIO()
    Image.new("RGB", (200, 150), (90, 120, 60)).save(photo, "PNG")
    for content in slides:
        shapes = deck.slides.add_slide(deck.slide_layouts[6]).shapes
        if content is SCAN:
            shapes.add_picture(photo, 0, 0)
        elif content is LINE:
            shapes.add_connector(MSO_CONNECTOR.STRAIGHT, 0, 0, deck.slide_width, 0)
        elif content is SCAN_IN_GROUP:
            shapes.add_group_shape([shapes.add_picture(photo, 0, 0)])
        elif content is LINES_IN_GROUP:
            across = (MSO_CONNECTOR.STRAIGHT, 0, 0, deck.slide_width, 0)
            shapes.add_group_shape([shapes.add_connector(*across) for _ in range(6)])
        elif content is EMPTY_TABLE:
            shapes.add_table(2, 2, 0, 0, deck.slide_width, deck.slide_height)
        elif content is OBJECT_WITH_NO_PICTURE:
            embedded = shapes.add_ole_object(io.BytesIO(b"x = 1"), "Equation.3", 0, 0)._element
            [picture] = embedded.xpath(".//p:pic")
            picture.getparent().remove(picture)
        elif content is PICTURE_WITH_WORDS:
            shapes.add_picture(photo, 0, 0)
            shapes.add_textbox(0, 0, deck.slide_width, deck.slide_height).text = "Osmosis"
        elif content is PICTURE_FILL or content is PICTURE_BULLET:
            shape = shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, deck.slide_width, deck.slide_height)
            in_fill = (shape._element.spPr, "blipFill")
            in_bullet = (shape.text_frame.paragraphs[0]._p.get_or_add_pPr(), "buBlip")
            holder, tag = in_fill if content is PICTURE_FILL else in_bullet
            _, image = shapes.part.get_or_add_image_part(photo)
            blip = f'<a:blip xmlns:r="{_R_URI}" r:embed="{image}"/>'
            holder.append(etree.fromstring(f'<a:{tag} xmlns:a="{_A_URI}">{blip}</a:{tag}>'))
        elif content is INK:
            wrapper = etree.fromstring(
                f'<mc:AlternateContent xmlns:mc="{_MC_URI}"><mc:Choice Requires="p14">'
                f'<p:contentPart xmlns:p="{_P_URI}"/></mc:Choice><mc:Fallback/>'
                "</mc:AlternateContent>"
            )
            wrapper[1].append(shapes.add_picture(photo, 0, 0)._element)
            shapes._spTree.append(wrapper)
        elif content is INK_IN_NO_WRAPPER:
            shapes._spTree.append(etree.fromstring(f'<p:contentPart xmlns:p="{_P_URI}"/>'))
        elif content is not None:
            shapes.add_textbox(0, 0, deck.slide_width, deck.slide_height).text = str(content)
    deck.save(str(path))
    return path


def write_encrypted_pdf(path: Path) -> Path:
    from pypdf import PdfReader, PdfWriter

    plain = write_pdf(path, ["Exam answers"])
    writer = PdfWriter()
    for page in PdfReader(plain).pages:
        writer.add_page(page)
    writer.encrypt(user_password="secret")
    with open(path, "wb") as out:
        writer.write(out)
    return path


def write_restricted_pdf(path: Path, pages: list[str | None], algorithm: str) -> Path:
    from pypdf import PdfReader, PdfWriter

    writer = PdfWriter(clone_from=PdfReader(write_pdf(path, pages)))
    writer.encrypt(user_password="", owner_password="prof", algorithm=algorithm)
    with open(path, "wb") as out:
        writer.write(out)
    return path


def write_pptx(path: Path, slides: list[str | None], notes: dict[int, str] | None = None) -> Path:
    deck = Presentation()
    for number, text in enumerate(slides, start=1):
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        if text is not None:
            box = slide.shapes.add_textbox(0, 0, deck.slide_width, deck.slide_height)
            box.text_frame.text = text
        if notes and number in notes:
            slide.notes_slide.notes_text_frame.text = notes[number]
    deck.save(str(path))
    return path


def cut_in_half(path: Path) -> Path:
    data = path.read_bytes()
    path.write_bytes(data[: len(data) // 2])
    return path


def search(library: Library, class_id: str, word: str) -> list[str]:
    return [found.chunk_id for found in keyword.search(library, class_id, word)]


@pytest.fixture
def biology(library: Library) -> str:
    return library.create_class("Biology 101").id


@pytest.fixture
def files(tmp_path: Path) -> Path:
    folder = tmp_path / "Downloads"
    folder.mkdir()
    return folder


def test_a_pdf_keeps_its_real_page_numbers_across_blank_pages(
    library, biology, files, raw_connection
):
    path = write_pdf(
        files / "Cells.pdf",
        [None, "Photosynthesis happens in chloroplasts", None, "Mitochondria make ATP", None],
    )

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert not result.already_in_class
    assert result.message == "Added Cells.pdf (5 pages)."
    document = result.document
    assert (document.filename, document.page_count) == ("Cells.pdf", 5)
    assert library.list_documents(biology) == [document]
    pages = library.document_pages(biology, document.id)
    assert [page.page_or_slide for page in pages] == [1, 2, 3, 4, 5]
    assert [bool(page.text.strip()) for page in pages] == [False, True, False, True, False]
    (hit,) = search(library, biology, "mitochondria")
    cited = library.passage(biology, hit)
    assert (cited.filename, cited.page_or_slide) == ("Cells.pdf", 4)
    (hit,) = search(library, biology, "chloroplasts")
    assert library.passage(biology, hit).page_or_slide == 2
    stored = raw_connection.execute(
        "SELECT original FROM documents WHERE id = ?", (document.id,)
    ).fetchone()[0]
    assert stored == path.read_bytes()
    assert library.check() == []


def test_a_pptx_keeps_its_real_slide_numbers_across_blank_slides(library, biology, files):
    path = write_pptx(
        files / "Week 3.pptx",
        ["Osmosis moves water", None, None, "Diffusion moves solutes", None, None],
        notes={3: "Ask about turgor pressure"},
    )

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.message == "Added Week 3.pptx (6 slides)."
    assert result.document.page_count == 6
    for word, slide in (("osmosis", 1), ("turgor", 3), ("solutes", 4)):
        (hit,) = search(library, biology, word)
        cited = library.passage(biology, hit)
        assert (cited.filename, cited.page_or_slide) == ("Week 3.pptx", slide)
    assert len(library.document_pages(biology, result.document.id)) == 6
    assert library.check() == []


def test_a_word_after_a_line_break_in_a_slide_is_found(library, biology, files):
    path = write_pptx(files / "Week 1.pptx", ["Introduction to\vHydrology"])

    assert isinstance(import_file(library, biology, path), Imported)

    (hit,) = search(library, biology, "hydrology")
    assert library.passage(biology, hit).text == "Introduction to Hydrology"


@pytest.mark.parametrize("algorithm", ["RC4-128", "AES-128", "AES-256"])
def test_a_reading_with_copy_or_print_restrictions_imports(library, biology, files, algorithm):
    path = write_restricted_pdf(
        files / "Reading.pdf", ["Stomata open in light", None, "Guard cells swell"], algorithm
    )
    assert PdfReader(path).is_encrypted

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.document.page_count == 3
    for word, page in (("stomata", 1), ("guard", 3)):
        (hit,) = search(library, biology, word)
        assert library.passage(biology, hit).page_or_slide == page
    assert [unit.page_or_slide for unit in parse.parse_file(path)] == [1, 3]
    assert library.check() == []


@pytest.mark.parametrize(
    ("name", "pages", "expected"),
    [
        pytest.param(
            "Reader.pdf",
            ["Course reader"] + [SCAN] * 40,
            "Added Reader.pdf (41 pages). Search cannot find 40 of its pages: scans "
            "and pictures have no text to search. If you ask about one by its number, Claude is "
            "shown its picture. To make every page searchable, run text recognition (OCR) on the "
            "file, or find a version with text you can select, and add that one.",
            id="one page of text before forty scans",
        ),
        pytest.param(
            "Photos.pptx",
            ["Field trip", SCAN, SCAN],
            "Added Photos.pptx (3 slides). Search cannot find 2 of its slides: scans "
            "and pictures have no text to search. If you ask about one by its number, Claude is "
            "shown its picture. To make every slide searchable, run text recognition (OCR) on the "
            "file, or find a version with text you can select, and add that one.",
            id="slides of pictures only",
        ),
        pytest.param(
            "Ink.pptx",
            ["Field trip", INK, INK],
            "Added Ink.pptx (3 slides). Search cannot find 2 of its slides: scans "
            "and pictures have no text to search. If you ask about one by its number, Claude is "
            "shown its picture. To make every slide searchable, run text recognition (OCR) on the "
            "file, or find a version with text you can select, and add that one.",
            id="slides of handwriting only",
        ),
        pytest.param(
            "Reader.pdf",
            ["Course reader", SCAN_IN_FORMS, None, "Index"],
            "Added Reader.pdf (4 pages). Search cannot find 1 of its pages: scans "
            "and pictures have no text to search. If you ask about one by its number, Claude is "
            "shown its picture. To make every page searchable, run text recognition (OCR) on the "
            "file, or find a version with text you can select, and add that one.",
            id="a quarter scanned, its picture nested in forms, the blank page not counted",
        ),
        pytest.param(
            "Reader.pdf",
            [SCAN, "Chapter 1", "Chapter 2", "Chapter 3"],
            "Added Reader.pdf (4 pages). Search cannot find 1 of its pages: scans "
            "and pictures have no text to search. If you ask about one by its number, Claude is "
            "shown its picture. To make every page searchable, run text recognition (OCR) on the "
            "file, or find a version with text you can select, and add that one.",
            id="exactly a quarter without text, all of it scanned",
        ),
        pytest.param(
            "Textbook.pdf",
            [SCAN, None, "Chapter 1", "Chapter 2", "Chapter 3"],
            "Added Textbook.pdf (5 pages).",
            id="a picture on the cover only",
        ),
        pytest.param(
            "Week 3.pptx",
            [None, LINE, "Osmosis"],
            "Added Week 3.pptx (3 slides).",
            id="a blank slide, and one with only a drawn line",
        ),
        pytest.param(
            "Week 5.pptx",
            [PICTURE_WITH_WORDS] * 3,
            "Added Week 5.pptx (3 slides).",
            id="slides that each hold a picture and words",
        ),
    ],
)
def test_a_file_that_is_partly_scans_or_pictures_says_how_many_pages_search_cannot_find(
    library, biology, files, name, pages, expected
):
    write = write_part_scanned_pdf if name.endswith(".pdf") else write_part_picture_pptx

    result = import_file(library, biology, write(files / name, pages))

    assert isinstance(result, Imported)
    assert result.message == expected
    assert library.list_documents(biology) == [result.document]


WHOLE_PAGE = (0, 0, 612, 792)
MOST_OF_PAGE = (36, 72, 540, 640)
FIGURE = (150, 400, 300, 200)
STRIPS = [(0, 198 * at, 612, 198) for at in range(4)]
FOOTER = "Scanned with CamScanner"


def write_pictures_and_lines(path: Path, pages: list[tuple[object, list[str]]]) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    scan = ImageReader(Image.new("RGB", (200, 260), (235, 230, 220)))
    pdf.beginForm("tenth")
    pdf.drawImage(scan, 0, 0, width=61.2, height=79.2)
    pdf.endForm()
    for places, lines in pages:
        if places == "in a form":
            pdf.saveState()
            pdf.scale(10, 10)
            pdf.doForm("tenth")
            pdf.restoreState()
        elif places is not None:
            for x, y, width, height in places if isinstance(places, list) else [places]:
                pdf.drawImage(scan, x, y, width=width, height=height)
        for at, line in enumerate(lines):
            pdf.drawString(72, 40 + 20 * at, line)
        pdf.showPage()
    pdf.save()
    return path


@pytest.mark.parametrize(
    "pages",
    [
        pytest.param([(WHOLE_PAGE, [FOOTER])] * 8, id="the name of the scanner's app"),
        pytest.param([(WHOLE_PAGE, [FOOTER])], id="one page with the name of the scanner's app"),
        pytest.param([(MOST_OF_PAGE, [str(n)]) for n in range(1, 3)], id="page numbers"),
        pytest.param(
            [(WHOLE_PAGE, [f"Page {n} of 4", FOOTER]) for n in range(1, 5)] + [(None, [])],
            id="both on each page, and a blank page",
        ),
        pytest.param(
            [(WHOLE_PAGE, ["i"]), (WHOLE_PAGE, []), (WHOLE_PAGE, ["- iii -"])],
            id="small roman numbers",
        ),
        pytest.param(
            [(WHOLE_PAGE, [str(n)]) for n in range(113, 121)], id="pages 113 to 120 of a book"
        ),
        pytest.param([(STRIPS, [FOOTER])] * 3, id="scans saved in strips"),
        pytest.param([("in a form", [FOOTER])] * 3, id="scans enlarged inside a form"),
    ],
)
def test_a_scan_with_only_a_printed_line_on_its_pages_is_refused_as_a_scan(
    library, biology, files, library_with_a_document, pages
):
    result = import_file(library, biology, write_pictures_and_lines(files / "Scan.pdf", pages))

    assert isinstance(result, Refused)
    _, _, reason, message = REFUSALS["scanned PDF with no text"]
    assert (result.reason, result.message) == (reason, message)
    assert library.list_documents(biology) == library_with_a_document
    assert library.check() == []


@pytest.mark.parametrize(
    ("pages", "unsearchable"),
    [
        pytest.param(
            [(None, ["Course reader", "Week 1 to 8"])] + [(WHOLE_PAGE, [FOOTER])] * 8,
            8,
            id="scans with the app's name after a page of text",
        ),
        pytest.param(
            [(None, ["Course reader"]), (WHOLE_PAGE, []), (WHOLE_PAGE, ["3"]), (None, ["Index"])],
            2,
            id="a scan with no text and one with a page number",
        ),
        pytest.param(
            [(WHOLE_PAGE, [title]) for title in ("Osmosis", "Diffusion", "DNA", "Q&A")],
            0,
            id="slides with a background picture and a short title",
        ),
        pytest.param(
            [
                (WHOLE_PAGE, ["Biology 101", title, str(n)])
                for n, title in enumerate(("Osmosis", "Diffusion", "Turgor", "Stomata"), start=1)
            ],
            0,
            id="slides with a background picture, a title and a repeated footer",
        ),
        pytest.param([(WHOLE_PAGE, ["Osmosis"])], 0, id="a title page on its own"),
        pytest.param(
            [(WHOLE_PAGE, ["Reserve desk", FOOTER, str(n)]) for n in range(1, 5)],
            4,
            id="the same short line on every scan",
        ),
        pytest.param(
            [(WHOLE_PAGE, ["How a gel runs"])] * 5, 5, id="five steps of one slide being built"
        ),
        pytest.param(
            [
                (
                    WHOLE_PAGE,
                    ["Water rises in a stem because leaves lose it.", "Roots then draw in more."],
                )
            ]
            * 3,
            0,
            id="three copies of a handout",
        ),
        pytest.param(
            [(WHOLE_PAGE, [f"Solve {n}x + 5 = {4 + n}"]) for n in range(2, 8)],
            0,
            id="problems that differ only in their numbers",
        ),
        pytest.param(
            [(WHOLE_PAGE, [year]) for year in ("1914", "1918", "1939", "1945")],
            0,
            id="slides titled only by a year",
        ),
        pytest.param(
            [(WHOLE_PAGE, [str(year)]) for year in range(1914, 1919)],
            5,
            id="numbers in a row that may be years",
        ),
        pytest.param(
            [(WHOLE_PAGE, [str(n)]) for n in (12, 40, 77, 81)], 0, id="numbers in no order"
        ),
        pytest.param(
            [(WHOLE_PAGE, ["The Kell Reservoir"]), (None, ["Chapter 1"]), (None, ["Chapter 2"])],
            0,
            id="a title page over a picture",
        ),
        pytest.param(
            [(None, [f"Rain falls, part {n}"]) for n in range(3)]
            + [(WHOLE_PAGE, [f"Figure {n}: a hydrograph"]) for n in range(1, 4)],
            0,
            id="picture pages with captions in a text PDF",
        ),
        pytest.param(
            [(None, ["Smith 2019", f"Rain falls, part {n}"]) for n in range(8)]
            + [(WHOLE_PAGE, ["Smith 2019", "9"])],
            0,
            id="one picture page with only the running header in a text PDF",
        ),
        pytest.param([(FIGURE, [FOOTER])] * 3, 0, id="small pictures"),
        pytest.param([(None, ["Reserve desk"])] * 3, 0, id="no pictures"),
    ],
)
def test_only_pages_whose_words_are_in_a_picture_are_counted_as_unsearchable(
    library, biology, files, pages, unsearchable
):
    result = import_file(library, biology, write_pictures_and_lines(files / "Reader.pdf", pages))

    assert isinstance(result, Imported)
    assert result.unsearchable == unsearchable
    assert library.list_documents(biology) == [result.document]


@pytest.mark.parametrize(
    ("line", "place", "refused"),
    [
        pytest.param(None, WHOLE_PAGE, True, id="a scan"),
        pytest.param(FOOTER, WHOLE_PAGE, True, id="a scan with the name of the scanner's app"),
        pytest.param("Name", WHOLE_PAGE, False, id="a page with a printed word"),
        pytest.param(None, FIGURE, False, id="a small picture"),
    ],
)
def test_what_was_typed_into_a_box_does_not_make_a_scan_readable(
    library, biology, files, line, place, refused
):
    path = files / "Scan.pdf"
    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    scan = ImageReader(Image.new("RGB", (200, 260), (235, 230, 220)))
    for at in range(4):
        x, y, width, height = place
        pdf.drawImage(scan, x, y, width=width, height=height)
        if line is not None:
            pdf.drawString(72, 40, line)
        pdf.acroForm.textfield(name=f"{at}", x=72, y=700, width=90, value="Ada")
        pdf.showPage()
    pdf.save()

    result = import_file(library, biology, path)

    assert isinstance(result, Refused) == refused
    if isinstance(result, Refused):
        assert result.reason is RefusalReason.EMPTY


@pytest.mark.parametrize("line", ["." * 20_000 + "1" + "." * 20_000 + "x", "i" * 40_000 + "x"])
def test_only_short_lines_can_be_page_numbers(library, biology, files, line):
    path = write_pictures_and_lines(files / "Notes.pdf", [(WHOLE_PAGE, [line])] * 4)

    started = time.monotonic()
    result = import_file(library, biology, path)

    assert isinstance(result, Imported) and not result.unsearchable
    assert time.monotonic() - started < 30


def test_a_scan_that_could_not_be_taken_out_again_is_added_and_says_no_page_can_be_used(
    library: Library, biology: str, files: Path, monkeypatch: pytest.MonkeyPatch
):
    def locked(*_: object) -> None:
        raise LibraryUnavailableError("The file was not deleted: the library is locked.")

    monkeypatch.setattr(Library, "delete_document", locked)
    path = write_pictures_and_lines(files / "Scan.pdf", [(WHOLE_PAGE, [FOOTER])] * 3)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert [each.id for each in library.list_documents(biology)] == [result.document.id]
    assert result.unsearchable == 3
    assert "Search cannot find 3 of its pages: scans and pictures have no text" in result.message


def test_a_scan_added_before_its_printed_line_was_told_apart_stays_in_the_class(
    library, biology, files, monkeypatch
):
    import gct.library.importer as importer

    path = write_pictures_and_lines(files / "Scan.pdf", [(WHOLE_PAGE, [FOOTER])] * 3)
    with monkeypatch.context() as before:
        before.setattr(importer, "_pages_with_only_printed_lines", lambda *_: (set(), set()))
        added = import_file(library, biology, path)
    assert isinstance(added, Imported)

    again = import_file(library, biology, path)

    assert isinstance(again, Imported) and again.already_in_class
    assert library.list_documents(biology) == [added.document]


def break_page(path: Path, number: int) -> Path:
    writer = PdfWriter(clone_from=path)
    stream = DecodedStreamObject()
    stream.set_data(b"words")
    stream[NameObject("/Filter")] = NameObject("/Unknown")
    writer.pages[number - 1][NameObject("/Contents")] = writer._add_object(stream)
    writer.write(path)
    return path


@pytest.mark.parametrize(
    ("pages", "broken", "said"),
    [
        pytest.param(12, [2], "Page 2 could not be read, so its words are not searchable.", id="1"),
        pytest.param(
            12,
            [2, 5],
            "Pages 2 and 5 could not be read, so their words are not searchable.",
            id="2",
        ),
        pytest.param(
            12,
            [2, 5, 7, 8, 11],
            "Pages 2, 5, 7, 8 and 11 could not be read, so their words are not searchable.",
            id="5",
        ),
        pytest.param(
            12,
            [1, 2, 5, 7, 8, 11],
            "6 pages could not be read, so their words are not searchable.",
            id="6",
        ),
    ],
)
def test_pages_that_cannot_be_read_cost_only_themselves_and_are_named(
    library, biology, files, pages, broken, said
):
    texts = [f"Chapter {n}" for n in range(1, pages + 1)]
    path = write_pdf(files / "Reader.pdf", list(texts))
    for number in broken:
        break_page(path, number)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.message == f"Added Reader.pdf ({pages} pages). {said}"
    stored = library.document_pages(biology, result.document.id)
    assert [page.text.strip() for page in stored] == [
        "" if number in broken else text for number, text in enumerate(texts, start=1)
    ]
    assert library.check() == []


def write_equations(path: Path, *inside: str) -> Path:
    made = Presentation()
    for each in inside:
        slide = made.slides.add_slide(made.slide_layouts[5])
        slide.shapes.title.text = "Flow "
        slide.shapes.title.text_frame.paragraphs[0]._p.append(
            etree.fromstring(
                '<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" '
                'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">'
                f"<m:oMath>{each}</m:oMath></a14:m>"
            )
        )
    made.save(str(path))
    return path


KNOWN_EQUATION, STRANGE_EQUATION = "<m:r><m:t>Q=KiA</m:t></m:r>", "<m:new/>"


@pytest.mark.parametrize(
    ("equations", "said"),
    [
        ([KNOWN_EQUATION], ""),
        (
            [KNOWN_EQUATION, STRANGE_EQUATION],
            " Slide 2 has an equation Fathom cannot read, so answers cannot use it. "
            "You see [equation] in its place.",
        ),
        (
            [STRANGE_EQUATION, STRANGE_EQUATION],
            " Slides 1 and 2 have equations Fathom cannot read, so answers cannot use them. "
            "You see [equation] in their place.",
        ),
    ],
)
def test_the_slides_with_an_equation_that_cannot_be_read_are_named(
    library, biology, files, equations: list[str], said: str
):
    path = write_equations(files / "Wells.pptx", *equations)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    count = f"{len(equations)} slide{'s' * (len(equations) > 1)}"
    assert result.message == f"Added Wells.pptx ({count}).{said}"


def test_the_words_of_a_page_that_breaks_off_are_kept_and_it_is_said(library, biology, files):
    path = write_pdf(files / "Reader.pdf", ["One", "Two", "Three", "Four"])
    writer = PdfWriter(clone_from=path)
    whole = writer.pages[1]["/Contents"].get_object().get_data()
    for number, content in ((2, whole[: whole.rindex(b"ET")] + b"(and more) "), (3, b"BT (")):
        stream = DecodedStreamObject()
        stream.set_data(content)
        writer.pages[number - 1][NameObject("/Contents")] = writer._add_object(stream)
    writer.write(path)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.message == (
        "Added Reader.pdf (4 pages). Page 3 could not be read, so its words are not "
        "searchable. Page 2 could be read only in part, so some of its words are not searchable."
    )
    stored = library.document_pages(biology, result.document.id)
    assert [page.text.strip() for page in stored] == ["One", "Two", "", "Four"]


def test_a_broken_page_is_told_apart_from_scans(library, biology, files):
    pages = ["Contents", "Broken", SCAN, SCAN, "Index"]
    path = break_page(write_part_scanned_pdf(files / "Reader.pdf", pages), 2)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.message == (
        "Added Reader.pdf (5 pages). Page 2 could not be read, so its words are not "
        "searchable. Search also cannot find 2 of its pages: scans and pictures have no text to "
        "search. If you ask about one by its number, Claude is shown its picture. To make every "
        "page searchable, run text recognition (OCR) on the file, or find a version with text you "
        "can select, and add that one."
    )


def test_a_broken_page_is_still_said_when_the_pictures_cannot_be_counted(
    library, biology, files, reads_here
):
    def broken(*_args: object) -> int:
        raise ValueError("this page cannot be opened")

    reads_here(count=broken)
    path = break_page(write_part_scanned_pdf(files / "Reader.pdf", ["One", "Two", SCAN]), 2)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert (result.unreadable, result.unsearchable) == ((2,), 0)


def test_scans_are_still_counted_in_a_damaged_file_with_a_page_that_cannot_be_found(
    library, biology, files
):
    path = write_part_scanned_pdf(files / "Reader.pdf", ["Course reader", SCAN, SCAN])
    writer = PdfWriter(clone_from=path)
    pages = writer.root_object["/Pages"]
    pages["/Kids"].insert(2, NullObject())
    pages[NameObject("/Count")] = NumberObject(4)
    writer.write(path)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert (
        "(4 pages). Page 3 could not be read, so its words are not searchable. "
        "Search also cannot find 2 of its pages"
    ) in result.message


@pytest.mark.parametrize("lost", [1, 2, 3])
def test_a_page_that_cannot_be_found_is_counted_named_and_opens_empty(
    library, biology, files, lost
):
    texts = ["First", "Second", "Third"]
    path = write_pdf(files / "Reader.pdf", list(texts))
    writer = PdfWriter(clone_from=path)
    writer.root_object["/Pages"]["/Kids"][lost - 1] = NullObject()
    writer.write(path)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.message == (
        f"Added Reader.pdf (3 pages). Page {lost} could not be read, so its words are not "
        "searchable."
    )
    stored = library.document_pages(biology, result.document.id)
    assert [page.text.strip() for page in stored] == [
        "" if number == lost else text for number, text in enumerate(texts, start=1)
    ]
    pictures = [library.page_picture(result.document.id, number) for number in (1, 2, 3)]
    assert [number for number in (1, 2, 3) if pictures[number - 1] is None] == [lost]


def test_pages_that_cannot_be_found_after_the_last_one_do_not_count_towards_the_page_limit(
    library, biology, files, monkeypatch
):
    import gct.library.importer as importer

    kind = importer._KINDS[".pdf"]
    monkeypatch.setitem(importer._KINDS, ".pdf", dataclasses.replace(kind, max_units=2))
    path = write_pdf(files / "Reader.pdf", ["First", "Second"])
    writer = PdfWriter(clone_from=path)
    pages = writer.root_object["/Pages"]
    pages["/Kids"].append(NullObject())
    pages[NameObject("/Count")] = NumberObject(3)
    writer.write(path)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.document.page_count == 2


def test_a_file_whose_pictures_cannot_be_counted_is_still_imported(
    library, biology, files, reads_here
):
    def broken(*_args: object) -> int:
        raise ValueError("this page cannot be opened")

    reads_here(count=broken)
    path = write_part_scanned_pdf(files / "Reader.pdf", ["Course reader", SCAN])

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.message == "Added Reader.pdf (2 pages)."


def test_control_c_while_the_scanned_pages_are_counted_leaves_no_file(
    library, biology, files, reads_here
):
    def interrupted(*_args: object) -> int:
        raise KeyboardInterrupt

    reads_here(count=interrupted)
    path = write_part_scanned_pdf(files / "Reader.pdf", ["Course reader", SCAN])

    with pytest.raises(KeyboardInterrupt):
        import_file(library, biology, path)

    assert library.list_documents(biology) == []


def test_counting_scanned_pages_never_turns_control_c_into_an_ordinary_error(files, monkeypatch):
    # When Control-C lands while ctypes asks a pypdfium2 page for its handle, ctypes raises an
    # ArgumentError instead, and the import would carry on as if nobody had pressed it.
    def interrupted(_page: object) -> object:
        raise KeyboardInterrupt

    monkeypatch.setattr(pdfium.PdfPage, "_as_parameter_", property(interrupted))
    path = write_part_scanned_pdf(files / "Reader.pdf", ["Course reader", SCAN, SCAN_IN_FORMS])

    assert count_with_pictures(path.read_bytes(), ".pdf", [1, 2, 3]) == 2


def test_ink_outside_a_wrapper_is_counted_and_hides_no_other_slide(files):
    slides = [INK_IN_NO_WRAPPER, SCAN, SCAN_IN_GROUP, LINE, None]
    path = write_part_picture_pptx(files / "Ink.pptx", slides)

    assert count_with_pictures(path.read_bytes(), ".pptx", [1, 2, 3, 4, 5]) == 3


@pytest.mark.parametrize(
    ("content", "counted"),
    [
        pytest.param(SCAN_IN_GROUP, 1, id="a picture in a group"),
        pytest.param(OBJECT_WITH_NO_PICTURE, 1, id="an embedded object with no picture of itself"),
        pytest.param(PICTURE_FILL, 1, id="a shape filled with a picture"),
        pytest.param(PICTURE_BULLET, 0, id="a picture bullet with no words after it"),
        pytest.param(LINES_IN_GROUP, 0, id="drawn lines in a group"),
        pytest.param(EMPTY_TABLE, 0, id="an empty table"),
    ],
)
def test_a_group_frame_or_shape_on_a_slide_is_counted_for_what_it_holds(files, content, counted):
    path = write_part_picture_pptx(files / "Week 4.pptx", [content])

    assert count_with_pictures(path.read_bytes(), ".pptx", [1]) == counted


def test_a_missing_encryption_helper_is_a_plain_refusal(
    library, biology, files, library_with_a_document, monkeypatch, reads_here
):
    import pypdf._encryption as encryption
    from pypdf._crypt_providers import _fallback

    reads_here()
    path = write_restricted_pdf(files / "Reading.pdf", ["Stomata open in light"], "AES-256")
    for helper in ("CryptAES", "aes_cbc_decrypt", "aes_ecb_decrypt"):
        monkeypatch.setattr(encryption, helper, getattr(_fallback, helper))

    result = import_file(library, biology, path)

    assert result == Refused(
        RefusalReason.INSTALL_INCOMPLETE,
        "Fathom cannot open Reading.pdf because part of its own installation is missing; "
        "this is not a problem with the file. Put a fresh copy of Fathom on this Mac (from "
        "the code, run uv sync --inexact in its folder), then add the file again.",
    )
    assert library.list_documents(biology) == library_with_a_document
    assert library.check() == []


@pytest.mark.parametrize("error", [ImportError, SyntaxError])
def test_a_missing_or_damaged_pdf_reader_is_a_plain_refusal(
    library, biology, files, monkeypatch, error
):
    """It is loaded with the first file, so its absence no longer shows when Fathom opens."""

    class Damaged:
        def find_spec(self, name, path=None, target=None):
            if name == "pypdf.errors":
                raise error("it will not load")

    path = write_pdf(files / "Reading.pdf", ["Stomata open in light"])
    monkeypatch.delitem(sys.modules, "pypdf.errors")
    monkeypatch.setattr(sys, "meta_path", [Damaged(), *sys.meta_path])

    result = import_file(library, biology, path)

    assert isinstance(result, Refused)
    assert result.reason is RefusalReason.INSTALL_INCOMPLETE
    assert library.list_documents(biology) == []


def test_a_file_is_added_once_a_missing_part_of_the_reading_process_is_back(
    library, biology, files, monkeypatch
):
    path = write_pdf(files / "Reading.pdf", ["Stomata open in light"])
    without = "import sys; sys.modules['pptx'] = None; from gct.ingest import apart; apart.main()"
    reader = apart.Reader((sys.executable, "-I", "-B", "-c", without))
    monkeypatch.setattr(importer, "_reader", reader)

    refused = import_file(library, biology, path)

    assert isinstance(refused, Refused)
    assert refused.reason is RefusalReason.INSTALL_INCOMPLETE
    assert library.list_documents(biology) == []

    monkeypatch.setattr(reader, "_command", apart.Reader()._command)
    assert isinstance(import_file(library, biology, path), Imported)


def test_pictures_are_drawn_once_a_missing_part_is_back(library, biology, files, monkeypatch):
    without = "import sys; sys.modules['PIL'] = None; from gct.ingest import apart; apart.main()"
    drawer = apart.Drawer((sys.executable, "-I", "-B", "-c", without))
    monkeypatch.setattr(pictures, "_drawer", drawer)
    path = write_pdf(files / "Reading.pdf", ["Stomata open in light"])

    added = import_file(library, biology, path)

    assert isinstance(added, Imported)
    document = added.document
    for _ in range(2):
        with pytest.raises(LibraryUnavailableError):
            pictures.ensure_page(library, document.id, document.filename, 1)
    assert library.page_picture(document.id, 1) is None

    monkeypatch.setattr(drawer, "_command", apart.Drawer()._command)
    assert pictures.fill_some(library) == 0
    assert library.page_picture(document.id, 1) is not None
    drawer.stop()


def test_a_damaged_pdf_bigger_than_the_stream_limit_imports(library, biology, files):
    path = write_pdf(files / "Slides.pdf", ["Stomata open in light", None, "Guard cells swell"])
    path.write_bytes(b"junk\n" + path.read_bytes())
    assert path.stat().st_size > 1000

    with apply_configuration(maximum_declared_stream_length=1000):
        result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.document.page_count == 3
    assert library.check() == []


def test_importing_the_same_file_twice_gives_one_document(library, biology, files):
    path = write_pdf(files / "Cells.pdf", ["Mitochondria make ATP"])
    first = import_file(library, biology, path)
    renamed = files / "Cells (1).pdf"
    renamed.write_bytes(path.read_bytes())

    again = import_file(library, biology, path)
    copy = import_file(library, biology, renamed)

    assert isinstance(first, Imported) and isinstance(again, Imported)
    assert isinstance(copy, Imported)
    assert again.already_in_class and copy.already_in_class
    assert again.document == copy.document == first.document
    assert again.message == "Cells.pdf is already in this class, so nothing was added."
    assert library.list_documents(biology) == [first.document]
    assert library.check() == []


class StopHereError(Exception):
    pass


def _as_read_before(library: Library, class_id: str, path: Path, pages: list[str]) -> None:
    units = [
        ParsedUnit(text, path.name, number) for number, text in enumerate(pages, start=1) if text
    ]
    library.save_document(class_id, path.name, path.read_bytes(), len(pages), units)


@pytest.mark.parametrize(
    "before",
    [
        pytest.param(["First", "Water rises"], id="fewer pages"),
        pytest.param(["First", "Water rises", ""], id="other page numbers"),
        pytest.param(["First", "", "Water"], id="other words"),
        pytest.param(["First", "", "Water rises", ""], id="more pages"),
    ],
)
def test_adding_a_file_again_says_when_it_would_be_read_differently(
    library, biology, files, before
):
    path = write_pdf(files / "Trees.pdf", ["First", None, "Water rises"])
    _as_read_before(library, biology, path, before)
    [kept] = library.list_documents(biology)

    again = import_file(library, biology, path)

    assert isinstance(again, Imported) and again.already_in_class
    assert again.message == (
        "Trees.pdf is already in this class, so nothing was added. Fathom reads this file "
        "differently now. To use the new reading, delete it and add it again: its Review questions "
        "go with it, and some old answers may no longer open their source."
    )
    assert library.list_documents(biology) == [kept]
    assert [page.text for page in library.document_pages(biology, kept.id)] == before

    library.delete_document(biology, kept.id)
    fresh = import_file(library, biology, path)
    once_more = import_file(library, biology, path)

    assert isinstance(fresh, Imported) and not fresh.already_in_class
    assert isinstance(once_more, Imported)
    assert once_more.message == "Trees.pdf is already in this class, so nothing was added."


@pytest.mark.parametrize(
    ("name", "write", "before"),
    [
        ("Trees.pdf", write_pdf, ["First", "", "Water  rises\n"]),
        ("Trees.pptx", write_pptx, ["First", "", "Water\nrises"]),
    ],
)
def test_a_file_whose_kept_words_differ_only_in_spacing_is_only_already_in_the_class(
    library, biology, files, name, write, before
):
    path = write(files / name, ["First", None, "Water rises"])
    _as_read_before(library, biology, path, before)

    again = import_file(library, biology, path)

    assert isinstance(again, Imported)
    assert again.message == f"{name} is already in this class, so nothing was added."


def _write_page_with_raised_numbers(path: Path, *, form: bool = False) -> Path:
    page = canvas.Canvas(str(path), pagesize=(612, 792))
    for y, before, small, after in [
        (700, "The sample holds 10", "23", " particles"),
        (650, "Area in km", "2", ""),
        (600, "Depth in m", "3", " of water"),
    ]:
        page.setFont("Times-Roman", 12)
        page.drawString(72, y, before)
        end = 72 + page.stringWidth(before, "Times-Roman", 12)
        page.setFont("Times-Roman", 8)
        page.drawString(end, y + 4.5, small)
        page.setFont("Times-Roman", 12)
        page.drawString(end + 8, y, after)
    if form:
        for name, y, value in [("area", 645, "about 30 km2"), ("depth", 595, "10")]:
            page.acroForm.textfield(name=name, x=200, y=y, width=99, height=18, value=value)
    page.save()
    return path


MARKED = "The sample holds 10²³ particles Area in km² Depth in m³ of water"


def _words(library: Library, class_id: str, document_id: str) -> str:
    [page] = library.document_pages(class_id, document_id)
    return " ".join(page.text.split())


def test_a_raised_number_beside_an_answer_typed_into_a_form_is_marked(library, biology, files):
    path = _write_page_with_raised_numbers(files / "Lab.pdf", form=True)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert _words(library, biology, result.document.id) == (
        "The sample holds 10²³ particles Area in km² about 30 km2 Depth in m³ of water 10"
    )


def test_a_raised_number_on_a_page_that_breaks_off_is_marked_and_the_page_named(
    library, biology, files
):
    path = _write_page_with_raised_numbers(files / "Lab.pdf")
    writer = PdfWriter(clone_from=path)
    whole = writer.pages[0]["/Contents"].get_object().get_data()
    stream = DecodedStreamObject()
    stream.set_data(whole + b" BT (and more) ")
    writer.pages[0][NameObject("/Contents")] = writer._add_object(stream)
    writer.write(path)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.cut_short == (1,) and result.unreadable == ()
    assert _words(library, biology, result.document.id) == MARKED


def test_a_file_kept_without_its_raised_numbers_is_said_to_read_differently_now(
    library, biology, files
):
    path = _write_page_with_raised_numbers(files / "Lab.pdf")
    plain = "The sample holds 1023 particles Area in km2 Depth in m3 of water"
    _as_read_before(library, biology, path, [plain])

    again = import_file(library, biology, path)

    assert isinstance(again, Imported) and again.reads_differently_now


def test_a_file_whose_raised_numbers_are_not_marked_this_time_is_only_already_in_the_class(
    library, biology, files, monkeypatch
):
    path = _write_page_with_raised_numbers(files / "Lab.pdf")
    first = import_file(library, biology, path)
    monkeypatch.setattr(
        importer._reader, "_with_raised_numbers", lambda snapshot, units, stop: units
    )

    again = import_file(library, biology, path)

    assert isinstance(first, Imported) and isinstance(again, Imported)
    assert _words(library, biology, first.document.id) == MARKED
    assert again.already_in_class and not again.reads_differently_now


def test_deleting_a_file_that_would_not_be_added_again_is_never_advised(library, biology, files):
    path = write_pictures_and_lines(files / "Scan.pdf", [(WHOLE_PAGE, [FOOTER])] * 3)
    _as_read_before(library, biology, path, [FOOTER, FOOTER])

    again = import_file(library, biology, path)

    assert isinstance(again, Imported)
    assert again.message == "Scan.pdf is already in this class, so nothing was added."
    library.delete_document(biology, again.document.id)
    assert isinstance(import_file(library, biology, path), Refused)


def test_a_file_already_in_the_class_is_read_once_to_say_so(library, biology, files, reads_here):
    path = write_pdf(files / "Trees.pdf", ["First", None, "Water rises"])
    _as_read_before(library, biology, path, ["First", "Water rises"])
    reads = []

    def parse_once(snapshot, *, read):
        reads.append(snapshot.name)
        return parse.parse_file(snapshot, read=read)

    reads_here(parse=parse_once)

    again = import_file(library, biology, path)

    assert isinstance(again, Imported) and again.reads_differently_now
    assert reads == ["Trees.pdf"]


@pytest.fixture
def read_before(library, biology, files, reads_here, monkeypatch):
    """A file an ordinary import added while Fathom still read less of it."""
    import gct.library.importer as importer

    def first_page_only(snapshot, *, read):
        return parse.parse_file(snapshot, read=read)[:1]

    path = write_pdf(files / "Trees.pdf", ["First", None, "Water rises"])
    reader = importer._reader
    reads_here(parse=first_page_only)
    added = import_file(library, biology, path)
    monkeypatch.setattr(importer, "_reader", reader)
    assert isinstance(added, Imported) and not added.already_in_class

    def never(*_given, **_named):
        raise AssertionError("a file already in the class is never saved again")

    monkeypatch.setattr(Library, "save_document", never)
    return path, added.document


def test_a_file_an_ordinary_import_added_says_when_it_would_be_read_differently(
    library, biology, read_before
):
    path, kept = read_before

    again = import_file(library, biology, path)

    assert again == Imported(kept, already_in_class=True, reads_differently_now=True)
    assert library.list_documents(biology) == [kept]


@pytest.mark.parametrize("ends", ["stopped", "slow", "too much", "damaged", "a fault"])
def test_a_file_that_cannot_be_compared_is_only_already_in_the_class(
    library, biology, read_before, reads_here, monkeypatch, ends
):
    import gct.library.importer as importer

    path, kept = read_before
    stopped = []

    def parse_file(snapshot, *, read):
        if ends == "too much":
            raise ReadingStoppedError("Reading this file was stopped.")
        if ends == "damaged":
            raise parse.ParseError("unparseable", "damaged")
        if ends == "a fault":
            raise RuntimeError("a fault")
        if ends == "stopped":
            stopped.append(True)
        return parse.parse_file(snapshot, read=read)

    def stop():
        if stopped:
            raise StopHereError

    reads_here(parse=parse_file)
    if ends == "slow":
        monkeypatch.setattr(importer, "COMPARE_SECONDS", -1.0)

    again = import_file(library, biology, path, read=lambda *_: stop(), stop=stop)

    assert again == Imported(kept, already_in_class=True)
    assert library.list_documents(biology) == [kept]


def test_a_long_file_is_compared_only_until_the_time_for_it_is_over(
    library, biology, read_before, reads_here, monkeypatch
):
    path, kept = read_before
    now, told = [0.0], []

    def hundred_quick_pages(snapshot, *, read):
        for page in range(1, 101):
            now[0] += 1.0
            read(page, 100)
        return parse.parse_file(snapshot, read=lambda *_: None)

    monkeypatch.setattr(importer.time, "monotonic", lambda: now[0])
    reads_here(parse=hundred_quick_pages)

    again = import_file(library, biology, path, read=lambda page, _: told.append(page))

    assert again == Imported(kept, already_in_class=True)
    assert told == list(range(1, int(importer.COMPARE_SECONDS) + 1))


def test_a_file_deleted_while_it_is_compared_does_not_come_back(
    library, biology, read_before, reads_here
):
    path, kept = read_before

    def parse_file(snapshot, *, read):
        library.delete_document(biology, kept.id)
        return parse.parse_file(snapshot, read=read)

    reads_here(parse=parse_file)

    again = import_file(library, biology, path)

    assert again == Imported(kept, already_in_class=True)
    assert library.list_documents(biology) == []


def test_a_different_file_with_a_name_already_in_the_class_gets_the_next_number(
    library, biology, files
):
    old, new, shouted = files / "last year", files / "this year", files / "capitals"
    for folder in (old, new, shouted):
        folder.mkdir()
    paths = [
        write_pdf(old / "Lecture 5.pdf", ["Mitochondria make ATP"]),
        write_pdf(new / "Lecture 5.pdf", ["Mitochondria make ATP", "Ribosomes make protein"]),
        write_pdf(shouted / "LECTURE 5.PDF", ["Stomata open in light"]),
        write_pdf(files / "Cells.pdf", ["Osmosis moves water"]),
        new / "Lecture 5.pdf",
    ]

    results = [import_file(library, biology, path) for path in paths]

    assert [result.message for result in results] == [
        "Added Lecture 5.pdf (1 page).",
        "Added Lecture 5 (2).pdf (2 pages).",
        "Added LECTURE 5 (3).PDF (1 page).",
        "Added Cells.pdf (1 page).",
        "Lecture 5 (2).pdf is already in this class, so nothing was added.",
    ]
    assert len(library.list_documents(biology)) == 4
    assert library.check() == []


def test_a_new_file_says_which_file_had_its_name_only_when_just_one_had_it(library, biology, files):
    def added(words: str) -> Imported:
        path = write_pdf(files / words / "Cells.pdf", [words])
        result = import_file(library, biology, path)
        assert isinstance(result, Imported)
        return result

    for words in ("Osmosis", "Mitosis", "Stomata"):
        (files / words).mkdir()
    first = added("Osmosis")
    assert first.name_taken_by is None
    assert added("Mitosis").name_taken_by == first.document.id

    units = [ParsedUnit(text="Meiosis", file="CELLS.pdf", page_or_slide=1)]
    library.save_document(biology, "CELLS.pdf", b"an older library's file", 1, units)
    third = added("Stomata")
    assert (third.document.filename, third.name_taken_by) == ("Cells (3).pdf", None)


def test_names_that_read_the_same_get_a_number_however_their_accents_are_stored(
    library, biology, files
):
    names = ["R\u00e9sum\u00e9.pdf", "Re\u0301sume\u0301.pdf", "R\u00c9SUM\u00c9.pdf"]
    folders = [files / str(each) for each in range(3)]
    for folder in folders:
        folder.mkdir()

    read_apart = {"CO\u2082.pdf", "CO2.pdf"}
    for name in read_apart:
        import_file(library, biology, write_pdf(files / name, [f"Page about {name}"]))
    assert {each.filename for each in library.list_documents(biology)} == read_apart

    results = [
        import_file(library, biology, write_pdf(folder / name, [f"Page about {name}"]))
        for folder, name in zip(folders, names, strict=True)
    ]

    assert [result.document.filename for result in results] == [
        "R\u00e9sum\u00e9.pdf",
        "Re\u0301sume\u0301 (2).pdf",
        "R\u00c9SUM\u00c9 (3).pdf",
    ]


def test_the_same_file_can_go_into_two_classes(library, biology, files):
    chemistry = library.create_class("Chemistry").id
    path = write_pdf(files / "Cells.pdf", ["Mitochondria make ATP"])

    into_biology = import_file(library, biology, path)
    into_chemistry = import_file(library, chemistry, path)

    assert isinstance(into_biology, Imported) and isinstance(into_chemistry, Imported)
    assert not into_chemistry.already_in_class
    assert into_biology.document.id != into_chemistry.document.id


@pytest.mark.parametrize(("name", "write"), [("Cells.pdf", write_pdf), ("Week 3.pptx", write_pptx)])
@pytest.mark.parametrize("stop", [False, True])
def test_import_leaves_no_named_copy_to_survive_a_quit_while_reading(
    library, biology, files, tmp_path, monkeypatch, reads_here, name, write, stop
):
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    reads_here()
    monkeypatch.setattr(tempfile, "tempdir", str(scratch))
    path = write(files / name, ["Osmosis", "Mitochondria"])
    pages = []

    def during_import(number, total):
        pages.append((number, total))
        assert list(scratch.iterdir()) == []
        if stop:
            raise KeyboardInterrupt

    if stop:
        with pytest.raises(KeyboardInterrupt):
            import_file(library, biology, path, read=during_import)
        assert pages == [(1, 2)]
        assert library.list_documents(biology) == []
    else:
        assert isinstance(import_file(library, biology, path, read=during_import), Imported)
        assert pages == [(1, 2), (2, 2)]
    assert list(scratch.iterdir()) == []


def test_reading_a_file_and_drawing_its_pages_leaves_no_copy_of_it(
    library, biology, files, seen_apart, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(scratch))
    write_pptx(files / "Tissues.pptx", ["Osmosis"])
    write_pdf(files / "Cells.pdf", ["Mitochondria make ATP"])
    write_part_scanned_pdf(files / "Reader.pdf", ["Mitochondria make ATP", SCAN, SCAN])
    write_pdf(files / "Broken.pdf", ["Mitochondria make ATP", "More"])
    cut_in_half(files / "Broken.pdf")

    for name in ("Cells.pdf", "Tissues.pptx", "Reader.pdf"):
        added = import_file(library, biology, files / name)
        assert isinstance(added, Imported)
        assert library.picture_state(added.document.id) == "drawn"
    assert added.unsearchable == 2
    assert isinstance(import_file(library, biology, files / "Broken.pdf"), Refused)

    seen = seen_apart()
    assert [path for path in seen.files if path.is_file()] == []
    assert seen.programs == []
    assert list(scratch.iterdir()) == []


def _over_size(path: Path) -> Path:
    with open(path, "wb") as out:
        out.truncate(MAX_FILE_BYTES + 1)
    return path


def _html_saved_as_pdf(path: Path) -> Path:
    path.write_text("<!doctype html><html><body>Sign in to continue</body></html>")
    return path


def _word_file_renamed(path: Path) -> Path:
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("word/document.xml", "<w:document/>")
    return path


def _pipe(path: Path) -> Path:
    os.mkfifo(path)
    return path


def _folder(path: Path) -> Path:
    path.mkdir()
    return path


REFUSALS = {
    "password-protected PDF": (
        "Exam.pdf",
        write_encrypted_pdf,
        RefusalReason.PROTECTED,
        "Exam.pdf is password-protected. Open it, save a copy without the password, "
        "and add that copy.",
    ),
    "password-protected PowerPoint": (
        "Exam.pptx",
        lambda path: path.write_bytes(OLE_SIGNATURE + b"\x00" * 512) and path,
        RefusalReason.PROTECTED,
        "Exam.pptx is password-protected. Open it, save a copy without the password, "
        "and add that copy.",
    ),
    "scanned PDF with no text": (
        "Scan.pdf",
        lambda path: write_scanned_pdf(path, 3),
        RefusalReason.EMPTY,
        "Scan.pdf has no text Fathom can search; it is probably a scan or made only of "
        "pictures. Use a version with text you can select, or run text recognition (OCR) on it "
        "first.",
    ),
    "PowerPoint of pictures only": (
        "Photos.pptx",
        lambda path: write_pptx(path, [None, None]),
        RefusalReason.EMPTY,
        "Photos.pptx has no text Fathom can search; it is probably a scan or made only of "
        "pictures. Use a version with text you can select, or run text recognition (OCR) on it "
        "first.",
    ),
    "PDF cut off halfway": (
        "Half.pdf",
        lambda path: cut_in_half(write_pdf(path, [f"Page {n} text" for n in range(20)])),
        RefusalReason.UNPARSEABLE,
        "Half.pdf could not be read. It may be damaged, only partly downloaded, or not really "
        "a PDF. Download it again, or open it and save a fresh copy, then add that copy.",
    ),
    "PowerPoint cut off halfway": (
        "Half.pptx",
        lambda path: cut_in_half(write_pptx(path, [f"Slide {n}" for n in range(20)])),
        RefusalReason.UNPARSEABLE,
        "Half.pptx could not be read. It may be damaged, only partly downloaded, or not really "
        "a PowerPoint file. Download it again, or open it and save a fresh copy, then add "
        "that copy.",
    ),
    "web page saved as a PDF": (
        "Lecture.pdf",
        _html_saved_as_pdf,
        RefusalReason.UNPARSEABLE,
        "Lecture.pdf could not be read. It may be damaged, only partly downloaded, or not "
        "really a PDF. Download it again, or open it and save a fresh copy, then add that copy.",
    ),
    "Word file renamed to PDF": (
        "Essay.pdf",
        _word_file_renamed,
        RefusalReason.UNPARSEABLE,
        "Essay.pdf could not be read. It may be damaged, only partly downloaded, or not "
        "really a PDF. Download it again, or open it and save a fresh copy, then add that copy.",
    ),
    "PDF whose only page cannot be read": (
        "Lecture.pdf",
        lambda path: break_page(write_pdf(path, ["Osmosis"]), 1),
        RefusalReason.UNPARSEABLE,
        "Lecture.pdf could not be read. It may be damaged, only partly downloaded, or not "
        "really a PDF. Download it again, or open it and save a fresh copy, then add that copy.",
    ),
    "PDF renamed to PowerPoint": (
        "Deck.pptx",
        lambda path: write_pdf(path, ["Not a deck"]),
        RefusalReason.UNPARSEABLE,
        "Deck.pptx could not be read. It may be damaged, only partly downloaded, or not really "
        "a PowerPoint file. Download it again, or open it and save a fresh copy, then add "
        "that copy.",
    ),
    "empty file": (
        "Empty.pdf",
        lambda path: path.write_bytes(b"") or path,
        RefusalReason.UNPARSEABLE,
        "Empty.pdf could not be read. It may be damaged, only partly downloaded, or not "
        "really a PDF. Download it again, or open it and save a fresh copy, then add that copy.",
    ),
    "file over the size limit": (
        "Textbook.pdf",
        _over_size,
        RefusalReason.TOO_BIG,
        "Textbook.pdf is 251 MB, and Fathom takes files up to 250 MB. Split it into smaller "
        "files, or save a copy with smaller pictures, and add those.",
    ),
    "PDF over the page limit": (
        "Reader.pdf",
        lambda path: write_pdf(path, [f"Page {n}" for n in range(MAX_PDF_PAGES + 1)]),
        RefusalReason.TOO_MANY_PAGES,
        "Reader.pdf has 2,001 pages, and Fathom takes up to 2,000 pages per file. "
        "Split it into smaller PDFs and add each one.",
    ),
    "PowerPoint over the slide limit": (
        "Course.pptx",
        lambda path: write_pptx(path, ["Only the first slide has text"] + [None] * MAX_SLIDES),
        RefusalReason.TOO_MANY_PAGES,
        "Course.pptx has 501 slides, and Fathom takes up to 500 slides per file. "
        "Split it into smaller decks and add each one.",
    ),
    "Word document": (
        "Essay.docx",
        _word_file_renamed,
        RefusalReason.UNSUPPORTED,
        "Essay.docx is not a PDF or PowerPoint (.pptx) file. "
        "Save or export it as a PDF, then add that copy.",
    ),
    "old PowerPoint format": (
        "Old.ppt",
        lambda path: path.write_bytes(OLE_SIGNATURE + b"\x00" * 512) and path,
        RefusalReason.UNSUPPORTED,
        "Old.ppt is not a PDF or PowerPoint (.pptx) file. "
        "Save or export it as a PDF, then add that copy.",
    ),
    "PDF with no ending on its name": (
        "Reading",
        lambda path: write_pdf(path, ["A real PDF"]),
        RefusalReason.UNSUPPORTED,
        "Reading has no .pdf or .pptx at the end of its name, so Fathom cannot tell what "
        "kind of file it is. Add the right ending to the name and add it again.",
    ),
    "file that has gone": (
        "Moved.pdf",
        lambda path: path,
        RefusalReason.MISSING,
        "Moved.pdf is not there any more. Check that it has not been moved, renamed or "
        "deleted, then try again.",
    ),
    "pipe named like a PDF": (
        "Pipe.pdf",
        _pipe,
        RefusalReason.UNREADABLE,
        "Pipe.pdf could not be opened. Check that it is downloaded to this Mac and that you "
        "have permission to open it, then try again.",
    ),
    "folder named like a PDF": (
        "Notes.pdf",
        _folder,
        RefusalReason.UNREADABLE,
        "Notes.pdf could not be opened. Check that it is downloaded to this Mac and that you "
        "have permission to open it, then try again.",
    ),
}


@pytest.fixture
def library_with_a_document(library, biology, files):
    existing = import_file(library, biology, write_pdf(files / "Existing.pdf", ["Ribosomes"]))
    assert isinstance(existing, Imported)
    return library.list_documents(biology)


@pytest.mark.parametrize("case", REFUSALS, ids=list(REFUSALS))
def test_a_file_that_cannot_be_used_is_refused_and_changes_nothing(
    library, biology, files, library_with_a_document, case
):
    name, make, reason, message = REFUSALS[case]
    path = make(files / name)

    result = import_file(library, biology, path)

    assert result == Refused(reason, message)
    assert library.list_documents(biology) == library_with_a_document
    assert library.check() == []


@pytest.mark.parametrize(("name", "write"), [("Cells.pdf", write_pdf), ("Week 3.pptx", write_pptx)])
def test_a_file_over_the_page_limit_is_refused_without_being_read_through(
    library, biology, files, monkeypatch, reads_here, name, write
):
    import gct.library.importer as importer

    kind = importer._KINDS[Path(name).suffix]
    monkeypatch.setitem(importer._KINDS, Path(name).suffix, dataclasses.replace(kind, max_units=2))
    parsed: list[int] = []
    shown: list[int] = []

    def watched(path, *, read):
        def each(number, total):
            parsed.append(number)
            read(number, total)

        return parse.parse_file(path, read=each)

    reads_here(parse=watched)

    def import_pages(count):
        path = write(files / name, [f"Osmosis {n}" for n in range(count)])
        return import_file(library, biology, path, read=lambda number, _total: shown.append(number))

    refused = import_pages(3)

    assert isinstance(refused, Refused)
    assert refused.reason is RefusalReason.TOO_MANY_PAGES
    assert (parsed, shown) == ([1], [])
    assert library.list_documents(biology) == []

    assert isinstance(import_pages(2), Imported)
    assert shown == [1, 2]


@pytest.mark.parametrize(("name", "write"), [("Cells.pdf", write_pdf), ("Week 3.pptx", write_pptx)])
def test_import_reads_the_same_bytes_it_saves_even_if_the_source_disappears_before_parsing(
    library, biology, files, reads_here, name, write, raw_connection
):
    path = write(files / name, [None, "Osmosis", None])
    original = path.read_bytes()

    def remove_then_read(snapshot, *, read):
        path.unlink()
        return parse.parse_file(snapshot, read=read)

    reads_here(parse=remove_then_read)

    result = import_file(library, biology, path)

    assert isinstance(result, Imported)
    assert result.document.page_count == 3
    assert search(library, biology, "osmosis")
    assert raw_connection.execute("SELECT original FROM documents").fetchone()[0] == original


def test_an_unreadable_file_is_refused(library, biology, files, library_with_a_document):
    if os.geteuid() == 0:
        pytest.skip("root can read any file")
    path = write_pdf(files / "Locked.pdf", ["Ribosomes"])
    path.chmod(0)
    try:
        result = import_file(library, biology, path)
    finally:
        path.chmod(0o600)

    assert isinstance(result, Refused)
    assert result.reason is RefusalReason.UNREADABLE
    assert library.list_documents(biology) == library_with_a_document


_real_temporary_file = tempfile.TemporaryFile


class _DiskFillsAfter:
    def __init__(self, room: int) -> None:
        self._file = _real_temporary_file()
        self._room = room

    def write(self, data: bytes) -> int:
        if len(data) > self._room:
            raise OSError(errno.ENOSPC, "No space left on device")
        self._room -= len(data)
        return self._file.write(data)

    def __getattr__(self, name: str):
        return getattr(self._file, name)

    def __enter__(self):
        return self

    def __exit__(self, *_: object) -> None:
        self._file.close()


@pytest.mark.parametrize("room", [0, 2_000, 20_000])
def test_a_full_disk_during_the_powerpoint_copy_is_a_plain_refusal(
    library, biology, files, library_with_a_document, monkeypatch, reads_here, room
):
    path = write_pptx(files / "Week 3.pptx", [f"Slide {n} " + "osmosis " * 200 for n in range(30)])
    reads_here()
    monkeypatch.setattr(parse.tempfile, "TemporaryFile", lambda: _DiskFillsAfter(room))

    result = import_file(library, biology, path)

    assert result == Refused(
        RefusalReason.DISK_FULL,
        "There is not enough disk space to add Week 3.pptx. "
        "Free some space on this Mac, then try again.",
    )
    assert library.list_documents(biology) == library_with_a_document
    assert library.check() == []


def test_a_pdf_import_needs_no_disk_space_for_a_second_copy(
    library, biology, files, monkeypatch, reads_here
):
    path = write_pdf(files / "Cells.pdf", ["Mitochondria make ATP"])

    def full(*_args, **_kwargs):
        raise OSError(errno.ENOSPC, "No space left on device")

    reads_here()
    monkeypatch.setattr(Path, "write_bytes", full)
    monkeypatch.setattr(tempfile, "mkdtemp", full)
    monkeypatch.setattr(tempfile, "TemporaryFile", full)
    assert isinstance(import_file(library, biology, path), Imported)


def test_a_full_disk_before_the_powerpoint_copy_exists_is_a_plain_refusal(
    library, biology, files, monkeypatch, reads_here
):
    path = write_pptx(files / "Cells.pptx", ["Mitochondria make ATP"])

    def full(*_args, **_kwargs):
        raise OSError(errno.ENOSPC, "No space left on device")

    reads_here()
    monkeypatch.setattr(tempfile, "TemporaryFile", full)
    result = import_file(library, biology, path)

    assert isinstance(result, Refused)
    assert result.reason is RefusalReason.DISK_FULL
    assert library.list_documents(biology) == []


def test_text_that_cannot_be_stored_is_a_plain_refusal(library, biology, files, reads_here):
    path = write_pdf(files / "Garbled.pdf", ["Mitochondria make ATP"])
    garbled = [parse.ParsedUnit(text="broken \ud800 font", file="Garbled.pdf", page_or_slide=1)]

    def garbled_file(_path, *, read):
        read(1, 1)
        return garbled

    reads_here(parse=garbled_file)

    result = import_file(library, biology, path)

    assert result == Refused(
        RefusalReason.UNPARSEABLE,
        "Garbled.pdf has text Fathom cannot store, which usually means the file is damaged. "
        "Open it and save a fresh copy, then add that copy.",
    )
    assert library.list_documents(biology) == []


def test_another_disk_failure_during_the_copy_is_a_plain_refusal(
    library, biology, files, monkeypatch, reads_here
):
    path = write_pptx(files / "Week 3.pptx", ["Osmosis"])

    def broken():
        raise OSError(errno.EIO, "Input/output error")

    reads_here()
    monkeypatch.setattr(parse.tempfile, "TemporaryFile", broken)
    result = import_file(library, biology, path)

    assert result == Refused(
        RefusalReason.NO_WORKING_COPY,
        "Fathom could not make a working copy of Week 3.pptx on this Mac. "
        "Try again; if it keeps happening, restart the Mac.",
    )


def test_too_long_names_the_parser_limits_and_never_mentions_words(
    library, biology, files, monkeypatch, reads_here
):
    assert parse._PDF_STREAM_MAX_BYTES == 16 * 1024 * 1024
    assert parse._PPTX_MAX_TOTAL_BYTES == 1024 * 1024 * 1024
    assert parse._PPTX_MAX_PART_BYTES == 512 * 1024 * 1024
    assert parse._PPTX_MAX_XML_BYTES == 32 * 1024 * 1024
    assert parse._PPTX_MAX_ALL_XML_BYTES == 128 * 1024 * 1024
    assert parse._PPTX_MAX_PARTS == 10_000
    pdf = write_pdf(files / "Map.pdf", ["A detailed map " * 40])
    deck = write_pptx(files / "Video.pptx", ["A lecture with a video " * 40])
    reads_here()
    monkeypatch.setattr(parse, "_PDF_STREAM_MAX_BYTES", 64)
    monkeypatch.setattr(parse, "_PPTX_MAX_TOTAL_BYTES", 1024)

    from_pdf = import_file(library, biology, pdf)
    from_deck = import_file(library, biology, deck)

    assert from_pdf == Refused(
        RefusalReason.TOO_LONG,
        "Map.pdf has a page too detailed for Fathom to read: it unpacks to more than 16 MB. "
        "Make a fresh copy with File > Print > Save as PDF, or split off the pages you need, "
        "and add that one.",
    )
    assert from_deck == Refused(
        RefusalReason.TOO_LONG,
        "Video.pptx is too big for Fathom once unpacked: the limits are 1 GB in all, "
        "512 MB for any one picture or video, 32 MB for the text and charts of any one slide, "
        "128 MB for those of all slides, and 10,000 slides, pictures and other pieces. "
        "Remove large videos, pictures or charts, or split the deck, and add it again.",
    )
    assert "word" not in (from_pdf.message + from_deck.message).lower()
    assert library.list_documents(biology) == []


@pytest.mark.parametrize("limit", ["MOST_TEXT_ON_A_PAGE", "MOST_TEXT"])
def test_a_file_with_more_text_than_can_be_added_is_refused_in_plain_words(
    library, biology, files, monkeypatch, reads_here, limit
):
    assert (parse.MOST_TEXT_ON_A_PAGE, parse.MOST_TEXT) == (4_000_000, 30_000_000)
    pages = ["A page about the cell. " * 10] * 3
    pdf, deck = write_pdf(files / "Notes.pdf", pages), write_pptx(files / "Notes.pptx", pages)
    size = sum if limit == "MOST_TEXT" else max
    longest = max(size(len(unit.text) for unit in parse.parse_file(path)) for path in (pdf, deck))
    reads_here()

    monkeypatch.setattr(parse, limit, 100)
    refused = [import_file(library, biology, path) for path in (pdf, deck)]
    listed = library.list_documents(biology)
    monkeypatch.setattr(parse, limit, longest)
    added = [import_file(library, biology, path) for path in (pdf, deck)]

    assert refused == [
        Refused(
            RefusalReason.TOO_MUCH_TEXT,
            f"{name} has more text than Fathom can add: the limits are 4 million characters on any "
            f"one {unit} and 30 million in all. Split off the {unit}s you need and add those.",
        )
        for name, unit in (("Notes.pdf", "page"), ("Notes.pptx", "slide"))
    ]
    assert listed == []
    assert all(isinstance(each, Imported) for each in added)


def test_every_parser_reason_has_a_refusal():
    assert {reason.value for reason in RefusalReason} >= set(parse.TERMINAL_REASONS)


def test_a_class_that_has_gone_is_a_plain_refusal(library, biology, files):
    path = write_pdf(files / "Cells.pdf", ["Mitochondria make ATP"])
    library.delete_class(biology)

    result = import_file(library, biology, path)

    assert result == Refused(
        RefusalReason.CLASS_MISSING,
        "That class is no longer in your library. If you still see it, quit Fathom and open it "
        "again.",
    )
    assert library.check() == []


def test_a_library_held_by_another_window_is_a_plain_refusal(
    library_path, library, biology, files, library_with_a_document
):
    path = write_pdf(files / "Cells.pdf", ["Mitochondria make ATP"])
    other_window = sqlite3.connect(library_path, isolation_level=None)
    other_window.execute("BEGIN IMMEDIATE")
    try:
        with Library(library_path, timeout=0.1) as impatient:
            result = import_file(impatient, biology, path)
    finally:
        other_window.execute("ROLLBACK")
        other_window.close()

    assert result == Refused(
        RefusalReason.NOT_SAVED,
        "Cells.pdf was not saved: another window is using the library; close it and try again.",
    )
    assert library.list_documents(biology) == library_with_a_document
    assert library.check() == []


def test_a_refusal_has_no_document_to_use_by_mistake(library, biology, files):
    result = import_file(library, biology, files / "Missing.pdf")

    assert isinstance(result, Refused)
    with pytest.raises(AttributeError):
        result.document  # noqa: B018


def test_a_page_after_one_that_cannot_be_found_has_one_number_for_its_words_picture_and_marks(
    library, biology, files
):
    texts = ["First", "Second", "Water rises in a stem"]
    whole = import_file(library, biology, write_pdf(files / "Whole.pdf", texts))
    path = write_pdf(files / "Damaged.pdf", texts)
    writer = PdfWriter(clone_from=path)
    pages = writer.root_object["/Pages"]
    pages["/Kids"].insert(2, NullObject())
    pages[NameObject("/Count")] = NumberObject(4)
    writer.write(path)
    counted = []

    damaged = import_file(library, biology, path, read=lambda *page: counted.append(page))

    assert isinstance(whole, Imported) and isinstance(damaged, Imported)
    assert counted == [(1, 4), (2, 4), (4, 4)]
    found = library.passages_to_place(damaged.document.id, [1, 2, 3, 4])
    words = {each.page_or_slide: each for each in found}
    assert [(number, words[number].text.strip()) for number in words] == [
        (1, "First"),
        (2, "Second"),
        (4, "Water rises in a stem"),
    ]
    assert library.page_picture(damaged.document.id, 3) is None
    drawn = library.page_picture(damaged.document.id, 4)
    as_whole = library.page_picture(whole.document.id, 3)
    assert drawn is not None and as_whole is not None
    assert drawn.image == as_whole.image
    marks = [
        library.marks_in_document(damaged.document.id, passage)
        for passage in search(library, biology, "stem")
    ]
    assert any(marks)
