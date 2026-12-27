export function namedIn<Value>(record: Readonly<Record<string, Value>>, name: string): Value | undefined {
	return Object.hasOwn(record, name) ? record[name] : undefined;
}

import type { KeptDrafts } from "./contract.ts";

export function chatWords(className: string, conversation: number): string {
	return `${className}\u0000${String(conversation)}`;
}

export function chatOf(words: string): { className: string; conversation: number } | undefined {
	const [className = "", chat = ""] = words.split("\u0000");
	return /^[0-9]+$/.test(chat) ? { className, conversation: Number(chat) } : undefined;
}

export function renameNote(from: string, to: string): string {
	return `${from}\u0000>${to}`;
}

export function renameOf(note: string): { from: string; to: string } | undefined {
	const [from = "", to = ""] = note.split("\u0000");
	return to.startsWith(">") ? { from, to: to.slice(1) } : undefined;
}

export function questionWords(className: string, question: number): string {
	return `${className}\u0000?${String(question)}`;
}

export function guideKey(className: string, conversation: number | null, newChat = 0): string {
	return conversation === null ? `${className}\u0000guide\u0000${String(newChat)}` : `${chatWords(className, conversation)}\u0000guide`;
}

export function guideChat(key: string): { className: string; conversation: number | null } | undefined {
	const [className = "", chat, last] = key.split("\u0000");
	return chat === "guide" ? { className, conversation: null } : last === "guide" ? { className, conversation: Number(chat) } : undefined;
}

export function chatBox(className: string, conversation: number): string {
	return `${chatWords(className, conversation)}\u0000box`;
}

export function boxClass(key: string): string | undefined {
	const [className, , last] = key.split("\u0000");
	return last === "box" ? className : undefined;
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

export function together(...texts: string[]): string {
	return [...new Set(texts.filter((each) => each.trim() !== ""))].join("\n");
}

function guideAt(words: KeptDrafts, key: string): string {
	const chat = guideChat(key);
	if (chat?.conversation !== null) {
		return key;
	}
	let newChat = 1;
	while (guideKey(chat.className, null, newChat) in words) {
		newChat += 1;
	}
	return guideKey(chat.className, null, newChat);
}

export function joined(held: KeptDrafts, typed: KeptDrafts): KeptDrafts {
	return Object.entries(typed).reduce<KeptDrafts>((all, [key, draft]) => {
		const before = namedIn(all, key);
		if (before === undefined) {
			return { ...all, [key]: draft };
		}
		if (typeof draft !== "string" && "guide" in draft) {
			return { ...all, [guideAt(all, key)]: draft };
		}
		const [words = "", more = ""] = [before, draft].map((each) => (typeof each === "string" ? each : each.words));
		const [files] = [draft, before].flatMap((each) => (typeof each !== "string" && "files" in each && each.files.length > 0 ? [each.files] : []));
		const text = together(words, more);
		return { ...all, [key]: files === undefined ? text : { words: text, files } };
	}, held);
}

export function typedSince(words: KeptDrafts, before: KeptDrafts): KeptDrafts {
	const told = ([key, draft]: [string, KeptDrafts[string]]): string => JSON.stringify([key.split("\u0000")[0], typeof draft === "string" || "guide" in draft ? draft : draft.words]);
	const old = new Set(Object.entries(before).map(told));
	return Object.fromEntries(Object.entries(words).filter((each) => !old.has(told(each))));
}

const bigFrom = 8_000_000;

export function bigFilesLast<File>(files: readonly File[], size: (file: File) => number): File[] {
	const place = (file: File): number => (size(file) > bigFrom ? size(file) : 0);
	return files.toSorted((a, b) => place(a) - place(b));
}
