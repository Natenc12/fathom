import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConversationsView, MapView, TutorBridge } from "./contract.ts";
import { performOne } from "./perform.ts";
import { peeksAtOnce, stillWorkingAfter, unfinished, type Timers } from "./pacing.ts";
import { opening, unfinished as unfinishedImport, update } from "./workspace.ts";
import type { Message, Request, Workspace } from "./workspace.ts";

interface Seen {
	method: string;
	args: unknown[];
}

function standIn(seen: Seen[]): TutorBridge {
	const answer = (method: string) => (...args: unknown[]): Promise<never> => {
		seen.push({ method, args });
		return Promise.resolve({ shown: "problem", message: method } as never);
	};
	return {
		status: answer("status"),
		signIn: (...args: unknown[]) => {
			seen.push({ method: "signIn", args });
			return Promise.resolve("signed-in");
		},
		signInAgain: answer("signInAgain"),
		cancelSignIn: answer("cancelSignIn"),
		onCommand: () => undefined,
		pagePicture: answer("pagePicture"),
		openInPreview: answer("openInPreview"),
		look: answer("look"),
		setLook: answer("setLook"),
		frame: answer("frame"),
		setFrame: answer("setFrame"),
		listClasses: answer("listClasses"),
		addClass: answer("addClass"),
		chooseFiles: (...args: unknown[]) => {
			seen.push({ method: "chooseFiles", args });
			return Promise.resolve(["/scratch/notes.pdf"]);
		},
		importFiles: answer("importFiles"),
		onImportProgress: () => undefined,
		onAskStage: () => undefined,
		listConversations: answer("listConversations"),
		askedQuestions: answer("askedQuestions"),
		findPages: answer("findPages"),
		ask: answer("ask"),
		saveAnswer: answer("saveAnswer"),
		stopAsk: answer("stopAsk"),
		stopReview: answer("stopReview"),
		stopCheckAnswer: answer("stopCheckAnswer"),
		stopAddReview: answer("stopAddReview"),
		keepQuestion: answer("keepQuestion"),
		leftImport: answer("leftImport"),
		heldWords: answer("heldWords"),
		noteWaiting: answer("noteWaiting"),
		noteRefused: answer("noteRefused"),
		keptQuestion: answer("keptQuestion"),
		keepDrafts: answer("keepDrafts"),
		keptDrafts: answer("keptDrafts"),
		checkAnswer: answer("checkAnswer"),
		guide: answer("guide"),
		showConversation: answer("showConversation"),
		openSource: answer("openSource"),
		courseMap: answer("courseMap"),
		thumbnails: answer("thumbnails"),
		reviewOverview: answer("reviewOverview"),
		startReview: answer("startReview"),
		checkReview: answer("checkReview"),
		addReview: answer("addReview"),
		moreReview: answer("moreReview"),
		onHelperStopped: () => undefined,
		startListening: answer("startListening"),
		stopListening: answer("stopListening"),
		onHeard: () => undefined,
		pathsOfDropped: () => [],
		stopImport: answer("stopImport"),
		renameClass: answer("renameClass"),
		deleteClass: answer("deleteClass"),
		deleteFile: answer("deleteFile"),
		readPage: answer("readPage"),
		renameConversation: answer("renameConversation"),
		deleteConversation: answer("deleteConversation"),
		moveConversation: answer("moveConversation"),
		renameFile: answer("renameFile"),
	};
}

const immediate: Timers = {
	now: () => 0,
	after: (milliseconds, run) => {
		if (milliseconds < stillWorkingAfter) {
			run();
		}
		return () => undefined;
	},
};
const clipboard = { writeText: () => Promise.resolve() };

async function perform(request: Request): Promise<{ seen: Seen[]; messages: Message[] }> {
	const seen: Seen[] = [];
	const messages: Message[] = [];
	performOne(request, (message) => messages.push(message), standIn(seen), clipboard, immediate);
	await new Promise((resolve) => setImmediate(resolve));
	return { seen, messages };
}

const trouble = (method: string) => ({ shown: "problem", message: method }) as const;

test("map (review): the Map tab's course map request reaches the bridge and its reply comes back for the same class and ticket", async () => {
	const { seen, messages } = await perform({ call: "courseMap", className: "Hydrology", ticket: 7 });
	assert.deepEqual(seen, [{ method: "courseMap", args: ["Hydrology"] }]);
	assert.deepEqual(messages, [{ kind: "mapped", className: "Hydrology", ticket: 7, view: trouble("courseMap") }]);
});

test("class list replies carry their request ticket so Home can ignore stale counts", async () => {
	const { seen, messages } = await perform({ call: "listClasses", ticket: 7 });
	assert.deepEqual(seen, [{ method: "listClasses", args: [] }]);
	assert.deepEqual(messages, [{ kind: "classes", ticket: 7, view: trouble("listClasses") }]);
});

