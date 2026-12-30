import temml from "../../node_modules/temml/dist/temml.mjs";
import type { Drawn } from "../../node_modules/temml/dist/temml.mjs";
import { plain, readNames, type Formula } from "./latex.ts";
import { inPieces } from "./pieces.ts";
import type { Node } from "./view.ts";

export const mathTags = new Set("math mrow mi mn mo ms mtext mspace mfrac msqrt mroot mstyle msub msup msubsup munder mover munderover mtable mtr mtd mpadded mphantom menclose".split(" "));

export const commands: ReadonlySet<string> = new Set([
	...readNames,
	...(
		"frac dfrac tfrac cfrac binom dbinom tbinom sqrt overset underset stackrel substack overbrace underbrace underline overrightarrow xrightarrow xleftarrow not cancel boxed phantom tag begin end " +
		"text textbf textit textrm textsf texttt mbox mathrm mathbf mathit mathsf mathtt mathbb mathcal mathscr mathfrak boldsymbol bm operatorname " +
		"left right middle big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr Biggl Biggr displaystyle textstyle limits nolimits quad qquad " +
		"sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh log ln lg exp lim liminf limsup max min sup inf arg det dim ker deg gcd Pr mod bmod pmod " +
		"Upsilon varsigma varrho varpi hbar imath jmath Re Im aleph angle triangle square star bullet circledast oplus ominus otimes odot dagger prec succ preceq succeq simeq cong doteq triangleq coloneqq models vdash dashv top bot " +
		"nmid supseteq subsetneq sqcup bigvee bigwedge iiint uparrow downarrow updownarrow Leftarrow longrightarrow Longrightarrow longleftarrow longleftrightarrow Longleftrightarrow impliedby hookrightarrow rightleftharpoons nearrow searrow lesssim gtrsim nexists complement ddots therefore because lbrace rbrace lbrack rbrack backslash " +
		"hline nonumber notag label argmax argmin mathop mathbin mathrel mathord abs norm R N Z emph check breve acute grave mathring pmb overleftarrow mathstrut smash vphantom hphantom over choose rm bf it cal color textcolor hspace bigm Bigm biggm Biggm mathopen mathclose mathpunct mathinner asymp intercal checkmark pounds S P"
	).split(" "),
]);
export const environments: ReadonlySet<string> = new Set("matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix cases dcases rcases array align align* aligned alignat alignat* alignedat gather gather* gathered equation equation* split multline multline*".split(" "));

const kept = new Set("display displaystyle scriptlevel mathvariant form fence separator stretchy symmetric largeop movablelimits minsize maxsize lspace rspace linethickness width height depth voffset accent accentunder".split(" "));
const styles = /^(?:(?:padding|border)(?:Top|Right|Bottom|Left)?|textAlign|mathDepth|math-depth)$/;
const smallShift = /^-0?\.\d+em$/;
const smallSpace = /^\*?\{ *(?:[0-4](?:\.\d{1,2})? *(?:em|ex|cm)|\d{1,2} *(?:pt|px|mm|mu)) *\}/;
const sheetsOwn = /^[\w#.%\s-]+$/;

const longest = 4000;
const mostInside = 15;
const deepest = 80;
const mostStacks = 4;

const goesOver = "\\kern0.0001em ";
const tiniest = /^0\.000\d+em$/;

const countsItsParts = new Set(["mfrac", "mroot", "msub", "msup", "msubsup", "munder", "mover", "munderover"]);
const isLeaf = (drawn: Drawn): boolean => ["mi", "mn", "mo"].includes(drawn.type ?? "");
const stretched = /^tml-(?:hat|tilde)-/;

class NotDrawn extends Error {}

function depthOf(tex: string): number {
	let [open, most] = [0, 0];
	for (const [mark] of tex.matchAll(/\\(?:begin|end)(?![A-Za-z])|\\[\s\S]|[{}]/g)) {
		open += mark === "{" || mark === "\\begin" ? 1 : mark === "}" || mark === "\\end" ? -1 : 0;
		most = Math.max(most, open);
	}
	return most;
}

function mayBeDrawn(tex: string): boolean {
	const named = [...tex.matchAll(/\\([A-Za-z@]+|[\s\S])/g)].map(([, name = ""]) => name).filter((name) => /[A-Za-z@]/.test(name));
	const begun = [...tex.matchAll(/\\begin\s*\{([^}]*)\}/g)].map(([, name = ""]) => name);
	const spaces = [...tex.matchAll(/\\hspace(?![A-Za-z])(.{0,12})/gs)].map(([, size = ""]) => size);
	return tex.length <= longest && spaces.every((size) => smallSpace.test(size)) && named.every((name) => commands.has(name)) && begun.every((name) => environments.has(name)) && depthOf(tex) <= mostInside && (tex.match(/\\substack/g)?.length ?? 0) <= mostStacks;
}

