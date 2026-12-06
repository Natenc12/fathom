"""Throwaway prototype for #275: show a cited passage's source two ways, side by side.

Left: a picture of the real page or slide, with the passage marked on it.
Right: the page's stored text, with the passage marked.

This branch is never merged into main. It reads a COPY of the library and never writes to the
library it was given.

    uv run python prototype/citation_view.py
    uv run python prototype/citation_view.py --import ~/Downloads/notes.pdf ~/Downloads/deck.pptx

The library is --library, else GCT_LIBRARY, else ~/tutor.sqlite3. --import adds files to the
copy only. Slide pictures need macOS (Quick Look, `qlmanage`).
"""

from __future__ import annotations

import argparse
import difflib
import io
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import webbrowser
from dataclasses import dataclass, field
from pathlib import Path

import pypdfium2 as pdfium
from pptx import Presentation

from gct.ingest.parse import _frame_lines, _graphic_lines, _iter_shapes
from gct.library import Library
from gct.library.importer import import_file
from gct.text_forms import comparable

NOTES_MARKER = "Speaker notes:"
PROTOTYPE_CLASS = "Citation prototype"


@dataclass
class Passage:
    stable_id: str
    page: int
    ordinal: int
    text: str


@dataclass
class Document:
    filename: str
    original: bytes
    pages: dict[int, str]
    passages: list[Passage] = field(default_factory=list)

    @property
    def kind(self) -> str:
        return Path(self.filename).suffix.lower().lstrip(".")


# A mark on a picture: fractions of the picture's width and height, from its top-left corner.
Box = tuple[float, float, float, float]


def copy_library(source: Path, destination: Path) -> None:
    """Copy a library with SQLite's backup, opening the source read-only."""
    reader = sqlite3.connect(f"{source.resolve().as_uri()}?mode=ro", uri=True)
    writer = sqlite3.connect(destination)
    try:
        reader.backup(writer)
    finally:
        writer.close()
        reader.close()


def import_into_copy(copy: Path, files: list[Path]) -> list[str]:
    messages = []
    with Library(copy) as library:
        existing = {c.name: c for c in library.list_classes()}
        target = existing.get(PROTOTYPE_CLASS) or library.create_class(PROTOTYPE_CLASS)
        for file in files:
            messages.append(import_file(library, target.id, file).message)
    return messages


def load_documents(library: Path) -> list[Document]:
    connection = sqlite3.connect(f"{library.resolve().as_uri()}?mode=ro", uri=True)
    try:
        documents = []
        for doc_id, filename, original in connection.execute(
            "SELECT id, filename, original FROM documents ORDER BY filename"
        ):
            pages = dict(
                connection.execute(
                    "SELECT page_or_slide, text FROM pages WHERE document_id = ?", (doc_id,)
                ).fetchall()
            )
            passages = [
                Passage(*row)
                for row in connection.execute(
                    "SELECT stable_id, page_or_slide, ordinal, text FROM passages"
                    " WHERE document_id = ? ORDER BY page_or_slide, ordinal",
                    (doc_id,),
                )
            ]
            documents.append(Document(filename, original, pages, passages))
        return documents
    finally:
        connection.close()


def _words(text: str) -> list[re.Match[str]]:
    return list(re.finditer(r"\S+", text))


def passage_word_range(page_text: str, passage_text: str) -> tuple[int, int] | None:
    """The passage's words as a [start, end) range of the page's words, or None."""
    page = [comparable(m.group()) for m in _words(page_text)]
    wanted = [comparable(w) for w in passage_text.split()]
    for start in range(len(page) - len(wanted) + 1):
        if page[start : start + len(wanted)] == wanted:
            return start, start + len(wanted)
    return None


def marked_text_span(page_text: str, passage_text: str) -> tuple[int, int] | None:
    """The passage as a [start, end) character span of the page text, or None."""
    found = passage_word_range(page_text, passage_text)
    if found is None:
        return None
    words = _words(page_text)
    return words[found[0]].start(), words[found[1] - 1].end()


# --- PDF: draw the page, find the passage's words in the PDF's own text layer --------------


@dataclass
class PictureMarks:
    boxes: list[Box]
    matched_words: int
    passage_words: int
    note: str = ""


