from __future__ import annotations

import re
from collections.abc import Callable

AS_LATEX = (
    r"Write formulas in LaTeX, between \( and \), never with dollar signs. Words, units, plain "
    r"numbers and code stay as they are."
)
ON_ITS_OWN_LINE = r"Put a long formula on a line of its own, between \[ and \]."
IN_ONE_LINE = r"Keep a formula in its line: never use \[ and \]."
AS_STATED = (
    "Copy a formula from the course material as it stands there; do not correct or complete it. "
    "If part of it is garbled on the page, write the clear part and say that the rest cannot be "
    "read."
)
WITH_NUMBERS = (
    "Putting numbers into it is fine. So is showing the steps of a calculation the material "
    "supports."
)
WHERE_NO_ANSWER = (
    "If a hint or question needs a formula that is not part of the answer, copy it as the course "
    "material states it; do not correct or complete it, and do not use a garbled one."
)
LABEL_OUTSIDE = "Citation labels go after the formula, not inside it."

CODE = r"`{3}[\s\S]*?`{3}|(?<!`)`+[^`\n]+`+"
_UNMARKED = r"[^\\]|\\[^()\[\]]"
_NESTED = rf"\\\((?:{_UNMARKED})*?\\\)"
_ENVIRONMENTS = r"(?:align|gather|equation|multline)(?:ed|at)?\*?|cases|array|[pbvBV]?matrix"
_FOUND = re.compile(
    "|".join(
        [
            rf"{CODE}|\\\[(?:[0-9]+|[A-Za-z]{{3,}}(?: [A-Za-z]+)*)\\\]",
            rf"(?<!\\)\\\((?P<inline>(?:\\text\{{[^{{}}\\]*(?:{_NESTED}[^{{}}\\]*)+\}}"
            rf"|{_UNMARKED}){{1,4000}}?)\\\)",
            rf"(?<!\\)\\\[(?P<display>(?:{_NESTED}|{_UNMARKED}){{1,4000}}?)\\\]",
            rf"(?P<environment>\\begin\{{(?P<name>{_ENVIRONMENTS})\}}[\s\S]{{0,4000}}?"
            r"\\end\{(?P=name)\})",
            r"\$\$(?=[^$]*\\[A-Za-z])(?P<dollars>[^$]{1,4000}?)\$\$",
            r"(?<![\\$A-Za-z0-9])\$(?![\s$])(?=[^$\n]*\\[A-Za-z])"
            r"(?P<dollar>(?:[^$\\\n]|\\[^()\[\]\n]){1,4000}?)(?<!\s)\$(?![$A-Za-z0-9])",
            r"(?<![^\s(])\\[(\[](?=(?:[^\\\n=^_]|\\[^A-Za-z()\[\]\n])*(?:\\[A-Za-z]|[=^_]))"
            r"(?P<open>(?:[^\\\n]|\\[^()\[\]\n])*)(?:\\[)\]])?",
        ]
    )
)
_FORMULA_KINDS = ("inline", "display", "environment", "dollars", "dollar")
_RAISED_OR_LOWERED = re.compile(r"[\^_](?:\([^()]*\)|-?\w+|.)")
_NUMBER_IN_BRACKETS = re.compile(r"\[[0-9]+\]")

