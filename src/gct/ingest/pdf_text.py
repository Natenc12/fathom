from __future__ import annotations

import re
import unicodedata
from bisect import bisect_left, bisect_right
from collections import Counter
from collections.abc import Collection, Iterator, Mapping, Sequence
from ctypes import c_float, c_ushort, sizeof
from dataclasses import dataclass, field
from functools import cached_property
from itertools import pairwise
from typing import TYPE_CHECKING

from gct.ingest.scripts import scripted

if TYPE_CHECKING:
    import pypdfium2 as pdfium

_NUMBER = re.compile(r"[+\u2212-]?[0-9]{1,3}[+\u2212-]?")
_MAY_HOLD_ONE = re.compile(r"\S[+\u2212-]?[0-9]")
_ROOTS = ("√", "∛", "∜")
_SLASHES = ("/", "\u2044")

_SMALLER = 0.97
_OFF_THE_LINE = 0.03
SIZES = (0.5, 0.85)
RISES = (0.2, 0.7)
DROPS = (0.12, 0.7)
_TOUCHING = 0.2
_OVERLAP = 0.08
_WORD_GAP = 0.6
_SAME_LINE = 0.95
_OVER = 0.6
_ROOT_BEFORE = 0.5

_MOST_TEXTS = 10_000
_MOST_OTHERS = 100_000
_BEFORE = 12
_AFTER = 6


class _Text:
    def __init__(self, raw: object, order: int, x: float, y: float, size: float) -> None:
        self.raw = raw
        self.order = order
        self.x = x
        self.y = y
        self.size = size

    @cached_property
    def box(self) -> tuple[float, float, float, float]:
        return _box(self.raw)

    @property
    def right(self) -> float:
        return self.box[2]

    @property
    def is_blank(self) -> bool:
        return self.box[2] <= self.box[0]

    def goes_on_from(self, other: _Text) -> bool:
        return (
            abs(self.size - other.size) < 0.02 * other.size
            and abs(self.y - other.y) < _OFF_THE_LINE * other.size
        )


class _Other:
    def __init__(self, raw: object, order: int, is_image: bool) -> None:
        self.raw = raw
        self.order = order
        self.is_image = is_image

    @cached_property
    def box(self) -> tuple[float, float, float, float]:
        return _box(self.raw)


@dataclass(frozen=True)
class _Script:
    base: _Text
    doubtful: bool
    texts: list[_Text] = field(default_factory=list)

    @property
    def left(self) -> float:
        return self.texts[0].x

    @property
    def right(self) -> float:
        return max(each.right for each in self.texts)

    @property
    def rise(self) -> float:
        return (self.texts[0].y - self.base.y) / self.base.size

    @property
    def level(self) -> int:
        return 1 if self.rise > 0 else -1

    def looks_like_one(self) -> bool:
        least, most = RISES if self.rise > 0 else DROPS
        smallest, largest = SIZES
        return (
            not self.doubtful
            and smallest * self.base.size <= self.texts[0].size <= largest * self.base.size
            and least <= abs(self.rise) <= most
            and all(b.x - a.right <= _TOUCHING * a.size for a, b in pairwise(self.texts))
        )


def may_hold_one(text: str) -> bool:
    return _MAY_HOLD_ONE.search(text) is not None


def with_raised_numbers(
    original: bytes, pages: Mapping[int, str], typed: Mapping[int, Collection[int]] | None = None
) -> Iterator[tuple[int, str]]:
    import pypdfium2 as pdfium

    from gct.ingest.page_order import in_page_order

    original = in_page_order(original)
    document = pdfium.PdfDocument(original)
    try:
        for number, text in pages.items():
            try:
                page = document[number - 1]
                try:
                    rewritten = _beside_typed(text, (typed or {}).get(number, ()), page)
                finally:
                    page.close()
            except Exception:
                continue
            yield number, rewritten
    finally:
        document.close()


def _beside_typed(text: str, typed: Collection[int], page: pdfium.PdfPage) -> str:
    lines, typed = text.split("\n"), set(typed)
    printed = [line for at, line in enumerate(lines) if at not in typed]
    marked = iter(_rewritten("\n".join(printed), page).split("\n"))
    return "\n".join(line if at in typed else next(marked) for at, line in enumerate(lines))


