from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol, runtime_checkable

Message = dict[str, str]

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
