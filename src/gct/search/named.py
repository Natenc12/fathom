from __future__ import annotations

import re
from collections.abc import Collection, Iterable, Iterator, Sequence
from dataclasses import dataclass
from enum import IntEnum

from gct.ingest.parse import is_slide_deck
from gct.search.keyword import _STOP_WORDS
from gct.search.pages import _folded
from gct.search.passages import ClassFile

MOST_FILES_FOR_WORDS = 3
MOST_PAGES_LISTED = 3
MOST_IN_A_RANGE = 20
MOST_LETTERS = 5000

_SPELLED = {
    word: number
    for number, word in enumerate(
        """
        one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen
        sixteen seventeen eighteen nineteen
        """.split(),
        start=1,
    )
}
_KINDS = {
    "lecture": "lecture lectures lec lecs lect l",
    "chapter": "chapter chapters chap chaps ch",
    "week": "week weeks wk",
    "unit": "unit units",
    "module": "module modules",
    "lesson": "lesson lessons",
    "homework": "homework homeworks hw",
    "assignment": "assignment assignments",
    "problem set": r"problem[\s_-]*set problem[\s_-]*sets pset psets ps",
    "lab": "lab labs",
    "tutorial": "tutorial tutorials tut",
    "worksheet": "worksheet worksheets",
    "handout": "handout handouts",
    "quiz": "quiz quizzes",
    "exam": "exam exams",
    "midterm": "midterm midterms",
}
_KINDS_BESIDE_A_PAGE = {
    "section": "section sections sec",
    "part": "part parts pt",
    "topic": "topic topics",
    "class": "class classes",
    "session": "session sessions",
    "day": "day days",
    "reading": "reading readings",
    "volume": "volume volumes vol",
}
_KIND_OF = {
    re.sub(r"\[.*?\]\*", "", word): kind
    for kind, words in (_KINDS | _KINDS_BESIDE_A_PAGE).items()
    for word in words.split()
}
_SHORTENED = frozenset("l lec lecs lect chap chaps ch wk hw pset psets ps tut sec pt vol".split())
_ALWAYS_A_FILE = frozenset(("syllabus", "textbook"))
_WORDS_FOR_FILES = frozenset(
    "deck document file handout lecture notes pdf powerpoint ppt pptx presentation slides".split()
)
_COMMON = (
    _WORDS_FOR_FILES
    | _KIND_OF.keys()
    | frozenset(
        """
        answer answers book course example examples final guide intro introduction key material
        mean note outline overview paper practice problem problems project question questions read
        reader report review slide solution solutions study summary test work worked
        """.split()
    )
)


def _any_of(words: Iterable[str]) -> str:
    return "|".join(sorted(words, key=len, reverse=True))


_KIND_WORDS = _any_of(
    word for words in (_KINDS | _KINDS_BESIDE_A_PAGE).values() for word in words.split()
)
_SPELLED_NUMBER = rf"(?P<spelled>{_any_of(_SPELLED)})(?!\w|\s+(?:hundred|thousand))"
_NUMBER_SIGN = r"(?:#|no\.?|nr\.?|number)"
_WHOLE_NUMBER = r"\d{1,6}(?![\w%]|\.\d|,\d{3}(?!\d))"
_PAGE = re.compile(
    rf"(?<![^\W\d_])(?:(?P<word>slides?|pages?|pgs?|pp)\.?[\s_-]*{_NUMBER_SIGN}?"
    rf"(?:\s*(?P<number>{_WHOLE_NUMBER})|\s+{_SPELLED_NUMBER})"
    rf"|(?P<letter>p\.\s*|p\s?|s)(?!0)(?P<short>{_WHOLE_NUMBER}))"
)
_DASH = r"[-\u2010-\u2015\u2212]"
_TO = r"\s+(?:to|through|thru)\s+"
_AND = r"\s+(?:and|or|&)\s+"


def _then(to: str, also: str) -> re.Pattern[str]:
    return re.compile(
        rf"(?:(?P<to>{to})|{also})"
        rf"(?:(?P<number>{_WHOLE_NUMBER})|{_SPELLED_NUMBER})"
    )