def _rewritten(text: str, page: pdfium.PdfPage) -> str:
    texts, others = _drawn_on(page)
    if len(texts) > _MOST_TEXTS or len(others) > _MOST_OTHERS:
        return text
    images = [each for each in others if each.is_image]
    others.sort(key=lambda each: each.box[0])
    lefts = [each.box[0] for each in others]
    by_height = sorted((each for each in texts if each.size), key=lambda each: each.y)
    heights = [each.y for each in by_height]
    found = []
    scripts = list(_scripts(texts))
    certain = [each for each in scripts if each.looks_like_one()]
    line_of = {each.order: script.base.y for script in certain for each in script.texts}
    for script in certain:
        if not _is_hidden(script, images):
            reach = _SAME_LINE * script.base.size
            first = bisect_left(heights, script.base.y - reach)
            last = bisect_right(heights, script.base.y + reach)
            own = {script.base.order, *(each.order for each in script.texts)}
            near = [
                each
                for each in by_height[first:last]
                if each.order not in own
                and abs(line_of.get(each.order, script.base.y) - script.base.y) <= reach
            ]
            if not _is_crowded(script, near) and not _meets_a_drawing(script, others, lefts):
                found.append(script)
    if not found:
        return text
    text_page = page.get_textpage()
    try:
        shown = _shown(texts, text_page.raw)
    finally:
        text_page.close()
        on_one_base = Counter(each.base.order for each in scripts)
    paired = {order for order, count in on_one_base.items() if count > 1}
    return _written_in(text, texts, shown, found, paired)


def _drawn_on(page: pdfium.PdfPage) -> tuple[list[_Text], list[_Other]]:
    import pypdfium2.raw as raw

    texts: list[_Text] = []
    others: list[_Other] = []
    matrix, size = raw.FS_MATRIX(), c_float()
    holder, count, get = page.raw, raw.FPDFPage_CountObjects, raw.FPDFPage_GetObject
    while count(holder) == 1:
        only = get(holder, 0)
        if raw.FPDFPageObj_GetType(only) != raw.FPDF_PAGEOBJ_FORM:
            break
        holder, count, get = only, raw.FPDFFormObj_CountObjects, raw.FPDFFormObj_GetObject
    for order in range(count(holder)):
        drawn = get(holder, order)
        kind = raw.FPDFPageObj_GetType(drawn)
        if kind != raw.FPDF_PAGEOBJ_TEXT:
            others.append(_Other(drawn, order, kind == raw.FPDF_PAGEOBJ_IMAGE))
        else:
            raw.FPDFPageObj_GetMatrix(drawn, matrix)
            raw.FPDFTextObj_GetFontSize(drawn, size)
            upright = abs(matrix.b) + abs(matrix.c) < 0.001 and matrix.a > 0 and matrix.d > 0
            height = size.value * matrix.d if upright else 0.0
            texts.append(_Text(drawn, order, matrix.e, matrix.f, height))
    return texts, others


def _box(drawn: object) -> tuple[float, float, float, float]:
    import pypdfium2.raw as raw

    left, bottom, right, top = c_float(), c_float(), c_float(), c_float()
    raw.FPDFPageObj_GetBounds(drawn, left, bottom, right, top)
    return left.value, bottom.value, right.value, top.value


