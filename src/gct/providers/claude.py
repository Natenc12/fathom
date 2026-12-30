from __future__ import annotations

import asyncio
import base64
import importlib.util
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator, Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import aclosing, contextmanager
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Literal, Protocol, runtime_checkable
from urllib.parse import urlsplit

from gct.providers.base import (
    Message,
    Picture,
    PicturesRefusedError,
    Sign,
    TellSign,
    TransientGenerationError,
)
from gct.text_forms import storable

MODEL_ENV = "GCT_CLAUDE_MODEL"
DEFAULT_MODEL = "sonnet"
TIME_LIMIT_SECONDS = 120.0
LONGEST_ANSWER_SECONDS = 300.0
STATUS_SECONDS = 20.0
ADDRESS_SECONDS = 5.0
UNREACHED_TRIES = 4

CLAUDE_ADDRESS = "api.anthropic.com"
_ADDRESS_LINE = re.compile(r"^Anthropic base URL: (.+)$", re.M)
_PROVIDER_LINE = re.compile(r"^API provider: (.+)$", re.M)

LOGIN_OVERRIDES = (
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_CUSTOM_HEADERS",
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "ANTHROPIC_PROFILE",
    "ANTHROPIC_FEDERATION_RULE_ID",
    "ANTHROPIC_ORGANIZATION_ID",
    "ANTHROPIC_WORKSPACE_ID",
    "ANTHROPIC_IDENTITY_TOKEN",
    "ANTHROPIC_AWS_API_KEY",
    "ANTHROPIC_AWS_WORKSPACE_ID",
    "AWS_BEARER_TOKEN_BEDROCK",
    "ANTHROPIC_FOUNDRY_API_KEY",
    "ANTHROPIC_FOUNDRY_AUTH_TOKEN",
    "CLAUDE_CODE_CLIENT_CERT",
    "CLAUDE_CODE_CLIENT_KEY",
    "CLAUDE_CODE_CLIENT_KEY_PASSPHRASE",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_USE_ANTHROPIC_AWS",
    "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
    "CLAUDE_CODE_USE_MANTLE",
    "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
)

REPORTS_ELSEWHERE = (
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
)
REPORTS_ELSEWHERE_PREFIXES = ("OTEL_", "ANT_OTEL_", "CLAUDE_CODE_OTEL_", "CLAUDE_CODE_PERFETTO_")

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
}

CLI_ENV = {"CLAUDE_CODE_DISABLE_BUNDLED_SKILLS": "1", "DISABLE_DOCTOR_COMMAND": "1"}
SKILLS_OFF = ("design", "doctor", "plugin-authoring")
NOTHING_KEPT = {"no-session-persistence": None}
UNTITLED = {"CLAUDE_CODE_DISABLE_TERMINAL_TITLE": "1"}
NO_USAGE_REPORTS = {"DISABLE_TELEMETRY": "1"}
SETTINGS_ENV = REPORTS_OFF | NO_USAGE_REPORTS
CLI_SETTINGS = json.dumps({"skillOverrides": {name: "off" for name in SKILLS_OFF}})

INSTALL_HINT = (
    "The Claude Agent SDK is not installed. In the project folder run `uv sync --extra claude` "
    "(or `--extra dev`), then try again."
)
MISSING_PROGRAM = (
    "The Claude program that comes with the Claude Agent SDK could not be found. In the project "
    "folder run `uv sync --extra claude --reinstall-package claude-agent-sdk`, then try again."
)
PART_MISSING = (
    "Part of Fathom is missing, so it could not ask Claude. Put a fresh copy of Fathom on this "
    "Mac, then try again."
)
NOT_SIGNED_IN = (
    "Claude is not signed in on this Mac, or the login has expired. Open Terminal, run `claude`, "
    "sign in with /login, then try again."
)
WINDOW_NOT_SIGNED_IN = (
    "Claude is not signed in on this Mac, or its sign-in has expired. Sign in to Claude, then try "
    "again."
)
UNREACHABLE = "Claude could not be reached. Check this Mac's internet connection, then try again."
BUSY = "Claude is too busy to answer right now. Try again in a few minutes."
SLOW_START = "Claude took too long to start. Try again in a moment."
LEFT_OFF = "Claude started to answer, then nothing more came. Try again."
TOO_LONG = "Claude did not finish within five minutes. Try again."
NO_ANSWER = "Claude finished without writing an answer."
STOPPED = "Claude was stopped before it finished."
PICTURES_REFUSED = "Claude could not use the pictures that went with the question."
NO_REASON = "Claude reported an error without saying what went wrong."
UNCLOSABLE = (
    "The installed Claude Agent SDK gave back a reply that cannot be stopped early, so Fathom "
    "did not read it. This SDK version does not work with Fathom."
)

