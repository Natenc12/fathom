import type {
	AddClassView,
	AskStage,
	AskView,
	CheckView,
	Citation,
	ClassesView,
	ClaudeSign,
	ClaudeView,
	Command,
	ConversationSummary,
	AskedQuestion,
	ConversationsView,
	QuestionsView,
	ConversationView,
	ExampleBody,
	ExampleMode,
	FoundPage,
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
	KeptDrafts,
	KeptGuide,
	KeptQuestion,
	KeptQuestions,
	LeftImport,
	WaitingFiles,
	Look,
	LookChoice,
	LookView,
	MapFile,
	MapTopic,
	MapView,
	MovedView,
	PagesView,
	PageView,
	RefusedFiles,
	RenamedView,
	ReviewClass,
	ReviewTopic,
	SaveAnswerView,
	SavedReply,
	ShownClass,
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
import { inPlainWords } from "./latex.ts";
import type { Edge } from "./frame.ts";
import { rank, writtenWithoutSpaces } from "./palette.ts";
import { addingLine, addUnderWay, busy, cardOf, changeReviewFile, changeSessions, dayWords, gradeLine, hidesSignInBanner, noMoreLine, noReview, remembered, sessionWith, takenUp, takenUpIn, tryMoreLine, updateReview, writingAgain, wholeFile } from "./review.ts";
import type { QuizTopic, ReviewMessage, ReviewRequest, ReviewSession, ReviewState } from "./review.ts";
import { apart, unmarked } from "./prose.ts";
import { merged, suggestFromFiles, suggestFromSource } from "./suggest.ts";
import { boxClass, chatBox, chatWords, followed, guideChat, guideKey, isAbout, namedIn, questionWords, together, typedSince, withoutFile } from "./words.ts";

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
	told?: string | undefined;
	name?: string;
	next?: number | undefined;
	attended?: boolean;
	holds?: number;
	fromDrop?: string;
	opens?: number[];
	parts?: Part[];
}

interface Part {
	words: string;
	refused?: true;
	ready?: number;
}

interface ReadyChat {
	className: string;
	conversation: number | null;
	newChat?: number | undefined;
}

export interface Ready extends ReadyChat {
	id: number;
	what: "reply" | "step" | "files" | "card";
	lead: string;
	place: string;
	tail: string;
}

export type Change = { renamed: string; to?: string } | { saving: string; from: string } | { moved: number; from: string; to: string; undone?: number; words?: string | undefined };

export interface Pending {
	id: number;
	target: Target;
	committing: boolean;
	withOthers?: true;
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
	| { call: "saveAnswer"; className: string; conversation: number | null; answer: string }
	| { call: "stopAsk" }
	| { call: "keepQuestion"; question: KeptQuestions | null }
	| { call: "keptQuestion" }
	| { call: "leftImport" }
	| { call: "heldWords" }
	| { call: "noteWaiting"; waiting: WaitingFiles[] }
	| { call: "noteRefused"; refused: RefusedFiles[] }
	| { call: "keepDrafts"; drafts: KeptDrafts }
	| { call: "checkAnswer"; className: string; conversation: number; reply: number; answer: string }
	| { call: "stopCheckAnswer"; className: string; conversation: number; reply: number }
	| { call: "guide"; className: string; question: string; move: GuideMove; turns: GuideTurn[]; files?: string[]; conversation?: number }
	| { call: "openSource"; className: string; passageId: string }
	| { call: "peekSource"; className: string; passageId: string; wordsOnly?: true }
	| { call: "courseMap"; className: string; ticket: number }
	| { call: "thumbnails"; className: string; file: string; pages: number[]; documentId?: string }
	| { call: "copy"; text: string; reply: number }
	| { call: "drawPage"; className: string; passageId: string; page: number }
	| { call: "readTurned"; className: string; passageId: string; fileId: string; page: number }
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
	| { call: "askedQuestions" }
	| { call: "pauseInTyping"; query: string }
	| { call: "restAfterTyping"; typed: number; wait?: number }
	| { call: "findPages"; query: string; className?: string; without: string[]; look: number }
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
	| { kind: "naming"; name: string }
	| { kind: "make"; name: string }
	| { kind: "add" }
	| { kind: "chose"; paths: string[] }
	| { kind: "chooserFailed" }
	| { kind: "ask"; question: string; fromElsewhere?: true }
	| { kind: "mode"; mode: Mode }
	| { kind: "boxUsed" }
	| { kind: "reveal"; reply: number; all?: true }
	| { kind: "workOut"; reply: number }
	| { kind: "check"; reply: number; answer: string }
	| { kind: "stopTry"; reply: number }
	| { kind: "tried"; reply: number; answer: string }
	| { kind: "checked"; className: string; conversation: number; reply: number; view: CheckView }
	| { kind: "practice"; reply: number }
	| { kind: "guideStart"; question: string; fromAnswer?: true; followUp?: true }
	| { kind: "send"; question: string }
	| { kind: "sendNext" }
	| { kind: "notYet" }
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
	| { kind: "turnedText"; className: string; passageId: string; page: number; view: PageView }
	| { kind: "copyQuote" }
	| { kind: "preview" }
	| { kind: "previewed"; className: string; passageId: string; page: number; view: DoneView }
	| { kind: "modes"; open: boolean }
	| { kind: "adding"; open: Adding | undefined }
	| { kind: "aim"; className: string; id: string; fromFilter?: true }
	| { kind: "filter"; words: string }
	| { kind: "filtered" }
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
	| { kind: "reviewFile"; id: string }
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
	| { kind: "leftImport"; left: LeftImport | null }
	| { kind: "heldWords"; words: KeptDrafts }
	| { kind: "removeFailed"; id: number }
	| { kind: "unsaved-chat"; className: string; newChat: number }
	| { kind: "kept"; question: KeptQuestions | null }
	| { kind: "questionProblem"; action: "restore" | "clear" | "save" | "draft" | "drafts" }
	| { kind: "classes"; ticket?: number; view: ClassesView }
	| { kind: "made"; view: AddClassView }
	| { kind: "progress"; progress: ImportProgress }
	| { kind: "imported"; view: ImportView }
	| { kind: "stage"; stage: AskStage }
	| { kind: "late" }
	| { kind: "asked"; view: AskView }
	| { kind: "saveAnswer"; reply: number }
	| { kind: "answerSaved"; answer: string; view: SaveAnswerView }
	| { kind: "source"; view: SourceReply }
	| { kind: "peeked"; view: SourceView }
	| { kind: "listed"; className: string; ticket: number; view: ConversationsView }
	| { kind: "questionsRead"; view: QuestionsView }
	| { kind: "typingPaused"; query: string }
	| { kind: "typingRested"; typed: number; at: number }
	| { kind: "pagesFound"; query: string; look: number; view: PagesView }
	| { kind: "openReady"; id: number }
	| { kind: "question"; className: string; conversation: number; reply: number }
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
	| { kind: "to-answer" }
	| { kind: "renamed-class"; name: string; view: RenamedView }
	| { kind: "renamed-chat"; className: string; view: RenamedView }
	| { kind: "renamed-file"; className: string; id: string; view: RenamedView }
	| { kind: "remove"; target: Target; others?: Target[] }
	| { kind: "removed"; id: number; fileId?: string; view: DoneView }
	| { kind: "keep-earlier" }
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
	| { kind: "off-list"; batch: number; file: string }
	| { kind: "stopAsk" }
	| { kind: "stopRefused"; request: StopRequest }
	| { kind: "addHere"; reply: number; question: string }
	| { kind: "reask"; question: string; understoodAs: string | null }
	| { kind: "reaskRefused"; reply: number; all?: true }
	| { kind: "answerInstead"; reply: number }
	| { kind: "guideAgain"; all?: true }
	| { kind: "guideAnswer" };

export type Voice =
	| { phase: "starting"; lastWordsDue?: true }
	| { phase: "listening"; level: number }
	| { phase: "finishing" }
	| { phase: "unavailable"; message: string };

export type Adding = "menu" | "files";

export type SignIn = "idle" | "running" | "endedWaitingForCheck" | "failed";

export type Mode = "answer" | "guide" | "example";

export interface Attempt {
	view: Exclude<CheckView, { shown: "cancelled" }> | undefined;
	stopping?: StopRequest;
	stopRefused?: string;
}

export interface Worked {
	typed?: string;
	revealed: number;
	attempt: Attempt | undefined;
	trying: boolean;
	checked?: string;
}

export type GuideHow = KeptGuide["how"];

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
	searched: string[];
	fromAnswer: boolean;
	followUp: boolean;
	how: GuideHow;
	typed: string;
	box: string;
	sourcesOpen: boolean;
	question: string;
	shown: GuideTurn[];
	step: GuideHint | undefined;
	ended: Exclude<GuideView, GuideHint | { shown: "problem" } | { shown: "stopped" } | { shown: "cancelled" }> | undefined;
	pending: Trying | undefined;
	triedUnchecked?: true;
	notice?: string | undefined;
	failed: string | undefined;
	unseen?: true | undefined;
}

interface Explained {
	guide: number;
	typed: string;
	box: string;
	before: string;
	held: string;
}

interface AskedAs {
	mode?: "answer" | ExampleMode;
	searched?: string[];
	notice?: string;
	pickedIds?: string[];
}

export type Said = AskedAs & {
	reply: SavedReply;
	sourcesOpen?: boolean;
	gapsOpen?: boolean;
} & ({ unsaved: null; savedIndex: number } | { unsaved: string; kept?: string; gone?: "answer" | "chat"; localWork?: Worked });

export interface Talk {
	conversation: number | null;
	newChat?: number | undefined;
	replies: Said[];
	opening: number | undefined;
	failed: string | undefined;
	goTo?: { reply: number } | undefined;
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
	inBox?: "untouched" | "used" | undefined;
	cleared?: true | undefined;
	stopped?: true;
	notYet?: true;
	failed?: true;
	fromAnswer?: boolean;
	followUp?: boolean;
	picked: string[];
	leftByQuit?: { withoutFiles: string };
	onCard?: true;
	notSent?: true;
	unseen: boolean;
	box?: string | undefined;
}

export interface Listing {
	newest: number;
	view: ConversationsView | undefined;
	askedLast?: number | undefined;
	arrived?: Readonly<Record<number, string>> | undefined;
}

interface Answer {
	className: string;
	conversation: number | null;
	reply: number;
}

export interface Place extends Answer {
	citation: Citation;
}

export interface Mapping {
	newest: number;
	view: MapView | undefined;
}

export interface Palette {
	query: string;
	picked: string | undefined;
	questions?: AskedQuestion[];
	late?: AskedQuestion[];
	sought?: string | undefined;
	pages?: { query: string; found: FoundPage[]; failed?: "problem" | "stopped"; unlisted?: boolean } | undefined;
	nothing?: boolean;
	look?: number;
	told?: number | undefined;
}

export interface Copied {
	className: string;
	conversation: number | null;
	reply: number;
}

export interface Batch {
	className: string;
	batch: number;
	paths: string[];
}

export interface Importing extends Batch {
	steps: ImportStep[];
	result: ImportView | undefined;
	listing?: boolean;
	listed?: string[];
	refusedTold?: string;
	reading?: { ticket: number; added: number } | undefined;
	earlier?: true;
	told?: true;
	takenOff?: string[];
}

type RefusalInChat = InChat & { reply: number; question: string };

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
	searchLetters: number;
	modes: boolean;
	adding: Adding | undefined;
	filter: string | undefined;
	aimed: Readonly<Record<string, readonly string[]>>;
	modeIn: Readonly<Record<string, Mode>>;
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
	mapStart: string | undefined;
	topicShut: Readonly<Record<string, boolean>>;
	thumbs: Readonly<Record<string, Thumbnail>>;
	ticket: number;
	asking: { className: string; question: string; stage: Exclude<AskStage, { stage: "claude" }>; claude?: ClaudeSign | undefined; late: boolean; begun?: true; next?: true; stopping?: StopRequest | undefined; stopRefused?: string; guide?: number; explains?: Explained | undefined; mode?: ExampleMode; searched?: string[]; picked?: string[]; pickedIds?: string[]; otherFiles?: true; away?: Talk | undefined } | undefined;
	sentToClaude: readonly Sent[];
	next: ({ className: string; question: string; mode: Mode; files: readonly string[]; away?: Talk } & InChat) | undefined;
	ready: readonly Ready[];
	unsavedAway: readonly { className: string; talk: Talk }[];
	failedAsks: readonly FailedAsk[];
	leftByQuit: { className: string; question: string; message: string; withoutFiles: string } | undefined;
	waiting: KeptQuestion | undefined;
	unseen: "practice" | undefined;
	lastTime: { drafts: KeptDrafts; question?: KeptQuestions };
	batch: number;
	choosing: { className: string; batch: number; under?: RefusalInChat } | undefined;
	importing: Importing | undefined;
	queue: readonly Batch[];
	imported: readonly Importing[];
	addedFrom: ({ batch: number } & RefusalInChat) | undefined;
	reading: (Place & { source: SourceView | undefined; page: number; drawn: Readonly<Record<number, SourcePicture | string>>; drawing: readonly number[]; texts: Readonly<Record<number, PageView>>; opened: number | undefined }) | undefined;
	returnTo: (Answer & { citation?: Citation }) | undefined;
	sitsFrom: Answer | undefined;
	refusedName: string | undefined;
	namesWaiting: string[];
	asked: Readonly<Record<string, AskedAs>>;
	movedChats: Readonly<Record<string, { home: string | undefined; until: string }>>;
	nameOpen: boolean;
	nameTyped: string | undefined;
	namesSent: string[];
	renamesSent: readonly string[];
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
	keptEarlier: string[];
	changing: readonly Change[];
	toast: Toast | undefined;
	earlier: Toast[];
	viewing: Viewing | undefined;
	lastPages: Readonly<Record<string, number>>;
	dropping: boolean;
	stopping: StopRequest | undefined;
	stopRefused?: string | undefined;
	stopTook?: number;
	stopSaid?: string;
	questionsBack: readonly QuestionBack[];
	saidWithTheList?: string;
	announcement: string;
	announcedAt: number | undefined;
	announcedNotice: number | undefined;
}

export type StopRequest = Extract<Request, { call: "stopAsk" | "stopReview" | "stopCheckAnswer" | "stopImport" | "stopAddReview" }>;

interface QuestionBack {
	className: string;
	question: string;
	here: boolean;
	words: string;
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
	filter: undefined,
	aimed: {},
	modeIn: {},
	guides: [],
	worked: {},
	voice: undefined,
	review: noReview,
	hint: 0,
	drafts: {},
	questionsBack: [],
	peeks: {},
	talks: {},
	lists: {},
	maps: {},
	topics: {},
	mapStart: undefined,
	topicShut: {},
	thumbs: {},
	ticket: 0,
	asking: undefined,
	next: undefined,
	sentToClaude: [],
	ready: [],
	unsavedAway: [],
	failedAsks: [],
	leftByQuit: undefined,
	waiting: undefined,
	unseen: undefined,
	lastTime: { drafts: {} },
	batch: 0,
	choosing: undefined,
	importing: undefined,
	queue: [],
	imported: [],
	reading: undefined,
	returnTo: undefined,
	sitsFrom: undefined,
	refusedName: undefined,
	namesWaiting: [],
	asked: {},
	movedChats: {},
	nameOpen: false,
	nameTyped: undefined,
	namesSent: [],
	renamesSent: [],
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
	keptEarlier: [],
	changing: [],
	toast: undefined,
	earlier: [],
	viewing: undefined,
	lastPages: {},
	dropping: false,
	stopping: undefined,
	announcement: "",
	announcedAt: undefined,
	announcedNotice: undefined,
	searchLetters: 0,
	addedFrom: undefined,
};

const newConversation: Talk = { conversation: null, replies: [], opening: undefined, failed: undefined };

export function talkOf(now: Workspace, className: string): Talk {
	return namedIn(now.talks, className) ?? newConversation;
}

export function overviewOf(now: Workspace, className: string): ReviewClass | undefined {
	const info = namedIn(now.review.overviews, className);
	const topics = info?.topics.filter((topic) => !isGone(now, { kind: "file", className, id: topic.documentId, filename: topic.file }));
	return info === undefined || topics === undefined || topics.length === info.topics.length ? info : overviewWith(info, topics);
}

function overviewWith(info: ReviewClass, topics: ReviewTopic[]): ReviewClass {
	const sum = (count: (topic: ReviewTopic) => number): number => topics.reduce((all, topic) => all + count(topic), 0);
	const due = sum((topic) => topic.due);
	const total = Math.min(info.daily, due + sum((topic) => topic.left));
	const [soonest] = topics.flatMap(({ next }) => next ?? []).sort((a, b) => (a.date < b.date ? -1 : 1));
	const next = soonest === undefined ? null : { ...soonest, count: sum((topic) => (topic.next?.date === soonest.date ? topic.next.count : 0)) };
	const week = info.week.map((day, at) => ({ ...day, count: sum((topic) => topic.week[at] ?? 0) }));
	const minutes = (count: number): number => info.minutesFor[count] ?? 0;
	return { ...info, topics, due, total, next, week, minutes: minutes(Math.min(due, info.daily)), totalMinutes: minutes(total) };
}

function overviewWithout(review: ReviewState, className: string, id: string): ReviewState {
	const info = namedIn(review.overviews, className);
	const topics = info?.topics.filter((topic) => topic.documentId !== id);
	if (info === undefined || topics === undefined || topics.length === info.topics.length) {
		return review;
	}
	const left = overviewWith(info, topics);
	const kept = changeSessions(review, (session) => (session.outdated === info ? { ...session, outdated: left } : session));
	return { ...kept, overviews: { ...review.overviews, [className]: left } };
}

export function dueIn(now: Workspace, className: string): number {
	return overviewOf(now, className)?.due ?? 0;
}

export function draftOf(now: Workspace, className: string | undefined): string {
	return className === undefined ? "" : (namedIn(now.drafts, className) ?? "");
}

export function modeOf(now: Workspace, className: string): Mode {
	return namedIn(now.modeIn, className) ?? "answer";
}

function withMode(now: Workspace, className: string, mode: Mode): Workspace {
	return modeOf(now, className) === mode ? now : { ...boxUsed(now, className), modeIn: { ...now.modeIn, [className]: mode } };
}

function boxUsed(now: Workspace, className: string, draft = draftOf(now, className)): Workspace {
	const failedAsks = now.failedAsks.map((each) => {
		const inBox: FailedAsk["inBox"] = each.inBox !== undefined && each.question === draft.trim() ? "used" : undefined;
		return each.className === className && each.inBox !== inBox ? { ...each, inBox } : each;
	});
	return failedAsks.every((each, at) => each === now.failedAsks[at]) ? now : { ...now, failedAsks };
}

function askedFromBox(before: Workspace, now: Workspace, className: string, question: string): Workspace {
	const again = before.failedAsks.filter((each) => each.className === className && each.inBox !== undefined && each.question === question).map(({ id }) => id);
	return { ...now, failedAsks: now.failedAsks.filter(({ id }) => !again.includes(id)) };
}

function withCleared(now: Workspace, className: string, cleared: true | undefined, question?: string): Workspace {
	return { ...now, failedAsks: now.failedAsks.map((each) => (each.className === className && each.cleared !== cleared && (question === undefined || each.question === question) ? { ...each, cleared } : each)) };
}

export function questionReturned(now: Workspace, className = now.chosen): boolean {
	return className !== undefined && guideOfBox(now, className) === undefined && now.failedAsks.some((each) => each.className === className && each.inBox === "untouched" && each.question === draftOf(now, className) && !chatLeaving(now, each));
}

export function fromKept(kept: KeptDrafts): { drafts: Drafts; aimed: Workspace["aimed"]; guides: Guided[]; ticket: number; lastTime: Workspace["lastTime"] } {
	const all = Object.entries(kept);
	const typed = all.filter(([key]) => guideChat(key) === undefined);
	const guides = all.flatMap(([key, draft], at) => {
		const chat = guideChat(key);
		return chat === undefined || typeof draft === "string" || !("guide" in draft) ? [] : [putAside(at + 1, chat, draft.words, draft.guide)];
	});
	const words = typed.map(([key, draft]): [string, string] => [key, typeof draft === "string" ? draft : draft.words]);
	return {
		drafts: words.reduce<Drafts>((left, [key, text]) => {
			const className = boxClass(key);
			return className === undefined ? left : { ...left, [className]: together(namedIn(left, className) ?? "", text) };
		}, Object.fromEntries(words.filter(([key]) => boxClass(key) === undefined))),
		aimed: Object.fromEntries([
			...guides.flatMap((each) => (each.files === undefined ? [] : [[picksKey(each.className, each), each.files] as const])),
			...typed.flatMap(([className, draft]) => (typeof draft === "string" || !("files" in draft) ? [] : [[className, draft.files] as const])),
		]),
		guides,
		ticket: guides.at(-1)?.id ?? 0,
		lastTime: { drafts: kept },
	};
}

function withHeldWords(now: Workspace, words: KeptDrafts): Step {
	const boxes = Object.entries(words).flatMap(([key, draft]) => {
		const className = boxClass(key);
		return className === undefined || typeof draft !== "string" ? [] : [{ className, draft }];
	});
	const { drafts, aimed, guides } = fromKept(Object.fromEntries(Object.entries(words).filter(([key]) => boxClass(key) === undefined)));
	const both = Object.entries(drafts).flatMap(([key, draft]) => (namedIn(now.drafts, key) === undefined ? [] : [{ className: key, draft }]));
	const back = guides.filter((each) => !now.guides.some((other) => each.conversation !== null && other.className === each.className && other.conversation === each.conversation)).map((each) => ({ ...each, id: now.ticket + each.id, newChat: each.newChat === undefined ? undefined : now.ticket + each.id }));
	const typed: Workspace = { ...now, drafts: { ...drafts, ...now.drafts }, aimed: { ...Object.fromEntries(Object.entries(aimed).filter(([key]) => namedIn(now.drafts, key) === undefined)), ...now.aimed }, guides: [...now.guides, ...back], ticket: Math.max(now.ticket, ...back.map((each) => each.id)), lastTime: { ...now.lastTime, drafts: { ...now.lastTime.drafts, ...words } } };
	const workspace = [...both, ...boxes].reduce((left, { className, draft }) => withDraft(left, className, together(draftOf(left, className), draft)), typed);
	return Object.keys(words).length === 0 ? { workspace: now } : { workspace, requests: back.flatMap((each) => peeksFor(workspace, each.className, [each.step])) };
}

function putAside(id: number, chat: { className: string; conversation: number | null }, question: string, kept: KeptGuide): Guided {
	const newChat = chat.conversation === null ? id : undefined;
	return { ...kept, ...chat, id, newChat, question, searched: [], sourcesOpen: false, notice: kept.step.notice ?? undefined, ended: undefined, pending: undefined, failed: undefined };
}

function keptGuide(guide: Guided, step: GuideHint): KeptGuide {
	const sent = guide.pending?.fromBox === true ? (guide.pending.said ?? "") : "";
	const { shown, files, fromAnswer, followUp, how, typed, box, triedUnchecked } = triedAgain(guide, sent, true);
	return { shown, step, ...(files === undefined ? {} : { files }), fromAnswer, followUp, how, typed, box, ...(triedUnchecked === undefined ? {} : { triedUnchecked }) };
}

export function withDraft(before: Workspace, className: string, draft: string): Workspace {
	if (draftOf(before, className) === draft) {
		return before;
	}
	const now = withCleared(boxUsed(before, className, draft), className, undefined);
	const others = Object.entries(now.drafts).filter(([name]) => name !== className);
	if (draft === "") {
		const freed = noticesOf(now).map((each) => (each.undo?.kind === "unmove" && each.undo.to === className && each.undo.words === undefined ? { ...each, undo: { ...each.undo, words: "" } } : each));
		return withNotices({ ...now, drafts: Object.fromEntries(others) }, freed);
	}
	return { ...now, drafts: Object.fromEntries([...others, [className, draft]]) };
}

export function withWords(now: Workspace, className: string, words: string): Workspace {
	return guideOfBox(now, className) === undefined ? withDraft(now, className, words) : withBox(now, className, words);
}

function guideOfBox(now: Workspace, className: string): Guided | undefined {
	return guidesShown(now).find((each) => each.className === className && each.ended === undefined && inSameChat(each, talkOf(now, className)));
}

export function unsentWordsKept(now: Workspace, className: string): boolean {
	return guiding(now, className) && guideHere(now, className)?.shown.length === 0 && draftOf(now, className).trim() !== "";
}

export function sameBox(before: Workspace, now: Workspace): boolean {
	const { chosen } = now;
	return before.chosen === chosen && (chosen === undefined || guideOfBox(before, chosen)?.id === guideOfBox(now, chosen)?.id);
}

export function boxOf(now: Workspace, className: string | undefined): string {
	return (className === undefined ? undefined : guideOfBox(now, className)?.box) ?? draftOf(now, className);
}

function withBox(now: Workspace, className: string, words: string): Workspace {
	const guide = guideOfBox(now, className);
	return guide === undefined ? withDraft(now, className, words) : guide.box === words ? now : withGuide(now, { ...guide, box: words });
}

export function unsentWords(now: Workspace): Drafts {
	const held = [
		...now.guides.filter((each) => each.step === undefined).map((each) => ({ ...each, words: [each.typed, each.pending?.fromBox === true ? (each.pending.said ?? "") : "", each.box] })),
		...now.failedAsks.map((each) => ({ ...each, words: [each.box ?? ""] })),
	];
	return held.reduce((kept, each) => {
		const { className, conversation, words } = each;
		const box = conversation === null ? className : chatBox(className, conversation);
		const all = together(namedIn(kept, box) ?? "", ...words);
		return all === "" ? kept : { ...kept, [box]: all };
	}, now.drafts);
}

export function draftsToKeep(asked: Workspace): KeptDrafts {
	const now = guideBack(asked);
	const typed = Object.entries(unsentWords(now)).map(([className, words]): [string, KeptDrafts[string]] => {
		const files = waitsElsewhere(now, className)?.files ?? pickedIn(now, className);
		return [className, files === undefined ? words : { words, files }];
	});
	const guides = now.guides.flatMap((each): [string, KeptDrafts[string]][] => (each.step === undefined ? [] : [[guideKey(each.className, each.conversation, each.newChat), { words: each.question, guide: keptGuide(each, each.step) }]]));
	return Object.fromEntries([...typed, ...guides]);
}

function withoutLastTime(now: Workspace): Workspace {
	const { question } = now.lastTime;
	const kept = draftsToKeep(now);
	const since = typedSince(kept, now.lastTime.drafts);
	const isOld = (key: string): boolean => key in kept && !(key in since);
	const stays = <Value,>(held: Readonly<Record<string, Value>>): Record<string, Value> => Object.fromEntries(Object.entries(held).filter(([key]) => !isOld(key)));
	const left: Workspace = { ...now, drafts: stays(now.drafts), aimed: stays(now.aimed), modeIn: stays(now.modeIn), guides: now.guides.filter((each) => !isOld(guideKey(each.className, each.conversation, each.newChat))), lastTime: { drafts: {} }, importing: now.importing?.result === undefined ? now.importing : undefined, imported: [] };
	if (question === undefined) {
		return left;
	}
	const isLast = (each: { className: string; question: string } | undefined): boolean => each?.className === question.className && each.question === question.question;
	const waits = isLast(left.waiting);
	const asked: Workspace = {
		...left,
		failedAsks: left.failedAsks.filter((each) => each.leftByQuit === undefined || !(isLast(each) || question.others?.some((last) => last.className === each.className && last.question === each.question) === true)),
		leftByQuit: isLast(left.leftByQuit) ? undefined : left.leftByQuit,
		...(waits ? { waiting: undefined, unseen: undefined } : {}),
	};
	return waits && draftOf(asked, question.className) === question.question ? withDraft(asked, question.className, "") : asked;
}

interface SomeChat {
	conversation: number | null;
	newChat?: number | undefined;
}

function inSameChat(held: SomeChat, { conversation, newChat }: SomeChat): boolean {
	return held.conversation === conversation && held.newChat === newChat;
}

function picksKey(className: string, { conversation, newChat }: SomeChat): string {
	return conversation !== null ? chatWords(className, conversation) : newChat === undefined ? className : `${className}\u0000new\u0000${String(newChat)}`;
}

function pickedIn(now: Workspace, className: string): readonly string[] | undefined {
	return namedIn(now.aimed, picksKey(className, talkOf(now, className)));
}

function withPicks(now: Workspace, className: string, files: readonly string[]): Workspace {
	return { ...now, aimed: { ...now.aimed, [picksKey(className, talkOf(now, className))]: files } };
}

function chatBecomes(now: Workspace, className: string, from: SomeChat, to: SomeChat | undefined): Workspace {
	const next = to !== undefined && now.next?.className === className && inSameChat(now.next, from) ? { ...now.next, conversation: to.conversation, newChat: to.newChat } : now.next;
	const was = picksKey(className, from);
	const is = to && picksKey(className, to);
	const files = namedIn(now.aimed, was);
	if (files === undefined || was === is) {
		return { ...now, next };
	}
	const others = Object.entries(now.aimed).filter(([key]) => key !== was);
	return { ...now, next, aimed: Object.fromEntries(is === undefined || (files.length === 0 && namedIn(now.aimed, is) !== undefined) ? others : [...others, [is, files]]) };
}

function numbered(now: Workspace, className: string, newChat: number | undefined): Workspace {
	const talk = talkOf(now, className);
	const known = { ...talk, newChat };
	return { ...chatBecomes(now, className, talk, known), talks: { ...now.talks, [className]: known } };
}

function askedFromElsewhere(now: Workspace, className: string): Workspace {
	if (talkOf(now, className).conversation !== null || !nothingSaid(now, className)) {
		return now;
	}
	const left = leavingChat(now, className);
	const ticket = left.ticket + 1;
	return { ...left, ticket, talks: { ...left.talks, [className]: { ...newConversation, newChat: ticket } } };
}

export function guidesShown({ asking, guides }: Workspace): readonly Guided[] {
	const explained = asking?.explains?.guide;
	return explained === undefined ? guides : guides.filter((each) => each.id !== explained);
}

export function guideHere(now: Workspace, className: string): Guided | undefined {
	const talk = talkOf(now, className);
	return talk.opening !== undefined ? undefined : guidesShown(now).find((each) => each.className === className && inSameChat(each, talk));
}

function guidesElsewhere(now: Workspace, className: string): Guided[] {
	const talk = talkOf(now, className);
	const deleted = ({ conversation }: Guided): boolean => conversation !== null && isGone(now, { kind: "chat", className, conversation });
	return guidesShown(now).filter((each) => each.className === className && !inSameChat(each, talk) && !deleted(each));
}

function toChat({ className, conversation, newChat = 0 }: ReadyChat): Message {
	return conversation === null ? { kind: "unsaved-chat", className, newChat } : { kind: "chat", className, conversation };
}

function withGuide(now: Workspace, guided: Guided): Workspace {
	return { ...now, guides: now.guides.map((each) => (each.id === guided.id ? guided : each)) };
}

export function failedHere(now: Workspace, className: string): FailedAsk[] {
	const talk = talkOf(now, className);
	return talk.opening !== undefined ? [] : now.failedAsks.filter((each) => each.className === className && inSameChat(each, talk));
}

function talksAway(now: Workspace, className: string): { talk: Talk; question: string }[] {
	const { asking } = now;
	const held = now.unsavedAway.filter((each) => each.className === className).map(({ talk }) => ({ talk, question: talk.replies[0]?.reply.question ?? "" }));
	return asking?.away === undefined || asking.className !== className ? held : [...held, { talk: asking.away, question: asking.away.replies[0]?.reply.question ?? asking.question }];
}

function talkAway(now: Workspace, className: string, chat: SomeChat): Talk | undefined {
	const waits = now.next?.className === className ? now.next.away : undefined;
	return talksAway(now, className).find(({ talk }) => inSameChat(chat, talk))?.talk ?? (waits !== undefined && inSameChat(chat, waits) ? waits : undefined);
}

