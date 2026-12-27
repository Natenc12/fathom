"""Unit tests for `gct.ingest.parse` - pure, no DB / API key needed.

Covers the honor-point ① contract: PDF/PPTX happy paths, per-page/slide unit
boundaries (never-span, ADR 0019), provenance stamping, and each terminal-failure
case (ADR 0020).
"""

from __future__ import annotations

import base64
import dataclasses
import gc
import re
import struct
import time
import tracemalloc
import weakref
import zipfile
import zlib

import pypdf
import pypdfium2 as pdfium
import pytest
from lxml import etree
from pypdf import PdfReader, PdfWriter, get_configuration
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    IndirectObject,
    NameObject,
    NullObject,
    NumberObject,
)

import gct.ingest.parse as parse_mod
from gct.ingest import apart
from gct.ingest.parse import ParsedUnit, ParseError, _slide_notes, parse_file


class TestPdfHappyPath:
    def test_one_unit_per_page_with_text(self, pdf_factory):
        path = pdf_factory("lecture.pdf", ["Page one content", "Page two content"])

        units = parse_file(path)

        assert [u.page_or_slide for u in units] == [1, 2]
        assert "Page one content" in units[0].text
        assert "Page two content" in units[1].text

    def test_a_unit_carries_only_text_and_provenance(self):
        assert [f.name for f in dataclasses.fields(ParsedUnit)] == ["text", "file", "page_or_slide"]

    def test_units_are_frozen_parsed_units(self, pdf_factory):
        path = pdf_factory("lecture.pdf", ["Some text"])

        [unit] = parse_file(path)

        assert isinstance(unit, ParsedUnit)
        with pytest.raises(AttributeError):
            unit.text = "mutated"  # frozen dataclass - provenance can't drift post-parse

    def test_provenance_stamped_on_every_unit(self, pdf_factory):
        path = pdf_factory("lecture-3.pdf", ["Alpha", "Beta"])

        units = parse_file(path)

        assert all(u.file == "lecture-3.pdf" for u in units)

    def test_blank_page_skipped_without_renumbering_survivors(self, pdf_factory):
        path = pdf_factory("deck.pdf", ["First", None, "Third"])

        units = parse_file(path)

        assert [u.page_or_slide for u in units] == [1, 3]

    @pytest.mark.parametrize("nested", [False, True])
    @pytest.mark.parametrize("found_there", ["nothing", "null", "a number", "an empty page"])
    def test_a_page_that_cannot_be_found_keeps_its_number_as_it_does_where_pages_are_drawn(
        self, pdf_factory, found_there, nested
    ):
        path = pdf_factory("damaged.pdf", ["First", "Second", "Fourth"])
        _lose_third_page(path, found_there, nested)
        counted = []

        units = parse_file(path, read=lambda number, total: counted.append((number, total)))

        assert [(u.page_or_slide, u.text.strip()) for u in units] == [
            (1, "First"),
            (2, "Second"),
            (3, ""),
            (4, "Fourth"),
        ]
        assert [u.page_or_slide for u in units if u.unreadable] == [3]
        assert counted == [(1, 4), (2, 4), (4, 4)]
        with pdfium.PdfDocument(path) as drawn:
            assert len(drawn) == 4
            for unit in units:
                if unit.unreadable:
                    continue
                text = drawn[unit.page_or_slide - 1].get_textpage().get_text_range()
                assert text.strip() == unit.text.strip()

    @pytest.mark.parametrize("part", ["Page", "Contents"])
    @pytest.mark.parametrize("lost", [1, 2, 3])
    def test_a_page_under_a_hole_in_the_file_never_gets_the_words_of_the_next_one(
        self, pdf_factory, lost, part
    ):
        path = pdf_factory("damaged.pdf", ["First", "Second", "Third"])
        page = PdfReader(path).pages[lost - 1]
        _lose_object(path, page.indirect_reference if part == "Page" else page.raw_get("/Contents"))

        units = parse_file(path)

        assert [(u.page_or_slide, u.text.strip()) for u in units] == [
            (number, "" if number == lost else text)
            for number, text in enumerate(["First", "Second", "Third"], start=1)
        ]

    def test_a_hole_that_reaches_into_the_next_page_does_not_hide_whose_words_those_are(
        self, pdf_factory
    ):
        path = pdf_factory("damaged.pdf", ["First", "Second", "Third"])
        _, second, third = (page.raw_get("/Contents") for page in PdfReader(path).pages)
        assert third.idnum == second.idnum + 1 == 11
        _lose_object(path, second, into_the_next=1)

        units = parse_file(path)

        assert [u.text.strip() for u in units] == ["First", "", "Third"]

    def test_a_pdf_with_a_hole_where_its_list_of_pages_was_is_unparseable(self, pdf_factory):
        path = pdf_factory("damaged.pdf", ["First", "Second"])
        _lose_object(path, PdfReader(path).root_object.raw_get("/Pages"))

        with pytest.raises(ParseError) as caught:
            parse_file(path)

        assert caught.value.reason == "unparseable"

    def test_a_hole_where_an_earlier_version_of_an_object_was_costs_nothing(self, tmp_path):
        path = _pdf_with_compressed_page(tmp_path / "lecture.pdf", 1000)
        pages = PdfReader(path).root_object.raw_get("/Pages")
        _lose_object(_pack_page_list(path, 1000), pages)

        [unit] = parse_file(path)

        assert "Visible fact" in unit.text

    def test_a_file_that_counts_too_many_pages_but_lost_none_names_none(self, pdf_factory):
        path = _lose_pages_after(pdf_factory("lecture.pdf", ["First", "Second"]), 0, 9)

        units = parse_file(path)

        assert [(u.page_or_slide, u.text.strip()) for u in units] == [(1, "First"), (2, "Second")]

    @pytest.mark.parametrize(
        ("listed", "unreadable"),
        [(2, []), (3, [3]), (5, [3, 4, 5]), (10_000_000, [3])],
        ids=["not counted", "counted", "a lost part of several pages", "a count nobody can trust"],
    )
    def test_pages_lost_from_the_end_are_the_ones_the_file_counts(
        self, pdf_factory, listed, unreadable
    ):
        path = _lose_pages_after(pdf_factory("damaged.pdf", ["First", "Second"]), 1, listed)

        units = parse_file(path)

        assert [u.text.strip() for u in units if not u.unreadable] == ["First", "Second"]
        assert [u.page_or_slide for u in units if u.unreadable] == unreadable

    def test_a_very_long_list_of_lost_pages_is_not_given_page_by_page(self, pdf_factory):
        path = _lose_pages_after(pdf_factory("damaged.pdf", ["First"]), 50_000, 50_001)

        assert len(parse_file(path)) == 1 + parse_mod._MOST_PAGES_MISSING

    def test_a_pdf_with_every_page_lost_is_unparseable(self, pdf_factory):
        path = pdf_factory("damaged.pdf", ["First", "Second"])
        writer = PdfWriter(clone_from=path)
        kids = ArrayObject([IndirectObject(9998 + n, 0, writer) for n in range(2)])
        writer.root_object["/Pages"][NameObject("/Kids")] = kids
        writer.write(path)

        with pytest.raises(ParseError) as caught:
            parse_file(path)

        assert caught.value.reason == "unparseable"

    def test_an_empty_part_of_the_list_of_pages_counts_as_the_page_it_is_drawn_as(
        self, pdf_factory
    ):
        path = pdf_factory("damaged.pdf", ["First", "Third"])
        writer = PdfWriter(clone_from=path)
        empty = writer._add_object(DictionaryObject({NameObject("/Type"): NameObject("/Pages")}))
        pages = writer.root_object["/Pages"]
        pages["/Kids"].insert(1, empty)
        pages[NameObject("/Count")] = NumberObject(3)
        writer.write(path)

        units = parse_file(path)

        assert [(u.page_or_slide, u.text.strip()) for u in units] == [(1, "First"), (3, "Third")]
        with pdfium.PdfDocument(path) as drawn:
            assert drawn[2].get_textpage().get_text_range().strip() == "Third"

    def test_a_pdf_whose_list_of_pages_never_ends_is_unparseable(self, pdf_factory):
        path = pdf_factory("circle.pdf", ["First"])
        writer = PdfWriter(clone_from=path)
        pages = writer.root_object["/Pages"]
        inner = writer._add_object(DictionaryObject({NameObject("/Type"): NameObject("/Pages")}))
        inner.get_object()[NameObject("/Kids")] = ArrayObject([inner])
        pages["/Kids"].append(inner)
        writer.write(path)

        with pytest.raises(ParseError) as caught:
            parse_file(path)

        assert caught.value.reason == "unparseable"

    def test_unit_never_spans_pages(self, pdf_factory):
        path = pdf_factory("deck.pdf", ["Alpha content", "Beta content"])

        units = parse_file(path)

        assert "Beta content" not in units[0].text
        assert "Alpha content" not in units[1].text


def _worksheet(path, draw):
    from reportlab.pdfgen import canvas

    pdf = canvas.Canvas(str(path), pagesize=(612, 792))
    draw(pdf, pdf.acroForm)
    pdf.showPage()
    pdf.save()
    return path