_SDK_START_TIMEOUT = "Control request timeout"
_TRANSIENT_STATUSES = frozenset({408, 429, 500, 502, 503, 504, 529})
_BUSY_STATUSES = frozenset({429, 502, 503, 504, 529})
_TRANSIENT_KINDS = frozenset({"rate_limit", "server_error"})
_NOT_SIGNED_IN_KINDS = frozenset({"authentication_failed"})
_NOT_SIGNED_IN_STATUSES = frozenset({401})
_REFUSED_STATUSES = frozenset({400, 413})
_NOT_ABOUT_THE_REQUEST = frozenset({"billing_error"})
_REFUSED_KIND = "invalid_request"

_SIGNS: dict[str, Sign] = {
    "message_start": "thinking",
    "text_delta": "writing",
    "thinking": "thinking",
    "thinking_delta": "thinking",
    "redacted_thinking": "thinking",
}

type Block = dict[str, object]

_env_lock = threading.Lock()
_log = logging.getLogger("gct.providers")


class ClaudeError(RuntimeError):
    pass


class ClaudeNotInstalledError(ClaudeError):
    pass


class ClaudeNotSignedInError(ClaudeError):
    pass


@dataclass(frozen=True)
class SignInState:
    state: Literal["ready", "signed-out", "unknown"]
    email: str | None = None
    plan: str | None = None
    address: str | None = None


@runtime_checkable
class _Closable(Protocol):
    def aclose(self) -> Awaitable[object]: ...


def sdk_installed() -> bool:
    try:
        import claude_agent_sdk  # noqa: F401
    except ImportError:
        return False
    return True


def claude_program() -> str | None:
    package = importlib.util.find_spec("claude_agent_sdk")
    if package is None or package.origin is None:
        return None
    bundled = Path(package.origin).parent / "_bundled" / "claude"
    return str(bundled) if bundled.is_file() else shutil.which("claude")


def _set_aside(name: str) -> bool:
    return name in LOGIN_OVERRIDES + REPORTS_ELSEWHERE or name.startswith(
        REPORTS_ELSEWHERE_PREFIXES
    )


def claude_environment() -> dict[str, str]:
    found = {name: os.environ.get(name) for name in list(os.environ) if not _set_aside(name)}
    kept = {name: value for name, value in found.items() if value is not None}
    return kept | CLI_ENV | NO_USAGE_REPORTS


def another_address(program: str, time_limit: float = ADDRESS_SECONDS) -> str | None:
    try:
        text = subprocess.run(
            [program, "--setting-sources=", "auth", "status", "--text"],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            env=claude_environment(),
            timeout=time_limit,
            check=False,
        ).stdout
        if provider := _PROVIDER_LINE.search(text):
            return provider[1].strip()
        address = _ADDRESS_LINE.search(text)
        host = urlsplit(address[1].strip()).hostname if address else None
    except OSError, subprocess.TimeoutExpired, ValueError:
        return None
    return None if host == CLAUDE_ADDRESS else host


def signed_in_state(program: str | None, time_limit: float = STATUS_SECONDS) -> SignInState:
    if program is None:
        return SignInState("unknown")
    with ThreadPoolExecutor(max_workers=1) as beside:
        address = beside.submit(another_address, program, min(time_limit, ADDRESS_SECONDS))
        try:
            finished = subprocess.run(
                [program, "auth", "status", "--json"],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                env=claude_environment(),
                timeout=time_limit,
                check=False,
            )
            reply = json.loads(finished.stdout)
        except OSError, subprocess.TimeoutExpired, ValueError:
            return SignInState("unknown")
    if not isinstance(reply, dict):
        return SignInState("unknown")
    signed_in = reply.get("loggedIn")
    if signed_in is False:
        return SignInState("signed-out")
    if signed_in is not True:
        return SignInState("unknown")
    email, plan = reply.get("email"), reply.get("subscriptionType")
    return SignInState(
        "ready",
        email=email if isinstance(email, str) else None,
        plan=plan if isinstance(plan, str) else None,
        address=address.result(),
    )


@contextmanager
def login_overrides_removed() -> Iterator[list[str]]:
    with _env_lock:
        saved = {name: os.environ.pop(name) for name in list(os.environ) if _set_aside(name)}
        if saved:
            _log.info("Set aside for the call to Claude: %s", sorted(saved))
        try:
            yield sorted(saved)
        finally:
            os.environ.update(saved)


