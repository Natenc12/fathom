import type {
	AskView,
	Citation,
	ClassesView,
	ConversationsView,
	ConversationView,
	ImportProgress,
	ImportView,
	MapFile,
	MapTopic,
	MapView,
	SavedReply,
} from "../contract.ts";
import type { SourceReply } from "../workspace.ts";

export const hydrology = "Hydrology";

export const library: ClassesView = {
	shown: "classes",
	classes: [
		{
			name: hydrology,
			pair: 0,
			pagesCited: 5,
			files: [
				{
					id: "d-1c0a",
					filename: "watershed-notes.pdf",
					length: "12 pages",
					unit: "page",
					pageCount: 12,
					addedAt: "2026-12-14T17:30:00+00:00",
					firstPage: "Watershed notes Week 1 A watershed is the land that drains to one outlet. Rain that does not soak in runs over the surface to a stream.",
				},
				{
					id: "d-9f42",
					filename: "groundwater-week-5.pptx",
					length: "18 slides",
					unit: "slide",
					pageCount: 18,
					addedAt: null,
					firstPage: "Groundwater and base flow Week 5",
				},
			],
		},
		{ name: "Medieval Trade", pair: 1, pagesCited: 0, files: [] },
		{
			name: "Cell Biology",
			pair: 2,
			pagesCited: 0,
			files: [
				{
					id: "d-52b7",
					filename: "cell-structure.pdf",
					length: "20 pages",
					unit: "page",
					pageCount: 20,
					addedAt: "2026-12-15T16:00:00+00:00",
					firstPage: "Cell structure The cell is the basic unit of life. Every cell is wrapped in a membrane.",
				},
			],
		},
	],
};

export const emptyLibrary: ClassesView = { shown: "classes", classes: [] };

export const notesPage3: Citation = {
	number: 1,
	passageId: "p-7f3a91",
	file: "watershed-notes.pdf",
	unit: "page",
	pageOrSlide: 3,
};

export const slide7: Citation = {
	number: 2,
	passageId: "p-c20e44",
	file: "groundwater-week-5.pptx",
	unit: "slide",
	pageOrSlide: 7,
};

export const slide7Notes: Citation = {
	number: 2,
	passageId: "p-c20e45",
	file: "groundwater-week-5.pptx",
	unit: "slide",
	pageOrSlide: 7,
	part: "notes",
};

export const notesPage9: Citation = {
	number: 1,
	passageId: "p-0b9d12",
	file: "watershed-notes.pdf",
	unit: "page",
	pageOrSlide: 9,
};

const savedReply = {
	askedAt: "2026-12-14T19:05:00-05:00",
	understoodAs: null,
	nothingMatched: false,
	gaps: [],
	uncheckedBecause: [],
	example: null,
};

export const grounded: SavedReply = {
	...savedReply,
	question: "What is base flow?",
	state: "GROUNDED",
	heading: "answered from your files.",
	answer:
		"Base flow is the part of a stream's flow that comes from groundwater seeping into the channel, not from recent rain [1]. It is what keeps a river running through dry weeks [2].",
	citations: [notesPage3, slide7],
};

export const twoParagraphs: SavedReply = {
	...savedReply,
	question: "How is base flow different from quick flow?",
	state: "GROUNDED",
	heading: "answered from your files.",
	answer:
		"Base flow is the part of stream flow that comes from groundwater seeping into the channel, not from recent rain or snowmelt [1].\n\nQuick flow is the fast response to a storm: it rises and falls within hours or days [1]. Between storms, groundwater keeps the river running [2].",
	citations: [notesPage3, slide7],
};

export const fromSpeakerNotes: SavedReply = {
	...savedReply,
	question: "What keeps a river running in a dry summer?",
	state: "GROUNDED",
	heading: "answered from your files.",
	answer: "Groundwater seeping into the channel keeps a river running between storms [1]. The August gauge record shows the river never ran dry [2].",
	citations: [notesPage3, slide7Notes],
};

export const partial: SavedReply = {
	...savedReply,
	question: "How is it measured?",
	understoodAs: "How is base flow measured?",
	state: "PARTIAL",
	heading: "partly answered from your files; some of the question is not covered.",
	answer:
		"Base flow is estimated by splitting a stream hydrograph into quick flow and base flow [1]. Your notes also mention a tracer method [3].",
	citations: [notesPage9],
	gaps: ["Which instruments are used to measure base flow in the field."],
};

export const refusal: SavedReply = {
	...savedReply,
	question: "Who first described the water cycle?",
	state: "REFUSAL",
	heading: "not answered, because it was not found in your files for this class.",
	answer: "",
	citations: [],
	nothingMatched: true,
};

export const flagged: SavedReply = {
	...savedReply,
	question: "What is a losing stream?",
	state: "INTEGRITY_FLAGGED",
	heading: "not shown, because it could not be checked against your files.",
	answer: "",
	citations: [],
	uncheckedBecause: ["cited label(s) [S4] were not in the 3 sources provided"],
};

export function answered(reply: SavedReply, conversation = 4): AskView {
	return { shown: "answered", className: hydrology, conversation, notice: null, reply };
}