test("file reader: even a failed read comes back with the ticket for the page that was requested", async () => {
	const { seen, messages } = await perform({ call: "readPage", className: "Hydrology", fileId: "d-1c0a", page: 2, ticket: 7 });
	assert.deepEqual(seen, [{ method: "readPage", args: ["Hydrology", "d-1c0a", 2] }]);
	assert.deepEqual(messages, [{ kind: "paged", ticket: 7, view: trouble("readPage") }]);
});

test("Map passes the chosen document to the bridge when asking for page thumbnails", async () => {
	const { seen } = await perform({ call: "thumbnails", className: "Hydrology", file: "Lecture.pdf", pages: [7], documentId: "d-2" });
	assert.deepEqual(seen, [{ method: "thumbnails", args: ["Hydrology", "Lecture.pdf", [7], "d-2"] }]);
});

test("map (review): a thumbnails request reaches the bridge with its file and pages, and its reply comes back as thumbed", async () => {
	const { seen, messages } = await perform({ call: "thumbnails", className: "Hydrology", file: "groundwater-week-5.pptx", pages: [7, 8] });
	assert.deepEqual(seen, [{ method: "thumbnails", args: ["Hydrology", "groundwater-week-5.pptx", [7, 8]] }]);
	assert.deepEqual(messages, [{ kind: "thumbed", view: trouble("thumbnails") }]);
});

test("source reader: a failure returns with the class and passage that asked for it", async () => {
	const { seen, messages } = await perform({ call: "openSource", className: "Hydrology", passageId: "p1" });
	assert.deepEqual(seen, [{ method: "openSource", args: ["Hydrology", "p1"] }]);
	assert.deepEqual(messages, [{ kind: "source", view: { ...trouble("openSource"), className: "Hydrology", passageId: "p1" } }]);
});

test("source reader: Next page and Open in Preview reach the bridge with the open passage and page, and each reply comes back for that passage", async () => {
	const at = { className: "Hydrology", passageId: "p1", page: 4 };
	const drawn = await perform({ call: "drawPage", ...at });
	assert.deepEqual(drawn.seen, [{ method: "pagePicture", args: ["Hydrology", "p1", 4] }]);
	assert.deepEqual(drawn.messages, [{ kind: "drew", ...at, view: trouble("pagePicture") }]);
	const read = await perform({ call: "readTurned", ...at, fileId: "d-1c0a" });
	assert.deepEqual(read.seen, [{ method: "readPage", args: ["Hydrology", "d-1c0a", 4] }]);
	assert.deepEqual(read.messages, [{ kind: "turnedText", ...at, view: trouble("readPage") }]);
	const opened = await perform({ call: "openInPreview", ...at });
	assert.deepEqual(opened.seen, [{ method: "openInPreview", args: ["Hydrology", "p1", 4] }]);
	assert.deepEqual(opened.messages, [{ kind: "previewed", ...at, view: trouble("openInPreview") }]);
});

test("worked example (review): Check sends the one-based saved position to the bridge and returns its zero-based saved index", async () => {
	const { seen, messages } = await perform({ call: "checkAnswer", className: "Hydrology", conversation: 4, reply: 2, answer: "0.2 million" });
	assert.deepEqual(seen, [{ method: "checkAnswer", args: ["Hydrology", 4, 2, "0.2 million"] }]);
	assert.deepEqual(messages, [{ kind: "checked", className: "Hydrology", conversation: 4, reply: 1, view: trouble("checkAnswer") }]);
});

test("worked example (review): an ask in example or practice mode hands the mode to the bridge, and a plain ask hands none", async () => {
	const asked = async (extra: { mode?: "example" | "practice" }): Promise<unknown[]> => {
		const { seen } = await perform({ call: "ask", className: "Hydrology", question: "Why?", conversation: 4, ...extra });
		return seen[0]?.args ?? [];
	};
	assert.deepEqual(await asked({ mode: "example" }), ["Hydrology", "Why?", 4, "example"]);
	assert.deepEqual(await asked({ mode: "practice" }), ["Hydrology", "Why?", 4, "practice"]);
	assert.deepEqual(await asked({}), ["Hydrology", "Why?", 4, undefined]);
});

test("asking about picked files (AS-11): the file IDs ride after the mode, and a question with none passes no extra argument", async () => {
	const { seen } = await perform({ call: "ask", className: "Hydrology", question: "Why?", conversation: null, files: ["d-1c0a"] });
	assert.deepEqual(seen[0]?.args, ["Hydrology", "Why?", null, undefined, ["d-1c0a"]]);
	const plain = await perform({ call: "ask", className: "Hydrology", question: "Why?", conversation: null });
	assert.deepEqual(plain.seen[0]?.args, ["Hydrology", "Why?", null, undefined]);
});

test("asking about picked files (AS-11): a Guide me step passes the file IDs to the bridge as its last argument", async () => {
	const { seen } = await perform({ call: "guide", className: "Hydrology", question: "Why?", move: "next", turns: [], files: ["d-1c0a"] });
	assert.deepEqual(seen[0]?.args, ["Hydrology", "Why?", "next", [], ["d-1c0a"]]);
});

