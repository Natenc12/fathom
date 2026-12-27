from __future__ import annotations

import re
import sqlite3
import threading
import unicodedata
from collections import Counter
from collections.abc import Collection, Iterable, Iterator, Mapping, Sequence
from contextlib import closing
from dataclasses import dataclass
from itertools import chain
from os.path import commonprefix
from typing import TYPE_CHECKING

from gct.ingest.parse import NOTES_HEADING, split_slide
from gct.library import adding, schema
from gct.library.course_map import heading
from gct.library.store import Library
from gct.search import keyword, meaning, model
from gct.search.passages import _snapshot
from gct.text_forms import comparable, one_spelling

if TYPE_CHECKING:
    import numpy as np
    import numpy.typing as npt

MOST_PAGES = 6
MOST_OF_ONE_FILE = 3
FEW_PAGES = 2
MOST_WORDS = 12
MOST_LETTERS = 300
PAGES_READ_AT_ONCE = 2000
CLOSE_IN_MEANING = 0.36
NEAR_THE_CLOSEST = 0.1
SNIPPET_LENGTH = 90
BEFORE_THE_MATCH = 30

_MARKS = "".join(
    filter(lambda each: unicodedata.category(each)[0] == "M", map(chr, range(0x300, 0x1800)))
)
_WITHOUT_SPACES = (
    "\u0e01-\u0e3a\u0e40-\u0e4e\u0e50-\u0e59\u0e80-\u0eff\u1000-\u1049\u1050-\u109d"
    "\u1780-\u17d3\u17dc-\u17e9\u3005-\u3007\u3040-\u309f\u30a1-\u30fa\u30fc-\u30ff"
    "\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f\U00020000-\U0003ffff"
)
_RUN = re.compile(f"[{_WITHOUT_SPACES}]+")
_MARK = re.compile(f"[{_MARKS}]")
_ACCENT = re.compile("[\u0300-\u036f]")
_BETWEEN_WORDS = re.compile(f"(?:[^\\w{_MARKS}]|_)+")
_PRINTED_BETWEEN = re.compile(f"[^\\w\x00-\x7f{_MARKS}]+")
_ASCII_WORDS = {code: " " for code in range(128) if not chr(code).isalnum()}
_PRINTED_WORD = re.compile(f"{_RUN.pattern}|(?:[^\\W_{_WITHOUT_SPACES}]|{_MARK.pattern})+")
_WITH_SCRIPTS = re.compile(
    r"(?<![^\W_])[^\W_]++(?=[\^_])(?:(?:[\^_]\(\w++\)|\^)[^\W_]++)*+(?:[\^_]\(\w++\))?"
)
_BROKEN_WORD = r"(?<![^\W\d_])([^\W\d_]++)[-\u2010]{}([^\W\d_]+)"
_BROKEN_AT_LINE_END = re.compile(_BROKEN_WORD.format(r"[^\S\n]*\n\s*"))
_BROKEN_ON_ONE_LINE = re.compile(_BROKEN_WORD.format(" "))
_ARABIC = re.compile("[\u0620-\u064a]+")
_JOINED_LETTERS = frozenset("وفبكل")
_ARTICLES = frozenset(f"{one}{two}" for one in ("", *"وف") for two in ("ال", "بال", "كال", "لل"))
_ENOUGH_TIMES = 1.2

_FILES = """
    SELECT documents.id, classes.name FROM documents JOIN classes ON classes.id = class_id
    ORDER BY classes.name, filename, documents.id
"""
_PAGES = "SELECT page_or_slide, text FROM pages WHERE document_id = ? ORDER BY page_or_slide"
_VECTORS = f"""
    SELECT passages.id, page_or_slide, vector FROM passages
    LEFT JOIN passage_vectors ON passage_id = passages.id
        AND passage_vectors.model = '{model.NAME}' AND length(vector) = {4 * model.DIMENSIONS}
    WHERE document_id = ? AND {schema.CURRENT}
"""


@dataclass(frozen=True)
class FoundPage:
    document_id: str
    page: int
    title: list[str]
    snippet: list[str]


@dataclass(frozen=True, slots=True, eq=False)
class _Page:
    document_id: str
    page: int
    heading: str
    text: str


@dataclass(frozen=True)
class _Vectors:
    places: list[tuple[int, int]]
    matrix: npt.NDArray[np.float32]
    complete: bool


@dataclass(frozen=True)
class _Word:
    forms: frozenset[str]
    title_forms: frozenset[str]
    whole: dict[_Page, int]
    counts: dict[_Page, int]
    inside: str = ""