_NAMED_SIGNS = (
    "alpha α beta β gamma γ delta δ epsilon ε varepsilon ε zeta ζ eta η theta θ vartheta ϑ "
    "iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ sigma σ tau τ upsilon υ phi φ varphi φ "
    "chi χ psi ψ omega ω Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Phi Φ Psi Ψ Omega "
    "Ω sum ∑ prod ∏ int ∫ iint ∬ oint ∮ partial ∂ nabla ∇ infty ∞ cdot · colon : times × div "
    "÷ pm ± mp ∓ ast * circ ° degree ° le ≤ leq ≤ leqslant ≤ ge ≥ geq ≥ geqslant ≥ lt < gt > "
    "ne ≠ neq ≠ approx ≈ sim ~ equiv ≡ propto ∝ ll ≪ gg ≫ in ∈ notin ∉ subset ⊂ subseteq ⊆ "
    "supset ⊃ cup ∪ cap ∩ bigcup ⋃ bigcap ⋂ setminus ∖ emptyset ∅ varnothing ∅ to → "
    "rightarrow → Rightarrow ⇒ implies ⇒ leftarrow ← leftrightarrow ↔ Leftrightarrow ⇔ iff ⇔ "
    "mapsto ↦ forall ∀ exists ∃ neg ¬ lnot ¬ land ∧ wedge ∧ lor ∨ vee ∨ perp ⊥ parallel ∥ mid "
    "| vert | lvert | rvert | Vert ‖ ldots … dots … lVert ‖ rVert ‖ nleq ≰ nleqslant ≰ ngeq ≱ "
    "ngeqslant ≱ nless ≮ ngtr ≯ nsubset ⊄ nsupset ⊅ nsubseteq ⊈ nsupseteq ⊉ nsim ≁ ncong ≇ "
    "nmid ∤ nparallel ∦ nprec ⊀ nsucc ⊁ nexists ∄ notni ∌ nrightarrow ↛ nleftarrow ↚ "
    "nRightarrow ⇏ nLeftarrow ⇍ gets ← dotsc … dotsb … dotsm … dotso … dotsi … cdots … vdots "
    "… ell ℓ prime ′ langle ⟨ rangle ⟩ lfloor ⌊ rfloor ⌋ lceil ⌈ rceil ⌉"
).split()
_SIGNS = dict(zip(_NAMED_SIGNS[::2], _NAMED_SIGNS[1::2], strict=True))
_ACCENTS = {
    "hat": "\u0302",
    "widehat": "\u0302",
    "bar": "\u0304",
    "overline": "\u0304",
    "tilde": "\u0303",
    "widetilde": "\u0303",
    "dot": "\u0307",
    "ddot": "\u0308",
    "vec": "\u20d7",
}
_RAISED = str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")

_GIVEN = r"\s*(?:\{([^{}]*)\}|(\\[A-Za-z]+|[^\s\\{}]))"
_ACCENTED = "[\u0300-\u036f\u20d7]?"
_SINGLE = re.compile(rf"\\[A-Za-z]+{_ACCENTED}|\d+(?:\.\d+)?|.{_ACCENTED}|\([^()]*\)")
_ONE_WORD = re.compile("[^\\W_](?:[^\\W_]|[\u0300-\u036f])*")
_KEPT = str.maketrans("\ue000\ue001\ue002\ue003\ue004\ue005", "{}&%$#")


def _wrapped(words: str, alone: re.Pattern[str] = _SINGLE) -> str:
    words = words.strip()
    return words if alone.fullmatch(words) or _SINGLE.fullmatch(words) else f"({words})"


def _accent(found: re.Match[str]) -> str:
    words = _given(found, 2).strip()
    if _SINGLE.fullmatch(words) and not words.startswith("("):
        return words + _ACCENTS[found[1]]
    return f"{found[1].removeprefix('wide').replace('overline', 'bar')}({words})"


def _given(found: re.Match[str], group: int) -> str:
    return found[group] if found[group] is not None else found[group + 1]


def _named(found: re.Match[str]) -> str:
    known = found[1][1:] in _SIGNS
    return f"{found[1]} {found[2]}" if known else f"{found[1]}({found[2].strip()})"


type _Step = tuple[re.Pattern[str], Callable[[re.Match[str]], str]]