test("Guide me inside a chat: the chat's number reaches the bridge after the picked files, whether or not any are picked", async () => {
	const guide: Request = { call: "guide", className: "Hydrology", question: "How is it measured?", move: "next", turns: [], conversation: 4 };
	const { seen } = await perform(guide);
	assert.deepEqual(seen[0]?.args, ["Hydrology", "How is it measured?", "next", [], undefined, 4]);
	const picked = await perform({ ...guide, files: ["d-1c0a"] });
	assert.deepEqual(picked.seen[0]?.args, ["Hydrology", "How is it measured?", "next", [], ["d-1c0a"], 4]);
});

const hydrologyPage = { className: "Hydrology", passageId: "p1", page: 4 };

const oneOfEach: { [Call in Request["call"]]: Extract<Request, { call: Call }> } = {
	listClasses: { call: "listClasses", ticket: 0 },
	status: { call: "status" },
	signIn: { call: "signIn" },
	signInAgain: { call: "signInAgain" },
	cancelSignIn: { call: "cancelSignIn" },
	addClass: { call: "addClass", name: "Soil" },
	renameClass: { call: "renameClass", name: "Hydrology", to: "Rivers" },
	deleteClass: { call: "deleteClass", name: "Hydrology", id: 11 },
	chooseFiles: { call: "chooseFiles" },
	importFiles: { call: "importFiles", className: "Hydrology", paths: ["/scratch/a.pdf"], batch: 1 },
	stopImport: { call: "stopImport" },
	renameFile: { call: "renameFile", className: "Hydrology", fileId: "d-1c0a", name: "b.pdf" },
	deleteFile: { call: "deleteFile", className: "Hydrology", fileId: "d-1c0a", id: 12 },
	readPage: { call: "readPage", className: "Hydrology", fileId: "d-1c0a", page: 2, ticket: 7 },
	ask: { call: "ask", className: "Hydrology", question: "Why?", conversation: null },
	saveAnswer: { call: "saveAnswer", className: "Hydrology", conversation: 4, answer: "u1" },
	stopAsk: { call: "stopAsk" },
	stopReview: { call: "stopReview", className: "Hydrology", work: "check" },
	stopCheckAnswer: { call: "stopCheckAnswer", className: "Hydrology", conversation: 4, reply: 2 },
	stopAddReview: { call: "stopAddReview", className: "Hydrology", passageId: "p1" },
	keepQuestion: { call: "keepQuestion", question: null },
	keptQuestion: { call: "keptQuestion" },
	keepDrafts: { call: "keepDrafts", drafts: { Hydrology: "Why?" } },
	leftImport: { call: "leftImport" },
	heldWords: { call: "heldWords" },
	noteWaiting: { call: "noteWaiting", waiting: [{ className: "Geology", paths: ["/b.pdf"] }] },
	noteRefused: { call: "noteRefused", refused: [{ className: "Geology", files: [{ file: "scan.pdf", message: "scan.pdf is a scan." }] }] },
	guide: { call: "guide", className: "Hydrology", question: "Why?", move: "next", turns: [] },
	checkAnswer: { call: "checkAnswer", className: "Hydrology", conversation: 4, reply: 2, answer: "0.2 million" },
	openSource: { call: "openSource", className: "Hydrology", passageId: "p1" },
	peekSource: { call: "peekSource", className: "Hydrology", passageId: "p1" },
	readTurned: { call: "readTurned", ...hydrologyPage, fileId: "d-1c0a" },
	drawPage: { call: "drawPage", ...hydrologyPage },
	openInPreview: { call: "openInPreview", ...hydrologyPage },
	courseMap: { call: "courseMap", className: "Hydrology", ticket: 1 },
	thumbnails: { call: "thumbnails", className: "Hydrology", file: "a.pdf", pages: [1] },
	copy: { call: "copy", text: "hello", reply: 2 },
	look: { call: "look" },
	setLook: { call: "setLook", choice: "dark" },
	setFrame: { call: "setFrame", frame: { sidebar: 300, panel: 420 } },
	startListening: { call: "startListening" },
	stopListening: { call: "stopListening" },
	listConversations: { call: "listConversations", className: "Hydrology", ticket: 3 },
	askedQuestions: { call: "askedQuestions" },
	pauseInTyping: { call: "pauseInTyping", query: "krebs" },
	restAfterTyping: { call: "restAfterTyping", typed: 2, wait: 3000 },
	findPages: { call: "findPages", query: "krebs", className: "Hydrology", without: ["f2"], look: 1 },
	showConversation: { call: "showConversation", className: "Hydrology", conversation: 4, ticket: 5 },
	renameConversation: { call: "renameConversation", className: "Hydrology", conversation: 4, name: "Base flow" },
	deleteConversation: { call: "deleteConversation", className: "Hydrology", conversation: 4, id: 13 },
	moveConversation: { call: "moveConversation", className: "Hydrology", conversation: 4, to: "Soil", undoing: false },
	reviewOverview: { call: "reviewOverview" },
	startReview: { call: "startReview", className: "Hydrology", ticket: 6 },
	checkReview: { call: "checkReview", className: "Hydrology", question: 8, passageId: "p8", answer: "base flow", ticket: 6 },
	moreReview: { call: "moreReview", className: "Hydrology", ticket: 6 },
	addReview: { call: "addReview", className: "Hydrology", passageId: "p1" },
	readClock: { call: "readClock" },
	hold: { call: "hold", id: 14, ms: 0 },
};