_THEN = _then(f"{_DASH}|{_TO}", _AND)
_IN_A_LIST = _then(rf"\s*{_DASH}\s*|{_TO}", rf"\s*,\s*(?:(?:and|or|&)\s+)?|{_AND}")
_PART = r"(?P<part>[.-]\d{1,3}(?!\d)|[a-z](?![^\W_]))?"
_KIND_NUMBER = re.compile(
    rf"(?<![^\W\d_])(?P<kind>{_KIND_WORDS})(?P<dot>\.?)"
    rf"(?P<gap>[\s_-]*(?:(?:notes?|{_NUMBER_SIGN})[\s_-]*)?)"
    rf"(?:(?P<number>\d{{1,4}})(?!\d|[^\W\d_]{{2}}|%){_PART}|{_SPELLED_NUMBER})"
    r"(?!\s+(?:second|minute|hour|day|week|month|year|time)s\b)"
)
_KIND_NUMBER_IN_NAME = re.compile(
    rf"(?<![^\W\d_])(?P<kind>{_KIND_WORDS})[\W_]*"
    rf"(?:(?:notes?|slides?|decks?|handouts?|exams?|{_NUMBER_SIGN})[\W_]*)*"
    rf"(?:(?P<number>\d{{1,4}})(?!\d){_PART}|(?P<spelled>{_any_of(_SPELLED)})(?![^\W_]))"
)
_NUMBER_FIRST = re.compile(
    r"[\W_]*(?:(?:class|deck|notes?|presentation|session|slides?|topic)[\W_]*)?"
    r"(\d{1,3})(?!\d|[.-]\d)"
)
_ENDING = re.compile(r"\.(?P<ending>pdf|pptx?)(?!\w)")
_LETTERS_AFTER_A_NUMBER = re.compile(r"(?<=\d)(?=[^\W\d_]{2})")
_CAPITAL_AFTER_SMALL = re.compile(r"(?<=[a-z])(?=[A-Z])")
_COURSE_CODE = re.compile(r"(?<![^\W\d_])([a-z]{2,5})[\s_-]*\d{3,4}(?!\d)")
_WORD = re.compile(r"\d+|[^\W\d_]+")
_NEXT_WORD = re.compile(r"[\s_:(\"'\u201c\u2018-]*(\d+|[^\W\d_]+)")
_PUNCTUATION = r"[\s,:;(\"'\u2018-\u201d\u2010-\u2015-]*"
_WHOSE = r"(?:the|this|that|my|our|your|his|her|their)\s+"
_QUOTE = r"[\"'\u201c\u2018(]*"
_OF_A_FILE = re.compile(rf"\s*,?\s*(?:of|in|from|for|on|at)\s+(?:{_WHOSE})?{_QUOTE}")
_OF_THE = re.compile(rf"\s*,?\s*(?:of|from)\s+{_WHOSE}{_QUOTE}")
_OF = re.compile(rf"\s*,?\s*(?:(?:of|from)\s+|in\s+{_WHOSE}){_QUOTE}")
_BESIDE = re.compile(_PUNCTUATION)
_BEFORE_A_PAGE = re.compile(rf"(?:['\u2019]s)?{_PUNCTUATION}(?:(?:on|at)\s+)?")
_PART_OF = re.compile(rf"(?:['\u2019]s)?[\s,:(-]*(?:(?:of|in|from|for)\s+)?(?:{_WHOSE})?")
_AND_ALSO = re.compile(r"\s*(?:,|&|,?\s*(?:and|or|to|vs\.?|versus|with))\s*")


class _Counts(IntEnum):
    BESIDE_A_PAGE = 0
    WITH_A_PAGE = 1
    ALONE = 2


@dataclass(frozen=True)
class _File:
    listed: ClassFile
    name: str
    words: tuple[str, ...]
    vocabulary: frozenset[str]
    about: frozenset[str]
    codes: frozenset[str]
    numbered: frozenset[tuple[str, int, str]]
    first_number: int | None

    @property
    def deck(self) -> bool:
        return is_slide_deck(self.listed.filename)


@dataclass(frozen=True)
class _Mention:
    start: int
    end: int
    kind: str
    files: tuple[_File, ...]
    counts: _Counts = _Counts.ALONE
    known: bool = True


