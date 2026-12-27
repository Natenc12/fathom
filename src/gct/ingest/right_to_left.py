from __future__ import annotations

import re
import unicodedata
from bisect import bisect_left
from collections import Counter
from collections.abc import Collection, Iterable, Mapping, Sequence
from ctypes import addressof, c_double
from dataclasses import dataclass, field, replace
from functools import cached_property
from itertools import chain, groupby, pairwise
from math import atan2, cos, hypot, pi, sin
from typing import TYPE_CHECKING

from gct.ingest.pdf_text import DROPS, RISES, SIZES
from gct.ingest.scripts import scripted

if TYPE_CHECKING:
    import pypdfium2 as pdfium

MOST_CHARACTERS = 50_000
MOST_ON_A_LINE = 1_000
_SAME_BASELINE = 0.5
_WORD_GAP = 0.2
_DIGIT_GAP = 0.35
_SPLIT_GAP = 0.4
_TOUCHING = 0.1
_WIDE_GAP = 1.5
_FAR = 3.0
_LINES_KEPT_OPEN = 3
_MOST_LEVELS = 8
_LETTERS_NEAR = 8
_MOST_IN_A_NOTE = 12
_STACKED = 0.3
_ENOUGH_ALIKE = 0.8
_WORD = re.compile(r"[^\W\d_]+")

_OPENING = "([{«‹⟨"
_CLOSING = ")]}»›⟩"
_LEFTWARD = f"{_OPENING}<≤≪∈∉⊂⊆"
_RIGHTWARD = f"{_CLOSING}>≥≫∋∌⊃⊇"
_MIRROR = {
    **dict(zip(_LEFTWARD, _RIGHTWARD, strict=True)),
    **dict(zip(_RIGHTWARD, _LEFTWARD, strict=True)),
}
_PAIR = {each: at for marks in (_OPENING, _CLOSING) for at, each in enumerate(marks)}
_CLOSES = f"{_CLOSING}.,:;!?،؛؟%٪"
_BETWEEN_DIGITS = frozenset(".,:/\u066b\u066c")
_SIGNS = frozenset("-+\u2212")
_STOPS = frozenset(".,:;!?")
_FROM_THE_LEFT = frozenset(("left", "digit"))
_UNITS = frozenset("%٪‰°")
_YEHS_READ_AS_MARKS = frozenset("\u064b\u064c")
_STRETCH = "\u0640"
_HOLAM = "\u05b9"
_LATIN_SIGNS = frozenset("∞∅∂∇∆′″")
_BOUNDS = ("right", "wide")
_OPENS = frozenset(_OPENING)
_CLOSES_ONE = frozenset(_CLOSING)
_LEFT_OUT = _OPENS | _CLOSES_ONE | {" "}
_MONEY = "$€£¥₪"
_AFTER_A_NUMBER = frozenset(f"%٪‰°|!^{_MONEY}")
_BEFORE_A_NUMBER = frozenset(f"√∛∜|±#^{_MONEY}")
_MAY_HAVE_PLUS = frozenset("+ABCDEFGHIJKLMNOPQRSTUVWXYZ")
_PARTS = frozenset(",;\u060c\u061b")
_SLASH = frozenset("/")
_SUMS = frozenset("=+-\u2212\u2013×÷*/<>≤≥≠:^|√·∙→⇒")
_DASHES = frozenset("-\u2010\u2011\u2212\u2013\u00ad")
_HELD = ("\ufffc", -2)
_LINES_NEAR = 4
_LINE_END_HYPHENS = {2: "-"}

type Letters = list[tuple[str, int]]


@dataclass(frozen=True)
class Run:
    end: int
    left: float
    right: float
    y: float


@dataclass(frozen=True)
class Reading:
    letters: Letters
    runs: list[Run]

    @property
    def text(self) -> str:
        return "".join(letter for letter, _ in self.letters)


@dataclass
class _Cell:
    x: float
    y: float
    left: float
    right: float
    size: float
    turn: float
    word: int
    letters: list[tuple[str, int, float, float]] = field(default_factory=list)

    @cached_property
    def text(self) -> str:
        return "".join([letter for letter, *_ in self.letters])

    @cached_property
    def has_marks(self) -> bool:
        return any(unicodedata.combining(letter) for letter, *_ in self.letters)

    @property
    def is_split(self) -> bool:
        return self.letters[0][2:] != self.letters[-1][2:]