const kindOf = (message: Message): string => (message.kind === "review" ? `review:${message.message.kind}` : message.kind);

test("map (review): every request the window can make is answered by exactly one bridge method and one reply, so none is dropped", async () => {
	const kinds: Record<string, string> = {};
	const unanswered: string[] = [];
	for (const request of Object.values(oneOfEach)) {
		const { messages } = await perform(request);
		assert.ok(messages.length <= 1, `${request.call} answered once`);
		const [only] = messages;
		if (only === undefined) {
			unanswered.push(request.call);
		} else {
			kinds[request.call] = kindOf(only);
		}
	}
	assert.deepEqual(kinds, {
		listClasses: "classes",
		status: "status",
		signIn: "signInEnded",
		addClass: "made",
		renameClass: "renamed-class",
		deleteClass: "removed",
		chooseFiles: "chose",
		importFiles: "imported",
		renameFile: "renamed-file",
		deleteFile: "removed",
		readPage: "paged",
		ask: "asked",
		saveAnswer: "answerSaved",
		keptQuestion: "kept",
		leftImport: "leftImport",
		heldWords: "heldWords",
		guide: "guided",
		checkAnswer: "checked",
		openSource: "source",
		peekSource: "peeked",
		readTurned: "turnedText",
		drawPage: "drew",
		openInPreview: "previewed",
		courseMap: "mapped",
		thumbnails: "thumbed",
		copy: "copied",
		look: "looked",
		setLook: "looked",
		stopListening: "listeningEnded",
		listConversations: "listed",
		askedQuestions: "questionsRead",
		pauseInTyping: "typingPaused",
		restAfterTyping: "typingRested",
		findPages: "pagesFound",
		showConversation: "shown",
		renameConversation: "renamed-chat",
		deleteConversation: "removed",
		moveConversation: "moved",
		reviewOverview: "review:overview",
		startReview: "review:started",
		checkReview: "review:graded",
		moreReview: "review:more",
		addReview: "review:added",
		readClock: "clock",
		hold: "expired",
	});
	assert.deepEqual(unanswered, ["signInAgain", "cancelSignIn", "stopImport", "stopAsk", "stopReview", "stopCheckAnswer", "stopAddReview", "keepQuestion", "keepDrafts", "noteWaiting", "noteRefused", "setFrame", "startListening"]);
});

test("a call the app refuses still ends what the window is waiting for: it comes back the way its answer would, with the plain unfinished wording", async () => {
	const refused = trouble(unfinished);
	const refusals: Partial<Record<Request["call"], Message>> = {
		listClasses: { kind: "classes", ticket: 0, view: refused },
		status: { kind: "status", view: { shown: "ready", claude: { state: "unknown" } } },
		addClass: { kind: "made", view: refused },
		renameClass: { kind: "renamed-class", name: "Hydrology", view: refused },
		deleteClass: { kind: "removed", id: 11, view: refused },
		chooseFiles: { kind: "chooserFailed" },
		importFiles: { kind: "imported", view: refused },
		renameFile: { kind: "renamed-file", className: "Hydrology", id: "d-1c0a", view: refused },
		deleteFile: { kind: "removed", id: 12, fileId: "d-1c0a", view: refused },
		readPage: { kind: "paged", ticket: 7, view: refused },
		ask: { kind: "asked", view: refused },
		saveAnswer: { kind: "answerSaved", answer: "u1", view: refused },
		guide: { kind: "guided", view: refused },
		checkAnswer: { kind: "checked", className: "Hydrology", conversation: 4, reply: 1, view: refused },
		openSource: { kind: "source", view: { ...refused, className: "Hydrology", passageId: "p1" } },
		peekSource: { kind: "peeked", view: refused },
		readTurned: { kind: "turnedText", ...hydrologyPage, view: refused },
		drawPage: { kind: "drew", ...hydrologyPage, view: refused },
		openInPreview: { kind: "previewed", ...hydrologyPage, view: refused },
		courseMap: { kind: "mapped", className: "Hydrology", ticket: 1, view: refused },
		thumbnails: { kind: "thumbed", view: refused },
		listConversations: { kind: "listed", className: "Hydrology", ticket: 3, view: refused },
		askedQuestions: { kind: "questionsRead", view: refused },
		findPages: { kind: "pagesFound", query: "krebs", look: 1, view: refused },
		showConversation: { kind: "shown", className: "Hydrology", ticket: 5, view: refused },
		renameConversation: { kind: "renamed-chat", className: "Hydrology", view: refused },
		deleteConversation: { kind: "removed", id: 13, view: refused },
		moveConversation: { kind: "moved", from: "Hydrology", number: 4, undoing: false, view: refused },
		reviewOverview: { kind: "review", message: { kind: "overview", view: refused } },
		startReview: { kind: "review", message: { kind: "started", ticket: 6, view: refused } },
		checkReview: { kind: "review", message: { kind: "graded", ticket: 6, view: refused } },
		moreReview: { kind: "review", message: { kind: "more", ticket: 6, view: refused } },
		addReview: { kind: "review", message: { kind: "added", className: "Hydrology", passageId: "p1", view: refused } },
		stopImport: { kind: "stopRefused", request: { call: "stopImport" } },
		stopAsk: { kind: "stopRefused", request: { call: "stopAsk" } },
		stopReview: { kind: "stopRefused", request: { call: "stopReview", className: "Hydrology", work: "check" } },
		stopCheckAnswer: { kind: "stopRefused", request: { call: "stopCheckAnswer", className: "Hydrology", conversation: 4, reply: 2 } },
		stopAddReview: { kind: "stopRefused", request: { call: "stopAddReview", className: "Hydrology", passageId: "p1" } },
	};
	const refuse = () => Promise.reject(new Error("Error invoking remote method 'tutor:call'"));
	const refusing = new Proxy(standIn([]), { get: () => refuse });
	const elsewhere = ["signIn", "keptQuestion", "heldWords", "keepQuestion", "keepDrafts", "copy", "startListening", "stopListening"];
	const neverAnswered = ["signInAgain", "leftImport", "noteWaiting", "noteRefused", "cancelSignIn", "look", "setLook", "setFrame"];
	const withoutBridge = ["readClock", "hold", "pauseInTyping", "restAfterTyping"];
	assert.deepEqual([...Object.keys(refusals), ...elsewhere, ...neverAnswered, ...withoutBridge].toSorted(), Object.keys(oneOfEach).toSorted());
	for (const request of Object.values(oneOfEach).filter((each) => each.call in refusals)) {
		const messages: Message[] = [];
		performOne(request, (message) => messages.push(message), refusing, clipboard, immediate);
		await new Promise((resolve) => setImmediate(resolve));
		assert.deepEqual(messages, [refusals[request.call]], request.call);
	}
});

