from __future__ import annotations

import ctypes
import gc
import io
import os
import re
import unicodedata
from collections import Counter, deque
from collections.abc import Callable, Generator, Iterable, Iterator, Mapping, Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import closing, suppress
from dataclasses import dataclass, field, replace
from functools import cache, partial
from itertools import groupby, pairwise
from math import atan2, ceil, cos, degrees, floor, radians, sin
from pathlib import Path

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_raw
from lxml import etree
from PIL import Image, ImageDraw, ImageFont, ImageOps
from pptx import Presentation
from pptx.enum.dml import MSO_COLOR_TYPE, MSO_FILL
from pptx.enum.shapes import MSO_SHAPE, MSO_SHAPE_TYPE, PP_PLACEHOLDER
from pptx.enum.text import PP_ALIGN
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from pptx.oxml import parse_xml
from pptx.shapes.connector import Connector
from pptx.shapes.graphfrm import GraphicFrame
from pptx.shapes.group import GroupShape
from pptx.shapes.picture import Picture

from gct.ingest.drawing_order import holds_right_to_left, in_drawing_order
from gct.ingest.drawn import Box, Drawn, PagePicture, WantedPassage
from gct.ingest.own_page import OwnPages
from gct.ingest.parse import (
    MOST_BOXES_PLACED,
    MOST_OPTIONS,
    MOST_TYPED,
    Words,
    can_be_seen,
    paragraph_pieces,
    place_after,
    slide_shapes,
)
from gct.ingest.right_to_left import Letters, Reading, in_reading_order, reads_from_the_right
from gct.ingest.scripts import Piece, joined

PICTURE_WIDTH = 1000
MAX_PICTURE_SIDE = 2000
WEBP_QUALITY = 80
MOST_PACKED_AT_ONCE = 4
MOST_PIXELS = 100_000_000
PIXELS_READ_FOR_EACH_DRAWN = 2
MOST_PIXELS_TURNED = 50_000_000
PICTURE_FORMATS = ("BMP", "GIF", "JPEG", "PNG", "TIFF", "WEBP")
COVERING_SHARE = 1 / 2
MOST_BOXES_MARKED = 2_000
_LARGEST_SHAPE = 20

_EMU_PER_POINT = 12_700
_SLIDE_BACKGROUND = (255, 255, 255)
_TEXT_COLOUR = (32, 32, 32)
_LINE_COLOUR = (150, 150, 150)
_FONT_FILES = (
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
)
_BOLD_FONT_FILES = (
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
)
_THEME_SLOTS = {"bg1": "lt1", "tx1": "dk1", "bg2": "lt2", "tx2": "dk2"}
_THEME_NAMES = {
    "background1": "bg1",
    "background2": "bg2",
    "text1": "tx1",
    "text2": "tx2",
    "dark1": "dk1",
    "dark2": "dk2",
    "light1": "lt1",
    "light2": "lt2",
    "hyperlink": "hlink",
    "followedhyperlink": "folHlink",
}
_GEOMETRIES = {
    MSO_SHAPE.OVAL: "ellipse",
    MSO_SHAPE.FLOWCHART_CONNECTOR: "ellipse",
    MSO_SHAPE.ROUNDED_RECTANGLE: "rounded",
    MSO_SHAPE.FLOWCHART_ALTERNATE_PROCESS: "rounded",
    MSO_SHAPE.RECTANGLE: "rectangle",
    MSO_SHAPE.FLOWCHART_PROCESS: "rectangle",
    MSO_SHAPE.ISOSCELES_TRIANGLE: "triangle",
    MSO_SHAPE.DIAMOND: "diamond",
    MSO_SHAPE.FLOWCHART_DECISION: "diamond",
}
_JUSTIFIED = ("just", "justLow", "dist", "thaiDist")
_TITLES = (PP_PLACEHOLDER.TITLE, PP_PLACEHOLDER.CENTER_TITLE)
_ALIGNMENTS = {"ctr": PP_ALIGN.CENTER, "r": PP_ALIGN.RIGHT, "l": PP_ALIGN.LEFT}
_ROUNDING = 0.17
_LEVEL_INDENT = 1.6
_BULLET_INDENT = 0.9
_BULLET_GAP = 0.9
_SCRIPT_SIZE = 0.65
_RAISED_BY = 0.33
_LOWERED_BY = 0.14
_FORM_SIZE = 24
_IN_NO_FONT = "\U0010ffff"
_LINE_GAP_MAX_FRACTION = 0.5
_MOST_WORDS_MISSED = 0.3
_SAME_LETTERS = {"ی": "ي", "ى": "ي", "ھ": "ه", "ہ": "ه", "ک": "ك"}
_COLUMN_GAP_HEIGHTS = 3.0
_PLACED = "./p:spPr/a:xfrm | ./p:grpSpPr/a:xfrm | ./p:xfrm"
_ANGLE_STEPS_PER_DEGREE = 60_000
_TEXT_DIRECTIONS = {"vert": 90, "eaVert": 90, "mongolianVert": 90, "vert270": 270}
_CLEAR = (255, 255, 255, 0)
_PICTURE_SHAPES = ".//p:pic | .//a:blipFill | .//p:contentPart | .//p:graphicFrame[not(.//a:tbl)]"


class Original:
    def __init__(self, data: bytes, own_pages: OwnPages | None = None) -> None:
        self._data = data
        self.own_pages = own_pages
        self._pdf: pdfium.PdfDocument | None = None
        self._deck = None

    def close(self) -> None:
        if self._pdf is not None:
            self._pdf.close()
            self._pdf = None
        if self._deck is not None:
            self._deck = None
            gc.collect()

    def pdf(self) -> pdfium.PdfDocument:
        if self._pdf is None:
            self._pdf = pdfium.PdfDocument(self._data)
            with suppress(pdfium.PdfiumError):
                self._pdf.init_forms()
        return self._pdf

    def deck(self):
        if self._deck is None:
            self._deck = Presentation(io.BytesIO(self._data))
        return self._deck


def draw_pages(
    original: bytes,
    suffix: str,
    pages: Sequence[int],
    passages: Sequence[WantedPassage] = (),
    words: Callable[[], Mapping[int, str]] | None = None,
) -> Drawn:
    drawn = Drawn([], {})
    own_pages = None if words is None else OwnPages(words)
    with closing(Original(original, own_pages)) as opened:
        for _, picture, marks in draw_each(opened, suffix, pages, passages):
            if picture is not None:
                drawn.pictures.append(picture)
                drawn.marks.update(marks)
    return drawn


type _DrawnPage = tuple[int, PagePicture | None, dict[int, list[Box]]]


def draw_each(
    original: Original,
    suffix: str,
    pages: Iterable[int],
    passages: Sequence[WantedPassage] = (),
) -> Generator[_DrawnPage]:
    suffix = suffix.lower()
    if suffix == ".pdf":
        yield from _draw_pdf(original.pdf(), pages, passages, original.own_pages)
    elif suffix == ".pptx":
        yield from _draw_slides(original.deck(), pages)
    else:
        raise ValueError(f"cannot draw a {suffix or 'file without an ending'}")


def count_with_pictures(
    original: bytes, suffix: str, pages: Iterable[int], covering: bool = False
) -> int:
    if suffix.lower() == ".pptx":
        slides = list(Presentation(io.BytesIO(original)).slides)
        trees = (slides[page - 1].shapes._spTree for page in pages)
        return sum(bool(tree.xpath(_PICTURE_SHAPES)) for tree in trees)
    document = pdfium.PdfDocument(original)
    try:
        least = COVERING_SHARE if covering else 0.0
        return sum(_page_holds_image(document, page, least) for page in pages)
    finally:
        document.close()


