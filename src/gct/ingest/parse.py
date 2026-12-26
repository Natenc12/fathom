from __future__ import annotations

import io
import posixpath
import tempfile
import zipfile
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, BinaryIO

if TYPE_CHECKING:
    import pypdfium2 as pdfium
    from pypdf import PdfReader

from gct.ingest.equations import EQUATION, equation_pieces
from gct.ingest.pdf_text import with_raised_numbers
from gct.ingest.scripts import Piece, joined, written

TERMINAL_REASONS = ("unparseable", "protected", "unsupported", "empty", "too_long")

_OLE_SIGNATURE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"

_PDF_STREAM_MAX_BYTES = 16 * 1024 * 1024
_PDF_STREAM_LIMITS = (
    "maximum_declared_stream_length",
    "array_based_stream_maximum_output_length",
    "ascii85_maximum_output_length",
    "brotli_maximum_output_length",
    "lzw_maximum_output_length",
    "run_length_maximum_output_length",
    "zlib_maximum_output_length",
)

_PPTX_MAX_PARTS = 10_000
_PPTX_MAX_PART_BYTES = 512 * 1024 * 1024
_PPTX_MAX_XML_BYTES = 32 * 1024 * 1024
_PPTX_MAX_ALL_XML_BYTES = 128 * 1024 * 1024
_PPTX_MAX_TOTAL_BYTES = 1024 * 1024 * 1024
_PPTX_READ_CHUNK_BYTES = 1024 * 1024


Read = Callable[[int, int], None]


def _unread(number: int, total: int) -> None:
    pass


class ParseError(Exception):
    def __init__(self, reason: str, message: str) -> None:
        assert reason in TERMINAL_REASONS, f"unknown terminal reason: {reason!r}"
        super().__init__(message)
        self.reason = reason


@dataclass(frozen=True)
class ParsedUnit:
    text: str
    file: str
    page_or_slide: int


def is_slide_deck(filename: str) -> bool:
    return Path(filename).suffix.lower() == ".pptx"


@dataclass(frozen=True)
class FileSnapshot:
    name: str
    data: bytes = field(repr=False)


type _Source = Path | FileSnapshot


def _open(path: _Source) -> BinaryIO:
    if isinstance(path, FileSnapshot):
        return io.BufferedReader(io.BytesIO(path.data))
    return path.open("rb")


def parse_file(path: str | _Source, *, read: Read | None = None) -> list[ParsedUnit]:
    if not isinstance(path, FileSnapshot):
        path = Path(path)
    read = read or _unread
    suffix = Path(path.name).suffix.lower()
    if suffix == ".pdf":
        units = _parse_pdf(path, read)
    elif is_slide_deck(path.name):
        units = _parse_pptx(path, read)
    else:
        raise ParseError("unsupported", f"unsupported file type: {suffix or '(none)'}")

    units = _storable(units)

    if not units:
        raise ParseError("empty", f"no extractable text in {path.name}")

    return units


def _storable(units: list[ParsedUnit]) -> list[ParsedUnit]:
    cleaned: list[ParsedUnit] = []
    for unit in units:
        halves = unit.text.replace("\x00", "").encode("utf-16-le", "surrogatepass")
        if halves.decode("utf-16-le", "ignore").strip():
            text = halves.decode("utf-16-le", "replace")
            cleaned.append(
                ParsedUnit(text=text, file=unit.file, page_or_slide=unit.page_or_slide)
                if text != unit.text
                else unit
            )
    return cleaned


def _parse_pdf(path: _Source, read: Read) -> list[ParsedUnit]:
    from pypdf import apply_configuration, get_configuration
    from pypdf.errors import LimitReachedError

    current = get_configuration()
    limits = {
        name: min(getattr(current, name), _PDF_STREAM_MAX_BYTES) for name in _PDF_STREAM_LIMITS
    }
    try:
        with apply_configuration(**limits), _open(path) as source:
            return _read_pdf(path, source, read)
    except LimitReachedError as exc:
        raise ParseError(
            "too_long", f"{path.name} expands past the parser's limits: {exc}"
        ) from exc


def _opens_without_password(reader: PdfReader) -> bool:
    from pypdf.errors import PyPdfError

    try:
        return bool(reader.decrypt(""))
    except PyPdfError:
        return False


