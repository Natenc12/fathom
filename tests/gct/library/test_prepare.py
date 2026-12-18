"""The demo app checks its library and search model before its window opens.

`python -m gct.library.prepare --library PATH` opens the library, making an empty one when none is
there, and embeds one question with the pinned search model. It prints one JSON line, so the
window can refuse to open with the tutor's own words when either is unusable.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from gct.library import Library
from gct.library.prepare import main


def _prepared(path: Path, capsys: pytest.CaptureFixture[str]) -> tuple[int, dict[str, object]]:
    status = main(["--library", str(path)])
    return status, json.loads(capsys.readouterr().out)


def test_a_missing_library_is_made_empty_and_the_model_answers_with_384_numbers(
    tmp_path, search_model, capsys
):
    path = tmp_path / "library.sqlite3"

    status, reply = _prepared(path, capsys)

    assert (status, reply) == (0, {"ok": True, "classes": 0, "dimensions": 384})
    assert path.is_file()
    with Library(path) as library:
        assert library.list_classes() == []


def test_a_library_with_classes_is_kept_as_it_was(tmp_path, search_model, capsys):
    path = tmp_path / "library.sqlite3"
    with Library(path) as library:
        library.create_class("Hydrology 101")

    status, reply = _prepared(path, capsys)

    assert (status, reply["classes"]) == (0, 1)
    with Library(path) as library:
        assert [found.name for found in library.list_classes()] == ["Hydrology 101"]


def test_a_file_that_is_not_a_library_is_refused_in_the_librarys_words(tmp_path, capsys):
    path = tmp_path / "library.sqlite3"
    path.write_bytes(b"%PDF-1.4 renamed course notes")

    status, reply = _prepared(path, capsys)

    assert status == 1
    assert reply["ok"] is False
    assert str(path) in str(reply["error"])
    assert path.read_bytes() == b"%PDF-1.4 renamed course notes"


def test_a_missing_search_model_is_refused_in_the_models_words(tmp_path, no_search_model, capsys):
    status, reply = _prepared(tmp_path / "library.sqlite3", capsys)

    assert status == 1
    assert reply["ok"] is False
    assert "The search model is not at" in str(reply["error"])
