import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { lstatSync } from "node:fs";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createInterface } from "node:readline";
import type { OpenDialogOptions } from "electron";
import { endGroup } from "./main-process-group.ts";
import { isDocumentId } from "./preload-bridge.ts";
import { bigFilesLast } from "./renderer/words.ts";
import type {
	AddClassView,
	AnswerState,
	AskStage,
	AskView,
	Citation,
	CheckView,
	ClaudeView,
	ClassesView,
	AskedQuestion,
	ConversationsView,
	QuestionsView,
	FoundPage,
	PagesView,
	ConversationSummary,
	ConversationView,
	ExampleBody,
	ExampleMode,
	ExamplePart,
	GuideMove,
	GuideTurn,
	GuideView,
	DoneView,
	PictureView,
	ImportedFile,
	ImportStep,
	ImportView,
	MapFile,
	MapPage,
	MapTopic,
	MapView,
	PictureMark,
	ReviewAddView,
	ReviewCard,
	ReviewClass,
	ReviewDay,
	ReviewMoreView,
	ReviewOverviewView,
	ReviewResultView,
	ReviewScope,
	ReviewStartView,
	ReviewNext,
	ReviewTopic,
	ReviewWork,
	MovedView,
	PageView,
	Part,
	RenamedView,
	SaveAnswerView,
	SavedReply,
	ShownClass,
	ShownFile,
	SourcePicture,
	SourceView,
	StatusView,
	Thumbnail,
	ThumbnailsView,
	Trouble,
	Unit,
} from "./preload-bridge.ts";

export const couldNotStart =
	"Fathom could not start properly. Quit Fathom and open it again.";
export const stoppedWorking =
	"Fathom lost touch with your library. Quit Fathom and open it again.";

export const unfinished =
	"Something went wrong and this was not finished. Try again, and if it keeps happening, quit Fathom and open it again.";

const signedOutWhy = "Claude isn’t signed in on this Mac, or its sign-in has expired.";
export const claudeSignedOut = `Fathom couldn’t answer: ${signedOutWhy}`;

export function libraryGone(file: string): string {
	return `The library Fathom used last isn’t there any more. Fathom looked for it at ${file}. If you moved it, put it back there and try again. If you make a class now, Fathom starts a new, empty library.`;
}

export const noLibraryYet = "There is no library yet. Fathom makes one when you make your first class.";

const usualGraces = { forPacking: 60_000, beforeTerm: 3000, beforeKill: 2000 };

interface Reply {
	ok: boolean;
	result: unknown;
	error: string | null;
	signedOut?: true;
	cancelled?: true;
	notYet?: true;
	gone?: "answer" | "chat";
}

export type Outcome = { reply: Reply } | { stopped: string };

type Progress = Record<string, unknown>;

type Line = { id: unknown; reply: Reply } | { id: unknown; progress: Progress };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsedLine(line: string): Line | undefined {
	let found: unknown;
	try {
		found = JSON.parse(line);
	} catch {
		return undefined;
	}
	if (isRecord(found) && found["type"] === "progress") {
		return { id: found["id"], progress: found };
	}
	if (!isRecord(found) || found["type"] !== "reply" || typeof found["ok"] !== "boolean") {
		return undefined;
	}
	const error = found["error"];
	return {
		id: found["id"],
		reply: {
			ok: found["ok"],
			result: found["result"],
			error: typeof error === "string" ? error : null,
			...(found["error_kind"] === "claude-signed-out" ? { signedOut: true as const } : {}),
			...(found["error_kind"] === "stopped" ? { cancelled: true as const } : {}),
			...(found["error_kind"] === "not-found-yet" ? { notYet: true as const } : {}),
			...(found["error_kind"] === "answer-gone" ? { gone: "answer" as const } : {}),
			...(found["error_kind"] === "chat-gone" ? { gone: "chat" as const } : {}),
		},
	};
}

const answerStates: readonly unknown[] = ["GROUNDED", "PARTIAL", "REFUSAL", "INTEGRITY_FLAGGED", "MADE_UP"];

function isText(value: unknown): value is string {
	return typeof value === "string";
}

function isTextOrNull(value: unknown): value is string | null {
	return value === null || typeof value === "string";
}

function isWholeNumber(value: unknown): value is number {
	return Number.isInteger(value);
}

function isUnit(value: unknown): value is Unit {
	return value === "page" || value === "slide";
}

function partOf(value: unknown): { part?: Part } {
	return value === "slide" || value === "notes" ? { part: value } : {};
}

function isAnswerState(value: unknown): value is AnswerState {
	return answerStates.includes(value);
}

function shownList<Shown>(found: unknown, shown: (each: unknown) => Shown | undefined): Shown[] | undefined {
	if (!Array.isArray(found)) {
		return undefined;
	}
	const listed: unknown[] = found;
	const kept: Shown[] = [];
	for (const each of listed) {
		const one = shown(each);
		if (one === undefined) {
			return undefined;
		}
		kept.push(one);
	}
	return kept;
}

function texts(found: unknown): string[] | undefined {
	return shownList(found, (each) => (isText(each) ? each : undefined));
}

function shownFile(found: unknown): ShownFile | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { id, filename, length, unit, page_count: pageCount, added_at: addedAt, first_page: firstPage } = found;
	return isText(id) && isText(filename) && isText(length) && isUnit(unit) && isWholeNumber(pageCount) && isTextOrNull(addedAt) && isText(firstPage)
		? { id, filename, length, unit, pageCount, addedAt, firstPage }
		: undefined;
}

function shownClass(found: unknown): ShownClass | undefined {
	if (!isRecord(found) || !isText(found["name"])) {
		return undefined;
	}
	const files = shownList(found["files"], shownFile);
	const { pair, pages_cited: pagesCited } = found;
	return files === undefined || !isWholeNumber(pair) || !isWholeNumber(pagesCited) ? undefined : { name: found["name"], pair, files, pagesCited };
}

function shownClasses(result: unknown): ShownClass[] | undefined {
	return isRecord(result) ? shownList(result["classes"], shownClass) : undefined;
}

function importedFile(found: unknown): ImportedFile | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { file, imported, message } = found;
	return isText(file) && typeof imported === "boolean" && isText(message)
		? { file, imported, message }
		: undefined;
}

