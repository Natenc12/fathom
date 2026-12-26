"""An equation on a slide is read as one line that means what the equation means."""

from __future__ import annotations

import math
import random
import re
import time

import pytest
from lxml import etree
from pptx import Presentation

from gct.ingest.equations import UNREAD, equation_pieces
from gct.ingest.parse import paragraph_pieces, parse_file
from gct.ingest.scripts import written


def run(text: str) -> str:
    return f"<m:r><m:t>{text}</m:t></m:r>"


def made(name: str, settings: str = "", **parts: str) -> str:
    inner = "".join(f"<m:{part}>{content}</m:{part}>" for part, content in parts.items())
    return f"<m:{name}><m:{name}Pr>{settings}<m:ctrlPr/></m:{name}Pr>{inner}</m:{name}>"


def read(*equations: str, alone: bool = True) -> str:
    return written(
        equation_pieces(
            etree.fromstring(
                '<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" '
                'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">'
                f"<m:oMathPara>{''.join(f'<m:oMath>{each}</m:oMath>' for each in equations)}"
                "</m:oMathPara></a14:m>"
            ),
            alone=alone,
        )
    )


HALF = "half"
half = made("f", num=run("1"), den=run("2"))
squared = made("sSup", e=run("x"), sup=run("2"))
one_over_x = made("f", num=run("1"), den=run("x"))
stack = f"<m:eqArr><m:e>{run('1')}</m:e><m:e>{run('2')}</m:e></m:eqArr>"
cases = made("d", '<m:begChr m:val="{"/><m:endChr m:val=""/>', e=stack)
no_signs = '<m:begChr m:val=""/><m:endChr m:val=""/>'
bars = '<m:begChr m:val="|"/><m:endChr m:val="|"/>'
unseen = made("d", '<m:begChr m:val=""/><m:endChr m:val=""/>', e=run("a+b"))
letters = [run(each) for each in "abcd"]
matrix = "<m:m><m:mr><m:e>{}</m:e><m:e>{}</m:e></m:mr><m:mr><m:e>{}</m:e><m:e>{}</m:e></m:mr></m:m>"


