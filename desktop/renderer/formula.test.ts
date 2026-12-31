import assert from "node:assert/strict";
import { test } from "node:test";
import { commands, drawn, environments, mathTags } from "./formula.ts";
import type { Node } from "./view.ts";

function nodes(node: Node | string): Node[] {
	return typeof node === "string" ? [] : [node, ...node.children.flatMap(nodes)];
}

function texts(node: Node | string): string {
	return typeof node === "string" ? node : node.children.map(texts).join("");
}

const inline = (tex: string): Node => drawn({ tex, display: false });
const isDrawn = (node: Node): boolean => nodes(node).some((each) => each.tag === "math");

const everyday = {
	"a fraction and a root": String.raw`f(x) = \frac{1}{\sigma\sqrt{2\pi}} e^{-\frac{(x-\mu)^2}{2\sigma^2}}`,
	"a sum with limits": String.raw`\sum_{i=1}^{n} x_i P(X = x_i)`,
	"a binomial": String.raw`\binom{n}{k} p^k (1-p)^{n-k}`,
	"a matrix": String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}`,
	"cases": String.raw`\begin{cases} x & \text{if } x \ge 0 \\ -x & \text{if } x < 0 \end{cases}`,
	"aligned lines": String.raw`\begin{aligned} a &= b \\[2pt] &= c \end{aligned}`,
	"Greek letters": String.raw`\alpha + \beta \le \Omega`,
	"hats and bars": String.raw`\hat{p} + \bar{x} + \overline{A \cup B} + \widehat{\operatorname{Var}}(X)`,
	"an arrow with a label": String.raw`X_n \xrightarrow{d} N(0, 1)`,
	"percent written as in words": "50% of x",
	"a box, a strike and a prime": String.raw`\boxed{x = 4} \cancel{x} f'(x)`,
	"dots, a norm and signs struck through": String.raw`x_1, \dotsc, x_n, a + \dotsb + b, \lVert v \rVert \nleq 1, A \nsubseteq B, x \ngeq 2, x \gets 0`,
	"space and spacing by hand": String.raw`P\mathopen{}\left(A \Bigm| B\right)\mathclose{} \hspace{1em} x \hspace*{10pt} y`,
	"tables inside tables": String.raw`\begin{cases} \begin{pmatrix} a & b \end{pmatrix} & \begin{aligned} x &= \frac{1}{\sqrt{2}} \end{aligned} \end{cases}`,
};

test("every kind of formula a course uses is drawn as mathematics the browser and a screen reader know", () => {
	for (const [kind, tex] of Object.entries(everyday)) {
		for (const display of [false, true]) {
			assert.ok(isDrawn(drawn({ tex, display })), kind);
		}
	}
	const tags = nodes(inline(everyday["a fraction and a root"])).map((each) => each.tag);
	assert.ok(tags.includes("mfrac") && tags.includes("msqrt") && tags.includes("msup"));
	assert.match(texts(inline(everyday["percent written as in words"])), /50%/);
});

test("each part of a formula has the number of children the browser needs to draw it", () => {
	const needs: Readonly<Record<string, number>> = { mfrac: 2, mroot: 2, msub: 2, msup: 2, msubsup: 3, munder: 2, mover: 2, munderover: 3 };
	for (const [kind, tex] of Object.entries({ ...everyday, "an operator in a fraction": String.raw`\frac{\operatorname{Var} X}{n}`, "an arrow with two labels": String.raw`\xrightarrow[n \to \infty]{P}` })) {
		for (const each of nodes(inline(tex))) {
			assert.equal(each.children.length, needs[each.tag] ?? each.children.length, `${kind}: ${each.tag}`);
		}
	}
});