def _page_numbers(reader: PdfReader) -> list[int]:
    from pypdf.generic import ArrayObject, DictionaryObject

    given = len(reader.pages)
    number = 0
    found: list[int] = []
    levels = [iter([reader.root_object["/Pages"]])]
    while levels:
        entry = next(levels[-1], None)
        if entry is None:
            levels.pop()
            continue
        node = entry.get_object()
        if not isinstance(node, DictionaryObject) or not node:
            number += 1
            continue
        kind = node["/Type"] if "/Type" in node else "/Pages" if "/Kids" in node else "/Page"
        if kind == "/Pages" and "/Kids" in node:
            kids = node["/Kids"]
            levels.append(iter(kids if isinstance(kids, ArrayObject) else []))
            continue
        number += 1
        if kind == "/Page":
            found.append(number)
    return found if len(found) == given else list(range(1, given + 1))


def _read_pdf(path: _Source, source: BinaryIO, read: Read) -> list[ParsedUnit]:
    from pypdf import PdfReader, apply_configuration, get_configuration
    from pypdf.errors import DependencyError, LimitReachedError

    try:
        size = source.seek(0, io.SEEK_END)
        source.seek(0)
        repair_limit = max(get_configuration().maximum_declared_stream_length, size)
        with apply_configuration(maximum_declared_stream_length=repair_limit):
            reader = PdfReader(source)
            if reader.is_encrypted and not _opens_without_password(reader):
                raise ParseError("protected", f"{path.name} is password-protected")
            numbers = _page_numbers(reader)
    except (
        ParseError,
        LimitReachedError,
        DependencyError,
        OSError,
        MemoryError,
    ):
        raise
    except Exception as exc:
        raise ParseError("unparseable", f"could not read PDF {path.name}: {exc}") from exc

    drawn = _drawn_pdf(path, source)
    total = max(numbers, default=0)
    units: list[ParsedUnit] = []
    for i, page in zip(numbers, reader.pages, strict=True):
        try:
            text = page.extract_text() or ""
        except LimitReachedError:
            raise
        except Exception as exc:
            raise ParseError(
                "unparseable", f"could not extract text from {path.name} page {i}: {exc}"
            ) from exc
        text = with_raised_numbers(text, drawn, i)
        read(i, total)
        if text.strip():
            units.append(ParsedUnit(text=text, file=path.name, page_or_slide=i))
    return units


def _drawn_pdf(path: _Source, source: BinaryIO) -> pdfium.PdfDocument | None:
    import pypdfium2 as pdfium

    try:
        if isinstance(path, FileSnapshot):
            return pdfium.PdfDocument(path.data)
        source.seek(0)
        return pdfium.PdfDocument(source.read())
    except Exception:
        return None


NOTES_HEADING = "Speaker notes:"
_NOTES_START = f"{NOTES_HEADING}\n"
_NOTES_BREAK = f"\n\n{_NOTES_START}"


def slide_text(own: str, notes: str) -> str:
    if not notes.strip():
        return own
    if not own.strip():
        return f"{_NOTES_START}{notes}"
    return f"{own}{_NOTES_BREAK}{notes}"


def split_slide(stored: str) -> tuple[str, str]:
    if stored.startswith(_NOTES_START):
        return "", stored
    at = stored.find(_NOTES_BREAK)
    if at < 0:
        return stored, ""
    return stored[:at], stored[at + 2 :]


def slide_shapes(slide):
    _unwrap_shapes(slide.shapes._spTree)
    return slide.shapes


def _unwrap_shapes(tree) -> None:
    for element in list(tree):
        if element.tag == f"{_MC}AlternateContent":
            for version in element:
                _unwrap_shapes(version)
                shapes = [each for each in version if each.tag in _SHAPE_TAGS]
                if shapes:
                    for shape in shapes:
                        element.addprevious(shape)
                    break
            tree.remove(element)
        elif element.tag == f"{_P}contentPart":
            tree.remove(element)
        elif element.tag == f"{_P}grpSp":
            _unwrap_shapes(element)


def _iter_shapes(shapes):
    from pptx.shapes.group import GroupShape

    for shape in shapes:
        if isinstance(shape, GroupShape):
            yield from _iter_shapes(shape.shapes)
        else:
            yield shape


def _slide_notes(slide) -> str:
    if not slide.has_notes_slide:
        return ""
    notes_text_frame = slide.notes_slide.notes_text_frame
    if notes_text_frame is None:
        return ""
    return "\n".join(
        written(paragraph_pieces(paragraph._p, line_break="\v", fields=True))
        for paragraph in notes_text_frame.paragraphs
    )


def _load_slides(path: _Source) -> list:
    from pptx import Presentation

    with tempfile.TemporaryFile() as clean:
        _copy_counted_parts(path, clean)
        clean.seek(0)
        try:
            return list(Presentation(clean).slides)
        except Exception as exc:
            raise ParseError("unparseable", f"could not read PPTX {path.name}: {exc}") from exc


@contextmanager
def _malformed_archive_is_unparseable(path: _Source) -> Iterator[None]:
    try:
        yield
    except ParseError, MemoryError:
        raise
    except Exception as exc:
        raise ParseError("unparseable", f"could not read PPTX {path.name}: {exc}") from exc