def _page_holds_image(document: pdfium.PdfDocument, number: int, least: float) -> bool:
    try:
        page = document[number - 1]
    except pdfium.PdfiumError:
        return False
    return _holds_image(page, least)


def _holds_image(page: pdfium.PdfPage, least: float) -> bool:
    on_page = (pdfium_raw.FPDFPage_CountObjects, pdfium_raw.FPDFPage_GetObject)
    in_form = (pdfium_raw.FPDFFormObj_CountObjects, pdfium_raw.FPDFFormObj_GetObject)
    try:
        covered = 0.0
        holders = [(*on_page, page.raw, pdfium.PdfMatrix())]
        for count, get, holder, placed in holders:
            for at in range(count(holder)):
                found = get(holder, at)
                kind = pdfium_raw.FPDFPageObj_GetType(found)
                if kind == pdfium_raw.FPDF_PAGEOBJ_IMAGE:
                    covered += _share_covered(page, found, placed) if least else 0.0
                    if covered >= least:
                        return True
                if kind == pdfium_raw.FPDF_PAGEOBJ_FORM:
                    holders.append((*in_form, found, _matrix(found).multiply(placed)))
        return False
    finally:
        page.close()


def _matrix(form) -> pdfium.PdfMatrix:
    found = pdfium_raw.FS_MATRIX()
    pdfium_raw.FPDFPageObj_GetMatrix(form, found)
    return pdfium.PdfMatrix.from_raw(found)


def _share_covered(page: pdfium.PdfPage, image, placed: pdfium.PdfMatrix) -> float:
    edges = [ctypes.c_float() for _ in range(4)]
    if not pdfium_raw.FPDFPageObj_GetBounds(image, *edges):
        return 0.0
    left, bottom, right, top = placed.on_rect(*(edge.value for edge in edges))
    page_left, page_bottom, page_right, page_top = page.get_bbox()
    width = max(0.0, min(right, page_right) - max(left, page_left))
    height = max(0.0, min(top, page_top) - max(bottom, page_bottom))
    return width * height / ((page_right - page_left) * (page_top - page_bottom))


def _webp(image: Image.Image) -> bytes:
    out = io.BytesIO()
    image.convert("RGB").save(out, "WEBP", quality=WEBP_QUALITY, method=2)
    return out.getvalue()


def _picture(number: int, image: Image.Image) -> PagePicture:
    return PagePicture(number, image.width, image.height, _webp(image))


class _Packing(ThreadPoolExecutor):
    def __init__(self) -> None:
        self._most = min(MOST_PACKED_AT_ONCE, os.process_cpu_count() or 1)
        self._waiting: deque[tuple[int, Future[PagePicture], dict[int, list[Box]]]] = deque()
        super().__init__(max_workers=self._most)

    def start(self, number: int, image: Image.Image) -> dict[int, list[Box]]:
        try:
            packed = self.submit(_picture, number, image)
        except RuntimeError:
            packed = Future()
            try:
                packed.set_result(_picture(number, image))
            except Exception as exc:
                packed.set_exception(exc)
        marks: dict[int, list[Box]] = {}
        self._waiting.append((number, packed, marks))
        return marks

    def nothing_for(self, number: int) -> None:
        packed: Future[PagePicture] = Future()
        packed.set_exception(ValueError("nothing was drawn"))
        self._waiting.append((number, packed, {}))

    def finished(self, keep: int | None = None) -> Iterator[_DrawnPage]:
        keep = self._most - 1 if keep is None else keep
        while self._waiting and (len(self._waiting) > keep or self._waiting[0][1].done()):
            number, packed, marks = self._waiting.popleft()
            try:
                yield number, packed.result(), marks
            except Exception:
                yield number, None, {}


def _draw_pdf(
    document: pdfium.PdfDocument,
    pages: Iterable[int],
    passages: Sequence[WantedPassage],
    own_pages: OwnPages | None,
) -> Iterator[_DrawnPage]:
    on_page: dict[int, list[WantedPassage]] = {}
    for passage in passages:
        on_page.setdefault(passage.page_or_slide, []).append(passage)
    with _Packing() as packing:
        for number in pages:
            marks = None
            try:
                wanted = on_page.get(number, [])
                place: int | None = number
                if own_pages is not None:
                    place = own_pages.find(document, number, (each.text for each in wanted))
                if place is None:
                    raise ValueError("no page holds these words")
                page = document[place - 1]
                try:
                    width_points, height_points = page.get_size()
                    scale = min(
                        PICTURE_WIDTH / width_points,
                        MAX_PICTURE_SIDE / max(width_points, height_points),
                    )
                    bitmap = page.render(scale=scale).to_pil()
                    marks = packing.start(number, bitmap)
                    marks.update(
                        _place_on_page(page, bitmap.width, bitmap.height, wanted, document.formenv)
                    )
                finally:
                    page.close()
            except Exception:
                if marks is None:
                    packing.nothing_for(number)
            yield from packing.finished()
        yield from packing.finished(keep=0)


def _page_characters(text_page: pdfium.PdfTextPage) -> list[str]:
    codes = [
        pdfium_raw.FPDFText_GetUnicode(text_page.raw, index)
        for index in range(text_page.count_chars())
    ]
    characters = [chr(code) for code in codes]
    for index, (high, low) in enumerate(pairwise(codes)):
        if 0xD800 <= high < 0xDC00 <= low < 0xE000:
            characters[index] = chr(0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00))
    return characters


def _comparable_characters(text: Sequence[str]) -> list[tuple[str, int]]:
    folded: list[tuple[str, int]] = []
    for at, character in enumerate(text):
        if character.isspace() or not character.isprintable() or character in "-\ufffd":
            continue
        for piece in unicodedata.normalize("NFKC", character).casefold():
            if not piece.isspace() and piece != "\u2212":
                folded.append((piece, at))
    return folded


def _find_span(page: str, passage: str, near: float) -> tuple[int, int] | None:
    if not passage:
        return None
    start = _nearest(page, passage, near)
    if start is not None:
        return start, start + len(passage) - 1
    anchor = min(40, len(passage))
    head = _nearest(page, passage[:anchor], near)
    if head is None:
        return None
    tail = page.find(passage[-anchor:], head)
    if tail < 0:
        return None
    last = tail + anchor - 1
    if not 0.5 * len(passage) <= last - head + 1 <= 2 * len(passage):
        return None
    return head, last


def _nearest(page: str, wanted: str, near: float) -> int | None:
    found: list[int] = []
    at = page.find(wanted)
    while at >= 0:
        found.append(at)
        at = page.find(wanted, at + 1)
    if not found:
        return None
    return min(found, key=lambda each: abs(each - near * len(page)))


def _letters(text: str) -> str:
    return "".join(letter for letter, _ in _comparable_characters(text))


@dataclass(frozen=True)
class _FormBox:
    typed: str
    box: Box
    edges: tuple[float, float, float, float]


def _form_boxes(
    page: pdfium.PdfPage, form: pdfium.PdfFormEnv | None, width: int, height: int
) -> list[_FormBox]:
    found: list[_FormBox] = []
    count = pdfium_raw.FPDFPage_GetAnnotCount(page.raw)
    if form is None or count > MOST_BOXES_MARKED:
        return found
    whole, left = page.get_bbox(), MOST_TYPED
    for at in range(count):
        if left < 0:
            break
        annotation = pdfium_raw.FPDFPage_GetAnnot(page.raw, at)
        if not annotation:
            continue
        try:
            typed = _letters(_typed_in(form, annotation))
            left -= len(typed)
            edges = pdfium_raw.FS_RECTF()
            if typed and pdfium_raw.FPDFAnnot_GetRect(annotation, edges):
                corners = ((edges.left, edges.top), (edges.right, edges.bottom))
                (x_a, y_a), (x_b, y_b) = (_to_device(page, width, height, x, y) for x, y in corners)
                edges_on_page = (min(x_a, x_b), min(y_a, y_b), max(x_a, x_b), max(y_a, y_b))
                place = edges.left, edges.bottom, edges.right, edges.top
                if not can_be_seen(place, whole):
                    continue
                found += [
                    _FormBox(typed, box, place) for box in _clamped([edges_on_page], width, height)
                ]
        finally:
            pdfium_raw.FPDFPage_CloseAnnot(annotation)
    return sorted(found, key=lambda each: (-each.edges[3], each.edges[0]))


