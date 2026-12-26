from __future__ import annotations

import errno
import hashlib
import math
import os
import stat
import threading
from collections.abc import Callable, Iterator
from concurrent.futures import Future, wait
from contextlib import contextmanager
from dataclasses import dataclass, replace
from enum import Enum
from pathlib import Path
from typing import TYPE_CHECKING

from gct.ingest.apart import Interrupted, NotStartedError, Reader, ReadingStoppedError
from gct.ingest.parse import FileSnapshot, ParsedUnit, ParseError, Read
from gct.library import adding, pictures
from gct.library.store import (
    Document,
    DocumentContentError,
    Library,
    LibraryError,
    UnknownClassError,
)

if TYPE_CHECKING:
    from gct.search.meaning import ModelLoader

MAX_FILE_BYTES = 250_000_000
MAX_PDF_PAGES = 2_000
MAX_SLIDES = 500
DRAWING_SHARE = 0.5
UNSEARCHABLE_SHARE = 1 / 4
STOP_CHECK_SECONDS = 0.05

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
    DISK_FULL = "disk_full"
    NO_WORKING_COPY = "no_working_copy"
    CLASS_MISSING = "class_missing"
    NOT_SAVED = "not_saved"
    INSTALL_INCOMPLETE = "install_incomplete"


@dataclass(frozen=True)
class Imported:
    document: Document
    already_in_class: bool
    unsearchable: int = 0

    @property
    def message(self) -> str:
        name = self.document.filename
        if self.already_in_class:
            return f"{name} is already in this class, so nothing was added."
        kind = _KINDS[Path(name).suffix.lower()]
        added = f"Added {name} ({_units(self.document.page_count, kind.unit)})."
        if not self.unsearchable:
            return added
        return (
            f"{added} Answers cannot use {self.unsearchable:,} of its {kind.unit}s: scans and "
            f"pictures have no text Fathom can search. To use every {kind.unit}, run text "
            "recognition (OCR) on the file, or find a version with text you can select, and "
            "add that one."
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

    def check() -> None:
        if stop is not None:
            try:
                stop()
            except BaseException:
                _drop(library, class_id, imported)
                raise

    check()
    _prepare_for_search_by_meaning(library, class_id, load_model, check, ready)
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
        return Imported(already, already_in_class=True)
    with _working_copy(name), _installed(name):
        snapshot = FileSnapshot(name, original)
        count, units = _parse(snapshot, kind, read, stop)
    try:
        saved = library.save_document(
            class_id,
            name,
            original,
            count,
            units,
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
    imported = Imported(saved.document, saved.already_in_class)
    if not saved.already_in_class:
        try:
            imported = replace(imported, unsearchable=_unsearchable(snapshot, count, units, stop))
            _draw_pictures(library, saved.document, stop, ready)
        except BaseException:
            _drop(library, class_id, imported)
            raise
    return imported


def _drop(library: Library, class_id: str, imported: Imported) -> None:
    if not imported.already_in_class:
        try:
            library.delete_document(class_id, imported.document.id)
        except LibraryError:
            pass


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


def _unsearchable(
    snapshot: FileSnapshot,
    count: int,
    units: list[ParsedUnit],
    stop: Callable[[], None] | None,
) -> int:
    enough = count * UNSEARCHABLE_SHARE
    without_text = set(range(1, count + 1)) - {unit.page_or_slide for unit in units}
    if len(without_text) < enough:
        return 0
    try:
        found = _reader.count_with_pictures(snapshot, without_text, stop)
    except Exception:
        return 0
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
        "Fathom on this Mac (from the code, run uv sync in its folder), then add the file "
        "again.",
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
    return count, units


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
