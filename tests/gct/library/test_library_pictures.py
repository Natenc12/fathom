"""A picture of every page and slide, kept with each passage's place on its page (vision line 4).

Clicking a citation shows the page or slide it came from. The picture of a PDF page also has the
cited passage marked on it; a slide is one whole passage, so its picture has no mark. Pictures are
drawn at import, older libraries are filled in later, and opening a source takes under 150 ms.
The files are made here with reportlab and python-pptx, drawn by the real PDFium and Pillow, and
read back through the real helper.
"""

from __future__ import annotations

import base64
import ctypes
import gc
import io
import itertools
import json
import os
import socket
import sqlite3
import statistics
import sys
import threading
import time
import weakref
from collections.abc import Callable, Sequence
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pypdfium2 as pdfium
import pytest
from lxml import etree
from old_library import undo_version_13
from PIL import Image
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.dml import MSO_THEME_COLOR
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.util import Inches, Pt
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject
from reportlab.pdfgen import canvas

from gct.grounder.answer import GrounderState
from gct.ingest import pictures as drawing
from gct.ingest.chunk import CHUNK_OVERLAP_WORDS, CHUNK_SIZE_WORDS
from gct.library import Library, LibraryError, cli, importer, pictures, schema
from gct.library.ask import ask
from gct.library.helper import Helper
from gct.providers.standin import StandInGeneration
from gct.search import keyword, meaning
from gct.search.model import DIMENSIONS, ModelError

WORDS_PER_LINE = 10
LINE_PITCH_POINTS = 11
FIRST_BASELINE_POINTS = 750
PAGE_WIDTH_POINTS, PAGE_HEIGHT_POINTS = 612, 792
LEFT_MARGIN_POINTS = 72
STRIDE_LINES = (CHUNK_SIZE_WORDS - CHUNK_OVERLAP_WORDS) // WORDS_PER_LINE
RUSAGE_INFO_V4 = 4


def no_search_model():
    raise ModelError("the search model is not needed here")


def line_of_words(line: int) -> str:
    return " ".join(f"line{line}word{word}" for word in range(WORDS_PER_LINE))


def write_pdf(path: Path, pages: int = 1, lines: int = 60) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(PAGE_WIDTH_POINTS, PAGE_HEIGHT_POINTS))
    pdf.setFont("Helvetica", 8)
    for _ in range(pages):
        for line in range(lines):
            baseline = FIRST_BASELINE_POINTS - LINE_PITCH_POINTS * line
            pdf.drawString(LEFT_MARGIN_POINTS, baseline, line_of_words(line))
        pdf.showPage()
    pdf.save()
    return path


def write_lines(path: Path, *lines: str) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(PAGE_WIDTH_POINTS, PAGE_HEIGHT_POINTS))
    pdf.setFont("Helvetica", 8)
    for line, text in enumerate(lines):
        pdf.drawString(LEFT_MARGIN_POINTS, FIRST_BASELINE_POINTS - LINE_PITCH_POINTS * line, text)
    pdf.save()
    return path


def read_letter_as(path: Path, letter: str, utf16_hex: str) -> None:
    writer = PdfWriter(clone_from=path)
    to_unicode = DecodedStreamObject()
    to_unicode.set_data(
        "1 begincodespacerange <00> <FF> endcodespacerange "
        f"1 beginbfchar <{ord(letter):02X}> <{utf16_hex}> endbfchar".encode()
    )
    [font] = writer.pages[0]["/Resources"]["/Font"].values()
    font.get_object()[NameObject("/ToUnicode")] = writer._add_object(to_unicode)
    writer.write(path)


def write_deck(path: Path) -> Path:
    deck = Presentation()
    for text in ("Base flow is groundwater feeding a river", None):
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        if text is not None:
            slide.shapes.add_textbox(
                Inches(1), Inches(1), Inches(8), Inches(1)
            ).text_frame.text = text
        else:
            slide.shapes.add_textbox(
                Inches(1), Inches(1), Inches(8), Inches(1)
            ).text_frame.text = "A second slide about recession curves"
    deck.save(str(path))
    return path


def import_into(library: Library, class_id: str, path: Path):
    return importer.import_file(library, class_id, path, load_model=no_search_model)


def decoded(image: bytes) -> Image.Image:
    picture = Image.open(io.BytesIO(image))
    picture.load()
    return picture


def marks_of(library: Library, class_id: str, passage: str) -> list[drawing.Box]:
    return library.marks_in_document(library.passage(class_id, passage).document_id, passage)


def passages_of(library: Library, class_id: str, filename: str) -> list[str]:
    [document] = [each for each in library.list_documents(class_id) if each.filename == filename]
    return [
        stable_id
        for (stable_id,) in library._connection.execute(
            "SELECT stable_id FROM passages WHERE document_id = ? ORDER BY page_or_slide, ordinal",
            (document.id,),
        )
    ]


@pytest.fixture
def course(tmp_path: Path):
    with Library(tmp_path / "lib.sqlite3") as library:
        yield library, library.create_class("Hydrology")


def asker(library_path: Path) -> Callable[..., dict]:
    written: list[str] = []
    helper = Helper(cli._place(str(library_path)), StandInGeneration, written.append)
    numbers = itertools.count(1)

    def request(op: str, **fields: object) -> dict:
        helper.handle(json.dumps({"id": next(numbers), "op": op, **fields}).encode())
        return json.loads(written[-1])

    return request


def test_every_page_and_slide_gets_a_picture_when_it_is_imported(course, tmp_path: Path):
    library, hydrology = course
    pdf = write_pdf(tmp_path / "gauge-log.pdf", pages=3)
    deck = write_deck(tmp_path / "recession.pptx")

    assert not isinstance(import_into(library, hydrology.id, pdf), importer.Refused)
    assert not isinstance(import_into(library, hydrology.id, deck), importer.Refused)

    for filename, count in (("gauge-log.pdf", 3), ("recession.pptx", 2)):
        [document] = [d for d in library.list_documents(hydrology.id) if d.filename == filename]
        for page in range(1, count + 1):
            picture = library.page_picture(document.id, page)
            assert picture is not None
            assert (picture.width, picture.height) == decoded(picture.image).size
            assert picture.width == drawing.PICTURE_WIDTH


def test_a_pdf_page_is_drawn_with_its_own_proportions(course, tmp_path: Path):
    library, hydrology = course
    import_into(library, hydrology.id, write_pdf(tmp_path / "gauge-log.pdf"))
    [document] = library.list_documents(hydrology.id)

    picture = library.page_picture(document.id, 1)

    assert picture is not None
    assert picture.height == pytest.approx(
        picture.width * PAGE_HEIGHT_POINTS / PAGE_WIDTH_POINTS, abs=1
    )


def test_a_passage_is_marked_at_the_lines_it_starts_and_ends_on(course, tmp_path: Path):
    library, hydrology = course
    import_into(library, hydrology.id, write_pdf(tmp_path / "gauge-log.pdf"))
    first, second, third = passages_of(library, hydrology.id, "gauge-log.pdf")

    def lines_of(passage: str) -> list[drawing.Box]:
        return marks_of(library, hydrology.id, passage)

    def top_of(line: int) -> float:
        baseline = FIRST_BASELINE_POINTS - LINE_PITCH_POINTS * line
        return (PAGE_HEIGHT_POINTS - baseline - 6) / PAGE_HEIGHT_POINTS

    last_line = 59
    for passage, start, end in (
        (first, 0, 24),
        (second, STRIDE_LINES, STRIDE_LINES + 24),
        (third, 2 * STRIDE_LINES, last_line),
    ):
        boxes = lines_of(passage)
        assert len(boxes) == end - start + 1
        assert boxes[0].y0 == pytest.approx(top_of(start), abs=0.004)
        assert boxes[-1].y0 == pytest.approx(top_of(end), abs=0.004)
        assert all(
            box.x0 == pytest.approx(LEFT_MARGIN_POINTS / PAGE_WIDTH_POINTS, abs=0.004)
            for box in boxes
        )
        assert all(0 <= box.x0 < box.x1 <= 1 and 0 <= box.y0 < box.y1 <= 1 for box in boxes)
        assert all(
            box.y1 - box.y0 == pytest.approx(8 / PAGE_HEIGHT_POINTS, abs=0.004) for box in boxes
        )


