from __future__ import annotations

import errno
import hashlib
import math
import os
import re
import stat
import threading
import time
import unicodedata
from collections import Counter
from collections.abc import Callable, Iterator
from concurrent.futures import Future, wait
from contextlib import contextmanager
from dataclasses import dataclass, replace
from enum import Enum
from pathlib import Path
from typing import TYPE_CHECKING

from gct.ingest.apart import Interrupted, NotStartedError, Reader, ReadingStoppedError
from gct.ingest.equations import UNREAD
from gct.ingest.parse import (
    MOST_TEXT,
    MOST_TEXT_ON_A_PAGE,
    FileSnapshot,
    FormUnit,
    ParsedUnit,
    ParseError,
    Read,
    is_slide_deck,
)
from gct.library import adding, pictures
from gct.library.store import (
    Document,
    DocumentContentError,
    Library,
    LibraryError,
    UnknownClassError,
    UnknownDocumentError,
)

if TYPE_CHECKING:
    from gct.search.meaning import ModelLoader

MAX_FILE_BYTES = 250_000_000
MAX_PDF_PAGES = 2_000
MAX_SLIDES = 500
DRAWING_SHARE = 0.5
UNSEARCHABLE_SHARE = 1 / 4
STOP_CHECK_SECONDS = 0.05
COMPARE_SECONDS = 20.0
MOST_PAGES_NAMED = 5
NEARLY_EVERY_PAGE = 4 / 5
FEWEST_REPEATS = 3
LONGEST_REPEATED = 60

_PAGE_NUMBER = re.compile(r"\W*(?:(?:page|pg|p)\W*)?(\d{1,6}|[ivxlc]+)(?:\W+\d+|\W*of\W*\d+)?\W*")
_MARKED = re.compile("[\u00b2\u00b3\u00b9\u2070-\u208e]")
_SCANNER_NAME = re.compile(r"scanned (with|by|using)( \S+){1,4}", re.IGNORECASE)

_DISK_FULL = (errno.ENOSPC, errno.EDQUOT)


class RefusalReason(Enum):
    UNSUPPORTED = "unsupported"
    MISSING = "missing"
    UNREADABLE = "unreadable"
    TOO_BIG = "too_big"
    TOO_MANY_PAGES = "too_many_pages"
    PROTECTED = "protected"
    UNPARSEABLE = "unparseable"
    EMPTY = "empty"
    TOO_LONG = "too_long"
    TOO_MUCH_TEXT = "too_much_text"
    DISK_FULL = "disk_full"
    NO_WORKING_COPY = "no_working_copy"
    CLASS_MISSING = "class_missing"
    NOT_SAVED = "not_saved"
    INSTALL_INCOMPLETE = "install_incomplete"


@dataclass(frozen=True)
class Imported:
    document: Document
    already_in_class: bool
    unreadable: tuple[int, ...] = ()
    cut_short: tuple[int, ...] = ()
    unread_equations: tuple[int, ...] = ()
    unsearchable: int = 0
    reads_differently_now: bool = False
    name_taken_by: str | None = None

    @property
    def message(self) -> str:
        name = self.document.filename
        if self.already_in_class:
            already = f"{name} is already in this class, so nothing was added."
            if not self.reads_differently_now:
                return already
            return (
                f"{already} Fathom reads this file differently now. To use the new reading, delete "
                "it and add it again: its Review questions go with it, and some old answers may no "
                "longer open their source."
            )
        kind = _KINDS[Path(name).suffix.lower()]
        added = f"Added {name} ({_units(self.document.page_count, kind.unit)})."
        if self.unreadable:
            added = f"{added} {_could_not_be_read(self.unreadable, kind.unit)}"
        if self.cut_short:
            added = f"{added} {_read_only_in_part(self.cut_short, kind.unit)}"
        if self.unread_equations:
            added = f"{added} {_hold_unread_equations(self.unread_equations, kind.unit)}"
        if not self.unsearchable:
            return added
        cannot = "also cannot" if self.unreadable or self.cut_short else "cannot"
        return (
            f"{added} Search {cannot} find {self.unsearchable:,} of its {kind.unit}s: scans and "
            "pictures have no text to search. If you ask about one by its number, Claude is shown "
            f"its picture. To make every {kind.unit} searchable, run text recognition (OCR) on the "
            "file, or find a version with text you can select, and add that one."
        )


