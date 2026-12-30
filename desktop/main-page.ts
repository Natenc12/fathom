import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { isDrafts, isGuideTurns, isKeptQuestions, type Keeping } from "./kept-question.ts";
import { isRefusedFiles, type KeepingImports } from "./kept-import.ts";
import type { LibraryCalls } from "./main-helper.ts";
import type { ClaudeSignIn } from "./main-sign-in.ts";
import {
	channels,
	isDocumentId,
	type AskStage,
	type Frame,
	type GuideMove,
	type ImportProgress,
	type LookChoice,
	type LookView,
	type ReviewScope,
	type WaitingFiles,
} from "./preload-bridge.ts";
import { fits } from "./renderer/frame.ts";
import { chatWords, questionWords } from "./renderer/words.ts";

const desktopFolder = import.meta.dirname;

export const scheme = "tutor";
const pageHost = "app";
export const pageOrigin = `${scheme}://${pageHost}`;
export const notOurPage = "Only Fathom's own page may call Fathom.";

const pageFiles: Record<string, { file: string; type: string; typescript: boolean }> = {
	"/": { file: "renderer/index.html", type: "text/html", typescript: false },
	"/page.ts": { file: "renderer/page.ts", type: "text/javascript", typescript: true },
	"/mount.ts": { file: "renderer/mount.ts", type: "text/javascript", typescript: true },
	"/workspace.ts": { file: "renderer/workspace.ts", type: "text/javascript", typescript: true },
	"/view.ts": { file: "renderer/view.ts", type: "text/javascript", typescript: true },
	"/perform.ts": { file: "renderer/perform.ts", type: "text/javascript", typescript: true },
	"/review.ts": { file: "renderer/review.ts", type: "text/javascript", typescript: true },
	"/pacing.ts": { file: "renderer/pacing.ts", type: "text/javascript", typescript: true },
	"/latex.ts": { file: "renderer/latex.ts", type: "text/javascript", typescript: true },
	"/formula.ts": { file: "renderer/formula.ts", type: "text/javascript", typescript: true },
	"/pieces.ts": { file: "renderer/pieces.ts", type: "text/javascript", typescript: true },
	"/node_modules/temml/dist/temml.mjs": { file: "../node_modules/temml/dist/temml.mjs", type: "text/javascript", typescript: false },
	"/prose.ts": { file: "renderer/prose.ts", type: "text/javascript", typescript: true },
	"/palette.ts": { file: "renderer/palette.ts", type: "text/javascript", typescript: true },
	"/suggest.ts": { file: "renderer/suggest.ts", type: "text/javascript", typescript: true },
	"/frame.ts": { file: "renderer/frame.ts", type: "text/javascript", typescript: true },
	"/words.ts": { file: "renderer/words.ts", type: "text/javascript", typescript: true },
	"/style.css": { file: "renderer/style.css", type: "text/css", typescript: false },
};

export function source(file: string, typescript: boolean): string {
	const text = readFileSync(path.join(desktopFolder, file), "utf8");
	return typescript ? stripTypeScriptTypes(text) : text;
}

function isOurPage(address: string): boolean {
	const url = new URL(address);
	return url.protocol === `${scheme}:` && url.host === pageHost;
}

export function servePage(request: Request): Response {
	const url = new URL(request.url);
	const page = isOurPage(request.url) ? pageFiles[url.pathname] : undefined;
	if (page === undefined) {
		return new Response("Not found", { status: 404 });
	}
	const text = source(page.file, page.typescript);
	return new Response(text, {
		headers: { "content-type": `${page.type}; charset=utf-8` },
	});
}

export interface PageEvent {
	readonly senderFrame: { readonly url: string } | null;
	readonly sender: {
		isDestroyed: () => boolean;
		send: (channel: string, told: ImportProgress | AskStage | number) => void;
	};
}

export type PageCall = (event: PageEvent, ...args: unknown[]) => Promise<unknown>;

