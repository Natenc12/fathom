from __future__ import annotations

import unicodedata
from bisect import bisect_left
from collections.abc import Collection, Iterable, Sequence
from ctypes import addressof, c_double
from dataclasses import dataclass, field, replace
from functools import cached_property
from itertools import chain, groupby
from math import atan2, cos, hypot, pi, sin
from typing import TYPE_CHECKING

from gct.ingest.pdf_text import DROPS, RISES, SIZES
from gct.ingest.scripts import scripted

if TYPE_CHECKING:
    import pypdfium2 as pdfium

MOST_CHARACTERS = 50_000
MOST_ON_A_LINE = 1_000
_LEAST_LETTERS = 3
_SAME_BASELINE = 0.5
_WORD_GAP = 0.2
_DIGIT_GAP = 0.35
_SPLIT_GAP = 0.4
_TOUCHING = 0.1
_WIDE_GAP = 1.5
_FAR = 3.0
_LINES_KEPT_OPEN = 3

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
_ARABIC = "\u0600"
_LATIN_SIGNS = frozenset("∞∅∂∇∆′″")
_ROOTS_AND_BARS = frozenset("√∛∜|")
_PARTS = frozenset(",;")
_SUMS = frozenset("=+×÷")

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
    found = 0
    for letter in text:
        if letter >= "\u0590" and _is_from_the_right(letter):
            found += 1
            if found == _LEAST_LETTERS:
                return True
    return False


def in_reading_order(text_page: pdfium.PdfTextPage) -> Reading | None:
    if not 0 < text_page.count_chars() <= MOST_CHARACTERS:
        return None
    cells = _cells(text_page)
    whole = "".join(cell.text for cell in cells)
    if not reads_from_the_right(whole):
        return None
    counted = [unicodedata.bidirectional(letter) for letter in whole]
    is_page = sum(each in ("R", "AL") for each in counted) >= counted.count("L")
    found = _lines(cells)
    if any(len(line.cells) > MOST_ON_A_LINE for line in found):
        return None
    lines = [_visual(line.cells, is_page) for line in found]
    spoken = [_spoken(tokens) if turned else _written(tokens) for tokens, turned in lines]
    drawn_as_seen = _drawn_as_seen(spoken)
    letters: Letters = []
    runs: list[Run] = []
    for tokens in spoken:
        line = _tidy(_with_brackets(tokens, drawn_as_seen))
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
    letters = [chr(code) if code else "" for code in codes]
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
        elif cell.is_split and (twin := _twin(bases, cell)) is not None:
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


def _visual(cells: list[_Cell], is_page: bool) -> tuple[list[_Token], bool]:
    whole = "".join(cell.text for cell in cells)
    kinds = [unicodedata.bidirectional(letter) for letter in whole]
    from_the_right, latin = sum(kind in ("R", "AL") for kind in kinds), kinds.count("L")
    turned = (
        from_the_right > 0 and (is_page or from_the_right >= latin)
        if from_the_right or latin
        else is_page and _SUMS.isdisjoint(whole)
    )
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
        return gap > _DIGIT_GAP * size
    if one.is_split or other.is_split:
        return gap > (_SPLIT_GAP if one.word == other.word else _WORD_GAP) * size
    return gap > _WORD_GAP * size or (one.word != other.word and gap > 0.05 * size)


def _kind(text: str) -> str:
    kinds = {unicodedata.bidirectional(letter) for letter in text}
    if kinds & {"R", "AL"}:
        return "right"
    if "L" in kinds or text in _LATIN_SIGNS:
        return "left"
    return "digit" if kinds & {"EN", "AN"} else "other"


def _letters_of(base: _Cell, marks: Sequence[_Cell]) -> Letters:
    first = _within(base)
    ends = next(
        (at for at, (letter, _) in enumerate(first) if unicodedata.combining(letter)), len(first)
    )
    letters = (
        first[:ends]
        + sorted(
            [*first[ends:], *(each for mark in marks for each in _within(mark))],
            key=lambda each: unicodedata.combining(each[0]),
        )
        if all(unicodedata.combining(letter) for letter, _ in first[ends:])
        else first + [each for mark in marks for each in _within(mark)]
    )
    return [
        (plain, at)
        for letter, at in letters
        for plain in (unicodedata.normalize("NFKC", letter) if _is_a_form(letter) else letter)
    ]


def _is_a_form(letter: str) -> bool:
    return "\ufb1d" <= letter <= "\ufdfb" or "\ufe70" <= letter <= "\ufefc"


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


def _spoken(tokens: Sequence[_Token]) -> list[_Token]:
    tokens = _with_units(tokens)
    is_arabic = any(_ARABIC <= letter <= "\u08ff" for token in tokens for letter in token.text)
    joining = _BETWEEN_DIGITS if is_arabic else _BETWEEN_DIGITS | _SIGNS
    spoken: list[_Token] = []
    at = len(tokens) - 1
    while at >= 0:
        end = at
        inside = at
        while inside and tokens[inside].text in _PAIR:
            inside -= 1
        if inside < at and tokens[inside].kind in _FROM_THE_LEFT:
            first = _start_of_run(tokens, inside, joining)
            alike = [_PAIR.get(each.text) for each in tokens[first:at]]
            end = at if alike.count(_PAIR[tokens[at].text]) % 2 else -1
        elif tokens[at].kind in _FROM_THE_LEFT:
            first = _start_of_run(tokens, at, joining)
        else:
            end = -1
        if end < 0:
            spoken.append(tokens[at])
            at -= 1
        else:
            spoken += _settled(tokens[first : end + 1])
            at = first - 1
    return spoken


