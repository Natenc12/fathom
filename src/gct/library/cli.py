from __future__ import annotations

import argparse
import itertools
import os
import re
import shlex
import sys
from collections.abc import Callable, Collection, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import NoReturn, TextIO, assert_never

from gct.contracts import SPEAKER_NOTES, AskResult, ExampleAsked, Part
from gct.formulas import in_plain_words, masked
from gct.grounder.answer import (
    _LABEL_RE,
    _MAX_LABEL_DIGITS,
    Failed,
    Grounded,
    GrounderState,
    IntegrityFlagged,
    Partial,
    Refusal,
    ReportStage,
)
from gct.ingest.parse import Read
from gct.library import usual
from gct.library.ask import ask, exchange
from gct.library.importer import (
    Imported,
    RefusalReason,
    Refused,
    import_file,
    unless_stopped,
)
from gct.library.store import (
    Document,
    Exchange,
    Library,
    LibraryClass,
    LibraryError,
    MadeUp,
    SavedCitation,
    SavedState,
    barred,
    folder_missing,
    no_permission,
)
from gct.providers.active import CHOICES, CLAUDE, PROVIDERS_ENV, STANDIN
from gct.providers.base import Generation, Message, Stoppable, Telling, TellSign
from gct.providers.claude import INSTALL_HINT, PART_MISSING, ClaudeGeneration, sdk_installed
from gct.providers.standin import StandInGeneration
from gct.sandbox import claude_unrequested, sandbox
from gct.search.combined import NEEDS_THE_MODEL
from gct.text_forms import class_as_read, storable

PROG = "uv run tutor"
LIBRARY_ENV = "GCT_LIBRARY"
DEFAULT_LIBRARY = f"~/{usual.NEW}"
USAGE_MISTAKE = 2
INTERRUPTED = 130
LONGEST_GAP = 160
LONGEST_FIRST_QUESTION = 70
COMMANDS = "add-class, import, ask, conversations, show, list and check"
FETCH_THE_MODEL = "To turn search by meaning on, run: uv run python -m gct.search.model"
COPY_GOES_BY_ITSELF = "If you leave the copy, the Fathom app deletes it once it is two weeks old."
SECOND_LIBRARY = (
    "There are two Fathom libraries on this Mac. Fathom uses {used} and leaves {other} alone. If a "
    "class or a chat seems to be missing, it may be in the second one. Fathom says this each time "
    "it opens, until you rename or move the one you do not need."
)
QUOTES_WHY = (
    "Keep the question in quotes. Without them, a question ending in ? gets 'no matches found' "
    "from Terminal before the tutor runs."
)
_CODE = r"(?s:```.*?```)|`++[^`\n]++`++"
_CODE_OR_NAME = re.compile(rf"{_CODE}|__\w+__")
_POWER = r"[\w)\]}]\*\*(?=[-\u2212]?(?:\.?\d|\())"
_LABEL_REACH = 200
_BOLD = re.compile(
    rf"{_POWER}|\*\*(?=\S)(?P<stars>(?:{_POWER}|(?!\*\*).)++(?=\*\*(?!\w))"
    r"|[^\s*]++|(?<![A-Za-z\d)\]}]\*\*)(?:(?!\*\*).)++(?!\*\*\d))(?<=\S)\*\*"
    r"|(?<!\w)__(?=\S)(?P<underscores>(?:(?!__).)++)(?<=\S)__(?!\w)"
)


def state_heading(state: SavedState) -> str:
    match state:
        case GrounderState.GROUNDED:
            return "answered from your files."
        case GrounderState.PARTIAL:
            return "partly answered from your files; some of the question is not covered."
        case GrounderState.REFUSAL:
            return "not answered, because it was not found in your files for this class."
        case GrounderState.INTEGRITY_FLAGGED:
            return "not shown, because it could not be checked against your files."
        case GrounderState.ERROR:
            return "no answer."
        case MadeUp.MADE_UP:
            return "made up by Claude, not from your files."
        case _:
            assert_never(state)


PROVIDER_LINES = {
    CLAUDE: "Answers come from Claude on this Mac's login.",
    STANDIN: "Answers come from the free stand-in model (GCT_PROVIDERS=standin), which matches "
    "words and does not really read.",
}