class TestPdfForm:
    def test_what_was_typed_into_a_form_is_read_beside_its_question(self, tmp_path):
        def draw(pdf, form):
            pdf.drawString(50, 740, "Lab 3")
            pdf.drawString(50, 700, "Name:")
            pdf.drawString(250, 700, "Date:")
            pdf.drawString(50, 650, "Define base flow")
            pdf.drawString(50, 560, "Rock type")
            pdf.drawString(120, 520, "1. Evaporation")
            pdf.drawString(120, 490, "2. Runoff")
            pdf.drawString(50, 460, "End of sheet")
            form.textfield(name="second", x=50, y=484, width=60, height=20, value="B")
            form.textfield(name="first", x=50, y=514, width=60, height=20, value="A")
            form.textfield(name="date", x=290, y=690, width=140, height=22, value="4 May")
            form.textfield(name="name", x=90, y=690, width=140, height=22, value="Ada")
            form.textfield(
                name="answer",
                x=50,
                y=590,
                width=400,
                height=50,
                value="Water that seeps\nfrom the ground",
                fieldFlags="multiline",
            )
            options = [("Sandstone", "s"), ("Granite", "g")]
            form.choice(name="rock", x=120, y=552, width=120, height=20, options=options, value="g")

        [unit] = parse_file(_worksheet(tmp_path / "lab.pdf", draw))

        assert [line.strip() for line in unit.text.splitlines()] == [
            "Lab 3",
            "Name:",
            "Ada",
            "Date:",
            "4 May",
            "Define base flow",
            "Water that seeps from the ground",
            "Rock type",
            "Granite",
            "A",
            "1. Evaporation",
            "B",
            "2. Runoff",
            "End of sheet",
        ]

    def test_an_answer_stays_in_its_own_column(self, tmp_path):
        def draw(pdf, form):
            for at in range(4):
                y = 700 - 30 * at
                pdf.drawString(50, y, f"Left text, line {at}, about base flow")
                pdf.drawString(50, y - 15, f"which goes on in line {at} and a half")
            for at in range(2):
                pdf.drawString(320, 700 - 60 * at, f"Right question {at}")
                form.textfield(
                    name=f"{at}", x=320, y=670 - 60 * at, width=200, height=22, value=f"right {at}"
                )

        [unit] = parse_file(_worksheet(tmp_path / "lab.pdf", draw))

        lines = [line.strip() for line in unit.text.splitlines()]
        for at in range(2):
            assert lines[lines.index(f"Right question {at}") + 1] == f"right {at}"
        left = [f"Left text, line {at}, about base flow" for at in range(4)]
        assert [line for line in lines if line.startswith("Left")] == left

    def test_an_answer_goes_under_a_question_a_little_higher_not_into_the_other_column(
        self, tmp_path
    ):
        def draw(pdf, form):
            for at in range(6):
                pdf.drawString(50, 700 - 20 * at, f"left column text line {at}, on base flow")
            pdf.drawString(320, 712, "2. Explain diffusion")
            form.textfield(name="two", x=320, y=670, width=200, height=22, value="It spreads")

        [unit] = parse_file(_worksheet(tmp_path / "lab.pdf", draw))

        lines = [line.strip() for line in unit.text.splitlines()]
        assert lines[lines.index("2. Explain diffusion") + 1] == "It spreads"

    def test_an_answer_in_a_table_stays_on_its_row_under_a_heading(self, tmp_path):
        def draw(pdf, form):
            pdf.drawString(200, 706, "Rate")
            for at, name in enumerate(("Runoff", "Seepage", "Rainfall")):
                pdf.drawString(50, 686 - 18 * at, name)
                form.textfield(
                    name=name, x=200, y=682 - 18 * at, width=90, height=14, value=f"{at} mm"
                )

        [unit] = parse_file(_worksheet(tmp_path / "lab.pdf", draw))

        lines = [line.strip() for line in unit.text.splitlines()]
        assert [lines[lines.index(name) + 1] for name in ("Seepage", "Rainfall")] == [
            "1 mm",
            "2 mm",
        ]

    def test_an_answer_never_splits_the_question_it_stands_under(self, tmp_path):
        def draw(pdf, form):
            x = 50
            for word in ("What", "feeds", "a", "river?"):
                pdf.drawString(x, 700, word)
                x += pdf.stringWidth(word + " ")
            pdf.drawString(50, 640, "The end")
            form.textfield(name="under", x=50, y=670, width=200, height=22, value="groundwater")

        [unit] = parse_file(_worksheet(tmp_path / "lab.pdf", draw))

        assert unit.text.split() == "What feeds a river? groundwater The end".split()

    def test_an_answer_on_a_turned_page_or_above_all_its_words_is_still_read(self, tmp_path):
        def draw(pdf, form):
            pdf.drawString(50, 500, "Turned question")
            form.textfield(name="turned", x=50, y=460, width=200, height=20, value="turned answer")
            pdf.setPageRotation(90)
            pdf.showPage()
            pdf.setPageRotation(0)
            pdf.drawString(50, 500, "Question below")
            form.textfield(name="above", x=50, y=700, width=200, height=20, value="answer above")
            pdf.showPage()
            form.textfield(name="alone", x=50, y=700, width=200, height=20, value="answer alone")

        units = parse_file(_worksheet(tmp_path / "lab.pdf", draw))

        assert [unit.text.splitlines() for unit in units] == [
            ["Turned question", "turned answer"],
            ["Question below", "answer above"],
            ["answer alone"],
        ]

    def test_an_answer_kept_with_the_field_its_box_belongs_to_is_read(self, tmp_path):
        def draw(pdf, form):
            pdf.drawString(50, 740, "Define porosity")
            form.textfield(name="porosity", x=50, y=700, width=300, height=22, value="Empty space")

        path = _worksheet(tmp_path / "lab.pdf", draw)
        writer = PdfWriter(clone_from=path)
        [box] = writer.pages[0]["/Annots"]
        parent = DictionaryObject()
        for key in ("/FT", "/V", "/T"):
            parent[NameObject(key)] = box.get_object().pop(NameObject(key))
        box.get_object()[NameObject("/Parent")] = writer._add_object(parent)
        writer.write(path)

        [unit] = parse_file(path)

        assert unit.text == "Define porosity\nEmpty space"

    def test_a_form_adds_only_words_the_page_shows(self, tmp_path):
        def draw(pdf, form):
            pdf.drawString(50, 740, "Sign in to the lab")
            pdf.drawString(50, 720, "Keep the key dry")
            at = {"x": 50, "width": 200, "height": 20}
            form.textfield(name="empty", y=600, value="", **at)
            form.textfield(name="blank", y=570, value="  ", **at)
            form.textfield(name="key", y=540, value="secret", fieldFlags="password", **at)
            form.textfield(name="hidden", y=510, value="unseen", annotationFlags="hidden", **at)
            form.checkbox(name="ticked", x=50, y=480, checked=True)
            form.textfield(name="beside", x=700, y=450, width=200, height=20, value="beside")
            form.textfield(name="under", x=50, y=-60, width=200, height=20, value="under")
            form.textfield(name="flat", x=50, y=400, width=200, height=0, value="flat")
            form.textfield(name="thin", x=50, y=370, width=0, height=20, value="thin")

        path = _worksheet(tmp_path / "lab.pdf", draw)
        [unit] = parse_file(path)

        assert unit.text == PdfReader(path).pages[0].extract_text()

    def test_a_form_shown_only_in_part_gives_only_what_is_in_view(self, tmp_path):
        def draw(pdf, form):
            pdf.drawString(50, 740, "Define porosity")
            form.textfield(name="seen", x=50, y=700, width=300, height=22, value="Empty space")
            form.textfield(name="cropped", x=50, y=100, width=300, height=22, value="Out of view")

        path = _worksheet(tmp_path / "lab.pdf", draw)
        writer = PdfWriter(clone_from=path)
        writer.pages[0].cropbox.lower_left = (0, 400)
        writer.write(path)

        [unit] = parse_file(path)

        assert unit.text == "Define porosity\nEmpty space"

    def test_many_boxes_that_share_one_long_answer_stay_small(self, tmp_path):
        def draw(pdf, form):
            pdf.drawString(50, 740, "Define porosity")
            for at in range(300):
                form.textfield(name=f"{at}", x=50, y=at, width=300, height=20, value="x" * 1000)

        [unit] = parse_file(_worksheet(tmp_path / "lab.pdf", draw))

        assert unit.text.count("x" * 1000) == parse_mod.MOST_TYPED // 1000

    @pytest.mark.parametrize(
        ("key", "value"),
        [
            ("/Rect", NumberObject(3)),
            ("/F", NameObject("/Print")),
            ("/V", ArrayObject()),
            ("/Subtype", None),
        ],
    )
    def test_a_damaged_box_costs_neither_the_page_nor_the_other_boxes(self, tmp_path, key, value):
        def draw(pdf, form):
            pdf.drawString(50, 740, "Define porosity")
            form.textfield(name="broken", x=50, y=700, width=300, height=22, value="Lost")
            form.textfield(name="whole", x=50, y=660, width=300, height=22, value="Empty space")

        path = _worksheet(tmp_path / "lab.pdf", draw)
        writer = PdfWriter(clone_from=path)
        broken = writer.pages[0]["/Annots"][0].get_object()
        del broken[key]
        if value is not None:
            broken[NameObject(key)] = value
        writer.write(path)

        [unit] = parse_file(path)

        assert unit.text == "Define porosity\nEmpty space"