test("the window goes on after a refused call: Review asks again with the typed answer kept, files can be added again, and a held delete is given back", async () => {
	const refuse = () => Promise.reject(new Error("refused"));
	const refusing = new Proxy(standIn([]), { get: () => refuse });
	const answeredBy = async (workspace: Workspace, request: Request | undefined): Promise<Workspace> => {
		assert.ok(request !== undefined);
		const messages: Message[] = [];
		performOne(request, (message) => messages.push(message), refusing, clipboard, immediate);
		await new Promise((resolve) => setImmediate(resolve));
		return messages.reduce((now, message) => update(now, message).workspace, workspace);
	};
	const file = { id: "d-1", filename: "a.pdf", length: "2 pages", unit: "page", pageCount: 2, addedAt: null, firstPage: "" } as const;
	const listed = update(opening, { kind: "classes", view: { shown: "classes", classes: [{ name: "Hydrology", pair: 0, files: [file], pagesCited: 0 }] } }).workspace;
	const inClass = update(listed, { kind: "pick", className: "Hydrology" }).workspace;

	const begun = update(inClass, { kind: "review", message: { kind: "begin", className: "Hydrology" } }).workspace;
	const card = { id: 8, question: "What feeds a stream?", file: "a.pdf", unit: "page", pageOrSlide: 1, passageId: "p1" } as const;
	const asking = update(begun, { kind: "review", message: { kind: "started", ticket: begun.review.ticket, view: { shown: "started", className: "Hydrology", cards: [card], total: 1, trouble: null } } }).workspace;
	const typed = update(asking, { kind: "review", message: { kind: "typed", answer: "base flow" } }).workspace;
	const sent = update(typed, { kind: "review", message: { kind: "answer", answer: "base flow" } });
	assert.equal(sent.workspace.review.session?.phase, "checking");
	const back = (await answeredBy(sent.workspace, sent.requests?.[0])).review.session;
	assert.deepEqual([back?.phase, back?.typed, back?.message], ["asking", "base flow", unfinished]);

	const choosing = update(inClass, { kind: "add" });
	assert.notEqual(choosing.workspace.choosing, undefined);
	const notChosen = await answeredBy(choosing.workspace, choosing.requests?.[0]);
	assert.equal(notChosen.choosing, undefined);
	assert.match(notChosen.toast?.text ?? "", /couldn’t open the file picker/);
	const adding = update(choosing.workspace, { kind: "chose", paths: ["/scratch/b.pdf"] });
	assert.equal(unfinishedImport(await answeredBy(adding.workspace, adding.requests?.find((each) => each.call === "importFiles"))), false);

	const deleting = update(inClass, { kind: "remove", target: { kind: "class", name: "Hydrology" } });
	const committed = update(deleting.workspace, { kind: "closing" });
	assert.equal(committed.workspace.pending.length, 1);
	const kept = await answeredBy(committed.workspace, committed.requests?.find((each) => each.call === "deleteClass"));
	assert.deepEqual([kept.pending, kept.toast?.text], [[], unfinished]);
});

