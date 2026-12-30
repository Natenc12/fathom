import fs, { constants, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { LibraryCalls } from "./main-helper.ts";
import type { Citation, GuideHint, GuideTurn, KeptDrafts, KeptGuide, KeptQuestion, KeptQuestions } from "./preload-bridge.ts";
import { writePrivate } from "./private-file.ts";
import { chatOf, chatWords, followed, joined, renameNote, renameOf, typedSince, withoutFile } from "./renderer/words.ts";
import { saveDelay } from "./window-state.ts";

type Saved = KeptQuestion & { askedAt: string };

type Change = (all: Saved[]) => Saved[];

type Chats = Pick<LibraryCalls, "listClasses" | "listConversations" | "showConversation">;

export interface Keeping {
	keep: (question: KeptQuestions | null) => void;
	unanswered: (library: Chats) => Promise<KeptQuestions | null>;
	keepDrafts: (drafts: KeptDrafts) => Promise<void>;
	drafts: () => KeptDrafts;
	heldWords: (library: Chats) => Promise<KeptDrafts>;
	saveDrafts: () => void;
	classGone: (className: string, newName?: string) => void;
	libraryStarted: () => void;
	classRenaming: (className: string, newName: string) => () => void;
	chatLeaving: (chat: string) => () => void;
	chatMade: (chat: string) => void;
	wordsGone: (from: string, to?: string) => void;
	fileGone: (className: string, fileId: string) => void;
}

const fileName = "question.json";
const draftsName = "drafts.json";
const leavingName = "leaving.json";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isKeptQuestion(value: unknown): value is KeptQuestion {
	if (!isRecord(value)) {
		return false;
	}
	const { className, conversation, question, mode, files, stopped, notYet, failed, chatGone, onCard, followUp, newChat } = value;
	return (
		typeof className === "string" &&
		(conversation === null || Number.isInteger(conversation)) &&
		typeof question === "string" &&
		(mode === "answer" || mode === "guide" || mode === "example" || mode === "practice") &&
		Array.isArray(files) &&
		files.every((file) => typeof file === "string") &&
		(stopped === undefined || stopped === true) &&
		(notYet === undefined || notYet === true) &&
		(failed === undefined || failed === true) &&
		(chatGone === undefined || chatGone === true) &&
		(onCard === undefined || onCard === true) &&
		(followUp === undefined || followUp === true) &&
		(newChat === undefined || isNumber(newChat))
	);
}

export function isKeptQuestions(value: unknown): value is KeptQuestions {
	return isKeptQuestion(value) && (!("others" in value) || value.others === undefined || isListOf(value.others, isKeptQuestion));
}

function isSaved(value: unknown): value is Saved {
	return isKeptQuestion(value) && "askedAt" in value && typeof value.askedAt === "string";
}

function isListOf<Each>(value: unknown, isEach: (each: unknown) => each is Each): value is Each[] {
	return Array.isArray(value) && value.every(isEach);
}

function isText(value: unknown): value is string {
	return typeof value === "string";
}

function isNumber(value: unknown): value is number {
	return typeof value === "number";
}

function isCitation(value: unknown): value is Citation {
	return (
		isRecord(value) &&
		isNumber(value["number"]) &&
		isText(value["passageId"]) &&
		isText(value["file"]) &&
		(value["unit"] === "page" || value["unit"] === "slide") &&
		isNumber(value["pageOrSlide"]) &&
		(value["part"] === undefined || value["part"] === "slide" || value["part"] === "notes")
	);
}

function isGuideHint(value: unknown): value is GuideHint {
	return (
		isRecord(value) &&
		value["shown"] === "hint" &&
		isText(value["className"]) &&
		(value["notice"] === null || isText(value["notice"])) &&
		(value["understoodAs"] === undefined || isText(value["understoodAs"])) &&
		isText(value["hint"]) &&
		(value["plainBrackets"] === undefined || isListOf(value["plainBrackets"], isNumber)) &&
		isListOf(value["citations"], isCitation) &&
		isText(value["question"]) &&
		isListOf(value["choices"], isText)
	);
}

function isGuideTurn(value: unknown): value is GuideTurn {
	return isRecord(value) && isText(value["hint"]) && isText(value["question"]) && (value["said"] === null || isText(value["said"]));
}

export function isGuideTurns(value: unknown): value is GuideTurn[] {
	return isListOf(value, isGuideTurn);
}

function isKeptGuide(value: unknown): value is KeptGuide {
	return (
		isRecord(value) &&
		isGuideTurns(value["shown"]) &&
		isGuideHint(value["step"]) &&
		(value["files"] === undefined || isListOf(value["files"], isText)) &&
		typeof value["fromAnswer"] === "boolean" &&
		typeof value["followUp"] === "boolean" &&
		(value["how"] === "choose" || value["how"] === "write") &&
		isText(value["typed"]) &&
		isText(value["box"]) &&
		(value["triedUnchecked"] === undefined || value["triedUnchecked"] === true)
	);
}

type Draft = KeptDrafts[string];
type FoundDraft = string | { words: string; files?: unknown; guide?: unknown };

function isDraft(draft: FoundDraft): draft is Draft {
	return typeof draft === "string" || (draft.guide === undefined ? isListOf(draft.files, isText) : isKeptGuide(draft.guide));
}

function isCited({ hint, plainBrackets = [], citations }: GuideHint): boolean {
	const marks = [...hint.matchAll(/\[(\d+)\]/g)].map(([, number]) => Number(number));
	return citations.length > 0 && marks.every((number, at) => plainBrackets.includes(at) || citations.some((each) => each.number === number));
}

function lacksSource(draft: Draft): boolean {
	return typeof draft !== "string" && "guide" in draft && !isCited(draft.guide.step);
}

function hasWords(value: unknown): value is Record<string, FoundDraft> {
	return isRecord(value) && Object.values(value).every((draft) => typeof draft === "string" || (isRecord(draft) && typeof draft["words"] === "string"));
}

export function isDrafts(value: unknown): value is KeptDrafts {
	return hasWords(value) && Object.values(value).every(isDraft);
}

function savedIn<Value>(file: string, isWhole: (value: unknown) => value is Value): Record<string, Value> {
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
	return isRecord(found) ? Object.fromEntries(Object.entries(found).filter((entry): entry is [string, Value] => isWhole(entry[1]))) : {};
}

function questionsSaved(file: string): Record<string, Saved[]> {
	const read = ({ others, ...latest }: Record<string, unknown>): Saved[] => {
		const all: unknown[] = Array.isArray(others) ? others : [];
		return [...all, latest].filter(isSaved).map((each) => (each.mode === "practice" && isOver(each) ? { ...each, onCard: true } : each));
	};
	return Object.fromEntries(Object.entries(savedIn(file, isRecord)).map(([library, value]) => [library, read(value)]));
}

function sameQuestion(one: Saved | KeptQuestion, other: Saved | KeptQuestion): boolean {
	return one.className === other.className && one.conversation === other.conversation && one.question === other.question && one.mode === other.mode && one.stopped === other.stopped;
}

function isOver({ failed, notYet }: KeptQuestion): boolean {
	return failed === true || notYet === true;
}

function withTimes(kept: KeptQuestion[], before: Saved[], now: string): Saved[] {
	const left = before.toSorted((one, other) => Date.parse(one.askedAt) - Date.parse(other.askedAt));
	const taken = (isIt: (saved: Saved) => boolean): string | undefined => {
		const at = left.findLastIndex(isIt);
		return at < 0 ? undefined : left.splice(at, 1)[0]?.askedAt;
	};
	const unchanged = kept.map((each) => taken((saved) => isDeepStrictEqual(parted(saved).question, each)));
	return kept.map((each, at) => {
		const was = (saved: Saved): boolean => sameQuestion(saved, each) && (isOver(each) || !isOver(saved));
		return { ...each, askedAt: unchanged[at] ?? taken((saved) => was(saved) && isDeepStrictEqual(saved.files, each.files)) ?? taken(was) ?? now };
	});
}

function draftsSaved(file: string): Record<string, KeptDrafts> {
	const whole = (drafts: Record<string, FoundDraft>): KeptDrafts =>
		Object.fromEntries(Object.entries(drafts).map(([className, draft]) => [className, typeof draft === "string" || (isDraft(draft) && !lacksSource(draft)) ? draft : draft.words]));
	return Object.fromEntries(Object.entries(savedIn(file, hasWords)).map(([library, drafts]) => [library, whole(drafts)]));
}

function replace(file: string, all: [string, object][]): void {
	if (all.length === 0) {
		rmSync(file, { force: true });
		return;
	}
	mkdirSync(path.dirname(file), { recursive: true });
	writePrivate(file, JSON.stringify(Object.fromEntries(all)));
}

export function questionFile(folder: string): string {
	return path.join(folder, fileName);
}

export function draftsFile(folder: string): string {
	return path.join(folder, draftsName);
}

export function leavingFile(folder: string): string {
	return path.join(folder, leavingName);
}

function draftsIn(folder: string, library: string, isHeld: (key: string) => boolean): Pick<Keeping, "keepDrafts" | "drafts" | "saveDrafts"> & { changeDrafts: (change: (drafts: KeptDrafts) => KeptDrafts) => void; held: () => KeptDrafts } {
	const file = draftsFile(folder);
	let waiting: { drafts: KeptDrafts; save: () => void; replaced: () => void; timer: NodeJS.Timeout } | undefined;
	const saved = (): KeptDrafts => draftsSaved(file)[library] ?? {};
	const savedAtStart = (): KeptDrafts => {
		try {
			return saved();
		} catch {
			return {};
		}
	};
	let before = savedAtStart();
	const held = (): KeptDrafts => Object.fromEntries(Object.entries(before).filter(([key]) => isHeld(key)));
	const write = (drafts: KeptDrafts): void => {
		const others = Object.entries(draftsSaved(file)).filter(([each]) => each !== library);
		const typed = Object.entries(drafts).filter(([, draft]) => (typeof draft === "string" ? draft : draft.words).trim() !== "");
		replace(file, typed.length === 0 ? others : [...others, [library, Object.fromEntries(typed)]]);
	};
	const saveDrafts = (): void => {
		waiting?.save();
	};
	return {
		keepDrafts: (drafts) =>
			new Promise((resolve, reject) => {
				clearTimeout(waiting?.timer);
				waiting?.replaced();
				const save = (): void => {
					clearTimeout(waiting?.timer);
					try {
						write(joined(held(), waiting?.drafts ?? drafts));
						waiting = undefined;
						resolve();
					} catch (error) {
						reject(error instanceof Error ? error : new Error(String(error)));
					}
				};
				waiting = { drafts, save, replaced: resolve, timer: setTimeout(save, saveDelay) };
			}),
		drafts: () => {
			saveDrafts();
			before = saved();
			return Object.fromEntries(Object.entries(before).filter(([key]) => !isHeld(key)));
		},
		saveDrafts,
		held,
		changeDrafts: (change) => {
			const left = change(held());
			before = change(before);
			if (waiting === undefined) {
				write(change(saved()));
			} else {
				waiting.drafts = joined(Object.fromEntries(Object.entries(left).filter(([key]) => !isHeld(key))), change(waiting.drafts));
				write(joined(held(), waiting.drafts));
				saveDrafts();
			}
		},
	};
}

export function keepingIn(folder: string, library: string, now: () => Date = () => new Date()): Keeping {
	const file = questionFile(folder);
	const atStart = <Kept>(read: () => Kept): Kept | undefined => {
		try {
			return read();
		} catch {
			return undefined;
		}
	};
	let notYetBack: Saved[] = [];
	const looking = new Set<Change[]>();
	const isTexts = (value: unknown): value is string[] => isListOf(value, isText);
	const leaving = (): string[] => savedIn(leavingFile(folder), isTexts)[library] ?? [];
	const writeLeaving = (chats: string[]): void => {
		const others = Object.entries(savedIn(leavingFile(folder), isTexts)).filter(([each]) => each !== library);
		replace(leavingFile(folder), chats.length === 0 ? others : [...others, [library, chats]]);
	};
	const changeLeaving = (change: (chats: string[]) => string[]): void => {
		const before = leaving();
		const after = [...new Set(change(before))];
		unsure = change(unsure);
		if (!isDeepStrictEqual(before, after)) {
			writeLeaving(after);
		}
	};
	const noteFollows = (from: string, to: string | undefined): void => {
		changeLeaving((notes) => Object.keys(followed(Object.fromEntries(notes.map((each) => [each, true])), from, to)));
	};
	const lastTime = (): Saved[] => questionsSaved(file)[library] ?? [];
	const write = (questions: Saved[]): void => {
		const all = Object.entries(questionsSaved(file)).filter(([each]) => each !== library);
		const entries = [...all, [library, questions] as const].flatMap(([each, saved]): [string, object][] => {
			const [others, latest] = [saved.slice(0, -1), saved.at(-1)];
			return latest === undefined ? [] : [[each, others.length === 0 ? latest : { ...latest, others }]];
		});
		replace(file, entries);
	};
	const keep = (question: KeptQuestions | null): void => {
		const before = lastTime().filter((each) => !notYetBack.some((saved) => isDeepStrictEqual(saved, each)));
		const { others = [], ...latest } = question ?? {};
		const kept = withTimes(isKeptQuestion(latest) ? [...others, latest] : others, before, now().toISOString());
		const notAskedAnew: Change = (all) => all.filter((each) => !kept.some((saved) => sameQuestion(saved, each)));
		notYetBack = notAskedAnew(notYetBack);
		for (const changes of looking) {
			changes.push(notAskedAnew);
		}
		write([...notYetBack, ...kept]);
	};
	let unsure: string[] = atStart(leaving) ?? [];
	const isUnsure = (key: string): boolean =>
		unsure.some((note) => {
			const renaming = renameOf(note);
			return renaming === undefined ? key.startsWith(`${note}\u0000`) : isOfClass(key, renaming.from);
		});
	const { changeDrafts, held, ...drafts } = draftsIn(folder, library, isUnsure);
	const wordsFollow = (from: string, to: string | undefined) => (): void => {
		changeDrafts((words) => followed(words, from, to));
	};
	const changeQuestions = (isOf: (saved: Saved) => boolean, to?: Partial<Saved>): void => {
		const changed: Change = (all) => all.flatMap((saved) => (!isOf(saved) ? [saved] : to === undefined ? [] : [{ ...saved, ...to }]));
		const all = lastTime();
		notYetBack = changed(notYetBack);
		for (const changes of looking) {
			changes.push(changed);
		}
		if (all.some(isOf)) {
			write(changed(all));
		}
	};
	const lastQuestions = atStart(lastTime) ?? [];
	const lastDrafts = atStart(() => draftsSaved(draftsFile(folder))[library]) ?? {};
	const gone = (...forgets: (() => void)[]): boolean =>
		forgets
			.map((forget) => {
				try {
					forget();
					return true;
				} catch (error) {
					console.error("What was kept for a class, chat, file or question could not be changed with it.", error);
					return false;
				}
			})
			.every(Boolean);
	const noted = ({ className, conversation }: Saved): boolean => (conversation !== null && unsure.includes(chatWords(className, conversation))) || unsure.some((note) => renameOf(note)?.from === className);
	const wordsGone = (from: string, to?: string): void => {
		const chat = chatOf(from);
		const all = gone(() => {
			changeQuestions((saved) => saved.className === chat?.className && saved.conversation === chat.conversation, to === undefined ? undefined : chatOf(to));
		}, wordsFollow(from, to));
		if (all) {
			gone(() => {
				noteFollows(from, to);
			});
		}
	};
	const chatMade = (chat: string): void => {
		if (leaving().includes(chat)) {
			wordsGone(chat);
		}
	};
	const classFollows = (className: string, newName: string | undefined, words: () => void, notes: (all: string[]) => string[]): void => {
		gone(
			() => {
				changeQuestions((saved) => saved.className === className, newName === undefined ? undefined : { className: newName });
			},
			words,
			() => {
				changeLeaving((all) => notes(all).flatMap((note) => noteOfClass(note, className, newName)));
			},
		);
	};
	const noteLeaving = (note: string): (() => void) => {
		const unsureBefore = (atStart(leaving) ?? []).includes(note);
		gone(() => {
			writeLeaving([...new Set([...leaving(), note])]);
		});
		return () => {
			if (!unsureBefore) {
				gone(() => {
					changeLeaving((notes) => notes.filter((each) => each !== note));
				});
			}
		};
	};
	let released: KeptDrafts = {};
	const release = (words: KeptDrafts): void => {
		released = joined(released, Object.fromEntries(Object.entries(words).filter(([key]) => !isUnsure(key))));
	};
	const settleRename = async (chats: Chats, from: string): Promise<void> => {
		const names = await classNames(chats);
		const newNames = unsure.flatMap((each) => renameOf(each) ?? []).filter((each) => each.from === from);
		if (names === undefined || newNames.length === 0) {
			return;
		}
		const ofClass = (words: KeptDrafts, is: boolean): KeptDrafts => Object.fromEntries(Object.entries(words).filter(([key]) => isOfClass(key, from) === is));
		const words = ofClass(held(), true);
		if (names.includes(from)) {
			gone(() => {
				changeDrafts((all) => all);
			});
			unsure = unsure.filter((each) => renameOf(each)?.from !== from);
			release(words);
			return;
		}
		const newName = newNames.find((each) => names.includes(each.to))?.to;
		const moved = (all: KeptDrafts): KeptDrafts => followed(ofClass(all, true), from, newName);
		classFollows(from, newName, () => {
			changeDrafts((all) => joined(ofClass(all, false), moved(all)));
		}, (all) => all);
		release(moved(words));
	};
	const settle = async (chats: Chats): Promise<void> => {
		const looked = new Set<string>();
		const next = (): string | undefined => {
			const left = unsure.filter((each) => !looked.has(each));
			const renames = left.filter((each) => renameOf(each) !== undefined);
			const last = renames.find((each) => !renames.some((other) => renameOf(other)?.from === renameOf(each)?.to));
			return last ?? renames[0] ?? left[0];
		};
		for (let chat = next(); chat !== undefined; chat = next()) {
			looked.add(chat);
			const renaming = renameOf(chat);
			if (renaming !== undefined) {
				await settleRename(chats, renaming.from);
				continue;
			}
			const there = await isThere(chats, chat);
			if (!unsure.includes(chat) || there === undefined) {
				continue;
			}
			if (!there) {
				wordsGone(chat);
				continue;
			}
			released = { ...released, ...Object.fromEntries(Object.entries(held()).filter(([key]) => key.startsWith(`${chat}\u0000`))) };
			gone(() => {
				noteFollows(chat, undefined);
			});
		}
	};
	let settling: Promise<void> | undefined;
	const settled = (chats: Chats): Promise<void> => {
		settling ??= settle(chats).finally(() => {
			settling = undefined;
		});
		return settling;
	};
	return {
		...drafts,
		keep,
		classGone: (className, newName) => {
			classFollows(className, newName, wordsFollow(className, newName), (all) => all.filter((note) => newName === undefined || !(isOfClass(note, newName) || renameOf(note)?.to === newName)));
		},
		classRenaming: (className, newName) => noteLeaving(renameNote(className, newName)),
		chatLeaving: noteLeaving,
		chatMade: (chat) => {
			gone(() => {
				chatMade(chat);
			});
		},
		wordsGone: (from, to) => {
			gone(() => {
				if (to !== undefined) {
					chatMade(to);
				}
			});
			wordsGone(from, to);
		},
		heldWords: async (chats) => {
			await settled(chats);
			const words = released;
			released = {};
			return words;
		},
		libraryStarted: () => {
			gone(
				() => {
					changeQuestions((saved) => lastQuestions.some((last) => saved.question === last.question));
				},
				() => {
					changeDrafts((words) => typedSince(words, lastDrafts));
				},
				() => {
					unsure = [];
					writeLeaving([]);
				},
			);
		},
		fileGone: (className, fileId) => {
			gone(() => {
				changeDrafts((words) => withoutFile(words, className, fileId));
			});
		},
		unanswered: async (chats) => {
			const saved = lastTime();
			notYetBack = saved.filter((each, at) => at < saved.length - 1 || each.mode !== "practice" || each.onCard === true || noted(each));
			const changes: Change[] = [];
			looking.add(changes);
			const now = (each: Saved): Saved[] => changes.reduce((left, change) => change(left), [each]);
			const found: { one: Saved; each: Saved; left: KeptQuestion | null | "unavailable" }[] = [];
			try {
				if (unsure.length > 0) {
					await settled(chats);
				}
				for (const one of saved) {
					for (let [each] = now(one); each !== undefined && !noted(each); ) {
						const left = await withoutAnswer(chats, each);
						const [after] = now(one);
						if (isDeepStrictEqual(after, each)) {
							found.push({ one, each, left });
							break;
						}
						each = after;
					}
				}
			} finally {
				looking.delete(changes);
				notYetBack = notYetBack.filter(noted);
			}
			const kept = lastTime();
			const still = found.flatMap(({ one, each, left }) =>
				now(one).flatMap((saved) => {
					const question = left === null || left === "unavailable" ? left : { ...left, className: saved.className, conversation: left.conversation === each.conversation ? saved.conversation : left.conversation };
					return kept.some((other) => isDeepStrictEqual(other, saved)) ? [{ saved, left: question }] : [];
				}),
			);
			if (saved.length === 1 && still.some(({ saved: { onCard }, left }) => left === "unavailable" && onCard !== true)) {
				throw new Error("Fathom couldn’t check the saved practice problem.");
			}
			const answered = still.filter(({ left }) => left === null);
			if (answered.length > 0) {
				write(kept.filter((each) => !answered.some(({ saved }) => isDeepStrictEqual(each, saved))));
			}
			const back = still.flatMap(({ saved, left }) => (left === null ? [] : [left === "unavailable" ? parted(saved).question : left]));
			const [others, latest] = [back.slice(0, -1), back.at(-1)];
			return latest === undefined ? null : others.length === 0 ? latest : { ...latest, others };
		},
	};
}

function parted({ askedAt, ...question }: Saved): { askedAt: string; question: KeptQuestion } {
	return { askedAt, question };
}

function isOfClass(key: string, className: string): boolean {
	return key.split("\u0000")[0] === className;
}

function noteOfClass(note: string, from: string, to: string | undefined): string[] {
	const renaming = renameOf(note);
	if (isOfClass(note, from)) {
		return renaming !== undefined || to === undefined ? [] : [`${to}${note.slice(from.length)}`];
	}
	return renaming?.to !== from ? [note] : to === undefined ? [] : [renameNote(renaming.from, to)];
}

async function classNames(chats: Chats): Promise<string[] | undefined> {
	try {
		const listed = await chats.listClasses();
		return listed.shown === "classes" ? listed.classes.map((each) => each.name) : undefined;
	} catch {
		return undefined;
	}
}

async function isThere(chats: Chats, chat: string): Promise<boolean | undefined> {
	const { className, conversation } = chatOf(chat) ?? { className: "", conversation: 0 };
	try {
		const listed = await chats.listConversations(className);
		if (listed.shown === "conversations" && listed.className === className) {
			return listed.conversations.some((each) => each.number === conversation);
		}
		const classes = await chats.listClasses();
		return classes.shown === "classes" && !classes.classes.some((each) => each.name === className) ? false : undefined;
	} catch {
		return undefined;
	}
}

async function withoutAnswer(chats: Chats, saved: Saved): Promise<KeptQuestion | null | "unavailable"> {
	const { askedAt, question } = parted(saved);
	const wholeSecond = Math.floor(Date.parse(askedAt) / 1000) * 1000;
	const isAnswer = (asked: string, at: string): boolean => question.stopped !== true && asked === question.question.toWellFormed() && Date.parse(at) >= wholeSecond;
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
