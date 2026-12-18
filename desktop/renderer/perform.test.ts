import assert from "node:assert/strict";
import { test } from "node:test";
import type { TutorBridge } from "./contract.ts";
import { performOne } from "./perform.ts";
import { stillWorkingAfter, type Timers } from "./pacing.ts";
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
		onCommand: () => undefined,
		look: answer("look"),
		setLook: answer("setLook"),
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

test("map (review): a thumbnails request reaches the bridge with its file and pages, and its reply comes back as thumbed", async () => {
	const { seen, messages } = await perform({ call: "thumbnails", className: "Hydrology", file: "groundwater-week-5.pptx", pages: [7, 8] });
	assert.deepEqual(seen, [{ method: "thumbnails", args: ["Hydrology", "groundwater-week-5.pptx", [7, 8]] }]);
	assert.deepEqual(messages, [{ kind: "thumbed", view: trouble("thumbnails") }]);
});

test("map (review): every request the window can make is answered by exactly one bridge method and one reply, so none is dropped", async () => {
	const requests: Request[] = [
		{ call: "listClasses" },
		{ call: "status" },
		{ call: "addClass", name: "Soil" },
		{ call: "chooseFiles" },
		{ call: "importFiles", className: "Hydrology", paths: ["/scratch/a.pdf"], batch: 1 },
		{ call: "ask", className: "Hydrology", question: "Why?", conversation: null },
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

test("guide me (brief): a guide request reaches the bridge with its move and earlier steps, and its reply comes back as a guided step", async () => {
	const turns = [{ hint: "Look at page 3 [1].", question: "Which source?", said: null }];
	const { seen, messages } = await perform({ call: "guide", className: "Hydrology", question: "What is base flow?", move: "hint", turns });
	assert.deepEqual(seen, [{ method: "guide", args: ["Hydrology", "What is base flow?", "hint", turns] }]);
	assert.deepEqual(messages, [{ kind: "guided", view: trouble("guide") }]);
});
