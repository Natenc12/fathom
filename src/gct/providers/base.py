from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

Message = dict[str, str]


class TransientGenerationError(Exception):
    pass


class Generation(Protocol):
    @property
    def model_id(self) -> str: ...

    def generate(self, messages: Sequence[Message]) -> str: ...
