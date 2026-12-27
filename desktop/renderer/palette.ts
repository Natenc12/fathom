interface Entry {
	label: string;
	hint?: string;
	within?: string;
	asked?: true;
}

const joinedForms = /[\u0675-\u0678\ufb1d-\ufdff\ufe70-\ufefc]+/g;
const vowelMarks = / ?[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8\u06ea-\u06ed\u08ca-\u08e1\u08e3-\u08ff]+/g;
const typedAs = "\u0671\u0649\u06cc\u0629\u06d5\u06a9";
const readAs = "\u0627\u064a\u064a\u0647\u0647\u0643";

export function plain(text: string): string {
	return text
		.replace(/[\u2066-\u2069]/g, "")
		.replace(joinedForms, (letters) => letters.normalize("NFKC"))
		.toLowerCase()
		.normalize("NFD")
		.replace(/[\u0300-\u036f\u0640]/g, "")
		.replace(vowelMarks, "")
		.replace(/[\u0629\u0649\u0671\u06a9\u06cc\u06d5]/g, (letter) => readAs.charAt(typedAs.indexOf(letter)));
}

const nameCharacter = /[\p{L}\p{N}]/u;

function startsAWord(text: string, word: string): boolean {
	for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
		if (at === 0 || !nameCharacter.test(text.charAt(at - 1))) {
			return true;
		}
	}
	return false;
}

function wordsOf(query: string): string[] {
	return query
		.split(/\s+/)
		.map((word) => word.replace(/^[("'\u2018\u201c]+|[?\u061f!.,;:)"'\u2019\u201d]+$/g, ""))
		.filter((word) => word !== "");
}

function initials(text: string): string {
	return text
		.split(/[^\p{L}\p{N}]+/u)
		.map((word) => word.charAt(0))
		.join("");
}

function score(text: string, query: string, words: string[]): number {
	const lower = plain(text);
	if (lower === query) {
		return 7;
	}
	if (lower.startsWith(query)) {
		return 6;
	}
	if (startsAWord(lower, query)) {
		return 5;
	}
	if (words.length > 0 && words.every((word) => startsAWord(lower, word))) {
		return 4;
	}
	return lower.includes(query) || (words.length > 0 && words.every((word) => lower.includes(word))) ? 3 : 0;
}

function points({ label, hint = "", within, asked }: Entry, query: string, words: string[]): number {
	const own = score(label, query, words);
	if (asked === true) {
		return own === 0 ? 0 : 2 + own / 10;
	}
	if (own > 0) {
		return own;
	}
	if (score(hint, query, words) > 0 || (within !== undefined && score(`${label} ${within}`, query, words) > 0)) {
		return 2;
	}
	return words.length === 1 && initials(plain(label)).includes(query) ? 1 : 0;
}

export const writtenWithoutSpaces = /[\u0e01-\u0e3a\u0e40-\u0e4e\u0e50-\u0e59\u0e80-\u0eff\u1000-\u1049\u1050-\u109d\u1780-\u17d3\u17dc-\u17e9\u3005-\u3007\u3040-\u309f\u30a1-\u30fa\u30fc-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f\u{20000}-\u{3ffff}]/u;

export function rank<T extends Entry>(items: T[], query: string): T[] {
	const wanted = plain(query.trim());
	if (wanted === "") {
		return items;
	}
	const words = wordsOf(wanted);
	return items
		.map((item, order) => ({ item, order, points: points(item, wanted, words) }))
		.filter((each) => each.points > 0)
		.sort((a, b) => b.points - a.points || a.order - b.order)
		.map((each) => each.item);
}
