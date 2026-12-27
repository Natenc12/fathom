from __future__ import annotations

import unicodedata
from collections.abc import Callable, Sequence
from functools import cache
from itertools import groupby

from gct.ingest.scripts import Piece, joined

_MIRRORED = str.maketrans("()[]{}<>«»‹›≤≥", ")(][}{><»«›‹≥≤")
_CLOSED_BY = {"(": ")", "[": "]", "{": "}"}
_LAM = "\u0644"
_STRETCH = "\u0640"


def holds_right_to_left(text: str) -> bool:
    return not text.isascii() and any(
        unicodedata.bidirectional(letter) in ("R", "AL", "AN") for letter in text
    )


def _every_form(_: str) -> bool:
    return True


def in_drawing_order(
    pieces: Sequence[Piece], from_the_right: bool, has_form: Callable[[str], bool] = _every_form
) -> list[Piece]:
    letters = [(letter, level) for text, level in pieces for letter in text]
    text = "".join(letter for letter, _ in letters)
    if not letters or not (from_the_right or holds_right_to_left(text)):
        return list(pieces)
    depths = _depths(text, from_the_right)
    shaped = _joined_up(text, has_form)
    clusters: list[tuple[int, list[Piece]]] = []
    for (letter, level), form, depth in zip(letters, shaped, depths, strict=True):
        if unicodedata.combining(letter) and clusters:
            _, cluster = clusters[-1]
            cluster.insert(0 if clusters[-1][0] % 2 else len(cluster), (form, level))
        else:
            clusters.append((depth, [(form.translate(_MIRRORED) if depth % 2 else form, level)]))
    for least in range(max(depths), 0, -1):
        turned: list[tuple[int, list[Piece]]] = []
        for is_turned, run in groupby(clusters, key=lambda each: each[0] >= least):
            found = list(run)
            turned += found[::-1] if is_turned else found
        clusters = turned
    return joined(piece for _, cluster in clusters for piece in cluster)


def _depths(text: str, from_the_right: bool) -> list[int]:
    base = "R" if from_the_right else "L"
    kinds = _with_digits([unicodedata.bidirectional(letter) for letter in text], base)
    sides = [{"L": "L", "R": "R", "D": "R"}.get(kind, "") for kind in kinds]
    _match_brackets(text, sides, base)
    before = base
    at = 0
    for side, run in groupby(sides):
        end = at + len(list(run))
        if side:
            before = side
        else:
            after = sides[end] if end < len(sides) else base
            sides[at:end] = [before if before == after else base] * (end - at)
        at = end
    return [
        2 if kind == "D" or (side == "L" and from_the_right) else int(side == "R")
        for kind, side in zip(kinds, sides, strict=True)
    ]


def _match_brackets(text: str, sides: list[str], base: str) -> None:
    waiting: list[tuple[int, str]] = []
    pairs: list[tuple[int, int]] = []
    for at, letter in enumerate(text):
        if letter in _CLOSED_BY:
            waiting.append((at, _CLOSED_BY[letter]))
        elif waiting and letter == waiting[-1][1]:
            pairs.append((waiting.pop()[0], at))
    for first, last in sorted(pairs):
        inside = {side for side in sides[first + 1 : last] if side}
        before = next((side for side in reversed(sides[:first]) if side), base)
        if inside:
            sides[first] = sides[last] = base if base in inside else before


def _with_digits(classes: Sequence[str], base: str) -> list[str]:
    kinds: list[str] = []
    european: list[bool] = []
    strong = base
    for each in classes:
        if each in ("L", "R", "AL"):
            strong = each
            kinds.append("L" if each == "L" else "R")
        elif each in ("EN", "AN"):
            kinds.append("L" if strong == "L" and each == "EN" else "D")
        else:
            kinds.append("")
        european.append(each == "EN" and strong != "AL")
    for at, each in enumerate(classes):
        around = [near for near in (at - 1, at + 1) if 0 <= near < len(classes)]
        if each == "ET":
            kinds[at] = next((kinds[near] for near in around if european[near]), "")
        elif len(around) == 2 and all(
            european[near] or (each == "CS" and kinds[near] == "D") for near in around
        ):
            kinds[at] = kinds[at - 1] if each in ("ES", "CS") else kinds[at]
    return kinds


def _joined_up(text: str, has_form: Callable[[str], bool]) -> list[str]:
    forms = _forms()
    drawn = list(text)
    bases = [at for at, letter in enumerate(text) if not unicodedata.combining(letter)]
    for number, at in enumerate(bases):
        letter = text[at]
        if letter not in forms:
            continue
        before = text[bases[number - 1]] if number else ""
        after = text[bases[number + 1]] if number + 1 < len(bases) else ""
        if before == _LAM and before + letter in forms:
            lam = bases[number - 1]
            is_final = number > 1 and _joins_on(text[bases[number - 2]])
            ligature = forms[before + letter]["<final>" if is_final else "<isolated>"]
            if has_form(ligature):
                drawn[lam], drawn[at] = ligature, ""
                continue
        is_final = _joins_on(before) and "<final>" in forms[letter]
        is_initial = _joins_on(letter) and (after == _STRETCH or "<final>" in forms.get(after, {}))
        name = {
            (True, True): "<medial>",
            (True, False): "<final>",
            (False, True): "<initial>",
            (False, False): "<isolated>",
        }[is_final, is_initial]
        form = forms[letter].get(name, letter)
        drawn[at] = form if has_form(form) else letter
    return drawn


def _joins_on(letter: str) -> bool:
    return letter == _STRETCH or "<initial>" in _forms().get(letter, {})


@cache
def _forms() -> dict[str, dict[str, str]]:
    forms: dict[str, dict[str, str]] = {}
    for code in [*range(0xFB50, 0xFBB2), *range(0xFBD3, 0xFC00), *range(0xFE80, 0xFEFD)]:
        kind, *parts = unicodedata.decomposition(chr(code)).split() or [""]
        letters = "".join(chr(int(part, 16)) for part in parts)
        if len(letters) == 1 or (len(letters) == 2 and letters[0] == _LAM):
            forms.setdefault(letters, {})[kind] = chr(code)
    return forms