EXAMPLES = {
    "": f'{PROG} ask Hydrology "What is base flow?"',
    "add-class": f'{PROG} add-class "Water Science"',
    "list": f"{PROG} list",
    "import": f"{PROG} import Hydrology ~/Downloads/notes.pdf",
    "ask": f'{PROG} ask Hydrology "What is base flow?"',
    "conversations": f"{PROG} conversations Hydrology",
    "show": f"{PROG} show Hydrology 4",
    "check": f"{PROG} check",
}

NEEDS = {
    "": "Say what to do: add-class, import, ask, conversations, show, list or check.",
    "add-class": "Say the name of the class to make.",
    "list": "The list command takes nothing after it.",
    "import": "Say which class, then the file or files to add.",
    "ask": "Say which class to ask, then the question.",
    "conversations": "Say which class's conversations to list.",
    "show": "Say which class, then the number of the conversation to show.",
    "check": "The check command takes nothing after it.",
}

OVERVIEW = f"""\
Your class tutor: ask questions of your own course files and get answers with their sources.

  {PROG} add-class Hydrology                      make a class
  {PROG} import Hydrology ~/Downloads/notes.pdf   add a PDF or PowerPoint to it
  {PROG} ask Hydrology "What is base flow?"       ask it a question (keep the quotes)
  {PROG} conversations Hydrology                  see its past conversations
  {PROG} show Hydrology 4                         see conversation 4 again
  {PROG} list                                     see your classes and their files
  {PROG} check                                    check the library is sound

Keep the question in quotes. Without them, a question ending in ? gets 'no matches found'
from Terminal before the tutor runs.
More about one command: {PROG} ask --help
"""


class _Stop(Exception):
    def __init__(self, message: str, *, window: str | None = None) -> None:
        super().__init__(message)
        self.window = message if window is None else window


class _Usage(Exception):
    def __init__(self, command: str, message: str) -> None:
        super().__init__(message)
        self.command = command


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        raise _Usage(self.prog.removeprefix(PROG).strip(), message)


@dataclass(frozen=True)
class _Place:
    chosen: Path | None
    typed: bool

    @property
    def path(self) -> Path:
        return usual.current() if self.chosen is None else self.chosen

    def settle(self) -> None:
        if self.chosen is None:
            usual.settle()

    @property
    def second_library(self) -> str | None:
        other = usual.left_beside() if self.chosen is None else None
        return None if other is None else SECOND_LIBRARY.format(used=self.path, other=other)


def provider() -> str:
    written = os.environ.get(PROVIDERS_ENV, "").strip()
    choice = written.casefold() or CLAUDE
    if choice not in CHOICES:
        to_claude = (
            f"remove the setting: unset {PROVIDERS_ENV}"
            if sandbox() is None
            else f"use {PROVIDERS_ENV}={CLAUDE}"
        )
        raise _Stop(
            f"{PROVIDERS_ENV} is set to {written!r}, which Fathom does not recognise. "
            f"To get answers from Claude on this Mac's login, {to_claude}. To try Fathom free "
            f"with the stand-in model, which does not really read, use {PROVIDERS_ENV}={STANDIN}."
        )
    unrequested = claude_unrequested() if choice == CLAUDE else None
    if unrequested is not None:
        raise _Stop(
            f"This copy of Fathom runs from the git worktree {unrequested}, so it calls Claude "
            f"only when asked by name; nothing was asked. Set {PROVIDERS_ENV}={STANDIN} to use "
            f"the free stand-in model, or {PROVIDERS_ENV}={CLAUDE} to use Claude on this Mac's "
            "login on purpose."
        )
    return choice


def selected_generator() -> Generation:
    choice = provider()
    if choice == CLAUDE:
        if not sdk_installed():
            raise _Stop(INSTALL_HINT, window=PART_MISSING)
        return ClaudeGeneration()
    return StandInGeneration()


def now() -> datetime:
    return datetime.now(UTC)


def run() -> int:
    return main(sys.argv[1:], generator=selected_generator)