type Library = Omit<LibraryCalls, "fillPictures" | "doQuietWork" | "showLibrary" | "libraryFile">;

export interface Appearance {
	look: () => LookView;
	set: (choice: LookChoice) => LookView;
	frame: () => Frame;
	setFrame: (frame: Frame) => void;
}

function isLookChoice(value: unknown): value is LookChoice {
	return value === "light" || value === "dark" || value === "system";
}

function isFrame(value: unknown): value is Frame {
	if (typeof value !== "object" || value === null) {
		return false;
	}
	const { sidebar, panel, sidebarHidden } = value as Record<string, unknown>;
	return fits("sidebar", sidebar) && fits("panel", panel) && (sidebarHidden === undefined || typeof sidebarHidden === "boolean");
}

function fromOurPage(event: PageEvent): boolean {
	const url = event.senderFrame?.url;
	return url !== undefined && isOurPage(url);
}

function isText(value: unknown): value is string {
	return typeof value === "string";
}

function isTextList(value: unknown): value is string[] {
	return Array.isArray(value) && value.every(isText);
}

function isWaitingFiles(value: unknown): value is WaitingFiles[] {
	return Array.isArray(value) && value.every((each: unknown) => typeof each === "object" && each !== null && "className" in each && isText(each.className) && "paths" in each && isTextList(each.paths));
}

function isGuideMove(value: unknown): value is GuideMove {
	return value === "next" || value === "hint";
}

function isConversation(value: unknown): value is number {
	return Number.isInteger(value);
}

export const maxThumbnails = 24;

function isWholeNumberList(value: unknown): value is number[] {
	return Array.isArray(value) && value.length <= maxThumbnails && value.every((each) => Number.isInteger(each));
}

function isReviewScope(value: unknown): value is ReviewScope {
	if (typeof value !== "object" || value === null || !("file" in value && "firstPage" in value && "lastPage" in value)) {
		return false;
	}
	const { file, firstPage, lastPage } = value;
	return isText(file) && isPageNumber(firstPage) && isPageNumber(lastPage) && firstPage <= lastPage && (!("documentId" in value) || isDocumentId(value.documentId));
}

function isPageNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function refused(reason: string): Promise<never> {
	return Promise.reject(new Error(reason));
}

async function savedQuestion<T>(operation: () => T | Promise<T>): Promise<T> {
	try {
		return await operation();
	} catch {
		return refused("Fathom couldn’t access the saved question.");
	}
}

function guarded(call: PageCall): PageCall {
	return (event, ...args) => (fromOurPage(event) ? call(event, ...args) : refused(notOurPage));
}

const reviewNeeds = "A review needs a class name, and a file with its first and last page or null.";

export interface Voice {
	start: () => Promise<void>;
	stop: () => Promise<void>;
}

export type SignIn = Pick<ClaudeSignIn, "start" | "again" | "cancel">;