class TestPptxHappyPath:
    def test_one_unit_per_slide_with_text(self, pptx_factory):
        path = pptx_factory("lecture.pptx", ["Slide one content", "Slide two content"])

        units = parse_file(path)

        assert [u.page_or_slide for u in units] == [1, 2]
        assert "Slide one content" in units[0].text
        assert "Slide two content" in units[1].text

    def test_provenance_stamped_on_every_unit(self, pptx_factory):
        path = pptx_factory("lecture-3.pptx", ["Alpha", "Beta"])

        units = parse_file(path)

        assert all(u.file == "lecture-3.pptx" for u in units)

    def test_blank_slide_skipped_without_renumbering_survivors(self, pptx_factory):
        path = pptx_factory("deck.pptx", ["First", None, "Third"])

        units = parse_file(path)

        assert [u.page_or_slide for u in units] == [1, 3]

    def test_unit_never_spans_slides(self, pptx_factory):
        path = pptx_factory("deck.pptx", ["Alpha content", "Beta content"])

        units = parse_file(path)

        assert "Beta content" not in units[0].text
        assert "Alpha content" not in units[1].text

    def test_text_inside_a_grouped_shape_is_extracted(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        box1 = slide.shapes.add_textbox(0, 0, 100, 100)
        box1.text_frame.text = "Grouped text one"
        box2 = slide.shapes.add_textbox(0, 200, 100, 100)
        box2.text_frame.text = "Grouped text two"
        slide.shapes.add_group_shape([box1, box2])
        path = tmp_path / "grouped.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert "Grouped text one" in unit.text
        assert "Grouped text two" in unit.text

    @pytest.mark.parametrize("grouped", [False, True], ids=["on the slide", "in a group"])
    def test_a_text_box_and_a_table_with_an_equation_keep_their_words_once(self, tmp_path, grouped):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        slide = _blank_slide(deck)
        box = slide.shapes.add_textbox(0, 0, 100, 100)
        box.text_frame.text = "Discharge "
        box.text_frame.paragraphs[0].add_run().text = " follows the gradient"
        _add_equation(box.text_frame.paragraphs[0])
        slide.shapes.add_textbox(0, 200, 100, 100).text_frame.text = "Where K is conductivity"
        saved = [box]
        if grouped:
            saved.append(slide.shapes.add_group_shape(list(slide.shapes)))
        table = slide.shapes.add_table(1, 1, 0, 400, 100, 100)
        table.table.cell(0, 0).text = "Flux"
        _add_equation(table.table.cell(0, 0).text_frame.paragraphs[0])
        saved.append(table)
        for shape in saved:
            _save_in_versions(shape)
        path = tmp_path / "equation.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text.splitlines() == [
            "Discharge Q follows the gradient",
            "Where K is conductivity",
            "Row 1: FluxQ",
        ]

    @pytest.mark.parametrize("wrapped", [False, True], ids=["bare", "as PowerPoint saves it"])
    @pytest.mark.parametrize("grouped", [False, True], ids=["on the slide", "in a group"])
    def test_a_slide_with_ink_still_imports(self, tmp_path, grouped, wrapped):
        from lxml import etree
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        slide = _blank_slide(deck)
        slide.shapes.add_textbox(0, 0, 100, 100).text_frame.text = "Water table"
        shapes = slide.shapes.add_group_shape().shapes if grouped else slide.shapes
        ink = f'<p:contentPart xmlns:p="{_P_URI}"/>'
        if wrapped:
            ink = (
                f'<mc:AlternateContent xmlns:mc="{_MC_URI}"><mc:Choice Requires="p14">{ink}'
                "</mc:Choice></mc:AlternateContent>"
            )
        shapes._spTree.append(etree.fromstring(ink))
        path = tmp_path / "ink.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text == "Water table"

    def test_a_shape_saved_without_a_geometry_does_not_refuse_the_deck(self, tmp_path):
        from pptx import Presentation as PresentationBuilder
        from pptx.enum.shapes import MSO_SHAPE

        deck = PresentationBuilder()
        slide = _blank_slide(deck)
        slide.shapes.add_textbox(0, 0, 100, 100).text_frame.text = "Hello there"
        shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 200, 100, 100)
        shape.text_frame.text = "Inner words"
        shape._element.spPr.remove(shape._element.spPr.prstGeom)
        path = tmp_path / "no-geometry.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text == "Hello there\nInner words"

    def test_a_line_break_inside_a_paragraph_separates_the_words(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        slide = deck.slides.add_slide(deck.slide_layouts[1])
        slide.shapes.title.text_frame.text = "Introduction to\vHydrology"
        slide.placeholders[1].text_frame.text = "Base flow is sustained by\vgroundwater\n\v\nEnd"
        table = slide.shapes.add_table(1, 1, 0, 0, 100, 100).table
        table.cell(0, 0).text = "Peak\vflow"
        _add_smartart(slide, _smartart_data(["Recharge</a:t></a:r><a:br/><a:r><a:t>zone"]))
        path = tmp_path / "breaks.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text.splitlines() == [
            "Introduction to Hydrology",
            "Base flow is sustained by groundwater",
            "End",
            "Row 1: Peak flow",
            "Recharge zone",
        ]

    def test_raised_and_lowered_characters_are_written_as_raised_and_lowered(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        slide = _blank_slide(deck)
        frame = slide.shapes.add_textbox(0, 0, 100, 100).text_frame
        for number, runs in enumerate(
            [
                [("6.02 × 10", 0), ("2", 30000), ("3", 30000), (" and 10", 0), ("-15 ", 30000)],
                [("CO", 0), ("2", -25000), (" and SO", 0), ("4", -25000), ("2-", 30000)],
                [("T", 0), ("max", -25000), (", K", 0), ("d", -25000), (", e", 0), ("Qt", 30000)],
                [("the 1", 0), ("st", 30000), (" river", 0), ("1", 30000), ("2", 30000)],
                [
                    ("Acme", 0),
                    ("®", 30000),
                    (" lakes", 0),
                    ("1,2", 30000),
                    (" x", 0),
                    ("x²", 30000),
                ],
                [("e", 0), ("st", 30000), (", 21", 0), ("ST", 30000), (", n", 0), ("th", 30000)],
                [("a", 0), ("*", 30000), ("b", 0), ("*", -25000), (" word", 0), ("*", 30000)],
                [("x²", 0), ("3", 30000)],
                [("Only small words", 30000)],
                [("odd", "high"), (" value", "0")],
            ]
        ):
            paragraph = frame.paragraphs[0] if number == 0 else frame.add_paragraph()
            _add_runs(paragraph, runs)
        table = slide.shapes.add_table(1, 1, 0, 0, 100, 100).table
        _add_runs(table.cell(0, 0).text_frame.paragraphs[0], [("m", 0), ("3", "30%")])
        [said_first] = slide.notes_slide.notes_text_frame.paragraphs
        _add_runs(said_first, [("Say 10", 0), ("5", 30000)])
        said_first.add_line_break()
        _add_runs(said_first, [("slowly", 0)])
        path = tmp_path / "raised.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        own, _, said = unit.text.partition("\n\nSpeaker notes:\n")
        assert own.split("\n") == [
            "6.02 × 10²³ and 10⁻¹⁵ ",
            "CO₂ and SO₄²⁻",
            "Tₘₐₓ, K_(d), e^(Qt)",
            "the 1st river¹²",
            "Acme® lakes^(1,2) x^(x²)",
            "eˢᵗ, 21ST, nth",
            "a^(*)b_(*) word*",
            "x²^(3)",
            "Only small words",
            "odd value",
            "Row 1: m³",
        ]
        assert said == "Say 10⁵\vslowly"

    def test_a_slide_number_adds_no_text(self, tmp_path):
        from lxml import etree
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        box = _blank_slide(deck).shapes.add_textbox(0, 0, 100, 100)
        box.text_frame.text = "Slide"
        box.text_frame.paragraphs[0]._p.append(
            etree.fromstring(
                f'<a:fld xmlns:a="{_A_URI}" id="{{0}}" type="slidenum"><a:t>7</a:t></a:fld>'
            )
        )
        path = tmp_path / "number.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text == "Slide"

    def test_a_picture_adds_no_text_and_a_picture_only_slide_is_skipped(self, tmp_path):
        """#203: a shape with no text (a picture) is read past, not refused."""
        import io

        from PIL import Image
        from pptx import Presentation as PresentationBuilder

        image = io.BytesIO()
        Image.new("RGB", (4, 4), (200, 30, 30)).save(image, format="PNG")
        deck = PresentationBuilder()
        captioned = deck.slides.add_slide(deck.slide_layouts[6])
        captioned.shapes.add_picture(io.BytesIO(image.getvalue()), 0, 0)
        captioned.shapes.add_textbox(0, 200, 100, 100).text_frame.text = "Figure 1: a hydrograph"
        bare = deck.slides.add_slide(deck.slide_layouts[6])
        bare.shapes.add_picture(io.BytesIO(image.getvalue()), 0, 0)
        path = tmp_path / "pictures.pptx"
        deck.save(str(path))

        units = parse_file(path)

        assert [(u.page_or_slide, u.text) for u in units] == [(1, "Figure 1: a hydrograph")]


_DGM_URI = "http://schemas.openxmlformats.org/drawingml/2006/diagram"
_A_URI = "http://schemas.openxmlformats.org/drawingml/2006/main"
_MC_URI = "http://schemas.openxmlformats.org/markup-compatibility/2006"
_P_URI = "http://schemas.openxmlformats.org/presentationml/2006/main"


def _add_runs(paragraph, runs):
    for text, baseline in runs:
        run = paragraph.add_run()
        run.text = text
        if baseline:
            run._r.get_or_add_rPr().set("baseline", str(baseline))


def _add_equation(paragraph):
    from lxml import etree

    equation = (
        '<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" '
        'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">'
        "<m:oMath><m:r><m:t>Q</m:t></m:r></m:oMath></a14:m>"
    )
    paragraph._p.r_lst[0].addnext(etree.fromstring(equation))


def _save_in_versions(shape):
    from copy import deepcopy

    from lxml import etree

    versions = etree.fromstring(
        f'<mc:AlternateContent xmlns:mc="{_MC_URI}"><mc:Choice Requires="a14"/>'
        "<mc:Fallback/></mc:AlternateContent>"
    )
    shape._element.addprevious(versions)
    versions[1].append(deepcopy(shape._element))
    for text in versions[1].iter(f"{{{_A_URI}}}t"):
        text.text = "For older versions"
    versions[0].append(shape._element)


def _blank_slide(deck):
    return deck.slides.add_slide(deck.slide_layouts[6])


def _smartart_data(node_texts):
    nodes = "".join(
        f'<dgm:pt modelId="{i}"><dgm:t><a:bodyPr/><a:p><a:r><a:t>{text}</a:t></a:r></a:p>'
        "</dgm:t></dgm:pt>"
        for i, text in enumerate(node_texts, start=10)
    )
    return (
        f'<dgm:dataModel xmlns:dgm="{_DGM_URI}" xmlns:a="{_A_URI}"><dgm:ptLst>'
        '<dgm:pt modelId="0" type="doc"><dgm:t><a:bodyPr/><a:p><a:r><a:t>doc</a:t></a:r>'
        "</a:p></dgm:t></dgm:pt>"
        f"{nodes}"
        '<dgm:pt modelId="1" type="sibTrans"><dgm:t><a:bodyPr/><a:p><a:r><a:t>connector</a:t>'
        "</a:r></a:p></dgm:t></dgm:pt>"
        '<dgm:pt modelId="2" type="parTrans"><dgm:t><a:bodyPr/><a:p><a:r><a:t>link</a:t>'
        "</a:r></a:p></dgm:t></dgm:pt>"
        '<dgm:pt modelId="3" type="pres"/>'
        "</dgm:ptLst></dgm:dataModel>"
    ).encode()


def _add_smartart(slide, data):
    from lxml import etree
    from pptx.opc.constants import RELATIONSHIP_TYPE as RT
    from pptx.opc.package import Part
    from pptx.opc.packuri import PackURI

    part = Part(
        PackURI("/ppt/diagrams/data1.xml"),
        "application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml",
        slide.part.package,
        data,
    )
    rid = slide.part.relate_to(part, RT.DIAGRAM_DATA)
    frame = (
        '<p:graphicFrame xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
        f'xmlns:a="{_A_URI}" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<p:nvGraphicFramePr><p:cNvPr id="50" name="Diagram 1"/><p:cNvGraphicFramePr/><p:nvPr/>'
        '</p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm>'
        f'<a:graphic><a:graphicData uri="{_DGM_URI}">'
        f'<dgm:relIds xmlns:dgm="{_DGM_URI}" r:dm="{rid}" r:lo="" r:qs="" r:cs=""/>'
        "</a:graphicData></a:graphic></p:graphicFrame>"
    )
    slide.shapes._spTree.append(etree.fromstring(frame))


def _add_chart(shapes, title=None):
    from pptx.chart.data import CategoryChartData
    from pptx.enum.chart import XL_CHART_TYPE

    data = CategoryChartData()
    data.categories = ["Africa", "Asia"]
    data.add_series("Myths collected", (12, 30.5))
    frame = shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, 0, 0, 100, 100, data)
    if title is not None:
        frame.chart.has_title = True
        frame.chart.chart_title.text_frame.text = title
    return frame


def _replace_part(path, part_name, blob):
    damaged = path.with_name("damaged-" + path.name)
    with zipfile.ZipFile(path) as src, zipfile.ZipFile(damaged, "w") as dst:
        names = [entry.filename for entry in src.infolist()]
        assert part_name in names
        for entry in src.infolist():
            dst.writestr(entry, blob if entry.filename == part_name else src.read(entry))
    return damaged


