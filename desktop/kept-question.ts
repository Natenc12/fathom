import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { LibraryCalls } from "./main-helper.ts";
import type { KeptQuestion } from "./preload-bridge.ts";

type Saved = KeptQuestion & { askedAt: string };

type Chats = Pick<LibraryCalls, "listConversations" | "showConversation">;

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
	try {
		const found: unknown = JSON.parse(readFileSync(file, "utf8"));
		return isRecord(found) ? Object.fromEntries(Object.entries(found).filter((entry): entry is [string, Saved] => isSaved(entry[1]))) : {};
	} catch {
		return {};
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
		writeFileSync(file, JSON.stringify(Object.fromEntries(all)), { mode: 0o600, flush: true });
	};
	return {
		keep,
		unanswered: async (chats) => {
			const saved = savedIn(file)[library];
			if (saved === undefined) {
				return null;
			}
			const left = await withoutAnswer(chats, saved);
			if (left === null) {
				keep(null);
			}
			return left;
		},
	};
}

async function withoutAnswer(chats: Chats, saved: Saved): Promise<KeptQuestion | null> {
	const { askedAt, ...question } = saved;
	const wholeSecond = Math.floor(Date.parse(askedAt) / 1000) * 1000;
	const isAnswer = (asked: string, at: string): boolean => asked === question.question && Date.parse(at) >= wholeSecond;
	if (question.conversation === null) {
		const listed = await chats.listConversations(question.className);
		return listed.shown === "conversations" && listed.conversations.some((each) => isAnswer(each.firstQuestion, each.startedAt)) ? null : question;
	}
	const chat = await chats.showConversation(question.className, question.conversation);
	if (chat.shown === "problem") {
		return question.mode === "practice" ? null : { ...question, conversation: null, chatGone: true };
	}
	return chat.shown === "conversation" && chat.replies.some((each) => isAnswer(each.question, each.askedAt)) ? null : question;
}