def main(
    argv: Sequence[str],
    *,
    generator: Callable[[], Generation],
    out: TextIO | None = None,
    err: TextIO | None = None,
) -> int:
    out = out or sys.stdout
    err = err or sys.stderr
    if not argv:
        print(OVERVIEW, file=out, end="")
        print(
            f"Your library is {_place(None).path}. To use another, add --library PATH or set "
            f"{LIBRARY_ENV}.",
            file=out,
        )
        try:
            print(PROVIDER_LINES[provider()], file=out)
        except _Stop as exc:
            print(exc, file=out)
        return 0
    try:
        arguments = _parse(argv)
    except _Usage as mistake:
        print(_plain(mistake), file=err)
        print(f"For example: {EXAMPLES[mistake.command]}", file=err)
        return USAGE_MISTAKE
    arguments.library = _place(getattr(arguments, "library", None))
    try:
        arguments.library.settle()
        print(f"Library: {arguments.library.path}", file=out, flush=True)
        if (second := arguments.library.second_library) is not None:
            print(second, file=out, flush=True)
        return arguments.command(arguments, generator, out)
    except (_Stop, LibraryError) as exc:
        print(exc, file=err)
        return 1
    except KeyboardInterrupt:
        print("Stopped.", file=err)
        return INTERRUPTED


def _parse(argv: Sequence[str]) -> argparse.Namespace:
    arguments, extra = _parser().parse_known_args(list(argv))
    if extra:
        raise _Usage(arguments.command_name, "unrecognized arguments: " + " ".join(extra))
    return arguments


def _plain(mistake: _Usage) -> str:
    message = str(mistake)
    if "invalid choice" in message:
        wrong = re.search(r"invalid choice: '([^']*)'", message)
        named = f" called {wrong.group(1)!r}" if wrong else ""
        return (
            f"There is no command{named}. The commands are {COMMANDS}; run {PROG} on its own "
            "to see what each one does."
        )
    if message.startswith("argument --in:"):
        return "Put a conversation's number after --in, like --in 4."
    if message.startswith("argument N:"):
        return "Put a conversation's number after the class name, like 4."
    if message.startswith("the following arguments are required"):
        return NEEDS[mistake.command]
    if "expected one argument" in message:
        return "Put the library's path after --library."
    if message.startswith("unrecognized arguments:"):
        extra = message.removeprefix("unrecognized arguments:").split()
        options = [word for word in extra if word.startswith("-")]
        if options and mistake.command == "ask":
            return f"There is no option {options[0]}; the options are --library PATH and --in N."
        if options:
            return f"There is no option {options[0]}; the only option is --library PATH."
        if mistake.command in ("add-class", "conversations"):
            return "A class name with spaces needs quotes around it."
        if mistake.command in ("list", "check"):
            return NEEDS[mistake.command]
        return f"These words were not expected: {' '.join(extra)}."
    return f"{message[:1].upper()}{message[1:]}."


def _path(text: str) -> Path:
    try:
        return Path(text).expanduser()
    except RuntimeError:
        return Path(text)


def _place(typed: str | None) -> _Place:
    if typed is not None:
        return _Place(_path(typed), typed=True)
    chosen = os.environ.get(LIBRARY_ENV, "").strip()
    return _Place(_path(chosen) if chosen else None, typed=False)


def _add_library_option(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--library",
        metavar="PATH",
        default=argparse.SUPPRESS,
        help=f"use this library file instead of the one {LIBRARY_ENV} names or {DEFAULT_LIBRARY}",
    )


def _parser() -> argparse.ArgumentParser:
    shared = _Parser(add_help=False)
    _add_library_option(shared)
    parser = _Parser(
        prog=PROG,
        description="Your class tutor: ask questions of your own course files.",
        epilog=f"Example: {EXAMPLES['']}",
    )
    _add_library_option(parser)
    parser.set_defaults(command_name="")
    commands = parser.add_subparsers(title="commands", required=True, metavar="COMMAND")

    def command(name: str, summary: str, run: Callable[..., int]) -> argparse.ArgumentParser:
        added = commands.add_parser(
            name,
            parents=[shared],
            help=summary,
            description=f"{summary[0].upper()}{summary[1:]}.",
            epilog=f"Example: {EXAMPLES[name]}",
        )
        added.set_defaults(command_name=name, command=run)
        return added

    add_class = command("add-class", "make a class (and the library, the first time)", _add_class)
    add_class.add_argument(
        "name", metavar="CLASS", help="the class name, in quotes if it has spaces"
    )

    command("list", "list your classes and their files", _list)

    importing = command("import", "add PDF or PowerPoint files to a class", _import)
    importing.add_argument("class_name", metavar="CLASS", help="the class to add them to")
    importing.add_argument(
        "files",
        nargs="+",
        type=_path,
        metavar="FILE",
        help="one or more files; you can drag a file from Finder onto Terminal",
    )

    asking = command("ask", "ask a class a question", _ask)
    asking.add_argument("class_name", metavar="CLASS", help="the class to ask")
    asking.add_argument(
        "question",
        nargs="+",
        metavar="QUESTION",
        help=QUOTES_WHY,
    )
    asking.add_argument(
        "--in",
        dest="conversation",
        type=_number,
        metavar="N",
        default=None,
        help="ask the next question in conversation N instead of starting a new one",
    )

    listing = command("conversations", "list a class's past conversations", _conversations)
    listing.add_argument(
        "class_name", metavar="CLASS", help="the class whose conversations to list"
    )

    showing = command("show", "show a past conversation again", _show)
    showing.add_argument("class_name", metavar="CLASS", help="the class the conversation is in")
    showing.add_argument(
        "number", type=_number, metavar="N", help="the conversation's number, from the list"
    )

    command("check", "check the library is sound", _check)
    return parser