def test_the_mark_lands_on_the_cited_words_in_the_picture(course, tmp_path: Path):
    library, hydrology = course
    import_into(library, hydrology.id, write_pdf(tmp_path / "gauge-log.pdf"))
    [document] = library.list_documents(hydrology.id)
    _, second, _ = passages_of(library, hydrology.id, "gauge-log.pdf")
    picture = library.page_picture(document.id, 1)
    assert picture is not None
    page = decoded(picture.image).convert("L")

    box = marks_of(library, hydrology.id, second)[0]
    left, right = round(box.x0 * page.width), round(box.x1 * page.width)
    top, bottom = round(box.y0 * page.height), round(box.y1 * page.height)
    slack = 3
    strip = page.crop((left, top - slack, right, bottom + slack))

    rows_with_ink = [
        row
        for row in range(strip.height)
        if strip.crop((0, row, strip.width, row + 1)).getextrema()[0] < 128
    ]

    assert rows_with_ink
    assert top - slack + rows_with_ink[0] == pytest.approx(top, abs=slack)
    assert top - slack + rows_with_ink[-1] == pytest.approx(bottom, abs=slack)


def write_worksheet(path: Path, answers: int = 2) -> Path:
    pdf = canvas.Canvas(str(path), pagesize=(PAGE_WIDTH_POINTS, PAGE_HEIGHT_POINTS))
    for at in range(answers):
        pdf.drawString(50, 740 - 60 * at, f"Question {at}")
        pdf.acroForm.textfield(
            name=f"answer{at}",
            x=50,
            y=705 - 60 * at,
            width=400,
            height=25,
            value=" ".join(f"seepage{at}word{word}" for word in range(5)),
            fontSize=8,
        )
    pdf.save()
    return path


def ink_in(page: Image.Image, box: drawing.Box) -> int:
    inside = page.convert("L").crop(
        (
            round(box.x0 * page.width) + 5,
            round(box.y0 * page.height) + 5,
            round(box.x1 * page.width) - 5,
            round(box.y1 * page.height) - 5,
        )
    )
    return sum(inside.histogram()[:128])


@pytest.mark.parametrize("kept_drawing", [True, False])
def test_what_was_typed_into_a_form_is_drawn_found_and_marked(
    course, tmp_path: Path, kept_drawing: bool
):
    library, hydrology = course
    path = write_worksheet(tmp_path / "lab.pdf")
    if not kept_drawing:
        writer = PdfWriter(clone_from=path)
        for box in writer.pages[0]["/Annots"]:
            del box.get_object()["/AP"]
        writer.write(path)

    imported = import_into(library, hydrology.id, path)

    [passage] = passages_of(library, hydrology.id, "lab.pdf")
    [hit] = keyword.search(library, hydrology.id, "seepage1word3")
    assert hit.chunk_id == passage
    marks = library.marks_in_document(imported.document.id, passage)
    edges = sorted((round(box.y0 * PAGE_HEIGHT_POINTS), box) for box in marks)
    assert [y for y, _ in edges] == pytest.approx([43, 62, 103, 122], abs=2)
    picture = library.page_picture(imported.document.id, 1)
    assert picture is not None
    page = decoded(picture.image)
    for _, box in (edges[1], edges[3]):
        assert box.x0 * PAGE_WIDTH_POINTS == pytest.approx(50, abs=1)
        assert box.x1 * PAGE_WIDTH_POINTS == pytest.approx(450, abs=1)
        assert ink_in(page, box) > 100


def test_an_answer_cut_between_two_passages_is_marked_for_both(tmp_path: Path):
    path = write_worksheet(tmp_path / "lab.pdf", answers=3)
    first = "Question 0\nseepage0word0 seepage0word1 seepage0word2 seepage0word3 seepage0word4\n"
    passages = [
        drawing.WantedPassage(1, 1, 0, f"{first}Question 1\nseepage1word0 seepage1word1"),
        drawing.WantedPassage(2, 1, 1, "seepage1word1 seepage1word2 seepage1word3"),
        drawing.WantedPassage(3, 1, 2, "seepage1word4\nQuestion 2\nseepage2word0"),
    ]

    marks = drawing.draw_pages(path.read_bytes(), ".pdf", [1], passages).marks

    tops = {key: sorted(round(box.y0 * PAGE_HEIGHT_POINTS) for box in marks[key]) for key in marks}
    assert tops[1] == pytest.approx([43, 62, 103, 122], abs=2)
    assert tops[2] == pytest.approx([122], abs=2)
    assert tops[3] == pytest.approx([122, 163, 182], abs=2)


def test_equal_answers_are_each_marked_in_their_own_box(tmp_path: Path):
    pdf = canvas.Canvas(str(tmp_path / "lab.pdf"), pagesize=(PAGE_WIDTH_POINTS, PAGE_HEIGHT_POINTS))
    for at in range(3):
        pdf.drawString(50, 740 - 60 * at, f"Is well {at} deep?")
        pdf.acroForm.textfield(name=f"{at}", x=50, y=705 - 60 * at, width=90, value="yes")
    pdf.save()
    text = "\n".join(f"Is well {at} deep?\nyes" for at in range(3))
    passage = drawing.WantedPassage(1, 1, 0, text)

    drawn = drawing.draw_pages((tmp_path / "lab.pdf").read_bytes(), ".pdf", [1], [passage])

    assert len({(box.y0, box.y1) for box in drawn.marks[1]}) == 6