test("a refused call that only refreshes takes nothing away: the chats and the map stay with a passing notice, and a refused status check leaves no lasting one", async () => {
	const chats: ConversationsView = { shown: "conversations", className: "Hydrology", conversations: [] };
	const map: MapView = { shown: "map", className: "Hydrology", files: [], links: [] };
	const listing = update(opening, { kind: "pick", className: "Hydrology" });
	const listed = update(listing.workspace, { kind: "listed", className: "Hydrology", ticket: 1, view: chats }).workspace;
	assert.equal(listed.lists["Hydrology"]?.view, chats);
	const relisted = update(listed, { kind: "listed", className: "Hydrology", ticket: 1, view: trouble(unfinished) }).workspace;
	assert.deepEqual([relisted.lists["Hydrology"]?.view, relisted.toast?.text], [chats, unfinished]);

	const chat = { number: 1, startedAt: "2026-12-26T09:00:00+00:00", questions: 1, firstQuestion: "What is base flow?", title: "Old title", lastAskedAt: "2026-12-26T09:00:00+00:00" };
	const withChat = update(listed, { kind: "listed", className: "Hydrology", ticket: 1, view: { ...chats, conversations: [chat] } }).workspace;
	const renaming = update(withChat, { kind: "rename-start", target: { kind: "chat", className: "Hydrology", conversation: 1 } }).workspace;
	const sent = update(renaming, { kind: "rename", name: "Never saved" }).workspace;
	assert.match(JSON.stringify(sent.lists), /Never saved/);
	const notRenamed = update(sent, { kind: "renamed-chat", className: "Hydrology", view: trouble(unfinished) }).workspace;
	const unlisted = update(notRenamed, { kind: "listed", className: "Hydrology", ticket: notRenamed.lists["Hydrology"]?.newest ?? 0, view: trouble(unfinished) }).workspace;
	assert.deepEqual(unlisted.lists["Hydrology"]?.view, trouble(unfinished), "a title that was never saved does not stay");

	const undoable = update(withChat, { kind: "remove", target: { kind: "chat", className: "Hydrology", conversation: 1 } }).workspace;
	const once = update(undoable, { kind: "listed", className: "Hydrology", ticket: 1, view: trouble(unfinished) }).workspace;
	const twice = update(once, { kind: "listed", className: "Hydrology", ticket: 1, view: trouble(unfinished) }).workspace;
	const deleted = undoable.toast?.text ?? "";
	assert.deepEqual([once, twice].map(({ toast }) => [toast?.text, toast?.undo]), Array(2).fill([`${deleted}. ${unfinished}`, undoable.toast?.undo]));

	const mapped = update(update(listed, { kind: "tab", tab: "map" }).workspace, { kind: "mapped", className: "Hydrology", ticket: 1, view: map }).workspace;
	assert.equal(mapped.maps["Hydrology"]?.view, map);
	const remapped = update(mapped, { kind: "mapped", className: "Hydrology", ticket: 1, view: trouble(unfinished) }).workspace;
	assert.deepEqual([remapped.maps["Hydrology"]?.view, remapped.toast?.text], [map, unfinished]);

	const checking = update(listed, { kind: "recheck" });
	const messages: Message[] = [];
	performOne({ call: "status" }, (message) => messages.push(message), { ...standIn([]), status: () => Promise.reject(new Error("refused")) }, clipboard, immediate);
	await new Promise((resolve) => setImmediate(resolve));
	const checked = messages.reduce((now, message) => update(now, message).workspace, checking.workspace);
	assert.deepEqual([checking.workspace.checking, checked.checking, checked.trouble], [true, false, undefined]);
});

test("sign-in to Claude (issue #418's plan): Sign in waits for the sign-in to end and passes on how it ended, and Open the page again and Cancel only reach the bridge", async () => {
	const started = await perform({ call: "signIn" });
	assert.deepEqual(started.seen, [{ method: "signIn", args: [] }]);
	assert.deepEqual(started.messages, [{ kind: "signInEnded", end: "signed-in" }]);
	assert.deepEqual(await perform({ call: "signInAgain" }), { seen: [{ method: "signInAgain", args: [] }], messages: [] });
	assert.deepEqual(await perform({ call: "cancelSignIn" }), { seen: [{ method: "cancelSignIn", args: [] }], messages: [] });
});

test("sign-in to Claude (issue #418's plan): a sign-in the bridge refuses ends as not finished, so the window never waits on it", async () => {
	const messages: Message[] = [];
	const refusing: TutorBridge = { ...standIn([]), signIn: () => Promise.reject(new Error("Only the tutor's own page may call the tutor.")) };
	performOne({ call: "signIn" }, (message) => messages.push(message), refusing, clipboard, immediate);
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(messages, [{ kind: "signInEnded", end: "not-finished" }]);
});