class TestPptxGraphicFrames:
    def test_table_only_slide_keeps_every_cell_and_row_boundaries_survive_chunking(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        from gct.ingest.chunk import chunk_units

        deck = PresentationBuilder()
        rows = [["Type", "Example"], ["Ex nihilo", "Genesis"], ["Emergence", "Navaho"]]
        table = _blank_slide(deck).shapes.add_table(3, 2, 0, 0, 100, 100).table
        for r, row in enumerate(rows):
            for c, value in enumerate(row):
                table.cell(r, c).text = value
        path = tmp_path / "table.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)
        [chunk] = chunk_units([unit])

        assert unit.page_or_slide == 1
        assert chunk.text == (
            "Row 1: Type | Example\nRow 2: Ex nihilo | Genesis\nRow 3: Emergence | Navaho"
        )

    def test_merged_cells_are_empty_and_empty_rows_dropped(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        table = _blank_slide(deck).shapes.add_table(4, 3, 0, 0, 100, 100).table
        table.cell(0, 1).text = "hidden under the merge"
        table.cell(0, 0).merge(table.cell(0, 2))
        table.cell(0, 0).text = "Header"
        table.cell(2, 1).text = "b1"
        path = tmp_path / "merged.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text.splitlines() == ["Row 1: Header |  | ", "Row 2:  | b1 | "]
        assert "hidden" not in unit.text

    def test_chart_title_categories_and_series_are_extracted(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        _add_chart(_blank_slide(deck).shapes, title="Myths by region")
        path = tmp_path / "chart.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text.splitlines() == [
            "Chart: Myths by region",
            "Categories: Africa, Asia",
            "Myths collected: 12, 30.5",
        ]

    @pytest.mark.parametrize("kind", ["line", "scatter"])
    def test_a_chart_of_ten_thousand_points_is_read_well_within_a_pages_time(self, tmp_path, kind):
        from pptx import Presentation as PresentationBuilder
        from pptx.chart.data import CategoryChartData, XyChartData
        from pptx.enum.chart import XL_CHART_TYPE

        readings = [at % 7 + 0.5 for at in range(10_000)]
        data = CategoryChartData() if kind == "line" else XyChartData()
        gauge = data.add_series("Gauge")
        for at, reading in enumerate(readings):
            if kind == "line":
                data.add_category(f"h{at}")
                gauge.add_data_point(reading)
            else:
                gauge.add_data_point(at, reading)
        kinds = {"line": XL_CHART_TYPE.LINE, "scatter": XL_CHART_TYPE.XY_SCATTER}
        deck = PresentationBuilder()
        _blank_slide(deck).shapes.add_chart(kinds[kind], 0, 0, 100, 100, data)
        path = tmp_path / "gauge.pptx"
        deck.save(str(path))

        began = time.process_time()
        [unit] = parse_file(path)

        assert unit.text.splitlines()[-1] == "Gauge: " + ", ".join(map(str, readings))
        assert time.process_time() - began < apart.READ_PAGE_SECONDS / 4

    def test_a_point_a_chart_leaves_out_keeps_its_place(self, tmp_path):
        from pptx import Presentation as PresentationBuilder
        from pptx.chart.data import CategoryChartData
        from pptx.enum.chart import XL_CHART_TYPE

        data = CategoryChartData()
        data.categories = ["Mon", "Tue", "Wed"]
        data.add_series("Rain", (3, None, 5))
        deck = PresentationBuilder()
        _blank_slide(deck).shapes.add_chart(XL_CHART_TYPE.LINE, 0, 0, 100, 100, data)
        path = tmp_path / "rain.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text.splitlines() == ["Categories: Mon, Tue, Wed", "Rain: 3, , 5"]

    def test_a_point_past_a_charts_own_count_does_not_cost_it_its_words(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        chart = _add_chart(_blank_slide(deck).shapes).chart
        cache = chart.plots[0].series[0]._element.val.numRef[-1]
        for number in ("1", "2"):
            stray = etree.fromstring(etree.tostring(cache[-1]))
            stray.set("idx", number)
            stray[0].text = "#N/A"
            cache.append(stray)
        path = tmp_path / "stray.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text.splitlines() == ["Categories: Africa, Asia", "Myths collected: 12, 30.5"]

    @pytest.mark.parametrize("odd", ["#N/A", ""])
    def test_a_value_that_is_no_number_is_left_blank_and_the_chart_keeps_its_words(
        self, tmp_path, odd
    ):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        chart = _add_chart(_blank_slide(deck).shapes, title="Myths by region").chart
        chart.plots[0].series[0]._element.val.numRef[-1][-1][0].text = odd
        path = tmp_path / "gap.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text.splitlines() == [
            "Chart: Myths by region",
            "Categories: Africa, Asia",
            "Myths collected: 12, ",
        ]

    @pytest.mark.parametrize(
        ("made", "kind"),
        [
            ("bar", "bar3D"),
            ("line", "line3D"),
            ("line", "stock"),
            ("line", "surface"),
            ("line", "surface3D"),
            ("pie", "pie3D"),
            ("pie", "ofPie"),
            ("area", "area3D"),
        ],
    )
    def test_a_chart_kind_python_pptx_does_not_know_is_read_like_its_flat_one(
        self, tmp_path, made, kind
    ):
        from pptx import Presentation as PresentationBuilder
        from pptx.chart.data import CategoryChartData
        from pptx.enum.chart import XL_CHART_TYPE

        kinds = {
            "bar": XL_CHART_TYPE.COLUMN_CLUSTERED,
            "line": XL_CHART_TYPE.LINE,
            "pie": XL_CHART_TYPE.PIE,
            "area": XL_CHART_TYPE.AREA,
        }
        data = CategoryChartData()
        data.categories = ["Mon", "Tue"]
        data.add_series("Rain", (3, 5.5))
        deck = PresentationBuilder()
        _blank_slide(deck).shapes.add_chart(kinds[made], 0, 0, 100, 100, data)
        path = tmp_path / "solid.pptx"
        deck.save(str(path))
        with zipfile.ZipFile(path) as saved:
            flat = saved.read("ppt/charts/chart1.xml")
        assert f"<c:{made}Chart>".encode() in flat
        solid = flat.replace(f"c:{made}Chart>".encode(), f"c:{kind}Chart>".encode())

        [unit] = parse_file(_replace_part(path, "ppt/charts/chart1.xml", solid))

        assert unit.text.splitlines() == ["Categories: Mon, Tue", "Rain: 3, 5.5"]

    def test_a_line_drawn_over_3d_columns_is_read_too_and_damaged_categories_cost_only_themselves(
        self, tmp_path
    ):
        from pptx import Presentation as PresentationBuilder

        chart_xml = "{http://schemas.openxmlformats.org/drawingml/2006/chart}"
        deck = PresentationBuilder()
        chart = _add_chart(_blank_slide(deck).shapes).chart
        columns = chart.plots[0]._element
        line = etree.fromstring(
            etree.tostring(columns)
            .replace(b"c:barChart", b"c:lineChart")
            .replace(b"Myths collected", b"Tellers")
        )
        for setting in ("barDir", "gapWidth", "overlap"):
            for each in line.findall(f"{chart_xml}{setting}"):
                line.remove(each)
        [count] = columns.sers[0].find(f"{chart_xml}cat").iter(f"{chart_xml}ptCount")
        count.set("val", "many")
        columns.addnext(line)
        path = tmp_path / "both.pptx"
        deck.save(str(path))
        with zipfile.ZipFile(path) as saved:
            flat = saved.read("ppt/charts/chart1.xml")

        [unit] = parse_file(
            _replace_part(
                path, "ppt/charts/chart1.xml", flat.replace(b"c:barChart", b"c:bar3DChart")
            )
        )

        assert unit.text.splitlines() == [
            "Myths collected: 12, 30.5",
            "Categories: Africa, Asia",
            "Tellers: 12, 30.5",
        ]

    @pytest.mark.parametrize(
        ("damaged", "words"),
        [
            ([0], ["Chart: Rain", "Categories: Mon, Tue", "Cork: 4, 6"]),
            ([0, 1], []),
        ],
    )
    def test_a_damaged_series_costs_only_itself_and_a_chart_without_one_left_has_no_words(
        self, tmp_path, damaged, words
    ):
        from pptx import Presentation as PresentationBuilder
        from pptx.chart.data import CategoryChartData
        from pptx.enum.chart import XL_CHART_TYPE

        data = CategoryChartData()
        data.categories = ["Mon", "Tue"]
        data.add_series("Leeds", (3, 5))
        data.add_series("Cork", (4, 6))
        deck = PresentationBuilder()
        shapes = _blank_slide(deck).shapes
        shapes.add_textbox(0, 0, 100, 100).text_frame.text = "Weather"
        chart = shapes.add_chart(XL_CHART_TYPE.LINE, 0, 0, 100, 100, data).chart
        chart.has_title = True
        chart.chart_title.text_frame.text = "Rain"
        for at in damaged:
            values = chart.plots[0].series[at]._element.val
            [count] = values.iter("{http://schemas.openxmlformats.org/drawingml/2006/chart}ptCount")
            count.set("val", "many")
        path = tmp_path / "half.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text.splitlines() == ["Weather", *words]

    def test_a_table_cell_with_an_odd_setting_keeps_its_words_and_the_other_rows(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        table = _blank_slide(deck).shapes.add_table(3, 1, 0, 0, 100, 100).table
        for row, word in enumerate(["Sand", "Silt", "Clay"]):
            table.cell(row, 0).text = word
        table.cell(1, 0)._tc.set("hMerge", "maybe")
        path = tmp_path / "odd.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text.splitlines() == ["Row 1: Sand", "Row 2: Silt", "Row 3: Clay"]

    def test_chart_inside_a_group_is_extracted(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        group = _blank_slide(deck).shapes.add_group_shape()
        group.shapes.add_textbox(0, 0, 100, 100).text_frame.text = "Caption"
        _add_chart(group.shapes)
        path = tmp_path / "group-chart.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text.splitlines() == [
            "Caption",
            "Categories: Africa, Asia",
            "Myths collected: 12, 30.5",
        ]

    def test_smartart_node_text_is_extracted_without_layout_points(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        _add_smartart(_blank_slide(deck), _smartart_data(["Chaos", "Ordered cosmos"]))
        path = tmp_path / "smartart.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text == "Chaos\nOrdered cosmos"

    def test_graphic_text_comes_after_text_frame_text_and_before_notes(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        slide = _blank_slide(deck)
        slide.shapes.add_table(1, 1, 0, 0, 100, 100).table.cell(0, 0).text = "cell"
        slide.shapes.add_textbox(0, 0, 100, 100).text_frame.text = "Body text"
        slide.notes_slide.notes_text_frame.text = "Say this"
        path = tmp_path / "order.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text == "Body text\nRow 1: cell\n\nSpeaker notes:\nSay this"

    def test_damaged_chart_part_is_skipped_and_the_deck_still_imports(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        slide = _blank_slide(deck)
        slide.shapes.add_textbox(0, 0, 100, 100).text_frame.text = "Body text"
        _add_chart(slide.shapes, title="Myths by region")
        _blank_slide(deck).shapes.add_textbox(0, 0, 100, 100).text_frame.text = "Next slide"
        path = tmp_path / "chart.pptx"
        deck.save(str(path))
        damaged = _replace_part(
            path,
            "ppt/charts/chart1.xml",
            b'<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/>',
        )

        units = parse_file(damaged)

        assert [(u.page_or_slide, u.text) for u in units] == [(1, "Body text"), (2, "Next slide")]

    def test_smartart_past_the_limit_is_skipped_and_the_deck_still_imports(
        self, tmp_path, monkeypatch
    ):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        slide = _blank_slide(deck)
        slide.shapes.add_textbox(0, 0, 100, 100).text_frame.text = "Baseflow"
        data = _smartart_data(["Chaos"])
        _add_smartart(slide, data)
        path = tmp_path / "smartart.pptx"
        deck.save(str(path))
        slides = parse_mod._load_slides(path)
        monkeypatch.setattr(parse_mod, "_load_slides", lambda path: slides)

        assert "Chaos" in parse_file(path)[0].text
        monkeypatch.setattr(parse_mod, "_PPTX_MAX_XML_BYTES", len(data) - 1)
        assert parse_file(path)[0].text == "Baseflow"

    def test_damaged_smartart_part_is_skipped_and_the_deck_still_imports(self, tmp_path):
        from pptx import Presentation as PresentationBuilder

        deck = PresentationBuilder()
        slide = _blank_slide(deck)
        slide.shapes.add_textbox(0, 0, 100, 100).text_frame.text = "Body text"
        _add_smartart(slide, b"<dgm:dataModel not even xml")
        path = tmp_path / "smartart.pptx"
        deck.save(str(path))

        [unit] = parse_file(path)

        assert unit.text == "Body text"


class TestTerminalFailures:
    def test_a_reason_outside_the_terminal_set_is_refused(self):
        for reason in parse_mod.TERMINAL_REASONS:
            assert ParseError(reason, "message").reason == reason

        with pytest.raises(AssertionError, match="unknown terminal reason: 'timeout'"):
            ParseError("timeout", "message")

    def test_unsupported_extension(self, tmp_path):
        path = tmp_path / "notes.txt"
        path.write_text("plain text file")

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unsupported"

    def test_unparseable_pdf(self, tmp_path):
        path = tmp_path / "corrupt.pdf"
        path.write_bytes(b"this is not a real pdf file")

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"

    def test_a_pdf_that_breaks_while_its_pages_are_counted_is_unparseable(self, pdf_factory):
        path = pdf_factory("cut-short.pdf", ["Page one content"])
        whole = path.read_bytes()
        assert whole.count(b"/Pages 6 0 R") == 1
        path.write_bytes(whole.replace(b"/Pages 6 0 R", b"/Pages 9 0 R"))

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"

    def test_a_pdf_with_a_broken_encryption_key_is_unparseable(self, pdf_factory):
        """pypdf raises a plain ValueError for this one, not one of its own errors."""
        path = pdf_factory("reading.pdf", ["Page one content"])
        writer = PdfWriter(clone_from=path)
        writer.encrypt(user_password="", owner_password="prof", algorithm="RC4-128")
        writer.write(path)
        whole = path.read_bytes()
        assert whole.count(b"/Length 128") == 1
        path.write_bytes(whole.replace(b"/Length 128", b"/Length 008"))

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"
        assert isinstance(exc_info.value.__cause__, ValueError)

    def test_a_pdf_that_is_not_there_is_not_called_damaged(self, tmp_path):
        with pytest.raises(FileNotFoundError):
            parse_file(tmp_path / "moved.pdf")

    def test_unparseable_pptx(self, tmp_path):
        path = tmp_path / "corrupt.pptx"
        path.write_bytes(b"this is not a real pptx file")

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"

    def test_password_protected_pdf(self, pdf_factory):
        path = pdf_factory("secret.pdf", ["Confidential content"], encrypt_password="hunter2")

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "protected"

    def test_password_protected_pptx(self, ole_stub_factory):
        path = ole_stub_factory("secret.pptx")

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "protected"

    def test_zero_text_pdf(self, pdf_factory):
        path = pdf_factory("blank.pdf", [None, None])

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "empty"

    def test_zero_text_pptx(self, pptx_factory):
        path = pptx_factory("blank.pptx", [None, None])

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "empty"

    def test_pptx_valid_zip_but_not_a_real_ooxml_package_raises_unparseable(self, tmp_path):
        # A structurally valid zip (unlike test_unparseable_pptx's raw garbage bytes)
        # that isn't a real OOXML package - python-pptx fails deep inside package
        # parsing here, not at the zip-open step, so this exercises a different
        # failure mode than the plain-garbage-bytes case above.
        import zipfile

        path = tmp_path / "not_really_a_deck.pptx"
        with zipfile.ZipFile(path, "w") as zf:
            zf.writestr("[Content_Types].xml", "<Types/>")

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"

    def test_malformed_slide_content_raises_unparseable(self, pptx_factory, monkeypatch):
        import pptx.shapes.autoshape

        path = pptx_factory("deck.pptx", ["Some text"])

        def _boom(self):
            raise RuntimeError("simulated corrupt slide part")

        monkeypatch.setattr(pptx.shapes.autoshape.Shape, "has_text_frame", property(_boom))

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"

    def test_a_pdf_page_whose_text_cannot_be_extracted_is_given_as_unreadable(self, pdf_factory):
        """#901: one unreadable page no longer refuses the file, but it is never skipped silently
        either (#203): it is given back as a page that could not be read."""
        path = _break_pages(
            pdf_factory("lecture.pdf", ["Page one content", "Page two content", None, "Page four"]),
            [2],
        )
        counted = []

        units = parse_file(path, read=lambda *page: counted.append(page))

        assert [(u.page_or_slide, u.text.strip(), u.unreadable) for u in units] == [
            (1, "Page one content", False),
            (2, "", True),
            (4, "Page four", False),
        ]
        assert counted == [(1, 4), (2, 4), (3, 4), (4, 4)]

    def test_what_was_unpacked_for_a_page_that_failed_is_let_go(self, pdf_factory, monkeypatch):
        class Unpacked:
            pass

        path = pdf_factory("lecture.pdf", ["One", "Two", "Three"])
        held, alive = [], []

        def fails(self, *args, **kwargs):
            unpacked = Unpacked()
            held.append(weakref.ref(unpacked))
            try:
                raise KeyError("a missing part")
            except KeyError as exc:
                raise ValueError("this page is damaged") from exc

        def page_read(number, total):
            gc.collect()
            alive.append(sum(each() is not None for each in held))

        monkeypatch.setattr(pypdf.PageObject, "extract_text", fails)

        with pytest.raises(ParseError):
            parse_file(path, read=page_read)

        assert len(held) == 3
        assert alive == [0, 0, 0]

    @pytest.mark.parametrize(
        ("page_texts", "broken", "reason"),
        [(["One", "Two"], [1, 2], "unparseable"), (["One", None], [1], "empty")],
    )
    def test_a_pdf_with_no_page_to_read_is_still_refused(
        self, pdf_factory, page_texts, broken, reason
    ):
        path = _break_pages(pdf_factory("lecture.pdf", page_texts), broken)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == reason
        if reason == "unparseable":
            assert isinstance(exc_info.value.__cause__, NotImplementedError)

    @pytest.mark.parametrize(
        ("raised", "seen"),
        [
            (MemoryError(), MemoryError),
            (pypdf.errors.LimitReachedError(), ParseError),
            (pypdf.errors.DependencyError(), pypdf.errors.DependencyError),
        ],
    )
    def test_a_limit_or_a_missing_part_of_fathom_is_never_taken_for_a_broken_page(
        self, pdf_factory, monkeypatch, raised, seen
    ):
        path = pdf_factory("lecture.pdf", ["Page one content", "Page two content"])
        real = pypdf.PageObject.extract_text

        def second_page_stops(self, *args, **kwargs):
            if self.page_number == 1:
                raise raised
            return real(self, *args, **kwargs)

        monkeypatch.setattr(pypdf.PageObject, "extract_text", second_page_stops)

        with pytest.raises(seen) as exc_info:
            parse_file(path)

        if seen is ParseError:
            assert exc_info.value.reason == "too_long"


def _packed(data, name="/FlateDecode"):
    stream = DecodedStreamObject()
    stream.set_data(data)
    stream[NameObject("/Filter")] = NameObject(name)
    return stream


def _plain(data):
    stream = DecodedStreamObject()
    stream.set_data(data)
    return stream


def _in_a_form(writer, page, stream):
    form = stream(b"BT /F1 12 Tf 72 700 Td (Words in a form) Tj ET")
    form.update({NameObject("/Type"): NameObject("/XObject")})
    form[NameObject("/Subtype")] = NameObject("/Form")
    form[NameObject("/BBox")] = ArrayObject([NumberObject(n) for n in (0, 0, 612, 792)])
    fonts = page["/Resources"]["/Font"]
    form[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): fonts})
    forms = DictionaryObject({NameObject("/Fm0"): writer._add_object(form)})
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): fonts, NameObject("/XObject"): forms}
    )
    return _plain(b"q /Fm0 Do Q")


LINES = b"".join(b"BT /F1 12 Tf 72 %d Td (Line %d) Tj ET\n" % (700 - 20 * n, n) for n in range(20))
CUT = LINES[: LINES.index(b"(Line 9)") + len(b"(Line 9)")]
WHOLE = zlib.compress(LINES)


def _flushed(data):
    packing = zlib.compressobj()
    return packing.compress(data) + packing.flush(zlib.Z_SYNC_FLUSH)


FLUSHED = _flushed(LINES)


@pytest.mark.parametrize("pages", [[2], [1, 2, 3]], ids=["one page", "every page"])
@pytest.mark.parametrize(
    ("content", "found"),
    [
        pytest.param(lambda *_: _packed(b"\x01garbage\xff" * 40), "nothing", id="garbage"),
        pytest.param(lambda *_: _packed(WHOLE[:12]), "nothing", id="cut off early"),
        pytest.param(lambda *_: _packed(WHOLE[:-20]), "part", id="cut off late"),
        pytest.param(lambda *_: None, "nothing", id="missing"),
        pytest.param(lambda *_: NumberObject(4), "nothing", id="not content"),
        pytest.param(lambda *_: _plain(b"BT /F1 12 Tf (never closed"), "nothing", id="unclosed"),
        pytest.param(
            lambda *at: _in_a_form(*at, lambda data: _packed(zlib.compress(data)[:8])),
            "nothing",
            id="a form cut off",
        ),
        pytest.param(lambda *_: _plain(CUT), "part", id="stops inside its text"),
        pytest.param(lambda *_: _packed(WHOLE), "all", id="whole"),
        pytest.param(lambda *_: _packed(WHOLE[:-4]), "all", id="without its checksum"),
        pytest.param(lambda *_: _packed(WHOLE + b"\r\n"), "all", id="with a line end after it"),
        pytest.param(lambda *at: _in_a_form(*at, _plain), "all", id="a form"),
        pytest.param(lambda *_: _plain(CUT + b" T"), "part", id="stops inside an instruction"),
        pytest.param(lambda *_: _plain(CUT + b" Tj"), "all", id="text never ended"),
        pytest.param(lambda *_: _packed(FLUSHED), "all", id="flushed but never closed"),
        pytest.param(
            lambda *_: _plain(LINES + b"% BT in a comment"), "all", id="a text mark in a comment"
        ),
        pytest.param(
            lambda *_: _plain(LINES + b"/Span <</ActualText (a BT note)>> BDC EMC"),
            "all",
            id="a text mark in a note",
        ),
        pytest.param(
            lambda writer, _: ArrayObject(
                [NullObject(), writer._add_object(_plain(LINES)), writer._add_object(NullObject())]
            ),
            "all",
            id="nulls among its content",
        ),
        pytest.param(lambda *_: NullObject(), "blank", id="null content"),
        pytest.param(lambda *_: _packed(_flushed(b"")), "blank", id="blank and never closed"),
        pytest.param(lambda *_: _plain(b""), "blank", id="blank"),
        pytest.param(lambda *_: _packed(zlib.compress(b"q Q")), "blank", id="blank and packed"),
        pytest.param(lambda *_: ArrayObject(), "blank", id="blank with no content listed"),
    ],
)
def test_a_damaged_page_is_told_apart_from_a_blank_one(pdf_factory, pages, content, found):
    path = pdf_factory("lecture.pdf", ["One", "Two", "Three"])
    writer = PdfWriter(clone_from=path)
    for number in pages:
        page = writer.pages[number - 1]
        made = content(writer, page)
        page[NameObject("/Contents")] = (
            IndirectObject(9999, 0, writer) if made is None else writer._add_object(made)
        )
    writer.write(path)
    if len(pages) == 3 and found in ("nothing", "blank"):
        with pytest.raises(ParseError) as refused:
            parse_file(path)
        assert refused.value.reason == ("unparseable" if found == "nothing" else "empty")
        return

    units = [unit for unit in parse_file(path) if unit.page_or_slide == 2]

    assert [unit.unreadable for unit in units] == {
        "nothing": [True],
        "part": [True, False],
        "all": [False],
        "blank": [],
    }[found]


def test_a_page_of_many_streams_is_looked_at_once(pdf_factory, monkeypatch):
    path = pdf_factory("lecture.pdf", ["One", "Two"])
    writer = PdfWriter(clone_from=path)
    line = b"BT /F1 12 Tf 72 %d Td (Line %d) Tj ET"
    streams = [writer._add_object(_packed(_flushed(line % (700 - n % 600, n)))) for n in range(400)]
    writer.pages[0][NameObject("/Contents")] = ArrayObject(streams)
    writer.write(path)
    looked_at = []
    real = parse_mod._breaks_off
    monkeypatch.setattr(
        parse_mod, "_breaks_off", lambda content: looked_at.append(content) or real(content)
    )

    first, second = parse_file(path)

    assert not first.unreadable and "Line 399" in first.text
    assert not second.unreadable
    assert len(looked_at) == 1


def _break_pages(path, numbers):
    """Pack these pages' words in a way nothing can unpack."""
    writer = PdfWriter(clone_from=path)
    for number in numbers:
        stream = DecodedStreamObject()
        stream.set_data(b"words")
        stream[NameObject("/Filter")] = NameObject("/Unknown")
        writer.pages[number - 1][NameObject("/Contents")] = writer._add_object(stream)
    writer.write(path)
    return path


class TestSlideNotes:
    def test_slide_with_no_notes_returns_empty(self, pptx_factory):
        import pptx

        path = pptx_factory("deck.pptx", ["Some text"])
        deck = pptx.Presentation(str(path))
        [slide] = deck.slides

        assert _slide_notes(slide) == ""

    def test_notes_slide_not_created_as_a_side_effect(self, pptx_factory):
        import pptx

        path = pptx_factory("deck.pptx", ["Some text"])
        deck = pptx.Presentation(str(path))
        [slide] = deck.slides

        _slide_notes(slide)

        assert slide.has_notes_slide is False

    def test_a_notes_part_with_no_text_frame_returns_empty(self, pptx_factory, monkeypatch):
        import pptx
        import pptx.slide

        path = pptx_factory("deck.pptx", ["Some text"], slide_notes=["Notes nobody can reach"])
        [slide] = pptx.Presentation(str(path)).slides
        monkeypatch.setattr(pptx.slide.NotesSlide, "notes_text_frame", property(lambda self: None))

        assert _slide_notes(slide) == ""

    def test_slide_with_notes_returns_the_notes_text(self, pptx_factory):
        import pptx

        path = pptx_factory("deck.pptx", ["Some text"], slide_notes=["Walk the third way slowly"])
        deck = pptx.Presentation(str(path))
        [slide] = deck.slides

        assert _slide_notes(slide) == "Walk the third way slowly"

    def test_body_and_notes_merged_into_one_unit(self, pptx_factory):
        path = pptx_factory(
            "deck.pptx",
            ["Aquinas: five ways"],
            slide_notes=["The third way is the one they always miss"],
        )

        [unit] = parse_file(path)

        assert unit.page_or_slide == 1
        body_i = unit.text.index("Aquinas: five ways")
        marker_i = unit.text.index("Speaker notes:")
        notes_i = unit.text.index("The third way is the one they always miss")
        assert body_i < marker_i < notes_i

    def test_notes_marker_present_and_unbracketed(self, pptx_factory):
        path = pptx_factory(
            "deck.pptx",
            ["Aquinas: five ways"],
            slide_notes=["The third way is the one they always miss"],
        )

        [unit] = parse_file(path)

        assert "Speaker notes:" in unit.text
        # Unbracketed on purpose: bracket-shaped context invites bracket-shaped output, in the
        # one place where [S#] is the citation vocabulary (ADR 0015 §②).
        assert "[Speaker notes]" not in unit.text

    def test_empty_notes_part_adds_no_marker(self, pptx_factory):
        """A notes part that EXISTS but is empty must not emit a bare, dangling marker.

        Probably the most common shape in a real deck: PowerPoint creates the notes part the
        moment anyone clicks into the notes pane, so "part present, text empty" is the default
        state of a deck someone merely looked at. Distinct from the no-notes case
        (`slide_notes=[None]`), which creates no part at all — here the part is real and
        `_slide_notes` returns "", so only the `notes.strip()` check stands between the student
        and an embedded "Speaker notes:" with nothing after it.

        Whitespace-only notes are the same case and covered alongside it.
        """
        for label, notes in (("empty", ""), ("whitespace", "   \n  ")):
            path = pptx_factory(f"deck-{label}.pptx", ["Body text here"], slide_notes=[notes])

            [unit] = parse_file(path)

            assert unit.text == "Body text here", f"{label} notes leaked into the unit"
            assert "Speaker notes:" not in unit.text

    def test_notes_only_slide_yields_a_unit(self, pptx_factory):
        path = pptx_factory(
            "deck.pptx",
            [None],
            slide_notes=["Notes are the only content on this slide"],
        )

        [unit] = parse_file(path)

        assert unit.page_or_slide == 1
        assert unit.text == "Speaker notes:\nNotes are the only content on this slide"

    def test_file_empty_only_when_no_slide_has_body_or_notes(self, pptx_factory):
        all_empty_path = pptx_factory("blank.pptx", [None, None], slide_notes=[None, None])

        with pytest.raises(ParseError) as exc_info:
            parse_file(all_empty_path)
        assert exc_info.value.reason == "empty"

        notes_only_path = pptx_factory(
            "notes-only.pptx", [None], slide_notes=["The only content is in the notes"]
        )

        units = parse_file(notes_only_path)  # must not raise

        assert len(units) == 1

    def test_corrupt_notes_part_keeps_body_text(self, pptx_factory, monkeypatch):
        import pptx.slide

        path = pptx_factory("deck.pptx", ["Some body text"])

        def _boom(self):
            raise RuntimeError("simulated corrupt notes part")

        monkeypatch.setattr(pptx.slide.Slide, "has_notes_slide", property(_boom))

        [unit] = parse_file(path)  # degrades (D2), does not raise

        assert "Some body text" in unit.text
        assert "Speaker notes:" not in unit.text

    def test_notes_do_not_leak_across_slides(self, pptx_factory):
        path = pptx_factory(
            "deck.pptx",
            ["Slide one body", "Slide two body"],
            slide_notes=["Slide one notes", "Slide two notes"],
        )

        units = parse_file(path)

        assert "Slide one notes" in units[0].text
        assert "Slide one notes" not in units[1].text
        assert "Slide two notes" in units[1].text
        assert "Slide two notes" not in units[0].text


class TestNulSanitization:
    """NUL (0x00) never leaves `parse_file` - the write path's one Postgres-fatal character.

    The real carrier is OCR junk on `Livingston Cosmogony.pdf` p.11 (dogfood corpus): one NUL
    that survived parse and chunking, was embedded (money spent), and then killed `index_file`'s
    insert with `psycopg.DataError: PostgreSQL text fields cannot contain NUL` - all-or-nothing
    rollback, file unindexable. These tests pin the fix at its chokepoint.

    The carrier cannot be synthesized honestly: reportlab substitutes NUL before it reaches the
    PDF bytes (it round-trips as a glyph-box, verified), and PPTX bodies are XML 1.0, which
    cannot represent NUL at all. So the format parser is PATCHED to emit the poisoned units -
    which also pins the sanitizer's LOCATION: it must live in `parse_file`, after format
    dispatch, where every format's output passes through it.
    """

    def _poisoned(self, texts, file="scan.pdf"):
        return [
            ParsedUnit(text=text, file=file, page_or_slide=i)
            for i, text in enumerate(texts, start=1)
        ]

    def test_nul_is_stripped_from_unit_text(self, monkeypatch, tmp_path):
        import gct.ingest.parse as parse_mod

        units = self._poisoned(["clean page", "ocr\x00junk\x00here"])
        monkeypatch.setattr(parse_mod, "_parse_pdf", lambda path, read: units)
        (tmp_path / "scan.pdf").write_bytes(b"%PDF-")  # dispatch is by suffix; content unused

        out = parse_file(tmp_path / "scan.pdf")

        assert [u.text for u in out] == ["clean page", "ocrjunkhere"]
        # Provenance is untouched by the scrub - same file, same page numbers.
        assert [(u.file, u.page_or_slide) for u in out] == [("scan.pdf", 1), ("scan.pdf", 2)]

    def test_nul_only_unit_is_dropped_like_an_empty_page(self, monkeypatch, tmp_path):
        import gct.ingest.parse as parse_mod

        units = self._poisoned(["\x00\x00 \x00", "real content"])
        monkeypatch.setattr(parse_mod, "_parse_pdf", lambda path, read: units)
        (tmp_path / "scan.pdf").write_bytes(b"%PDF-")

        out = parse_file(tmp_path / "scan.pdf")

        # The all-NUL page vanishes; the survivor keeps ITS OWN page number (no renumbering),
        # exactly like the existing blank-page behavior.
        assert [(u.text, u.page_or_slide) for u in out] == [("real content", 2)]

    def test_whole_file_of_nul_lands_on_the_empty_terminal(self, monkeypatch, tmp_path):
        import gct.ingest.parse as parse_mod

        units = self._poisoned(["\x00", "\x00 \x00"])
        monkeypatch.setattr(parse_mod, "_parse_pdf", lambda path, read: units)
        (tmp_path / "scan.pdf").write_bytes(b"%PDF-")

        with pytest.raises(ParseError) as excinfo:
            parse_file(tmp_path / "scan.pdf")

        # The existing `empty` terminal, not a new failure kind (ADR 0020's taxonomy is closed).
        assert excinfo.value.reason == "empty"


def _lose_third_page(path, found_there, nested):
    writer = PdfWriter(clone_from=path)
    lost = {
        "nothing": IndirectObject(9999, 0, writer),
        "null": NullObject(),
        "a number": writer._add_object(NumberObject(7)),
        "an empty page": writer._add_object(DictionaryObject()),
    }[found_there]
    pages = writer.root_object["/Pages"]
    first, second, fourth = pages["/Kids"]
    kids = [first, second, lost, fourth]
    if nested:
        inner = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Pages"),
                NameObject("/Parent"): writer.root_object.raw_get("/Pages"),
                NameObject("/Count"): NumberObject(2),
                NameObject("/Kids"): ArrayObject([second, lost]),
            }
        )
        kids = [first, writer._add_object(inner), fourth]
    pages[NameObject("/Kids")] = ArrayObject(kids)
    pages[NameObject("/Count")] = NumberObject(4)
    writer.write(path)


