from __future__ import annotations

import re
import sqlite3
import threading
import unicodedata
from collections.abc import Collection, Iterable, Mapping, Sequence
from concurrent.futures import Future
from contextlib import closing
from dataclasses import dataclass
from itertools import chain
from os.path import commonprefix
from typing import TYPE_CHECKING

from gct.ingest.parse import NOTES_HEADING, split_slide
from gct.library import schema
from gct.library.course_map import heading
from gct.library.store import Library
from gct.search import keyword, meaning, model
from gct.search.passages import _snapshot
from gct.text_forms import comparable

if TYPE_CHECKING:
    import numpy as np
    import numpy.typing as npt

MOST_PAGES = 6
CLOSE_IN_MEANING = 0.36
NEAR_THE_CLOSEST = 0.1
SNIPPET_LENGTH = 90
BEFORE_THE_MATCH = 30

_ACCENT = re.compile("[\u0300-\u036f]")
_BETWEEN_WORDS = re.compile(r"[\W_]+")
_PRINTED_BETWEEN = re.compile(r"[^\w\x00-\x7f]+")
_ASCII_WORDS = {code: " " for code in range(128) if not chr(code).isalnum()}
_PRINTED_WORD = re.compile("(?:[^\\W_]|[\u0300-\u036f])+")
_ENOUGH_TIMES = 1.2

_FILES = """
    SELECT documents.id, classes.name FROM documents JOIN classes ON classes.id = class_id
    ORDER BY classes.name, filename, documents.id
"""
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
    whole: dict[_Page, int]
    counts: dict[_Page, int]


class PageFinder:
    def __init__(self, load_model: meaning.ModelLoader = meaning.load_model) -> None:
        self._load_model = load_model
        self._embedder: Future[meaning.Embeds] | None = None
        self._one_at_a_time = threading.Lock()
        self._pages: dict[str, list[_Page]] = {}
        self._vectors: dict[str, _Vectors] = {}

    def find(self, library: Library, query: str, here: str | None = None) -> list[FoundPage]:
        words = _asked_words(query)
        with self._one_at_a_time:
            with _snapshot(library) as connection:
                files = self._files(connection, here)
                if not words:
                    self._model(wait=False)
                    return []
                pages = (page for each in files for page in self._pages[each])
                held = _holding(pages, words, _still_typed(query))
                best = _in_order(held, words, files)[:MOST_PAGES]
                forms = [each.forms for each in held]
                found = [_shown(connection, page.document_id, page.page, forms) for page in best]
            embedder = self._model(wait=not found)
            if embedder is None or len(found) == MOST_PAGES:
                return found
            try:
                (asked,) = embedder.embed([query])
            except model.ModelError:
                return found
            have = {(page.document_id, page.page) for page in best}
            with _snapshot(library) as connection:
                for document_id, number, passage in self._close(
                    connection, self._files(connection, here), asked
                ):
                    if len(found) < MOST_PAGES and (document_id, number) not in have:
                        have.add((document_id, number))
                        found.append(_shown(connection, document_id, number, forms, passage))
            return found

    def _files(self, connection: sqlite3.Connection, here: str | None) -> dict[str, bool]:
        open_class = "" if here is None else here.strip().casefold()
        files = {
            document_id: name.casefold() == open_class
            for document_id, name in connection.execute(_FILES)
        }
        for gone in self._pages.keys() - files.keys():
            del self._pages[gone]
            self._vectors.pop(gone, None)
        for document_id in files.keys() - self._pages.keys():
            self._pages[document_id] = [
                _folded_page(document_id, number, text)
                for number, text in connection.execute(
                    "SELECT page_or_slide, text FROM pages WHERE document_id = ? "
                    "ORDER BY page_or_slide",
                    (document_id,),
                )
            ]
        return files

    def _model(self, *, wait: bool) -> meaning.Embeds | None:
        if self._embedder is None:
            self._embedder = Future()
            threading.Thread(target=self._load, args=(self._embedder,), daemon=True).start()
        if not wait and not self._embedder.done():
            return None
        return None if self._embedder.exception() is not None else self._embedder.result()

    def _load(self, loaded: Future[meaning.Embeds]) -> None:
        try:
            loaded.set_result(self._load_model())
        except Exception as exc:
            loaded.set_exception(exc)

    def _close(
        self,
        connection: sqlite3.Connection,
        files: Mapping[str, bool],
        asked: npt.NDArray[np.float32],
    ) -> list[tuple[str, int, int]]:
        import numpy as np

        near: list[tuple[float, bool, str, int, int]] = []
        for document_id, here in files.items():
            vectors = self._vectors.get(document_id)
            if vectors is None or not vectors.complete:
                vectors = self._vectors[document_id] = _vectors(connection, document_id)
            likeness = vectors.matrix @ asked
            for row in np.flatnonzero(likeness >= CLOSE_IN_MEANING):
                near.append((float(likeness[row]), here, document_id, *vectors.places[row]))
        near.sort(key=lambda each: (-each[0], not each[1]))
        return [each[2:] for each in near if each[0] >= near[0][0] - NEAR_THE_CLOSEST]


def _folded(text: str) -> str:
    if text.isascii():
        return text.lower()
    apart = unicodedata.normalize("NFD", comparable(text).lower())
    return unicodedata.normalize("NFC", _ACCENT.sub("", apart))


def _only_words(text: str) -> str:
    folded = _folded(text)
    if not folded.isascii():
        folded = _PRINTED_BETWEEN.sub(" ", folded)
    return folded.translate(_ASCII_WORDS) if folded.isascii() else _BETWEEN_WORDS.sub(" ", folded)