def _typed_in(form: pdfium.PdfFormEnv, annotation) -> str:
    kind = pdfium_raw.FPDFAnnot_GetFormFieldType(form.raw, annotation)
    if kind == pdfium_raw.FPDF_FORMFIELD_TEXTFIELD:
        return _wide_text(pdfium_raw.FPDFAnnot_GetFormFieldValue, form.raw, annotation)
    if kind in (pdfium_raw.FPDF_FORMFIELD_COMBOBOX, pdfium_raw.FPDF_FORMFIELD_LISTBOX):
        chosen = [
            _wide_text(pdfium_raw.FPDFAnnot_GetOptionLabel, form.raw, annotation, at)
            for at in range(
                min(pdfium_raw.FPDFAnnot_GetOptionCount(form.raw, annotation), MOST_OPTIONS)
            )
            if pdfium_raw.FPDFAnnot_IsOptionSelected(form.raw, annotation, at)
        ]
        return ", ".join(chosen) or _wide_text(
            pdfium_raw.FPDFAnnot_GetFormFieldValue, form.raw, annotation
        )
    return ""


def _wide_text(ask, *of) -> str:
    size = ask(*of, None, 0)
    text = (pdfium_raw.FPDF_WCHAR * (size // 2))()
    ask(*of, text, size)
    return bytes(text).decode("utf-16-le", "replace").rstrip("\0")


def _runs(text_page: pdfium.PdfTextPage, indexes: Sequence[int]) -> list[Words]:
    runs: list[Words] = []
    x, y = ctypes.c_double(), ctypes.c_double()
    before = -2
    for at, index in enumerate(indexes):
        pdfium_raw.FPDFText_GetCharOrigin(text_page.raw, index, x, y)
        right = text_page.get_charbox(index)[2]
        if index - before <= 1 and runs and abs(runs[-1].y - y.value) < 2:
            runs[-1] = replace(runs[-1], at=at, right=right)
        else:
            runs.append(Words(at, x.value, right, y.value))
        before = index
    return runs


def _runs_from_the_right(reading: Reading) -> list[Words]:
    found: list[Words] = []
    compared = 0
    start = 0
    for run in reading.runs:
        own = "".join(letter for letter, at in reading.letters[start : run.end] if at >= 0)
        compared, start = compared + len(_letters(own)), run.end
        found.append(Words(max(0, compared - 1), -run.right, -run.left, run.y))
    return found


@dataclass(frozen=True)
class _Placed:
    typed: str
    box: Box
    at: int


def _in_reading_order(
    page: pdfium.PdfPage,
    text_page: pdfium.PdfTextPage,
    indexes: Sequence[int],
    boxes: Sequence[_FormBox],
    reading: Reading | None,
) -> list[_Placed]:
    whole = [_Placed(each.typed, each.box, len(indexes)) for each in boxes]
    if page.get_rotation() or len(boxes) > MOST_BOXES_PLACED:
        return whole
    edges = [each.edges for each in boxes]
    if reading is None:
        runs = _runs(text_page, indexes)
    else:
        runs = _runs_from_the_right(reading)
        edges = [(-right, bottom, -left, top) for left, bottom, right, top in edges]
    numbered = [replace(each, at=number) for number, each in enumerate(runs)]
    for number, box in enumerate(edges):
        after = place_after(box, edges, numbered)
        if after < len(runs):
            at = runs[after].at + 1 if after >= 0 else 0
            whole[number] = replace(whole[number], at=at)
    return sorted(whole, key=lambda each: each.at)


@dataclass(frozen=True)
class _TypedLine:
    text: str
    at: int
    cut: tuple[bool, bool]


def _is_typed(line: str, typed: str, cut: Sequence[bool]) -> bool:
    first, last = cut
    return bool(line) and (
        line == typed
        or (first and typed.endswith(line))
        or (last and typed.startswith(line))
        or (first and last and line in typed)
    )


def _find_typed(
    lines: Sequence[_TypedLine], placed: Sequence[_Placed], near: float
) -> list[Box] | None:
    found = [
        (start, placed[start : start + len(lines)])
        for start in range(len(placed) - len(lines) + 1)
        if all(
            _is_typed(line.text, placed[start + at].typed, line.cut)
            for at, line in enumerate(lines)
        )
    ]
    if not found:
        return None
    middle = near * len(placed)
    _, nearest = min(
        found,
        key=lambda run: (
            sum(abs(box.at - line.at) for box, line in zip(run[1], lines, strict=True)),
            abs(run[0] - middle),
        ),
    )
    return [each.box for each in nearest]


def _with_typed(
    passage: str, page: str, placed: Sequence[_Placed], near: float
) -> tuple[tuple[int, int] | None, list[Box]]:
    lines = [_letters(line) for line in passage.splitlines()]
    values = {each.typed for each in placed}
    typed: dict[int, tuple[bool, bool]] = {}
    for at, line in enumerate(lines):
        cut = at == 0, at == len(lines) - 1
        if line in values or (any(cut) and any(_is_typed(line, value, cut) for value in values)):
            typed[at] = cut
    own = "".join(line for at, line in enumerate(lines) if at not in typed)
    span = _find_span(page, own, near)
    after = span[0] if span is not None else round(near * len(page))
    wanted: list[_TypedLine] = []
    for at, line in enumerate(lines):
        if at in typed:
            wanted.append(_TypedLine(line, after, typed[at]))
        else:
            after += len(line)
    together = _find_typed(wanted, placed, near)
    if together is not None:
        return span, together
    alone = [_find_typed([line], placed, near) or [] for line in wanted]
    return span, list(dict.fromkeys(box for boxes in alone for box in boxes))


def _place_on_page(
    page: pdfium.PdfPage,
    width: int,
    height: int,
    passages: Sequence[WantedPassage],
    form: pdfium.PdfFormEnv | None = None,
) -> dict[int, list[Box]]:
    if not passages:
        return {}
    text_page = page.get_textpage()
    try:
        characters = _page_characters(text_page)
        drawn = [(character, at) for at, character in enumerate(characters)]
        reading = None
        if reads_from_the_right("".join(characters)):
            told = "\n".join(passage.text for passage in passages)
            reading = in_reading_order(text_page, told)
        placed: dict[int, list[Box]] = {}
        if reading is not None:
            placed = _place_in(
                page, text_page, reading.letters, reading, width, height, passages, form
            )
        left = [passage for passage in passages if passage.id not in placed]
        if left:
            placed |= _place_in(page, text_page, drawn, None, width, height, left, form)
        if reading is not None:
            words = _words_of([letter for letter, _ in reading.letters])
            for passage in passages:
                near = passage.ordinal / max(1, max(each.ordinal for each in passages) + 1)
                span = None if passage.id in placed else _span_of_words(words, passage.text, near)
                if span is not None:
                    cited = reading.letters[slice(*span)]
                    indexes = [at for letter, at in cited if at >= 0 and not letter.isspace()]
                    placed[passage.id] = _boxes(page, text_page, indexes, width, height, True)
        return placed
    finally:
        text_page.close()


def _words_of(letters: Sequence[str]) -> list[tuple[str, int, int]]:
    words: list[tuple[str, int, int]] = []
    start = 0
    for kind, group in groupby(letters, key=_part_of_a_word):
        run = list(group)
        end = start + len(run)
        plain = "".join(
            _SAME_LETTERS.get(letter, letter)
            for letter, _ in _comparable_characters(run)
            if kind and unicodedata.category(letter)[0] in "LN" and letter != "\u0640"
        )
        if plain:
            words.append((min(plain, plain[::-1]), start, end))
        start = end
    return words


def _part_of_a_word(letter: str) -> str:
    kind = unicodedata.category(letter[0])[0]
    return {"L": "letter", "M": "letter", "N": "number"}.get(kind, "")


def _span_of_words(
    words: Sequence[tuple[str, int, int]], text: str, near: float
) -> tuple[int, int] | None:
    wanted = Counter(word for word, *_ in _words_of(text))
    size = wanted.total()
    best = _MOST_WORDS_MISSED * size, 0.0
    best_end = 0
    missing, found = wanted.copy(), 0
    for end, (word, *_) in enumerate(words, 1):
        found += missing[word] > 0
        missing[word] -= 1
        if end > size:
            gone = words[end - size - 1][0]
            missing[gone] += 1
            found -= missing[gone] > 0
        if size - found <= best[0]:
            this = size - found, abs(end - size - near * len(words))
            if not best_end or this < best:
                best, best_end = this, end
    inside = [each for each in words[max(0, best_end - size) : best_end] if each[0] in wanted]
    return (inside[0][1], inside[-1][2]) if inside else None


def _place_in(
    page: pdfium.PdfPage,
    text_page: pdfium.PdfTextPage,
    read: Letters,
    reading: Reading | None,
    width: int,
    height: int,
    passages: Sequence[WantedPassage],
    form: pdfium.PdfFormEnv | None,
) -> dict[int, list[Box]]:
    letters = _comparable_characters([letter for letter, _ in read])
    flat = "".join(letter for letter, _ in letters)
    places = [place for _, place in letters]
    boxes_on_page = _form_boxes(page, form, width, height)
    filled = _in_reading_order(page, text_page, places, boxes_on_page, reading)
    placed: dict[int, list[Box]] = {}
    for passage in passages:
        wanted = _letters(passage.text)
        typed: list[Box] = []
        near = passage.ordinal / max(1, max(each.ordinal for each in passages) + 1)
        if filled and wanted not in flat:
            span, typed = _with_typed(passage.text, flat, filled, near)
        else:
            span = _find_span(flat, wanted, near)
        boxes = typed
        if span is not None:
            cited = read[places[span[0]] : places[span[1]] + 1]
            indexes = [at for letter, at in cited if at >= 0 and not letter.isspace()]
            is_mirrored = reading is not None
            boxes = _boxes(page, text_page, indexes, width, height, is_mirrored) + typed
        if boxes:
            placed[passage.id] = boxes
    return placed


def _to_device(
    page: pdfium.PdfPage, width: int, height: int, x: float, y: float
) -> tuple[int, int]:
    device_x = ctypes.c_int()
    device_y = ctypes.c_int()
    pdfium_raw.FPDF_PageToDevice(
        page.raw, 0, 0, width, height, 0, x, y, ctypes.byref(device_x), ctypes.byref(device_y)
    )
    return device_x.value, device_y.value


def _boxes(
    page: pdfium.PdfPage,
    text_page: pdfium.PdfTextPage,
    indexes: Iterable[int],
    width: int,
    height: int,
    from_the_right: bool,
) -> list[Box]:
    drawn: list[Sequence[float]] = []
    for index in indexes:
        left, bottom, right, top = text_page.get_charbox(index)
        if right <= left or top <= bottom:
            continue
        x_a, y_a = _to_device(page, width, height, left, top)
        x_b, y_b = _to_device(page, width, height, right, bottom)
        drawn.append((min(x_a, x_b), min(y_a, y_b), max(x_a, x_b), max(y_a, y_b)))
    lines = _in_lines(drawn, from_the_right)
    return _clamped(_in_lines(lines, True) if from_the_right else lines, width, height)


def _in_lines(drawn: Iterable[Sequence[float]], from_the_right: bool) -> list[Sequence[float]]:
    lines: list[Sequence[float]] = []
    for x0, y0, x1, y1 in drawn:
        if lines and _same_line(lines[-1], x0, y0, x1, y1, from_the_right):
            line = lines[-1]
            lines[-1] = (min(line[0], x0), min(line[1], y0), max(line[2], x1), max(line[3], y1))
        else:
            lines.append((x0, y0, x1, y1))
    return lines


def _clamped(lines: Iterable[Sequence[float]], width: int, height: int) -> list[Box]:
    clamped = [
        Box(
            max(0.0, x0 / width),
            max(0.0, y0 / height),
            min(1.0, x1 / width),
            min(1.0, y1 / height),
        )
        for x0, y0, x1, y1 in lines
    ]
    return [box for box in clamped if box.x1 > box.x0 and box.y1 > box.y0]


def _same_line(
    line: Sequence[float], x0: float, y0: float, x1: float, y1: float, from_the_right: bool
) -> bool:
    overlap = min(line[3], y1) - max(line[1], y0)
    shorter = min(line[3] - line[1], y1 - y0)
    if shorter <= 0 or overlap < _LINE_GAP_MAX_FRACTION * shorter:
        return False
    gap = max(x0 - line[2], line[0] - x1) if from_the_right else x0 - line[2]
    return gap <= _COLUMN_GAP_HEIGHTS * max(line[3] - line[1], y1 - y0)


@cache
def _font_file(bold: bool) -> str | None:
    files = _BOLD_FONT_FILES if bold else _FONT_FILES
    return next((file for file in files if Path(file).is_file()), None)


@cache
def _font(
    size: int, bold: bool = False, in_order: bool = False
) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    size = max(6, size)
    file = _font_file(bold) or _font_file(False)
    if file is not None:
        try:
            engine = ImageFont.Layout.BASIC if in_order else None
            return ImageFont.truetype(file, size, layout_engine=engine)
        except OSError:
            pass
    return ImageFont.load_default(size)


type _Rectangle = tuple[float, float, float, float]


@dataclass(frozen=True)
class _Turn:
    xx: float = 1
    xy: float = 0
    yx: float = 0
    yy: float = 1
    dx: float = 0
    dy: float = 0

    @property
    def square(self) -> bool:
        return 0 in (self.xx, self.xy)

    @property
    def mirrored(self) -> bool:
        return self.xx * self.yy < self.xy * self.yx

    @property
    def degrees(self) -> float:
        return round(degrees(atan2(self.yx, self.xx)), 2) % 360

    def point(self, x: float, y: float) -> tuple[float, float]:
        return self.xx * x + self.xy * y + self.dx, self.yx * x + self.yy * y + self.dy

    def point_before(self, x: float, y: float) -> tuple[float, float]:
        x, y = x - self.dx, y - self.dy
        return self.xx * x + self.yx * y, self.xy * x + self.yy * y

    def around(
        self, box: _Rectangle, degrees: float, mirror_x: bool = False, mirror_y: bool = False
    ) -> _Turn:
        across, down = -1 if mirror_x else 1, -1 if mirror_y else 1
        cosine, sine = round(cos(radians(degrees)), 12), round(sin(radians(degrees)), 12)
        xx, xy, yx, yy = cosine * across, -sine * down, sine * across, cosine * down
        middle = _middle(box)
        turned = _Turn(
            self.xx * xx + self.xy * yx,
            self.xx * xy + self.xy * yy,
            self.yx * xx + self.yy * yx,
            self.yx * xy + self.yy * yy,
        )
        x, y = turned.point(*middle)
        to_x, to_y = self.point(*middle)
        return replace(turned, dx=to_x - x, dy=to_y - y)

    def on_whole_pixels(self) -> _Turn:
        return replace(self, dx=round(self.dx), dy=round(self.dy)) if self.square else self


_UPRIGHT = _Turn()


def _bounds(points: Iterable[tuple[float, float]]) -> tuple[int, int, int, int]:
    xs, ys = zip(*points, strict=True)
    return (
        floor(min(xs) + 1e-6),
        floor(min(ys) + 1e-6),
        ceil(max(xs) - 1e-6),
        ceil(max(ys) - 1e-6),
    )


def _corners(box: _Rectangle) -> list[tuple[float, float]]:
    return [(box[0], box[1]), (box[2], box[1]), (box[2], box[3]), (box[0], box[3])]


def _on_its_side(degrees: float) -> bool:
    return (degrees + 45) // 90 % 2 == 1


def _centred(middle: tuple[float, float], width: float, height: float) -> _Rectangle:
    x, y = middle
    return x - width / 2, y - height / 2, x + width / 2, y + height / 2


def _middle(box: _Rectangle) -> tuple[float, float]:
    return (box[0] + box[2]) / 2, (box[1] + box[3]) / 2


def _overlap(one: _Rectangle, other: _Rectangle) -> _Rectangle | None:
    left, top = max(one[0], other[0]), max(one[1], other[1])
    right, bottom = min(one[2], other[2]), min(one[3], other[3])
    return (left, top, right, bottom) if left < right and top < bottom else None


def _on_slide(image: Image.Image, turn: _Turn) -> tuple[int, int, int, int]:
    corners = _corners((0, 0, image.width, image.height))
    left, top, right, bottom = _bounds(turn.point_before(*each) for each in corners)
    spare = 0 if turn.square else 2
    return left - spare, top - spare, right + spare, bottom + spare


@dataclass
class _Turning:
    pixels_left: int = field(default_factory=lambda: MOST_PIXELS_TURNED)


@dataclass(frozen=True)
class _Frame:
    dx: float
    dy: float
    sx: float
    sy: float
    palette: Mapping[str, tuple[int, int, int]] = field(default_factory=dict)
    turn: _Turn = _UPRIGHT
    turning: _Turning = field(default_factory=_Turning)

    def box(
        self, left: int, top: int, width: int, height: int
    ) -> tuple[float, float, float, float]:
        x0 = self.dx + left * self.sx
        y0 = self.dy + top * self.sy
        return x0, y0, x0 + width * self.sx, y0 + height * self.sy

    def place(self, shape) -> tuple[_Rectangle, _Turn]:
        box = self.box(shape.left, shape.top, shape.width, shape.height)
        degrees, mirror_x, mirror_y = _set_turn(shape)
        if self.sx != self.sy and _on_its_side(degrees):
            box = _centred(_middle(box), shape.width * self.sy, shape.height * self.sx)
        if not (degrees or mirror_x or mirror_y):
            return box, self.turn
        return box, self.turn.around(box, degrees, mirror_x, mirror_y)


def _angle(steps: str | None) -> float:
    try:
        return round(int(steps or 0) / _ANGLE_STEPS_PER_DEGREE % 360, 2) % 360
    except OverflowError, ValueError:
        return 0


def _set_turn(shape) -> tuple[float, bool, bool]:
    for each in _lineage(shape):
        for placed in each._element.xpath(_PLACED):
            mirrors = [placed.get(name) in ("1", "true") for name in ("flipH", "flipV")]
            return _angle(placed.get("rot")), mirrors[0], mirrors[1]
    return 0, False, False


def _theme_palette(master) -> dict[str, tuple[int, int, int]]:
    try:
        theme = master.part.part_related_by(RT.THEME)
        slots = parse_xml(theme.blob).xpath(".//a:clrScheme/*")
        palette = {}
        for slot in slots:
            inner = slot[0]
            value = inner.get("lastClr") or inner.get("val")
            palette[etree.QName(slot).localname] = _hex(value)
        return palette
    except Exception:
        return {}


def _hex(value: str | None) -> tuple[int, int, int]:
    if value is None or len(value) != 6:
        raise ValueError(value)
    return int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16)


def _slot(name: str) -> str:
    return _THEME_SLOTS.get(name, name)


def _shade(colour: tuple[int, int, int], brightness: float) -> tuple[int, int, int]:
    target = 255 if brightness > 0 else 0
    amount = min(1.0, abs(brightness))
    red, green, blue = (round(part + (target - part) * amount) for part in colour)
    return red, green, blue


def _colour(color, palette: Mapping[str, tuple[int, int, int]]) -> tuple[int, int, int] | None:
    try:
        if color.type == MSO_COLOR_TYPE.RGB:
            return tuple(color.rgb)
        if color.type == MSO_COLOR_TYPE.SCHEME:
            name = color.theme_color.name.lower().replace("_", "")
            resolved = palette.get(_slot(_THEME_NAMES.get(name, name)))
            if resolved is not None and color.brightness:
                return _shade(resolved, color.brightness)
            return resolved
    except AttributeError, TypeError, ValueError:
        return None
    return None


def _fill_colour(fill, palette: Mapping[str, tuple[int, int, int]]):
    try:
        return _colour(fill.fore_color, palette) if fill.type == MSO_FILL.SOLID else None
    except AttributeError, TypeError, ValueError:
        return None


def _background(part, palette: Mapping[str, tuple[int, int, int]]):
    element = part._element.cSld.bg
    if element is None:
        return None
    for name in element.xpath("./p:bgRef/*/@val"):
        resolved = palette.get(_slot(name))
        if resolved is not None:
            return resolved
        try:
            return _hex(name)
        except ValueError:
            continue
    return _fill_colour(part.background.fill, palette)


def _draw_slides(presentation, pages: Iterable[int]) -> Iterator[_DrawnPage]:
    slides = list(presentation.slides)
    slide_width = int(presentation.slide_width or 9_144_000)
    slide_height = int(presentation.slide_height or 5_143_500)
    scale = min(PICTURE_WIDTH / slide_width, MAX_PICTURE_SIDE / slide_height)
    size = (max(1, round(slide_width * scale)), max(1, round(slide_height * scale)))
    with _Packing() as packing:
        for number in pages:
            try:
                image = Image.new("RGB", size, _SLIDE_BACKGROUND)
                _paint_slide(image, slides[number - 1], _Frame(0, 0, scale, scale))
            except Exception:
                packing.nothing_for(number)
            else:
                packing.start(number, image)
            yield from packing.finished()
        yield from packing.finished(keep=0)


def _paint_slide(image: Image.Image, slide, frame: _Frame) -> None:
    layout = slide.slide_layout
    master = layout.slide_master
    frame = replace(frame, palette=_theme_palette(master))
    draw = ImageDraw.Draw(image)
    for part in (slide, layout, master):
        colour = _background(part, frame.palette)
        if colour is not None:
            draw.rectangle((0, 0, image.width, image.height), fill=colour)
            break
    shows_template = slide._element.get("showMasterSp") != "0"
    shows_master = shows_template and layout._element.get("showMasterSp") != "0"
    if shows_master:
        _paint_shapes(image, draw, _decorations(master), frame)
    if shows_template:
        _paint_shapes(image, draw, _decorations(layout), frame)
    _paint_shapes(image, draw, slide_shapes(slide), frame)


def _decorations(part) -> list:
    return [shape for shape in part.shapes if not shape.is_placeholder]


def _paint_shapes(image: Image.Image, draw: ImageDraw.ImageDraw, shapes, frame: _Frame) -> None:
    for shape in shapes:
        try:
            _paint_shape(image, draw, shape, frame)
        except Exception:
            continue


def _paint_shape(image: Image.Image, draw: ImageDraw.ImageDraw, shape, frame: _Frame) -> None:
    if shape.left is None or shape.top is None or shape.width is None or shape.height is None:
        return
    box, turn = frame.place(shape)
    if max(box[2] - box[0], box[3] - box[1]) > _LARGEST_SHAPE * max(image.size):
        return
    if isinstance(shape, GroupShape):
        _paint_group(image, draw, shape, box, replace(frame, turn=turn))
        return
    if isinstance(shape, Connector):
        _paint_connector(draw, shape, box, frame, turn)
        return
    if turn != _UPRIGHT and (frame.turning.pixels_left <= 0 or isinstance(shape, GraphicFrame)):
        box = _centred(turn.point(*_middle(box)), box[2] - box[0], box[3] - box[1])
        turn = _UPRIGHT
    if isinstance(shape, Picture):
        _paste_picture(image, shape, box, turn, frame.turning)
    elif turn == _UPRIGHT:
        _paint_upright(draw, shape, box, frame)
    else:
        _paint_turned(image, draw, shape, box, frame, turn)


def _paint_turned(
    image: Image.Image,
    draw: ImageDraw.ImageDraw,
    shape,
    box: _Rectangle,
    frame: _Frame,
    turn: _Turn,
) -> None:
    if turn.mirrored:
        turn = turn.around(box, 0, mirror_x=True)
    if _is_known(shape) and _look(shape, frame) is not None:
        edge = _line_width(shape, frame) + 1
        around = box[0] - edge, box[1] - edge, box[2] + edge, box[3] + edge
        _paint_layer(
            image,
            around,
            turn,
            frame.turning,
            lambda layer, left, top: _paint_geometry(
                layer, shape, (box[0] - left, box[1] - top, box[2] - left, box[3] - top), frame
            ),
        )
    if not shape.has_text_frame:
        return
    own = _angle(_inherited(shape, "./p:txBody/a:bodyPr/@rot"))
    own += _TEXT_DIRECTIONS.get(_inherited(shape, "./p:txBody/a:bodyPr/@vert") or "", 0)
    if _inherited(shape, "./p:txBody/a:bodyPr/@upright") in ("1", "true"):
        own -= turn.degrees
    width, height = box[2] - box[0], box[3] - box[1]
    if _on_its_side(own):
        width, height = height, width
    text_box = _centred(turn.point(*_middle(box)), width, height)
    pieces = _shape_text(draw, shape, text_box, frame)
    text_turn = _UPRIGHT.around(text_box, round((turn.degrees + own) % 360, 2) % 360)
    if text_turn == _UPRIGHT:
        _write(draw, pieces)
    elif pieces:
        extents = [
            draw.textbbox(each.at, each.text, font=each.font, anchor=each.anchor) for each in pieces
        ]
        written = (
            min(*(each[0] for each in extents), *(each.at[0] for each in pieces)) - 1,
            min(*(each[1] for each in extents), *(each.at[1] for each in pieces)) - 1,
            max(each[2] for each in extents) + 1,
            max(each[3] for each in extents) + 1,
        )
        _paint_layer(
            image,
            written,
            text_turn,
            frame.turning,
            lambda layer, left, top: _write(layer, pieces, left, top),
        )


def _paint_layer(
    image: Image.Image,
    area: _Rectangle,
    turn: _Turn,
    turning: _Turning,
    paint: Callable[[ImageDraw.ImageDraw, int, int], None],
) -> None:
    turn = turn.on_whole_pixels()
    seen = _overlap(area, _on_slide(image, turn))
    if seen is None:
        return
    left, top, right, bottom = _bounds(_corners(seen))
    layer = Image.new("RGBA", (right - left, bottom - top), _CLEAR)
    turning.pixels_left -= layer.width * layer.height
    paint(ImageDraw.Draw(layer), left, top)
    painted = layer.getbbox()
    if painted is not None:
        _paste_turned(image, layer.crop(painted), (left + painted[0], top + painted[1]), turn)


def _paste_turned(
    image: Image.Image, piece: Image.Image, corner: tuple[int, int], turn: _Turn
) -> None:
    left, top = corner
    if turn != _UPRIGHT:
        if not turn.square:
            piece = ImageOps.expand(piece.convert("RGBA"), 1, _CLEAR)
            left, top = left - 1, top - 1
        covered = _bounds(
            turn.point(*each)
            for each in _corners((left, top, left + piece.width, top + piece.height))
        )
        shown = _overlap(covered, (0, 0, image.width, image.height))
        if shown is None:
            return
        x0, y0, x1, y1 = _bounds(_corners(shown))
        x, y = turn.point_before(x0, y0)
        piece = piece.transform(
            (x1 - x0, y1 - y0),
            Image.Transform.AFFINE,
            (turn.xx, turn.yx, x - left, turn.xy, turn.yy, y - top),
            Image.Resampling.NEAREST if turn.square else Image.Resampling.BICUBIC,
        )
        left, top = x0, y0
    image.paste(piece, (left, top), piece if piece.mode == "RGBA" else None)


def _is_known(shape) -> bool:
    try:
        return shape.shape_type is not None
    except NotImplementedError:
        return False


def _paint_upright(draw: ImageDraw.ImageDraw, shape, box: _Rectangle, frame: _Frame) -> None:
    if getattr(shape, "has_table", False):
        _paint_table(draw, shape, box, frame)
        return
    if getattr(shape, "has_chart", False):
        _paint_placeholder(draw, box, "Chart")
        return
    if isinstance(shape, GraphicFrame):
        _paint_placeholder(draw, box, "Diagram")
        return
    if _is_known(shape):
        _paint_geometry(draw, shape, box, frame)
    if shape.has_text_frame:
        _write(draw, _shape_text(draw, shape, box, frame))


def _geometry(shape) -> str | None:
    if shape.shape_type == MSO_SHAPE_TYPE.FREEFORM:
        return None
    try:
        return _GEOMETRIES.get(shape.auto_shape_type)
    except AttributeError, KeyError, ValueError:
        return "rectangle"


type _Colour = tuple[int, int, int]


def _look(shape, frame: _Frame) -> tuple[str, _Colour | None, _Colour | None] | None:
    kind = _geometry(shape)
    if kind is None or not hasattr(shape, "fill"):
        return None
    fill = _fill_colour(shape.fill, frame.palette)
    outline = _line_colour(shape, frame)
    return None if fill is None and outline is None else (kind, fill, outline)


def _paint_geometry(draw: ImageDraw.ImageDraw, shape, box: _Rectangle, frame: _Frame) -> None:
    look = _look(shape, frame)
    if look is None:
        return
    kind, fill, outline = look
    width = _line_width(shape, frame) if outline is not None else 0
    x0, y0, x1, y1 = box
    if kind == "ellipse":
        draw.ellipse(box, fill=fill, outline=outline, width=width)
    elif kind == "rounded":
        draw.rounded_rectangle(
            box, radius=min(x1 - x0, y1 - y0) * _ROUNDING, fill=fill, outline=outline, width=width
        )
    elif kind == "triangle":
        draw.polygon(
            [((x0 + x1) / 2, y0), (x1, y1), (x0, y1)], fill=fill, outline=outline, width=width
        )
    elif kind == "diamond":
        middle = ((x0 + x1) / 2, (y0 + y1) / 2)
        draw.polygon(
            [(middle[0], y0), (x1, middle[1]), (middle[0], y1), (x0, middle[1])],
            fill=fill,
            outline=outline,
            width=width,
        )
    else:
        draw.rectangle(box, fill=fill, outline=outline, width=width)


def _paint_connector(
    draw: ImageDraw.ImageDraw, shape, box: _Rectangle, frame: _Frame, turn: _Turn
) -> None:
    colour = _line_colour(shape, frame)
    if colour is None:
        return
    draw.line(
        [turn.point(box[0], box[1]), turn.point(box[2], box[3])],
        fill=colour,
        width=_line_width(shape, frame),
    )


def _line_width(shape, frame: _Frame) -> int:
    try:
        return max(1, round(shape.line.width * frame.sx))
    except AttributeError, TypeError:
        return 1


def _paint_group(
    image: Image.Image, draw: ImageDraw.ImageDraw, group, box: _Rectangle, frame: _Frame
) -> None:
    properties = group._element.grpSpPr.xfrm
    if properties is None or properties.chOff is None or properties.chExt is None:
        _paint_shapes(image, draw, group.shapes, frame)
        return
    child_width = properties.chExt.cx or group.width
    child_height = properties.chExt.cy or group.height
    x0, y0, x1, y1 = box
    sx = (x1 - x0) / child_width
    sy = (y1 - y0) / child_height
    inner = replace(
        frame,
        dx=x0 - properties.chOff.x * sx,
        dy=y0 - properties.chOff.y * sy,
        sx=sx,
        sy=sy,
    )
    _paint_shapes(image, draw, group.shapes, inner)


def _paste_picture(
    image: Image.Image, shape, box: _Rectangle, turn: _Turn, turning: _Turning
) -> None:
    width, height = max(1, round(box[2] - box[0])), max(1, round(box[3] - box[1]))
    left, top = round(box[0]), round(box[1])
    turn = turn.on_whole_pixels()
    shown = _overlap((left, top, left + width, top + height), _on_slide(image, turn))
    if shown is None:
        return
    x0, y0, x1, y1 = _bounds(_corners(shown))
    seen = x0 - left, y0 - top, x1 - left, y1 - top
    try:
        with Image.open(io.BytesIO(shape.image.blob), formats=PICTURE_FORMATS) as source:
            most = MAX_PICTURE_SIDE
            if source.width * source.height <= MOST_PIXELS:
                most = max(source.size)
            across = 1 - shape.crop_left - shape.crop_right
            down = 1 - shape.crop_top - shape.crop_bottom
            if min(across, down) > 0:
                enough = [
                    min(most, ceil(PIXELS_READ_FOR_EACH_DRAWN * drawn / part))
                    for drawn, part in ((width, across), (height, down))
                ]
                source.draft(None, (enough[0], enough[1]))
            if source.width * source.height > MOST_PIXELS:
                raise ValueError("the picture has too many pixels")
            kept = (
                round(source.width * shape.crop_left),
                round(source.height * shape.crop_top),
                round(source.width * (1 - shape.crop_right)),
                round(source.height * (1 - shape.crop_bottom)),
            )
            source.load()
            covers = min(kept[:2]) >= 0 and kept[2] <= source.width and kept[3] <= source.height
            see_through = source.has_transparency_data or not covers
            cropped = source.convert("RGBA" if see_through else "RGB").crop(kept)
            if 0 in cropped.size:
                raise ValueError("the crop keeps less than one pixel")
            across, down = cropped.width / width, cropped.height / height
            fitted = cropped.resize(
                (seen[2] - seen[0], seen[3] - seen[1]),
                box=(seen[0] * across, seen[1] * down, seen[2] * across, seen[3] * down),
            )
    except Exception:
        covered = box if turn == _UPRIGHT else _bounds(turn.point(*each) for each in _corners(box))
        _paint_placeholder(ImageDraw.Draw(image), covered, "Picture")
        return
    if turn != _UPRIGHT:
        turning.pixels_left -= fitted.width * fitted.height
    _paste_turned(image, fitted, (x0, y0), turn)


def _paint_placeholder(draw: ImageDraw.ImageDraw, box: _Rectangle, label: str) -> None:
    draw.rectangle(box, fill=(244, 244, 244), outline=_LINE_COLOUR)
    font = _font(max(10, round((box[3] - box[1]) / 8)))
    draw.text(
        ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2),
        label,
        fill=(120, 120, 120),
        font=font,
        anchor="mm",
    )


