from __future__ import annotations

import io
import posixpath
import re
import tempfile
import zipfile
import zlib
from bisect import bisect_right
from collections.abc import Callable, Iterable, Iterator, Sequence
from contextlib import contextmanager, suppress
from dataclasses import dataclass, field, replace
from itertools import pairwise
from pathlib import Path
from typing import TYPE_CHECKING, BinaryIO

if TYPE_CHECKING:
    from pypdf import PageObject, PdfReader
    from pypdf.generic import DictionaryObject, IndirectObject, PdfObject, StreamObject

from gct.ingest.equations import EQUATION, equation_pieces, keep_within_bounds
from gct.ingest.right_to_left import (
    STRETCH,
    Reading,
    changes_a_formula,
    has_the_same_words,
    in_reading_order,
    reads_the_same,
)
from gct.ingest.scripts import Piece, joined, written

TERMINAL_REASONS = ("unparseable", "protected", "unsupported", "empty", "too_long", "too_much_text")
MOST_TEXT_ON_A_PAGE = 4_000_000
MOST_TEXT = 30_000_000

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

_STATED_LENGTH = re.compile(r"Declared stream length of (\d+) ")
_ONLY_DAMAGE = re.compile(
    r"Detected |Declared size|CID width range|/ToUnicode|brotli is required"
    r"|maximum allowed length of \d{1,4}\.$"
)

_MOST_PAGES_MISSING = 2_000

_MOST_FIELD_PARENTS = 32
_PASSWORD_FIELD = 1 << 13
_NOT_SHOWN = 1 << 1 | 1 << 5
MOST_BOXES_PLACED = 500
_MOST_WORDS_PLACED = 5_000
MOST_TYPED = 50_000
MOST_OPTIONS = 2_000
_LEAST_SEEN = 1.0
_AFTER_ALL = 1 << 62
_SAME_EDGE = 20.0
_JUST_ABOVE = 15.0
_ABOVE = 25.0
_TOUCHING = 12.0
_ON_THE_ROW = 150.0

_MOST_FORMS_CHECKED = 200
_MOST_CONTENT_CHECKED = 2 * 1024 * 1024
_TEXT_MARK = re.compile(rb"(?<![^\s\])>])(?:BT|ET)(?![^\s\[(</%])")
_DRAWS = re.compile(rb"(/[^\s/()<>\[\]{}%]+)\s+Do\b")

_FLUSHED = b"\x00\x00\xff\xff"
_OPERATORS = frozenset(
    b"b B b* B* BDC BI BMC BT BX c cm CS cs d d0 d1 Do DP EI EMC ET EX f F f* G g gs h i ID j J K "
    b"k l m M MP n q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w "
    b"W W* y ' \"".split()
)

_PPTX_MAX_PARTS = 10_000
_PPTX_MAX_PART_BYTES = 512 * 1024 * 1024
_PPTX_MAX_XML_BYTES = 32 * 1024 * 1024
_PPTX_MAX_ALL_XML_BYTES = 128 * 1024 * 1024
_PPTX_MAX_TOTAL_BYTES = 1024 * 1024 * 1024
_PPTX_READ_CHUNK_BYTES = 1024 * 1024


Read = Callable[[int, int], None]


class _Room:
    def __init__(self, name: str) -> None:
        self._name = name
        self._taken = 0

    def take(self, text: str) -> None:
        self._taken += len(text)
        if len(text) > MOST_TEXT_ON_A_PAGE or self._taken > MOST_TEXT:
            raise ParseError("too_much_text", f"{self._name} holds more text than can be added")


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

    @property
    def unreadable(self) -> bool:
        return not self.text


@dataclass(frozen=True)
class FormUnit(ParsedUnit):
    printed: str
    typed_lines: tuple[int, ...] = ()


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

    if all(unit.unreadable for unit in units):
        raise ParseError("empty", f"no extractable text in {path.name}")

    return units