test("a sign set over another stands over it, never beside it as a power, and leaves the signs after it as they are", () => {
	const over = (tex: string): string[] => nodes(inline(tex)).filter((node) => node.tag === "mover").map((node) => node.children.map(texts).join(" under "));
	const written = {
		[String.raw`\overset{a}{b} c`]: ["b under a"],
		[String.raw`\overset a b`]: ["b under a"],
		[String.raw`\overset\circ{A}`]: ["A under ∘"],
		[String.raw`\overset{*}{AB}`]: ["AB under ∗"],
		[String.raw`\overset{iid}{\sim}`]: ["∼ under iid"],
		[String.raw`\overset?=`]: ["= under ?"],
		[String.raw`\stackrel{d}{=}`]: ["= under d"],
		[String.raw`\overset{\text{def}}{:=}`]: [":= under def"],
		[String.raw`\overset{\overset{a}{b}}{c}`]: ["c under ba", "b under a"],
		[String.raw`x_{\overset{a}{b}}`]: ["b under a"],
		[String.raw`\overset{a \over b}{c}`]: ["c under ab"],
		[String.raw`\overset{'}{X}`]: ["X under ′"],
		[String.raw`\overset{}{X}`]: [],
		[String.raw`\underset{a}{b}`]: [],
		[String.raw`\underset{\hspace{0.01ex} a}{b}`]: [],
		[String.raw`\underset{\hspace{0.0001em} a}{b}`]: [],
	};
	for (const [tex, stands] of Object.entries(written)) {
		assert.deepEqual(over(tex), stands, tex);
		assert.ok(tex.includes("'") || !nodes(inline(tex)).some((node) => node.tag === "msup"), tex);
	}
	const minus = (tex: string): Node | undefined => nodes(inline(tex)).find((node) => node.tag === "mo" && texts(node) === "−");
	assert.deepEqual(minus(String.raw`\overset{\text{observed}}{X} - \mu`), minus(String.raw`X - \mu`));
});

test("a formula that cannot be drawn shows as its text, never as an error or a blank", () => {
	const shown = {
		[String.raw`\frac{1}{2} \nosuch`]: "1/2 nosuch",
		[String.raw`\frac{1}{`]: "frac1",
		"x^2^3": "x^2^3",
		[String.raw`\begin{tabular} a \end{tabular}`]: "a",
		[String.raw`\phantom{x + 1}`]: "phantom(x + 1)",
	};
	for (const [tex, words] of Object.entries(shown)) {
		assert.equal(isDrawn(inline(tex)), false, tex);
		assert.equal(texts(inline(tex)), words);
	}
});

