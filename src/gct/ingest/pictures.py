from __future__ import annotations

import ctypes
import io
import unicodedata
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_raw
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE, PP_PLACEHOLDER
from pptx.enum.text import PP_ALIGN
from pptx.shapes.graphfrm import GraphicFrame

PICTURE_WIDTH = 1000
MAX_PICTURE_SIDE = 2000
WEBP_QUALITY = 80

_EMU_PER_POINT = 12_700
_SLIDE_BACKGROUND = (255, 255, 255)
_TEXT_COLOUR = (32, 32, 32)
_LINE_COLOUR = (150, 150, 150)
_FONT_FILES = (
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
)
_LINE_GAP_MAX_FRACTION = 0.5
_COLUMN_GAP_HEIGHTS = 3.0


@dataclass(frozen=True)
class Box:
    x0: float
    y0: float
    x1: float
    y1: float


@dataclass(frozen=True)
class PagePicture:
    page_or_slide: int
    width: int
    height: int
    image: bytes


@dataclass(frozen=True)
class WantedPassage:
    id: int
    page_or_slide: int
    ordinal: int
    text: str


@dataclass(frozen=True)
class Drawn:
    pictures: list[PagePicture]
    marks: dict[int, list[Box]]


def draw_pages(
    original: bytes, suffix: str, pages: Sequence[int], passages: Sequence[WantedPassage] = ()
) -> Drawn:
    suffix = suffix.lower()
    if suffix == ".pdf":
        return _draw_pdf(original, pages, passages)
    if suffix == ".pptx":
        return Drawn(_draw_slides(original, pages), {})
    raise ValueError(f"cannot draw a {suffix or 'file without an ending'}")


def _webp(image: Image.Image) -> bytes:
    out = io.BytesIO()
    image.convert("RGB").save(out, "WEBP", quality=WEBP_QUALITY, method=2)
    return out.getvalue()


def _picture(number: int, image: Image.Image) -> PagePicture:
    return PagePicture(number, image.width, image.height, _webp(image))


def _draw_pdf(original: bytes, pages: Sequence[int], passages: Sequence[WantedPassage]) -> Drawn:
    drawn = Drawn([], {})
    document = pdfium.PdfDocument(original)
    try:
        on_page: dict[int, list[WantedPassage]] = {}
        for passage in passages:
            on_page.setdefault(passage.page_or_slide, []).append(passage)
        for number in pages:
            try:
                page = document[number - 1]
                try:
                    width_points, height_points = page.get_size()
                    scale = min(
                        PICTURE_WIDTH / width_points,
                        MAX_PICTURE_SIDE / max(width_points, height_points),
                    )
                    bitmap = page.render(scale=scale).to_pil()
                    drawn.pictures.append(_picture(number, bitmap))
                    drawn.marks.update(
                        _place_on_page(page, bitmap.width, bitmap.height, on_page.get(number, []))
                    )
                finally:
                    page.close()
            except Exception:
                continue
    finally:
        document.close()
    return drawn


def _comparable_characters(text: str) -> list[tuple[str, int]]:
    folded: list[tuple[str, int]] = []
    for at, character in enumerate(text):
        if character.isspace() or not character.isprintable():
            continue
        for piece in unicodedata.normalize("NFKC", character).casefold():
            if not piece.isspace():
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


def _place_on_page(
    page: pdfium.PdfPage, width: int, height: int, passages: Sequence[WantedPassage]
) -> dict[int, list[Box]]:
    if not passages:
        return {}
    text_page = page.get_textpage()
    try:
        count = text_page.count_chars()
        text = text_page.get_text_range(0, count)
        if len(text) != count:
            return {}
        letters = _comparable_characters(text)
        flat = "".join(letter for letter, _ in letters)
        indexes = [index for _, index in letters]
        placed: dict[int, list[Box]] = {}
        for passage in passages:
            wanted = "".join(letter for letter, _ in _comparable_characters(passage.text))
            near = passage.ordinal / max(1, max(each.ordinal for each in passages) + 1)
            span = _find_span(flat, wanted, near)
            if span is None:
                continue
            first, last = indexes[span[0]], indexes[span[1]]
            boxes = _boxes(page, text_page, text, (first, last), width, height)
            if boxes:
                placed[passage.id] = boxes
        return placed
    finally:
        text_page.close()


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
    text: str,
    span: tuple[int, int],
    width: int,
    height: int,
) -> list[Box]:
    lines: list[list[float]] = []
    for index in range(span[0], span[1] + 1):
        if text[index].isspace():
            continue
        left, bottom, right, top = text_page.get_charbox(index)
        if right <= left or top <= bottom:
            continue
        x_a, y_a = _to_device(page, width, height, left, top)
        x_b, y_b = _to_device(page, width, height, right, bottom)
        x0, x1 = sorted((x_a, x_b))
        y0, y1 = sorted((y_a, y_b))
        if lines and _same_line(lines[-1], x0, y0, x1, y1):
            line = lines[-1]
            line[0], line[1] = min(line[0], x0), min(line[1], y0)
            line[2], line[3] = max(line[2], x1), max(line[3], y1)
        else:
            lines.append([x0, y0, x1, y1])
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