def _storable(units: list[ParsedUnit]) -> list[ParsedUnit]:
    cleaned: list[ParsedUnit] = []
    for unit in units:
        if unit.unreadable:
            cleaned.append(unit)
            continue
        halves = unit.text.replace("\x00", "").encode("utf-16-le", "surrogatepass")
        if halves.decode("utf-16-le", "ignore").strip():
            text = halves.decode("utf-16-le", "replace")
            cleaned.append(replace(unit, text=text) if text != unit.text else unit)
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


def _reader(source: BinaryIO) -> PdfReader:
    from pypdf import PdfReader
    from pypdf.generic import DictionaryObject

    class Reader(PdfReader):
        _starts: Sequence[int] = ()

        def get_object(self, indirect_reference: int | IndirectObject) -> PdfObject | None:
            if isinstance(indirect_reference, int):
                return super().get_object(indirect_reference)
            key = indirect_reference.generation, indirect_reference.idnum
            if key in self.resolved_objects:
                return super().get_object(indirect_reference)
            found = super().get_object(indirect_reference)
            if self._is_lost(*key):
                found = DictionaryObject()
                self.resolved_objects[key] = found
            return found

        def _is_lost(self, generation: int, number: int) -> bool:
            start = self.xref.get(generation, {}).get(number)
            if start is None or (generation == 0 and number in self.xref_objStm):
                return False
            self.stream.seek(start)
            try:
                if self.read_object_header(self.stream) == (number, generation):
                    return False
            except Exception:
                pass
            ends = self.stream.tell()
            starts = self._all_starts()
            after = bisect_right(starts, start)
            return after < len(starts) and starts[after] < ends

        def _all_starts(self) -> Sequence[int]:
            if not self._starts:
                self._starts = sorted(at for each in self.xref.values() for at in each.values())
            return self._starts

    return Reader(source)


def _page_numbers(reader: PdfReader) -> tuple[list[int], list[int]]:
    from pypdf.generic import ArrayObject, DictionaryObject

    given = len(reader.pages)
    number = 0
    found: list[int] = []
    missing: list[int] = []
    pages = reader.root_object["/Pages"]
    if not pages:
        raise ValueError("the list of pages is missing")
    levels = [iter([pages])]
    while levels:
        entry = next(levels[-1], None)
        if entry is None:
            levels.pop()
            continue
        node = entry.get_object()
        kind = None
        if isinstance(node, DictionaryObject) and node:
            kind = node["/Type"] if "/Type" in node else "/Pages" if "/Kids" in node else "/Page"
            if kind == "/Pages" and "/Kids" in node:
                kids = node["/Kids"]
                levels.append(iter(kids if isinstance(kids, ArrayObject) else []))
                continue
        number += 1
        if kind == "/Page":
            found.append(number)
        elif kind != "/Pages" and len(missing) < _MOST_PAGES_MISSING:
            missing.append(number)
    if len(found) != given:
        return list(range(1, given + 1)), []
    if not missing:
        return found, []
    listed = pages.get("/Count") if isinstance(pages, DictionaryObject) else None
    if not isinstance(listed, int) or listed > _MOST_PAGES_MISSING:
        listed = number
    last = max([*found, listed])
    missing = [each for each in missing if each <= last]
    return found, [*missing, *range(number + 1, listed + 1)]


@dataclass(frozen=True)
class _Typed:
    text: str
    left: float
    bottom: float
    right: float
    top: float


def _inherited(field, key: str):
    for _ in range(_MOST_FIELD_PARENTS):
        if key in field:
            return field[key]
        if "/Parent" not in field:
            return None
        field = field["/Parent"]
    return None


def _typed_text(field) -> str:
    kind, value = _inherited(field, "/FT"), _inherited(field, "/V")
    if kind == "/Ch":
        chosen = value if isinstance(value, list) else [value]
        pairs = [
            each
            for each in (_inherited(field, "/Opt") or [])[:MOST_OPTIONS]
            if isinstance(each, list)
        ]
        shown = {str(pair[0]): str(pair[1]) for pair in pairs}
        words = [shown.get(str(each), str(each)) for each in chosen if isinstance(each, str)]
        return " ".join(", ".join(words).split())
    if kind == "/Tx" and isinstance(value, str) and not _flags(field, "/Ff") & _PASSWORD_FIELD:
        return " ".join(value.split())
    return ""


