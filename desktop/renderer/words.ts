export function chatWords(className: string, conversation: number): string {
	return `${className}\u0000${String(conversation)}`;
}

export function questionWords(className: string, question: number): string {
	return `${className}\u0000?${String(question)}`;
}

export function isAbout(key: string, className: string, documentId: string): boolean {
	const [of, question, file] = key.split("\u0000");
	return of === className && question?.startsWith("?") === true && file === documentId;
}

export function withoutFile<Value>(words: Readonly<Record<string, Value>>, className: string, documentId: string): Record<string, Value> {
	return Object.fromEntries(Object.entries(words).filter(([key]) => !isAbout(key, className, documentId)));
}

export function followed<Value>(words: Readonly<Record<string, Value>>, from: string, to?: string): Record<string, Value> {
	const isOf = (key: string, name: string | undefined): boolean => name !== undefined && (key === name || key.startsWith(`${name}\u0000`));
	return Object.fromEntries(
		Object.entries(words).flatMap(([key, value]) => (isOf(key, from) ? (to === undefined ? [] : [[`${to}${key.slice(from.length)}`, value]]) : isOf(key, to) ? [] : [[key, value]])),
	);
}

const bigFrom = 8_000_000;

export function bigFilesLast<File>(files: readonly File[], size: (file: File) => number): File[] {
	const place = (file: File): number => (size(file) > bigFrom ? size(file) : 0);
	return files.toSorted((a, b) => place(a) - place(b));
}