def _paint_table(draw: ImageDraw.ImageDraw, shape, box: _Rectangle, frame: _Frame) -> None:
    table = shape.table
    x = box[0]
    column_edges = [x]
    for column in table.columns:
        x += column.width * frame.sx
        column_edges.append(x)
    y = box[1]
    row_edges = [y]
    for row in table.rows:
        y += row.height * frame.sy
        row_edges.append(y)
    for down, row in enumerate(table.rows):
        for at, cell in enumerate(row.cells):
            if cell.is_spanned:
                continue
            right = min(at + cell.span_width, len(column_edges) - 1)
            bottom = min(down + cell.span_height, len(row_edges) - 1)
            cell_box = (column_edges[at], row_edges[down], column_edges[right], row_edges[bottom])
            draw.rectangle(
                cell_box, fill=_fill_colour(cell.fill, frame.palette), outline=_LINE_COLOUR
            )
            _write(draw, _text_pieces(draw, cell.text_frame, cell_box, frame, 12, inset=4))


def _lineage(shape) -> Iterator:
    while shape is not None:
        yield shape
        shape = getattr(shape, "_base_placeholder", None)


def _inherited(shape, path: str) -> str | None:
    for each in _lineage(shape):
        found = each._element.xpath(path)
        if found:
            return str(found[0])
    return None