function conversationSummary(found: unknown): ConversationSummary | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { number, started_at: startedAt, questions, first_question: firstQuestion, title, last_asked_at: lastAskedAt } = found;
	return isWholeNumber(number) && isText(startedAt) && isWholeNumber(questions) && isText(firstQuestion) && isTextOrNull(title) && isText(lastAskedAt)
		? { number, startedAt, questions, firstQuestion, title, lastAskedAt }
		: undefined;
}

function askedQuestion(found: unknown): AskedQuestion | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { class: className, conversation, reply, question } = found;
	return isText(className) && isWholeNumber(conversation) && isWholeNumber(reply) && isText(question) ? { className, conversation, reply, question } : undefined;
}

function foundPage(found: unknown): FoundPage | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { file: fileId, page_or_slide: page } = found;
	const title = texts(found["title"]);
	const snippet = texts(found["snippet"]);
	return isText(fileId) && isWholeNumber(page) && title !== undefined && snippet !== undefined ? { fileId, page, title, snippet } : undefined;
}

function citation(found: unknown): Citation | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { number, passage_id: passageId, file, unit, page_or_slide: pageOrSlide, part } = found;
	return isWholeNumber(number) && isText(passageId) && isText(file) && isUnit(unit) && isWholeNumber(pageOrSlide)
		? { number, passageId, file, unit, pageOrSlide, ...partOf(part) }
		: undefined;
}

function examplePart(found: unknown): ExamplePart | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const citations = shownList(found["citations"], (each) => (isWholeNumber(each) ? each : undefined));
	return isText(found["text"]) && citations !== undefined ? { text: found["text"], citations } : undefined;
}

function exampleBody(found: unknown): ExampleBody | null | undefined {
	if (found === null || found === undefined) {
		return null;
	}
	if (!isRecord(found)) {
		return undefined;
	}
	const { kind } = found;
	const problem = examplePart(found["problem"]);
	const answer = examplePart(found["answer"]);
	const steps = shownList(found["steps"], examplePart);
	if ((kind !== "example" && kind !== "practice") || problem === undefined || answer === undefined || steps === undefined) {
		return undefined;
	}
	return { kind, problem, steps, answer };
}

function plainBracketsIn(found: Record<string, unknown>): { plainBrackets?: number[] } | undefined {
	const listed = found["plain_brackets"] === undefined ? [] : shownList(found["plain_brackets"], (each) => (isWholeNumber(each) ? each : undefined));
	return listed === undefined ? undefined : listed.length === 0 ? {} : { plainBrackets: listed };
}

function savedReply(found: unknown): SavedReply | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const {
		question,
		asked_at: askedAt,
		understood_as: understoodAs,
		state,
		heading,
		nothing_matched: nothingMatched,
		answer,
	} = found;
	const plainBrackets = plainBracketsIn(found);
	const citations = shownList(found["citations"], citation);
	const gaps = texts(found["gaps"]);
	const uncheckedBecause = texts(found["unchecked_because"]);
	const example = exampleBody(found["example"]);
	const pickedFiles = found["picked_files"] === undefined ? [] : texts(found["picked_files"]);
	if (
		example === undefined ||
		!isText(question) ||
		!isText(askedAt) ||
		!isTextOrNull(understoodAs) ||
		!isAnswerState(state) ||
		!isText(heading) ||
		typeof nothingMatched !== "boolean" ||
		!isText(answer) ||
		plainBrackets === undefined ||
		citations === undefined ||
		gaps === undefined ||
		uncheckedBecause === undefined ||
		pickedFiles === undefined
	) {
		return undefined;
	}
	return {
		question,
		askedAt,
		understoodAs,
		state,
		heading,
		nothingMatched,
		answer,
		...plainBrackets,
		citations,
		gaps,
		uncheckedBecause,
		example,
		...(pickedFiles.length === 0 ? {} : { pickedFiles }),
	};
}

export function usualPlaces(): [string, string] {
	return [path.join(homedir(), "tutor.sqlite3"), path.join(homedir(), "Library/Application Support/Fathom/tutor.sqlite3")];
}

export function isNewUserWithNoLibrary(): boolean {
	const chosen = process.env["GCT_LIBRARY"]?.trim() ?? "";
	try {
		return chosen === "" && usualPlaces().every((file) => lstatSync(file, { throwIfNoEntry: false }) === undefined);
	} catch {
		return false;
	}
}

export function classesView(outcome: Outcome, isNewUser: () => boolean = isNewUserWithNoLibrary, usedBefore = false): ClassesView {
	if ("stopped" in outcome) {
		return { shown: "stopped", message: outcome.stopped };
	}
	const { reply } = outcome;
	if (!reply.ok && isNewUser()) {
		return usedBefore ? { shown: "problem", message: libraryGone(usualPlaces()[1]) } : { shown: "classes", classes: [] };
	}
	const classes = reply.ok ? shownClasses(reply.result) : undefined;
	if (classes !== undefined) {
		return { shown: "classes", classes };
	}
	return {
		shown: "problem",
		message:
			reply.error ??
			"Something went wrong and your classes could not be listed. Quit Fathom and open it again.",
	};
}

function failed(outcome: Outcome): Trouble {
	if ("stopped" in outcome) {
		return { shown: "stopped", message: outcome.stopped };
	}
	return outcome.reply.signedOut === true
		? { shown: "problem", message: claudeSignedOut, signedOut: true }
		: { shown: "problem", message: outcome.reply.error ?? unfinished, ...(outcome.reply.notYet === true ? { notYet: true } : {}) };
}

function notDone(outcome: Outcome, what: string): Trouble {
	const trouble = failed(outcome);
	return "signedOut" in trouble ? { ...trouble, message: `${what}: ${signedOutWhy} Sign in to Claude, then try again.` } : trouble;
}

function wasCancelled(outcome: Outcome): boolean {
	return "reply" in outcome && outcome.reply.cancelled === true;
}

function claudeView(found: unknown): ClaudeView {
	if (found === null) {
		return { state: "unused" };
	}
	const state = isRecord(found) ? found["state"] : undefined;
	if (state === "ready" && isRecord(found)) {
		const { email, plan, address } = found;
		return { state: "ready", email: isText(email) ? email : null, plan: isText(plan) ? plan : null, ...(isText(address) ? { address } : {}) };
	}
	return state === "signed-out" ? { state: "signed-out" } : { state: "unknown" };
}