def _number(text: str) -> int:
    if not text.isascii() or not text.isdigit() or int(text) < 1:
        raise argparse.ArgumentTypeError(f"{text!r} is not a conversation number")
    return int(text)


def _refuse_the_place_it_left(place: _Place) -> None:
    if usual.moved_away(place.path):
        gone = f"There is no library at {place.path}. Fathom keeps yours at {usual.new_place()}."
        raise _Stop(
            f"{gone} To use it, leave out --library and {LIBRARY_ENV}.",
            window=f"{gone} To use it, start Fathom without {LIBRARY_ENV}.",
        )


@contextmanager
def _opened(
    place: _Place, out: TextIO, *, new: bool = False, timeout: float = 5.0
) -> Iterator[Library]:
    _refuse_the_place_it_left(place)
    with (
        usual.opened(new=new, timeout=timeout)
        if place.chosen is None
        else Library(place.chosen, timeout=timeout)
    ) as library:
        if library.upgraded is not None:
            print(library.upgraded.message, file=out, flush=True)
            if place.chosen is None:
                print(COPY_GOES_BY_ITSELF, file=out, flush=True)
        yield library


def _no_library(place: _Place) -> str:
    refused = barred(place.path)
    if refused is not None:
        return no_permission(refused)
    gone = f"There is no library at {place.path}"
    if (place.chosen is not None or place.path.is_symlink()) and folder_missing(place.path):
        return (
            f"{gone}, because its folder is missing. If it is on another disk, connect the disk, "
            "then quit Fathom and open it again."
        )
    return f"{gone}. Make a class to start a new one."


@contextmanager
def _existing(place: _Place, out: TextIO, *, timeout: float = 5.0) -> Iterator[Library]:
    if not place.path.exists():
        _refuse_the_place_it_left(place)
        raise _Stop(
            f"There is no library at {place.path}. Check the path, or make a new library with:\n"
            f"  {_command('add-class', place, 'CLASS')}",
            window=_no_library(place),
        )
    with _opened(place, out, timeout=timeout) as library:
        yield library


def _command(name: str, place: _Place, *rest: str) -> str:
    library = ["--library", str(place.path)] if place.typed else []
    return shlex.join([*PROG.split(), name, *library, *rest])


def _class(
    library: Library, place: _Place, name: str, same: Callable[[str], str] = str.casefold
) -> LibraryClass:
    classes = library.list_classes()
    wanted = name.strip()
    for matches in (
        [found for found in classes if found.name == wanted],
        [found for found in classes if same(found.name) == same(wanted)],
    ):
        if len(matches) == 1:
            return matches[0]
    gone = f"The class {wanted} no longer exists. It may have been renamed or deleted."
    if not classes:
        raise _Stop(
            f"There is no class called {name!r}; this library has no classes yet. Make one with:\n"
            f"  {_command('add-class', place, name)}",
            window=gone,
        )
    names = ", ".join(found.name for found in classes)
    alike = [found.name for found in classes if same(found.name) == same(wanted)]
    if len(alike) > 1:
        raise _Stop(
            f"More than one class matches {name!r}: {', '.join(alike)}. Copy the one you mean "
            "from this list."
        )
    message = f"There is no class called {name!r} in this library. Its classes are: {names}."
    prefix = f"{same(wanted)} "
    spaced = [found for found in classes if same(found.name).startswith(prefix)]
    if spaced:
        message += f'\nA class name with spaces needs quotes around it, like "{spaced[0].name}".'
    raise _Stop(message, window=gone)