@dataclass
class _Token:
    letters: Letters
    kind: str
    is_note: bool = False
    is_settled: bool = False
    left: float = 0.0
    right: float = 0.0
    y: float = 0.0

    @cached_property
    def text(self) -> str:
        return "".join([letter for letter, _ in self.letters])


@dataclass
class _Line:
    level: _Cell
    left: float
    right: float
    cells: list[_Cell]

    def add(self, cell: _Cell) -> None:
        if self.level.has_marks and not cell.has_marks:
            self.level = cell
        self.left, self.right = min(self.left, cell.left), max(self.right, cell.right)
        self.cells.append(cell)

    def is_level_with(self, cell: _Cell, near: float) -> bool:
        first = self.level
        size = max(first.size, cell.size) * (2 if cell.has_marks or first.has_marks else 1)
        return abs(first.turn - cell.turn) < 0.01 and abs(first.y - cell.y) <= near * size

    def is_beside(self, cell: _Cell) -> bool:
        reach = _FAR * cell.size
        return self.left - cell.right <= reach and cell.left - self.right <= reach


def _is_from_the_right(letter: str) -> bool:
    return unicodedata.bidirectional(letter) in ("R", "AL")


def reads_from_the_right(text: str) -> bool:
    if text.isascii():
        return False
    letters = sum(letter.isalpha() for letter in text)
    return 2 * sum(map(_is_from_the_right, text)) > letters


def reads_the_same(told: str, text: str) -> bool:
    follows = set(pairwise(_words(told)))
    pairs = [pair for line in text.split("\n") for pair in pairwise(_words(line))]
    return bool(pairs) and sum(pair in follows for pair in pairs) >= _ENOUGH_ALIKE * len(pairs)


def _words(text: str) -> list[str]:
    plain = "".join(
        letter
        for letter in unicodedata.normalize("NFKC", text)
        if not unicodedata.combining(letter) and letter != _STRETCH
    )
    return [
        word
        for word in _WORD.findall(plain)
        if len(word) > 1 and any(map(_is_from_the_right, word))
    ]


def in_reading_order(text_page: pdfium.PdfTextPage, told: str) -> Reading | None:
    if not 0 < text_page.count_chars() <= MOST_CHARACTERS:
        return None
    cells = _cells(text_page)
    whole = "".join(cell.text for cell in cells)
    if not reads_from_the_right(whole):
        return None
    counted = Counter(map(unicodedata.bidirectional, whole))
    whole_lines = _lines(cells)
    if any(len(line.cells) > MOST_ON_A_LINE for line in whole_lines):
        return None
    found = [part for line in whole_lines for part in _unstacked(line)]
    lines = [_visual([*line.cells, *_beside(found, at)]) for at, line in enumerate(found)]
    evidence = _Told(told, counted["AL"] > counted["R"])
    is_as_written = _is_as_written([tokens for tokens, turned in lines if turned])
    spoken = [
        _spoken(_with_turned_brackets(tokens, is_as_written), evidence)
        if turned
        else _written(tokens)
        for tokens, turned in lines
    ]
    letters: Letters = []
    runs: list[Run] = []
    for tokens in spoken:
        tokens = [token for token in tokens if token.letters[0] != _HELD]
        line = _tidy(tokens if is_as_written else _with_mirrored(tokens))
        if line and letters:
            letters.append(("\n", -1))
        for is_gap, group in groupby(line, key=lambda token: token.kind == "wide"):
            run = list(group)
            letters += [each for token in run for each in token.letters]
            seen = [token for token in run if token.kind != "space"]
            if not is_gap and seen:
                left, right = min(each.left for each in seen), max(each.right for each in seen)
                runs.append(Run(len(letters), left, right, seen[0].y))
    return Reading(letters, runs)


