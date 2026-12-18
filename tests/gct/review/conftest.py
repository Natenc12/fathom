from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest

from gct.eval.runner import load_course
from gct.library import Library

COURSE = Path(__file__).resolve().parents[3] / "eval" / "synthetic" / "course"


@pytest.fixture
def hydrology_path(tmp_path: Path) -> Path:
    path = tmp_path / "tutor.sqlite3"
    with Library(path) as library:
        made = library.create_class("Hydrology")
        for each in load_course(COURSE):
            if each.file in ("Lecture 07 Groundwater.pdf", "HYD210 Syllabus.pdf"):
                library.save_document(
                    made.id, each.file, each.original(), len(each.pages), each.units()
                )
        library.create_class("Geology")
    return path


@pytest.fixture
def hydrology(hydrology_path: Path) -> Iterator[tuple[Library, str]]:
    with Library(hydrology_path) as library:
        [found] = [each for each in library.list_classes() if each.name == "Hydrology"]
        yield library, found.id
