from __future__ import annotations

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


def scripted(text: str, level: int) -> str:
    words = text.strip()
    if level == 0 or _READS_THE_SAME.issuperset(words):
        return text
    if level > 0 and words.casefold() in _ORDINALS:
        return text
    forms = _RAISED if level > 0 else _LOWERED
    if set(forms.values()).issuperset(words):
        return text
    if forms.keys() >= set(words):
        shown = "".join(forms[each] for each in words)
    else:
        shown = f"{'^' if level > 0 else '_'}({words})"
    return text.replace(words, shown)