def _cells(text_page: pdfium.PdfTextPage) -> list[_Cell]:
    import pypdfium2.raw as raw

    page, matrix, x, y = text_page.raw, raw.FS_MATRIX(), c_double(), c_double()
    edges, loose = [c_double() for _ in range(4)], raw.FS_RECTF()
    drawn: dict[int, tuple[float, float]] = {}
    cells: dict[tuple[int, float, float], _Cell] = {}
    letters = _as_drawn(
        [raw.FPDFText_GetUnicode(page, at) for at in range(text_page.count_chars())]
    )
    word = 0
    for at, letter in enumerate(letters):
        holder = raw.FPDFText_GetTextObject(page, at)
        if not holder or raw.FPDFText_IsGenerated(page, at) == 1:
            word += not holder or letter.isspace()
            continue
        raw.FPDFText_GetCharBox(page, at, edges[0], edges[1], edges[2], edges[3])
        left, right, low, high = (each.value for each in edges)
        piece = left, right
        if raw.FPDFText_GetLooseCharBox(page, at, loose):
            left, right = min(left, loose.left), max(right, loose.right)
        if not letter or (letter.isspace() and left == right):
            word += bool(letter)
            continue
        key = addressof(holder.contents)
        if key not in drawn:
            raw.FPDFText_GetMatrix(page, at, matrix)
            size = raw.FPDFText_GetFontSize(page, at) * hypot(matrix.c, matrix.d)
            drawn[key] = size, atan2(matrix.b, matrix.a) % (2 * pi)
        size, turn = drawn[key]
        raw.FPDFText_GetCharOrigin(page, at, x, y)
        place = key, round(x.value, 2), round(y.value, 2)
        across, up = x.value, y.value
        if 0.001 < turn < 2 * pi - 0.001:
            c, s = cos(turn), sin(turn)
            corners = [each * c + other * s for each in (left, right) for other in (low, high)]
            left, right = min(corners), max(corners)
            across, up = across * c + up * s, up * c - across * s
        else:
            turn = 0.0
        word += letter.isspace()
        if place not in cells:
            cells[place] = _Cell(across, up, left, right, size or 1.0, turn, word)
        cell = cells[place]
        cell.left, cell.right = min(cell.left, left), max(cell.right, right)
        cell.letters.append((letter, at, *piece))
    return list(cells.values())


def _as_drawn(codes: Sequence[int]) -> list[str]:
    letters = [_LINE_END_HYPHENS.get(code, chr(code)) if code else "" for code in codes]
    pairs: dict[int, bool] = {}
    halves = [0xD800 <= code < 0xE000 for code in codes]
    letters = ["" if half else letter for letter, half in zip(letters, halves, strict=True)]
    for at in range(len(codes) - 1):
        if halves[at] and halves[at + 1]:
            low, high = sorted(codes[at : at + 2], reverse=True)
            if high < 0xDC00 <= low:
                letters[at] = chr(0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00))
                halves[at + 1] = False
                pairs[at] = codes[at] == low
    start = 0
    for is_break, group in groupby(letters, key=lambda letter: letter in "\r\n" and bool(letter)):
        end = start + len(list(group))
        if not is_break:
            kinds = [
                unicodedata.bidirectional(letter) if letter and at not in pairs else ""
                for at, letter in enumerate(letters[start:end], start)
            ]
            runs = [kind for kind, _ in groupby(kinds, key=_direction)]
            turned = runs.count("right") > runs.count("left")
            for at, kind in enumerate(kinds, start):
                if kind in ("R", "AL", "L"):
                    turned = kind != "L"
                elif at in pairs:
                    turned = pairs[at]
                elif turned:
                    letters[at] = _MIRROR.get(letters[at], letters[at])
        start = end
    return letters


def _direction(kind: str) -> str:
    return {"L": "left", "R": "right", "AL": "right"}.get(kind, "")


def _lines(cells: Iterable[_Cell]) -> list[_Line]:
    lines: list[_Line] = []
    for cell in cells:
        for line in lines[-1:]:
            if line.is_level_with(cell, _SAME_BASELINE):
                line.add(cell)
                break
        else:
            for line in lines[-_LINES_KEPT_OPEN:-1]:
                if line.is_level_with(cell, _TOUCHING) and line.is_beside(cell):
                    line.add(cell)
                    break
            else:
                lines.append(_Line(cell, cell.left, cell.right, [cell]))
    return lines


