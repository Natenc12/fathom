export type Unit = "page" | "slide";

export type Part = "slide" | "notes";

export interface ShownFile {
	id: string;
	filename: string;
	length: string;
	unit: Unit;
	pageCount: number;
	addedAt: string | null;
	firstPage: string;
}

export interface ShownClass {
	name: string;
	pair: number;
	files: ShownFile[];
	pagesCited: number;
}

export type Trouble =
	| { shown: "problem"; message: string; signedOut?: true; notYet?: true }
	| { shown: "stopped"; message: string };

export interface Cancelled {
	shown: "cancelled";
}

export type ClassesView = { shown: "classes"; classes: ShownClass[] } | Trouble;

export type AddClassView = { shown: "made"; name: string; pair: number; classes: ClassesView; newLibrary?: boolean } | Trouble;

export type ImportStep =
	| { step: "started"; file: string }
	| { step: "read"; file: string; unit: Unit; number: number; of: number }
	| { step: "ready"; file: string; percent: number }
	| { step: "finished"; file: string; imported: boolean; message: string; length: string | null; added?: string; nameTakenBy?: string; partlyRead?: string };

export type ImportProgress = ImportStep & { batch: number };

export interface ImportedFile {
	file: string;
	imported: boolean;
	message: string;
}

export type ImportView = { shown: "done"; className: string; files: ImportedFile[]; stopped: boolean } | Trouble;

export interface LeftImport {
	className: string;
	files: string[];
	waiting?: { className: string; files: string[] }[];
	refused?: RefusedFiles[];
}

export interface RefusedFiles {
	className: string;
	files: { file: string; message: string }[];
}

export interface WaitingFiles {
	className: string;
	paths: string[];
}

export type RenamedView = { shown: "renamed"; name: string } | Trouble;

export type DoneView = { shown: "done" } | Trouble;

export type MovedView = { shown: "moved"; className: string; conversation: number } | Trouble;

export type PageView =
	| { shown: "page"; className: string; id: string; file: string; unit: Unit; pageOrSlide: number; pageCount: number; text: string; picture?: SourcePicture }
	| Trouble;

export interface ConversationSummary {
	number: number;
	startedAt: string;
	questions: number;
	firstQuestion: string;
	title: string | null;
	lastAskedAt: string;
}

export type ConversationsView =
	| { shown: "conversations"; className: string; conversations: ConversationSummary[] }
	| Trouble;

export interface AskedQuestion {
	className: string;
	conversation: number;
	reply: number;
	question: string;
}

export type QuestionsView = { shown: "questions"; questions: AskedQuestion[] } | Trouble;

export interface FoundPage {
	fileId: string;
	page: number;
	title: string[];
	snippet: string[];
}

export type PagesView = { shown: "pages"; pages: FoundPage[] } | Trouble;

export type ClaudeSign = "thinking" | "writing" | "busy" | "unreached" | "retrying";

export type AskStage =
	| { stage: "claude"; sign: ClaudeSign }
	| { stage: "reading" }
	| { stage: "searching" }
	| { stage: "writing" }
	| { stage: "checking"; citations: number | null };

export type AnswerState = "GROUNDED" | "PARTIAL" | "REFUSAL" | "INTEGRITY_FLAGGED" | "MADE_UP";

export interface Citation {
	number: number;
	passageId: string;
	file: string;
	unit: Unit;
	pageOrSlide: number;
	part?: Part;
}

export interface ExamplePart {
	text: string;
	citations: number[];
}

export interface ExampleBody {
	kind: "example" | "practice";
	problem: ExamplePart;
	steps: ExamplePart[];
	answer: ExamplePart;
}

export type ExampleMode = "example" | "practice";

export interface SavedReply {
	question: string;
	askedAt: string;
	understoodAs: string | null;
	state: AnswerState;
	heading: string;
	nothingMatched: boolean;
	answer: string;
	plainBrackets?: number[];
	citations: Citation[];
	gaps: string[];
	uncheckedBecause: string[];
	example: ExampleBody | null;
	pickedFiles?: string[];
}

export type AskView =
	| {
			shown: "answered";
			className: string;
			conversation: number;
			notice: string | null;
			reply: SavedReply;
	  }
	| {
			shown: "unsaved";
			className: string;
			notice: string | null;
			reply: SavedReply;
			message: string;
			kept?: string;
	  }
	| Cancelled
	| Trouble;

export type SaveAnswerView =
	| { shown: "saved"; className: string; conversation: number }
	| { shown: "gone"; what: "answer" | "chat"; message: string }
	| Trouble;

export type CheckView =
	| { shown: "checked"; verdict: "correct" | "not yet"; feedback: string }
	| { shown: "cancelled" }
	| Trouble;

export type GuideMove = "next" | "hint";

export interface GuideTurn {
	hint: string;
	question: string;
	said: string | null;
}

export interface GuideHint {
	shown: "hint";
	className: string;
	notice: string | null;
	understoodAs?: string;
	hint: string;
	plainBrackets?: number[];
	citations: Citation[];
	question: string;
	choices: string[];
}

