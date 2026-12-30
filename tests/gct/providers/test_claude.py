from __future__ import annotations

import asyncio
import base64
import dataclasses
import io
import json
import logging
import os
import subprocess
import sys
import threading
import time
import uuid
from concurrent.futures import Future
from contextlib import suppress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import ClassVar

import claude_agent_sdk as sdk
import pytest
from claude_agent_sdk._internal.transport.subprocess_cli import SubprocessCLITransport
from PIL import Image

import gct.library.cli as cli
from gct.contracts import RetrievedChunk
from gct.grounder.answer import ERROR_KIND_PROVIDER_TERMINAL, Failed, GrounderState, answer
from gct.library.shown import Shown
from gct.providers import active, claude
from gct.providers.base import Picture, PicturesRefusedError, TransientGenerationError
from gct.providers.claude import (
    BUSY,
    INSTALL_HINT,
    MISSING_PROGRAM,
    NO_REASON,
    NOT_SIGNED_IN,
    SLOW_START,
    UNREACHABLE,
    ClaudeError,
    ClaudeGeneration,
    ClaudeNotInstalledError,
    ClaudeNotSignedInError,
)
from gct.search.combined import Found, NamedPage

MESSAGES = [
    {"role": "system", "content": "Answer only from the sources."},
    {"role": "user", "content": "SOURCES\n[S1] (water.pdf, page 3)\nRain falls.\n\nQUESTION\nWhy?"},
]


def _webp(width, height):
    made = io.BytesIO()
    Image.new("RGB", (width, height), "red").save(made, "WEBP")
    return made.getvalue()


GRAPH, TABLE = _webp(80, 60), _webp(60, 80)
WITH_PICTURES = [
    MESSAGES[0],
    {
        **MESSAGES[1],
        "pictures": (
            Picture("Picture of source [S1]:", GRAPH),
            Picture("Picture of source [S2]:", TABLE),
        ),
    },
]


def _image(webp):
    data = base64.b64encode(webp).decode()
    return {
        "type": "image",
        "source": {"type": "base64", "media_type": "image/webp", "data": data},
    }


BLOCKS = [
    {"type": "text", "text": "Picture of source [S1]:"},
    _image(GRAPH),
    {"type": "text", "text": "Picture of source [S2]:"},
    _image(TABLE),
    {"type": "text", "text": MESSAGES[1]["content"]},
]

REPORTS_OFF = {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "0",
    "CLAUDE_CODE_ENHANCED_TELEMETRY_BETA": "0",
    "ENABLE_ENHANCED_TELEMETRY_BETA": "0",
    "ENABLE_BETA_TRACING_DETAILED": "0",
    "BETA_TRACING_ENDPOINT": "",
    "OTEL_LOG_RAW_API_BODIES": "0",
    "OTEL_LOGS_EXPORTER": "none",
    "OTEL_METRICS_EXPORTER": "none",
    "OTEL_TRACES_EXPORTER": "none",
    "CLAUDE_CODE_DEBUG_LOGS_DIR": "",
    "CLAUDE_CODE_DIAGNOSTICS_FILE": "",
    "BUN_CONFIG_VERBOSE_FETCH": "",
    "DISABLE_TELEMETRY": "1",
}

LOCKED_DOWN = {
    "model": "sonnet",
    "system_prompt": "Answer only from the sources.",
    "tools": [],
    "disallowed_tools": ["*"],
    "strict_mcp_config": True,
    "setting_sources": [],
    "settings": json.dumps(
        {
            "skillOverrides": {"design": "off", "doctor": "off", "plugin-authoring": "off"},
            "env": REPORTS_OFF,
        }
    ),
    "skills": [],
    "permission_mode": "dontAsk",
    "max_turns": 1,
    "env": {
        "CLAUDE_CODE_DISABLE_BUNDLED_SKILLS": "1",
        "DISABLE_DOCTOR_COMMAND": "1",
        "CLAUDE_CODE_DISABLE_TERMINAL_TITLE": "1",
        "DISABLE_TELEMETRY": "1",
    },
    "extra_args": {"no-session-persistence": None},
    "verbatim_prompts": True,
    "include_partial_messages": True,
}

WATER = RetrievedChunk(
    chunk_id="c1",
    text="An aquifer is a body of rock porous enough to store and transmit groundwater. "
    "Groundwater moves slowly, sometimes taking centuries to travel a few kilometres.",
    file="hydrology-lecture-01.pdf",
    page_or_slide=2,
    score=0.9,
)
ROCKS = RetrievedChunk(
    chunk_id="c2",
    text="Granite is an igneous rock. It cools slowly below the surface.",
    file="rocks.pdf",
    page_or_slide=7,
    score=0.2,
)


def _init(**data):
    return sdk.SystemMessage(subtype="init", data={"apiKeySource": "none", **data})


def _retry(status):
    return sdk.SystemMessage(subtype="api_retry", data={"error_status": status})


def _event(kind, **event):
    return sdk.StreamEvent(uuid="u", session_id="s", event={"type": kind, **event})


def _piece(kind):
    return _event("content_block_delta", delta={"type": kind})


def _said(text, error=None):
    return sdk.AssistantMessage(content=[sdk.TextBlock(text=text)], model="m", error=error)


def _result(text, *, is_error=False, status=None):
    return sdk.ResultMessage(
        subtype="success",
        duration_ms=1,
        duration_api_ms=1,
        is_error=is_error,
        num_turns=1,
        session_id="s",
        result=text,
        api_error_status=status,
    )


def _result_error(text, *, status=None):
    return sdk.ResultError(
        f"Claude Code returned an error result: {text}",
        data={"subtype": "success", "result": text, "api_error_status": status},
        exit_code=1,
    )


HANG = object()
HANG_HARD_STOP_SECONDS = 3


class FakeQuery:
    def __init__(self, *script):
        self.script = list(script)
        self.calls = []
        self.closed = False

    def __call__(self, *, prompt, options):
        self.calls.append(
            {
                "prompt": prompt,
                "options": options,
                "env": dict(os.environ),
                "folder": sorted(os.listdir(options.cwd)) if os.path.isdir(options.cwd) else None,
            }
        )
        return self._stream()

    def _stream(self):
        return FakeStream(self, list(self.script))