@dataclass(frozen=True)
class _Pages:
    start: int
    end: int
    spans: tuple[tuple[int, int], ...]
    deck: bool
    sure: bool


@dataclass(frozen=True)
class Named:
    pages: tuple[tuple[ClassFile, int], ...] = ()
    files: tuple[ClassFile, ...] = ()
    past_the_end: tuple[tuple[ClassFile, int], ...] = ()


def may_name_a_file_or_page(question: str) -> bool:
    if len(question) > MOST_LETTERS:
        return False
    text = _on_one_line(question)
    return any(each.search(text) for each in (_PAGE, _KIND_NUMBER, _ENDING)) or any(
        word in _ALWAYS_A_FILE for word in _WORD.findall(text)
    )


def named(question: str, listed: Sequence[ClassFile], picked: Collection[str] | None) -> Named:
    text = _on_one_line(question)
    asked = list(_pages_asked(text))
    for each in asked:
        text = f"{text[: each.start]}{'\0' * (each.end - each.start)}{text[each.end :]}"
    files = [_file(each) for each in listed]
    reach = [each for each in files if picked is None or each.listed.id in picked]
    mentions = _mentions(text, files)
    owners = _owners(text, asked, mentions, files, reach)

    pages: list[tuple[ClassFile, int]] = []
    past_the_end: list[tuple[ClassFile, int]] = []
    for each, (_, owned) in zip(asked, owners, strict=True):
        of_its_type = [file for file in owned if file.deck is each.deck]
        here = [file.listed for file in _once([*of_its_type, *owned]) if file in reach]
        longest = max((file.pages for file in here), default=0)
        for first, last in each.spans:
            there = [
                (file, number)
                for number in range(max(first, 1), min(last, longest) + 1)
                for file in here
                if number <= file.pages
            ]
            pages += there
            if not there and first and each.sure:
                past_the_end += [(file, first) for file in here]
    with_a_page = {file for _, owned in owners for file in owned}
    alone = [
        file.listed
        for mention in mentions
        if mention.counts is _Counts.ALONE
        for file in mention.files
        if file in reach and file not in with_a_page
    ]
    return Named(_once(pages), _once(alone), _once(past_the_end))


def _on_one_line(question: str) -> str:
    return " ".join(_folded(question).split())


def _once[Each](given: Iterable[Each]) -> tuple[Each, ...]:
    return tuple(dict.fromkeys(given))


def _pages_asked(text: str) -> Iterator[_Pages]:
    at = 0
    while found := _PAGE.search(text, at):
        word = found["word"] or found["letter"].strip()
        first = _number(found["number"] or found["spelled"] or found["short"])
        spans, at = _spans(text, found.end(), first, several=_several(word))
        yield _Pages(found.start(), at, spans, word.startswith("s"), len(word) > 1)


def _spans(
    text: str, at: int, first: int, *, several: bool
) -> tuple[tuple[tuple[int, int], ...], int]:
    then = _IN_A_LIST if several else _THEN
    spans = [(first, first)]
    while more := then.match(text, at):
        number, at = _number(more["number"] or more["spelled"]), more.end()
        if more["to"]:
            spans[-1] = (spans[-1][0], max(spans[-1][0], number))
        else:
            spans.append((number, number))
    return tuple(spans), at


def _several(word: str) -> bool:
    return word == "pp" or (len(word) > 2 and word.endswith("s") and word != "class")


def _number(written: str) -> int:
    return _SPELLED.get(written) or int(written)


def _plain(word: str) -> str:
    return str(int(word)) if word.isdecimal() else word


def _words(text: str) -> tuple[str, ...]:
    return tuple(_plain(word) for word in _WORD.findall(text))