class PageFinder:
    def __init__(self, load_model: meaning.ModelLoader = meaning.load_model) -> None:
        self._load_model = load_model
        self._one_at_a_time = threading.Lock()
        self._pages: dict[str, list[_Page]] = {}
        self._vectors: dict[str, _Vectors] = {}

    def find(
        self, library: Library, query: str, here: str | None = None, without: Collection[str] = ()
    ) -> list[FoundPage]:
        query = query[:MOST_LETTERS].encode(errors="ignore").decode()
        words = _asked_words(query)[:MOST_WORDS]
        with self._one_at_a_time:
            files = self._read(library, here, without)
            if not words:
                return []
            held = _holding(
                (page for each in files for page in self._pages[each]), words, _still_typed(query)
            )
            ordered = [(each.document_id, each.page) for each in _in_order(held, words, files)]
            with _snapshot(library) as connection:
                texts = _texts(connection, dict.fromkeys(_best(ordered)))
            found = [_shown(*each, held) for each in texts]
            if len(found) > FEW_PAGES or not _has_a_meaning(query):
                return found
            try:
                (asked,) = self._load_model().embed([query])
            except model.ModelError:
                return found
            with _snapshot(library) as connection:
                files = self._files(connection, here, without)
                close = self._close(connection, files, asked)
                more = _best([*ordered, *(place for place in close if place not in ordered)])
                texts = _texts(
                    connection, {place: close[place] for place in more if place not in ordered}
                )
            return [each for each in found if each.document_id in files] + [
                _shown(*each, held) for each in texts
            ]

    def _files(
        self, connection: sqlite3.Connection, here: str | None, without: Collection[str]
    ) -> dict[str, bool]:
        open_class = "" if here is None else here.strip().casefold()
        files = {
            document_id: name.casefold() == open_class
            for document_id, name in connection.execute(_FILES)
        }
        for gone in self._pages.keys() - files.keys():
            del self._pages[gone]
            self._vectors.pop(gone, None)
        left_out = adding.unfinished().union(without)
        return {each: is_here for each, is_here in files.items() if each not in left_out}

    def _read(
        self, library: Library, here: str | None, without: Collection[str]
    ) -> dict[str, bool]:
        while True:
            texts: dict[str, list[tuple[int, str]]] = {}
            with _snapshot(library) as connection:
                files = self._files(connection, here, without)
                for document_id in files.keys() - self._pages.keys():
                    texts[document_id] = connection.execute(_PAGES, (document_id,)).fetchall()
                    if sum(map(len, texts.values())) >= PAGES_READ_AT_ONCE:
                        break
            if not texts:
                return files
            for document_id, rows in texts.items():
                self._pages[document_id] = [_folded_page(document_id, *row) for row in rows]

    def _close(
        self,
        connection: sqlite3.Connection,
        files: Mapping[str, bool],
        asked: npt.NDArray[np.float32],
    ) -> dict[tuple[str, int], int]:
        import numpy as np

        near: list[tuple[float, bool, str, int, int]] = []
        for document_id, here in files.items():
            vectors = self._vectors.get(document_id)
            if vectors is None or not vectors.complete:
                vectors = self._vectors[document_id] = _vectors(connection, document_id)
            alike = vectors.matrix @ asked
            for row in np.flatnonzero(alike >= CLOSE_IN_MEANING):
                near.append((float(alike[row]), here, document_id, *vectors.places[row]))
        near.sort(key=lambda each: (-each[0], not each[1]))
        closest: dict[tuple[str, int], int] = {}
        for likeness, _, document_id, page, passage in near:
            if likeness >= near[0][0] - NEAR_THE_CLOSEST:
                closest.setdefault((document_id, page), passage)
        return closest


def _best(ordered: Collection[tuple[str, int]]) -> list[tuple[str, int]]:
    of_one: Counter[str] = Counter()
    first: list[tuple[str, int]] = []
    left: list[tuple[str, int]] = []
    for place in ordered:
        of_one[place[0]] += 1
        (first if of_one[place[0]] <= MOST_OF_ONE_FILE else left).append(place)
    best = {*[*first, *left][:MOST_PAGES]}
    return [place for place in ordered if place in best]


def _has_a_meaning(query: str) -> bool:
    letters = [each for each in _folded(query) if each.isalpha()]
    return len(letters) > 1 and all("LATIN" in unicodedata.name(each, "") for each in letters)


def _folded(text: str) -> str:
    if text.isascii():
        return text.lower()
    apart = unicodedata.normalize("NFD", one_spelling(comparable(text)).lower())
    return unicodedata.normalize("NFC", _ACCENT.sub("", apart))


def _only_words(text: str) -> str:
    folded = _folded(text)
    if not folded.isascii():
        folded = _RUN.sub(r" \g<0> ", _PRINTED_BETWEEN.sub(" ", folded))
    return folded.translate(_ASCII_WORDS) if folded.isascii() else _BETWEEN_WORDS.sub(" ", folded)