def pdf_page_png(original: bytes, page: int, scale: float = 2.0) -> bytes:
    document = pdfium.PdfDocument(original)
    try:
        image = document[page - 1].render(scale=scale).to_pil()
        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        return buffer.getvalue()
    finally:
        document.close()


def pdf_marks(original: bytes, page: int, page_text: str, passage_text: str) -> PictureMarks:
    """Boxes around the passage's words on the drawn PDF page.

    The stored page text came from pypdf; the boxes come from pdfium's reading of the same page.
    The two readings can differ, so the stored page's words are aligned with pdfium's words, and
    a passage word with no partner in pdfium's reading gets no box.
    """
    wanted = passage_word_range(page_text, passage_text)
    total = len(passage_text.split())
    if wanted is None:
        return PictureMarks([], 0, total, "The passage was not found in the stored page text.")
    document = pdfium.PdfDocument(original)
    try:
        pdf_page = document[page - 1]
        width, height = pdf_page.get_size()
        left0, bottom0, _, _ = pdf_page.get_cropbox()
        textpage = pdf_page.get_textpage()
        pdf_words = pdfium_words(textpage)
        stored = [comparable(m.group()) for m in _words(page_text)]
        theirs = [comparable(text) for text, _ in pdf_words]
        matcher = difflib.SequenceMatcher(None, stored, theirs, autojunk=False)
        partner = {}
        for block in matcher.get_matching_blocks():
            for k in range(block.size):
                partner[block.a + k] = block.b + k
        char_boxes: list[Box] = []
        matched = 0
        for index in range(*wanted):
            if index not in partner:
                continue
            matched += 1
            for char in pdf_words[partner[index]][1]:
                left, bottom, right, top = textpage.get_charbox(char)
                if right <= left or top <= bottom:
                    continue
                left, right = (left - left0) / width, (right - left0) / width
                top, bottom = 1 - (top - bottom0) / height, 1 - (bottom - bottom0) / height
                char_boxes.append((left, top, right, bottom))
        return PictureMarks(_merge_lines(char_boxes), matched, total)
    finally:
        document.close()


def pdfium_words(textpage: pdfium.PdfTextPage) -> list[tuple[str, list[int]]]:
    """pdfium's words, each with the indexes of its characters.

    Built one character at a time: get_text_range's string does not line up index for index with
    the characters (it can add or drop line breaks), which shifts every box after the first break.
    pdfium writes a hyphen that breaks a word across lines as U+0002 (U+FFFE in get_text_range)
    and no line break after it; pypdf writes "-" and a line break, so that hyphen ends a word.
    """
    words: list[tuple[str, list[int]]] = []
    text, chars = "", []
    for index in range(textpage.count_chars()):
        char = chr(pdfium.raw.FPDFText_GetUnicode(textpage, index))
        if char in "\x02￾":
            text, chars = text + "-", [*chars, index]
        if char.isspace() or char in "\x02￾\x00":
            if text:
                words.append((text, chars))
            text, chars = "", []
            continue
        text, chars = text + char, [*chars, index]
    if text:
        words.append((text, chars))
    return words


def _merge_lines(boxes: list[Box]) -> list[Box]:
    """Join character boxes that follow each other on one line into one box per line."""
    merged: list[Box] = []
    for box in boxes:
        if merged:
            left, top, right, bottom = merged[-1]
            middle = (box[1] + box[3]) / 2
            if top <= middle <= bottom and box[0] >= left:
                merged[-1] = (left, min(top, box[1]), max(right, box[2]), max(bottom, box[3]))
                continue
        merged.append(box)
    return merged


# --- PowerPoint: draw the slide with Quick Look, mark the text boxes ----------------------


def one_slide_deck(original: bytes, slide: int) -> bytes:
    """The deck with every slide but one removed, for Quick Look, which draws only slide 1."""
    deck = Presentation(io.BytesIO(original))
    slide_ids = deck.slides._sldIdLst
    for position, slide_id in reversed(list(enumerate(slide_ids, start=1))):
        if position != slide:
            deck.part.drop_rel(slide_id.rId)
            slide_ids.remove(slide_id)
    buffer = io.BytesIO()
    deck.save(buffer)
    return buffer.getvalue()