def test_each_passage_marks_the_boxes_beside_its_own_questions(tmp_path: Path):
    pdf = canvas.Canvas(str(tmp_path / "lab.pdf"), pagesize=(PAGE_WIDTH_POINTS, PAGE_HEIGHT_POINTS))
    lines = []
    for at in range(10):
        answer = "yes" if at % 2 else "no"
        pdf.drawString(50, 740 - 60 * at, f"Is well {at} deep?")
        pdf.acroForm.textfield(name=f"{at}", x=50, y=705 - 60 * at, width=90, value=answer)
        lines += [f"Is well {at} deep?", answer]
    pdf.save()
    passages = [
        drawing.WantedPassage(1, 1, 0, "\n".join(lines[:12])),
        drawing.WantedPassage(2, 1, 1, "\n".join(lines[12:])),
    ]

    marks = drawing.draw_pages((tmp_path / "lab.pdf").read_bytes(), ".pdf", [1], passages).marks

    def rows(key: int) -> list[int]:
        middles = [(box.y0 + box.y1) / 2 * PAGE_HEIGHT_POINTS for box in marks[key]]
        return sorted(int((middle - 40) // 60) for middle in middles)

    assert rows(1) == [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]
    assert rows(2) == [6, 6, 7, 7, 8, 8, 9, 9]


def test_a_page_with_a_great_many_boxes_keeps_its_picture_and_its_words(course, tmp_path: Path):
    library, hydrology = course
    pdf = canvas.Canvas(
        str(tmp_path / "grid.pdf"), pagesize=(PAGE_WIDTH_POINTS, PAGE_HEIGHT_POINTS)
    )
    pdf.drawString(50, 770, "Gauge readings")
    for at in range(3000):
        x, y = 10 + at % 50 * 12, 740 - at // 50 * 12
        pdf.acroForm.textfield(
            name=f"{at}", x=x, y=y, width=10, height=10, value=f"reading{at}", fontSize=4
        )
    pdf.save()

    imported = import_into(library, hydrology.id, tmp_path / "grid.pdf")

    assert library.page_picture(imported.document.id, 1) is not None
    [page] = library.document_pages(hydrology.id, imported.document.id)
    assert page.text.splitlines() == ["Gauge readings", *(f"reading{at}" for at in range(3000))]


def test_a_form_that_cannot_be_opened_costs_no_page_its_picture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    def refuses(_document: object) -> bool:
        raise pdfium.PdfiumError("no form")

    monkeypatch.setattr(pdfium.PdfDocument, "init_forms", refuses)
    path = write_worksheet(tmp_path / "lab.pdf")

    assert len(drawing.draw_pages(path.read_bytes(), ".pdf", [1]).pictures) == 1


def test_a_passage_with_words_split_by_a_hyphen_at_a_line_end_is_marked(course, tmp_path: Path):
    library, hydrology = course
    lines = ("Base flow is the ground-", "water that feeds a low-lying river in dry wea-", "ther")
    import_into(library, hydrology.id, write_lines(tmp_path / "base-flow.pdf", *lines))
    [passage] = passages_of(library, hydrology.id, "base-flow.pdf")

    boxes = marks_of(library, hydrology.id, passage)

    assert [box.y0 for box in boxes] == [
        pytest.approx(
            (PAGE_HEIGHT_POINTS - FIRST_BASELINE_POINTS + LINE_PITCH_POINTS * line - 6)
            / PAGE_HEIGHT_POINTS,
            abs=0.004,
        )
        for line in range(len(lines))
    ]


@pytest.mark.parametrize(
    "utf16_hex",
    [pytest.param("D835DC65", id="math-italic-x"), pytest.param("0003", id="control-character")],
)
def test_an_unusual_character_costs_the_page_none_of_its_marks(
    course, tmp_path: Path, utf16_hex: str
):
    library, hydrology = course
    lines = ("Flow q rises after the rain falls", "Base flow is groundwater feeding a river")
    write_lines(tmp_path / "plain.pdf", *lines)
    read_letter_as(write_lines(tmp_path / "unusual.pdf", *lines), "q", utf16_hex)
    import_into(library, hydrology.id, tmp_path / "plain.pdf")
    import_into(library, hydrology.id, tmp_path / "unusual.pdf")
    [plain] = passages_of(library, hydrology.id, "plain.pdf")
    [unusual] = passages_of(library, hydrology.id, "unusual.pdf")
    lines_marked = marks_of(library, hydrology.id, plain)

    assert "q" not in library.passage(hydrology.id, unusual).text
    assert len(lines_marked) == len(lines)
    assert marks_of(library, hydrology.id, unusual) == lines_marked


def test_an_unreadable_character_in_a_passage_costs_it_no_mark(tmp_path: Path):
    text = "Flow q rises after the rain falls"
    plain = write_lines(tmp_path / "plain.pdf", text)
    broken = write_lines(tmp_path / "broken.pdf", text)
    read_letter_as(broken, "q", "D835")
    stored = text.replace("q", "\N{REPLACEMENT CHARACTER}")

    [marks, expected] = [
        drawing.draw_pages(
            path.read_bytes(), ".pdf", [1], [drawing.WantedPassage(1, 1, 0, words)]
        ).marks
        for path, words in ((broken, stored), (plain, text))
    ]

    assert len(expected[1]) == 1
    assert marks == expected


def test_a_slide_picture_carries_no_mark(course, tmp_path: Path):
    library, hydrology = course
    import_into(library, hydrology.id, write_deck(tmp_path / "recession.pptx"))

    for passage in passages_of(library, hydrology.id, "recession.pptx"):
        assert marks_of(library, hydrology.id, passage) == []


def test_a_passage_whose_middle_reads_differently_on_the_page_is_marked_from_start_to_end():
    start = "infiltration is the part of the rain that soaks into the ground "
    end = " and it slows down as the soil above the wetting front fills"
    page = f"before {start}f = fc + (f0 - fc) e^-kt{end} after"

    span = drawing._find_span(page, f"{start}f=fc+(f0-fc)e-kt{end}", 0.0)

    assert span == (page.index(start), page.index(end) + len(end) - 1)


def test_a_slide_picture_shows_the_slides_words(course, tmp_path: Path):
    library, hydrology = course
    import_into(library, hydrology.id, write_deck(tmp_path / "recession.pptx"))
    [document] = library.list_documents(hydrology.id)
    picture = library.page_picture(document.id, 1)
    assert picture is not None

    slide = decoded(picture.image).convert("L")
    text_band = slide.crop((0, round(slide.height * 0.1), slide.width, round(slide.height * 0.3)))
    margin = slide.crop((0, 0, slide.width, round(slide.height * 0.05)))

    assert text_band.getextrema()[0] < 100
    assert margin.getextrema() == (255, 255)


def drawn_slide(path: Path) -> Image.Image:
    drawn = drawing.draw_pages(path.read_bytes(), ".pptx", [1])
    return decoded(drawn.pictures[0].image).convert("RGB")


def near(found: tuple[int, int, int], wanted: tuple[int, int, int]) -> bool:
    return max(abs(a - b) for a, b in zip(found, wanted, strict=True)) <= 8


def at_inches(slide: Image.Image, x: float, y: float) -> tuple[int, int, int]:
    scale = slide.width / 10
    return slide.getpixel((round(x * scale), round(y * scale)))


def test_a_slide_draws_its_shapes_as_they_are_and_leaves_out_ones_it_cannot_draw(tmp_path: Path):
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    oval = slide.shapes.add_shape(MSO_SHAPE.OVAL, Inches(1), Inches(1), Inches(3), Inches(2))
    arrow = slide.shapes.add_shape(
        MSO_SHAPE.RIGHT_ARROW, Inches(5), Inches(1), Inches(4), Inches(2)
    )
    for shape in (oval, arrow):
        shape.fill.solid()
        shape.fill.fore_color.rgb = RGBColor(200, 30, 30)
    deck.save(tmp_path / "shapes.pptx")

    picture = drawn_slide(tmp_path / "shapes.pptx")

    assert near(at_inches(picture, 2.5, 2.0), (200, 30, 30))
    assert near(at_inches(picture, 1.05, 1.05), (255, 255, 255))
    assert near(at_inches(picture, 7.0, 2.0), (255, 255, 255))


def test_a_slide_leaves_out_a_freeform_shape_instead_of_boxing_it(tmp_path: Path):
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    wave = slide.shapes.build_freeform(Inches(1), Inches(1))
    wave.add_line_segments([(Inches(5), Inches(1)), (Inches(1), Inches(4))])
    shape = wave.convert_to_shape()
    shape.fill.solid()
    shape.fill.fore_color.rgb = RGBColor(20, 90, 160)
    deck.save(tmp_path / "freeform.pptx")

    picture = drawn_slide(tmp_path / "freeform.pptx")

    assert near(at_inches(picture, 4.5, 3.5), (255, 255, 255))


def test_a_slide_takes_its_background_from_the_template_it_uses(tmp_path: Path):
    deck = Presentation()
    layout = deck.slide_layouts[6]
    layout.background.fill.solid()
    layout.background.fill.fore_color.rgb = RGBColor(18, 52, 86)
    deck.slides.add_slide(layout)
    deck.save(tmp_path / "template.pptx")

    assert near(at_inches(drawn_slide(tmp_path / "template.pptx"), 5.0, 3.5), (18, 52, 86))


RED, GREEN, WHITE = (200, 30, 30), (30, 140, 60), (255, 255, 255)


def red_and_green() -> io.BytesIO:
    figure = Image.new("RGB", (200, 100), RED)
    figure.paste(GREEN, (100, 0, 200, 100))
    out = io.BytesIO()
    figure.save(out, "PNG")
    out.seek(0)
    return out


def drawn_with(path: Path, layout: int, add: Callable[..., None]) -> Image.Image:
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[layout])
    add(slide)
    deck.save(path)
    return drawn_slide(path)


def filled(shape, colour: tuple[int, int, int]) -> None:
    shape.fill.solid()
    shape.fill.fore_color.rgb = RGBColor(*colour)


def test_a_slide_draws_an_image(tmp_path: Path):
    def add(slide) -> None:
        slide.shapes.add_picture(red_and_green(), Inches(1), Inches(1), Inches(8), Inches(4))

    picture = drawn_with(tmp_path / "image.pptx", 6, add)

    assert near(at_inches(picture, 3, 3), RED)
    assert near(at_inches(picture, 7, 3), GREEN)
    assert near(at_inches(picture, 9.5, 3), WHITE)


def test_a_slide_draws_an_image_put_in_a_picture_placeholder(tmp_path: Path):
    def add(slide) -> None:
        slide.placeholders[1].insert_picture(red_and_green())

    picture = drawn_with(tmp_path / "placeholder.pptx", 8, add)

    assert near(at_inches(picture, 3, 3), RED)
    assert near(at_inches(picture, 7, 3), GREEN)


def test_a_slide_draws_an_image_put_in_its_content_placeholder(tmp_path: Path):
    """PowerPoint saves an image added to a slide's body as a picture holding the body's place."""

    def add(slide) -> None:
        body = slide.placeholders[1]._element
        image = slide.shapes.add_picture(
            red_and_green(), Inches(1), Inches(2), Inches(8), Inches(4)
        )
        image._element.nvPicPr.nvPr.append(body.ph)
        body.getparent().remove(body)

    picture = drawn_with(tmp_path / "content.pptx", 1, add)

    assert near(at_inches(picture, 3, 4), RED)
    assert near(at_inches(picture, 7, 4), GREEN)


def test_a_slide_draws_only_the_part_of_an_image_its_crop_keeps(tmp_path: Path):
    def add(slide) -> None:
        image = slide.shapes.add_picture(
            red_and_green(), Inches(1), Inches(1), Inches(8), Inches(4)
        )
        image.crop_left = 0.5

    picture = drawn_with(tmp_path / "cropped.pptx", 6, add)

    assert near(at_inches(picture, 1.5, 3), GREEN)
    assert near(at_inches(picture, 8.5, 3), GREEN)


def test_a_slide_leaves_the_space_a_crop_adds_around_an_image_empty(tmp_path: Path):
    def add(slide) -> None:
        image = slide.shapes.add_picture(
            red_and_green(), Inches(1), Inches(1), Inches(8), Inches(4)
        )
        image.crop_left = image.crop_right = -0.5
        image.crop_top, image.crop_bottom = -1, -2

    picture = drawn_with(tmp_path / "padded.pptx", 6, add)

    assert near(at_inches(picture, 2, 2.5), WHITE)
    assert near(at_inches(picture, 4, 2.5), RED)
    assert near(at_inches(picture, 6, 2.5), GREEN)
    assert near(at_inches(picture, 8, 2.5), WHITE)
    assert near(at_inches(picture, 4, 1.8), WHITE)
    assert near(at_inches(picture, 4, 3.2), WHITE)


def test_a_slide_marks_the_place_of_an_image_whose_crop_keeps_less_than_a_pixel(tmp_path: Path):
    def add(slide) -> None:
        image = slide.shapes.add_picture(
            red_and_green(), Inches(1), Inches(1), Inches(8), Inches(4)
        )
        image.crop_left = image.crop_right = 0.499

    picture = drawn_with(tmp_path / "sliver.pptx", 6, add)

    assert near(at_inches(picture, 2, 2), (244, 244, 244))


def test_a_slide_draws_a_group_where_it_was_moved_and_stretched_to(tmp_path: Path):
    def add(slide) -> None:
        group = slide.shapes.add_group_shape()
        for left, colour in ((1, RED), (2, GREEN)):
            child = group.shapes.add_shape(
                MSO_SHAPE.RECTANGLE, Inches(left), Inches(1), Inches(1), Inches(1)
            )
            filled(child, colour)
        group.left, group.top = Inches(4), Inches(3)
        group.width, group.height = Inches(4), Inches(2)

    picture = drawn_with(tmp_path / "group.pptx", 6, add)

    assert near(at_inches(picture, 5.7, 4.7), RED)
    assert near(at_inches(picture, 7.7, 4.7), GREEN)
    assert near(at_inches(picture, 1.5, 1.5), WHITE)


def test_a_slide_draws_a_tables_filled_cell(tmp_path: Path):
    def add(slide) -> None:
        table = slide.shapes.add_table(2, 2, Inches(1), Inches(1), Inches(8), Inches(4)).table
        filled(table.cell(1, 1), GREEN)

    picture = drawn_with(tmp_path / "table.pptx", 6, add)

    assert near(at_inches(picture, 8, 4), GREEN)
    assert not near(at_inches(picture, 4, 4), GREEN)


def test_a_slide_draws_a_merged_cell_over_every_column_and_row_it_covers(tmp_path: Path):
    def add(slide) -> None:
        table = slide.shapes.add_table(4, 4, Inches(1), Inches(1), Inches(8), Inches(4)).table
        table.cell(0, 0).merge(table.cell(0, 3))
        table.cell(1, 0).merge(table.cell(2, 0))
        filled(table.cell(0, 0), RED)
        filled(table.cell(1, 0), GREEN)

    picture = drawn_with(tmp_path / "merged.pptx", 6, add)

    assert near(at_inches(picture, 8.5, 1.5), RED)
    assert near(at_inches(picture, 2, 3.5), GREEN)
    assert not near(at_inches(picture, 8.5, 2.5), RED)
    assert not near(at_inches(picture, 2, 4.5), GREEN)


def test_a_merge_that_runs_past_its_table_costs_the_table_none_of_its_cells(tmp_path: Path):
    def add(slide) -> None:
        table = slide.shapes.add_table(2, 2, Inches(1), Inches(1), Inches(8), Inches(4)).table
        merged = table.cell(0, 0)._tc
        merged.gridSpan = merged.rowSpan = 9
        filled(table.cell(1, 1), GREEN)

    picture = drawn_with(tmp_path / "past-its-table.pptx", 6, add)

    assert near(at_inches(picture, 8, 4), GREEN)


def test_a_slide_draws_a_connector(tmp_path: Path):
    def add(slide) -> None:
        line = slide.shapes.add_connector(
            MSO_CONNECTOR.STRAIGHT, Inches(1), Inches(1), Inches(9), Inches(5)
        ).line
        line.width = Inches(1 / 6)
        line.color.rgb = RGBColor(*RED)

    picture = drawn_with(tmp_path / "connector.pptx", 6, add)

    assert near(at_inches(picture, 5, 3), RED)
    assert near(at_inches(picture, 5, 2), WHITE)


def test_a_slide_draws_a_lightened_theme_colour(tmp_path: Path):
    def add(slide) -> None:
        shape = slide.shapes.add_shape(
            MSO_SHAPE.RECTANGLE, Inches(1), Inches(1), Inches(4), Inches(2)
        )
        shape.fill.solid()
        shape.fill.fore_color.theme_color = MSO_THEME_COLOR.TEXT_1
        shape.fill.fore_color.brightness = 0.5

    picture = drawn_with(tmp_path / "theme.pptx", 6, add)

    assert near(at_inches(picture, 3, 2), (128, 128, 128))


def test_a_slide_marks_the_place_of_a_chart(tmp_path: Path):
    def add(slide) -> None:
        data = CategoryChartData()
        data.categories = ["Spring", "Summer"]
        data.add_series("Discharge", (3, 1))
        slide.shapes.add_chart(
            XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(1), Inches(8), Inches(4), data
        )

    picture = drawn_with(tmp_path / "chart.pptx", 6, add)

    assert near(at_inches(picture, 2, 2), (244, 244, 244))
    label = picture.convert("L").crop((400, 250, 600, 350))
    assert label.getextrema()[0] < 160


def test_a_slide_draws_bullets_and_bold_words_for_a_body(tmp_path: Path):
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    body = slide.placeholders[1]
    body.text_frame.text = "Peak flow"
    deck.save(tmp_path / "bullets.pptx")
    plain = drawn_slide(tmp_path / "bullets.pptx")

    slide.placeholders[1].text_frame.paragraphs[0].runs[0].font.bold = True
    deck.save(tmp_path / "bold.pptx")
    bold = drawn_slide(tmp_path / "bold.pptx")

    left = body.left / 914_400
    margin = plain.crop((round((left + 0.05) * 100), 150, round((left + 0.35) * 100), 200))
    assert margin.convert("L").getextrema()[0] < 100
    assert sum(bold.convert("L").histogram()[:128]) > sum(plain.convert("L").histogram()[:128])


def saved_in_versions(shape, first: str = "") -> None:
    versions = etree.fromstring(
        '<mc:AlternateContent xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
        'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">'
        f'<mc:Choice Requires="p14">{first}</mc:Choice><mc:Fallback/></mc:AlternateContent>'
    )
    shape._element.addprevious(versions)
    versions[1 if first else 0].append(shape._element)


def test_a_slide_draws_a_text_box_and_a_line_saved_in_versions(tmp_path: Path):
    from pptx.enum.shapes import MSO_CONNECTOR

    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    box = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1))
    box.text_frame.text = "Discharge follows the gradient"
    line = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, 0, 0, Inches(9), Inches(5))
    line.line.color.rgb = RGBColor(200, 30, 30)
    deck.save(tmp_path / "plain.pptx")
    saved_in_versions(box)
    saved_in_versions(line)
    deck.save(tmp_path / "versions.pptx")

    picture = drawn_slide(tmp_path / "versions.pptx")

    assert picture.convert("L").getextrema()[0] < 100
    assert picture.tobytes() == drawn_slide(tmp_path / "plain.pptx").tobytes()