function answered(outcome: Outcome): Record<string, unknown> | undefined {
	return "reply" in outcome && outcome.reply.ok && isRecord(outcome.reply.result)
		? outcome.reply.result
		: undefined;
}

function addClassView(made: Outcome, classes: ClassesView): AddClassView {
	const { class: name, pair, new_library: newLibrary } = answered(made) ?? {};
	return isText(name) && isWholeNumber(pair) ? { shown: "made", name, pair, classes, ...(newLibrary === true ? { newLibrary } : {}) } : failed(made);
}

function importView(outcome: Outcome): ImportView {
	const result = "reply" in outcome ? outcome.reply.result : undefined;
	const className = isRecord(result) ? result["class"] : undefined;
	const files = isRecord(result) ? shownList(result["files"], importedFile) : undefined;
	const stopped = isRecord(result) && result["stopped"] === true;
	return isText(className) && files !== undefined
		? { shown: "done", className, files, stopped }
		: failed(outcome);
}

function renamedView(outcome: Outcome, key: string): RenamedView {
	const name = answered(outcome)?.[key];
	return isText(name) ? { shown: "renamed", name } : failed(outcome);
}

function doneView(outcome: Outcome): DoneView {
	return answered(outcome) === undefined ? failed(outcome) : { shown: "done" };
}

function movedView(outcome: Outcome): MovedView {
	const result = answered(outcome);
	const className = result?.["class"];
	const conversation = result?.["conversation"];
	return isText(className) && isWholeNumber(conversation) ? { shown: "moved", className, conversation } : failed(outcome);
}

function pageView(outcome: Outcome): PageView {
	const result = answered(outcome);
	if (result === undefined) {
		return failed(outcome);
	}
	const { class: className, id, file, unit, page_or_slide: pageOrSlide, page_count: pageCount, text } = result;
	const picture = sourcePicture(result["picture"]);
	return isText(className) && isText(id) && isText(file) && isUnit(unit) && isWholeNumber(pageOrSlide) && isWholeNumber(pageCount) && isText(text)
		? { shown: "page", className, id, file, unit, pageOrSlide, pageCount, text, ...(picture === null ? {} : { picture }) }
		: failed(outcome);
}

function conversationsView(outcome: Outcome): ConversationsView {
	const result = answered(outcome);
	const className = result?.["class"];
	const conversations = shownList(result?.["conversations"], conversationSummary);
	return isText(className) && conversations !== undefined
		? { shown: "conversations", className, conversations }
		: failed(outcome);
}

function questionsView(outcome: Outcome): QuestionsView {
	const questions = shownList(answered(outcome)?.["questions"], askedQuestion);
	return questions === undefined ? failed(outcome) : { shown: "questions", questions };
}

function pagesView(outcome: Outcome): PagesView {
	const pages = shownList(answered(outcome)?.["pages"], foundPage);
	return pages === undefined ? failed(outcome) : { shown: "pages", pages };
}

function understoodIn(found: Record<string, unknown>): { understoodAs?: string } | undefined {
	const understoodAs = found["understood_as"] ?? null;
	return isTextOrNull(understoodAs) ? (understoodAs === null ? {} : { understoodAs }) : undefined;
}

function guideView(outcome: Outcome): GuideView {
	if (wasCancelled(outcome)) {
		return { shown: "cancelled" };
	}
	const result = answered(outcome);
	if (result === undefined) {
		return failed(outcome);
	}
	const { class: className, notice, shown } = result;
	const understood = understoodIn(result);
	if (!isText(className) || !isTextOrNull(notice) || understood === undefined) {
		return failed(outcome);
	}
	if (shown === "refusal") {
		const gaps = texts(result["gaps"]);
		return gaps === undefined ? failed(outcome) : { shown, className, notice, ...understood, gaps };
	}
	if (shown === "unchecked") {
		const reasons = texts(result["unchecked_because"]);
		return reasons === undefined ? failed(outcome) : { shown, className, notice, ...understood, reasons };
	}
	const { hint, question } = result;
	const citations = shownList(result["citations"], citation);
	const choices = texts(result["choices"]);
	const plainBrackets = plainBracketsIn(result);
	if (
		shown !== "hint" ||
		!isText(hint) ||
		!isText(question) ||
		citations === undefined ||
		choices === undefined ||
		plainBrackets === undefined
	) {
		return failed(outcome);
	}
	return { shown, className, notice, ...understood, hint, citations, question, choices, ...plainBrackets };
}

function askView(outcome: Outcome): AskView {
	if (wasCancelled(outcome)) {
		return { shown: "cancelled" };
	}
	if ("stopped" in outcome) {
		return failed(outcome);
	}
	const { ok, result, error } = outcome.reply;
	if (!isRecord(result)) {
		return failed(outcome);
	}
	const { class: className, notice, conversation } = result;
	const reply = savedReply(result);
	if (!isText(className) || !isTextOrNull(notice) || reply === undefined) {
		return failed(outcome);
	}
	if (ok && isWholeNumber(conversation)) {
		return { shown: "answered", className, conversation, notice, reply };
	}
	if (ok || error === null) {
		return failed(outcome);
	}
	const { unsaved } = result;
	return { shown: "unsaved", className, notice, reply, message: error, ...(isText(unsaved) ? { kept: unsaved } : {}) };
}

function saveAnswerView(outcome: Outcome): SaveAnswerView {
	if ("reply" in outcome && outcome.reply.gone !== undefined && outcome.reply.error !== null) {
		return { shown: "gone", what: outcome.reply.gone, message: outcome.reply.error };
	}
	const { class: className, conversation } = answered(outcome) ?? {};
	return isText(className) && isWholeNumber(conversation) ? { shown: "saved", className, conversation } : failed(outcome);
}

function conversationView(outcome: Outcome): ConversationView {
	const result = answered(outcome);
	const className = result?.["class"];
	const conversation = result?.["conversation"];
	const replies = shownList(result?.["exchanges"], savedReply);
	return isText(className) && isWholeNumber(conversation) && replies !== undefined
		? { shown: "conversation", className, conversation, replies }
		: failed(outcome);
}

