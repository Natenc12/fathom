from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable, Iterable, Mapping

from gct.contracts import SPEAKER_NOTES, RetrievedChunk
from gct.grounder.quoting import quoted_name

_ONE = r"S[1-9]\d{0,2}(?![\w'’])"
_SOME = rf"{_ONE}(?:(?:, and|, or|,| and| or) {_ONE}){{0,9}}"
_SPEAKS = (
    r" (?:(?:only|also|just|both|itself) )?(?:"
    r"(?:say|mention|discusse?)s?|puts? it|gives? (?:no|only)"
    r"|(?:state|define|note|list|report|name|explain)s?"
    r" (?:the|an?|that|only|no|nothing|it|what|why|how)"
    r"|do(?:es)?(?: not|n['’]t) (?:say|mention|describe|discuss|state|define|list|name|explain)"
    r")(?!\w)"
)
_AS_A_SOURCE_RE = re.compile(
    r"(?<![\w.])(?:(?P<before>[Aa]ccording to |(?:text|note|notice|excerpt|heading|sentence) in )"
    rf"(?P<spoken_of>{_SOME})"
    rf"|(?P<source>[Ss])ources? (?P<called>{_SOME})(?={_SPEAKS}| contains?(?!\w))"
    rf"|(?P<speaks>{_SOME})(?={_SPEAKS}))"
)
_LABEL_RE = re.compile(r"S(\d+)")
_CITATION_RE = re.compile(r"\[S\d+\]")
_NAMED_LIKE_A_LABEL_RE = re.compile(
    r"(?<![\w’])(?<!\w')"
    r"(?:S(?:\s?\d|[_(]{1,2}\{?\d|[_(]{1,2}\{?[a-z](?![^\W_])|n(?!\w))|s\d)"
)
_SQUARED_RE = re.compile("(?<=[Ss])[⁰¹²³⁴-⁹]")
_STARTS_A_SENTENCE_RE = re.compile(r"(?:^|[.!?]\s|\n)[\s*_\-•]*\Z")


def _place(source: RetrievedChunk) -> str:
    unit = "slide" if source.file.lower().endswith(".pptx") else "page"
    notes = "the speaker notes of " if source.part == SPEAKER_NOTES else ""
    return f"{notes}{unit} {source.page_or_slide} of {quoted_name(source.file)}"


def _has_such_names(told: Iterable[str]) -> bool:
    return any(
        _NAMED_LIKE_A_LABEL_RE.search(unicodedata.normalize("NFKC", _SQUARED_RE.sub("", each)))
        for each in told
    )


def named_by_place(
    reply: str, told: Iterable[str], sources: Mapping[int, RetrievedChunk]
) -> Callable[[str], str]:
    def name(found: re.Match[str]) -> str:
        labels = found["spoken_of"] or found["called"] or found["speaks"]
        ordinals = [int(each[1]) for each in _LABEL_RE.finditer(labels)]
        if not sources.keys() >= set(ordinals):
            return found[0]
        *others, last = dict.fromkeys(_place(sources[each]) for each in ordinals)
        joined = " or " if " or" in labels else " and "
        places = joined.join([", ".join(others), last]) if others else last
        before = found["before"] or ""
        starts = found["source"] == "S" or _STARTS_A_SENTENCE_RE.search(
            found.string[max(0, found.start() - 12) : found.start()]
        )
        return before + (places[0].upper() + places[1:] if starts and not before else places)

    def named(text: str) -> str:
        return _AS_A_SOURCE_RE.sub(name, text)

    if (
        not _AS_A_SOURCE_RE.search(reply)
        or _has_such_names(part for each in sources.values() for part in (each.file, each.text))
        or _has_such_names(_CITATION_RE.sub("", each) for each in (*told, named(reply)))
    ):
        return str
    return named