def _shape_text(draw: ImageDraw.ImageDraw, shape, box: _Rectangle, frame: _Frame) -> list[_Written]:
    if not _is_known(shape):
        return _text_pieces(draw, shape.text_frame, box, frame, 18, inset=7, shape=shape)
    placeholder = shape.placeholder_format.type if shape.is_placeholder else None
    title = placeholder in _TITLES
    drawn_shape = placeholder is None and shape.shape_type == MSO_SHAPE_TYPE.AUTO_SHAPE
    return _text_pieces(
        draw,
        shape.text_frame,
        box,
        frame,
        32 if title else 18,
        inset=7,
        shape=shape,
        bulleted=placeholder in (PP_PLACEHOLDER.BODY, PP_PLACEHOLDER.OBJECT),
        centred=drawn_shape
        or placeholder in (PP_PLACEHOLDER.CENTER_TITLE, PP_PLACEHOLDER.SUBTITLE),
        middle=drawn_shape,
    )


@dataclass(frozen=True)
class _Line:
    pieces: list[Piece]
    top: float
    height: float
    size: int
    bold: bool
    colour: tuple[int, int, int]
    alignment: object
    indent: float
    bullet: str | None
    from_the_right: bool


@dataclass(frozen=True)
class _Written:
    at: tuple[float, float]
    text: str
    colour: tuple[int, int, int]
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont
    anchor: str | None = None