function missingSource(outcome: Outcome): SourceView | undefined {
	if (!("reply" in outcome) || outcome.reply.ok || !isRecord(outcome.reply.result)) {
		return undefined;
	}
	const { class: className, passage: passageId, missing } = outcome.reply.result;
	const message = outcome.reply.error;
	return missing === true && isText(className) && isText(passageId) && message !== null
		? { shown: "missing", className, passageId, message }
		: undefined;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function isFraction(value: unknown): value is number {
	return typeof value === "number" && value >= 0 && value <= 1;
}

function pictureMark(found: unknown): PictureMark | undefined {
	if (!Array.isArray(found) || found.length !== 4) {
		return undefined;
	}
	const listed: unknown[] = found;
	const [left, top, right, bottom] = listed;
	return isFraction(left) && isFraction(top) && isFraction(right) && isFraction(bottom) && left < right && top < bottom
		? { left, top, right, bottom }
		: undefined;
}

function sourcePicture(found: unknown): SourcePicture | null {
	if (!isRecord(found) || found["mime"] !== "image/webp") {
		return null;
	}
	const { data, width, height, marks, earlier } = found;
	const shown = shownList(marks, pictureMark);
	return isText(data) && BASE64.test(data) && isWholeNumber(width) && isWholeNumber(height) && shown !== undefined
		? { src: `data:image/webp;base64,${data}`, width, height, marks: shown, ...(earlier === true ? { earlier } : {}) }
		: null;
}

function sourceView(outcome: Outcome): SourceView {
	const missing = missingSource(outcome);
	if (missing !== undefined) {
		return missing;
	}
	const result = answered(outcome);
	if (result === undefined) {
		return failed(outcome);
	}
	const {
		class: className,
		passage: passageId,
		document_id: documentId,
		file,
		unit,
		page_or_slide: pageOrSlide,
		page_count: pageCount,
		part,
		before,
		marked,
		after,
		picture,
	} = result;
	return isText(className) &&
		isText(passageId) &&
		(documentId === undefined || isDocumentId(documentId)) &&
		isText(file) &&
		isUnit(unit) &&
		isWholeNumber(pageOrSlide) &&
		isWholeNumber(pageCount) &&
		isText(before) &&
		isText(marked) &&
		isText(after)
		? { shown: "source", className, passageId, ...(documentId === undefined ? {} : { documentId }), file, unit, pageOrSlide, pageCount, ...partOf(part), before, marked, after, picture: sourcePicture(picture), ...(result["words_only"] === true ? { wordsOnly: true } : {}) }
		: failed(outcome);
}

function pictureView(outcome: Outcome): PictureView {
	const picture = sourcePicture(answered(outcome)?.["picture"]);
	return picture === null ? failed(outcome) : { shown: "picture", picture };
}

function mapPage(found: unknown): MapPage | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { page, passage } = found;
	return isWholeNumber(page) && isTextOrNull(passage) ? { page, passage } : undefined;
}

function mapTopic(found: unknown): MapTopic | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { id, title, first_page: firstPage, last_page: lastPage, pages_cited: pagesCited, questions } = found;
	const pages = shownList(found["pages"], mapPage);
	return isText(id) && isText(title) && isWholeNumber(firstPage) && isWholeNumber(lastPage) && pages !== undefined && isWholeNumber(pagesCited) && isWholeNumber(questions)
		? { id, title, firstPage, lastPage, pages, pagesCited, questions }
		: undefined;
}

function mapFile(found: unknown): MapFile | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { filename, unit, page_count: pageCount, document_id: documentId } = found;
	const topics = shownList(found["topics"], mapTopic);
	return isText(filename) && isUnit(unit) && isWholeNumber(pageCount) && topics !== undefined && (documentId === undefined || isDocumentId(documentId))
		? { filename, unit, pageCount, topics, ...(documentId === undefined ? {} : { documentId }) }
		: undefined;
}

function mapLinks(found: unknown, topics: number): number[] | undefined {
	const numbers = shownList(found, (each) => (typeof each === "number" && Number.isSafeInteger(each) && each >= 0 ? each : undefined));
	return numbers?.length !== undefined && numbers.length % 3 === 0 && numbers.every((each, at) => (at % 3 === 2 ? each > 0 : each < topics)) ? numbers : undefined;
}

function mapView(outcome: Outcome): MapView {
	const result = answered(outcome);
	const className = result?.["class"];
	const files = shownList(result?.["files"], mapFile);
	const links = mapLinks(result?.["links"], files?.reduce((sum, file) => sum + file.topics.length, 0) ?? 0);
	return isText(className) && files !== undefined && links !== undefined ? { shown: "map", className, files, links } : failed(outcome);
}

function thumbnail(found: unknown): Thumbnail | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { page, width, height, data } = found;
	return isWholeNumber(page) && isWholeNumber(width) && isWholeNumber(height) && isText(data) && BASE64.test(data)
		? { page, width, height, src: `data:image/webp;base64,${data}` }
		: undefined;
}

function thumbnailsView(outcome: Outcome, className: string, file: string, documentId?: string): ThumbnailsView {
	const thumbnails = shownList(answered(outcome)?.["thumbnails"], thumbnail);
	return thumbnails !== undefined ? { shown: "thumbnails", className, file, thumbnails, ...(documentId === undefined ? {} : { documentId }) } : failed(outcome);
}

function reviewDay(found: unknown): ReviewDay | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { date, label, count } = found;
	return isText(date) && isText(label) && isWholeNumber(count) ? { date, label, count } : undefined;
}

function reviewTopic(found: unknown): ReviewTopic | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { document_id: documentId, file, pages, questions, strength, due, left } = found;
	const week = shownList(found["week"], (count) => (isWholeNumber(count) ? count : undefined));
	const next = reviewNext(found["next"]);
	return isDocumentId(documentId) && isText(file) && isWholeNumber(pages) && isWholeNumber(questions) && isWholeNumber(strength) && isWholeNumber(due) && isWholeNumber(left) && week !== undefined && next !== undefined
		? { documentId, file, pages, questions, strength, due, left, week, next }
		: undefined;
}