def _unstacked(line: _Line) -> list[_Line]:
    letters = sorted(
        (cell for cell in line.cells if not cell.has_marks), key=lambda each: each.left
    )
    levels: list[list[_Cell]] = []
    level_of: dict[int, int] = {}
    for cell in letters:
        near = range(max(0, len(levels) - _MOST_LEVELS), len(levels))
        slack = _TOUCHING * cell.size
        at = next((at for at in near if abs(levels[at][-1].y - cell.y) <= slack), len(levels))
        if at == len(levels):
            levels.append([])
        levels[at].append(cell)
        level_of[id(cell)] = at
    if len(levels) < 2:
        return [line]
    main = max(range(len(levels)), key=lambda at: sum(cell.size for cell in levels[at]))
    stacked = _stacked(letters, level_of)
    out: set[int] = set()
    parts: list[_Line] = []
    for at, level in enumerate(levels):
        if at == main:
            continue
        for group in _groups(level):
            if any(id(cell) in stacked for cell in group):
                out |= {id(cell) for cell in group}
                parts.append(_line_of(group))
    if not parts:
        return [line]
    rest = [cell for cell in line.cells if id(cell) not in out]
    return [_line_of(rest), *sorted(parts, key=lambda each: -each.level.y)]


def _beside(lines: Sequence[_Line], at: int) -> list[_Cell]:
    line = lines[at]
    own = sorted((cell.left, cell.right) for cell in line.cells if cell.text.strip())
    held: list[_Cell] = []
    for other in lines[max(0, at - _LINES_NEAR) : at + _LINES_NEAR + 1]:
        level, first = line.level, other.level
        if (
            other is line
            or abs(level.turn - first.turn) > 0.01
            or not _TOUCHING * level.size < abs(level.y - first.y) < level.size
            or not line.is_beside(replace(first, left=other.left, right=other.right))
        ):
            continue
        after = bisect_left(own, (other.left, 0.0))
        clear = _TOUCHING * level.size
        if (not after or own[after - 1][1] <= other.left + clear) and (
            after == len(own) or own[after][0] >= other.right - clear
        ):
            place = other.left, other.right
            held.append(
                replace(
                    level, x=other.left, left=place[0], right=place[1], letters=[(*_HELD, *place)]
                )
            )
    return held


def _stacked(letters: Sequence[_Cell], level_of: Mapping[int, int]) -> set[int]:
    stacked: set[int] = set()
    open_to: dict[int, _Cell] = {}
    for cell in letters:
        for level, other in open_to.items():
            shared = min(cell.right, other.right) - max(cell.left, other.left)
            narrower = min(cell.right - cell.left, other.right - other.left)
            if level != level_of[id(cell)] and shared > _STACKED * narrower > 0:
                stacked |= {id(cell), id(other)}
        own = open_to.get(level_of[id(cell)])
        if own is None or cell.right > own.right:
            open_to[level_of[id(cell)]] = cell
    return stacked


def _groups(level: Sequence[_Cell]) -> list[list[_Cell]]:
    groups: list[list[_Cell]] = []
    for cell in level:
        if groups and cell.left - groups[-1][-1].right <= _SPLIT_GAP * cell.size:
            groups[-1].append(cell)
        else:
            groups.append([cell])
    return groups


def _line_of(cells: Sequence[_Cell]) -> _Line:
    level = next((cell for cell in cells if not cell.has_marks), cells[0])
    left, right = min(cell.left for cell in cells), max(cell.right for cell in cells)
    return _Line(level, left, right, list(cells))


def _with_marks(
    cells: Sequence[_Cell],
) -> tuple[dict[int, tuple[_Cell, list[_Cell]]], list[_Cell]]:
    on: dict[int, tuple[_Cell, list[_Cell]]] = {}
    spaces: list[_Cell] = []
    marks: list[tuple[_Cell, int]] = []
    bases: list[_Cell] = []
    for cell in cells:
        if not cell.text.strip():
            spaces.append(cell)
        elif all(map(unicodedata.combining, cell.text)):
            marks.append((cell, len(bases)))
        elif cell.is_split and (twin := _twin(bases[-_LETTERS_NEAR:], cell)) is not None:
            twin.x = min(twin.x, cell.x)
            twin.left, twin.right = min(twin.left, cell.left), max(twin.right, cell.right)
        else:
            bases.append(cell)
            on[id(cell)] = cell, []
    for mark, drawn in marks:
        middle = mark.right if mark.text == _HOLAM else (mark.left + mark.right) / 2
        beside = bases[max(0, drawn - 1) : drawn + 1]
        base = next((each for each in chain(beside, bases) if each.x < middle < each.right), None)
        if base is None:
            if mark.text in _YEHS_READ_AS_MARKS and mark.right - mark.left > _TOUCHING * mark.size:
                mark = replace(mark, letters=[("ي", *mark.letters[0][1:])])
            on[id(mark)] = mark, []
        else:
            on[id(base)][1].append(mark)
    return on, spaces