def _write(
    draw: ImageDraw.ImageDraw, pieces: Iterable[_Written], left: int = 0, top: int = 0
) -> None:
    for each in pieces:
        at = each.at[0] - left, each.at[1] - top
        draw.text(at, each.text, fill=each.colour, font=each.font, anchor=each.anchor)


def _text_pieces(
    draw: ImageDraw.ImageDraw,
    text_frame,
    box: _Rectangle,
    frame: _Frame,
    default_points: float,
    *,
    inset: float,
    shape=None,
    bulleted: bool = False,
    centred: bool = False,
    middle: bool = False,
) -> list[_Written]:
    paragraphs = [(each, paragraph_pieces(each._p)) for each in text_frame.paragraphs]
    if not any(pieces for _, pieces in paragraphs):
        return []
    width = max(10.0, box[2] - box[0] - 2 * inset)
    available = box[3] - box[1] - 2 * inset
    shrink = 1.0
    while True:
        laid = _layout(
            paragraphs,
            width,
            frame.sx * _EMU_PER_POINT * shrink,
            default_points,
            frame.palette,
            shape,
            bulleted,
            centred,
        )
        used = laid[-1].top + laid[-1].height if laid else 0
        if used <= available or shrink < 0.3:
            break
        shrink *= 0.9
    anchor = _inherited(shape, "./p:txBody/a:bodyPr/@anchor") if shape is not None else None
    drop = {"ctr": (available - used) / 2, "b": available - used}.get(
        anchor or ("ctr" if middle else "t"), 0.0
    )
    written: list[_Written] = []
    for line in laid:
        font = _font(line.size, line.bold)
        left = box[0] + inset + (0 if line.from_the_right else line.indent)
        room = width - line.indent
        line_width = _width(line.pieces, line.size, line.bold)
        if line.alignment == PP_ALIGN.CENTER:
            left += (room - line_width) / 2
        elif line.alignment == PP_ALIGN.RIGHT:
            left += room - line_width
        top = box[1] + inset + max(0.0, drop) + line.top
        for text, level in line.pieces:
            own = _font_for(text, level, line.size, line.bold)
            if level == 0:
                written.append(_Written((left, top), text, line.colour, own))
            else:
                rise = _RAISED_BY if level > 0 else -_LOWERED_BY
                baseline = top + font.getbbox("x")[1] - font.getbbox("x", anchor="ls")[1]
                at = left, baseline - rise * line.size
                written.append(_Written(at, text, line.colour, own, anchor="ls"))
            left += _width([(text, level)], line.size, line.bold)
        if line.bullet is not None:
            place = box[0] + inset + line.indent - line.size * _BULLET_GAP
            if line.from_the_right:
                place = left + line.size * _BULLET_GAP - font.getlength(line.bullet)
            written.append(_Written((place, top), line.bullet, line.colour, font))
    return written


