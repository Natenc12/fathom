import temml from "../../node_modules/temml/dist/temml.mjs";
import type { Drawn } from "../../node_modules/temml/dist/temml.mjs";
import { plain, type Formula } from "./latex.ts";
import type { Node } from "./view.ts";

export const mathTags = new Set("math mrow mi mn mo ms mtext mspace mfrac msqrt mroot mstyle msub msup msubsup munder mover munderover mtable mtr mtd mpadded mphantom menclose".split(" "));

const kept = new Set("display displaystyle scriptlevel mathvariant form fence separator stretchy symmetric largeop movablelimits minsize maxsize lspace rspace linethickness width height depth voffset accent accentunder".split(" "));
const styles = /^(?:(?:padding|border)(?:Top|Right|Bottom|Left)?|textAlign|mathDepth|math-depth)$/;
const smallShift = /^-0?\.\d+em$/;
const sheetsOwn = /^[\w#.%\s-]+$/;

const longest = 4000;
const deepest = 80;
const makesCommands = /\\(?:[egx]?def|let|futurelet|(?:re|provide)?newcommand|global|expandafter|csname|char)(?![A-Za-z])/;

const countsItsParts = new Set(["mfrac", "mroot", "msub", "msup", "msubsup", "munder", "mover", "munderover"]);
const isLeaf = (drawn: Drawn): boolean => ["mi", "mn", "mo"].includes(drawn.type ?? "");
const stretched = /^tml-(?:hat|tilde)-/;

class NotDrawn extends Error {}

function styleOf(drawn: Drawn): string {
	return Object.entries(drawn.style ?? {})
		.filter(([name, value]) => (styles.test(name) && sheetsOwn.test(String(value))) || (name === "marginLeft" && smallShift.test(String(value))) || (name === "display" && value === "block math"))
		.map(([name, value]) => `${name.replace(/[A-Z]/g, (capital) => `-${capital.toLowerCase()}`)}: ${String(value)}`)
		.join("; ");
}

function nodesOf(drawn: Drawn, depth: number): (Node | string)[] {
	if (depth > deepest) {
		throw new NotDrawn("too deep");
	}
	if (typeof drawn.text === "string") {
		return drawn.text === "" ? [] : [drawn.text];
	}
	const { type, attributes = {}, classes = [], children = [] } = drawn;
	const [base, mark] = children;
	if ((type === "mover" || type === "munder") && base !== undefined && mark?.type === "mspace") {
		return [{ tag: "mrow", attrs: { class: `arrow-${type.slice(1)}` }, children: nodesOf(base, depth + 1) }];
	}
	if (type === "mover" && base !== undefined && isLeaf(base) && mark?.classes?.some((each) => stretched.test(each)) === true) {
		return nodesOf({ ...drawn, children: [base, { ...mark, classes: [] }] }, depth);
	}
	const parts = children.map((child) => nodesOf(child, depth + 1));
	if (type === undefined && Object.keys(attributes).length === 0) {
		return parts.flat();
	}
	if (type === undefined || !mathTags.has(type) || String(attributes["lspace"]).endsWith("width") || (type === "menclose" && attributes["notation"] !== "updiagonalstrike")) {
		throw new NotDrawn(type);
	}
	const named = classes.filter((each) => each !== "").join(" ");
	const style = styleOf(drawn);
	return [
		{
			tag: type,
			attrs: {
				...Object.fromEntries(Object.entries(attributes).flatMap(([name, value]) => (kept.has(name) ? [[name, String(value)]] : []))),
				...(named === "" ? {} : { class: named }),
				...(style === "" ? {} : { style }),
			},
			children: countsItsParts.has(type) ? parts.map((part) => (part.length === 1 ? part[0] ?? "" : { tag: "mrow", attrs: {}, children: part })) : parts.flat(),
		},
	];
}

function shows(node: Node | string): boolean {
	return typeof node === "string" ? /[^\s\u200b\u2061-\u2064]/.test(node) : node.tag !== "mphantom" && node.children.some(shows);
}

function mathOf({ tex, display }: Formula): Node | undefined {
	if (tex.length > longest || makesCommands.test(tex)) {
		return undefined;
	}
	const written = tex.replace(/\\[\s\S]|%/g, (found) => (found === "%" ? "\\%" : found));
	try {
		const [math] = nodesOf(temml.__renderToMathMLTree(written, { displayMode: display, throwOnError: true, trust: false, wrap: "tex", maxSize: [10, 100], maxExpand: 1000 }), 0);
		return typeof math === "object" && math.tag === "math" && shows(math) ? math : undefined;
	} catch {
		return undefined;
	}
}

export function drawn(formula: Formula): Node {
	const math = mathOf(formula);
	const shown = math ?? plain(formula.tex);
	return formula.display ? { tag: "span", attrs: { class: "formula display" }, children: [{ tag: "span", attrs: { class: "formula-box" }, children: [shown] }] } : { tag: "span", attrs: { class: "formula" }, children: [shown] };
}
