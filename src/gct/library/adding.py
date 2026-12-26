from __future__ import annotations

import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager

_changing = threading.Lock()
_unfinished: set[str] = set()


@contextmanager
def new_document() -> Iterator[str]:
    document_id = str(uuid.uuid4())
    with _changing:
        _unfinished.add(document_id)
    try:
        yield document_id
    finally:
        with _changing:
            _unfinished.discard(document_id)


def unfinished() -> frozenset[str]:
    with _changing:
        return frozenset(_unfinished)
