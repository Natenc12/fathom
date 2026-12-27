from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Box:
    x0: float
    y0: float
    x1: float
    y1: float


@dataclass(frozen=True)
class PagePicture:
    page_or_slide: int
    width: int
    height: int
    image: bytes


@dataclass(frozen=True)
class WantedPassage:
    id: int
    page_or_slide: int
    ordinal: int
    text: str


@dataclass(frozen=True)
class Drawn:
    pictures: list[PagePicture]
    marks: dict[int, list[Box]]