def _same_line(line: Sequence[float], x0: float, y0: float, x1: float, y1: float) -> bool:
    overlap = min(line[3], y1) - max(line[1], y0)
    shorter = min(line[3] - line[1], y1 - y0)
    if shorter <= 0 or overlap < _LINE_GAP_MAX_FRACTION * shorter:
        return False
    return x0 - line[2] <= _COLUMN_GAP_HEIGHTS * max(line[3] - line[1], y1 - y0)


@cache
def _font_file() -> str | None:
    return next((file for file in _FONT_FILES if Path(file).is_file()), None)


@cache
def _font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    size = max(6, size)
    file = _font_file()
    if file is not None:
        try:
            return ImageFont.truetype(file, size)
        except OSError:
            pass
    return ImageFont.load_default(size)


@dataclass(frozen=True)
class _Frame:
    dx: float
    dy: float
    sx: float
    sy: float

    def box(
        self, left: int, top: int, width: int, height: int
    ) -> tuple[float, float, float, float]:
        x0 = self.dx + left * self.sx
        y0 = self.dy + top * self.sy
        return x0, y0, x0 + width * self.sx, y0 + height * self.sy


def _draw_slides(original: bytes, pages: Sequence[int]) -> list[PagePicture]:
    presentation = Presentation(io.BytesIO(original))
    slides = list(presentation.slides)
    slide_width = int(presentation.slide_width or 9_144_000)
    slide_height = int(presentation.slide_height or 5_143_500)
    scale = PICTURE_WIDTH / slide_width
    size = (PICTURE_WIDTH, max(1, round(slide_height * scale)))
    pictures: list[PagePicture] = []
    for number in pages:
        try:
            image = Image.new("RGB", size, _SLIDE_BACKGROUND)
            _paint_slide(image, slides[number - 1], _Frame(0, 0, scale, scale))
            pictures.append(_picture(number, image))
        except Exception:
            continue
    return pictures


def _paint_slide(image: Image.Image, slide, frame: _Frame) -> None:
    draw = ImageDraw.Draw(image)
    colour = _fill_colour(slide.background.fill) if slide.background is not None else None
    if colour is not None:
        draw.rectangle((0, 0, image.width, image.height), fill=colour)
    _paint_shapes(image, draw, slide.shapes, frame)


def _paint_shapes(image: Image.Image, draw: ImageDraw.ImageDraw, shapes, frame: _Frame) -> None:
    for shape in shapes:
        try:
            _paint_shape(image, draw, shape, frame)
        except Exception:
            continue


def _paint_shape(image: Image.Image, draw: ImageDraw.ImageDraw, shape, frame: _Frame) -> None:
    if shape.left is None or shape.top is None or shape.width is None or shape.height is None:
        return
    x0, y0, x1, y1 = frame.box(shape.left, shape.top, shape.width, shape.height)
    if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
        _paint_group(image, draw, shape, frame)
        return
    if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
        _paste_picture(image, shape, (x0, y0, x1, y1))
        return
    if getattr(shape, "has_table", False):
        _paint_table(draw, shape, (x0, y0, x1, y1), frame)
        return
    if getattr(shape, "has_chart", False):
        _paint_placeholder(draw, (x0, y0, x1, y1), "Chart")
        return
    if isinstance(shape, GraphicFrame):
        _paint_placeholder(draw, (x0, y0, x1, y1), "Diagram")
        return
    colour = _fill_colour(shape.fill) if hasattr(shape, "fill") else None
    outline = _line_colour(shape)
    if colour is not None or outline is not None:
        draw.rectangle((x0, y0, x1, y1), fill=colour, outline=outline)
    if shape.has_text_frame:
        _paint_text(draw, shape, (x0, y0, x1, y1), frame)


def _paint_group(image: Image.Image, draw: ImageDraw.ImageDraw, group, frame: _Frame) -> None:
    properties = group._element.grpSpPr.xfrm
    if properties is None or properties.chOff is None or properties.chExt is None:
        _paint_shapes(image, draw, group.shapes, frame)
        return
    child_width = properties.chExt.cx or group.width
    child_height = properties.chExt.cy or group.height
    x0, y0, x1, y1 = frame.box(group.left, group.top, group.width, group.height)
    sx = (x1 - x0) / child_width
    sy = (y1 - y0) / child_height
    inner = _Frame(x0 - properties.chOff.x * sx, y0 - properties.chOff.y * sy, sx, sy)
    _paint_shapes(image, draw, group.shapes, inner)