def test_a_slide_draws_only_the_words_of_a_shape_saved_without_a_geometry(tmp_path: Path):
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(1), Inches(1), Inches(8), Inches(1))
    shape.text_frame.paragraphs[0].add_run().text = "Recharge zone"
    shape.fill.background()
    shape.line.fill.background()
    deck.save(tmp_path / "words.pptx")
    shape.fill.solid()
    shape.fill.fore_color.rgb = RGBColor(200, 30, 30)
    shape._element.spPr.remove(shape._element.spPr.prstGeom)
    deck.save(tmp_path / "no-geometry.pptx")

    picture = drawn_slide(tmp_path / "no-geometry.pptx")

    assert picture.convert("L").getextrema()[0] < 100
    assert picture.tobytes() == drawn_slide(tmp_path / "words.pptx").tobytes()


@pytest.mark.parametrize(
    "first", ["<p:contentPart/>", '<n:new xmlns:n="urn:new"/>'], ids=["ink", "an unknown shape"]
)
def test_a_slide_draws_the_picture_kept_beside_what_it_cannot_read(tmp_path: Path, first: str):
    stroke = io.BytesIO()
    Image.new("RGB", (20, 20), (200, 30, 30)).save(stroke, "PNG")
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    kept = slide.shapes.add_picture(stroke, Inches(1), Inches(1), Inches(2), Inches(2))
    saved_in_versions(kept, first)
    deck.save(tmp_path / "kept.pptx")

    assert near(at_inches(drawn_slide(tmp_path / "kept.pptx"), 2.0, 2.0), (200, 30, 30))