function heldElsewhere(now: Workspace, className: string, chat: SomeChat): Workspace["unsavedAway"] {
	return now.unsavedAway.filter((each) => each.className !== className || !inSameChat(each.talk, chat));
}

function leftAsking(now: Workspace, className: string): Workspace {
	const { asking } = now;
	const talk = talkOf(now, className);
	const ticket = now.ticket + 1;
	const away = talk.conversation === null ? { ...talk, newChat: talk.newChat ?? ticket } : talk;
	const left = chatBecomes(now, className, talk, away);
	if (asking !== undefined && answerComing(now, className)) {
		return { ...left, ticket, asking: { ...asking, away }, unsavedAway: heldElsewhere(now, className, away) };
	}
	const canSave = talk.replies.some((each) => each.unsaved !== null && each.kept !== undefined && each.gone === undefined);
	if (!canSave && (!unseenIn(now, className, talk) || talk.replies.every((each) => each.unsaved === null))) {
		return now;
	}
	const ready = now.ready.map((each) => (chatReady(each, className, talk) ? { ...each, newChat: away.newChat } : each));
	return { ...left, ticket, ready, unsavedAway: [...heldElsewhere(now, className, away), { className, talk: away }] };
}

function leavingChat(before: Workspace, className: string): Workspace {
	const unsaved = talkOf(before, className);
	const nextInIt = before.next?.className === className && inSameChat(before.next, unsaved) && unsaved.replies.length > 0;
	const ticket = before.ticket + 1;
	const now = nextInIt && inSameChat(unsaved, newConversation) ? numbered({ ...before, ticket }, className, ticket) : before;
	const talk = talkOf(now, className);
	const asked = talk.replies.length > 0 || guideHere(now, className)?.ended !== undefined;
	const left = withoutEnded(leftAsking(now, className), className);
	const inTalk = (each: InChat & { className: string }): boolean => each.className === className && inSameChat(each, talk);
	const canReturn = nextInIt || talk.conversation !== null || answerComing(now, className) || talkAway(left, className, talk) !== undefined || left.failedAsks.some(inTalk) || left.guides.some(inTalk);
	const kept = canReturn ? left : chatBecomes(left, className, talk, asked ? undefined : newConversation);
	const { next } = kept;
	const away = next && (talksAway(left, className).findLast(({ talk: held }) => inSameChat(held, next))?.talk ?? talkOf(left, className));
	return next?.className === className && away !== undefined && inSameChat(next, away) && away.opening === undefined ? { ...kept, next: { ...next, away } } : kept;
}

function chatReady(ready: Ready, className: string, chat: Omit<ReadyChat, "className">): boolean {
	return ready.what !== "files" && ready.className === className && ready.conversation === chat.conversation && ready.newChat === chat.newChat;
}

function unseenIn(now: Workspace, className: string, chat: Omit<ReadyChat, "className">): boolean {
	return now.ready.some((each) => chatReady(each, className, chat));
}

function backTo(now: Workspace, className: string, talk: Talk): Workspace {
	const { asking } = now;
	return {
		...now,
		asking: asking?.away === talk ? { ...asking, away: undefined } : asking,
		unsavedAway: now.unsavedAway.filter((each) => each.talk !== talk),
		talks: { ...now.talks, [className]: talk },
	};
}

function endedAway(now: Workspace): Workspace {
	const { asking } = now;
	const away = asking?.away?.replies.some((each) => each.unsaved !== null) === true ? [{ className: asking.className, talk: asking.away }] : [];
	return { ...now, asking: undefined, unsavedAway: [...now.unsavedAway, ...away] };
}

export function unsavedElsewhere(now: Workspace, className: string): { newChat: number; question: string; guided: Guided | undefined }[] {
	const { newChat: here } = talkOf(now, className);
	const guides = guidesElsewhere(now, className);
	const chats = new Map<number, string>();
	const away = talksAway(now, className).map(({ talk, question }) => ({ className, newChat: talk.newChat, question }));
	for (const { className: held, newChat, question } of [...away, ...now.failedAsks, ...guides]) {
		if (held === className && newChat !== undefined && newChat !== here && !chats.has(newChat)) {
			chats.set(newChat, question);
		}
	}
	return [...chats].map(([newChat, question]) => ({ newChat, question, guided: guides.find((each) => each.newChat === newChat) })).sort((a, b) => b.newChat - a.newChat);
}