export const notSaved: AskView = {
	shown: "unsaved",
	className: hydrology,
	notice: "This answer used keyword search only, because the search model is not installed.",
	reply: grounded,
	message: "The answer could not be saved to your library. It is shown here, but it will not be kept.",
};

export const askProblem: AskView = {
	shown: "problem",
	message:
		"ERROR: no answer.\n\nClaude is not signed in on this Mac, or the login has expired. Open Terminal, run `claude`, sign in with /login, then try again.\n\nThis answer used keyword search only, because the search model is not installed.",
};

export const page3: SourceReply = {
	shown: "source",
	className: hydrology,
	passageId: notesPage3.passageId,
	file: notesPage3.file,
	unit: "page",
	pageOrSlide: 3,
	pageCount: 12,
	before: "3  Stream flow and its parts\n\nA hydrograph shows a stream's discharge over time.\n",
	marked:
		"Base flow is the part of stream flow that comes from\ngroundwater seeping into the channel, not from recent\nrain or snowmelt.",
	after: "\n\nQuick flow is the fast response to a storm:\nit rises and falls within hours or days.",
	picture: null,
};

const tinyWebp = "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==";

export const page3Pictured: SourceReply = {
	...page3,
	picture: {
		src: tinyWebp,
		width: 1000,
		height: 1294,
		marks: [
			{ left: 0.119, top: 0.3, right: 0.8, bottom: 0.31 },
			{ left: 0.119, top: 0.32, right: 0.873, bottom: 0.33 },
		],
	},
};

export const slide7Source: SourceReply = {
	shown: "source",
	className: hydrology,
	passageId: slide7.passageId,
	file: slide7.file,
	unit: "slide",
	pageOrSlide: 7,
	pageCount: 18,
	before: "",
	marked: "Why rivers keep running\n•  Groundwater feeds the stream between storms\n•  Base flow carries rivers through dry weeks",
	after: "",
	picture: null,
};

export const slide7NotesSource: SourceReply = {
	...slide7Source,
	passageId: slide7Notes.passageId,
	part: "notes",
	before: "Why rivers keep running\n•  Groundwater feeds the stream between storms\n•  Base flow carries rivers through dry weeks\n\nSpeaker notes:\n",
	marked: "Show the August gauge record: the river never ran dry,\nbecause groundwater kept feeding it all month.",
	after: "",
};

export const slide7Pictured: SourceReply = {
	...slide7Source,
	picture: { src: tinyWebp, width: 1000, height: 750, marks: [] },
};

export const slide7DrawnEarlier: SourceReply = {
	...slide7Source,
	picture: { src: "data:image/webp;base64,EARLIER", width: 1000, height: 750, marks: [], earlier: true },
};

export const page9Missing: SourceReply = {
	shown: "missing",
	className: hydrology,
	passageId: notesPage9.passageId,
	message: "This passage is no longer in Hydrology. Its file may have been removed or imported again.",
};

const lab = "/Users/student/Course files/rivers-lab.pdf";
const scan = "/Users/student/Course files/field-photos.pptx";

export const mixedImport: ImportProgress[] = [
	{ batch: 1, step: "started", file: lab },
	{ batch: 1, step: "read", file: lab, unit: "page", number: 1, of: 6 },
	{ batch: 1, step: "read", file: lab, unit: "page", number: 2, of: 6 },
	{ batch: 1, step: "started", file: scan },
];

export const mixedImportEnds: ImportProgress[] = [
	{
		batch: 1,
		step: "finished",
		file: lab,
		imported: true,
		message: "Imported rivers-lab.pdf (6 pages).",
		length: "6 pages",
	},
	{
		batch: 1,
		step: "finished",
		file: scan,
		imported: false,
		message:
			"field-photos.pptx has no text the tutor can search; it is probably a scan or made only of pictures. Use a version with text you can select, or run text recognition (OCR) on it first.",
		length: null,
	},
];

export const mixedImportDone: ImportView = {
	shown: "done",
	stopped: false,
	className: hydrology,
	files: [
		{ file: lab, imported: true, message: "Imported rivers-lab.pdf (6 pages)." },
		{
			file: scan,
			imported: false,
			message: "field-photos.pptx has no text the tutor can search; it is probably a scan or made only of pictures.",
		},
	],
};

export const hydrologyConversations: ConversationsView = {
	shown: "conversations",
	className: hydrology,
	conversations: [
		{ number: 1, startedAt: "2026-12-14T19:05:00+00:00", questions: 3, firstQuestion: grounded.question, title: null, lastAskedAt: "2026-12-14T19:20:00+00:00" },
		{ number: 2, startedAt: "2026-12-15T14:30:00+00:00", questions: 1, firstQuestion: twoParagraphs.question, title: null, lastAskedAt: "2026-12-15T14:30:00+00:00" },
		{ number: 3, startedAt: "2026-12-16T09:12:00+00:00", questions: 1, firstQuestion: flagged.question, title: null, lastAskedAt: "2026-12-16T09:12:00+00:00" },
	],
};