def _named(pages: tuple[int, ...], unit: str) -> str:
    numbers = [f"{page:,}" for page in pages]
    if len(pages) == 1:
        return f"{unit.capitalize()} {numbers[0]}"
    if len(pages) > MOST_PAGES_NAMED:
        return _units(len(pages), unit)
    return f"{unit.capitalize()}s {', '.join(numbers[:-1])} and {numbers[-1]}"


def _could_not_be_read(pages: tuple[int, ...], unit: str) -> str:
    whose = "its" if len(pages) == 1 else "their"
    return f"{_named(pages, unit)} could not be read, so {whose} words are not searchable."


def _read_only_in_part(pages: tuple[int, ...], unit: str) -> str:
    whose = "its" if len(pages) == 1 else "their"
    return (
        f"{_named(pages, unit)} could be read only in part, so some of {whose} words are not "
        "searchable."
    )


def _hold_unread_equations(pages: tuple[int, ...], unit: str) -> str:
    one = len(pages) == 1
    has, them, their = (
        ("has an equation", "it", "its") if one else ("have equations", "them", "their")
    )
    return (
        f"{_named(pages, unit)} {has} Fathom cannot read, so answers cannot use {them}. "
        f"You see {UNREAD} in {their} place."
    )


@dataclass(frozen=True)
class Refused:
    reason: RefusalReason
    message: str


@dataclass(frozen=True)
class _Kind:
    noun: str
    unit: str
    max_units: int
    split: str
    too_long: str


_KINDS = {
    ".pdf": _Kind(
        noun="PDF",
        unit="page",
        max_units=MAX_PDF_PAGES,
        split="Split it into smaller PDFs and add each one.",
        too_long="{name} has a page too detailed for Fathom to read: it unpacks to more than "
        "16 MB. Make a fresh copy with File > Print > Save as PDF, or split off the pages you "
        "need, and add that one.",
    ),
    ".pptx": _Kind(
        noun="PowerPoint file",
        unit="slide",
        max_units=MAX_SLIDES,
        split="Split it into smaller decks and add each one.",
        too_long="{name} is too big for Fathom once unpacked: the limits are 1 GB in all, "
        "512 MB for any one picture or video, 32 MB for the text and charts of any one slide, "
        "128 MB for those of all slides, and 10,000 slides, pictures and other pieces. "
        "Remove large videos, pictures or charts, or split the deck, and add it again.",
    ),
}


_reader = Reader()


class _Refusal(Exception):
    def __init__(self, reason: RefusalReason, message: str) -> None:
        super().__init__(message)
        self.refused = Refused(reason, message)


def import_file(
    library: Library,
    class_id: str,
    path: str | Path,
    *,
    load_model: ModelLoader | None = None,
    read: Read | None = None,
    stop: Callable[[], None] | None = None,
    ready: Callable[[float], None] | None = None,
    deleted: Callable[[str], Document | None] | None = None,
) -> Imported | Refused:
    with adding.new_document() as document_id:
        return _import_as(
            document_id, library, class_id, Path(path), load_model, read, stop, ready, deleted
        )


def _import_as(
    document_id: str,
    library: Library,
    class_id: str,
    path: Path,
    load_model: ModelLoader | None,
    read: Read | None,
    stop: Callable[[], None] | None,
    ready: Callable[[float], None] | None,
    deleted: Callable[[str], Document | None] | None,
) -> Imported | Refused:
    try:
        imported = _import(document_id, library, class_id, path, read, stop, ready, deleted)
    except _Refusal as refusal:
        return refusal.refused

    left_in_class = False

    def check() -> None:
        nonlocal left_in_class
        if stop is not None:
            try:
                stop()
            except BaseException:
                left_in_class = not _drop(library, class_id, imported)
                raise

    try:
        check()
    except Exception:
        if imported.already_in_class or left_in_class:
            return imported
        raise
    try:
        _prepare_for_search_by_meaning(library, class_id, load_model, check, ready)
    except Exception:
        if not left_in_class:
            raise
    return imported


