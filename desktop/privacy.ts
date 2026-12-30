import path from "node:path";
import type { MessageBoxOptions } from "electron";

export const sentQuestion = "What is sent when I ask?";
export const removeQuestion = "How do I remove everything?";
export const showButton = 1;

export function whatIsSent(): MessageBoxOptions {
	return {
		message: sentQuestion,
		detail: [
			"Your question goes to Claude, on your own Claude account, with the few passages of your files that fit it best and the names and page numbers of those files. When the question names a slide or page, the picture of that slide or page goes along, for three of them at most.",
			"In a chat, up to five earlier questions and their answers go along. Guide me also sends its earlier hints and your replies.",
			"Review, and Add to Review under an answer, send a passage to write a question about it. Check sends the answer you typed, with the question and what it is checked against.",
			"Everything else stays on this Mac: the rest of your files and chats, what you look up in Search, and your voice.",
			"The Claude program inside Fathom sends a number that stands for this Mac along with each question. By itself that program would also send its maker, Anthropic, reports about how it runs; Fathom turns those off.",
			"If the sidebar says \u201cthrough\u201d and an address under Claude ready, your questions go by way of that address.",
			"How long Claude keeps what you send, and whether it may be used to improve Claude, is set in your Claude account: on claude.ai, under Settings, Privacy.",
		].join("\n\n"),
		buttons: ["Done"],
		defaultId: 0,
		cancelId: 0,
	};
}

export function howToRemove(folder: string, library: string | undefined): MessageBoxOptions {
	const name = path.basename(folder);
	const steps = `press Show in Finder, quit Fathom, put the folder \u201c${name}\u201d in the Trash`;
	const elsewhere = library === undefined || path.dirname(library) === folder ? undefined : library;
	return {
		message: removeQuestion,
		detail: [
			"One thing: open the \u22ef menu beside a class, a chat or a file and choose Delete. Your own file in Finder stays where it is. A chat that used a file you delete keeps the file\u2019s name and the words it quoted until you delete that chat too. A copy of your library that Fathom made before an update can still hold what you deleted, sometimes until you delete that copy.",
			elsewhere === undefined
				? `Everything: ${steps} and empty the Trash. The folder holds your classes, the copies of your files, your chats and the words you typed. This can\u2019t be undone.`
				: `Everything: ${steps}, put your library there too, and empty the Trash. The folder holds the words you typed. Your library, with your classes, files and chats, is ${elsewhere}. Take any file beside it whose name starts with \u201c${path.parse(elsewhere).name}.before-upgrade\u201d as well. This can\u2019t be undone.`,
			"Earlier versions kept the library in your home folder. If a file there has a name that starts with \u201ctutor.sqlite3\u201d or \u201ctutor.before-upgrade\u201d, put it in the Trash too. They also left your questions, the passages sent with them and Claude\u2019s answers in the Claude program\u2019s own history. In Finder choose Go > Go to Folder and type ~/.claude/projects. If that folder is there, put only the folders with \u201cgct-claude-\u201d in their name in the Trash; the others are not Fathom\u2019s.",
			"A file you opened from Fathom in Preview or another app also left a copy among the Mac\u2019s temporary files. Fathom removes it when it opens a day or more later; without Fathom, the Mac clears it.",
			"This does not remove what was already sent to Claude. Your Claude account decides how long that is kept. Your sign-in to Claude stays too, because other Claude programs on this Mac may use it.",
		].join("\n\n"),
		buttons: ["Done", "Show in Finder"],
		defaultId: 0,
		cancelId: 0,
	};
}
