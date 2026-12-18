from __future__ import annotations

import tempfile
from pathlib import Path

from gct.ingest import pictures
from gct.ingest.pictures import PagePicture
from gct.library.store import Library

PAGES_PER_STEP = 12


def _draw(library: Library, document_id: str, filename: str, pages: list[int]) -> pictures.Drawn:
    original = library.original(document_id)
    wanted = library.passages_to_place(document_id, pages)
    with tempfile.TemporaryDirectory(prefix="gct-pictures-", ignore_cleanup_errors=True) as folder:
        copy = Path(folder) / f"document{Path(filename).suffix.lower()}"
        copy.write_bytes(original)
        return pictures.draw_pages(copy, pages, wanted)


def _step(library: Library, document_id: str, filename: str, pages: list[int]) -> None:
    try:
        drawn = _draw(library, document_id, filename, pages)
    except Exception:
        library.save_pictures(document_id, [], {}, state="unavailable")
        return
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


def draw_document(library: Library, document_id: str, filename: str) -> None:
    _step(library, document_id, filename, library.pages_without_pictures(document_id))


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
    _step(library, document_id, filename, [page])
    return library.page_picture(document_id, page)