def _file(listed: ClassFile) -> _File:
    stem = re.sub(r"\.(?:pdf|pptx?)$", "", listed.filename, flags=re.IGNORECASE)
    name, apart = (
        _LETTERS_AFTER_A_NUMBER.sub(" ", _folded(each))
        for each in (stem, _CAPITAL_AFTER_SMALL.sub(" ", stem))
    )
    codes = frozenset(_COURSE_CODE.findall(name))
    vocabulary = frozenset((*_words(name), *_words(apart)))
    first = _NUMBER_FIRST.match(name)
    return _File(
        listed,
        _folded(listed.filename),
        _words(name),
        vocabulary,
        frozenset(each for each in vocabulary - codes if _says_what_it_is_about(each)),
        codes,
        frozenset((*_numbered(name), *_numbered(apart))),
        int(first[1]) if first else None,
    )


def _is_a_word(word: str) -> bool:
    return not word.isdecimal() and word not in _STOP_WORDS


def _says_what_it_is_about(word: str) -> bool:
    return _is_a_word(word) and word not in _COMMON


def _numbered(name: str) -> Iterator[tuple[str, int, str]]:
    at = 0
    while found := _KIND_NUMBER_IN_NAME.search(name, at):
        number = _number(found["number"] or found["spelled"])
        yield _kind(found["kind"]), number, _part(found["part"])
        at = found.start() + 1


def _kind(written: str) -> str:
    return _KIND_OF[re.sub(r"[\s_-]", "", written)]


def _part(written: str | None) -> str:
    return (written or "").lstrip(".-0")


def _mentions(text: str, files: Sequence[_File]) -> list[_Mention]:
    found: list[_Mention] = []
    with_an_ending = list(_with_an_ending(text, files))
    for each in (
        *(each for each in with_an_ending if each.files),
        *_with_a_number(text, files),
        *_always_a_file(text, files),
        *(each for each in with_an_ending if not each.files),
    ):
        if all(each.end <= other.start or other.end <= each.start for other in found):
            found.append(each)
    joined: list[_Mention] = []
    for each in sorted(found, key=lambda each: each.start):
        if joined and joined[-1].kind != each.kind:
            last = joined[-1]
            if _PART_OF.fullmatch(text, last.end, each.start):
                joined[-1] = _both(last, each)
                continue
        joined.append(each)
    return joined


def _both(one: _Mention, other: _Mention) -> _Mention:
    if one.known and other.known:
        files = tuple(each for each in one.files if each in other.files)
    else:
        files = one.files or other.files
    return _Mention(
        one.start,
        other.end,
        other.kind,
        files,
        max(one.counts, other.counts),
        one.known or other.known,
    )


def _with_an_ending(text: str, files: Sequence[_File]) -> Iterator[_Mention]:
    for ending in _ENDING.finditer(text):
        before = list(_WORD.finditer(text, 0, ending.start()))
        if not before:
            continue
        alike = [(_same_at_the_end(before, each.words), each) for each in files]
        most = max((same for same, _ in alike), default=0)
        fits = [each for same, each in alike if same == most > 0]
        fits = [each for each in fits if len(each.words) == most] or fits
        fits = [each for each in fits if each.name.endswith(ending[0])] or fits
        yield _Mention(before[-max(most, 1)].start(), ending.end(), "file", tuple(fits))


def _same_at_the_end(written: Sequence[re.Match[str]], words: Sequence[str]) -> int:
    same = 0
    for one, other in zip(reversed(written), reversed(words), strict=False):
        if _plain(one[0]) != other:
            break
        same += 1
    whole = same == len(words)
    return same if whole or not all(map(str.isdecimal, words[len(words) - same :])) else 0


def _always_a_file(text: str, files: Sequence[_File]) -> Iterator[_Mention]:
    for found in _WORD.finditer(text):
        if found[0] in _ALWAYS_A_FILE:
            fits = tuple(each for each in files if found[0] in each.vocabulary)
            if fits or found[0] == "syllabus":
                yield _Mention(found.start(), found.end(), "file", fits)