def test_a_slide_boxes_a_newer_chart_instead_of_the_picture_kept_beside_it(tmp_path: Path):
    red = io.BytesIO()
    Image.new("RGB", (20, 20), (200, 30, 30)).save(red, "PNG")
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    place = (Inches(1), Inches(1), Inches(4), Inches(4))
    chart = slide.shapes.add_table(1, 1, *place)._element
    data = chart.graphic.graphicData
    data.set("uri", "http://schemas.microsoft.com/office/drawing/2014/chartex")
    data.remove(data.tbl)
    saved_in_versions(slide.shapes.add_picture(red, *place), etree.tostring(chart).decode())
    chart.getparent().remove(chart)
    deck.save(tmp_path / "chart.pptx")

    assert near(at_inches(drawn_slide(tmp_path / "chart.pptx"), 2.0, 2.0), (244, 244, 244))


def test_a_slide_draws_words_on_either_side_of_a_line_break_apart(tmp_path: Path):
    def drawn(name: str, title: str, body: str) -> bytes:
        deck = Presentation()
        slide = deck.slides.add_slide(deck.slide_layouts[1])
        slide.shapes.title.text_frame.text = title
        slide.placeholders[1].text_frame.text = body
        deck.save(tmp_path / name)
        return drawn_slide(tmp_path / name).tobytes()

    broken = drawn("break.pptx", "Peak\vflow", "Base\vflow\n\v\nEnd")

    assert broken == drawn("spaces.pptx", "Peak flow", "Base flow\n\nEnd")


def test_a_slide_draws_raised_and_lowered_characters_smaller_and_off_the_line(tmp_path: Path):
    def ink(baseline: int) -> tuple[int, int]:
        def add(slide) -> None:
            box = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1))
            paragraph = box.text_frame.paragraphs[0]
            paragraph.add_run().text = "."
            run = paragraph.add_run()
            run.text = "H"
            run.font.size = paragraph.runs[0].font.size = Pt(40)
            run._r.get_or_add_rPr().set("baseline", str(baseline))

        picture = drawn_with(tmp_path / f"script{baseline}.pptx", 6, add).convert("L")
        dark = picture.point(lambda shade: 255 if shade < 128 else 0).crop((125, 0, 1000, 600))
        found = dark.getbbox()
        assert found is not None
        return found[1], found[3]

    top, bottom = ink(0)
    raised_top, raised_bottom = ink(30000)
    lowered_top, lowered_bottom = ink(-25000)

    assert raised_bottom < bottom - 5
    assert lowered_top > top + 5
    assert lowered_bottom > bottom + 2
    assert raised_bottom - raised_top == pytest.approx(0.65 * (bottom - top), abs=2)


def test_a_slide_draws_an_equation_among_its_words(tmp_path: Path):
    def drawn(name: str, *pieces: str) -> bytes:
        deck = Presentation()
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        box = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1))
        paragraph = box.text_frame.paragraphs[0]
        for piece in pieces:
            if piece.startswith("<"):
                paragraph._p.append(etree.fromstring(piece))
            else:
                paragraph.add_run().text = piece
        deck.save(tmp_path / name)
        return drawn_slide(tmp_path / name).tobytes()

    equation = (
        '<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" '
        'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">'
        "<m:oMath>{}</m:oMath></a14:m>"
    )
    known = equation.format("<m:r><m:t>Q=KiA</m:t></m:r>")
    strange = equation.format("<m:new/>")

    assert drawn("known.pptx", "Flow ", known, " here") == drawn("a.pptx", "Flow Q = KiA here")
    assert drawn("strange.pptx", "Flow ", strange, " here") == drawn(
        "b.pptx", "Flow [equation] here"
    )


def test_a_raised_number_costs_a_pdf_passage_none_of_its_marks(tmp_path: Path):
    path = write_lines(tmp_path / "plain.pdf", "about 10-15 m wide")

    [plain, raised] = [
        drawing.draw_pages(
            path.read_bytes(), ".pdf", [1], [drawing.WantedPassage(1, 1, 0, words)]
        ).marks
        for words in ("about 10-15 m wide", "about 10⁻¹⁵ m wide")
    ]

    assert len(plain[1]) == 1
    assert raised == plain


