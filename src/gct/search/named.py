from __future__ import annotations

import re
from collections.abc import Collection, Iterable, Iterator, Sequence
from dataclasses import dataclass, replace

from gct.ingest.parse import is_slide_deck
from gct.search.keyword import _STOP_WORDS
from gct.search.pages import _folded
from gct.search.passages import ClassFile

MOST_FILES = 3
MOST_PAGES_LISTED = 3
MOST_LETTERS = 5000

_KINDS = {
    "lecture": r"lectures? lecs?\.? lect\.? l",
    "chapter": r"chapters? chaps?\.? ch\.?",
    "week": r"weeks? wk\.?",
    "unit": "units?",
    "module": "modules?",
    "lesson": "lessons?",
    "homework": r"homeworks? hw\.?",
    "assignment": "assignments?",
    "problem set": r"problem[\s_-]*sets? psets? ps",
    "lab": "labs?",
    "tutorial": r"tutorials? tut\.?",
    "worksheet": "worksheets?",
    "handout": "handouts?",
    "quiz": "quiz quizzes",
    "exam": "exams?",
    "midterm": "midterms?",
}
_KIND = {kind: re.compile("|".join(words.split())) for kind, words in _KINDS.items()}
_KIND_WORDS = "|".join(" ".join(_KINDS.values()).split())
_GENERAL = frozenset(
    """
    answer answers assignment book chapter class course deck document exam example examples file
    final guide handout homework intro introduction key lab lecture lectures lesson material midterm
    module note notes outline overview paper pdf powerpoint ppt pptx practice presentation problem
    problems project question questions quiz reader reading report review semester session slide
    slides solution solutions study summary term test textbook tutorial unit week work worksheet
    """.split()
)
_ASKING = (_STOP_WORDS - frozenset("for how when where who whom whose why".split())) | frozenset(
    """
    break bullet can compare cover covered covers deck describe don down explain give go happens
    help idea ideas important key know learn main missed notes one outline over overview paragraph
    please point points review s say simple slides summarise summarize summary t takeaways teach
    tell through topic topics understand walk words
    """.split()
)
_ALSO_ASKING = re.compile(
    r"(?<!\w)(?:for me|(?:quiz|test) me|need to know from"
    r"|\d{1,2}(?= (?:bullet |key |main )?(?:ideas|points|takeaways|topics)))(?!\w)"
)
_YES_OR_NO = re.compile(r"(?:is|are|was|were|do|does|did|has|have|will)(?!\w)")
_WORK_TO_HAND_IN = ("homework", "assignment", "problem set", "quiz", "exam", "midterm")
_SPELLED = {
    word: str(number)
    for number, word in enumerate(
        """
        one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen
        sixteen seventeen eighteen nineteen twenty
        """.split(),
        start=1,
    )
}
_NOT_A_UNIT = (
    r"(?!\s*(?:[cdkm]?m|ft|feet|foot|inch(?:es)?|miles?|yards?|(?:centi|kilo|milli)?met(?:er|re)s?"
    r"|s|secs?|seconds?|mins?|minutes?|hours?|days|weeks|months|years|times|degrees?"
    r"|percent)\b)"
)
_NUMBER = rf"(?P<number>\d{{1,6}})(?![\w%]|\.\d|,\d{{3}}(?!\d)){_NOT_A_UNIT}"
_SIGN = r"(?:(?:#|no\.?|number)\s*)?"
_PAGE_WORD = r"(?:slides?|pages?|pgs?|pp?)"
_PAGE = re.compile(
    rf"(?<![^\W\d_])(?P<word>{_PAGE_WORD}|s(?=\d))\.?[\s_-]*{_SIGN}(?P<numbers>{_NUMBER})"
)
_MORE = re.compile(
    r"\s*(?:(?P<to>[-\u2010-\u2015\u2212]|to|through)|(?P<comma>,(?:\s*(?:and|or))?)|and|or|&)"
    rf"\s*(?P<word>{_PAGE_WORD}\.?\s*{_SIGN})?{_NUMBER}"
)
_NTH_PAGE = re.compile(r"(?<!\w)(\d{1,4})(?:st|nd|rd|th) (slide|page)(?!\w)")
_KIND_NUMBER = re.compile(
    rf"(?<![^\W\d_])(?P<kind>{_KIND_WORDS})"
    rf"(?P<gap>[\s_-]*(?:(?:notes?|slides?)[\s_-]*)?{_SIGN})"
    r"(?P<number>\d{1,4})(?!\d|[^\W\d_]{2}|%)(?P<part>[.-]\d{1,3}(?!\d)|[a-z](?![^\W_]))?"
    rf"{_NOT_A_UNIT}"
)
_IN_WORDS = re.compile(
    rf"(?<![^\W\d_])(?<!the )(?<!this )(?<!each )(?:{_PAGE_WORD}|{_KIND_WORDS})"
    rf" (?:{'|'.join(_SPELLED)})(?: (?:to|through|and) (?:{'|'.join(_SPELLED)}))?"
    rf"(?![\w-]| (?:hundred|thousand|{'|'.join(_SPELLED)}))"
)
_CALLED_THAT = re.compile(r"(?<![^\W\d_])(?:syllabus|textbook)(?![^\W\d_])")
_ENDING = re.compile(r"\.(?:pdf|pptx?)(?!\w)")
_WORD = re.compile(r"\d+|[^\W\d_]+")
_WHOSE = r"(?:the|this|that|my|our|your|his|her|their)\s+"
_OPEN = r"[\"'\u2018\u201c(]*"
_BETWEEN = r"[\s,:;(\"'\u2018-\u201d\u2010-\u2015-]*"
_NEXT = re.compile(
    rf"(?P<comma>[\s_:-]*,)?[\s_:(\"'\u2018\u201c-]*(?:(?P<by>of|from|in|on|for)\s+)?"
    rf"(?P<whose>{_WHOSE})?{_OPEN}"
)
_TO_A_NAME = re.compile(rf"{_BETWEEN}(?:(?P<of>of|from|in|on|at|for)\s+)?(?:{_WHOSE})?{_OPEN}")
_TO_A_PAGE = re.compile(rf"(?:['\u2019]s)?{_BETWEEN}(?:(?:on|at)\s+)?")
_OF_WORDS = re.compile(rf"\s*(?:(?P<of>of|from)\s+(?:{_WHOSE})?|in\s+{_WHOSE}){_OPEN}")
_LEFT_OUT = re.compile(r"(?<!\w)(?:not|except|without|excluding)\s+(?:(?:for|from|in|the)\s+)*$")
_ASKED_ABOUT = re.compile(
    r"(?:^|[.?!:]\s|(?<!\w)(?:on|of|in|at|from|about|with|for|through|over|and|does|do|did|is|me"
    r"|explain|describe|summari[sz]e|review|read|see|show|understand)\s)[\"'(]*$"
)