def _with_a_number(text: str, files: Sequence[_File]) -> Iterator[_Mention]:
    for found in _KIND_NUMBER.finditer(text):
        written, kind = re.sub(r"[\s_-]", "", found["kind"]), _kind(found["kind"])
        if found["dot"] and written not in _SHORTENED:
            continue
        glued = not found["gap"] and not found["dot"] and found["number"]
        if kind in _KINDS_BESIDE_A_PAGE or written == "l" or (written == "ch" and glued):
            counts = _Counts.BESIDE_A_PAGE
        else:
            counts = _Counts.WITH_A_PAGE if found["spelled"] else _Counts.ALONE
        first, part, end = _number(found["number"] or found["spelled"]), found["part"], found.end()
        if part and part.startswith("-") and _several(written):
            part, end = "", found.end("number")
        spans, end = _spans(text, end, first, several=_several(written))
        fits = _once(
            each
            for at, (low, high) in enumerate(spans)
            for number in range(low, min(high, low + MOST_IN_A_RANGE) + 1)
            for each in _called(files, kind, number, _part(part) if at == 0 else "")
        )
        if fits:
            fits, end = _narrowed(text, end, fits)
        elif counts is _Counts.BESIDE_A_PAGE:
            continue
        known = any(kind == each for file in files for each, _, _ in file.numbered)
        yield _Mention(found.start(), end, kind, fits, counts, known or bool(fits))


def _called(files: Sequence[_File], kind: str, number: int, part: str) -> list[_File]:
    parts = [
        (file, its_part)
        for file in sorted(files, key=lambda each: len(each.words))
        for its_kind, its_number, its_part in file.numbered
        if (its_kind, its_number) == (kind, number)
    ]
    if part:
        same = [file for file, its_part in parts if its_part == part]
        return same or [file for file, its_part in parts if not its_part]
    if parts or kind != "lecture" or any(kind == each for f in files for each, _, _ in f.numbered):
        return [file for file, _ in parts]
    return [file for file in files if file.first_number == number]


def _narrowed(text: str, at: int, fits: tuple[_File, ...]) -> tuple[tuple[_File, ...], int]:
    while True:
        if ending := _ENDING.match(text, at):
            at = ending.end()
        word = _NEXT_WORD.match(text, at)
        if word is None or word[1].isdecimal() or word[1] in _STOP_WORDS:
            return fits, at
        if _KIND_NUMBER.match(text, word.start(1)):
            return fits, at
        with_it = tuple(each for each in fits if word[1] in each.vocabulary)
        if not with_it and word[1] not in _WORDS_FOR_FILES:
            return fits, at
        fits, at = with_it or fits, word.end()


type _Owner = tuple[int | None, tuple[_File, ...]]
_NO_FILE: _Owner = (None, ())


def _owners(
    text: str,
    asked: Sequence[_Pages],
    mentions: Sequence[_Mention],
    files: Sequence[_File],
    reach: Sequence[_File],
) -> list[_Owner]:
    owners: list[_Owner | None] = []
    beside: set[int | None] = set()
    for each in asked:
        found = _touching(text, each, mentions, files, reach, beside)
        if found is not None and found[0] is not None and mentions[found[0]].start >= each.end:
            beside.add(found[0])
        owners.append(found)
    places = range(len(asked))
    for order, step in ((reversed(places), 1), (places, -1)):
        for at in order:
            other = at + step
            if owners[at] is None and 0 <= other < len(asked) and owners[other] is not None:
                first, second = sorted((asked[at], asked[other]), key=lambda each: each.start)
                if _AND_ALSO.fullmatch(text, first.end, second.start):
                    owners[at] = owners[other]
    return [
        owner if owner is not None else _only_one(each, mentions, files, reach)
        for owner, each in zip(owners, asked, strict=True)
    ]


def _touching(
    text: str,
    asked: _Pages,
    mentions: Sequence[_Mention],
    files: Sequence[_File],
    reach: Sequence[_File],
    taken: Collection[int | None],
) -> _Owner | None:
    starts = {each.start: at for at, each in enumerate(mentions)}

    def owner(at: int) -> _Owner:
        return at, mentions[at].files

    if (of := _OF_A_FILE.match(text, asked.end)) and of.end() in starts:
        return owner(starts[of.end()])
    if asked.sure:
        for pattern in (_OF_THE, _OF):
            if of := pattern.match(text, asked.end):
                fits, stopped = _by_words(text, of.end(), files, reach, pattern is _OF_THE)
                if stopped in starts:
                    return owner(starts[stopped])
                if fits:
                    return None, fits
    next_to = _BESIDE.match(text, asked.end)
    after = starts.get(next_to.end()) if next_to else None
    gap = _BEFORE_A_PAGE if asked.sure else _BESIDE
    for at, each in enumerate(mentions):
        if each.end <= asked.start and gap.fullmatch(text, each.end, asked.start):
            if after is None or at not in taken:
                return owner(at)
    if after is not None:
        return owner(after)
    if asked.sure and (fits := _by_words_before(text, asked.start, files, reach)):
        return None, fits
    return None


