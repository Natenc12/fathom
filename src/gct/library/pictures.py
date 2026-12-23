from __future__ import annotations

from contextvars import ContextVar
from pathlib import Path

from gct.ingest import pictures
from gct.ingest.pictures import PagePicture
from gct.library.store import Library, LibraryError, LibraryUnavailableError

PAGES_PER_STEP = 12
_may_draw = ContextVar("may_draw", default=True)


class NotDrawnYet(BaseException):
    pass


def never_draw_here() -> None:
    _may_draw.set(False)


def _draw(library: Library, document_id: str, filename: str, pages: list[int]) -> pictures.Drawn:
    original = library.original(document_id)
    wanted = library.passages_to_place(document_id, pages)
    return pictures.draw_pages(original, Path(filename).suffix, pages, wanted)


def _step(library: Library, document_id: str, filename: str, pages: list[int]) -> bool:
    try:
        try:
            drawn = _draw(library, document_id, filename, pages)
        except LibraryError:
            raise
        except Exception:
            library.save_pictures(document_id, [], {}, state="unavailable")
            return False
        got = {each.page_or_slide for each in drawn.pictures}
        library.save_pictures(
            document_id,
            drawn.pictures,
            drawn.marks,
            state="drawing",
            skipped=[page for page in pages if page not in got],
        )
        if not library.pages_without_pictures(document_id):
            library.save_pictures(document_id, [], {}, state="drawn")
        return True
    except LibraryUnavailableError:
        raise
    except LibraryError:
        library.save_pictures(document_id, [], {}, state="drawing", skipped=pages)
        return False


def draw_step(library: Library, document_id: str, filename: str) -> bool:
    pages = library.pages_without_pictures(document_id)[:PAGES_PER_STEP]
    return bool(pages) and _step(library, document_id, filename, pages)


def fill_some(library: Library) -> int:
    first = library.document_to_draw()
    if first is not None:
        document_id, filename, _ = first
        pages = library.pages_without_pictures(document_id)[:PAGES_PER_STEP]
        if pages:
            _step(library, document_id, filename, pages)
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