def _unit(filename: str) -> str:
    return "slide" if Path(filename).suffix.lower() == ".pptx" else "page"


def _units(filename: str, count: int) -> str:
    return f"{count:,} {_unit(filename)}{'' if count == 1 else 's'}"


def _add_class(arguments: argparse.Namespace, _: Callable[[], Generation], out: TextIO) -> int:
    place = arguments.library
    new = not place.path.exists()
    with _opened(place, out, new=new) as library:
        made = _new_class(library, arguments.name)
    if new:
        print("This is a new library; it was made just now.", file=out)
    print(f"Made the class {made.name}. Add files to it with:", file=out)
    print(f"  {_command('import', place, made.name, 'FILE')}", file=out)
    return 0


def _refuse_a_name_that_reads_the_same(others: list[LibraryClass], wanted: str) -> None:
    for found in [] if wanted in {each.name for each in others} else others:
        if class_as_read(found.name) == class_as_read(wanted):
            raise _Stop(
                f"There is already a class called {found.name!r}, which reads the same as this "
                "name. Choose another name."
            )


def _new_class(library: Library, name: str) -> LibraryClass:
    _refuse_a_name_that_reads_the_same(library.list_classes(), name.strip())
    return library.create_class(name)


def _list(arguments: argparse.Namespace, _: Callable[[], Generation], out: TextIO) -> int:
    with _existing(arguments.library, out) as library:
        classes = [(found, library.list_documents(found.id)) for found in library.list_classes()]
    if not classes:
        print("This library has no classes yet. Make one with:", file=out)
        print(f"  {_command('add-class', arguments.library, 'CLASS')}", file=out)
    for found, documents in classes:
        print(found.name, file=out)
        for document in documents:
            print(
                f"  {document.filename} ({_units(document.filename, document.page_count)})",
                file=out,
            )
        if not documents:
            print("  (no files yet)", file=out)
    return 0


def _import(arguments: argparse.Namespace, _: Callable[[], Generation], out: TextIO) -> int:
    refused = 0
    with _existing(arguments.library, out) as library:
        target = _class(library, arguments.library, arguments.class_name, class_as_read)
        for file in arguments.files:
            imported, message = _import_one(library, target, file)[:2]
            refused += not imported
            print(message, file=out)
    if refused < len(arguments.files):
        print("Ask the class a question with:", file=out)
        print(f"  {_command('ask', arguments.library, target.name, 'QUESTION')}", file=out)
    return 1 if refused else 0


def _no_typed_file(file: Path) -> str:
    return (
        f"There is no file at {file}. Check the file's name and folder, then try again; you "
        "can drag the file from Finder onto Terminal to type its path."
    )


def _import_one(
    library: Library,
    target: LibraryClass,
    file: Path,
    read: Read | None = None,
    missing: Callable[[Path], str] = _no_typed_file,
    stop: Callable[[], None] | None = None,
    incomplete: Callable[[str], str] | None = None,
    added: Callable[[str, bool, str | None], None] | None = None,
    ready: Callable[[float], None] | None = None,
    deleted: Callable[[str], Document | None] | None = None,
) -> tuple[bool, str, str | None]:
    if unless_stopped(file.is_dir, stop):
        return (
            False,
            f"{file} is a folder, not a file. Add the PDF or PowerPoint files inside it instead.",
            None,
        )
    if not unless_stopped(file.exists, stop):
        return False, missing(file), None
    outcome = import_file(
        library, target.id, file, read=read, stop=stop, ready=ready, deleted=deleted
    )
    if (
        incomplete is not None
        and isinstance(outcome, Refused)
        and outcome.reason is RefusalReason.INSTALL_INCOMPLETE
    ):
        return False, incomplete(file.name), None
    if not isinstance(outcome, Imported) or outcome.already_in_class:
        return isinstance(outcome, Imported), outcome.message, None
    saved = outcome.document
    if added is not None:
        unread = outcome.unreadable or outcome.cut_short or outcome.unread_equations
        partly = bool(outcome.unsearchable or unread)
        added(saved.id, partly, outcome.name_taken_by)
    return True, outcome.message, _units(saved.filename, saved.page_count)


