"""An equation on a slide is read as one line that means what the equation means."""

from __future__ import annotations

import math
import random
import re

import pytest
from lxml import etree

from gct.ingest.equations import UNREAD, equation_pieces
from gct.ingest.parse import paragraph_pieces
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
half_open = made("d", '<m:endChr m:val=""/>', e=run("a+b"))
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
        "<m:r><m:t>a</m:t><m:new/></m:r>",
        made("acc", e=run("ab")),
        "<m:f/>",
        "<m:rad/>",
    ],
)
def test_an_equation_with_a_part_that_cannot_be_read_is_marked_whole(strange: str):
    assert read(run("y=") + strange) == UNREAD


def test_a_fraction_is_bare_only_where_it_stands_alone():
    assert read(half) == "1/2"
    assert read(half, alone=False) == "(1/2)"
    assert read(half, half) == "(1/2); (1/2)"


def test_two_equations_in_one_place_stay_apart():
    assert read(run("a=b"), run("c=d")) == "a = b; c = d"


WORTH = {"a": 1.7, "b": 2.3, "c": 0.6, "x": 3.1}
RAISED = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹ᵃᵇᶜˣˡⁿ⁺⁽⁾", "0123456789abcxln+()")


def root_of(value: float) -> float:
    return math.sqrt(abs(value))


def log_of(value: float) -> float:
    return math.log(abs(value) + 1)


def power_of(base: float, by: float) -> float:
    return (abs(base) + 0.1) ** max(-3.0, min(3.0, by))


class Reader:
    """Works out a line by the usual rules, as a student with a calculator would."""

    def __init__(self, line: str) -> None:
        flat = re.sub("[⁰¹²³⁴-⁹ᵃᵇᶜˣˡⁿ⁺⁽⁾]+", lambda each: f"^({each[0].translate(RAISED)})", line)
        self.left = re.findall(r"[0-9]+|ln|.", flat)

    def next_is(self, *wanted: str) -> bool:
        return bool(self.left) and self.left[0] in wanted

    def sum(self) -> float:
        total = self.product()
        while self.next_is("+"):
            self.left.pop(0)
            total += self.product()
        return total

    def product(self) -> float:
        total = self.factor()
        while self.left and not self.next_is("+", ")"):
            if self.next_is("/"):
                self.left.pop(0)
                total /= self.factor()
            else:
                total *= self.factor()
        return total

    def enclosed(self) -> float:
        assert self.left.pop(0) == "("
        value = self.sum()
        assert self.left.pop(0) == ")"
        return value

    def factor(self) -> float:
        if self.next_is("("):
            value = self.enclosed()
        else:
            token = self.left.pop(0)
            if token in ("√", "ln"):
                value = {"√": root_of, "ln": log_of}[token](self.enclosed())
            else:
                value = WORTH[token] if token in WORTH else float(token)
        while self.next_is("^"):
            self.left.pop(0)
            value = power_of(value, self.enclosed())
        return value


def random_sum(chance: random.Random, depth: int) -> tuple[str, float]:
    equation, total = "", 0.0
    for number in range(chance.randint(1, 2)):
        equation += run("+") if number else ""
        part = 1.0
        if chance.random() < 0.4:
            first = chance.randint(2, 19)
            equation, part = equation + run(str(first)), float(first)
        for _ in range(chance.randint(1, 3)):
            inside, value = random_factor(chance, depth)
            equation, part = equation + chance.choice(["", run("")]) + inside, part * value
        total += part
    return equation, total


def random_factor(chance: random.Random, depth: int) -> tuple[str, float]:
    letter = chance.choice(list(WORTH))
    kind = chance.choice(["letter", "over", "root", "log", "seen", "power", "power"])
    if depth == 0 or kind == "letter":
        return run(letter), WORTH[letter]
    inside, value = random_sum(chance, depth - 1)
    no_sign = '<m:begChr m:val=""/><m:endChr m:val=""/>'
    if kind == "over":
        under, by = random_sum(chance, depth - 1)
        return made("f", num=inside, den=under), value / by
    if kind == "root":
        return made("rad", e=inside), root_of(value)
    if kind == "log":
        return made("func", fName=run("ln"), e=inside), log_of(value)
    if kind == "seen":
        return made("d", e=inside), value
    by_what, by = random_sum(chance, depth - 1)
    base, worth = chance.choice(
        [
            (run(letter), WORTH[letter]),
            (made("d", e=inside), value),
            (made("d", no_sign, e=inside), value),
            (made("f", num=inside, den=run(letter)), value / WORTH[letter]),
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
    placed = "".join(
        f"<a14:m><m:oMath>{half}</m:oMath></a14:m>"
        if part == HALF
        else f"<a:r><a:t>{part}</a:t></a:r>"
        for part in parts
    )
    paragraph = etree.fromstring(
        '<a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        'xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" '
        f'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">{placed}</a:p>'
    )

    assert written(paragraph_pieces(paragraph)) == line