def _deck_style(shape, level: int, attribute: str) -> str | None:
    if shape is None:
        return None
    if not shape.is_placeholder:
        deck = shape.part.package.presentation_part._element
        found = deck.xpath(f"./p:defaultTextStyle/a:lvl{level + 1}pPr/@{attribute}")
        return str(found[0]) if found else None
    kind = "title" if shape.placeholder_format.type in _TITLES else "body"
    return _inherited(
        shape, f"/p:sldMaster/p:txStyles/p:{kind}Style/a:lvl{level + 1}pPr/@{attribute}"
    )


def _is_from_the_right(paragraph, shape, level: int) -> bool:
    properties = paragraph._p.pPr
    mark = properties.get("rtl") if properties is not None else None
    if mark is None and shape is not None:
        mark = _inherited(shape, f"./p:txBody/a:lstStyle/a:lvl{level + 1}pPr/@rtl")
    return (mark or _deck_style(shape, level, "rtl")) in ("1", "true")


def _alignment(paragraph, shape, level: int, centred: bool, from_the_right: bool):
    own = paragraph._p.pPr.get("algn") if paragraph._p.pPr is not None else None
    if own is None and shape is not None:
        own = _inherited(shape, f"./p:txBody/a:lstStyle/a:lvl{level + 1}pPr/@algn")
    if own is None and centred:
        return PP_ALIGN.CENTER
    if own is None and from_the_right:
        own = _deck_style(shape, level, "algn")
    if from_the_right and own in _JUSTIFIED:
        return PP_ALIGN.RIGHT
    return _ALIGNMENTS.get(own or "l")