test("a formula Claude wrote can bring in no link, picture, class name, script, colour, command of its own or endless work", () => {
	const nested = (opening: string, times: number, closing = "}"): string => opening.repeat(times) + "x" + closing.repeat(times);
	const hostile = [
		String.raw`\href{https://example.com}{x}`,
		String.raw`\url{https://example.com}`,
		String.raw`\includegraphics{https://example.com/a.png}`,
		String.raw`\class{sidebar}{x}`,
		String.raw`\id{scroll}{x}`,
		String.raw`\style{position: fixed; background: url(https://example.com)}{x}`,
		String.raw`\data{next=cite}{x}`,
		String.raw`\def\x{\x\x}\x`,
		String.raw`\newcommand{\x}{\x\x}\x`,
		String.raw`\toggle{a}{b}\endtoggle`,
		String.raw`\text{<img src=x onerror=alert(1)>}`,
		String.raw`\color{red} x \textcolor{#123456}{y} \colorbox{yellow}{z}`,
		String.raw`\rule{9999em}{9999em}`,
		String.raw`\hspace{-99em} x \kern-99em y`,
		String.raw`\hspace{-1em} x`,
		String.raw`\hspace{9999em} x`,
		String.raw`\hspace x`,
		String.raw`\llap{covers} x \mathclap{covers}`,
		`x${" + x".repeat(3000)}`,
		String.raw`\raisebox{-9999em}{x} \raisebox{9999em}{y}`,
		nested("{", 50_000),
		nested("\\sqrt{", 500),
		nested("x^{", 1000),
		...["llap", "mathllap", "mathrlap", "clap", "equilibriumRight", "equilibriumLeft"].map((name) => nested(`\\${name}{`, 40)),
		nested(String.raw`\cancelto{0}{`, 14),
		nested(String.raw`\frac{1}{\cancelto{0}{`, 14, "}}"),
	];
	const attributes = /^(?:class|style|display|displaystyle|scriptlevel|mathvariant|form|fence|separator|stretchy|symmetric|largeop|movablelimits|minsize|maxsize|lspace|rspace|linethickness|width|height|depth|voffset|accent|accentunder)$/;
	const before = process.cpuUsage();
	for (const tex of hostile) {
		for (const each of nodes(inline(tex)).slice(1)) {
			assert.ok(mathTags.has(each.tag) || each.tag === "wbr" || (each.tag === "span" && /^formula-(?:text|words|box)$/.test(each.attrs["class"] ?? "")), `${tex}: ${each.tag}`);
			assert.deepEqual([each.click, each.submit], [undefined, undefined]);
			for (const [name, value] of Object.entries(each.attrs)) {
				assert.match(name, attributes, tex);
				assert.doesNotMatch(value, /url|http|fixed|sidebar|red|yellow|#123456/i, `${tex}: ${name}`);
				for (const [size = "0"] of value.matchAll(/-?[\d.]+(?=em|width)/g)) {
					assert.ok(Number(size) <= 10 && Number(size) > -1, `${tex}: ${name}="${value}"`);
				}
			}
		}
		assert.notEqual(texts(inline(tex)).trim(), "", tex);
	}
	const { user, system } = process.cpuUsage(before);
	assert.ok(user + system < 2_000_000, `${String((user + system) / 1000)} ms`);
});

test("no command or table the window draws takes endless work, however deep it is written inside itself and however often, in a line or in a button, or draws past ten times the size of its text", () => {
	const inside = [
		...[...commands].flatMap((command) => [[`\\${command}{`, "}"], [`\\${command}{a}{`, "}"]]),
		...[...environments].flatMap((name) => {
			const [begin, end] = [`\\begin{${name}}${name === "array" ? "{c}" : name.startsWith("alignat") || name === "alignedat" ? "{1}" : ""}`, `\\end{${name}}`];
			return [[begin, end], [`{${begin}`, `${end}}`], [`\\frac{1}{${begin}`, `${end}}`], [`${begin} a & `, end]];
		}),
	];
	for (const [opens = "", closes = ""] of inside) {
		for (const deep of opens.includes("begin") ? [7, 14, 20] : [6, 15]) {
			const nested = opens.repeat(deep) + "x" + closes.repeat(deep);
			const tex = nested.repeat(Math.max(1, Math.floor(4000 / nested.length)));
			for (const inAButton of opens.includes("begin") ? [false, true] : [false]) {
				const before = process.cpuUsage();
				const shown = nodes(drawn({ tex, display: false }, inAButton));
				const { user, system } = process.cpuUsage(before);
				assert.ok(user + system < 1_000_000, `${opens} ${String(deep)} deep: ${String((user + system) / 1000)} ms`);
				assert.ok(deep < 20 || shown.every((each) => each.tag !== "math"), `${opens} is drawn ${String(deep)} deep`);
				for (const each of shown) {
					for (const [size = "0"] of `${each.attrs["style"] ?? ""} ${each.attrs["width"] ?? ""}`.matchAll(/-?[\d.]+(?=em)/g)) {
						assert.ok(Math.abs(Number(size)) <= 10, opens);
					}
				}
			}
		}
	}
	const sums = Array.from({ length: 4 }, () => String.raw`\sum_{\substack{i = 1 \\ i \ne j}} x_i`).join(" + ");
	assert.ok(isDrawn(inline(sums)));
});

test("a formula that is drawn again on a redraw is the one drawn before, not new work", () => {
	assert.equal(inline(String.raw`\frac{a}{b}`), inline(String.raw`\frac{a}{b}`));
	assert.notEqual(inline(String.raw`\frac{a}{b}`), drawn({ tex: String.raw`\frac{a}{b}`, display: true }));
});

const piecesIn = (node: Node): string[] => texts({ ...node, children: node.children.map((each) => (typeof each === "object" && each.tag === "wbr" ? "|" : each)) }).split("|");
const boxesIn = (node: Node): Node[] => nodes(node).filter((each) => each.attrs["class"] === "formula-box");

test("a long formula in a line may go on to the next one after a sign or a comma, and keeps every part", () => {
	const pairs = [1, 2, 3, 4, 5, 6].flatMap((one) => [1, 2, 3, 4, 5, 6].map((two) => `(${String(one)},${String(two)})`));
	const dice = piecesIn(inline(String.raw`S = \{${pairs.join(", ")}\}`));
	assert.equal(dice.join(""), `S={${pairs.join(",")}}`);
	assert.ok(dice.length > 10 && dice.slice(0, -1).every((each) => /[=,]$/.test(each)), dice.join(" | "));

	const values = piecesIn(inline("1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20"));
	assert.ok(values.length > 5 && values.join("") === "1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20");
	assert.deepEqual(piecesIn(inline(String.raw`\bar{x} = 5`)).length, 1);
	assert.deepEqual(piecesIn(inline("P(X = k) = 0.5")).length, 1);
});

test("a part too wide for a line, such as a long fraction, stands in a box of its own that scrolls", () => {
	const top = Array.from({ length: 12 }, (_, at) => `(${String(at)}-5)^2`).join(" + ");
	const variance = inline(String.raw`s^2 = \frac{${top}}{12 - 1} = 4.57`);
	const [box, ...others] = boxesIn(variance);
	assert.ok(box && others.length === 0 && nodes(box).some((each) => each.tag === "mfrac"));
	assert.deepEqual(boxesIn(inline(String.raw`\frac{1}{2}`)), []);
	assert.equal(boxesIn(drawn({ tex: "x = 1", display: true })).length, 1);

	const words = inline(String.raw`P(A) = \text{the number of outcomes in the event divided by all outcomes}`);
	assert.equal(texts(nodes(words).find((each) => each.attrs["class"] === "formula-words") ?? ""), "the number of outcomes in the event divided by all outcomes");
	const bracketed = inline(String.raw`P(\text{the number of outcomes in the event}, n) = 1`);
	assert.deepEqual(piecesIn(bracketed), ["P", "(the number of outcomes in the event,", "n)=1"]);
});

test("in a button, where nothing can scroll, a wide fraction or root is written in one line that wraps and still says the same", () => {
	const inAButton = (tex: string): string => piecesIn(drawn({ tex, display: false }, true)).join("");
	const squares = (minus: string): string => Array.from({ length: 6 }, (_, at) => `(${String(at)}${minus}5)`).join("+");
	const [top, shown] = [squares("-"), squares("−")];
	const written = {
		[String.raw`s = \frac{${top}}{n} = 4`]: `s=(${shown})/n=4`,
		[String.raw`s = \dfrac{${top}}{n - 1}`]: `s=(${shown})/(n−1)`,
		[String.raw`s = \sqrt{\frac{${top}}{8 - 1}}`]: `s=√((${shown})/(8−1))`,
		[String.raw`\frac{${top}}{n} x`]: `((${shown})/n)x`,
		[String.raw`2 \cdot \frac{${top}}{n}`]: `2⋅((${shown})/n)`,
		[String.raw`\frac{1}{\frac{${top}}{n}}`]: `1/((${shown})/n)`,
		[String.raw`\left(\frac{${top}}{n}\right)^2`]: `(((${shown})/n))2`,
	};
	for (const [tex, words] of Object.entries(written)) {
		assert.equal(inAButton(tex), words, tex);
	}
	assert.match(inAButton(String.raw`\ln \frac{${top}}{n}`), /^ln.?\(\(.*\)\/n\)$/);
	assert.ok(nodes(drawn({ tex: String.raw`\frac{1}{2}`, display: false }, true)).some((each) => each.tag === "mfrac"));
});

test("in a button a table too wide for it stays in its brackets, in one box", () => {
	for (const [begin, end] of [["\\begin{cases}", "\\end{cases}"], ["\\begin{pmatrix}", "\\end{pmatrix}"]] as const) {
		const boxes = nodes(drawn({ tex: `f(x) = ${begin} x & \\text{if the pump has been running for a whole day} \\\\ 0 & \\text{otherwise} ${end}`, display: false }, true)).filter((node) => node.attrs["class"] === "formula-box");
		const tables = boxes.filter((box) => nodes(box).some((node) => node.tag === "mtable"));
		assert.equal(tables.length, 1, begin);
		assert.ok(tables.every((box) => nodes(box).some((node) => node.tag === "mo" && node.attrs["fence"] === "true" && node.attrs["stretchy"] === "true")), begin);
	}
});

test("words before a sign keep the space the sign needs", () => {
	assert.deepEqual(nodes(inline(String.raw`\text{SE} = 2`)).filter((each) => texts(each) === "SE").map((each) => [each.tag, each.attrs["mathvariant"]]), [["mi", "normal"]]);
});