@pytest.mark.parametrize(
    ("equation", "line"),
    [
        (run("\U0001d444=\U0001d43e") + run("iA"), "Q = KiA"),
        (half, "1/2"),
        (run("E=") + half + run("m") + made("sSup", e=run("v"), sup=run("2")), "E = (1/2)mv²"),
        (run("2") + half, "2(1/2)"),
        (made("f", num=run("a+b"), den=run("2a")), "(a+b)/(2a)"),
        (made("f", num=run("dh"), den=run("dl")), "dh/dl"),
        (made("f", num=run("Q"), den=run("KA")), "Q/(KA)"),
        (made("sSup", e=squared, sup=run("3")), "(x²)³"),
        (made("sSup", e=run("e"), sup=run("−") + squared), "e^(−x²)"),
        (made("sSup", e=made("d", e=run("a+b")), sup=run("2")), "(a+b)²"),
        (made("sSubSup", e=run("x"), sub=run("i"), sup=run("2")), "xᵢ²"),
        (squared + made("sPre", sub=run("6"), sup=run("14"), e=run("C")), "x² ¹⁴₆C"),
        (made("rad", '<m:degHide m:val="1"/>', deg="", e=run("2")) + run("x"), "√(2)x"),
        (made("rad", deg=run("3"), e=run("x")), "∛(x)"),
        (made("rad", deg=run("n"), e=run("x")), "(x)^(1/n)"),
        (
            made("nary", '<m:chr m:val="∑"/>', sub=run("i=1"), sup=run("n"), e=run("i")),
            "∑ᵢ₌₁ⁿ i",
        ),
        (made("nary", sub=run("0"), sup=run("1"), e=run("dx")), "∫₀¹ dx"),
        (
            made("func", fName=made("limLow", e=run("lim"), lim=run("x→0")), e=run("x")),
            "lim_(x→0)(x)",
        ),
        (
            made("d", '<m:begChr m:val="["/><m:endChr m:val="]"/>', e=matrix.format(*letters)),
            "[a, b; c, d]",
        ),
        (made("acc", e=run("x")), "x\u0302"),
        (run("2") + run("") + half, "2(1/2)"),
        (half + run("m wide"), "(1/2)m wide"),
        (
            made("nary", sub="", sup="", e=made("f", num=run("1"), den=run("x")) + run("dx")),
            "∫ (1/x)dx",
        ),
        (
            made("func", fName=run("ln"), e=made("f", num=run("1"), den=run("x"))) + run("y"),
            "ln(1/x)y",
        ),
        (made("nary", '<m:chr m:val="∑"/>', sub="", sup="", e=half + run("n")), "∑ (1/2)n"),
        (made("sSup", e=run("x"), sup=half), "x^(1/2)"),
        (made("f", num=unseen, den=run("c")), "(a+b)/c"),
        (made("rad", e=unseen), "√(a+b)"),
        (made("sSup", e=unseen, sup=run("2")), "(a+b)²"),
        (
            made("rad", e=made("d", bars, e=run("a"))),
            "√|a|",
        ),
        (made("sSup", e=run("a"), sup=run("*")) + run("b"), "a^(*)b"),
        (run("2") + made("sSup", e=run("x"), sup=run("*")) + run("5"), "2x^(*)5"),
        (made("sSup", e=run("2"), sup=run("*")) + run("5"), "2^(*)5"),
        (made("sSup", e=run("ab"), sup=run("*")) + run("c"), "ab^(*)c"),
        (made("sSup", e=run("x"), sup=run("′")), "x′"),
        (made("sSup", e=run("x"), sup=run(",")), "x^(,)"),
        (run("f=") + cases, "f = {1; 2}"),
        (run("f=") + cases + run("+1"), "f = {1; 2}+1"),
        (run("f=") + stack + run("+1"), "f = (1; 2)+1"),
        (stack, "1; 2"),
        (made("d", e=stack) + run("+1"), "(1; 2)+1"),
        (made("d", no_signs, e=stack) + run("+1"), "(1; 2)+1"),
        (made("d", no_signs, e=made("box", e=stack)) + run("+1"), "(1; 2)+1"),
        (made("sSup", e=stack, sup=run("2")), "(1; 2)²"),
        (matrix.format(*letters) + run("x"), "(a, b; c, d)x"),
        (made("nary", sub="", sup="", e=stack) + run("+1"), "∫ (1; 2)+1"),
        (made("borderBox", e=run("E=1")), "E = 1"),
        (run("a=b") + "<m:r><m:rPr><m:brk/></m:rPr><m:t>c=d</m:t></m:r>", "a = b; c = d"),
        ("", ""),
    ],
)
def test_an_equation_reads_as_one_line(equation: str, line: str):
    assert read(equation) == line


@pytest.mark.parametrize(
    "strange",
    [
        "<m:groupChr><m:e><m:r><m:t>a</m:t></m:r></m:e></m:groupChr>",
        '<m:r xmlns:m="urn:other"/>',
        made("f", '<m:type m:val="noBar"/>', num=run("n"), den=run("k")),
        made("f", num=run("n"), den=""),
        made("borderBox", '<m:strikeBLTR m:val="1"/>', e=run("x")),
        matrix.format(run("a,b"), *letters[1:]),
        matrix.format(stack, *letters[1:]),
        made("d", '<m:begChr m:val="⌊"/><m:endChr m:val=""/>', e=stack),
        "<m:r><m:t>a</m:t><m:new/></m:r>",
        made("acc", e=run("ab")),
        "<m:f/>",
        "<m:rad/>",
    ],
)
def test_an_equation_with_a_part_that_cannot_be_read_is_marked_whole(strange: str):
    assert read(run("y=") + strange) == UNREAD


def test_fractions_deep_inside_one_another_are_read_at_once():
    equation = run("x")
    for _ in range(40):
        equation = made("f", num=equation, den=run("2"))

    assert read(equation).endswith("(x/2)" + "/2)" * 38 + "/2")


A = "http://schemas.openxmlformats.org/drawingml/2006/main"
NAMESPACES = (
    f'xmlns:a="{A}" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" '
    'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"'
)