def build_options(sdk: Any, model: str, system: str, folder: str) -> Any:
    return sdk.ClaudeAgentOptions(
        model=model,
        system_prompt=system,
        tools=[],
        allowed_tools=[],
        disallowed_tools=["*"],
        mcp_servers={},
        strict_mcp_config=True,
        setting_sources=[],
        settings=CLI_SETTINGS,
        skills=[],
        plugins=[],
        permission_mode="dontAsk",
        max_turns=1,
        cwd=folder,
        add_dirs=[],
        env=dict(CLI_ENV),
    )


def request(
    sdk: Any, model: str, messages: Sequence[Message], folder: str
) -> tuple[str | list[Block], Any]:
    system = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
    asked = [m for m in messages if m["role"] != "system"]
    prompt = "\n\n".join(m["content"] for m in asked)
    pictures = [picture for m in asked for picture in m.get("pictures", ())]
    options = build_options(sdk, model, system, folder)
    return (_with_pictures(pictures, prompt) if pictures else prompt), options


def _with_pictures(pictures: Sequence[Picture], prompt: str) -> list[Block]:
    shown: list[Block] = []
    for each in pictures:
        data = base64.b64encode(each.webp).decode("ascii")
        source = {"type": "base64", "media_type": "image/webp", "data": data}
        shown += [_text(each.words), {"type": "image", "source": source}]
    return [*shown, _text(prompt)]


def _text(words: str) -> Block:
    return {"type": "text", "text": words}


async def _one_message(content: list[Block]) -> AsyncIterator[Block]:
    yield {
        "type": "user",
        "session_id": "",
        "message": {"role": "user", "content": content},
        "parent_tool_use_id": None,
    }


