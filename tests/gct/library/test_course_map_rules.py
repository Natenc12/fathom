"""Rules of the course map that decide which topics a student sees and which of them are linked."""

from __future__ import annotations

import pytest

from gct.library import course_map
from gct.library.course_map import MapFile, MapPage


def one_page(filename: str, text: str) -> MapFile:
    return MapFile(filename, [MapPage(1, text, None)])


@pytest.mark.parametrize("title", ["DNA", "x" * 70])
def test_the_shortest_and_longest_titles_still_name_a_topic(title: str):
    assert course_map.heading(f"{title}\nBody text follows here.") == title


@pytest.mark.parametrize(
    ("title", "linked"),
    [
        pytest.param("Runoff", False, id="one ordinary word"),
        pytest.param("Recharge", True, id="one long word"),
        pytest.param("Soil pH", True, id="two short words"),
        pytest.param("Lab 2", False, id="a phrase too short to mean one topic"),
    ],
)
def test_a_short_title_is_linked_only_when_it_is_distinctive(title: str, linked: bool):
    files = [
        one_page("1.pdf", f"{title}\nWhat this lecture is about."),
        one_page("2.pdf", f"Channel routing\nCompare this with {title} from last week."),
    ]

    links = course_map.build(files, set()).links

    assert [(link.source, link.target) for link in links] == (
        [("2.pdf#1", "1.pdf#1")] if linked else []
    )


def test_a_capital_letter_in_a_file_name_does_not_change_the_order_of_the_lectures():
    names = ["Lecture 10.pdf", "lecture 2.pdf", "LECTURE 1.pdf", "lecture 11.pdf"]
    assert sorted(names, key=course_map.natural_key) == [
        "LECTURE 1.pdf",
        "lecture 2.pdf",
        "Lecture 10.pdf",
        "lecture 11.pdf",
    ]
