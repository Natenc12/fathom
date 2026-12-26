"""Search when something is odd or goes wrong: a word typed twice, a search that fails, and a
download of the search model that is cut off."""

from __future__ import annotations

import hashlib
import io
import os
import sqlite3
from collections.abc import Iterator
from pathlib import Path

import pytest

from gct.ingest.parse import ParsedUnit
from gct.library import Library, LibraryError
from gct.search import keyword, model


@pytest.fixture
def library(tmp_path: Path) -> Iterator[Library]:
    with Library(tmp_path / "course.sqlite3") as opened:
        yield opened


@pytest.fixture
def class_id(library: Library) -> str:
    made = library.create_class("Hydrology").id
    pages = ["An aquifer stores water.", "Recharge refills it slowly.", "Rain falls on rock."]
    units = [ParsedUnit(text, "lecture.pdf", number) for number, text in enumerate(pages, start=1)]
    library.save_document(made, "lecture.pdf", b"%PDF lecture", len(pages), units)
    return made


def test_a_word_typed_twice_with_other_capitals_counts_once(library: Library, class_id: str):
    once = keyword.search(library, class_id, "aquifer recharge")

    assert once
    assert keyword.search(library, class_id, "Aquifer recharge AQUIFER") == once


def test_a_search_that_fails_says_what_to_do_next(
    library: Library, class_id: str, monkeypatch: pytest.MonkeyPatch
):
    class Broken(sqlite3.Connection):
        def execute(self, *_: object) -> sqlite3.Cursor:
            raise sqlite3.OperationalError("no such module: fts5")

    connect = sqlite3.connect

    def broken_in_memory(place: str, *args: object, **kwargs: object) -> sqlite3.Connection:
        if place == ":memory:":
            return connect(place, factory=Broken)
        return connect(place, *args, **kwargs)

    monkeypatch.setattr(keyword.sqlite3, "connect", broken_in_memory)

    with pytest.raises(LibraryError) as told:
        keyword.search(library, class_id, "aquifer")

    assert str(told.value) == (
        "The class could not be searched; try again, and if it keeps happening, quit "
        "Fathom and open it again."
    )


def test_a_model_download_that_cannot_be_put_in_place_leaves_no_part_of_it_behind(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    data = b"the whole model"
    pinned = model.PinnedFile(
        "model.onnx", "model.onnx", len(data), hashlib.sha256(data).hexdigest()
    )
    monkeypatch.setattr(model, "PINNED", (pinned,))

    def refused(*_: object) -> None:
        raise PermissionError("not allowed")

    with monkeypatch.context() as full_disk:
        full_disk.setattr(os, "replace", refused)
        with pytest.raises(PermissionError):
            model.fetch(tmp_path, opener=lambda _: io.BytesIO(data))

    assert list(model.model_dir(tmp_path).iterdir()) == []
    assert model.fetch(tmp_path, opener=lambda _: io.BytesIO(data)) == ["model.onnx"]