def _prepare_for_search_by_meaning(
    library: Library,
    class_id: str,
    load_model: ModelLoader | None,
    stop: Callable[[], None],
    ready: Callable[[float], None] | None,
) -> None:
    from gct.search import meaning
    from gct.search.model import ModelError

    def prepared(done: int, of: int) -> None:
        if ready is not None:
            ready(DRAWING_SHARE + (1 - DRAWING_SHARE) * done / of)

    try:
        meaning.prepare(library, class_id, (load_model or meaning.load_model)(), stop, prepared)
    except ModelError, LibraryError:
        pass


def _import(
    document_id: str,
    library: Library,
    class_id: str,
    path: Path,
    read: Read | None,
    stop: Callable[[], None] | None,
    ready: Callable[[float], None] | None,
    deleted: Callable[[str], Document | None] | None,
) -> Imported:
    name = path.name
    kind = _KINDS.get(path.suffix.lower())
    if kind is None and not path.suffix:
        raise _Refusal(
            RefusalReason.UNSUPPORTED,
            f"{name} has no .pdf or .pptx at the end of its name, so Fathom cannot tell what "
            "kind of file it is. Add the right ending to the name and add it again.",
        )
    if kind is None:
        raise _Refusal(RefusalReason.UNSUPPORTED, _not_a_pdf_or_pptx(name))
    try:
        in_class = {each.sha256: each for each in library.list_documents(class_id)}
    except UnknownClassError as exc:
        raise _Refusal(RefusalReason.CLASS_MISSING, str(exc)) from exc
    except LibraryError as exc:
        raise _Refusal(RefusalReason.NOT_SAVED, str(exc)) from exc
    original = _read(path, stop)
    sha256 = hashlib.sha256(original).hexdigest()
    already = in_class.get(sha256) or (None if deleted is None else deleted(sha256))
    if already is not None:
        differs = _reads_differently_now(library, already, FileSnapshot(name, original), read, stop)
        return Imported(already, already_in_class=True, reads_differently_now=differs)
    with _working_copy(name), _installed(name):
        snapshot = FileSnapshot(name, original)
        count, units = _parse(snapshot, kind, read, stop)
    texts = [unit for unit in units if not unit.unreadable]
    with_text = {unit.page_or_slide for unit in texts}
    broken = [unit.page_or_slide for unit in units if unit.unreadable]
    try:
        saved = library.save_document(
            class_id,
            name,
            original,
            count,
            texts,
            document_id=document_id,
            number_a_taken_name=True,
        )
    except UnknownClassError as exc:
        raise _Refusal(RefusalReason.CLASS_MISSING, str(exc)) from exc
    except DocumentContentError as exc:
        raise _Refusal(
            RefusalReason.UNPARSEABLE,
            f"{name} has text Fathom cannot store, which usually means the file is damaged. "
            "Open it and save a fresh copy, then add that copy.",
        ) from exc
    except LibraryError as exc:
        raise _Refusal(RefusalReason.NOT_SAVED, str(exc)) from exc
    imported = Imported(
        saved.document,
        saved.already_in_class,
        unreadable=tuple(page for page in broken if page not in with_text),
        cut_short=tuple(page for page in broken if page in with_text),
        unread_equations=tuple(
            unit.page_or_slide for unit in texts if is_slide_deck(name) and UNREAD in unit.text
        ),
        name_taken_by=saved.name_taken_by,
    )
    if not saved.already_in_class:
        try:
            imported = replace(imported, unsearchable=_unsearchable(snapshot, count, units, stop))
            _draw_pictures(library, saved.document, stop, ready)
        except BaseException as exc:
            if _drop(library, class_id, imported) or not isinstance(exc, Exception):
                raise
            if isinstance(exc, _Refusal):
                imported = replace(imported, unsearchable=count)
    return imported