def test_the_source_reply_carries_the_picture_and_the_marks(tmp_path: Path):
    path = tmp_path / "lib.sqlite3"
    with Library(path) as library:
        hydrology = library.create_class("Hydrology")
        import_into(library, hydrology.id, write_pdf(tmp_path / "gauge-log.pdf"))
        import_into(library, hydrology.id, write_deck(tmp_path / "recession.pptx"))
        _, second, _ = passages_of(library, hydrology.id, "gauge-log.pdf")
        [slide] = passages_of(library, hydrology.id, "recession.pptx")[:1]
        stored = marks_of(library, hydrology.id, second)
    request = asker(path)

    page = request("source", **{"class": "Hydrology"}, passage=second)["result"]["picture"]
    slide_reply = request("source", **{"class": "Hydrology"}, passage=slide)["result"]["picture"]

    assert page["mime"] == "image/webp"
    assert decoded(base64.b64decode(page["data"])).size == (page["width"], page["height"])
    assert page["marks"] == [[box.x0, box.y0, box.x1, box.y1] for box in stored]
    assert len(page["marks"]) == 25
    assert slide_reply["marks"] == []
    assert slide_reply["width"] == drawing.PICTURE_WIDTH


class _UsageV4(ctypes.Structure):
    # struct rusage_info_v4 in macOS's <sys/resource.h>: 35 counters after the uuid, of which
    # ri_user_time and ri_system_time are the first two and ri_runnable_time the last.
    _fields_ = [("uuid", ctypes.c_uint8 * 16), ("counters", ctypes.c_uint64 * 35)]


class _Timebase(ctypes.Structure):
    _fields_ = [("numer", ctypes.c_uint32), ("denom", ctypes.c_uint32)]


def seconds_waiting_for_a_processor() -> float:
    """About how long this process has been ready to run with no processor free for it, so far.

    macOS counts the time a process is runnable, which includes the time it runs, so the time it
    ran is taken off. Its counters are in Mach ticks, not nanoseconds. It brings a thread's
    runnable time up to date only when the thread is switched in, wakes or ends its 10 ms time
    slice, while the time run is current, so a reading can fall short by up to one slice.

    Linux counts the wait itself, in nanoseconds, for each thread: CI's Linux check runs several
    tests at once, so this one can wait there too.
    """
    if sys.platform != "darwin":
        threads = Path("/proc/self/task").glob("*/schedstat")
        return sum(int(each.read_text().split()[1]) for each in threads) / 1e9
    system = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
    usage, timebase = _UsageV4(), _Timebase()
    if system.proc_pid_rusage(os.getpid(), RUSAGE_INFO_V4, ctypes.byref(usage)) != 0:
        raise OSError("proc_pid_rusage could not read this process's usage")
    system.mach_timebase_info(ctypes.byref(timebase))
    user, kernel, runnable = usage.counters[0], usage.counters[1], usage.counters[34]
    return (runnable - user - kernel) * timebase.numer / timebase.denom / 1e9


def test_the_source_opens_in_under_150_ms(tmp_path: Path):
    path = tmp_path / "lib.sqlite3"
    with Library(path) as library:
        hydrology = library.create_class("Hydrology")
        import_into(library, hydrology.id, write_pdf(tmp_path / "gauge-log.pdf", pages=20))
        cited = passages_of(library, hydrology.id, "gauge-log.pdf")
    request = asker(path)
    request("list")

    # A busy Mac can keep a ready opening queued for a free processor for over half a second,
    # which says nothing about the code, so that queue time is taken off. Time spent working,
    # sleeping, or waiting on a lock or the disk still counts. The queue is read outside the clock
    # and for the whole process, so a wait at the edges or by another thread makes an opening look
    # faster. Each reading can lag by one 10 ms time slice, so an opening can also read up to about
    # 10 ms slower than its own time: openings take about 5 ms, well inside the 150 ms bound.
    times = []
    for passage in cited[::3]:
        queued = seconds_waiting_for_a_processor()
        started = time.perf_counter()
        reply = request("source", **{"class": "Hydrology"}, passage=passage)
        elapsed = time.perf_counter() - started
        times.append(elapsed - (seconds_waiting_for_a_processor() - queued))
        assert reply["ok"] and reply["result"]["picture"] is not None

    assert statistics.median(times) < 0.150
    assert max(times) < 0.150