_STEPS: list[_Step] = [
    (
        re.compile(
            r"\\(?:text|textbf|textit|textrm|textsf|texttt|textsc|textnormal|textup|emph|mathrm"
            r"|mathbf|mathit|mathsf|mathtt|mathbb|mathbbm|mathcal|mathscr|mathfrak"
            r"|mathnormal|boldsymbol|bm|pmb|operatorname\*?|mbox|hbox|boxed|mathop|mathbin"
            r"|mathrel|mathord|mathopen|mathclose|mathpunct|mathinner"
            rf")(?![A-Za-z]){_GIVEN}"
        ),
        lambda found: _given(found, 1),
    ),
    (re.compile(rf"\\({'|'.join(_ACCENTS)})(?![A-Za-z]){_GIVEN}"), _accent),
    (
        re.compile(rf"\\[dtc]?frac(?![A-Za-z]){_GIVEN}{_GIVEN}"),
        lambda found: f" {_wrapped(_given(found, 1))}/{_wrapped(_given(found, 3))} ",
    ),
    (
        re.compile(rf"\\[dt]?binom(?![A-Za-z]){_GIVEN}{_GIVEN}"),
        lambda found: f" ({_given(found, 1).strip()} choose {_given(found, 3).strip()}) ",
    ),
    (
        re.compile(rf"\\cancelto(?![A-Za-z]){_GIVEN}{_GIVEN}"),
        lambda found: f" {_wrapped(_given(found, 3))} → {_given(found, 1).strip()} ",
    ),
    (
        re.compile(rf"\\sqrt(?![A-Za-z])\s*(?:\[([^\]{{}}]*)\])?{_GIVEN}"),
        lambda found: f"{(found[1] or '').strip().translate(_RAISED)}√{_wrapped(_given(found, 2))}",
    ),
    (
        re.compile(r"([_^])\s*\{([^{}]*)\}"),
        lambda found: found[1] + _wrapped(found[2], _ONE_WORD),
    ),
    (
        re.compile(
            r"(\\(?!(?:[dtc]?frac|[dt]?binom|sqrt|cancelto)(?![A-Za-z]))[A-Za-z]+)"
            r"\s*\{([^{}]*)\}"
        ),
        _named,
    ),
    (re.compile(r"\{([^{}]*)\}"), lambda found: found[1]),
]
_BEFORE: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\\(?:begin|end)\s*\{[^{}]*\}(?:\s*\{[lcr|\s]*\})?"), " "),
    (re.compile(r"\\\\(?:\s*\[[^\]]*\])?"), "; "),
    (re.compile(r"\\[()\[\]]|\$"), ""),
    (re.compile(r"\\(?:left|right|middle)\s*\."), ""),
    (
        re.compile(
            r"\\(?:left|right|middle|[bB]igg?[lrm]?|displaystyle|textstyle|limits|nolimits)"
            r"(?![A-Za-z])"
        ),
        "",
    ),
    (re.compile(r"\\!"), ""),
    (re.compile(r"\\hspace\*?\s*\{[^{}]*\}"), " "),
    (re.compile(r"\\(?:[,;:> ]|q?quad(?![A-Za-z]))|[&~]"), " "),
]
_AFTER: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\\\|"), "‖"),
    (re.compile(r"\^°"), "°"),
    (re.compile(r"[\\{}]"), ""),
    (re.compile(r"\s+"), " "),
    (re.compile(r"([(\[]) | (?=[)\],;])"), r"\1"),
]


_MOST_PASSES = 200


def _plain(tex: str) -> str:
    words = re.sub(r"\\([{}&%$#])", lambda found: chr(0xE000 + "{}&%$#".index(found[1])), tex)
    for found, instead in _BEFORE:
        words = found.sub(instead, words)
    for _pass in range(_MOST_PASSES):
        before = words
        for step, change in _STEPS:
            words = step.sub(change, before)
            if words != before:
                break
        else:
            break
    words = re.sub(r"\\([A-Za-z]+)", lambda found: _SIGNS.get(found[1], found[1]), words)
    for found, instead in _AFTER:
        words = found.sub(instead, words)
    return re.sub(r";\s*$", "", words.translate(_KEPT)).strip()


def _formula(found: re.Match[str]) -> str | None:
    return next((found[kind] for kind in _FORMULA_KINDS if found[kind] is not None), None)


def _read(found: re.Match[str]) -> str:
    formula, unclosed = _formula(found), found["open"]
    if formula is not None:
        return _plain(formula)
    if unclosed is None:
        return found[0]
    words = _plain(re.sub(r"(?<!\\)\$", r"\\$", unclosed))
    same = len(_NUMBER_IN_BRACKETS.findall(words)) == len(_NUMBER_IN_BRACKETS.findall(unclosed))
    return words + " " * found[0][-1:].isspace() if same else found[0]


def in_plain_words(text: str) -> str:
    return _FOUND.sub(_read, text)


def without_raised(text: str) -> str:
    return _FOUND.sub(lambda found: _RAISED_OR_LOWERED.sub(" ", _read(found)), text)


def masked(text: str) -> str:
    return _FOUND.sub(
        lambda found: found[0] if _formula(found) is None else "x" * len(found[0]), text
    )


def split_outside(text: str, mark: str) -> list[str]:
    whole = _FOUND.sub(
        lambda found: found[0] if _formula(found) is None else found[0].replace(mark, "\0"), text
    )
    return [part.replace("\0", mark) for part in whole.split(mark)]