def _by_words(
    text: str, at: int, files: Sequence[_File], reach: Sequence[_File], any_word: bool
) -> tuple[tuple[_File, ...], int]:
    fits, said = tuple(files), set[str]()
    tells = _is_a_word if any_word else _says_what_it_is_about
    while word := _NEXT_WORD.match(text, at):
        with_it = tuple(each for each in fits if _plain(word[1]) in each.vocabulary)
        if not with_it:
            at = word.start(1)
            break
        fits, at = with_it, word.end()
        said.add(_plain(word[1]))
    named_by = {each for each in said if tells(each)}.difference(*(each.codes for each in fits))
    return (_few(fits, reach) if named_by else ()), at


def _by_words_before(
    text: str, end: int, files: Sequence[_File], reach: Sequence[_File]
) -> tuple[_File, ...]:
    fits, said = tuple(files), set[str]()
    for word in reversed(list(_WORD.finditer(text, 0, end))):
        with_it = tuple(each for each in fits if _plain(word[0]) in each.vocabulary)
        if not with_it or not _BESIDE.fullmatch(text, word.end(), end):
            break
        fits, end = with_it, word.start()
        said.add(_plain(word[0]))
    return _few(tuple(each for each in fits if each.about and each.about <= said), reach)


def _few(fits: tuple[_File, ...], reach: Sequence[_File]) -> tuple[_File, ...]:
    here = tuple(each for each in fits if each in reach)
    return () if len(here) > MOST_FILES_FOR_WORDS else here or fits


def _only_one(
    asked: _Pages,
    mentions: Sequence[_Mention],
    files: Sequence[_File],
    reach: Sequence[_File],
) -> _Owner:
    if not asked.sure:
        return _NO_FILE
    alike = [each for each in files if each.deck is asked.deck] or files
    said = [
        (at, tuple(file for file in each.files if file in alike))
        for at, each in enumerate(mentions)
        if each.counts is not _Counts.BESIDE_A_PAGE
        and (each.known if not each.files else any(file in alike for file in each.files))
    ]
    if said:
        return said[0] if len(said) == 1 else _NO_FILE
    if len(reach) == 1:
        return None, tuple(reach)
    with_that_page = tuple(each for each in reach if each.listed.pages >= asked.spans[0][0])
    return (None, with_that_page) if len(with_that_page) == 1 else _NO_FILE


def past_the_end(asked: Named) -> list[str]:
    return [
        f"{file.filename} has {file.pages:,} {_unit(file)}{'' if file.pages == 1 else 's'}, "
        f"so it has no {_unit(file)} {number:,}."
        for file, number in asked.past_the_end[:MOST_PAGES_LISTED]
    ]


def without_words(pages: Iterable[tuple[ClassFile, int]]) -> list[str]:
    by_file: dict[ClassFile, list[int]] = {}
    for file, number in pages:
        by_file.setdefault(file, []).append(number)
    return [_without_words(file, numbers) for file, numbers in by_file.items()]


def _without_words(file: ClassFile, numbers: Sequence[int]) -> str:
    unit, listed = _unit(file), [f"{each:,}" for each in numbers]
    if len(listed) == 1:
        which = f"{unit.capitalize()} {listed[0]}"
    elif len(listed) > MOST_PAGES_LISTED:
        which = f"{len(listed):,} {unit}s"
    else:
        which = f"{unit.capitalize()}s {', '.join(listed[:-1])} and {listed[-1]}"
    has, it = ("has", "it") if len(listed) == 1 else ("have", "them")
    return (
        f"{which} of {file.filename} {has} no text Fathom can search, "
        f"so this answer does not use {it}."
    )


def _unit(file: ClassFile) -> str:
    return "slide" if is_slide_deck(file.filename) else "page"