def _ask(arguments: argparse.Namespace, generator: Callable[[], Generation], out: TextIO) -> int:
    question = storable(" ".join(arguments.question)).strip()
    with _existing(arguments.library, out) as library:
        target = _class(library, arguments.library, arguments.class_name, class_as_read)
        asked, model = _asked(
            library,
            arguments.library,
            target,
            question,
            arguments.conversation,
            lambda: _Watched(generator()),
        )
        result = asked.result
        match result:
            case Failed():
                _print_failure(asked, result, model, out)
                return 1
            case Grounded() | Partial() | Refusal() | IntegrityFlagged():
                pass
            case _:
                assert_never(result)
        saved = exchange(asked, question, model.answered_by, now())
        try:
            number = library.save_exchange(target.id, saved, conversation=arguments.conversation)
        except LibraryError:
            _print_answer(saved, asked.notice, out)
            raise
    _print_answer(saved, asked.notice, out)
    print(f"\n{_follow_up(arguments.library, target, number)}", file=out)
    return 0


def _earlier(
    library: Library,
    place: _Place,
    target: LibraryClass,
    question: str,
    conversation: int | None,
) -> list[Exchange]:
    if not re.search(r"[^\W_]", question):
        raise _Stop(
            "Type a question after the class name, for example:\n"
            f"  {_command('ask', place, target.name, 'What is base flow?')}",
            window="Type a question with words in it.",
        )
    if not library.list_documents(target.id):
        nothing = f"The class {target.name} has no files yet, so there is nothing to answer from."
        raise _Stop(
            f"{nothing} Add one with:\n  {_command('import', place, target.name, 'FILE')}",
            window=f"{nothing} Add a PDF or PowerPoint file to it first.",
        )
    if conversation is None:
        return []
    _refuse_unknown_conversation(library, place, target, conversation)
    return library.conversation(target.id, conversation)


def _asked(
    library: Library,
    place: _Place,
    target: LibraryClass,
    question: str,
    conversation: int | None,
    watched: Callable[[], _Watched],
    on_stage: ReportStage | None = None,
    document_ids: Collection[str] | None = None,
    stop: Callable[[], None] | None = None,
) -> tuple[AskResult, _Watched]:
    earlier = _earlier(library, place, target, question, conversation)
    model = watched()
    return (
        ask(
            library,
            target.id,
            question,
            generator=model,
            earlier=earlier,
            document_ids=document_ids,
            on_stage=on_stage,
            stop=stop,
        ),
        model,
    )


def _follow_up(place: _Place, target: LibraryClass, number: int) -> str:
    command = _command("ask", place, target.name, "--in", str(number))
    return f'Conversation {number}. To ask a follow-up: {command} "..."'


def _refuse_unknown_conversation(
    library: Library, place: _Place, target: LibraryClass, number: int
) -> None:
    numbers = {found.number for found in library.list_conversations(target.id)}
    if number in numbers:
        return
    gone = (
        f"This chat is no longer in {target.name}. It may have been deleted or moved to another "
        "class."
    )
    if not numbers:
        raise _Stop(
            f"There is no conversation {number} in {target.name}; it has no conversations yet. "
            f"Start one with:\n  {_command('ask', place, target.name, 'QUESTION')}",
            window=gone,
        )
    raise _Stop(
        f"There is no conversation {number} in {target.name}. See its conversations with:\n"
        f"  {_command('conversations', place, target.name)}",
        window=gone,
    )


def _print_understood(understood_as: str | None, out: TextIO) -> None:
    if understood_as is not None:
        print(f"Understood as: {understood_as}", file=out)


def _with_fetch(notice: str) -> str:
    return f"{notice} {FETCH_THE_MODEL}" if notice in NEEDS_THE_MODEL else notice


def _print_failure(
    asked: AskResult | ExampleAsked,
    failed: Failed,
    model: _Watched,
    out: TextIO,
) -> None:
    if asked.understood_as is not None:
        print("", file=out)
        _print_understood(asked.understood_as, out)
    print(f"\n{failed.state.value}: {state_heading(failed.state)}", file=out)
    failure = failed.error.message if model.failure is None else str(model.failure)
    print(f"\n{failure}", file=out)
    if asked.notice:
        print(f"\n{_with_fetch(asked.notice)}", file=out)


def _print_answer(saved: Exchange, notice: str | None, out: TextIO) -> None:
    if saved.understood_as is not None:
        print("", file=out)
        _print_understood(saved.understood_as, out)
    _print_exchange(saved, out)
    if notice:
        print(f"\n{_with_fetch(notice)}", file=out)