def _reads_differently_now(
    library: Library,
    document: Document,
    snapshot: FileSnapshot,
    read: Read | None,
    stop: Callable[[], None] | None,
) -> bool:
    ends = time.monotonic() + COMPARE_SECONDS

    def check() -> None:
        if stop is not None:
            stop()
        if time.monotonic() > ends:
            raise TimeoutError(f"comparing {snapshot.name} took too long")

    def read_in_time(number: int, total: int) -> None:
        check()
        if read is not None:
            read(number, total)

    kind = _KINDS[Path(snapshot.name).suffix.lower()]
    try:
        with _working_copy(snapshot.name), _installed(snapshot.name):
            count, units = _parse(snapshot, kind, read_in_time, check)
        texts = [unit for unit in units if not unit.unreadable]
        if not _is_outdated(library, document, count, texts):
            return False
        _unsearchable(snapshot, count, units, check)
        check()
    except Exception:
        return False
    return True


def _is_outdated(library: Library, document: Document, count: int, units: list[ParsedUnit]) -> bool:
    now = {unit.page_or_slide: unit.text for unit in units}
    kept = library.document_pages(document.class_id, document.id)
    return document.page_count != count or any(
        _reads_differently(page.text, now.get(page.page_or_slide, "")) for page in kept
    )


def _reads_differently(kept: str, now: str) -> bool:
    if kept.split() == now.split():
        return False
    only_lost_marks = _unmarked(kept) == _unmarked(now) and not _MARKED.search(now)
    return not only_lost_marks


def _unmarked(text: str) -> list[str]:
    return unicodedata.normalize("NFKC", text).replace("\u2212", "-").split()


def _drop(library: Library, class_id: str, imported: Imported) -> bool:
    if not imported.already_in_class:
        try:
            library.delete_document(class_id, imported.document.id)
        except UnknownDocumentError:
            return True
        except LibraryError:
            return False
    return True


def _draw_pictures(
    library: Library,
    document: Document,
    stop: Callable[[], None] | None,
    ready: Callable[[float], None] | None,
) -> None:
    while True:
        if stop is not None:
            stop()
        try:
            with pictures.stopped_by(stop):
                if not pictures.draw_step(library, document.id, document.filename):
                    return
            if ready is not None:
                left = len(library.pages_without_pictures(document.id))
                ready(DRAWING_SHARE * (1 - left / document.page_count))
        except Interrupted:
            continue
        except Exception:
            return


