import type { Node } from "./view.ts";

const relation = /^[=≠<>≤≥≈≡∼~≅∝≪≫→⇒⟹⟶←⇔⟺↔∈∉⊂⊆⊃⊇≰≱≮≯⊄⊈:]$/;
const comma = /[,;]$/;
const operation = /^[+−±∓×⋅·÷/∪∩∧∨∖]$/;
const addition = /^[+−±∓]$/;
const cuts = [0, 1, 2, 3].flatMap((depth) => [relation, comma, operation].map((sign) => ({ depth, sign })));

const whole = 9;
const wholeInAButton = 11;
const needsNoBox = 6;
const needsNoBrackets = 3;
const mostRounds = 12;

const textOf = (node: Node | string): string => (typeof node === "string" ? node : node.children.map(textOf).join(""));
const total = (sizes: number[]): number => sizes.reduce((sum, each) => sum + each, 0);

function widthOf(node: Node | string): number {
	if (typeof node === "string") {
		return node.length * 0.55;
	}
	if (node.tag === "mtable") {
		const rows = node.children.map((row) => (typeof row === "string" ? [] : row.children.map(widthOf)));
		return total(Array.from({ length: Math.max(0, ...rows.map((row) => row.length)) }, (_, at) => 1 + Math.max(0, ...rows.map((row) => row[at] ?? 0))));
	}
	const [first = 0, ...others] = node.children.map(widthOf);
	const small = 0.75 * Math.max(0, ...others);
	switch (node.tag) {
		case "mfrac":
			return 0.75 * Math.max(first, ...others) + 0.3;
		case "msub":
		case "msup":
		case "msubsup":
			return first + small;
		case "munder":
		case "mover":
		case "munderover":
			return Math.max(first, small);
		case "mspace":
			return Number.parseFloat(node.attrs["width"] ?? "") || 0;
		case "mo":
			return first + (relation.test(textOf(node)) || operation.test(textOf(node)) ? 0.5 : 0);
		default:
			return first + total(others);
	}
}

const widthOfAll = (nodes: readonly Node[]): number => total(nodes.map(widthOf));
const made = (tag: string, children: (Node | string)[], attrs: Node["attrs"] = {}): Node => ({ tag, attrs, children });

const isPlainRow = (node: Node): boolean => node.tag === "mrow" && node.attrs["class"] === undefined;
const isTall = (node: Node | string): boolean => typeof node === "object" && (["mfrac", "mtable", "munder", "munderover"].includes(node.tag) || node.children.some(isTall));
const stretches = (node: Node | string): node is Node => typeof node === "object" && node.attrs["stretchy"] === "true";
const isWide = (node: Node | undefined): node is Node => node !== undefined && widthOf(node) > whole;
const areWords = (node: Node | undefined): node is Node => isWide(node) && node.tag === "mi";

function opened(node: Node | string): Node[] {
	if (typeof node === "string") {
		return [made("mtext", [node])];
	}
	if (isPlainRow(node) && !(isTall(node) && node.children.some(stretches))) {
		return node.children.flatMap(opened);
	}
	if (node.tag === "mn" && widthOf(node) > whole) {
		return (textOf(node).match(/[^,]+,?|,/g) ?? []).map((each) => ({ ...node, children: [each] }));
	}
	return [node];
}

function cutAfter(nodes: Node[], { depth, sign }: { depth: number; sign: RegExp }): Node[][] {
	const pieces: Node[][] = [[]];
	let inside = 0;
	nodes.forEach((node, at) => {
		pieces.at(-1)?.push(node);
		if (node.tag !== "mo" && node.tag !== "mn") {
			return;
		}
		const { form, fence } = node.attrs;
		inside += fence !== "true" ? 0 : form === "prefix" ? 1 : form === "postfix" ? -1 : 0;
		if (inside === depth && at > 0 && at < nodes.length - 1 && form !== "prefix" && sign.test(textOf(node))) {
			pieces.push([]);
		}
	});
	return pieces;
}

function wideApart(nodes: Node[]): Node[][] {
	const pieces: Node[][] = [];
	nodes.forEach((node, at) => {
		if (at === 0 || isWide(node) || isWide(nodes[at - 1])) {
			pieces.push([]);
		}
		pieces.at(-1)?.push(node);
	});
	return pieces;
}

function piecesOf(nodes: Node[], level = 0): Node[][] {
	const cut = cuts[level];
	return cut === undefined || widthOfAll(nodes) <= whole ? [nodes] : cutAfter(nodes, cut).flatMap((each) => piecesOf(each, level + 1));
}

const bracket = (sign: string, form: string): Node => made("mo", [sign], { form, fence: "true", stretchy: "false" });
const inBrackets = (nodes: Node[]): Node[] => [bracket("(", "prefix"), ...nodes, bracket(")", "postfix")];

