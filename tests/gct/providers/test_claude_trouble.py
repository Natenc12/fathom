"""What a student is told when Claude cannot be reached or the login has ended, and which Claude
program is used. Every reply is made up here: nothing starts the program."""

from __future__ import annotations

import shutil
from collections.abc import AsyncIterator
from pathlib import Path

import claude_agent_sdk as sdk
import pytest

from gct.providers.base import Message
from gct.providers.claude import ClaudeGeneration, ClaudeNotSignedInError, claude_program

ASKED: list[Message] = [{"role": "user", "content": "What is base flow?"}]


def replies(monkeypatch: pytest.MonkeyPatch, *items: object) -> None:
    async def stream(**_: object) -> AsyncIterator[object]:
        for item in items:
            if isinstance(item, Exception):
                raise item
            yield item

    monkeypatch.setattr(sdk, "query", stream)


def test_a_login_refused_by_its_status_alone_says_how_to_sign_in(monkeypatch: pytest.MonkeyPatch):
    refused = sdk.ResultError(
        "error", data={"subtype": "success", "result": "x", "api_error_status": 401}, exit_code=1
    )
    replies(monkeypatch, refused)

    with pytest.raises(ClaudeNotSignedInError):
        ClaudeGeneration().generate(ASKED)


def test_tries_that_failed_before_claude_was_reached_do_not_count_afterwards(
    monkeypatch: pytest.MonkeyPatch,
):
    statuses = [None, None, None, 529, None, None, None]
    answered = sdk.ResultMessage(
        subtype="success",
        duration_ms=1,
        duration_api_ms=1,
        is_error=False,
        num_turns=1,
        session_id="s",
        result="Fed by groundwater [S1].",
    )
    tries = [sdk.SystemMessage(subtype="api_retry", data={"error_status": s}) for s in statuses]
    replies(monkeypatch, *tries, answered)

    assert ClaudeGeneration().generate(ASKED) == "Fed by groundwater [S1]."


def test_the_installed_claude_is_used_when_the_app_carries_none(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    monkeypatch.setattr(sdk, "__file__", str(tmp_path / "__init__.py"))
    monkeypatch.setattr(shutil, "which", lambda name: f"/somewhere/{name}")

    assert claude_program() == "/somewhere/claude"