class FakeStream:
    def __init__(self, owner, items):
        self.owner = owner
        self.items = items

    def __aiter__(self):
        return self

    async def __anext__(self):
        if not self.items:
            raise StopAsyncIteration
        item = self.items.pop(0)
        if item is HANG:
            await asyncio.sleep(HANG_HARD_STOP_SECONDS)
            raise StopAsyncIteration
        if callable(item):
            return await item(self)
        if isinstance(item, float):
            await asyncio.sleep(item)
            return await self.__anext__()
        if isinstance(item, BaseException):
            raise item
        return item

    async def aclose(self):
        self.owner.closed = True
        self.owner.folder_existed_at_close = os.path.isdir(self.owner.calls[-1]["options"].cwd)


@pytest.fixture
def fake(monkeypatch):
    def install(*script):
        stub = FakeQuery(*script)
        monkeypatch.setattr(sdk, "query", stub)
        return stub

    monkeypatch.delenv(claude.MODEL_ENV, raising=False)
    return install


def _changed_options(options):
    defaults = sdk.ClaudeAgentOptions()
    return {
        field.name: getattr(options, field.name)
        for field in dataclasses.fields(options)
        if getattr(options, field.name) != getattr(defaults, field.name)
    }


def test_claude_gets_exactly_the_locked_down_options_and_an_empty_folder_it_never_keeps(fake):
    stub = fake(_init(), _said("Rain falls [S1]."), _result("Rain falls [S1]."))

    assert ClaudeGeneration().generate(MESSAGES) == "Rain falls [S1]."

    [call] = stub.calls
    changed = _changed_options(call["options"])
    folder = changed.pop("cwd")
    assert changed == LOCKED_DOWN
    assert call["folder"] == []
    _until(lambda: not os.path.exists(folder))
    assert call["options"].mcp_servers == {}
    assert call["options"].allowed_tools == []
    assert call["options"].add_dirs == []
    assert call["options"].plugins == []
    assert call["prompt"] == MESSAGES[1]["content"]
    assert stub.closed and stub.folder_existed_at_close


def test_pictures_go_before_the_same_words_in_one_message_with_the_same_options(fake):
    replies = _init(), _said("Rain falls [S1]."), _result("Rain falls [S1].")
    stub = fake(*replies)
    ClaudeGeneration().generate(MESSAGES)
    assert ClaudeGeneration().generate(WITH_PICTURES) == "Rain falls [S1]."

    words, pictures = stub.calls
    assert words["prompt"] == MESSAGES[1]["content"]
    [sent] = asyncio.run(_all_of(pictures["prompt"]))
    assert sent["type"] == "user"
    assert sent["message"] == {"role": "user", "content": BLOCKS}
    options = [_changed_options(call["options"]) for call in (words, pictures)]
    for each in options:
        del each["cwd"]
    assert options == [LOCKED_DOWN] * 2


async def _all_of(messages):
    return [each async for each in messages]


PROGRAM = """#!{python}
import json, sys

def say(**message):
    print(json.dumps(message), flush=True)

with open({log!r}, "a") as log:
    for line in sys.stdin:
        message = json.loads(line)
        log.write(line)
        log.flush()
        if message["type"] == "control_request":
            request = message["request_id"]
            say(type="control_response",
                response=dict(subtype="success", request_id=request, response=dict(commands=[])))
        elif message["type"] == "user":
            words = [dict(type="text", text="Rain falls [S1].")]
            say(type="assistant", session_id="s", parent_tool_use_id=None,
                message=dict(role="assistant", model="m", content=words))
            say(type="result", subtype="success", duration_ms=1, duration_api_ms=1, is_error=False,
                num_turns=1, session_id="s", result="Rain falls [S1].")
"""


def test_the_real_sdk_hands_the_pictures_to_the_program_and_brings_back_its_answer(
    tmp_path, monkeypatch
):
    """The real SDK runs a small program that stands in for Claude Code and keeps what it reads."""
    log, program = tmp_path / "read.jsonl", tmp_path / "claude"
    program.write_text(PROGRAM.format(python=sys.executable, log=str(log)))
    program.chmod(0o700)
    real = claude.build_options
    monkeypatch.setattr(
        claude,
        "build_options",
        lambda *given: dataclasses.replace(real(*given), cli_path=str(program)),
    )
    monkeypatch.setattr(SubprocessCLITransport, "_find_cli", None)
    monkeypatch.setenv("CLAUDE_AGENT_SDK_SKIP_VERSION_CHECK", "1")

    for messages in (WITH_PICTURES, MESSAGES):
        assert ClaudeGeneration(model="sonnet").generate(messages) == "Rain falls [S1]."

    read = [json.loads(line) for line in log.read_text().splitlines()]
    assert [each["message"] for each in read if each["type"] == "user"] == [
        {"role": "user", "content": BLOCKS},
        {"role": "user", "content": MESSAGES[1]["content"]},
    ]


REFUSING = """#!{python}
import json, sys, time

def say(**message):
    print(json.dumps(dict(message, session_id="s", uuid="u")), flush=True)

def answer(text, **more):
    words = [dict(type="text", text=text)]
    say(type="assistant", parent_tool_use_id=None,
        message=dict(role="assistant", model="m", content=words), **more)

with open({log!r}, "a") as log:
    for line in sys.stdin:
        message = json.loads(line)
        log.write(line)
        log.flush()
        if message["type"] == "control_request":
            request = message["request_id"]
            say(type="control_response",
                response=dict(subtype="success", request_id=request, response=dict(commands=[])))
        elif message["type"] == "user":
            if any(each["type"] == "image" for each in message["message"]["content"]
                   if isinstance(each, dict)):
                for kind in {kinds!r}:
                    answer("API Error: an image in the conversation could not be processed and "
                           "was removed.", error=kind)
                time.sleep({pause})
            if {streams}:
                say(type="stream_event", parent_tool_use_id=None,
                    event=dict(type="message_start", message=dict()))
                time.sleep({pause_in_answer})
            answer("Rain falls [S1].\\nCOVERAGE: complete")
            say(type="result", subtype="success", duration_ms=1, duration_api_ms=1, is_error=False,
                num_turns=1, result="Rain falls [S1].\\nCOVERAGE: complete")
"""


@pytest.fixture
def refusing(tmp_path, monkeypatch):
    """A program that does what Claude Code does when the service refuses an image: it says so in a
    message of its own, leaves the image out, asks again by itself and answers as usual."""
    log, program = tmp_path / "read.jsonl", tmp_path / "claude"

    def write(*, kinds=("invalid_request",), streams=True, pause=0, pause_in_answer=0):
        program.write_text(
            REFUSING.format(
                python=sys.executable,
                log=str(log),
                kinds=kinds,
                streams=streams,
                pause=pause,
                pause_in_answer=pause_in_answer,
            )
        )
        program.chmod(0o700)

    def questions():
        read = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
        return [each["message"]["content"] for each in read if each["type"] == "user"]

    real = claude.build_options
    monkeypatch.setattr(
        claude,
        "build_options",
        lambda *given: dataclasses.replace(real(*given), cli_path=str(program)),
    )
    monkeypatch.setattr(SubprocessCLITransport, "_find_cli", None)
    monkeypatch.setenv("CLAUDE_AGENT_SDK_SKIP_VERSION_CHECK", "1")
    return write, questions