def _roman(number: int) -> str:
    written = ""
    for value, letters in ((100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x")):
        written += letters * (number // value)
        number %= value
    return written + ("", "i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix")[number]


def _printed(unit: ParsedUnit) -> str:
    return unit.printed if isinstance(unit, FormUnit) else unit.text


_ROMAN = {_roman(number): number for number in range(1, 200)}


def _page_number(line: str) -> int | None:
    found = _PAGE_NUMBER.fullmatch(line.casefold()) if len(line) <= LONGEST_REPEATED else None
    if found is None:
        return None
    return int(found[1]) if found[1].isdecimal() else _ROMAN.get(found[1])


def _is_scanner_name(line: str) -> bool:
    return len(line) <= LONGEST_REPEATED and _SCANNER_NAME.fullmatch(line) is not None


def _pages_with_only_printed_lines(
    filename: str, units: list[ParsedUnit]
) -> tuple[set[int], set[int]]:
    if is_slide_deck(filename):
        return set(), set()
    lines = {
        unit.page_or_slide: {" ".join(line.split()) for line in _printed(unit).splitlines()} - {""}
        for unit in units
    }
    enough = max(FEWEST_REPEATS, len(units) * NEARLY_EVERY_PAGE)
    shifts: Counter[int] = Counter()
    for page, each in lines.items():
        numbers = {_page_number(line) for line in each}
        shifts.update({number - page for number in numbers if number is not None})

    def number_on(page: int, line: str) -> int | None:
        number = _page_number(line)
        if number is None or (number != page and shifts[number - page] < enough):
            return None
        return number

    words: dict[int, set[str]] = {}
    like_years: set[int] = set()
    for page, each in lines.items():
        known = {line: number_on(page, line) for line in each}
        words[page] = {
            line for line, number in known.items() if number is None and not _is_scanner_name(line)
        }
        if any(number != page and number >= 1000 for number in known.values() if number):
            like_years.add(page)
    repeats = Counter(line for each in words.values() for line in each)
    stamped = {page for page, each in words.items() if not each} - like_years
    repeated = {
        page
        for page, each in words.items()
        if sum(len(line) for line in each) <= LONGEST_REPEATED
        and all(repeats[line] >= enough for line in each)
    }
    return stamped, repeated - stamped


def _unsearchable(
    snapshot: FileSnapshot,
    count: int,
    read: list[ParsedUnit],
    stop: Callable[[], None] | None,
) -> int:
    enough = count * UNSEARCHABLE_SHARE
    units = [unit for unit in read if not unit.unreadable]
    without_text = set(range(1, count + 1)) - {unit.page_or_slide for unit in read}
    stamped, repeated = _pages_with_only_printed_lines(snapshot.name, units)
    if len(without_text) + len(stamped) + len(repeated) < enough:
        return 0
    try:
        found = _reader.count_with_pictures(snapshot, without_text, stop) if without_text else 0
        scans, covered = (
            _reader.count_with_pictures(snapshot, pages, stop, covering=True) if pages else 0
            for pages in (stamped, repeated)
        )
    except Exception:
        return 0
    if scans == len(units):
        empty, kind = RefusalReason.EMPTY, _KINDS[Path(snapshot.name).suffix.lower()]
        raise _Refusal(empty, _parse_message(empty, snapshot.name, kind))
    found += scans + covered
    return found if found >= enough else 0


def _contents(path: Path) -> tuple[bytes, int]:
    if not stat.S_ISREG(path.stat().st_mode):
        raise OSError(f"{path.name} is not an ordinary file")
    with path.open("rb") as source:
        size = os.fstat(source.fileno()).st_size
        if size > MAX_FILE_BYTES:
            return b"", size
        original = source.read(MAX_FILE_BYTES + 1)
        return original, len(original)


def unless_stopped[Found](find: Callable[[], Found], stop: Callable[[], None] | None) -> Found:
    finding: Future[Found] = Future()

    def run() -> None:
        try:
            finding.set_result(find())
        except BaseException as exc:
            finding.set_exception(exc)

    threading.Thread(target=run, name="look at a chosen file", daemon=True).start()
    while not wait([finding], timeout=STOP_CHECK_SECONDS).done:
        if stop is not None:
            stop()
    return finding.result()


def _read(path: Path, stop: Callable[[], None] | None) -> bytes:
    name = path.name
    try:
        original, size = unless_stopped(lambda: _contents(path), stop)
    except FileNotFoundError as exc:
        raise _Refusal(
            RefusalReason.MISSING,
            f"{name} is not there any more. Check that it has not been moved, renamed or "
            "deleted, then try again.",
        ) from exc
    except OSError as exc:
        raise _Refusal(
            RefusalReason.UNREADABLE,
            f"{name} could not be opened. Check that it is downloaded to this Mac and that you "
            "have permission to open it, then try again.",
        ) from exc
    if size > MAX_FILE_BYTES:
        raise _Refusal(
            RefusalReason.TOO_BIG,
            f"{name} is {math.ceil(size / 1_000_000):,} MB, and Fathom takes files up to "
            f"{MAX_FILE_BYTES // 1_000_000:,} MB. Split it into smaller files, or save a copy "
            "with smaller pictures, and add those.",
        )
    return original


@contextmanager
def _working_copy(name: str) -> Iterator[None]:
    try:
        yield
    except OSError as exc:
        if exc.errno in _DISK_FULL:
            raise _Refusal(
                RefusalReason.DISK_FULL,
                f"There is not enough disk space to add {name}. "
                "Free some space on this Mac, then try again.",
            ) from exc
        raise _Refusal(
            RefusalReason.NO_WORKING_COPY,
            f"Fathom could not make a working copy of {name} on this Mac. "
            "Try again; if it keeps happening, restart the Mac.",
        ) from exc


@contextmanager
def _installed(name: str) -> Iterator[None]:
    incomplete = _Refusal(
        RefusalReason.INSTALL_INCOMPLETE,
        f"Fathom cannot open {name} because part of its own installation is missing; "
        "this is not a problem with the file. Put a fresh copy of "
        "Fathom on this Mac (from the code, run uv sync --inexact in its folder), then add the "
        "file again.",
    )
    try:
        from pypdf.errors import DependencyError
    except Exception as exc:
        raise incomplete from exc
    try:
        yield
    except DependencyError as exc:
        raise incomplete from exc


def _parse(
    snapshot: FileSnapshot, kind: _Kind, read: Read | None, stop: Callable[[], None] | None
) -> tuple[int, list[ParsedUnit]]:
    name = snapshot.name
    count = 0

    def read_within_limit(number: int, total: int) -> None:
        nonlocal count
        count = total
        if total > kind.max_units:
            raise _Refusal(
                RefusalReason.TOO_MANY_PAGES,
                f"{name} has {_units(total, kind.unit)}, and Fathom takes up to "
                f"{_units(kind.max_units, kind.unit)} per file. {kind.split}",
            )
        if read is not None:
            read(number, total)

    try:
        units = _reader.read(snapshot, read_within_limit, stop)
    except ParseError as exc:
        reason = RefusalReason(exc.reason)
        raise _Refusal(reason, _parse_message(reason, name, kind)) from exc
    except ReadingStoppedError as exc:
        raise _Refusal(
            RefusalReason.TOO_LONG,
            f"{name} took too much time or memory to read, so Fathom stopped. "
            f"{kind.split} Saving a fresh copy first may also help.",
        ) from exc
    except NotStartedError as exc:
        raise _Refusal(
            RefusalReason.NO_WORKING_COPY,
            f"Fathom could not start reading {name}. "
            "Try again; if it keeps happening, restart the Mac.",
        ) from exc
    count = min(max([count, *(unit.page_or_slide for unit in units)]), kind.max_units)
    return count, [unit for unit in units if unit.page_or_slide <= count]


def _parse_message(reason: RefusalReason, name: str, kind: _Kind) -> str:
    if reason is RefusalReason.PROTECTED:
        return (
            f"{name} is password-protected. Open it, save a copy without the password, "
            "and add that copy."
        )
    if reason is RefusalReason.EMPTY:
        return (
            f"{name} has no text Fathom can search; it is probably a scan or made only of "
            "pictures. Use a version with text you can select, or run text recognition (OCR) "
            "on it first."
        )
    if reason is RefusalReason.TOO_LONG:
        return kind.too_long.format(name=name)
    if reason is RefusalReason.TOO_MUCH_TEXT:
        return (
            f"{name} has more text than Fathom can add: the limits are "
            f"{MOST_TEXT_ON_A_PAGE // 1_000_000} million characters on any one {kind.unit} and "
            f"{MOST_TEXT // 1_000_000} million in all. Split off the {kind.unit}s you need and "
            "add those."
        )
    return (
        f"{name} could not be read. It may be damaged, only partly downloaded, or not really "
        f"a {kind.noun}. Download it again, or open it and save a fresh copy, then add that copy."
    )


def _not_a_pdf_or_pptx(name: str) -> str:
    return (
        f"{name} is not a PDF or PowerPoint (.pptx) file. "
        "Save or export it as a PDF, then add that copy."
    )


def _units(count: int, unit: str) -> str:
    return f"{count:,} {unit}{'' if count == 1 else 's'}"