@dataclass(frozen=True)
class _File:
    listed: ClassFile
    words: tuple[str, ...]
    vocabulary: frozenset[str]
    pairs: frozenset[tuple[str, str]]
    about: frozenset[str]
    numbers: frozenset[tuple[str, int, str]]

    @property
    def deck(self) -> bool:
        return is_slide_deck(self.listed.filename)


@dataclass(frozen=True)
class _Name:
    start: int
    end: int
    kind: str
    fits: tuple[_File, ...]
    alone: bool = True
    doubtful: bool = False
    elsewhere: bool = False
    beside: bool = True
    only_file: bool = False


@dataclass(frozen=True)
class _Pages:
    start: int
    end: int
    word: str
    spans: tuple[tuple[int, int], ...]

    @property
    def deck(self) -> bool:
        return self.word.startswith("s")

    @property
    def sure(self) -> bool:
        several = len(self.spans) > 1 or self.spans[0][0] < self.spans[0][1]
        return self.word in ("slide", "page") or (several and self.word in ("slides", "pages"))


@dataclass(frozen=True)
class Named:
    pages: tuple[tuple[ClassFile, int], ...] = ()
    files: tuple[ClassFile, ...] = ()
    only_about: bool = False
    page_alone: bool = False
    past_the_end: tuple[tuple[ClassFile, int], ...] = ()
    unclear: tuple[str, ...] = ()


def may_name_a_file_or_page(question: str) -> bool:
    text = _on_one_line(question[: MOST_LETTERS + 1])
    return len(question) <= MOST_LETTERS and any(
        each.search(text) for each in (_PAGE, _KIND_NUMBER, _ENDING, _CALLED_THAT)
    )


