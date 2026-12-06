"""The #275 throwaway prototype, `prototype/citation_view.py`. Loaded from its file.

Every file here is made up on the fly; no real course file is used.
"""

from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import re
import shutil
import sys
from pathlib import Path

import pytest
from pptx import Presentation
from pptx.util import Inches
from reportlab.pdfgen import canvas

from gct.library import Library
from gct.library.importer import import_file

SCRIPT = Path(__file__).resolve().parents[2] / "prototype" / "citation_view.py"
_spec = importlib.util.spec_from_file_location("citation_view_under_test", SCRIPT)
assert _spec is not None and _spec.loader is not None
view = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = view
_spec.loader.exec_module(view)

LINES = 40
WORDS_PER_LINE = 10
TOP, LEADING, PAGE_HEIGHT = 760, 18, 792


def line_words(line: int) -> list[str]:
    return [f"w{line:02d}x{k}" for k in range(WORDS_PER_LINE)]


def make_pdf(path: Path) -> Path:
    """One page of 40 lines, 10 words each: more than one 250-word passage."""
    buffer = io.BytesIO()
    page = canvas.Canvas(buffer, pagesize=(612, PAGE_HEIGHT))
    page.setFont("Helvetica", 9)
    for line in range(LINES):
        page.drawString(40, TOP - line * LEADING, " ".join(line_words(line)))
    page.showPage()
    page.save()
    path.write_bytes(buffer.getvalue())
    return path


def make_pptx(path: Path, notes: str | None = None) -> Path:
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    first = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1))
    first.text_frame.text = "Rivers carry sediment"
    second = slide.shapes.add_textbox(Inches(1), Inches(4), Inches(4), Inches(1))
    second.text_frame.text = "Deltas form at the mouth"
    other = deck.slides.add_slide(deck.slide_layouts[6])
    other.shapes.add_textbox(
        Inches(1), Inches(1), Inches(4), Inches(1)
    ).text_frame.text = "A second slide"
    if notes:
        slide.notes_slide.notes_text_frame.text = notes
    deck.save(str(path))
    return path


def library_with(tmp_path: Path, *files: Path) -> Path:
    path = tmp_path / "library.sqlite3"
    with Library(path) as library:
        target = library.create_class("Practice")
        for file in files:
            import_file(library, target.id, file)
    return path


@pytest.fixture
def pdf_library(tmp_path):
    return library_with(tmp_path, make_pdf(tmp_path / "notes.pdf"))


def test_marked_text_span_holds_exactly_each_passage(pdf_library):
    [document] = view.load_documents(pdf_library)
    assert len(document.passages) > 1
    for passage in document.passages:
        text = document.pages[passage.page]
        start, end = view.marked_text_span(text, passage.text)
        assert text[start:end].split() == passage.text.split()


def test_marked_text_span_is_none_for_text_not_on_the_page():
    assert view.marked_text_span("one two three", "two four") is None


def test_pdf_marks_sit_on_the_lines_that_hold_the_passage(pdf_library):
    [document] = view.load_documents(pdf_library)
    second = document.passages[1]
    words = second.text.split()
    first_line, last_line = int(words[0][1:3]), int(words[-1][1:3])
    marks = view.pdf_marks(document.original, 1, document.pages[1], second.text)

    assert marks.matched_words == marks.passage_words == len(words)
    assert len(marks.boxes) == last_line - first_line + 1
    for line, (_, top, _, bottom) in enumerate(marks.boxes, start=first_line):
        baseline = 1 - (TOP - line * LEADING) / PAGE_HEIGHT
        assert top < baseline + 0.005 and bottom > baseline - 0.02
        assert bottom - top < LEADING / PAGE_HEIGHT


def test_pdfium_words_have_their_own_characters(pdf_library):
    [document] = view.load_documents(pdf_library)
    pdf = view.pdfium.PdfDocument(document.original)
    textpage = pdf[0].get_textpage()
    words = view.pdfium_words(textpage)
    assert [text for text, _ in words] == [w for line in range(LINES) for w in line_words(line)]
    for _, chars in words:
        tops = {round(textpage.get_charbox(i)[3]) for i in chars}
        assert max(tops) - min(tops) <= 2


