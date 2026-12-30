from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable, Iterable, Iterator, Mapping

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
_SHOWN = r" (?:(?:only|also|just|both|itself) )?shows?(?!\w)"
_SEEN_RE = re.compile(
    r"(?<![\w.])(?:"
    r"(?P<held>(?i:picture|graph|chart|diagram)s? (?:in|of(?= source)) )(?:sources? )?"
    rf"(?P<drawn>{_SOME})"
    rf"|(?P<source>[Ss])ources? (?P<called>{_SOME})(?={_SHOWN})"
    rf"|(?P<shows>{_SOME})(?={_SHOWN}))"
)
_SENTENCE_ENDS_RE = re.compile(r"[.!?][^\s\w\[]{0,3}(?: *\[S\d+\])*(?=\s|\Z)|\n")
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


def _sentences(text: str) -> Iterator[str]:
    start = 0
    for each in _SENTENCE_ENDS_RE.finditer(text):
        yield text[start : each.end()]
        start = each.end()
    yield text[start:]


def _in_places(
    labels: str, sources: Mapping[int, RetrievedChunk], *, seen: bool = False
) -> str | None:
    ordinals = [int(each[1]) for each in _LABEL_RE.finditer(labels)]
    if not sources.keys() >= set(ordinals):
        return None
    if seen and any(sources[each].picture is None for each in ordinals):
        return None
    *others, last = dict.fromkeys(_place(sources[each]) for each in ordinals)
    joined = " or " if " or" in labels else " and "
    return joined.join([", ".join(others), last]) if others else last


def _put(found: re.Match[str], places: str, before: str) -> str:
    starts = found["source"] == "S" or _STARTS_A_SENTENCE_RE.search(
        found.string[max(0, found.start() - 12) : found.start()]
    )
    return before + (places[0].upper() + places[1:] if starts and not before else places)


def named_by_place(
    reply: str, told: Iterable[str], sources: Mapping[int, RetrievedChunk]
) -> Callable[[str], str]:
    def name(found: re.Match[str]) -> str:
        places = _in_places(found["spoken_of"] or found["called"] or found["speaks"], sources)
        return found[0] if places is None else _put(found, places, found["before"] or "")

    def name_seen(found: re.Match[str]) -> str:
        labels = found["drawn"] or found["called"] or found["shows"]
        places = _in_places(labels, sources, seen=True)
        return found[0] if places is None else _put(found, places, found["held"] or "")

    def cites_what_it_calls_seen(sentence: str) -> bool:
        return all(
            f"[{label[0]}]" in sentence
            for found in _SEEN_RE.finditer(sentence)
            if name_seen(found) != found[0]
            for label in _LABEL_RE.finditer(found[0])
        )

    def named(text: str) -> str:
        return _AS_A_SOURCE_RE.sub(name, _SEEN_RE.sub(name_seen, text))

    if (
        not (_AS_A_SOURCE_RE.search(reply) or _SEEN_RE.search(reply))
        or not all(map(cites_what_it_calls_seen, _sentences(reply)))
        or _has_such_names(part for each in sources.values() for part in (each.file, each.text))
        or _has_such_names(_CITATION_RE.sub("", each) for each in (*told, named(reply)))
    ):
        return str
    return named