export type GuideView =
	| GuideHint
	| { shown: "refusal"; className: string; notice: string | null; understoodAs?: string; gaps: string[] }
	| { shown: "unchecked"; className: string; notice: string | null; understoodAs?: string; reasons: string[] }
	| Cancelled
	| Trouble;

export type ConversationView =
	| { shown: "conversation"; className: string; conversation: number; replies: SavedReply[] }
	| Trouble;

export interface PictureMark {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export interface SourcePicture {
	src: string;
	width: number;
	height: number;
	marks: PictureMark[];
	earlier?: true;
}

export type PictureView = { shown: "picture"; picture: SourcePicture } | Trouble;

export type SourceView =
	| {
			shown: "source";
			className: string;
			passageId: string;
			documentId?: string;
			file: string;
			unit: Unit;
			pageOrSlide: number;
			pageCount: number;
			part?: Part;
			before: string;
			marked: string;
			after: string;
			picture: SourcePicture | null;
			wordsOnly?: true;
	  }
	| { shown: "missing"; className: string; passageId: string; message: string }
	| Trouble;

export interface MapPage {
	page: number;
	passage: string | null;
}

export interface MapTopic {
	id: string;
	title: string;
	firstPage: number;
	lastPage: number;
	pages: MapPage[];
	pagesCited: number;
	questions: number;
}

export interface MapFile {
	documentId?: string;
	filename: string;
	unit: Unit;
	pageCount: number;
	topics: MapTopic[];
}

export type MapView = { shown: "map"; className: string; files: MapFile[]; links: number[] } | Trouble;

export interface Thumbnail {
	page: number;
	src: string;
	width: number;
	height: number;
}

export type ThumbnailsView = { shown: "thumbnails"; className: string; file: string; documentId?: string; thumbnails: Thumbnail[] } | Trouble;
export interface ReviewDay {
	date: string;
	label: string;
	count: number;
}

export interface ReviewTopic {
	documentId: string;
	file: string;
	pages: number;
	questions: number;
	strength: number;
	due: number;
	left: number;
	week: number[];
	next: ReviewNext | null;
}

export interface ReviewNext {
	date: string;
	label: string;
	count: number;
}

export interface ReviewClass {
	name: string;
	due: number;
	minutes: number;
	total: number;
	totalMinutes: number;
	daily: number;
	week: ReviewDay[];
	next: ReviewNext | null;
	minutesFor: number[];
	topics: ReviewTopic[];
}

export type ReviewOverviewView = { shown: "overview"; classes: ReviewClass[] } | Trouble;

export interface ReviewCard {
	id: number;
	documentId?: string;
	question: string;
	file: string;
	unit: Unit;
	pageOrSlide: number;
	passageId: string;
	part?: Part;
}

export interface ReviewScope {
	documentId?: string;
	file: string;
	firstPage: number;
	lastPage: number;
}

export type ReviewStartView =
	| { shown: "started"; className: string; cards: ReviewCard[]; total: number; trouble: string | null; again?: true }
	| Trouble;

export type ReviewMoreView =
	| { shown: "more"; className: string; card: ReviewCard | null; trouble: string | null; again?: true }
	| Trouble;

export type ReviewOutcome = "remembered" | "missed";

export type ReviewWork = "start" | "more" | "check";

export type ReviewResultView =
	| {
			shown: "result";
			className: string;
			question: number;
			outcome: ReviewOutcome;
			quote: string;
			file: string;
			unit: Unit;
			pageOrSlide: number;
			passageId: string;
			part?: Part;
			days: number;
	  }
	| Cancelled
	| Trouble;

export type ReviewAddView = { shown: "added"; className: string; added: boolean } | { shown: "cancelled" } | Trouble;

export type Look = "light" | "dark";

export type LookChoice = Look | "system";

export interface LookView {
	choice: LookChoice;
	shown: Look;
}

export interface Frame {
	sidebar: number;
	panel: number;
	sidebarHidden?: boolean;
}

export type ClaudeView =
	| { state: "ready"; email: string | null; plan: string | null; address?: string }
	| { state: "signed-out" }
	| { state: "unknown" }
	| { state: "unused" };

export type StatusView = ({ shown: "ready" } | Trouble) & { claude: ClaudeView };

export type SignInEnd = "signed-in" | "not-finished" | "cancelled";

export type Heard =
	| { heard: "listening" }
	| { heard: "level"; level: number }
	| { heard: "text"; text: string; final: boolean }
	| { heard: "unavailable"; message: string }
	| { heard: "stopped" };

export type Command =
	| "home"
	| "search"
	| "new-chat"
	| "new-class"
	| "add-files"
	| "tab-ask"
	| "tab-files"
	| "tab-review"
	| "tab-map"
	| "focus-question"
	| "toggle-sidebar"
	| "back"
	| "undo";

export type Drafts = Readonly<Record<string, string>>;

export interface KeptGuide {
	shown: GuideTurn[];
	step: GuideHint;
	files?: string[];
	fromAnswer: boolean;
	followUp: boolean;
	how: "choose" | "write";
	typed: string;
	box: string;
	triedUnchecked?: true;
}

export type KeptDrafts = Readonly<Record<string, string | { words: string; files: readonly string[] } | { words: string; guide: KeptGuide }>>;

export interface KeptQuestion {
	className: string;
	conversation: number | null;
	question: string;
	mode: "answer" | "guide" | ExampleMode;
	files: string[];
	stopped?: true;
	notYet?: true;
	failed?: true;
	chatGone?: true;
	edited?: true;
	onCard?: true;
	followUp?: true;
	newChat?: number;
}

export interface KeptQuestions extends KeptQuestion {
	others?: KeptQuestion[];
}

export interface TutorBridge {
	status: () => Promise<StatusView>;
	signIn: () => Promise<SignInEnd>;
	signInAgain: () => Promise<void>;
	cancelSignIn: () => Promise<void>;
	onCommand: (listener: (command: string) => void) => void;
	look: () => Promise<LookView>;
	setLook: (choice: LookChoice) => Promise<LookView>;
	frame: () => Promise<Frame>;
	setFrame: (frame: Frame) => Promise<void>;
	listClasses: () => Promise<ClassesView>;
	addClass: (name: string) => Promise<AddClassView>;
	chooseFiles: () => Promise<string[]>;
	importFiles: (className: string, paths: string[], batch: number) => Promise<ImportView>;
	onImportProgress: (listener: (progress: ImportProgress) => void) => void;
	onAskStage: (listener: (stage: AskStage) => void) => void;
	pathsOfDropped: (files: readonly unknown[]) => string[];
	stopImport: () => Promise<void>;
	renameClass: (className: string, name: string) => Promise<RenamedView>;
	deleteClass: (className: string) => Promise<DoneView>;
	deleteFile: (className: string, fileId: string) => Promise<DoneView>;
	renameFile: (className: string, fileId: string, name: string) => Promise<RenamedView>;
	readPage: (className: string, fileId: string, number: number) => Promise<PageView>;
	renameConversation: (className: string, conversation: number, name: string) => Promise<RenamedView>;
	deleteConversation: (className: string, conversation: number) => Promise<DoneView>;
	moveConversation: (className: string, conversation: number, to: string, want?: number) => Promise<MovedView>;
	listConversations: (className: string) => Promise<ConversationsView>;
	askedQuestions: () => Promise<QuestionsView>;
	findPages: (query: string, className: string | undefined, without: string[]) => Promise<PagesView>;
	ask: (className: string, question: string, conversation: number | null, mode?: ExampleMode, files?: string[]) => Promise<AskView>;
	saveAnswer: (className: string, conversation: number | null, answer: string) => Promise<SaveAnswerView>;
	stopAsk: () => Promise<void>;
	keepQuestion: (question: KeptQuestions | null) => Promise<void>;
	leftImport: () => Promise<LeftImport | null>;
	noteWaiting: (waiting: WaitingFiles[]) => Promise<void>;
	noteRefused: (refused: RefusedFiles[]) => Promise<void>;
	keptQuestion: () => Promise<KeptQuestions | null>;
	keepDrafts: (drafts: KeptDrafts) => Promise<void>;
	keptDrafts: () => Promise<KeptDrafts>;
	heldWords: () => Promise<KeptDrafts>;
	checkAnswer: (className: string, conversation: number, reply: number, answer: string) => Promise<CheckView>;
	guide: (
		className: string,
		question: string,
		move: GuideMove,
		turns: GuideTurn[],
		files?: string[],
		conversation?: number,
	) => Promise<GuideView>;
	showConversation: (className: string, conversation: number) => Promise<ConversationView>;
	openSource: (className: string, passageId: string, wordsOnly?: boolean) => Promise<SourceView>;
	pagePicture: (className: string, passageId: string, page: number) => Promise<PictureView>;
	openInPreview: (className: string, passageId: string, page: number) => Promise<DoneView>;
	courseMap: (className: string) => Promise<MapView>;
	thumbnails: (className: string, file: string, pages: number[], documentId?: string) => Promise<ThumbnailsView>;
	reviewOverview: () => Promise<ReviewOverviewView>;
	startReview: (className: string, scope: ReviewScope | null) => Promise<ReviewStartView>;
	moreReview: (className: string, scope: ReviewScope | null) => Promise<ReviewMoreView>;
	checkReview: (className: string, question: number, answer: string | null, passageId: string) => Promise<ReviewResultView>;
	stopReview: (className: string, work: ReviewWork) => Promise<void>;
	stopCheckAnswer: (className: string, conversation: number, reply: number) => Promise<void>;
	stopAddReview: (className: string, passageId: string) => Promise<void>;
	addReview: (className: string, passageId: string) => Promise<ReviewAddView>;
	onHelperStopped: (listener: (message: string) => void) => void;
	startListening: () => Promise<void>;
	stopListening: () => Promise<void>;
	onHeard: (listener: (heard: Heard) => void) => void;
}