def _lose_object(path, reference, into_the_next=0):
    data = path.read_bytes()
    start = data.index(b"\n%d 0 obj" % reference.idnum) + 1
    end = data.index(b"endobj\n", start) + len(b"endobj\n") + into_the_next
    path.write_bytes(data[:start] + bytes(end - start) + data[end:])


def _lose_pages_after(path, count, listed):
    writer = PdfWriter(clone_from=path)
    pages = writer.root_object["/Pages"]
    pages["/Kids"].extend(IndirectObject(9999, 0, writer) for _ in range(count))
    pages[NameObject("/Count")] = NumberObject(listed)
    writer.write(path)
    return path


def _pdf_with_character_map(path, page_texts, character_map):
    """A PDF whose font says what each character code in `character_map` (hex) stands for."""
    writer = PdfWriter()
    named = {f"{ord(letter):02X}": f"{ord(letter):04X}" for letter in " abcdefghijklmnopqrstuvwxyz"}
    entries = [f"<{code}> <{target}>" for code, target in (named | character_map).items()]
    character_map_stream = DecodedStreamObject()
    character_map_stream.set_data(
        "\n".join(
            [
                "begincmap",
                "1 begincodespacerange",
                "<00> <FF>",
                "endcodespacerange",
                f"{len(entries)} beginbfchar",
                *entries,
                "endbfchar",
                "endcmap",
            ]
        ).encode()
    )
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
            NameObject("/ToUnicode"): writer._add_object(character_map_stream),
        }
    )
    fonts = DictionaryObject({NameObject("/F1"): writer._add_object(font)})
    for text in page_texts:
        page = writer.add_blank_page(width=612, height=792)
        page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): fonts})
        stream = DecodedStreamObject()
        stream.set_data(f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode())
        page[NameObject("/Contents")] = writer._add_object(stream)
    writer.write(path)
    return path


