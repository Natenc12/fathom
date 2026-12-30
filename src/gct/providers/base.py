from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Literal, NotRequired, Protocol, TypedDict, runtime_checkable

Sign = Literal["thinking", "writing", "busy", "unreached", "retrying"]
TellSign = Callable[[Sign], None]

EXAMPLE_MODE = "WORKED EXAMPLE MODE"
PRACTICE_MODE = "PRACTICE PROBLEM MODE"
JUDGE_MODE = "ANSWER CHECK MODE"
GUIDE_PROMPT_START = "You are a study guide."


@dataclass(frozen=True)
class Picture:
    words: str
    webp: bytes = field(repr=False)


class Message(TypedDict):
    role: str
    content: str
    pictures: NotRequired[tuple[Picture, ...]]


class TransientGenerationError(Exception):
    pass


class PicturesRefusedError(Exception):
    pass


class Generation(Protocol):
    @property
    def model_id(self) -> str: ...

    def generate(self, messages: Sequence[Message]) -> str: ...


@runtime_checkable
class Stoppable(Protocol):
    def stop(self) -> None: ...


@runtime_checkable
class Telling(Protocol):
    def tell(self, tell_sign: TellSign) -> None: ...
