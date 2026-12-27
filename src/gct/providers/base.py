from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Literal, Protocol, runtime_checkable

Message = dict[str, str]
Sign = Literal["thinking", "writing", "busy", "unreached", "retrying"]
TellSign = Callable[[Sign], None]

EXAMPLE_MODE = "WORKED EXAMPLE MODE"
PRACTICE_MODE = "PRACTICE PROBLEM MODE"
JUDGE_MODE = "ANSWER CHECK MODE"
GUIDE_PROMPT_START = "You are a study guide."


class TransientGenerationError(Exception):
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