test("a question that has no answer yet reaches the bridge with nothing coming back, and the one kept from last time comes back as the kept question", async () => {
	const question = { className: "Hydrology", conversation: null, question: "What is base flow?", mode: "answer", files: [] } as const;
	const kept = await perform({ call: "keepQuestion", question: { ...question, files: [] } });
	assert.deepEqual(kept, { seen: [{ method: "keepQuestion", args: [question] }], messages: [] });
	assert.deepEqual((await perform({ call: "keepQuestion", question: null })).seen, [{ method: "keepQuestion", args: [null] }]);
	const messages: Message[] = [];
	performOne({ call: "keptQuestion" }, (message) => messages.push(message), { ...standIn([]), keptQuestion: () => Promise.resolve({ ...question, files: [] }) }, clipboard, immediate);
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(messages, [{ kind: "kept", question }]);
});

test("failures when saving, clearing or restoring a pending question reach the window without the file path", async () => {
	const failed = () => Promise.reject(new Error("EIO: /private/folder/question.json"));
	const tutor: TutorBridge = { ...standIn([]), keepQuestion: failed, keptQuestion: failed, keepDrafts: failed };
	const messages: Message[] = [];
	const send = (request: Request): void => {
		performOne(request, (message) => messages.push(message), tutor, clipboard, immediate);
	};
	send({ call: "keepQuestion", question: { className: "Hydrology", conversation: null, question: "Why?", mode: "answer", files: [] } });
	send({ call: "keepQuestion", question: null });
	send({ call: "keptQuestion" });
	send({ call: "keepDrafts", drafts: { Hydrology: "Why?" } });
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(messages, [
		{ kind: "questionProblem", action: "save" },
		{ kind: "questionProblem", action: "clear" },
		{ kind: "questionProblem", action: "restore" },
		{ kind: "questionProblem", action: "draft" },
	]);
});

test("the sidebars' widths reach the bridge once one is let go, with nothing coming back", async () => {
	const frame = { sidebar: 300, panel: 420 };
	assert.deepEqual(await perform({ call: "setFrame", frame }), { seen: [{ method: "setFrame", args: [frame] }], messages: [] });
});

test("guide me (brief): a guide request reaches the bridge with its move and earlier steps, and its reply comes back as a guided step", async () => {
	const turns = [{ hint: "Look at page 3 [1].", question: "Which source?", said: null }];
	const { seen, messages } = await perform({ call: "guide", className: "Hydrology", question: "What is base flow?", move: "hint", turns });
	assert.deepEqual(seen, [{ method: "guide", args: ["Hydrology", "What is base flow?", "hint", turns] }]);
	assert.deepEqual(messages, [{ kind: "guided", view: trouble("guide") }]);
});

test("a question or Guide me step the app refuses (goal: one refused call must not keep the window waiting, which stops asking in every class): each comes back as a problem in the plain unfinished wording", async () => {
	const refuse = () => Promise.reject(new Error("Error invoking remote method 'tutor:ask'"));
	const refusing: TutorBridge = { ...standIn([]), ask: refuse, guide: refuse };
	const requests: Request[] = [
		{ call: "ask", className: "Hydrology", question: "Why?", conversation: null },
		{ call: "guide", className: "Hydrology", question: "Why?", move: "next", turns: [] },
	];
	const messages: Message[] = [];
	for (const request of requests) {
		performOne(request, (message) => messages.push(message), refusing, clipboard, immediate);
		await new Promise((resolve) => setImmediate(resolve));
	}
	assert.deepEqual(messages, [
		{ kind: "asked", view: trouble(unfinished) },
		{ kind: "guided", view: trouble(unfinished) },
	]);
});

test("a dictation is over for the page once the listener has ended, also when asking it to stop fails", async () => {
	for (const stopListening of [() => Promise.resolve(), () => Promise.reject(new Error("refused"))]) {
		const messages: Message[] = [];
		performOne({ call: "stopListening" }, (message) => messages.push(message), { ...standIn([]), stopListening }, clipboard, immediate);
		await new Promise((resolve) => setImmediate(resolve));
		assert.deepEqual(messages, [{ kind: "listeningEnded" }]);
	}
});

test("Quiz me on a map topic (goal): the topic's file and pages reach the bridge with Review's start and next-question calls, and a whole-class Review sends none", async () => {
	const scope = { file: "watershed-notes.pdf", firstPage: 5, lastPage: 8 };
	assert.deepEqual((await perform({ call: "startReview", className: "Hydrology", ticket: 2, scope })).seen, [{ method: "startReview", args: ["Hydrology", scope] }]);
	assert.deepEqual((await perform({ call: "moreReview", className: "Hydrology", ticket: 2, scope })).seen, [{ method: "moreReview", args: ["Hydrology", scope] }]);
	assert.deepEqual((await perform({ call: "startReview", className: "Hydrology", ticket: 3 })).seen, [{ method: "startReview", args: ["Hydrology", null] }]);
	assert.deepEqual((await perform({ call: "moreReview", className: "Hydrology", ticket: 3 })).seen, [{ method: "moreReview", args: ["Hydrology", null] }]);
});