def placed(equation: str) -> str:
    return f"<a14:m><m:oMath>{equation}</m:oMath></a14:m>"


def slide_with(tmp_path, paragraph: str) -> tuple[str, float]:
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    slide.shapes.title.text = "Flow"
    old = slide.placeholders[1].text_frame.paragraphs[0]._p
    old.getparent().replace(old, etree.fromstring(f"<a:p {NAMESPACES}>{paragraph}</a:p>"))
    deck.save(str(tmp_path / "deck.pptx"))
    began = time.process_time()
    [unit] = parse_file(tmp_path / "deck.pptx")
    title, line = unit.text.split("\n", 1)
    assert title == "Flow"
    return line, time.process_time() - began


def within(inner: str, times: int, name: str, part: str, around: str = "{}", **others: str) -> str:
    for _ in range(times):
        inner = made(name, **{part: around.format(inner)}, **others)
    return inner


ONE_CELL = "<m:m><m:mr><m:e>{}</m:e></m:mr></m:m>"
ONE_LINE = "<m:eqArr><m:e>{}</m:e></m:eqArr>"
EMPTY = "<a:r><a:t></a:t></a:r>"


@pytest.mark.parametrize(
    ("paragraph", "line"),
    [
        (placed(within(run("x"), 15, "d", "e", ONE_CELL)), "(" * 15 + "x" + ")" * 15),
        (placed(within(run("x"), 24, "d", "e", ONE_CELL)), UNREAD),
        (placed(within(run("x"), 19, "d", "e", ONE_LINE)), "(" * 19 + "x" + ")" * 19),
        (placed(within(run("x"), 60, "d", "e", ONE_LINE)), UNREAD),
        (placed(within(run("x"), 120, "sSup", "sup", e=run("x"))), UNREAD),
        (placed(run("a" + " " * 110_000 + "b")), "a" + " " * 110_000 + "b"),
        (placed(run("a" + " " * 110_000 + "=b")), "a = b"),
        (placed(run("x") * 15_000), "x" * 15_000),
        (placed(run("x") * 80_000), UNREAD),
        (EMPTY * 4_000 + placed(half) * 4_000, "; ".join(["(1/2)"] * 4_000)),
    ],
    ids=[
        "matrices",
        "too many matrices",
        "stacks",
        "too many stacks",
        "powers",
        "spaces",
        "spaces before a sign",
        "runs",
        "too many runs",
        "equations after empty runs",
    ],
)
def test_a_deck_with_a_very_large_equation_is_read_in_a_moment(tmp_path, paragraph, line):
    text, seconds = slide_with(tmp_path, paragraph)

    assert text == line
    assert seconds < 10


def test_equations_beyond_what_one_slide_may_hold_are_marked_and_the_words_kept(tmp_path):
    text, seconds = slide_with(
        tmp_path, placed(half) + "<a:r><a:t> and </a:t></a:r>" + placed(half) * 20_000
    )

    assert text.startswith("(1/2) and (1/2); (1/2)") and text.endswith(f"; {UNREAD}; {UNREAD}")
    assert seconds < 15


def test_a_fraction_is_bare_only_where_it_stands_alone():
    assert read(half) == "1/2"
    assert read(half, alone=False) == "(1/2)"
    assert read(half, half) == "(1/2); (1/2)"


def test_two_equations_in_one_place_stay_apart():
    assert read(run("a=b"), run("c=d")) == "a = b; c = d"


WORTH = {"a": 1.7, "b": 2.3, "c": 0.6, "x": 3.1}
RAISED = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹ᵃᵇᶜˣˡⁿ⁺⁻⁽⁾", "0123456789abcxln+-()")
LOWERED = str.maketrans("₀₁₂₃₄₅₆₇₈₉ₐₓₗₙ₊₋₍₎", "0123456789axln+-()")
MINUS = ("-", "\u2212")
ENDS = {"(": ")", "[": "]", "{": "}"}


def root_of(value: float) -> float:
    return math.sqrt(abs(value))


def log_of(value: float) -> float:
    return math.log(abs(value) + 1)


