from __future__ import annotations

import threading
from collections.abc import Callable, Collection, Sequence
from functools import cache
from pathlib import Path
from typing import TYPE_CHECKING, Protocol

from gct.library.store import Library
from gct.search import model
from gct.search.passages import ClassPassage

if TYPE_CHECKING:
    import numpy as np
    import numpy.typing as npt


class Embeds(Protocol):
    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]: ...


class ReadsFurther(Embeds, Protocol):
    def was_cut_short(self, text: str) -> bool: ...


ModelLoader = Callable[[], Embeds]
PASSAGES_PER_STEP = 8
PASSAGES_PER_LOOK = 200
PASSAGES_BETWEEN_LOOKS_UP = 2
_loading = threading.Lock()


@cache
def _load(folder: Path) -> model.Embedder:
    return model.load(folder.parent)


def load_model() -> model.Embedder:
    with _loading:
        return _load(model.model_dir())


def prepare(
    library: Library,
    class_id: str,
    embedder: Embeds,
    stop: Callable[[], None] | None = None,
    done: Callable[[int, int], None] | None = None,
    leaving_out: Collection[str] = (),
) -> int:
    missing = library.unprepared_passages(class_id, model.NAME, model.DIMENSIONS, leaving_out)
    for at in range(0, len(missing), PASSAGES_PER_STEP):
        step = missing[at : at + PASSAGES_PER_STEP]
        _save(library, step, embedder)
        if done is not None:
            done(at + len(step), len(missing))
        if stop is not None:
            stop()
    return len(missing)


def _save(library: Library, step: Sequence[tuple[int, str]], embedder: Embeds) -> None:
    import numpy as np

    vectors = embedder.embed([text for _, text in step])
    library.save_vectors(
        model.NAME,
        [
            (passage_id, text, np.asarray(vector, dtype="<f4").tobytes())
            for (passage_id, text), vector in zip(step, vectors, strict=True)
        ],
    )


def prepare_some(
    library: Library, give_way: Callable[[], bool], load_model: ModelLoader = load_model
) -> int:
    if give_way():
        return 1
    missing = library.some_unprepared_passages(model.NAME, model.DIMENSIONS, PASSAGES_PER_STEP + 1)
    if not missing:
        return 0
    embedder = load_model()
    now = missing[:PASSAGES_PER_STEP]
    for at in range(0, len(now), PASSAGES_BETWEEN_LOOKS_UP):
        if give_way():
            return 1
        _save(library, now[at : at + PASSAGES_BETWEEN_LOOKS_UP], embedder)
    return int(len(missing) > PASSAGES_PER_STEP)


def read_some_further(library: Library, load_model: Callable[[], ReadsFurther] = load_model) -> int:
    waiting = library.passages_to_read(PASSAGES_PER_LOOK)
    if not waiting:
        return 0
    embedder = load_model()
    whole: list[int] = []
    unread: list[tuple[int, str]] = []
    for passage_id, text, made in waiting:
        if made and not embedder.was_cut_short(text):
            whole.append(passage_id)
        else:
            unread.append((passage_id, text))
        if len(unread) == PASSAGES_PER_STEP:
            break
    library.keep_vectors(whole)
    _save(library, unread, embedder)
    return library.passages_left_to_read()


def rank(
    passages: Sequence[ClassPassage], question: str, embedder: Embeds
) -> list[tuple[int, float]]:
    import numpy as np

    numbered = [
        (number, passage.vector)
        for number, passage in enumerate(passages)
        if passage.vector is not None
    ]
    if not numbered:
        return []
    (asked,) = embedder.embed([question])
    matrix = np.vstack([np.frombuffer(vector, dtype="<f4") for _, vector in numbered])
    similarity = matrix @ np.asarray(asked, dtype=np.float32)
    order = sorted(range(len(numbered)), key=lambda row: (-float(similarity[row]), row))
    return [(numbered[row][0], float(similarity[row])) for row in order]