def _made_up(saved: Exchange) -> bool:
    return saved.state is MadeUp.MADE_UP


def _as_shown(saved: Exchange) -> Exchange:
    if saved.state is not GrounderState.INTEGRITY_FLAGGED:
        return saved
    return replace(saved, answer=None, citations=(), gaps=(), example=None)


def _print_exchange(saved: Exchange, out: TextIO) -> None:
    saved = _as_shown(saved)
    if _made_up(saved):
        print(f"\nMADE UP: {state_heading(saved.state)}", file=out)
    else:
        print(f"\n{saved.state.value}: {state_heading(saved.state)}", file=out)
    if saved.nothing_matched:
        print("\nNothing in your files for this class matched this question.", file=out)
        return
    shown = _shown(saved)
    prose = _example_text(saved, shown) if saved.example is not None else shown.prose
    if prose:
        print(f"\n{_in_plain_words(prose)}", file=out)
    if saved.unchecked_because:
        print("\nWhy it could not be checked:", file=out)
        for reason in saved.unchecked_because:
            print(f"  {reason}", file=out)
    if shown.places:
        print("\nSources:", file=out)
        for (file, page_or_slide, part), cited in shown.places.items():
            listed = ", ".join(str(number) for number in cited)
            label = " · speaker notes" if part == SPEAKER_NOTES else ""
            print(f"  [{listed}] {file}, {_unit(file)} {page_or_slide}{label}", file=out)
    if saved.gaps:
        print("\nNot covered by your files:", file=out)
        for gap in saved.gaps:
            print(f"  {_shortened(in_plain_words(gap))}", file=out)
    print(f"\nAnswered by {saved.answered_by}.", file=out)


@dataclass(frozen=True)
class _Shown:
    prose: str
    citations: list[tuple[int, SavedCitation]]
    places: dict[tuple[str, int, Part | None], list[int]]


def _example_text(saved: Exchange, shown: _Shown) -> str:
    numbers = {each.label: number for number, each in shown.citations}
    problem, *steps, answer = [
        _printable(text, numbers)
        + "".join(f" [{numbers[label]}]" for label in labels if label in numbers)
        for text, labels in saved.example_parts()
    ]
    numbered = [f"Step {number}. {step}" for number, step in enumerate(steps, start=1)]
    return "\n\n".join([problem, *numbered, f"Answer: {answer}"])


def _shown(saved: Exchange) -> _Shown:
    prose = saved.answer or ""
    sources = {citation.label: citation for citation in saved.citations}
    numbers = _numbers(prose, sources)
    citations = [(number, sources[label]) for label, number in numbers.items()]
    places: dict[tuple[str, int, Part | None], list[int]] = {}
    for number, citation in citations:
        key = citation.file, citation.page_or_slide, citation.part
        places.setdefault(key, []).append(number)
    return _Shown(_printable(prose, numbers).strip() if prose else "", citations, places)


def _label(found: re.Match[str]) -> str | None:
    digits = found["ordinal"]
    return f"S{int(digits)}" if len(digits) <= _MAX_LABEL_DIGITS else None


def _numbers(prose: str, sources: dict[str, SavedCitation]) -> dict[str, int]:
    written = [label for found in _LABEL_RE.finditer(prose) if (label := _label(found))]
    cited = [label for label in dict.fromkeys([*written, *sources]) if label in sources]
    return {label: number for number, label in enumerate(cited, start=1)}


def _edited(text: str, edits: Sequence[tuple[int, int, str]]) -> str:
    pieces, at = [], 0
    for start, end, new in sorted(edits):
        pieces += [text[at:start], new]
        at = end
    return "".join(pieces) + text[at:]


def _makes_a_label(
    prose: str, taken_out: Sequence[tuple[int, int, str]], marks: Sequence[tuple[int, int, str]]
) -> bool:
    first, last = max(0, marks[0][0] - _LABEL_REACH), marks[-1][1] + _LABEL_REACH
    near = list(itertools.takewhile(lambda edit: edit[0] >= first, reversed(taken_out)))
    before, after = (
        _edited(prose[first:last], [(start - first, end - first, new) for start, end, new in edits])
        for edits in (near, [*near, *marks])
    )
    return len(_LABEL_RE.findall(after)) != len(_LABEL_RE.findall(before))


