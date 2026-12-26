import type {
	AddClassView,
	AskStage,
	AskView,
	Batch,
	CheckView,
	Citation,
	ClassesView,
	ClaudeView,
	Command,
	ConversationsView,
	ConversationView,
	ExampleBody,
	ExampleMode,
	GuideHint,
	GuideMove,
	GuideTurn,
	GuideView,
	Heard,
	DoneView,
	Drafts,
	Frame,
	ImportProgress,
	ImportStep,
	ImportView,
	KeptQuestion,
	LeftImport,
	Look,
	LookChoice,
	LookView,
	MapFile,
	MapLink,
	MapTopic,
	MapView,
	MovedView,
	PageView,
	RenamedView,
	SavedReply,
	ShownFile,
	SignInEnd,
	SourcePicture,
	SourceView,
	PictureView,
	StatusView,
	Thumbnail,
	ThumbnailsView,
	Trouble,
	Unit,
} from "./contract.ts";
import { firstFrame, withinLimits } from "./frame.ts";
import type { Edge } from "./frame.ts";
import { rank } from "./palette.ts";
import { addingLine, busy, cardOf, changeReviewFile, changeSessions, dayWords, hidesSignInBanner, noReview, sessionWith, takenUp, takenUpIn, updateReview } from "./review.ts";
import type { QuizTopic, ReviewMessage, ReviewRequest, ReviewSession, ReviewState } from "./review.ts";
import { merged, suggestFromFiles, suggestFromSource } from "./suggest.ts";
import { chatWords, followed, isAbout, questionWords, withoutFile } from "./words.ts";

export type Tab = "ask" | "files" | "review" | "map";

export type Target =
	| { kind: "chat"; className: string; conversation: number }
	| { kind: "class"; name: string }
	| { kind: "file"; className: string; id: string; filename: string };

export type Undo =
	| { kind: "restore" }
	| { kind: "unmove"; from: string; to: string; number: number; conversation: number; words: string | undefined };

export interface Toast {
	id: number;
	text: string;
	undo: Undo | undefined;
	name?: string;
	next?: number | undefined;
	attended?: boolean;
	holds?: number;
	fromDrop?: string;
	told?: string | undefined;
}

export type Change = { renamed: string } | { moved: number; from: string; to: string; undone?: number; words?: string | undefined };

export interface Pending {
	id: number;
	target: Target;
	committing: boolean;
}

export interface Menu {
	target: Target;
	x: number;
	y: number;
	moving: boolean;
}

export interface Viewing {
	ticket: number;
	className: string;
	id: string;
	file: string;
	unit: Unit;
	page: number;
	pageCount: number;
	asked: number;
	view: PageView | undefined;
}

export interface Clock {
	at: number;
	hour: number;
}

export type Request =
	| { call: "listClasses"; ticket: number }
	| { call: "status" }
	| { call: "signIn" }
	| { call: "signInAgain" }
	| { call: "cancelSignIn" }
	| { call: "startListening" }
	| { call: "stopListening" }
	| { call: "addClass"; name: string }
	| { call: "chooseFiles" }
	| { call: "importFiles"; className: string; paths: string[]; batch: number }
	| { call: "ask"; className: string; question: string; conversation: number | null; mode?: ExampleMode; files?: string[] }
	| { call: "stopAsk" }
	| { call: "keepQuestion"; question: KeptQuestion | null }
	| { call: "keptQuestion" }
	| { call: "keepDrafts"; drafts: Drafts }
	| { call: "leftImport" }
	| { call: "keepWaiting"; lots: readonly Batch[] }
	| { call: "checkAnswer"; className: string; conversation: number; reply: number; answer: string }
	| { call: "guide"; className: string; question: string; move: GuideMove; turns: GuideTurn[]; files?: string[]; conversation?: number }
	| { call: "openSource"; className: string; passageId: string }
	| { call: "peekSource"; className: string; passageId: string }
	| { call: "courseMap"; className: string; ticket: number }
	| { call: "thumbnails"; className: string; file: string; pages: number[]; documentId?: string }
	| { call: "copy"; text: string; reply: number }
	| { call: "drawPage"; className: string; passageId: string; page: number }
	| { call: "openInPreview"; className: string; passageId: string; page: number }
	| { call: "look" }
	| { call: "setLook"; choice: LookChoice }
	| { call: "setFrame"; frame: Frame }
	| { call: "stopImport" }
	| { call: "readClock" }
	| { call: "hold"; id: number; ms: number }
	| { call: "renameClass"; name: string; to: string }
	| { call: "deleteClass"; name: string; id: number }
	| { call: "deleteFile"; className: string; fileId: string; id: number }
	| { call: "renameFile"; className: string; fileId: string; name: string }
	| { call: "readPage"; className: string; fileId: string; page: number; ticket: number }
	| { call: "renameConversation"; className: string; conversation: number; name: string }
	| { call: "deleteConversation"; className: string; conversation: number; id: number }
	| { call: "moveConversation"; className: string; conversation: number; to: string; undoing: boolean; want?: number }
	| { call: "listConversations"; className: string; ticket: number }
	| { call: "showConversation"; className: string; conversation: number; ticket: number }
	| ReviewRequest;

export type SourceReply = SourceView & { className: string; passageId: string };

export type Message =
	| { kind: "pick"; className: string }
	| { kind: "home" }
	| { kind: "fold"; className: string }
	| { kind: "chat"; className: string; conversation: number }
	| { kind: "tab"; tab: Tab }
	| { kind: "sidebar" }
	| { kind: "narrow"; narrow: boolean }
	| { kind: "tight"; tight: boolean; typing?: boolean }
	| { kind: "list-away" }
	| { kind: "resize"; edge: Edge; width: number }
	| { kind: "resized" }
	| { kind: "making"; open: boolean }
	| { kind: "make"; name: string }
	| { kind: "add" }
	| { kind: "chose"; paths: string[] }
	| { kind: "chooserFailed" }
	| { kind: "ask"; question: string }
	| { kind: "mode"; mode: Mode }
	| { kind: "reveal"; reply: number; all?: true }
	| { kind: "workOut"; reply: number }
	| { kind: "check"; reply: number; answer: string }
	| { kind: "tried"; reply: number; answer: string }
	| { kind: "checked"; className: string; conversation: number; reply: number; view: CheckView }
	| { kind: "practice"; reply: number }
	| { kind: "guideStart"; question: string; fromAnswer?: true; followUp?: true }
	| { kind: "send"; question: string }
	| { kind: "draft"; question: string }
	| { kind: "say"; text: string }
	| { kind: "guideHow"; how: GuideHow }
	| { kind: "guideTyped"; text: string }
	| { kind: "guideSources" }
	| { kind: "anotherHint" }
	| { kind: "explain" }
	| { kind: "stopGuide" }
	| { kind: "guided"; view: GuideView }
	| { kind: "fresh"; className?: string }
	| { kind: "resume"; conversation: number }
	| { kind: "open"; reply: number; citation: Citation }
	| { kind: "sources"; reply: number }
	| { kind: "gaps"; reply: number }
	| { kind: "back" }
	| { kind: "stepPage"; by: 1 | -1 }
	| { kind: "goToPage"; page: number }
	| { kind: "drew"; className: string; passageId: string; page: number; view: PictureView }
	| { kind: "copyQuote" }
	| { kind: "preview" }
	| { kind: "previewed"; className: string; passageId: string; page: number; view: DoneView }
	| { kind: "modes"; open: boolean }
	| { kind: "adding"; open: Adding | undefined }
	| { kind: "aim"; className: string; id: string }
	| { kind: "review"; message: ReviewMessage }
	| { kind: "reviewTab"; className: string }
	| { kind: "showPage"; citation: Citation }
	| { kind: "hint"; step: 1 | -1 }
	| { kind: "search"; open: boolean }
	| { kind: "typed"; query: string }
	| { kind: "move"; step: 1 | -1 }
	| { kind: "choose"; at?: number }
	| { kind: "command"; command: string }
	| { kind: "askIn"; className: string; question: string }
	| { kind: "fromTopic"; mode: "guide" | "quiz" }
	| { kind: "copy"; reply: number }
	| { kind: "copied"; reply: number; ok: boolean }
	| { kind: "uncopy" }
	| { kind: "look"; choice: LookChoice }
	| { kind: "looked"; view: LookView }
	| { kind: "lookSeen"; look: Look }
	| { kind: "status"; view: StatusView }
	| { kind: "recheck" }
	| { kind: "focused" }
	| { kind: "openAgain" }
	| { kind: "signIn" }
	| { kind: "signInAgain" }
	| { kind: "cancelSignIn" }
	| { kind: "signInEnded"; end: SignInEnd }
	| { kind: "askAgain"; id?: number }
	| { kind: "leftImport"; left: LeftImport[] | null }
	| { kind: "removeFailed"; id: number }
	| { kind: "unsaved-chat"; className: string; newChat: number }
	| { kind: "kept"; question: KeptQuestion | null }
	| { kind: "questionProblem"; action: "restore" | "clear" | "save" | "draft" | "drafts" }
	| { kind: "classes"; ticket?: number; view: ClassesView }
	| { kind: "made"; view: AddClassView }
	| { kind: "progress"; progress: ImportProgress }
	| { kind: "imported"; view: ImportView }
	| { kind: "stage"; stage: AskStage }
	| { kind: "late" }
	| { kind: "asked"; view: AskView }
	| { kind: "source"; view: SourceReply }
	| { kind: "peeked"; view: SourceView }
	| { kind: "listed"; className: string; ticket: number; view: ConversationsView }
	| { kind: "shown"; className: string; ticket: number; view: ConversationView }
	| { kind: "mapped"; className: string; ticket: number; view: MapView }
	| { kind: "thumbed"; view: ThumbnailsView }
	| { kind: "topic"; id: string }
	| { kind: "topic-shut" }
	| { kind: "sits"; reply: number }
	| { kind: "openPage"; file: string; unit: Unit; page: number; passage: string }
	| { kind: "stopped"; message: string }
	| { kind: "listen" }
	| { kind: "unlisten" }
	| { kind: "heard"; heard: Heard }
	| { kind: "listeningEnded" }
	| { kind: "launch" }
	| { kind: "clock"; clock: Clock }
	| { kind: "menu"; target: Target; x: number; y: number }
	| { kind: "menu-close" }
	| { kind: "menu-move" }
	| { kind: "rename-start"; target: Target }
	| { kind: "rename"; name: string }
	| { kind: "rename-cancel" }
	| { kind: "renamed-class"; name: string; view: RenamedView }
	| { kind: "renamed-chat"; className: string; view: RenamedView }
	| { kind: "renamed-file"; className: string; id: string; view: RenamedView }
	| { kind: "remove"; target: Target }
	| { kind: "removed"; id: number; view: DoneView }
	| { kind: "undo"; id?: number }
	| { kind: "attend"; on: boolean }
	| { kind: "expired"; id: number }
	| { kind: "closing" }
	| { kind: "move-chat"; className: string; conversation: number; to: string }
	| { kind: "moved"; from: string; number: number; undoing: boolean; view: MovedView }
	| { kind: "open-file"; id: string; page?: number | undefined; className?: string }
	| { kind: "close-file" }
	| { kind: "paged"; ticket: number; view: PageView }
	| { kind: "drop-over"; over: boolean }
	| { kind: "drop"; paths: string[] }
	| { kind: "stop" }
	| { kind: "stopAsk" }
	| { kind: "addHere"; reply: number; question: string }
	| { kind: "reask"; question: string; understoodAs: string | null }
	| { kind: "answerInstead"; reply: number };

export type Voice =
	| { phase: "starting" }
	| { phase: "listening"; level: number }
	| { phase: "finishing" }
	| { phase: "unavailable"; message: string };

export type Adding = "menu" | "files";

export type SignIn = "idle" | "running" | "endedWaitingForCheck" | "failed";

export type Mode = "answer" | "guide" | "example";

export interface Attempt {
	view: CheckView | undefined;
	given?: string;
}

export interface Worked {
	typed?: string;
	revealed: number;
	attempt: Attempt | undefined;
	trying: boolean;
}

export type GuideHow = "choose" | "write";

interface Trying {
	said: string | null;
	fromBox?: true;
}

interface InChat {
	conversation: number | null;
	newChat: number | undefined;
}

export interface Guided extends InChat {
	id: number;
	className: string;
	files?: string[];
	fromAnswer: boolean;
	followUp: boolean;
	how: GuideHow;
	typed: string;
	sourcesOpen: boolean;
	question: string;
	shown: { step: GuideHint; said: string | null }[];
	step: GuideHint | undefined;
	ended: Exclude<GuideView, GuideHint | { shown: "problem" } | { shown: "stopped" } | { shown: "cancelled" }> | undefined;
	pending: Trying | undefined;
	triedUnchecked?: true;
	notice?: string | undefined;
	failed: string | undefined;
	unseen?: true | undefined;
}

export type Said = {
	reply: SavedReply;
	pickedIds?: string[];
	mode?: "answer" | ExampleMode;
	sourcesOpen?: boolean;
	gapsOpen?: boolean;
} & ({ unsaved: null; savedIndex: number } | { unsaved: string; localWork?: Worked });

export interface Talk {
	conversation: number | null;
	newChat?: number | undefined;
	replies: Said[];
	opening: number | undefined;
	failed: string | undefined;
}

export interface FailedAsk {
	id: number;
	className: string;
	conversation: number | null;
	newChat: number | undefined;
	after: number;
	question: string;
	message: string;
	mode: "answer" | "guide" | ExampleMode;
	files: string[];
	signedOut?: boolean;
	stopped?: true;
	fromAnswer?: boolean;
	followUp?: boolean;
	picked: string[];
	leftByQuit?: { withoutFiles: string };
	unseen: boolean;
}

export interface Listing {
	newest: number;
	view: ConversationsView | undefined;
}

export interface Place {
	className: string;
	conversation: number | null;
	reply: number;
	citation: Citation;
}

export interface Mapping {
	newest: number;
	view: MapView | undefined;
}

export interface Palette {
	query: string;
	selected: number | undefined;
}

export interface Copied {
	className: string;
	conversation: number | null;
	reply: number;
}

export interface Importing extends Batch {
	steps: ImportStep[];
	result: ImportView | undefined;
	listing?: boolean;
}

interface Refusal {
	reply: number;
	question: string;
}

export interface Workspace {
	classes: ClassesView | undefined;
	classTicket: number;
	homeProgress: "current" | "stale" | "refreshing";
	chosen: string | undefined;
	tab: Tab;
	frame: Frame;
	narrow: boolean;
	tight: boolean;
	listOver: boolean;
	expanded: Readonly<Record<string, boolean>>;
	making: boolean;
	palette: Palette | undefined;
	modes: boolean;
	adding: Adding | undefined;
	aimed: Readonly<Record<string, readonly string[]>>;
	mode: Mode;
	guides: readonly Guided[];
	worked: Readonly<Record<string, Worked>>;
	voice: Voice | undefined;
	review: ReviewState;
	hint: number;
	drafts: Drafts;
	peeks: Readonly<Record<string, Extract<SourceView, { shown: "source" }>>>;
	talks: Readonly<Record<string, Talk>>;
	lists: Readonly<Record<string, Listing>>;
	maps: Readonly<Record<string, Mapping>>;
	topics: Readonly<Record<string, string>>;
	topicShut: Readonly<Record<string, boolean>>;
	thumbs: Readonly<Record<string, Thumbnail>>;
	ticket: number;
	asking: { className: string; question: string; stage: AskStage; late: boolean; begun?: true; stopping?: true; guide?: number; mode?: ExampleMode; picked?: string[] } | undefined;
	failedAsks: readonly FailedAsk[];
	leftByQuit: { className: string; question: string; message: string; withoutFiles: string } | undefined;
	waiting: KeptQuestion | undefined;
	unseen: "practice" | undefined;
	note: { className: string; text: string } | undefined;
	batch: number;
	choosing: { className: string; batch: number; under?: Refusal } | undefined;
	importing: Importing | undefined;
	queue: readonly Batch[];
	imported: readonly Importing[];
	addedFrom: ({ batch: number } & Refusal) | undefined;
	reading: (Place & { source: SourceView | undefined; page: number; drawn: Readonly<Record<number, SourcePicture | string>>; drawing: readonly number[]; opened: number | undefined }) | undefined;
	returnTo: Place | undefined;
	refusedName: string | undefined;
	namesSent: string[];
	trouble: string | undefined;
	claude: ClaudeView | undefined;
	checking: boolean;
	signIn: SignIn;
	copied: Copied | undefined;
	look: LookChoice;
	shown: Look;
	clock: Clock | undefined;
	openingAgain: boolean;
	begun: boolean;
	launched: boolean;
	menu: Menu | undefined;
	renaming: { target: Target; refused: string | undefined; sendable?: true } | undefined;
	pending: Pending[];
	changing: readonly Change[];
	toast: Toast | undefined;
	earlier: Toast[];
	viewing: Viewing | undefined;
	lastPages: Readonly<Record<string, number>>;
	dropping: boolean;
	stopping: boolean;
	announcement: string;
}

export interface Step {
	workspace: Workspace;
	requests?: Request[];
}

export const opening: Workspace = {
	classes: undefined,
	classTicket: 0,
	homeProgress: "current",
	chosen: undefined,
	tab: "ask",
	frame: firstFrame,
	narrow: false,
	tight: false,
	listOver: false,
	expanded: {},
	making: false,
	palette: undefined,
	modes: false,
	adding: undefined,
	aimed: {},
	mode: "answer",
	guides: [],
	worked: {},
	voice: undefined,
	review: noReview,
	hint: 0,
	drafts: {},
	peeks: {},
	talks: {},
	lists: {},
	maps: {},
	topics: {},
	topicShut: {},
	thumbs: {},
	ticket: 0,
	asking: undefined,
	failedAsks: [],
	leftByQuit: undefined,
	waiting: undefined,
	unseen: undefined,
	note: undefined,
	batch: 0,
	choosing: undefined,
	importing: undefined,
	queue: [],
	imported: [],
	reading: undefined,
	returnTo: undefined,
	refusedName: undefined,
	namesSent: [],
	trouble: undefined,
	claude: undefined,
	checking: false,
	signIn: "idle",
	copied: undefined,
	look: "system",
	shown: "light",
	clock: undefined,
	openingAgain: false,
	begun: false,
	launched: false,
	menu: undefined,
	renaming: undefined,
	pending: [],
	changing: [],
	toast: undefined,
	earlier: [],
	viewing: undefined,
	lastPages: {},
	dropping: false,
	stopping: false,
	announcement: "",
	addedFrom: undefined,
};

const newConversation: Talk = { conversation: null, replies: [], opening: undefined, failed: undefined };

export function talkOf(now: Workspace, className: string): Talk {
	return now.talks[className] ?? newConversation;
}

export function draftOf(now: Workspace, className: string | undefined): string {
	return className === undefined ? "" : (now.drafts[className] ?? "");
}

export function withDraft(now: Workspace, className: string, draft: string): Workspace {
	if (draftOf(now, className) === draft) {
		return now;
	}
	const others = Object.entries(now.drafts).filter(([name]) => name !== className);
	if (draft === "") {
		const freed = noticesOf(now).map((each) => (each.undo?.kind === "unmove" && each.undo.to === className && each.undo.words === undefined ? { ...each, undo: { ...each.undo, words: "" } } : each));
		return withNotices({ ...now, drafts: Object.fromEntries(others) }, freed);
	}
	return { ...now, drafts: Object.fromEntries([...others, [className, draft]]) };
}

export function withWords(now: Workspace, className: string, words: string): Workspace {
	const { waiting } = now;
	const before = draftOf(now, className);
	const editsWaiting = waiting?.className === className && waiting.mode !== "practice" && before !== words && before.trim() === waiting.question;
	return withDraft(editsWaiting ? { ...now, waiting: { ...waiting, edited: true } } : now, className, words);
}

function inSameChat(held: InChat, { conversation, newChat }: Talk): boolean {
	return held.conversation === conversation && held.newChat === newChat;
}

export function guideHere(now: Workspace, className: string): Guided | undefined {
	const talk = talkOf(now, className);
	return talk.opening !== undefined ? undefined : now.guides.find((each) => each.className === className && inSameChat(each, talk));
}

function guidesElsewhere(now: Workspace, className: string): Guided[] {
	const talk = talkOf(now, className);
	const deleted = ({ conversation }: Guided): boolean => conversation !== null && isGone(now, { kind: "chat", className, conversation });
	return now.guides.filter((each) => each.className === className && !inSameChat(each, talk) && !deleted(each));
}

function toGuide({ className, conversation, newChat = 0 }: Guided): Message {
	return conversation === null ? { kind: "unsaved-chat", className, newChat } : { kind: "chat", className, conversation };
}

function withGuide(now: Workspace, guided: Guided): Workspace {
	return { ...now, guides: now.guides.map((each) => (each.id === guided.id ? guided : each)) };
}

export function failedHere(now: Workspace, className: string): FailedAsk[] {
	const talk = talkOf(now, className);
	return talk.opening !== undefined ? [] : now.failedAsks.filter((each) => each.className === className && inSameChat(each, talk));
}

export function unsavedElsewhere(now: Workspace, className: string): { newChat: number; question: string; guided: Guided | undefined }[] {
	const { newChat: here } = talkOf(now, className);
	const guides = guidesElsewhere(now, className);
	const chats = new Map<number, string>();
	for (const { className: held, newChat, question } of [...now.failedAsks, ...guides]) {
		if (held === className && newChat !== undefined && newChat !== here && !chats.has(newChat)) {
			chats.set(newChat, question);
		}
	}
	return [...chats].map(([newChat, question]) => ({ newChat, question, guided: guides.find((each) => each.newChat === newChat) })).sort((a, b) => b.newChat - a.newChat);
}

export function firstAsked(now: Workspace, className: string): string | undefined {
	return talkOf(now, className).replies[0]?.reply.question ?? failedHere(now, className)[0]?.question ?? guideHere(now, className)?.question ?? (answerComing(now, className) ? now.asking?.question : undefined);
}

export const speakerNotes = "speaker notes";

export function where(citation: Citation): string {
	const place = `${citation.unit} ${String(citation.pageOrSlide)}`;
	return citation.part === "notes" ? `${place} · ${speakerNotes}` : place;
}

export const madeUp = "Made up by Claude, not from your files";

function exampleText(reply: SavedReply): string {
	const { example } = reply;
	if (example === null) {
		return reply.answer.trim();
	}
	const marked = (part: { text: string; citations: number[] }): string => `${part.text}${part.citations.map((number) => ` [${String(number)}]`).join("")}`;
	return [
		example.kind === "practice" ? madeUp : "",
		`Problem: ${marked(example.problem)}`,
		...example.steps.map((step, at) => `Step ${String(at + 1)}: ${marked(step)}`),
		`Answer: ${marked(example.answer)}`,
	]
		.filter((part) => part !== "")
		.join("\n");
}

