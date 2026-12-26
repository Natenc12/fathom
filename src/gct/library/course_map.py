from __future__ import annotations

import re
import unicodedata
from collections import Counter
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, replace

OPENING = "Opening pages"
MIN_HEADING, MAX_HEADING, MAX_HEADING_WORDS = 3, 70, 9
MIN_LINK_TITLE = 6
MIN_SINGLE_WORD = 8
WEAK_TITLES = frozenset(
    {
        "introduction",
        "overview",
        "summary",
        "outline",
        "agenda",
        "questions",
        "references",
        "review",
        "conclusion",
        "contents",
        "objectives",
        "learning objectives",
        "learning outcomes",
        "thank you",
        "thanks",
        "examples",
        "example",
        "homework",
        "assignment",
        "assignments",
        "announcements",
        "background",
        "motivation",
        "practice problems",
        "key terms",
        "key points",
        "key takeaways",
        "takeaways",
        "recap",
        "next time",
        "next steps",
        "discussion",
        "discussion questions",
        "further reading",
        "readings",
        "exercises",
        "problems",
        "bibliography",
        "acknowledgements",
        "acknowledgments",
        "table of contents",
        "lecture outline",
        "today",
        OPENING.lower(),
    }
)
_CONTINUED = re.compile(r"\s*\((?:cont\.?|continued)\)\s*$", re.IGNORECASE)
_PAGE_NUMBER = re.compile(r"^(?:(?:page|slide|p\.?)\s*)?\d+(?:\s*(?:of|/)\s*\d+)?$", re.IGNORECASE)
_ENDING = re.compile(r"\.(?:pdf|pptx)\Z")
_NOT_WORD = re.compile(r"[\W_]+")


@dataclass(frozen=True)
class MapPage:
    page: int
    text: str
    passage: str | None


@dataclass(frozen=True)
class MapFile:
    filename: str
    pages: Sequence[MapPage]
    document_id: str | None = None


@dataclass(frozen=True)
class TopicPage:
    page: int
    passage: str | None


@dataclass(frozen=True)
class Topic:
    id: str
    title: str
    pages: tuple[TopicPage, ...]
    pages_cited: int
    questions: int

    @property
    def first_page(self) -> int:
        return self.pages[0].page

    @property
    def last_page(self) -> int:
        return self.pages[-1].page


@dataclass(frozen=True)
class Link:
    source: str
    target: str
    page: int


@dataclass(frozen=True)
class CourseMap:
    files: tuple[tuple[str, tuple[Topic, ...]], ...]
    links: tuple[Link, ...]


def _normal(text: str) -> str:
    return _NOT_WORD.sub(" ", text.lower()).strip()


def heading(text: str) -> str | None:
    line = next((each.strip() for each in text.splitlines() if each.strip()), "")
    line = _CONTINUED.sub("", line).strip()
    if (
        not MIN_HEADING <= len(line) <= MAX_HEADING
        or len(line.split()) > MAX_HEADING_WORDS
        or not any(character.isalpha() for character in line)
        or line.endswith((".", ",", ";", ":"))
        or _PAGE_NUMBER.match(line)
    ):
        return None
    return line


def _split(pages: Sequence[MapPage]) -> list[tuple[str, list[MapPage]]]:
    topics: list[tuple[str, list[MapPage]]] = []
    for page in pages:
        found = heading(page.text)
        if topics and (found is None or _normal(found) == _normal(topics[-1][0])):
            topics[-1][1].append(page)
        elif found is None:
            topics.append((OPENING, [page]))
        else:
            topics.append((found, [page]))
    return topics


def _linkable(title: str) -> str | None:
    normal = _normal(title)
    words = normal.split()
    if (
        len(normal) < MIN_LINK_TITLE
        or (len(words) == 1 and len(normal) < MIN_SINGLE_WORD)
        or normal in WEAK_TITLES
    ):
        return None
    return normal


