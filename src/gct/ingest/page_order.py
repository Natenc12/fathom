from __future__ import annotations

import io
import re
from contextlib import closing, suppress
from typing import TYPE_CHECKING

from gct.ingest.parse import _opens_without_password, _page_numbers, _reader

if TYPE_CHECKING:
    from pypdf import PdfReader
    from pypdf.generic import IndirectObject, PdfObject

_OBJECT = re.compile(rb"(?<!\d)(\d{1,7})\s+(\d{1,5})\s+obj\b")
_LONGEST_START = 32
_HEADER_WITHIN = 1024
_MOST_OBJECTS = 4_000_000
_IN_THE_FILE, _IN_ANOTHER_OBJECT = 1, 2
_NOT_A_PAGE = b"<</Type/Missing>>"
_KEPT_IN_THE_ROOT = ("/AcroForm", "/OCProperties")

type _Places = dict[int, tuple[int, int]]


def in_page_order(original: bytes) -> bytes:
    import pypdfium2 as pdfium

    reader = _read(original)
    if _lists_every_page_once(original, reader):
        with suppress(pdfium.PdfiumError), closing(pdfium.PdfDocument(original)) as document:
            document[len(reader.pages) - 1].close()
            if len(document) == len(reader.pages):
                return original
    return _with_its_pages_listed_anew(original, reader)


def _read(original: bytes) -> PdfReader:
    from pypdf import apply_configuration, get_configuration

    limit = max(get_configuration().maximum_declared_stream_length, len(original))
    with apply_configuration(maximum_declared_stream_length=limit):
        reader = _reader(io.BytesIO(original))
        if reader.is_encrypted:
            _opens_without_password(reader)
        len(reader.pages)
    return reader


def _lists_every_page_once(original: bytes, reader: PdfReader) -> bool:
    from pypdf.generic import ArrayObject, DictionaryObject, IndirectObject

    seen: set[int] = set()
    parents: list[int] = []
    stated: list[object] = []
    held: list[int] = []
    waiting = [(reader.root_object.raw_get("/Pages"), 0)]
    while waiting:
        listed, parent = waiting.pop()
        if not isinstance(listed, IndirectObject) or listed.idnum in seen:
            return False
        seen.add(listed.idnum)
        node = listed.get_object()
        if not isinstance(node, DictionaryObject) or not _is_whole(original, reader, listed):
            return False
        kind, kids = node.get("/Type"), node.get("/Kids")
        if kind == "/Pages" and isinstance(kids, ArrayObject) and kids:
            waiting += [(kid, len(parents)) for kid in reversed(kids)]
        elif kind != "/Page" or kids is not None:
            return False
        parents.append(parent)
        stated.append(node.get("/Count") if kids else 1)
        held.append(0 if kids else 1)
    for at in range(len(parents) - 1, 0, -1):
        held[parents[at]] += held[at]
    return held == stated


def _is_whole(original: bytes, reader: PdfReader, listed: IndirectObject) -> bool:
    if listed.generation == 0 and listed.idnum in reader.xref_objStm:
        return True
    start = reader.xref.get(listed.generation, {}).get(listed.idnum)
    if start is None:
        return False
    found = _OBJECT.search(original, start, start + _LONGEST_START)
    if found is None or int(found[1]) != listed.idnum:
        return False
    end = original.find(b"endobj", found.end())
    return end > 0 and _OBJECT.search(original, found.end(), end) is None


def _with_its_pages_listed_anew(original: bytes, reader: PdfReader) -> bytes:
    from pypdf.generic import DictionaryObject, NameObject

    skipped = max(0, original.find(b"%PDF-", 0, _HEADER_WITHIN))
    original = original[skipped:]
    places, packed = _places(original, reader, skipped)
    numbers, _ = _page_numbers(reader)
    pages = dict(zip(numbers, reader.pages, strict=True))
    last = max(pages)
    new_list = max([*places, *packed], default=0) + 1
    root, table = new_list + 1, new_list + 2
    out = io.BytesIO()
    out.write(original)

    def add(number: int, written: bytes) -> None:
        out.write(b"\n")
        places[number] = out.tell(), 0
        out.write(b"%d 0 obj\n%b\nendobj" % (number, written))

    for number in range(1, last + 1):
        if number in pages:
            page = {key: value for key, value in pages[number].items() if key != "/Kids"}
            page[NameObject("/Type")] = NameObject("/Page")
            page[NameObject("/Parent")] = _pointer(new_list, reader)
            add(table + number, _written(DictionaryObject(page)))
        else:
            add(table + number, _NOT_A_PAGE)
    kids = b" ".join(b"%d 0 R" % (table + number) for number in range(1, last + 1))
    add(new_list, b"<</Type/Pages/Count %d/Kids[%b]>>" % (last, kids))
    was = reader.root_object
    kept = {NameObject(key): was.raw_get(key) for key in _KEPT_IN_THE_ROOT if key in was}
    kept[NameObject("/Type")] = NameObject("/Catalog")
    kept[NameObject("/Pages")] = _pointer(new_list, reader)
    add(root, _written(DictionaryObject(kept)))
    out.write(b"\n")
    start = out.tell()
    places[table] = start, 0
    entries = sorted(
        [(number, _IN_THE_FILE, *place) for number, place in places.items()]
        + [(number, _IN_ANOTHER_OBJECT, *place) for number, place in packed.items()]
    )
    rows = b"".join(
        kind.to_bytes(1) + where.to_bytes(8) + which.to_bytes(4)
        for _, kind, where, which in entries
    )
    out.write(b"%d 0 obj\n<</Type/XRef/W[1 8 4]/Size %d" % (table, table + last + 1))
    out.write(b"/Index[%b]" % b" ".join(b"%d 1" % number for number, *_ in entries))
    out.write(b"/Root %d 0 R%b/Length %d>>\n" % (root, _lock(reader), len(rows)))
    out.write(b"stream\n%b\nendstream\nendobj\nstartxref\n%d\n%%%%EOF\n" % (rows, start))
    return out.getvalue()


def _pointer(number: int, reader: PdfReader) -> IndirectObject:
    from pypdf.generic import IndirectObject

    return IndirectObject(number, 0, reader)


def _written(given: PdfObject) -> bytes:
    out = io.BytesIO()
    given.write_to_stream(out)
    return out.getvalue()


def _lock(reader: PdfReader) -> bytes:
    if "/Encrypt" not in reader.trailer:
        return b""
    ids = reader.trailer.get("/ID")
    first = ids[0].original_bytes.hex().encode() if ids else b""
    lock = _written(reader.trailer.raw_get("/Encrypt"))
    return b"/Encrypt %b/ID[<%b><%b>]" % (lock, first, first)


def _places(original: bytes, reader: PdfReader, skipped: int) -> tuple[_Places, _Places]:
    packed = dict(reader.xref_objStm)
    places: _Places = {}
    for each in _OBJECT.finditer(original):
        places.setdefault(int(each[1]), (each.start(), int(each[2])))
    for generation, listed in reader.xref.items():
        free = reader.xref_free_entry.get(generation, {})
        for number, start in listed.items():
            at = max(0, start - skipped)
            found = _OBJECT.search(original, at, at + _LONGEST_START)
            if free.get(number):
                places.pop(number, None)
            elif found and int(found[1]) == number:
                places[number] = found.start(), int(found[2])
    return {
        number: place
        for number, place in places.items()
        if number not in packed and number < _MOST_OBJECTS
    }, packed