class TestHalvedCharacters:
    """A symbol above U+FFFF is two halves in UTF-16, and a PDF font can list them one by one.
    The library cannot store half a character, so one of these used to refuse the whole file."""

    def test_a_symbol_stored_as_two_halves_is_joined(self, tmp_path):
        path = _pdf_with_character_map(
            tmp_path / "darcy.pdf", ["the flux is AB times"], {"41": "D835", "42": "DC00"}
        )

        [unit] = parse_file(path)

        assert unit.text == "the flux is \U0001d400 times"

    @pytest.mark.parametrize("half", ["D835", "DC00"])
    def test_half_a_symbol_becomes_the_unreadable_character_mark(self, tmp_path, half):
        path = _pdf_with_character_map(
            tmp_path / "darcy.pdf", ["A flux is A times A"], {"41": half}
        )

        [unit] = parse_file(path)

        assert unit.text == "\ufffd flux is \ufffd times \ufffd"

    def test_a_page_of_only_halves_is_dropped_like_an_empty_page(self, tmp_path):
        path = _pdf_with_character_map(
            tmp_path / "darcy.pdf", ["first", "A AA", "third"], {"41": "D835"}
        )

        assert [(u.text, u.page_or_slide) for u in parse_file(path)] == [("first", 1), ("third", 3)]


def _pdf_with_compressed_page(path, decoded_size):
    writer = PdfWriter()
    page = writer.add_blank_page(width=612, height=792)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})}
    )
    text = b"BT /F1 12 Tf 72 720 Td (Visible fact) Tj ET\n"
    stream = DecodedStreamObject()
    stream.set_data(text + b" " * (decoded_size - len(text)))
    page[NameObject("/Contents")] = writer._add_object(stream.flate_encode())
    writer.write(path)
    return path


def _unpack(path):
    writer = PdfWriter(clone_from=path)
    [page] = writer.pages
    stream = DecodedStreamObject()
    stream.set_data(page["/Contents"].get_data())
    page[NameObject("/Contents")] = writer._add_object(stream)
    writer.write(path)
    return path


def _repack_as_ascii85(path):
    """ASCII85 only shrinks zero bytes, so the page ends with those in place of its spaces."""
    writer = PdfWriter(clone_from=path)
    [page] = writer.pages
    data = page["/Contents"].get_data()
    stream = DecodedStreamObject()
    stream.set_data(base64.a85encode(data.rstrip(b" ").ljust(len(data), b"\0")) + b"~>")
    stream[NameObject("/Filter")] = NameObject("/ASCII85Decode")
    page[NameObject("/Contents")] = writer._add_object(stream)
    writer.write(path)
    return path


def _pack_page_list(path, decoded_size):
    reader = PdfReader(path)
    size, root = reader.trailer["/Size"], reader.trailer.raw_get("/Root").idnum
    pages = reader.root_object.raw_get("/Pages").idnum
    [page] = reader.pages
    header = b"%d 0 " % pages
    page_list = b"<</Type/Pages/Count 1/Kids[%d 0 R]>>" % page.indirect_reference.idnum
    packed = zlib.compress((header + page_list).ljust(decoded_size))
    data = path.read_bytes()
    index = struct.pack(">BIBBIB", 2, size, 0, 1, len(data), 0)
    data += (
        b"%d 0 obj\n<</Type/ObjStm/N 1/First %d/Filter/FlateDecode/Length %d>>\n"
        b"stream\n%s\nendstream\nendobj\n"
    ) % (size, len(header), len(packed), packed)
    index_at = len(data)
    data += (
        b"%d 0 obj\n<</Type/XRef/Size %d/Root %d 0 R/Prev %d/W[1 4 1]/Index[%d 1 %d 1]"
        b"/Length %d>>\nstream\n%s\nendstream\nendobj\nstartxref\n%d\n%%%%EOF\n"
    ) % (size + 1, size + 2, root, reader._startxref, pages, size, len(index), index, index_at)
    path.write_bytes(data)
    return path


def _add_pictures(path, count, size):
    writer = PdfWriter(clone_from=path)
    for _ in range(count):
        picture = DecodedStreamObject()
        picture.set_data(bytes(size))
        writer._add_object(picture)
    writer.write(path)
    return path


def _add_parts(path, names):
    with zipfile.ZipFile(path, "a", zipfile.ZIP_DEFLATED) as archive:
        for name in names:
            archive.writestr(name, b"")