def _flags(field, key: str) -> int:
    return int(_inherited(field, key) or 0)


def _typed_in(listed) -> _Typed | None:
    try:
        field = listed.get_object()
        if field["/Subtype"] != "/Widget" or _flags(field, "/F") & _NOT_SHOWN:
            return None
        text = _typed_text(field)
        x0, y0, x1, y1 = (float(edge) for edge in field["/Rect"])
    except MemoryError:
        raise
    except Exception:
        return None
    return _Typed(text, min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)) if text else None


Edges = tuple[float, float, float, float]


def can_be_seen(box: Edges, page: Edges) -> bool:
    left, bottom, right, top = box
    wide = min(right, page[2]) - max(left, page[0])
    high = min(top, page[3]) - max(bottom, page[1])
    return wide >= _LEAST_SEEN and high >= _LEAST_SEEN


def _page_edges(page: PageObject) -> Edges:
    crop, media = page.cropbox, page.mediabox
    return (
        max(min(crop.left, crop.right), min(media.left, media.right)),
        max(min(crop.bottom, crop.top), min(media.bottom, media.top)),
        min(max(crop.left, crop.right), max(media.left, media.right)),
        min(max(crop.bottom, crop.top), max(media.bottom, media.top)),
    )


def _typed_on(page: PageObject) -> list[_Typed]:
    try:
        listed = page["/Annots"] if "/Annots" in page else None
        edges = _page_edges(page)
    except MemoryError:
        raise
    except Exception:
        return []
    if not isinstance(listed, list):
        return []
    found: list[_Typed] = []
    left = MOST_TYPED
    for each in listed:
        typed = _typed_in(each)
        if typed is None:
            continue
        left -= len(typed.text)
        if left < 0:
            break
        if can_be_seen((typed.left, typed.bottom, typed.right, typed.top), edges):
            found.append(typed)
    return sorted(found, key=lambda typed: (-typed.top, typed.left))


@dataclass(frozen=True)
class Words:
    at: int
    left: float
    right: float
    y: float


def place_after(box: Edges, boxes: Sequence[Edges], words: list[Words]) -> int:
    left, bottom, right, top = box
    row = [each for each in words if bottom <= each.y <= top]
    before = max(
        (each for each in row if each.left <= left), key=lambda each: each.left, default=None
    )
    after = min(
        (each for each in row if each.left > left), key=lambda each: each.left, default=None
    )
    higher = [each for each in words if each.y > top]
    above = [each for each in higher if each.left <= right and each.right >= left]
    boxes_above = [each[3] for each in boxes if abs(each[0] - left) <= _SAME_EDGE and each[3] > top]
    reach = min([top + _ABOVE, *boxes_above])
    heading = [
        each
        for each in above
        if abs(each.left - left) <= _SAME_EDGE and each.y <= max(top + _JUST_ABOVE, reach)
    ]
    if before is not None and left - before.right <= _TOUCHING:
        return before.at
    if heading:
        return _end_of_line(min(heading, key=lambda each: each.y), words)
    if before is not None and left - before.right <= _ON_THE_ROW:
        return before.at
    if after is not None and after.left - right <= _TOUCHING:
        return after.at - 1
    if above or before is None:
        nearest = min(above or higher, key=lambda each: (each.y, each.left), default=None)
        return _end_of_line(nearest, words) if nearest else _AFTER_ALL
    return before.at


def _end_of_line(start: Words, words: list[Words]) -> int:
    last = start
    line = [each for each in words if abs(each.y - start.y) < 2 and each.left > start.left]
    for each in sorted(line, key=lambda each: each.left):
        if each.left - last.right > _TOUCHING:
            break
        last = each
    return last.at