def named(question: str, listed: Sequence[ClassFile], picked: Collection[str] | None) -> Named:
    text = _on_one_line(question)
    files = [_file(each) for each in listed]
    searched = [each for each in files if picked is None or each.listed.id in picked]
    if not searched:
        return Named()
    whole = _whole_names(text, files)
    text = _without(text, whole)
    asked = list(_pages_asked(text))
    text = _without(text, asked)
    names = _names(text, whole, files)

    pages: list[tuple[ClassFile, int]] = []
    past_the_end: list[tuple[ClassFile, int]] = []
    unclear: list[str] = []
    used: set[int] = set()
    page_alone = False
    for each in asked:
        name = _name_of(text, each, names, used, files, searched)
        if name is None:
            continue
        here = [file for file in name.fits if file in searched]
        here = [file for file in here if file.deck is each.deck] or here
        if not name.beside:
            here = [file for file in here if each.spans[0][0] <= file.listed.pages]
            if not here:
                continue
        used.add(name.start)
        page_alone = page_alone or name.only_file
        if name.doubtful or len(here) > MOST_FILES:
            if (name.kind or name.doubtful) and each.sure:
                unclear.append(f"{'slide' if each.deck else 'page'} {each.spans[0][0]:,}")
            continue
        longest = max((file.listed.pages for file in here), default=0)
        pages += [
            (file.listed, number)
            for first, last in each.spans
            for number in range(max(first, 1), min(last, longest) + 1)
            for file in here
            if number <= file.listed.pages
        ]
        most = max(last for _, last in each.spans)
        past_the_end += [(file.listed, most) for file in here if most > file.listed.pages]
    alone: list[ClassFile] = []
    only_about = not asked and _nothing_else(text, names.values())
    for name in names.values():
        here = [file for file in name.fits if file in searched]
        if name.alone and name.start not in used and len(here) <= MOST_FILES:
            alone += [file.listed for file in here]
        told_apart = 0 < len({file.numbers for file in here}) == len(here) <= MOST_FILES
        only_about = only_about and name.alone and told_apart
    if len(set(alone)) > MOST_FILES or any(
        name.doubtful or name.elsewhere for name in names.values()
    ):
        alone = []
    return Named(
        _once(pages),
        _once(alone),
        only_about and bool(alone),
        page_alone,
        _once(past_the_end),
        _once(unclear),
    )


def _nothing_else(text: str, names: Iterable[_Name]) -> bool:
    left, end = "", 0
    for name in names:
        before, called = text[end : name.start], _KIND_NUMBER.sub(" ", text[name.start : name.end])
        if name.kind in _WORK_TO_HAND_IN or re.search(r"(?<!\w)an? $", before):
            return False
        known = frozenset[str]().union(*(file.vocabulary for file in name.fits))
        left += f"{before} {' '.join(each for each in _words(called) if each not in known)} "
        end = name.end
    left = _ALSO_ASKING.sub(" ", left + text[end:])
    return not _YES_OR_NO.match(text) and _ASKING.issuperset(_words(left))


def _on_one_line(question: str) -> str:
    return _NTH_PAGE.sub(r"\2 \1", _in_digits(" ".join(_folded(question).split())))


def _in_digits(text: str) -> str:
    return _IN_WORDS.sub(
        lambda found: " ".join(_SPELLED.get(each, each) for each in found[0].split()), text
    )


def _once[Each](given: Iterable[Each]) -> tuple[Each, ...]:
    return tuple(dict.fromkeys(given))


def _without(text: str, taken: Iterable[_Name | _Pages]) -> str:
    for each in taken:
        text = f"{text[: each.start]}{'\0' * (each.end - each.start)}{text[each.end :]}"
    return text


def _words(text: str) -> tuple[str, ...]:
    return tuple(
        str(int(each)) if each.isdecimal() and len(each) < 10 else each
        for each in _WORD.findall(text)
    )


def _file(listed: ClassFile) -> _File:
    stem = re.sub(r"\.(?:pdf|pptx?)$", "", listed.filename, flags=re.IGNORECASE)
    apart = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", stem)
    apart = re.sub(r"[\s_#()]+|(?<=[^\W\d_])\.", " ", _folded(apart)).strip()
    apart = _in_digits(re.sub(r"(?<=\d)(?=[^\W\d_]{2})", " ", apart))
    words, split = _words(_folded(stem)), _words(apart)
    vocabulary = frozenset((*words, *split))
    pairs = frozenset((*zip(words, words[1:], strict=False), *zip(split, split[1:], strict=False)))
    numbers = {
        (_kind(each["kind"]), int(each["number"]), _part(each))
        for each in _KIND_NUMBER.finditer(apart)
    }
    if first := re.match(r"(\d{1,3})(?!\d|[.-]\d)", apart):
        numbers.add(("", int(first[1]), ""))
    about = {each for each in vocabulary if not each.isdecimal()} - _GENERAL - _STOP_WORDS
    return _File(listed, words, vocabulary, pairs, frozenset(about), frozenset(numbers))


