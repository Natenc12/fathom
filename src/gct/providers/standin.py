from __future__ import annotations

import re
from collections.abc import Sequence

from gct.providers.base import EXAMPLE_MODE, GUIDE_PROMPT_START, JUDGE_MODE, PRACTICE_MODE, Message
from gct.review.check import CHECK_MARKER
from gct.review.write import WRITE_MARKER

_WORD_RE = re.compile(r"[a-z0-9]+")
_SOURCE_RE = re.compile(r"^\[S(?P<ordinal>\d+)\] \([^\n]*\)\n", re.M)
_SENTENCE_RE = re.compile(r"(?<=[.!?])\s+")
_QUESTION_MARKER = "\n\nQUESTION\n"
_EARLIER_HEADING = "EARLIER IN THIS CONVERSATION\n"
_FOLLOW_UP_MARKER = "\n\nFOLLOW-UP\n"
_EARLIER_QUESTION_RE = re.compile(r"^Question \d+: (?P<question>.*)$", re.M)
_TOPIC_RE = re.compile(
    r"^\s*(?:what|who|which|where|when|why|how)\s+\S+\s+(?:(?:the|a|an)\s+)?"
    r"(?P<topic>.*?)[\s?.!]*$",
    re.I,
)
_POINTING_BACK_RE = re.compile(r"\b(?:it|they|them|this)\b", re.I)
_FILLER = frozenset(
    "what which when where were does that this with from have about there their they them "
    "into your".split()
)
_MIN_WORD_LETTERS = 4
_MIN_SHARE_OF_QUESTION = 0.5
_MAX_CITED_SOURCES = 2
_MODE_WORDS = frozenset("show worked example examples solved problem practice steps".split())
_TOPIC_MARKER = "\n\nTOPIC\n"
_NUMBER_RE = re.compile(r"\d+(?:\.\d+)?")
_SOLVED_MARK = re.compile(r"(?P<kind>Problem|Step \d+|Answer):\s*")
_MIN_SENTENCE_WORDS = 6
_MIN_BLANK_LETTERS = 5
_MIN_SHARE_REMEMBERED = 0.5
_BLANK = "_____"
_SO_FAR_MARKER = "\n\nSO FAR\n"
_MAX_HINT_WORDS = 3
_MAX_CHOICE_CHARS = 80


def _words(text: str) -> list[str]:
    return _WORD_RE.findall(text.lower())


def _content_words(text: str) -> set[str]:
    return {w for w in _words(text) if len(w) >= _MIN_WORD_LETTERS and w not in _FILLER}


