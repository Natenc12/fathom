from __future__ import annotations

import re
from collections.abc import Collection, Sequence
from dataclasses import dataclass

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
    parts = re.split(r"(\d+)", filename.casefold())
    return [(0, int(part), "") if part.isdigit() else (1, 0, part) for part in parts]


def build(files: Sequence[MapFile], cited: Collection[tuple[str, int, int]]) -> CourseMap:
    messages_by_file: dict[str, set[tuple[int, int]]] = {}
    for name, page, message in cited:
        messages_by_file.setdefault(name, set()).add((page, message))
    built: list[tuple[str, tuple[Topic, ...]]] = []
    page_texts: dict[str, dict[int, str]] = {}
    for each in files:
        touching = messages_by_file.get(each.filename, set())
        made: list[Topic] = []
        for title, pages in _split(each.pages):
            numbers = {page.page for page in pages}
            identifier = f"{each.filename}#{pages[0].page}"
            made.append(
                Topic(
                    id=identifier,
                    title=title,
                    pages=tuple(TopicPage(page.page, page.passage) for page in pages),
                    pages_cited=len({page for page, _ in touching if page in numbers}),
                    questions=len({message for page, message in touching if page in numbers}),
                )
            )
            page_texts[identifier] = {page.page: f" {_normal(page.text)} " for page in pages}
        built.append((each.filename, tuple(made)))
    phrases = {
        topic.id: f" {needle} "
        for _, topics in built
        for topic in topics
        if (needle := _linkable(topic.title)) is not None
    }
    links: list[Link] = []
    for filename, here in built:
        for source in here:
            for other, others in built:
                if other == filename:
                    continue
                for target in others:
                    phrase = phrases.get(target.id)
                    if phrase is None:
                        continue
                    naming = next(
                        (
                            number
                            for number, text in page_texts[source.id].items()
                            if phrase in text
                        ),
                        None,
                    )
                    if naming is not None:
                        links.append(Link(source.id, target.id, naming))
    return CourseMap(tuple(built), tuple(links))