def _write_part(archive, name, prefix, zeros):
    with archive.open(name, "w") as part:
        part.write(prefix)
        for start in range(0, zeros, 1024 * 1024):
            part.write(bytes(min(1024 * 1024, zeros - start)))


def _add_zeros(path, name, size):
    with zipfile.ZipFile(path, "a", zipfile.ZIP_DEFLATED) as archive:
        _write_part(archive, name, b"", size)


def _pad_part(path, name, zeros):
    with zipfile.ZipFile(path) as archive:
        contents = {part.filename: archive.read(part) for part in archive.infolist()}
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        for part_name, data in contents.items():
            if part_name == name:
                _write_part(archive, name, data, zeros)
            else:
                archive.writestr(part_name, data)
    return contents[name]


def _rewrite_central_record(
    path,
    name,
    *,
    declared_size=None,
    flag_bits=None,
    crc=None,
    method=None,
    offset=None,
    new_name=None,
):
    data = bytearray(path.read_bytes())
    encoded = name.encode()
    at = data.find(b"PK\x01\x02")
    while at != -1:
        name_length = struct.unpack_from("<H", data, at + 28)[0]
        if data[at + 46 : at + 46 + name_length] == encoded:
            if flag_bits is not None:
                struct.pack_into("<H", data, at + 8, flag_bits)
            if method is not None:
                struct.pack_into("<H", data, at + 10, method)
            if crc is not None:
                struct.pack_into("<I", data, at + 16, crc)
            if declared_size is not None:
                struct.pack_into("<I", data, at + 24, declared_size)
            if offset is not None:
                struct.pack_into("<I", data, at + 42, offset)
            if new_name is not None:
                assert len(new_name) == name_length
                data[at + 46 : at + 46 + name_length] = new_name
            path.write_bytes(bytes(data))
            return
        at = data.find(b"PK\x01\x02", at + 4)
    raise AssertionError(f"{name} not in the central directory")


def _expanded_size(path):
    with zipfile.ZipFile(path) as archive:
        return sum(part.file_size for part in archive.infolist())


def _parse_with_peak(path):
    tracemalloc.start()
    try:
        try:
            outcome = parse_file(path)
        except ParseError as exc:
            outcome = exc
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    return outcome, peak


@pytest.fixture
def presentation_calls(monkeypatch):
    calls = []

    def _record(*args, **kwargs):
        calls.append(args)
        raise RuntimeError("python-pptx was asked to load this archive")

    monkeypatch.setattr("pptx.Presentation", _record)
    return calls


class TestPdfExpansionLimit:
    def test_stream_expanding_past_the_limit_is_too_long(self, tmp_path):
        path = _pdf_with_compressed_page(tmp_path / "bomb.pdf", parse_mod._PDF_STREAM_MAX_BYTES + 1)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "too_long"

    def test_stream_expanding_exactly_to_the_limit_parses(self, tmp_path):
        path = _pdf_with_compressed_page(tmp_path / "big.pdf", parse_mod._PDF_STREAM_MAX_BYTES)

        [unit] = parse_file(path)

        assert "Visible fact" in unit.text

    def test_an_ascii85_stream_has_the_same_limit(self, tmp_path):
        limit = parse_mod._PDF_STREAM_MAX_BYTES
        big = _repack_as_ascii85(_pdf_with_compressed_page(tmp_path / "big.pdf", limit))
        bomb = _repack_as_ascii85(_pdf_with_compressed_page(tmp_path / "bomb.pdf", limit + 1))

        [unit] = parse_file(big)
        with pytest.raises(ParseError) as exc_info:
            parse_file(bomb)

        assert "Visible fact" in unit.text
        assert exc_info.value.reason == "too_long"

    def test_a_page_stored_uncompressed_has_the_same_limit(self, tmp_path):
        limit = parse_mod._PDF_STREAM_MAX_BYTES
        big = _unpack(_pdf_with_compressed_page(tmp_path / "big.pdf", limit))
        bomb = _unpack(_pdf_with_compressed_page(tmp_path / "bomb.pdf", limit + 1))

        [unit] = parse_file(big)
        with pytest.raises(ParseError) as exc_info:
            parse_file(bomb)

        assert "Visible fact" in unit.text
        assert exc_info.value.reason == "too_long"

    def test_a_packed_page_list_has_the_same_limit(self, tmp_path):
        limit = parse_mod._PDF_STREAM_MAX_BYTES
        big = _pack_page_list(_pdf_with_compressed_page(tmp_path / "big.pdf", 1000), limit)
        bomb = _pack_page_list(_pdf_with_compressed_page(tmp_path / "bomb.pdf", 1000), limit + 1)

        [unit] = parse_file(big)
        with pytest.raises(ParseError) as exc_info:
            parse_file(bomb)

        assert "Visible fact" in unit.text
        assert exc_info.value.reason == "too_long"

    @pytest.mark.parametrize(
        ("found", "damaged"),
        [(b"%PDF-", b"junk\n%PDF-"), (b"startxref\n", b"startxref\n9")],
        ids=["junk before the file", "wrong place for the index"],
    )
    def test_a_damaged_pdf_bigger_than_the_limit_is_read(self, tmp_path, found, damaged):
        limit = parse_mod._PDF_STREAM_MAX_BYTES
        path = _pdf_with_compressed_page(tmp_path / "slides.pdf", 1000)
        data = _add_pictures(path, count=2, size=limit // 2 + 1).read_bytes()
        assert data.count(found) == 1
        path.write_bytes(data.replace(found, damaged))

        [unit] = parse_file(path)

        assert "Visible fact" in unit.text

    def test_a_stream_may_say_it_is_longer_than_its_file(self, tmp_path):
        path = _unpack(_pdf_with_compressed_page(tmp_path / "page.pdf", 1000))
        data = path.read_bytes()
        assert data.count(b"/Length 1000") == 1
        path.write_bytes(data.replace(b"/Length 1000", b"/Length 5000000"))

        [unit] = parse_file(path)

        assert "Visible fact" in unit.text

    @pytest.mark.parametrize("snapshot", [False, True])
    def test_repair_allowance_ends_before_reading_pages(self, tmp_path, monkeypatch, snapshot):
        limit = 4096
        monkeypatch.setattr(parse_mod, "_PDF_STREAM_MAX_BYTES", limit)
        path = _pdf_with_compressed_page(tmp_path / "slides.pdf", 1000)
        _add_pictures(path, count=2, size=limit)
        assert path.stat().st_size > limit
        source = parse_mod.FileSnapshot(path.name, path.read_bytes()) if snapshot else path
        seen = []

        def page_read(page, total):
            seen.append((page, total, get_configuration().maximum_declared_stream_length))

        [unit] = parse_file(source, read=page_read)

        assert "Visible fact" in unit.text
        assert seen == [(1, 1, limit)]

    def test_limits_do_not_outlive_the_parse(self, tmp_path):
        before = get_configuration()
        bomb = _pdf_with_compressed_page(tmp_path / "bomb.pdf", parse_mod._PDF_STREAM_MAX_BYTES + 1)

        with pytest.raises(ParseError):
            parse_file(bomb)

        assert get_configuration() is before


def _with_page_two(path, change):
    writer = PdfWriter(clone_from=path)
    change(writer, writer.pages[1])
    writer.write(path)
    return path


def _spoil_length(path):
    [_, page, _] = PdfReader(path).pages
    number = page.raw_get("/Contents").idnum
    data = path.read_bytes()
    start = data.index(b"\n%d 0 obj" % number)
    end = data.index(b"stream", start)
    written = re.sub(rb"/Length \d+", b"/Length %d 0 R" % number, data[start:end])
    path.write_bytes(data[:start] + written + data[end:])


def _font(writer, page, **parts):
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
            **{NameObject(f"/{name}"): part for name, part in parts.items()},
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})}
    )


def _backwards_widths(writer, page):
    widths = ArrayObject(NumberObject(n) for n in (90, 10, 500))
    below = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/CIDFontType2"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
            NameObject("/W"): widths,
        }
    )
    _font(
        writer,
        page,
        Subtype=NameObject("/Type0"),
        Encoding=NameObject("/Identity-H"),
        DescendantFonts=ArrayObject([writer._add_object(below)]),
    )


def _overlong_character_code(writer, page):
    table = _plain(
        b"begincmap\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n"
        b"1 beginbfchar\n<" + b"41" * 40 + b"> <0041>\nendbfchar\nendcmap"
    )
    _font(writer, page, Subtype=NameObject("/Type1"), ToUnicode=writer._add_object(table))


def _endless_name(_, page):
    page["/Contents"][NameObject("/" + "N" * 5000)] = NumberObject(1)


def _content_packed_with(name):
    def change(writer, page):
        packed = _packed(b"\x0b\x02\x80words\x03", name)
        page[NameObject("/Contents")] = writer._add_object(packed)

    return change


class TestDamageIsNotCalledTooLong:
    @pytest.mark.parametrize(
        "damage",
        [
            _spoil_length,
            lambda path: _with_page_two(path, _backwards_widths),
            lambda path: _with_page_two(path, _overlong_character_code),
            lambda path: _with_page_two(path, _content_packed_with("/BrotliDecode")),
            lambda path: _with_page_two(path, _endless_name),
        ],
        ids=["points at itself", "font widths", "font characters", "Brotli", "a name"],
    )
    def test_a_damaged_page_costs_only_itself(self, pdf_factory, damage):
        path = pdf_factory("damaged.pdf", ["First", "Second", "Third"])
        damage(path)

        units = parse_file(path)

        assert [(u.page_or_slide, u.text.strip()) for u in units] == [
            (1, "First"),
            (2, ""),
            (3, "Third"),
        ]

    def test_a_stated_length_is_a_limit_only_when_the_file_could_hold_it(
        self, pdf_factory, monkeypatch
    ):
        monkeypatch.setattr(parse_mod, "_PDF_STREAM_MAX_BYTES", 400)
        path = pdf_factory("lecture.pdf", ["First", "Second", "Third"])
        whole = path.read_bytes()
        packed = re.compile(rb"/Filter \[ /ASCII85Decode /FlateDecode \] /Length \d+")
        [_, second, _] = packed.finditer(whole)
        found = []

        for length in (len(whole) - 1, 900_000):
            stated = (b"/Length %d" % length).ljust(second.end() - second.start())
            data = whole[: second.start()] + stated + whole[second.end() :]
            path.write_bytes(data)
            try:
                found.append([u.page_or_slide for u in parse_file(path) if u.unreadable])
            except ParseError as exc:
                found.append(exc.reason)

        assert found == ["too_long", [2]]

    def test_a_long_page_that_does_not_state_its_length_is_still_too_long(
        self, tmp_path, monkeypatch
    ):
        path = _unpack(_pdf_with_compressed_page(tmp_path / "long.pdf", 30_000))
        data = path.read_bytes()
        assert data.count(b"/Length 30000") == 1
        path.write_bytes(data.replace(b"/Length 30000", b"/Longer 30000"))
        monkeypatch.setattr(parse_mod, "_PDF_STREAM_MAX_BYTES", 20_000)

        with pytest.raises(ParseError) as caught:
            parse_file(path)

        assert caught.value.reason == "too_long"

    def test_an_index_that_states_too_many_entries_is_unparseable(self, pdf_factory):
        path = pdf_factory("lecture.pdf", ["First"])
        whole = path.read_bytes()
        path.write_bytes(re.sub(rb"(xref\n0 \d+)\n", rb"\g<1>9", whole, count=1))

        with pytest.raises(ParseError) as caught:
            parse_file(path)

        assert caught.value.reason == "unparseable"

    def test_a_pdf_packed_with_brotli_is_unparseable(self, pdf_factory):
        path = pdf_factory("lecture.pdf", ["First"])
        writer = PdfWriter(clone_from=path)
        _content_packed_with("/BrotliDecode")(writer, writer.pages[0])
        writer.write(path)

        with pytest.raises(ParseError) as caught:
            parse_file(path)

        assert caught.value.reason == "unparseable"

    def test_a_list_of_pages_that_points_at_itself_is_unparseable(self, tmp_path):
        path = _pack_page_list(_pdf_with_compressed_page(tmp_path / "lecture.pdf", 1000), 1000)
        data = path.read_bytes()
        [[number, packed]] = re.findall(rb"(\d+) 0 obj\n<</Type/ObjStm.*?(/Filter.*?)>>", data)
        path.write_bytes(data.replace(packed, (b"/Length %s 0 R" % number).ljust(len(packed))))

        with pytest.raises(ParseError) as caught:
            parse_file(path)

        assert caught.value.reason == "unparseable"