def _written(tokens: Sequence[_Token]) -> list[_Token]:
    written: list[_Token] = []
    waiting: list[_Token] = []
    for token in tokens:
        if token.kind == "right" or (waiting and token.kind not in ("left", "wide")):
            waiting.append(token)
            continue
        written += _from_right_to_left(waiting)
        waiting = []
        written.append(replace(token, is_settled=True))
    written += _from_right_to_left(waiting)
    if len(written) > 1 and written[0].text in _STOPS and written[1].kind != "space":
        written.append(written.pop(0))
    return written


def _from_right_to_left(tokens: Sequence[_Token]) -> list[_Token]:
    ends = max((at + 1 for at, token in enumerate(tokens) if token.kind == "right"), default=0)
    return _spoken(tokens[:ends]) + _settled(tokens[ends:])


def _settled(tokens: Sequence[_Token]) -> list[_Token]:
    return [replace(token, is_settled=True) for token in tokens]


def _with_units(tokens: Sequence[_Token]) -> list[_Token]:
    moved = list(tokens)
    for at in range(1, len(moved)):
        number, unit = moved[at - 1 : at + 1]
        after = moved[at + 1].kind if at + 1 < len(moved) else "space"
        if number.kind == "digit" and unit.text in _UNITS and after != "digit":
            unit.kind = "digit"
    return moved


def _start_of_run(tokens: Sequence[_Token], end: int, joining: Collection[str]) -> int:
    first = at = end
    latin = tokens[end].kind == "left"
    while at > 0:
        at -= 1
        token = tokens[at]
        if token.kind in ("right", "wide"):
            break
        if token.text in _PARTS and tokens[at - 1].kind == "space" != tokens[at + 1].kind:
            break
        if token.kind == "left":
            latin = True
        if token.is_note and not tokens[at + 1].is_note:
            break
        between = tokens[at + 1 : first]
        if token.kind in ("left", "digit") and (
            latin
            or not between
            or (len(between) == 1 and between[0].text in joining)
            or [each.text for each in between] == [",", " "]
        ):
            first = at
    if not latin and _is_a_sign_of(tokens, first, end):
        return first - 1
    while first and _is_a_start_of(tokens[first - 1].text, tokens[first : end + 1]):
        first -= 1
    return first


def _is_a_start_of(mark: str, run: Sequence[_Token]) -> bool:
    if mark not in _OPENING:
        return mark in _ROOTS_AND_BARS
    alike = [token.text in _OPENING for token in run if _PAIR.get(token.text) == _PAIR[mark]]
    return 2 * sum(alike) < len(alike)


def _is_a_sign_of(tokens: Sequence[_Token], first: int, end: int) -> bool:
    sign = tokens[first - 1].text if first else ""
    before = tokens[first - 2] if first > 1 else None
    return (
        sign in _SIGNS
        and (sign == "\u2212" or end < len(tokens) - 1)
        and (before is None or before.kind in ("space", "wide") or before.text in _OPENING)
    )


def _drawn_as_seen(lines: Iterable[Sequence[_Token]]) -> bool:
    as_seen = as_written = 0
    for tokens in lines:
        waiting: dict[int, str] = {}
        for token in tokens:
            mark = token.text
            if mark in _PAIR and not token.is_settled:
                other = waiting.pop(_PAIR[mark], None)
                if other is None:
                    waiting[_PAIR[mark]] = mark
                elif other != mark:
                    as_seen += other in _CLOSING
                    as_written += other in _OPENING
    return as_seen > as_written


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
        return (
            before is None
            or not after
            or before.text in _OPENING
            or after[0].text in _CLOSES
            or (before.text in _SIGNS and after[0].kind == "digit" and not token.is_settled)
        )
    return (
        token.text == _STRETCH
        and before is not None
        and any(each.kind == "right" for each in after)
    )


def _with_brackets(tokens: Sequence[_Token], drawn_as_seen: bool) -> list[_Token]:
    turned = [
        _mirrored(token)
        if drawn_as_seen and not token.is_settled and token.text in _MIRROR
        else token
        for token in tokens
    ]
    for kind in range(len(_OPENING)):
        alike = [at for at, token in enumerate(turned) if _PAIR.get(token.text) == kind]
        opens = [turned[at].text in _OPENING for at in alike]
        if opens and opens == [False, True] * (len(opens) // 2):
            for at in alike:
                turned[at] = _mirrored(turned[at])
    return turned


def _mirrored(token: _Token) -> _Token:
    return replace(token, letters=[(_MIRROR[token.text], token.letters[0][1])])