def _twin(before: Iterable[_Cell], cell: _Cell) -> _Cell | None:
    letters = sorted(cell.text)
    for each in before:
        if (
            each.is_split
            and (
                (each.left < cell.right and cell.left < each.right)
                or abs(each.x - cell.x) < _WORD_GAP * cell.size
            )
            and sorted(each.text) == letters
        ):
            return each
    return None


def _from_the_left(cells: Sequence[_Cell]) -> list[_Cell]:
    drawn = {id(cell): at for at, cell in enumerate(cells)}
    placed = sorted(cells, key=lambda each: each.x)
    for at in range(1, len(placed)):
        before, cell = placed[at - 1 : at + 1]
        first, second = sorted((drawn[id(before)], drawn[id(cell)]))
        if cell.x - before.x < _TOUCHING * cell.size and second - first <= 2:
            goes_left = _goes_left(cells, first, second)
            if goes_left is not None and goes_left == (drawn[id(before)] < drawn[id(cell)]):
                placed[at - 1 : at + 1] = [cell, before]
    return placed


def _goes_left(cells: Sequence[_Cell], first: int, second: int) -> bool | None:
    for one, other in ((second, second + 1), (first - 1, first)):
        if 0 <= one and other < len(cells):
            step = cells[one].x - cells[other].x
            if step and abs(step) < _FAR * cells[one].size:
                return step > 0
    return None


def _visual(cells: Sequence[_Cell]) -> tuple[list[_Token], bool]:
    whole = "".join(cell.text for cell in cells)
    kinds = [unicodedata.bidirectional(letter) for letter in whole]
    turned = any(kind in ("R", "AL") for kind in kinds) or "L" not in kinds
    on, blanks = _with_marks(cells)
    spaces = sorted((blank.left + blank.right) / 2 for blank in blanks)
    bases = _from_the_left([base for base, _ in on.values()])
    tokens: list[_Token] = []
    previous: _Cell | None = None
    levels = _levels(bases)
    for base, (level, is_note) in zip(bases, levels, strict=True):
        if previous is not None and _apart(previous, base, spaces):
            is_wide = base.left - previous.right > _WIDE_GAP * max(previous.size, base.size)
            tokens.append(_Token([(" ", -1)], "wide" if is_wide else "space"))
        letters = _letters_of(base, on[id(base)][1])
        if level:
            letters = [(scripted(letter, level), at) for letter, at in letters]
        kind = "digit" if level and not is_note else _kind(base.text)
        tokens.append(_Token(letters, kind, is_note, False, base.left, base.right, base.y))
        previous = base
    return tokens, turned


def _levels(bases: Sequence[_Cell]) -> list[tuple[int, bool]]:
    levels = [(0, False)] * len(bases)
    for is_note in (False, True):
        order = range(len(bases) - 1, -1, -1) if is_note else range(len(bases))
        for at in order:
            other = at + 1 if is_note else at - 1
            if levels[at][0] or not 0 <= other < len(bases) or not _is_a_number(bases[at].text):
                continue
            cell, beside, level = bases[at], bases[other], levels[other]
            gap = max(cell.left, beside.left) - min(cell.right, beside.right)
            if gap > _WORD_GAP * beside.size:
                continue
            if level[0]:
                if level[1] == is_note and abs(cell.y - beside.y) < 0.03 * cell.size:
                    levels[at] = level
            elif _is_a_script(cell, beside, bases[max(0, at - 3) : at + 4]):
                levels[at] = (1 if cell.y > beside.y else -1), is_note
    return levels


def _is_a_number(text: str) -> bool:
    return text in _SIGNS or (text.isascii() and text.isdigit())