def _printable(prose: str, numbers: dict[str, int]) -> str:
    unbolded: list[tuple[int, int, str]] = []
    for found in _BOLD.finditer(masked(_CODE_OR_NAME.sub(lambda kept: "x" * len(kept[0]), prose))):
        if found.lastgroup is None:
            continue
        start, end = found.span(found.lastgroup)
        marks = [(found.start(), start, ""), (end, found.end(), "")]
        if not _makes_a_label(prose, unbolded, marks):
            unbolded += marks
    renumbered = [
        (found.start(), found.end(), f"[{numbers[label]}]")
        for found in _LABEL_RE.finditer(prose)
        if (label := _label(found)) in numbers
    ]
    return _edited(prose, [*unbolded, *renumbered])


def _in_plain_words(prose: str) -> str:
    pieces = re.split(f"({_CODE})", prose)
    return "".join(piece if at % 2 else in_plain_words(piece) for at, piece in enumerate(pieces))


def _shortened(text: str, longest: int = LONGEST_GAP) -> str:
    text = " ".join(text.split())
    if len(text) <= longest:
        return text
    return f"{text[: longest - 1].rstrip()}…"


def _day(moment: datetime) -> str:
    return moment.astimezone().date().isoformat()


def _questions(count: int) -> str:
    return f"{count} question{'' if count == 1 else 's'}"


def _conversations(arguments: argparse.Namespace, _: Callable[[], Generation], out: TextIO) -> int:
    with _existing(arguments.library, out) as library:
        target = _class(library, arguments.library, arguments.class_name, class_as_read)
        found = library.list_conversations(target.id)
    if not found:
        print(f"{target.name} has no conversations yet. Start one with:", file=out)
        print(f"  {_command('ask', arguments.library, target.name, 'QUESTION')}", file=out)
        return 0
    print(f"Conversations in {target.name}:", file=out)
    for each in found:
        first = _shortened(each.first_question, LONGEST_FIRST_QUESTION)
        print(
            f"  {each.number}. {_day(each.started_at)}, {_questions(each.questions)}: {first}",
            file=out,
        )
    print("See one again with:", file=out)
    print(f"  {_command('show', arguments.library, target.name, 'N')}", file=out)
    return 0


def _show(arguments: argparse.Namespace, _: Callable[[], Generation], out: TextIO) -> int:
    with _existing(arguments.library, out) as library:
        target = _class(library, arguments.library, arguments.class_name, class_as_read)
        _refuse_unknown_conversation(library, arguments.library, target, arguments.number)
        exchanges = library.conversation(target.id, arguments.number)
    print(
        f"Conversation {arguments.number} in {target.name}, started {_day(exchanges[0].asked_at)}.",
        file=out,
    )
    for position, saved in enumerate(exchanges, start=1):
        print(f"\nQuestion {position}: {saved.question}", file=out)
        _print_understood(saved.understood_as, out)
        _print_exchange(saved, out)
    print(f"\n{_follow_up(arguments.library, target, arguments.number)}", file=out)
    return 0


def _check(arguments: argparse.Namespace, _: Callable[[], Generation], out: TextIO) -> int:
    with _existing(arguments.library, out) as library:
        problems = library.check()
    if not problems:
        print("The library is in good order.", file=out)
        return 0
    print("The library has problems:", file=out)
    for problem in problems:
        print(f"  {problem}", file=out)
    return 1


class _Stopped(Exception):
    pass


class _Watched:
    def __init__(self, inner: Generation) -> None:
        self._inner = inner
        self._stopped = False
        self.failure: Exception | None = None

    def stop(self) -> None:
        self._stopped = True
        if isinstance(self._inner, Stoppable):
            self._inner.stop()

    def tell(self, tell_sign: TellSign) -> None:
        if isinstance(self._inner, Telling):
            self._inner.tell(tell_sign)

    @property
    def model_id(self) -> str:
        return self._inner.model_id

    @property
    def answered_by(self) -> str:
        if isinstance(self._inner, ClaudeGeneration):
            return f"Claude on this Mac's login ({self.model_id})"
        if isinstance(self._inner, StandInGeneration):
            return f"the free stand-in model ({self.model_id}), which does not really read"
        return self.model_id

    def generate(self, messages: Sequence[Message]) -> str:
        self.failure = None
        try:
            if self._stopped:
                raise _Stopped
            return self._inner.generate(messages)
        except Exception as exc:
            self.failure = exc
            raise