class ClaudeGeneration:
    def __init__(self, model: str | None = None, time_limit: float = TIME_LIMIT_SECONDS) -> None:
        self._model = model or os.environ.get(MODEL_ENV, "").strip() or DEFAULT_MODEL
        self._time_limit = time_limit
        self.last_start: dict[str, Any] = {}
        self._stopping = threading.Lock()
        self._stopped = False
        self._end_request: Callable[[], object] | None = None
        self._tell_sign: TellSign | None = None

    @property
    def model_id(self) -> str:
        return f"claude-agent-sdk:{self._model}"

    def generate(self, messages: Sequence[Message]) -> str:
        answered: Future[str] = Future()
        with login_overrides_removed():
            asking = threading.Thread(target=self._answer, args=(messages, answered))
            asking.start()
            try:
                return answered.result()
            except BaseException:
                asking.join()
                raise

    def _answer(self, messages: Sequence[Message], answered: Future[str]) -> None:
        try:
            asyncio.run(self._ask(messages, answered))
        except BaseException as err:
            if answered.done():
                _log.warning(
                    "Claude's program did not close well after its answer: %s", type(err).__name__
                )
            else:
                answered.set_exception(err)

    def tell(self, tell_sign: TellSign) -> None:
        self._tell_sign = tell_sign

    def stop(self) -> None:
        with self._stopping:
            self._stopped = True
            if self._end_request is not None:
                self._end_request()

    @contextmanager
    def _stops_with(self, cancel: Callable[[], None]) -> Iterator[None]:
        loop = asyncio.get_running_loop()
        with self._stopping:
            if self._stopped:
                cancel()
            self._end_request = lambda: loop.call_soon_threadsafe(cancel)
        try:
            yield
        finally:
            with self._stopping:
                self._end_request = None

    async def _ask(self, messages: Sequence[Message], answered: Future[str]) -> None:
        try:
            import anyio
            import claude_agent_sdk as sdk
        except ImportError as err:
            raise ClaudeNotInstalledError(INSTALL_HINT) from err

        kind: str | None = None
        result: Any = None
        sign: Sign | None = None
        latest = anyio.current_time() + LONGEST_ANSWER_SECONDS
        retry_status: int | None = None
        unreached = 0
        with tempfile.TemporaryDirectory(prefix="gct-claude-") as folder:
            prompt, options = request(sdk, self._model, messages, folder)
            pictured = not isinstance(prompt, str)
            went_on_without = False
            options = replace(
                options,
                verbatim_prompts=True,
                include_partial_messages=True,
                extra_args=dict(NOTHING_KEPT),
                env=options.env | UNTITLED | NO_USAGE_REPORTS,
                settings=json.dumps(json.loads(options.settings) | {"env": SETTINGS_ENV}),
            )
            try:
                sent = prompt if isinstance(prompt, str) else _one_message(prompt)
                stream = sdk.query(prompt=sent, options=options)
                if not isinstance(stream, _Closable):
                    raise ClaudeError(UNCLOSABLE)
                async with aclosing(stream) as replies:
                    with (
                        anyio.fail_after(self._time_limit) as limit,
                        self._stops_with(limit.cancel),
                    ):
                        async for message in replies:
                            now = _sign(message)
                            if now is not None and now != sign:
                                sign = now
                                if self._tell_sign is not None:
                                    self._tell_sign(now)
                            if isinstance(message, sdk.StreamEvent):
                                if went_on_without and not limit.cancel_called:
                                    raise PicturesRefusedError(PICTURES_REFUSED)
                                retry_status, unreached = None, 0
                                if not limit.cancel_called:
                                    ends = anyio.current_time() + self._time_limit
                                    limit.deadline = min(ends, latest)
                            elif (
                                isinstance(message, sdk.SystemMessage) and message.subtype == "init"
                            ):
                                self.last_start = {
                                    key: message.data.get(key)
                                    for key in (
                                        "apiKeySource",
                                        "model",
                                        "tools",
                                        "mcp_servers",
                                        "skills",
                                    )
                                }
                            elif (
                                isinstance(message, sdk.SystemMessage)
                                and message.subtype == "api_retry"
                            ):
                                retry_status = message.data.get("error_status")
                                unreached = unreached + 1 if retry_status is None else 0
                                if unreached == UNREACHED_TRIES:
                                    raise ClaudeError(UNREACHABLE)
                            elif isinstance(message, sdk.AssistantMessage) and message.error:
                                kind = message.error
                                if pictured and kind == _REFUSED_KIND:
                                    went_on_without = True
                            elif isinstance(message, sdk.ResultMessage):
                                result = message
                                if not message.is_error and message.result is not None:
                                    break
                    if result is not None and not result.is_error and result.result is not None:
                        if went_on_without:
                            raise PicturesRefusedError(PICTURES_REFUSED)
                        answered.set_result(storable(result.result))
                        return
            except TimeoutError as err:
                if anyio.current_time() >= latest:
                    raise ClaudeError(TOO_LONG) from err
                if retry_status in _BUSY_STATUSES:
                    raise TransientGenerationError(BUSY) from err
                if sign in ("thinking", "writing"):
                    raise TransientGenerationError(LEFT_OFF) from err
                raise TransientGenerationError(
                    f"Claude did not answer within {self._time_limit:g} seconds."
                ) from err
            except sdk.CLINotFoundError as err:
                raise ClaudeNotInstalledError(MISSING_PROGRAM) from err
            except sdk.ResultError as err:
                detail = _detail(err.result, err.errors)
                raise _failure(kind, err.api_error_status, detail, pictured) from err
            except sdk.ClaudeSDKError as err:
                raise ClaudeError(f"Claude stopped before answering: {err}") from err
            except Exception as err:
                if not str(err).startswith(_SDK_START_TIMEOUT):
                    raise
                raise TransientGenerationError(SLOW_START) from err

        if result is None and self._stopped:
            raise ClaudeError(STOPPED)
        if result is None:
            raise ClaudeError("Claude ended without a reply.")
        if result.is_error:
            detail = _detail(result.result, result.errors)
            raise _failure(kind, result.api_error_status, detail, pictured)
        raise ClaudeError(NO_ANSWER)


def _sign(message: object) -> Sign | None:
    event = getattr(message, "event", None)
    if isinstance(event, dict):
        part = event.get("delta") or event.get("content_block")
        kind = part.get("type") if isinstance(part, dict) else event.get("type")
        return _SIGNS.get(kind or "")
    if getattr(message, "subtype", None) != "api_retry":
        return None
    status = getattr(message, "data", {}).get("error_status")
    return "unreached" if status is None else "busy" if status in _BUSY_STATUSES else "retrying"


def _detail(text: str | None, errors: list[str] | None) -> str:
    return f"Claude returned an error: {text or '; '.join(errors or []) or NO_REASON}"


def _failure(kind: str | None, status: int | None, detail: str, pictured: bool) -> Exception:
    if kind in _NOT_SIGNED_IN_KINDS or status in _NOT_SIGNED_IN_STATUSES:
        return ClaudeNotSignedInError(NOT_SIGNED_IN)
    if kind in _TRANSIENT_KINDS or status in _TRANSIENT_STATUSES:
        return TransientGenerationError(detail)
    refused = status in _REFUSED_STATUSES or (status is None and kind == _REFUSED_KIND)
    if pictured and refused and kind not in _NOT_ABOUT_THE_REQUEST:
        return PicturesRefusedError(detail)
    return ClaudeError(detail)