def _copy_counted_parts(path: _Source, clean) -> None:
    with _open(path) as source:
        if source.read(len(_OLE_SIGNATURE)) == _OLE_SIGNATURE:
            raise ParseError("protected", f"{path.name} is password-protected")
        source.seek(0)
        with _malformed_archive_is_unparseable(path):
            archive = zipfile.ZipFile(source)
            entries = archive.infolist()

        with archive, zipfile.ZipFile(clean, "w", zipfile.ZIP_STORED) as copy:
            parts = [entry for entry in entries if not entry.filename.endswith("/")]
            _check_pptx_parts(path, parts)
            _check_declared_sizes(path, parts, frozenset())
            with _malformed_archive_is_unparseable(path):
                xml = _xml_parts(archive, parts)
            _check_declared_sizes(path, parts, xml)
            total = total_xml = 0
            for part in parts:
                with _malformed_archive_is_unparseable(path):
                    stream = archive.open(part)
                size = 0
                is_xml = _is_xml(part, xml)
                most = _PPTX_MAX_XML_BYTES if is_xml else _PPTX_MAX_PART_BYTES
                with stream, copy.open(part.filename, "w") as out:
                    while True:
                        with _malformed_archive_is_unparseable(path):
                            chunk = stream.read(_PPTX_READ_CHUNK_BYTES)
                        if not chunk:
                            break
                        size += len(chunk)
                        total += len(chunk)
                        total_xml += len(chunk) if is_xml else 0
                        if (
                            size > most
                            or total > _PPTX_MAX_TOTAL_BYTES
                            or total_xml > _PPTX_MAX_ALL_XML_BYTES
                        ):
                            raise ParseError(
                                "too_long", f"{path.name} expands past the parser's limits"
                            )
                        out.write(chunk)


def _check_pptx_parts(path: _Source, parts: list[zipfile.ZipInfo]) -> None:
    if any(part.flag_bits & 0x1 for part in parts):
        raise ParseError("protected", f"{path.name} is password-protected")
    if len(parts) > _PPTX_MAX_PARTS:
        raise ParseError("too_long", f"{path.name} has more than {_PPTX_MAX_PARTS} parts")
    if any(not part.filename for part in parts):
        raise ParseError("unparseable", f"{path.name} has a part with no name")
    if len({part.filename.lower() for part in parts}) != len(parts):
        raise ParseError("unparseable", f"{path.name} repeats a part name")
    if any(part.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) for part in parts):
        raise ParseError("unparseable", f"{path.name} uses an unsupported compression method")


def _xml_parts(archive: zipfile.ZipFile, parts: list[zipfile.ZipInfo]) -> frozenset[str]:
    from pptx.oxml import parse_xml

    listed = next((part for part in parts if part.filename == "[Content_Types].xml"), None)
    if listed is None:
        return frozenset()
    with archive.open(listed) as stream:
        types = parse_xml(stream.read(_PPTX_MAX_XML_BYTES))
    names, endings = set(), set()
    for each in types:
        if (each.get("ContentType") or "").lower().endswith("xml"):
            names.add((each.get("PartName") or "").lower())
            if (ending := each.get("Extension")) is not None:
                endings.add(ending.lower())
    return frozenset(
        part.filename
        for part in parts
        if f"/{part.filename.lower()}" in names
        or posixpath.splitext(part.filename.lower())[1][1:] in endings
    )


def _is_xml(part: zipfile.ZipInfo, xml: frozenset[str]) -> bool:
    return part.filename in xml or part.filename.lower().endswith((".xml", ".rels"))


def _check_declared_sizes(path: _Source, parts: list[zipfile.ZipInfo], xml: frozenset[str]) -> None:
    sizes = [part.file_size for part in parts]
    xml_sizes = [part.file_size for part in parts if _is_xml(part, xml)]
    if (
        max(sizes, default=0) > _PPTX_MAX_PART_BYTES
        or max(xml_sizes, default=0) > _PPTX_MAX_XML_BYTES
        or sum(sizes) > _PPTX_MAX_TOTAL_BYTES
        or sum(xml_sizes) > _PPTX_MAX_ALL_XML_BYTES
    ):
        raise ParseError("too_long", f"{path.name} expands past the parser's limits")


_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
_DGM = "{http://schemas.openxmlformats.org/drawingml/2006/diagram}"
_MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
_P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
_R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_DGM_LAYOUT_POINTS = {"parTrans", "sibTrans", "pres", "doc"}
_SHAPE_TAGS = {f"{_P}{name}" for name in ("sp", "grpSp", "graphicFrame", "cxnSp", "pic")}