function slowSources(): { tutor: TutorBridge; asked: string[]; answers: (() => void)[]; peeked: string[]; peek: (passageId: string) => void; settled: () => Promise<void> } {
	const asked: string[] = [];
	const answers: (() => void)[] = [];
	const peeked: string[] = [];
	const tutor: TutorBridge = {
		...standIn([]),
		openSource: (_className, passageId) => {
			asked.push(passageId);
			return new Promise((answer, fail) => {
				answers.push(() => {
					if (passageId === "p1") {
						fail(new Error("gone"));
					} else {
						answer({ shown: "problem", message: passageId });
					}
				});
			});
		},
		renameFile: () => {
			asked.push("rename file");
			return Promise.resolve({ shown: "renamed", name: "Rivers.pdf" });
		},
		renameClass: () => {
			asked.push("rename class");
			return Promise.resolve({ shown: "renamed", name: "Rivers" });
		},
	};
	const peek = (passageId: string): void => {
		performOne({ call: "peekSource", className: "Hydrology", passageId }, (message) => {
			assert.ok(message.kind === "peeked" && message.view.shown === "problem");
			peeked.push(message.view.message);
		}, tutor, { writeText: () => Promise.resolve() });
	};
	return { tutor, asked, answers, peeked, peek, settled: () => new Promise((done) => setImmediate(done)) };
}

const passages = (from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, at) => `p${String(from + at)}`);

test("a source fetched ahead asks for its words alone only when its picture can wait", async () => {
	assert.deepEqual((await perform({ call: "peekSource", className: "Hydrology", passageId: "p1", wordsOnly: true })).seen, [{ method: "openSource", args: ["Hydrology", "p1", true] }]);
	assert.deepEqual((await perform({ call: "peekSource", className: "Hydrology", passageId: "p1" })).seen, [{ method: "openSource", args: ["Hydrology", "p1"] }]);
});

test("sources fetched ahead for a long chat go a few at a time, the newest answer's first, so a click is asked for at once, and one that fails lets the next go", async () => {
	const { tutor, asked, answers, peeked, peek, settled } = slowSources();
	passages(1, 20).forEach(peek);
	assert.deepEqual(asked, passages(1, peeksAtOnce));

	performOne({ call: "openSource", className: "Hydrology", passageId: "clicked" }, () => undefined, tutor, { writeText: () => Promise.resolve() });
	assert.equal(asked.at(-1), "clicked");

	answers[0]?.();
	await settled();
	assert.deepEqual(asked, [...passages(1, peeksAtOnce), "clicked", "p20"]);
	for (let at = 1; at < answers.length; at += 1) {
		answers[at]?.();
		await settled();
		assert.ok(asked.length - at - 1 <= peeksAtOnce + 1);
	}
	const inTurn = [...passages(1, peeksAtOnce), ...passages(peeksAtOnce + 1, 20).reverse()];
	assert.deepEqual(asked.filter((each) => each !== "clicked"), inTurn);
	assert.deepEqual(peeked, [unfinished, ...inTurn.slice(1)]);

	passages(21, 40).forEach(peek);
	assert.deepEqual(asked.slice(21), passages(21, 20 + peeksAtOnce));
});

test("a rename sends every source still waiting its turn before it, so they come under the old name, and the next chat's go a few at a time again", async () => {
	for (const rename of [{ call: "renameFile", className: "Hydrology", fileId: "a", name: "Rivers" } as const, { call: "renameClass", name: "Hydrology", to: "Rivers" } as const]) {
		const { tutor, asked, answers, peek, settled } = slowSources();
		passages(2, 21).forEach(peek);
		performOne(rename, () => undefined, tutor, { writeText: () => Promise.resolve() });
		assert.equal(asked.length, 21);
		assert.deepEqual(asked.slice(0, 20).toSorted(), passages(2, 21).toSorted());
		assert.equal(asked[20], rename.call === "renameFile" ? "rename file" : "rename class");

		passages(30, 49).forEach(peek);
		assert.equal(asked.length, 21);
		for (const answer of answers.slice(0, 20)) {
			answer();
			await settled();
		}
		assert.deepEqual(asked.slice(21).toSorted(), passages(50 - peeksAtOnce, 49));
	}
});

test("moving a chat reaches the bridge with the number it had before when undone, and the reply says which chat moved from where", async () => {
	const move = { call: "moveConversation", className: "Hydrology", conversation: 2, to: "Cell Biology" } as const;
	const moved = await perform({ ...move, undoing: false });
	assert.deepEqual(moved.seen, [{ method: "moveConversation", args: ["Hydrology", 2, "Cell Biology", undefined] }]);
	assert.deepEqual(moved.messages, [{ kind: "moved", from: "Hydrology", number: 2, undoing: false, view: trouble("moveConversation") }]);
	const undone = await perform({ ...move, undoing: true, want: 7 });
	assert.deepEqual(undone.seen, [{ method: "moveConversation", args: ["Hydrology", 2, "Cell Biology", 7] }]);
	assert.deepEqual(undone.messages, [{ kind: "moved", from: "Hydrology", number: 2, undoing: true, view: trouble("moveConversation") }]);
});
