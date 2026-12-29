import assert from "node:assert/strict";
import { test } from "node:test";
import { drawn, mathTags } from "./formula.ts";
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
	const nested = `${"{".repeat(3000)}x${"}".repeat(3000)}`;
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
		String.raw`\llap{covers} x \mathclap{covers}`,
		`x${" + x".repeat(3000)}`,
		nested,
		"\\sqrt{".repeat(500) + "x" + "}".repeat(500),
	];
	const attributes = /^(?:class|style|display|displaystyle|scriptlevel|mathvariant|form|fence|separator|stretchy|symmetric|largeop|movablelimits|minsize|maxsize|lspace|rspace|linethickness|width|height|depth|voffset|accent|accentunder)$/;
	const began = performance.now();
	for (const tex of hostile) {
		for (const each of nodes(inline(tex)).slice(1)) {
			assert.ok(mathTags.has(each.tag), `${tex}: ${each.tag}`);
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
	assert.ok(performance.now() - began < 5000);
});
