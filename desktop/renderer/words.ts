export function chatWords(className: string, conversation: number): string {
	return `${className}\u0000${String(conversation)}`;
}

export function questionWords(className: string, question: number): string {
	return `${className}\u0000?${String(question)}`;
}

export function followed<Value>(words: Readonly<Record<string, Value>>, from: string, to?: string): Record<string, Value> {
	return Object.fromEntries(
		Object.entries(words).flatMap(([key, value]) => (key !== from && !key.startsWith(`${from}\u0000`) ? [[key, value]] : to === undefined ? [] : [[`${to}${key.slice(from.length)}`, value]])),
	);
}
