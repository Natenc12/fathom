import { randomUUID } from "node:crypto";
import fs, { constants, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { LibraryCalls } from "./main-helper.ts";
import type { KeptQuestion } from "./preload-bridge.ts";

type Saved = KeptQuestion & { askedAt: string };

type Chats = Pick<LibraryCalls, "listClasses" | "listConversations" | "showConversation">;

export interface Keeping {
	keep: (question: KeptQuestion | null) => void;
	unanswered: (library: Chats) => Promise<KeptQuestion | null>;
}

const fileName = "question.json";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isKeptQuestion(value: unknown): value is KeptQuestion {
	if (!isRecord(value)) {
		return false;
	}
	const { className, conversation, question, mode, files, chatGone } = value;
	return (
		typeof className === "string" &&
		(conversation === null || Number.isInteger(conversation)) &&
		typeof question === "string" &&
		(mode === "answer" || mode === "guide" || mode === "example" || mode === "practice") &&
		Array.isArray(files) &&
		files.every((file) => typeof file === "string") &&
		(chatGone === undefined || chatGone === true)
	);
}

function isSaved(value: unknown): value is Saved {
	return isKeptQuestion(value) && "askedAt" in value && typeof value.askedAt === "string";
}

function savedIn(file: string): Record<string, Saved> {
	let text: string;
	try {
		text = fs.readFileSync(file, { encoding: "utf8", flag: constants.O_RDONLY | constants.O_NOFOLLOW });
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") {
			return {};
		}
		throw error;
	}
	let found: unknown;
	try {
		found = JSON.parse(text);
	} catch (error) {
		if (error instanceof SyntaxError) {
			return {};
		}
		throw error;
	}
	return isRecord(found) ? Object.fromEntries(Object.entries(found).filter((entry): entry is [string, Saved] => isSaved(entry[1]))) : {};
}

function writePrivate(file: string, text: string): void {
	const temporary = `${file}.${randomUUID()}.tmp`;
	const handle = fs.openSync(temporary, "wx", 0o600);
	try {
		try {
			fs.writeFileSync(handle, text, { flush: true });
		} finally {
			fs.closeSync(handle);
		}
		fs.renameSync(temporary, file);
	} catch (error) {
		rmSync(temporary, { force: true });
		throw error;
	}
}

export function questionFile(folder: string): string {
	return path.join(folder, fileName);
}

export function keepingIn(folder: string, library: string, now: () => Date = () => new Date()): Keeping {
	const file = questionFile(folder);
	const keep = (question: KeptQuestion | null): void => {
		const others = Object.entries(savedIn(file)).filter(([each]) => each !== library);
		const all = question === null ? others : [...others, [library, { ...question, askedAt: now().toISOString() }]];
		if (all.length === 0) {
			rmSync(file, { force: true });
			return;
		}
		mkdirSync(folder, { recursive: true });
		writePrivate(file, JSON.stringify(Object.fromEntries(all)));
	};
	return {
		keep,
		unanswered: async (chats) => {
			const saved = savedIn(file)[library];
			if (saved === undefined) {
				return null;
			}
			const left = await withoutAnswer(chats, saved);
			if (!isDeepStrictEqual(savedIn(file)[library], saved)) {
				return null;
			}
			if (left === "unavailable") {
				throw new Error("Fathom couldn’t check the saved practice problem.");
			}
			if (left === null) {
				keep(null);
			}
			return left;
		},
	};
}

async function withoutAnswer(chats: Chats, saved: Saved): Promise<KeptQuestion | null | "unavailable"> {
	const { askedAt, ...question } = saved;
	const wholeSecond = Math.floor(Date.parse(askedAt) / 1000) * 1000;
	const isAnswer = (asked: string, at: string): boolean => asked === question.question.toWellFormed() && Date.parse(at) >= wholeSecond;
	const { className, conversation } = question;
	if (conversation === null) {
		const listed = await chats.listConversations(className);
		return listed.shown === "conversations" && listed.className === className && listed.conversations.some((each) => isAnswer(each.firstQuestion, each.startedAt)) ? null : question;
	}
	let chat = await chats.showConversation(className, conversation);
	if (chat.shown === "problem") {
		const listed = await chats.listConversations(className);
		if (listed.shown === "conversations" && listed.className === className) {
			if (!listed.conversations.some((each) => each.number === conversation)) {
				return question.mode === "practice" ? null : { ...question, conversation: null, chatGone: true };
			}
			chat = await chats.showConversation(className, conversation);
		} else if (listed.shown === "problem" && question.mode === "practice") {
			const classes = await chats.listClasses();
			if (classes.shown === "classes" && !classes.classes.some((each) => each.name === className)) {
				return null;
			}
		}
	}
	if (chat.shown !== "conversation" || chat.className !== className || chat.conversation !== conversation) {
		return question.mode === "practice" ? "unavailable" : question;
	}
	return chat.replies.some((each) => isAnswer(each.question, each.askedAt)) ? null : question;
}