def _is_a_script(cell: _Cell, beside: _Cell, near: Sequence[_Cell]) -> bool:
    rise = (cell.y - beside.y) / beside.size
    smallest, largest = SIZES
    least, most = RISES if rise > 0 else DROPS
    return (
        beside.text[-1:].isalnum()
        and smallest * beside.size <= cell.size <= largest * beside.size
        and least <= abs(rise) <= most
        and not any(
            abs(each.y - cell.y) > _TOUCHING * cell.size
            and min(each.right, cell.right) - max(each.left, cell.left) > _TOUCHING * cell.size
            for each in near
        )
    )


def _apart(one: _Cell, other: _Cell, spaces: Sequence[float]) -> bool:
    size = max(one.size, other.size)
    gap = min(other.left, other.x) - one.right
    slack = _TOUCHING * size
    nearest = bisect_left(spaces, one.right - slack)
    if nearest < len(spaces) and spaces[nearest] <= other.left + slack:
        return True
    if one.text.isdigit() and other.text.isdigit():
        return gap > (_DIGIT_GAP if one.word == other.word else _WORD_GAP) * size
    if one.is_split or other.is_split:
        return gap > (_SPLIT_GAP if one.word == other.word else _WORD_GAP) * size
    return gap > _WORD_GAP * size or (one.word != other.word and gap > 0.05 * size)


def _kind(text: str) -> str:
    kinds = {unicodedata.bidirectional(letter) for letter in text}
    if kinds & {"R", "AL"}:
        return "right"
    if "L" in kinds or text in _LATIN_SIGNS or text == _HELD[0]:
        return "left"
    return "digit" if kinds & {"EN", "AN"} else "other"


def _letters_of(base: _Cell, marks: Sequence[_Cell]) -> Letters:
    first = _within(base)
    ends = next(
        (at for at, (letter, _) in enumerate(first) if unicodedata.combining(letter)), len(first)
    )
    return (
        first[:ends]
        + sorted(
            [*first[ends:], *(each for mark in marks for each in _within(mark))],
            key=lambda each: unicodedata.combining(each[0]),
        )
        if all(unicodedata.combining(letter) for letter, _ in first[ends:])
        else first + [each for mark in marks for each in _within(mark)]
    )


def _within(cell: _Cell) -> Letters:
    letters = cell.letters
    if len(letters) == 1:
        return [(letters[0][0], letters[0][1])]
    if not any(_is_from_the_right(letter) for letter, *_ in letters):
        return [(letter, at) for letter, at, *_ in letters]
    if letters[0][2] != letters[-1][2]:
        ordered = sorted(letters, key=lambda each: -each[2])
        read = [(letter, at) for letter, at, *_ in ordered]
    else:
        read = []
        for _, run in groupby(letters, key=lambda each: bool(unicodedata.combining(each[0]))):
            read += [(letter, at) for letter, at, *_ in reversed(list(run))]
    if len(read) == 2 and read[0][0] in "اأإآ" and read[1][0] == "ل":
        read.reverse()
    ahead = next((at for at, (each, _) in enumerate(read) if not unicodedata.combining(each)), 0)
    return read[ahead:] + read[:ahead]


def _spoken(tokens: Sequence[_Token], told: _Told) -> list[_Token]:
    spoken: list[_Token] = []
    end = len(tokens)
    while end:
        start = end - 1
        if tokens[start].kind in _BOUNDS:
            spoken.append(tokens[start])
        else:
            while start and tokens[start - 1].kind not in _BOUNDS:
                start -= 1
            beside = tokens[end].kind if end < len(tokens) else ""
            for part in reversed(_parts(tokens[start:end])):
                spoken += _island(part, told, beside)
                beside = "other"
        end = start
    return spoken


def _parts(tokens: Sequence[_Token]) -> list[Sequence[_Token]]:
    cuts = [0]
    for at, token in enumerate(tokens[:-1]):
        after = tokens[at + 1]
        if token.is_note and not after.is_note:
            cuts.append(at + 1)
        elif (
            at
            and tokens[at - 1].kind == "space" != after.kind
            and (token.text in _PARTS or (token.text in _STOPS and after.kind == "digit"))
        ):
            cuts.append(at)
    return [tokens[start:end] for start, end in pairwise([*cuts, len(tokens)])]


def _island(tokens: Sequence[_Token], told: _Told, beside: str) -> list[_Token]:
    strong = [at for at, token in enumerate(tokens) if token.kind in _FROM_THE_LEFT]
    if not strong:
        return list(reversed(tokens))
    first, last = _reach(tokens, strong[0], strong[-1], beside, told)
    core = tokens[first : last + 1]
    if all(token.kind != "left" for token in core):
        ordered = _numbers(core, told)
    else:
        ordered = _settled(core)
    return [*reversed(tokens[last + 1 :]), *ordered, *reversed(tokens[:first])]