def _parts(text: str) -> tuple[str | None, str]:
    own, notes = split_slide(text)
    title = heading(own)
    if title is not None:
        own = own.lstrip().partition("\n")[2]
    return title, f"{own}\n{notes.removeprefix(NOTES_HEADING)}"


def _written_apart(text: str, broken_word: re.Pattern[str]) -> Iterator[tuple[int, int, str]]:
    if "^" in text or "_(" in text:
        for match in _WITH_SCRIPTS.finditer(text):
            if (together := keyword._level(match[0])) != match[0]:
                yield *match.span(), together
    for match in broken_word.finditer(text):
        yield *match.span(), match[1] + match[2]


def _with_joined(text: str) -> str:
    words = _only_words(text)
    if "^" in text or "_(" in text or "-\n" in text or "- \n" in text or "\u2010" in text:
        joined = [together for _, _, together in _written_apart(text, _BROKEN_AT_LINE_END)]
        return f"{words} {_only_words(' '.join(joined))}" if joined else words
    return words


def _folded_page(document_id: str, number: int, text: str) -> _Page:
    title, body = _parts(text)
    top = f" {_with_joined(title or '')} "
    return _Page(document_id, number, top, f"{top}{_with_joined(body)} ")


def _vectors(connection: sqlite3.Connection, document_id: str) -> _Vectors:
    import numpy as np

    rows = connection.execute(_VECTORS, (document_id,)).fetchall()
    ready = [row for row in rows if row[2] is not None]
    joined = b"".join(vector for _, _, vector in ready)
    return _Vectors(
        [(number, passage) for passage, number, _ in ready],
        np.frombuffer(joined, dtype="<f4").reshape(len(ready), model.DIMENSIONS),
        len(ready) == len(rows),
    )


def _asked_words(query: str) -> list[str]:
    marked = _MARK.search(one_spelling(comparable(query))) is not None
    words = [keyword._level(query)] if marked else keyword._words(query)
    return list(dict.fromkeys(part for word in words for part in _only_words(word).split()))


def _still_typed(query: str) -> str | None:
    return _only_words(keyword._level(query)).split(" ")[-1] or None


def _stems(words: Iterable[str]) -> dict[str, str]:
    given = list(words)
    numbered = [(number, word) for number, word in enumerate(given) if word.isascii()]
    with closing(sqlite3.connect(":memory:")) as index:
        index.execute("CREATE VIRTUAL TABLE asked USING fts5 (word, tokenize = 'porter unicode61')")
        index.execute("CREATE VIRTUAL TABLE asked_tokens USING fts5vocab (asked, instance)")
        index.executemany("INSERT INTO asked (rowid, word) VALUES (?, ?)", numbered)
        stems = dict(index.execute("SELECT doc, term FROM asked_tokens"))
    return {word: stems.get(number, word.strip()) for number, word in enumerate(given)}


def _holding(pages: Iterable[_Page], words: Sequence[str], typed: str | None) -> list[_Word]:
    held: list[_Word] = []
    for word in sorted(words, key=len, reverse=True):
        found = _word(pages, word, still_typed=word == typed)
        held.append(found)
        pages = found.counts
    return held


def _word(pages: Iterable[_Page], word: str, *, still_typed: bool) -> _Word:
    if _RUN.match(word):
        inside = {page: times for page in pages if (times := page.text.count(word))}
        return _Word(frozenset(), frozenset(), inside, inside, word)
    if _ARABIC.fullmatch(word):
        return _arabic_word(pages, word, still_typed=still_typed)
    stem = _stems([word])[word]
    root = commonprefix([word, stem]).removesuffix("e") or word
    start = f" {root}"
    starts_so = re.compile(f"{re.escape(start)}[^ ]*")
    met = {page: starts_so.findall(page.text) for page in pages if start in page.text}
    stems = _stems(set(chain.from_iterable(met.values())))
    whole = {each for each, its_stem in stems.items() if its_stem == stem}
    forms = whole | {each for each in stems if still_typed and each.startswith(f" {word}")}
    shown = frozenset(each[1:] for each in forms)
    return _Word(shown, shown, _times(met, whole), _times(met, forms))


def _arabic_word(pages: Iterable[_Page], word: str, *, still_typed: bool) -> _Word:
    met = {page: _behind_joined(page.text, word) for page in pages if word in page.text}
    before = {each: each.partition(word)[0] for each in set(chain.from_iterable(met.values()))}
    forms = {each for each in before if still_typed or each == f"{before[each]}{word}"}
    titles = {each for each in forms if before[each] not in _JOINED_LETTERS or word[:2] == "ال"}
    whole = {each for each in titles if each == f"{before[each]}{word}"}
    return _Word(frozenset(forms), frozenset(titles), _times(met, whole), _times(met, forms))