def slide_png(original: bytes, slide: int, size: int = 1600) -> bytes | None:
    """A picture of one slide drawn by macOS Quick Look, or None where there is no Quick Look."""
    if shutil.which("qlmanage") is None:
        return None
    with tempfile.TemporaryDirectory() as work:
        deck = Path(work) / "slide.pptx"
        deck.write_bytes(one_slide_deck(original, slide))
        subprocess.run(
            ["qlmanage", "-t", "-s", str(size), "-o", work, str(deck)],
            capture_output=True,
            check=False,
            timeout=60,
        )
        picture = Path(work) / "slide.pptx.png"
        return picture.read_bytes() if picture.exists() else None


def slide_marks(original: bytes, slide: int, passage_text: str) -> PictureMarks:
    """Boxes around each text box on the slide whose lines are part of the passage.

    python-pptx knows where a text box is, not where each line or word inside it is drawn, so a
    whole box is marked. Speaker notes are part of the passage but are not on the slide.
    """
    deck = Presentation(io.BytesIO(original))
    width, height = deck.slide_width, deck.slide_height
    wanted = " ".join(comparable(passage_text).split())
    body, _, notes = wanted.partition(NOTES_MARKER)
    boxes: list[Box] = []
    matched = 0
    for shape in _iter_shapes(deck.slides[slide - 1].shapes):
        lines = _frame_lines(shape.text_frame) if shape.has_text_frame else _graphic_lines(shape)
        lines = [" ".join(comparable(line).split()) for line in lines]
        lines = [line for line in lines if line]
        if lines and all(line in body for line in lines):
            matched += sum(len(line.split()) for line in lines)
            if None not in (shape.left, shape.top, shape.width, shape.height):
                boxes.append(
                    (
                        shape.left / width,
                        shape.top / height,
                        (shape.left + shape.width) / width,
                        (shape.top + shape.height) / height,
                    )
                )
    note = ""
    if notes.strip():
        note = (
            f"{len(notes.split())} of the passage's words are speaker notes, which are not on "
            "the slide."
        )
    return PictureMarks(boxes, matched, len(wanted.split()), note)


# --- The page -----------------------------------------------------------------------------


def build(documents: list[Document], out: Path) -> Path:
    """Write out/index.html and one picture per page or slide. Returns the HTML file."""
    pictures = out / "pictures"
    pictures.mkdir(parents=True, exist_ok=True)
    entries = []
    pages = {}
    for d_index, document in enumerate(documents):
        if document.kind not in ("pdf", "pptx"):
            continue
        for page, text in sorted(document.pages.items()):
            key = f"{d_index}-{page}"
            png = (
                pdf_page_png(document.original, page)
                if document.kind == "pdf"
                else slide_png(document.original, page)
            )
            picture = None
            if png is not None:
                picture = f"pictures/{key}.png"
                (out / picture).write_bytes(png)
            pages[key] = {"text": text, "picture": picture}
        for passage in document.passages:
            text = document.pages[passage.page]
            span = marked_text_span(text, passage.text)
            if document.kind == "pdf":
                marks = pdf_marks(document.original, passage.page, text, passage.text)
            else:
                marks = slide_marks(document.original, passage.page, passage.text)
            unit = "page" if document.kind == "pdf" else "slide"
            entries.append(
                {
                    "id": passage.stable_id,
                    "label": f"{document.filename}, {unit} {passage.page}, passage "
                    f"{passage.ordinal + 1}: {' '.join(passage.text.split()[:8])}...",
                    "page": f"{d_index}-{passage.page}",
                    "span": span,
                    "boxes": marks.boxes,
                    "matched": marks.matched_words,
                    "words": marks.passage_words,
                    "note": marks.note,
                }
            )
    page_file = out / "index.html"
    data = json.dumps({"passages": entries, "pages": pages}).replace("</", "<\\/")
    page_file.write_text(PAGE.replace("__DATA__", data), encoding="utf-8")
    return page_file