def _text_with_typed(page: PageObject, typed: list[_Typed]) -> tuple[str, str, tuple[int, ...]]:
    parts: list[str] = []
    words: list[Words] = []

    def seen(text: str, outer: list[float], inner: list[float], _font: object, size: float) -> None:
        if text.strip():
            x = inner[4] * outer[0] + inner[5] * outer[2] + outer[4]
            y = inner[4] * outer[1] + inner[5] * outer[3] + outer[5]
            letter = abs(size * inner[0] * outer[0]) / 2
            words.append(Words(len(parts), x, x + letter * len(text.strip()), y))
        parts.append(text)

    text = page.extract_text(visitor_text=seen) or ""
    is_placed = "".join(parts) == text and page.get("/Rotate", 0) == 0
    boxes = [(each.left, each.bottom, each.right, each.top) for each in typed]
    return _with_typed(text, parts, words if is_placed else None, typed, boxes)


def _with_typed(
    text: str,
    parts: list[str],
    words: list[Words] | None,
    typed: list[_Typed],
    boxes: list[Edges],
) -> tuple[str, str, tuple[int, ...]]:
    if words is None or len(typed) > MOST_BOXES_PLACED or len(words) > _MOST_WORDS_PLACED:
        first = text.count("\n") + 1
        added = tuple(range(first, first + len(typed)))
        return "\n".join([text, *(each.text for each in typed)]), text, added
    after: dict[int, list[str]] = {}
    for each, box in zip(typed, boxes, strict=True):
        place = place_after(box, boxes, words)
        after.setdefault(min(place, len(parts) - 1), []).append(each.text)
    lines: list[tuple[list[str], bool]] = [([], False)]
    for at, part in enumerate(["", *parts], start=-1):
        lines[-1][0].append(part)
        if at in after:
            lines += [*(([each], True) for each in after[at]), ([], False)]
    whole: list[str] = []
    typed_lines: list[int] = []
    for pieces, is_typed in lines:
        line = "".join(pieces)
        if line.strip():
            if is_typed:
                typed_lines.append(len(whole))
            whole += line.strip("\n").split("\n")
    return "\n".join(whole), text, tuple(typed_lines)


def _is_flate_closed(stream: StreamObject, packed: bytes) -> bool:
    if not packed.strip():
        return True
    if len(packed) < 2 or packed[0] & 15 != 8 or int.from_bytes(packed[:2]) % 31:
        if stream.get_data():
            return True
        raise ValueError("this is not Flate data")
    unpacking = zlib.decompressobj(-zlib.MAX_WBITS)
    body = packed[2:]
    found = unpacking.decompress(body, _PDF_STREAM_MAX_BYTES + 1)
    if body and not found and not unpacking.eof and not body.endswith(_FLUSHED):
        raise ValueError("this Flate data is cut off before its first byte")
    return unpacking.eof


def _is_closed(stream: StreamObject) -> bool:
    from pypdf.filters import ASCII85Decode, ASCIIHexDecode
    from pypdf.generic import ArrayObject

    filters = stream.get("/Filter", ArrayObject()).get_object()
    packed = stream._data
    for each in filters if isinstance(filters, list) else [filters]:
        match each.get_object():
            case "/ASCII85Decode" | "/A85":
                packed = ASCII85Decode.decode(packed)
            case "/ASCIIHexDecode" | "/AHx":
                packed = ASCIIHexDecode.decode(packed)
            case "/FlateDecode" | "/Fl":
                return _is_flate_closed(stream, packed)
            case _:
                return True
    return True


def _breaks_off(content: bytes) -> bool:
    from pypdf.generic import ContentStream

    ended = ContentStream(None, None)
    ended.set_data(content + b"\nendofpage")
    *earlier, (left_over, _) = ended.operations
    if left_over or not earlier:
        return bool(left_over)
    last = earlier[-1][1]
    return last not in _OPERATORS and any(each.startswith(last) for each in _OPERATORS)


