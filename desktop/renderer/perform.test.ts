import assert from "node:assert/strict";
import { test } from "node:test";
import type { TutorBridge } from "./contract.ts";
import { performOne } from "./perform.ts";
import { stillWorkingAfter, unfinished, type Timers } from "./pacing.ts";
import type { Message, Request } from "./workspace.ts";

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
		ask: answer("ask"),
		keepQuestion: answer("keepQuestion"),
		keptQuestion: answer("keptQuestion"),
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

const trouble = (method: string) => ({ shown: "problem", message: method });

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

test("map (review): every request the window can make is answered by exactly one bridge method and one reply, so none is dropped", async () => {
	const requests: Request[] = [
		{ call: "listClasses", ticket: 0 },
		{ call: "status" },
		{ call: "addClass", name: "Soil" },
		{ call: "chooseFiles" },
		{ call: "importFiles", className: "Hydrology", paths: ["/scratch/a.pdf"], batch: 1 },
		{ call: "ask", className: "Hydrology", question: "Why?", conversation: null },
		{ call: "checkAnswer", className: "Hydrology", conversation: 4, reply: 2, answer: "0.2 million" },
		{ call: "openSource", className: "Hydrology", passageId: "p1" },
		{ call: "peekSource", className: "Hydrology", passageId: "p1" },
		{ call: "courseMap", className: "Hydrology", ticket: 1 },
		{ call: "thumbnails", className: "Hydrology", file: "a.pdf", pages: [1] },
		{ call: "copy", text: "hello", reply: 2 },
		{ call: "look" },
		{ call: "setLook", choice: "dark" },
		{ call: "listConversations", className: "Hydrology", ticket: 3 },
		{ call: "showConversation", className: "Hydrology", conversation: 4, ticket: 5 },
		{ call: "reviewOverview" },
		{ call: "startReview", className: "Hydrology", ticket: 6 },
		{ call: "checkReview", className: "Hydrology", question: 8, answer: "base flow", ticket: 6 },
		{ call: "moreReview", className: "Hydrology", ticket: 6 },
		{ call: "addReview", className: "Hydrology", passageId: "p1" },
	];
	const kinds: Record<string, string> = {};
	for (const request of requests) {
		const { messages } = await perform(request);
		assert.equal(messages.length, 1, `${request.call} answered once`);
		const [only] = messages;
		kinds[request.call] = only?.kind === "review" ? `review:${only.message.kind}` : (only?.kind ?? "none");
	}
	assert.deepEqual(kinds, {
		listClasses: "classes",
		status: "status",
		addClass: "made",
		chooseFiles: "chose",
		importFiles: "imported",
		ask: "asked",
		checkAnswer: "checked",
		openSource: "source",
		peekSource: "peeked",
		courseMap: "mapped",
		thumbnails: "thumbed",
		copy: "copied",
		look: "looked",
		setLook: "looked",
		listConversations: "listed",
		showConversation: "shown",
		reviewOverview: "review:overview",
		startReview: "review:started",
		checkReview: "review:graded",
		moreReview: "review:more",
		addReview: "review:added",
	});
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
	const tutor: TutorBridge = { ...standIn([]), keepQuestion: failed, keptQuestion: failed };
	const messages: Message[] = [];
	const send = (request: Request): void => {
		performOne(request, (message) => messages.push(message), tutor, clipboard, immediate);
	};
	send({ call: "keepQuestion", question: { className: "Hydrology", conversation: null, question: "Why?", mode: "answer", files: [] } });
	send({ call: "keepQuestion", question: null });
	send({ call: "keptQuestion" });
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(messages, [
		{ kind: "questionProblem", action: "save" },
		{ kind: "questionProblem", action: "clear" },
		{ kind: "questionProblem", action: "restore" },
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

test("Quiz me on a map topic (goal): the topic's file and pages reach the bridge with Review's start and next-question calls, and a whole-class Review sends none", async () => {
	const scope = { file: "watershed-notes.pdf", firstPage: 5, lastPage: 8 };
	assert.deepEqual((await perform({ call: "startReview", className: "Hydrology", ticket: 2, scope })).seen, [{ method: "startReview", args: ["Hydrology", scope] }]);
	assert.deepEqual((await perform({ call: "moreReview", className: "Hydrology", ticket: 2, scope })).seen, [{ method: "moreReview", args: ["Hydrology", scope] }]);
	assert.deepEqual((await perform({ call: "startReview", className: "Hydrology", ticket: 3 })).seen, [{ method: "startReview", args: ["Hydrology", null] }]);
	assert.deepEqual((await perform({ call: "moreReview", className: "Hydrology", ticket: 3 })).seen, [{ method: "moreReview", args: ["Hydrology", null] }]);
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