def _bullet(paragraph, shape, level: int, bulleted: bool) -> str | None:
    properties = paragraph._p.pPr
    if properties is not None:
        if properties.xpath("./a:buNone"):
            return None
        marks = properties.xpath("./a:buChar/@char")
        if marks:
            return str(marks[0])
        if properties.xpath("./a:buAutoNum"):
            return "•"
    if shape is not None:
        steps = f"./p:txBody/a:lstStyle/a:lvl{level + 1}pPr"
        if _inherited(shape, f"{steps}/a:buNone") is not None:
            return None
        mark = _inherited(shape, f"{steps}/a:buChar/@char")
        if mark is not None:
            return mark
    return "•" if bulleted else None


def _layout(
    paragraphs,
    width: float,
    pixels_per_point: float,
    default_points: float,
    palette: Mapping[str, tuple[int, int, int]],
    shape,
    bulleted: bool,
    centred: bool,
) -> list[_Line]:
    lines: list[_Line] = []
    top = 0.0
    for paragraph, pieces in paragraphs:
        run = paragraph.runs[0] if paragraph.runs else None
        level = min(paragraph.level, 8)
        points = default_points
        if run is not None and run.font.size is not None:
            points = run.font.size.pt
        elif shape is not None:
            inherited = _inherited(shape, f"./p:txBody/a:lstStyle/a:lvl{level + 1}pPr/a:defRPr/@sz")
            if inherited is not None:
                points = int(inherited) / 100
        size = max(6, round(points * pixels_per_point))
        bold = bool(run is not None and run.font.bold)
        colour = _run_colour(run, palette)
        line_height = size * 1.25
        if not any(text.strip() for text, _ in pieces):
            top += line_height
            continue
        bullet = _bullet(paragraph, shape, level, bulleted)
        indent = level * size * _LEVEL_INDENT + (size * _BULLET_INDENT if bullet else 0.0)
        from_the_right = _is_from_the_right(paragraph, shape, level)
        alignment = _alignment(paragraph, shape, level, centred, from_the_right)
        wraps = _wrap(pieces, size, bold, width - indent, from_the_right)
        for number, wrapped in enumerate(wraps):
            lines.append(
                _Line(
                    wrapped,
                    top,
                    line_height,
                    size,
                    bold,
                    colour,
                    alignment,
                    indent,
                    bullet if number == 0 else None,
                    from_the_right,
                )
            )
            top += line_height
    return lines


@cache
def _has_form(bold: bool, form: str) -> bool:
    font = _font(_FORM_SIZE, bold, True)
    drawn, missing = font.getmask(form), font.getmask(_IN_NO_FONT)
    return drawn.size != missing.size or bytes(drawn) != bytes(missing)


def _font_for(
    text: str, level: int, size: int, bold: bool
) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    return _font(round(size * _SCRIPT_SIZE) if level else size, bold, holds_right_to_left(text))


def _width(pieces: Iterable[Piece], size: int, bold: bool) -> float:
    return sum(_font_for(text, level, size, bold).getlength(text) for text, level in pieces)


def _words(pieces: Iterable[Piece]) -> list[list[Piece]]:
    words: list[list[Piece]] = [[]]
    for text, level in pieces:
        for number, part in enumerate(re.split(r"\s+", text)):
            if number > 0:
                words.append([])
            if part:
                words[-1].append((part, level))
    return [word for word in words if word]


def _wrap(
    pieces: Iterable[Piece], size: int, bold: bool, width: float, from_the_right: bool
) -> Iterator[list[Piece]]:
    line: list[Piece] = []
    drawn: list[Piece] = []
    has_form = partial(_has_form, bold)
    for word in _words(pieces):
        candidate = joined([*line, (" ", 0), *word]) if line else word
        ordered = in_drawing_order(candidate, from_the_right, has_form)
        if line and _width(ordered, size, bold) > width:
            yield drawn
            line, drawn = word, in_drawing_order(word, from_the_right, has_form)
        else:
            line, drawn = candidate, ordered
    if line:
        yield drawn


def _run_colour(run, palette: Mapping[str, tuple[int, int, int]]) -> tuple[int, int, int]:
    if run is not None:
        found = _colour(run.font.color, palette)
        if found is not None:
            return found
    return _TEXT_COLOUR


def _line_colour(shape, frame: _Frame) -> tuple[int, int, int] | None:
    try:
        line = shape.line
        return _colour(line.color, frame.palette) if line.fill.type == MSO_FILL.SOLID else None
    except AttributeError, TypeError, ValueError:
        return None