def _content(streams: list[PdfObject]) -> tuple[bytes, bytes]:
    from pypdf.generic import NullObject, StreamObject

    parts: list[bytes] = []
    open_until = 0
    for each in streams:
        stream = each.get_object()
        if isinstance(stream, NullObject):
            continue
        if not isinstance(stream, StreamObject):
            raise ValueError("the page's content is missing")
        parts.append(stream.get_data())
        if not _is_closed(stream):
            open_until = len(parts)
    content = b"\n".join(parts)
    marks = _TEXT_MARK.findall(content)
    if marks and marks[-1] == b"BT":
        return content, content
    return content, b"\n".join(parts[:open_until])


def _forms_drawn(drawn: DictionaryObject, content: bytes) -> list[StreamObject]:
    from pypdf.generic import DictionaryObject, StreamObject

    resources = drawn["/Resources"] if "/Resources" in drawn else None
    if not isinstance(resources, DictionaryObject) or "/XObject" not in resources:
        return []
    forms = resources["/XObject"]
    if not isinstance(forms, DictionaryObject):
        return []
    names = {each.decode("latin-1") for each in _DRAWS.findall(content)}
    found = [forms[name] for name in names & forms.keys()]
    return [
        each for each in found if isinstance(each, StreamObject) and each.get("/Subtype") == "/Form"
    ]


def _is_whole(page: DictionaryObject, streams: list[PdfObject]) -> bool:
    waiting: list[tuple[DictionaryObject, list[PdfObject]]] = [(page, streams)]
    seen: set[int] = set()
    left = _MOST_CONTENT_CHECKED
    while waiting:
        drawn, parts = waiting.pop()
        content, doubtful = _content(parts)
        left -= len(doubtful)
        if doubtful and left >= 0 and _breaks_off(doubtful):
            return False
        for form in _forms_drawn(drawn, content):
            if id(form) not in seen and len(seen) < _MOST_FORMS_CHECKED:
                seen.add(id(form))
                waiting.append((form, [form]))
    return True


def _is_damaged(page: PageObject) -> bool:
    from pypdf.generic import ArrayObject

    try:
        if "/Contents" not in page:
            return False
        contents = page.raw_get("/Contents")
        listed = contents.get_object()
        streams = list(listed) if isinstance(listed, ArrayObject) else [contents]
        return not _is_whole(page, streams)
    except MemoryError:
        raise
    except Exception:
        return True


def _is_only_damage(exc: Exception, size: int) -> bool:
    stated = _STATED_LENGTH.match(str(exc))
    if stated:
        return int(stated[1]) > size
    return _ONLY_DAMAGE.search(str(exc)) is not None


def _from_the_right(
    reading: Reading, page: PageObject, typed: list[_Typed]
) -> tuple[str, str, tuple[int, ...]]:
    text = reading.text
    if not typed:
        return text, text, ()
    starts = [0, *(run.end for run in reading.runs)]
    parts = [text[start:end] for start, end in pairwise([*starts[:-1], len(text)])]
    words = [Words(at, -run.right, -run.left, run.y) for at, run in enumerate(reading.runs)]
    boxes = [(-each.right, each.bottom, -each.left, each.top) for each in typed]
    is_upright = page.get("/Rotate", 0) == 0
    return _with_typed(text, parts, words if is_upright else None, typed, boxes)


def _length(text: str) -> int:
    return len("".join(text.replace(STRETCH, "").split()))