def _kind(written: str) -> str:
    return next(kind for kind, words in _KIND.items() if words.fullmatch(written))


def _part(found: re.Match[str]) -> str:
    part = (found["part"] or "").lstrip(".-0")
    up_to = (found["part"] or "").startswith("-") and int(part or 0) > int(found["number"])
    return f"-{part}" if up_to else part


def _whole_names(text: str, files: Sequence[_File]) -> Iterable[_Name]:
    said = set(_words(text)) if _ENDING.search(text) else set[str]()
    longest: dict[int, _Name] = {}
    for each in sorted(files, key=lambda file: len(file.words)):
        if each.words and said.issuperset(each.words):
            words = [rf"(?<!\d)0*{word}" if word.isdecimal() else word for word in each.words]
            called = rf"{r'[\W_]*'.join(words)}\.{'pptx?' if each.deck else 'pdf'}"
            for at in re.finditer(rf"(?<![^\W_]){called}(?!\w)", text):
                longest[at.end()] = _Name(at.start(), at.end(), "file", (each,))
    return longest.values()


def _pages_asked(text: str) -> Iterator[_Pages]:
    at = 0
    while found := _PAGE.search(text, at):
        at, word = found.end(), found["word"]
        if len(word) < 4 and found["number"].startswith("0"):
            continue
        spans, at = _spans(text, at, int(found["number"]), several=word[1:].endswith(("s", "p")))
        yield _Pages(found.start(), at, word, spans)


def _spans(
    text: str, at: int, first: int, *, several: bool
) -> tuple[tuple[tuple[int, int], ...], int]:
    spans = [(first, first)]
    while (more := _MORE.match(text, at)) and (several or more["word"] or not more["comma"]):
        number, at = int(more["number"]), more.end()
        if more["to"]:
            spans[-1] = (spans[-1][0], max(spans[-1][0], number))
        else:
            spans.append((number, number))
    return tuple(spans), at


def _names(text: str, whole: Iterable[_Name], files: Sequence[_File]) -> dict[int, _Name]:
    found = {each.start: each for each in whole}
    for at in _KIND_NUMBER.finditer(text):
        kind, written = _kind(at["kind"]), at["kind"]
        spans, end = _spans(text, at.end(), int(at["number"]), several=written.endswith("s"))
        fits = _once(
            file
            for turn, (first, last) in enumerate(spans)
            for file in _called(files, kind, first, last, "" if turn else _part(at))
        )
        alone = written != "l" and (written != "ch" or at["gap"] != "")
        found[at.start()] = _Name(at.start(), end, kind, fits, alone)
    for at in _CALLED_THAT.finditer(text):
        fits = tuple(each for each in files if at[0] in each.vocabulary)
        if fits or at[0] == "syllabus":
            found[at.start()] = _Name(at.start(), at.end(), at[0], fits)
    names: dict[int, _Name] = {}
    while found:
        first_name = found.pop(min(found))
        name = _read_on(text, first_name, found, files)
        if _LEFT_OUT.search(text[: name.start]):
            name = replace(name, fits=(), doubtful=False)
        names[name.start] = name
    return names


def _called(files: Sequence[_File], kind: str, first: int, last: int, part: str) -> Iterable[_File]:
    if kind == "lecture" and not any(kind == its for file in files for its, _, _ in file.numbers):
        kind = ""
    if part.startswith("-"):
        last = int(part[1:])
    alike = sorted(
        (
            (file, number, its)
            for file in files
            for of, number, its in file.numbers
            if of == kind and first <= number <= last
        ),
        key=lambda each: (each[1], len(each[0].words)),
    )
    if part:
        same = [file for file, number, its in alike if (number, its) == (first, part)]
        return same or [file for file, _, its in alike if not its]
    return [file for file, _, its in alike if not its.startswith("-")]