function asOne(node: Node | string): Node[] {
	const inside = opened(node);
	const [only, ...others] = inside;
	const isClear = only !== undefined && others.length === 0 && (only.tag === "msqrt" || (!isTall(only) && widthOf(only) <= needsNoBrackets));
	return isClear ? inside : inBrackets(inside);
}

const standsApart = (beside: Node | undefined, fence: string): boolean => beside === undefined || relation.test(textOf(beside)) || comma.test(textOf(beside)) || addition.test(textOf(beside)) || (beside.tag === "mo" && beside.attrs["fence"] === "true" && beside.attrs["form"] === fence);

function inOneLine(node: Node, before: Node | undefined, after: Node | undefined): Node[] {
	const [first = "", second = "", ...others] = node.children;
	if (node.tag === "mfrac" && node.attrs["linethickness"] === undefined) {
		const line = [...asOne(first), made("mo", ["/"]), ...asOne(second)];
		return standsApart(before, "prefix") && standsApart(after, "postfix") ? line : inBrackets(line);
	}
	if (node.tag === "msqrt") {
		return [made("mo", ["√"], { form: "prefix", stretchy: "false" }), ...asOne(made("mrow", node.children))];
	}
	if (["msub", "msup", "msubsup"].includes(node.tag) && typeof first === "object" && isPlainRow(first)) {
		const inside = inOneLine(first, undefined, undefined);
		return [...inside.slice(0, -1), { ...node, children: [inside.at(-1) ?? "", second, ...others] }];
	}
	const holdsATable = node.children.some((each) => typeof each === "object" && each.tag === "mtable");
	if ((isPlainRow(node) || node.tag === "mstyle") && !holdsATable) {
		return node.children.flatMap((each) => (stretches(each) ? [{ ...each, attrs: { ...each.attrs, stretchy: "false" } }] : opened(each)));
	}
	return [node];
}

function piecesInAButton(nodes: Node[], rounds = mostRounds): Node[][] {
	const pieces = wideApart(nodes).flatMap((each) => piecesOf(each));
	const wide = new Set(pieces.filter((each) => widthOfAll(each) > wholeInAButton).flat());
	const flat = nodes.flatMap((node, at) => (wide.has(node) ? inOneLine(node, nodes[at - 1], nodes[at + 1]) : [node]));
	return rounds === 0 || flat.every((node, at) => node === nodes[at]) ? pieces : piecesInAButton(flat, rounds - 1);
}

const opens = (node: Node): boolean => node.attrs["fence"] === "true" && node.attrs["form"] === "prefix";
const closes = (node: Node): boolean => (node.attrs["fence"] === "true" && node.attrs["form"] === "postfix") || comma.test(textOf(node));

function wordsWithTheirMarks(pieces: Node[][]): Node[][] {
	const closing = (piece: Node[] = []): Node[] => piece.slice(0, [...piece, undefined].findIndex((each) => each === undefined || !closes(each)));
	const opening = (piece: Node[] = []): Node[] => piece.slice(piece.findLastIndex((each) => !opens(each)) + 1);
	return pieces
		.map((piece, at) => {
			const [words] = piece;
			const [before, after] = [pieces[at - 1], pieces[at + 1]];
			if (areWords(words)) {
				return [{ ...words, children: [[...opening(before), words, ...closing(after)].map(textOf).join("").replace(/\u00a0/g, " ")] }];
			}
			const taken = [...(areWords(before?.[0]) ? closing(piece) : []), ...(areWords(after?.[0]) ? opening(piece) : [])];
			return piece.filter((each) => !taken.includes(each));
		})
		.filter((piece) => piece.length > 0);
}

export function inPieces(math: Node, inAButton: boolean): Node[] {
	const [only, ...others] = math.children;
	const style = typeof only === "object" && only.tag === "mstyle" && others.length === 0 ? only : undefined;
	const mathOf = (children: (Node | string)[]): Node => ({ ...math, children: style === undefined ? children : [{ ...style, children }] });
	const nodes = (style ?? math).children.flatMap(opened);
	const width = widthOfAll(nodes);
	if (width <= whole) {
		return width <= needsNoBox ? [math] : [made("span", [math], { class: "formula-box" })];
	}
	const pieces = inAButton ? piecesInAButton(nodes) : wideApart(nodes).flatMap((each) => piecesOf(each));
	return wordsWithTheirMarks(pieces).flatMap((piece, at) => {
		const [first] = piece;
		const shown = areWords(first) ? made("span", [textOf(first)], { class: "formula-words" }) : widthOfAll(piece) > needsNoBox ? made("span", [mathOf(piece)], { class: "formula-box" }) : mathOf(piece);
		return at === 0 ? [shown] : [made("wbr", []), shown];
	});
}