PAGE = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Citation source: two ways (#275)</title>
<style>
body { font: 15px -apple-system, sans-serif; margin: 16px; }
select { max-width: 100%; font-size: 14px; }
#views { display: flex; gap: 16px; margin-top: 12px; }
#views > section { flex: 1; min-width: 0; }
body.picture #text-view, body.text #picture-view { display: none; }
.frame { position: relative; border: 1px solid #ccc; }
.frame img { display: block; width: 100%; }
.mark { position: absolute; background: rgba(255, 220, 0, .35); outline: 2px solid #e0a800; }
pre { white-space: pre-wrap; font: 14px/1.5 Georgia, serif; border: 1px solid #ccc;
      padding: 12px; max-height: 80vh; overflow: auto; margin: 0; }
mark { background: #ffe066; }
.status { color: #555; font-size: 13px; min-height: 1.2em; }
</style></head>
<body class="both">
<label>Cited passage <select id="passage"></select></label>
<div>Show:
  <label><input type="radio" name="mode" value="both" checked> both</label>
  <label><input type="radio" name="mode" value="picture"> picture</label>
  <label><input type="radio" name="mode" value="text"> marked text</label>
</div>
<div id="views">
  <section id="picture-view"><h3>Picture of the page</h3>
    <div class="status" id="picture-status"></div><div class="frame" id="frame"></div></section>
  <section id="text-view"><h3>Page text, passage marked</h3>
    <div class="status" id="text-status"></div><pre id="text"></pre></section>
</div>
<script>
const DATA = __DATA__;
const select = document.getElementById("passage");
DATA.passages.forEach((p, i) => select.add(new Option(p.label, i)));
function esc(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML; }
function show() {
  const p = DATA.passages[select.value], page = DATA.pages[p.page];
  const frame = document.getElementById("frame");
  frame.innerHTML = "";
  let status = "";
  if (page.picture) {
    frame.innerHTML = '<img src="' + page.picture + '">';
    for (const [l, t, r, b] of p.boxes) {
      const m = document.createElement("div");
      m.className = "mark";
      Object.assign(m.style, {left: l * 100 + "%", top: t * 100 + "%",
        width: (r - l) * 100 + "%", height: (b - t) * 100 + "%"});
      frame.appendChild(m);
    }
    status = p.matched + " of " + p.words + " passage words placed on the picture.";
  } else {
    status = "No picture: this computer cannot draw this kind of file.";
  }
  document.getElementById("picture-status").textContent = (status + " " + p.note).trim();
  const text = document.getElementById("text");
  if (p.span) {
    const [s, e] = p.span;
    text.innerHTML = esc(page.text.slice(0, s)) + "<mark>" + esc(page.text.slice(s, e)) +
      "</mark>" + esc(page.text.slice(e));
    document.getElementById("text-status").textContent = "";
    text.querySelector("mark").scrollIntoView({block: "center"});
  } else {
    text.textContent = page.text;
    document.getElementById("text-status").textContent = "Passage not found in the page text.";
  }
}
select.onchange = show;
document.querySelectorAll("input[name=mode]").forEach(r =>
  r.onchange = () => { document.body.className = r.value; });
show();
</script></body></html>
"""


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--library", type=Path, help="library file (default: GCT_LIBRARY)")
    parser.add_argument("--import", dest="files", type=Path, nargs="*", default=[])
    parser.add_argument("--out", type=Path, help="folder for the page (default: a temp folder)")
    parser.add_argument("--no-open", action="store_true", help="do not open the page")
    arguments = parser.parse_args(argv)
    library = arguments.library or Path(
        os.environ.get("GCT_LIBRARY") or Path.home() / "tutor.sqlite3"
    )
    if not library.is_file():
        print(f"There is no library at {library}.", file=sys.stderr)
        return 1
    out = arguments.out or Path(tempfile.mkdtemp(prefix="citation-prototype-"))
    out.mkdir(parents=True, exist_ok=True)
    copy = out / "library-copy.sqlite3"
    copy.unlink(missing_ok=True)
    copy_library(library, copy)
    for message in import_into_copy(copy, arguments.files) if arguments.files else []:
        print(message)
    page = build(load_documents(copy), out)
    print(f"Wrote {page}")
    if not arguments.no_open:
        webbrowser.open(page.as_uri())
    return 0


if __name__ == "__main__":
    sys.exit(main())