def _read_on(text: str, name: _Name, others: dict[int, _Name], files: Sequence[_File]) -> _Name:
    last = ""
    while (after := _NEXT.match(text, name.end)) and name.fits:
        by, comma = after["by"], after["comma"] is not None
        if (other := others.get(after.end())) and other.kind != name.kind:
            both = tuple(each for each in name.fits if each in other.fits)
            if not both and (comma or by not in (None, "of")):
                break
            others.pop(other.start)
            alone = name.alone or other.alone
            name, last = _Name(name.start, other.end, other.kind, both, alone, not both), ""
            continue
        word = _WORD.match(text, after.end())
        if other or comma or word is None or word[0] in _STOP_WORDS:
            break
        said = _words(word[0])[0]
        if said.isdecimal():
            if by or not (last or name.kind == ""):
                break
            fits = tuple(
                each
                for each in name.fits
                if ((last, said) in each.pairs if last else said in each.vocabulary)
            )
            if not fits:
                return replace(name, doubtful=last != "")
        else:
            fits = tuple(each for each in name.fits if said in each.vocabulary)
            if not fits and said not in _GENERAL:
                another = by not in ("on", "for") and any(said in each.about for each in files)
                if (after["whose"] and not by) or not (another or by == "of"):
                    break
                doubtful = another and (by == "of" or len(name.fits) > 1)
                return replace(name, doubtful=doubtful, elsewhere=True)
        name, last = replace(name, end=word.end(), fits=fits or name.fits), said if fits else ""
    return name


def _name_of(
    text: str,
    asked: _Pages,
    names: dict[int, _Name],
    used: Collection[int],
    files: Sequence[_File],
    searched: Sequence[_File],
) -> _Name | None:
    to = _TO_A_NAME.match(text, asked.end)
    after = names.get(to.end()) if to else None
    before = max(
        (each for each in names.values() if each.end <= asked.start),
        key=lambda each: each.end,
        default=None,
    )
    if before is not None and not _TO_A_PAGE.fullmatch(text, before.end, asked.start):
        before = None
    if after is not None and to is not None:
        if before is not None and to["of"] and len(asked.spans) > 1:
            return replace(after, doubtful=True)
        return after if before is None or to["of"] or before.start in used else before
    if before is not None or not asked.sure:
        return before
    other = False
    if of := _OF_WORDS.match(text, asked.end):
        every = _Name(asked.end, of.end(), "", tuple(files))
        words = _read_on(text, every, names, files)
        told = words.fits[0].vocabulary if of["of"] else words.fits[0].about
        if told.intersection(_words(text[of.end() : words.end])):
            return words
        other = words.end == of.end()
    fits = tuple(
        file
        for file in _words_before(text[: asked.start], files)
        if not any(_is_another(file, each, text[each.end : asked.start]) for each in names.values())
    )
    if fits:
        return _Name(asked.start, asked.end, "", fits)
    clear = [each for each in names.values() if each.alone]
    if other or len(clear) > 1:
        return None
    if clear:
        alike = [each for each in files if each.deck is asked.deck] or files
        fits = tuple(each for each in clear[0].fits if each in alike)
        return replace(clear[0], fits=fits, beside=False)
    listing_pages = not asked.deck and len(asked.spans) > 2
    if len(searched) == 1 and not listing_pages and _ASKED_ABOUT.search(text[: asked.start]):
        return _Name(asked.start, asked.end, "", tuple(searched), only_file=True)
    return None


def _is_another(file: _File, name: _Name, between: str) -> bool:
    numbered = name.kind in {kind for kind, _, _ in file.numbers} and file not in name.fits
    said = _words(between)
    return numbered and bool(said) and file.vocabulary.issuperset(said)


def _words_before(before: str, files: Sequence[_File]) -> tuple[_File, ...]:
    said = [each for each in _words(re.split(r"[.?!;]\s", before)[-1]) if each not in _GENERAL]
    return tuple(
        each
        for each in files
        if each.about and said and said[-1] in each.vocabulary
        if each.about <= set(said[-len(each.vocabulary) :])
    )


def notices(asked: Named) -> list[str]:
    return [
        *(
            f"{file.filename} has {file.pages:,} {_unit(file)}{'' if file.pages == 1 else 's'}, "
            f"so it has no {_unit(file)} {number:,}."
            for file, number in asked.past_the_end[:MOST_PAGES_LISTED]
        ),
        *(
            f"Fathom could not tell which file {page} is in, so it searched by the words of the "
            "question."
            for page in asked.unclear[:1]
        ),
    ]


def without_words(pages: Iterable[tuple[ClassFile, int]]) -> list[str]:
    return [
        f"{_unit(file).capitalize()} {number:,} of {file.filename} has no text Fathom can search, "
        "so this answer does not use it."
        for file, number in list(pages)[:MOST_PAGES_LISTED]
    ]


def _unit(file: ClassFile) -> str:
    return "slide" if is_slide_deck(file.filename) else "page"
