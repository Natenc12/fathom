from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from gct.grounder.answer import GrounderResult
    from gct.grounder.example import ExampleResult


Part = Literal["slide", "notes"]
SLIDE_TEXT: Part = "slide"
SPEAKER_NOTES: Part = "notes"


@dataclass(frozen=True)
class RetrievedChunk:
    chunk_id: str
    text: str
    file: str
    page_or_slide: int
    score: float
    part: Part | None = None
    picture: bytes | None = field(default=None, repr=False)
    only_a_picture: bool = False


@dataclass(frozen=True)
class AskResult:
    result: GrounderResult
    retrieved: list[RetrievedChunk]
    retrieval_ran: bool = True
    notice: str | None = None
    understood_as: str | None = None


@dataclass(frozen=True)
class ExampleAsked:
    result: ExampleResult
    retrieved: list[RetrievedChunk]
    notice: str | None = None
    understood_as: str | None = None