def paragraph_pieces(paragraph, *, line_break: str = " ", fields: bool = False) -> list[Piece]:
    tags = [f"{_A}r", f"{_A}br", EQUATION] + ([f"{_A}fld"] if fields else [])
    pieces: list[Piece] = []
    for part in paragraph.iterchildren(*tags):
        if part.tag == EQUATION:
            beside = part.getprevious()
            pieces += [("; ", 0)] if beside is not None and beside.tag == EQUATION else []
            pieces += equation_pieces(part, alone=_is_alone(part, paragraph))
        elif part.tag == f"{_A}br":
            pieces.append((line_break, 0))
        else:
            pieces.append((part.findtext(f"{_A}t") or "", _script_level(part)))
    if not any(text.strip() for text, level in pieces if level == 0):
        pieces = [(text, 0) for text, _ in pieces]
    return joined(pieces)


def _is_alone(equation, paragraph) -> bool:
    others = (each for each in paragraph if each is not equation)
    return not any(
        each.tag in (EQUATION, f"{_A}br") or (each.findtext(f"{_A}t") or "").strip()
        for each in others
    )


def _script_level(run) -> int:
    properties = run.find(f"{_A}rPr")
    baseline = "0" if properties is None else properties.get("baseline", "0")
    try:
        height = float(baseline.removesuffix("%"))
    except ValueError:
        return 0
    return (height > 0) - (height < 0)


def _frame_lines(text_frame) -> list[str]:
    lines = []
    for paragraph in text_frame.paragraphs:
        line = written(paragraph_pieces(paragraph._p))
        if line.strip():
            lines.append(line)
    return lines


def _graphic_lines(shape) -> list[str]:
    try:
        if getattr(shape, "has_table", False):
            return _table_lines(shape.table)
        if getattr(shape, "has_chart", False):
            return _chart_lines(shape.chart)
        return _smartart_lines(shape)
    except Exception:
        return []


def _table_lines(table) -> list[str]:
    lines: list[str] = []
    for row in table.rows:
        cells = [
            "" if cell.is_spanned else " ".join(_frame_lines(cell.text_frame)).strip()
            for cell in row.cells
        ]
        if any(cells):
            lines.append(f"Row {len(lines) + 1}: " + " | ".join(cells))
    return lines


def _chart_lines(chart) -> list[str]:
    lines = []
    if chart.has_title and chart.chart_title.has_text_frame:
        title = " ".join(_frame_lines(chart.chart_title.text_frame)).strip()
        if title:
            lines.append(f"Chart: {title}")
    for plot in chart.plots:
        categories = [str(c) for c in plot.categories if str(c).strip()]
        if categories:
            lines.append("Categories: " + ", ".join(categories))
        for series in plot.series:
            values = ", ".join(_number(v) for v in series.values)
            name = series.name or "Series"
            lines.append(f"{name}: {values}" if values else name)
    return lines


def _number(value) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _smartart_lines(shape) -> list[str]:
    from pptx.oxml import parse_xml

    rel_ids = shape._element.find(f"{_A}graphic/{_A}graphicData/{_DGM}relIds")
    rid = None if rel_ids is None else rel_ids.get(f"{_R}dm")
    if not rid:
        return []
    blob = shape.part.related_part(rid).blob
    if len(blob) > _PPTX_MAX_XML_BYTES:
        return []
    data = parse_xml(blob)
    lines = []
    for point in data.iter(f"{_DGM}pt"):
        if point.get("type", "node") in _DGM_LAYOUT_POINTS:
            continue
        for paragraph in point.iterfind(f"{_DGM}t/{_A}p"):
            line = written(paragraph_pieces(paragraph, fields=True))
            if line.strip():
                lines.append(line)
    return lines


def _parse_pptx(path: _Source, read: Read) -> list[ParsedUnit]:
    slides = _load_slides(path)

    units: list[ParsedUnit] = []
    for i, slide in enumerate(slides, start=1):
        try:
            lines = []
            graphic_lines = []
            for shape in _iter_shapes(slide_shapes(slide)):
                if shape.has_text_frame:
                    lines.extend(_frame_lines(shape.text_frame))
                else:
                    graphic_lines.extend(_graphic_lines(shape))
            text = "\n".join(lines + graphic_lines)
        except Exception as exc:
            raise ParseError(
                "unparseable", f"could not extract text from {path.name} slide {i}: {exc}"
            ) from exc

        try:
            notes = _slide_notes(slide)
        except Exception:
            notes = ""

        text = slide_text(text, notes)

        read(i, len(slides))
        if text.strip():
            units.append(ParsedUnit(text=text, file=path.name, page_or_slide=i))
    return units