def _read_pdf(path: _Source, source: BinaryIO, read: Read) -> list[ParsedUnit]:
    from pypdf import apply_configuration, get_configuration
    from pypdf.errors import DependencyError, LimitReachedError

    size = source.seek(0, io.SEEK_END)
    source.seek(0)
    try:
        repair_limit = max(get_configuration().maximum_declared_stream_length, size)
        with apply_configuration(maximum_declared_stream_length=repair_limit):
            reader = _reader(source)
            if reader.is_encrypted and not _opens_without_password(reader):
                raise ParseError("protected", f"{path.name} is password-protected")
            numbers, missing = _page_numbers(reader)
            has_form = "/AcroForm" in reader.root_object
    except ParseError, OSError, MemoryError:
        raise
    except Exception as exc:
        if isinstance(exc, (LimitReachedError, DependencyError)) and not _is_only_damage(exc, size):
            raise
        raise ParseError("unparseable", f"could not read PDF {path.name}: {exc}") from exc

    total = max(numbers, default=0)
    units = [ParsedUnit(text="", file=path.name, page_or_slide=i) for i in missing]
    failures: list[Exception] = [ValueError(f"page {i} is missing") for i in missing]
    room = _Room(path.name)
    for at, i in enumerate(numbers):
        try:
            page = reader.pages[at]
            typed = _typed_on(page) if has_form else []
            if typed:
                text, printed, typed_lines = _text_with_typed(page, typed)
            else:
                text = printed = page.extract_text() or ""
                typed_lines = ()
            damaged = _is_damaged(page)
            if damaged and not text.strip():
                raise ValueError(f"page {i} is damaged")
        except MemoryError:
            raise
        except Exception as exc:
            if isinstance(exc, (LimitReachedError, DependencyError)) and not _is_only_damage(
                exc, size
            ):
                raise
            exc.__cause__ = exc.__context__ = None
            failures.append(exc.with_traceback(None))
            units.append(ParsedUnit(text="", file=path.name, page_or_slide=i))
            text, damaged = "", False
        room.take(text)
        read(i, total)
        if damaged:
            units.append(ParsedUnit(text="", file=path.name, page_or_slide=i))
        if text.strip():
            units.append(
                FormUnit(text, path.name, i, printed, typed_lines)
                if typed
                else ParsedUnit(text=text, file=path.name, page_or_slide=i)
            )
    if failures and len(failures) == len(numbers) + len(missing):
        raise ParseError(
            "unparseable", f"could not extract text from any page of {path.name}: {failures[0]}"
        ) from failures[0]
    return sorted(units, key=lambda unit: unit.page_or_slide)


def with_right_to_left(snapshot: FileSnapshot, units: Iterable[ParsedUnit]) -> Iterator[ParsedUnit]:
    import pypdfium2 as pdfium

    document = pdfium.PdfDocument(snapshot.data)
    try:
        for unit in units:
            printed = unit.printed if isinstance(unit, FormUnit) else unit.text
            try:
                page = document[unit.page_or_slide - 1]
                try:
                    text_page = page.get_textpage()
                    try:
                        reading = in_reading_order(text_page, printed)
                    finally:
                        text_page.close()
                finally:
                    page.close()
                if (
                    reading is None
                    or 4 * _length(reading.text) < 3 * _length(printed)
                    or not has_the_same_words(printed, reading.text)
                    or reads_the_same(printed, reading.text)
                    or changes_a_formula(printed, reading.text)
                ):
                    yield unit
                elif isinstance(unit, FormUnit):
                    yield _form_from_the_right(snapshot, unit, reading)
                else:
                    yield replace(unit, text=reading.text)
            except MemoryError:
                raise
            except Exception:
                yield unit
    finally:
        document.close()


def _form_from_the_right(snapshot: FileSnapshot, unit: FormUnit, reading: Reading) -> FormUnit:
    reader = _reader(io.BytesIO(snapshot.data))
    if reader.is_encrypted:
        _opens_without_password(reader)
    numbers, _ = _page_numbers(reader)
    page = reader.pages[numbers.index(unit.page_or_slide)]
    text, printed, typed_lines = _from_the_right(reading, page, _typed_on(page))
    return replace(unit, text=text, printed=printed, typed_lines=typed_lines)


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
    keep_within_bounds(slide.shapes._spTree)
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
    keep_within_bounds(notes_text_frame._txBody)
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
_CHART = "{http://schemas.openxmlformats.org/drawingml/2006/chart}"
_MOST_ROWS_IN_A_SHEET = 1_048_576
_MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
_P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
_R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_DGM_LAYOUT_POINTS = {"parTrans", "sibTrans", "pres", "doc"}
_SHAPE_TAGS = {f"{_P}{name}" for name in ("sp", "grpSp", "graphicFrame", "cxnSp", "pic")}