def _reach(
    tokens: Sequence[_Token], first: int, last: int, beside: str, told: _Told
) -> tuple[int, int]:
    partner = _partners(tokens)
    while True:
        before = tokens[first - 1].text if first else ""
        after = tokens[last + 1].text if last + 1 < len(tokens) else ""
        if after in _CLOSING and first <= partner.get(last + 1, -1):
            last += 1
        elif before in _OPENING and -1 < partner.get(first - 1, -1) <= last + 1:
            last = max(last, partner[first - 1])
            first -= 1
        elif after in _AFTER_A_NUMBER or (after == "+" and tokens[last].text in _MAY_HAVE_PLUS):
            last += 1
        elif before in _BEFORE_A_NUMBER or _is_a_sign(tokens, first, last, beside, told):
            first -= 1
        else:
            break
    if last + 1 < len(tokens) and tokens[last + 1].text in _STOPS:
        nearest = tokens[last + 2].kind if last + 2 < len(tokens) else beside
        last += nearest in ("", "space", "wide")
    return first, last


def _partners(tokens: Sequence[_Token]) -> dict[int, int]:
    waiting: list[int] = []
    partner: dict[int, int] = {}
    for at, token in enumerate(tokens):
        if token.text in _OPENS:
            waiting.append(at)
        elif token.text in _CLOSES_ONE and waiting:
            partner[at] = waiting.pop()
            partner[partner[at]] = at
    return partner


def _is_a_sign(tokens: Sequence[_Token], first: int, last: int, beside: str, told: _Told) -> bool:
    if not first or tokens[first - 1].text not in _SIGNS:
        return False
    if tokens[first].kind != "digit" and tokens[first].text != "∞":
        return False
    before = tokens[first - 2] if first > 1 else None
    if before is not None and before.kind != "space" and before.text not in _OPENS:
        return False
    if tokens[first - 1].text != "\u2212" and last == len(tokens) - 1 and beside in ("", "wide"):
        number = tokens[first : last + 1]
        return told.has([tokens[first - 1], *number]) and not told.has([*number, tokens[first - 1]])
    return True


def _numbers(core: Sequence[_Token], told: _Told) -> list[_Token]:
    joining = _BETWEEN_DIGITS - _SLASH if told.is_arabic else _BETWEEN_DIGITS | _SIGNS
    pieces = _pieces(core, joining)
    if len(pieces) == 1:
        return _settled(core)
    marks = [token.text for token in core if token.kind == "other"]
    turned = [token for piece in reversed(pieces) for token in piece]
    is_drawn = (
        set(marks) == _SLASH
        or _is_grouped(pieces)
        or not (told.is_arabic or _SUMS.isdisjoint(marks))
    )
    if any(
        one.text in _PARTS and other.kind == "space" for one, other in pairwise(core)
    ) or told.prefers(core, turned, is_drawn):
        return _settled(core)
    return turned


def _pieces(core: Sequence[_Token], joining: Collection[str]) -> list[list[_Token]]:
    pieces: list[list[_Token]] = []
    for at, token in enumerate(core):
        before = core[at - 1] if at else None
        after = core[at + 1] if at + 1 < len(core) else None
        is_joined = before is not None and (
            (token.kind == "digit" and (before.kind == "digit" or len(pieces[-1]) > 1))
            or (token.kind == before.kind == "digit")
            or (
                token.text in joining
                and before.kind == "digit"
                and after is not None
                and after.kind == "digit"
            )
            or (token.text in _UNITS and before.kind == "digit")
        )
        if is_joined:
            pieces[-1].append(token)
        else:
            pieces.append([token])
    return [_settled(piece) if len(piece) > 1 else piece for piece in pieces]


def _is_grouped(pieces: Sequence[Sequence[_Token]]) -> bool:
    numbers = [len(piece) for piece in pieces if piece[0].kind != "space"]
    return (
        len(pieces) == 2 * len(numbers) - 1
        and all(piece[0].kind == "digit" for piece in pieces[::2])
        and numbers[0] <= 3
        and set(numbers[1:]) == {3}
    )