def test_pdf_marks_place_a_word_hyphenated_across_two_lines(tmp_path):
    buffer = io.BytesIO()
    page = canvas.Canvas(buffer, pagesize=(612, PAGE_HEIGHT))
    page.setFont("Helvetica", 9)
    page.drawString(40, 700, "the Enlight-")
    page.drawString(40, 682, "ened One went")
    page.showPage()
    page.save()
    (tmp_path / "hyphen.pdf").write_bytes(buffer.getvalue())
    path = library_with(tmp_path, tmp_path / "hyphen.pdf")
    [document] = view.load_documents(path)
    [passage] = document.passages

    marks = view.pdf_marks(document.original, 1, document.pages[1], passage.text)

    assert marks.matched_words == marks.passage_words == 5
    assert len(marks.boxes) == 2


def test_slide_marks_mark_the_text_boxes_of_the_passage(tmp_path):
    deck = make_pptx(tmp_path / "deck.pptx")
    marks = view.slide_marks(
        deck.read_bytes(), 1, "Rivers carry sediment\nDeltas form at the mouth"
    )
    assert marks.matched_words == marks.passage_words == 8
    assert [round(box[1], 3) for box in marks.boxes] == [round(1 / 7.5, 3), round(4 / 7.5, 3)]
    assert marks.note == ""


def test_slide_marks_say_when_part_of_the_passage_is_speaker_notes(tmp_path):
    deck = make_pptx(tmp_path / "deck.pptx", notes="Ask about the Nile")
    path = library_with(tmp_path, deck)
    [document] = view.load_documents(path)
    [passage] = [p for p in document.passages if p.page == 1]
    marks = view.slide_marks(document.original, 1, passage.text)
    assert len(marks.boxes) == 2
    assert "4 of the passage's words are speaker notes" in marks.note


def test_one_slide_deck_keeps_only_the_chosen_slide(tmp_path):
    deck = make_pptx(tmp_path / "deck.pptx")
    kept = Presentation(io.BytesIO(view.one_slide_deck(deck.read_bytes(), 2)))
    assert [[s.text_frame.text for s in slide.shapes] for slide in kept.slides] == [
        ["A second slide"]
    ]


@pytest.mark.skipif(shutil.which("qlmanage") is None, reason="slide pictures need macOS")
def test_slide_png_draws_the_slide(tmp_path):
    deck = make_pptx(tmp_path / "deck.pptx")
    png = view.slide_png(deck.read_bytes(), 1, size=400)
    assert png is not None and png.startswith(b"\x89PNG")


def _page_data(page: Path) -> dict:
    found = re.search(r"const DATA = (.*);\n", page.read_text())
    assert found is not None
    return json.loads(found.group(1).replace("<\\/", "</"))


def test_main_reads_a_copy_and_imports_only_into_the_copy(tmp_path, pdf_library):
    before = hashlib.sha256(pdf_library.read_bytes()).hexdigest()
    deck = make_pptx(tmp_path / "deck.pptx")
    out = tmp_path / "out"

    code = view.main(
        ["--library", str(pdf_library), "--import", str(deck), "--out", str(out), "--no-open"]
    )

    assert code == 0
    assert hashlib.sha256(pdf_library.read_bytes()).hexdigest() == before
    data = _page_data(out / "index.html")
    labels = [p["label"] for p in data["passages"]]
    assert any(label.startswith("deck.pptx, slide 1") for label in labels)
    assert any(label.startswith("notes.pdf, page 1") for label in labels)
    assert all(p["span"] is not None for p in data["passages"])
    pdf_pages = [page for key, page in data["pages"].items() if page["picture"]]
    assert pdf_pages and all((out / page["picture"]).is_file() for page in pdf_pages)


def test_main_refuses_a_missing_library(tmp_path, capsys):
    assert view.main(["--library", str(tmp_path / "none.sqlite3"), "--no-open"]) == 1
    assert "There is no library" in capsys.readouterr().err


def test_slide_marks_skip_text_boxes_outside_the_passage(tmp_path):
    deck = make_pptx(tmp_path / "deck.pptx")
    marks = view.slide_marks(deck.read_bytes(), 1, "Rivers carry sediment")
    assert [round(box[1], 3) for box in marks.boxes] == [round(1 / 7.5, 3)]