export const hydrologyConversation1: ConversationView = {
	shown: "conversation",
	className: hydrology,
	conversation: 1,
	replies: [grounded, partial, refusal],
};

export const hydrologyConversation2: ConversationView = {
	shown: "conversation",
	className: hydrology,
	conversation: 2,
	replies: [twoParagraphs],
};

export const cellBiology = "Cell Biology";

const membranePage4: Citation = {
	number: 1,
	passageId: "p-3d18a0",
	file: "cell-structure.pdf",
	unit: "page",
	pageOrSlide: 4,
};

export const membrane: SavedReply = {
	...savedReply,
	question: "What does the cell membrane do?",
	state: "GROUNDED",
	heading: "answered from your files.",
	answer: "The cell membrane controls what enters and leaves the cell [1].",
	citations: [membranePage4],
};

export const cellBiologyConversations: ConversationsView = {
	shown: "conversations",
	className: cellBiology,
	conversations: [{ number: 1, startedAt: "2026-12-15T16:40:00+00:00", questions: 1, firstQuestion: membrane.question, title: null, lastAskedAt: "2026-12-15T16:40:00+00:00" }],
};

export const cellBiologyConversation1: ConversationView = {
	shown: "conversation",
	className: cellBiology,
	conversation: 1,
	replies: [membrane],
};

export const noConversation: ConversationView = {
	shown: "problem",
	message: "This chat is no longer in Hydrology. It may have been deleted or moved to another class.",
};

const sedimentPage2: Citation = {
	number: 1,
	passageId: "p-5a1e77",
	file: "storage-lecture-4.pdf",
	unit: "page",
	pageOrSlide: 2,
};

export const solvedExample: SavedReply = {
	...savedReply,
	question: "how much storage a reservoir loses to sediment",
	state: "GROUNDED",
	heading: "answered from your files.",
	answer: "The Kell Reservoir holds 40 million cubic metres and loses 0.5 percent of its storage each year.",
	citations: [sedimentPage2],
	example: {
		kind: "example",
		problem: { text: "The Kell Reservoir holds 40 million cubic metres and loses 0.5 percent of its storage each year. How much is lost in one year?", citations: [1] },
		steps: [
			{ text: "Write the loss rate as a fraction: 0.5 percent is 0.005.", citations: [1] },
			{ text: "Multiply the storage by the rate: 40 million times 0.005.", citations: [1] },
			{ text: "The product is 0.2 million.", citations: [1] },
		],
		answer: { text: "The reservoir loses 0.2 million cubic metres each year.", citations: [1] },
	},
};

export const practiceProblem: SavedReply = {
	...savedReply,
	question: "how much storage a reservoir loses to sediment",
	state: "MADE_UP",
	heading: "Made up by Claude, not from your files",
	answer: "A lake holds 60 million cubic metres and loses 0.5 percent of its storage each year. How much is lost?",
	citations: [],
	example: {
		kind: "practice",
		problem: { text: "A lake holds 60 million cubic metres and loses 0.5 percent of its storage each year. How much is lost?", citations: [] },
		steps: [{ text: "Multiply 60 million by 0.005.", citations: [] }],
		answer: { text: "0.3 million cubic metres each year.", citations: [] },
	},
};

const knownPassages: Record<string, string> = {
	"watershed-notes.pdf:3": "p-7f3a91",
	"watershed-notes.pdf:9": "p-0b9d12",
	"groundwater-week-5.pptx:7": "p-c20e44",
};

function topic(file: string, id: string, title: string, first: number, last: number, cited: { pages: number; questions: number } = { pages: 0, questions: 0 }): MapTopic {
	const pages = Array.from({ length: last - first + 1 }, (_each, at) => ({ page: first + at, passage: knownPassages[`${file}:${String(first + at)}`] ?? `p-${id}-${String(first + at)}` }));
	return { id, title, firstPage: first, lastPage: last, pages, pagesCited: cited.pages, questions: cited.questions };
}

const notes: MapFile = {
	filename: "watershed-notes.pdf",
	unit: "page",
	pageCount: 12,
	topics: [
		topic("watershed-notes.pdf", "0-0", "Watershed basics", 1, 4, { pages: 1, questions: 2 }),
		topic("watershed-notes.pdf", "0-1", "Infiltration", 5, 8),
		topic("watershed-notes.pdf", "0-2", "Runoff and hydrographs", 9, 12),
	],
};

const groundwater: MapFile = {
	filename: "groundwater-week-5.pptx",
	unit: "slide",
	pageCount: 18,
	topics: [
		topic("groundwater-week-5.pptx", "1-0", "Aquifers", 1, 6),
		topic("groundwater-week-5.pptx", "1-1", "Base flow", 7, 12, { pages: 1, questions: 2 }),
		topic("groundwater-week-5.pptx", "1-2", "Pumping and drawdown", 13, 18),
	],
};

export const hydrologyMap: MapView = {
	shown: "map",
	className: hydrology,
	files: [notes, groundwater],
	links: [{ from: "0-2", to: "1-1", page: 10 }],
};
