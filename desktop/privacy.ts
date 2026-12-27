import path from "node:path";
import type { MessageBoxOptions } from "electron";

export const sentQuestion = "What is sent when I ask?";
export const removeQuestion = "How do I remove everything?";
export const showButton = 1;

export function whatIsSent(): MessageBoxOptions {
	return {
		message: sentQuestion,
		detail: [
			"Your question goes to Claude, on your own Claude account, with the few passages of your files that fit it best and the names and page numbers of those files.",
			"In a chat, up to five earlier questions and their answers go along. Guide me also sends its earlier hints and your replies.",
			"Review sends a passage to write a question about it. Check sends the answer you typed, with the question and what it is checked against.",
			"Everything else stays on this Mac: the rest of your files and chats, what you look up in Search, and your voice.",
			"The Claude program inside Fathom also sends its maker, Anthropic, small reports about how it runs. No questions or course text were found in them.",
			"How long Claude keeps what you send, and whether it may be used to improve Claude, is set in your Claude account: on claude.ai, under Settings, Privacy.",
		].join("\n\n"),
		buttons: ["Done"],
		defaultId: 0,
		cancelId: 0,
	};
}

function keptApart(folder: string, library: string | undefined): string[] {
	if (library === undefined || path.dirname(library) === folder) {
		return [];
	}
	const copies = `${path.parse(library).name}.before-upgrade`;
	return [`Your library is not in that folder. Put this file in the Trash too: ${library}, with any file beside it whose name starts with \u201c${copies}\u201d.`];
}

export function howToRemove(folder: string, library: string | undefined): MessageBoxOptions {
	return {
		message: removeQuestion,
		detail: [
			"One thing: open the \u22ef menu beside a class, a chat or a file and choose Delete. Your own file in Finder stays where it is. A copy of your library that Fathom made before an update can hold it a while longer.",
			`Everything: press Show in Finder, quit Fathom, put the folder \u201c${path.basename(folder)}\u201d in the Trash and empty the Trash. It holds your classes, the copies of your files, your chats and the words you typed. This can\u2019t be undone.`,
			...keptApart(folder, library),
			"A file you opened in Preview also left a copy among the Mac\u2019s temporary files. Fathom removes it when it opens a day or more later; without Fathom, the Mac clears it.",
			"What was sent to Claude is not on this Mac. Your Claude account decides how long it is kept. Your sign-in to Claude stays too, because other Claude programs on this Mac may use it.",
		].join("\n\n"),
		buttons: ["Done", "Show in Finder"],
		defaultId: 0,
		cancelId: 0,
	};
}