def power_of(base: float, by: float) -> float:
    return (abs(base) + 0.1) ** max(-3.0, min(3.0, by))


def rows_of(sign: str, rows: list[list[float]]) -> float:
    if [len(row) for row in rows] == [1] and sign == "(":
        return rows[0][0]
    cells = [cell * (3 * at + to + 1) for at, row in enumerate(rows) for to, cell in enumerate(row)]
    return sum(cells) + 0.5 * "([{".index(sign)


def sum_of(least: float, most: float, of: float) -> float:
    return 3 * of + least - 2 * most


def star_of(value: float) -> float:
    return 1.3 * value + 0.7


class Reader:
    """Works out a line by the usual rules, as a student with a calculator would."""

    def __init__(self, line: str) -> None:
        flat = re.sub("[⁰¹²³⁴-⁹ᵃᵇᶜˣˡⁿ⁺⁻⁽⁾]+", lambda each: f"^({each[0].translate(RAISED)})", line)
        flat = re.sub("[₀-₉ₐₓₗₙ₊₋₍₎]+", lambda each: f"_({each[0].translate(LOWERED)})", flat)
        self.left = [each for each in re.findall(r"[0-9]+|ln|.", flat) if each != " "]

    def next_is(self, *wanted: str) -> bool:
        return bool(self.left) and self.left[0] in wanted

    def sum(self) -> float:
        total = 0.0 if self.next_is(*MINUS) else self.product()
        while self.next_is("+", *MINUS):
            way = -1 if self.left.pop(0) in MINUS else 1
            total += way * self.product()
        return total

    def product(self) -> float:
        total = self.factor()
        while self.left and not self.next_is("+", *MINUS, ",", ";", *ENDS.values()):
            if self.next_is("/"):
                self.left.pop(0)
                total /= self.factor()
            else:
                if self.next_is("*"):
                    self.left.pop(0)
                total *= self.factor()
        return total

    def enclosed(self) -> float:
        sign = self.left.pop(0)
        rows = [[self.sum()]]
        while self.next_is(",", ";"):
            if self.left.pop(0) == ";":
                rows.append([])
            rows[-1].append(self.sum())
        assert self.left.pop(0) == ENDS[sign]
        return rows_of(sign, rows)

    def small(self, sign: str) -> float:
        assert self.left.pop(0) == sign
        return self.enclosed()

    def factor(self) -> float:
        if self.next_is(*ENDS):
            value = self.enclosed()
        else:
            token = self.left.pop(0)
            if token in ("√", "ln"):
                value = {"√": root_of, "ln": log_of}[token](self.enclosed())
            elif token == "∑":
                least, most = self.small("_"), self.small("^")
                assert self.next_is(*ENDS)
                value = sum_of(least, most, self.enclosed())
            else:
                value = WORTH[token] if token in WORTH else float(token)
            if token in WORTH and self.next_is("_"):
                value += 0.1 * self.small("_")
        while self.next_is("^"):
            if self.left[:4] == ["^", "(", "*", ")"]:
                del self.left[:4]
                value = star_of(value)
            else:
                value = power_of(value, self.small("^"))
        return value


def random_sum(chance: random.Random, depth: int) -> tuple[str, float]:
    equation, total = "", 0.0
    for number in range(chance.randint(1, 2)):
        sign = chance.choice(["+", *MINUS]) if number else chance.choice(["", "", "", "\u2212"])
        equation += run(sign) if sign else ""
        part = -1.0 if sign in MINUS else 1.0
        if chance.random() < 0.4:
            first = chance.randint(2, 19)
            equation, part = equation + run(str(first)), part * first
        for at in range(chance.randint(1, 3)):
            inside, value = random_factor(chance, depth)
            between = chance.choice(["", run(""), run("*") if at else ""])
            equation, part = equation + between + inside, part * value
        total += part
    return equation, total