class StandInGeneration:
    model_id = "standin-quoted-sentence-v1"

    def generate(self, messages: Sequence[Message]) -> str:
        if messages[-1]["content"].endswith(f"\n\n{WRITE_MARKER}"):
            return self._write(messages[-1]["content"])
        if messages[-1]["content"].endswith(f"\n\n{CHECK_MARKER}"):
            return self._check(messages[-1]["content"])
        if messages[0]["content"].startswith(GUIDE_PROMPT_START):
            return self._guide(messages[-1]["content"])
        mode = messages[0]["content"]
        if mode.startswith(EXAMPLE_MODE):
            return self._worked_example(messages[-1]["content"], practice=False)
        if mode.startswith(PRACTICE_MODE):
            return self._worked_example(messages[-1]["content"], practice=True)
        if mode.startswith(JUDGE_MODE):
            return self._judge(messages[-1]["content"])
        if messages[-1]["content"].startswith(_EARLIER_HEADING):
            return self._rewrite(messages[-1]["content"])
        context, _, question = messages[-1]["content"].rpartition(_QUESTION_MARKER)
        asked = _content_words(question)
        gaps = f"COVERAGE: gaps: {' '.join(question.split()) or 'the question'}"
        if not asked:
            return gaps

        ranked = sorted(
            (
                (len(asked & _content_words(text)) / len(asked), -ordinal, text)
                for ordinal, text in self._sources(context)
            ),
            reverse=True,
        )
        cited = [
            f"{self._best_sentence(text, asked)} [S{-negative_ordinal}]"
            for share, negative_ordinal, text in ranked[:_MAX_CITED_SOURCES]
            if share >= _MIN_SHARE_OF_QUESTION
        ]
        if not cited:
            return gaps
        return "\n".join([*cited, "COVERAGE: complete"])

    def _worked_example(self, prompt: str, *, practice: bool) -> str:
        context, _, topic = prompt.rpartition(_TOPIC_MARKER)
        asked = _content_words(topic) - _MODE_WORDS
        solved = []
        for ordinal, text in self._sources(context.removeprefix("SOURCES\n")):
            lines = self._solved_lines(text)
            if lines["problem"] and lines["step"] and lines["answer"]:
                share = len(asked & _content_words(text)) / len(asked) if asked else 0.0
                solved.append((share, -ordinal, lines))
        solved.sort(reverse=True)
        if not solved or solved[0][0] < _MIN_SHARE_OF_QUESTION:
            return "NO EXAMPLE: no solved problem on this topic appears in the sources."
        _, negative_ordinal, lines = solved[0]
        label = "" if practice else f" [S{-negative_ordinal}]"
        return "\n".join(
            [
                f"PROBLEM: {lines['problem'][0]}{label}",
                *(f"STEP {n}: {step}{label}" for n, step in enumerate(lines["step"], start=1)),
                f"ANSWER: {lines['answer'][0]}{label}",
            ]
        )

    def _guide(self, prompt: str) -> str:
        head, _, question = prompt.rpartition(_QUESTION_MARKER)
        context = head.partition(_SO_FAR_MARKER)[0]
        asked = _content_words(question)
        gaps = f"COVERAGE: gaps: {' '.join(question.split()) or 'the question'}"
        ranked = sorted(
            (
                (len(asked & _content_words(text)) / len(asked), -ordinal, text)
                for ordinal, text in self._sources(context)
            )
            if asked
            else [],
            reverse=True,
        )
        if not ranked or ranked[0][0] < _MIN_SHARE_OF_QUESTION:
            return gaps
        _, negative_ordinal, text = ranked[0]
        topic = " ".join([w for w in _words(question) if w in asked][:_MAX_HINT_WORDS])
        nearest = self._best_sentence(text, asked)[:_MAX_CHOICE_CHARS].rstrip()
        return "\n".join(
            [
                f"HINT: Read the passage on {topic} again with the question in mind. "
                f"[S{-negative_ordinal}]",
                "QUESTION: Which idea in that passage fits the question?",
                f"CHOICE: {nearest}",
                "CHOICE: Something the passage does not say",
                "COVERAGE: complete",
            ]
        )

    @staticmethod
    def _solved_lines(text: str) -> dict[str, list[str]]:
        marks = list(_SOLVED_MARK.finditer(text))
        lines: dict[str, list[str]] = {"problem": [], "step": [], "answer": []}
        for mark, following in zip(marks, [*marks[1:], None][: len(marks)], strict=True):
            kind = mark.group("kind").split()[0].lower()
            body = text[mark.end() : following.start() if following else len(text)].strip()
            lines[kind].append(_SENTENCE_RE.split(body)[0] if kind == "answer" else body)
        return lines

    @staticmethod
    def _judge(prompt: str) -> str:
        _, _, rest = prompt.partition("\n\nCORRECT ANSWER\n")
        expected, _, given = rest.partition("\n\nSTUDENT ANSWER\n")
        numbers = _NUMBER_RE.findall(expected.replace(",", ""))
        wanted = numbers or _words(expected)
        said = set(_words(given) + _NUMBER_RE.findall(given.replace(",", "")))
        if wanted and all(word in said for word in wanted):
            return "VERDICT: correct"
        return "VERDICT: not yet\nFEEDBACK: Check your working against the steps once more."

    @staticmethod
    def _write(prompt: str) -> str:
        passage = prompt.removeprefix("PASSAGE\n").removesuffix(f"\n\n{WRITE_MARKER}")
        for sentence in (" ".join(s.split()) for s in _SENTENCE_RE.split(passage)):
            blanks = [w for w in _words(sentence) if len(w) >= _MIN_BLANK_LETTERS]
            if (
                len(sentence.split()) < _MIN_SENTENCE_WORDS
                or not blanks
                or sentence[-1] not in ".!?"
            ):
                continue
            hidden = max(blanks, key=len)
            blanked = re.sub(rf"\b{re.escape(hidden)}\b", _BLANK, sentence, flags=re.I)
            return f"QUESTION: Fill in the missing word: {blanked}\nANSWER: {sentence}"
        return "UNWRITABLE"

    @staticmethod
    def _check(prompt: str) -> str:
        body = prompt.removeprefix("PASSAGE\n").removesuffix(f"\n\n{CHECK_MARKER}")
        _, _, rest = body.partition("\n\nQUESTION\n")
        question, _, rest = rest.partition("\n\nREFERENCE ANSWER\n")
        reference, _, given = rest.partition("\n\nSTUDENT ANSWER\n")
        needed = _content_words(reference) - _content_words(question)
        shared = len(needed & _content_words(given)) / len(needed) if needed else 0.0
        verdict = "remembered" if shared >= _MIN_SHARE_REMEMBERED else "missed"
        return f"VERDICT: {verdict}\nQUOTE: {reference}"

    @staticmethod
    def _rewrite(prompt: str) -> str:
        earlier, _, follow_up = prompt.rpartition(_FOLLOW_UP_MARKER)
        questions = _EARLIER_QUESTION_RE.findall(earlier)
        topic = _TOPIC_RE.match(questions[-1]) if questions else None
        if topic is None or not topic.group("topic"):
            return follow_up
        return _POINTING_BACK_RE.sub(topic.group("topic"), follow_up, count=1)

    @staticmethod
    def _sources(context: str) -> list[tuple[int, str]]:
        headers = list(_SOURCE_RE.finditer(context))
        return [
            (
                int(header.group("ordinal")),
                " ".join(
                    context[header.end() : following.start() if following else len(context)].split()
                ),
            )
            for header, following in zip(headers, [*headers[1:], None], strict=True)
        ]

    @staticmethod
    def _best_sentence(text: str, asked: set[str]) -> str:
        sentences = [s.strip() for s in _SENTENCE_RE.split(text) if s.strip()]
        return max(sentences, key=lambda s: len(asked & _content_words(s)))
