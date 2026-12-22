from __future__ import annotations

from collections.abc import Callable, Sequence
from functools import cache
from itertools import batched
from pathlib import Path
from typing import Protocol

import numpy as np
import numpy.typing as npt

from gct.library.store import Library
from gct.search import model
from gct.search.passages import ClassPassage


class Embeds(Protocol):
    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]: ...


ModelLoader = Callable[[], Embeds]
PASSAGES_PER_STEP = 8


@cache
def _load(folder: Path) -> model.Embedder:
    return model.load(folder.parent)


def load_model() -> Embeds:
    return _load(model.model_dir())


def prepare(
    library: Library,
    class_id: str,
    embedder: Embeds,
    stop: Callable[[], None] | None = None,
) -> int:
    missing = library.unprepared_passages(class_id, model.NAME, model.DIMENSIONS)
    for step in batched(missing, PASSAGES_PER_STEP, strict=False):
        vectors = embedder.embed([text for _, text in step])
        library.save_vectors(
            model.NAME,
            [
                (passage_id, text, np.asarray(vector, dtype="<f4").tobytes())
                for (passage_id, text), vector in zip(step, vectors, strict=True)
            ],
        )
        if stop is not None:
            stop()
    return len(missing)


def rank(
    passages: Sequence[ClassPassage],
    question: str,
    embedder: Embeds,
    *,
    document_id: str | None = None,
) -> list[tuple[int, float]]:
    numbered = [
        (number, passage.vector)
        for number, passage in enumerate(passages)
        if passage.vector is not None
        and (document_id is None or passage.document_id == document_id)
    ]
    if not numbered:
        return []
    (asked,) = embedder.embed([question])
    matrix = np.vstack([np.frombuffer(vector, dtype="<f4") for _, vector in numbered])
    similarity = matrix @ np.asarray(asked, dtype=np.float32)
    order = sorted(range(len(numbered)), key=lambda row: (-float(similarity[row]), row))
    return [(numbered[row][0], float(similarity[row])) for row in order]