def _parts(text: str) -> tuple[str | None, str]:
    own, notes = split_slide(text)
    title = heading(own)
    if title is not None:
        own = own.lstrip().partition("\n")[2]
    return title, f"{own}\n{notes.removeprefix(NOTES_HEADING)}"


def _folded_page(document_id: str, number: int, text: str) -> _Page:
    title, body = _parts(text)
    top = f" {_only_words(title or '')} "
    return _Page(document_id, number, top, f"{top}{_only_words(body)} ")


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
    words = keyword._words(query)
    return list(dict.fromkeys(part for word in words for part in _only_words(word).split()))


def _still_typed(query: str) -> str | None:
    return _BETWEEN_WORDS.split(_folded(query))[-1] or None


def _stems(words: Iterable[str]) -> dict[str, str]:
    numbered = list(enumerate(words))
    with closing(sqlite3.connect(":memory:")) as index:
        index.execute("CREATE VIRTUAL TABLE asked USING fts5 (word, tokenize = 'porter unicode61')")
        index.execute("CREATE VIRTUAL TABLE asked_tokens USING fts5vocab (asked, instance)")
        index.executemany("INSERT INTO asked (rowid, word) VALUES (?, ?)", numbered)
        stems = dict(index.execute("SELECT doc, term FROM asked_tokens"))
    return {word: stems.get(number, word) for number, word in numbered}


def _holding(pages: Iterable[_Page], words: Sequence[str], typed: str | None) -> list[_Word]:
    held: list[_Word] = []
    for word in sorted(words, key=len, reverse=True):
        found = _word(pages, word, still_typed=word == typed)
        held.append(found)
        pages = found.counts
    return held


def _word(pages: Iterable[_Page], word: str, *, still_typed: bool) -> _Word:
    stem = _stems([word])[word]
    root = commonprefix([word, stem]).removesuffix("e") or word
    start = f" {root}"
    starts_so = re.compile(f"{re.escape(start)}[^ ]*")
    met = {page: starts_so.findall(page.text) for page in pages if start in page.text}
    stems = _stems(set(chain.from_iterable(met.values())))
    whole = {each for each, its_stem in stems.items() if its_stem == stem}
    forms = whole | {each for each in stems if still_typed and each.startswith(f" {word}")}
    return _Word(frozenset(each[1:] for each in forms), _times(met, whole), _times(met, forms))


def _times(met: Mapping[_Page, list[str]], forms: Collection[str]) -> dict[_Page, int]:
    counted = ((page, sum(map(forms.__contains__, words))) for page, words in met.items())
    return {page: count for page, count in counted if count}


def _in_order(
    held: Sequence[_Word], words: Sequence[str], files: Mapping[str, bool]
) -> list[_Page]:
    phrase = f" {' '.join(words)}"

    def place(page: _Page) -> tuple[bool, bool, bool, int, bool, float]:
        top = page.heading.split()
        in_heading = all(not each.forms.isdisjoint(top) for each in held)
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


def _shown(
    connection: sqlite3.Connection,
    document_id: str,
    number: int,
    forms: Sequence[Collection[str]],
    passage: int | None = None,
) -> FoundPage:
    (text,) = connection.execute(
        "SELECT text FROM pages WHERE document_id = ? AND page_or_slide = ?", (document_id, number)
    ).fetchone()
    title, body = _parts(text)
    line = _on_one_line(body)
    start = 0
    if passage is not None:
        (near,) = connection.execute(
            "SELECT text FROM passages WHERE id = ?", (passage,)
        ).fetchone()
        start = max(0, line.find(_on_one_line(near.removeprefix(NOTES_HEADING))[:SNIPPET_LENGTH]))
    return FoundPage(
        document_id,
        number,
        _marked(_on_one_line(title or ""), forms),
        _marked(_around(line, forms, start), forms),
    )


def _on_one_line(text: str) -> str:
    return unicodedata.normalize("NFC", " ".join(text.split()))


def _around(line: str, forms: Sequence[Collection[str]], start: int) -> str:
    hits = [
        (match.start(), {at for at, each in enumerate(forms) if _folded(match[0]) in each})
        for match in _PRINTED_WORD.finditer(line)
    ]
    hits = [each for each in hits if each[1]]
    if hits:
        room = SNIPPET_LENGTH - BEFORE_THE_MATCH

        def held_from(at: int) -> int:
            return len({word for place, words in hits if at <= place < at + room for word in words})

        match = max((place for place, _ in hits), key=lambda at: (held_from(at), -at))
        start = max(0, min(match - BEFORE_THE_MATCH, len(line) - SNIPPET_LENGTH))
        if start > 0 and line[start - 1] != " ":
            start = line.find(" ", start, match) + 1 or match
    end = min(len(line), start + SNIPPET_LENGTH)
    if end < len(line) and line[end] != " " and (space := line.rfind(" ", start, end)) > start:
        end = space
    return f"{'…' if start else ''}{line[start:end].strip()}{'…' if end < len(line) else ''}"


def _marked(line: str, forms: Sequence[Collection[str]]) -> list[str]:
    pieces: list[str] = []
    done = 0
    for match in _PRINTED_WORD.finditer(line):
        if any(_folded(match[0]) in each for each in forms):
            pieces += [line[done : match.start()], match[0]]
            done = match.end()
    return [*pieces, line[done:]] if line else []