export function pageCalls(library: Library, chooseFiles: () => Promise<string[]>, appearance: Appearance, voice: Voice, signIn: SignIn, questions: Keeping, imports: KeepingImports): Record<string, PageCall> {
	const calls: Record<string, PageCall> = {
		[channels.listClasses]: () => library.listClasses(),
		[channels.addClass]: (_event, name) =>
			isText(name)
				? library.addClass(name).then((view) => {
						if (view.shown === "made" && view.newLibrary === true) {
							questions.libraryStarted();
							imports.libraryStarted();
						} else if (view.shown === "made") {
							questions.classGone(view.name);
							imports.classGone(view.name);
						}
						return view;
					})
				: refused("A new class needs its name as text."),
		[channels.chooseFiles]: () => chooseFiles(),
		[channels.importFiles]: (event, className, paths, batch) => {
			if (!isText(className) || !isTextList(paths) || typeof batch !== "number") {
				return refused("An import needs a class name, a list of paths and a batch number.");
			}
			const kept = imports.begin(className, paths, library);
			return library.importFiles(className, paths, (step) => {
				kept.step(step);
				if (!event.sender.isDestroyed()) {
					event.sender.send(channels.importProgress, { ...step, batch });
				}
			}).then((view) => {
				kept.ended(view);
				if (!event.sender.isDestroyed()) {
					event.sender.send(channels.importTold, batch);
				}
				return view;
			});
		},
		[channels.leftImport]: () => imports.left(library),
		[channels.noteWaiting]: (_event, waiting) => {
			if (!isWaitingFiles(waiting)) {
				return refused("Noting the files that wait needs a class name and a list of paths for each.");
			}
			imports.waiting(waiting);
			return Promise.resolve();
		},
		[channels.noteRefused]: (_event, files) => {
			if (!isRefusedFiles(files)) {
				return refused("Noting the files that were not added needs a class name and, for each file, its name and the reason.");
			}
			imports.refused(files);
			return Promise.resolve();
		},
		[channels.stopImport]: () => {
			const goesOn = imports.stopping();
			return library.stopImport().catch((error: unknown) => {
				goesOn();
				throw error;
			});
		},
		[channels.renameClass]: (_event, className, name) => {
			if (!isText(className) || !isText(name)) {
				return refused("Renaming a class needs its name and the new name.");
			}
			const stays = questions.classRenaming(className, name.trim());
			return library.renameClass(className, name).then((view) => {
				if (view.shown === "renamed") {
					questions.classGone(className, view.name);
					imports.classGone(className, view.name);
				} else if (view.shown === "problem") {
					stays();
				}
				return view;
			});
		},
		[channels.deleteClass]: (_event, className) =>
			isText(className)
				? library.deleteClass(className).then((view) => {
						if (view.shown === "done") {
							questions.classGone(className);
							imports.classGone(className);
						}
						return view;
					})
				: refused("Deleting a class needs its name."),
		[channels.deleteFile]: (_event, className, fileId) =>
			isText(className) && isText(fileId)
				? library.deleteFile(className, fileId).then((view) => {
						if (view.shown === "done") {
							questions.fileGone(className, fileId);
						}
						return view;
					})
				: refused("Deleting a file needs a class name and the file's ID."),
		[channels.renameFile]: (_event, className, fileId, name) =>
			isText(className) && isText(fileId) && isText(name)
				? library.renameFile(className, fileId, name)
				: refused("Renaming a file needs a class name, the file's ID and the new name."),
		[channels.readPage]: (_event, className, fileId, number) =>
			isText(className) && isText(fileId) && isConversation(number)
				? library.readPage(className, fileId, number)
				: refused("Reading a page needs a class name, a file ID and a page number."),
		[channels.renameConversation]: (_event, className, conversation, name) =>
			isText(className) && isConversation(conversation) && isText(name)
				? library.renameConversation(className, conversation, name)
				: refused("Renaming a chat needs a class name, its number and the new name."),
		[channels.deleteConversation]: (_event, className, conversation) => {
			if (!isText(className) || !isConversation(conversation)) {
				return refused("Deleting a chat needs a class name and its number.");
			}
			const stays = questions.chatLeaving(chatWords(className, conversation));
			return library.deleteConversation(className, conversation).then((view) => {
				if (view.shown === "done") {
					questions.wordsGone(chatWords(className, conversation));
				} else if (view.shown === "problem") {
					stays();
				}
				return view;
			});
		},
		[channels.moveConversation]: (_event, className, conversation, to, want) =>
			isText(className) && isConversation(conversation) && isText(to) && (want === undefined || isConversation(want))
				? library.moveConversation(className, conversation, to, want).then((view) => {
						if (view.shown === "moved") {
							questions.wordsGone(chatWords(className, conversation), chatWords(view.className, view.conversation));
						}
						return view;
					})
				: refused("Moving a chat needs a class name, its number and the class to move it to."),
		[channels.listConversations]: (_event, className) =>
			isText(className)
				? library.listConversations(className)
				: refused("Listing chats needs a class name."),
		[channels.askedQuestions]: () => library.askedQuestions(),
		[channels.findPages]: (_event, query, className, without) =>
			isText(query) && (className === null || isText(className)) && Array.isArray(without) && without.every(isText)
				? library.findPages(query, className ?? undefined, without)
				: refused("Finding pages needs the words typed, the open class or null, and the files to leave out."),
		[channels.ask]: (event, className, question, conversation, mode, files) =>
			isText(className) &&
			isText(question) &&
			(conversation === null || isConversation(conversation)) &&
			(mode === undefined || mode === null || mode === "example" || mode === "practice") &&
			(files === undefined || (Array.isArray(files) && files.every(isText)))
				? library.ask(
						className,
						question,
						conversation,
						(stage) => {
							if (!event.sender.isDestroyed()) {
								event.sender.send(channels.askStage, stage);
							}
						},
						mode ?? undefined,
						files,
						imports.waitsFor(className),
					).then((view) => {
						if (conversation === null && view.shown === "answered") {
							questions.chatMade(chatWords(view.className, view.conversation));
						}
						return view;
					})
				: refused("A question needs a class name, the question, a chat number or null, and optionally the mode example or practice and a list of file IDs."),
		[channels.saveAnswer]: (_event, className, conversation, answer) =>
			isText(className) && (conversation === null || isConversation(conversation)) && isText(answer)
				? library.saveAnswer(className, conversation, answer).then((view) => {
						if (conversation === null && view.shown === "saved") {
							questions.chatMade(chatWords(view.className, view.conversation));
						}
						return view;
					})
				: refused("Saving an answer needs a class name, a chat number or null, and which answer it is."),
		[channels.stopAsk]: () => library.stopAsk(),
		[channels.keepQuestion]: (_event, question) => {
			if (question !== null && !isKeptQuestions(question)) {
				return refused("Keeping a question needs its class, its chat or null, its words, its mode and its files, or null for none.");
			}
			return savedQuestion(() => {
				questions.keep(question);
			});
		},
		[channels.keptQuestion]: () => savedQuestion(() => questions.unanswered(library)),
		[channels.keepDrafts]: (_event, drafts) =>
			isDrafts(drafts) ? savedQuestion(() => questions.keepDrafts(drafts)) : refused("Keeping what is typed needs the text for each class."),
		[channels.keptDrafts]: () => savedQuestion(() => questions.drafts()),
		[channels.heldWords]: () => savedQuestion(() => questions.heldWords(library)),
		[channels.checkAnswer]: (_event, className, conversation, reply, answer) =>
			isText(className) && isConversation(conversation) && isConversation(reply) && isText(answer)
				? library.checkAnswer(className, conversation, reply, answer)
				: refused("Checking an answer needs a class name, a chat, a reply number and the answer as text."),
		[channels.guide]: (event, className, question, move, turns, files, conversation) =>
			isText(className) &&
			isText(question) &&
			isGuideMove(move) &&
			isGuideTurns(turns) &&
			(files === undefined || files === null || isTextList(files)) &&
			(conversation === undefined || isConversation(conversation))
				? library.guide(
						className,
						question,
						move,
						turns,
						(stage) => {
							if (!event.sender.isDestroyed()) {
								event.sender.send(channels.askStage, stage);
							}
						},
						files ?? undefined,
						conversation,
						imports.waitsFor(className),
					)
				: refused("Guide me needs a class name, the question, a move, the earlier steps and optionally a list of file IDs and a chat number."),
		[channels.showConversation]: (_event, className, conversation) =>
			isText(className) && isConversation(conversation)
				? library.showConversation(className, conversation)
				: refused("Showing a chat needs a class name and its number."),
		[channels.openSource]: (_event, className, passageId, wordsOnly) =>
			isText(className) && isText(passageId) && (wordsOnly === undefined || wordsOnly === true)
				? library.openSource(className, passageId, ...(wordsOnly === true ? [true] : []))
				: refused("Opening a source needs a class name and a passage ID, and can ask for its words only."),
		[channels.pagePicture]: (_event, className, passageId, page) =>
			isText(className) && isText(passageId) && isPageNumber(page)
				? library.pagePicture(className, passageId, page)
				: refused("Showing a page picture needs a class name, a passage ID and a page number."),
		[channels.openInPreview]: (_event, className, passageId, page) =>
			isText(className) && isText(passageId) && isPageNumber(page)
				? library.openInPreview(className, passageId, page)
				: refused("Opening in Preview needs a class name, a passage ID and a page number."),
		[channels.courseMap]: (_event, className) =>
			isText(className) ? library.courseMap(className) : refused("Showing the course map needs a class name."),
		[channels.thumbnails]: (_event, className, file, pages, documentId) =>
			isText(className) && isText(file) && isWholeNumberList(pages) && (documentId === undefined || isDocumentId(documentId))
				? library.thumbnails(className, file, pages, documentId)
				: refused("Showing page pictures needs a class name, a file name and page numbers."),
		[channels.reviewOverview]: () => library.reviewOverview(),
		[channels.startReview]: (_event, className, scope) =>
			isText(className) && (scope === null || isReviewScope(scope))
				? library.startReview(className, scope)
				: refused(reviewNeeds),
		[channels.moreReview]: (_event, className, scope) =>
			isText(className) && (scope === null || isReviewScope(scope))
				? library.moreReview(className, scope)
				: refused(reviewNeeds),
		[channels.checkReview]: (_event, className, question, answer, passageId) =>
			isText(className) && isConversation(question) && (answer === null || isText(answer)) && isText(passageId)
				? library.checkReview(className, question, answer, passageId).then((view) => {
						if (view.shown === "result") {
							questions.wordsGone(questionWords(view.className, question));
						}
						return view;
					})
				: refused("Checking an answer needs a class name, a question number, the answer or null and the passage it is about."),
		[channels.stopReview]: (_event, className, work) =>
			isText(className) && (work === "start" || work === "more" || work === "check")
				? library.stopReview(className, work)
				: refused("Stopping a review needs a class name and what to stop."),
		[channels.stopCheckAnswer]: (_event, className, conversation, reply) =>
			isText(className) && isConversation(conversation) && isConversation(reply)
				? library.stopCheckAnswer(className, conversation, reply)
				: refused("Stopping a check needs a class name, a chat number and a reply number."),
		[channels.addReview]: (_event, className, passageId) =>
			isText(className) && isText(passageId)
				? library.addReview(className, passageId)
				: refused("Adding a question needs a class name and a passage ID."),
		[channels.stopAddReview]: (_event, className, passageId) =>
			isText(className) && isText(passageId) ? library.stopAddReview(className, passageId) : refused("Stopping an added question needs a class name and a passage ID."),
		[channels.status]: () => library.status(),
		[channels.signIn]: () => signIn.start(),
		[channels.signInAgain]: () => signIn.again(),
		[channels.cancelSignIn]: () => signIn.cancel(),
		[channels.look]: () => Promise.resolve(appearance.look()),
		[channels.setLook]: (_event, choice) =>
			isLookChoice(choice) ? Promise.resolve(appearance.set(choice)) : refused("The look needs light, dark or system."),
		[channels.frame]: () => Promise.resolve(appearance.frame()),
		[channels.setFrame]: (_event, frame) => {
			if (!isFrame(frame)) {
				return refused("Saving the sidebars needs a width for each, inside its limits, and whether the class list is hidden as true or false.");
			}
			appearance.setFrame(frame);
			return Promise.resolve();
		},
		[channels.startListening]: () => voice.start(),
		[channels.stopListening]: () => voice.stop(),
	};
	return Object.fromEntries(Object.entries(calls).map(([channel, call]) => [channel, guarded(call)]));
}