class _Told:
    def __init__(self, text: str, is_arabic: bool) -> None:
        self.is_arabic = is_arabic
        self._text = _plain(text)
        self._known: dict[str, bool] = {}

    def prefers(self, drawn: Sequence[_Token], turned: Sequence[_Token], otherwise: bool) -> bool:
        has_drawn, has_turned = self.has(drawn), self.has(turned)
        if has_drawn != has_turned:
            return has_drawn
        return otherwise

    def has(self, tokens: Sequence[_Token]) -> bool:
        piece = _plain("".join(token.text for token in tokens))
        if piece not in self._known:
            self._known[piece] = self._holds(piece)
        return self._known[piece]

    def _holds(self, piece: str) -> bool:
        return re.search(rf"(?<!\d){re.escape(piece)}(?!\d)", self._text) is not None


def _plain(text: str) -> str:
    return "".join(
        "-" if letter in _DASHES else letter
        for letter in unicodedata.normalize("NFKC", text)
        if letter == "\n" or (letter.isprintable() and letter not in _LEFT_OUT)
    )


def _written(tokens: Sequence[_Token]) -> list[_Token]:
    marks = [token.text in _OPENS for token in tokens if token.text in _PAIR]
    is_turned = marks and marks == [False, True] * (len(marks) // 2)
    written = _settled(_with_mirrored(tokens, _PAIR) if is_turned else tokens)
    if len(written) > 1 and written[0].text in _STOPS and written[1].kind != "space":
        written.append(written.pop(0))
    return written


def _settled(tokens: Sequence[_Token]) -> list[_Token]:
    return [replace(token, is_settled=True) for token in tokens]


def _is_as_written(lines: Iterable[Sequence[_Token]]) -> bool:
    over_words = over_anything = 0
    for tokens in lines:
        before = ""
        holds_words = False
        for token in tokens:
            if token.text not in _PAIR:
                holds_words = holds_words or token.kind == "right"
                continue
            if before and (before in _OPENS) != (token.text in _OPENS):
                step = 1 if token.text in _OPENS else -1
                over_words += step * holds_words
                over_anything += step
                before = ""
            else:
                before = token.text
            holds_words = False
    return (over_words or over_anything) > 0


def _with_turned_brackets(tokens: Sequence[_Token], over_words: bool) -> list[_Token]:
    turned = list(tokens)
    waiting: list[tuple[int, bool]] = []
    for at, token in enumerate(tokens):
        if token.text not in _PAIR:
            continue
        opens = token.text in _OPENS
        after = tokens[at + 1].kind if at + 1 < len(tokens) else ""
        starts_latin = opens and after in _FROM_THE_LEFT
        if waiting and waiting[-1][1] == opens and not starts_latin:
            first, is_turned = waiting.pop()
            if is_turned and (over_words or _is_short(tokens[first + 1 : at])):
                for each in (first, at):
                    turned[each] = replace(turned[each], kind="right", is_settled=True)
        else:
            waiting.append((at, not opens))
    return turned


def _is_short(tokens: Sequence[_Token]) -> bool:
    return 0 < len(tokens) <= _MOST_IN_A_NOTE and all(each.kind not in _BOUNDS for each in tokens)


def _tidy(tokens: Sequence[_Token]) -> list[_Token]:
    return [
        token
        for at, token in enumerate(tokens)
        if not _is_loose(token, tokens[at - 1] if at else None, tokens[at + 1 : at + 2])
    ]


def _is_loose(token: _Token, before: _Token | None, after: Sequence[_Token]) -> bool:
    if token.kind == "wide":
        return before is None or not after
    if token.kind == "space":
        if before is None or not after or before.kind == "space" or before.text in _OPENING:
            return True
        return after[0].text in (_CLOSING if token.is_settled else _CLOSES)
    return (
        token.text == _STRETCH
        and before is not None
        and any(each.kind == "right" for each in after)
    )


def _with_mirrored(tokens: Sequence[_Token], marks: Collection[str] = _MIRROR) -> list[_Token]:
    return [
        _mirrored(token) if token.text in marks and not token.is_settled else token
        for token in tokens
    ]


def _mirrored(token: _Token) -> _Token:
    return replace(token, letters=[(_MIRROR[token.text], token.letters[0][1])])