@pytest.mark.usefixtures("draws_here")
def test_a_file_whose_pictures_will_not_draw_still_imports(
    course, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    library, hydrology = course

    def broken(*_: object, **__: object):
        raise RuntimeError("PDFium could not draw this")

    monkeypatch.setattr(drawing, "draw_pages", broken)
    imported = import_into(library, hydrology.id, write_pdf(tmp_path / "gauge-log.pdf"))

    assert isinstance(imported, importer.Imported)
    [document] = library.list_documents(hydrology.id)
    assert library.document_pages(hydrology.id, document.id)[0].text.startswith("line0word0")
    assert library.page_picture(document.id, 1) is None
    assert library.picture_state(document.id) == "unavailable"
    assert pictures.fill_some(library) == 0


@pytest.mark.usefixtures("draws_here")
def test_one_page_that_will_not_draw_does_not_cost_the_others(
    course, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    library, hydrology = course
    real = drawing._picture

    def refuse_second_page(number: int, image):
        if number == 2:
            raise RuntimeError("page 2 is damaged")
        return real(number, image)

    monkeypatch.setattr(drawing, "_picture", refuse_second_page)
    import_into(library, hydrology.id, write_pdf(tmp_path / "gauge-log.pdf", pages=3))
    [document] = library.list_documents(hydrology.id)

    assert [library.page_picture(document.id, n) is not None for n in (1, 2, 3)] == [
        True,
        False,
        True,
    ]
    assert library.pages_without_pictures(document.id) == []
    assert library.picture_state(document.id) == "drawn"


def test_a_deck_leaves_memory_after_each_step_of_drawing_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    """python-pptx's objects refer to each other, so a deck opened for one step stays in memory,
    with every image in it, until Python collects such loops. Collecting is off here so that only
    the drawing itself can let the deck go."""
    deck = write_deck(tmp_path / "recession.pptx").read_bytes()
    real = drawing.Presentation
    opened: list[weakref.ref] = []

    def open_deck(source: io.BytesIO):
        presentation = real(source)
        opened.append(weakref.ref(presentation.part.package))
        return presentation

    monkeypatch.setattr(drawing, "Presentation", open_deck)
    gc.disable()
    try:
        for slide in (1, 2):
            assert len(drawing.draw_pages(deck, ".pptx", [slide]).pictures) == 1
            assert [each() for each in opened] == [None] * slide
    finally:
        gc.enable()


@pytest.mark.parametrize("kind", ["pdf", "pptx"])
def test_pictures_are_the_same_when_no_thread_can_start(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, kind: str
):
    file = (
        write_pdf(tmp_path / "long.pdf", pages=6)
        if kind == "pdf"
        else write_deck(tmp_path / "long.pptx")
    )
    count = 6 if kind == "pdf" else len(Presentation(str(file)).slides)
    pages = range(1, count + 1)
    usual = drawing.draw_pages(file.read_bytes(), f".{kind}", pages)

    def cannot_start(_: threading.Thread) -> None:
        raise RuntimeError("can't start new thread")

    monkeypatch.setattr(threading.Thread, "start", cannot_start)
    alone = drawing.draw_pages(file.read_bytes(), f".{kind}", pages)

    assert [each.page_or_slide for each in usual.pictures] == list(pages)
    assert alone == usual


def test_only_a_few_drawn_pages_wait_to_be_packed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    drawn = packed = most = 0
    counting = threading.Lock()
    pack, render = drawing._picture, drawing.pdfium.PdfPage.render

    def counted_pack(*given):
        nonlocal packed
        made = pack(*given)
        with counting:
            packed += 1
        return made

    def counted_render(*given, **named):
        nonlocal drawn, most
        with counting:
            drawn += 1
            most = max(most, drawn - packed)
        return render(*given, **named)

    monkeypatch.setattr(drawing, "_picture", counted_pack)
    monkeypatch.setattr(drawing.pdfium.PdfPage, "render", counted_render)
    file = write_pdf(tmp_path / "long.pdf", pages=30)
    made = drawing.draw_pages(file.read_bytes(), ".pdf", range(1, 31))

    assert len(made.pictures) == 30
    assert most <= drawing.MOST_PACKED_AT_ONCE


@pytest.mark.usefixtures("draws_here")
def test_a_page_whose_passages_cannot_be_placed_keeps_its_picture_without_a_mark(
    course, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    library, hydrology = course

    def cannot_place(*_: object, **__: object):
        raise RuntimeError("the page's text could not be read")

    monkeypatch.setattr(drawing, "_place_on_page", cannot_place)
    import_into(library, hydrology.id, write_pdf(tmp_path / "gauge-log.pdf"))
    [document] = library.list_documents(hydrology.id)

    assert library.page_picture(document.id, 1) is not None
    assert (
        marks_of(library, hydrology.id, passages_of(library, hydrology.id, "gauge-log.pdf")[0])
        == []
    )


def older_library(
    path: Path,
    monkeypatch: pytest.MonkeyPatch,
    files: list[Path],
    also: Callable[[Library, str], None] | None = None,
) -> None:
    with monkeypatch.context() as before:
        before.setattr(schema, "VERSION", 5)
        later = (
            *schema.PICTURES,
            *schema.REVIEW,
            schema.WORKED_EXAMPLES,
            schema.CONVERSATION_TITLES,
            schema.MADE_UP_CITES_NOTHING,
        )
        before.setattr(schema, "STATEMENTS", tuple(s for s in schema.STATEMENTS if s not in later))
        before.setattr(schema, "UPGRADES", {})
        with Library(path) as old:
            hydrology = old.create_class("Hydrology")
            for file in files:
                assert isinstance(import_into(old, hydrology.id, file), importer.Imported)
            if also is not None:
                also(old, hydrology.id)
    connection = sqlite3.connect(path)
    try:
        connection.execute("DROP TABLE document_added")
        connection.execute("DROP TABLE message_files")
        connection.execute("DROP TABLE notes_passages")
        connection.execute("DROP TABLE earlier_passages")
        connection.commit()
    finally:
        connection.close()
    undo_version_13(path)


def test_a_library_from_before_pictures_is_filled_in_and_filling_again_does_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    older_library(
        path,
        monkeypatch,
        [write_pdf(tmp_path / "gauge-log.pdf", pages=3), write_deck(tmp_path / "d.pptx")],
    )

    with Library(path) as library:
        assert library.upgraded is not None
        assert library.documents_to_draw() == 2
        steps = 0
        while pictures.fill_some(library):
            steps += 1
            assert steps < 10
        assert library.documents_to_draw() == 0
        documents = library.list_documents(library.list_classes()[0].id)
        counts = {
            d.filename: [
                library.page_picture(d.id, n) is not None for n in range(1, d.page_count + 1)
            ]
            for d in documents
        }
        marks = library._connection.execute("SELECT count(*) FROM passage_marks").fetchone()[0]
        before = library._connection.execute(
            "SELECT count(*), sum(length(image)) FROM page_pictures"
        ).fetchone()

        assert pictures.fill_some(library) == 0
        assert (
            library._connection.execute(
                "SELECT count(*), sum(length(image)) FROM page_pictures"
            ).fetchone()
            == before
        )

    assert counts == {"d.pptx": [True, True], "gauge-log.pdf": [True, True, True]}
    assert marks > 0


def test_a_long_document_is_filled_a_few_dozen_pages_at_a_time(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    pages = pictures.PAGES_PER_STEP + 5
    older_library(path, monkeypatch, [write_pdf(tmp_path / "long.pdf", pages=pages, lines=2)])

    with Library(path) as library:
        [document] = library.list_documents(library.list_classes()[0].id)
        assert pictures.fill_some(library) == 1
        assert len(library.pages_without_pictures(document.id)) == 5
        assert pictures.fill_some(library) == 0
        assert library.pages_without_pictures(document.id) == []


def test_a_file_that_cannot_be_drawn_is_set_aside_and_the_rest_are_filled(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"

    def damaged(old: Library, class_id: str) -> None:
        old.save_document(
            class_id,
            "damaged.pdf",
            b"%PDF-1.7 not really a pdf",
            1,
            [drawing_unit("damaged.pdf")],
        )

    older_library(path, monkeypatch, [write_deck(tmp_path / "d.pptx")], also=damaged)

    with Library(path) as library:
        while pictures.fill_some(library):
            pass
        states = dict(
            library._connection.execute(
                "SELECT filename, state FROM documents JOIN document_pictures "
                "ON document_id = documents.id"
            ).fetchall()
        )

    assert states == {"d.pptx": "drawn", "damaged.pdf": "unavailable"}


def drawing_unit(filename: str):
    from gct.ingest.parse import ParsedUnit

    return ParsedUnit(text="Base flow is fed by groundwater.", file=filename, page_or_slide=1)


def test_a_source_opened_before_the_fill_reaches_it_is_drawn_on_the_spot(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    older_library(path, monkeypatch, [write_pdf(tmp_path / "gauge-log.pdf", pages=2)])
    with Library(path) as library:
        [hydrology] = library.list_classes()
        _, second, _ = passages_of(library, hydrology.id, "gauge-log.pdf")[:3]
        assert library.documents_to_draw() == 1

    reply = asker(path)("source", **{"class": "Hydrology"}, passage=second)

    assert reply["ok"]
    assert reply["result"]["picture"]["marks"]
    assert reply["result"]["picture"]["width"] == drawing.PICTURE_WIDTH


def test_a_question_about_a_page_of_an_older_library_sends_its_picture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    older_library(path, monkeypatch, [write_deck(tmp_path / "recession.pptx")])
    sent = []

    class Keeps(StandInGeneration):
        def generate(self, messages):
            sent.append(messages[-1])
            return super().generate(messages)

    with Library(path) as library:
        [hydrology] = library.list_classes()
        assert library.documents_to_draw() == 1
        question = "What does slide 2 of recession.pptx say about recession curves?"
        asked = ask(library, hydrology.id, question, generator=Keeps(), load_model=no_search_model)
        [document] = library.list_documents(hydrology.id)
        drawn = library.page_picture(document.id, 2)

    assert asked.result.state is GrounderState.GROUNDED
    assert drawn is not None
    assert [each.webp for each in sent[0]["pictures"]] == [drawn.image]


def test_the_helper_fills_a_library_a_step_at_a_time_and_says_how_many_documents_remain(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    older_library(
        path,
        monkeypatch,
        [
            write_pdf(tmp_path / "a.pdf"),
            write_pdf(tmp_path / "b.pdf", pages=2),
            write_pdf(tmp_path / "c.pdf", lines=59),
        ],
    )

    class Reader:
        def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
            return np.zeros((len(texts), DIMENSIONS), dtype=np.float32)

    monkeypatch.setattr(meaning.prepare_some, "__defaults__", (Reader,))
    request = asker(path)

    remaining = [request("pictures")["result"]["remaining"] for _ in range(4)]

    assert remaining == [2, 1, 1, 0], "the last 1 is for passages not ready to search yet"


def test_reading_a_file_and_drawing_its_pages_uses_no_network(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, seen_apart
):
    def forbidden(*_: object, **__: object):
        raise AssertionError("the picture code reached for the network")

    monkeypatch.setattr(socket.socket, "connect", forbidden)
    monkeypatch.setattr(socket, "getaddrinfo", forbidden)
    path = tmp_path / "lib.sqlite3"
    with Library(path) as library:
        hydrology = library.create_class("Hydrology")
        import_into(library, hydrology.id, write_pdf(tmp_path / "gauge-log.pdf"))
        import_into(library, hydrology.id, write_deck(tmp_path / "d.pptx"))
        cited = passages_of(library, hydrology.id, "gauge-log.pdf")[0]

    shown = asker(path)("source", **{"class": "Hydrology"}, passage=cited)

    assert shown["result"]["picture"] is not None
    seen = seen_apart()
    assert seen.network == []
    assert seen.programs == []


def test_a_line_placed_off_the_page_gets_no_box_and_costs_the_page_nothing(course, tmp_path: Path):
    library, hydrology = course
    pdf = canvas.Canvas(str(tmp_path / "overflow.pdf"), pagesize=(PAGE_WIDTH_POINTS, 792))
    pdf.setFont("Helvetica", 8)
    pdf.drawString(72, 700, "Base flow is groundwater feeding a river")
    pdf.drawString(PAGE_WIDTH_POINTS, 680, "edge words start exactly on the page edge")
    pdf.drawString(PAGE_WIDTH_POINTS + 300, 660, "beyond words sit wholly outside the page")
    pdf.showPage()
    pdf.save()

    import_into(library, hydrology.id, tmp_path / "overflow.pdf")
    [document] = library.list_documents(hydrology.id)
    [passage] = passages_of(library, hydrology.id, "overflow.pdf")

    assert library.page_picture(document.id, 1) is not None
    assert library.picture_state(document.id) == "drawn"
    boxes = marks_of(library, hydrology.id, passage)
    assert len(boxes) == 1
    assert boxes[0].y0 == pytest.approx((792 - 700 - 6) / 792, abs=0.005)


def test_a_source_still_opens_as_text_when_its_picture_cannot_be_kept(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    older_library(path, monkeypatch, [write_pdf(tmp_path / "gauge-log.pdf")])
    with Library(path) as library:
        [hydrology] = library.list_classes()
        [first, *_] = passages_of(library, hydrology.id, "gauge-log.pdf")

    def disk_full(*_: object, **__: object):
        raise LibraryError("The page pictures were not saved: the disk is full.")

    monkeypatch.setattr(Library, "save_pictures", disk_full)
    reply = asker(path)("source", **{"class": "Hydrology"}, passage=first)

    assert reply["ok"]
    assert reply["result"]["picture"] is None
    assert reply["result"]["marked"].startswith("line0word0")


def test_a_fill_that_cannot_save_moves_past_the_pages_instead_of_failing_every_start(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    older_library(path, monkeypatch, [write_pdf(tmp_path / "gauge-log.pdf", pages=2)])
    real = Library.save_pictures

    def refuse_pictures(self, document_id, pictures_, marks, *, state, skipped=()):
        if pictures_:
            raise LibraryError("The page pictures were not saved: the disk is busy.")
        return real(self, document_id, pictures_, marks, state=state, skipped=skipped)

    monkeypatch.setattr(Library, "save_pictures", refuse_pictures)
    with Library(path) as library:
        steps = 0
        while pictures.fill_some(library):
            steps += 1
            assert steps < 5
        [document] = library.list_documents(library.list_classes()[0].id)
        assert library.pages_without_pictures(document.id) == []


def all_drawn(library: Library, class_id: str) -> bool:
    while pictures.fill_some(library):
        pass
    [document] = library.list_documents(class_id)
    pages = range(1, document.page_count + 1)
    return all(library.page_picture(document.id, page) is not None for page in pages)


@pytest.mark.usefixtures("draws_here")
def test_a_disk_that_fills_while_pages_are_drawn_costs_no_page_its_picture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    pages = pictures.PAGES_PER_STEP + 3
    pdf = write_pdf(tmp_path / "long.pdf", pages=pages, lines=2)
    real = drawing.draw_pages

    with Library(path) as library:
        hydrology = library.create_class("Hydrology")

        def draw_as_the_disk_fills(*args):
            [used] = library._connection.execute("PRAGMA page_count").fetchone()
            library._connection.execute(f"PRAGMA max_page_count = {used + 1}")
            return real(*args)

        monkeypatch.setattr(drawing, "draw_pages", draw_as_the_disk_fills)
        assert isinstance(import_into(library, hydrology.id, pdf), importer.Imported)
        with pytest.raises(LibraryError, match="the disk is full"):
            pictures.fill_some(library)
        [document] = library.list_documents(hydrology.id)
        assert len(library.pages_without_pictures(document.id)) == pages

    monkeypatch.setattr(drawing, "draw_pages", real)
    with Library(path) as library:
        assert all_drawn(library, hydrology.id)


@pytest.mark.parametrize("step", ["original", "save_pictures"])
def test_another_window_holding_the_library_costs_no_page_its_picture(
    step: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    pdf = write_pdf(tmp_path / "gauge-log.pdf", pages=2)
    real = getattr(Library, step)

    def while_another_window_writes(self, *args, **kwargs):
        monkeypatch.setattr(Library, step, real)
        other_window = sqlite3.connect(path, isolation_level=None)
        try:
            other_window.execute("BEGIN EXCLUSIVE")
            return real(self, *args, **kwargs)
        finally:
            other_window.close()

    with Library(path, timeout=0.01) as library:
        hydrology = library.create_class("Hydrology")
        monkeypatch.setattr(Library, step, while_another_window_writes)
        assert isinstance(import_into(library, hydrology.id, pdf), importer.Imported)
        assert getattr(Library, step) is real

        assert all_drawn(library, hydrology.id)


def test_a_file_whose_picture_the_library_always_refuses_does_not_hold_up_the_next_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    files = [write_pdf(tmp_path / "refused.pdf"), write_pdf(tmp_path / "next.pdf", lines=2)]
    older_library(path, monkeypatch, files)

    with Library(path) as library:
        [hydrology] = library.list_classes()
        ids = {each.filename: each.id for each in library.list_documents(hydrology.id)}
        library._connection.execute(
            "CREATE TEMP TRIGGER refuse BEFORE INSERT ON page_pictures WHEN NEW.document_id = "
            f"'{ids['refused.pdf']}' BEGIN SELECT RAISE(ABORT, 'refused'); END"
        )
        remaining = [pictures.fill_some(library) for _ in range(4)]

        assert remaining[-1] == 0
        assert library.page_picture(ids["refused.pdf"], 1) is None
        assert library.page_picture(ids["next.pdf"], 1) is not None


def test_a_fill_that_cannot_save_anything_stops_instead_of_redrawing_forever(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    path = tmp_path / "lib.sqlite3"
    older_library(path, monkeypatch, [write_pdf(tmp_path / "gauge-log.pdf", pages=2)])

    def refuse_everything(self, document_id, pictures_, marks, *, state, skipped=()):
        raise LibraryError("The page pictures were not saved: the library is read-only.")

    monkeypatch.setattr(Library, "save_pictures", refuse_everything)
    with Library(path) as library, pytest.raises(LibraryError):
        pictures.fill_some(library)


def test_a_new_file_is_drawn_and_saved_a_few_pages_at_a_time(
    course, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    library, hydrology = course
    saved: list[int] = []
    real = Library.save_pictures

    def counting(self, document_id, pictures_, marks, *, state, skipped=()):
        saved.append(len(pictures_))
        return real(self, document_id, pictures_, marks, state=state, skipped=skipped)

    monkeypatch.setattr(Library, "save_pictures", counting)
    pages = 2 * pictures.PAGES_PER_STEP + 3
    import_into(library, hydrology.id, write_pdf(tmp_path / "long.pdf", pages=pages, lines=2))

    assert [count for count in saved if count] == [pictures.PAGES_PER_STEP] * 2 + [3]
