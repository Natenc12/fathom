"""The page that fits a question best by meaning is always one of the places handed over.

Combined search adds the two rankings together, so a page that only search by meaning finds can
lose its place to pages that hold the question's words. That page now takes the last place then,
and nothing else about the ranking changes.
"""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pytest

from gct.contracts import RetrievedChunk
from gct.ingest.parse import NOTES_HEADING, ParsedUnit
from gct.library import Library
from gct.search import model
from gct.search.combined import find

QUESTION = "What is an aquifer?"
NEARLY = [f"Aquifer number {n}." for n in range(1, 7)]
CLOSEST = "Water is held in rock under the ground."


class Ranked:
    """A stand-in model that finds the given texts closest to the question, first one first."""

    def __init__(self, *closest_first: str) -> None:
        self.order = closest_first

    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
        result = np.zeros((len(texts), model.DIMENSIONS), dtype=np.float32)
        for row, text in enumerate(texts):
            place = self.order.index(text) if text in self.order else len(self.order)
            angle = 0.0 if text == QUESTION else (place + 1) * 0.1
            result[row, :2] = (np.cos(angle), np.sin(angle))
        return result


def missing() -> Ranked:
    raise model.ModelMissingError("The search model is not at /nowhere.")


@pytest.fixture
def library(tmp_path: Path) -> Iterator[Library]:
    with Library(tmp_path / "course.sqlite3") as opened:
        yield opened


def class_with(library: Library, filename: str, pages: list[str]) -> str:
    class_id = library.create_class("Hydrology").id
    units = [ParsedUnit(text, filename, number) for number, text in enumerate(pages, start=1)]
    library.save_document(class_id, filename, b"%PDF hydrology", len(pages), units)
    return class_id


def pages(chunks: list[RetrievedChunk]) -> list[int]:
    return [chunk.page_or_slide for chunk in chunks]


def test_the_closest_page_takes_the_last_place_when_the_ranking_leaves_it_out(library):
    class_id = class_with(library, "notes.pdf", [*NEARLY, CLOSEST])
    ranked = Ranked(CLOSEST, *NEARLY)

    found = find(library, class_id, QUESTION, load_model=lambda: ranked).passages
    wider = find(library, class_id, QUESTION, k=7, load_model=lambda: ranked).passages

    assert pages(wider) == [1, 2, 3, 4, 5, 6, 7]
    assert pages(found) == [1, 2, 3, 4, 7]
    assert found[-1] == wider[-1], "it keeps the score the ranking gave it"


def test_nothing_moves_when_the_ranking_already_holds_the_closest_page(library):
    class_id = class_with(library, "notes.pdf", [*NEARLY, CLOSEST])
    ranked = Ranked(NEARLY[3], CLOSEST, *NEARLY[:3], *NEARLY[4:])

    found = find(library, class_id, QUESTION, load_model=lambda: ranked).passages
    wider = find(library, class_id, QUESTION, k=7, load_model=lambda: ranked).passages

    assert found == wider[:5]
    assert 4 in pages(found)
    assert 7 not in pages(found)


def test_it_takes_none_of_the_best_three_places_beside_a_slide_named_by_its_number_alone(library):
    said = f"{NOTES_HEADING}\nBanks."
    class_id = class_with(library, "week1.pptx", [*NEARLY, CLOSEST, f"Loans.\n\n{said}"])
    ranked = Ranked("Loans.", said, *reversed(NEARLY), CLOSEST)

    def search(k):
        question = "What is an aquifer on slide 8?"
        return pages(find(library, class_id, question, k=k, load_model=lambda: ranked).passages)

    assert search(5) == [8, 8, 1, 2, 3]
    assert search(6) == [8, 8, 1, 2, 3, 7]


def test_a_page_whose_other_passage_has_a_place_does_not_get_a_second_one(library):
    shared = " ".join(["rock"] * 40)
    by_its_words = f"{' '.join(['aquifer'] * 210)} {shared}"
    by_its_meaning = f"{shared} {' '.join(['groundwater'] * 100)}"
    long_page = f"{by_its_words} {' '.join(['groundwater'] * 100)}"
    class_id = class_with(library, "notes.pdf", [long_page, *NEARLY])
    ranked = Ranked(by_its_meaning, by_its_words, *NEARLY)

    found = find(library, class_id, QUESTION, load_model=lambda: ranked).passages

    assert pages(found) == [1, 2, 3, 4, 5]
    assert found[0].text == by_its_words


def test_a_slides_notes_are_a_place_of_their_own(library):
    said = f"{NOTES_HEADING}\n{CLOSEST}"
    class_id = class_with(library, "week1.pptx", [f"{NEARLY[0]}\n\n{said}", *NEARLY[1:]])
    ranked = Ranked(said, *NEARLY)

    found = find(library, class_id, QUESTION, load_model=lambda: ranked).passages

    assert [(each.page_or_slide, each.text) for each in found] == [
        *enumerate(NEARLY[:4], start=1),
        (1, said),
    ]


def test_without_the_model_the_words_alone_decide(library):
    class_id = class_with(library, "notes.pdf", [*NEARLY, CLOSEST])

    found = find(library, class_id, QUESTION, load_model=missing)

    assert pages(found.passages) == [1, 2, 3, 4, 5]
    assert found.notice is not None