function reviewNext(found: unknown): ReviewNext | null | undefined {
	if (found === null) {
		return null;
	}
	if (!isRecord(found)) {
		return undefined;
	}
	const { date, label, count } = found;
	return isText(date) && isText(label) && isWholeNumber(count) ? { date, label, count } : undefined;
}

function reviewClass(found: unknown): ReviewClass | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { name, due, minutes, total, total_minutes: totalMinutes, daily } = found;
	const week = shownList(found["week"], reviewDay);
	const topics = shownList(found["topics"], reviewTopic);
	const next = reviewNext(found["next"]);
	const minutesFor = shownList(found["minutes_for"], (count) => (isWholeNumber(count) ? count : undefined));
	return isText(name) && isWholeNumber(due) && isWholeNumber(minutes) && isWholeNumber(total) && isWholeNumber(totalMinutes) && isWholeNumber(daily) && week !== undefined && topics !== undefined && next !== undefined && minutesFor !== undefined
		? { name, due, minutes, total, totalMinutes, daily, week, next, minutesFor, topics }
		: undefined;
}

function reviewCard(found: unknown): ReviewCard | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { id, question, document_id: documentId, file, unit, page_or_slide: pageOrSlide, passage_id: passageId, part } = found;
	return isWholeNumber(id) && isText(question) && isText(file) && isUnit(unit) && isWholeNumber(pageOrSlide) && isText(passageId)
		? { id, question, file, unit, pageOrSlide, passageId, ...partOf(part), ...(isText(documentId) ? { documentId } : {}) }
		: undefined;
}

function reviewOverviewView(outcome: Outcome): ReviewOverviewView {
	const classes = shownList(answered(outcome)?.["classes"], reviewClass);
	return classes === undefined ? failed(outcome) : { shown: "overview", classes };
}

function documentField(documentId: string | undefined): { document_id?: string } {
	return documentId === undefined ? {} : { document_id: documentId };
}

function scopeFields(scope: ReviewScope | null): Record<string, string | number> {
	return scope === null ? {} : { file: scope.file, first_page: scope.firstPage, last_page: scope.lastPage, ...documentField(scope.documentId) };
}

function againField(result: Record<string, unknown> | undefined): { again?: true } {
	return result?.["again"] === true ? { again: true } : {};
}

function reviewStartView(outcome: Outcome): ReviewStartView {
	const result = answered(outcome);
	const className = result?.["class"];
	const cards = shownList(result?.["questions"], reviewCard);
	const total = result?.["total"];
	const trouble = result?.["trouble"];
	return isText(className) && cards !== undefined && isWholeNumber(total) && isTextOrNull(trouble)
		? { shown: "started", className, cards, total, trouble, ...againField(result) }
		: notDone(outcome, "Review did not start");
}

function reviewMoreView(outcome: Outcome): ReviewMoreView {
	const result = answered(outcome);
	const className = result?.["class"];
	const found = result?.["question"];
	const card = found === null ? null : reviewCard(found);
	const trouble = result?.["trouble"];
	return isText(className) && card !== undefined && isTextOrNull(trouble)
		? { shown: "more", className, card, trouble, ...againField(result) }
		: notDone(outcome, "No more questions were written");
}

function reviewResultView(outcome: Outcome): ReviewResultView {
	if (wasCancelled(outcome)) {
		return { shown: "cancelled" };
	}
	const result = answered(outcome);
	if (result === undefined) {
		return notDone(outcome, "Your answer was not checked");
	}
	const { class: className, question, outcome: verdict, quote, file, unit, page_or_slide: pageOrSlide, passage_id: passageId, part, days } = result;
	return isText(className) &&
		isWholeNumber(question) &&
		(verdict === "remembered" || verdict === "missed") &&
		isText(quote) &&
		isText(file) &&
		isUnit(unit) &&
		isWholeNumber(pageOrSlide) &&
		isText(passageId) &&
		isWholeNumber(days)
		? { shown: "result", className, question, outcome: verdict, quote, file, unit, pageOrSlide, passageId, ...partOf(part), days }
		: notDone(outcome, "Your answer was not checked");
}

function reviewAddView(outcome: Outcome): ReviewAddView {
	if (wasCancelled(outcome)) {
		return { shown: "cancelled" };
	}
	const result = answered(outcome);
	const className = result?.["class"];
	const added = result?.["added"];
	return isText(className) && typeof added === "boolean" ? { shown: "added", className, added } : notDone(outcome, "Nothing was added to Review");
}

function askStage(progress: Progress): AskStage | undefined {
	const { step } = progress;
	if (step === "claude") {
		const { sign } = progress;
		return sign === "thinking" || sign === "writing" || sign === "busy" || sign === "unreached" || sign === "retrying" ? { stage: "claude", sign } : undefined;
	}
	const { stage, citations } = progress;
	if (step !== "ask") {
		return undefined;
	}
	if (stage === "reading" || stage === "searching" || stage === "writing") {
		return { stage };
	}
	if (stage === "checking" && (citations === null || isWholeNumber(citations))) {
		return { stage, citations };
	}
	return undefined;
}

function importStep(progress: Progress): ImportStep | undefined {
	const { step, file, unit, number, of, percent, imported, message, length } = progress;
	if (!isText(file)) {
		return undefined;
	}
	if (step === "started") {
		return { step, file };
	}
	if (step === "read" && isUnit(unit) && isWholeNumber(number) && isWholeNumber(of)) {
		return { step, file, unit, number, of };
	}
	if (step === "ready" && isWholeNumber(percent)) {
		return { step, file, percent };
	}
	const ended = typeof imported === "boolean" && isText(message);
	if (step === "finished" && ended && isTextOrNull(length)) {
		return { step, file, imported, message, length, ...(isText(progress["added"]) ? { added: progress["added"] } : {}), ...(isText(progress["name_taken_by"]) ? { nameTakenBy: progress["name_taken_by"] } : {}), ...(isText(progress["partly_read"]) ? { partlyRead: progress["partly_read"] } : {}) };
	}
	return undefined;
}

type Picked = Promise<{ canceled: boolean; filePaths: string[] }>;