export function citedWords(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

export function copyable(reply: SavedReply): boolean {
	return !reply.nothingMatched && reply.state !== "INTEGRITY_FLAGGED" && reply.answer.trim() !== "";
}

export function copyText(reply: SavedReply): string {
	const sources = reply.citations.map((citation) => `[${String(citation.number)}] ${citation.file}, ${where(citation)}`);
	return [
		exampleText(reply),
		reply.gaps.length > 0 ? `${notCovered(reply)}:\n${reply.gaps.map((gap) => `- ${gap}`).join("\n")}` : "",
		sources.length > 0 ? `Sources:\n${sources.join("\n")}` : "",
	]
		.filter((part) => part !== "")
		.join("\n\n");
}

export function peekKey(className: string, passageId: string): string {
	return `${className}\u0000${passageId}`;
}

function withReply(now: Workspace, className: string, conversation: number | null, said: Said): Workspace {
	const talk = talkOf(now, className);
	const replies = [...talk.replies, said];
	const saved = conversation === null ? talk : { ...talk, conversation, newChat: undefined };
	const inSaved = <Held extends InChat & { className: string }>(held: Held): Held => (held.className === className && inSameChat(held, talk) ? { ...held, conversation: saved.conversation, newChat: saved.newChat } : held);
	return { ...now, hint: 0, failedAsks: now.failedAsks.map(inSaved), guides: now.guides.map(inSaved), talks: { ...now.talks, [className]: { ...saved, replies } } };
}

function classList(now: Workspace, changed: "library" | "progress" = "library"): Step {
	const ticket = now.classTicket + 1;
	const requests: Request[] = [{ call: "listClasses", ticket }];
	if (changed === "library") {
		requests.push({ call: "reviewOverview" });
	}
	return { workspace: { ...now, classTicket: ticket, homeProgress: changed === "progress" ? "refreshing" : "current" }, requests };
}

function homeShown(step: Step): Step {
	return step.workspace.homeProgress === "stale" ? joined(step, classList(step.workspace, "progress")) : step;
}

function listedAfterImport(now: Workspace, view: ClassesView): Workspace {
	const awaited = importsOf(now).filter((each) => each.listing === true);
	if (awaited.length === 0) {
		return now;
	}
	const tab = view.shown !== "classes" && awaited.some((each) => asksForFiles(now, each.className)) ? "files" : now.tab;
	const listed = (each: Importing): Importing => (each.listing === true ? { ...each, listing: false } : each);
	return { ...now, tab, importing: now.importing && listed(now.importing), imported: now.imported.map(listed) };
}

function progressChanged(step: Step): Step {
	const { workspace } = step;
	if (workspace.chosen === undefined) {
		return joined(step, classList(workspace, "progress"));
	}
	return { ...step, workspace: { ...workspace, homeProgress: "stale" } };
}

function listing(now: Workspace, className: string): Step {
	const ticket = now.ticket + 1;
	const lists = { ...now.lists, [className]: { newest: ticket, view: now.lists[className]?.view } };
	return { workspace: { ...now, ticket, lists }, requests: [{ call: "listConversations", className, ticket }] };
}

function withoutGuide(now: Workspace, className: string): Workspace {
	const here = guideHere(now, className);
	return here === undefined ? now : { ...now, guides: now.guides.filter((each) => each !== here) };
}

function withoutEnded(now: Workspace, className: string): Workspace {
	return guideHere(now, className)?.ended === undefined ? now : withoutGuide(now, className);
}

function withoutAsk(now: Workspace, className: string): Workspace {
	const leftByQuit = now.leftByQuit?.className === className ? undefined : now.leftByQuit;
	const note = now.note?.className === className ? undefined : now.note;
	return { ...now, leftByQuit, note };
}

function recoveringPractice(now: Workspace, className: string): KeptQuestion | undefined {
	const { waiting } = now;
	return now.unseen === "practice" && waiting?.className === className ? waiting : undefined;
}

function closedFor(now: Workspace, className: string, nextChat: number | "fresh" | "removing"): Workspace {
	const closed = { ...withoutAsk(withoutEnded(now, className), className), reading: undefined, returnTo: undefined, hint: 0 };
	const practice = recoveringPractice(now, className);
	if (practice === undefined || nextChat === "removing") {
		return closed;
	}
	return practice.conversation === nextChat ? { ...closed, leftByQuit: recoveryNotice(now, practice) } : { ...closed, waiting: undefined, unseen: undefined };
}

function turnOf({ step, said }: Guided["shown"][number]): GuideTurn {
	return { hint: step.hint, question: step.question, said };
}

export function triedOnce(guided: Guided): boolean {
	return guided.triedUnchecked === true || guided.shown.some((turn) => turn.said !== null) || (guided.pending?.said ?? null) !== null;
}

function guideRequest(guided: Guided, move: GuideMove, turns: GuideTurn[]): Request {
	return { call: "guide", className: guided.className, question: guided.question, move, turns, ...(guided.files === undefined ? {} : { files: guided.files }) };
}

function guideAsking({ id, className }: Guided, question: string): NonNullable<Workspace["asking"]> {
	return { className, question, stage: { stage: "searching" }, late: false, guide: id };
}

function stopsListening(now: Workspace): Request[] {
	return listeningNow(now) ? [{ call: "stopListening" }] : [];
}

function guideStep(now: Workspace, guided: Guided, pending: Trying, move: GuideMove): Step {
	const { step, className } = guided;
	if (step === undefined) {
		return { workspace: now };
	}
	const turns = [...guided.shown, { step, said: pending.said }].map(turnOf);
	const { files = [], ...rest } = guided;
	const held = filesOf(now, className).map((file) => file.id);
	const kept = files.filter((id) => held.includes(id));
	const going: Guided = { ...rest, ...(kept.length === 0 ? {} : { files: kept }), pending, failed: undefined, unseen: undefined };
	return {
		workspace: { ...withGuide(now, going), asking: guideAsking(going, pending.said ?? "Another hint"), modes: false, adding: undefined, voice: undefined },
		requests: [...stopsListening(now), guideRequest(going, move, turns)],
	};
}

function backInBox(now: Workspace, className: string, question: string): Workspace {
	return className === now.chosen && draftOf(now, className).trim() === "" ? withDraft(now, className, question) : now;
}

function withoutFailed(now: Workspace, className: string, question: string, mode: FailedAsk["mode"]): Workspace {
	const talk = talkOf(now, className);
	const sentAgain = (each: FailedAsk): boolean =>
		each.className === className && each.question === question && (each.mode === "practice") === (mode === "practice") && inSameChat(each, talk);
	return { ...now, failedAsks: now.failedAsks.filter((each) => !sentAgain(each)) };
}

function withFailed(now: Workspace, className: string, failed: Omit<FailedAsk, "id" | "className" | "conversation" | "newChat" | "after" | "picked" | "unseen">, chat?: InChat): Workspace {
	const id = now.ticket + 1;
	if (chat !== undefined) {
		return { ...now, ticket: id, failedAsks: [...now.failedAsks, { ...failed, id, className, conversation: chat.conversation, newChat: chat.newChat, after: Infinity, picked: namesOf(now, className, failed.files), unseen: true }] };
	}
	const talk = talkOf(now, className);
	const newChat = talk.conversation === null ? (talk.newChat ?? id) : undefined;
	return {
		...now,
		ticket: id,
		talks: { ...now.talks, [className]: { ...talk, newChat } },
		failedAsks: [...now.failedAsks, { ...failed, id, className, conversation: talk.conversation, newChat, after: talk.replies.length, picked: namesOf(now, className, failed.files), unseen: true }],
	};
}

function saidIfAway(now: Workspace, className: string, what: "question" | "practice problem", chatOpen = true): Step {
	if (chatOpen && now.chosen === className && now.tab === "ask") {
		return { workspace: now };
	}
	const told = `Your ${what} in ${className} was not answered. Go back to it to try again.`;
	return withNewNotice(now, toasted(now, told), { told });
}

const nextStepUnchecked = "The next step could not be checked against your pages, so it is not shown. You can try this one again.";

function afterFailure(now: Workspace, current: Guided, failed: string): Workspace {
	const { className } = current;
	const here = guideHere(now, className)?.id === current.id;
	const sent = current.pending?.fromBox === true ? (current.pending.said ?? "") : "";
	const back = sent === "" || !here ? now : backInBox(now, className, sent);
	const onCard = sent !== "" && (!here || draftOf(back, className) !== sent) && current.typed === "";
	const guide: Guided = { ...current, pending: undefined, failed, unseen: true, ...(onCard ? { typed: sent, how: "write" } : {}) };
	return { ...withGuide(back, guide), asking: undefined };
}

function cancelledQuestion(now: Workspace, className: string, asked: Omit<FailedAsk, "id" | "className" | "conversation" | "newChat" | "after" | "message" | "picked" | "unseen">, elsewhereInClass?: InChat): Step {
	const { question, mode, files } = asked;
	const here = elsewhereInClass === undefined && now.chosen === className && now.tab === "ask";
	const typed = draftOf(now, className).trim();
	const elsewhere = now.chosen !== undefined && now.chosen !== className;
	if (elsewhereInClass !== undefined || (typed !== "" && typed !== question) || (elsewhere && mode !== now.mode)) {
		const kept: KeptQuestion = { className, conversation: null, question, mode, files: namesOf(now, className, files), stopped: true };
		return toasted(withFailed(now, className, { ...asked, message: "You stopped this question.", stopped: true, leftByQuit: { withoutFiles: broughtBackWords(now, kept, false, false) } }, elsewhereInClass), `Stopped. Your question is kept in ${here ? "the chat" : elsewhereInClass !== undefined && now.chosen === className ? "its own chat" : className}.`);
	}
	const back: Workspace = { ...withDraft(now, className, question), aimed: { ...now.aimed, [className]: files }, mode: mode === "practice" ? now.mode : mode };
	return toasted(back, `Stopped. Your question is back in the message box${here ? "" : ` in ${className}`}.`);
}

function cancelledGuide(now: Workspace, current: Guided): Step {
	const { className, step, pending, question, fromAnswer, followUp, files = [] } = current;
	const here = guideHere(now, className)?.id === current.id;
	const ended = { ...now, asking: undefined };
	if (step === undefined) {
		const closed: Workspace = { ...ended, guides: ended.guides.filter((each) => each !== current) };
		return fromAnswer ? toasted(closed, "Stopped.") : cancelledQuestion(closed, className, { question, mode: "guide", files, followUp }, here ? undefined : current);
	}
	const words = pending?.fromBox === true ? pending.said : null;
	const boxFree = here && draftOf(now, className).trim() === "";
	const back = withGuide(ended, { ...current, pending: undefined, ...(words === null || boxFree ? {} : { how: "write", typed: words }) });
	const which = now.chosen !== className ? ` in ${className}` : !here ? ` on \u201c${question}\u201d` : now.tab === "ask" ? "" : ` in ${className}`;
	return toasted(words !== null && boxFree ? withDraft(back, className, words) : back, `Stopped. The guide${which} is where it was.`);
}

function guided(now: Workspace, view: GuideView): Step {
	const { asking } = now;
	if (asking?.guide === undefined) {
		return { workspace: now };
	}
	const current = now.guides.find((each) => each.id === asking.guide);
	if (current === undefined) {
		return { workspace: { ...now, asking: undefined } };
	}
	const { className } = current;
	const here = guideHere(now, className)?.id === current.id;
	if (view.shown === "cancelled") {
		return cancelledGuide(now, current);
	}
	if (view.shown === "problem" || view.shown === "stopped") {
		const ended = { ...now, asking: undefined, trouble: view.shown === "stopped" ? view.message : now.trouble };
		if (current.step !== undefined) {
			return saidIfAway(afterFailure(ended, current, view.message), className, "question", here);
		}
		const { question, fromAnswer, followUp, files = [] } = current;
		const closed: Workspace = { ...ended, guides: ended.guides.filter((each) => each !== current) };
		const failed = { question, message: view.message, mode: "guide" as const, files, fromAnswer, followUp };
		if (here) {
			return saidIfAway(withFailed(fromAnswer ? closed : backInBox(closed, className, question), className, failed), className, "question");
		}
		return saidIfAway(withFailed(closed, className, failed, current), className, "question", false);
	}
	const note = here ? undefined : now.note;
	const notice = view.notice ?? undefined;
	if (view.shown === "unchecked" && current.step !== undefined) {
		const kept: Guided = triedOnce(current) ? { ...current, triedUnchecked: true } : current;
		return saidIfAway({ ...afterFailure(now, { ...kept, notice }, nextStepUnchecked), note }, className, "question", here);
	}
	const shown = current.step !== undefined && current.pending !== undefined ? [...current.shown, { step: current.step, said: current.pending.said }] : current.shown;
	const question = view.understoodAs ?? current.question;
	const next: Guided =
		view.shown === "hint"
			? { ...current, notice, question, typed: "", sourcesOpen: false, shown, step: view, ended: undefined, pending: undefined, failed: undefined }
			: { ...current, notice, question, shown, step: undefined, ended: view, pending: undefined, failed: undefined };
	return { workspace: { ...withGuide(now, next), asking: undefined, note }, requests: peeksFor(now, className, [view.shown === "hint" ? view : undefined]) };
}

function chatLeaving(now: Workspace, { className, conversation }: { className: string; conversation: number | null }): boolean {
	return now.pending.some(({ target }) => target.kind === "chat" && target.className === className && target.conversation === conversation);
}

function namesOf(now: Workspace, className: string, files: string[]): string[] {
	return filesOf(now, className).flatMap((file) => (files.includes(file.id) ? [file.filename] : []));
}

function neverSeen(now: Workspace): KeptQuestion | null {
	const cards = now.failedAsks.filter((each) => !chatLeaving(now, each));
	const kept = ({ className, conversation, question, mode, picked, stopped }: FailedAsk): KeptQuestion => ({ className, conversation, question, mode, files: picked, ...(stopped === undefined ? {} : { stopped }) });
	const card = cards.findLast((each) => each.unseen);
	if (card !== undefined) {
		return kept(card);
	}
	for (const { className, conversation, question, files = [], unseen } of now.guides) {
		if (unseen === true && !chatLeaving(now, { className, conversation })) {
			return { className, conversation, question, mode: "guide", files: namesOf(now, className, files) };
		}
	}
	const earlier = cards.findLast((each) => each.leftByQuit !== undefined);
	return earlier === undefined ? null : kept(earlier);
}

export function unanswered(now: Workspace): KeptQuestion | null {
	const { asking } = now;
	if (asking === undefined) {
		return now.waiting ?? neverSeen(now);
	}
	const { className } = asking;
	const guide = now.guides.find((each) => each.id === asking.guide);
	const { conversation } = guide ?? talkOf(now, className);
	if (guide === undefined) {
		return { className, conversation, question: asking.question, mode: asking.mode ?? "answer", files: asking.picked ?? [] };
	}
	return { className, conversation, question: guide.question, mode: "guide", files: namesOf(now, className, guide.files ?? []) };
}

function untilSeen(now: Workspace): Workspace {
	const { waiting, chosen, tab } = now;
	if (chosen === undefined || tab !== "ask") {
		return now;
	}
	const talk = talkOf(now, chosen);
	const practiceSeen = now.unseen === "practice" && waiting?.className === chosen && cameBack(now, chosen) && talk.conversation === waiting.conversation && talk.opening === undefined && talk.failed === undefined;
	const seen = failedHere(now, chosen).filter((each) => each.unseen);
	const guide = guideHere(now, chosen);
	if (!practiceSeen && seen.length === 0 && guide?.unseen !== true) {
		return now;
	}
	return {
		...now,
		...(practiceSeen ? { waiting: undefined, unseen: undefined } : {}),
		...(seen.length === 0 ? {} : { failedAsks: now.failedAsks.map((each) => (seen.includes(each) ? { ...each, unseen: false } : each)) }),
		...(guide?.unseen === true ? { guides: now.guides.map((each) => (each === guide ? { ...each, unseen: undefined } : each)) } : {}),
	};
}

function replied(before: Workspace, message: Message, now: Workspace): Workspace {
	if (before.asking === undefined || now.asking !== undefined) {
		return untilSeen(now);
	}
	const shown = message.kind === "asked" || message.kind === "guided" ? message.view.shown : undefined;
	return untilSeen({ ...now, waiting: shown === "stopped" ? (unanswered(before) ?? undefined) : undefined, unseen: undefined });
}

function broughtBackWords(now: Workspace, kept: KeptQuestion, hasFiles: boolean, inBox = true): string {
	const gone = kept.files.filter((name) => !filesOf(now, kept.className).some((file) => file.filename === name));
	return [
		kept.mode === "practice"
			? `Fathom closed before this practice problem was ready. ${hasFiles ? "Press" : "Once this class has a file, press"} Practice problem to ask for it again.`
			: `${kept.stopped === true ? "You stopped this question." : "Fathom closed before this was answered."} ${!inBox ? (hasFiles ? "Press Ask again to send it." : "Once this class has a file, press Ask again to send it.") : hasFiles ? "It is back in the message box, ready to send again." : "Once this class has a file, you can send it again."}`,
		kept.mode === "guide" ? "Guide me starts again from the first step." : "",
		kept.chatGone === true ? "The chat it was asked in could not be opened, so this is a new one." : "",
		gone.length === 0 ? "" : `${gone.join(", ")}, which you had picked for it, ${gone.length === 1 ? "was" : "were"} no longer in this class when Fathom opened.`,
	]
		.filter((part) => part !== "")
		.join(" ");
}

function recoveryNotice(now: Workspace, kept: KeptQuestion): NonNullable<Workspace["leftByQuit"]> {
	return { className: kept.className, question: kept.question, message: broughtBackWords(now, kept, true), withoutFiles: broughtBackWords(now, kept, false) };
}

function asCard(now: Workspace, kept: KeptQuestion, files: string[]): Step {
	const { className, conversation, question, mode } = kept;
	const id = now.ticket + 1;
	const card: FailedAsk = {
		id,
		className,
		conversation,
		newChat: conversation === null ? id : undefined,
		after: Infinity,
		question,
		message: broughtBackWords(now, kept, true, false),
		mode,
		files,
		...(kept.stopped === undefined ? {} : { stopped: kept.stopped }),
		picked: kept.files,
		leftByQuit: { withoutFiles: broughtBackWords(now, kept, false, false) },
		unseen: true,
	};
	return toasted({ ...now, ticket: id, failedAsks: [...now.failedAsks, card] }, `${kept.stopped === true ? `You stopped your question in ${className}.` : `Fathom closed before your question in ${className} was answered.`} Go back to it to try again.`);
}

function broughtBack(now: Workspace, kept: KeptQuestion | null): Step {
	const elsewhere = now.chosen !== undefined && (!noFiles(now, now.chosen) || now.tab !== "ask" || now.importing !== undefined || draftOf(now, now.chosen).trim() !== "");
	if (kept === null || now.classes?.shown !== "classes" || (kept.mode === "practice" && (elsewhere || unanswered(now) !== null))) {
		return { workspace: now };
	}
	const { className, conversation, question, mode } = kept;
	const noLongerKept: Request = { call: "keepQuestion", question: null };
	if (!classNamed(now).includes(className)) {
		return { workspace: now, requests: now.pending.some(({ target }) => target.kind === "class" && target.name === className) ? [] : [noLongerKept] };
	}
	const picked = filesOf(now, className).filter((file) => kept.files.includes(file.filename));
	if (elsewhere) {
		return kept.edited === true && mode !== "practice" && draftOf(now, className).trim() !== "" && unanswered(now) === null
			? { workspace: { ...now, ...(now.chosen === className ? { mode } : {}), waiting: kept, leftByQuit: recoveryNotice(now, kept), aimed: { ...now.aimed, [className]: picked.map((file) => file.id) } } }
			: asCard(now, kept, picked.map((file) => file.id));
	}
	const opened = apply(now, conversation === null ? { kind: "fresh", className } : { kind: "chat", className, conversation });
	const back: Workspace = {
		...opened.workspace,
		making: now.making,
		leftByQuit: recoveryNotice(now, kept),
		aimed: { ...now.aimed, [className]: picked.map((file) => file.id) },
	};
	if (mode === "practice") {
		return conversation === null ? { workspace: back, requests: [...(opened.requests ?? []), noLongerKept] } : { ...opened, workspace: { ...back, waiting: kept, unseen: "practice" } };
	}
	const typed = draftOf(now, className).trim();
	if (typed !== "" && typed !== question && kept.edited !== true) {
		const files = picked.map((file) => file.id);
		const { failedAsks, ...asked } = withFailed({ ...opened.workspace, aimed: back.aimed }, className, { question, message: broughtBackWords(now, kept, true, false), mode, files, ...(kept.stopped === undefined ? {} : { stopped: kept.stopped }), leftByQuit: { withoutFiles: broughtBackWords(now, kept, false, false) } });
		return { ...opened, workspace: { ...asked, failedAsks: failedAsks.map((each) => (each.id === asked.ticket ? { ...each, picked: kept.files, after: Infinity } : each)) } };
	}
	return { ...opened, workspace: { ...(typed === "" ? withDraft(back, className, question) : back), waiting: kept, unseen: undefined, mode } };
}

function sharesWord(typed: string, question: string): boolean {
	const words = question.trim().split(/\s+/);
	return typed.split(/\s+/).some((word) => words.includes(word));
}

export function askingIn(now: Workspace, className: string): boolean {
	return now.asking?.className === className;
}

export function answerComing(now: Workspace, className: string): boolean {
	return askingIn(now, className) && now.asking?.guide === undefined;
}

export function plural(count: number, noun: string): string {
	return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

export function waitingLine(now: Workspace, className: string): string {
	const { asking, importing } = now;
	if (asking === undefined) {
		return "";
	}
	if (asking.stopping === true) {
		return "Stopping…";
	}
	if (asking.begun !== true && importing !== undefined && importing.result === undefined && importing.steps.length > 0) {
		return "Waiting for something else to finish…";
	}
	if (asking.late) {
		return "Still working…";
	}
	switch (asking.stage.stage) {
		case "reading":
			return "Reading your follow-up…";
		case "searching": {
			const files = asking.picked?.length ?? now.guides.find((each) => each.id === asking.guide)?.files?.length ?? filesOf(now, className).length;
			return files === 0 ? "Looking through your files…" : `Looking through your ${plural(files, "file")}…`;
		}
		case "writing":
			return asking.guide !== undefined ? "Writing a hint…" : asking.mode === "example" ? "Writing the example…" : asking.mode === "practice" ? "Writing the practice problem…" : "Writing the answer…";
		case "checking":
			if (asking.guide !== undefined) {
				return "Checking the hint…";
			}
			return asking.stage.citations === null || asking.stage.citations === 0 ? "Checking the answer…" : `Checking ${plural(asking.stage.citations, "citation")}…`;
	}
}

export function askingElsewhere(now: Workspace, className: string): string | undefined {
	const { asking } = now;
	if (asking === undefined || askingHere(now, className)) {
		return undefined;
	}
	if (asking.stopping !== true && asking.guide !== undefined) {
		return `Still writing the next step of your guide in ${asking.className === className ? "another chat" : asking.className}.`;
	}
	return asking.stopping === true ? "Stopping…" : asking.mode === "practice" ? `Still writing your practice problem in ${asking.className}.` : `Still answering your question in ${asking.className}.`;
}

export function guideLoading(now: Workspace, className: string): boolean {
	return now.asking?.guide !== undefined && now.asking.guide === guideHere(now, className)?.id;
}

export function askingHere(now: Workspace, className: string): boolean {
	return answerComing(now, className) || guideLoading(now, className);
}

export function listeningNow(now: Workspace): boolean {
	return now.voice?.phase === "starting" || now.voice?.phase === "listening";
}

export function hearing(now: Workspace): boolean {
	return listeningNow(now) || now.voice?.phase === "finishing";
}

export function wantsWords(now: Workspace, heard: Heard): boolean {
	if (heard.heard !== "text") {
		return false;
	}
	return now.voice?.phase === "listening" || (now.voice?.phase === "finishing" && heard.final);
}

export function cannotAsk(now: Workspace, className: string): boolean {
	const talk = talkOf(now, className);
	return now.asking !== undefined || changing(now, className) || talk.opening !== undefined || talk.failed !== undefined || noFiles(now, className);
}

export function noFiles(now: Workspace, className: string): boolean {
	return now.classes?.shown === "classes" && now.classes.classes.some((each) => each.name === className) && filesOf(now, className).length === 0;
}

export function cameBack(now: Workspace, className: string): boolean {
	return now.leftByQuit?.className === className;
}

export function nothingSaid(now: Workspace, className: string): boolean {
	const { replies, opening, failed } = talkOf(now, className);
	const askFailed = failedHere(now, className).length > 0;
	return replies.length === 0 && !answerComing(now, className) && guideHere(now, className) === undefined && !askFailed && opening === undefined && failed === undefined;
}

function asksForFiles(now: Workspace, className: string): boolean {
	return now.chosen === className && now.tab === "ask" && noFiles(now, className) && (nothingSaid(now, className) || cameBack(now, className));
}

function allAdded(steps: ImportStep[], view: ImportView): boolean {
	return view.shown === "done" && !view.stopped && steps.every((step) => step.step === "finished" && step.imported && step.length !== null && step.partlyRead === undefined);
}

export function finishedWithNothingAdded(step: ImportStep): boolean {
	return step.step === "finished" && step.imported && step.length === null;
}

function withProgress(steps: ImportStep[], progress: ImportStep): ImportStep[] {
	const known = steps.some((step) => step.file === progress.file);
	return known ? steps.map((step) => (step.file === progress.file ? progress : step)) : [...steps, progress];
}

const lastTime = 0;

export function unfinished(now: Workspace): boolean {
	return now.importing !== undefined && now.importing.result === undefined;
}

export function importsOf(now: Workspace, className?: string): Importing[] {
	const all = now.importing === undefined ? now.imported : [...now.imported, now.importing];
	return all.filter((each) => className === undefined || each.className === className);
}

export function outcomesOf(now: Workspace, className?: string): Importing[] {
	const lots = importsOf(now);
	return lots.flatMap((each, at) => {
		if (className !== undefined && each.className !== className) {
			return [];
		}
		const later = [...lots.slice(at + 1), ...now.queue].flatMap((lot) => (lot.className === each.className ? lot.paths : []));
		const steps = each.steps.filter((step) => step.step !== "finished" || step.imported || !later.includes(step.file));
		const { result } = each;
		return [{ ...each, steps, result: result?.shown === "done" ? { ...result, files: result.files.filter(({ file, imported }) => imported || !later.includes(file)) } : result }];
	});
}

export function queuedPaths(now: Workspace, className?: string): string[] {
	return now.queue.filter((each) => (className === undefined || each.className === className) && !isGone(now, { kind: "class", name: each.className })).flatMap((each) => each.paths);
}

function outcomesNow(now: Workspace): Importing[] {
	return outcomesOf(now).filter((each) => each.batch !== lastTime);
}

export function importCounts(imports: readonly Importing[]): { added: number; total: number; stopped: boolean; words: string } | undefined {
	const done = imports.flatMap(({ steps, result }) => (result?.shown === "done" ? [{ steps, result }] : []));
	const total = done.flatMap(({ result }) => result.files).length;
	if (total === 0) {
		return undefined;
	}
	const added = done.flatMap(({ steps, result }) => result.files.filter(({ file, imported }) => imported && !steps.some((step) => step.file === file && finishedWithNothingAdded(step))));
	const stopped = done.some(({ result }) => result.stopped && result.files.length > 0);
	return { added: added.length, total, stopped, words: `${stopped ? "Stopped. " : ""}${String(added.length)} of ${plural(total, "file")} added.` };
}

function notBegun(batch: Batch, trouble?: ImportView): Importing {
	const files = batch.paths.map((file) => ({ file, imported: false, message: "" }));
	return { ...batch, steps: [], result: trouble ?? { shown: "done", className: batch.className, files, stopped: true } };
}

function heldBack(now: Workspace, className: string): boolean {
	return changing(now, className) || now.pending.some(({ target, committing }) => owner(target) === className && (target.kind === "class" || (target.kind === "file" && !committing)));
}

function nextImport(step: Step): Step {
	const now = step.workspace;
	const next = unfinished(now) ? undefined : now.queue.find((each) => !heldBack(now, each.className));
	if (next === undefined) {
		return step;
	}
	const importing = { ...next, steps: [], result: undefined };
	const workspace = { ...now, queue: now.queue.filter((each) => each !== next), importing, imported: importsOf(now), stopping: false };
	return { workspace, requests: [...(step.requests ?? []), { call: "importFiles", ...next }] };
}

function stopSays(now: Workspace): Step {
	const all = outcomesNow(now);
	const last = all.at(-1);
	const counts = importCounts(all);
	const saidHere = now.chosen === last?.className && (now.tab === "files" || (now.tab === "ask" && now.addedFrom !== undefined && now.addedFrom.batch === last?.batch));
	const others = all.some((each) => each.className !== last?.className && each.result?.shown === "done" && each.result.stopped);
	if (counts?.stopped !== true || (saidHere && !others)) {
		return { workspace: now };
	}
	return toasted(now, stoppedWords(counts));
}

function stoppedWords({ added, total }: { added: number; total: number }): string {
	const stay = added === 1 ? "The file already added stays" : `The ${String(added)} files already added stay`;
	return added === 0 ? "Stopped. No files were added." : `Stopped. ${stay}, and ${String(total - added)} ${total - added === 1 ? "was" : "were"} not added.`;
}

function peeksFor(now: Workspace, className: string, replies: ({ citations: Citation[] } | undefined)[]): Request[] {
	const wanted = new Set(replies.flatMap((reply) => reply?.citations ?? []).map((citation) => citation.passageId));
	return [...wanted]
		.filter((passageId) => {
			const picture = now.peeks[peekKey(className, passageId)]?.picture ?? null;
			return picture === null || picture.earlier === true;
		})
		.map((passageId) => ({ call: "peekSource", className, passageId }));
}

export function pickedFilesWords(picked: number): string {
	return picked === 1 ? "the file you picked" : "the files you picked";
}

export function notCovered({ pickedFiles = [] }: SavedReply): string {
	return `Not covered by ${pickedFiles.length === 0 ? "your files" : pickedFilesWords(pickedFiles.length)}`;
}

export function refusalReason(reply: SavedReply): string | undefined {
	const picked = reply.pickedFiles?.length ?? 0;
	return reply.state === "REFUSAL" && picked > 0 ? `${picked === 1 ? "The file you picked does" : "The files you picked do"} not cover this.` : undefined;
}

export function noSolvedProblem({ reply, mode }: Said): boolean {
	return !reply.nothingMatched && (mode === "example" || mode === "practice");
}

export function refusalText(said: Said): string {
	const { reply, mode } = said;
	const picked = reply.pickedFiles?.length ?? 0;
	if (!reply.nothingMatched && mode !== "answer") {
		const files = picked > 0 ? pickedFilesWords(picked) : "your files for this class";
		return noSolvedProblem(said) ? `Fathom found no solved problem on this in ${files}. Answer now may still answer it.` : `Fathom did not find what you asked for in ${files}.`;
	}
	const reason = refusalReason(reply) ?? "Your files for this class do not cover this.";
	return reply.nothingMatched ? `${reason} Nothing in ${picked > 0 ? pickedFilesWords(picked) : "them"} matched the question.` : reason;
}

export const uncheckedAnswer = "This answer could not be checked against your files, so it is not shown.";
export const uncheckedStep = "This step could not be checked against your pages, so it is not shown.";

export function nothingToGuide(guided: Guided): string {
	return `Nothing in ${guided.files === undefined ? "your files for this class" : pickedFilesWords(guided.files.length)} covers this question, so there is nothing to guide you through.`;
}

function pickedNow(now: Workspace): string[] {
	const { className, picked = [] } = now.asking ?? { className: "" };
	return filesOf(now, className).filter((file) => picked.includes(file.filename)).map((file) => file.id);
}

export function filesToAnswerFrom(now: Workspace, className: string, { reply, pickedIds = [] }: Said): ShownFile[] | undefined {
	const files = filesOf(now, className).filter((file) => pickedIds.includes(file.id));
	return files.length === 0 && (reply.pickedFiles?.length ?? 0) > 0 ? undefined : files;
}

function answered(now: Workspace, asked: AskView): Step {
	const picked = now.asking?.picked;
	const view: AskView =
		picked !== undefined && (asked.shown === "answered" || asked.shown === "unsaved") ? { ...asked, reply: { ...asked.reply, pickedFiles: picked } } : asked;
	if (view.shown === "problem" || view.shown === "stopped" || view.shown === "cancelled") {
		if (now.asking !== undefined) {
			const { className, question, mode = "answer" } = now.asking;
			const files = pickedNow(now);
			const ended = { ...now, asking: undefined };
			if (view.shown === "cancelled") {
				return mode === "practice" ? toasted(ended, "Stopped. No practice problem was made.") : cancelledQuestion(ended, className, { question, mode, files });
			}
			const failed = withFailed(mode === "practice" ? ended : backInBox(ended, className, question), className, { question, message: view.message, mode, files, signedOut: view.shown === "problem" && view.signedOut === true });
			return saidIfAway(failed, className, mode === "practice" ? "practice problem" : "question");
		}
		return { workspace: view.shown === "stopped" ? { ...now, trouble: view.message } : now };
	}
	const note = view.notice === null ? undefined : { className: view.className, text: view.notice };
	const mode = now.asking?.mode ?? "answer";
	const askedAs: { mode: "answer" | ExampleMode; pickedIds?: string[] } = { mode, ...(picked === undefined ? {} : { pickedIds: pickedNow(now) }) };
	if (view.shown === "unsaved") {
		const said: Said = { reply: view.reply, unsaved: view.message, ...askedAs };
		return {
			workspace: { ...withReply(now, view.className, null, said), asking: undefined, note },
			requests: peeksFor(now, view.className, [view.reply]),
		};
	}
	const last = talkOf(now, view.className).replies.findLast((each) => each.unsaved === null);
	const said: Said = { reply: view.reply, unsaved: null, savedIndex: last === undefined ? 0 : last.savedIndex + 1, ...askedAs };
	const step = listing({ ...withReply(now, view.className, view.conversation, said), asking: undefined, note }, view.className);
	const withMap = joined(step, mapping(step.workspace, view.className));
	const saved = { workspace: withMap.workspace, requests: [...(withMap.requests ?? []), ...peeksFor(now, view.className, [view.reply])] };
	const { state, citations } = view.reply;
	return citations.length > 0 && (state === "GROUNDED" || state === "PARTIAL") ? progressChanged(saved) : saved;
}

function loadConversation(now: Workspace, className: string, conversation: number): Step {
	const ticket = now.ticket + 1;
	const talk = { ...newConversation, conversation, opening: ticket };
	return {
		workspace: { ...now, ticket, talks: { ...now.talks, [className]: talk } },
		requests: [{ call: "showConversation", className, conversation, ticket }],
	};
}

function holdsUnsaved(now: Workspace, className: string, conversation: number): boolean {
	const talk = talkOf(now, className);
	const onlyHere = guideHere(now, className) !== undefined || talk.replies.some((each) => each.unsaved !== null);
	return onlyHere && talk.conversation === conversation && talk.opening === undefined && talk.failed === undefined;
}

function readFilePage(now: Workspace, { className, id, file, unit, page, pageCount }: Omit<Viewing, "ticket" | "asked" | "view">): Step {
	const ticket = now.ticket + 1;
	return {
		workspace: { ...now, ticket, viewing: { ticket, className, id, file, unit, page, pageCount, asked: page, view: undefined }, lastPages: { ...now.lastPages, [id]: page } },
		requests: [{ call: "readPage", className, fileId: id, page, ticket }],
	};
}

function shown(now: Workspace, className: string, ticket: number, view: ConversationView): Step {
	const talk = now.talks[className];
	if (talk?.opening !== ticket || (view.shown === "conversation" && (view.className !== className || view.conversation !== talk.conversation))) {
		return { workspace: now };
	}
	const opened: Talk =
		view.shown === "conversation"
			? { ...newConversation, conversation: view.conversation, replies: view.replies.map((reply, savedIndex) => ({ reply, unsaved: null, savedIndex })) }
			: { ...talk, opening: undefined, failed: view.message };
	const trouble = view.shown === "stopped" ? view.message : now.trouble;
	const replies = view.shown === "conversation" ? view.replies : [];
	const cites = replies.some((reply) => reply.citations.length > 0);
	const step: Step = { workspace: { ...now, trouble, talks: { ...now.talks, [className]: opened } }, requests: peeksFor(now, className, replies) };
	return cites && now.maps[className] === undefined ? joined(step, mapping(step.workspace, className)) : step;
}

function peeked(now: Workspace, view: SourceView): Workspace {
	return view.shown === "source" ? { ...now, peeks: { ...now.peeks, [peekKey(view.className, view.passageId)]: view } } : now;
}

function opened(now: Workspace, view: SourceReply): Workspace {
	const { reading } = now;
	if (reading?.className !== view.className || reading.citation.passageId !== view.passageId) {
		return now;
	}
	if (reading.source !== undefined && (view.shown === "problem" || view.shown === "stopped")) {
		return now;
	}
	return { ...now, reading: { ...reading, source: view } };
}

function same(a: Target, b: Target): boolean {
	switch (a.kind) {
		case "chat":
			return b.kind === "chat" && a.className === b.className && a.conversation === b.conversation;
		case "class":
			return b.kind === "class" && a.name === b.name;
		case "file":
			return b.kind === "file" && a.className === b.className && a.id === b.id;
	}
}

function owner(target: Target): string {
	return target.kind === "class" ? target.name : target.className;
}

export function isGone(now: Workspace, target: Target): boolean {
	return now.pending.some((held) => same(held.target, target) || (held.target.kind === "class" && held.target.name === owner(target)));
}

export function classNamed(now: Workspace): string[] {
	return now.classes?.shown === "classes" ? now.classes.classes.map((each) => each.name).filter((name) => !isGone(now, { kind: "class", name })) : [];
}

export function pairOf(now: Workspace, name: string): number {
	return now.classes?.shown === "classes" ? (now.classes.classes.find((each) => each.name === name)?.pair ?? 0) : 0;
}

export function filesOf(now: Workspace, className: string): ShownFile[] {
	const files = now.classes?.shown === "classes" ? (now.classes.classes.find((each) => each.name === className)?.files ?? []) : [];
	return files.filter((file) => !isGone(now, { kind: "file", className, id: file.id, filename: file.filename }));
}

export function aimedFiles(now: Workspace, className: string): ShownFile[] {
	const wanted = now.aimed[className] ?? [];
	return filesOf(now, className).filter((file) => wanted.includes(file.id));
}

interface CourseMap {
	files: MapFile[];
	links: MapLink[];
}

const lastTrimmed = new WeakMap<MapFile[], { gone: string; map: CourseMap }>();

function mapWithout({ files, links }: CourseMap, gone: readonly string[]): CourseMap {
	const left = files.filter((file) => file.documentId === undefined || !gone.includes(file.documentId));
	if (left.length === files.length) {
		return { files, links };
	}
	const key = gone.join("\u0000");
	const last = lastTrimmed.get(files);
	if (last?.gone === key) {
		return last.map;
	}
	const topics = new Set(left.flatMap((file) => file.topics.map((topic) => topic.id)));
	const map = { files: left, links: links.filter((link) => topics.has(link.from) && topics.has(link.to)) };
	lastTrimmed.set(files, { gone: key, map });
	return map;
}

export function mapOf(now: Workspace, className: string): CourseMap | undefined {
	const view = now.maps[className]?.view;
	const gone = now.pending.flatMap(({ target }) => (target.kind === "file" && target.className === className ? [target.id] : []));
	return view?.shown === "map" ? mapWithout(view, gone) : undefined;
}

export interface Placed {
	file: MapFile;
	topic: MapTopic;
}

export function topicsOf(now: Workspace, className: string): Placed[] {
	return (mapOf(now, className)?.files ?? []).flatMap((file) => file.topics.map((topic) => ({ file, topic })));
}

export function topicNamed(now: Workspace, className: string, id: string | undefined): Placed | undefined {
	return id === undefined ? undefined : topicsOf(now, className).find((each) => each.topic.id === id);
}

function topicAt(now: Workspace, className: string, citation: Citation): Placed | undefined {
	const files = mapOf(now, className)?.files ?? [];
	const { passageId, file, pageOrSlide: page } = citation;
	const documentId = now.peeks[peekKey(className, passageId)]?.documentId;
	const namesakes = documentId === undefined ? files.filter((each) => each.filename === file) : [];
	for (const candidate of files) {
		if (documentId !== undefined && candidate.documentId !== documentId) {
			continue;
		}
		const byName = candidate.documentId === undefined && namesakes.length === 1 && namesakes[0] === candidate;
		const topic = candidate.topics.find((each) =>
			each.firstPage <= page && page <= each.lastPage && each.pages.some((one) => one.page === page && (documentId !== undefined || byName || one.passage === passageId)),
		);
		if (topic !== undefined) {
			return { file: candidate, topic };
		}
	}
	return undefined;
}

export function chosenTopic(now: Workspace, className: string): Placed | undefined {
	const all = topicsOf(now, className);
	return topicNamed(now, className, now.topics[className]) ?? all.find((each) => each.topic.questions > 0) ?? all[0];
}

export type Beside = "source" | "file" | "topic";

export const shutting: Readonly<Record<Beside, Message>> = { source: { kind: "back" }, file: { kind: "close-file" }, topic: { kind: "topic-shut" } };

export function openBeside(now: Workspace): Beside | undefined {
	const { chosen, reading, tab, viewing } = now;
	if (chosen === undefined || (now.narrow && now.frame.sidebarHidden !== true && namingInSidebar(now))) {
		return undefined;
	}
	if (tab === "files") {
		return viewing?.className === chosen ? "file" : undefined;
	}
	if (reading !== undefined) {
		return "source";
	}
	return tab === "map" && now.topicShut[chosen] !== true && !(now.tight && now.topics[chosen] === undefined) && chosenTopic(now, chosen) !== undefined ? "topic" : undefined;
}

export function sidebarShown(now: Workspace): boolean {
	if (now.tight) {
		return now.listOver || namingInSidebar(now);
	}
	return now.frame.sidebarHidden !== true && !(now.narrow && openBeside(now) !== undefined);
}

function withSidebarHidden(now: Workspace, sidebarHidden: boolean): Step {
	if ((now.frame.sidebarHidden === true) === sidebarHidden) {
		return { workspace: now };
	}
	const frame = { ...now.frame, sidebarHidden };
	return { workspace: { ...now, frame }, requests: [{ call: "setFrame", frame }] };
}

function withNothingBeside(now: Workspace): Workspace {
	const beside = openBeside(now);
	return beside === undefined ? now : withNothingBeside(apply(now, shutting[beside]).workspace);
}

export function topicQuestion(placed: Placed): string {
	return `Explain \u201c${placed.topic.title}\u201d from ${placed.file.filename}.`;
}

export function guidingOn(now: Workspace, className: string, placed: Placed): Guided | undefined {
	const here = guideHere(now, className);
	return [...(here === undefined ? [] : [here]), ...guidesElsewhere(now, className)].find((each) => each.ended === undefined && each.question === topicQuestion(placed));
}

function mapDocument({ filename, documentId }: MapFile): { file: string; documentId?: string } {
	return documentId === undefined ? { file: filename } : { file: filename, documentId };
}

function quizTopic({ file, topic }: Placed): QuizTopic {
	return { title: topic.title, scope: { ...mapDocument(file), firstPage: topic.firstPage, lastPage: topic.lastPage } };
}

export function sitsAt(now: Workspace, className: string, reply: SavedReply): Placed | undefined {
	for (const citation of reply.citations) {
		const found = topicAt(now, className, citation);
		if (found !== undefined) {
			return found;
		}
	}
	return undefined;
}

export function topicProgress(topic: MapTopic): number {
	return topic.pages.length === 0 ? 0 : topic.pagesCited / topic.pages.length;
}

export function fileProgress(file: MapFile): number {
	return file.topics.length === 0 ? 0 : file.topics.filter((topic) => topic.questions > 0).length / file.topics.length;
}

export function thumbKey(className: string, file: string, page: number, documentId?: string): string {
	const key = `${className}\u0000${file}\u0000${String(page)}`;
	return documentId === undefined ? key : `${key}\u0000${documentId}`;
}

export const shownThumbnails = 12;

function wantedThumbnails(now: Workspace, className: string, placed: Placed | undefined): Request[] {
	if (placed === undefined) {
		return [];
	}
	const pages = placed.topic.pages
		.slice(0, shownThumbnails)
		.map((each) => each.page)
		.filter((page) => now.thumbs[thumbKey(className, placed.file.filename, page, placed.file.documentId)] === undefined);
	return pages.length === 0 ? [] : [{ call: "thumbnails", className, ...mapDocument(placed.file), pages }];
}

function withTopicPages(step: Step): Step {
	const { workspace } = step;
	const { chosen, tab } = workspace;
	return chosen === undefined || tab !== "map" ? step : { ...step, requests: [...(step.requests ?? []), ...wantedThumbnails(workspace, chosen, chosenTopic(workspace, chosen))] };
}

function selectionAfterMap(now: Workspace, className: string, view: MapView): Workspace["topics"] {
	const selected = topicNamed(now, className, now.topics[className]);
	if (view.shown !== "map" || selected?.file.documentId === undefined) {
		return now.topics;
	}
	const file = view.files.find((each) => each.documentId === selected.file.documentId);
	const topic = file?.topics.find((each) => each.firstPage === selected.topic.firstPage && each.lastPage === selected.topic.lastPage);
	return topic === undefined || topic.id === selected.topic.id ? now.topics : { ...now.topics, [className]: topic.id };
}

function mapping(now: Workspace, className: string): Step {
	const ticket = (now.maps[className]?.newest ?? 0) + 1;
	const maps = { ...now.maps, [className]: { newest: ticket, view: now.maps[className]?.view } };
	return { workspace: { ...now, maps }, requests: [{ call: "courseMap", className, ticket }] };
}

export function pagesCitedIn(now: Workspace, className: string): number {
	return now.classes?.shown === "classes" ? (now.classes.classes.find((each) => each.name === className)?.pagesCited ?? 0) : 0;
}

export interface Chat {
	number: number;
	firstQuestion: string;
	title: string | null;
	questions: number;
	lastAskedAt: string;
}

export function chatName(chat: { firstQuestion: string; title: string | null }): string {
	return chat.title ?? chat.firstQuestion;
}

export function chatsOf(now: Workspace, className: string): Chat[] {
	const view = now.lists[className]?.view;
	return view?.shown === "conversations"
		? view.conversations.filter((each) => !isGone(now, { kind: "chat", className, conversation: each.number })).sort((a, b) => b.number - a.number)
		: [];
}

export function latestChat(now: Workspace): { className: string; chat: Chat } | undefined {
	const all = classNamed(now).flatMap((className) => chatsOf(now, className).map((chat) => ({ className, chat })));
	return all.reduce<{ className: string; chat: Chat } | undefined>((best, each) => (best === undefined || Date.parse(each.chat.lastAskedAt) > Date.parse(best.chat.lastAskedAt) ? each : best), undefined);
}

export function openChat(now: Workspace, className: string): { title: string; saved: number | undefined } | undefined {
	const { conversation } = talkOf(now, className);
	const saved = chatsOf(now, className).find((each) => each.number === conversation);
	if (saved !== undefined) {
		return { title: chatName(saved), saved: saved.number };
	}
	const first = firstAsked(now, className);
	return first === undefined ? undefined : { title: first, saved: undefined };
}

export function hintsFor(now: Workspace, className: string): string[] {
	const { replies } = talkOf(now, className);
	const asked = replies.map((said) => said.reply.question);
	const last = replies.at(-1)?.reply;
	const picked = aimedFiles(now, className).map((file) => file.filename);
	const nearCited = (last?.citations ?? []).filter((citation) => picked.length === 0 || picked.includes(citation.file)).map((citation) => {
		const peek = now.peeks[peekKey(className, citation.passageId)];
		return peek?.shown === "source" ? suggestFromSource(peek, asked) : [];
	});
	return merged([...nearCited, suggestFromFiles(picked.length === 0 ? filesOf(now, className).map((file) => file.filename) : picked)], asked);
}

export interface Pick {
	label: string;
	hint: string;
	within?: string;
	message: Message;
}

const shownOpens = 3;
const copyFailed = "Fathom could not copy to the clipboard.";

function citedHere(now: Workspace, className: string): { reply: number; citation: Citation }[] {
	const seen = new Set<string>();
	return talkOf(now, className)
		.replies.map((said, reply) => ({ said, reply }))
		.reverse()
		.flatMap(({ said, reply }) => said.reply.citations.map((citation) => ({ reply, citation })))
		.filter(({ citation }) => {
			const page = `${citation.file}\u0000${where(citation)}`;
			return !seen.has(page) && seen.add(page);
		});
}

export function paletteItems(now: Workspace, searching: boolean): Pick[] {
	const here = now.chosen;
	const actions: Pick[] = [
		{ label: "Home", hint: "Go", message: { kind: "home" } },
		{ label: "New class", hint: "Action", message: { kind: "making", open: true } },
		...(here === undefined
			? []
			: [
					{ label: "New chat", hint: here, message: { kind: "fresh" } satisfies Message },
					{ label: "Add files", hint: here, message: { kind: "add" } satisfies Message },
					{ label: "Ask", hint: "Tab", message: { kind: "tab", tab: "ask" } satisfies Message },
					{ label: "Review", hint: "Tab", message: { kind: "tab", tab: "review" } satisfies Message },
					{ label: "Map", hint: "Tab", message: { kind: "tab", tab: "map" } satisfies Message },
					{ label: "Files", hint: "Tab", message: { kind: "tab", tab: "files" } satisfies Message },
				]),
	];
	const guides = classNamed(now).flatMap((name) => {
		const open = guideHere(now, name);
		return [...(name === here || open === undefined ? [] : [open]), ...guidesElsewhere(now, name)].filter((each) => each.ended === undefined);
	});
	const backToGuides = guides.map((each): Pick => ({ label: `Go back to Guide me: \u201c${each.question}\u201d`, hint: each.className, message: toGuide(each) }));
	const cited = here === undefined ? [] : citedHere(now, here);
	const opens = (searching ? cited : cited.slice(0, shownOpens)).map(
		({ reply, citation }): Pick => ({ label: `Open ${citation.file}, ${where(citation)}`, hint: "Source", message: { kind: "open", reply, citation } }),
	);
	const next: Look = now.shown === "dark" ? "light" : "dark";
	const views: Pick[] = [
		{ label: `Switch to the ${next} look`, hint: "View", message: { kind: "look", choice: next } },
		...(now.look === "system" ? [] : [{ label: "Follow the Mac\u2019s look", hint: "View", message: { kind: "look", choice: "system" } satisfies Message }]),
		{ label: "Show or hide sidebar", hint: "View", message: { kind: "sidebar" } },
	];
	const classes = classNamed(now).map((name): Pick => ({ label: name, hint: "Class", message: { kind: "pick", className: name } }));
	const chats = classNamed(now).flatMap((name) =>
		chatsOf(now, name).map((chat): Pick => ({
			label: chatName(chat),
			hint: name,
			message: { kind: "chat", className: name, conversation: chat.number },
		})),
	);
	if (!searching) {
		return [...backToGuides, ...actions, ...opens, ...views, ...classes, ...chats];
	}
	const names = classNamed(now);
	const files = [...names.filter((name) => name === here), ...names.filter((name) => name !== here)].flatMap((name) =>
		filesOf(now, name).map((file): Pick => ({
			label: file.filename,
			hint: name,
			within: name,
			message: { kind: "open-file", className: name, id: file.id },
		})),
	);
	return [...backToGuides, ...actions, ...classes, ...files, ...opens, ...views, ...chats];
}

const shownResults = 12;
const shownAsks = 4;

function askRows(now: Workspace, query: string): Pick[] {
	const question = query.trim();
	const classes = question === "" ? (now.chosen === undefined ? [] : [now.chosen]) : now.chosen === undefined ? classNamed(now) : [now.chosen];
	return classes
		.filter((name) => !cannotAsk(now, name))
		.slice(0, shownAsks)
		.map((name): Pick => ({
			label: question === "" ? `Ask ${name}` : `Ask ${name}${guiding(now, name) ? " in a new chat" : ""}: \u201c${question}\u201d`,
			hint: "Question",
			message: { kind: "askIn", className: name, question },
		}));
}

function sameWords(one: string, other: string): boolean {
	return one.normalize("NFC").toLowerCase() === other.normalize("NFC").toLowerCase();
}

function isAsked(now: Workspace, { label, message }: Pick, question: string): boolean {
	return message.kind === "chat" && (now.chosen === undefined || message.className === now.chosen) && sameWords(label.trim(), question);
}

export function paletteResults(now: Workspace): Pick[] {
	if (now.palette === undefined) {
		return [];
	}
	const query = now.palette.query.trim();
	const asks = askRows(now, query);
	const ranked = rank(paletteItems(now, query !== ""), query);
	const room = shownResults - asks.length;
	if (query.endsWith("?")) {
		const same = ranked.filter((each) => isAsked(now, each, query)).slice(0, 1);
		return [...same, ...asks, ...ranked.filter((each) => !same.includes(each)).slice(0, room - same.length)];
	}
	const found = ranked.slice(0, room);
	return query === "" ? [...asks, ...found] : [...found, ...asks];
}

export function whyNotAsked(now: Workspace): string | undefined {
	const question = now.palette?.query.trim() ?? "";
	const [first] = paletteResults(now);
	if (!question.endsWith("?") || now.classes?.shown !== "classes" || first?.message.kind === "askIn" || (first !== undefined && isAsked(now, first, question))) {
		return undefined;
	}
	if (now.chosen !== undefined && noFiles(now, now.chosen)) {
		return `${now.chosen} has no files to ask about yet.`;
	}
	if (now.asking !== undefined) {
		return "You can ask this once the current answer is in.";
	}
	if (now.chosen === undefined ? now.changing.length > 0 : changing(now, now.chosen)) {
		return "You can ask this once the change to this class is saved.";
	}
	if (now.chosen === undefined) {
		return "Add files to a class first, then ask about them.";
	}
	return talkOf(now, now.chosen).opening === undefined ? "This chat did not open. Start a new chat to ask this." : "You can ask this once the chat is open.";
}

export function paletteSelected(now: Workspace): number {
	const [first] = paletteResults(now);
	if (now.palette?.selected !== undefined || first === undefined) {
		return now.palette?.selected ?? 0;
	}
	return first.message.kind === "askIn" || isAsked(now, first, now.palette?.query.trim() ?? "") ? 0 : -1;
}

const undoWindow = 7000;
const noticeWindow = 5000;

function withoutTold(toast: Toast): Toast {
	const { told, ...rest } = toast;
	return told === undefined ? toast : rest;
}

export function noticesOf(now: Workspace): Toast[] {
	return now.toast === undefined ? [] : [...now.earlier, now.toast];
}

function withNotices(now: Workspace, notices: Toast[]): Workspace {
	return { ...now, toast: notices.at(-1), earlier: notices.slice(0, -1) };
}

export function heldByAttention(now: Workspace): boolean | undefined {
	const undos = noticesOf(now).filter((each) => each.undo !== undefined);
	return undos.length === 0 ? undefined : undos.some((each) => each.attended === true);
}

function withNotice(now: Workspace, toast: Toast): Workspace {
	const above = noticesOf(now).filter((each) => each.undo !== undefined);
	return withNotices(now, [...above, toast.undo !== undefined && heldByAttention(now) === true ? { ...toast, attended: true } : toast]);
}

function chatOf(undo: Extract<Undo, { kind: "unmove" }>): Target {
	return { kind: "chat", className: undo.to, conversation: undo.conversation };
}

export function canUndo(now: Workspace, toast: Toast): boolean {
	const { undo } = toast;
	if (undo?.kind !== "unmove") {
		return undo !== undefined;
	}
	return toast.next === undefined && !now.pending.some(({ target }) => same(target, chatOf(undo)) || same(target, { kind: "class", name: undo.from }));
}

function withoutNotices(now: Workspace, gone: Toast[]): Workspace {
	if (gone.length === 0) {
		return now;
	}
	const left = withNotices(now, noticesOf(now).filter((each) => !gone.includes(each)));
	return withoutNotices(left, noticesOf(left).filter((each) => gone.some(({ id }) => id === each.next)));
}

function offeredLast(now: Workspace): Toast | undefined {
	return noticesOf(now).findLast((each) => canUndo(now, each));
}

function saidBeside(toast: Toast, words: string): Toast {
	const said = /[.?!…]”?$/.test(toast.text) ? toast.text : `${toast.text}.`;
	return toast.text.includes(words) ? toast : { ...withoutTold(toast), name: toast.name ?? toast.text, text: `${said} ${words}` };
}

function attended(now: Workspace, on: boolean): Step {
	const held = heldByAttention(now);
	if (held === undefined || held === on) {
		return { workspace: now };
	}
	const noticed = withNotices(now, noticesOf(now).map((each) => (each.undo === undefined ? each : { ...each, attended: on })));
	return on ? { workspace: noticed } : heldLonger(noticed, (each) => each.undo !== undefined);
}

function heldLonger(now: Workspace, wanted: (toast: Toast) => boolean): Step {
	const held = noticesOf(now).filter(wanted);
	return {
		workspace: withNotices(now, noticesOf(now).map((each) => (held.includes(each) ? { ...each, holds: (each.holds ?? 1) + 1 } : each))),
		requests: held.map(({ id }) => ({ call: "hold", id, ms: undoWindow })),
	};
}

function expired(now: Workspace, id: number): Step {
	const toast = noticesOf(now).find((each) => each.id === id);
	if (toast === undefined) {
		return { workspace: now };
	}
	const holds = (toast.holds ?? 1) - 1;
	const left = { ...toast, holds };
	const counted = withNotices(now, noticesOf(now).map((each) => (each === toast ? left : each)));
	if (toast.attended === true || holds > 0) {
		return { workspace: counted };
	}
	const held = now.pending.find((each) => each.id === id);
	const mustWait = held !== undefined && (renamingClass(now, owner(held.target)) || (held.target.kind === "class" && movingOut(now, held.target.name)));
	const cannotYet = toast.undo !== undefined && !canUndo(now, toast);
	return mustWait || cannotYet ? heldLonger(counted, (each) => each === left) : { workspace: withoutNotices(counted, [left]) };
}

function undone(now: Workspace, toast: Toast): Step {
	const cleared = withNotices(now, noticesOf(now).filter((each) => each !== toast));
	if (toast.undo?.kind === "unmove") {
		const { from, to, conversation, number, words } = toast.undo;
		if ([from, to].some((each) => changing(now, each) || askingIn(now, each))) {
			const waits = "Wait for this class to finish what it is doing, then press Undo again.";
			return heldLonger(withNotices(now, noticesOf(now).map((each) => (each === toast ? { ...withoutTold(toast), name: toast.name ?? toast.text, text: waits } : each))), (each) => each.id === toast.id);
		}
		const sent = changeSent(cleared, { moved: conversation, from: to, to: from, undone: toast.id, words }, "This chat moves back as soon as Fathom finishes what it is doing.");
		return joined(sent, { workspace: sent.workspace, requests: [{ call: "moveConversation", className: to, conversation, to: from, undoing: true, want: number }] });
	}
	const target = now.pending.find((held) => held.id === toast.id)?.target;
	const restored = { ...cleared, pending: now.pending.filter((held) => held.id !== toast.id || held.committing) };
	const inside = target !== undefined && target.kind !== "class" ? restored.pending.find((held) => same(held.target, { kind: "class", name: owner(target) })) : undefined;
	if (target === undefined || inside === undefined) {
		return withTopicPages({ workspace: restored });
	}
	const label = target.kind === "file" ? target.filename : (toast.name ?? toast.text).replace("Deleted this", "This").replace("Deleted ", "");
	return heldLonger(withNotices(restored, noticesOf(restored).map((each) => (each.id === inside.id ? saidBeside(each, `${label} comes back with it.`) : each))), (each) => each.id === inside.id);
}

function toasted(now: Workspace, text: string, undo?: Undo, ms: number = undo === undefined ? noticeWindow : undoWindow): Step {
	const beside = undo === undefined ? offeredLast(now) : undefined;
	if (beside !== undefined) {
		return heldLonger(withNotices(now, noticesOf(now).map((each) => (each === beside ? saidBeside(each, text) : each))), (each) => each.id === beside.id);
	}
	const id = now.ticket + 1;
	return { workspace: withNotice({ ...now, ticket: id }, { id, text, undo }), requests: [{ call: "hold", id, ms }] };
}

function withNewNotice(before: Workspace, step: Step, marks: Partial<Toast>): Step {
	const shown = noticesOf(before);
	return { ...step, workspace: withNotices(step.workspace, noticesOf(step.workspace).map((each) => (shown.includes(each) ? each : { ...each, ...marks }))) };
}

function troubled(now: Workspace, view: Trouble): Step {
	return view.shown === "stopped" ? { workspace: { ...now, trouble: view.message } } : toasted(now, view.message);
}

function listFailed(now: Workspace, view: Trouble): Step {
	if (view.shown === "problem" && offeredLast(now) !== undefined) {
		return toasted(now, view.message);
	}
	return now.classes?.shown === "classes" ? troubled(now, view) : { workspace: { ...now, classes: view } };
}

function openedAgain(now: Workspace): Step {
	return now.classes?.shown === "problem" && !now.openingAgain ? classList({ ...now, openingAgain: true }, "progress") : { workspace: now };
}

function joined(first: Step, then: Step): Step {
	return { workspace: then.workspace, requests: [...(first.requests ?? []), ...(then.requests ?? [])] };
}

function listMissing(now: Workspace): Step {
	return classNamed(now)
		.filter((name) => now.lists[name] === undefined)
		.reduce<Step>((step, name) => joined(step, listing(step.workspace, name)), { workspace: now });
}

function unfolded(now: Workspace): Workspace {
	if (now.launched || now.classes?.shown !== "classes") {
		return now;
	}
	if (classNamed(now).some((name) => now.lists[name]?.view === undefined)) {
		return now;
	}
	const newest = latestChat(now);
	const expanded = Object.keys(now.expanded).length === 0 && newest !== undefined ? { [newest.className]: true } : now.expanded;
	return { ...now, launched: true, expanded };
}

function targetLabel(now: Workspace, target: Target): string {
	switch (target.kind) {
		case "chat": {
			const chat = chatsOf(now, target.className).find((each) => each.number === target.conversation);
			return chat === undefined ? "this chat" : `\u201c${chatName(chat)}\u201d`;
		}
		case "class":
			return target.name;
		case "file":
			return target.filename;
	}
}

function busyWith(now: Workspace, className: string): boolean {
	const checking = Object.entries(now.worked).some(([key, each]) => key.startsWith(`${className}\u0000`) && each.attempt !== undefined && each.attempt.view === undefined);
	return askingIn(now, className) || checking || changing(now, className) || (unfinished(now) && now.importing?.className === className) || now.choosing?.className === className;
}

function commitRequest(held: Pending): Request {
	const { target, id } = held;
	switch (target.kind) {
		case "chat":
			return { call: "deleteConversation", className: target.className, conversation: target.conversation, id };
		case "class":
			return { call: "deleteClass", name: target.name, id };
		case "file":
			return { call: "deleteFile", className: target.className, fileId: target.id, id };
	}
}

function asRead(filename: string): string {
	return filename.toLowerCase().normalize("NFC");
}

export function withoutEnding(filename: string): string {
	return filename.replace(/\.(?:pdf|pptx)$/i, "");
}

function commitPending(now: Workspace, wanted: (held: Pending) => boolean = () => true): Step {
	const waiting = now.pending.filter(({ committing, target }) => !committing && !(target.kind === "class" && movingOut(now, target.name)));
	const classes = waiting.filter((held) => held.target.kind === "class" && wanted(held)).map((held) => owner(held.target));
	const due = waiting.filter((held) => wanted(held) || classes.includes(owner(held.target)));
	if (due.length === 0) {
		return { workspace: now };
	}
	const pending = now.pending.map((held) => (due.includes(held) ? { ...held, committing: true } : held));
	const lost = noticesOf(now).filter(({ id, undo, next }) => (undo?.kind === "unmove" ? (next === undefined && due.some(({ target }) => same(target, chatOf(undo)))) || classes.includes(undo.from) || classes.includes(undo.to) : due.some((held) => held.id === id)));
	return { workspace: { ...withoutNotices(now, lost), pending }, requests: due.map(commitRequest) };
}

function deletesWithoutUndo(step: Step): Step {
	const waits = noticesOf(step.workspace).map((each) => each.id);
	const flushed = commitPending(step.workspace, (held) => !waits.includes(held.id));
	return flushed.workspace === step.workspace ? step : joined(flushed, { ...step, workspace: flushed.workspace });
}

function undosBackInTime(before: Workspace, step: Step): Step {
	const back = noticesOf(step.workspace).filter((each) => canUndo(step.workspace, each) && noticesOf(before).some((was) => was.id === each.id && !canUndo(before, was)));
	return back.length === 0 ? step : joined(step, heldLonger(step.workspace, (each) => back.includes(each)));
}

function commitFileDeletes(now: Workspace, className: string): Step {
	return commitPending(now, ({ target }) => target.kind === "file" && target.className === className);
}

function citesShownFile(now: Workspace, className: string, passageId: string): boolean {
	const citations = talkOf(now, className).replies.flatMap((said) => said.reply.citations);
	const cited = citations.find((citation) => citation.passageId === passageId);
	return filesOf(now, className).some((file) => file.filename === cited?.file);
}

function fileDeletesFirst(step: Step): Step {
	const { workspace, requests = [] } = step;
	const written = requests.find((request) => request.call === "ask" || request.call === "guide" || request.call === "startReview" || request.call === "moreReview" || request.call === "addReview");
	if (written === undefined || (written.call === "addReview" && citesShownFile(workspace, written.className, written.passageId))) {
		return step;
	}
	const flushed = commitFileDeletes(workspace, written.className);
	return { workspace: flushed.workspace, requests: [...(flushed.requests ?? []), ...requests] };
}

function forgotten(now: Workspace, className: string): Workspace {
	const peeks = Object.fromEntries(Object.entries(now.peeks).filter(([key]) => !key.startsWith(`${className}\u0000`)));
	const named = <Value,>(record: Readonly<Record<string, Value>>): Record<string, Value> =>
		Object.fromEntries(Object.entries(record).filter(([key]) => key !== className));
	const thumbs = Object.fromEntries(Object.entries(now.thumbs).filter(([key]) => !key.startsWith(`${className}\u0000`)));
	const { review } = now;
	return {
		...now,
		lists: named(now.lists),
		talks: named(now.talks),
		expanded: named(now.expanded),
		peeks,
		maps: named(now.maps),
		topics: named(now.topics),
		topicShut: named(now.topicShut),
		aimed: named(now.aimed),
		thumbs,
		worked: followed(now.worked, className),
		guides: now.guides.filter((each) => each.className !== className),
		drafts: followed(now.drafts, className),
		review: {
			...review,
			overviews: named(review.overviews),
			session: review.session?.className === className ? undefined : review.session,
			aside: review.aside.filter((each) => each.className !== className),
		},
		importing: now.importing?.className === className ? undefined : now.importing,
		queue: now.queue.filter((each) => each.className !== className),
		imported: now.imported.filter((each) => each.className !== className),
		failedAsks: now.failedAsks.filter((each) => each.className !== className),
		leftByQuit: now.leftByQuit?.className === className ? undefined : now.leftByQuit,
		waiting: now.waiting?.className === className ? undefined : now.waiting,
		unseen: now.waiting?.className === className ? undefined : now.unseen,
		note: now.note?.className === className ? undefined : now.note,
		viewing: now.viewing?.className === className ? undefined : now.viewing,
	};
}

function withoutPages(now: Workspace, className: string, filename: string, documentId: string): Workspace {
	const peeks = Object.fromEntries(Object.entries(now.peeks).filter(([, view]) => view.file !== filename || (view.documentId !== undefined && view.documentId !== documentId)));
	const thumbs = Object.fromEntries(Object.entries(now.thumbs).filter(([key]) => !key.startsWith(`${className}\u0000${filename}\u0000`)));
	const settled = Object.entries(now.review.adds).filter(([, line]) => line !== addingLine);
	const adding = Object.entries(now.review.adds).filter(([, line]) => line === addingLine);
	const review = settled.length === 0 ? now.review : { ...now.review, adds: Object.fromEntries(adding) };
	return { ...now, peeks, thumbs, review };
}

function questionForgotten(now: Workspace, { className, conversation }: { className: string; conversation: number }): Workspace {
	return now.waiting?.className === className && now.waiting.conversation === conversation ? { ...now, waiting: undefined, unseen: undefined } : now;
}

function without(now: Workspace, target: Target): Workspace {
	const { classes } = now;
	if (target.kind === "class") {
		const gone = forgotten(filesOf(now, target.name).reduce((left, file) => withoutPages(left, target.name, file.filename, file.id), now), target.name);
		return {
			...gone,
			classes: classes?.shown === "classes" ? { ...classes, classes: classes.classes.filter((each) => each.name !== target.name) } : classes,
			chosen: now.chosen === target.name ? undefined : now.chosen,
		};
	}
	if (target.kind === "file") {
		const map = now.maps[target.className];
		const left = withoutPages(now, target.className, target.filename, target.id);
		return {
			...left,
			drafts: withoutFile(now.drafts, target.className, target.id),
			maps: map?.view?.shown === "map" ? { ...now.maps, [target.className]: { ...map, view: { ...map.view, ...mapWithout(map.view, [target.id]) } } } : now.maps,
			classes:
				classes?.shown === "classes"
					? { ...classes, classes: classes.classes.map((each) => (each.name === target.className ? { ...each, files: each.files.filter((file) => file.id !== target.id) } : each)) }
					: classes,
			review: changeReviewFile(left.review, target.className, { id: target.id, from: target.filename, to: undefined }),
		};
	}
	const lost = chatWords(target.className, target.conversation);
	const failedAsks = now.failedAsks.filter((each) => each.className !== target.className || each.conversation !== target.conversation);
	const guides = now.guides.filter((each) => each.className !== target.className || each.conversation !== target.conversation);
	const forgetting = { ...questionForgotten(now, target), failedAsks, guides, worked: followed(now.worked, lost), drafts: followed(now.drafts, lost) };
	return withoutRow(forgetting, target.className, target.conversation);
}

function retargeted(target: Target, from: string, to: string): Target {
	if (target.kind === "class") {
		return target.name === from ? { ...target, name: to } : target;
	}
	return target.className === from ? { ...target, className: to } : target;
}

function reundo(undo: Undo | undefined, from: string, to: string): Undo | undefined {
	if (undo?.kind !== "unmove") {
		return undo;
	}
	return { ...undo, from: undo.from === from ? to : undo.from, to: undo.to === from ? to : undo.to };
}

function remapped(before: Workspace, from: string, to: string): Workspace {
	const now = withNotices(before, noticesOf(before).map((each) => ({ ...each, undo: reundo(each.undo, from, to) })));
	const rekey = <Value,>(record: Readonly<Record<string, Value>>): Record<string, Value> =>
		Object.fromEntries(Object.entries(record).map(([key, value]) => [key === from ? to : key, value]));
	const peeks = Object.fromEntries(
		Object.entries(now.peeks).map(([key, value]) => [key.startsWith(`${from}\u0000`) ? `${to}${key.slice(from.length)}` : key, value]),
	);
	const place = <Held extends { className: string }>(held: Held | undefined): Held | undefined => (held?.className === from ? { ...held, className: to } : held);
	return {
		...now,
		chosen: now.chosen === from ? to : now.chosen,
		menu: now.menu === undefined ? undefined : { ...now.menu, target: retargeted(now.menu.target, from, to) },
		expanded: rekey(now.expanded),
		talks: rekey(now.talks),
		lists: Object.fromEntries(Object.entries(now.lists).filter(([key]) => key !== from)),
		peeks,
		maps: rekey(now.maps),
		topics: rekey(now.topics),
		topicShut: rekey(now.topicShut),
		aimed: rekey(now.aimed),
		drafts: followed(now.drafts, from, to),
		thumbs: Object.fromEntries(
			Object.entries(now.thumbs).map(([key, value]) => [key.startsWith(`${from}\u0000`) ? `${to}${key.slice(from.length)}` : key, value]),
		),
		guides: now.guides.map((each) => (each.className === from ? { ...each, className: to } : each)),
		worked: followed(now.worked, from, to),
		review: {
			...changeSessions(now.review, (session) => (session.className === from ? { ...session, className: to } : session)),
			overviews: rekey(now.review.overviews),
		},
		choosing: place(now.choosing),
		importing: place(now.importing),
		queue: now.queue.map((each) => (each.className === from ? { ...each, className: to } : each)),
		imported: now.imported.map((each) => (each.className === from ? { ...each, className: to } : each)),
		asking: place(now.asking),
		failedAsks: now.failedAsks.map((each) => (each.className === from ? { ...each, className: to } : each)),
		leftByQuit: place(now.leftByQuit),
		waiting: place(now.waiting),
		note: place(now.note),
		reading: place(now.reading),
		returnTo: place(now.returnTo),
		viewing: place(now.viewing),
		pending: now.pending.map((held) => ({ ...held, target: retargeted(held.target, from, to) })),
	};
}

function readsAfterRename(step: Step, from: string, to: string): Step {
	if (from === to) {
		return step;
	}
	const { reading, viewing, talks } = step.workspace;
	const talk = talks[to];
	if (talk?.opening !== undefined && talk.conversation !== null) {
		step = joined(step, loadConversation(step.workspace, to, talk.conversation));
	}
	if (viewing?.className === to && viewing.view === undefined) {
		step = joined(step, readFilePage(step.workspace, viewing));
	}
	if (reading?.className === to) {
		return joined({ ...step, requests: [...(step.requests ?? []), ...lookupFor(reading)] }, drawing(step.workspace, { ...reading, drawing: [] }));
	}
	return step;
}

function renamedCitations(now: Workspace, className: string, from: string, to: string): Workspace {
	const { reading } = now;
	const talk = now.talks[className];
	const peeks = Object.fromEntries(Object.entries(now.peeks).map(([key, view]) => [key, key.startsWith(`${className}\u0000`) && view.file === from ? { ...view, file: to } : view]));
	const named = (citation: Citation): Citation => (now.peeks[peekKey(className, citation.passageId)]?.file === from ? { ...citation, file: to } : citation);
	const cited = <Held extends { citations: Citation[] }>(held: Held): Held => ({ ...held, citations: held.citations.map(named) });
	return {
		...now,
		peeks,
		talks: talk === undefined ? now.talks : { ...now.talks, [className]: { ...talk, replies: talk.replies.map((said) => ({ ...said, reply: cited(said.reply) })) } },
		guides: now.guides.map((each) => (each.className === className && each.step !== undefined ? { ...each, step: cited(each.step) } : each)),
		reading: reading?.className === className ? { ...reading, citation: named(reading.citation), source: peeks[peekKey(className, reading.citation.passageId)] ?? reading.source } : reading,
	};
}

function renamedFile(now: Workspace, className: string, id: string, to: string): Workspace {
	const listed = now.classes?.shown === "classes" ? now.classes.classes : [];
	const files = listed.find((each) => each.name === className)?.files ?? [];
	const from = files.find((file) => file.id === id)?.filename;
	const duplicate = files.some((file) => file.id !== id && file.filename === from);
	const review = changeReviewFile(now.review, className, { id, from: duplicate ? undefined : from, to });
	if (from === undefined) {
		return { ...now, review };
	}
	const picksRenamed = (names: string[]): string[] => names.map((file) => (file === from ? to : file));
	const waiting = now.waiting?.className === className ? { ...now.waiting, files: picksRenamed(now.waiting.files) } : now.waiting;
	const failedAsks = now.failedAsks.map((each) => (each.className === className ? { ...each, picked: picksRenamed(each.picked) } : each));
	const shared = duplicate || listed.some((each) => each.name !== className && each.files.some((file) => file.filename === from));
	const cited = shared ? now : renamedCitations(now, className, from, to);
	const map = now.maps[className];
	const renamed = (file: MapFile): MapFile => {
		const matches = file.documentId === undefined ? !duplicate && file.filename === from : file.documentId === id;
		return matches ? { ...file, filename: to } : file;
	};
	return {
		...withoutPages(cited, className, from, id),
		waiting,
		failedAsks,
		review,
		maps: map?.view?.shown === "map" ? { ...now.maps, [className]: { ...map, view: { ...map.view, files: map.view.files.map(renamed) } } } : now.maps,
	};
}

function isSupported(path: string): boolean {
	return /\.(pdf|pptx)$/i.test(path);
}

function sentTitle(now: Workspace, className: string, conversation: number, title: string): Workspace {
	const listed = now.lists[className];
	const view = listed?.view;
	if (listed === undefined || view?.shown !== "conversations") {
		return now;
	}
	const conversations = view.conversations.map((each) => (each.number === conversation ? { ...each, title } : each));
	return { ...now, lists: { ...now.lists, [className]: { ...listed, view: { ...view, conversations } } } };
}

function nameOf(now: Workspace, target: Target): string {
	if (target.kind === "class") {
		return target.name;
	}
	if (target.kind === "chat") {
		const chat = chatsOf(now, target.className).find((each) => each.number === target.conversation);
		return chat === undefined ? "" : chatName(chat);
	}
	return target.filename;
}

function renamingClass(now: Workspace, className: string): boolean {
	return now.changing.some((each) => "renamed" in each && each.renamed === className);
}

function movingOut(now: Workspace, className: string): boolean {
	return now.changing.some((each) => "moved" in each && each.from === className);
}

function changing(now: Workspace, className: string): boolean {
	return now.changing.some((each) => ("renamed" in each ? each.renamed === className : each.from === className || each.to === className));
}

function busyAnywhere(now: Workspace): boolean {
	const reviewing = [now.review.session, ...now.review.aside].some((session) => session !== undefined && (session.fetching || session.phase === "starting" || session.phase === "checking" || session.phase === "writing"));
	const checking = Object.values(now.worked).some((each) => each.attempt !== undefined && each.attempt.view === undefined);
	return now.asking !== undefined || unfinished(now) || reviewing || checking;
}

function changeSent(now: Workspace, change: Change, words: string): Step {
	const sent = { ...now, changing: [...now.changing, change] };
	if (!busyAnywhere(now)) {
		return { workspace: sent };
	}
	return toasted(sent, words);
}

function changeAnswered(now: Workspace, answered: (change: Change) => boolean): Workspace {
	return { ...now, changing: now.changing.filter((each) => !answered(each)) };
}

function waitForClass(now: Workspace): Step {
	return toasted({ ...now, menu: undefined }, "Wait for this class to finish what it is doing, then try again.");
}

function stopped(now: Workspace): Step {
	const left = { ...now, stopping: true, queue: [], imported: [...now.imported, ...now.queue.map((each) => notBegun(each))] };
	if (unfinished(now)) {
		return now.stopping && now.queue.length === 0 ? { workspace: now } : { workspace: left, requests: now.stopping ? [] : [{ call: "stopImport" }] };
	}
	return now.queue.length === 0 ? { workspace: now } : stopSays({ ...left, stopping: false });
}

function removing(now: Workspace, target: Target): Step {
	const className = owner(target);
	if (busyWith(now, className)) {
		return waitForClass(now);
	}
	const id = now.ticket + 1;
	const label = targetLabel(now, target);
	const waiting = target.kind === "class" ? queuedPaths(now, target.name).length : 0;
	let next: Workspace = {
		...now,
		ticket: id,
		menu: undefined,
		renaming: undefined,
		pending: [...now.pending, { id, target, committing: false }],
	};
	let text = `Deleted ${label}${waiting === 0 ? "" : `. Its ${waiting === 1 ? "waiting file" : `${String(waiting)} waiting files`} will not be added.`}`;
	if (target.kind === "file" && aimedFiles(now, className).some((file) => file.id === target.id) && aimedFiles(next, className).length === 0) {
		text = `${label} was removed, so questions search all files again`;
	}
	next = withNotice(next, { id, text, undo: { kind: "restore" } });
	if (target.kind === "chat" && talkOf(next, className).conversation === target.conversation) {
		next = closedFor(onNewChat(next, className), className, "removing");
	}
	if (target.kind === "class" && next.chosen === target.name) {
		next = { ...next, chosen: undefined, reading: undefined, returnTo: undefined, viewing: undefined, tab: "ask" };
	}
	if (target.kind === "file" && next.viewing?.id === target.id) {
		next = { ...next, viewing: undefined };
	}
	const removed: Step = { workspace: next, requests: [{ call: "hold", id, ms: undoWindow }] };
	return now.chosen !== undefined && next.chosen === undefined ? homeShown(removed) : removed;
}

function withoutRow(now: Workspace, className: string, conversation: number): Workspace {
	const listed = now.lists[className];
	if (listed?.view?.shown !== "conversations") {
		return now;
	}
	const view = { ...listed.view, conversations: listed.view.conversations.filter((each) => each.number !== conversation) };
	return { ...now, lists: { ...now.lists, [className]: { ...listed, view } } };
}

function movedBack(toast: Toast, conversation: number): Toast {
	return toast.undo?.kind === "unmove" ? { ...toast, next: undefined, undo: { ...toast.undo, conversation } } : toast;
}

function movedAgain(now: Workspace, chat: Target): Workspace {
	const last = now.toast;
	const before = now.earlier.find(({ next, undo }) => next === undefined && undo?.kind === "unmove" && same(chatOf(undo), chat));
	return last === undefined || before === undefined ? now : withNotices(now, noticesOf(now).map((each) => (each === before ? { ...each, next: last.id } : each)));
}

function moved(before: Workspace, message: Extract<Message, { kind: "moved" }>): Step {
	const { view, from, number, undoing } = message;
	const sent = before.changing.find((change) => "moved" in change && change.moved === number && change.from === from);
	const answered = changeAnswered(before, (change) => change === sent);
	const undoneId = sent !== undefined && "moved" in sent ? sent.undone : undefined;
	const backAt = undoneId === undefined ? [] : noticesOf(answered).filter((each) => each.next === undoneId);
	const now = view.shown === "moved" ? withNotices(answered, noticesOf(answered).map((each) => (backAt.includes(each) ? movedBack(each, view.conversation) : each))) : withoutNotices(answered, backAt);
	if (view.shown === "problem") {
		const told = toasted(now, view.message);
		const classWaits = heldLonger(told.workspace, ({ id }) => now.pending.some((held) => held.id === id && same(held.target, { kind: "class", name: from })));
		return joined(joined(told, classWaits), listing(classWaits.workspace, from));
	}
	if (view.shown === "stopped") {
		return { workspace: { ...now, trouble: view.message } };
	}
	const to = view.className;
	let step = listing(withoutRow(now, from, number), from);
	step = joined(step, listing(step.workspace, to));
	const [was, is] = [chatWords(from, number), chatWords(to, view.conversation)];
	const carried = <Value,>(words: Readonly<Record<string, Value>>): Record<string, Value> => followed(words, was, is);
	const along = <Held extends InChat & { className: string }>(held: Held): Held => (held.className === from && held.conversation === number ? { ...held, className: to, conversation: view.conversation } : held);
	const there = <Held extends { target: Target }>(held: Held | undefined): Held | undefined =>
		held !== undefined && same(held.target, { kind: "chat", className: from, conversation: number }) ? { ...held, target: { kind: "chat", className: to, conversation: view.conversation } } : held;
	let next: Workspace = { ...step.workspace, menu: there(now.menu), renaming: there(now.renaming), failedAsks: now.failedAsks.map(along), guides: now.guides.map(along), worked: carried(step.workspace.worked), drafts: carried(step.workspace.drafts), expanded: { ...step.workspace.expanded, [to]: true } };
	const wasOpen = talkOf(now, from).conversation === number;
	const draft = draftOf(now, from);
	const free = draftOf(now, to).trim() === "";
	const cameAlong = sent !== undefined && "moved" in sent ? sent.words : undefined;
	const notItsOwn = noticesOf(now).some(({ undo }) => undo?.kind === "unmove" && undo.words === undefined && undo.to === from && undo.conversation === number);
	const goes = free && draft.trim() !== "" && (undoing ? cameAlong !== undefined && (wasOpen || draft === cameAlong) : wasOpen && now.chosen === from && !notItsOwn);
	const { waiting } = now;
	if (waiting?.className === from && waiting.conversation === number) {
		const { edited, ...asked } = waiting;
		next = { ...next, waiting: { ...asked, className: to, conversation: view.conversation, ...(edited === true && goes ? { edited } : {}) } };
	}
	if (wasOpen) {
		next = { ...withoutAsk(onNewChat(next, from), from), ...(undoing ? { aimed: next.aimed } : {}) };
	}
	if (goes) {
		next = withDraft(withDraft(next, from, ""), to, draft);
	}
	const ids = backAt.map(({ id }) => id);
	const inClass = draftOf(next, to);
	next = withNotices(next, noticesOf(next).map((each) => (ids.includes(each.id) && each.undo?.kind === "unmove" && inClass !== "" && inClass !== each.undo.words ? { ...each, undo: { ...each.undo, words: goes ? inClass : undefined } } : each)));
	if (wasOpen && now.chosen === from) {
		step = joined(step, update({ ...next, chosen: to }, { kind: "resume", conversation: view.conversation }));
	} else {
		step = { workspace: next, requests: step.requests ?? [] };
	}
	const chat: Target = { kind: "chat", className: from, conversation: number };
	const text = `Moved ${targetLabel(now, chat)} ${undoing ? "back to" : "to"} ${to}`;
	const undo: Undo | undefined = undoing ? undefined : { kind: "unmove", from, to, number, conversation: view.conversation, words: free ? (goes ? draft : "") : undefined };
	const told = toasted(step.workspace, text, undo);
	return progressChanged(joined(step, undo === undefined ? told : { ...told, workspace: movedAgain(told.workspace, chat) }));
}

export function dropTarget(now: Workspace): string | undefined {
	const names = classNamed(now);
	return now.chosen ?? (names.length === 1 ? names[0] : undefined);
}

export function addedFromReply(now: Workspace, index: number, question: string): boolean {
	return now.addedFrom?.reply === index && now.addedFrom.question === question;
}

function sayRefused(now: Workspace, { className, batch, steps }: Importing, view: ImportView): Step {
	const onScreen = now.chosen === className && (now.tab === "files" || (now.tab === "ask" && talkOf(now, className).replies.some(({ reply }, index) => reply.state === "REFUSAL" && now.addedFrom?.batch === batch && addedFromReply(now, index, reply.question))));
	const refused = steps.flatMap((step) => (step.step === "finished" && !step.imported ? [step.file.split("/").pop() ?? step.file] : []));
	const [only] = refused;
	if (onScreen || view.shown === "stopped" || (view.shown === "done" && only === undefined)) {
		return { workspace: now };
	}
	const what = refused.length === 1 && only !== undefined ? `\u201c${only}\u201d was` : `${String(refused.length)} files were`;
	const text = `${view.shown === "problem" ? "Not every file was" : `${what} not`} added to ${className}. See Files in that class.`;
	return toasted(now, text, undefined, undoWindow);
}

function dropMessageGone(now: Workspace): Workspace {
	const notices = noticesOf(now);
	if (notices.every((each) => each.fromDrop === undefined)) {
		return now;
	}
	return withNotices(now, notices.flatMap(({ fromDrop, ...rest }) => (fromDrop === undefined ? [rest] : rest.undo === undefined ? [] : [{ ...rest, text: rest.text.replace(` ${fromDrop}`, "") }])));
}

function dropSays(now: Workspace, message: string): Step {
	return withNewNotice(now, toasted(now, message), { fromDrop: message });
}

function dropped(now: Workspace, paths: string[]): Step {
	const supported = paths.filter(isSupported);
	const skipped = paths.length - supported.length;
	const target = dropTarget(now);
	const base: Workspace = { ...dropMessageGone(now), dropping: false };
	if (target === undefined) {
		return dropSays(base, "Open a class first, then drop files on the window to add them to it.");
	}
	if (supported.length === 0) {
		return dropSays(base, "Only PDF and PowerPoint files can be added.");
	}
	const step = queued(base, { className: target, batch: now.batch + 1, paths: supported }, skipped === 0 ? [] : [`Skipped ${String(skipped)} ${skipped === 1 ? "file" : "files"} that ${skipped === 1 ? "is" : "are"} not PDF or PowerPoint.`]);
	const workspace: Workspace = {
		...step.workspace,
		batch: now.batch + 1,
		chosen: target,
		tab: asksForFiles(now, target) ? "ask" : "files",
		reading: undefined,
		returnTo: undefined,
		palette: undefined,
		menu: undefined,
		expanded: { ...base.expanded, [target]: true },
	};
	return { ...step, workspace };
}

function queued(now: Workspace, batch: Batch, says: string[] = []): Step {
	const running = unfinished(now) && !now.stopping && now.importing?.className === batch.className ? now.importing : undefined;
	const read = running?.steps.flatMap((step) => (step.step === "finished" ? [step.file] : [])) ?? [];
	const coming = [...queuedPaths(now, batch.className), ...(running?.paths ?? []).filter((file) => !read.includes(file))];
	const paths = batch.paths.filter((file) => !coming.includes(file));
	const again = batch.paths.filter((file) => coming.includes(file));
	const [only] = again;
	const twice = only === undefined ? [] : [again.length === 1 ? `\u201c${only.split("/").pop() ?? only}\u201d is already being added.` : `${String(again.length)} of these files are already being added.`];
	const words = [...twice, ...says].join(" ");
	const flushed: Step = paths.length === 0 ? { workspace: now } : commitFileDeletes(now, batch.className);
	const ongoing = unfinished(now) || now.queue.length > 0;
	const stays = (each: Importing): boolean => (each.batch === lastTime ? each.className !== batch.className : ongoing);
	const started = paths.length === 0 ? {} : { importing: now.importing && stays(now.importing) ? now.importing : undefined, imported: now.imported.filter(stays) };
	const step: Step = { workspace: { ...flushed.workspace, ...started, queue: paths.length === 0 ? now.queue : [...now.queue, { ...batch, paths }] }, requests: flushed.requests ?? [] };
	return words === "" ? step : joined(step, dropSays(step.workspace, words));
}

const commandMessages: Record<Command, Message | undefined> = {
	home: { kind: "home" },
	search: { kind: "search", open: true },
	"new-chat": { kind: "fresh" },
	"new-class": { kind: "making", open: true },
	"add-files": { kind: "add" },
	"tab-ask": { kind: "tab", tab: "ask" },
	"tab-files": { kind: "tab", tab: "files" },
	"tab-review": { kind: "tab", tab: "review" },
	"tab-map": { kind: "tab", tab: "map" },
	"focus-question": { kind: "tab", tab: "ask" },
	"toggle-sidebar": { kind: "sidebar" },
	back: { kind: "back" },
};

const notAddedByQuit = "Not added: Fathom closed before this file was finished. Add it again.";

function leftByQuit(now: Workspace, left: LeftImport[] | null): Step {
	const imports = (left ?? [])
		.filter(({ className }) => classNamed(now).includes(className))
		.map(({ className, files: names }): Importing => {
			const files = names.map((file) => ({ file, imported: false, message: notAddedByQuit }));
			return { className, batch: lastTime, paths: names, steps: files.map((each) => ({ step: "finished", length: null, ...each })), result: { shown: "done", className, files, stopped: true } };
		});
	const importing = imports.at(-1);
	if (importing === undefined || now.importing !== undefined) {
		return { workspace: now };
	}
	const names = imports.flatMap((each) => each.paths);
	const [only] = names;
	const what = names.length === 1 && only !== undefined ? `\u201c${only}\u201d` : `${String(names.length)} files`;
	const others = imports.slice(0, -1);
	const to = others.length === 0 ? importing.className : `${others.map((each) => each.className).join(", ")} and ${importing.className}`;
	return toasted({ ...now, importing, imported: others }, `Fathom closed before it added ${what} to ${to}. See Files in ${others.length === 0 ? "that" : "each"} class.`, undefined, undoWindow);
}

function commandMessage(command: string): Message | undefined {
	return Object.hasOwn(commandMessages, command) ? commandMessages[command as Command] : undefined;
}

function picked(now: Workspace, className: string): Step {
	const base: Workspace = {
		...now,
		chosen: className,
		tab: "ask",
		reading: undefined,
		returnTo: undefined,
		refusedName: undefined,
		making: false,
		palette: undefined,
		menu: undefined,
		viewing: undefined,
		modes: false,
		adding: undefined,
		hint: 0,
		expanded: { ...now.expanded, [className]: true },
	};
	return listing(base, className);
}

function workedKey(className: string, conversation: number, savedIndex: number): string {
	return `${chatWords(className, conversation)}\u0000${String(savedIndex)}`;
}

export function workedOf(now: Workspace, className: string, reply: number): Worked {
	const { conversation, replies } = talkOf(now, className);
	const said = replies[reply];
	const initial: Worked = { revealed: 0, attempt: undefined, trying: false };
	if (said?.unsaved !== null) {
		return said?.localWork ?? initial;
	}
	if (conversation === null) {
		return initial;
	}
	const key = workedKey(className, conversation, said.savedIndex);
	const kept = now.drafts[key];
	return now.worked[key] ?? (kept === undefined ? initial : { ...initial, trying: true, typed: kept });
}

export function stepsShown(example: ExampleBody, { revealed, attempt }: Worked): number {
	const all = example.steps.length + 1;
	const solved = attempt?.view?.shown === "checked" && attempt.view.verdict === "correct";
	return solved ? all : Math.min((example.kind === "practice" ? 0 : 1) + revealed, all);
}

function withWorked(now: Workspace, className: string, reply: number, progress: Worked): Workspace {
	const { conversation, replies } = talkOf(now, className);
	const said = replies[reply];
	if (said?.unsaved !== null) {
		return withSaid(now, className, reply, (each) => ({ ...each, localWork: progress }));
	}
	if (conversation === null) {
		return now;
	}
	const key = workedKey(className, conversation, said.savedIndex);
	const { typed } = progress;
	const typing = typed !== undefined && typed !== workedOf(now, className, reply).typed;
	return { ...(typing ? withDraft(now, key, typed) : now), worked: { ...now.worked, [key]: progress } };
}

function onNewChat(now: Workspace, className: string): Workspace {
	const aimed = nothingSaid(now, className) ? now.aimed : { ...now.aimed, [className]: [] };
	return { ...withoutEnded(now, className), aimed, talks: { ...now.talks, [className]: newConversation } };
}

function fresh(now: Workspace, className: string): Step {
	const known = now.lists[className] !== undefined;
	const base: Workspace = {
		...closedFor(onNewChat(now, className), className, "fresh"),
		chosen: className,
		tab: "ask",
		palette: undefined,
		modes: false,
		adding: undefined,
		making: false,
		expanded: { ...now.expanded, [className]: true },
	};
	return known ? { workspace: base } : listing(base, className);
}

function asks(now: Workspace, className: string, question: string, mode: ExampleMode | undefined, files = aimedFiles(now, className)): Step {
	const { conversation } = talkOf(now, className);
	const asking = { className, question, stage: { stage: "searching" } as const, late: false, ...(mode === undefined ? {} : { mode }), ...(files.length === 0 ? {} : { picked: files.map((file) => file.filename) }) };
	return {
		workspace: { ...withoutFailed(now, className, question, mode ?? "answer"), asking, leftByQuit: undefined, note: undefined, returnTo: undefined, modes: false, adding: undefined, voice: undefined },
		requests: [
			...stopsListening(now),
			{ call: "ask", className, question, conversation, ...(mode === undefined ? {} : { mode }), ...(files.length === 0 ? {} : { files: files.map((file) => file.id) }) },
		],
	};
}

function startsGuide(now: Workspace, className: string, question: string, files: ShownFile[], { fromAnswer = false, followUp = false }: { fromAnswer?: boolean; followUp?: boolean }): Step {
	const talk = talkOf(now, className);
	const id = now.ticket + 1;
	const { conversation } = talk;
	const newChat = conversation === null ? (talk.newChat ?? id) : undefined;
	const cleared = withoutGuide(withoutFailed(now, className, question, "guide"), className);
	const started: Guided = { id, className, conversation, newChat, ...(files.length === 0 ? {} : { files: files.map((file) => file.id) }), fromAnswer, followUp, how: "choose", typed: "", sourcesOpen: false, question, shown: [], step: undefined, ended: undefined, pending: undefined, failed: undefined };
	return {
		workspace: {
			...cleared,
			ticket: id,
			talks: { ...now.talks, [className]: { ...talk, newChat } },
			guides: [...cleared.guides, started],
			asking: guideAsking(started, question),
			leftByQuit: undefined,
			note: undefined,
			returnTo: undefined,
			modes: false,
			adding: undefined,
			tab: "ask",
			voice: undefined,
		},
		requests: [...stopsListening(now), { ...guideRequest(started, "next", []), ...(followUp && conversation !== null ? { conversation } : {}) }],
	};
}

function guiding(now: Workspace, className: string): boolean {
	const here = guideHere(now, className);
	return here !== undefined && here.ended === undefined;
}

function guidedAlready(now: Workspace): Step {
	return toasted(now, "You are being guided in this chat. Press Stop guiding first, or start a new chat.");
}

function plainAsk(now: Workspace, className: string, question: string): Step {
	const mode = now.mode === "example" ? "example" : undefined;
	return asks({ ...now, mode: mode ?? "answer" }, className, question, mode);
}

function heard(now: Workspace, what: Heard): Workspace {
	switch (what.heard) {
		case "listening":
			return now.voice?.phase === "starting" ? { ...now, voice: { phase: "listening", level: 0 } } : now;
		case "level":
			return now.voice?.phase === "listening" ? { ...now, voice: { phase: "listening", level: what.level } } : now;
		case "unavailable":
			return listeningNow(now) ? { ...now, voice: { phase: "unavailable", message: what.message } } : now;
		case "stopped":
			return listeningNow(now) ? { ...now, voice: undefined } : now;
		case "text":
			return wantsWords(now, what) && what.final ? { ...now, voice: undefined } : now;
	}
}

function withReview(now: Workspace, message: ReviewMessage): Step {
	const { session } = now.review;
	if (message.kind === "begin" && session?.phase === "checking" && session.className !== message.className) {
		return toasted(now, `Wait for your answer in ${session.className} to be checked, then try again.`);
	}
	const wanted = message.kind === "begin" || message.kind === "add" ? message.className : message.kind === "answer" ? session?.className : undefined;
	if (wanted !== undefined && changing(now, wanted)) {
		return waitForClass(now);
	}
	const step = updateReview(now.review, message);
	const renaming = session !== undefined && changing(now, session.className);
	if (renaming && message.kind === "next" && step.requests.some(({ call }) => call === "moreReview")) {
		return waitForClass(now);
	}
	const ahead = message.kind === "graded" && step.requests.some(({ call }) => call === "moreReview") ? [step.review.session, ...step.review.aside].find((each) => each?.ticket === message.ticket) : undefined;
	if (ahead !== undefined && (changing(now, ahead.className) || now.pending.some(({ target, committing }) => !committing && target.kind === "file" && target.className === ahead.className))) {
		return { workspace: { ...now, review: changeSessions(step.review, (each) => (each === ahead ? { ...each, fetching: false } : each)) }, requests: step.requests.filter(({ call }) => call !== "moreReview") };
	}
	if (message.kind === "graded" && message.view.shown === "cancelled" && step.review !== now.review) {
		const held = sessionWith(now.review, message.ticket);
		if (held?.currentFileDeleted === true) {
			return { workspace: { ...now, review: step.review }, requests: step.requests };
		}
		const className = held?.className;
		const here = className === undefined || (now.chosen === className && now.tab === "review");
		return toasted({ ...now, review: step.review }, `Stopped. Your answer${here ? "" : ` in ${className}`} was not checked.`);
	}
	const workspace = step.review === now.review ? now : { ...now, review: step.review };
	if (message.kind === "graded" && message.view.shown === "result" && sessionWith(now.review, message.ticket) === undefined && classNamed(now).includes(message.view.className)) {
		const { className, outcome, days } = message.view;
		const told = toasted(workspace, `Your last answer in ${className} was already checked: ${outcome === "remembered" ? "remembered" : "not yet remembered"}, back ${dayWords(days)}.`);
		return { ...told, requests: [...step.requests, ...(told.requests ?? [])] };
	}
	return { workspace, requests: step.requests };
}

function answerKey(session: ReviewSession | undefined): string | undefined {
	const card = session?.phase === "asking" ? cardOf(session) : undefined;
	return session === undefined || card === undefined ? undefined : `${questionWords(session.className, card.id)}\u0000${card.documentId ?? ""}`;
}

function answersKept(before: Workspace, message: Message, now: Workspace): Workspace {
	let kept = now;
	if (message.kind === "review") {
		const { message: said } = message;
		const key = answerKey(now.review.session);
		if (said.kind === "typed" && key !== undefined) {
			kept = withDraft(now, key, said.answer);
		}
		if (said.kind === "graded" && said.view.shown === "result") {
			const { className } = sessionWith(before.review, said.ticket) ?? said.view;
			kept = { ...now, drafts: followed(now.drafts, questionWords(className, said.view.question)) };
		}
		const started = said.kind === "started" ? sessionWith(before.review, said.ticket) : undefined;
		if (said.kind === "started" && started !== undefined && started.topic === undefined && said.view.shown === "started" && said.view.cards.length < dailyIn(before, started.className)) {
			const due = said.view.cards.map((card) => questionWords(started.className, card.id));
			const held = now.review.aside.map(answerKey);
			const graded = Object.keys(now.drafts).filter((each) => each.startsWith(`${started.className}\u0000?`) && !held.includes(each) && !due.some((asked) => each.startsWith(`${asked}\u0000`)));
			kept = graded.reduce((left, each) => withDraft(left, each, ""), now);
		}
	}
	const withWords = (session: ReviewSession): ReviewSession => {
		const key = answerKey(session);
		const typed = key === undefined ? session.typed : draftOf(kept, key);
		return typed === session.typed ? session : { ...session, typed };
	};
	return [kept.review.session, ...kept.review.aside].some((each) => each !== undefined && withWords(each) !== each) ? { ...kept, review: changeSessions(kept.review, withWords) } : kept;
}

function dailyIn(now: Workspace, className: string): number {
	return now.review.overviews[className]?.daily ?? 0;
}

function withSaid(now: Workspace, className: string, reply: number, change: (said: Said) => Said): Workspace {
	const talk = talkOf(now, className);
	const said = talk.replies[reply];
	const changed = said === undefined ? undefined : change(said);
	if (changed === undefined || changed === said) {
		return now;
	}
	const replies = talk.replies.map((each, at) => (at === reply ? changed : each));
	return { ...now, talks: { ...now.talks, [className]: { ...talk, replies } } };
}

function foldedSources(now: Workspace, className: string, reply: number, open: boolean): Workspace {
	return withSaid(now, className, reply, (said) => ((said.sourcesOpen === true) === open ? said : { ...said, sourcesOpen: open }));
}

function unfoldedGuide(now: Workspace, className: string, reply: number, citation: Citation): Workspace {
	const guided = guideHere(now, className);
	const step = guided?.step;
	if (guided === undefined || step === undefined || guided.sourcesOpen || reply !== -(guided.shown.length + 1)) {
		return now;
	}
	const citedByThisStep = step.citations.some((each) => each.number === citation.number && each.passageId === citation.passageId);
	if (!citedByThisStep) {
		return now;
	}
	return withGuide(now, { ...guided, sourcesOpen: true });
}

export function namingInSidebar(now: Workspace): boolean {
	return now.making || (now.renaming !== undefined && now.renaming.target.kind !== "file");
}

function sidebarRenameClosed(now: Workspace): Workspace {
	return now.renaming?.target.kind === "file" ? now : { ...now, renaming: undefined };
}

function reader(before: Workspace, className: string, reply: number, citation: Citation, tab: Tab): Step {
	const now = sidebarRenameClosed(before);
	const kept = now.peeks[peekKey(className, citation.passageId)];
	const source = reply === -1 && kept?.picture === null ? undefined : kept;
	const reading = { className, conversation: talkOf(now, className).conversation, reply, citation, source, page: citation.pageOrSlide, drawn: {}, drawing: [], opened: undefined };
	return {
		workspace: { ...now, reading, returnTo: undefined, making: false, tab },
		requests: lookupFor(reading),
	};
}

function lookupFor({ className, citation, source }: NonNullable<Workspace["reading"]>): Request[] {
	return source === undefined || (source.shown === "source" && source.picture?.earlier === true)
		? [{ call: "openSource", className, passageId: citation.passageId }]
		: [];
}

function drawing(now: Workspace, reading: NonNullable<Workspace["reading"]>): Step {
	const { className, citation, page, source, drawn } = reading;
	if (source?.shown !== "source" || page === source.pageOrSlide || drawn[page] !== undefined || reading.drawing.includes(page)) {
		return { workspace: { ...now, reading } };
	}
	return { workspace: { ...now, reading: { ...reading, drawing: [...reading.drawing, page] } }, requests: [{ call: "drawPage", className, passageId: citation.passageId, page }] };
}

function turnedTo(now: Workspace, wanted: (from: number) => number): Step {
	const { reading, viewing } = now;
	const beside = openBeside(now);
	if (beside === "file" && viewing !== undefined) {
		const page = pageWithin(wanted(viewing.page), viewing.pageCount);
		if (page === viewing.page) {
			return { workspace: { ...now } };
		}
		const turned = { ...viewing, page };
		return viewing.view === undefined ? { workspace: { ...now, viewing: turned, lastPages: { ...now.lastPages, [viewing.id]: page } } } : readFilePage(now, turned);
	}
	if (beside === "source" && reading?.source?.shown === "source") {
		const page = pageWithin(wanted(reading.page), reading.source.pageCount);
		return page === reading.page ? { workspace: { ...now } } : drawing(now, { ...reading, page, opened: undefined });
	}
	return { workspace: now };
}

function pageWithin(page: number, pageCount: number): number {
	return Math.max(1, Math.min(page, pageCount));
}

function missingAgain(now: Workspace): Step {
	const { reading } = now;
	const peeks = Object.fromEntries(Object.entries(now.peeks).filter(([, view]: [string, SourceView]) => view.shown !== "missing"));
	if (reading?.source?.shown !== "missing") {
		return { workspace: { ...now, peeks } };
	}
	return { workspace: { ...now, peeks, reading: { ...reading, source: undefined } }, requests: [{ call: "openSource", className: reading.className, passageId: reading.citation.passageId }] };
}

export const signedInNotice = "Signed in to Claude. Fathom is ready to answer.";

export function signingIn(now: Workspace): boolean {
	return now.signIn === "running" || now.signIn === "endedWaitingForCheck";
}

export function signedOutHere(now: Workspace): boolean {
	const { chosen, review } = now;
	const reviewSaysSo = now.tab === "review" && review.session?.className === chosen && hidesSignInBanner(review.session);
	return reviewSaysSo || (chosen !== undefined && now.tab === "ask" && failedHere(now, chosen).at(-1)?.signedOut === true);
}

export function saysSignedOut(now: Workspace): boolean {
	return now.claude?.state === "signed-out" && now.signIn === "idle" && !signedOutHere(now);
}

function checked(now: Workspace, view: StatusView): Step {
	const trouble = view.shown === "ready" ? now.trouble : view.message;
	const signIn = now.signIn === "failed" && view.claude.state === "ready" ? "idle" : now.signIn;
	const next: Workspace = { ...now, trouble, claude: view.claude, checking: false, signIn };
	if (now.signIn !== "endedWaitingForCheck") {
		return { workspace: next };
	}
	if (view.claude.state === "ready") {
		return toasted({ ...next, signIn: "idle" }, signedInNotice);
	}
	return { workspace: { ...next, signIn: view.claude.state === "signed-out" ? "failed" : "idle" } };
}

function signInEnded(now: Workspace, end: SignInEnd): Step {
	if (!signingIn(now)) {
		return { workspace: now };
	}
	switch (end) {
		case "signed-in":
			return { workspace: { ...now, signIn: "endedWaitingForCheck", checking: true }, requests: [{ call: "status" }] };
		case "cancelled":
			return { workspace: { ...now, signIn: "idle" } };
		case "not-finished":
			return { workspace: { ...now, signIn: "failed" } };
	}
}

export function filesToAskAgain(now: Workspace, { className, files }: FailedAsk): ShownFile[] {
	return filesOf(now, className).filter((file) => files.includes(file.id));
}

function removedFailed(now: Workspace, id: number): Workspace {
	const failed = now.failedAsks.find((each) => each.id === id);
	if (failed === undefined) {
		return now;
	}
	const { waiting } = now;
	const wouldComeBack = waiting?.className === failed.className && waiting.conversation === failed.conversation && waiting.question === failed.question;
	const inBox = now.chosen === failed.className && draftOf(now, failed.className) === failed.question && failed.mode !== "practice" && failed.fromAnswer !== true;
	return { ...(inBox ? withDraft(now, failed.className, "") : now), failedAsks: now.failedAsks.filter((each) => each !== failed), ...(wouldComeBack ? { waiting: undefined, unseen: undefined } : {}) };
}

function askAgain(now: Workspace, id: number | undefined): Step {
	const { chosen } = now;
	const failed = chosen === undefined ? undefined : failedHere(now, chosen).findLast((each) => id === undefined || each.id === id);
	if (chosen === undefined || failed === undefined || cannotAsk(now, chosen)) {
		return { workspace: now };
	}
	if (guiding(now, chosen)) {
		return guidedAlready(now);
	}
	const { question, mode } = failed;
	const files = filesToAskAgain(now, failed);
	return mode === "guide" ? startsGuide(now, chosen, question, files, failed) : asks(withoutGuide(now, chosen), chosen, question, mode === "answer" ? undefined : mode, files);
}

function signedOutIn(message: Message): boolean {
	const view =
		message.kind === "asked" || message.kind === "guided" || message.kind === "checked"
			? message.view
			: message.kind === "review" && (message.message.kind === "started" || message.message.kind === "more" || message.message.kind === "graded" || message.message.kind === "added")
				? message.message.view
				: undefined;
	return view?.shown === "problem" && view.signedOut === true;
}

const leavesList: ReadonlySet<Message["kind"]> = new Set(["pick", "home", "chat", "unsaved-chat", "fresh", "tab", "search", "choose", "made"]);

function withClaudeSignedOut(now: Workspace, message: Message): Workspace {
	const ticket = message.kind === "review" && "ticket" in message.message ? message.message.ticket : undefined;
	return { ...now, claude: { state: "signed-out" }, review: ticket === undefined ? now.review : changeSessions(now.review, (session) => (session.ticket === ticket ? { ...session, signedOut: true } : session)) };
}

function apply(now: Workspace, message: Message): Step {
	const name = message.kind === "make" ? message.name.trim() : "";
	if (now.namesSent.includes(name)) {
		return { workspace: { ...now, refusedName: undefined } };
	}
	const namesSent = message.kind === "made" ? now.namesSent.slice(1) : name === "" ? now.namesSent : [...now.namesSent, name];
	const listOver = now.listOver && !leavesList.has(message.kind);
	const step = stepFor(namesSent === now.namesSent && listOver === now.listOver ? now : { ...now, namesSent, listOver }, message);
	const { asking } = step.workspace;
	const typed = draftOf(step.workspace, asking?.className).trim();
	const asksNow = now.asking === undefined && asking !== undefined && asking.mode !== "practice";
	const inBox = asking?.question === typed || ("question" in message && message.question === typed);
	return asksNow && inBox ? { ...step, workspace: withDraft(step.workspace, asking.className, "") } : step;
}

function stepFor(now: Workspace, message: Message): Step {
	const { chosen } = now;
	switch (message.kind) {
		case "pick":
			return picked(now, message.className);
		case "home": {
			const home: Step = { workspace: { ...now, chosen: undefined, reading: undefined, returnTo: undefined, viewing: undefined, palette: undefined, menu: undefined, modes: false, adding: undefined, making: false, tab: "ask" }, requests: [{ call: "readClock" }, { call: "reviewOverview" }] };
			return homeShown(home);
		}
		case "fold": {
			const { className } = message;
			const turned = { ...now, expanded: { ...now.expanded, [className]: now.expanded[className] !== true } };
			return now.lists[className] === undefined ? listing(turned, className) : { workspace: turned };
		}
		case "chat": {
			if (answerComing(now, message.className)) {
				return { workspace: now };
			}
			if (holdsUnsaved(now, message.className, message.conversation)) {
				return message.className === chosen ? { workspace: { ...now, tab: "ask", palette: undefined, menu: undefined, modes: false, adding: undefined, making: false } } : picked(now, message.className);
			}
			const into = { ...now, chosen: message.className, tab: "ask" as const, palette: undefined, modes: false, adding: undefined, making: false, expanded: message.className === chosen ? now.expanded : { ...now.expanded, [message.className]: true } };
			return update(into, { kind: "resume", conversation: message.conversation });
		}
		case "tab": {
			if (chosen === undefined) {
				return { workspace: now };
			}
			const moved = { ...now, tab: message.tab, palette: undefined, menu: undefined, modes: false, adding: undefined };
			if (message.tab === "review") {
				return { workspace: moved, requests: [{ call: "reviewOverview" }] };
			}
			if (message.tab !== "map") {
				return { workspace: moved };
			}
			const reloaded = mapping(moved, chosen);
			return { workspace: reloaded.workspace, requests: [...(reloaded.requests ?? []), ...wantedThumbnails(moved, chosen, chosenTopic(moved, chosen))] };
		}
		case "reviewTab": {
			const into = picked(now, message.className);
			const held = takenUpIn(now.review, message.className);
			const review = held.session?.phase === "done" ? { ...held, session: undefined } : held;
			return { workspace: { ...into.workspace, review, tab: "review" }, requests: [...(into.requests ?? []), { call: "reviewOverview" }] };
		}
		case "review":
			return withReview(now, message.message);
		case "mode": {
			if (chosen === undefined) {
				return { workspace: now };
			}
			const closed = { ...now, mode: message.mode, modes: false, adding: undefined, tab: "ask" as const };
			return { workspace: closed };
		}
		case "reveal": {
			const found = chosen === undefined ? undefined : talkOf(now, chosen).replies[message.reply]?.reply.example;
			if (chosen === undefined || found === null || found === undefined) {
				return { workspace: now };
			}
			const here = workedOf(now, chosen, message.reply);
			const revealed = message.all === true ? found.steps.length + 1 : Math.min(here.revealed + 1, found.steps.length + 1);
			return { workspace: withWorked(now, chosen, message.reply, { ...here, revealed }) };
		}
		case "workOut": {
			const found = chosen === undefined ? undefined : talkOf(now, chosen).replies[message.reply]?.reply.example;
			if (chosen === undefined || found === null || found === undefined) {
				return { workspace: now };
			}
			return { workspace: withWorked(now, chosen, message.reply, { ...workedOf(now, chosen, message.reply), trying: true }) };
		}
		case "tried":
			return { workspace: chosen === undefined ? now : withWorked(now, chosen, message.reply, { ...workedOf(now, chosen, message.reply), typed: message.answer }) };
		case "check": {
			const given = message.answer.trim();
			const { conversation, replies } = chosen === undefined ? { conversation: null, replies: [] } : talkOf(now, chosen);
			const said = replies[message.reply];
			if (chosen === undefined || conversation === null || said?.unsaved !== null || given === "") {
				return { workspace: now };
			}
			const here = workedOf(now, chosen, message.reply);
			if (here.attempt !== undefined && here.attempt.view === undefined) {
				return { workspace: now };
			}
			if (changing(now, chosen)) {
				return waitForClass(now);
			}
			return {
				workspace: withDraft(withWorked(now, chosen, message.reply, { ...here, typed: message.answer, attempt: { view: undefined, given: message.answer } }), workedKey(chosen, conversation, said.savedIndex), message.answer),
				requests: [{ call: "checkAnswer", className: chosen, conversation, reply: said.savedIndex + 1, answer: given }],
			};
		}
		case "checked": {
			const key = workedKey(message.className, message.conversation, message.reply);
			const here = now.worked[key];
			if (here?.attempt === undefined) {
				return { workspace: now };
			}
			const { view } = message;
			const graded = view.shown === "checked" && (view.verdict === "correct" || here.typed === here.attempt.given);
			return { workspace: { ...(graded ? withDraft(now, key, "") : now), worked: { ...now.worked, [key]: { ...here, attempt: { ...here.attempt, view } } } } };
		}
		case "practice": {
			const { conversation, replies } = chosen === undefined ? { conversation: null, replies: [] } : talkOf(now, chosen);
			const question = replies[message.reply]?.reply;
			if (chosen === undefined || conversation === null || question === undefined || question.example === null || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			return asks(now, chosen, question.understoodAs ?? question.question, "practice");
		}
		case "showPage":
			return chosen === undefined ? { workspace: now } : reader(now, chosen, -1, message.citation, now.tab);
		case "sidebar":
			if (now.tight) {
				return { workspace: { ...now, listOver: !sidebarShown(now), making: false, renaming: namingInSidebar(now) ? undefined : now.renaming } };
			}
			return now.narrow && openBeside(now) !== undefined ? withSidebarHidden(withNothingBeside(now), false) : withSidebarHidden(now, now.frame.sidebarHidden !== true);
		case "narrow":
			return { workspace: message.narrow === now.narrow ? now : { ...now, narrow: message.narrow } };
		case "tight":
			return { workspace: message.tight === now.tight ? now : { ...(message.typing === true ? withNothingBeside(now) : now), tight: message.tight, listOver: false } };
		case "list-away":
			return { workspace: now.listOver ? { ...now, listOver: false } : now };
		case "resize":
			return { workspace: { ...now, frame: { ...now.frame, [message.edge]: withinLimits(message.edge, message.width) } } };
		case "resized":
			return { workspace: now, requests: [{ call: "setFrame", frame: now.frame }] };
		case "making": {
			const named = { ...now, making: message.open, palette: undefined, menu: undefined, refusedName: undefined };
			const step = message.open ? withSidebarHidden(named, false) : { workspace: named };
			return message.open ? joined(step, openedAgain(step.workspace)) : step;
		}
		case "make": {
			const name = message.name.trim();
			const flushed = commitPending(now, ({ target }) => target.kind === "class" && target.name.toLowerCase() === name.toLowerCase());
			const cleared = { ...flushed.workspace, refusedName: undefined };
			return name === "" ? { workspace: cleared } : { workspace: cleared, requests: [...(flushed.requests ?? []), { call: "addClass", name }] };
		}
		case "add": {
			if (chosen === undefined || now.choosing !== undefined) {
				return { workspace: now };
			}
			const batch = now.batch + 1;
			return { workspace: { ...now, batch, choosing: { className: chosen, batch }, palette: undefined, adding: undefined }, requests: [{ call: "chooseFiles" }] };
		}
		case "addHere": {
			const added = update(now, { kind: "add" });
			const { choosing } = added.workspace;
			return choosing === undefined || choosing === now.choosing ? added : { ...added, workspace: { ...added.workspace, choosing: { ...choosing, under: { reply: message.reply, question: message.question } } } };
		}
		case "chose": {
			const { choosing } = now;
			if (choosing === undefined) {
				return { workspace: now };
			}
			const chosenNow = { ...now, choosing: undefined };
			if (message.paths.length === 0) {
				return { workspace: chosenNow };
			}
			const { className, batch, under } = choosing;
			const stays = under !== undefined || now.chosen !== className || asksForFiles(now, className);
			const step = queued(dropMessageGone(chosenNow), { className, batch, paths: message.paths });
			const taken = step.workspace.queue.some((each) => each.batch === batch);
			return { ...step, workspace: { ...step.workspace, tab: stays ? now.tab : "files", addedFrom: taken && under !== undefined ? { batch, ...under } : now.addedFrom } };
		}
		case "guideStart": {
			const question = message.question.trim();
			if (chosen === undefined || question === "" || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			return guiding(now, chosen) ? guidedAlready(now) : startsGuide(now, chosen, question, aimedFiles(now, chosen), message);
		}
		case "say": {
			const text = message.text.trim();
			const current = chosen === undefined ? undefined : guideHere(now, chosen);
			if (chosen === undefined || current === undefined || text === "" || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			return guideStep(now, current, { said: text }, "next");
		}
		case "guideHow": {
			const current = chosen === undefined ? undefined : guideHere(now, chosen);
			if (chosen === undefined || current === undefined || current.how === message.how) {
				return { workspace: now };
			}
			return { workspace: withGuide(now, { ...current, how: message.how }) };
		}
		case "guideTyped": {
			const current = chosen === undefined ? undefined : guideHere(now, chosen);
			if (chosen === undefined || current === undefined || current.typed === message.text) {
				return { workspace: now };
			}
			return { workspace: withGuide(now, { ...current, typed: message.text }) };
		}
		case "guideSources": {
			const current = chosen === undefined ? undefined : guideHere(now, chosen);
			if (chosen === undefined || current === undefined) {
				return { workspace: now };
			}
			return { workspace: withGuide(now, { ...current, sourcesOpen: !current.sourcesOpen }) };
		}
		case "anotherHint": {
			const current = chosen === undefined ? undefined : guideHere(now, chosen);
			if (chosen === undefined || current === undefined || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			return guideStep(now, current, { said: null }, "hint");
		}
		case "explain": {
			const current = chosen === undefined ? undefined : guideHere(now, chosen);
			if (chosen === undefined || current === undefined || !triedOnce(current) || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			const files = filesOf(now, chosen).filter((file) => current.files?.includes(file.id) === true);
			const closed: Workspace = { ...withoutGuide(now, chosen), aimed: { ...now.aimed, [chosen]: files.map((file) => file.id) } };
			const answerShown = talkOf(now, chosen).replies.some(({ reply }) => (reply.understoodAs ?? reply.question) === current.question);
			return current.fromAnswer && answerShown ? { workspace: closed } : plainAsk(closed, chosen, current.question);
		}
		case "stopGuide":
			return chosen === undefined || guideHere(now, chosen) === undefined || guideLoading(now, chosen) ? { workspace: now } : { workspace: withoutGuide(now, chosen) };
		case "guided":
			return guided(now, message.view);
		case "ask": {
			const question = message.question.trim();
			if (chosen === undefined || question === "" || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			if (guiding(now, chosen)) {
				const opened = fresh(now, chosen);
				return joined(opened, plainAsk(opened.workspace, chosen, question));
			}
			return plainAsk(withoutGuide(now, chosen), chosen, question);
		}
		case "reask": {
			if (chosen === undefined || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			if (guiding(now, chosen)) {
				return guidedAlready(now);
			}
			return now.mode === "guide" ? apply(now, { kind: "guideStart", question: message.understoodAs ?? message.question }) : plainAsk(withoutGuide(now, chosen), chosen, message.question);
		}
		case "answerInstead": {
			const refused = chosen === undefined ? undefined : talkOf(now, chosen).replies[message.reply];
			const files = chosen === undefined || refused === undefined ? undefined : filesToAnswerFrom(now, chosen, refused);
			if (chosen === undefined || refused === undefined || files === undefined || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			if (guiding(now, chosen)) {
				return guidedAlready(now);
			}
			return asks(withoutGuide(now, chosen), chosen, refused.reply.understoodAs ?? refused.reply.question, undefined, files);
		}
		case "send": {
			const question = message.question.trim();
			if (chosen !== undefined && question !== "" && changing(now, chosen)) {
				return waitForClass(now);
			}
			if (chosen === undefined || question === "" || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			const guide = guideHere(now, chosen);
			const sent = guide?.step !== undefined ? guideStep(now, guide, { said: question, fromBox: true }, "next") : now.mode === "guide" ? apply(now, { kind: "guideStart", question, followUp: true }) : plainAsk(guide?.failed === undefined ? now : withoutGuide(now, chosen), chosen, question);
			return sent.workspace === now ? sent : { ...sent, workspace: withDraft(sent.workspace, chosen, "") };
		}
		case "draft": {
			if (chosen === undefined) {
				return { workspace: now };
			}
			const { waiting, leftByQuit } = now;
			const before = draftOf(now, chosen);
			const inBox = waiting?.className === chosen && now.unseen === undefined;
			const typedOver = inBox && sharesWord(before, waiting.question) && !sharesWord(message.question, waiting.question);
			const givenUp = inBox && (typedOver || message.question.trim() === "");
			const drafted =
				message.question === before
					? now
					: { ...withWords(now, chosen, message.question), ...(givenUp ? { waiting: undefined, unseen: undefined } : {}), leftByQuit: typedOver ? undefined : leftByQuit };
			return hearing(now) ? { workspace: { ...drafted, voice: undefined }, requests: stopsListening(now) } : { workspace: drafted };
		}
		case "fresh": {
			const className = message.className ?? chosen;
			if (className === undefined || answerComing(now, className)) {
				return { workspace: now };
			}
			return fresh(now, className);
		}
		case "unsaved-chat": {
			const { className, newChat } = message;
			if (answerComing(now, className) || ![...now.failedAsks, ...now.guides].some((each) => each.className === className && each.newChat === newChat)) {
				return { workspace: now };
			}
			const open = talkOf(now, className);
			if (open.conversation === null && open.newChat === newChat) {
				return picked(now, className);
			}
			const { workspace, requests = [] } = picked(closedFor(now, className, "fresh"), className);
			return { workspace: { ...workspace, talks: { ...workspace.talks, [className]: { ...newConversation, newChat } } }, requests };
		}
		case "resume": {
			if (chosen === undefined || answerComing(now, chosen)) {
				return { workspace: now };
			}
			return loadConversation(closedFor(now, chosen, message.conversation), chosen, message.conversation);
		}
		case "open": {
			if (chosen === undefined) {
				return { workspace: now };
			}
			const unfolded = unfoldedGuide(foldedSources(now, chosen, message.reply, true), chosen, message.reply, message.citation);
			return reader(unfolded, chosen, message.reply, message.citation, now.tab === "map" ? "map" : "ask");
		}
		case "sources": {
			if (chosen === undefined) {
				return { workspace: now };
			}
			const said = talkOf(now, chosen).replies[message.reply];
			return said === undefined ? { workspace: now } : { workspace: foldedSources(now, chosen, message.reply, said.sourcesOpen !== true) };
		}
		case "gaps":
			return { workspace: chosen === undefined ? now : withSaid(now, chosen, message.reply, (said) => ({ ...said, gapsOpen: said.gapsOpen !== true })) };
		case "back": {
			const { reading } = now;
			if (reading === undefined) {
				return { workspace: now };
			}
			const { className, conversation, reply, citation } = reading;
			const returnTo = { className, conversation, reply, citation };
			return { workspace: { ...now, chosen: className, reading: undefined, returnTo } };
		}
		case "chooserFailed":
			return toasted({ ...now, choosing: undefined }, "Fathom couldn’t open the file picker. Try again, or drag your files into the window.");
		case "stepPage":
			return turnedTo(now, (page) => page + message.by);
		case "goToPage":
			return turnedTo(now, () => message.page);
		case "drew": {
			const { reading } = now;
			const { view } = message;
			const told = view.shown === "stopped" ? { ...now, trouble: view.message } : now;
			if (reading?.source?.shown !== "source" || reading.className !== message.className || reading.citation.passageId !== message.passageId) {
				return { workspace: told };
			}
			const drawing = reading.drawing.filter((page) => page !== message.page);
			if (view.shown === "stopped") {
				return { workspace: { ...told, reading: { ...reading, drawing } } };
			}
			const drawn = { ...reading.drawn, [message.page]: view.shown === "picture" ? view.picture : view.message };
			return { workspace: { ...now, reading: { ...reading, drawn, drawing } } };
		}
		case "copyQuote": {
			const { reading } = now;
			return reading?.source?.shown === "source" ? { workspace: now, requests: [{ call: "copy", text: citedWords(reading.source.marked), reply: -1 }] } : { workspace: now };
		}
		case "preview": {
			const { reading } = now;
			return reading?.source?.shown === "source" ? { workspace: now, requests: [{ call: "openInPreview", className: reading.className, passageId: reading.citation.passageId, page: reading.page }] } : { workspace: now };
		}
		case "previewed": {
			const { reading } = now;
			if (message.view.shown !== "done") {
				return troubled(now, message.view);
			}
			if (reading?.source?.shown !== "source" || reading.className !== message.className || reading.citation.passageId !== message.passageId) {
				return { workspace: now };
			}
			return { workspace: { ...now, reading: { ...reading, opened: message.page } } };
		}
		case "modes":
			return message.open === now.modes ? { workspace: now } : { workspace: { ...now, modes: message.open, adding: undefined } };
		case "adding":
			return message.open === now.adding ? { workspace: now } : { workspace: { ...now, adding: message.open, modes: false } };
		case "aim": {
			const held = now.aimed[message.className] ?? [];
			const aimed = { ...now.aimed, [message.className]: held.includes(message.id) ? held.filter((id) => id !== message.id) : [...held, message.id] };
			return { workspace: { ...now, aimed, adding: now.adding === "files" ? "files" : undefined } };
		}
		case "hint": {
			if (chosen === undefined) {
				return { workspace: now };
			}
			const count = hintsFor(now, chosen).length;
			return count < 2 ? { workspace: now } : { workspace: { ...now, hint: (now.hint + message.step + count) % count } };
		}
		case "search":
			if (message.open) {
				return listMissing({ ...now, palette: now.palette ?? { query: "", selected: 0 }, menu: undefined, modes: false, adding: undefined, making: false });
			}
			return now.palette === undefined ? { workspace: now } : { workspace: { ...now, palette: undefined } };
		case "typed":
			return now.palette === undefined ? { workspace: now } : { workspace: { ...now, palette: { query: message.query, selected: message.query.trim().endsWith("?") ? undefined : 0 } } };
		case "move": {
			if (now.palette === undefined) {
				return { workspace: now };
			}
			const count = paletteResults(now).length;
			const from = paletteSelected(now);
			const selected = count === 0 ? 0 : from === -1 ? (message.step > 0 ? 0 : count - 1) : (from + message.step + count) % count;
			return { workspace: { ...now, palette: { ...now.palette, selected } } };
		}
		case "choose": {
			if (now.palette === undefined) {
				return { workspace: now };
			}
			const results = paletteResults(now);
			const chosenItem = results[message.at ?? paletteSelected(now)];
			const closed = { ...now, palette: undefined };
			return chosenItem === undefined ? { workspace: results.length === 0 && whyNotAsked(now) === undefined ? closed : now } : update(closed, chosenItem.message);
		}
		case "askIn": {
			const { className, question } = message;
			if (question.trim() === "") {
				return className === chosen ? update(now, { kind: "tab", tab: "ask" }) : picked(now, className);
			}
			const into = className === chosen ? { workspace: { ...now, tab: "ask" as const, modes: false, adding: undefined } } : picked(now, className);
			const asked = update(into.workspace, { kind: "ask", question });
			return { workspace: asked.workspace, requests: [...(into.requests ?? []), ...(asked.requests ?? [])] };
		}
		case "fromTopic": {
			const placed = chosen === undefined ? undefined : chosenTopic(now, chosen);
			if (chosen === undefined || placed === undefined) {
				return { workspace: now };
			}
			if (message.mode === "guide") {
				const held = guidingOn(now, chosen, placed);
				if (held !== undefined) {
					const onAsk: Workspace = { ...now, mode: "guide", modes: false, adding: undefined, tab: "ask" };
					return held.id === guideHere(now, chosen)?.id ? { workspace: onAsk } : apply(onAsk, toGuide(held));
				}
				if (cannotAsk(now, chosen)) {
					return { workspace: now };
				}
				const opened: Step = guiding(now, chosen) ? fresh(now, chosen) : { workspace: now };
				return joined(opened, apply({ ...opened.workspace, mode: "guide" }, { kind: "guideStart", question: topicQuestion(placed) }));
			}
			if (busy(now.review.session)) {
				return { workspace: now };
			}
			const reviewing = apply({ ...now, topics: { ...now.topics, [chosen]: placed.topic.id } }, { kind: "tab", tab: "review" });
			const underway = [now.review.session, ...now.review.aside].find((held) => {
				const scope = held?.topic?.scope;
				return (
					held?.className === chosen &&
					!held.currentFileDeleted &&
					held.phase !== "done" &&
					held.phase !== "failed" &&
					scope !== undefined &&
					(scope.documentId === undefined ? scope.file === placed.file.filename : scope.documentId === placed.file.documentId) &&
					scope.firstPage === placed.topic.firstPage &&
					scope.lastPage === placed.topic.lastPage
				);
			});
			if (underway !== undefined) {
				return { ...reviewing, workspace: { ...reviewing.workspace, review: takenUp(reviewing.workspace.review, underway) } };
			}
			const begun = withReview(reviewing.workspace, { kind: "begin", className: chosen, topic: quizTopic(placed) });
			return { workspace: begun.workspace, requests: [...(reviewing.requests ?? []), ...(begun.requests ?? [])] };
		}
		case "copy": {
			const reply = chosen === undefined ? undefined : talkOf(now, chosen).replies[message.reply]?.reply;
			return reply === undefined || !copyable(reply) ? { workspace: now } : { workspace: now, requests: [{ call: "copy", text: copyText(reply), reply: message.reply }] };
		}
		case "copied":
			if (!message.ok) {
				return { workspace: { ...now, trouble: now.trouble ?? copyFailed } };
			}
			return chosen === undefined ? { workspace: now } : { workspace: { ...now, trouble: now.trouble === copyFailed ? undefined : now.trouble, copied: { className: chosen, conversation: talkOf(now, chosen).conversation, reply: message.reply } } };
		case "uncopy":
			return now.copied === undefined ? { workspace: now } : { workspace: { ...now, copied: undefined } };
		case "look":
			return { workspace: now, requests: [{ call: "setLook", choice: message.choice }] };
		case "looked":
			return { workspace: { ...now, look: message.view.choice, shown: message.view.shown } };
		case "lookSeen":
			return message.look === now.shown ? { workspace: now } : { workspace: { ...now, shown: message.look } };
		case "command": {
			const next = commandMessage(message.command);
			return next === undefined ? { workspace: now } : update(apply(now, { kind: "menu-close" }).workspace, next);
		}
		case "status":
			return checked(now, message.view);
		case "recheck":
			return now.checking ? { workspace: now } : { workspace: { ...now, checking: true }, requests: [{ call: "status" }] };
		case "openAgain":
			return openedAgain(now);
		case "focused": {
			const step = openedAgain(now);
			return now.claude === undefined || now.claude.state === "unused" || now.checking || signingIn(now) ? step : joined(step, { workspace: { ...step.workspace, checking: true }, requests: [{ call: "status" }] });
		}
		case "signIn":
			return signingIn(now) ? { workspace: now } : { workspace: { ...now, signIn: "running" }, requests: [{ call: "signIn" }] };
		case "signInAgain":
			return now.signIn === "running" ? { workspace: now, requests: [{ call: "signInAgain" }] } : { workspace: now };
		case "cancelSignIn":
			return now.signIn === "running" ? { workspace: now, requests: [{ call: "cancelSignIn" }] } : { workspace: now };
		case "signInEnded":
			return signInEnded(now, message.end);
		case "askAgain":
			return askAgain(now, message.id);
		case "removeFailed":
			return { workspace: removedFailed(now, message.id) };
		case "kept":
			return broughtBack(now, message.question);
		case "questionProblem": {
			const text = {
				save: "Fathom couldn’t save this question for next time. Keep the window open until the answer arrives.",
				clear: "Fathom couldn’t clear the saved question. It may appear again next time.",
				draft: Object.values(now.drafts).some((draft) => draft.trim() !== "")
					? "Fathom couldn’t save the words you have not sent for next time. Send them or copy them before you close Fathom."
					: "Fathom couldn’t clear the words you sent or erased. They may be back in the message box next time.",
				drafts: "Fathom couldn’t open the unsent questions from last time.",
				restore: "Fathom couldn’t check for an unanswered question from last time.",
			}[message.action];
			return toasted(now, text);
		}
		case "classes": {
			if (message.ticket !== undefined && message.ticket !== now.classTicket) {
				return { workspace: now };
			}
			const listed = listedAfterImport({ ...now, openingAgain: false }, message.view);
			if (message.view.shown !== "classes") {
				return listFailed({ ...listed, homeProgress: "stale" }, message.view);
			}
			const { classes } = message.view;
			const gone = now.classes?.shown === "classes" ? [] : Object.keys(now.drafts).filter((key) => !classes.some(({ name, files }) => key.split("\u0000")[0] === name && (!key.startsWith(`${name}\u0000?`) || files.some((file) => isAbout(key, name, file.id)))));
			const workspace: Workspace = { ...gone.reduce((left, name) => withDraft(left, name, ""), listed), classes: message.view, homeProgress: now.homeProgress === "refreshing" ? "current" : now.homeProgress };
			return now.classes?.shown !== "classes" ? { workspace, requests: [{ call: "reviewOverview" }] } : { workspace };
		}
		case "launch": {
			if (now.begun || now.classes?.shown !== "classes") {
				return { workspace: now };
			}
			const step = listMissing({ ...now, begun: true });
			return { workspace: unfolded(step.workspace), requests: [{ call: "keptQuestion" }, { call: "leftImport" }, ...(step.requests ?? [])] };
		}
		case "made": {
			const { view } = message;
			if (view.shown === "problem") {
				return now.making ? { workspace: { ...now, refusedName: view.message } } : toasted(now, view.message);
			}
			if (view.shown === "stopped") {
				return { workspace: { ...now, trouble: view.message } };
			}
			const made: Workspace = { ...listedAfterImport(now, view.classes), classTicket: now.classTicket + 1, homeProgress: now.homeProgress === "refreshing" || view.classes.shown !== "classes" ? "stale" : now.homeProgress };
			if (view.classes.shown === "classes") {
				const listed = { ...made, classes: view.classes };
				const into: Step = chosen !== undefined && !now.making ? { workspace: listed } : picked(listed, view.name);
				return { workspace: into.workspace, requests: [...(into.requests ?? []), { call: "reviewOverview" }] };
			}
			const held = now.classes?.shown === "classes" ? { ...now.classes, classes: [...now.classes.classes, { name: view.name, pair: view.pair, files: [], pagesCited: 0 }] } : now.classes;
			const failed = listFailed({ ...made, classes: held }, view.classes);
			return joined(failed, picked(failed.workspace, view.name));
		}
		case "leftImport":
			return leftByQuit(now, message.left);
		case "progress": {
			const { progress } = message;
			if (!importsOf(now).some((each) => each.batch === progress.batch)) {
				return { workspace: now };
			}
			const stepped = (each: Importing): Importing => (each.batch === progress.batch ? { ...each, steps: withProgress(each.steps, progress) } : each);
			return { workspace: { ...now, importing: now.importing && stepped(now.importing), imported: now.imported.map(stepped) } };
		}
		case "imported": {
			const { importing } = now;
			if (importing === undefined) {
				return { workspace: now };
			}
			const again = missingAgain(now);
			const tab = asksForFiles(now, importing.className) && !allAdded(importing.steps, message.view) ? "files" : now.tab;
			const tutorGone = message.view.shown === "stopped";
			const ended: Workspace = {
				...again.workspace,
				tab,
				stopping: false,
				importing: { ...importing, result: message.view, listing: true },
				queue: tutorGone ? [] : now.queue,
				imported: tutorGone ? [...now.imported, ...now.queue.map((each) => notBegun(each, message.view))] : now.imported,
			};
			const stop: Step = now.stopping ? stopSays(ended) : { workspace: ended };
			const refreshed = joined(stop, classList(stop.workspace));
			const listed = { ...refreshed, requests: [...(refreshed.requests ?? []), ...(again.requests ?? [])] };
			const told = stop.workspace === ended ? joined(listed, sayRefused(listed.workspace, importing, message.view)) : listed;
			return now.maps[importing.className] === undefined ? told : joined(told, mapping(told.workspace, importing.className));
		}
		case "stage":
			return now.asking === undefined ? { workspace: now } : { workspace: { ...now, asking: { ...now.asking, stage: message.stage, begun: true } } };
		case "late":
			return now.asking === undefined ? { workspace: now } : { workspace: { ...now, asking: { ...now.asking, late: true } } };
		case "asked":
			return answered(now, message.view);
		case "source":
			return { workspace: opened(peeked(now, message.view), message.view) };
		case "peeked":
			return { workspace: peeked(now, message.view) };
		case "listed": {
			const { className, ticket, view } = message;
			if (now.lists[className]?.newest !== ticket) {
				return { workspace: now };
			}
			if (view.shown !== "conversations" && now.lists[className].view?.shown === "conversations") {
				return troubled(now, view);
			}
			const listed = { ...now, lists: { ...now.lists, [className]: { newest: ticket, view } } };
			if (view.shown !== "conversations" || now.lists[className].view?.shown === "conversations") {
				return { workspace: unfolded(listed) };
			}
			const elsewhere = Object.keys(now.drafts).filter((key) => key === className || !key.startsWith(`${className}\u0000`) || key.startsWith(`${className}\u0000?`) || view.conversations.some((each) => key.startsWith(`${chatWords(className, each.number)}\u0000`)));
			return { workspace: unfolded(elsewhere.length === Object.keys(now.drafts).length ? listed : { ...listed, drafts: Object.fromEntries(elsewhere.map((key) => [key, now.drafts[key] ?? ""])) }) };
		}
		case "shown":
			return shown(now, message.className, message.ticket, message.view);
		case "mapped": {
			const { className, ticket, view } = message;
			if (now.maps[className]?.newest !== ticket) {
				return { workspace: now };
			}
			if (view.shown !== "map" && now.maps[className].view?.shown === "map") {
				return troubled(now, view);
			}
			const loaded = { ...now, topics: selectionAfterMap(now, className, view), maps: { ...now.maps, [className]: { newest: ticket, view } } };
			return { workspace: loaded, requests: loaded.tab === "map" && loaded.chosen === className ? wantedThumbnails(loaded, className, chosenTopic(loaded, className)) : [] };
		}
		case "thumbed": {
			const { view } = message;
			if (view.shown !== "thumbnails") {
				return { workspace: now };
			}
			const thumbs = { ...now.thumbs };
			for (const each of view.thumbnails) {
				thumbs[thumbKey(view.className, view.file, each.page, view.documentId)] = each;
			}
			return { workspace: { ...now, thumbs } };
		}
		case "topic": {
			if (chosen === undefined) {
				return { workspace: now };
			}
			const moved = { ...sidebarRenameClosed(now), topics: { ...now.topics, [chosen]: message.id }, topicShut: { ...now.topicShut, [chosen]: false }, reading: undefined, returnTo: undefined, making: false };
			return { workspace: moved, requests: wantedThumbnails(moved, chosen, chosenTopic(moved, chosen)) };
		}
		case "topic-shut":
			return { workspace: chosen === undefined ? now : { ...now, topicShut: { ...now.topicShut, [chosen]: true } } };
		case "sits": {
			const reply = chosen === undefined ? undefined : talkOf(now, chosen).replies[message.reply]?.reply;
			const placed = chosen === undefined || reply === undefined ? undefined : sitsAt(now, chosen, reply);
			if (chosen === undefined || placed === undefined) {
				return { workspace: now };
			}
			const moved: Workspace = { ...sidebarRenameClosed(now), tab: "map", topics: { ...now.topics, [chosen]: placed.topic.id }, topicShut: { ...now.topicShut, [chosen]: false }, reading: undefined, returnTo: undefined, palette: undefined, modes: false, adding: undefined };
			return { workspace: moved, requests: wantedThumbnails(moved, chosen, placed) };
		}
		case "openPage": {
			const { file, unit, page, passage } = message;
			return update(now, { kind: "open", reply: -1, citation: { number: 0, passageId: passage, file, unit, pageOrSlide: page } });
		}
		case "stopped":
			return { workspace: { ...now, trouble: message.message } };
		case "listen":
			if (chosen === undefined || (cannotAsk(now, chosen) && !listeningNow(now))) {
				return { workspace: now };
			}
			return listeningNow(now)
				? { workspace: { ...now, voice: { phase: "finishing" } }, requests: [{ call: "stopListening" }] }
				: { workspace: { ...now, voice: { phase: "starting" }, modes: false, adding: undefined }, requests: [{ call: "startListening" }] };
		case "unlisten":
			return listeningNow(now) ? { workspace: { ...now, voice: { phase: "finishing" } }, requests: [{ call: "stopListening" }] } : { workspace: now };
		case "heard":
			return { workspace: heard(now, message.heard) };
		case "listeningEnded":
			return { workspace: now.voice?.phase === "finishing" ? { ...now, voice: undefined } : now };
		case "clock": {
			const ticked = { ...now, clock: message.clock };
			const newDay = now.clock !== undefined && new Date(now.clock.at).toDateString() !== new Date(message.clock.at).toDateString();
			if (!newDay || now.classes?.shown !== "classes") {
				return { workspace: ticked };
			}
			const review = changeSessions(now.review, (session) => (session.phase === "done" ? undefined : session));
			return { workspace: { ...ticked, review }, requests: [{ call: "reviewOverview" }] };
		}
		case "menu":
			return { workspace: { ...now, menu: { target: message.target, x: message.x, y: message.y, moving: false }, palette: undefined, modes: false, adding: undefined } };
		case "menu-close":
			return now.menu === undefined ? { workspace: now } : { workspace: { ...now, menu: undefined } };
		case "menu-move":
			return now.menu === undefined ? { workspace: now } : { workspace: { ...now, menu: { ...now.menu, moving: true } } };
		case "rename-start": {
			const { target } = message;
			if (busyWith(now, owner(target))) {
				return waitForClass(now);
			}
			const named: Workspace = { ...now, menu: undefined, renaming: { target, refused: undefined, sendable: true }, expanded: target.kind === "chat" ? { ...now.expanded, [target.className]: true } : now.expanded };
			return namingInSidebar(named) ? withSidebarHidden(named, false) : { workspace: named };
		}
		case "rename-cancel":
			return now.renaming === undefined ? { workspace: now } : { workspace: { ...now, renaming: undefined } };
		case "rename": {
			const { renaming } = now;
			if (renaming === undefined) {
				return { workspace: now };
			}
			const next = message.name.trim();
			const { target } = renaming;
			if (next === "" || next === nameOf(now, target)) {
				return { workspace: { ...now, renaming: undefined } };
			}
			if (target.kind === "class" && renaming.sendable !== true) {
				return { workspace: now };
			}
			if (busyWith(now, owner(target))) {
				return waitForClass(now);
			}
			if (target.kind === "class") {
				const taken = (held: Pending): boolean => held.target.kind === "class" && held.target.name.toLowerCase() === next.toLowerCase();
				const flushed = commitPending(now, (held) => taken(held) || (busyAnywhere(now) && owner(held.target) === target.name));
				const sent = changeSent({ ...flushed.workspace, renaming: { target, refused: undefined } }, { renamed: target.name }, "The new name is saved as soon as Fathom finishes what it is doing.");
				return joined(sent, { workspace: sent.workspace, requests: [...(flushed.requests ?? []), { call: "renameClass", name: target.name, to: next }] });
			}
			if (target.kind === "file") {
				const wanted = withoutEnding(next) === next ? next + target.filename.slice(withoutEnding(target.filename).length) : next;
				const flushed = commitPending(now, ({ target: held }) => held.kind === "file" && held.className === target.className && asRead(held.filename) === asRead(wanted));
				return { workspace: { ...flushed.workspace, renaming: { target, refused: undefined } }, requests: [...(flushed.requests ?? []), { call: "renameFile", className: target.className, fileId: target.id, name: next }] };
			}
			return {
				workspace: { ...sentTitle(now, target.className, target.conversation, next), renaming: undefined },
				requests: [{ call: "renameConversation", className: target.className, conversation: target.conversation, name: next }],
			};
		}
		case "renamed-class": {
			const { view, name: from } = message;
			const answered = changeAnswered(now, (change) => "renamed" in change && change.renamed === from);
			if (view.shown === "stopped") {
				return { workspace: { ...answered, trouble: view.message } };
			}
			if (view.shown === "problem") {
				return answered.renaming?.target.kind === "class" && answered.renaming.target.name === from
					? { workspace: { ...answered, renaming: { ...answered.renaming, refused: view.message, sendable: true } } }
					: toasted(answered, view.message);
			}
			const renamed = remapped({ ...answered, renaming: undefined }, from, view.name);
			const classes = renamed.classes?.shown === "classes" ? { ...renamed.classes, classes: renamed.classes.classes.map((each) => (each.name === from ? { ...each, name: view.name } : each)) } : renamed.classes;
			const step = listMissing({ ...renamed, classes });
			const map = renamed.maps[view.name];
			const refreshMap = (renamed.tab === "map" && renamed.chosen === view.name) || (from !== view.name && map !== undefined && map.view === undefined);
			const mapped = refreshMap ? joined(step, mapping(step.workspace, view.name)) : step;
			const retried = readsAfterRename(mapped, from, view.name);
			return joined(retried, classList(retried.workspace));
		}
		case "renamed-chat": {
			const { view, className } = message;
			if (view.shown === "stopped") {
				return { workspace: { ...now, trouble: view.message } };
			}
			if (view.shown === "problem") {
				const { [className]: withUnsavedTitle, ...others } = now.lists;
				const lists = withUnsavedTitle === undefined ? others : { ...others, [className]: { ...withUnsavedTitle, view: undefined } };
				const told = toasted({ ...now, lists }, view.message);
				return joined(told, listing(told.workspace, className));
			}
			return { workspace: now };
		}
		case "renamed-file": {
			const { view, className, id } = message;
			const renamingThis = now.renaming?.target.kind === "file" && now.renaming.target.id === id && now.renaming.target.className === className;
			if (view.shown === "stopped") {
				return { workspace: { ...now, trouble: view.message } };
			}
			if (view.shown === "problem") {
				return renamingThis && now.renaming !== undefined ? { workspace: { ...now, renaming: { ...now.renaming, refused: view.message } } } : toasted(now, view.message);
			}
			const known = renamedFile(now, className, id, view.name);
			const classes = now.classes?.shown === "classes" ? { ...now.classes, classes: now.classes.classes.map((each) => (each.name === className ? { ...each, files: each.files.map((file) => (file.id === id ? { ...file, filename: view.name } : file)) } : each)) } : now.classes;
			const viewing = now.viewing?.id === id && now.viewing.className === className ? { ...now.viewing, file: view.name } : now.viewing;
			return classList({ ...known, classes, viewing, renaming: renamingThis ? undefined : now.renaming });
		}
		case "remove":
			return removing(now, message.target);
		case "undo": {
			const toast = noticesOf(now).find((each) => each.id === (message.id ?? now.toast?.id));
			return toast === undefined || !canUndo(now, toast) ? { workspace: now } : undone(now, toast);
		}
		case "attend":
			return attended(now, message.on);
		case "expired":
			return expired(now, message.id);
		case "closing": {
			const { workspace, requests = [] } = commitPending(now);
			const deleted = workspace.pending.flatMap(({ target, committing }) => (committing ? [target] : []));
			return { workspace: deleted.reduce((left, target) => (target.kind === "class" ? forgotten(left, target.name) : target.kind === "chat" ? questionForgotten(left, target) : left), workspace), requests };
		}
		case "removed": {
			const held = now.pending.find((each) => each.id === message.id);
			if (held === undefined) {
				return { workspace: now };
			}
			const rest = { ...now, pending: now.pending.filter((each) => each !== held) };
			if (message.view.shown === "stopped") {
				return withTopicPages({ workspace: { ...rest, trouble: message.view.message } });
			}
			if (message.view.shown === "problem") {
				return withTopicPages(toasted(rest, message.view.message));
			}
			const gone = without(rest, held.target);
			if (held.target.kind === "chat") {
				return progressChanged(listing(gone, held.target.className));
			}
			const listed = classList(gone);
			const className = owner(held.target);
			return gone.maps[className] === undefined ? listed : joined(listed, mapping(listed.workspace, className));
		}
		case "move-chat": {
			const { className, conversation, to } = message;
			if (className === to) {
				return { workspace: { ...now, menu: undefined } };
			}
			if (busyWith(now, className) || busyWith(now, to)) {
				return waitForClass(now);
			}
			const sent = changeSent({ ...now, menu: undefined }, { moved: conversation, from: className, to }, "This chat moves as soon as Fathom finishes what it is doing.");
			return joined(sent, { workspace: sent.workspace, requests: [{ call: "moveConversation", className, conversation, to, undoing: false }] });
		}
		case "moved":
			return moved(now, message);
		case "open-file": {
			if (message.className !== undefined && message.className !== chosen) {
				const into = picked(now, message.className);
				return joined(into, apply(into.workspace, { kind: "open-file", id: message.id, ...(message.page === undefined ? {} : { page: message.page }) }));
			}
			if (chosen === undefined) {
				return { workspace: now };
			}
			const file = filesOf(now, chosen).find((each) => each.id === message.id);
			if (file === undefined) {
				return { workspace: now };
			}
			if (now.tab !== "files") {
				return apply(apply(now, { kind: "tab", tab: "files" }).workspace, message);
			}
			const page = pageWithin(message.page ?? now.lastPages[file.id] ?? 1, file.pageCount);
			return readFilePage({ ...sidebarRenameClosed(now), menu: undefined, making: false }, { className: chosen, id: file.id, file: file.filename, unit: file.unit, page, pageCount: file.pageCount });
		}
		case "close-file":
			return now.viewing === undefined ? { workspace: now } : { workspace: { ...now, viewing: undefined } };
		case "paged": {
			const { viewing } = now;
			const { ticket, view } = message;
			if (viewing?.ticket === ticket && viewing.asked !== viewing.page) {
				return readFilePage(now, viewing);
			}
			if (viewing?.ticket !== ticket || (view.shown === "page" && (viewing.id !== view.id || viewing.page !== view.pageOrSlide))) {
				return { workspace: now };
			}
			return { workspace: { ...now, viewing: { ...viewing, view } } };
		}
		case "drop-over":
			return message.over === now.dropping ? { workspace: now } : { workspace: { ...now, dropping: message.over } };
		case "drop":
			return dropped(now, message.paths);
		case "stopAsk":
			return now.asking === undefined || now.asking.stopping === true ? { workspace: now } : { workspace: { ...now, asking: { ...now.asking, stopping: true } }, requests: [{ call: "stopAsk" }] };
		case "stop":
			return stopped(now);
	}
}

export function checkedWords(view: Extract<CheckView, { shown: "checked" }>): string {
	return view.verdict === "correct" ? "That is right." : view.feedback === "" ? "Not yet." : `Not yet. ${view.feedback}`;
}

function failureWords(before: Workspace, now: Workspace, view: Trouble, short: string): string {
	const bannerSaysWhy = view.shown === "stopped" || (saysSignedOut(now) && !saysSignedOut(before));
	return bannerSaysWhy ? short : view.message;
}

function answerWords(said: Said): string {
	const { reply, unsaved } = said;
	const sources = reply.citations.length === 0 ? "" : `, ${plural(reply.citations.length, "source")}`;
	const outcome = (): string => {
		if (reply.state === "REFUSAL") {
			return `Not answered. ${refusalText(said)}`;
		}
		if (reply.state === "INTEGRITY_FLAGGED") {
			return `Not checked. ${uncheckedAnswer}`;
		}
		if (reply.example !== null) {
			return reply.example.kind === "practice" ? "Practice problem ready, made up by Claude." : `Worked example ready${sources}.`;
		}
		return `${reply.state === "PARTIAL" ? "Partly answered" : "Answer ready"}${sources}.`;
	};
	return unsaved === null ? outcome() : `${outcome()} ${unsaved}`;
}

function guideWords(guided: Guided): string {
	switch (guided.ended?.shown) {
		case "refusal":
			return `Not answered. ${nothingToGuide(guided)}`;
		case "unchecked":
			return `Not checked. ${uncheckedStep}`;
		case undefined:
			return "Hint ready.";
	}
}

function importWords(now: Workspace, importing: Importing): string | undefined {
	const { result, steps, className } = importing;
	if (result?.shown === "done" && result.stopped) {
		const counts = importCounts(outcomesNow(now));
		const inNotice = counts !== undefined && noticesOf(now).some((each) => each.text.includes(stoppedWords(counts)));
		return inNotice ? undefined : importCounts(outcomesOf(now, className))?.words;
	}
	const counts = importCounts([importing]);
	if (counts === undefined) {
		return undefined;
	}
	const { added, total, words } = counts;
	const why = added === 0 ? "why" : total - added === 1 ? "why the other was not" : "why the others were not";
	const partly = steps.some((step) => step.step === "finished" && step.partlyRead !== undefined);
	return [words, added < total ? `The Files screen says ${why}.` : "", partly ? "Some pages cannot be searched: the Files screen says which." : ""].filter((part) => part !== "").join(" ");
}

function importsSaid(before: Workspace, now: Workspace): { className: string; words: string } | undefined {
	const awaited = importsOf(before).flatMap((each) => (each.listing === true ? [each.batch] : []));
	const said = importsOf(now).flatMap((each) => {
		if (!awaited.includes(each.batch) || each.listing === true || each.result === undefined) {
			return [];
		}
		const words = each.result.shown === "done" ? importWords(now, each) : failureWords(before, now, each.result, "Adding files did not finish.");
		return words === undefined ? [] : [{ className: each.className, words }];
	});
	const last = said.pop();
	return last && { ...last, words: [last.words, ...said.map(({ className, words }) => (className === last.className ? words : `${className}: ${words}`))].join(" ") };
}

function outcomeOf(before: Workspace, message: Message, now: Workspace): { className: string; words: string } | undefined {
	const { asking, chosen } = before;
	switch (message.kind) {
		case "asked": {
			const { view } = message;
			if (view.shown === "cancelled") {
				return undefined;
			}
			if (view.shown === "problem" || view.shown === "stopped") {
				return asking === undefined ? undefined : { className: asking.className, words: failureWords(before, now, view, "Not answered.") };
			}
			const said = talkOf(now, view.className).replies.at(-1);
			return said === undefined ? undefined : { className: view.className, words: [answerWords(said), view.notice ?? ""].join(" ").trim() };
		}
		case "guided": {
			const { view } = message;
			const asked = asking && before.guides.find((each) => each.id === asking.guide);
			if (asked === undefined || view.shown === "cancelled") {
				return undefined;
			}
			const { id, className } = asked;
			const inOtherChat = chosen === className && guideHere(before, className)?.id !== id;
			const said = (words: string): { className: string; words: string } => ({ className, words: `${inOtherChat ? "In another chat: " : ""}${words}` });
			if (view.shown === "problem" || view.shown === "stopped") {
				return said(failureWords(before, now, view, "Not answered."));
			}
			const guide = now.guides.find((each) => each.id === id);
			return guide && said([guideWords(guide), view.notice ?? ""].join(" ").trim());
		}
		case "checked": {
			const { className, conversation, view } = message;
			const isOpen = now.worked !== before.worked && talkOf(now, className).conversation === conversation;
			return isOpen ? { className, words: view.shown === "checked" ? checkedWords(view) : failureWords(before, now, view, "Not checked.") } : undefined;
		}
		case "reveal": {
			const example = chosen === undefined ? undefined : talkOf(now, chosen).replies[message.reply]?.reply.example;
			if (chosen === undefined || example === undefined || example === null) {
				return undefined;
			}
			const shown = stepsShown(example, workedOf(now, chosen, message.reply));
			return { className: chosen, words: shown > example.steps.length ? "The answer is shown." : `Step ${String(shown)} is shown.` };
		}
		case "classes":
		case "made": {
			return importsSaid(before, now);
		}
		case "stop": {
			const last = importsOf(now).at(-1);
			const counts = last && importCounts(outcomesOf(now, last.className));
			return last === undefined || counts === undefined || before.queue.length === 0 || unfinished(before) || now.toast !== before.toast ? undefined : { className: last.className, words: counts.words };
		}
		default:
			return undefined;
	}
}

function announced(before: Workspace, message: Message, now: Workspace): Workspace {
	const outcome = outcomeOf(before, message, now);
	if (outcome === undefined) {
		const [was, is] = now.chosen === undefined ? [] : [talkOf(before, now.chosen), talkOf(now, now.chosen)];
		const otherChat = was?.conversation !== is?.conversation || was?.newChat !== is?.newChat;
		const asks = now.asking !== undefined && before.asking === undefined;
		const movedOn = now.chosen !== before.chosen || now.tab !== before.tab || otherChat || asks || message.kind === "removeFailed";
		return movedOn && now.announcement !== "" ? { ...now, announcement: "" } : now;
	}
	const shown = noticesOf(before);
	const notice = noticesOf(now).find((each) => each.told !== undefined && !shown.includes(each))?.told;
	const words = notice ?? (outcome.className === now.chosen ? outcome.words : `${outcome.className}: ${outcome.words}`);
	const soTheSameWordsAreSaidAgain = "\u00a0";
	return { ...now, announcement: words === now.announcement ? `${words}${soTheSameWordsAreSaidAgain}` : words };
}

export function update(now: Workspace, message: Message): Step {
	const next = undosBackInTime(now, deletesWithoutUndo(fileDeletesFirst(apply(now, message))));
	const applied = next.workspace.tab === now.tab || message.kind === "imported" || message.kind === "classes" ? next : { ...next, workspace: { ...next.workspace, making: false } };
	const answered = replied(now, message, applied.workspace);
	const review = answered.chosen === undefined ? answered.review : takenUpIn(answered.review, answered.chosen);
	const settled = { ...applied, workspace: answersKept(now, message, review === answered.review ? answered : { ...answered, review }) };
	const signed = signedOutIn(message) ? { ...settled, workspace: withClaudeSignedOut(settled.workspace, message) } : settled;
	const going = nextImport(signed);
	const step = { ...going, workspace: announced(now, message, going.workspace) };
	const left =
		hearing(step.workspace) &&
		(step.workspace.chosen !== now.chosen ||
			step.workspace.tab !== now.tab ||
			(step.workspace.reading !== undefined && now.reading === undefined) ||
			(step.workspace.palette !== undefined && now.palette === undefined) ||
			(step.workspace.making && !now.making));
	if (!left) {
		return step;
	}
	const stops = listeningNow(step.workspace) ? [{ call: "stopListening" } as const] : [];
	return { workspace: { ...step.workspace, voice: undefined }, requests: [...(step.requests ?? []), ...stops] };
}
