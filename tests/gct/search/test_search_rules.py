"""Search results a student would notice: the page that fits best first, short subject words in
capitals, and picking every file of a class."""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from pathlib import Path

import numpy as np
import numpy.typing as npt
import pytest

from gct.ingest.parse import ParsedUnit
from gct.library import Library
from gct.search import model
from gct.search.combined import find
from gct.search.keyword import search


@pytest.fixture
def library(tmp_path: Path) -> Iterator[Library]:
    with Library(tmp_path / "course.sqlite3") as opened:
        yield opened


def save(library: Library, class_id: str, filename: str, pages: list[str]) -> str:
    units = [ParsedUnit(text, filename, number) for number, text in enumerate(pages, start=1)]
    original = f"%PDF {filename} {pages!r}".encode()
    return library.save_document(class_id, filename, original, len(pages), units).document.id


WORDS_ONLY = "Recharge, recharge: aquifer recharge."
BOTH = "The aquifer gains water in spring, and this recharge depends on rain and on the soil."
MEANING_ONLY = "Rain sinks through the ground and refills the store below."


class ByCloseness:
    """A stand-in model that places each text at a chosen closeness to the question."""

    closeness = {BOTH: 0.9, MEANING_ONLY: 0.8, WORDS_ONLY: 0.1}

    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
        result = np.zeros((len(texts), model.DIMENSIONS), dtype=np.float32)
        for row, text in enumerate(texts):
            near = self.closeness.get(text, 1.0)
            result[row, :2] = near, (1 - near**2) ** 0.5
        return result


def test_a_page_that_fits_in_both_words_and_meaning_comes_before_one_that_only_repeats_the_words(
    library: Library,
):
    class_id = library.create_class("Hydrology").id
    save(library, class_id, "lecture-03.pdf", [WORDS_ONLY, BOTH, MEANING_ONLY])
    question = "aquifer recharge"

    by_words = [chunk.text for chunk in search(library, class_id, question)]
    found = find(library, class_id, question, load_model=ByCloseness)

    assert by_words == [WORDS_ONLY, BOTH]
    assert found.notice is None
    assert found.passages[0].text == BOTH


def test_a_two_letter_subject_word_in_capitals_is_searched_though_it_spells_a_small_word(
    library: Library,
):
    class_id = library.create_class("Water quality").id
    save(library, class_id, "lecture-05.pdf", ["DO falls at night.", "Nitrate washes off fields."])

    assert [chunk.page_or_slide for chunk in search(library, class_id, "What is DO?")] == [1]
    assert search(library, class_id, "What do I do?") == []


def test_picking_every_file_of_a_class_searches_them_all(library: Library):
    class_id = library.create_class("Hydrology").id
    picked = [
        save(library, class_id, "lecture-03.pdf", ["An aquifer stores water."]),
        save(library, class_id, "lecture-04.pdf", ["An aquifer is recharged by rain."]),
    ]

    found = search(library, class_id, "aquifer", document_ids=picked)

    assert {chunk.file for chunk in found} == {"lecture-03.pdf", "lecture-04.pdf"}