function styleOf(drawn: Drawn): string {
	return Object.entries(drawn.style ?? {})
		.filter(([name, value]) => (styles.test(name) && sheetsOwn.test(String(value))) || (name === "marginLeft" && smallShift.test(String(value))) || (name === "display" && value === "block math"))
		.map(([name, value]) => `${name.replace(/[A-Z]/g, (capital) => `-${capital.toLowerCase()}`)}: ${String(value)}`)
		.join("; ");
}

function isToGoOver(mark: Drawn): boolean {
	const [first] = mark.children ?? [];
	return first === undefined ? mark.type === "mspace" && tiniest.test(String(mark.attributes?.["width"])) : isToGoOver(first);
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
	if (type === "munder" && base !== undefined && mark !== undefined && isToGoOver(mark)) {
		return nodesOf(mark.type === "mspace" ? base : { ...drawn, type: "mover" }, depth);
	}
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
	const isWords = type === "mtext" && parts.flat().some(shows);
	const isSeveral = type === "mo" && parts.flat().filter((each) => typeof each === "object").length > 1;
	return [
		{
			tag: isWords ? "mi" : isSeveral ? "mrow" : type,
			attrs: {
				...(isWords ? { mathvariant: "normal" } : {}),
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
	if (!mayBeDrawn(tex)) {
		return undefined;
	}
	const written = tex.replace(/\\overset(?![A-Za-z])\s*(\{|\\[A-Za-z]+|[^\s\\{}%])|\\[\s\S]|%/g, (found, over?: string) => (over === undefined ? (found === "%" ? "\\%" : found) : `\\underset{${goesOver}${over === "{" ? "" : `${over}}`}`));
	try {
		const [math] = nodesOf(temml.__renderToMathMLTree(written, { displayMode: display, throwOnError: true, trust: false, wrap: "none", maxSize: [10, 100], maxExpand: 1000 }), 0);
		return typeof math === "object" && math.tag === "math" && shows(math) ? math : undefined;
	} catch {
		return undefined;
	}
}

const alreadyDrawn = new Map<string, Node>();
const mostKept = 1000;

export function drawn(formula: Formula, inAButton = false): Node {
	const key = `${String(formula.display)} ${String(inAButton)} ${formula.tex}`;
	const before = alreadyDrawn.get(key);
	if (before !== undefined) {
		return before;
	}
	const math = mathOf(formula);
	const shown = math === undefined ? [{ tag: "span", attrs: { class: "formula-text" }, children: [plain(formula.tex)] }] : formula.display ? [math] : inPieces(math, inAButton);
	const words = { "data-words": plain(formula.tex) };
	const node = formula.display ? { tag: "span", attrs: { class: "formula display" }, children: [{ tag: "span", attrs: { class: "formula-box", ...words }, children: shown }] } : { tag: "span", attrs: { class: "formula", ...words }, children: shown };
	if (alreadyDrawn.size >= mostKept) {
		alreadyDrawn.clear();
	}
	alreadyDrawn.set(key, node);
	return node;
}