def _shown(texts: Sequence[_Text], text_page: object) -> list[str]:
    import pypdfium2.raw as raw

    letters = (c_ushort * 256)()
    shown = []
    for text in texts:
        size = raw.FPDFTextObj_GetText(text.raw, text_page, letters, sizeof(letters))
        if size > sizeof(letters):
            letters = (c_ushort * (size // 2))()
            raw.FPDFTextObj_GetText(text.raw, text_page, letters, size)
        shown.append(bytes(letters)[: max(0, size - 2)].decode("utf-16-le", "replace"))
    return shown


def _is_hidden(script: _Script, images: Sequence[_Other]) -> bool:
    import pypdfium2.raw as raw

    texts = [script.base, *script.texts]
    invisible = raw.FPDF_TEXTRENDERMODE_INVISIBLE
    if any(raw.FPDFTextObj_GetTextRenderMode(each.raw) == invisible for each in texts):
        return True
    for other in images:
        if other.order > script.texts[0].order:
            left, bottom, right, top = other.box
            if left <= script.left <= right and bottom <= script.texts[0].y <= top:
                return True
    return False


def _meets_a_drawing(script: _Script, others: Sequence[_Other], lefts: Sequence[float]) -> bool:
    size, foot = script.base.size, script.base.y
    first = bisect_left(lefts, script.base.right - _ROOT_BEFORE * size)
    last = bisect_right(lefts, script.right + size)
    for other in others[first:last]:
        left, bottom, right, top = other.box
        over_what_follows = bottom > foot + _OVER * size
        reach = size if over_what_follows else 2 * _TOUCHING * size
        is_flat = top - bottom <= _TOUCHING * size
        if (
            left <= script.right + reach
            and right > script.right
            and (over_what_follows or not is_flat)
            and bottom < foot + size
            and top > foot
        ):
            return True
    return False


def _scripts(texts: Sequence[_Text]) -> Iterator[_Script]:
    before: _Text | None = None
    script: _Script | None = None
    doubtful = False
    for text in texts:
        if not text.size or before is None:
            before, doubtful = (text, False) if text.size else (None, False)
            if script is not None:
                yield script
            script = None
            continue
        if script is not None:
            gap = (text.x - script.right) / script.base.size
            if text.goes_on_from(script.texts[-1]) and -_TOUCHING <= gap <= _WORD_GAP:
                script.texts.append(text)
                continue
            yield script
        base = before if script is None else script.base
        off_the_line = (
            text.size < _SMALLER * base.size
            and _OFF_THE_LINE * base.size < abs(text.y - base.y) < base.size
        )
        ends = (
            []
            if not off_the_line
            else [base.right]
            if script is None
            else [
                base.right,
                script.right,
            ]
        )
        if any(abs(text.x - end) <= _TOUCHING * base.size for end in ends) and not base.is_blank:
            script = _Script(base, doubtful, [text])
            continue
        doubtful = off_the_line or (doubtful and text.goes_on_from(base))
        before, script = text, None
    if script is not None:
        yield script


def _is_crowded(script: _Script, near: Sequence[_Text]) -> bool:
    base = script.base
    slack = _OVERLAP * base.size
    left, right = script.left, script.right
    line = _OFF_THE_LINE * base.size
    on_the_line = [each.x for each in near if abs(each.y - base.y) <= line]
    for each in near:
        ahead, height = each.x - right, each.y - base.y
        if ahead > _WORD_GAP * base.size or each.is_blank:
            continue
        if ahead < -slack and each.right > left + slack:
            return True
        if abs(height) <= line or height * script.rise < 0:
            continue
        if ahead >= -slack:
            if not any(right - slack <= x <= each.x for x in on_the_line):
                return True
        elif each.x >= base.right - slack:
            return True
    return False


def _written_in(
    text: str,
    texts: Sequence[_Text],
    shown: Sequence[str],
    found: Sequence[_Script],
    paired: Collection[int],
) -> str:
    parts, starts, length = [], {}, 0
    for each, words in zip(texts, shown, strict=True):
        starts[each.order] = length
        parts.append("".join(letter for letter, _ in _letters(words)))
        length += len(parts[-1])
    drawn = "".join(parts)
    words_of = {each.order: words for each, words in zip(texts, shown, strict=True)}
    letters = _letters(text)
    flat = "".join(letter for letter, _ in letters)

    wanted = set()
    marked = set()
    for script in found:
        start = starts[script.texts[0].order]
        number = "".join(words_of[each.order] for each in script.texts).strip()
        end = start + len(number)
        if _NUMBER.fullmatch(number) and _can_carry(
            words_of[script.base.order], drawn[end : end + 1], script.base.order in paired
        ):
            first = max(0, start - _BEFORE)
            key = (drawn[first : end + _AFTER], start - first, len(number), script.level)
            wanted.add(key)
            marked.add((start, len(number), script.level))

    kept = list(text)
    sought = {around for around, *_ in wanted}
    all_in_text, all_on_page = _places(flat, sought), _places(drawn, sought)
    for around, skipped, length, level in wanted:
        in_text, on_page = all_in_text[around], all_on_page[around]
        if len(in_text) != len(on_page) or any(
            (place + skipped, length, level) not in marked for place in on_page
        ):
            continue
        for place in in_text:
            first = letters[place + skipped][1]
            last = letters[place + skipped + length - 1][1]
            number = text[first : last + 1]
            if first and not text[first - 1].isspace() and _NUMBER.fullmatch(number):
                kept[first : last + 1] = [scripted(number, level), *[""] * (last - first)]
    return "".join(kept)


def _can_carry(base: str, after: str, paired: bool) -> bool:
    end = base[-1:]
    if not end or end.isspace() or end in _SLASHES or after in _ROOTS:
        return False
    return not (end.isdigit() and (paired or after in _SLASHES))


def _letters(text: str) -> list[tuple[str, int]]:
    seen = [(each, at) for at, each in enumerate(text) if each.isprintable() and each != " "]
    if text.isascii():
        return seen
    return [
        (letter, at)
        for character, at in seen
        for letter in unicodedata.normalize("NFKC", character)
        if letter != " "
    ]


def _places(text: str, wanted: Collection[str]) -> dict[str, list[int]]:
    found: dict[str, list[int]] = {each: [] for each in wanted}
    for size in {len(each) for each in wanted}:
        for at in range(len(text) - size + 1):
            here = found.get(text[at : at + size])
            if here is not None:
                here.append(at)
    return found
