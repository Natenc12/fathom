"""Edges of reading a file and drawing its pages: a deck exactly at the limits, and a drawing
process that dies or is stopped between two pages."""

from __future__ import annotations

import zipfile
from pathlib import Path

import pytest
from reportlab.pdfgen import canvas

from gct.ingest import parse
from gct.ingest.apart import Drawer, DrawingInterrupted


@pytest.mark.parametrize("declared", [True, False], ids=["by its own sizes", "by what is unpacked"])
def test_a_deck_exactly_at_the_unpacked_limits_is_read(pptx_factory, monkeypatch, declared: bool):
    path = pptx_factory("deck.pptx", ["Base flow is fed by groundwater."])
    with zipfile.ZipFile(path) as archive:
        sizes = [part.file_size for part in archive.infolist()]
    monkeypatch.setattr(parse, "_PPTX_MAX_PARTS", len(sizes))
    monkeypatch.setattr(parse, "_PPTX_MAX_PART_BYTES", max(sizes))
    monkeypatch.setattr(parse, "_PPTX_MAX_TOTAL_BYTES", sum(sizes))
    if not declared:
        monkeypatch.setattr(parse, "_check_declared_sizes", lambda path, parts: None)

    [slide] = parse.parse_file(path)

    assert slide.text == "Base flow is fed by groundwater."


def a_pdf(path: Path, pages: int) -> bytes:
    pdf = canvas.Canvas(str(path), pagesize=(200, 200))
    for number in range(1, pages + 1):
        pdf.drawString(20, 100, f"Page {number} of {path.stem}")
        pdf.showPage()
    pdf.save()
    return path.read_bytes()


def drawn(used: Drawer, name: str, original: bytes, page: int) -> bytes:
    [picture] = used.draw(name, lambda: original, ".pdf", [page]).drawn.pictures
    assert picture.page_or_slide == page
    return picture.image


def test_a_page_is_still_drawn_after_the_drawing_process_died_unnoticed(tmp_path: Path):
    used = Drawer()
    lecture = a_pdf(tmp_path / "lecture.pdf", 2)
    try:
        wanted = drawn(used, "lecture", lecture, 2)
        first = used._process
        assert first is not None
        first.kill()
        first.wait(timeout=10)

        assert drawn(used, "lecture", lecture, 2) == wanted
        assert used._process is not first
    finally:
        used.stop()


def test_stopping_ends_the_drawing_process_and_the_next_page_starts_a_new_one(tmp_path: Path):
    used = Drawer()
    lecture = a_pdf(tmp_path / "lecture.pdf", 2)
    try:
        wanted = drawn(used, "lecture", lecture, 1)
        first = used._process
        assert first is not None

        used.stop()

        assert first.returncode is not None
        assert drawn(used, "lecture", lecture, 1) == wanted
    finally:
        used.stop()


def test_a_drawing_that_was_interrupted_leaves_nothing_for_the_next_file(tmp_path: Path):
    class Stopped(Exception):
        pass

    def stop() -> None:
        raise Stopped

    used = Drawer()
    lecture, notes = a_pdf(tmp_path / "lecture.pdf", 2), a_pdf(tmp_path / "notes.pdf", 2)
    try:
        wanted = drawn(used, "notes", notes, 1)
        assert drawn(used, "lecture", lecture, 1) != wanted
        used.stop()
        with pytest.raises(DrawingInterrupted):
            used.draw("lecture", lambda: lecture, ".pdf", [1, 2], stop=stop)

        assert used._process is None
        assert drawn(used, "notes", notes, 1) == wanted
    finally:
        used.stop()
