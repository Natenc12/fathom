interface Entry {
	label: string;
	hint?: string;
	within?: string;
	asked?: true;
}

function plain(text: string): string {
	return text.replace(/[\u2066-\u2069]/g, "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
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

export function holds(text: string, query: string): boolean {
	const held = plain(text);
	return wordsOf(plain(query)).every((word) => startsAWord(held, word));
}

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