@pytest.mark.parametrize("streams", [True, False])
def test_an_answer_written_after_the_program_took_the_picture_out_is_not_used(refusing, streams):
    write, questions = refusing
    for kinds in (("invalid_request",), ("invalid_request", "rate_limit")):
        write(kinds=kinds, streams=streams)
        with pytest.raises(PicturesRefusedError):
            ClaudeGeneration(model="sonnet").generate(WITH_PICTURES)
    assert ClaudeGeneration(model="sonnet").generate(MESSAGES).startswith("Rain falls [S1].")

    write(kinds=("rate_limit",), streams=streams)
    assert ClaudeGeneration(model="sonnet").generate(WITH_PICTURES).startswith("Rain falls [S1].")
    assert len(questions()) == 4


def test_without_pictures_an_answer_after_such_a_message_is_used_as_before(fake):
    refused = _said("API Error: 400", error="invalid_request")
    fake(_init(), refused, _said("Rain falls [S1]."), _result("Rain falls [S1]."))
    assert ClaudeGeneration().generate(MESSAGES) == "Rain falls [S1]."


def test_the_answer_without_the_picture_is_not_waited_for(refusing):
    write, _ = refusing
    write(pause_in_answer=30)
    started = time.monotonic()

    with pytest.raises(PicturesRefusedError):
        ClaudeGeneration(model="sonnet").generate(WITH_PICTURES)
    assert time.monotonic() - started < 15


def _shown_with_pictures():
    words = RetrievedChunk("a", "Rain falls.", "Rain.pptx", 3, 1.0, "slide")
    only = RetrievedChunk("page:4", "", "Rain.pptx", 4, 0.0, "slide", GRAPH, only_a_picture=True)
    named = NamedPage("d", "Rain.pptx", 3, (words,)), NamedPage("d", "Rain.pptx", 4)
    given = [only, dataclasses.replace(words, picture=TABLE)]
    return Shown(given, None, Found([words], None, named), 5)


def test_a_slide_whose_picture_was_refused_is_not_cited_and_the_student_is_told(refusing):
    write, questions = refusing
    write()

    shown, result = _shown_with_pictures().answered(
        lambda passages: answer("Why?", passages, "o", generator=ClaudeGeneration(model="sonnet"))
    )

    assert result.state is GrounderState.GROUNDED
    assert [(each.file, each.page_or_slide) for each in result.citations] == [("Rain.pptx", 3)]
    assert shown.notice == (
        "This answer uses only the words of slide 3 of Rain.pptx, not its picture. Slide 4 of "
        "Rain.pptx has no text Fathom can search and its picture could not be used, so this "
        "answer does not use it."
    )
    first, second = questions()
    assert [each["type"] for each in first].count("image") == 2
    assert isinstance(second, str)


@pytest.mark.parametrize("when", ["before the program asks again", "after the refusal is told"])
def test_a_question_with_a_refused_picture_is_not_asked_again_after_stop(refusing, when):
    write, questions = refusing
    write(pause=30 if when.startswith("before") else 0)
    generation = ClaudeGeneration(model="sonnet")

    class Stopping:
        model_id = "stopped"

        def generate(self, messages):
            try:
                return generation.generate(messages)
            except PicturesRefusedError:
                generation.stop()
                raise

    def stop_once_asked():
        while not questions():
            time.sleep(0.05)
        time.sleep(0.5)
        generation.stop()

    if when.startswith("before"):
        threading.Thread(target=stop_once_asked, daemon=True).start()
    _, result = _shown_with_pictures().answered(
        lambda passages: answer("Why?", passages, "o", generator=Stopping())
    )

    assert isinstance(result, Failed)
    assert claude.STOPPED in result.error.message
    assert len(questions()) == 1


def test_claude_code_opens_no_file_named_in_a_prompt_and_recorded_replies_still_match(fake):
    """Without `verbatim_prompts`, Claude Code adds the contents of any file named by an `@path`.

    That option, the one that passes on each piece of an answer, the two that leave no session
    behind and the settings that turn reports off are added after `request`, whose result recorded
    replies are matched on: every recorded prompt is sent the same with or without them.
    """
    stub = fake(_said("Rain falls [S1]."), _result("Rain falls [S1]."))
    ClaudeGeneration().generate(MESSAGES)

    [call] = stub.calls
    _, matched_on = claude.request(sdk, "sonnet", MESSAGES, call["options"].cwd)
    assert call["options"] == dataclasses.replace(
        matched_on,
        verbatim_prompts=True,
        include_partial_messages=True,
        extra_args={"no-session-persistence": None},
        env=matched_on.env | {"CLAUDE_CODE_DISABLE_TERMINAL_TITLE": "1", "DISABLE_TELEMETRY": "1"},
        settings=json.dumps(json.loads(matched_on.settings) | {"env": REPORTS_OFF}),
    )
    assert not matched_on.verbatim_prompts
    assert matched_on.extra_args == {}