export async function chosenFiles(show: (options: OpenDialogOptions) => Picked): Promise<string[]> {
	const chosen = await show({
		properties: ["openFile", "multiSelections"],
		filters: [{ name: "PDF and PowerPoint", extensions: ["pdf", "pptx"] }],
	});
	const files = chosen.canceled ? [] : chosen.filePaths;
	const sizes = new Map<string, number>();
	const looked = Promise.allSettled(files.map(async (file) => sizes.set(file, (await stat(file)).size)));
	await Promise.race([looked, pauseFor(longestLookAtSizes)]);
	return bigFilesLast(files, (file) => sizes.get(file) ?? 0);
}

interface Quitting {
	on: (event: "will-quit", listener: (event: { preventDefault: () => void }) => void) => unknown;
	quit: () => void;
}

export function stopOnceWindowsClose(app: Quitting, stop: () => Promise<unknown>): void {
	let stopped = false;
	app.on("will-quit", (event) => {
		if (stopped) {
			return;
		}
		event.preventDefault();
		void stop().then(() => {
			stopped = true;
			setImmediate(() => {
				app.quit();
			});
		});
	});
}

const pauseFor = (milliseconds: number): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, milliseconds).unref();
	});

const pauseForOthers = (): Promise<void> => pauseFor(50);

const waitBeforePacking = 5000;
const longestLookAtSizes = 1000;
const mostLettersToFind = 300;
const answeredBesideTheRest = "status";
const deletes: readonly unknown[] = ["delete-class", "delete-file", "delete-conversation"];

const reviewing = (work: ReviewWork, className: string): string => `review-${work}\u0000${className}`;
const answerCheck = (className: string, conversation: number, reply: number): string => `check-answer\u0000${className}\u0000${String(conversation)}\u0000${String(reply)}`;
const reviewAdd = (className: string, passageId: string): string => `review-add\u0000${className}\u0000${passageId}`;

function heard(outcome: Outcome): void {
	if ("reply" in outcome && !outcome.reply.ok) {
		throw new Error(outcome.reply.error ?? "The helper refused to stop.");
	}
}

export interface UsedBefore {
	was: () => boolean;
	note: () => void;
}

function usedThisTime(): UsedBefore {
	let used = false;
	return {
		was: () => used,
		note: () => {
			used = true;
		},
	};
}

export class LibraryCalls {
	readonly #helper: Pick<Helper, "request">;
	readonly #isNewUser: () => boolean;
	readonly #usedBefore: UsedBefore;
	readonly #classesListed = Promise.withResolvers<undefined>();
	#lastImport: Promise<unknown> = Promise.resolve();
	#running: number | undefined;
	#asking: number | undefined;
	readonly #underWay = new Map<string, number>();

	constructor(helper: Pick<Helper, "request">, isNewUser: () => boolean = isNewUserWithNoLibrary, usedBefore = usedThisTime()) {
		this.#helper = helper;
		this.#isNewUser = isNewUser;
		this.#usedBefore = usedBefore;
	}

	async status(): Promise<StatusView> {
		const outcome = await this.#helper.request({ op: "status" });
		if ("stopped" in outcome || !outcome.reply.ok) {
			return { ...failed(outcome), claude: { state: "unknown" } };
		}
		const result = answered(outcome);
		const problems = [result?.["search_problem"], result?.["second_library"]].filter(isText);
		const claude = claudeView(result?.["claude"]);
		return problems.length > 0 ? { shown: "problem", message: problems.join(" "), claude } : { shown: "ready", claude };
	}