def _behind_joined(text: str, word: str) -> list[str]:
    found: list[str] = []
    at = text.find(word)
    while at != -1:
        start, end = text.rfind(" ", 0, at) + 1, text.find(" ", at)
        before = text[start:at]
        if not before or before in _JOINED_LETTERS or before in _ARTICLES:
            found.append(text[start:end])
            at = end
        at = text.find(word, at + 1)
    return found


def _times(met: Mapping[_Page, list[str]], forms: Collection[str]) -> dict[_Page, int]:
    counted = ((page, sum(map(forms.__contains__, words))) for page, words in met.items())
    return {page: count for page, count in counted if count}


def _in_order(
    held: Sequence[_Word], words: Sequence[str], files: Mapping[str, bool]
) -> list[_Page]:
    phrase = f" {' '.join(words)}"

    def place(page: _Page) -> tuple[bool, bool, bool, int, bool, float]:
        top = page.heading.split()
        in_heading = all(
            each.inside in page.heading if each.inside else not each.title_forms.isdisjoint(top)
            for each in held
        )
        often = sum(each.counts[page] / (each.counts[page] + _ENOUGH_TIMES) for each in held)
        return (
            not all(page in each.whole for each in held),
            not in_heading,
            not files[page.document_id],
            len(top) if in_heading else 0,
            phrase not in page.text,
            -often,
        )

    return sorted(held[-1].counts, key=place)


def _texts(
    connection: sqlite3.Connection, places: Mapping[tuple[str, int], int | None]
) -> list[tuple[str, int, str, str | None]]:
    texts: list[tuple[str, int, str, str | None]] = []
    for (document_id, number), passage in places.items():
        near = connection.execute("SELECT text FROM passages WHERE id = ?", (passage,)).fetchone()
        texts += (
            (document_id, number, text, near and near[0])
            for (text,) in connection.execute(
                "SELECT text FROM pages WHERE document_id = ? AND page_or_slide = ?",
                (document_id, number),
            )
        )
    return texts


def _shown(
    document_id: str, number: int, text: str, near: str | None, held: Sequence[_Word]
) -> FoundPage:
    title, body = _parts(text)
    line = _on_one_line(body)
    start = 0
    if near is not None:
        start = max(0, line.find(_on_one_line(near.removeprefix(NOTES_HEADING))[:SNIPPET_LENGTH]))
    return FoundPage(
        document_id,
        number,
        _marked(_on_one_line(title or ""), held),
        _marked(_around(line, held, start), held),
    )


def _on_one_line(text: str) -> str:
    return unicodedata.normalize("NFC", " ".join(text.split()))


def _hits(line: str, held: Sequence[_Word]) -> list[tuple[int, int, int]]:
    hits: list[tuple[int, int, int]] = []
    for match in _PRINTED_WORD.finditer(line):
        letters = [_folded(each) for each in match[0]]
        places = [at for at, each in enumerate(letters, match.start()) for _ in each]
        word = _folded(match[0])
        for number, each in enumerate(held):
            if word in each.forms:
                hits.append((*match.span(), number))
            elif each.inside:
                for part in re.finditer(each.inside, "".join(letters)):
                    hits.append((places[part.start()], places[part.end() - 1] + 1, number))
    for start, end, together in _written_apart(line, _BROKEN_ON_ONE_LINE):
        word = _folded(together)
        hits += [(start, end, number) for number, each in enumerate(held) if word in each.forms]
    return sorted(hits)


def _around(line: str, held: Sequence[_Word], start: int) -> str:
    hits = _hits(line, held)
    if hits:
        room = SNIPPET_LENGTH - BEFORE_THE_MATCH
        near: Counter[int] = Counter()
        most = match = end = 0
        for place, _, number in hits:
            while end < len(hits) and hits[end][0] < place + room:
                near[hits[end][2]] += 1
                end += 1
            if len(near) > most:
                most, match = len(near), place
            near[number] -= 1
            if not near[number]:
                del near[number]
        start = max(0, min(match - BEFORE_THE_MATCH, len(line) - SNIPPET_LENGTH))
        if start > 0 and line[start - 1] != " " and not _RUN.match(line, start):
            start = line.find(" ", start, match) + 1 or match
    end = min(len(line), start + SNIPPET_LENGTH)
    inside_word = end < len(line) and line[end] != " " and not _RUN.match(line, end)
    if inside_word and (space := line.rfind(" ", start, end)) > start:
        end = space
    return f"{'…' if start else ''}{line[start:end].strip()}{'…' if end < len(line) else ''}"


def _marked(line: str, held: Sequence[_Word]) -> list[str]:
    pieces: list[str] = []
    done = 0
    for start, end, _ in _hits(line, held):
        if start >= done:
            pieces += [line[done:start], line[start:end]]
            done = end
    return [*pieces, line[done:]] if line else []
