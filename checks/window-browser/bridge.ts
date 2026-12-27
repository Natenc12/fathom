import type { AskStage, ConversationSummary, ExampleMode, Heard, ImportProgress, KeptDrafts, KeptQuestion, RefusedFiles, ShownClass, ShownFile, TutorBridge, WaitingFiles } from "../../desktop/renderer/contract.ts";

declare const location: { readonly search: string };

type Listener<Value> = (value: Value) => void;
type SameCalls = { [Call in keyof TutorBridge]: (...given: Parameters<TutorBridge[Call]>) => unknown };
interface Call {
	call: string;
	args: unknown[];
	at: number;
}

const params = new URLSearchParams(location.search);
const set = params.get("set") ?? "small";
const replyCount = Number(params.get("replies") ?? "4");
const signedInAs = { state: "ready", email: "you@example.com", plan: "max" };
const claudeStates: Record<string, unknown> = { ready: signedInAs, "signed-out": { state: "signed-out" }, unknown: { state: "unknown" }, unused: { state: "unused" } };

const heldThumbnails: (() => void)[] = [];
const withPictures = params.get("pictures") === "1";
const withDeck = params.get("deck") === "1";

function pageSrc(file: string, page: number): string {
	const lines = Array.from({ length: 9 }, (_, i) => `<rect x="85" y="${String(330 + i * 60)}" width="${String(i % 4 === 3 ? 420 : 680)}" height="14" rx="4" fill="#d8d8d2"/>`).join("");
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="850" height="1100" viewBox="0 0 850 1100"><rect width="850" height="1100" fill="#fff"/><text x="85" y="140" font-family="Georgia" font-size="40" font-weight="700" fill="#222">${file} · page ${String(page)}</text>${lines}</svg>`;
	return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const deckFile = "Lecture 07 Groundwater.pptx";
const deckSlides: Record<number, string[]> = {
	1: ["Lecture 07 Groundwater", "Hydrology 210, spring term"],
	2: [
		"Aquifers",
		"An aquifer is rock or sediment that holds water and lets it move.",
		"A confined aquifer sits between two layers that water cannot pass.",
		"An unconfined aquifer is open to the surface through the soil above it.",
	],
	3: ["Recharge", "Recharge is the water that crosses the water table and joins the aquifer."],
	4: ["Wells", "A well is screened where it meets the aquifer it is meant to draw from.", "A cone of depression forms around a pumping well as the water table falls."],
	5: ["Summary", "Recharge, storage and discharge balance over a year."],
};
const aquiferNotes =
	"Ask the class which kind of aquifer the town of Edrin draws from. It is the unconfined one under the river terrace, which is why its wells fall quickly in a dry summer. The confined aquifer lies deeper, under the Marl clay, and the county keeps it in reserve for drought years. Point out on the map that the clay thins towards the north, where the two aquifers almost meet.";
const slideWords = (slide: number): string => (deckSlides[slide] ?? []).join("\n");
const deckSources: Record<string, { pageOrSlide: number; part?: string; before: string; marked: string; after: string }> = {
	"p-deck-2-notes": { pageOrSlide: 2, part: "notes", before: `${slideWords(2)}\n\nSpeaker notes:\n`, marked: aquiferNotes, after: "" },
	"p-deck-2-slide": { pageOrSlide: 2, part: "slide", before: "", marked: slideWords(2), after: `\n\nSpeaker notes:\n${aquiferNotes}` },
	"p-deck-4-earlier": { pageOrSlide: 4, before: "", marked: `${slideWords(4)}\n\nSpeaker notes:\nBring the logger chart from the Edrin terrace well.`, after: "" },
};

function slideSrc(slide: number): string {
	const lines = (deckSlides[slide] ?? []).map((line, i) => `<text x="60" y="${String(i === 0 ? 110 : 150 + i * 44)}" font-family="Arial" font-size="${i === 0 ? "44" : "24"}" font-weight="${i === 0 ? "700" : "400"}" fill="#202020">${line}</text>`).join("");
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="750" viewBox="0 0 1000 750"><rect width="1000" height="750" fill="#fff"/>${lines}</svg>`;
	return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const harness = {
	calls: [] as Call[],
	listeners: { progress: [] as Listener<ImportProgress>[], stage: [] as Listener<AskStage>[], command: [] as Listener<string>[], heard: [] as Listener<Heard>[], stopped: [] as Listener<string>[] },
	tick: (): void => {
		throw new Error("the window's minute clock was not captured: the stand-in only runs ticks the window sets on a 60-second timer");
	},
	askDelay: Number(params.get("askDelay") ?? "300"),
	importPageMs: 120,
	importPagesPerFile: 1000,
	finishFileAfterNextPage: false,
	refuseQuestions: false,
	answer: undefined as string | undefined,
	holdThumbnails: false,
	releaseThumbnails: (): void => {
		harness.holdThumbnails = false;
		for (const release of heldThumbnails.splice(0)) release();
	},
	thumbnailReplies: 0,
	stopRequested: false,
	chosen: [] as string[],
	stopCalls: 0,
	progressSent: 0,
	claude: claudeStates[params.get("claude") ?? "unused"] ?? { state: "unused" },
	askSignedOut: params.get("askSignedOut") === "1",
	signInEnds: [] as ((end: string) => void)[],
	finishSignIn: (end: string): void => {
		if (end === "signed-in") {
			harness.claude = signedInAs;
			harness.askSignedOut = false;
		}
		for (const finish of harness.signInEnds.splice(0)) finish(end);
	},
};

const realSetInterval = globalThis.setInterval;
Object.assign(globalThis, {
	setInterval: (run: () => void, ms: number) => {
		if (ms === 60_000) {
			harness.tick = run;
			return 0;
		}
		return realSetInterval(run, ms);
	},
});

const day = 86_400_000;
let stopAsking = (): void => undefined;
const stopping = (): boolean => harness.stopRequested;
const now = Date.now();
const iso = (ms: number): string => new Date(ms).toISOString();

const sentences = [
	"Base flow is the part of a stream's flow that comes from groundwater rather than recent rain.",
	"A hydrograph plots discharge against time at one gauge.",
	"The recession limb falls as stored water drains away after a storm.",
	"Infiltration capacity drops as the soil fills with water.",
	"A confined aquifer sits between two layers that water passes through only slowly.",
	"Rating curves turn a measured stage into an estimated discharge.",
	"Evapotranspiration returns water to the air from soil and leaves.",
	"The water table rises in wet seasons and falls in dry ones.",
];
const sentence = (n: number): string => sentences[n % sentences.length] ?? "";
const paragraph = (n: number, k: number): string => Array.from({ length: k }, (_, i) => sentence(n + i)).join(" ");

const fileAt = (name: string, i: number): ShownFile => ({
	id: `d-${name.slice(0, 3).toLowerCase()}-${String(i)}`,
	filename: `${name.toLowerCase().replaceAll(" ", "-")}-week-${String(i + 1).padStart(2, "0")}.${i % 4 === 3 ? "pptx" : "pdf"}`,
	length: i % 4 === 3 ? "14 slides" : "12 pages",
	unit: i % 4 === 3 ? "slide" : "page",
	pageCount: i % 4 === 3 ? 14 : 12,
	addedAt: iso(now - (i + 1) * day),
	firstPage: `Week ${String(i + 1)}: ${sentence(i)} ${sentence(i + 1)}`,
});

function filesFor(name: string, count: number): ShownFile[] {
	return Array.from({ length: count }, (_, i) => fileAt(name, i));
}

const classNames: string[] =
	set === "none" ? [] : set === "big"
		? ["Hydrology", "Cell Biology", "Medieval Trade", "Organic Chemistry", "Microeconomics", "Field Methods", "Soil Physics", "Climate Models", "Statistics", "Ecology"]
		: ["Hydrology", "Cell Biology", "Medieval Trade"];
classNames.push(...Array.from({ length: Number(params.get("moreClasses") ?? "0") }, (_, i) => `Seminar ${String(i + 1)}`));
const fileCounts: Record<string, number> = { Hydrology: set === "big" ? 30 : 3, "Cell Biology": 1, "Medieval Trade": 0 };
const chatCounts: Record<string, number> = { Hydrology: set === "big" ? 40 : 3, "Cell Biology": 2, "Medieval Trade": 0 };
const chatsIn = (name: string): number => chatCounts[name] ?? 1;

const classes: ShownClass[] = classNames.map((name, pair) => ({ name, pair, files: filesFor(name, fileCounts[name] ?? 2), pagesCited: name === "Hydrology" ? 9 : 0 }));
const chats: Record<string, ConversationSummary[]> = Object.fromEntries(
	classNames.map((name, c) => [
		name,
		Array.from({ length: chatsIn(name) }, (_, i) => ({
			number: i + 1,
			startedAt: iso(now - (i + 2) * day - c * 3_600_000),
			questions: replyCount,
			firstQuestion: `${["What is base flow", "How is a rating curve built", "Why does infiltration slow down", "What is a confined aquifer"][i % 4] ?? "What is base flow"} (${name} ${String(i + 1)})?`,
			title: null,
			lastAskedAt: iso(now - (chatsIn(name) - i) * 3_600_000 - c * 60_000),
		})),
	]),
);

const documentOf = (className: string, filename: string): { documentId?: string } => {
	const documentId = classes.find((each) => each.name === className)?.files.find((each) => each.filename === filename)?.id;
	return documentId === undefined ? {} : { documentId };
};

const cite = (n: number, file: string, page: number) => ({ number: n, passageId: `p-${file}-${String(page)}`, file, unit: "page", pageOrSlide: page });

function deckReply(i: number) {
	return {
		question: `Question ${String(i + 1)}: Which aquifer does the town of Edrin draw from?`,
		askedAt: iso(now - (replyCount - i) * 60_000),
		understoodAs: null,
		state: "GROUNDED",
		heading: "From your files",
		nothingMatched: false,
		answer: "Edrin draws from the unconfined aquifer under the river terrace. [1] An unconfined aquifer is open to the surface through the soil above it. [2] Wells there are screened where they meet that aquifer. [3]",
		citations: [
			{ number: 1, passageId: "p-deck-2-notes", file: deckFile, unit: "slide", pageOrSlide: 2, part: "notes" },
			{ number: 2, passageId: "p-deck-2-slide", file: deckFile, unit: "slide", pageOrSlide: 2, part: "slide" },
			{ number: 3, passageId: "p-deck-4-earlier", file: deckFile, unit: "slide", pageOrSlide: 4 },
		],
		gaps: [],
		uncheckedBecause: [],
		answeredBy: "stand-in",
		example: null,
	};
}

function reply(className: string, i: number) {
	if (withDeck) {
		return deckReply(i);
	}
	const files = classes.find((each) => each.name === className)?.files ?? [];
	const file = files[0]?.filename ?? "notes.pdf";
	const second = files[1]?.filename ?? file;
	return {
		question: `Question ${String(i + 1)}: ${sentence(i)}`,
		askedAt: iso(now - (replyCount - i) * 60_000),
		understoodAs: null,
		state: "GROUNDED",
		heading: "From your files",
		nothingMatched: false,
		answer: `${paragraph(i, 3)} [1]\n\n${paragraph(i + 3, 3)} [2]\n\n${paragraph(i + 5, 2)} [1]`,
		citations: [cite(1, file, (i % 10) + 1), cite(2, second, ((i + 3) % 10) + 1)],
		gaps: [],
		uncheckedBecause: [],
		example: null,
	};
}

const later = <T>(ms: number, value: T): Promise<T> => new Promise((done) => {
	setTimeout(() => {
		done(value);
	}, ms);
});
const ready = <T>(value: T): Promise<T> => Promise.resolve(value);
const log = (call: string, ...args: unknown[]): void => {
	harness.calls.push({ call, args, at: performance.now() });
};
const pageText = (file: string, page: number): string =>
	Array.from({ length: 90 }, (_, i) => `${file} page ${String(page)}, line ${String(i + 1)}. ${sentence(i + page)}`).join("\n");

function mapOf(className: string) {
	const found = classes.find((each) => each.name === className);
	const files = (found?.files ?? []).map((file, f) => ({
		documentId: file.id,
		filename: file.filename,
		unit: file.unit,
		pageCount: file.pageCount,
		topics: Array.from({ length: 6 }, (_, t) => ({
			id: `t-${String(f)}-${String(t)}`,
			title: `${file.filename.replace(/\.\w+$/, "")} topic ${String(t + 1)}`,
			firstPage: t + 1,
			lastPage: t + 2,
			pages: Array.from({ length: 40 }, (_, page) => ({ page: page + 1, passage: sentence(page + t) })),
			pagesCited: t % 2,
			questions: t % 3 === 0 ? 1 : 0,
		})),
	}));
	const links = files.flatMap((_, f) =>
		Array.from({ length: 6 }, (__, t) => [1, 2, 3, 4].flatMap((step) => [6 * f + t, 6 * f + ((t + step) % 6), t + 1])).flat(),
	);
	return { shown: "map", className, files, links };
}

const tutor = {
	status: () => {
		log("status");
		return ready({ shown: "ready", claude: harness.claude });
	},
	signIn: () => {
		log("signIn");
		return new Promise((resolve) => {
			harness.signInEnds.push(resolve);
		});
	},
	signInAgain: () => {
		log("signInAgain");
		return ready(undefined);
	},
	cancelSignIn: () => {
		log("cancelSignIn");
		harness.finishSignIn("cancelled");
		return ready(undefined);
	},
	onCommand: (listener: Listener<string>) => {
		harness.listeners.command.push(listener);
	},
	look: () => ready({ choice: "system", shown: "light" }),
	setLook: (choice: string) => ready({ choice, shown: choice === "dark" ? "dark" : "light" }),
	frame: () => ready({ sidebar: Number(params.get("sidebar") ?? "264"), panel: Number(params.get("panel") ?? "360"), sidebarHidden: params.get("hidden") === "1" }),
	setFrame: (frame) => {
		log("setFrame", frame);
		return ready(undefined);
	},
	listClasses: () => {
		log("listClasses");
		return later(5, { shown: "classes", classes: structuredClone(classes) });
	},
	addClass: (name: string) => {
		log("addClass", name);
		const pair = classes.length;
		classes.push({ name, pair, files: [], pagesCited: 0 });
		chats[name] = [];
		return ready({ shown: "made", name, pair, classes: { shown: "classes", classes: structuredClone(classes) } });
	},
	chooseFiles: () => {
		log("chooseFiles");
		return ready(harness.chosen);
	},
	importFiles: async (className: string, paths: string[], batch: number) => {
		log("importFiles", className, paths, batch);
		harness.stopRequested = false;
		const done: { file: string; imported: boolean; message: string }[] = [];
		for (const path of paths) {
			for (const listener of harness.listeners.progress) listener({ step: "started", file: path, batch });
			const of = harness.importPagesPerFile;
			let stopped = false;
			for (let number = 1; number <= of; number++) {
				await later(harness.importPageMs, undefined);
				if (stopping()) {
					stopped = true;
					break;
				}
				harness.progressSent++;
				for (const listener of harness.listeners.progress) listener({ step: "read", file: path, unit: "page", number, of, batch });
				if (harness.finishFileAfterNextPage) {
					harness.finishFileAfterNextPage = false;
					break;
				}
			}
			const target = classes.find((each) => each.name === className);
			const own = path.split("/").pop() ?? path;
			const holder = target?.files.find((each) => each.filename === own);
			const filename = holder !== undefined ? own.replace(/(?=\.[^.]+$)/, " (2)") : own;
			if (!stopped) target?.files.push({ ...fileAt(className, 0), id: `d-new-${path}`, filename, addedAt: new Date().toISOString() });
			for (const listener of harness.listeners.progress) listener({ step: "finished", file: path, imported: !stopped, message: stopped ? "Stopped" : holder !== undefined ? `Added ${filename}` : "Added", length: stopped ? null : `${String(of)} pages`, ...(stopped ? {} : { added: `d-new-${path}`, ...(holder === undefined ? {} : { nameTakenBy: holder.id }) }), batch });
			done.push({ file: path, imported: !stopped, message: stopped ? "Stopped" : "Added" });
			if (stopped) break;
		}
		return { shown: "done", className, files: done, stopped: stopping() };
	},
	onImportProgress: (listener: Listener<ImportProgress>) => {
		harness.listeners.progress.push(listener);
	},
	onAskStage: (listener: Listener<AskStage>) => {
		harness.listeners.stage.push(listener);
	},
	pathsOfDropped: (files: unknown) => (Array.isArray(files) ? files.map((file: File) => `/dropped/${file.name}`) : []),
	stopImport: () => {
		harness.stopCalls++;
		harness.stopRequested = true;
		return ready(undefined);
	},
	renameClass: (_from: string, to: string) => ready({ shown: "renamed", name: to }),
	deleteClass: () => ready({ shown: "done" }),
	deleteFile: () => ready({ shown: "done" }),
	renameFile: (_class: string, _file: string, name: string) => ready({ shown: "renamed", name }),
	readPage: (className: string, fileId: string, number: number) => {
		log("readPage", className, fileId, number);
		const file = classes.find((each) => each.name === className)?.files.find((each) => each.id === fileId);
		return later(5, { shown: "page", className, id: fileId, file: file?.filename ?? "?", unit: file?.unit ?? "page", pageOrSlide: number, pageCount: file?.pageCount ?? 12, text: pageText(file?.filename ?? "?", number) });
	},
	renameConversation: (className: string, conversation: number, name: string) => {
		chats[className] = (chats[className] ?? []).map((each) => (each.number === conversation ? { ...each, title: name } : each));
		return ready({ shown: "renamed", name });
	},
	deleteConversation: () => ready({ shown: "done" }),
	moveConversation: (_from: string, conversation: number, to: string) => ready({ shown: "moved", className: to, conversation: 100 + conversation }),
	listConversations: (className: string) => {
		log("listConversations", className);
		return later(5, { shown: "conversations", className, conversations: structuredClone(chats[className] ?? []) });
	},
	ask: async (className: string, question: string, conversation: number | null, mode?: ExampleMode, files?: string[]) => {
		log("ask", className, question, conversation, mode ?? null, ...(files === undefined ? [] : [files]));
		for (const listener of harness.listeners.stage) listener({ stage: "searching" });
		const stopped = new Promise<boolean>((done) => {
			stopAsking = () => {
				done(true);
			};
		});
		if (await Promise.race([later(harness.askDelay, false), stopped])) {
			return { shown: "cancelled" };
		}
		if (harness.askSignedOut) {
			return { shown: "problem", message: "Fathom couldn\u2019t answer: Claude isn\u2019t signed in on this Mac, or its sign-in has expired.", signedOut: true };
		}
		const refused = { state: "REFUSAL", heading: "not answered, because it was not found in your files for this class.", nothingMatched: mode === undefined, answer: "", citations: [] };
		return { shown: "answered", className, conversation: conversation ?? 999, notice: null, reply: { ...reply(className, 0), question, ...(harness.answer === undefined ? {} : { answer: harness.answer }), ...(harness.refuseQuestions ? refused : {}) } };
	},
	stopAsk: () => {
		log("stopAsk");
		stopAsking();
		return ready(undefined);
	},
	keepQuestion: (question: KeptQuestion | null) => {
		log("keepQuestion", question);
		return ready(undefined);
	},
	keepDrafts: (drafts: KeptDrafts) => {
		log("keepDrafts", drafts);
		return ready(undefined);
	},
	keptDrafts: () => ready(JSON.parse(params.get("drafts") ?? "{}") as KeptDrafts),
	leftImport: () => ready(null),
	heldWords: () => ready({}),
	noteWaiting: (waiting: WaitingFiles[]) => {
		log("noteWaiting", waiting);
		return ready(undefined);
	},
	noteRefused: (refused: RefusedFiles[]) => {
		log("noteRefused", refused);
		return ready(undefined);
	},
	keptQuestion: () => ready(JSON.parse(params.get("kept") ?? "null") as KeptQuestion | null),
	checkAnswer: () => ready({ shown: "checked", verdict: "correct", feedback: "Yes." }),
	guide: () => ready({ shown: "problem", message: "Not in this harness." }),
	askedQuestions: () => {
		log("askedQuestions");
		const questions = Object.entries(chats).flatMap(([className, held]) =>
			held.flatMap(({ number, firstQuestion }) => Array.from({ length: replyCount }, (_, i) => ({ className, conversation: number, reply: i + 1, question: i === 0 ? firstQuestion : reply(className, i).question }))),
		);
		return later(5, { shown: "questions", questions });
	},
	findPages: (query: string, className: string | undefined, without: string[]) => {
		log("findPages", query, className ?? null, without);
		const word = query.trim().toLowerCase();
		const pages = [...classes.filter((each) => each.name === className), ...classes.filter((each) => each.name !== className)].flatMap((each) =>
			each.files.flatMap((file) => {
				const line = sentence(1);
				const at = word === "" ? -1 : line.toLowerCase().indexOf(word);
				return at < 0 || without.includes(file.id) ? [] : [{ fileId: file.id, page: 2, title: [`${file.filename.replace(/\.\w+$/, "")} notes`], snippet: [line.slice(0, at), line.slice(at, at + word.length), line.slice(at + word.length)] }];
			}),
		);
		return later(5, { shown: "pages", pages: pages.slice(0, 6) });
	},
	showConversation: (className: string, conversation: number) => {
		log("showConversation", className, conversation);
		return later(5, { shown: "conversation", className, conversation, replies: Array.from({ length: replyCount }, (_, i) => reply(className, i)) });
	},
	openSource: (className: string, passageId: string, wordsOnly?: boolean) => {
		log("openSource", className, passageId);
		const pictured = withPictures && wordsOnly !== true;
		const asWords = wordsOnly === true ? { wordsOnly } : {};
		const cited = deckSources[passageId];
		if (cited !== undefined) {
			return later(5, { shown: "source", className, passageId, file: deckFile, unit: "slide", pageCount: 5, ...cited, ...asWords, picture: pictured ? { src: slideSrc(cited.pageOrSlide), width: 1000, height: 750, marks: [] } : null });
		}
		const [, file = "", page = "1"] = /^p-(.*)-(\d+)$/.exec(passageId) ?? [];
		const text = pageText(file, Number(page)).split("\n");
		return later(5, {
			shown: "source",
			className,
			passageId,
			...documentOf(className, file),
			file,
			unit: "page",
			pageOrSlide: Number(page),
			pageCount: 12,
			before: text.slice(0, 60).join("\n") + "\n",
			marked: text[60] ?? "",
			after: "\n" + text.slice(61).join("\n"),
			...asWords,
			picture: pictured ? { src: pageSrc(file, Number(page)), width: 850, height: 1100, marks: [{ left: 0.1, top: 0.29, right: 0.9, bottom: 0.34 }] } : null,
		});
	},
	pagePicture: (className: string, passageId: string, page: number) => {
		log("pagePicture", className, passageId, page);
		if (deckSources[passageId] !== undefined) {
			return later(5, { shown: "picture", picture: { src: slideSrc(page), width: 1000, height: 750, marks: [] } });
		}
		const file = /^p-(.*)-\d+$/.exec(passageId)?.[1] ?? "";
		return later(5, { shown: "picture", picture: { src: pageSrc(file, page), width: 850, height: 1100, marks: [] } });
	},
	openInPreview: (className: string, passageId: string, page: number) => {
		log("openInPreview", className, passageId, page);
		return ready({ shown: "done" });
	},
	courseMap: (className: string) => {
		log("courseMap", className);
		return later(5, mapOf(className));
	},
	thumbnails: (className: string, file: string) => {
		log("thumbnails", className, file);
		const view = { shown: "thumbnails", className, file, thumbnails: [] };
		const replied = harness.holdThumbnails
			? new Promise<typeof view>((done) => {
					heldThumbnails.push(() => {
						done(view);
					});
				})
			: later(5, view);
		return replied.then((shown) => {
			harness.thumbnailReplies++;
			return shown;
		});
	},
	reviewOverview: () => ready({ shown: "overview", classes: [] }),
	startReview: () => ready({ shown: "problem", message: "Not in this harness." }),
	moreReview: () => ready({ shown: "problem", message: "Not in this harness." }),
	checkReview: () => ready({ shown: "problem", message: "Not in this harness." }),
	stopReview: () => {
		log("stopReview");
		return ready(undefined);
	},
	stopCheckAnswer: () => ready(undefined),
	stopAddReview: () => ready(undefined),
	saveAnswer: () => ready({ shown: "problem", message: "Not in this harness." }),
	addReview: () => ready({ shown: "problem", message: "Not in this harness." }),
	onHelperStopped: (listener: Listener<string>) => {
		harness.listeners.stopped.push(listener);
	},
	startListening: () => ready(undefined),
	stopListening: () => ready(undefined),
	onHeard: (listener: Listener<Heard>) => {
		harness.listeners.heard.push(listener);
	},
} satisfies SameCalls;

Object.assign(globalThis, { tutor, __harness: harness });