def random_letter(chance: random.Random) -> tuple[str, float]:
    letter = chance.choice(list(WORTH))
    kind = chance.choice(["plain", "plain", "lowered", "starred", "both"])
    number, star = chance.randint(0, 19), run("*")
    lowered = WORTH[letter] + 0.1 * number
    if kind == "lowered":
        return made("sSub", e=run(letter), sub=run(str(number))), lowered
    if kind == "starred":
        return made("sSup", e=run(letter), sup=star), star_of(WORTH[letter])
    if kind == "both":
        return made("sSubSup", e=run(letter), sub=run(str(number)), sup=star), star_of(lowered)
    return run(letter), WORTH[letter]


def random_rows(chance: random.Random) -> tuple[str, float]:
    wide = chance.randint(1, 2)
    cells = [[random_sum(chance, 0) for _ in range(wide)] for _ in range(chance.randint(2, 3))]
    lines = ["".join(f"<m:e>{inside}</m:e>" for inside, _ in row) for row in cells]
    if wide == 2:
        drawn = f"<m:m>{''.join(f'<m:mr>{line}</m:mr>' for line in lines)}</m:m>"
    else:
        drawn = f"<m:eqArr>{''.join(lines)}</m:eqArr>"
    begins, ends, seen = chance.choice(
        [("", "", "("), ("(", ")", "("), ("[", "]", "["), ("{", "", "{"), ("{", "}", "{")]
    )
    if begins or chance.random() < 0.5:
        signs = f'<m:begChr m:val="{begins}"/><m:endChr m:val="{ends}"/>'
        drawn = made("d", signs, e=drawn)
    return drawn, rows_of(seen, [[value for _, value in row] for row in cells])


def random_factor(chance: random.Random, depth: int) -> tuple[str, float]:
    letter = chance.choice(list(WORTH))
    kind = chance.choice(["letter", "over", "root", "log", "seen", "power", "power", "sum", "rows"])
    if depth == 0 or kind == "letter":
        return random_letter(chance)
    if kind == "rows":
        return random_rows(chance)
    inside, value = random_sum(chance, depth - 1)
    if kind == "over":
        under, by = random_sum(chance, depth - 1)
        return made("f", num=inside, den=under), value / by
    if kind == "root":
        return made("rad", e=inside), root_of(value)
    if kind == "log":
        return made("func", fName=run("ln"), e=inside), log_of(value)
    if kind == "seen":
        return made("d", e=inside), value
    if kind == "sum":
        least, most = random_sum(chance, 0), random_sum(chance, depth - 1)
        parts = {"sub": least[0], "sup": most[0], "e": made("d", e=inside)}
        return made("nary", '<m:chr m:val="∑"/>', **parts), sum_of(least[1], most[1], value)
    by_what, by = random_sum(chance, depth - 1)
    base, worth = chance.choice(
        [
            (run(letter), WORTH[letter]),
            (made("d", e=inside), value),
            (made("d", no_signs, e=inside), value),
            (made("f", num=inside, den=run(letter)), value / WORTH[letter]),
            random_rows(chance),
        ]
    )
    return made("sSup", e=base, sup=by_what), power_of(worth, by)


@pytest.mark.parametrize("seed", range(150))
def test_a_random_equation_works_out_to_the_same_number_as_its_line(seed):
    equation, value = random_sum(random.Random(seed), 3)

    line = read(equation, alone=seed % 2 == 0)
    reader = Reader(line)

    assert line != UNREAD
    assert reader.sum() == pytest.approx(value), line
    assert reader.left == []


@pytest.mark.parametrize(
    ("parts", "line"),
    [
        ([HALF], "1/2"),
        (["add 2", HALF], "add 2(1/2)"),
        ([HALF, "m wide"], "(1/2)m wide"),
        ([HALF, HALF], "(1/2); (1/2)"),
    ],
)
def test_a_fraction_beside_words_on_a_slide_keeps_its_brackets(parts: list[str], line: str):
    inside = "".join(
        f"<a14:m><m:oMath>{half}</m:oMath></a14:m>"
        if part == HALF
        else f"<a:r><a:t>{part}</a:t></a:r>"
        for part in parts
    )
    paragraph = etree.fromstring(
        '<a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" '
        f'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">{inside}</a:p>'
    )

    assert written(paragraph_pieces(paragraph)) == line
