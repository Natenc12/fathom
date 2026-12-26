interface Entry {
	label: string;
	hint?: string;
}

function score(text: string, query: string): number {
	const lower = text.replace(/[\u2066-\u2069]/g, "").toLowerCase();
	if (lower.startsWith(query)) {
		return 4;
	}
	if (lower.split(/[\s\-_/.·]+/).some((word) => word.startsWith(query))) {
		return 3;
	}
	if (lower.includes(query)) {
		return 2;
	}
	let at = 0;
	for (const letter of lower) {
		if (letter === query.charAt(at)) {
			at++;
		}
	}
	return at === query.length ? 1 : 0;
}

export function rank<T extends Entry>(items: T[], query: string): T[] {
	const wanted = query.trim().toLowerCase();
	if (wanted === "") {
		return items;
	}
	return items
		.map((item, order) => ({ item, order, points: Math.max(score(item.label, wanted), score(item.hint ?? "", wanted) > 0 ? 1 : 0) }))
		.filter((each) => each.points > 0)
		.sort((a, b) => b.points - a.points || a.order - b.order)
		.map((each) => each.item);
}
