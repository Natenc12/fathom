from __future__ import annotations

import time
from collections import Counter
from collections.abc import Callable, Iterator
from contextlib import contextmanager, suppress
from contextvars import ContextVar
from pathlib import Path

from gct.ingest.apart import Attempt, Drawer, Interrupted, NotStartedError
from gct.ingest.drawn import PagePicture
from gct.library.store import (
    Library,
    LibraryError,
    LibraryUnavailableError,
    UnknownDocumentError,
)

PAGES_PER_STEP = 12
MOST_STOPS = 3
_drawer = Drawer()
_stops: Counter[str] = Counter()
_may_draw = ContextVar("may_draw", default=True)
_stop: ContextVar[Callable[[], None] | None] = ContextVar("stop", default=None)


class NotDrawnYet(BaseException):
    pass


class _OutOfTime(Exception):
    pass


def never_draw_here() -> None:
    _may_draw.set(False)


@contextmanager
def no_drawing() -> Iterator[None]:
    before = _may_draw.set(False)
    try:
        yield
    finally:
        _may_draw.reset(before)


@contextmanager
def stopped_by(stop: Callable[[], None] | None) -> Iterator[None]:
    before = _stop.set(stop)
    try:
        yield
    finally:
        _stop.reset(before)


def _draw(library: Library, document_id: str, filename: str, pages: list[int]) -> Attempt:
    wanted = library.passages_to_place(document_id, pages)
    return _drawer.draw(
        document_id,
        lambda: library.original(document_id),
        Path(filename).suffix,
        pages,
        wanted,
        _stop.get(),
        lambda: library.words_of_pages(document_id),
    )


def _step(
    library: Library,
    document_id: str,
    filename: str,
    pages: list[int],
    left: list[int] | None = None,
) -> bool:
    try:
        try:
            attempt = _draw(library, document_id, filename, pages)
        except LibraryError:
            raise
        except NotStartedError as exc:
            raise LibraryUnavailableError(str(exc)) from exc
        except Exception:
            library.save_pictures(document_id, [], {}, state="unavailable")
            return False
        got = {each.page_or_slide for each in attempt.drawn.pictures}
        library.save_pictures(
            document_id,
            attempt.drawn.pictures,
            attempt.drawn.marks,
            state="drawing",
            skipped=[page for page in attempt.tried if page not in got],
        )
        if attempt.stopped_at is not None:
            _stops[document_id] += 1
            if _stops[document_id] >= MOST_STOPS:
                library.save_pictures(document_id, [], {}, state="unavailable")
                return False
        if left is None:
            left = library.pages_without_pictures(document_id)
        if set(left) <= {*got, *attempt.tried}:
            library.save_pictures(document_id, [], {}, state="drawn")
        return True
    except LibraryUnavailableError:
        raise
    except LibraryError:
        library.save_pictures(document_id, [], {}, state="drawing", skipped=pages)
        return False


def draw_step(library: Library, document_id: str, filename: str) -> bool:
    left = library.pages_without_pictures(document_id)
    return bool(left) and _step(library, document_id, filename, left[:PAGES_PER_STEP], left)


def fill_some(library: Library) -> int:
    first = library.document_to_draw()
    if first is not None:
        document_id, filename, _ = first
        left = library.pages_without_pictures(document_id)
        with suppress(UnknownDocumentError):
            if left:
                _step(library, document_id, filename, left[:PAGES_PER_STEP], left)
            else:
                library.save_pictures(document_id, [], {}, state="drawn")
    return library.documents_to_draw()


def ensure_page(library: Library, document_id: str, filename: str, page: int) -> PagePicture | None:
    found = library.page_picture(document_id, page)
    if found is not None or library.picture_state(document_id) in ("drawn", "unavailable"):
        return found
    if not _may_draw.get():
        raise NotDrawnYet
    _step(library, document_id, filename, [page])
    return library.page_picture(document_id, page)


def drawn_by(
    ends_at: float,
    library: Library,
    document_id: str,
    filename: str,
    page: int,
    stop: Callable[[], None] | None = None,
) -> PagePicture | None:
    def look() -> None:
        if stop is not None:
            stop()
        if time.monotonic() > ends_at:
            raise _OutOfTime

    before = _may_draw.set(True)
    try:
        with stopped_by(look):
            return ensure_page(library, document_id, filename, page)
    except Interrupted as interrupted:
        why = interrupted.__cause__
        if why is None or isinstance(why, _OutOfTime):
            return None
        raise why from None
    except Exception:
        return None
    finally:
        _may_draw.reset(before)