class TestPptxArchiveLimits:
    def test_too_many_parts_is_too_long(self, pptx_factory, presentation_calls):
        path = pptx_factory("deck.pptx", ["Some text"])
        with zipfile.ZipFile(path) as archive:
            existing = len(archive.infolist())
        _add_parts(
            path, [f"ppt/extra/{i}.xml" for i in range(parse_mod._PPTX_MAX_PARTS - existing + 1)]
        )

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "too_long"
        assert presentation_calls == []

    def test_part_declaring_more_than_the_limit_is_refused_before_copying(
        self, pptx_factory, presentation_calls
    ):
        path = pptx_factory("deck.pptx", ["Some text"])
        _add_parts(path, ["ppt/media/padding.bin"])
        _rewrite_central_record(
            path, "ppt/media/padding.bin", declared_size=parse_mod._PPTX_MAX_PART_BYTES + 1
        )

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "too_long"
        assert presentation_calls == []

    @pytest.mark.parametrize("name", ["ppt/slides/extra.xml", "ppt/slides/_rels/extra.XML.RELS"])
    def test_a_part_of_text_has_a_lower_limit_than_a_picture(
        self, pptx_factory, presentation_calls, name
    ):
        limit = parse_mod._PPTX_MAX_XML_BYTES
        path = pptx_factory("deck.pptx", ["Some text"])
        _add_parts(path, [name, "ppt/media/picture.bin"])
        _rewrite_central_record(path, name, declared_size=limit + 1)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "too_long"
        assert presentation_calls == []
        assert limit < parse_mod._PPTX_MAX_PART_BYTES

    @pytest.mark.parametrize(
        ("listed_by", "name", "added"),
        [
            ("Override PartName", "/ppt/slides/Extra.dat", "ppt/slides/extra.dat"),
            ("Default Extension", "DAT", "ppt/slides/extra.dat"),
            ("Default Extension", "", "ppt/slides/extra"),
        ],
    )
    def test_a_slide_has_the_lower_limit_whatever_its_name_ends_in(
        self, pptx_factory, presentation_calls, listed_by, name, added
    ):
        path = pptx_factory("deck.pptx", ["Some text"])
        slide = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"
        with zipfile.ZipFile(path) as archive:
            contents = {part.filename: archive.read(part) for part in archive.infolist()}
        contents["[Content_Types].xml"] = contents["[Content_Types].xml"].replace(
            b"</Types>", f'<{listed_by}="{name}" ContentType="{slide}"/></Types>'.encode()
        )
        with zipfile.ZipFile(path, "w") as archive:
            for part, data in contents.items():
                archive.writestr(part, data)
        _add_parts(path, [added])
        _rewrite_central_record(path, added, declared_size=parse_mod._PPTX_MAX_XML_BYTES + 1)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "too_long"
        assert presentation_calls == []

    @pytest.mark.parametrize("declared", [True, False])
    def test_the_text_of_all_slides_together_has_a_limit(
        self, pptx_factory, presentation_calls, monkeypatch, declared
    ):
        path = pptx_factory("deck.pptx", ["Some text"])
        existing = _expanded_size(path)
        monkeypatch.setattr(parse_mod, "_PPTX_MAX_ALL_XML_BYTES", existing + 1_500_000)
        if not declared:
            monkeypatch.setattr(parse_mod, "_check_declared_sizes", lambda path, parts, xml: None)
        _add_zeros(path, "ppt/media/picture.bin", 2_000_000)
        with pytest.raises(ParseError) as exc_info:
            parse_file(path)
        assert exc_info.value.reason == "unparseable"
        assert len(presentation_calls) == 1
        presentation_calls.clear()
        for number in (1, 2):
            _add_zeros(path, f"ppt/slides/extra{number}.xml", 1_000_000)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "too_long"
        assert presentation_calls == []

    def test_parts_declaring_more_than_the_total_are_refused_before_copying(
        self, pptx_factory, presentation_calls
    ):
        path = pptx_factory("deck.pptx", ["Some text"])
        existing = _expanded_size(path)
        _add_parts(path, ["ppt/media/a.bin", "ppt/media/b.bin"])
        _rewrite_central_record(
            path, "ppt/media/a.bin", declared_size=parse_mod._PPTX_MAX_PART_BYTES
        )
        _rewrite_central_record(
            path,
            "ppt/media/b.bin",
            declared_size=parse_mod._PPTX_MAX_TOTAL_BYTES
            - parse_mod._PPTX_MAX_PART_BYTES
            - existing
            + 1,
        )

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "too_long"
        assert presentation_calls == []

    def test_counted_part_past_the_limit_is_too_long_without_the_declared_check(
        self, pptx_factory, presentation_calls, monkeypatch
    ):
        monkeypatch.setattr(parse_mod, "_check_declared_sizes", lambda path, parts, xml: None)
        monkeypatch.setattr(parse_mod, "_PPTX_MAX_PART_BYTES", 1024 * 1024)
        path = pptx_factory("deck.pptx", ["Some text"])
        _add_zeros(path, "ppt/media/padding.bin", 1024 * 1024 + 1)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "too_long"
        assert presentation_calls == []

    def test_counted_total_past_the_limit_is_too_long_without_the_declared_check(
        self, pptx_factory, presentation_calls, monkeypatch
    ):
        monkeypatch.setattr(parse_mod, "_check_declared_sizes", lambda path, parts, xml: None)
        path = pptx_factory("deck.pptx", ["Some text"])
        monkeypatch.setattr(parse_mod, "_PPTX_MAX_PART_BYTES", 1024 * 1024)
        monkeypatch.setattr(parse_mod, "_PPTX_MAX_TOTAL_BYTES", _expanded_size(path) + 1024 * 1024)
        _add_zeros(path, "ppt/media/a.bin", 1024 * 1024)
        _add_zeros(path, "ppt/media/b.bin", 1)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "too_long"
        assert presentation_calls == []

    def test_part_understating_its_size_is_refused_without_expanding(
        self, pptx_factory, presentation_calls
    ):
        path = pptx_factory("deck.pptx", ["Some text"])
        _add_zeros(path, "ppt/slides/liar.xml", 64 * 1024 * 1024)
        _rewrite_central_record(path, "ppt/slides/liar.xml", declared_size=10)
        assert path.stat().st_size < 1024 * 1024

        outcome, peak = _parse_with_peak(path)

        assert isinstance(outcome, ParseError)
        assert outcome.reason == "unparseable"
        assert presentation_calls == []
        assert peak < 8 * 1024 * 1024

    def test_slide_hiding_bytes_behind_a_matching_checksum_is_never_expanded(self, pptx_factory):
        path = pptx_factory("deck.pptx", ["Some text"])
        slide = _pad_part(path, "ppt/slides/slide1.xml", 64 * 1024 * 1024)
        _rewrite_central_record(
            path, "ppt/slides/slide1.xml", declared_size=len(slide), crc=zlib.crc32(slide)
        )
        assert path.stat().st_size < 1024 * 1024

        outcome, peak = _parse_with_peak(path)

        assert [unit.text for unit in outcome] == ["Some text"]
        assert peak < 16 * 1024 * 1024

    def test_unreferenced_parts_hiding_bytes_are_never_expanded(self, pptx_factory):
        path = pptx_factory("deck.pptx", ["Some text"])
        names = [f"ppt/media/hidden{i}.bin" for i in range(8)]
        for name in names:
            _add_zeros(path, name, 8 * 1024 * 1024)
        for name in names:
            _rewrite_central_record(path, name, declared_size=10, crc=zlib.crc32(bytes(10)))

        outcome, peak = _parse_with_peak(path)

        assert [unit.text for unit in outcome] == ["Some text"]
        assert peak < 16 * 1024 * 1024

    def test_unsupported_compression_method_is_unparseable(self, pptx_factory, presentation_calls):
        path = pptx_factory("deck.pptx", ["Some text"])
        _rewrite_central_record(path, "ppt/presentation.xml", method=zipfile.ZIP_BZIP2)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"
        assert presentation_calls == []

    def test_repeated_part_name_is_unparseable(self, pptx_factory, presentation_calls):
        path = pptx_factory("deck.pptx", ["Some text"])
        with pytest.warns(UserWarning, match="Duplicate name"):
            _add_parts(path, ["ppt/presentation.xml"])

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"
        assert presentation_calls == []

    def test_part_name_repeated_in_other_case_is_unparseable(
        self, pptx_factory, presentation_calls
    ):
        path = pptx_factory("deck.pptx", ["Some text"])
        _add_parts(path, ["PPT/PRESENTATION.XML"])

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"
        assert presentation_calls == []

    @pytest.mark.parametrize(
        "damage",
        [
            {"new_name": b"\x00pt/presentation.xml"},
            {"new_name": b"\xffpt/presentation.xml", "flag_bits": 0x800},
            {"offset": 0x7FFFFFFF},
            {"new_name": b"ppt/presentation.xmm"},
        ],
        ids=["nul-led-name", "invalid-utf8-name", "offset-past-end", "name-differs-from-header"],
    )
    def test_malformed_entry_is_unparseable(self, pptx_factory, presentation_calls, damage):
        path = pptx_factory("deck.pptx", ["Some text"])
        _rewrite_central_record(path, "ppt/presentation.xml", **damage)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"
        assert presentation_calls == []

    def test_slide_list_pointing_at_a_missing_relationship_is_unparseable(self, pptx_factory):
        path = pptx_factory("deck.pptx", ["Some text"])
        with zipfile.ZipFile(path) as archive:
            contents = {part.filename: archive.read(part) for part in archive.infolist()}
        contents["ppt/presentation.xml"] = re.sub(
            rb'(<p:sldId [^>]*r:id=")rId\d+', rb"\1rId999", contents["ppt/presentation.xml"]
        )
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
            for name, data in contents.items():
                archive.writestr(name, data)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "unparseable"

    def test_zip_encrypted_part_is_protected(self, pptx_factory, presentation_calls):
        path = pptx_factory("deck.pptx", ["Some text"])
        _rewrite_central_record(path, "ppt/presentation.xml", flag_bits=0x1)

        with pytest.raises(ParseError) as exc_info:
            parse_file(path)

        assert exc_info.value.reason == "protected"
        assert presentation_calls == []

    def test_ordinary_deck_passes_the_check(self, pptx_factory):
        path = pptx_factory("deck.pptx", ["Slide one", "Slide two"])

        units = parse_file(path)

        assert [u.page_or_slide for u in units] == [1, 2]


@pytest.mark.parametrize("small", ["*", "th", "2"])
def test_a_paragraph_of_very_many_raised_pieces_is_read_in_a_moment(small):
    main = "http://schemas.openxmlformats.org/drawingml/2006/main"
    pair = (
        f"<a:r><a:t>word</a:t></a:r><a:r><a:rPr baseline='30000'/><a:t>{small}</a:t></a:r>"
        "<a:r><a:t/></a:r>"
    )
    paragraph = etree.fromstring(f"<a:p xmlns:a='{main}'>{pair * 25_000}</a:p>")
    began = time.process_time()

    text = parse_mod.written(parse_mod.paragraph_pieces(paragraph))

    assert text.startswith("word") and text.count("word") == 25_000
    assert time.process_time() - began < 5


def test_a_paragraph_of_very_many_plain_pieces_is_read_in_a_moment():
    main = "http://schemas.openxmlformats.org/drawingml/2006/main"
    pieces = f"<a:r><a:t>{'word ' * 20}</a:t></a:r>" * 80_000
    paragraph = etree.fromstring(f"<a:p xmlns:a='{main}'>{pieces}</a:p>")
    began = time.process_time()

    assert parse_mod.written(parse_mod.paragraph_pieces(paragraph)) == "word " * 1_600_000

    assert time.process_time() - began < 5