export function firstAsked(now: Workspace, className: string): string | undefined {
	return talkOf(now, className).replies[0]?.reply.question ?? failedHere(now, className)[0]?.question ?? guideHere(now, className)?.question ?? (answerComing(now, className) ? now.asking?.question : undefined) ?? [onlyInBox(now)].find((each) => each?.className === className)?.question;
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

export function copyText(reply: SavedReply, filesMayDiffer = false): string {
	const sources = reply.citations.map((citation) => `[${String(citation.number)}] ${citation.file}, ${where(citation)}`);
	return [
		exampleText(reply),
		reply.gaps.length > 0 ? `${notCovered(reply, filesMayDiffer)}:\n${reply.gaps.map((gap) => `- ${gap}`).join("\n")}` : "",
		sources.length > 0 ? `Sources:\n${sources.join("\n")}` : "",
	]
		.filter((part) => part !== "")
		.join("\n\n");
}

function underHere(now: Workspace, className: string, under: RefusalInChat | undefined, reply: number, question?: string): boolean {
	return under !== undefined && inSameChat(under, talkOf(now, className)) && under.reply === reply && (question === undefined || under.question === question);
}

export function choosingHere(now: Workspace, className: string, reply: number, question?: string): boolean {
	return now.choosing?.className === className && underHere(now, className, now.choosing.under, reply, question);
}

function classAddedTo(now: Workspace, batch: number | undefined): string | undefined {
	return [...importsOf(now), ...now.queue].find((each) => each.batch === batch)?.className;
}

export function addedStillComing(now: Workspace): boolean {
	const batch = now.addedFrom?.batch;
	return batch !== undefined && (now.queue.some((each) => each.batch === batch) || (unfinished(now) && now.importing?.batch === batch));
}

export function addedFromHere(now: Workspace, className: string, reply: number, question?: string): boolean {
	return classAddedTo(now, now.addedFrom?.batch) === className && underHere(now, className, now.addedFrom, reply, question);
}

export function peekKey(className: string, passageId: string): string {
	return `${className}\u0000${passageId}`;
}

function withReply(now: Workspace, className: string, conversation: number | null, said: Said): Workspace {
	const { asking } = now;
	const away = asking?.className === className ? asking.away : undefined;
	const talk = away ?? talkOf(now, className);
	const replies = [...talk.replies, said];
	const saved = conversation === null ? talk : { ...talk, conversation, newChat: undefined };
	const placed = away === undefined ? { hint: 0, talks: { ...now.talks, [className]: { ...saved, replies } } } : { asking: asking && { ...asking, away: { ...saved, replies } } };
	const failedAsks = now.failedAsks.map((held) => (held.className === className && inSameChat(held, talk) ? { ...held, after: Math.min(held.after, talk.replies.length) } : held));
	const numbered = chatNumbered({ ...now, ...placed, failedAsks }, className, talk, saved);
	const { next } = numbered;
	return next?.away !== undefined && next.className === className && inSameChat(next, saved) ? { ...numbered, next: { ...next, away: { ...saved, replies } } } : numbered;
}

function chatNumbered(now: Workspace, className: string, was: Talk, saved: Talk): Workspace {
	const inSaved = <Held extends InChat & { className: string }>(held: Held): Held => (held.className === className && inSameChat(held, was) ? { ...held, conversation: saved.conversation, newChat: saved.newChat } : held);
	const chatSaved = <Held extends InChat>(held: Held): Held => (inSameChat(held, was) ? { ...held, conversation: saved.conversation, newChat: saved.newChat } : held);
	const { addedFrom, choosing } = now;
	const addedHere = addedFrom !== undefined && classAddedTo(now, addedFrom.batch) === className;
	return { ...chatBecomes(now, className, was, saved), addedFrom: addedHere ? chatSaved(addedFrom) : addedFrom, choosing: choosing?.className === className && choosing.under !== undefined ? { ...choosing, under: chatSaved(choosing.under) } : choosing, failedAsks: now.failedAsks.map(inSaved), guides: now.guides.map(inSaved) };
}

function nextInLibrary(replies: readonly Said[]): number {
	return replies.reduce((next, each) => (each.unsaved === null ? Math.max(next, each.savedIndex + 1) : next), 0);
}

function heldAnswer(now: Workspace, answer: string): { className: string; talk: Talk; said: Said & { unsaved: string }; at: number } | undefined {
	const open = Object.entries(now.talks).map(([className, talk]) => ({ className, talk }));
	for (const { className, talk } of [...open, ...now.unsavedAway]) {
		const at = talk.replies.findIndex((each) => each.unsaved !== null && each.kept === answer);
		const said = talk.replies[at];
		if (said !== undefined && said.unsaved !== null) {
			return { className, talk, said, at };
		}
	}
	return undefined;
}

export function savingAnswer(now: Workspace, said: Said): boolean {
	return said.unsaved !== null && now.changing.some((each) => "saving" in each && each.saving === said.kept);
}

function saveAnswer(now: Workspace, className: string, reply: number): Step {
	const { conversation, replies } = talkOf(now, className);
	const said = replies[reply];
	if (said === undefined || said.unsaved === null || said.kept === undefined || said.gone !== undefined || savingAnswer(now, said)) {
		return { workspace: now };
	}
	const reviewing = reviewingIn(now, className);
	if (reviewing !== undefined) {
		return waitForReview(now, reviewing);
	}
	if (changing(now, className) || answeringIn(now).some((each) => folded(each) === folded(className))) {
		return waitForClass(now, className);
	}
	return {
		workspace: { ...now, changing: [...now.changing, { saving: said.kept, from: className }] },
		requests: [{ call: "saveAnswer", className, conversation, answer: said.kept }],
	};
}

function answerSaved(before: Workspace, answer: string, view: SaveAnswerView): Step {
	const now = changeAnswered(before, (change) => "saving" in change && change.saving === answer);
	const held = heldAnswer(now, answer);
	if (view.shown === "stopped") {
		return { workspace: { ...now, trouble: view.message } };
	}
	if (held === undefined) {
		return { workspace: now };
	}
	const { className, talk, said, at } = held;
	const { localWork, ...asIs } = said;
	const replaced = (is: Said): Said[] => talk.replies.map((each, index) => (index === at ? is : each));
	const placed = (is: Talk, stays: boolean): Workspace =>
		namedIn(now.talks, className) === talk
			? { ...now, talks: { ...now.talks, [className]: is } }
			: { ...now, unsavedAway: now.unsavedAway.flatMap((each) => (each.talk !== talk ? [each] : stays ? [{ className, talk: is }] : [])) };
	if (view.shown !== "saved") {
		const is: Said = { ...said, unsaved: view.message, ...(view.shown === "gone" ? { gone: view.what } : {}) };
		const left = placed({ ...talk, replies: replaced(is) }, true);
		return chatOnScreen(left, { className, ...talk }) ? { workspace: left } : toasted(left, `\u201c${apart(said.reply.question)}\u201d: ${view.message}`);
	}
	const { conversation } = view;
	const savedIndex = nextInLibrary(talk.replies);
	const replies = replaced({ ...asIs, unsaved: null, savedIndex });
	const saved: Talk = { ...talk, conversation, newChat: undefined, replies };
	const askedAs: AskedAs = { ...(said.mode === undefined ? {} : { mode: said.mode }), ...(said.pickedIds === undefined ? {} : { pickedIds: said.pickedIds }) };
	const numbered = chatNumbered(placed(saved, replies.some((each) => each.unsaved !== null)), className, talk, saved);
	const { next } = numbered;
	const step = listing(
		{
			...numbered,
			next: next?.away !== undefined && next.className === className && inSameChat(next, saved) ? { ...next, away: saved } : next,
			asked: { ...now.asked, [askedKey(said.reply)]: askedAs },
			worked: localWork === undefined ? now.worked : { ...now.worked, [workedKey(className, conversation, savedIndex)]: localWork },
		},
		className,
		talk.conversation === null ? conversation : undefined,
	);
	const withMap = joined(step, mapping(step.workspace, className));
	return said.reply.citations.length > 0 ? progressChanged(withMap) : withMap;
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

function withFilesInListed(now: Workspace): Workspace {
	const { importing } = now;
	if (importing === undefined || importing.result !== undefined) {
		return now;
	}
	const names = new Set(filesOf(now, importing.className).map((file) => file.filename.normalize()));
	const listed = importing.steps.filter((step) => newlyAdded(step) && names.has(newNameOf(step) ?? lastPart(step.file).normalize())).map((step) => step.file);
	return { ...now, importing: { ...importing, listed: [...new Set([...(importing.listed ?? []), ...listed])] } };
}

function moreComing({ steps, paths, result }: Importing): boolean {
	return result === undefined && steps.filter((step) => step.step === "finished").length < paths.length;
}

function listedAsAdded(now: Workspace): Step {
	const { importing } = now;
	if (importing === undefined || !moreComing(importing) || importing.reading?.ticket === now.classTicket) {
		return { workspace: now };
	}
	const step = classList(now, "progress");
	const reading = { ticket: step.workspace.classTicket, added: importing.steps.filter(newlyAdded).length };
	const listing: Step = { ...step, workspace: { ...step.workspace, importing: { ...importing, reading } } };
	return now.tab === "map" && now.chosen === importing.className ? joined(listing, mapping(listing.workspace, importing.className)) : listing;
}

function listedWhatCameMeanwhile(now: Workspace, ticket: number | undefined): Step {
	const { importing } = now;
	if (importing?.reading === undefined || importing.reading.ticket !== ticket) {
		return { workspace: now };
	}
	const workspace = { ...now, importing: { ...importing, reading: undefined } };
	return importing.steps.filter(newlyAdded).length > importing.reading.added ? listedAsAdded(workspace) : { workspace };
}

function progressChanged(step: Step): Step {
	const { workspace } = step;
	if (workspace.chosen === undefined) {
		return joined(step, classList(workspace, "progress"));
	}
	return { ...step, workspace: { ...workspace, homeProgress: "stale" } };
}

function listing(now: Workspace, className: string, askedLast = now.lists[className]?.askedLast): Step {
	const ticket = now.ticket + 1;
	const lists = { ...now.lists, [className]: { ...now.lists[className], newest: ticket, view: now.lists[className]?.view, askedLast } };
	return { workspace: { ...now, ticket, lists }, requests: [{ call: "listConversations", className, ticket }] };
}

function closedGuide(now: Workspace, guide: Guided): Workspace {
	const { className, typed, box } = guide;
	const closed = { ...now, guides: now.guides.filter((each) => each.id !== guide.id) };
	return withDraft(closed, className, together(draftOf(now, className), typed, box));
}

function closedToCard(now: Workspace, guide: Guided): { closed: Workspace; box?: string } {
	const closed = { ...now, guides: now.guides.filter((each) => each.id !== guide.id) };
	return guide.box === "" ? { closed } : { closed, box: guide.box };
}

function withoutGuide(now: Workspace, className: string): Workspace {
	const here = guideHere(now, className);
	return here === undefined ? now : closedGuide(now, here);
}

function wordsLeftHere(now: Workspace): Workspace {
	const { chosen } = now;
	const guide = chosen === undefined ? undefined : guideHere(now, chosen);
	const ended = guide?.ended === undefined || guide.typed + guide.box === "" ? undefined : guide;
	const cards = chosen === undefined ? [] : failedHere(now, chosen).filter((each) => each.box !== undefined);
	if (chosen === undefined || (ended === undefined && cards.length === 0)) {
		return now;
	}
	const left = withDraft(now, chosen, together(draftOf(now, chosen), ended?.typed ?? "", ended?.box ?? "", ...cards.map((each) => each.box ?? "")));
	const failedAsks = cards.length === 0 ? left.failedAsks : left.failedAsks.map((each) => (cards.includes(each) ? { ...each, box: undefined } : each));
	return { ...(ended === undefined ? left : withGuide(left, { ...ended, typed: "", box: "" })), failedAsks };
}

function triedAgain(guide: Guided, words: string, boxFree: boolean): Guided {
	if (words === "" || (boxFree && guide.box.trim() === "")) {
		return words === "" ? guide : { ...guide, box: words };
	}
	return guide.typed.trim() === "" ? { ...guide, typed: words, how: "write" } : { ...guide, box: together(words, guide.box) };
}

function explaining(now: Workspace, chosen: string, guide: Guided, files: ShownFile[]): Step {
	const { id, question, typed, box } = guide;
	const before = draftOf(now, chosen);
	const closed = closedGuide(now, guide);
	if (guide.fromAnswer && answerShown(now, guide)) {
		return { workspace: closed };
	}
	const { workspace, requests = [] } = asks(modeOf(now, chosen) === "guide" ? withMode(closed, chosen, "answer") : closed, chosen, question, undefined, files);
	const words = draftOf(closed, chosen);
	const explains: Explained = { guide: id, typed, box, before, held: words.trim() === question ? "" : words };
	const kept = now.guides.map((each) => (each.id === id ? { ...each, typed: "", box: "", failed: undefined, unseen: undefined } : each));
	return { workspace: { ...workspace, guides: kept, asking: workspace.asking && { ...workspace.asking, explains } }, requests };
}

function guideBack(now: Workspace): Workspace {
	const { asking } = now;
	const explains = asking?.explains;
	const guide = now.guides.find((each) => each.id === explains?.guide);
	if (asking === undefined || explains === undefined || guide === undefined) {
		return now;
	}
	const { className } = guide;
	const back: Workspace = { ...now, asking: { ...asking, explains: undefined } };
	const words = draftOf(now, className);
	if (now.next?.className === className) {
		return back;
	}
	if (words === explains.held) {
		return withGuide(withDraft(back, className, explains.before), { ...guide, typed: explains.typed, box: explains.box });
	}
	return guideHere(back, className)?.id === guide.id ? withGuide(withDraft(back, className, ""), { ...guide, box: words }) : back;
}

function explainedGuide({ asking, guides }: Workspace): Guided | undefined {
	return guides.find((each) => each.id === asking?.explains?.guide);
}

function withoutEnded(now: Workspace, className: string): Workspace {
	const guide = guideHere(now, className);
	return guide?.ended === undefined || unseenIn(now, className, guide) ? now : withoutGuide(now, className);
}

function withoutAsk(now: Workspace, className: string): Workspace {
	const leftByQuit = now.leftByQuit?.className === className ? undefined : now.leftByQuit;
	return { ...now, leftByQuit };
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

function turnOf({ hint, question }: GuideHint, said: string | null): GuideTurn {
	return { hint, question, said };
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
	const turns = [...guided.shown, turnOf(step, pending.said)];
	const { files = [], ...rest } = guided;
	const held = filesOf(now, className).map((file) => file.id);
	const kept = files.filter((id) => held.includes(id));
	const going: Guided = { ...rest, searched: held, ...(kept.length === 0 ? {} : { files: kept }), pending, failed: undefined, unseen: undefined };
	return {
		workspace: { ...withGuide(now, going), asking: guideAsking(going, pending.said ?? "Another hint"), modes: false, adding: undefined, voice: undefined },
		requests: [...stopsListening(now), guideRequest(going, move, turns)],
	};
}

function backInBox(now: Workspace, className: string, question: string): Workspace {
	return className === now.chosen && draftOf(now, className).trim() === "" ? withDraft(now, className, question) : now;
}

function failedInBox(now: Workspace, className: string, failed: Parameters<typeof withFailed>[2] & { mode: Mode }): Workspace {
	const boxed = backInBox(now, className, failed.question);
	return boxed === now ? withFailed(now, className, failed) : withFailed(withMode(boxed, className, failed.mode), className, { ...failed, inBox: "untouched" });
}

function saysItIsBack(step: Step, before: Workspace, className: string, question: string): Step {
	const { workspace } = step;
	if (workspace.tab !== "ask" || draftOf(workspace, className) !== question || draftOf(before, className) === question) {
		return step;
	}
	const words = "Your question is back in the message box.";
	const others = workspace.questionsBack.filter((each) => each.className !== className);
	const back = { ...workspace, questionsBack: [...others, { className, question, here: true, words }] };
	const { toast } = back;
	return toast === undefined || toast === before.toast ? joined(step, toasted(back, words)) : { ...step, workspace: withNotice(back, withPart(toast, { words })) };
}

function withoutFailed(now: Workspace, className: string, question: string, mode: FailedAsk["mode"]): Workspace {
	const talk = talkOf(now, className);
	const sentAgain = (each: FailedAsk): boolean =>
		each.className === className && each.question === question && (each.mode === "practice") === (mode === "practice") && inSameChat(each, talk);
	const { waiting } = now;
	const waits = waiting?.className === className && waiting.question === question && (waiting.mode === "practice") === (mode === "practice");
	return { ...now, ...(waits ? { waiting: undefined, unseen: undefined } : {}), failedAsks: now.failedAsks.filter((each) => !sentAgain(each)) };
}

function withFailed(now: Workspace, className: string, failed: Omit<FailedAsk, "id" | "className" | "conversation" | "newChat" | "after" | "picked" | "unseen">, chat?: InChat): Workspace {
	const id = now.ticket + 1;
	if (chat !== undefined) {
		return { ...now, ticket: id, failedAsks: [...now.failedAsks, { ...failed, id, className, conversation: chat.conversation, newChat: chat.newChat, after: Infinity, picked: namesOf(now, className, failed.files), unseen: true }] };
	}
	const talk = talkOf(now, className);
	const newChat = talk.conversation === null ? (talk.newChat ?? id) : undefined;
	return {
		...numbered(now, className, newChat),
		ticket: id,
		failedAsks: [...now.failedAsks, { ...failed, id, className, conversation: talk.conversation, newChat, after: talk.replies.length, picked: namesOf(now, className, failed.files), unseen: true }],
	};
}

function toldIn(now: Workspace, told: string): Step {
	const { workspace, requests = [] } = toasted(now, told);
	const before = noticesOf(now);
	return { workspace: withNotices(workspace, noticesOf(workspace).map((each) => (before.includes(each) ? each : { ...each, told }))), requests };
}

function saidIfAway(now: Workspace, className: string, what: "question" | "practice problem", chatOpen = true): Step {
	return chatOpen && now.chosen === className && now.tab === "ask" ? { workspace: now } : toldIn(now, notAnswered(className, what));
}

function nextLeaves(now: Workspace, className: string): Workspace {
	return nothingSaid(now, className) ? withMode(now, className, "answer") : now;
}

function nextInItsChat(now: Workspace, { className, conversation, newChat, question, mode, files }: NonNullable<Workspace["next"]>): Workspace {
	const chat = { conversation, newChat: conversation === null ? (newChat ?? now.ticket + 1) : undefined };
	const known = chatBecomes({ ...now, ticket: now.ticket + 1 }, className, { conversation, newChat }, chat);
	return withFailed(nextLeaves(withDraft(askedFromBox(now, known, className, question), className, ""), className), className, { question, message: "This question was not sent. Press Ask again to send it.", mode, files: [...files], notSent: true }, chat);
}

function nextNotSent(before: Workspace, next: NonNullable<Workspace["next"]>, named = before.chosen): { back: Workspace; words: string } {
	const { className, question } = next;
	const inItsChat = !nextIsOpen(before) && !nextChatGone(before, next) && draftOf(before, className) === question;
	const now = inItsChat ? nextInItsChat(before, next) : before;
	const underGuide = guidesShown(now).some((each) => each.className === className && each.ended === undefined && inSameChat(each, next));
	const here = now.chosen === className;
	const words = `Your next question${named === className ? "" : ` in ${apart(className)}`} was not sent.${inItsChat ? " It is kept in its own chat." : underGuide ? " It is in the message box again when the guide is over." : ""}`;
	return { back: { ...now, next: undefined, questionsBack: [...now.questionsBack.filter((each) => each.className !== className), { className, question, here, words }] }, words };
}

function notAnsweredNorNext(now: Workspace, view: Trouble, className: string, what: "question" | "practice problem", chatOpen = true): Step {
	const { next } = now;
	if (next === undefined || (view.shown === "problem" && view.notYet === true)) {
		return saidIfAway(now, className, what, chatOpen);
	}
	const { back, words } = nextNotSent(now, next, className);
	return saidIfAway(back, className, what, chatOpen).workspace === back ? toasted(back, words) : toldIn(back, `${notAnswered(className, what)} ${words}`);
}

function notAnswered(className: string, what: "question" | "practice problem"): string {
	return `Your ${what} in ${apart(className)} was not answered. Go back to it to try again.`;
}

function waitsOnCard({ mode, stopped, failed }: FailedAsk): { lead: string; tail: string } {
	return stopped === true
		? { lead: "You stopped your question in", tail: ". Go back to it to try again." }
		: failed === true
			? { lead: `Your ${mode === "practice" ? "practice problem" : "question"} in`, tail: " was not answered. Go back to it to try again." }
			: mode === "practice"
				? { lead: "Fathom closed before your practice problem in", tail: " was ready. Go back to it to ask for it again." }
				: { lead: "Fathom closed before your question in", tail: " was answered. Go back to it to try again." };
}

function stoppedByStudent(className: string): string {
	return `You stopped your question in ${apart(className)}. Go back to it to try again.`;
}

export function readyText({ lead, place, tail }: Ready): string {
	return `${lead} ${place}${tail}`;
}

function chatOnScreen(now: Workspace, { className, conversation, newChat }: ReadyChat): boolean {
	const talk = talkOf(now, className);
	return now.chosen === className && now.tab === "ask" && talk.opening === undefined && talk.failed === undefined && inSameChat({ conversation, newChat }, talk);
}

function toldReady(step: Step, ready: Omit<Ready, "id" | "place">): Step {
	const now = step.workspace;
	const { className, what } = ready;
	if (what !== "files" && chatOnScreen(now, ready)) {
		return step;
	}
	const id = now.ticket + 1;
	const place = what !== "files" && what !== "card" && now.chosen === className && now.tab === "ask" ? "another chat" : apart(className);
	const item: Ready = { ...ready, id, place };
	const others = now.ready.filter((each) => what !== "files" || each.what !== what || each.className !== className);
	return joined(step, toasted({ ...now, ticket: id, ready: [...others, item] }, readyText(item), undefined, undoWindow, { ready: id }));
}

function filesReady(before: Workspace, step: Step): Step {
	return lotsListed(before, step.workspace).reduce((sofar, lot) => {
		const now = sofar.workspace;
		const { className, batch, result } = lot;
		const added = importCounts([lot])?.added ?? 0;
		const allIn = now.classes?.shown === "classes" && result?.shown === "done" && !result.stopped && added > 0 && result.files.every((each) => each.imported);
		const more = queuedPaths(now, className).length > 0 || (unfinished(now) && now.importing?.className === className);
		const seen = now.chosen === className && (now.tab === "files" || (now.tab === "ask" && (noFiles(before, className) || (now.addedFrom?.batch === batch && addedShown(now, className)))));
		const taken = earlierFiles(now, className).some((each) => lot.steps.some((step) => step.step === "finished" && step.added === each.added.id));
		const why = !taken ? "" : added === 1 ? " Its name was already taken there." : " Some of their names were already taken there.";
		return !allIn || more || seen ? sofar : toldReady(sofar, { className, conversation: null, what: "files", lead: `Your new ${added === 1 ? "file" : "files"} in`, tail: `${added === 1 ? " is" : " are"} ready.${why}` });
	}, step);
}

function readySeen(before: Workspace, now: Workspace): Workspace {
	const seen = (each: Ready): boolean =>
		each.what === "files"
			? (now.chosen === each.className && now.tab === "files") || (now.chosen !== before.chosen && [now.chosen, before.chosen].includes(each.className))
			: chatOnScreen(now, each);
	return now.ready.some(seen) ? { ...now, ready: now.ready.filter((each) => !seen(each)) } : now;
}

function readyMoved(now: Workspace, change: (ready: Ready) => Ready): Workspace {
	return now.ready.reduce((left, was) => {
		const changed = change(was);
		const is = was.place === apart(was.className) ? { ...changed, place: apart(changed.className) } : changed;
		const notices = noticesOf(left).map((each) => (each.opens?.includes(was.id) === true ? { ...each, text: each.text.replace(readyText(was), () => readyText(is)), parts: partsOf(each).map((part) => (part.ready === was.id ? { ...part, words: readyText(is) } : part)) } : each));
		return withNotices({ ...left, ready: left.ready.map((each) => (each === was ? is : each)) }, notices);
	}, now);
}

export function opensReady(now: Workspace, { opens }: Toast): Ready | undefined {
	return readyShown(now).findLast((each) => opens?.includes(each.id) === true);
}

function listed(now: Workspace, { className, conversation }: ReadyChat): boolean {
	return !isGone(now, conversation === null ? { kind: "class", name: className } : { kind: "chat", className, conversation });
}

export function readyShown(now: Workspace): Ready[] {
	return now.ready.filter((each) => listed(now, each));
}

export function unansweredElsewhere(now: Workspace, className: string): ReadyChat[] {
	const { waiting } = now;
	const held = waiting === undefined ? [] : [{ ...waiting, newChat: waiting.conversation === null ? talkOf(now, waiting.className).newChat : undefined }];
	const talk = talkOf(now, className);
	const here = now.chosen === className && now.tab === "ask" && talk.failed === undefined;
	return [...now.failedAsks, ...held].filter((each) => each.className === className && listed(now, each) && !(here && inSameChat(each, talk)));
}

function awaitingAVisit(now: Workspace): (FailedAsk | Guided)[] {
	return [...now.failedAsks, ...now.guides].filter((each) => each.unseen === true);
}

function goBackWords(all: { className: string }[]): string[] {
	return all.flatMap(({ className }) => [notAnswered(className, "question"), notAnswered(className, "practice problem"), stoppedByStudent(className)]);
}

function goBackNamed(message: Message, now: Workspace): Workspace {
	const [from, to] =
		message.kind === "renamed-class" && message.view.shown === "renamed"
			? [message.name, message.view.name]
			: message.kind === "moved" && message.view.shown === "moved"
				? [message.from, message.view.className]
				: [];
	if (from === undefined || to === undefined || awaitingAVisit(now).some((each) => each.className === from)) {
		return now;
	}
	const named = goBackWords([{ className: to }]);
	const renamed = (toast: Toast): Toast[] =>
		goBackWords([{ className: from }]).reduce<Toast[]>((left, words, at) => {
			const next = named[at] ?? words;
			return left.flatMap((each) => (next !== words && each.text.includes(next) ? unsaid(each, words) : [{ ...each, text: each.text.replace(words, () => next) }]));
		}, [toast]);
	return withNotices(now, noticesOf(now).flatMap(renamed));
}

function visited(before: Workspace, now: Workspace): string[] {
	const left = awaitingAVisit(now);
	const seen = awaitingAVisit(before).filter(({ id }) => !left.some((each) => each.id === id));
	return goBackWords(seen).filter((words) => !goBackWords(left).includes(words));
}

const finishedWords = { lead: "Fathom has finished with your question in", tail: "." };
const noExplanation = "There is no explanation to show. The reply above says why, and your guide is where it was.";
const nextStepUnchecked = "The next step could not be checked against your pages, so it is not shown. You can try this one again.";

function afterFailure(now: Workspace, current: Guided, failed: string): Workspace {
	const { className } = current;
	const here = guideHere(now, className)?.id === current.id;
	const sent = current.pending?.fromBox === true ? (current.pending.said ?? "") : "";
	const guide = triedAgain({ ...current, pending: undefined, failed, unseen: true }, sent, here && className === now.chosen);
	return { ...withGuide(now, guide), asking: undefined };
}

function cancelledQuestion(now: Workspace, className: string, asked: Omit<FailedAsk, "id" | "className" | "conversation" | "newChat" | "after" | "message" | "picked" | "unseen">, otherFiles: boolean, elsewhereInClass?: InChat): Step {
	const { question, mode, files } = asked;
	const here = elsewhereInClass === undefined && now.chosen === className && now.tab === "ask";
	const typed = draftOf(now, className).trim();
	const nextHere = now.next?.className === className ? now.next : undefined;
	if (elsewhereInClass === undefined && nextHere?.mode === mode && typed === question && String(nextHere.files) === String(files)) {
		return toldIn(now, "Stopped.");
	}
	if (elsewhereInClass !== undefined || otherFiles || nextHere !== undefined || (typed !== "" && typed !== question)) {
		const kept: KeptQuestion = { className, conversation: null, question, mode, files: namesOf(now, className, files), stopped: true };
		return toldIn(withFailed(now, className, { ...asked, message: "You stopped this question.", stopped: true, leftByQuit: { withoutFiles: broughtBackWords(now, kept, false, false) } }, elsewhereInClass), `Stopped. Your question is kept in ${here ? "the chat" : elsewhereInClass !== undefined && now.chosen === className ? "its own chat" : apart(className)}.`);
	}
	const back = withMode(withPicks(withDraft(now, className, question), className, files), className, mode === "practice" ? modeOf(now, className) : mode);
	const words = `Stopped. Your question is back in the message box${here ? "" : ` in ${apart(className)}`}.`;
	const others = back.questionsBack.filter((each) => each.className !== className);
	return toldIn({ ...back, questionsBack: [...others, { className, question, here, words }] }, words);
}

function cancelledGuide(now: Workspace, current: Guided): Step {
	const { className, step, pending, question, fromAnswer, followUp, files = [] } = current;
	const here = guideHere(now, className)?.id === current.id;
	const ended = { ...now, asking: undefined };
	if (step === undefined) {
		const { closed, ...ahead } = here || fromAnswer ? { closed: closedGuide(ended, current) } : closedToCard(ended, current);
		return fromAnswer ? toldIn(closed, "Stopped.") : cancelledQuestion(closed, className, { question, mode: "guide", files, followUp, ...ahead }, now.asking?.otherFiles === true, here ? undefined : current);
	}
	const words = pending?.fromBox === true ? pending.said : null;
	const back = withGuide(ended, triedAgain({ ...current, pending: undefined }, words ?? "", here));
	const which = now.chosen !== className ? ` in ${apart(className)}` : !here ? ` on \u201c${apart(question)}\u201d` : now.tab === "ask" ? "" : ` in ${apart(className)}`;
	return toldIn(back, `Stopped. The guide${which} is where it was.`);
}

function notExplained(now: Workspace, guide: Guided, view: Trouble | { shown: "cancelled" }): Step {
	const ended = endedAway(guideBack(now));
	const current = ended.guides.find((each) => each.id === guide.id) ?? guide;
	if (view.shown === "cancelled") {
		return cancelledGuide(ended, current);
	}
	const here = guideHere(ended, guide.className)?.id === guide.id;
	const told = { ...ended, trouble: view.shown === "stopped" ? view.message : now.trouble };
	return notAnsweredNorNext(afterFailure(told, current, view.message), view, guide.className, "question", here);
}

function explained(now: Workspace, view: AskView): Workspace {
	const guide = explainedGuide(now);
	if (guide === undefined) {
		return now;
	}
	const failed = view.shown === "stopped" || (view.shown === "problem" && view.notYet !== true);
	const nextGoesOn = !failed && now.next?.className === guide.className && inSameChat(now.next, guide);
	const refused = "reply" in view && (view.reply.state === "REFUSAL" || view.reply.state === "INTEGRITY_FLAGGED");
	if (nextGoesOn || ("reply" in view && !refused)) {
		return { ...now, guides: now.guides.filter((each) => each !== guide) };
	}
	if (!refused) {
		return now;
	}
	const back = guideBack(now);
	return { ...back, guides: back.guides.map((each) => (each.id === guide.id ? { ...each, failed: noExplanation, unseen: true } : each)) };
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
			return notAnsweredNorNext(afterFailure(ended, current, view.message), view, className, "question", here);
		}
		const { question, fromAnswer, followUp, files = [] } = current;
		const { closed, ...ahead } = here ? { closed: closedGuide(ended, current) } : closedToCard(ended, current);
		const failed = { question, message: view.message, mode: "guide" as const, files, fromAnswer, followUp, ...notYetIn(view), ...ahead };
		if (here) {
			return saysItIsBack(notAnsweredNorNext((fromAnswer ? withFailed : failedInBox)(closed, className, failed), view, className, "question"), closed, className, question);
		}
		return notAnsweredNorNext(withFailed(closed, className, failed, current), view, className, "question", false);
	}
	const notice = view.notice ?? undefined;
	if (view.shown === "unchecked" && current.step !== undefined) {
		const kept: Guided = triedOnce(current) ? { ...current, triedUnchecked: true } : current;
		return saidIfAway(afterFailure(now, { ...kept, notice }, nextStepUnchecked), className, "question", here);
	}
	const shown = current.step !== undefined && current.pending !== undefined ? [...current.shown, turnOf(current.step, current.pending.said)] : current.shown;
	const question = view.understoodAs ?? current.question;
	const typed = current.typed.trim() === current.pending?.said ? "" : current.typed;
	const followUp = current.followUp && view.understoodAs === undefined;
	const next: Guided =
		view.shown === "hint"
			? { ...current, notice, question, followUp, typed, sourcesOpen: false, shown, step: view, ended: undefined, pending: undefined, failed: undefined }
			: { ...current, notice, question, followUp, typed, shown, step: undefined, ended: view, pending: undefined, failed: undefined };
	const step: Step = { workspace: { ...withGuide(now, next), asking: undefined }, requests: peeksFor(now, className, [view.shown === "hint" ? view : undefined]) };
	return toldReady(step, { className, conversation: current.conversation, newChat: current.newChat, ...(view.shown === "hint" ? { what: "step", lead: "A new step of your guide in", tail: " is ready." } : { what: "reply", ...finishedWords }) });
}

function chatLeaving(now: Workspace, { className, conversation }: { className: string; conversation: number | null }): boolean {
	return now.pending.some(({ target }) => target.kind === "chat" && target.className === className && target.conversation === conversation);
}

function namesOf(now: Workspace, className: string, files: string[]): string[] {
	const listed = now.classes?.shown === "classes" ? now.classes.classes.find(({ name }) => name === className) : undefined;
	return (listed?.files ?? []).flatMap((file) => (files.includes(file.id) ? [file.filename] : []));
}

interface Sent {
	what: "question" | "check" | "review" | "files";
	key: string;
}

function notYetIn(view: Trouble): { notYet?: true } {
	return view.shown === "problem" && view.notYet === true ? { notYet: true } : {};
}

function howItEnded({ stopped, notYet, failed }: { stopped?: true | undefined; notYet?: true | undefined; failed?: true | undefined }): { stopped?: true; notYet?: true; failed?: true } {
	return { ...(stopped === undefined ? {} : { stopped }), ...(notYet === undefined ? {} : { notYet }), ...(failed === undefined ? {} : { failed }) };
}

function goesOnFrom(conversation: number | null, followUp: boolean | undefined): { followUp?: true } {
	return conversation !== null && followUp === true ? { followUp } : {};
}

function asKept(now: Workspace, card: FailedAsk): KeptQuestion {
	const { className, conversation, question, mode, picked, stopped, notYet, failed, leftByQuit, followUp } = card;
	const ended = stopped === undefined && notYet === undefined && leftByQuit === undefined ? { failed: true as const } : { stopped, notYet, failed };
	return { className, conversation, question, mode, files: picked, ...howItEnded(ended), ...goesOnFrom(conversation, followUp), ...(goesInBox(now, card) ? {} : { onCard: true }) };
}

function goesInBox(now: Workspace, { className, question, mode, unseen, leftByQuit, notSent, cleared, onCard }: FailedAsk): boolean {
	const belongs = cleared === true || (onCard !== true && (unseen || leftByQuit !== undefined || notSent === true));
	return mode !== "practice" && (belongs || draftOf(now, className) === question);
}

function nextInBox(now: Workspace): FailedAsk | undefined {
	const cards = now.failedAsks.filter((each) => goesInBox(now, each));
	const stay = cards.filter((each) => !chatLeaving(now, each));
	const first = stay.length === 0 ? cards : stay;
	return first.findLast((each) => each.unseen) ?? first.at(-1);
}

function keepsItsGuide({ asking, guides }: Workspace): boolean {
	return guides.some((each) => each.id === (asking?.guide ?? asking?.explains?.guide) && each.step !== undefined);
}

function onlyInBox(now: Workspace): KeptQuestion | undefined {
	return now.waiting?.mode === "practice" ? undefined : now.waiting;
}

function putOnCard(before: Workspace, now: Workspace): Workspace {
	const held = onlyInBox(now);
	if (held === undefined) {
		return now;
	}
	const { workspace, card } = withCard({ ...now, waiting: undefined, leftByQuit: undefined }, { ...held, onCard: true }, talkOf(before, held.className).newChat);
	return draftOf(now, held.className).trim() === held.question ? { ...workspace, failedAsks: workspace.failedAsks.map((each) => (each === card ? { ...card, inBox: "used" } : each)) } : workspace;
}

function onCardOnceOutOfBox(before: Workspace, now: Workspace): Workspace {
	const held = onlyInBox(now);
	const stays = held !== undefined && cameBack(now, held.className) && draftOf(now, held.className).trim() === held.question;
	return stays ? now : putOnCard(before, now);
}

export function unanswered(now: Workspace): KeptQuestion | null {
	const { asking } = now;
	if (asking === undefined || keepsItsGuide(now)) {
		const card = nextInBox(now);
		return now.waiting ?? (card === undefined ? null : asKept(now, card));
	}
	const { className } = asking;
	const guide = now.guides.find((each) => each.id === asking.guide);
	const { conversation } = guide ?? asking.away ?? talkOf(now, className);
	if (guide === undefined) {
		return { className, conversation, question: asking.question, mode: asking.mode ?? "answer", files: asking.picked ?? [] };
	}
	return { className, conversation, question: guide.question, mode: "guide", files: namesOf(now, className, guide.files ?? []), ...goesOnFrom(conversation, guide.followUp) };
}

export function questionsToKeep(now: Workspace): KeptQuestions | null {
	const lastCard = now.failedAsks.at(-1);
	const latest = unanswered(now) ?? (lastCard === undefined ? null : asKept(now, lastCard));
	if (latest === null) {
		return null;
	}
	const { asking, waiting } = now;
	const asks = asking !== undefined && !keepsItsGuide(now);
	const { className, conversation } = latest;
	const card = asks || waiting !== undefined ? undefined : (nextInBox(now) ?? lastCard);
	const place = asks ? (now.guides.find((each) => each.id === asking.guide) ?? asking.away ?? talkOf(now, className)) : (card ?? talkOf(now, className));
	const cards = now.failedAsks.filter((each) => each !== card);
	const inBox = asks ? onlyInBox(now) : undefined;
	const all = [
		...cards.map((each) => ({ question: asKept(now, each), newChat: each.newChat })),
		...(inBox === undefined ? [] : [{ question: inBox, newChat: talkOf(now, inBox.className).newChat }]),
		{ question: latest, newChat: conversation === place.conversation ? place.newChat : undefined },
	];
	const [last = latest, ...others] = all
		.map(({ question, newChat }) => (newChat !== undefined && all.filter((each) => each.question.className === question.className && each.newChat === newChat).length > 1 ? { ...question, newChat } : question))
		.toReversed();
	return { ...last, ...(others.length === 0 ? {} : { others: others.toReversed() }) };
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

function broughtBackWords(now: Workspace, kept: KeptQuestion, hasFiles: boolean, inBox = true): string {
	const gone = kept.files.filter((name) => !filesOf(now, kept.className).some((file) => file.filename === name));
	return [
		kept.mode === "practice"
			? `${kept.notYet === true ? `Nothing for this practice problem was found in the files that were in ${apart(kept.className)} when you asked.` : kept.failed === true ? "This practice problem was not answered." : "Fathom closed before this practice problem was ready."} ${hasFiles ? "Press" : "Once this class has a file, press"} ${inBox ? "Practice problem" : "Ask again"} to ask for it again.`
			: `${kept.stopped === true ? "You stopped this question." : kept.notYet === true ? `This was not found in the files that were in ${apart(kept.className)} when you asked.` : kept.failed === true ? "This question was not answered." : "Fathom closed before this was answered."} ${!inBox ? (hasFiles ? "Press Ask again to send it." : "Once this class has a file, press Ask again to send it.") : hasFiles ? "It is back in the message box, ready to send again." : "Once this class has a file, you can send it again."}`,
		kept.mode === "guide" ? "Guide me starts again from the first step." : "",
		kept.chatGone === true ? "The chat it was asked in could not be opened, so this is a new one." : "",
		gone.length === 0 ? "" : `${gone.map(apart).join(", ")}, which you had picked for it, ${gone.length === 1 ? "was" : "were"} no longer in this class when Fathom opened.`,
	]
		.filter((part) => part !== "")
		.join(" ");
}

function recoveryNotice(now: Workspace, kept: KeptQuestion): NonNullable<Workspace["leftByQuit"]> {
	return { className: kept.className, question: kept.question, message: broughtBackWords(now, kept, true), withoutFiles: broughtBackWords(now, kept, false) };
}

function withCard(now: Workspace, kept: KeptQuestion, newChat?: number): { workspace: Workspace; card: FailedAsk } {
	const { className, conversation, question, mode } = kept;
	const id = now.ticket + 1;
	const files = filesOf(now, className).flatMap((file) => (kept.files.includes(file.filename) ? [file.id] : []));
	const card: FailedAsk = {
		id,
		className,
		conversation,
		newChat: conversation === null ? (newChat ?? id) : undefined,
		after: Infinity,
		question,
		message: broughtBackWords(now, kept, true, false),
		mode,
		files,
		picked: kept.files,
		...howItEnded(kept),
		...goesOnFrom(conversation, kept.followUp),
		leftByQuit: { withoutFiles: broughtBackWords(now, kept, false, false) },
		...(kept.onCard === undefined ? {} : { onCard: kept.onCard }),
		unseen: true,
	};
	return { workspace: { ...now, ticket: id, failedAsks: [...now.failedAsks, card] }, card };
}

function cardsTold(now: Workspace, cards: FailedAsk[]): Step {
	const away = cards.filter((card) => now.chosen !== card.className || now.tab !== "ask" || !inSameChat(card, talkOf(now, card.className)));
	const [card] = away;
	if (card === undefined) {
		return { workspace: now };
	}
	if (away.length === 1) {
		const { className, conversation, newChat } = card;
		return toldReady({ workspace: now }, { className, conversation, newChat, what: "card", ...waitsOnCard(card) });
	}
	const [first = "", second, third] = [...new Set(away.map((each) => each.className))].map(apart);
	const where = second === undefined ? first : third === undefined ? `${first} and ${second}` : `${first} and other classes`;
	return toasted(now, `${String(away.length)} questions in ${where} were not answered. Go back to them to try again.`, undefined, undoWindow, { refused: true });
}

function asCard(now: Workspace, kept: KeptQuestion): Step {
	const { workspace, card } = withCard(now, kept);
	return cardsTold(workspace, [card]);
}

function openedElsewhere(now: Workspace): boolean {
	return now.chosen !== undefined && (!noFiles(now, now.chosen) || now.tab !== "ask" || now.importing !== undefined || now.choosing !== undefined || now.queue.length > 0 || draftOf(now, now.chosen).trim() !== "");
}

function otherWordsLeft(now: Workspace, { className, question, mode }: KeptQuestion): boolean {
	const typed = draftOf(now, className).trim();
	return typed !== "" && (mode === "practice" || typed !== question);
}

function withOtherFiles(now: Workspace, { className, files }: KeptQuestion): boolean {
	const picked = namedIn(now.aimed, className) ?? [];
	const held = filesOf(now, className);
	return held.some((file) => picked.includes(file.id)) && held.some((file) => picked.includes(file.id) !== files.includes(file.filename));
}

function withoutItsWords(now: Workspace, { className, question, mode }: KeptQuestion): Workspace {
	return mode === "practice" || draftOf(now, className).trim() !== question ? now : { ...withDraft(now, className, ""), aimed: Object.fromEntries(Object.entries(now.aimed).filter(([key]) => key !== className)) };
}

function broughtBack(now: Workspace, kept: KeptQuestion | null): Step {
	const elsewhere = openedElsewhere(now);
	if (kept === null || now.classes?.shown !== "classes" || (kept.mode === "practice" && (elsewhere || unanswered(now) !== null))) {
		return { workspace: now };
	}
	const { className, conversation, question, mode } = kept;
	const noLongerKept: Request = { call: "keepQuestion", question: null };
	if (!classNamed(now).includes(className)) {
		return { workspace: now, requests: now.pending.some(({ target }) => target.kind === "class" && target.name === className) ? [] : [noLongerKept] };
	}
	const picked = filesOf(now, className).filter((file) => kept.files.includes(file.filename));
	const files = picked.map((file) => file.id);
	if (elsewhere) {
		return asCard(withoutItsWords(now, kept), kept);
	}
	const otherWords = otherWordsLeft(now, kept);
	if (otherWords && withOtherFiles(now, kept)) {
		const opened = apply(now, { kind: "fresh", className });
		return joined(opened, asCard(opened.workspace, kept));
	}
	const opened = apply(now, conversation === null ? { kind: "fresh", className } : { kind: "chat", className, conversation });
	const back: Workspace = {
		...withPicks(chatBecomes(opened.workspace, className, newConversation, { conversation }), className, namedIn(now.aimed, className) ?? (otherWords ? [] : files)),
		making: now.making,
		leftByQuit: recoveryNotice(now, kept),
	};
	const guided = mode !== "practice" && conversation !== null && now.guides.some((each) => each.className === className && each.conversation === conversation && each.step !== undefined);
	if (guided || otherWords) {
		const { failedAsks, ...asked } = withFailed({ ...withoutItsWords(opened.workspace, kept), aimed: back.aimed }, className, { question, message: broughtBackWords(now, kept, true, false), mode, files, ...howItEnded(kept), ...goesOnFrom(conversation, kept.followUp), leftByQuit: { withoutFiles: broughtBackWords(now, kept, false, false) } });
		return { ...opened, workspace: { ...asked, failedAsks: failedAsks.map((each) => (each.id === asked.ticket ? { ...each, picked: kept.files, after: Infinity } : each)) } };
	}	if (mode === "practice") {
		return conversation === null ? { workspace: back, requests: [...(opened.requests ?? []), noLongerKept] } : { ...opened, workspace: { ...back, waiting: kept, unseen: "practice" } };
	}

	const ticket = back.ticket + 1;
	const itsChat = conversation === null ? numbered({ ...back, ticket }, className, ticket) : back;
	return { ...opened, workspace: { ...withMode(draftOf(now, className).trim() === "" ? withDraft(itsChat, className, question) : itsChat, className, mode), waiting: kept, unseen: undefined } };
}

function broughtBackAsCards(now: Workspace, all: KeptQuestion[], chats: ReadonlyMap<string, number> = new Map()): Step {
	const start: { workspace: Workspace; cards: FailedAsk[]; chats: ReadonlyMap<string, number> } = { workspace: now, cards: [], chats };
	const { workspace, cards } = all.reduce((sofar, each) => {
		const key = each.newChat === undefined ? undefined : chatWords(each.className, each.newChat);
		const { workspace: next, card } = withCard(sofar.workspace, each, key === undefined ? undefined : sofar.chats.get(key));
		return { workspace: next, cards: [...sofar.cards, card], chats: key === undefined || card.newChat === undefined ? sofar.chats : new Map([...sofar.chats, [key, card.newChat]]) };
	}, start);
	return cardsTold(workspace, cards);
}

function severalBroughtBack(now: Workspace, latest: KeptQuestion, others: KeptQuestion[]): Step {
	const names = classNamed(now);
	const listed = names.includes(latest.className);
	const cards = others.filter((each) => names.includes(each.className));
	const start = cards.filter((each) => each.className !== latest.className || each.question !== latest.question).reduce(withoutItsWords, now);
	const allOnCards = (): Step => broughtBackAsCards(withoutItsWords(start, latest), [...cards, latest]);
	const { newChat, ...question } = latest;
	const first = broughtBack(start, question);
	if (listed && (latest.onCard === true || (start.asking !== undefined && question.mode !== "practice"))) {
		return allOnCards();
	}
	if (cards.length === 0) {
		return first;
	}
	if (listed && !openedElsewhere(start) && otherWordsLeft(start, question) && withOtherFiles(start, question)) {
		const opened = apply(start, { kind: "fresh", className: question.className });
		return joined(opened, broughtBackAsCards(opened.workspace, [...cards, latest]));
	}
	if (listed && (first.workspace === start || (openedElsewhere(start) && first.workspace.failedAsks.length > start.failedAsks.length))) {
		return allOnCards();
	}
	const { workspace } = first;
	const opened: Step = { workspace, requests: (first.requests ?? []).filter((each) => each.call !== "keepQuestion") };
	if (!listed || newChat === undefined || question.conversation !== null) {
		return joined(opened, broughtBackAsCards(workspace, cards));
	}
	const chat = talkOf(workspace, question.className).newChat;
	return joined(opened, broughtBackAsCards(workspace, cards, new Map(chat === undefined ? [] : [[chatWords(question.className, newChat), chat]])));
}

function broughtBackFrom(now: Workspace, question: KeptQuestions | null): Step {
	if (question === null || now.classes?.shown !== "classes") {
		return { workspace: now };
	}
	const { others = [], ...latest } = question;
	const step = severalBroughtBack(now, latest, others);
	return step.workspace === now ? step : { ...step, workspace: { ...step.workspace, lastTime: { ...now.lastTime, question } } };
}

function wordsOfListed(now: Workspace, classes: readonly ShownClass[]): Workspace {
	if (now.classes?.shown === "classes") {
		return now;
	}
	const gone = Object.keys(now.drafts).filter((key) => !classes.some(({ name, files }) => key.split("\u0000")[0] === name && (!key.startsWith(`${name}\u0000?`) || files.some((file) => isAbout(key, name, file.id)))));
	return { ...gone.reduce((left, name) => withDraft(left, name, ""), now), guides: now.guides.filter((each) => classes.some(({ name }) => name === each.className)) };
}

export function askingIn(now: Workspace, className: string): boolean {
	return now.asking?.className === className;
}

export function answerComing(now: Workspace, className: string): boolean {
	return askingIn(now, className) && now.asking?.guide === undefined && now.asking?.away === undefined;
}

export function plural(count: number, noun: string): string {
	return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

export function waitingLine(now: Workspace, className: string): string {
	const { asking } = now;
	if (asking === undefined) {
		return "";
	}
	if (asking.stopping !== undefined) {
		return "Stopping…";
	}
	const before = asking.begun === true ? undefined : sentBefore(now, "question");
	if (before !== undefined) {
		return `Waiting for ${before} to finish…`;
	}
	if (asking.claude === "unreached") {
		return "Claude can’t be reached. Trying again…";
	}
	if (asking.claude === "busy") {
		return "Claude is busy. Trying again…";
	}
	if (asking.claude === "retrying") {
		return "Claude had a problem. Trying again…";
	}
	const work = asking.guide !== undefined ? "a hint" : asking.mode === "example" ? "the example" : asking.mode === "practice" ? "the practice problem" : "the answer";
	if (asking.stage.stage === "writing" && (asking.claude !== undefined || asking.late)) {
		return asking.claude === undefined ? "Waiting for Claude…" : asking.claude === "thinking" ? "Claude is thinking…" : `Claude is writing ${work}…`;
	}
	if (asking.late && asking.stage.stage !== "checking") {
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
			return `Writing ${work}…`;
		case "checking":
			if (asking.guide !== undefined) {
				return "Checking the hint…";
			}
			return asking.stage.citations === null || asking.stage.citations === 0 ? "Checking the answer…" : `Checking ${plural(asking.stage.citations, "citation")}…`;
	}
}

function beingWritten({ asking }: Workspace): string | undefined {
	if (asking?.begun !== true) {
		return undefined;
	}
	return asking.guide !== undefined ? "a hint" : asking.mode === "example" ? "an example" : asking.mode === "practice" ? "a practice problem" : "an answer";
}

function underWay(now: Workspace): Sent[] {
	const checks = Object.entries(now.worked).flatMap(([key, { attempt }]): Sent[] => (attempt !== undefined && attempt.view === undefined ? [{ what: "check", key }] : []));
	const reviews = [now.review.session, ...now.review.aside, ...now.review.stopped].flatMap((session): Sent[] => {
		if (session === undefined) {
			return [];
		}
		const works = [...(busy(session) ? [session.phase] : []), ...(session.fetching || session.phase === "writing" ? ["fetching"] : [])];
		return works.map((work) => ({ what: "review", key: workKey(session, work) }));
	});
	const kept = Object.keys(now.review.adding).map((key): Sent => ({ what: "review", key: `add ${key}` }));
	return [...checks, ...reviews, ...kept, ...(now.asking === undefined ? [] : [{ what: "question", key: "" } as const]), ...(unfinished(now) ? [{ what: "files", key: String(now.importing?.batch) } as const] : [])];
}

function inOrderSent(before: Workspace, step: Step): Step {
	const now = step.workspace;
	const askedAnew = step.requests?.some(({ call }) => call === "ask" || call === "guide") === true;
	const isOf = (all: readonly Sent[], each: Sent): boolean => all.some(({ what, key }) => what === each.what && key === each.key);
	const left = underWay(now);
	const known = [...before.sentToClaude, ...underWay(before).filter((each) => !isOf(before.sentToClaude, each))].filter((each) => isOf(left, each) && !(askedAnew && each.what === "question"));
	const sentToClaude = [...known, ...left.filter((each) => !isOf(known, each))];
	const same = sentToClaude.length === now.sentToClaude.length && sentToClaude.every((each, at) => each === now.sentToClaude[at]);
	return same ? step : { ...step, workspace: { ...now, sentToClaude } };
}

function workKey({ ticket }: ReviewSession, work: string): string {
	return `${String(ticket)} ${work}`;
}

function sentBefore(now: Workspace, own: Sent["what"]): string | undefined {
	const at = now.sentToClaude.findIndex(({ what }) => what === own);
	const first = now.sentToClaude.slice(0, at === -1 ? undefined : at).find(({ what }) => what === "check" || what === "review");
	return first === undefined ? undefined : first.what === "check" ? "a check" : "Review";
}

export function filesWaitFor(now: Workspace): string | undefined {
	if (!unfinished(now) || now.stopping !== undefined || now.importing?.steps.length !== 0) {
		return undefined;
	}
	return beingWritten(now) ?? sentBefore(now, "files");
}

export function reviewWaitsFor(now: Workspace, session: ReviewSession): string | undefined {
	const own = workKey(session, busy(session) ? session.phase : "fetching");
	const at = now.sentToClaude.findIndex(({ key }) => key === own);
	const first = now.sentToClaude.slice(0, Math.max(at, 0)).find(({ what }) => what === "check" || what === "review");
	const written = beingWritten(now) ?? (first === undefined ? undefined : first.what === "check" ? "a check" : reviewWork(now, session, first.key));
	return written === undefined ? undefined : `${written} to finish`;
}

function reviewWork(now: Workspace, { ticket, className }: ReviewSession, key: string): string | undefined {
	if (key.startsWith("add ")) {
		return "adding to Review";
	}
	const other = [now.review.session, ...now.review.aside, ...now.review.stopped].find((each) => each !== undefined && key.startsWith(workKey(each, "")));
	return other === undefined || other.ticket === ticket ? undefined : other.className === className ? "another review" : `the review in ${apart(other.className)}`;
}

export function reviewLine(now: Workspace, session: ReviewSession, writing: string): string {
	const waits = reviewWaitsFor(now, session);
	return waits === undefined ? writing : `Waiting for ${waits}\u2026`;
}

export function askingElsewhere(now: Workspace, className: string): string | undefined {
	const { asking } = now;
	if (asking === undefined || askingHere(now, className)) {
		return undefined;
	}
	if (asking.stopping === undefined && asking.guide !== undefined) {
		return `Still writing the next step of your guide in ${asking.className === className ? "another chat" : apart(asking.className)}.`;
	}
	const place = asking.className === className ? "another chat" : apart(asking.className);
	return asking.stopping !== undefined ? "Stopping…" : asking.mode === "practice" ? `Still writing your practice problem in ${place}.` : `Still answering your ${asking.next === true ? "next " : ""}question in ${place}.`;
}

export function guideLoading(now: Workspace, className: string): boolean {
	return now.asking?.guide !== undefined && now.asking.guide === guideHere(now, className)?.id;
}

export function stoppable(now: Workspace, from: string | undefined): string {
	const { asking } = now;
	const place = asking === undefined || (from !== undefined && askingHere(now, from)) ? "" : ` in ${asking.className === from ? "another chat" : apart(asking.className)}`;
	return `${asking?.mode === "practice" || asking?.guide !== undefined ? "writing" : "answering"}${place}`;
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

export function lastWordsDue(now: Workspace): boolean {
	return now.voice?.phase === "finishing" || (now.voice?.phase === "starting" && now.voice.lastWordsDue === true);
}

function stoppedListening(now: Workspace): Step {
	return { workspace: { ...now, voice: now.voice?.phase === "listening" || lastWordsDue(now) ? { phase: "finishing" } : undefined }, requests: [{ call: "stopListening" }] };
}

export function wantsWords(now: Workspace, heard: Heard): boolean {
	if (heard.heard !== "text") {
		return false;
	}
	return now.voice?.phase === "listening" || (lastWordsDue(now) && heard.final);
}

export function cannotAsk(now: Workspace, className: string): boolean {
	return now.asking !== undefined || notOpenToAsk(now, className);
}

function notOpenToAsk(now: Workspace, className: string): boolean {
	const talk = talkOf(now, className);
	return changing(now, className) || talk.opening !== undefined || talk.failed !== undefined || noFiles(now, className);
}

export function canWait(now: Workspace, className: string): boolean {
	return now.asking !== undefined && !notOpenToAsk(now, className) && !guiding(now, className);
}

function nextIsOpen({ next, talks }: Workspace): boolean {
	return next !== undefined && inSameChat(next, namedIn(talks, next.className) ?? newConversation);
}

export function waitsElsewhere(now: Workspace, className: string): Workspace["next"] {
	return now.next?.className === className && !nextIsOpen(now) && guideOfBox(now, className) === undefined ? now.next : undefined;
}

export function filesInBox(now: Workspace, className: string): ShownFile[] {
	const waits = waitsElsewhere(now, className);
	return waits === undefined ? aimedFiles(now, className) : filesOf(now, className).filter((file) => waits.files.includes(file.id));
}

function toNextChat(now: Workspace, next: NonNullable<Workspace["next"]>): Workspace {
	const { className, conversation } = next;
	const left = closedFor(leavingChat(now, className), className, conversation ?? "fresh");
	return { ...backTo(left, className, talkAway(left, className, next) ?? newConversation), next: undefined, modes: false, adding: undefined };
}

function nextChatGone(now: Workspace, { className, conversation }: NonNullable<Workspace["next"]>): boolean {
	return now.changing.some((each) => "moved" in each && each.from === className && each.moved === conversation) || isGone(now, conversation === null ? { kind: "class", name: className } : { kind: "chat", className, conversation });
}

function inNextChat(now: Workspace): Workspace {
	const { next } = now;
	const talk = next && (inSameChat(next, newConversation) ? newConversation : next.away);
	return next === undefined || talk === undefined || nextIsOpen(now) ? now : { ...now, talks: { ...now.talks, [next.className]: talk } };
}

export function nextWaits(now: Workspace, className: string): string | undefined {
	return now.next?.className === className ? `Sends ${nextIsOpen(now) ? "" : "in its own chat "}${whenNextGoes(now, className)}` : undefined;
}

function whenNextGoes(now: Workspace, className: string): string {
	const { asking } = now;
	if (asking === undefined) {
		return changing(now, className) ? "when the change to this class is saved" : "once Undo for the deleted file is gone";
	}
	if (asking.stopping !== undefined) {
		return "as soon as this has stopped";
	}
	const what = asking.mode === "practice" ? "practice problem" : "answer";
	if (askingHere(now, className)) {
		return `when this ${what} is ready`;
	}
	const place = asking.className === className ? "another chat" : apart(asking.className);
	return asking.guide !== undefined ? `when the next step of your guide in ${place} is ready` : `when your ${what} in ${place} is ready`;
}

export function nextGoes(now: Workspace): boolean {
	const { next, pending } = now;
	return next !== undefined && !cannotAsk(inNextChat(now), next.className) && !pending.some(({ target, committing }) => !committing && target.kind === "file" && target.className === next.className);
}

function nextStays(now: Workspace, next: NonNullable<Workspace["next"]>): boolean {
	const { className, question, mode, files } = next;
	const there = inNextChat(now);
	const talk = talkOf(there, className);
	const asLeft = draftOf(now, className) === question && modeOf(now, className) === mode && String(aimedFiles(there, className).map(({ id }) => id)) === String(files);
	return asLeft && inSameChat(next, talk) && talk.failed === undefined && !nextChatGone(now, next) && !noFiles(now, className) && !guiding(there, className);
}

function onlyAsLeft(step: Step, message: Message): Step {
	const now = step.workspace;
	const { next } = now;
	if (next === undefined || nextStays(now, next)) {
		return step;
	}
	const { className, question } = next;
	const elsewhere = !nextIsOpen(now) && !nextChatGone(now, next);
	const opens = elsewhere && ["draft", "heard", "mode"].includes(message.kind);
	if (now.chosen === className && now.tab === "ask" && (opens || !elsewhere || draftOf(now, className) !== question)) {
		return { ...step, workspace: opens ? toNextChat(now, next) : { ...now, next: undefined } };
	}
	const { back, words } = nextNotSent(opens ? { ...toNextChat(now, next), next } : now, next);
	return joined(step, toasted(back, words));
}

function waitsItsTurn(now: Workspace, className: string, question: string): Step {
	if (now.next !== undefined && now.next.className !== className) {
		return toasted(now, `Only one question can wait. Your question in ${apart(now.next.className)} goes first.`);
	}
	if (guiding(now, className)) {
		return toasted(now, guideLoading(now, className) ? "Wait for this step first." : "You can send this once the current answer is in.");
	}
	if (now.next !== undefined || !canWait(now, className)) {
		return { workspace: now };
	}
	const { conversation, newChat } = talkOf(now, className);
	const held = withDraft({ ...boxUsed(now, className), modes: false, adding: undefined }, className, question);
	return { workspace: { ...held, next: { className, conversation, newChat, question, mode: modeOf(now, className), files: aimedFiles(now, className).map(({ id }) => id) } } };
}

function besideOpenChat(now: Workspace, className: string, open: Talk): Workspace {
	const sent = leftAsking(now, className);
	return { ...sent, talks: { ...sent.talks, [className]: open } };
}

function sendsNext(now: Workspace, { className, question, mode, files }: NonNullable<Workspace["next"]>): Step {
	const step = apply({ ...inNextChat(now), next: undefined, chosen: className }, { kind: "send", question });
	const { requests = [] } = step;
	const workspace = nextIsOpen(now) ? step.workspace : nextLeaves(besideOpenChat(step.workspace, className, talkOf(now, className)), className);
	const { chosen, tab, modes, adding, returnTo, voice } = now;
	const failedAsks = now.failedAsks.flatMap((each) => workspace.failedAsks.find(({ id }) => id === each.id) ?? (each.mode !== mode || String(each.files) !== String(files) ? [{ ...each, inBox: undefined }] : []));
	const asking = workspace.asking && { ...workspace.asking, next: true as const };
	return { workspace: { ...workspace, asking, failedAsks, chosen, tab, modes, adding, returnTo, voice }, requests: requests.filter(({ call }) => call !== "stopListening") };
}

export function failedWords(now: Workspace, { className, leftByQuit, message }: FailedAsk): string {
	return leftByQuit !== undefined && noFiles(now, className) ? leftByQuit.withoutFiles : message;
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

function newNameOf(step: ImportStep): string | undefined {
	const name = (step.file.split("/").pop() ?? step.file).normalize();
	const dot = name.lastIndexOf(".");
	if (step.step !== "finished" || !step.imported || step.length === null || dot === -1) {
		return undefined;
	}
	const told = step.message.normalize();
	const start = told.indexOf(`${name.slice(0, dot)} (`);
	const number = /^\(\d+\)/.exec(told.slice(start + dot + 1))?.[0];
	const renamed = `${name.slice(0, dot)} ${number ?? ""}${name.slice(dot)}`;
	return start !== -1 && !told.includes(name) && told.includes(renamed) ? renamed : undefined;
}

function addedAs(steps: ImportStep[]): string {
	const names = steps.map(newNameOf).filter((each) => each !== undefined);
	if (names.length === 0) {
		return "";
	}
	const why = names.length === 1 ? "its name was taken." : "their names were taken.";
	const quoted = names.map((each) => `\u201c${apart(each)}\u201d`);
	return names.length > 3 ? ` ${String(names.length)} were given a number: ${why}` : ` Added as ${[quoted.slice(0, -1).join(", "), ...quoted.slice(-1)].filter((each) => each !== "").join(" and ")}: ${why}`;
}

function withProgress(steps: ImportStep[], progress: ImportStep): ImportStep[] {
	const known = steps.some((step) => step.file === progress.file);
	return known ? steps.map((step) => (step.file === progress.file ? progress : step)) : [...steps, progress];
}

export function newlyAdded(step: ImportStep): boolean {
	return step.step === "finished" && step.imported && step.length !== null;
}

export function finishedWithNothingAdded(step: ImportStep): boolean {
	return step.step === "finished" && step.imported && step.length === null;
}

export function unfinished(now: Workspace): boolean {
	return now.importing !== undefined && now.importing.result === undefined;
}

export function importsOf(now: Workspace, className?: string): Importing[] {
	const all = now.importing === undefined ? now.imported : [...now.imported, now.importing];
	return all.filter((each) => className === undefined || each.className === className);
}

function lastPart(path: string): string {
	return path.split("/").pop() ?? path;
}

function pathsTried(lot: Batch): string[] {
	const { steps = [], result }: Partial<Importing> = lot;
	const cutShort = result !== undefined && (result.shown !== "done" || result.stopped);
	return cutShort ? lot.paths.filter((file) => steps.some((step) => step.step === "finished" && step.file === file)) : lot.paths;
}

export function outcomesOf(now: Workspace, className?: string): Importing[] {
	const lots = importsOf(now);
	return lots.flatMap((each, at) => {
		if (className !== undefined && each.className !== className) {
			return [];
		}
		const later = [...lots.slice(at + 1), ...now.queue].filter((lot) => lot.className === each.className);
		const paths = later.flatMap(pathsTried);
		const wentIn = lots.slice(at + 1).filter((lot) => lot.className === each.className).flatMap((lot) => lot.steps).flatMap((step) => (step.step === "finished" && step.imported && !each.paths.includes(step.file) ? [step.file] : []));
		const kept = <Outcome extends { file: string; imported: boolean }>(outcomes: Outcome[]): Outcome[] => {
			const names = paths.map(lastPart);
			const repaired = [...new Set(wentIn)].map(lastPart);
			const takenOff = [...(each.takenOff ?? [])];
			return outcomes.filter(({ file, imported }) => {
				const off = takenOff.indexOf(file);
				if (off !== -1) {
					takenOff.splice(off, 1);
					return false;
				}
				if (imported && each.earlier !== true) {
					return true;
				}
				if (paths.includes(file)) {
					return false;
				}
				if (imported && file.includes("/")) {
					return true;
				}
				const sameName = file.includes("/") ? repaired : names;
				const taken = sameName.indexOf(lastPart(file));
				return taken === -1 || sameName.splice(taken, 1).length === 0;
			});
		};
		const finished = kept(each.steps.filter((step) => step.step === "finished"));
		const steps = each.steps.filter((step) => step.step !== "finished" || finished.includes(step));
		const { result } = each;
		return [{ ...each, steps, result: result?.shown === "done" ? { ...result, files: kept(result.files) } : result }];
	});
}

export function queuedPaths(now: Workspace, className?: string): string[] {
	return now.queue.filter((each) => (className === undefined || each.className === className) && !isGone(now, { kind: "class", name: each.className })).flatMap((each) => each.paths);
}

export function latestImports(imports: readonly Importing[]): readonly Importing[] {
	const latest = imports.filter((each) => each.earlier !== true);
	return latest.length === 0 ? imports : latest;
}

export function importCounts(imports: readonly Importing[], sayName: (step: ImportStep) => boolean = () => true): { added: number; total: number; stopped: boolean; words: string } | undefined {
	const done = latestImports(imports).flatMap(({ steps, result }) => (result?.shown === "done" ? [{ steps, result }] : []));
	const total = done.flatMap(({ result }) => result.files).length;
	if (total === 0) {
		return undefined;
	}
	const added = done.flatMap(({ steps, result }) => result.files.filter(({ file, imported }) => imported && !steps.some((step) => step.file === file && finishedWithNothingAdded(step)))).length;
	const stopped = done.some(({ result }) => result.stopped && result.files.length > 0);
	return { added, total, stopped, words: `${stopped ? "Stopped. " : ""}${String(added)} of ${plural(total, "file")} added.${addedAs(done.flatMap(({ steps }) => steps).filter(sayName))}` };
}

export interface NameTaken {
	earlier: ShownFile;
	added: ShownFile;
}

function nameTaken(now: Workspace, className: string, step: ImportStep): NameTaken | undefined {
	const files = filesOf(now, className);
	const added = files.find(({ id, filename }) => step.step === "finished" && id === step.added && filename.normalize() === newNameOf(step));
	const earlier = files.find(({ id, filename }) => step.step === "finished" && id === step.nameTakenBy && asRead(filename) === asRead(lastPart(step.file)));
	return added === undefined || earlier === undefined ? undefined : { earlier, added };
}

export function earlierFiles(now: Workspace, className: string): NameTaken[] {
	const ended = importsOf(now, className).filter(({ result, listing }) => result !== undefined && listing !== true);
	const taken = ended.flatMap(({ steps }) => {
		const together = steps.flatMap((step) => (step.step === "finished" ? [step.added] : []));
		return steps.flatMap((step) => nameTaken(now, className, step) ?? []).filter(({ earlier }) => !now.keptEarlier.includes(earlier.id) && !together.includes(earlier.id));
	});
	return taken.filter(({ earlier }, at) => !taken.slice(at + 1).some((each) => each.earlier === earlier));
}

export function earlierWords(className: string, taken: NameTaken[]): string {
	const [first, ...others] = taken;
	if (first === undefined) {
		return "";
	}
	return others.length === 0
		? `${apart(first.earlier.filename)} was already in ${apart(className)}, so the new one is called ${apart(first.added.filename)}.`
		: `${plural(taken.length, "file")} of the same names were already in ${apart(className)}, so the new ones have a number in their names.`;
}

export function summaryOf(now: Workspace, className: string, imports: readonly Importing[]): ReturnType<typeof importCounts> {
	const offered = earlierFiles(now, className).map(({ added }) => added.id);
	return importCounts(imports, (step) => step.step !== "finished" || step.added === undefined || (!awaitsList(now) && !offered.includes(step.added) && nameTaken(now, className, step) !== undefined));
}

function notBegun(batch: Batch, trouble?: ImportView): Importing {
	const files = batch.paths.map((file) => ({ file, imported: false, message: "" }));
	return { ...batch, steps: [], result: trouble ?? { shown: "done", className: batch.className, files, stopped: true } };
}

function heldBack(now: Workspace, className: string): boolean {
	return changing(now, className) || now.pending.some(({ target, committing }) => owner(target) === className && (target.kind === "class" || (target.kind === "file" && !committing)));
}

function nextLot(now: Workspace): Batch | undefined {
	return unfinished(now) ? undefined : now.queue.find((each) => !heldBack(now, each.className));
}

function nextImport(step: Step): Step {
	const now = step.workspace;
	const next = nextLot(now);
	if (next === undefined) {
		return step;
	}
	const importing = { ...next, steps: [], result: undefined };
	const workspace = { ...now, queue: now.queue.filter((each) => each !== next), importing, imported: importsOf(now), stopping: undefined };
	return { workspace, requests: [...(step.requests ?? []), { call: "importFiles", ...next }] };
}

function notingWaiting(before: Workspace, step: Step): Step {
	const { queue, importing } = step.workspace;
	if (queue === before.queue || (queue.length === 0 && before.queue.length === 0)) {
		return step;
	}
	const beginning = importing !== undefined && before.queue.some((each) => each.batch === importing.batch) ? [importing] : [];
	const waiting = [...beginning, ...queue].map(({ className, paths }) => ({ className, paths }));
	return { ...step, requests: [{ call: "noteWaiting", waiting }, ...(step.requests ?? [])] };
}

function refusedFiles(now: Workspace): RefusedFiles[] {
	const lots = outcomesOf(now).map(({ className, steps }) => ({ className, files: steps.flatMap((step) => (step.step === "finished" && !step.imported ? [{ file: lastPart(step.file), message: step.message }] : [])) })).filter(({ files }) => files.length > 0);
	return [...new Set(lots.map(({ className }) => className))].map((className) => ({ className, files: lots.filter((lot) => lot.className === className).flatMap(({ files }) => files) }));
}

function notingRefused(before: Workspace, step: Step): Step {
	const now = step.workspace;
	if (now.importing === before.importing && now.imported === before.imported && now.queue === before.queue) {
		return step;
	}
	const refused = refusedFiles(now);
	return JSON.stringify(refused) === JSON.stringify(refusedFiles(before)) ? step : { ...step, requests: [...(step.requests ?? []), { call: "noteRefused", refused }] };
}

function withListsTold(now: Workspace): Workspace {
	const told = (each: Importing): Importing => (each.listing === true && each.result?.shown === "done" ? { ...each, told: true } : each);
	return { ...now, importing: now.importing && told(now.importing), imported: now.imported.map(told) };
}

function stopSays(now: Workspace): Step {
	const all = outcomesOf(now).filter((each) => each.earlier !== true);
	const last = all.at(-1);
	const counts = importCounts(all);
	const saidHere = last !== undefined && now.chosen === last.className && (now.tab === "files" || (now.tab === "ask" && now.addedFrom?.batch === last.batch && addedShown(now, last.className)));
	const others = all.some((each) => each.className !== last?.className && each.result?.shown === "done" && each.result.stopped);
	if (counts?.stopped !== true || (saidHere && !others)) {
		return { workspace: now };
	}
	const { added, total } = counts;
	const stay = added === 1 ? "The file already added stays" : `The ${String(added)} files already added stay`;
	const stopSaid = added === 0 ? "Stopped. No files were added." : `Stopped. ${stay}, and ${String(total - added)} ${total - added === 1 ? "was" : "were"} not added.`;
	return toldIn({ ...now, stopSaid }, stopSaid);
}

const repliesWithPictures = 12;

function peeksFor(now: Workspace, className: string, replies: ({ citations: Citation[] } | undefined)[]): Request[] {
	const citedIn = (some: typeof replies): string[] => some.flatMap((reply) => reply?.citations ?? []).map((citation) => citation.passageId);
	const pictured = new Set(citedIn(replies.filter((reply) => (reply?.citations.length ?? 0) > 0).slice(-repliesWithPictures)));
	return [...new Set(citedIn(replies))].flatMap((passageId): Request[] => {
		const known = now.peeks[peekKey(className, passageId)];
		const picture = known?.picture ?? null;
		const wordsOnly = !pictured.has(passageId);
		return (picture !== null && picture.earlier !== true) || (wordsOnly && known !== undefined) ? [] : [{ call: "peekSource", className, passageId, ...(wordsOnly ? { wordsOnly } : {}) }];
	});
}

export function pickedFilesWords(picked: number): string {
	return picked === 1 ? "the file you picked" : "the files you picked";
}

export function notCovered({ pickedFiles = [] }: SavedReply, filesMayDiffer: boolean): string {
	return `Not covered by ${pickedFiles.length === 0 ? (filesMayDiffer ? "the files it searched" : "your files") : pickedFilesWords(pickedFiles.length)}`;
}

export function refusalReason(reply: SavedReply): string | undefined {
	const picked = reply.pickedFiles?.length ?? 0;
	return reply.state === "REFUSAL" && picked > 0 ? `${picked === 1 ? "The file you picked does" : "The files you picked do"} not cover this.` : undefined;
}

export function noSolvedProblem({ reply, mode }: Said): boolean {
	return !reply.nothingMatched && (mode === "example" || mode === "practice");
}

export function refusalText(now: Workspace, className: string, said: Said): string {
	const { reply, mode } = said;
	const picked = reply.pickedFiles?.length ?? 0;
	const searchedOthers = picked === 0 && mayFindMore(now, className, said);
	if (searchedOthers && (reply.nothingMatched || mode === "answer")) {
		return reply.nothingMatched ? "Nothing in the files Fathom searched matched this question." : "Fathom did not find what you asked for in the files it searched.";
	}
	if (!reply.nothingMatched && mode !== "answer") {
		const files = picked > 0 ? pickedFilesWords(picked) : searchedOthers ? "the files it searched" : "your files for this class";
		return noSolvedProblem(said) ? `Fathom found no solved problem on this in ${files}.${filesToAnswerFrom(now, className, said) === undefined ? "" : " Answer now may still answer it."}` : `Fathom did not find what you asked for in ${files}.`;
	}
	const reason = refusalReason(reply) ?? "Your files for this class do not cover this.";
	return reply.nothingMatched ? `${reason} Nothing in ${picked > 0 ? pickedFilesWords(picked) : "them"} matched the question.` : reason;
}

export const uncheckedAnswer = "This answer could not be checked against your files, so it is not shown.";
export const uncheckedStep = "This step could not be checked against your pages, so it is not shown.";

export function nothingToGuide(now: Workspace, guided: Guided): string {
	const { answer, newFiles } = waysOnFrom(now, guided);
	const files = guided.files !== undefined ? pickedFilesWords(guided.files.length) : newFiles ? "the files Fathom searched" : "your files for this class";
	return `Nothing in ${files} covers this question, so there is nothing to guide you through.${answer !== "offered" ? "" : " Answer now may still answer it."}`;
}

function filesAsked(now: Workspace, className: string, { reply, pickedIds }: Said): ShownFile[] {
	return filesOf(now, className).filter((file) => (pickedIds === undefined ? reply.pickedFiles?.includes(file.filename) === true : pickedIds.includes(file.id)));
}

function addedSince(files: ShownFile[], { reply, searched }: Said): ShownFile[] {
	return files.filter(({ id, addedAt }) => searched?.includes(id) === false || (addedAt !== null && Date.parse(addedAt) > Date.parse(reply.askedAt)));
}

function toSecond(time: string): string {
	return time.slice(0, "2026-12-20T10:00:00".length);
}

function askedKey({ askedAt, question }: SavedReply): string {
	return `${toSecond(askedAt)} ${question}`;
}

function noteMoved(now: Workspace, from: string, number: number, to: string, undoing: boolean): Workspace["movedChats"] {
	const { conversation, replies } = talkOf(now, from);
	const chat = chatsOf(now, from).find((each) => each.number === number);
	const [first, last] = conversation === number && replies.length > 0 ? [replies[0]?.reply.askedAt, replies.at(-1)?.reply.askedAt] : [chat?.startedAt, chat?.lastAskedAt];
	if (first === undefined || last === undefined) {
		return now.movedChats;
	}
	const { [toSecond(first)]: before, ...others } = now.movedChats;
	const until = toSecond(last);
	return undoing && before?.home === to && until <= before.until ? others : { ...others, [toSecond(first)]: { home: before === undefined ? from : until <= before.until ? before.home : undefined, until } };
}

function mayBeElsewhere(now: Workspace, className: string, { reply, mode }: Said): boolean {
	const started = toSecond(talkOf(now, className).replies[0]?.reply.askedAt ?? "");
	const move = Object.hasOwn(now.movedChats, started) ? now.movedChats[started] : undefined;
	return mode === undefined || (move !== undefined && toSecond(reply.askedAt) <= move.until);
}

export function filesInBeforeThoseUnderACard(now: Workspace, className: string): ShownFile[] {
	const { importing, addedFrom } = now;
	if (importing === undefined || !unfinished(now) || importing.batch !== addedFrom?.batch || importing.className !== className) {
		return filesOf(now, className);
	}
	const added = importing.steps.filter(newlyAdded).map((step) => newNameOf(step) ?? lastPart(step.file).normalize());
	return filesOf(now, className).filter((file) => !added.includes(file.filename.normalize()));
}

export function mayFindMore(now: Workspace, className: string, said: Said): boolean {
	return addedSince(filesInBeforeThoseUnderACard(now, className), said).length > 0 || mayBeElsewhere(now, className, said);
}

export function askAgainHelps(now: Workspace, className: string, said: Said): boolean {
	return leftOut(now, className, said) ? addedSince(filesInBeforeThoseUnderACard(now, className), said).length > 0 : mayFindMore(now, className, said);
}

export function leftOut(now: Workspace, className: string, said: Said): boolean {
	const { pickedFiles = [] } = said.reply;
	const asked = filesAsked(now, className, said);
	const mayBeRenamed = said.pickedIds === undefined ? pickedFiles.length - asked.length : 0;
	return pickedFiles.length > 0 && filesInBeforeThoseUnderACard(now, className).length - asked.length > mayBeRenamed;
}

function aimedAsAsked(now: Workspace, className: string, said: Said): Workspace {
	return aimedWith(now, className, addedSince(filesOf(now, className), said), (said.reply.pickedFiles ?? []).length === 0 ? undefined : filesAsked(now, className, said));
}

function aimedWith(now: Workspace, className: string, added: ShownFile[], picked: ShownFile[] | undefined): Workspace {
	const aimed = aimedFiles(now, className);
	if (aimed.length === 0 || added.length === 0 || aimed.some((file) => added.includes(file))) {
		return now;
	}
	const asked = picked?.filter((file) => !added.includes(file));
	if (asked !== undefined && (asked.length !== aimed.length || !asked.every((file) => aimed.includes(file)))) {
		return now;
	}
	const searched = asked === undefined ? [] : [...aimed, ...added];
	return withPicks(now, className, searched.map((file) => file.id));
}

function guideFiles(now: Workspace, guide: Guided): ShownFile[] {
	return filesOf(now, guide.className).filter((file) => guide.files?.includes(file.id) === true);
}

export interface WaysOn {
	answer: "offered" | "off" | undefined;
	again: boolean;
	newFiles: boolean;
}

export function waysOnFrom(now: Workspace, guide: Guided): WaysOn {
	const newFiles = filesInBeforeThoseUnderACard(now, guide.className).some((file) => !guide.searched.includes(file.id));
	const answer = guide.shown.length === 0 || (guide.fromAnswer && answerShown(now, guide)) ? undefined : guide.files !== undefined && guideFiles(now, guide).length === 0 ? "off" : "offered";
	return { answer, again: newFiles || guide.ended?.shown === "unchecked", newFiles };
}

function answerShown(now: Workspace, { className, question }: Guided): boolean {
	return talkOf(now, className).replies.some(({ reply }) => (reply.understoodAs ?? reply.question) === question);
}

export function filesToAnswerFrom(now: Workspace, className: string, said: Said): ShownFile[] | undefined {
	const files = filesAsked(now, className, said);
	return files.length === 0 && (said.reply.pickedFiles?.length ?? 0) > 0 ? undefined : files;
}

function answered(before: Workspace, asked: AskView): Step {
	const now = explained(before, asked);
	const { picked, pickedIds, searched } = now.asking ?? {};
	const view: AskView =
		picked !== undefined && (asked.shown === "answered" || asked.shown === "unsaved") ? { ...asked, reply: { ...asked.reply, pickedFiles: picked } } : asked;
	if (view.shown === "problem" || view.shown === "stopped" || view.shown === "cancelled") {
		const guide = explainedGuide(now);
		if (guide !== undefined) {
			return notExplained(now, guide, view);
		}
		if (now.asking !== undefined) {
			const { className, question, mode = "answer", pickedIds: files = [], away } = now.asking;
			const ended = endedAway(now);
			const chat = away && { conversation: away.conversation, newChat: away.newChat };
			if (view.shown === "cancelled") {
				return mode === "practice" ? toldIn(ended, "Stopped. No practice problem was made.") : cancelledQuestion(ended, className, { question, mode, files }, now.asking.otherFiles === true, chat);
			}
			const asked = { question, message: view.message, files, signedOut: view.shown === "problem" && view.signedOut === true, ...notYetIn(view) };
			const failed = mode === "practice" || away !== undefined ? withFailed(ended, className, { ...asked, mode }, chat) : failedInBox(ended, className, { ...asked, mode });
			return saysItIsBack(notAnsweredNorNext(failed, view, className, mode === "practice" ? "practice problem" : "question", away === undefined), ended, className, question);
		}
		return { workspace: view.shown === "stopped" ? { ...now, trouble: view.message } : now };
	}
	const chat = now.asking?.away ?? talkOf(now, view.className);
	const mode = now.asking?.mode ?? "answer";
	const askedAs: AskedAs = { mode, ...(searched === undefined ? {} : { searched }), ...(view.notice === null ? {} : { notice: view.notice }), ...(pickedIds === undefined ? {} : { pickedIds }) };
	const unanswerable = view.reply.state === "REFUSAL" || view.reply.state === "INTEGRITY_FLAGGED";
	const words = unanswerable ? finishedWords : { lead: `Your ${mode === "practice" ? "practice problem" : mode === "example" ? "worked example" : "answer"} in`, tail: " is ready." };
	if (view.shown === "unsaved") {
		const said: Said = { reply: view.reply, unsaved: view.message, ...(view.kept === undefined ? {} : { kept: view.kept }), ...askedAs };
		const kept: Step = {
			workspace: endedAway(withReply(now, view.className, null, said)),
			requests: peeksFor(now, view.className, [view.reply]),
		};
		return toldReady(kept, { className: view.className, conversation: chat.conversation, newChat: chat.newChat, what: "reply", ...words });
	}
	const said: Said = { reply: view.reply, unsaved: null, savedIndex: nextInLibrary(chat.replies), ...askedAs };
	const step = listing({ ...endedAway(withReply(now, view.className, view.conversation, said)), asked: { ...now.asked, [askedKey(view.reply)]: askedAs } }, view.className, chat.conversation === null ? view.conversation : undefined);
	const withMap = joined(step, mapping(step.workspace, view.className));
	const saved = { workspace: withMap.workspace, requests: [...(withMap.requests ?? []), ...peeksFor(now, view.className, [view.reply])] };
	const { state, citations } = view.reply;
	const told = toldReady(saved, { className: view.className, conversation: view.conversation, what: "reply", ...words });
	return citations.length > 0 && (state === "GROUNDED" || state === "PARTIAL") ? progressChanged(told) : told;
}

function loadConversation(now: Workspace, className: string, conversation: number): Step {
	const ticket = now.ticket + 1;
	const was = talkOf(now, className);
	const talk = { ...newConversation, conversation, opening: ticket, goTo: was.conversation === conversation ? was.goTo : undefined };
	return {
		workspace: { ...now, ticket, talks: { ...now.talks, [className]: talk } },
		requests: [{ call: "showConversation", className, conversation, ticket }],
	};
}

const newClassWaiting = "The new class is made as soon as Fathom finishes what it is doing.";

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

function pickedNamed(now: Workspace, className: string, { pickedFiles = [] }: SavedReply): { pickedIds?: string[] } {
	const files = now.classes?.shown === "classes" ? now.classes.classes.find((each) => each.name === className)?.files : undefined;
	const pickedIds = (files ?? []).filter((file) => pickedFiles.includes(file.filename)).map((file) => file.id);
	return pickedIds.length === 0 || pickedIds.length !== pickedFiles.length ? {} : { pickedIds };
}

function shown(now: Workspace, className: string, ticket: number, view: ConversationView): Step {
	const talk = namedIn(now.talks, className);
	if (talk?.opening !== ticket || (view.shown === "conversation" && (view.className !== className || view.conversation !== talk.conversation))) {
		return { workspace: now };
	}
	const opened: Talk =
		view.shown === "conversation"
			? { ...newConversation, conversation: view.conversation, replies: view.replies.map((reply, savedIndex) => ({ reply, unsaved: null, savedIndex, ...pickedNamed(now, className, reply), ...(Object.hasOwn(now.asked, askedKey(reply)) ? now.asked[askedKey(reply)] : {}) })), goTo: talk.goTo }
			: { ...talk, opening: undefined, failed: view.message };
	const trouble = view.shown === "stopped" ? view.message : now.trouble;
	const replies = view.shown === "conversation" ? view.replies : [];
	const cites = replies.some((reply) => reply.citations.length > 0);
	const step: Step = { workspace: { ...now, trouble, talks: { ...now.talks, [className]: opened } }, requests: peeksFor(now, className, replies) };
	return cites && namedIn(now.maps, className) === undefined ? joined(step, mapping(step.workspace, className)) : step;
}

function peeked(now: Workspace, view: SourceView): Workspace {
	if (view.shown === "source" && view.wordsOnly === true && (now.peeks[peekKey(view.className, view.passageId)]?.picture ?? null) !== null) {
		return now;
	}
	return view.shown === "source" ? { ...now, peeks: { ...now.peeks, [peekKey(view.className, view.passageId)]: view } } : now;
}

function withoutWaiting(source: SourceView): SourceView {
	const words = { ...source };
	if (words.shown === "source") {
		delete words.wordsOnly;
	}
	return words;
}

function settled(reading: NonNullable<Workspace["reading"]>, source: SourceView): NonNullable<Workspace["reading"]> {
	const canTurn = source.shown === "source" && source.picture !== null;
	return { ...reading, source, page: canTurn ? reading.page : reading.citation.pageOrSlide };
}

function opened(now: Workspace, view: SourceReply): Workspace {
	const { reading } = now;
	if (reading?.className !== view.className || reading.citation.passageId !== view.passageId) {
		return now;
	}
	if (reading.source !== undefined && (view.shown === "problem" || view.shown === "stopped")) {
		return { ...now, reading: settled(reading, withoutWaiting(reading.source)) };
	}
	return { ...now, reading: settled(reading, view) };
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
	const wanted = pickedIn(now, className) ?? [];
	return filesOf(now, className).filter((file) => wanted.includes(file.id));
}

export function noFileMatches(now: Workspace): string {
	return `No file matches \u201c${apart(now.filter?.trim() ?? "")}\u201d`;
}

export function filesToPick(now: Workspace, className: string): { found: ShownFile[]; alsoPicked: ShownFile[] } {
	const found = rank(filesOf(now, className).map((file) => ({ label: file.filename, file })), now.filter ?? "").map(({ file }) => file);
	return { found, alsoPicked: aimedFiles(now, className).filter((file) => !found.includes(file)) };
}

interface TopicLink {
	from: number;
	to: number;
	page: number;
}

const linksRead = new WeakMap<number[], TopicLink[]>();

export function linksIn(links: number[]): TopicLink[] {
	const known = linksRead.get(links);
	if (known !== undefined) {
		return known;
	}
	const found = Array.from({ length: Math.floor(links.length / 3) }, (_, at) => ({ from: links[3 * at] ?? 0, to: links[3 * at + 1] ?? 0, page: links[3 * at + 2] ?? 0 }));
	linksRead.set(links, found);
	return found;
}

interface CourseMap {
	files: MapFile[];
	links: number[];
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
	let kept = 0;
	const places = files.flatMap((file) => file.topics.map(() => (left.includes(file) ? kept++ : undefined)));
	const map = {
		files: left,
		links: linksIn(links).flatMap(({ from, to, page }) => {
			const [source, target] = [places[from], places[to]];
			return source === undefined || target === undefined ? [] : [source, target, page];
		}),
	};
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
	return topicNamed(now, className, now.topics[className]) ?? topicNamed(now, className, now.mapStart) ?? all.find((each) => each.topic.questions > 0) ?? all[0];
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
	const id = idAfterMap(now, className, now.topics[className], view);
	return id === undefined || id === now.topics[className] ? now.topics : { ...now.topics, [className]: id };
}

function idAfterMap(now: Workspace, className: string, id: string | undefined, view: MapView): string | undefined {
	const was = topicNamed(now, className, id);
	if (view.shown !== "map" || was?.file.documentId === undefined) {
		return id;
	}
	const file = view.files.find((each) => each.documentId === was.file.documentId);
	return file?.topics.find((each) => each.firstPage === was.topic.firstPage && each.lastPage === was.topic.lastPage)?.id ?? id;
}

function mapStarted(now: Workspace, className: string): Workspace {
	return now.tab === "map" && now.chosen === className ? { ...now, mapStart: chosenTopic(now, className)?.topic.id } : now;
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
	startedAt: string;
	firstQuestion: string;
	title: string | null;
	questions: number;
	lastAskedAt: string;
}

export function chatName(chat: { firstQuestion: string; title: string | null }): string {
	return chat.title ?? chat.firstQuestion;
}

function usedAt(chat: { lastAskedAt: string }): number {
	return Date.parse(chat.lastAskedAt) || 0;
}

function knownTimes({ view, arrived = {} }: Listing): Map<number, string> {
	const rows = view?.shown === "conversations" ? view.conversations : [];
	return new Map([...rows.map((each) => [each.number, each.lastAskedAt] as const), ...Object.entries(arrived).map(([number, at]) => [Number(number), at] as const)]);
}

function lastUsedFirst(listed: Listing, view: ConversationsView): ConversationsView {
	if (view.shown !== "conversations" || view.conversations.length === 0) {
		return view;
	}
	const known = knownTimes(listed);
	const timed = view.conversations.map((chat) => {
		const lastAskedAt = known.get(chat.number) ?? chat.lastAskedAt;
		const [at, wasAt] = [usedAt(chat), usedAt({ lastAskedAt })];
		return wasAt > at ? { at: wasAt, chat: { ...chat, lastAskedAt } } : { at, chat };
	});
	const conversations = timed.sort((a, b) => b.at - a.at || b.chat.number - a.chat.number).map(({ chat }) => chat);
	return { ...view, conversations: listed.askedLast === undefined ? conversations : putFirst(conversations, listed.askedLast, 0) };
}

function putFirst(conversations: ConversationSummary[], number: number, at: number): ConversationSummary[] {
	const [first] = conversations;
	const chat = conversations.find((each) => each.number === number);
	if (first === undefined || chat === undefined || (first === chat && usedAt(chat) >= at)) {
		return conversations;
	}
	const lastAskedAt = new Date(Math.max(at, usedAt(first) + 1)).toISOString();
	return [{ ...chat, lastAskedAt }, ...conversations.filter((each) => each !== chat)];
}

function usedNow(now: Workspace, className: string, conversation: number | null): Workspace["lists"] {
	const listed = now.lists[className];
	if (listed?.view?.shown !== "conversations" || conversation === null) {
		return now.lists;
	}
	const view = { ...listed.view, conversations: putFirst(listed.view.conversations, conversation, now.clock?.at ?? 0) };
	return { ...now.lists, [className]: { ...listed, view, askedLast: conversation } };
}

function orderedByTime(now: Workspace, className: string, arrived: number, lastAskedAt: string | undefined): Workspace {
	const listed = now.lists[className] ?? { newest: 0, view: undefined };
	const times = lastAskedAt === undefined ? listed.arrived : { ...listed.arrived, [arrived]: lastAskedAt };
	return { ...now, lists: { ...now.lists, [className]: { ...listed, askedLast: undefined, arrived: times } } };
}

export function goesFirst(before: Workspace, now: Workspace): boolean {
	const className = now.asking?.className;
	return before.asking === undefined && className !== undefined && chatsOf(before, className)[0]?.number !== chatsOf(now, className)[0]?.number;
}

export function chatsOf(now: Workspace, className: string): Chat[] {
	const view = now.lists[className]?.view;
	return view?.shown === "conversations"
		? view.conversations.filter((each) => !isGone(now, { kind: "chat", className, conversation: each.number }))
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
	asked?: true;
	chat?: string;
	page?: FoundPage & { file: string; place: string; elsewhere: boolean };
	message: Message;
}

const shownOpens = 3;
const nameNeeded = "Type a name for the class first.";
const soTheSameWordsAreSaidAgain = "\u00a0";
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
	const backToGuides = guides.map((each): Pick => ({ label: `Go back to Guide me: \u201c${apart(each.question)}\u201d`, hint: each.className, message: toChat(each) }));
	const cited = here === undefined ? [] : citedHere(now, here);
	const opens = (searching ? cited : cited.slice(0, shownOpens)).map(
		({ reply, citation }): Pick => ({ label: `Open ${apart(citation.file)}, ${where(citation)}`, hint: "Source", message: { kind: "open", reply, citation } }),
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
const matchesUnderAsks = 3;
const shownOfOneChat = 3;
const fewestLettersToFind = 2;

function questionItems(now: Workspace): Pick[] {
	const byChat = new Map<string, AskedQuestion[]>();
	for (const each of now.palette?.questions ?? []) {
		const chat = `${each.className}\u0000${String(each.conversation)}`;
		const asked = byChat.get(chat);
		if (asked === undefined) {
			byChat.set(chat, [each]);
		} else {
			asked.push(each);
		}
	}
	const names = classNamed(now);
	return [...names.filter((name) => name === now.chosen), ...names.filter((name) => name !== now.chosen)].flatMap((className) =>
		chatsOf(now, className).flatMap((chat) => {
			const said = new Set([chatName(chat).trim()]);
			return (byChat.get(`${className}\u0000${String(chat.number)}`) ?? [])
				.reverse()
				.filter(({ question }) => !said.has(question.trim()) && said.add(question.trim()))
				.map(({ question, reply }): Pick => ({ label: question, hint: className, chat: chatName(chat), asked: true, message: { kind: "question", className, conversation: chat.number, reply } }));
		}),
	);
}

function withQuestions(palette: Palette | undefined, change: (each: AskedQuestion) => AskedQuestion): Palette | undefined {
	return palette && { ...palette, ...(palette.questions && { questions: palette.questions.map(change) }), ...(palette.late && { late: palette.late.map(change) }) };
}

function fewOfOneChat(found: Pick[]): Pick[] {
	const shown = new Map<string, number>();
	return found.filter(({ message }) => {
		if (message.kind !== "question") {
			return true;
		}
		const chat = `${message.className}\u0000${String(message.conversation)}`;
		const before = shown.get(chat) ?? 0;
		shown.set(chat, before + 1);
		return before < shownOfOneChat;
	});
}

function isQuestion(words: string): boolean {
	return /[?\u061f]$/.test(words);
}

function askRows(now: Workspace, query: string): Pick[] {
	const question = query.trim();
	const classes = question === "" ? (now.chosen === undefined ? [] : [now.chosen]) : now.chosen === undefined ? classNamed(now) : [now.chosen];
	return classes
		.filter((name) => !cannotAsk(now, name))
		.map((name): Pick => ({
			label: question === "" ? `Ask ${apart(name)}` : `Ask ${apart(name)}${guiding(now, name) ? " in a new chat" : name === now.chosen && aimedFiles(now, name).length > 0 ? " about all files" : ""}: \u201c${apart(question)}\u201d`,
			hint: "Question",
			message: { kind: "askIn", className: name, question },
		}));
}

function sameWords(one: string, other: string): boolean {
	return one.normalize("NFC").toLowerCase() === other.normalize("NFC").toLowerCase();
}

function isAsked(now: Workspace, { label, message }: Pick, question: string): boolean {
	return (message.kind === "chat" || message.kind === "question") && (now.chosen === undefined || message.className === now.chosen) && sameWords(label.trim(), question);
}

function withLate({ late, ...palette }: Palette): Palette {
	return late === undefined ? palette : { ...palette, questions: late };
}

function pageItems(now: Workspace): Pick[] {
	const { sought, pages } = now.palette ?? {};
	if (sought === undefined || pages === undefined) {
		return [];
	}
	return pages.found
		.flatMap((page) =>
			classNamed(now).flatMap((className) =>
				filesOf(now, className)
					.filter((file) => file.id === page.fileId)
					.map(({ id, filename, unit }): Pick => ({
						label: (page.title.length > 0 ? page.title : page.snippet).join(""),
						hint: className,
						page: { ...page, file: filename, place: `${unit} ${String(page.page)}`, elsewhere: className !== now.chosen },
						message: { kind: "open-file", className, id, page: page.page },
					})),
			),
		);
}

export function lookingInFiles(now: Workspace): boolean {
	const { sought, pages } = now.palette ?? {};
	return sought !== undefined && (pages?.query !== sought || (pages.unlisted === true && now.homeProgress === "refreshing"));
}

export function foundNothing(now: Workspace): boolean {
	return now.palette?.questions !== undefined && paletteResults(now).length === 0 && whyNotAsked(now) === undefined && (!lookingInFiles(now) || now.palette.nothing === true);
}

const foundIn = new WeakMap<Workspace, Pick[]>();

export function paletteResults(now: Workspace): Pick[] {
	const known = foundIn.get(now);
	const found = known ?? [...paletteFound(now), ...pageItems(now)];
	foundIn.set(now, found);
	return found;
}

function paletteFound(now: Workspace): Pick[] {
	if (now.palette === undefined) {
		return [];
	}
	const query = now.palette.query.trim();
	const ranked = fewOfOneChat(rank(query === "" ? paletteItems(now, false) : [...paletteItems(now, true), ...questionItems(now)], query));
	const all = askRows(now, query);
	const asks = isQuestion(query) || ranked.length === 0 ? all : all.slice(0, shownAsks);
	if (isQuestion(query)) {
		const same = ranked.filter((each) => isAsked(now, each, query)).slice(0, 1);
		const others = ranked.filter((each) => !same.includes(each));
		return [...same, ...asks, ...others.slice(0, Math.max(matchesUnderAsks, shownResults - asks.length - same.length))];
	}
	const found = ranked.slice(0, Math.max(0, shownResults - asks.length));
	return query === "" ? [...asks, ...found] : [...found, ...asks];
}

function classesWithFiles(now: Workspace): string[] {
	return classNamed(now).filter((name) => !noFiles(now, name));
}

function asksSeveral(now: Workspace): boolean {
	return now.chosen === undefined && paletteResults(now)[0]?.message.kind === "askIn" && classesWithFiles(now).length > 1;
}

export function whyNotAsked(now: Workspace): string | undefined {
	if (asksSeveral(now)) {
		return "Choose which class to ask.";
	}
	const question = now.palette?.query.trim() ?? "";
	const [first] = paletteResults(now);
	if (!isQuestion(question) || now.classes?.shown !== "classes" || first?.message.kind === "askIn" || (first !== undefined && isAsked(now, first, question))) {
		return undefined;
	}
	if (now.chosen !== undefined && noFiles(now, now.chosen)) {
		return `${apart(now.chosen)} has no files to ask about yet.`;
	}
	if (now.asking !== undefined) {
		return now.chosen !== undefined && now.next === undefined && canWait(now, now.chosen) ? "Open the chat to send this next." : "You can ask this once the current answer is in.";
	}
	if (now.chosen === undefined ? now.changing.length > 0 && classesWithFiles(now).length > 0 : changing(now, now.chosen)) {
		return "You can ask this once the change to this class is saved.";
	}
	if (now.chosen === undefined) {
		return classesWithFiles(now).length > 0 ? "Open the class first, then ask there." : "Add files to a class first, then ask about them.";
	}
	return talkOf(now, now.chosen).opening === undefined ? "This chat did not open. Start a new chat to ask this." : "You can ask this once the chat is open.";
}

export function rowKey({ label, message, page }: Pick): string {
	return JSON.stringify(page === undefined ? [label, message] : message);
}

export function paletteSelected(now: Workspace): number {
	const results = paletteResults(now);
	const picked = now.palette?.picked;
	if (picked !== undefined) {
		return results.findIndex((each) => rowKey(each) === picked);
	}
	const [first] = results;
	if (first === undefined) {
		return 0;
	}
	const question = now.palette?.query.trim() ?? "";
	if (asksSeveral(now) || (first.page !== undefined && lookingInFiles(now))) {
		return -1;
	}
	return !isQuestion(question) || first.message.kind === "askIn" || isAsked(now, first, question) ? 0 : -1;
}

function returnOpens(now: Workspace): string | undefined {
	const row = paletteResults(now)[paletteSelected(now)];
	return row && rowKey(row);
}

function findingPages(now: Workspace, query: string): Request[] {
	const shown = new Set(shownFiles(now));
	const without = everyFile(now).filter((id) => !shown.has(id));
	return classesWithFiles(now).length === 0 ? [] : [{ call: "findPages", query, ...(now.chosen === undefined ? {} : { className: now.chosen }), without, look: now.palette?.look ?? 0 }];
}

function everyFile(now: Workspace): string[] {
	return now.classes?.shown === "classes" ? now.classes.classes.flatMap(({ files }) => files.map(({ id }) => id)) : [];
}

function shownFiles(now: Workspace): string[] {
	return classNamed(now).flatMap((name) => filesOf(now, name).map(({ id }) => id));
}

function lookingAgain(before: Workspace, step: Step): Step {
	const { workspace } = step;
	const { palette } = workspace;
	const sameFiles = (before.classes === workspace.classes && before.pending === workspace.pending) || shownFiles(before).sort().join() === shownFiles(workspace).sort().join();
	if (palette === undefined || palette.query !== before.palette?.query || sameFiles) {
		return step;
	}
	const sought = soughtIn(workspace, palette.query);
	const typed = workspace.searchLetters + 1;
	const again = { ...workspace, searchLetters: typed, palette: { ...palette, sought, look: (palette.look ?? 0) + 1, picked: returnOpens(before) ?? palette.picked } };
	return joined(step, { workspace: again, requests: sought === undefined ? [] : [...findingPages(again, sought), { call: "restAfterTyping", typed }] });
}

function soughtIn(now: Workspace, query: string): string | undefined {
	return (query.trim().length >= fewestLettersToFind || writtenWithoutSpaces.test(query)) && classesWithFiles(now).length > 0 ? query : undefined;
}

function typedInSearch(now: Workspace, query: string): Step {
	if (now.palette === undefined) {
		return { workspace: now };
	}
	const sought = soughtIn(now, query);
	const typed = now.searchLetters + 1;
	const pages = sought === undefined ? undefined : now.palette.pages;
	return {
		workspace: { ...now, searchLetters: typed, palette: { ...withLate(now.palette), query, picked: undefined, sought, pages, told: undefined, nothing: foundNothing(now) } },
		requests: sought === undefined ? [] : [{ call: "pauseInTyping", query }, { call: "restAfterTyping", typed }],
	};
}

const undoWindow = 7000;
const noticeWindow = 5000;

function reworded(toast: Toast, text: string): Toast {
	const { told, ...rest } = toast;
	return told === undefined ? { ...toast, text } : { ...rest, text };
}

export function noticesOf(now: Workspace): Toast[] {
	return now.toast === undefined ? [] : [...now.earlier, now.toast];
}

function withNotices(now: Workspace, notices: Toast[]): Workspace {
	return { ...now, toast: notices.at(-1), earlier: notices.slice(0, -1) };
}

function hasButton({ undo, opens }: Toast): boolean {
	return undo !== undefined || opens !== undefined;
}

export function heldByAttention(now: Workspace): boolean | undefined {
	const held = noticesOf(now).filter(hasButton);
	return held.length === 0 ? undefined : held.some((each) => each.attended === true);
}

function withNotice(now: Workspace, toast: Toast): Workspace {
	const above = noticesOf(now).filter((each) => each.undo !== undefined || staysTold(now, each));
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

export function offeredLast(now: Workspace): Toast | undefined {
	return noticesOf(now).findLast((each) => canUndo(now, each));
}

function saidBeside(toast: Toast, words: string): Toast {
	return toast.text.includes(words) ? toast : reworded({ ...toast, name: toast.name ?? toast.text }, `${sentence(toast.text)} ${words}`);
}

const partsAtMost = 3;

function partsOf({ text, parts = [] }: Toast): Part[] {
	return parts.filter(({ words }) => text.includes(words));
}

function staysTold(now: Workspace, toast: Toast): boolean {
	return partsOf(toast).some((each) => each.refused === true || (each.ready !== undefined && readyShown(now).some(({ id }) => id === each.ready)));
}

function withPart(toast: Toast, part: Part): Toast {
	if (toast.undo !== undefined && part.refused === undefined && part.ready === undefined) {
		return saidBeside(toast, part.words);
	}
	const parts = [...partsOf(toast).filter(({ words }) => words !== part.words), part];
	const goes = parts.length > partsAtMost ? (parts.slice(0, -1).find((each) => each.ready !== undefined) ?? parts[0]) : undefined;
	const { name, ...said } = saidBeside(toast, part.words);
	const left = goes === undefined ? said : { ...said, text: withoutText(said.text, goes.words) };
	const opens = [...(toast.opens ?? []), ...(part.ready === undefined ? [] : [part.ready])].filter((id) => id !== goes?.ready);
	return { ...left, ...(toast.undo === undefined ? {} : { name }), ...(toast.opens === undefined && opens.length === 0 ? {} : { opens }), parts: parts.filter((each) => each !== goes) };
}

function attended(now: Workspace, on: boolean): Step {
	const held = heldByAttention(now);
	if (held === undefined || held === on) {
		return { workspace: now };
	}
	const noticed = withNotices(now, noticesOf(now).map((each) => (hasButton(each) ? { ...each, attended: on } : each)));
	return on ? { workspace: noticed } : heldLonger(noticed, hasButton);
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
		const busy = [from, to].find((each) => changing(now, each) || askingIn(now, each));
		if (busy !== undefined) {
			const waits = `Wait for ${apart(busy)} to finish what it is doing, then press Undo again.`;
			return heldLonger(withNotices(now, noticesOf(now).map((each) => (each === toast ? reworded({ ...toast, name: toast.name ?? toast.text }, waits) : each))), (each) => each.id === toast.id);
		}
		const sent = changeSent(cleared, { moved: conversation, from: to, to: from, undone: toast.id, words }, "This chat moves back as soon as Fathom finishes what it is doing.");
		return joined(sent, { workspace: sent.workspace, requests: [{ call: "moveConversation", className: to, conversation, to: from, undoing: true, want: number }] });
	}
	const targets = now.pending.filter((held) => held.id === toast.id).map((held) => held.target);
	const [target] = targets;
	const restored = { ...cleared, pending: now.pending.filter((held) => held.id !== toast.id || held.committing) };
	const inside = target !== undefined && target.kind !== "class" ? restored.pending.find((held) => same(held.target, { kind: "class", name: owner(target) })) : undefined;
	if (target === undefined || inside === undefined) {
		return withTopicPages({ workspace: restored });
	}
	const label = target.kind === "file" ? targetsLabel(now, targets) : (toast.name ?? toast.text).replace("Deleted this", "This").replace("Deleted ", "");
	return heldLonger(withNotices(restored, noticesOf(restored).map((each) => (each.id === inside.id ? saidBeside(each, `${label} ${targets.length === 1 ? "comes" : "come"} back with it.`) : each))), (each) => each.id === inside.id);
}

function standsBeside(now: Workspace): Toast | undefined {
	return offeredLast(now) ?? noticesOf(now).findLast((each) => staysTold(now, each));
}

function toasted(now: Workspace, text: string, undo?: Undo, ms: number = undo === undefined ? noticeWindow : undoWindow, about: Omit<Part, "words"> = {}): Step {
	const beside = undo === undefined ? standsBeside(now) : undefined;
	const part = { words: text, ...about };
	if (beside !== undefined) {
		return heldLonger(withNotices(now, noticesOf(now).map((each) => (each === beside ? withPart(each, part) : each))), (each) => each.id === beside.id);
	}
	const id = now.ticket + 1;
	return { workspace: withNotice({ ...now, ticket: id }, { id, text, undo, ...(undo === undefined ? { parts: [part] } : {}), ...(about.ready === undefined ? {} : { opens: [about.ready] }) }), requests: [{ call: "hold", id, ms }] };
}

function awayFrom(now: Workspace, className: string, conversation?: number): string {
	if (now.chosen !== className || now.tab !== "ask") {
		return ` in ${apart(className)}`;
	}
	return conversation === undefined || talkOf(now, className).conversation === conversation ? "" : " in another chat";
}

function stopRefused(now: Workspace, request: StopRequest): Step {
	if (now.asking?.stopping === request) {
		const words = `Fathom could not stop ${stoppable(now, now.tab === "ask" ? now.chosen : undefined)}. Press Stop to try again.`;
		return toldIn({ ...now, asking: { ...now.asking, stopping: undefined, stopRefused: words } }, words);
	}
	if (now.stopping === request) {
		const took = now.stopTook ?? 0;
		const waiting = took === 0 ? "" : ` ${took === 1 ? "The waiting file" : `The ${String(took)} waiting files`} will not be added.`;
		const words = `Fathom could not stop adding files.${waiting} Press Stop adding to try again.`;
		return toldIn({ ...now, stopping: undefined, stopRefused: words }, words);
	}
	if (request.call === "stopCheckAnswer") {
		const key = workedKey(request.className, request.conversation, request.reply - 1);
		const here = now.worked[key];
		if (here?.attempt?.stopping !== request) {
			return { workspace: now };
		}
		const words = `Fathom could not stop checking your answer${awayFrom(now, request.className, request.conversation)}. Press Stop checking to try again.`;
		return toldIn({ ...now, worked: { ...now.worked, [key]: { ...here, attempt: { view: undefined, stopRefused: words } } } }, words);
	}
	if (request.call === "stopAddReview") {
		const key = addUnderWay(now.review, request.className, request.passageId);
		const under = key === undefined ? undefined : now.review.adding[key];
		if (key === undefined || under?.stopping !== request) {
			return { workspace: now };
		}
		const words = `Fathom could not stop adding to Review${awayFrom(now, request.className)}. Press Stop adding to Review to try again.`;
		return toldIn({ ...now, review: { ...now.review, adding: { ...now.review.adding, [key]: { ...under, stopping: undefined, stopRefused: words } } } }, words);
	}
	if (request.call === "stopReview" && request.work === "start") {
		const stopped = now.review.stopped.find((each) => each.stopping === request);
		const className = stopped?.className;
		const place = className === undefined || (now.chosen === className && now.tab === "review") ? "" : ` in ${apart(className)}`;
		const words = `Fathom could not stop ${stopped === undefined || reviewWaitsFor(now, stopped) === undefined ? `writing questions${place}. Press Stop writing to try again.` : `the review${place}. Try again.`}`;
		const review = writingAgain(now.review, request, words);
		return review === undefined ? { workspace: now } : toldIn({ ...now, review }, words);
	}
	const checking = [now.review.session, ...now.review.aside].find((each) => each?.phase === "checking" && each.stopping === request);
	if (checking === undefined) {
		return { workspace: now };
	}
	const place = now.chosen === checking.className && now.tab === "review" ? "" : ` in ${apart(checking.className)}`;
	const words = `Fathom could not stop checking your answer${place}. Press Stop checking to try again.`;
	const review = changeSessions(now.review, (each) => (each === checking ? { ...each, stopping: undefined, stopRefused: words } : each));
	return toldIn({ ...now, review }, words);
}

function refusedStops(now: Workspace): string[] {
	const checks = [now.review.session, ...now.review.aside].filter((each) => each?.phase === "checking" || each?.phase === "starting");
	const tries = Object.values(now.worked).map((each) => each.attempt);
	return [now.asking, unfinished(now) ? now : undefined, ...checks, ...tries, ...Object.values(now.review.adding)].flatMap((work) => (work?.stopping === undefined ? (work?.stopRefused ?? []) : []));
}

function takenBack(before: Workspace, message: Message, now: Workspace): string[] {
	const still = refusedStops(now);
	const refused = refusedStops(before).filter((words) => !still.includes(words));
	const readyNow = readyShown(now).map(readyText);
	const opened = readyShown(before).map(readyText).filter((words) => !readyNow.includes(words));
	return [...refused, ...stoppedBefore(before, message, now), ...visited(before, now), ...opened, ...waitedFor(before, message, now), ...questionsNotBack(before, now)];
}

function questionsNotBack(before: Workspace, now: Workspace): string[] {
	const standing = (at: Workspace): string[] => at.questionsBack.filter((each) => draftOf(at, each.className).trim() === each.question.trim() && (!each.here || at.chosen === each.className) && guideOfBox(at, each.className) === undefined).map((each) => each.words);
	const still = standing(now);
	return standing(before).filter((words) => !still.includes(words));
}

function waitedFor(before: Workspace, message: Message, now: Workspace): string[] {
	const types = ["draft", "tried", "guideTyped"].includes(message.kind) || (message.kind === "review" && message.message.kind === "typed");
	const goesOn = types || now.chosen !== before.chosen || now.tab !== before.tab;
	return [...(goesOn ? [noAnswerTyped, noTopicTyped, noQuestionTyped] : []), ...(message.kind === "made" ? [newClassWaiting] : [])];
}

function filesBegin(before: Workspace, now: Workspace): boolean {
	const known = [...importsOf(before), ...before.queue].map((each) => each.batch);
	return [...importsOf(now), ...now.queue].some((each) => !known.includes(each.batch));
}

function stoppedBefore(before: Workspace, message: Message, now: Workspace): string[] {
	if (message.kind === "check" && now.chosen !== undefined && now.worked !== before.worked) {
		return ["", ` in ${apart(now.chosen)}`, " in another chat"].map(checkStopped);
	}
	if (message.kind === "review" && message.message.kind === "add" && now.review.adding !== before.review.adding) {
		return ["", ` in ${apart(message.message.className)}`].map(addStopped);
	}
	if (before.stopSaid !== undefined && filesBegin(before, now)) {
		return [before.stopSaid];
	}
	return [];
}

function addStopped(where: string): string {
	return `Stopped. Nothing was added to Review${where}.`;
}

function checkStopped(where: string): string {
	return `Stopped. Your answer${where} was not checked.`;
}

function withoutTakenBack(before: Workspace, message: Message, now: Workspace): Workspace {
	const notices = noticesOf(now);
	const left = withoutWords(notices, takenBack(before, message, now));
	return left.length === notices.length && left.every((each, at) => each === notices[at]) ? now : withNotices(now, left);
}

function withoutWords(notices: Toast[], old: string[]): Toast[] {
	return old.reduce((left, words) => left.flatMap((each) => unsaid(each, words)), notices);
}

function withoutText(text: string, words: string): string {
	return text.startsWith(`${words} `) ? text.slice(words.length + 1) : text.replace(` ${words}`, "");
}

function unsaid(toast: Toast, words: string): Toast[] {
	if (toast.text === words) {
		return [];
	}
	const text = withoutText(toast.text, words);
	return [text === toast.text ? toast : { ...toast, text: text === `${toast.name ?? ""}.` ? (toast.name ?? text) : text }];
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
		.filter((name) => namedIn(now.lists, name) === undefined)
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
			return chat === undefined ? "this chat" : `\u201c${apart(chatName(chat))}\u201d`;
		}
		case "class":
			return apart(target.name);
		case "file":
			return apart(target.filename);
	}
}

function targetsLabel(now: Workspace, targets: Target[]): string {
	const [only, ...others] = targets;
	return only === undefined || others.length > 0 ? plural(targets.length, "file") : targetLabel(now, only);
}

function busyWith(now: Workspace, className: string, itself = false): boolean {
	return askingIn(now, className) || checkingIn(now).includes(className) || changing(now, className) || (itself && ((unfinished(now) && now.importing?.className === className) || now.choosing?.className === className));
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

function folded(className: string): string {
	return className.split("ı").map((each) => each.toLowerCase().toUpperCase()).join("ı").normalize("NFC");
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
		aimed: followed(now.aimed, className),
		modeIn: named(now.modeIn),
		thumbs,
		worked: followed(now.worked, className),
		guides: now.guides.filter((each) => each.className !== className),
		drafts: followed(now.drafts, className),
		review: {
			...review,
			overviews: named(review.overviews),
			session: review.session?.className === className ? undefined : review.session,
			aside: review.aside.filter((each) => each.className !== className),
			stopped: review.stopped.filter((each) => each.className !== className),
		},
		importing: now.importing?.className === className ? undefined : now.importing,
		queue: now.queue.filter((each) => each.className !== className),
		imported: now.imported.filter((each) => each.className !== className),
		ready: now.ready.filter((each) => each.className !== className),
		unsavedAway: now.unsavedAway.filter((each) => each.className !== className),
		failedAsks: now.failedAsks.filter((each) => each.className !== className),
		leftByQuit: now.leftByQuit?.className === className ? undefined : now.leftByQuit,
		waiting: now.waiting?.className === className ? undefined : now.waiting,
		unseen: now.waiting?.className === className ? undefined : now.unseen,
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
		const left = withoutPages(now, target.className, target.filename, target.id);
		const map = now.maps[target.className];
		return {
			...left,
			drafts: withoutFile(now.drafts, target.className, target.id),
			maps: map?.view?.shown === "map" ? { ...now.maps, [target.className]: { ...map, view: { ...map.view, ...mapWithout(map.view, [target.id]) } } } : now.maps,
			classes:
				classes?.shown === "classes"
					? { ...classes, classes: classes.classes.map((each) => (each.name === target.className ? { ...each, files: each.files.filter((file) => file.id !== target.id) } : each)) }
					: classes,
			review: overviewWithout(changeReviewFile(left.review, target.className, { id: target.id, from: target.filename, to: undefined }), target.className, target.id),
		};
	}
	const lost = chatWords(target.className, target.conversation);
	const failedAsks = now.failedAsks.filter((each) => each.className !== target.className || each.conversation !== target.conversation);
	const guides = now.guides.filter((each) => each.className !== target.className || each.conversation !== target.conversation);
	const unsavedAway = now.unsavedAway.filter((each) => each.className !== target.className || each.talk.conversation !== target.conversation);
	const forgetting = { ...questionForgotten(now, target), failedAsks, guides, unsavedAway, ready: now.ready.filter((each) => each.className !== target.className || each.conversation !== target.conversation), worked: followed(now.worked, lost), drafts: followed(now.drafts, lost), aimed: followed(now.aimed, lost) };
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
	const now = readyMoved(withNotices(before, noticesOf(before).map((each) => ({ ...each, undo: reundo(each.undo, from, to) }))), (each) => (each.className === from ? { ...each, className: to } : each));
	const rekey = <Value,>(record: Readonly<Record<string, Value>>): Record<string, Value> =>
		Object.fromEntries(Object.entries(record).map(([key, value]) => [key === from ? to : key, value]));
	const withPages = <Held>(held: Readonly<Record<string, Held>>): Record<string, Held> =>
		Object.fromEntries(Object.entries(held).map(([key, value]) => [key.startsWith(`${from}\u0000`) ? `${to}${key.slice(from.length)}` : key, value]));
	const place = <Held extends { className: string }>(held: Held | undefined): Held | undefined => (held?.className === from ? { ...held, className: to } : held);
	return {
		...now,
		chosen: now.chosen === from ? to : now.chosen,
		menu: now.menu === undefined ? undefined : { ...now.menu, target: retargeted(now.menu.target, from, to) },
		palette: withQuestions(now.palette, (each) => (each.className === from ? { ...each, className: to } : each)),
		expanded: rekey(now.expanded),
		talks: rekey(now.talks),
		lists: Object.fromEntries(Object.entries(now.lists).filter(([key]) => key !== from)),
		peeks: withPages(now.peeks),
		maps: rekey(now.maps),
		topics: rekey(now.topics),
		topicShut: rekey(now.topicShut),
		aimed: followed(now.aimed, from, to),
		modeIn: rekey(now.modeIn),
		drafts: followed(now.drafts, from, to),
		thumbs: withPages(now.thumbs),
		guides: now.guides.map((each) => (each.className === from ? { ...each, className: to } : each)),
		worked: followed(now.worked, from, to),
		review: {
			...changeSessions(now.review, (session) => (session.className === from ? { ...session, className: to } : session)),
			overviews: rekey(now.review.overviews),
			adds: withPages(now.review.adds),
			adding: withPages(now.review.adding),
		},
		choosing: place(now.choosing),
		importing: place(now.importing),
		queue: now.queue.map((each) => (each.className === from ? { ...each, className: to } : each)),
		imported: now.imported.map((each) => (each.className === from ? { ...each, className: to } : each)),
		asking: place(now.asking),
		next: place(now.next),
		unsavedAway: now.unsavedAway.map((each) => (each.className === from ? { ...each, className: to } : each)),
		failedAsks: now.failedAsks.map((each) => (each.className === from ? { ...each, className: to } : each)),
		leftByQuit: place(now.leftByQuit),
		waiting: place(now.waiting),
		questionsBack: now.questionsBack.map((each) => (each.className === from && each.here ? { ...each, className: to } : each)),
		reading: place(now.reading),
		returnTo: place(now.returnTo),
		sitsFrom: place(now.sitsFrom),
		viewing: place(now.viewing),
		pending: now.pending.map((held) => ({ ...held, target: retargeted(held.target, from, to) })),
		renaming: now.renaming === undefined ? undefined : { ...now.renaming, target: retargeted(now.renaming.target, from, to) },
	};
}

function readsAfterRename(step: Step, from: string, to: string): Step {
	if (from === to) {
		return step;
	}
	const { reading, viewing, talks } = step.workspace;
	const talk = namedIn(talks, to);
	if (talk !== undefined && (talk.opening !== undefined || talk.failed !== undefined) && talk.conversation !== null) {
		step = joined(step, loadConversation(step.workspace, to, talk.conversation));
	}
	if (viewing?.className === to && viewing.view?.shown !== "page") {
		step = joined(step, readFilePage(step.workspace, viewing));
	}
	if (reading?.className === to) {
		const drawn = Object.fromEntries(Object.entries(reading.drawn).filter(([, picture]) => typeof picture !== "string"));
		const texts = Object.fromEntries(Object.entries(reading.texts).filter(([, words]) => words.shown === "page"));
		const again = { ...reading, source: reading.source?.shown === "source" ? reading.source : undefined, drawn, texts };
		return joined({ ...step, requests: [...(step.requests ?? []), ...lookupFor(again)] }, drawing(step.workspace, { ...again, drawing: [] }));
	}
	return step;
}

function withReplies(talk: Talk, change: (reply: SavedReply) => SavedReply): Talk {
	return { ...talk, replies: talk.replies.map((said) => ({ ...said, reply: change(said.reply) })) };
}

function renamedCitations(now: Workspace, className: string, id: string, from: string, to: string, shared: boolean): Workspace {
	const { reading } = now;
	const isIt = (view: Workspace["peeks"][string] | undefined): boolean => view?.file === from && (view.documentId === undefined ? !shared : view.documentId === id);
	const talk = namedIn(now.talks, className);
	const peeks = Object.fromEntries(Object.entries(now.peeks).map(([key, view]) => [key, key.startsWith(`${className}\u0000`) && isIt(view) ? { ...view, file: to } : view]));
	const named = (citation: Citation): Citation => (isIt(now.peeks[peekKey(className, citation.passageId)]) ? { ...citation, file: to } : citation);
	const cited = <Held extends { citations: Citation[] }>(held: Held): Held => ({ ...held, citations: held.citations.map(named) });
	const sourceNow = ({ citation, source }: NonNullable<Workspace["reading"]>): SourceView | undefined => {
		const peek = peeks[peekKey(className, citation.passageId)];
		return peek?.wordsOnly === true && source?.shown === "source" ? { ...source, file: isIt(source) ? to : source.file } : (peek ?? source);
	};
	return {
		...now,
		peeks,
		talks: talk === undefined ? now.talks : { ...now.talks, [className]: withReplies(talk, cited) },
		unsavedAway: now.unsavedAway.map((each) => (each.className === className ? { ...each, talk: withReplies(each.talk, cited) } : each)),
		guides: now.guides.map((each) => (each.className === className && each.step !== undefined ? { ...each, step: cited(each.step) } : each)),
		reading: reading?.className === className ? { ...reading, citation: named(reading.citation), source: sourceNow(reading) } : reading,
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
	const asking = now.asking?.className === className && now.asking.picked !== undefined ? { ...now.asking, picked: now.asking.picked.map((name, at) => (now.asking?.pickedIds?.[at] === id ? to : name)) } : now.asking;
	const picksRenamed = (names: string[]): string[] => names.map((file) => (file === from ? to : file));
	const waiting = now.waiting?.className === className ? { ...now.waiting, files: picksRenamed(now.waiting.files) } : now.waiting;
	const failedAsks = now.failedAsks.map((each) => (each.className === className && each.files.includes(id) ? { ...each, picked: each.picked.map((name, at) => (at === each.picked.indexOf(from) ? to : name)) } : each));
	const shared = duplicate || listed.some((each) => each.name !== className && each.files.some((file) => file.filename === from));
	const cited = renamedCitations(now, className, id, from, to, shared);
	const talk = namedIn(cited.talks, className);
	const picked = ({ pickedFiles, ...reply }: SavedReply): SavedReply => (pickedFiles === undefined ? reply : { ...reply, pickedFiles: picksRenamed(pickedFiles) });
	const talks = talk === undefined || duplicate ? cited.talks : { ...cited.talks, [className]: withReplies(talk, picked) };
	const unsavedAway = duplicate ? cited.unsavedAway : cited.unsavedAway.map((each) => (each.className === className ? { ...each, talk: withReplies(each.talk, picked) } : each));
	const map = now.maps[className];
	const renamed = (file: MapFile): MapFile => {
		const matches = file.documentId === undefined ? !duplicate && file.filename === from : file.documentId === id;
		return matches ? { ...file, filename: to } : file;
	};
	return {
		...withoutPages(cited, className, from, id),
		talks,
		unsavedAway,
		asking,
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
	const ticket = now.ticket + 1;
	return { ...now, ticket, lists: { ...now.lists, [className]: { ...listed, newest: ticket, view: { ...view, conversations } } } };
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
	return now.changing.some((each) => ("renamed" in each ? each.renamed === className : each.from === className || ("to" in each && each.to === className)));
}

function checkingIn(now: Workspace): string[] {
	return Object.entries(now.worked).flatMap(([key, each]) => (each.attempt !== undefined && each.attempt.view === undefined ? [key.slice(0, key.indexOf("\u0000"))] : []));
}

function answeringIn(now: Workspace): string[] {
	const { session, aside, stopped, adding } = now.review;
	const reviewing = [session, ...aside, ...stopped].filter((each) => each !== undefined && (busy(each) || each.fetching));
	return [...[now.asking, ...reviewing, ...Object.values(adding)].flatMap((each) => each?.className ?? []), ...checkingIn(now)];
}

function namedBySent(now: Workspace): string[] {
	const changes = now.changing.flatMap((each) => ("renamed" in each ? [each.renamed, each.to ?? each.renamed] : "saving" in each ? [each.from] : [each.from, each.to]));
	const deletes = now.pending.flatMap(({ committing, target }) => (committing ? [owner(target)] : []));
	return [...changes, ...deletes, ...now.namesSent, ...now.renamesSent];
}

export function changesWait(now: Workspace, naming: readonly string[] = []): boolean {
	const answering = answeringIn(now).map(folded);
	return [...naming, ...namedBySent(now)].some((each) => answering.includes(folded(each)));
}

function changeSent(now: Workspace, change: Change, words: string): Step {
	const sent = { ...now, changing: [...now.changing, change] };
	if (!changesWait(sent)) {
		return { workspace: sent };
	}
	return toasted(sent, words);
}

function deletedWith(name: string): (held: Pending) => boolean {
	return ({ target }) => target.kind === "class" && folded(target.name) === folded(name);
}

function deleteWaits(now: Workspace, name: string): boolean {
	return now.pending.filter(deletedWith(name)).some((held) => movingOut(now, owner(held.target)));
}

function newClassWaits(now: Workspace): Step {
	const waits = changesWait(now, now.namesWaiting) || now.namesWaiting.some((name) => deleteWaits(now, name));
	return waits ? toasted(now, newClassWaiting) : { workspace: now };
}

function withNameWaiting(now: Workspace, name: string): Workspace {
	const others = now.nameOpen ? now.namesWaiting.slice(0, -1) : now.namesWaiting;
	const known = others.includes(name) || now.namesSent.includes(name);
	return { ...now, namesWaiting: known ? others : [...others, name], nameOpen: !known && now.making, nameTyped: name, refusedName: undefined };
}

function newClassSent(before: Workspace, step: Step, message: Message, name: string): Step {
	const now = step.workspace;
	if (deleteWaits(now, name)) {
		return step;
	}
	const inForm = now.nameOpen && now.namesWaiting.at(-1) === name;
	const free = { ...now, namesWaiting: now.namesWaiting.filter((each) => each !== name), nameOpen: now.nameOpen && !inForm };
	const still = message.kind === "moved" && message.view.shown !== "moved" && deleteWaits(before, name) ? now.pending.find(deletedWith(name)) : undefined;
	if (still !== undefined) {
		const told = `The \u201c${apart(owner(still.target))}\u201d you deleted is still there. The new class can be made once its Undo is gone.`;
		return joined(step, inForm && now.nameTyped === name ? { workspace: { ...free, refusedName: told } } : toasted(free, told));
	}
	const flushed = commitPending({ ...free, namesSent: [...now.namesSent, name] }, deletedWith(name));
	return joined(step, { workspace: flushed.workspace, requests: [...(flushed.requests ?? []), { call: "addClass", name }] });
}

function newClassesSent(before: Workspace, step: Step, message: Message): Step {
	const { workspace } = step;
	const now = workspace.making || (!workspace.nameOpen && workspace.nameTyped === undefined) ? workspace : { ...workspace, nameOpen: false, nameTyped: undefined };
	const held = changesWait(now, now.namesWaiting) && message.kind !== "closing" && nextLot(now) === undefined;
	return (held ? [] : now.namesWaiting).reduce((sofar, name) => newClassSent(before, sofar, message, name), { ...step, workspace: now });
}

function namingAnother(now: Workspace): boolean {
	return now.making && now.nameTyped !== now.namesSent[0];
}

function classRefused(now: Workspace, message: string): Step {
	const [name] = now.namesSent;
	const rest = { ...now, namesSent: now.namesSent.slice(1) };
	if (now.making && !namingAnother(now)) {
		return { workspace: { ...rest, refusedName: message } };
	}
	return toasted(rest, name === undefined || message.includes(name) ? message : `\u201c${apart(name)}\u201d was not made. ${message}`);
}

function changeAnswered(now: Workspace, answered: (change: Change) => boolean): Workspace {
	return { ...now, changing: now.changing.filter((each) => !answered(each)) };
}

function renameAnswered(now: Workspace, className: string): Workspace {
	const at = now.renamesSent.indexOf(className);
	return { ...now, renamesSent: now.renamesSent.filter((_, index) => index !== at) };
}

const waitForClassWords = (className: string): string => `Wait for ${apart(className)} to finish what it is doing, then try again.`;

function waitForClass(now: Workspace, className: string): Step {
	return toldIn({ ...now, menu: undefined }, waitForClassWords(className));
}

export function renameWaits(now: Workspace, target: Target): boolean {
	return busyWith(now, owner(target), target.kind === "class");
}

export function saysToWait(now: Workspace, target: Target): boolean {
	return noticesOf(now).some(({ text }) => text.includes(waitForClassWords(owner(target))));
}

function reviewingIn(now: Workspace, className: string): ReviewSession | undefined {
	return [now.review.session, ...now.review.aside].find((each) => each?.className === className && busy(each));
}

function waitForReview(now: Workspace, { className, phase }: ReviewSession): Step {
	return toasted({ ...now, menu: undefined }, phase === "checking" ? waitForCheck(className) : `Wait for the review questions in ${apart(className)} to be written, or stop them, then try again.`);
}

function stopped(now: Workspace): Step {
	const took = queuedPaths(now).length + (now.stopping === undefined ? 0 : (now.stopTook ?? 0));
	const left = { ...now, stopTook: took, queue: [], imported: [...now.imported, ...now.queue.map((each) => notBegun(each))] };
	if (!unfinished(now)) {
		return now.queue.length === 0 ? { workspace: now } : stopSays({ ...left, stopping: undefined });
	}
	if (now.stopping !== undefined) {
		return { workspace: now.queue.length === 0 ? now : left };
	}
	const stopping: StopRequest = { call: "stopImport" };
	return { workspace: { ...left, stopping }, requests: [stopping] };
}

function removing(now: Workspace, target: Target, others?: Target[]): Step {
	const className = owner(target);
	if (busyWith(now, className, target.kind === "class")) {
		return waitForClass(now, className);
	}
	const reviewing = target.kind === "class" ? reviewingIn(now, className) : undefined;
	if (reviewing !== undefined) {
		return waitForReview(now, reviewing);
	}
	const id = now.ticket + 1;
	const targets = [target, ...(others ?? [])];
	const goes = (id: string): boolean => targets.some((each) => each.kind === "file" && each.id === id);
	const label = others === undefined ? targetLabel(now, target) : targets.length === 1 ? `the ${targetLabel(now, target)} that was already there` : `${String(targets.length)} files that were already there`;
	const waiting = target.kind === "class" ? queuedPaths(now, target.name).length : 0;
	let next: Workspace = {
		...now,
		ticket: id,
		menu: undefined,
		renaming: undefined,
		pending: [...now.pending, ...targets.map((each) => ({ id, target: each, committing: false, ...(targets.length === 1 ? {} : { withOthers: true as const }) }))],
	};
	let text = `Deleted ${label}`;
	if (aimedFiles(now, className).some((file) => goes(file.id)) && aimedFiles(next, className).length === 0) {
		text = `${others === undefined ? label : label.replace(/^t/, "T")} ${targets.length === 1 ? "was" : "were"} removed, so questions search all files again`;
	}
	const lost = waiting === 0 ? "" : `. Its ${waiting === 1 ? "waiting file" : `${String(waiting)} waiting files`} will not be added.`;
	next = withNotice(next, { id, text: `${text}${lost}`, ...(lost === "" ? {} : { name: text }), undo: { kind: "restore" } });
	next = { ...next, failedAsks: next.failedAsks.map((each) => (each.inBox !== undefined && chatLeaving(next, each) ? { ...each, inBox: "used" } : each)) };
	if (target.kind === "chat" && talkOf(next, className).conversation === target.conversation) {
		next = closedFor(onNewChat(next, className), className, "removing");
	}
	if (target.kind === "class" && next.chosen === target.name) {
		next = { ...next, chosen: undefined, reading: undefined, returnTo: undefined, viewing: undefined, tab: "ask" };
	}
	if (next.viewing !== undefined && goes(next.viewing.id)) {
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
	const left = now.lists[from];
	const lastAskedAt = left === undefined ? undefined : knownTimes(left).get(number);
	let step = listing(withoutRow(now, from, number), from);
	step = joined(step, listing(orderedByTime(step.workspace, to, view.conversation, lastAskedAt), to));
	const [was, is] = [chatWords(from, number), chatWords(to, view.conversation)];
	const carried = <Value,>(words: Readonly<Record<string, Value>>): Record<string, Value> => followed(words, was, is);
	const along = <Held extends { className: string; conversation: number | null }>(held: Held): Held => (held.className === from && held.conversation === number ? { ...held, className: to, conversation: view.conversation } : held);
	const there = <Held extends { target: Target }>(held: Held | undefined): Held | undefined =>
		held !== undefined && same(held.target, { kind: "chat", className: from, conversation: number }) ? { ...held, target: { kind: "chat", className: to, conversation: view.conversation } } : held;
	let next: Workspace = { ...step.workspace, movedChats: noteMoved(now, from, number, to, undoing), menu: there(now.menu), renaming: there(now.renaming), failedAsks: now.failedAsks.map(along), guides: now.guides.map(along), palette: withQuestions(now.palette, along), worked: carried(step.workspace.worked), drafts: carried(step.workspace.drafts), aimed: carried(step.workspace.aimed), expanded: { ...step.workspace.expanded, [to]: true } };
	const wasOpen = talkOf(now, from).conversation === number;
	const draft = draftOf(now, from);
	const free = draftOf(now, to).trim() === "";
	const cameAlong = sent !== undefined && "moved" in sent ? sent.words : undefined;
	const notItsOwn = noticesOf(now).some(({ undo }) => undo?.kind === "unmove" && undo.words === undefined && undo.to === from && undo.conversation === number);
	const inOpenBox = wasOpen && guideOfBox(now, from) === undefined;
	const onlyThere = onlyInBox(now);
	const held = onlyThere?.className === from && onlyThere.conversation === number ? onlyThere : undefined;
	const notAnswered = [...(onlyThere === undefined ? [] : [onlyThere]), ...now.failedAsks].filter((each) => each.mode !== "practice" && each.className === from && each.question === draft.trim());
	const failedThere = notAnswered.some((each) => each.conversation === number);
	const goes = free && draft.trim() !== "" && (failedThere || notAnswered.length === 0) && (undoing ? cameAlong !== undefined && (inOpenBox || draft === cameAlong) : inOpenBox && now.chosen === from && !notItsOwn);
	next = { ...next, waiting: held === undefined ? now.waiting && along(now.waiting) : undefined };
	if (!goes && failedThere) {
		next = withDraft(next, from, "");
	}
	if (wasOpen) {
		next = withoutAsk(onNewChat(next, from), from);
	}
	next = { ...next, unsavedAway: next.unsavedAway.map((each) => (each.className === from && each.talk.conversation === number ? { className: to, talk: { ...each.talk, conversation: view.conversation } } : each)) };
	next = readyMoved(next, along);
	if (!goes) {
		next = { ...next, failedAsks: next.failedAsks.map((each) => (each.className === to && each.conversation === view.conversation ? { ...each, inBox: undefined } : each)) };
	} else {
		const failedAsks = next.failedAsks.map((each) => (each.className === from ? { ...each, inBox: undefined } : each));
		next = { ...withMode(withMode(withDraft(withDraft(next, from, ""), to, draft), to, modeOf(now, from)), from, "answer"), failedAsks };
	}
	const ids = backAt.map(({ id }) => id);
	const inClass = draftOf(next, to);
	next = withNotices(next, noticesOf(next).map((each) => (ids.includes(each.id) && each.undo?.kind === "unmove" && inClass !== "" && inClass !== each.undo.words ? { ...each, undo: { ...each.undo, words: goes ? inClass : undefined } } : each)));
	if (wasOpen && now.chosen === from) {
		step = joined(step, update({ ...next, chosen: to }, { kind: "resume", conversation: view.conversation }));
	} else {
		step = { workspace: next, requests: step.requests ?? [] };
	}
	if (wasOpen && now.leftByQuit?.className === from && (goes || (now.chosen === from && draft.trim() === ""))) {
		step = { ...step, workspace: { ...step.workspace, leftByQuit: { ...now.leftByQuit, className: to } } };
	}
	if (held !== undefined) {
		step = { ...step, workspace: { ...step.workspace, waiting: along(held) } };
	}
	const chat: Target = { kind: "chat", className: from, conversation: number };
	const picks = namedIn(now.aimed, was) ?? [];
	const pickedNow = (className: string): number => filesOf(now, className).filter((file) => picks.includes(file.id)).length;
	const unpicked = pickedNow(from) === 0 || pickedNow(to) > 0 ? "" : `. ${pickedNow(from) === 1 ? "The file" : "The files"} you picked stayed in ${apart(from)}, so this chat now searches all files in ${apart(to)}`;
	const text = `Moved ${targetLabel(now, chat)} ${undoing ? "back to" : "to"} ${apart(to)}${unpicked}`;
	const undo: Undo | undefined = undoing ? undefined : { kind: "unmove", from, to, number, conversation: view.conversation, words: free ? (goes ? draft : "") : undefined };
	const told = toasted(step.workspace, text, undo);
	return progressChanged(joined(step, undo === undefined ? told : { ...told, workspace: movedAgain(told.workspace, chat) }));
}

export function dropTarget(now: Workspace): string | undefined {
	const names = classNamed(now);
	return now.chosen ?? (names.length === 1 ? names[0] : undefined);
}

function dropMessageGone(now: Workspace): Workspace {
	return withNotices(
		now,
		noticesOf(now).flatMap(({ fromDrop, ...toast }) => (fromDrop === undefined ? [toast] : unsaid(toast, fromDrop))),
	);
}

function dropWordsGone(before: Workspace, message: Message, now: Workspace): string[] {
	return message.kind === "drop" || message.kind === "chose" ? noticesOf(before).flatMap((each) => (each.fromDrop === undefined || noticesOf(now).includes(each) ? [] : [each.fromDrop])) : [];
}

function dropSays(now: Workspace, message: string): Step {
	const { workspace, requests } = toasted(now, message);
	const id = standsBeside(now)?.id ?? workspace.toast?.id;
	return { workspace: withNotices(workspace, noticesOf(workspace).map((each) => (each.id === id ? { ...each, fromDrop: message } : each))), requests: requests ?? [] };
}

function addedShown(now: Workspace, className: string): boolean {
	const guide = guideHere(now, className);
	const underGuide = guide !== undefined && guide.ended?.shown !== "unchecked" && addedFromHere(now, className, -guide.id);
	return underGuide || talkOf(now, className).replies.some(({ reply }, index) => reply.state === "REFUSAL" && addedFromHere(now, className, index, reply.question));
}

function sayRefused(now: Workspace, { className, batch, steps, refusedTold }: Importing, view?: ImportView): Step {
	const onScreen = now.chosen === className && (now.tab === "files" || (now.tab === "ask" && now.addedFrom?.batch === batch && addedShown(now, className)));
	const refused = steps.flatMap((step) => (step.step === "finished" && !step.imported ? [step.file.split("/").pop() ?? step.file] : []));
	const partly = steps.flatMap((step) => (step.step === "finished" && step.partlyRead !== undefined ? [newNameOf(step) ?? lastPart(step.file)] : []));
	const [only] = refused;
	const [partlyOnly] = partly;
	if (onScreen || view?.shown === "stopped" || (view?.shown === "done" && only === undefined && partlyOnly === undefined)) {
		return { workspace: now };
	}
	if (view?.shown === "done" && only === undefined && partlyOnly !== undefined) {
		const which = partly.length === 1 ? `\u201c${apart(partlyOnly)}\u201d` : `${String(partly.length)} files added to ${apart(className)}`;
		const cannot = `${which} could be read only in part. See Files in ${partly.length === 1 ? apart(className) : "that class"}.`;
		return toasted({ ...now, saidWithTheList: cannot }, cannot, undefined, undoWindow);
	}
	const what = refused.length === 1 && only !== undefined ? `\u201c${apart(only)}\u201d was` : `${String(refused.length)} files were`;
	const text = `${view?.shown === "problem" ? "Not every file was" : `${what} not`} added to ${apart(className)}. See Files in that class.`;
	if (text === refusedTold) {
		return { workspace: now };
	}
	const without = refusedTold === undefined ? now : withNotices(now, withoutWords(noticesOf(now), [refusedTold]));
	const importing = now.importing?.batch === batch ? { ...now.importing, refusedTold: text } : now.importing;
	return toasted({ ...without, importing, ...(view === undefined ? {} : { saidWithTheList: text }) }, text, undefined, undoWindow, { refused: true });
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
	const twice = only === undefined ? [] : [again.length === 1 ? `\u201c${apart(only.split("/").pop() ?? only)}\u201d is already being added.` : `${String(again.length)} of these files are already being added.`];
	const words = [...twice, ...says].join(" ");
	const flushed: Step = paths.length === 0 ? { workspace: now } : commitFileDeletes(now, batch.className);
	const started = unfinished(now) || now.queue.length > 0 || paths.length === 0 ? {} : { importing: undefined, imported: importsOf(now).map((each) => ({ ...each, earlier: true as const })) };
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
	undo: undefined,
};

const notAddedByQuit = "Not added: Fathom closed before this file was finished. Add it again.";

function notAddedStep({ file, message }: { file: string; message: string }): ImportStep {
	return { step: "finished", file, imported: false, message, length: null };
}

function leftByQuit(now: Workspace, left: LeftImport | null): Step {
	const names = classNamed(now);
	const lots = left === null ? [] : [left, ...(left.waiting ?? [])];
	const found = names.flatMap((className): Importing[] => {
		const paths = lots.filter((each) => each.className === className).flatMap((each) => each.files);
		const files = paths.map((file) => ({ file, imported: false, message: notAddedByQuit }));
		return paths.length === 0 ? [] : [{ className, batch: 0, paths, steps: files.map(notAddedStep), result: { shown: "done", className, files, stopped: true }, earlier: true }];
	});
	const lost = outcomesOf({ ...now, imported: [...found, ...now.imported] }).slice(0, found.length).filter((each) => each.steps.length > 0);
	const refused = left?.refused ?? [];
	const all = names.flatMap((className): Importing[] => {
		const files = refused.filter((each) => each.className === className).flatMap((each) => each.files);
		const cutOff = found.find((each) => each.className === className);
		if (files.length === 0) {
			return cutOff === undefined ? [] : [cutOff];
		}
		const { paths, steps, result }: Omit<Importing, "className" | "batch"> = cutOff ?? { paths: [], steps: [], result: { shown: "done", className, files: [], stopped: false } };
		return [{ className, batch: 0, paths: [...files.map(({ file }) => file), ...paths], steps: [...files.map(notAddedStep), ...steps], result, earlier: true }];
	});
	const listed: Workspace = { ...now, imported: [...all, ...now.imported] };
	const files = lost.flatMap((each) => each.steps.map((step) => step.file));
	if (files.length === 0) {
		return { workspace: refused.length === 0 ? now : listed };
	}
	const [only] = files;
	const [first = "", second, third] = [...new Set(lost.map((each) => each.className))].map(apart);
	const what = files.length === 1 && only !== undefined ? `\u201c${apart(only)}\u201d` : `${String(files.length)} files`;
	const where = second === undefined ? `${first}. See Files in that class.` : third === undefined ? `${first} and ${second}. See Files in each class.` : `${first} and other classes. See Files in each class.`;
	return toasted(listed, `Fathom closed before it added ${what} to ${where}`, undefined, undoWindow, { refused: true });
}

function needsClass(now: Workspace): Step {
	if (now.classes === undefined) {
		return { workspace: now };
	}
	if (now.classes.shown !== "classes") {
		return toasted(now, now.classes.message);
	}
	if (now.classes.classes.length > 0) {
		return toasted(now, "Open a class first.");
	}
	const naming = apply(now, { kind: "making", open: true });
	return joined(naming, toasted(naming.workspace, "Make a class first."));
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
	const starts = nothingSaid(now, className) || draftOf(now, className).trim() !== "" ? now : withMode(now, className, "answer");
	const left = leavingChat(starts, className);
	return { ...left, talks: { ...left.talks, [className]: newConversation } };
}

function fresh(before: Workspace, className: string): Step {
	const emptied = withDraft(before, className, "");
	const onCard = onlyInBox(before)?.className === className ? putOnCard(before, emptied) : emptied;
	const now = onCard !== emptied || questionReturned(before, className) ? withCleared(onCard, className, true, draftOf(before, className).trim()) : before;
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

function otherThanPicked(now: Workspace, className: string, files: ShownFile[]): { otherFiles?: true } {
	const picked = aimedFiles(now, className);
	return picked.length === files.length && picked.every((file) => files.includes(file)) ? {} : { otherFiles: true };
}

function asks(now: Workspace, className: string, question: string, mode: ExampleMode | undefined, files = aimedFiles(now, className)): Step {
	const { conversation } = talkOf(now, className);
	const asking = { className, question, stage: { stage: "searching" } as const, late: false, searched: filesOf(now, className).map((file) => file.id), ...otherThanPicked(now, className, files), ...(mode === undefined ? {} : { mode }), ...(files.length === 0 ? {} : { picked: files.map((file) => file.filename), pickedIds: files.map((file) => file.id) }) };
	return {
		workspace: { ...withoutAsk(withoutFailed(now, className, question, mode ?? "answer"), className), lists: usedNow(now, className, conversation), asking, returnTo: undefined, modes: false, adding: undefined, voice: undefined },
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
	const cleared = withoutGuide(withoutAsk(withoutFailed(now, className, question, "guide"), className), className);
	const started: Guided = { id, className, conversation, newChat, ...(files.length === 0 ? {} : { files: files.map((file) => file.id) }), searched: filesOf(now, className).map((file) => file.id), fromAnswer, followUp, how: "choose", typed: "", box: "", sourcesOpen: false, question, shown: [], step: undefined, ended: undefined, pending: undefined, failed: undefined };
	return {
		workspace: {
			...numbered(cleared, className, newChat),
			ticket: id,
			guides: [...cleared.guides, started],
			asking: { ...guideAsking(started, question), ...otherThanPicked(now, className, files) },
			returnTo: undefined,
			modes: false,
			adding: undefined,
			tab: "ask",
			voice: undefined,
		},
		requests: [...stopsListening(now), { ...guideRequest(started, "next", []), ...(followUp && conversation !== null ? { conversation } : {}) }],
	};
}

export function guiding(now: Workspace, className: string): boolean {
	const here = guideHere(now, className);
	return here !== undefined && here.ended === undefined;
}

function guidedAlready(now: Workspace): Step {
	return toasted(now, "You are being guided in this chat. Press Stop guiding first, or start a new chat.");
}

function plainAsk(now: Workspace, className: string, question: string, files = aimedFiles(now, className)): Step {
	const mode = modeOf(now, className) === "example" ? "example" : undefined;
	return asks(withMode(now, className, mode ?? "answer"), className, question, mode, files);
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
			return wantsWords(now, what) && what.final ? { ...now, voice: now.voice?.phase === "starting" ? { phase: "starting" } : undefined } : now;
	}
}

const noAnswerTyped = "Type your answer first.";
const noTopicTyped = "Name a topic first.";
const noQuestionTyped = "Type a question first.";

function questionOnShow(session: ReviewSession | undefined): number | undefined {
	return session === undefined || session.phase === "done" ? undefined : cardOf(session)?.id;
}

const waitForCheck = (className: string): string => `Wait for your answer in ${apart(className)} to be checked, then try again.`;

function withReview(now: Workspace, message: ReviewMessage): Step {
	const { session } = now.review;
	if (message.kind === "begin" && session?.phase === "checking" && session.className !== message.className) {
		return toasted(now, waitForCheck(session.className));
	}
	if (message.kind === "answer" && message.answer?.trim() === "" && session?.phase === "asking") {
		return toasted(now, noAnswerTyped);
	}
	const wanted = message.kind === "begin" || message.kind === "add" ? message.className : message.kind === "answer" ? session?.className : undefined;
	if (wanted !== undefined && changing(now, wanted)) {
		return waitForClass(now, wanted);
	}
	const step = updateReview(now.review, message);
	const renaming = session !== undefined && changing(now, session.className);
	if (renaming && message.kind === "next" && step.requests.some(({ call }) => call === "moreReview")) {
		return waitForClass(now, session.className);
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
		return toldIn({ ...now, review: step.review }, `Stopped. Your answer${here ? "" : ` in ${apart(className)}`} was not checked.`);
	}
	const pageGoes = now.tab === "review" && now.reading?.reply === -1 && now.reading.className === session?.className && questionOnShow(session) !== questionOnShow(step.review.session);
	const workspace = step.review === now.review ? now : { ...now, review: step.review, reading: pageGoes ? undefined : now.reading };
	if (message.kind === "added" && message.view.shown === "cancelled" && addUnderWay(now.review, message.className, message.passageId) !== undefined) {
		return toldIn(workspace, addStopped(awayFrom(now, message.className)));
	}
	if (message.kind === "graded" && message.view.shown === "result" && sessionWith(now.review, message.ticket) === undefined && classNamed(now).includes(message.view.className)) {
		const { className, outcome, days } = message.view;
		const told = toasted(workspace, `Your last answer in ${apart(className)} was already checked: ${outcome === "remembered" ? "remembered" : "not yet remembered"}, back ${dayWords(days)}.`);
		return { ...told, requests: [...step.requests, ...(told.requests ?? [])] };
	}
	return { workspace, requests: step.requests };
}

function quizzed(now: Workspace, className: string, topic: QuizTopic): Step {
	const reviewing = apply(now, { kind: "tab", tab: "review" });
	const wanted = topic.scope;
	const underway = [now.review.session, ...now.review.aside].find((held) => {
		const scope = held?.topic?.scope;
		return (
			held?.className === className &&
			!held.currentFileDeleted &&
			held.phase !== "done" &&
			held.phase !== "failed" &&
			scope !== undefined &&
			(scope.documentId === undefined ? scope.file === wanted.file : scope.documentId === wanted.documentId) &&
			scope.firstPage === wanted.firstPage &&
			scope.lastPage === wanted.lastPage
		);
	});
	if (underway !== undefined) {
		return { ...reviewing, workspace: { ...reviewing.workspace, review: takenUp(reviewing.workspace.review, underway) } };
	}
	const begun = withReview(reviewing.workspace, { kind: "begin", className, topic });
	return { workspace: begun.workspace, requests: [...(reviewing.requests ?? []), ...(begun.requests ?? [])] };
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
	const source = reply === -1 && kept?.picture === null && kept.wordsOnly !== true ? undefined : kept;
	const reading = { className, conversation: talkOf(now, className).conversation, reply, citation, source, page: citation.pageOrSlide, drawn: {}, drawing: [], texts: {}, opened: undefined };
	return {
		workspace: { ...now, reading, returnTo: undefined, making: false, tab, copied: now.copied?.reply === -1 ? undefined : now.copied },
		requests: lookupFor(reading),
	};
}

function lookupFor({ className, citation, source }: NonNullable<Workspace["reading"]>): Request[] {
	return source === undefined || (source.shown === "source" && (source.wordsOnly === true || source.picture?.earlier === true))
		? [{ call: "openSource", className, passageId: citation.passageId }]
		: [];
}

function drawing(now: Workspace, reading: NonNullable<Workspace["reading"]>): Step {
	const { className, citation, page, source, drawn, texts } = reading;
	if (source?.shown !== "source" || page === source.pageOrSlide) {
		return { workspace: { ...now, reading } };
	}
	const at = { className, passageId: citation.passageId, page };
	const words: Request[] = source.documentId === undefined || texts[page] !== undefined ? [] : [{ call: "readTurned", ...at, fileId: source.documentId }];
	if (drawn[page] !== undefined || reading.drawing.includes(page)) {
		return { workspace: { ...now, reading }, requests: words };
	}
	return { workspace: { ...now, reading: { ...reading, drawing: [...reading.drawing, page] } }, requests: [...words, { call: "drawPage", ...at }] };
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
	const inBox = now.chosen === failed.className && draftOf(now, failed.className) === failed.question && failed.mode !== "practice" && failed.fromAnswer !== true;
	return { ...(inBox ? withDraft(now, failed.className, "") : now), failedAsks: now.failedAsks.filter((each) => each !== failed) };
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
	const review = ticket === undefined ? now.review : changeSessions(now.review, (session) => (session.ticket === ticket ? { ...session, signedOut: true } : session));
	return { ...now, claude: { state: "signed-out" }, review };
}

function apply(before: Workspace, message: Message): Step {
	const now = message.kind === "renamed-chat" || message.kind === "renamed-file" ? renameAnswered(before, message.className) : before;
	const name = message.kind === "make" ? message.name.trim() : "";
	if (now.namesSent.includes(name)) {
		return newClassWaits(withNameWaiting(now, name));
	}
	const listOver = now.listOver && (!leavesList.has(message.kind) || (message.kind === "made" && namingAnother(now)));
	const done = stepFor(listOver === now.listOver ? now : { ...now, listOver }, message);
	const { asking } = done.workspace;
	const step = now.asking === undefined && asking !== undefined ? { ...done, workspace: withCleared(done.workspace, asking.className, undefined, asking.question) } : done;
	const trying = step.workspace.guides.find((each) => each.id === asking?.guide && each.step !== undefined);
	const typed = (trying?.box ?? draftOf(step.workspace, asking?.className)).trim();
	const asksNow = now.asking === undefined && asking !== undefined && asking.mode !== "practice";
	const inBox = asking?.question === typed || ("question" in message && message.question === typed);
	if (!asksNow || !inBox) {
		return step;
	}
	return { ...step, workspace: trying === undefined ? withDraft(step.workspace, asking.className, "") : withGuide(step.workspace, { ...trying, box: "" }) };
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
			return namedIn(now.lists, className) === undefined ? listing(turned, className) : { workspace: turned };
		}
		case "chat": {
			if ((answerComing(now, message.className) && talkOf(now, message.className).conversation === message.conversation) || holdsUnsaved(now, message.className, message.conversation)) {
				return message.className === chosen ? { workspace: { ...now, tab: "ask", palette: undefined, menu: undefined, modes: false, adding: undefined, making: false } } : picked(now, message.className);
			}
			const into = { ...now, chosen: message.className, tab: "ask" as const, palette: undefined, modes: false, adding: undefined, making: false, expanded: message.className === chosen ? now.expanded : { ...now.expanded, [message.className]: true } };
			return update(into, { kind: "resume", conversation: message.conversation });
		}
		case "tab": {
			if (chosen === undefined) {
				return { workspace: now };
			}
			const moved = { ...now, tab: message.tab, sitsFrom: message.tab === now.tab ? now.sitsFrom : undefined, palette: undefined, menu: undefined, modes: false, adding: undefined };
			if (message.tab === "review") {
				return { workspace: moved, requests: [{ call: "reviewOverview" }] };
			}
			if (message.tab !== "map") {
				return { workspace: moved };
			}
			const started = mapStarted(now.tab === "map" ? moved : { ...moved, mapStart: undefined }, chosen);
			const reloaded = mapping(started, chosen);
			return { workspace: reloaded.workspace, requests: [...(reloaded.requests ?? []), ...wantedThumbnails(started, chosen, chosenTopic(started, chosen))] };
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
			if (guiding(now, chosen)) {
				return guidedAlready({ ...now, modes: false });
			}
			const closed = { ...withMode(now, chosen, message.mode), modes: false, adding: undefined, tab: "ask" as const };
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
			if (chosen === undefined || conversation === null || said?.unsaved !== null) {
				return { workspace: now };
			}
			const here = workedOf(now, chosen, message.reply);
			if (here.attempt !== undefined && here.attempt.view === undefined) {
				return { workspace: now };
			}
			if (given === "") {
				return toasted(now, noAnswerTyped);
			}
			if (changing(now, chosen)) {
				return waitForClass(now, chosen);
			}
			return {
				workspace: withDraft(withWorked(now, chosen, message.reply, { ...here, typed: message.answer, checked: message.answer, attempt: { view: undefined } }), workedKey(chosen, conversation, said.savedIndex), message.answer),
				requests: [{ call: "checkAnswer", className: chosen, conversation, reply: said.savedIndex + 1, answer: given }],
			};
		}
		case "stopTry": {
			const conversation = chosen === undefined ? null : talkOf(now, chosen).conversation;
			const said = chosen === undefined ? undefined : talkOf(now, chosen).replies[message.reply];
			if (chosen === undefined || conversation === null || said?.unsaved !== null) {
				return { workspace: now };
			}
			const here = workedOf(now, chosen, message.reply);
			if (here.attempt === undefined || here.attempt.view !== undefined || here.attempt.stopping !== undefined) {
				return { workspace: now };
			}
			const stopping: StopRequest = { call: "stopCheckAnswer", className: chosen, conversation, reply: said.savedIndex + 1 };
			return { workspace: withWorked(now, chosen, message.reply, { ...here, attempt: { view: undefined, stopping } }), requests: [stopping] };
		}
		case "checked": {
			const key = workedKey(message.className, message.conversation, message.reply);
			const here = now.worked[key];
			if (here?.attempt === undefined) {
				return { workspace: now };
			}
			const { view } = message;
			if (view.shown === "cancelled") {
				const back = { ...now, worked: { ...now.worked, [key]: { ...here, trying: true, attempt: undefined } } };
				return toldIn(back, checkStopped(awayFrom(now, message.className, message.conversation)));
			}
			const graded = view.shown === "checked" && (view.verdict === "correct" || here.typed === here.checked);
			return { workspace: { ...(graded ? withDraft(now, key, "") : now), worked: { ...now.worked, [key]: { ...here, attempt: { view } } } } };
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
			if (name === "") {
				return { workspace: { ...now, refusedName: now.refusedName === nameNeeded ? `${nameNeeded}${soTheSameWordsAreSaidAgain}` : nameNeeded } };
			}
			return newClassWaits(withNameWaiting(now, name));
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
			if (choosing === undefined || choosing === now.choosing) {
				return added;
			}
			const { className } = choosing;
			const ticket = added.workspace.ticket + 1;
			const talk = talkOf(added.workspace, className);
			const { conversation } = talk;
			const newChat = conversation === null ? (talk.newChat ?? ticket) : undefined;
			const under = { conversation, newChat, reply: message.reply, question: message.question };
			return { ...added, workspace: { ...numbered(added.workspace, className, newChat), ticket, choosing: { ...choosing, under } } };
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
			if (chosen === undefined || current === undefined || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			if (text === "") {
				return toasted(now, noAnswerTyped);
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
			return explaining(now, chosen, current, guideFiles(now, current));
		}
		case "stopGuide":
			return chosen === undefined || guideHere(now, chosen) === undefined || guideLoading(now, chosen) ? { workspace: now } : { workspace: { ...withoutGuide(now, chosen), modes: false } };
		case "guided":
			return guided(now, message.view);
		case "ask": {
			const question = message.question.trim();
			if (chosen === undefined || question === "" || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			if (guiding(now, chosen)) {
				const opened = fresh(now, chosen);
				return joined(opened, plainAsk(askedFromElsewhere(opened.workspace, chosen), chosen, question, []));
			}
			if (message.fromElsewhere === true) {
				return plainAsk(askedFromElsewhere(withoutGuide(now, chosen), chosen), chosen, question, []);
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
			return modeOf(now, chosen) === "guide" ? apply(now, { kind: "guideStart", question: message.understoodAs ?? message.question }) : plainAsk(withoutGuide(now, chosen), chosen, message.question);
		}
		case "reaskRefused": {
			const said = chosen === undefined ? undefined : talkOf(now, chosen).replies[message.reply];
			if (chosen === undefined || said === undefined || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			if (guiding(now, chosen)) {
				return guidedAlready(now);
			}
			const { understoodAs } = said.reply;
			const question = understoodAs ?? said.reply.question;
			if (message.all === true) {
				return asks(withoutGuide(withPicks(now, chosen, []), chosen), chosen, question, said.mode === "answer" ? undefined : said.mode, []);
			}
			const aimed = aimedAsAsked(now, chosen, said);
			return said.mode === "practice" ? asks(withoutGuide(aimed, chosen), chosen, question, "practice") : apply(aimed, { kind: "reask", question, understoodAs });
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
		case "guideAgain": {
			const guide = chosen === undefined ? undefined : guideHere(now, chosen);
			if (chosen === undefined || guide?.ended === undefined || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			const added = filesOf(now, chosen).filter((file) => !guide.searched.includes(file.id));
			const aimed = message.all === true ? withPicks(now, chosen, []) : aimedWith(now, chosen, added, guide.files === undefined ? undefined : guideFiles(now, guide));
			const again = startsGuide(aimed, chosen, guide.question, message.all === true ? [] : aimedFiles(aimed, chosen), guide);
			const started = guideHere(again.workspace, chosen);
			const { addedFrom, choosing } = again.workspace;
			if (started === undefined) {
				return again;
			}
			const adding = addedFrom?.reply === -guide.id && addedStillComing(now);
			const under = choosing?.under;
			return { ...again, workspace: { ...again.workspace, addedFrom: adding ? { ...addedFrom, reply: -started.id } : addedFrom, choosing: choosing !== undefined && under?.reply === -guide.id ? { ...choosing, under: { ...under, reply: -started.id } } : choosing } };
		}
		case "guideAnswer": {
			const guide = chosen === undefined ? undefined : guideHere(now, chosen);
			if (chosen === undefined || guide?.ended === undefined || waysOnFrom(now, guide).answer !== "offered" || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			return asks(withoutGuide(now, chosen), chosen, guide.question, undefined, guideFiles(now, guide));
		}
		case "send": {
			const question = message.question.trim();
			if (chosen !== undefined && now.next?.className === chosen && now.next.question === message.question && (cannotAsk(now, chosen) || waitsElsewhere(now, chosen) !== undefined)) {
				return { workspace: now };
			}
			if (chosen !== undefined && question !== "" && changing(now, chosen)) {
				return waitForClass(now, chosen);
			}
			if (chosen !== undefined && question !== "" && now.asking !== undefined) {
				return waitsItsTurn(now, chosen, message.question);
			}
			if (chosen === undefined || (cannotAsk(now, chosen) && (askingHere(now, chosen) || !canWait(now, chosen)))) {
				return { workspace: now };
			}
			const guide = guideHere(now, chosen);
			if (question === "") {
				return toasted(now, guide?.step !== undefined ? noAnswerTyped : modeOf(now, chosen) === "example" ? noTopicTyped : noQuestionTyped);
			}
			const sent = guide?.step !== undefined ? guideStep(now, guide, { said: question, fromBox: true }, "next") : modeOf(now, chosen) === "guide" ? apply(now, { kind: "guideStart", question, followUp: true }) : plainAsk(guide?.failed === undefined ? now : withoutGuide(now, chosen), chosen, question);
			if (sent.workspace === now) {
				return sent;
			}
			return { ...sent, workspace: guide?.step === undefined ? withDraft(sent.workspace.asking === undefined ? sent.workspace : askedFromBox(now, sent.workspace, chosen, question), chosen, "") : withBox(sent.workspace, chosen, "") };
		}
		case "boxUsed":
			return { workspace: chosen === undefined ? now : boxUsed(now, chosen) };
		case "sendNext":
			return now.next !== undefined && nextGoes(now) ? sendsNext(now, now.next) : { workspace: now };
		case "notYet":
			return { workspace: now.next !== undefined && !nextIsOpen(now) ? toNextChat(now, now.next) : { ...now, next: undefined } };
		case "draft": {
			if (chosen === undefined) {
				return { workspace: now };
			}
			const drafted = message.question === boxOf(now, chosen) ? now : withWords(now, chosen, message.question);
			return hearing(now) ? { workspace: { ...drafted, voice: undefined }, requests: stopsListening(now) } : { workspace: drafted };
		}
		case "fresh": {
			const className = message.className ?? chosen;
			return className === undefined ? { workspace: now } : fresh(now, className);
		}
		case "unsaved-chat": {
			const { className, newChat } = message;
			const away = talkAway(now, className, { conversation: null, newChat });
			if (away === undefined && ![...now.failedAsks, ...now.guides].some((each) => each.className === className && each.newChat === newChat)) {
				return { workspace: now };
			}
			const open = talkOf(now, className);
			if (open.conversation === null && open.newChat === newChat) {
				return picked(now, className);
			}
			const { workspace, requests = [] } = picked(closedFor(leavingChat(now, className), className, "fresh"), className);
			return { workspace: backTo(workspace, className, away ?? { ...newConversation, newChat }), requests };
		}
		case "resume": {
			if (chosen === undefined || (answerComing(now, chosen) && talkOf(now, chosen).conversation === message.conversation)) {
				return { workspace: now };
			}
			const left = closedFor(leavingChat(now, chosen), chosen, message.conversation);
			const away = talkAway(now, chosen, { conversation: message.conversation, newChat: undefined });
			return away === undefined ? loadConversation(left, chosen, message.conversation) : { workspace: backTo(left, chosen, away) };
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
			const { reading, sitsFrom } = now;
			if (reading === undefined) {
				const here = sitsFrom !== undefined && now.tab === "map" && chosen === sitsFrom.className && talkOf(now, chosen).conversation === sitsFrom.conversation;
				return { workspace: here ? { ...now, tab: "ask", returnTo: sitsFrom, sitsFrom: undefined } : now };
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
		case "turnedText": {
			const { reading } = now;
			const { view } = message;
			if (view.shown === "stopped") {
				return { workspace: { ...now, trouble: view.message } };
			}
			return reading?.className === message.className && reading.citation.passageId === message.passageId
				? { workspace: { ...now, reading: { ...reading, texts: { ...reading.texts, [message.page]: view } } } }
				: { workspace: now };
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
			return message.open === now.adding ? { workspace: now } : { workspace: { ...now, adding: message.open, filter: undefined, modes: false } };
		case "filter":
			return now.adding !== "files" || now.filter === message.words ? { workspace: now } : { workspace: { ...now, filter: message.words } };
		case "filtered":
			return { workspace: now };
		case "aim": {
			if (!classNamed(now).includes(message.className) || waitsElsewhere(now, message.className) !== undefined) {
				return { workspace: now };
			}
			const held = pickedIn(now, message.className) ?? [];
			const aimed = withPicks(now, message.className, held.includes(message.id) ? held.filter((id) => id !== message.id) : [...held, message.id]);
			return { workspace: { ...boxUsed(aimed, message.className), adding: now.adding === "files" ? "files" : undefined } };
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
				const open = listMissing({ ...now, palette: now.palette ?? { query: "", picked: undefined }, menu: undefined, modes: false, adding: undefined, making: false });
				return now.palette === undefined ? joined(open, { workspace: open.workspace, requests: [{ call: "askedQuestions" }, ...findingPages(now, "")] }) : open;
			}
			return now.palette === undefined ? { workspace: now } : { workspace: { ...now, palette: undefined } };
		case "typed":
			return typedInSearch(now, message.query);
		case "move": {
			if (now.palette === undefined) {
				return { workspace: now };
			}
			const results = paletteResults(now);
			const count = results.length;
			const from = paletteSelected(now);
			const row = results[from === -1 ? (message.step > 0 ? 0 : count - 1) : (from + message.step + count) % count];
			return { workspace: { ...now, palette: { ...now.palette, picked: row && rowKey(row) } } };
		}
		case "choose": {
			if (now.palette === undefined) {
				return { workspace: now };
			}
			const results = paletteResults(now);
			const chosenItem = results[message.at ?? paletteSelected(now)];
			const closed = { ...now, palette: undefined };
			if (chosenItem === undefined) {
				return { workspace: results.length === 0 && !lookingInFiles(now) && now.palette.questions !== undefined && whyNotAsked(now) === undefined ? closed : now };
			}
			return update(closed, chosenItem.message);
		}
		case "questionsRead": {
			const { palette } = now;
			if (palette === undefined) {
				return { workspace: now };
			}
			const { view } = message;
			if (view.shown !== "questions") {
				return troubled({ ...now, palette: { ...palette, questions: palette.questions ?? [] } }, view);
			}
			const row = returnOpens(now);
			const found: Workspace = { ...now, palette: { ...palette, questions: view.questions, picked: row ?? palette.picked } };
			const same = paletteResults(now).length === 0 || returnOpens(found) === row;
			return { workspace: same ? found : { ...now, palette: { ...palette, questions: [], late: view.questions } } };
		}
		case "typingPaused":
			return { workspace: now, requests: now.palette?.sought === message.query && lookingInFiles(now) ? findingPages(now, message.query) : [] };
		case "typingRested": {
			const { palette, announcement } = now;
			const { typed, at } = message;
			if (palette?.sought === undefined || now.searchLetters !== typed) {
				return { workspace: now };
			}
			if (lookingInFiles(now)) {
				return { workspace: now, requests: [{ call: "restAfterTyping", typed }] };
			}
			const told = pagesListed(now);
			const wait = announcement === "" || told === 0 || told === palette.told ? 0 : Math.min(wordsAreHeardFor, wordsAreHeardFor + (now.announcedAt ?? -Infinity) - at);
			return wait > 0 ? { workspace: now, requests: [{ call: "restAfterTyping", typed, wait }] } : { workspace: { ...now, palette: { ...palette, told } } };
		}
		case "pagesFound": {
			const { palette } = now;
			const { query, look, view } = message;
			if (palette?.sought !== query || look !== (palette.look ?? 0)) {
				return { workspace: now };
			}
			const listed = new Set(everyFile(now));
			const found = view.shown === "pages" ? view.pages : [];
			const unlisted = found.filter(({ fileId }) => !listed.has(fileId));
			const pages = { query, found, ...(view.shown === "pages" ? {} : { failed: view.shown }), unlisted: found.length > 0 && unlisted.length === found.length };
			const shown = { ...now, trouble: view.shown === "stopped" ? view.message : now.trouble, palette: { ...palette, pages, picked: returnOpens(now) ?? palette.picked } };
			const filesComeIn = importsOf(now).some(({ result, listing: awaited }) => result === undefined || awaited === true);
			return unlisted.length > 0 && filesComeIn ? classList(shown, "progress") : { workspace: shown };
		}
		case "openReady": {
			const ready = now.ready.find((each) => each.id === message.id);
			if (ready === undefined) {
				return { workspace: now };
			}
			const { className, conversation, newChat } = ready;
			if (ready.what === "files") {
				const into = picked(now, className);
				return joined(into, apply(into.workspace, { kind: "tab", tab: "files" }));
			}
			return inSameChat({ conversation, newChat }, talkOf(now, className)) ? picked(now, className) : apply(now, toChat(ready));
		}
		case "question": {
			const { className, conversation, reply } = message;
			const step = apply(now, { kind: "chat", className, conversation });
			const talk = talkOf(step.workspace, className);
			return step.workspace.chosen === className && step.workspace.tab === "ask" && talk.conversation === conversation
				? { ...step, workspace: { ...step.workspace, reading: undefined, returnTo: undefined, talks: { ...step.workspace.talks, [className]: { ...talk, goTo: { reply } } } } }
				: step;
		}
		case "askIn": {
			const { className, question } = message;
			if (question.trim() === "") {
				return className === chosen ? update(now, { kind: "tab", tab: "ask" }) : picked(now, className);
			}
			const into = className === chosen ? { workspace: { ...now, tab: "ask" as const, modes: false, adding: undefined } } : picked(now, className);
			const modeHidden = className !== chosen || guiding(now, chosen);
			const asked = update(modeHidden && !cannotAsk(into.workspace, className) ? withMode(into.workspace, className, "answer") : into.workspace, { kind: "ask", question, fromElsewhere: true });
			const wordsWait = draftOf(asked.workspace, className).trim() !== "";
			return { workspace: wordsWait ? { ...asked.workspace, modeIn: now.modeIn } : asked.workspace, requests: [...(into.requests ?? []), ...(asked.requests ?? [])] };
		}
		case "fromTopic": {
			const placed = chosen === undefined ? undefined : chosenTopic(now, chosen);
			if (chosen === undefined || placed === undefined) {
				return { workspace: now };
			}
			if (message.mode === "guide") {
				const held = guidingOn(now, chosen, placed);
				if (held !== undefined) {
					const onAsk: Workspace = { ...now, modes: false, adding: undefined, tab: "ask" };
					return held.id === guideHere(now, chosen)?.id ? { workspace: onAsk } : apply(onAsk, toChat(held));
				}
				if (cannotAsk(now, chosen)) {
					return { workspace: now };
				}
				const opened: Step = guiding(now, chosen) ? fresh(now, chosen) : { workspace: now };
				return joined(opened, startsGuide(askedFromElsewhere(opened.workspace, chosen), chosen, topicQuestion(placed), [], {}));
			}
			return busy(now.review.session) ? { workspace: now } : quizzed({ ...now, topics: { ...now.topics, [chosen]: placed.topic.id } }, chosen, quizTopic(placed));
		}
		case "reviewFile": {
			const file = chosen === undefined ? undefined : filesOf(now, chosen).find((each) => each.id === message.id);
			return chosen === undefined || file === undefined || busy(now.review.session) ? { workspace: now } : quizzed(now, chosen, wholeFile(file.filename, file.id, file.pageCount));
		}
		case "copy": {
			const said = chosen === undefined ? undefined : talkOf(now, chosen).replies[message.reply];
			return chosen === undefined || said === undefined || !copyable(said.reply) ? { workspace: now } : { workspace: now, requests: [{ call: "copy", text: copyText(said.reply, mayFindMore(now, chosen, said)), reply: message.reply }] };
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
			if (next === undefined) {
				return { workspace: now };
			}
			const ready = apply(now, { kind: "menu-close" }).workspace;
			if (chosen === undefined && ["fresh", "add", "tab"].includes(next.kind)) {
				return needsClass(ready);
			}
			return update(ready, next);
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
		case "heldWords":
			return withHeldWords(now, message.words);
		case "kept":
			return broughtBackFrom(now, message.question);
		case "questionProblem": {
			const text = {
				save: "Fathom couldn’t save this question for next time. Keep the window open until the answer arrives.",
				clear: "Fathom couldn’t clear the saved question. It may appear again next time.",
				draft: Object.values(now.drafts).some((draft) => draft.trim() !== "")
					? "Fathom couldn’t save the words you have typed for next time. Copy them before you close Fathom."
					: now.guides.some((each) => each.step !== undefined)
						? "Fathom couldn’t save your guide for next time. Finish it before you close Fathom."
						: "Fathom couldn’t clear what you sent, erased or stopped. It may be back next time.",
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
				return listFailed({ ...listed, importing: listed.importing && { ...listed.importing, reading: undefined }, homeProgress: "stale" }, message.view);
			}
			const { classes } = message.view;
			const workspace: Workspace = { ...wordsOfListed(listed, classes), classes: message.view, homeProgress: now.homeProgress === "refreshing" ? "current" : now.homeProgress };
			const withFiles = withFilesInListed(workspace);
			const next = listedWhatCameMeanwhile(withFiles, message.ticket);
			return now.classes?.shown !== "classes" ? { ...next, requests: [{ call: "reviewOverview" }, ...(next.requests ?? [])] } : next;
		}
		case "launch": {
			if (now.begun || now.classes?.shown !== "classes") {
				return { workspace: now };
			}
			const step = listMissing({ ...now, begun: true });
			return { workspace: unfolded(step.workspace), requests: [{ call: "keptQuestion" }, { call: "leftImport" }, { call: "heldWords" }, ...(step.requests ?? []), ...now.guides.flatMap((each) => peeksFor(now, each.className, [each.step]))] };
		}
		case "made": {
			const { view } = message;
			if (view.shown === "problem") {
				return classRefused(now, view.message);
			}
			const namesSent = now.namesSent.slice(1);
			if (view.shown === "stopped") {
				return { workspace: { ...now, namesSent, trouble: view.message } };
			}
			if (view.newLibrary === true) {
				return apply(withoutLastTime(now), { kind: "made", view: { ...view, newLibrary: false } });
			}
			const stays = namingAnother(now);
			const start = now.classes?.shown === "classes" ? now : forgotten(view.classes.shown === "classes" ? wordsOfListed(now, view.classes.classes) : now, view.name);
			const made: Workspace = { ...listedAfterImport(start, view.classes), namesSent, classTicket: now.classTicket + 1, homeProgress: now.homeProgress === "refreshing" || view.classes.shown !== "classes" ? "stale" : now.homeProgress };
			if (view.classes.shown === "classes") {
				const listed = withFilesInListed({ ...made, classes: view.classes });
				const into: Step = stays || (chosen !== undefined && !now.making) ? { workspace: listed } : picked(listed, view.name);
				return { workspace: into.workspace, requests: [...(into.requests ?? []), { call: "reviewOverview" }] };
			}
			const held = now.classes?.shown === "classes" ? { ...now.classes, classes: [...now.classes.classes, { name: view.name, pair: view.pair, files: [], pagesCited: 0 }] } : now.classes;
			const failed = listFailed({ ...made, classes: held }, view.classes);
			return stays ? failed : joined(failed, picked(failed.workspace, view.name));
		}
		case "naming":
			return { workspace: { ...now, nameTyped: message.name.trim() } };
		case "leftImport":
			return leftByQuit(now, message.left);
		case "off-list": {
			const without = (each: Importing): Importing => (each.batch === message.batch && each.className === chosen ? { ...each, takenOff: [...(each.takenOff ?? []), message.file] } : each);
			return { workspace: { ...now, importing: now.importing && without(now.importing), imported: now.imported.map(without) } };
		}
		case "progress": {
			const { progress } = message;
			if (!importsOf(now).some((each) => each.batch === progress.batch)) {
				return { workspace: now };
			}
			const stepped = (each: Importing): Importing => (each.batch === progress.batch ? { ...each, steps: withProgress(each.steps, progress) } : each);
			const read = { ...now, importing: now.importing && stepped(now.importing), imported: now.imported.map(stepped) };
			const workspace = newlyAdded(progress) ? withFilesInListed(read) : read;
			const lot = workspace.importing;
			if (lot?.batch !== progress.batch || progress.step !== "finished" || !moreComing(lot)) {
				return { workspace };
			}
			return !progress.imported && now.stopping === undefined ? sayRefused(workspace, lot) : newlyAdded(progress) ? listedAsAdded(workspace) : { workspace };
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
				stopping: undefined,
				stopRefused: undefined,
				importing: { ...importing, result: message.view, listing: true },
				queue: tutorGone ? [] : now.queue,
				imported: tutorGone ? [...now.imported, ...now.queue.map((each) => notBegun(each, message.view))] : now.imported,
			};
			const told: Step = now.stopping !== undefined ? stopSays(ended) : { workspace: ended };
			const noticed = told.workspace === ended ? told : { ...told, workspace: withListsTold(told.workspace) };
			const refreshed = joined(noticed, classList(noticed.workspace));
			const listed = { ...refreshed, requests: [...(refreshed.requests ?? []), ...(again.requests ?? [])] };
			const named = told.workspace === ended ? joined(listed, sayRefused(listed.workspace, importing, message.view)) : listed;
			return now.maps[importing.className] === undefined ? named : joined(named, mapping(named.workspace, importing.className));
		}
		case "stage":
			if (now.asking === undefined) {
				return { workspace: now };
			}
			return { workspace: { ...now, asking: { ...now.asking, ...(message.stage.stage === "claude" ? { claude: message.stage.sign } : { stage: message.stage, claude: undefined }), begun: true } } };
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
			const listed = { ...now, lists: { ...now.lists, [className]: { newest: ticket, view: lastUsedFirst(now.lists[className], view) } } };
			if (view.shown !== "conversations" || now.lists[className].view?.shown === "conversations") {
				return { workspace: unfolded(listed) };
			}
			const elsewhere = Object.keys(now.drafts).filter((key) => key === className || !key.startsWith(`${className}\u0000`) || key.startsWith(`${className}\u0000?`) || view.conversations.some((each) => key.startsWith(`${chatWords(className, each.number)}\u0000`)));
			const guides = now.guides.filter((each) => each.className !== className || each.conversation === null || view.conversations.some(({ number }) => number === each.conversation));
			return { workspace: unfolded(elsewhere.length === Object.keys(now.drafts).length ? { ...listed, guides } : { ...listed, guides, drafts: Object.fromEntries(elsewhere.map((key) => [key, now.drafts[key] ?? ""])) }) };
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
			const loaded = mapStarted({ ...now, topics: selectionAfterMap(now, className, view), mapStart: idAfterMap(now, className, now.mapStart, view), maps: { ...now.maps, [className]: { newest: ticket, view } } }, className);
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
			const moved: Workspace = { ...sidebarRenameClosed(now), tab: "map", topics: { ...now.topics, [chosen]: placed.topic.id }, topicShut: { ...now.topicShut, [chosen]: false }, reading: undefined, returnTo: undefined, sitsFrom: { className: chosen, conversation: talkOf(now, chosen).conversation, reply: message.reply }, palette: undefined, modes: false, adding: undefined };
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
				? stoppedListening(now)
				: { workspace: { ...now, voice: { phase: "starting", ...(lastWordsDue(now) ? { lastWordsDue: true } : {}) }, modes: false, adding: undefined }, requests: [{ call: "startListening" }] };
		case "unlisten":
			return listeningNow(now) ? stoppedListening(now) : { workspace: now };
		case "heard":
			return { workspace: heard(now, message.heard) };
		case "listeningEnded":
			return { workspace: lastWordsDue(now) ? { ...now, voice: now.voice?.phase === "starting" ? { phase: "starting" } : undefined } : now };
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
			if (renameWaits(now, target)) {
				return waitForClass(now, owner(target));
			}
			const named: Workspace = { ...now, menu: undefined, renaming: { target, refused: undefined, sendable: true }, expanded: target.kind === "chat" ? { ...now.expanded, [target.className]: true } : now.expanded };
			return namingInSidebar(named) ? withSidebarHidden(named, false) : { workspace: named };
		}
		case "to-answer":
			return { workspace: now };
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
			if (renameWaits(now, target)) {
				return waitForClass(now, owner(target));
			}
			if (target.kind === "class") {
				const taken = (held: Pending): boolean => held.target.kind === "class" && folded(held.target.name) === folded(next);
				const flushed = commitPending(now, (held) => taken(held) || (changesWait(now, [target.name, next]) && owner(held.target) === target.name));
				const sent = changeSent({ ...flushed.workspace, renaming: { target, refused: undefined } }, { renamed: target.name, to: next }, "The new name is saved as soon as Fathom finishes what it is doing.");
				return joined(sent, { workspace: sent.workspace, requests: [...(flushed.requests ?? []), { call: "renameClass", name: target.name, to: next }] });
			}
			if (target.kind === "file") {
				const wanted = withoutEnding(next) === next ? next + target.filename.slice(withoutEnding(target.filename).length) : next;
				const flushed = commitPending(now, ({ target: held }) => held.kind === "file" && held.className === target.className && asRead(held.filename) === asRead(wanted));
				return { workspace: { ...flushed.workspace, renaming: { target, refused: undefined }, renamesSent: [...now.renamesSent, target.className] }, requests: [...(flushed.requests ?? []), { call: "renameFile", className: target.className, fileId: target.id, name: next }] };
			}
			return {
				workspace: { ...sentTitle(now, target.className, target.conversation, next), renaming: undefined, renamesSent: [...now.renamesSent, target.className] },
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
			const renamingThis = answered.renaming?.target.kind === "class" && answered.renaming.target.name === from;
			const renamed = remapped(renamingThis ? { ...answered, renaming: undefined } : answered, from, view.name);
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
			return namedIn(now.lists, className) === undefined ? { workspace: now } : listing(now, className);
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
			return removing(now, message.target, message.others);
		case "keep-earlier":
			return { workspace: chosen === undefined ? now : { ...now, keptEarlier: [...now.keptEarlier, ...earlierFiles(now, chosen).map(({ earlier }) => earlier.id)] } };
		case "undo": {
			const toast = noticesOf(now).find((each) => each.id === (message.id ?? now.toast?.id));
			return toast === undefined || !canUndo(now, toast) ? { workspace: now } : undone(now, toast);
		}
		case "attend":
			return attended(now, message.on);
		case "expired":
			return expired(now, message.id);
		case "closing":
			return commitPending(now.next !== undefined && !nextIsOpen(now) && !nextChatGone(now, now.next) ? toNextChat(now, now.next) : { ...now, next: undefined });
		case "removed": {
			const held = now.pending.find(({ id, target }) => id === message.id && (message.fileId === undefined || (target.kind === "file" && target.id === message.fileId)));
			if (held === undefined) {
				return { workspace: now };
			}
			const rest = { ...now, pending: now.pending.filter((each) => each !== held) };
			if (message.view.shown === "stopped") {
				return withTopicPages({ workspace: { ...rest, trouble: message.view.message } });
			}
			if (message.view.shown === "problem") {
				const why = message.view.message.replace(/^The file was not deleted[:.]? ?/, "");
				const told = held.withOthers === true && held.target.kind === "file" ? `${apart(held.target.filename)} was not deleted${why === "" ? "." : why === message.view.message ? `. ${why}` : `: ${why}`}` : message.view.message;
				return withTopicPages(toasted(rest, told));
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
			const busy = [className, to].find((each) => busyWith(now, each));
			if (busy !== undefined) {
				return waitForClass(now, busy);
			}
			const sent = changeSent({ ...now, menu: undefined }, { moved: conversation, from: className, to }, "This chat moves as soon as Fathom finishes what it is doing.");
			return joined(sent, { workspace: sent.workspace, requests: [{ call: "moveConversation", className, conversation, to, undoing: false }] });
		}
		case "moved":
			return moved(now, message);
		case "open-file": {
			if (message.className !== undefined && message.className !== chosen) {
				const into = picked(now, message.className);
				return joined(into, apply(into.workspace, { kind: "open-file", id: message.id, page: message.page }));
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
		case "saveAnswer":
			return chosen === undefined ? { workspace: now } : saveAnswer(now, chosen, message.reply);
		case "answerSaved":
			return answerSaved(now, message.answer, message.view);
		case "stopAsk": {
			if (now.asking === undefined || now.asking.stopping !== undefined) {
				return { workspace: now };
			}
			const stopping: StopRequest = { call: "stopAsk" };
			return { workspace: { ...now, asking: { ...now.asking, stopping } }, requests: [stopping] };
		}
		case "stop":
			return stopped(now);
		case "stopRefused":
			return stopRefused(now, message.request);
	}
}

export function checkedWords(view: Extract<CheckView, { shown: "checked" }>): string {
	return view.verdict === "correct" ? "That is right." : view.feedback === "" ? "Not yet." : `Not yet. ${view.feedback}`;
}

function failureWords(before: Workspace, now: Workspace, view: Trouble | Extract<SaveAnswerView, { shown: "gone" }>, short: string): string {
	const bannerSaysWhy = view.shown === "stopped" || (saysSignedOut(now) && !saysSignedOut(before));
	return bannerSaysWhy ? short : view.message;
}

function answerWords(now: Workspace, className: string, said: Said): string {
	const { reply, unsaved } = said;
	const sources = reply.citations.length === 0 ? "" : `, ${plural(reply.citations.length, "source")}`;
	const outcome = (): string => {
		if (reply.state === "REFUSAL") {
			return `Not answered. ${refusalText(now, className, said)}`;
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

function sentence(text: string): string {
	return /[.?!…]\u2069?”?$/.test(text) ? text : `${text}.`;
}

export function nextLine(info: ReviewClass): string {
	if (info.due > 0) {
		return `${String(info.due)} more ${info.due === 1 ? "is" : "are"} due today.`;
	}
	return info.next === null ? "Nothing else is scheduled yet." : `Next review ${info.next.label} · ${plural(info.next.count, "question")}`;
}

export function hasQuestions(info: ReviewClass): boolean {
	return info.topics.some((topic) => topic.questions > 0);
}

function hasMore(info: ReviewClass): boolean {
	return info.topics.some((topic) => topic.left > 0);
}

export function filesCovered(info: ReviewClass): string | undefined {
	const files = info.topics.filter((topic) => topic.questions > 0 || topic.left > 0);
	const asked = files.filter((topic) => topic.questions > 0).length;
	if (!hasMore(info)) {
		return undefined;
	}
	if (asked < files.length) {
		return `${String(asked)} of ${plural(files.length, "file")} ${asked === 1 ? "has" : "have"} questions so far.`;
	}
	return files.length === 1 ? "Some parts of your file have no questions yet." : `All ${plural(files.length, "file")} have questions, but some parts have none yet.`;
}

function freshOverview(now: Workspace, session: ReviewSession): ReviewClass | undefined {
	return namedIn(now.review.overviews, session.className) === session.outdated ? undefined : overviewOf(now, session.className);
}

function fileUnderReview(now: Workspace, { className, topic }: ReviewSession): ReviewTopic | undefined {
	return topic === undefined || topic.title !== undefined ? undefined : overviewOf(now, className)?.topics.find((each) => each.documentId === topic.scope.documentId);
}

export function anotherRound(now: Workspace, session: ReviewSession): QuizTopic | undefined {
	const file = freshOverview(now, session) === undefined || session.cards.length === 0 || session.message === noMoreLine ? undefined : fileUnderReview(now, session);
	return file !== undefined && (file.due > 0 || file.left > 0) ? wholeFile(file.file, file.documentId, file.pages) : undefined;
}

export function reviewEnd(now: Workspace, session: ReviewSession): { heading: string; summary: string } {
	const latest = overviewOf(now, session.className);
	const info = freshOverview(now, session);
	const next = info === undefined ? [] : [sentence(nextLine(info).replace(" \u00b7 ", ", "))];
	const { topic, message } = session;
	const nothingLeft = message === noMoreLine;
	const more = latest !== undefined && !(topic === undefined && nothingLeft) && hasMore(latest);
	const done = more || (info !== undefined && info.due > 0) ? "Done for now" : "Done for today";
	const name = topic === undefined ? "" : apart(topic.title ?? topic.scope.file);
	if (session.cards.length === 0) {
		if (topic === undefined && message === undefined && info?.due === 0 && hasQuestions(info)) {
			return { heading: "All caught up", summary: sentence(nextLine(info)) };
		}
		const nothing = topic !== undefined ? `Nothing on ${name} is due today, and no new question could be written from its pages.` : sentence(message ?? "There is nothing to review in this class yet.");
		const reviewedBefore = info !== undefined && (info.due > 0 || info.next !== null || hasQuestions(info));
		return reviewedBefore ? { heading: topic === undefined ? done : "Nothing to ask here", summary: [nothing, ...next].join(" ") } : { heading: "Nothing to review yet", summary: nothing };
	}
	const good = remembered(session);
	const back = session.cards.length - good;
	const score = `${String(good)} remembered${back > 0 ? `, ${String(back)} back tomorrow` : ""}.`;
	const file = info === undefined || message !== undefined ? undefined : fileUnderReview(now, session);
	const covered = topic !== undefined || info === undefined || info.due > 0 || !more ? undefined : filesCovered(info);
	const ofFile = file === undefined || (file.due > 0 && file.due === info?.due) ? undefined : file.due > 0 ? `${String(file.due)} more on ${name} ${file.due === 1 ? "is" : "are"} due today.` : file.left > 0 ? `Some parts of ${name} have no questions yet.` : `That is all on ${name} for today.`;
	const why = message === undefined ? undefined : nothingLeft && topic !== undefined ? `No more questions could be written on ${name} today.` : sentence(message);
	return { heading: done, summary: [score, covered, ofFile, ...next, why].filter((part) => part !== undefined).join(" ") };
}

function guideWords(now: Workspace, guided: Guided): string {
	switch (guided.ended?.shown) {
		case "refusal":
			return `Not answered. ${nothingToGuide(now, guided)}`;
		case "unchecked":
			return `Not checked. ${uncheckedStep}`;
		case undefined:
			return guided.failed ?? (guided.step === undefined ? "Hint ready." : `Hint ready. ${inPlainWords(guided.step.question)}`);
	}
}

export function lastAnswerIs(now: Workspace, className: string): string | undefined {
	const { replies } = talkOf(now, className);
	const guide = guideHere(now, className);
	const failed = failedHere(now, className).some((each) => each.after >= replies.length);
	const last = replies.at(-1);
	const words = guide === undefined || (guide.step === undefined && guideLoading(now, className)) ? !failed && last !== undefined && answerWords(now, className, last) : guide.failed === undefined && guideWords(now, guide);
	return words === false ? (guide ?? failed) ? "Not answered" : undefined : words.split(/[,.]/)[0];
}

function importWords(now: Workspace, lot: Importing): string | undefined {
	const stopped = lot.result?.shown === "done" && lot.result.stopped;
	const counts = summaryOf(now, lot.className, stopped ? outcomesOf(now, lot.className) : [lot]);
	if (counts === undefined || stopped) {
		return counts?.words;
	}
	const { added, total, words } = counts;
	const why = added === 0 ? "why" : total - added === 1 ? "why the other was not" : "why the others were not";
	const partly = lot.steps.some((step) => step.step === "finished" && step.partlyRead !== undefined);
	return [words, added < total ? `The Files screen says ${why}.` : "", partly ? "Fathom could not read everything: the Files screen says what." : ""].filter((part) => part !== "").join(" ");
}

interface Outcome {
	className: string | undefined;
	words: string;
}

function withItsClass(now: Workspace, { className, words }: Outcome): string {
	return className === now.chosen ? words : `${className ?? ""}: ${words}`;
}

function lotsListed(before: Workspace, now: Workspace): Importing[] {
	const awaited = importsOf(before).flatMap((each) => (each.listing === true ? [each.batch] : []));
	return importsOf(now).filter((each) => awaited.includes(each.batch) && each.listing === false && each.told !== true);
}

function earlierToDelete(before: Workspace, now: Workspace): string[] {
	const listed = importsOf(before).flatMap((each) => (each.listing === true ? [each.className] : []));
	return [...new Set(listed)].flatMap((className) => {
		const taken = earlierFiles(now, className);
		const known = earlierFiles(before, className).map(({ added }) => added.id);
		return taken.every(({ added }) => known.includes(added.id)) ? [] : [`${earlierWords(className, taken)} You can delete the ${taken.length === 1 ? "one that was" : "ones that were"} already there.`];
	});
}

function filesTurnedOut(before: Workspace, now: Workspace): Outcome | undefined {
	const files = filesAreIn(before, now);
	const earlier = earlierToDelete(before, now);
	return earlier.length === 0 ? files : { className: files === undefined ? now.chosen : files.className, words: [...(files === undefined ? [] : [files.words]), ...earlier].join(" ") };
}

function filesAreIn(before: Workspace, now: Workspace): Outcome | undefined {
	const said = lotsListed(before, now).flatMap((each) => {
		const words = each.result === undefined || each.result.shown === "done" ? importWords(now, each) : failureWords(before, now, each.result, "Adding files did not finish.");
		return words === undefined ? [] : [{ className: each.className, words }];
	});
	const [first, ...rest] = said;
	return first === undefined || rest.length === 0 ? first : { className: now.chosen, words: said.map((each) => withItsClass(now, each)).join(" ") };
}

function stopWords(before: Workspace, now: Workspace): Outcome | undefined {
	if (now.stopping !== before.stopping && now.stopping !== undefined) {
		return { className: now.chosen, words: "Stopping." };
	}
	const last = before.queue.at(-1);
	const words = last === undefined || unfinished(before) ? undefined : importCounts(outcomesOf(now, last.className))?.words;
	return last === undefined || words === undefined ? undefined : { className: last.className, words };
}

function awaitsList(now: Workspace): boolean {
	return importsOf(now).some((each) => each.listing === true);
}

function filesTold(before: Workspace, now: Workspace): string | undefined {
	const waiting = queuedPaths(now).length;
	const lot = unfinished(now) ? now.importing : undefined;
	const holds = filesWaitFor(now);
	const goesOn = holds === undefined && filesWaitFor(before) !== undefined && now.stopping === undefined;
	if (lot !== undefined && !awaitsList(now) && (lot.batch !== before.importing?.batch || awaitsList(before) || goesOn)) {
		const more = waiting === 0 ? "" : ` ${plural(waiting, "more file")} waiting.`;
		return holds === undefined ? `Adding ${plural(lot.paths.length, "file")} to ${lot.className}.${more}` : `${plural(lot.paths.length, "file")} waiting for ${holds} to finish before going into ${lot.className}.${more}`;
	}
	const joining = now.queue.find((each) => each.batch === now.batch && now.batch !== before.batch) ?? now.queue.find((each) => each.batch === before.choosing?.batch && now.choosing === undefined);
	return joining === undefined ? undefined : `${plural(joining.paths.length, "file")} waiting to be added to ${joining.className}.`;
}

function reviewOf(message: ReviewMessage, now: Workspace): ReviewSession | undefined {
	return "ticket" in message ? sessionWith(now.review, message.ticket) : now.review.session;
}

function reviewWords(before: Workspace, message: ReviewMessage, now: Workspace): string | undefined {
	const session = reviewOf(message, now);
	if (session === undefined || session.phase === sessionWith(before.review, session.ticket)?.phase) {
		return undefined;
	}
	if ((message.kind === "graded" || message.kind === "started") && (message.view.shown === "problem" || message.view.shown === "stopped")) {
		return failureWords(before, now, message.view, message.kind === "graded" ? "Not checked." : "Review did not start.");
	}
	if (session.phase === "checking") {
		return message.kind === "answer" && message.answer !== null ? checkingWords : undefined;
	}
	if (session.phase === "graded" && session.graded !== undefined) {
		const { graded } = session;
		return `${gradeLine(graded).replace(" \u00b7 ", ", ")}. Your notes say: \u201c${graded.quote}\u201d From ${graded.file}, ${where({ ...graded, number: 0 })}.`;
	}
	if (session.again === true) {
		return session.message;
	}
	if (session.phase === "done") {
		const bannerSaysWhy = session.message !== noMoreLine && session.message !== tryMoreLine && (saysSignedOut(now) || session.message === now.trouble);
		const { heading, summary } = reviewEnd(now, bannerSaysWhy ? { ...session, message: undefined } : session);
		return `${heading}. ${summary}`;
	}
	return undefined;
}

const checkingWords = "Checking your answer. You can stop it.";
const undoIsThere = "Undo is available.";

function endsSomething(message: Message): boolean {
	return message.kind === "rename-start" || message.kind === "asked" || message.kind === "guided" || message.kind === "checked" || message.kind === "stopRefused" || (message.kind === "review" && (message.message.kind === "graded" || message.message.kind === "added"));
}

function noticeWords(was: Toast | undefined, is: Toast, ends: boolean, old: string[]): string | undefined {
	if (is === was) {
		return undefined;
	}
	if (ends && newlyTold(was, is)) {
		return is.told;
	}
	if (was === undefined) {
		return is.undo === undefined ? is.text : `${sentence(is.text)} ${undoIsThere}`;
	}
	const madeRoom = partsOf(was).flatMap(({ words }) => (is.text.includes(words) ? [] : [words]));
	const left = withoutWords([was], [...old, ...madeRoom])[0]?.text ?? "";
	if (is.text === left) {
		return undefined;
	}
	return is.text.startsWith(left) ? is.text.slice(left.length).replace(/^[.\s]+/, "") : is.text;
}

const readyWords = "Claude is ready.";
const inYourFiles = "in your files";
const wordsAreHeardFor = 4000;

function pagesListed(now: Workspace): number {
	return paletteResults(now).filter(({ page }) => page !== undefined).length;
}

function outcomeOf(before: Workspace, message: Message, now: Workspace): Outcome | undefined {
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
			const { away, mode = "answer", picked } = asking ?? {};
			const said: Said | undefined = away === undefined ? talkOf(now, view.className).replies.at(-1) : { reply: { ...view.reply, ...(picked === undefined ? {} : { pickedFiles: picked }) }, mode, ...(view.shown === "unsaved" ? { unsaved: view.message } : { unsaved: null, savedIndex: 0 }) };
			const putAside = away !== undefined && view.className === now.chosen ? `Your question \u201c${asking?.question ?? ""}\u201d: ` : "";
			return said === undefined ? undefined : { className: view.className, words: [`${putAside}${answerWords(now, view.className, said)}`, view.notice ?? ""].join(" ").trim() };
		}
		case "answerSaved": {
			const { view } = message;
			const held = heldAnswer(before, message.answer);
			if (held === undefined) {
				return undefined;
			}
			const { className, talk, said } = held;
			const onScreen = chatOnScreen(before, { className, ...talk });
			if (view.shown !== "saved") {
				return onScreen ? { className, words: failureWords(before, now, view, "Not saved.") } : undefined;
			}
			return { className, words: onScreen || className !== chosen ? "Saved." : `\u201c${apart(said.reply.question)}\u201d: Saved.` };
		}
		case "guided": {
			const { view } = message;
			const guide = now.guides.find((each) => each.id === asking?.guide);
			if (asking === undefined || view.shown === "cancelled") {
				return undefined;
			}
			const { className } = asking;
			if (view.shown === "problem" || view.shown === "stopped") {
				return { className, words: failureWords(before, now, view, "Not answered.") };
			}
			if (guide === undefined) {
				return undefined;
			}
			const putAside = className === now.chosen && guideHere(now, className)?.id !== guide.id;
			return { className, words: [putAside ? `Your guide on \u201c${guide.question}\u201d:` : "", guideWords(now, guide), view.notice ?? ""].filter((part) => part !== "").join(" ") };
		}
		case "check":
			return now.worked === before.worked ? undefined : { className: chosen, words: checkingWords };
		case "checked": {
			const { className, conversation, view } = message;
			if (view.shown === "cancelled") {
				return undefined;
			}
			const isOpen = now.worked !== before.worked && talkOf(now, className).conversation === conversation;
			return isOpen ? { className, words: view.shown === "checked" ? inPlainWords(checkedWords(view)) : failureWords(before, now, view, "Not checked.") } : undefined;
		}
		case "undo": {
			const id = message.id ?? before.toast?.id;
			const targets = before.pending.filter((held) => held.id === id).map((held) => held.target);
			const [target] = targets;
			const undoneNow = noticesOf(before).some((each) => each.id === id) && noticesOf(now).every((each) => each.id !== id);
			if (target === undefined || !undoneNow || isGone(now, target)) {
				return undefined;
			}
			const label = targetsLabel(now, targets);
			return { className: now.chosen, words: `${label.charAt(0).toUpperCase()}${label.slice(1)} ${targets.length === 1 ? "is" : "are"} back.` };
		}
		case "filtered": {
			if (chosen === undefined || now.adding !== "files") {
				return undefined;
			}
			const { found } = filesToPick(now, chosen);
			return { className: chosen, words: found.length === 0 ? `${noFileMatches(now)}.` : now.filter?.trim() === "" ? `All ${plural(found.length, "file")}.` : found.length === 1 ? "1 file matches." : `${String(found.length)} files match.` };
		}
		case "aim": {
			const { className, id, fromFilter } = message;
			const file = fromFilter === true ? filesOf(now, className).find((each) => each.id === id) : undefined;
			return file && { className, words: `${apart(file.filename)} is ${aimedFiles(now, className).includes(file) ? "picked" : "no longer picked"}.` };
		}
		case "typingRested": {
			const told = now.palette?.told ?? 0;
			return told > 0 && told !== before.palette?.told ? { className: now.chosen, words: `${plural(told, "page")} ${inYourFiles}` } : undefined;
		}
		case "copied":
			return message.ok && message.reply === -1 && now.copied !== before.copied ? { className: now.chosen, words: "Copied" } : undefined;
		case "reveal": {
			const example = chosen === undefined ? undefined : talkOf(now, chosen).replies[message.reply]?.reply.example;
			if (chosen === undefined || example === undefined || example === null) {
				return undefined;
			}
			const shown = stepsShown(example, workedOf(now, chosen, message.reply));
			return { className: chosen, words: inPlainWords(shown > example.steps.length ? `Answer: ${example.answer.text}` : `Step ${String(shown)}: ${example.steps[shown - 1]?.text ?? ""}`) };
		}
		case "classes":
		case "made":
			return filesTurnedOut(before, now);
		case "stop":
			return stopWords(before, now);
		case "keep-earlier": {
			const [first, ...others] = chosen === undefined ? [] : earlierFiles(before, chosen);
			return first === undefined ? undefined : { className: chosen, words: others.length === 0 ? `${apart(first.earlier.filename)} stays.` : `The ${String(others.length + 1)} files that were already there stay.` };
		}
		case "off-list":
			return { className: chosen, words: `\u201c${apart(lastPart(message.file))}\u201d is off the list.` };
		case "kept": {
			const card = chosen === undefined || now.chosen !== chosen || now.tab !== "ask" ? undefined : failedHere(now, chosen).find((each) => !before.failedAsks.includes(each) && each.leftByQuit !== undefined);
			return card === undefined ? undefined : { className: chosen, words: failedWords(now, card) };
		}
		case "status":
			return (before.claude?.state === "unknown" || before.claude?.state === "signed-out") && now.claude?.state === "ready" && noticesOf(now).every((each) => noticesOf(before).includes(each)) ? { className: now.chosen, words: readyWords } : undefined;
		case "review": {
			const words = reviewWords(before, message.message, now);
			const className = reviewOf(message.message, now)?.className;
			return words === undefined || className === undefined ? undefined : { className, words };
		}
		default:
			return undefined;
	}
}

function movedOn(before: Workspace, message: Message, now: Workspace): boolean {
	const [was, is] = now.chosen === undefined ? [] : [talkOf(before, now.chosen), talkOf(now, now.chosen)];
	const otherChat = was?.conversation !== is?.conversation || was?.newChat !== is?.newChat;
	const asks = now.asking !== undefined && before.asking === undefined;
	const reviewGoesOn = message.kind === "review" && ["begin", "answer", "next", "end"].includes(message.message.kind);
	const notReadyNow = message.kind === "status" && now.claude?.state !== "ready" && now.announcement.startsWith(readyWords);
	const checkEnded = (message.kind === "checked" || (message.kind === "review" && message.message.kind === "graded")) && unmarked(now.announcement).startsWith(checkingWords);
	const pagesGone = now.palette?.query !== before.palette?.query && now.announcement.split(" ").slice(2).join(" ").startsWith(inYourFiles);
	return now.chosen !== before.chosen || now.tab !== before.tab || notReadyNow || pagesGone || checkEnded || otherChat || asks || reviewGoesOn || message.kind === "removeFailed" || message.kind === "imported";
}

function keptAtStart(before: Workspace, now: Workspace): { className: string; words: string } | undefined {
	const { asking, chosen } = now;
	const starts = asking?.guide !== undefined && before.guides.every((each) => each.id !== asking.guide);
	return starts && chosen === asking.className && unsentWordsKept(now, chosen) ? { className: chosen, words: "Your unsent words are kept." } : undefined;
}

function whereNextWent(before: Workspace, now: Workspace, className: string): string {
	const { asking } = before;
	if (now.chosen !== className || (asking !== undefined && asking.className !== className)) {
		return ` in ${apart(className)}`;
	}
	if (!nextIsOpen(now)) {
		return " in its own chat";
	}
	return asking === undefined || askingHere(before, className) ? "" : " in this chat";
}

function nextNotSentNow(before: Workspace, now: Workspace): string | undefined {
	const { next } = before;
	return next === undefined || now.next !== undefined ? undefined : now.questionsBack.find((each) => each.className === next.className && !before.questionsBack.includes(each))?.words;
}

function nextWords(before: Workspace, message: Message, now: Workspace): string | undefined {
	if (now.next !== undefined && nextGoes(now)) {
		return `Your next question${whereNextWent(before, now, now.next.className)} was sent.`;
	}
	if (now.next !== undefined && before.next === undefined) {
		return `Your question waits. It is sent ${whenNextGoes(now, now.next.className)}.`;
	}
	const failed = (message.kind === "asked" || message.kind === "guided") && (message.view.shown === "problem" || message.view.shown === "stopped");
	const className = before.next?.className;
	const sentOrClosing = message.kind === "send" || message.kind === "closing";
	if (now.next !== undefined || className === undefined || failed || sentOrClosing || nextNotSentNow(before, now) !== undefined || now.chosen !== className || now.tab !== "ask") {
		return undefined;
	}
	const itsChat = inSameChat(before.next ?? newConversation, talkOf(before, className)) || !inSameChat(before.next ?? newConversation, talkOf(now, className)) ? "" : " Its own chat is open.";
	return `Your question no longer waits.${itsChat}${boxOf(now, className).trim() === "" ? "" : " Press Return to send it."}`;
}

function newlyTold(was: Toast | undefined, is: Toast): boolean {
	if (is === was || is.told === undefined || !is.text.includes(is.told)) {
		return false;
	}
	return was?.told !== is.told || !was.text.includes(is.told) || was.text === is.text;
}

function announced(before: Workspace, message: Message, now: Workspace): Workspace {
	if (message.kind === "sendNext") {
		return now;
	}
	const next = nextWords(before, message, now);
	const notSent = nextNotSentNow(before, now);
	const outcome = outcomeOf(before, message, now) ?? keptAtStart(before, now);
	const files = filesTold(before, now);
	const old = [...takenBack(before, message, now), ...dropWordsGone(before, message, now)];
	const changed = noticesOf(now).flatMap((is) => {
		const was = noticesOf(before).find((each) => each.id === is.id);
		const words = is.opens?.some((id) => was?.opens?.includes(id) !== true && now.ready.find((each) => each.id === id)?.what !== "card") !== true ? noticeWords(was, is, endsSomething(message), old) : undefined;
		return words === undefined || (message.kind === "imported" && words === now.saidWithTheList) ? [] : [{ id: is.id, words, told: words === is.told }];
	});
	if (outcome === undefined && files === undefined && next === undefined && notSent === undefined && changed.length === 0) {
		const noticeGone = now.announcedNotice !== undefined && !noticesOf(now).some((each) => each.id === now.announcedNotice);
		const unsaidNow = old.some((each) => now.announcement.includes(unmarked(each)));
		if (now.announcement === "" || !(noticeGone || unsaidNow || movedOn(before, message, now))) {
			return now;
		}
		const stillBeingSaid = !movedOn(before, message, now) && visited(before, now).some((each) => now.announcement.includes(unmarked(each)));
		return { ...now, announcement: stillBeingSaid ? now.announcement : "", announcedNotice: undefined };
	}
	const ended = outcome === undefined || changed.some((each) => each.told) ? undefined : withItsClass(now, outcome);
	const parts = [ended, files, ...changed.map((each) => each.words), next].filter((part) => part !== undefined);
	const words = unmarked((notSent === undefined || parts.some((part) => part.includes(notSent)) ? parts : [...parts, notSent]).join(" "));
	return { ...now, announcement: words === now.announcement ? `${words}${soTheSameWordsAreSaidAgain}` : words, announcedNotice: changed.at(-1)?.id };
}

export function update(now: Workspace, message: Message): Step {
	const done = apply(now, message);
	const next = filesReady(now, undosBackInTime(now, deletesWithoutUndo(fileDeletesFirst(done))));
	const applied = next.workspace.tab === now.tab || message.kind === "imported" || message.kind === "classes" ? next : { ...next, workspace: { ...next.workspace, making: false } };
	const answered = readySeen(now, untilSeen(onCardOnceOutOfBox(now, wordsLeftHere(applied.workspace))));
	const review = answered.chosen === undefined ? answered.review : takenUpIn(answered.review, answered.chosen);
	const settled = { ...applied, workspace: answersKept(now, message, withoutTakenBack(now, message, review === answered.review ? answered : { ...answered, review })) };
	const signed = signedOutIn(message) ? { ...settled, workspace: withClaudeSignedOut(settled.workspace, message) } : settled;
	const moved = lookingAgain(now, notingRefused(now, notingWaiting(now, nextImport(newClassesSent(now, onlyAsLeft(signed, message), message)))));
	const inOrder = inOrderSent(now, moved);
	const step = { ...inOrder, workspace: goBackNamed(message, announced(now, message, inOrder.workspace)) };
	const left =
		hearing(step.workspace) &&
		(!sameBox(now, step.workspace) ||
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
