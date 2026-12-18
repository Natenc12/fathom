export type Unit = "page" | "slide";

export interface ShownFile {
	filename: string;
	length: string;
}

export interface ShownClass {
	name: string;
	files: ShownFile[];
}

export type Trouble =
	| { shown: "problem"; message: string }
	| { shown: "stopped"; message: string };

export type ClassesView = { shown: "classes"; classes: ShownClass[] } | Trouble;

export type AddClassView = { shown: "made"; name: string; classes: ClassesView } | Trouble;

export type ImportStep =
	| { step: "started"; file: string }
	| { step: "read"; file: string; unit: Unit; number: number; of: number }
	| { step: "finished"; file: string; imported: boolean; message: string; length: string | null };

export type ImportProgress = ImportStep & { batch: number };

export interface ImportedFile {
	file: string;
	imported: boolean;
	message: string;
}

export type ImportView = { shown: "done"; className: string; files: ImportedFile[] } | Trouble;

export interface ConversationSummary {
	number: number;
	startedAt: string;
	questions: number;
	firstQuestion: string;
}

export type ConversationsView =
	| { shown: "conversations"; className: string; conversations: ConversationSummary[] }
	| Trouble;

export type AskStage =
	| { stage: "reading" }
	| { stage: "searching" }
	| { stage: "writing" }
	| { stage: "checking"; citations: number | null };

export type AnswerState = "GROUNDED" | "PARTIAL" | "REFUSAL" | "INTEGRITY_FLAGGED";

export interface Citation {
	number: number;
	passageId: string;
	file: string;
	unit: Unit;
	pageOrSlide: number;
}

export interface SavedReply {
	question: string;
	askedAt: string;
	understoodAs: string | null;
	state: AnswerState;
	heading: string;
	nothingMatched: boolean;
	answer: string;
	citations: Citation[];
	gaps: string[];
	uncheckedBecause: string[];
	answeredBy: string;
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
	  }
	| Trouble;

export type GuideStyle = "hints" | "strict";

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
	hint: string;
	citations: Citation[];
	question: string;
	choices: string[];
	answeredBy: string;
}

export type GuideView =
	| GuideHint
	| { shown: "refusal"; className: string; notice: string | null; gaps: string[] }
	| { shown: "unchecked"; className: string; notice: string | null; reasons: string[] }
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
}

export type SourceView =
	| {
			shown: "source";
			className: string;
			passageId: string;
			file: string;
			unit: Unit;
			pageOrSlide: number;
			pageCount: number;
			before: string;
			marked: string;
			after: string;
			picture: SourcePicture | null;
	  }
	| { shown: "missing"; className: string; passageId: string; message: string }
	| Trouble;

export type Look = "light" | "dark";

export type LookChoice = Look | "system";

export interface LookView {
	choice: LookChoice;
	shown: Look;
}

export type StatusView = { shown: "ready" } | Trouble;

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
	| "back";

export interface TutorBridge {
	status: () => Promise<StatusView>;
	onCommand: (listener: (command: string) => void) => void;
	look: () => Promise<LookView>;
	setLook: (choice: LookChoice) => Promise<LookView>;
	listClasses: () => Promise<ClassesView>;
	addClass: (name: string) => Promise<AddClassView>;
	chooseFiles: () => Promise<string[]>;
	importFiles: (className: string, paths: string[], batch: number) => Promise<ImportView>;
	onImportProgress: (listener: (progress: ImportProgress) => void) => void;
	onAskStage: (listener: (stage: AskStage) => void) => void;
	listConversations: (className: string) => Promise<ConversationsView>;
	ask: (className: string, question: string, conversation: number | null) => Promise<AskView>;
	guide: (
		className: string,
		question: string,
		style: GuideStyle,
		move: GuideMove,
		turns: GuideTurn[],
	) => Promise<GuideView>;
	showConversation: (className: string, conversation: number) => Promise<ConversationView>;
	openSource: (className: string, passageId: string) => Promise<SourceView>;
	onHelperStopped: (listener: (message: string) => void) => void;
}