def _paste_picture(image: Image.Image, shape, box: tuple[float, float, float, float]) -> None:
    width, height = max(1, round(box[2] - box[0])), max(1, round(box[3] - box[1]))
    try:
        with Image.open(io.BytesIO(shape.image.blob)) as source:
            fitted = source.convert("RGBA").resize((width, height))
    except Exception:
        _paint_placeholder(ImageDraw.Draw(image), box, "Picture")
        return
    image.paste(fitted, (round(box[0]), round(box[1])), fitted)


def _paint_placeholder(
    draw: ImageDraw.ImageDraw, box: tuple[float, float, float, float], label: str
) -> None:
    draw.rectangle(box, fill=(244, 244, 244), outline=_LINE_COLOUR)
    font = _font(max(10, round((box[3] - box[1]) / 8)))
    draw.text(
        ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2),
        label,
        fill=(120, 120, 120),
        font=font,
        anchor="mm",
    )


def _paint_table(
    draw: ImageDraw.ImageDraw, shape, box: tuple[float, float, float, float], frame: _Frame
) -> None:
    table = shape.table
    x = box[0]
    column_edges = [x]
    for column in table.columns:
        x += column.width * frame.sx
        column_edges.append(x)
    y = box[1]
    for row in table.rows:
        row_bottom = y + row.height * frame.sy
        for at, cell in enumerate(row.cells):
            if cell.is_spanned:
                continue
            cell_box = (column_edges[at], y, column_edges[at + 1], row_bottom)
            colour = _fill_colour(cell.fill)
            draw.rectangle(cell_box, fill=colour, outline=_LINE_COLOUR)
            _paint_frame_text(draw, cell.text_frame, cell_box, frame, 12, inset=4)
        y = row_bottom


def _paint_text(
    draw: ImageDraw.ImageDraw, shape, box: tuple[float, float, float, float], frame: _Frame
) -> None:
    placeholder = shape.is_placeholder and shape.placeholder_format.type
    default = 32 if placeholder in (PP_PLACEHOLDER.TITLE, PP_PLACEHOLDER.CENTER_TITLE) else 18
    _paint_frame_text(draw, shape.text_frame, box, frame, default, inset=7)


def _paint_frame_text(
    draw: ImageDraw.ImageDraw,
    text_frame,
    box: tuple[float, float, float, float],
    frame: _Frame,
    default_points: float,
    *,
    inset: float,
) -> None:
    paragraphs = [(each, "".join(run.text for run in each.runs)) for each in text_frame.paragraphs]
    if not any(text for _, text in paragraphs):
        return
    width = max(10.0, box[2] - box[0] - 2 * inset)
    available = box[3] - box[1] - 2 * inset
    shrink = 1.0
    while True:
        laid = _layout(paragraphs, width, frame.sx * _EMU_PER_POINT * shrink, default_points)
        used = laid[-1][1] + laid[-1][2] if laid else 0
        if used <= available or shrink < 0.3:
            break
        shrink *= 0.9
    for text, top, _, size, colour, alignment in laid:
        line_width = draw.textlength(text, font=_font(size))
        left = box[0] + inset
        if alignment == PP_ALIGN.CENTER:
            left += (width - line_width) / 2
        elif alignment == PP_ALIGN.RIGHT:
            left += width - line_width
        draw.text((left, box[1] + inset + top), text, fill=colour, font=_font(size))


def _layout(paragraphs, width: float, pixels_per_point: float, default_points: float):
    lines = []
    top = 0.0
    for paragraph, text in paragraphs:
        run = paragraph.runs[0] if paragraph.runs else None
        points = (
            run.font.size.pt if run is not None and run.font.size is not None else default_points
        )
        size = max(6, round(points * pixels_per_point))
        colour = _run_colour(run)
        font = _font(size)
        line_height = size * 1.25
        if not text:
            top += line_height
            continue
        for wrapped in _wrap(text, font, width):
            lines.append((wrapped, top, line_height, size, colour, paragraph.alignment))
            top += line_height
    return lines


def _wrap(text: str, font, width: float) -> Iterator[str]:
    line = ""
    for word in text.split():
        candidate = f"{line} {word}" if line else word
        if line and font.getlength(candidate) > width:
            yield line
            line = word
        else:
            line = candidate
    if line:
        yield line


def _run_colour(run) -> tuple[int, int, int]:
    try:
        if run is not None and run.font.color.type is not None:
            return tuple(run.font.color.rgb)
    except AttributeError, ValueError:
        pass
    return _TEXT_COLOUR


def _fill_colour(fill) -> tuple[int, int, int] | None:
    try:
        return tuple(fill.fore_color.rgb) if fill.type == 1 else None
    except AttributeError, TypeError, ValueError:
        return None


def _line_colour(shape) -> tuple[int, int, int] | None:
    try:
        line = shape.line
        return tuple(line.color.rgb) if line.fill.type == 1 else None
    except AttributeError, TypeError, ValueError:
        return None
