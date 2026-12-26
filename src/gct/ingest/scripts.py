from __future__ import annotations

import re

_MARKED = "0123456789+-\u2212\u2013=()"
_RAISED = dict(
    zip(
        f"{_MARKED}abcdefghijklmnoprstuvwxyz",
        "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ",
        strict=True,
    )
)
_LOWERED = dict(
    zip(f"{_MARKED}aehijklmnoprstuvx", "₀₁₂₃₄₅₆₇₈₉₊₋₋₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ", strict=True)
)
_READS_THE_SAME = frozenset(" *†‡§¶°º™®©℠′″'\"’”,.;:")
_ORDINALS = ("st", "nd", "rd", "th")
_AFTER_A_WORD = re.compile(r"([^\W\d_]{2}|[0-9]|\s|^)$")
_AFTER_ONE_LETTER = re.compile(r"(?<![^\W_])[^\W\d_]$")

LETTERS_BEFORE = 3


def scripted(text: str, level: int, before: str = "") -> str:
    words = text.strip()
    if level == 0 or _reads_plainly(words, level, before):
        return text
    forms = _RAISED if level > 0 else _LOWERED
    if before[-1:] not in forms.values():
        if set(forms.values()).issuperset(words):
            return text
        if forms.keys() >= set(words):
            return text.replace(words, "".join(forms[each] for each in words))
    return text.replace(words, f"{'^' if level > 0 else '_'}({words})")


def _reads_plainly(words: str, level: int, before: str) -> bool:
    if _READS_THE_SAME.issuperset(words):
        return "*" not in words or _AFTER_A_WORD.search(before) is not None
    if level < 0 or words.casefold() not in _ORDINALS:
        return False
    return before[-1:].isdigit() or (
        words.casefold() == "th" and _AFTER_ONE_LETTER.search(before) is not None
    )
