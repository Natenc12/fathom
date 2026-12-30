import { formulasIn, hasFormula, openedIn, withoutFormulas } from "./latex.ts";

export type Block = { kind: "text"; text: string } | { kind: "code"; text: string } | { kind: "list"; items: Item[] };

export interface Item {
	number: number | undefined;
	blocks: Block[];
}

interface Line {
	text: string;
	code?: string;
	afterOpenCode?: boolean;
}

interface Marked {
	number: number | undefined;
	lines: Line[];
	next: number;
}

const marker = /^\s*(?:[-*](?!\s+[-*]\s+[-*](?:\s|$))|(\d{1,3})\.)[ \t]+/;
const fenceOpens = /^(\s*(?:(?:[-*]|\d{1,3}\.)[ \t]+)?)(`{3,})([^`]*)$/;
const fence = /^\s*(`{3,})/;
const fenceCloses = /^\s*`{3,}($|[\s[(.,;:)][^`]*$)/;
const language = /^\s*[\w+#.-]+(?=\s*$|\s*\[\d)/;
const word = /(?<!\p{L})\p{L}{3,}(?![\p{L}\d(])/u;
const startsWithNumber = /^[^\p{L}]*\d/u;
const endsWithColon = /:\**\s*(?:\[\d+\]\s*)*$/;
const endsSentence = /(?:^|[.!?]["'”’)*]*)\s*(?:\[\d+\]\s*)*$/;
const mostLinesInAFormula = 60;
const onlyNumbers = /^\s*(?:\[\d+\]\s*)+[.,;:]?\s*$/;
const startsLikeATitle = /^\s*(?:#+\s*)?(?:\d{1,3}\.[ \t]+)?[*"“]*\p{Lu}/u;

function indentOf(text: string): number {
	return text.search(/\S|$/);
}

function isBlank(line: Line): boolean {
	return line.code === undefined && line.text.trim() === "";
}

function markOf(line: Line | undefined): RegExpExecArray | null {
	return line === undefined || line.afterOpenCode === true ? null : marker.exec(line.text);
}

function numberOf(line: Line): number | undefined {
	const number = markOf(line)?.[1];
	return number === undefined ? undefined : Number(number);
}

const openedAt = (line: Line): ReturnType<typeof openedIn> => (line.code === undefined ? openedIn(line.text) : undefined);

function linesOf(text: string): Line[] {
	const written = text.split("\n");
	const lines: Line[] = [];
	let afterOpenCode = false;
	for (let at = 0; at < written.length; at++) {
		const line = written[at] ?? "";
		const [, before = "", ticks = "", named = ""] = fenceOpens.exec(line) ?? [];
		const end = ticks === "" ? -1 : written.findIndex((each, later) => later > at && (fence.exec(each)?.[1] ?? "").length >= ticks.length);
		const after = fenceCloses.exec(written[end] ?? "")?.[1];
		if (after === undefined) {
			lines.push({ text: line, afterOpenCode });
			afterOpenCode ||= ticks !== "";
			continue;
		}
		afterOpenCode = false;
		const room = " ".repeat(before.length);
		const inside = written.slice(at + 1, end);
		const cut = Math.min(before.length, ...inside.filter((each) => each.trim() !== "").map(indentOf));
		const code = inside.map((each) => each.slice(Math.min(cut, indentOf(each)))).join("\n");
		const above = named.replace(language, "").trim();
		lines.push(...(above === "" ? [{ text: before, code }] : [{ text: before + above }, { text: room, code }]), ...(after.trim() === "" ? [] : [{ text: room + after.trim() }]));
		at = end;
	}
	return withWholeFormulas(lines);
}

function withWholeFormulas(lines: Line[]): Line[] {
	const whole: Line[] = [];
	for (let at = 0; at < lines.length; at++) {
		let line = lines[at] ?? { text: "" };
		for (let opened = openedAt(line); opened !== undefined; opened = openedAt(line)) {
			const { at: from, closedBy } = opened;
			const ahead = lines.slice(at + 1, at + 1 + mostLinesInAFormula).findIndex((each) => each.code !== undefined || closedBy(each.text));
			const end = ahead === -1 ? -1 : at + 1 + ahead;
			const text = [line.text, ...lines.slice(at + 1, end + 1).map((each) => each.text.trim())].join(" ");
			if (end === -1 || lines[end]?.code !== undefined || !hasFormula(text.slice(from))) {
				break;
			}
			line = { ...line, text };
			at = end;
		}
		const next = lines.findIndex((each, later) => later > at && !isBlank(each));
		const last = line.code === undefined && onlyNumbers.test(lines[next]?.text ?? "") ? formulasIn(line.text).at(-1) : undefined;
		if (typeof last === "object" && last.display) {
			line = { ...line, text: `${line.text} ${lines[next]?.text.trim() ?? ""}` };
			at = next;
		}
		whole.push(line);
	}
	return whole;
}

function markedAt(lines: Line[], at: number): Marked | undefined {
	const first = lines[at];
	const mark = markOf(first)?.[0];
	if (first === undefined || mark === undefined) {
		return undefined;
	}
	const outside = lines.findIndex((line, where) => where > at && !isBlank(line) && indentOf(line.text) <= indentOf(first.text));
	const rest = lines.slice(at + 1, outside === -1 ? lines.length : outside);
	const used = rest.findLastIndex((line) => !isBlank(line)) + 1;
	return {
		number: numberOf(first),
		lines: [{ ...first, text: first.text.slice(mark.length) }, ...rest.slice(0, used).map((line) => ({ ...line, text: line.text.slice(Math.min(mark.length, indentOf(line.text))) }))],
		next: at + 1 + used,
	};
}

function runAt(lines: Line[], at: number): Marked[] {
	const run: Marked[] = [];
	let found = markedAt(lines, at);
	while (found !== undefined) {
		run.push(found);
		const { number, next } = found;
		const following = markedAt(lines, lines.findIndex((line, where) => where >= next && !isBlank(line)));
		found = (following?.number === undefined) === (number === undefined) ? following : undefined;
	}
	return run;
}

function isList(run: Marked[], lines: Line[], at: number, inItem: boolean): boolean {
	const [first] = run;
	if (first === undefined) {
		return false;
	}
	const { number, next } = first;
	if (number !== undefined) {
		const depth = indentOf(lines[at]?.text ?? "");
		const isBeside = (line: Line): boolean => numberOf(line) !== undefined && indentOf(line.text) === depth;
		const [before, after] = [lines.slice(0, at).findLast(isBeside), lines.slice(next).find(isBeside)].map((line) => line && numberOf(line));
		return run.length > 1 || before === number - 1 || after === number + 1;
	}
	const nearest = lines.slice(0, at).findLastIndex((line) => !isBlank(line));
	const above = lines[nearest]?.text ?? "";
	const loneNumber = run.length === 1 && !inItem && startsWithNumber.test(first.lines[0]?.text ?? "");
	if (endsWithColon.test(above)) {
		return !loneNumber;
	}
	const underAnEquals = withoutFormulas(above).includes("=");
	const touches = at > 0 && nearest === at - 1;
	const underItsItem = inItem && nearest === 0;
	const underATitle = run.length > 1 && startsLikeATitle.test(above);
	if (touches && (underAnEquals || !(underItsItem || underATitle || endsSentence.test(above)))) {
		return false;
	}
	if (run.length > 1 && !touches && !underAnEquals) {
		return true;
	}
	return !loneNumber && run.some((item) => item.lines.some((line) => line.code !== undefined || word.test(line.text)));
}

function blocksIn(lines: Line[], inItem: boolean): Block[] {
	const blocks: Block[] = [];
	let paragraph: string[] = [];
	const endParagraph = (): void => {
		if (paragraph.length > 0) {
			blocks.push({ kind: "text", text: paragraph.join("\n") });
		}
		paragraph = [];
	};
	let at = 0;
	let notListUntil = 0;
	for (let line = lines[at]; line !== undefined; line = lines[at]) {
		const run = at < notListUntil ? [] : runAt(lines, at);
		if (isList(run, lines, at, inItem)) {
			endParagraph();
			blocks.push({ kind: "list", items: run.map((item) => ({ number: item.number, blocks: blocksIn(item.lines, true) })) });
			at = run.at(-1)?.next ?? at + 1;
			continue;
		}
		if (run[0]?.number === undefined) {
			notListUntil = run.at(-1)?.next ?? notListUntil;
		}
		if (line.text.trim() !== "") {
			paragraph.push(line.text);
		}
		if (line.code !== undefined || line.text.trim() === "") {
			endParagraph();
		}
		if (line.code !== undefined) {
			blocks.push({ kind: "code", text: line.code });
		}
		at++;
	}
	endParagraph();
	return blocks;
}

export function blocksOf(text: string): Block[] {
	return blocksIn(linesOf(text), false);
}

export interface PageText {
	before: string;
	marked: string;
	after: string;
}

interface SourceRow {
	number: number;
	pieces: { text: string; marked: boolean }[];
}

export function sourceRows(source: PageText): { rows: SourceRow[]; first: number; last: number } {
	const rows: SourceRow[] = [{ number: 1, pieces: [] }];
	let first = 0;
	let last = 0;
	for (const [text, marked] of [[source.before, false], [source.marked, true], [source.after, false]] as const) {
		text.split("\n").forEach((part, at) => {
			if (at > 0) {
				rows.push({ number: rows.length + 1, pieces: [] });
			}
			if (part !== "") {
				rows.at(-1)?.pieces.push({ text: part, marked });
				if (marked) {
					first ||= rows.length;
					last = rows.length;
				}
			}
		});
	}
	return { rows, first, last };
}

export function hasRightToLeft(text: string): boolean {
	return /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(text);
}

const wordOfLetters = /\p{L}[\p{L}\p{M}]+(?:['’"״׳][\p{L}\p{M}]+)*/gu;

export type Direction = "ltr" | "rtl" | "auto";

const isolated = /[\u2066-\u2068]([^\u2066-\u2069]*)\u2069/;
const allIsolated = new RegExp(isolated, "g");

const quoted = /"[^"\n]*"|\u201c[^\u201d\n]*\u201d|«[^»\n]*»|\([^()\n]*\)/g;
const asksInEnglish = /^\P{L}*(?:(?:what|how|why|when|where|which|who)\s.*\?\s*$|(?:explain|describe|define|compare|translate)(?=[\s:]))/iu;
const asksInArabicOrHebrew = /^\P{L}*(?:اشرح|شرح|عرف|قارن|لخص|הסבר|הסבירי|תרגם|תרגמי)\s+\p{Script=Latin}|\u061f\s*$/u;
const englishSentence = /(?<!\p{L})(?:is|are|was|were|be|means?|and|or|as|vs|has|have|does|do|its|it|this|that|they|we|you)(?!\p{L})/iu;
const joinsTerms = /(?<=\p{Script=Latin}[\w)]*\s+)(?:(?:و|في|من|على|إلى|الى|عن|ثم|أو|او|مع|در|از|به|با|של|על|עם|או)(?=\s+\p{Script=Latin})|[\u05d0-\u05ea]{1,3}-(?=\p{Script=Latin}))/gu;

function direct(text: string): Direction {
	const words = text.match(wordOfLetters) ?? [];
	const rightToLeft = words.filter((each) => hasRightToLeft(each.charAt(0))).length;
	const first = /\p{L}/u.exec(text)?.[0];
	if (first === undefined) {
		return "auto";
	}
	const opensRightToLeft = hasRightToLeft(first);
	if (rightToLeft * 2 > words.length || (rightToLeft * 2 === words.length && opensRightToLeft)) {
		const around = text.replace(quoted, " ");
		const glossed = !hasRightToLeft(around) && around.search(wordOfLetters) !== -1;
		return !opensRightToLeft && (glossed || asksInEnglish.test(text)) ? "ltr" : "rtl";
	}
	const joins = englishSentence.test(text) ? 0 : (text.match(joinsTerms) ?? []).length;
	return joins >= (opensRightToLeft ? 1 : 2) || (opensRightToLeft && asksInArabicOrHebrew.test(text)) ? "rtl" : "ltr";
}

export function direction(text: string): Direction {
	return hasRightToLeft(text) ? direct(withoutFormulas(text).replace(allIsolated, "").replace(/\.\w{1,5}$/, "")) : "auto";
}

const marks: Readonly<Record<Direction, string>> = { ltr: "\u2066", rtl: "\u2067", auto: "\u2068" };

const turnsWords = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

export function apart(name: string): string {
	return hasRightToLeft(name) || turnsWords.test(name) ? `${marks[direction(name)]}${unmarked(name)}\u2069` : name;
}

export function unmarked(text: string): string {
	return text.replace(/[\u2066-\u2069]/g, "");
}

export function inPieces(text: string): (string | { name: string; dir: Direction })[] {
	if (!isolated.test(text)) {
		return [text];
	}
	const starts: Readonly<Record<string, Direction>> = { "\u2066": "ltr", "\u2067": "rtl" };
	const pieces: (string | { name: string; dir: Direction })[] = [];
	let from = 0;
	for (const found of text.matchAll(allIsolated)) {
		pieces.push(text.slice(from, found.index), { name: found[1] ?? "", dir: starts[found[0].charAt(0)] ?? "auto" });
		from = found.index + found[0].length;
	}
	return [...pieces, text.slice(from)].filter((piece) => piece !== "");
}

const startsAnItem = /^(?:[\u2022\u2023\u25aa\u25cf\u25e6\u27a2\uf0a7\uf0b7]|(?:[*o\u2013-]|\(?(?:\d{1,3}|[a-zA-Z])[.)])\s)/;

export function quoteParts(text: string, from: "page" | "slide" | "notes"): string[] {
	const lines = text.split("\n").map((line) => line.replace(/\s+/g, " ").trim());
	const lengths = lines.filter((line) => line !== "").map((line) => line.length).sort((a, b) => a - b);
	const full = (lengths[Math.floor(lengths.length * 0.75)] ?? 0) * 0.75;
	const goesOn = (before: string, line: string): boolean => {
		const continues = /^\p{Ll}/u.test(line) && !startsAnItem.test(line);
		if (from !== "page") {
			return from === "notes" && continues && before.endsWith(",");
		}
		return continues || (!startsAnItem.test(line) && (before.length >= full || /[-\u2010,]$/.test(before)));
	};
	const parts: string[] = [];
	lines.forEach((line, at) => {
		const before = lines[at - 1] ?? "";
		if (line !== "") {
			parts.push(before !== "" && goesOn(before, line) ? `${parts.pop() ?? ""} ${line}` : line);
		}
	});
	return parts;
}