def natural_key(filename: str) -> list[tuple[int, int, str]]:
    name = unicodedata.normalize("NFC", filename.casefold())
    parts = re.split(r"(\d+)", _ENDING.sub("", name))
    return [(0, int(part), "") if part.isdecimal() else (1, 0, part) for part in parts]


def build(files: Sequence[MapFile], cited: Collection[tuple[str, int, int]]) -> CourseMap:
    return counted(outline(files), [each.document_id or each.filename for each in files], cited)


def counted(
    course: CourseMap, files: Sequence[str], cited: Collection[tuple[str, int, int]]
) -> CourseMap:
    messages_by_file: dict[str, set[tuple[int, int]]] = {}
    for file, page, message in cited:
        messages_by_file.setdefault(file, set()).add((page, message))

    def with_counts(topic: Topic, touching: set[tuple[int, int]]) -> Topic:
        numbers = {page.page for page in topic.pages}
        here = [(page, message) for page, message in touching if page in numbers]
        pages, messages = {page for page, _ in here}, {message for _, message in here}
        return replace(topic, pages_cited=len(pages), questions=len(messages))

    made = [
        (name, tuple(with_counts(topic, messages_by_file[file]) for topic in topics))
        if file in messages_by_file
        else (name, topics)
        for file, (name, topics) in zip(files, course.files, strict=True)
    ]
    return CourseMap(tuple(made), course.links)


def outline(files: Sequence[MapFile]) -> CourseMap:
    built: list[tuple[str, tuple[Topic, ...]]] = []
    page_texts: dict[str, dict[int, str]] = {}
    names = Counter(each.filename for each in files)
    for index, each in enumerate(files):
        made: list[Topic] = []
        prefix = f"{each.filename}#"
        if names[each.filename] > 1:
            prefix = f"document:{each.document_id}:" if each.document_id else f"file:{index}:"
        for title, pages in _split(each.pages):
            identifier = f"{prefix}{pages[0].page}"
            made.append(
                Topic(
                    id=identifier,
                    title=title,
                    pages=tuple(TopicPage(page.page, page.passage) for page in pages),
                    pages_cited=0,
                    questions=0,
                )
            )
            page_texts[identifier] = {page.page: _normal(page.text) for page in pages}
        built.append((each.filename, tuple(made)))
    phrases = {
        topic.id: needle
        for _, topics in built
        for topic in topics
        if (needle := _linkable(topic.title)) is not None
    }
    return CourseMap(tuple(built), _links(built, page_texts, phrases))


def _links(
    built: Sequence[tuple[str, tuple[Topic, ...]]],
    page_texts: Mapping[str, Mapping[int, str]],
    phrases: Mapping[str, str],
) -> tuple[Link, ...]:
    named: dict[str, list[tuple[int, int, str]]] = {}
    lengths: dict[str, set[int]] = {}
    for place, (file_index, target) in enumerate(
        (index, topic) for index, (_, topics) in enumerate(built) for topic in topics
    ):
        if (phrase := phrases.get(target.id)) is not None:
            named.setdefault(phrase, []).append((place, file_index, target.id))
            words = phrase.split()
            lengths.setdefault(words[0], set()).add(len(words))
    links: list[Link] = []
    for file_index, (_, here) in enumerate(built):
        for source in here:
            first_pages: dict[str, int] = {}
            for number, text in page_texts[source.id].items():
                words = text.split()
                for start, word in enumerate(words):
                    if word in lengths:
                        for length in lengths[word]:
                            phrase = " ".join(words[start : start + length])
                            if phrase in named:
                                first_pages.setdefault(phrase, number)
            found = sorted(
                (place, target_id, number)
                for phrase, number in first_pages.items()
                for place, other, target_id in named[phrase]
                if other != file_index
            )
            links.extend(Link(source.id, target_id, number) for _, target_id, number in found)
    return tuple(links)