def paragraph_pieces(paragraph, *, line_break: str = " ", fields: bool = False) -> list[Piece]:
    tags = [f"{_A}r", f"{_A}br", EQUATION] + ([f"{_A}fld"] if fields else [])
    pieces: list[Piece] = []
    alone = sum(_says_something(each) for each in paragraph) == 1
    for part in paragraph.iterchildren(*tags):
        if part.tag == EQUATION:
            beside = part.getprevious()
            pieces += [("; ", 0)] if beside is not None and beside.tag == EQUATION else []
            pieces += equation_pieces(part, alone=alone)
        elif part.tag == f"{_A}br":
            pieces.append((line_break, 0))
        else:
            pieces.append((part.findtext(f"{_A}t") or "", _script_level(part)))
    if not any(text.strip() for text, level in pieces if level == 0):
        pieces = [(text, 0) for text, _ in pieces]
    return joined(pieces)


def _says_something(part) -> bool:
    if part.tag in (EQUATION, f"{_A}br"):
        return True
    return bool((part.findtext(f"{_A}t") or "").strip())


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


_READ_AS = {
    f"{_CHART}{kind}Chart": f"{_CHART}{like}Chart"
    for kind, like in {
        "area3D": "area",
        "bar3D": "bar",
        "line3D": "line",
        "pie3D": "pie",
        "ofPie": "pie",
        "stock": "line",
        "surface": "line",
        "surface3D": "line",
    }.items()
}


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
            "" if _is_spanned(cell) else " ".join(_frame_lines(cell.text_frame)).strip()
            for cell in row.cells
        ]
        if any(cells):
            lines.append(f"Row {len(lines) + 1}: " + " | ".join(cells))
    return lines


def _is_spanned(cell) -> bool:
    try:
        return cell.is_spanned
    except Exception:
        return False


def _chart_lines(chart) -> list[str]:
    lines = []
    if chart.has_title and chart.chart_title.has_text_frame:
        keep_within_bounds(chart.chart_title.text_frame._txBody)
        title = " ".join(_frame_lines(chart.chart_title.text_frame)).strip()
        if title:
            lines.append(f"Chart: {title}")
    read = damaged = 0
    for plot in _plots(chart):
        with suppress(Exception):
            categories = [str(c) for c in plot.categories if str(c).strip()]
            if categories:
                lines.append("Categories: " + ", ".join(categories))
        for series in plot.series:
            try:
                values = ", ".join(_number(v) for v in _series_values(series))
                name = series.name or "Series"
            except Exception:
                damaged += 1
                continue
            read += 1
            lines.append(f"{name}: {values}" if values else name)
    return [] if damaged and not read else lines


def _plots(chart):
    from lxml import etree
    from pptx.chart.plot import PlotFactory
    from pptx.oxml import parse_xml

    area = chart._chartSpace.chart.plotArea
    if not any(each.tag in _READ_AS for each in area.iter_xCharts()):
        return chart.plots
    for each in area.iter_xCharts():
        each.tag = _READ_AS.get(each.tag, each.tag)
    return [PlotFactory(each, chart) for each in parse_xml(etree.tostring(area)).iter_xCharts()]


def _series_values(series) -> list[float | None]:
    data = series._element.val
    if data is None:
        data = series._element.yVal
    if data is None:
        return []
    points = {point.get("idx"): point for point in reversed(list(data.iter(f"{_CHART}pt")))}
    count = min(data.ptCount_val, _MOST_ROWS_IN_A_SHEET)
    return [_value(points.get(str(at))) for at in range(count)]


def _value(point) -> float | None:
    try:
        return None if point is None else point.value
    except Exception:
        return None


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
    keep_within_bounds(data)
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
    room = _Room(path.name)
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
        room.take(text)

        read(i, len(slides))
        if text.strip():
            units.append(ParsedUnit(text=text, file=path.name, page_or_slide=i))
    return units