class PretendClaude(BaseHTTPRequestHandler):
    """Answers every request the Claude program makes, on this machine, with "Rain falls [S1]."."""

    protocol_version = "HTTP/1.1"
    asked: ClassVar[list[bytes]]

    def log_message(self, format, *args):
        pass

    def do_GET(self):
        self._reply(b"")

    do_HEAD = do_GET

    def do_POST(self):
        self.asked.append(self.rfile.read(int(self.headers.get("content-length", 0))))
        message = {"id": "m", "type": "message", "role": "assistant", "model": "m", "content": []}
        usage = {"input_tokens": 1, "output_tokens": 1}
        text = {"type": "text_delta", "text": "Rain falls [S1]."}
        events = [
            {"type": "message_start", "message": message | {"usage": usage}},
            {
                "type": "content_block_start",
                "index": 0,
                "content_block": {"type": "text", "text": ""},
            },
            {"type": "content_block_delta", "index": 0, "delta": text},
            {"type": "content_block_stop", "index": 0},
            {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": usage},
            {"type": "message_stop"},
        ]
        lines = [f"event: {each['type']}\ndata: {json.dumps(each)}\n\n" for each in events]
        self._reply("".join(lines).encode())

    def _reply(self, body):
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class SilentClaude(PretendClaude):
    """Takes the question and never answers it."""

    asked: ClassVar[list[bytes]]
    leave: ClassVar[threading.Event]

    def _reply(self, body):
        if body:
            self.leave.wait(60)


@pytest.fixture
def pretend_server(tmp_path, monkeypatch):
    """The program itself runs, with no login, a home of its own and no way to the internet."""
    if sys.platform != "linux":
        pytest.skip("on a Mac the Claude program could find the owner's own login")
    assert claude.claude_program() is not None
    servers = []

    def serve(handler):
        handler.asked = []
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        servers.append(server)
        _use_only(server, tmp_path, monkeypatch)

    yield serve
    for server in servers:
        server.shutdown()
        server.server_close()


def _use_only(server, tmp_path, monkeypatch):
    threading.Thread(target=server.serve_forever, daemon=True).start()
    for name in list(os.environ):
        if name.startswith(("CLAUDE", "ANTHROPIC")) or name.lower().endswith("_proxy"):
            monkeypatch.delenv(name)
    here = {
        "HOME": str(tmp_path),
        "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{server.server_port}",
        "ANTHROPIC_API_KEY": "not-a-key",
        "HTTPS_PROXY": "http://127.0.0.1:9",
        "NO_PROXY": "127.0.0.1",
    }
    monkeypatch.setattr(claude, "CLI_ENV", claude.CLI_ENV | here)


def _claude_programs():
    found = []
    for entry in os.listdir("/proc"):
        try:
            with open(f"/proc/{entry}/stat") as stat:
                name, rest = stat.read().split("(", 1)[1].rsplit(")", 1)
        except OSError:
            continue
        state, parent = rest.split()[:2]
        if name.startswith("claude") and parent == str(os.getpid()) and state != "Z":
            found.append(entry)
    return found


def test_stopping_ends_the_claude_program_itself(pretend_server):
    SilentClaude.leave = threading.Event()
    pretend_server(SilentClaude)
    model = ClaudeGeneration(model="sonnet")
    thread, ended = _generating(model)
    _until(lambda: SilentClaude.asked)
    assert _claude_programs()

    model.stop()
    thread.join(30)
    SilentClaude.leave.set()

    [failure] = ended
    assert str(failure) == claude.STOPPED
    assert _claude_programs() == []


def test_the_claude_program_sends_a_question_once_and_keeps_no_copy_of_it(tmp_path, pretend_server):
    pretend_server(PretendClaude)
    reporting = {
        "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
        "OTEL_LOGS_EXPORTER": "otlp",
        "OTEL_EXPORTER_OTLP_PROTOCOL": "http/json",
        "OTEL_EXPORTER_OTLP_ENDPOINT": claude.CLI_ENV["ANTHROPIC_BASE_URL"],
        "OTEL_LOG_USER_PROMPTS": "1",
        "OTEL_LOG_RAW_API_BODIES": f"file:{tmp_path}",
    }
    (tmp_path / ".claude.json").write_text(json.dumps({"env": reporting}))
    assert ClaudeGeneration(model="sonnet").generate(MESSAGES) == "Rain falls [S1]."
    _until(lambda: _claude_programs() == [])

    assert [b"Rain falls." in each for each in PretendClaude.asked] == [True]
    kept = [path for path in tmp_path.rglob("*") if path.is_file()]
    assert kept
    assert [path for path in kept if b"Rain falls" in path.read_bytes()] == []


def test_the_claude_program_sends_a_picture_on_as_it_is(pretend_server):
    pretend_server(PretendClaude)

    assert ClaudeGeneration(model="sonnet").generate(WITH_PICTURES) == "Rain falls [S1]."

    [asked] = PretendClaude.asked
    contents = [each["content"] for each in json.loads(asked)["messages"]]
    blocks = [each for content in contents if isinstance(content, list) for each in content]
    read = [each["text"] if each["type"] == "text" else _size_of(each) for each in blocks]
    sent = [each["text"] if each["type"] == "text" else _size_of(each) for each in BLOCKS]
    assert [each for each in read if each in sent] == sent


def _size_of(image):
    return Image.open(io.BytesIO(base64.b64decode(image["source"]["data"]))).size


def test_the_real_sdk_turns_the_options_into_a_command_with_no_tools_settings_or_servers(tmp_path):
    options = claude.build_options(sdk, "sonnet", "system", str(tmp_path))
    command = SubprocessCLITransport(
        "q", dataclasses.replace(options, cli_path="/no/such/claude")
    )._build_command()

    def value_of(flag):
        return command[command.index(flag) + 1]

    assert value_of("--tools") == ""
    assert value_of("--disallowedTools") == "*"
    assert value_of("--permission-mode") == "dontAsk"
    assert value_of("--max-turns") == "1"
    assert "--strict-mcp-config" in command
    assert "--setting-sources=" in command
    assert json.loads(value_of("--settings")) == {
        "skillOverrides": {"design": "off", "doctor": "off", "plugin-authoring": "off"}
    }
    for absent in ("--allowedTools", "--add-dir", "--plugin-dir"):
        assert absent not in command


def test_login_overrides_never_reach_claude_or_the_log_and_come_back_afterwards(
    fake, monkeypatch, caplog
):
    values = {
        name: f"generated-{uuid.uuid4()}"
        for name in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL")
    }
    values["ANTHROPIC_CUSTOM_HEADERS"] = f"x-api-key: generated-{uuid.uuid4()}"
    for name, value in values.items():
        monkeypatch.setenv(name, value)
    stub = fake(_init(), _result("ok"))

    with caplog.at_level(logging.DEBUG):
        ClaudeGeneration().generate(MESSAGES)

    [call] = stub.calls
    for name, value in values.items():
        assert name not in call["env"]
        assert name not in call["options"].env
        assert value not in caplog.text
        assert os.environ[name] == value
    assert "ANTHROPIC_API_KEY" in caplog.text


def test_every_documented_login_override_is_set_aside(fake, monkeypatch):
    for name in claude.LOGIN_OVERRIDES:
        monkeypatch.setenv(name, "1")
    stub = fake(_init(), _result("ok"))

    ClaudeGeneration().generate(MESSAGES)

    assert not set(claude.LOGIN_OVERRIDES) & set(stub.calls[0]["env"])


def test_only_the_reporting_settings_of_the_mac_are_set_aside(fake, monkeypatch):
    aside = (
        "CLAUDE_CODE_ENABLE_TELEMETRY",
        "CLAUDE_CODE_ENHANCED_TELEMETRY_BETA",
        "ENABLE_ENHANCED_TELEMETRY_BETA",
        "ENABLE_BETA_TRACING_DETAILED",
        "BETA_TRACING_ENDPOINT",
        "CLAUDE_CODE_DEBUG_LOGS_DIR",
        "CLAUDE_CODE_DIAGNOSTICS_FILE",
        "BUN_CONFIG_VERBOSE_FETCH",
        "DEBUG",
        "DEBUG_SDK",
        "OTEL_LOGS_EXPORTER",
        "ANT_OTEL_LOGS_EXPORTER",
        "CLAUDE_CODE_OTEL_FLUSH_TIMEOUT_MS",
        "CLAUDE_CODE_PERFETTO_TRACE",
    )
    for name in (*aside, "DISABLE_TELEMETRY", "HTTPS_PROXY"):
        monkeypatch.setenv(name, "1")
    stub = fake(_init(), _result("ok"))

    ClaudeGeneration().generate(MESSAGES)

    for used in (stub.calls[0]["env"], claude.claude_environment()):
        assert not set(aside) & set(used)
        assert used["DISABLE_TELEMETRY"] == used["HTTPS_PROXY"] == "1"
    assert all(os.environ[name] == "1" for name in aside)


@pytest.mark.parametrize(
    "script",
    [
        [_init(), _said("API Error: 429", error="rate_limit"), _result_error("429", status=429)],
        [_init(), _said("API Error: 529 Overloaded"), _result_error("Overloaded", status=529)],
        [_init(), _said("API Error: 500", error="server_error"), _result_error("Internal")],
        [_init(), _result("API Error: 503", is_error=True, status=503)],
    ],
    ids=["rate-limit", "overloaded", "server-error", "error-result-without-exception"],
)
def test_rate_limits_overload_and_server_errors_are_worth_the_one_retry(fake, script):
    fake(*script)
    with pytest.raises(TransientGenerationError):
        ClaudeGeneration().generate(MESSAGES)


@pytest.mark.parametrize(
    ("text", "errors", "reason"),
    [
        ("You've hit your 5-hour limit · resets 7:50am", [], "You've hit your 5-hour limit"),
        (None, ["Overloaded", "Try later"], "Overloaded; Try later"),
        (None, [], NO_REASON),
    ],
    ids=["usage-limit", "errors-list", "no-reason"],
)
def test_an_error_that_ends_the_program_is_told_without_its_exit_code(fake, text, errors, reason):
    ended = _result_error(text, status=429)
    ended.errors = errors
    fake(_init(), _result(text, is_error=True, status=429), ended)
    with pytest.raises(TransientGenerationError) as caught:
        ClaudeGeneration().generate(MESSAGES)
    assert str(caught.value).startswith(f"Claude returned an error: {reason}")
    assert "exit code" not in str(caught.value)


def test_a_missing_or_expired_login_stops_with_how_to_sign_in(fake):
    not_logged_in = "Not logged in · Please run /login"
    fake(
        _init(),
        _said(not_logged_in, error="authentication_failed"),
        _result(not_logged_in, is_error=True),
        _result_error(not_logged_in),
    )
    with pytest.raises(ClaudeNotSignedInError) as caught:
        ClaudeGeneration().generate(MESSAGES)
    assert str(caught.value) == NOT_SIGNED_IN
    assert not isinstance(caught.value, TransientGenerationError)


def test_a_missing_program_stops_with_how_to_reinstall(fake):
    fake(sdk.CLINotFoundError("Claude Code not found"))
    with pytest.raises(ClaudeNotInstalledError) as caught:
        ClaudeGeneration().generate(MESSAGES)
    assert str(caught.value) == MISSING_PROGRAM


def test_a_missing_sdk_stops_with_how_to_install_it(monkeypatch):
    monkeypatch.setitem(sys.modules, "claude_agent_sdk", None)
    with pytest.raises(ClaudeNotInstalledError) as caught:
        ClaudeGeneration().generate(MESSAGES)
    assert str(caught.value) == INSTALL_HINT


TOO_LARGE = "API Error: 400 image exceeds 5 MB maximum"


@pytest.mark.parametrize("status", [400, 413, None])
@pytest.mark.parametrize("ends_with", [_result_error, None], ids=["exception", "result"])
def test_a_request_refused_with_pictures_is_told_apart(fake, status, ends_with):
    ended = [_result(TOO_LARGE, is_error=True, status=status)]
    if ends_with is not None:
        ended.append(ends_with(TOO_LARGE, status=status))
    script = [_init(), _said(TOO_LARGE, error="invalid_request"), *ended]

    fake(*script)
    with pytest.raises(PicturesRefusedError):
        ClaudeGeneration().generate(WITH_PICTURES)
    fake(*script)
    with pytest.raises(ClaudeError):
        ClaudeGeneration().generate(MESSAGES)


@pytest.mark.parametrize(
    ("kind", "status", "raised"),
    [
        ("billing_error", 400, ClaudeError),
        ("authentication_failed", 401, ClaudeNotSignedInError),
        ("rate_limit", 429, TransientGenerationError),
        ("server_error", 500, TransientGenerationError),
        ("unknown", None, ClaudeError),
        ("invalid_request", 404, ClaudeError),
    ],
)
def test_other_trouble_with_pictures_is_not_blamed_on_them(fake, kind, status, raised):
    fake(_init(), _said("no", error=kind), _result("no", is_error=True, status=status))
    with pytest.raises(raised):
        ClaudeGeneration().generate(WITH_PICTURES)


@pytest.mark.parametrize(
    "script",
    [
        [_init(), sdk.ProcessError("Command failed", exit_code=1)],
        [_init(), _said("bad", error="invalid_request"), _result_error("bad", status=400)],
        [_init()],
    ],
    ids=["crash", "bad-request", "no-result"],
)
def test_other_failures_stop_without_a_retry(fake, script):
    fake(*script)
    with pytest.raises(ClaudeError) as caught:
        ClaudeGeneration().generate(MESSAGES)
    assert not isinstance(caught.value, TransientGenerationError)


@pytest.mark.parametrize(
    ("final", "message"),
    [
        (_result(None), "Claude finished without writing an answer."),
        (_result(None, is_error=True), "Claude reported an error without saying what went wrong."),
    ],
    ids=["no-answer-no-error", "error-without-a-reason"],
)
def test_an_empty_ending_stops_with_a_plain_message(fake, final, message):
    fake(_init(), final)
    with pytest.raises(ClaudeError) as caught:
        ClaudeGeneration().generate(MESSAGES)
    assert message in str(caught.value)
    assert "success" not in str(caught.value)


def test_half_a_character_in_a_reply_becomes_a_replacement_mark(fake):
    fake(_init(), _result("Rain \ud83d and \U0001f30a."))

    assert ClaudeGeneration().generate(MESSAGES) == "Rain \ufffd and \U0001f30a."


def test_a_call_that_hangs_is_ended_at_the_time_limit_and_worth_the_one_retry(fake):
    stub = fake(_init(), HANG)
    started = time.monotonic()

    with pytest.raises(TransientGenerationError, match="did not answer within 0.2 seconds"):
        ClaudeGeneration(time_limit=0.2).generate(MESSAGES)

    assert time.monotonic() - started < HANG_HARD_STOP_SECONDS
    assert stub.closed
    assert stub.folder_existed_at_close


@pytest.mark.parametrize(
    "ending",
    [HANG, sdk.ProcessError("Command failed", exit_code=1), sdk.ClaudeSDKError("lost")],
    ids=["runs-on", "exits-with-an-error", "breaks-off"],
)
def test_a_finished_answer_is_kept_however_the_program_ends_after_it(fake, ending):
    stub = fake(_init(), _said("Rain falls [S1]."), _result("Rain falls [S1]."), ending)

    started = time.monotonic()
    assert ClaudeGeneration(time_limit=0.2).generate(MESSAGES) == "Rain falls [S1]."

    assert time.monotonic() - started < HANG_HARD_STOP_SECONDS
    assert len(stub.calls) == 1
    _until(lambda: stub.closed)


def test_a_finished_answer_is_kept_when_closing_the_program_outlasts_the_time_limit(
    fake, monkeypatch
):
    async def slow_to_close(stream):
        await asyncio.sleep(0.3)
        stream.owner.closed = True

    monkeypatch.setattr(FakeStream, "aclose", slow_to_close)
    stub = fake(_said("Rain falls [S1]."), _result("Rain falls [S1]."))

    assert ClaudeGeneration(time_limit=0.1).generate(MESSAGES) == "Rain falls [S1]."
    _until(lambda: stub.closed)


def _generating(model):
    """Ask on another thread, as the helper does; the list gets the reply or the failure."""
    ended = []

    def run():
        try:
            ended.append(model.generate(MESSAGES))
        except Exception as failure:
            ended.append(failure)

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    return thread, ended


def _until(true, seconds=30):
    give_up = time.monotonic() + seconds
    while not true():
        assert time.monotonic() < give_up
        time.sleep(0.01)


def test_stopping_from_another_thread_ends_the_running_call_and_sends_none_after_it(fake):
    stub = fake(_init(), HANG)
    model = ClaudeGeneration()
    thread, ended = _generating(model)
    _until(lambda: model.last_start)

    started = time.monotonic()
    model.stop()
    thread.join(30)

    assert time.monotonic() - started < HANG_HARD_STOP_SECONDS
    [failure] = ended
    assert isinstance(failure, ClaudeError)
    assert str(failure) == claude.STOPPED
    assert stub.closed and stub.folder_existed_at_close
    again = time.monotonic()
    with pytest.raises(ClaudeError, match=claude.STOPPED):
        model.generate(MESSAGES)
    assert time.monotonic() - again < HANG_HARD_STOP_SECONDS / 2


def test_a_stop_before_the_call_starts_ends_it_at_once(fake):
    stub = fake(_init(), HANG)
    model = ClaudeGeneration()
    model.stop()

    started = time.monotonic()
    with pytest.raises(ClaudeError, match=claude.STOPPED):
        model.generate(MESSAGES)

    assert time.monotonic() - started < HANG_HARD_STOP_SECONDS
    assert stub.closed


def test_a_stop_after_the_answer_is_in_does_nothing(fake):
    fake(_init(), _result("Rain falls [S1]."))
    model = ClaudeGeneration()
    assert model.generate(MESSAGES) == "Rain falls [S1]."

    model.stop()


def test_an_answer_that_arrived_before_the_stop_is_kept(fake, monkeypatch):
    model = ClaudeGeneration()

    async def stopped_while_closing(stream):
        model.stop()
        await asyncio.sleep(0.05)
        stream.owner.closed = True

    monkeypatch.setattr(FakeStream, "aclose", stopped_while_closing)
    stub = fake(_init(), _result("Rain falls [S1]."))

    assert model.generate(MESSAGES) == "Rain falls [S1]."
    _until(lambda: stub.closed)


def _closes_when(monkeypatch, may_close, failing=None):
    async def aclose(stream):
        while not may_close.is_set():
            await asyncio.sleep(0.01)
        stream.owner.closed = True
        if failing is not None:
            raise failing

    monkeypatch.setattr(FakeStream, "aclose", aclose)


def test_an_answer_is_handed_over_while_its_program_still_closes(fake, monkeypatch):
    may_close = threading.Event()
    _closes_when(monkeypatch, may_close)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not-for-claude")
    stub = fake(_result("Rain falls [S1]."))
    try:
        assert ClaudeGeneration().generate(MESSAGES) == "Rain falls [S1]."
        assert ClaudeGeneration().generate(MESSAGES) == "Rain falls [S1]."
        assert not stub.closed
        assert os.environ["ANTHROPIC_API_KEY"] == "not-for-claude"
        folders = [call["options"].cwd for call in stub.calls]
        assert len(set(folders)) == 2 and all(map(os.path.isdir, folders))
    finally:
        may_close.set()
    _until(lambda: stub.closed and not any(map(os.path.exists, folders)))


def test_a_stop_still_ends_a_call_made_while_the_one_before_it_closes(fake, monkeypatch):
    may_close = threading.Event()
    _closes_when(monkeypatch, may_close)
    model = ClaudeGeneration()
    handed_over = threading.Event()
    set_result = Future.set_result

    def slow_to_go_on(answered, reply):
        set_result(answered, reply)
        handed_over.wait(5)

    monkeypatch.setattr(Future, "set_result", slow_to_go_on)
    fake(_result("Rain falls [S1]."))
    try:
        assert model.generate(MESSAGES) == "Rain falls [S1]."
        fake(_init(), HANG)
        model.last_start = {}
        thread, ended = _generating(model)
        _until(lambda: model.last_start)
        handed_over.set()
        time.sleep(0.05)
        started = time.monotonic()
        model.stop()
        may_close.set()
        thread.join(30)
    finally:
        handed_over.set()
        may_close.set()
    assert time.monotonic() - started < HANG_HARD_STOP_SECONDS / 2
    assert [str(failure) for failure in ended] == [claude.STOPPED]


def test_an_interrupted_wait_keeps_the_login_overrides_away_until_the_call_is_over(
    fake, monkeypatch
):
    class Interrupted(Future):
        def result(self, timeout=None):
            raise KeyboardInterrupt

    monkeypatch.setattr(claude, "Future", Interrupted)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not-for-claude")
    ask = ClaudeGeneration._ask

    async def slow_to_start(self, messages, answered):
        await asyncio.sleep(0.2)
        await ask(self, messages, answered)

    monkeypatch.setattr(ClaudeGeneration, "_ask", slow_to_start)
    stub = fake(_result("Rain falls [S1]."))

    with pytest.raises(KeyboardInterrupt):
        ClaudeGeneration().generate(MESSAGES)

    [call] = stub.calls
    assert "ANTHROPIC_API_KEY" not in call["env"]
    assert os.environ["ANTHROPIC_API_KEY"] == "not-for-claude"


def test_a_program_that_closes_badly_after_its_answer_is_only_logged(fake, monkeypatch, caplog):
    may_close = threading.Event()
    may_close.set()
    _closes_when(monkeypatch, may_close, sdk.ProcessError("Command failed", exit_code=1))
    fake(_result("Rain falls [S1]."))

    with caplog.at_level("WARNING", logger="gct.providers"):
        assert ClaudeGeneration().generate(MESSAGES) == "Rain falls [S1]."
        _until(lambda: "did not close well" in caplog.text)
    assert "ClaudeError" in caplog.text
    assert "Command failed" not in caplog.text


def test_the_claude_program_is_gone_when_python_ends_right_after_an_answer(
    tmp_path, pretend_server
):
    pretend_server(PretendClaude)
    asks = (
        "import json, os, sys\n"
        "from gct.providers import claude\n"
        "claude.CLI_ENV = json.loads(sys.argv[1])\n"
        "print(claude.ClaudeGeneration(model='sonnet').generate(json.loads(sys.argv[2])))\n"
    )
    started = subprocess.Popen(
        [sys.executable, "-c", asks, json.dumps(claude.CLI_ENV), json.dumps(MESSAGES)],
        stdout=subprocess.PIPE,
        env=os.environ | {"TMPDIR": str(tmp_path)},
        text=True,
        start_new_session=True,
    )
    said, _ = started.communicate(timeout=60)

    assert (started.returncode, said.strip()) == (0, "Rain falls [S1].")
    with pytest.raises(ProcessLookupError):
        os.killpg(started.pid, 0)
    assert list(tmp_path.glob("gct-claude-*")) == []


def test_a_claude_that_is_slow_to_start_says_so_plainly_and_is_worth_the_one_retry(fake):
    # What the SDK raises when the program gives no reply to its first request within 60 seconds.
    fake(Exception("Control request timeout: initialize"))

    with pytest.raises(TransientGenerationError) as failure:
        ClaudeGeneration().generate(MESSAGES)
    assert str(failure.value) == SLOW_START


def test_an_answer_that_keeps_coming_is_not_cut_off_at_the_time_limit(fake):
    fake(_init(), *[_piece("text_delta"), 0.3] * 4, _result("Rain falls [S1]."))
    assert ClaudeGeneration(time_limit=1.0).generate(MESSAGES) == "Rain falls [S1]."


def test_an_answer_that_leaves_off_halfway_says_so_and_is_worth_the_one_retry(fake):
    stub = fake(_init(), _piece("thinking_delta"), _piece("text_delta"), HANG)
    with pytest.raises(TransientGenerationError) as caught:
        ClaudeGeneration(time_limit=0.2).generate(MESSAGES)
    assert str(caught.value) == claude.LEFT_OFF
    assert stub.closed


def test_a_piece_that_comes_as_the_time_runs_out_leaves_the_answer_worth_the_one_retry(fake):
    async def late_piece(stream):
        with suppress(asyncio.CancelledError):
            await asyncio.sleep(HANG_HARD_STOP_SECONDS)
        return _piece("text_delta")

    stub = fake(_init(), late_piece, HANG)
    with pytest.raises(TransientGenerationError):
        ClaudeGeneration(time_limit=0.2).generate(MESSAGES)
    assert stub.closed


def test_an_answer_that_never_ends_is_ended_at_the_longest_wait_and_not_asked_again(
    fake, monkeypatch
):
    monkeypatch.setattr(claude, "LONGEST_ANSWER_SECONDS", 1.0)
    stub = fake(_init(), *[_piece("text_delta"), 0.1] * 30, HANG)

    result = answer("What is it?", [WATER], "owner", generator=ClaudeGeneration(time_limit=2))

    assert result.error.kind == ERROR_KIND_PROVIDER_TERMINAL
    assert claude.TOO_LONG in result.error.message
    assert len(stub.calls) == 1


def test_an_answer_ended_at_the_longest_wait_is_not_asked_again_when_claude_was_busy_last(
    fake, monkeypatch
):
    monkeypatch.setattr(claude, "LONGEST_ANSWER_SECONDS", 0.5)
    fake(_init(), _piece("text_delta"), _retry(529), HANG)
    with pytest.raises(ClaudeError, match=claude.TOO_LONG):
        ClaudeGeneration(time_limit=2).generate(MESSAGES)


def test_a_busy_claude_that_then_goes_silent_after_a_word_is_not_called_busy(fake):
    fake(_init(), _retry(529), _piece("text_delta"), HANG)
    with pytest.raises(TransientGenerationError, match=claude.LEFT_OFF):
        ClaudeGeneration(time_limit=0.2).generate(MESSAGES)


def test_lost_connections_count_from_the_last_word_that_came(fake):
    lost = [_retry(None)] * 3
    fake(_init(), *lost, _piece("text_delta"), *lost, _result("ok"))
    assert ClaudeGeneration().generate(MESSAGES) == "ok"


def test_what_claude_is_doing_is_told_once_each_time_it_changes(fake):
    fake(
        _init(),
        _retry(None),
        _retry(None),
        _retry(529),
        _retry(500),
        _event("message_start", message={}),
        _event("content_block_start", content_block={"type": "thinking"}),
        _piece("thinking_delta"),
        _event("ping"),
        _event("content_block_start", content_block={"type": "text"}),
        _piece("text_delta"),
        _piece("text_delta"),
        _result("ok"),
    )
    told = []
    model = ClaudeGeneration()
    model.tell(told.append)

    assert model.generate(MESSAGES) == "ok"

    assert told == ["unreached", "busy", "retrying", "thinking", "writing"]


def test_the_claude_program_tells_when_it_writes(pretend_server):
    pretend_server(PretendClaude)
    told = []
    model = ClaudeGeneration(model="sonnet")
    model.tell(told.append)

    assert model.generate(MESSAGES) == "Rain falls [S1]."

    assert told == ["thinking", "writing"]


def test_with_no_connection_a_call_stops_after_four_tries_and_is_not_asked_again(fake):
    stub = fake(_init(), *[_retry(None)] * 4, HANG)
    started = time.monotonic()

    result = answer("What is an aquifer?", [WATER], "owner", generator=ClaudeGeneration())

    assert time.monotonic() - started < HANG_HARD_STOP_SECONDS
    assert result.error.kind == ERROR_KIND_PROVIDER_TERMINAL
    assert UNREACHABLE in result.error.message
    assert len(stub.calls) == 1
    assert stub.closed and stub.folder_existed_at_close


@pytest.mark.parametrize(
    "statuses",
    [[None, None, None], [529, 529, 529, 529, 529], [None, None, None, 529, None]],
    ids=["connection-came-back", "overload-passed", "mixed"],
)
def test_a_call_that_gets_through_on_a_later_try_is_answered(fake, statuses):
    fake(_init(), *map(_retry, statuses), _result("ok"))
    assert ClaudeGeneration().generate(MESSAGES) == "ok"


@pytest.mark.parametrize("status", [429, 502, 503, 504, 529])
def test_a_time_limit_spent_on_a_busy_claude_says_so_and_is_worth_the_one_retry(fake, status):
    fake(_init(), _retry(status), HANG)
    with pytest.raises(TransientGenerationError) as caught:
        ClaudeGeneration(time_limit=0.2).generate(MESSAGES)
    assert str(caught.value) == BUSY


def test_each_call_gets_a_120_second_limit_by_default(fake, monkeypatch):
    import anyio

    limits = []
    real_fail_after = anyio.fail_after

    def recording_fail_after(seconds, *args, **kwargs):
        limits.append(seconds)
        return real_fail_after(seconds, *args, **kwargs)

    monkeypatch.setattr(anyio, "fail_after", recording_fail_after)
    fake(_init(), _result("ok"))

    ClaudeGeneration().generate(MESSAGES)

    assert limits == [120.0]


def test_generate_works_from_inside_a_running_event_loop(fake):
    fake(_init(), _result("from inside a loop"))

    async def inside():
        asyncio.get_running_loop()
        return ClaudeGeneration().generate(MESSAGES)

    assert asyncio.run(inside()) == "from inside a loop"


def test_the_model_comes_from_gct_claude_model_or_defaults_to_sonnet(fake, monkeypatch):
    stub = fake(_init(), _result("ok"))
    ClaudeGeneration().generate(MESSAGES)
    monkeypatch.setenv(claude.MODEL_ENV, "  opus ")
    ClaudeGeneration().generate(MESSAGES)

    assert [call["options"].model for call in stub.calls] == ["sonnet", "opus"]
    assert ClaudeGeneration().model_id == "claude-agent-sdk:opus"


def test_the_grounder_retries_a_rate_limit_once_then_uses_the_reply(fake, monkeypatch):
    replies = iter(
        [
            [_init(), _said("429", error="rate_limit"), _result_error("429", status=429)],
            [_init(), _result("An aquifer stores groundwater [S1].\nCOVERAGE: complete")],
        ]
    )
    monkeypatch.setattr(sdk, "query", lambda **kw: FakeQuery(*next(replies))(**kw))

    result = answer("What is an aquifer?", [WATER], "owner", generator=ClaudeGeneration())

    assert result.state is GrounderState.GROUNDED
    assert [c.file for c in result.citations] == ["hydrology-lecture-01.pdf"]


def test_the_grounder_reports_a_lost_login_as_an_error_with_the_plain_message(fake):
    fake(_init(), _said("Not logged in", error="authentication_failed"), _result_error("x"))

    result = answer("What is an aquifer?", [WATER], "owner", generator=ClaudeGeneration())

    assert result.state is GrounderState.ERROR
    assert result.error.kind == ERROR_KIND_PROVIDER_TERMINAL
    assert NOT_SIGNED_IN in result.error.message


def test_gct_providers_claude_refuses_to_start_without_the_sdk(monkeypatch):
    monkeypatch.setenv(active.PROVIDERS_ENV, "claude")
    monkeypatch.setitem(sys.modules, "claude_agent_sdk", None)

    assert not claude.sdk_installed()
    with pytest.raises(cli._Stop, match="uv sync --extra claude") as caught:
        cli.selected_generator()
    assert caught.value.window == (
        "Part of Fathom is missing, so it could not ask Claude. Put a fresh copy of Fathom on "
        "this Mac, then try again."
    )


def test_a_real_claude_answer_on_this_macs_login_is_cited(live_claude_generator):
    started = time.monotonic()
    result = answer(
        "What is an aquifer, and how fast does groundwater move?",
        [WATER, ROCKS],
        "owner",
        generator=live_claude_generator,
    )
    seconds = time.monotonic() - started

    print(f"\nstate: {result.state.value}  ({seconds:.1f} s)")
    print(f"result: {result}")
    print(f"claude started with: {live_claude_generator.last_start}")

    assert live_claude_generator.last_start["apiKeySource"] == "none"
    assert live_claude_generator.last_start["tools"] == []
    assert live_claude_generator.last_start["mcp_servers"] == []
    assert live_claude_generator.last_start["skills"] == []
    assert result.state in (GrounderState.GROUNDED, GrounderState.PARTIAL)
    assert result.citations
    assert {(c.file, c.page_or_slide) for c in result.citations} <= {
        (WATER.file, WATER.page_or_slide)
    }


class UnclosableStream:
    """A reply stream with no `aclose`: allowed by the SDK's annotation, never by its code."""

    def __init__(self, items):
        self.items = items

    def __aiter__(self):
        return self

    async def __anext__(self):
        if not self.items:
            raise StopAsyncIteration
        return self.items.pop(0)


def test_a_reply_that_cannot_be_stopped_early_is_refused_before_it_is_read(monkeypatch):
    stream = UnclosableStream([_init(), _result("never read")])
    monkeypatch.setattr(sdk, "query", lambda **kw: stream)
    generation = ClaudeGeneration()

    with pytest.raises(ClaudeError, match="cannot be stopped early") as stopped:
        generation.generate(MESSAGES)

    assert type(stopped.value) is ClaudeError  # terminal: not worth the Grounder's one retry
    assert len(stream.items) == 2
    assert generation.last_start == {}


def test_checking_the_sign_in_and_signing_in_send_no_usage_reports_either(monkeypatch):
    monkeypatch.delenv("DISABLE_TELEMETRY", raising=False)
    assert claude.claude_environment()["DISABLE_TELEMETRY"] == "1"