	async showLibrary(show: (file: string) => void, tell: (message: string) => void): Promise<void> {
		const outcome = await this.#helper.request({ op: "library-file" });
		const result = answered(outcome);
		const file = result?.["file"];
		if (!isText(file)) {
			tell(failed(outcome).message);
		} else if (result?.["exists"] === true) {
			show(file);
		} else {
			const missing = result?.["missing"];
			tell(this.#isNewUser() ? (this.#usedBefore.was() ? libraryGone(file) : noLibraryYet) : isText(missing) ? missing : `There is no library at ${file}.`);
		}
	}

	async libraryFile(longest = 2000): Promise<string | undefined> {
		const slow = new AbortController();
		const outcome = await Promise.race([this.#helper.request({ op: "library-file" }), sleep(longest, undefined, { signal: slow.signal })]);
		slow.abort();
		const result = outcome === undefined ? undefined : answered(outcome);
		const file = result?.["file"];
		return isText(file) && result?.["exists"] === true ? file : undefined;
	}

	async listClasses(): Promise<ClassesView> {
		const listed = await this.#helper.request({ op: "list" });
		this.#classesListed.resolve(undefined);
		return this.#classes(listed);
	}

	#classes(listed: Outcome): ClassesView {
		const view = classesView(listed, this.#isNewUser, this.#usedBefore.was());
		if (view.shown === "classes" && answered(listed) !== undefined) {
			this.#usedBefore.note();
		}
		return view;
	}

	async addClass(name: string): Promise<AddClassView> {
		const made = this.#helper.request({ op: "add-class", name });
		const listed = this.#helper.request({ op: "list" });
		return addClassView(await made, this.#classes(await listed));
	}

	importFiles(
		className: string,
		files: string[],
		onStep: (step: ImportStep) => void,
	): Promise<ImportView> {
		const turn = this.#lastImport.then(() =>
			this.#helper.request(
				{ op: "import", class: className, files },
				(progress) => {
					const step = importStep(progress);
					if (step !== undefined) {
						onStep(step);
					}
				},
				(id) => {
					this.#running = id;
				},
			),
		);
		this.#lastImport = turn;
		return turn.then((outcome) => {
			this.#running = undefined;
			return importView(outcome);
		});
	}

	async stopImport(): Promise<void> {
		if (this.#running !== undefined) {
			heard(await this.#helper.request({ op: "stop-import", target: this.#running }));
		}
	}

	async renameClass(className: string, name: string): Promise<RenamedView> {
		return renamedView(await this.#helper.request({ op: "rename-class", class: className, name }), "class");
	}

	async deleteClass(className: string): Promise<DoneView> {
		return this.#deleted(await this.#helper.request({ op: "delete-class", class: className }));
	}

	async deleteFile(className: string, fileId: string): Promise<DoneView> {
		return this.#deleted(await this.#helper.request({ op: "delete-file", class: className, file: fileId }));
	}

	#deleted(outcome: Outcome): DoneView {
		const view = doneView(outcome);
		if (view.shown === "done") {
			void this.#giveSpaceBack();
		}
		return view;
	}

	async #giveSpaceBack(): Promise<void> {
		let result: Record<string, unknown> | undefined;
		do {
			await pauseFor(waitBeforePacking);
			result = answered(await this.#helper.request({ op: "pack" }));
		} while (result !== undefined && result["remaining"] !== 0);
	}

	async renameFile(className: string, fileId: string, name: string): Promise<RenamedView> {
		return renamedView(await this.#helper.request({ op: "rename-file", class: className, file: fileId, name }), "name");
	}

	async readPage(className: string, fileId: string, number: number): Promise<PageView> {
		return pageView(await this.#helper.request({ op: "page", class: className, file: fileId, number }));
	}

	async renameConversation(className: string, conversation: number, name: string): Promise<RenamedView> {
		return renamedView(await this.#helper.request({ op: "rename-conversation", class: className, number: conversation, name }), "name");
	}

	async deleteConversation(className: string, conversation: number): Promise<DoneView> {
		return doneView(await this.#helper.request({ op: "delete-conversation", class: className, number: conversation }));
	}

	async moveConversation(className: string, conversation: number, to: string, want?: number): Promise<MovedView> {
		const fields = { op: "move-conversation", class: className, number: conversation, to };
		return movedView(await this.#helper.request(want === undefined ? fields : { ...fields, want }));
	}

	async listConversations(className: string): Promise<ConversationsView> {
		return conversationsView(await this.#helper.request({ op: "conversations", class: className }));
	}

	async askedQuestions(): Promise<QuestionsView> {
		return questionsView(await this.#helper.request({ op: "questions" }));
	}

	async findPages(query: string, className: string | undefined, without: string[]): Promise<PagesView> {
		return pagesView(await this.#helper.request({ op: "find-pages", query: query.slice(0, mostLettersToFind), ...(className === undefined ? {} : { class: className }), without }));
	}

	async #asked(fields: Record<string, unknown>, onStage: (stage: AskStage) => void): Promise<Outcome> {
		let sent: number | undefined;
		const outcome = await this.#helper.request(
			fields,
			(progress) => {
				const stage = askStage(progress);
				if (stage !== undefined) {
					onStage(stage);
				}
			},
			(id) => {
				sent = id;
				this.#asking = id;
			},
		);
		if (this.#asking === sent) {
			this.#asking = undefined;
		}
		return outcome;
	}

	async stopAsk(): Promise<void> {
		if (this.#asking !== undefined) {
			heard(await this.#helper.request({ op: "stop-ask", target: this.#asking }));
		}
	}

	async ask(
		className: string,
		question: string,
		conversation: number | null,
		onStage: (stage: AskStage) => void = () => undefined,
		mode?: ExampleMode,
		files?: string[],
		filesWait = false,
	): Promise<AskView> {
		return askView(await this.#asked({ op: "ask", class: className, question, conversation, ...(mode === undefined ? {} : { mode }), ...(files === undefined ? {} : { files }), ...(filesWait ? { files_waiting: true } : {}) }, onStage));
	}

	async saveAnswer(className: string, conversation: number | null, answer: string): Promise<SaveAnswerView> {
		return saveAnswerView(await this.#helper.request({ op: "save-answer", class: className, conversation, answer }));
	}

	async checkAnswer(className: string, conversation: number, reply: number, answer: string): Promise<CheckView> {
		const outcome = await this.#stoppable(answerCheck(className, conversation, reply), { op: "check-answer", class: className, conversation, reply, answer });
		if (wasCancelled(outcome)) {
			return { shown: "cancelled" };
		}
		const result = answered(outcome);
		const verdict = result?.["verdict"];
		const feedback = result?.["feedback"];
		return (verdict === "correct" || verdict === "not yet") && isText(feedback) ? { shown: "checked", verdict, feedback } : notDone(outcome, "Your answer was not checked");
	}

	async guide(
		className: string,
		question: string,
		move: GuideMove,
		turns: GuideTurn[],
		onStage: (stage: AskStage) => void = () => undefined,
		files?: string[],
		conversation?: number,
		filesWait = false,
	): Promise<GuideView> {
		const turnsAsked = turns.map(({ hint, question: asked, said }) => ({ hint, question: asked, said }));
		return guideView(
			await this.#asked({ op: "guide", class: className, question, move, turns: turnsAsked, ...(files === undefined ? {} : { files }), ...(conversation === undefined ? {} : { conversation }), ...(filesWait ? { files_waiting: true } : {}) }, onStage),
		);
	}

	async showConversation(className: string, conversation: number): Promise<ConversationView> {
		return conversationView(
			await this.#helper.request({ op: "show", class: className, number: conversation }),
		);
	}

	async courseMap(className: string): Promise<MapView> {
		return mapView(await this.#helper.request({ op: "map", class: className }));
	}

	async thumbnails(className: string, file: string, pages: number[], documentId?: string): Promise<ThumbnailsView> {
		const result = await this.#helper.request({ op: "thumbnails", class: className, file, pages, ...documentField(documentId) });
		return thumbnailsView(result, className, file, documentId);
	}

	async reviewOverview(): Promise<ReviewOverviewView> {
		return reviewOverviewView(await this.#helper.request({ op: "review" }));
	}

	async startReview(className: string, scope: ReviewScope | null): Promise<ReviewStartView> {
		return reviewStartView(await this.#stoppable(reviewing("start", className), { op: "review-start", class: className, ...scopeFields(scope) }));
	}

	async moreReview(className: string, scope: ReviewScope | null): Promise<ReviewMoreView> {
		return reviewMoreView(await this.#stoppable(reviewing("more", className), { op: "review-more", class: className, ...scopeFields(scope) }));
	}

	async checkReview(className: string, question: number, answer: string | null, passageId: string): Promise<ReviewResultView> {
		return reviewResultView(await this.#stoppable(reviewing("check", className), { op: "review-check", class: className, question, passage: passageId, answer }));
	}

	async #stoppable(name: string, fields: Record<string, unknown>): Promise<Outcome> {
		let sent: number | undefined;
		const outcome = await this.#helper.request(fields, undefined, (id) => {
			sent = id;
			this.#underWay.set(name, id);
		});
		if (this.#underWay.get(name) === sent) {
			this.#underWay.delete(name);
		}
		return outcome;
	}

	async #stop(name: string): Promise<void> {
		const target = this.#underWay.get(name);
		if (target !== undefined) {
			heard(await this.#helper.request({ op: "stop-ask", target }));
		}
	}

	async stopReview(className: string, work: ReviewWork): Promise<void> {
		await this.#stop(reviewing(work, className));
	}

	async stopCheckAnswer(className: string, conversation: number, reply: number): Promise<void> {
		await this.#stop(answerCheck(className, conversation, reply));
	}

	async stopAddReview(className: string, passageId: string): Promise<void> {
		await this.#stop(reviewAdd(className, passageId));
	}

	async addReview(className: string, passageId: string): Promise<ReviewAddView> {
		return reviewAddView(await this.#stoppable(reviewAdd(className, passageId), { op: "review-add", class: className, passage: passageId }));
	}

	async fillPictures(pause: () => Promise<void> = pauseForOthers): Promise<void> {
		await this.#classesListed.promise;
		for (;;) {
			const result = answered(await this.#helper.request({ op: "pictures" }));
			if (result === undefined || result["remaining"] === 0) {
				return;
			}
			await pause();
		}
	}

	async doQuietWork(): Promise<void> {
		await this.fillPictures();
		await this.#giveSpaceBack();
	}

	async openSource(className: string, passageId: string, wordsOnly?: boolean): Promise<SourceView> {
		return sourceView(await this.#helper.request({ op: "source", class: className, passage: passageId, ...(wordsOnly === true ? { words_only: true } : {}) }));
	}

	async pagePicture(className: string, passageId: string, page: number): Promise<PictureView> {
		return pictureView(await this.#helper.request({ op: "page-picture", class: className, passage: passageId, page }));
	}

	async openInPreview(className: string, passageId: string, page: number): Promise<DoneView> {
		return doneView(await this.#helper.request({ op: "preview", class: className, passage: passageId, page }));
	}
}

export interface HelperCommand {
	command: string;
	args: string[];
	cwd: string;
	env: Readonly<Record<string, string | undefined>>;
}

interface Waiting {
	op: unknown;
	outcome: Promise<Outcome>;
	settle: (outcome: Outcome) => void;
}

export class Helper {
	readonly #child: ChildProcessWithoutNullStreams;
	readonly #pending = new Map<number, Waiting>();
	readonly #progress = new Map<number, (progress: Progress) => void>();
	readonly #exited: Promise<void>;
	readonly #graces: typeof usualGraces;
	#groupEnded: Promise<void> | undefined;
	#nextId = 1;
	#answered = false;
	#stopping = false;
	#stoppedBecause: string | undefined;

	constructor(how: HelperCommand, onStopped: (message: string) => void, graces = usualGraces) {
		this.#graces = graces;
		this.#child = spawn(how.command, how.args, {
			cwd: how.cwd,
			env: how.env,
			stdio: ["pipe", "pipe", "pipe"],
			detached: true,
		});
		this.#child.stderr.pipe(process.stderr);
		this.#child.stdin.on("error", () => undefined);
		createInterface({ input: this.#child.stdout }).on("line", (line) => {
			this.#received(line);
		});
		this.#exited = new Promise((resolve) => {
			const ended = (): void => {
				if (this.#stoppedBecause !== undefined) {
					return;
				}
				const message = this.#answered ? stoppedWorking : couldNotStart;
				this.#stoppedBecause = message;
				for (const { settle } of this.#pending.values()) {
					settle({ stopped: message });
				}
				this.#pending.clear();
				this.#progress.clear();
				void this.#endHelperAndWhatItStarted();
				if (!this.#stopping) {
					onStopped(message);
				}
				resolve();
			};
			this.#child.on("error", ended);
			this.#child.on("exit", ended);
		});
	}

	request(
		fields: Record<string, unknown>,
		onProgress?: (progress: Progress) => void,
		onSent?: (id: number) => void,
	): Promise<Outcome> {
		if (this.#stoppedBecause !== undefined) {
			return Promise.resolve({ stopped: this.#stoppedBecause });
		}
		const id = this.#nextId++;
		const { promise: outcome, resolve: settle } = Promise.withResolvers<Outcome>();
		this.#pending.set(id, { op: fields["op"], outcome, settle });
		if (onProgress !== undefined) {
			this.#progress.set(id, onProgress);
		}
		this.#child.stdin.write(`${JSON.stringify({ ...fields, id })}\n`);
		onSent?.(id);
		return outcome;
	}

	async stop(): Promise<void> {
		this.#stopping = true;
		void this.request({ op: "quit" });
		if (this.#stoppedBecause === undefined) {
			this.#child.stdin.end();
			await this.#deletedAndPacked();
			await Promise.race([this.#exited, pauseFor(this.#graces.beforeTerm)]);
		}
		await this.#endHelperAndWhatItStarted();
		await this.#exited;
	}

	#endHelperAndWhatItStarted(): Promise<void> {
		this.#groupEnded ??= endGroup(this.#child, this.#graces.beforeKill);
		return this.#groupEnded;
	}

	async #deletedAndPacked(): Promise<void> {
		const longEnough = pauseFor(this.#graces.forPacking).then(() => true);
		const unfinished = (): Waiting | undefined => {
			const open = [...this.#pending.values()].filter((each) => each.op !== answeredBesideTheRest);
			return open.find((each) => deletes.includes(each.op)) ?? open.find((each, place) => place === 0 && each.op === "pack");
		};
		for (let next = unfinished(); next !== undefined; next = unfinished()) {
			if (await Promise.race([next.outcome.then(() => false), longEnough])) {
				return;
			}
		}
	}

	#received(line: string): void {
		const parsed = parsedLine(line);
		if (parsed === undefined || typeof parsed.id !== "number") {
			return;
		}
		this.#answered = true;
		if ("progress" in parsed) {
			this.#progress.get(parsed.id)?.(parsed.progress);
			return;
		}
		this.#progress.delete(parsed.id);
		const waiting = this.#pending.get(parsed.id);
		this.#pending.delete(parsed.id);
		waiting?.settle({ reply: parsed.reply });
	}
}
