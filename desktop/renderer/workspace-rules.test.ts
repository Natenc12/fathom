import assert from "node:assert/strict";
import { test } from "node:test";
import type { GuideHint, ReviewCard, ReviewResultView } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import type { QuizTopic, ReviewMessage } from "./review.ts";
import { view } from "./view.ts";
import type { Node } from "./view.ts";
import { chatName, chatsOf, classNamed, opening, update } from "./workspace.ts";
import type { Message, Request, Target, Workspace } from "./workspace.ts";

function run(start: Workspace, ...messages: Message[]): { workspace: Workspace; requests: Request[] } {
	let workspace = start;
	const requests: Request[] = [];
	for (const message of messages) {
		const step = update(workspace, message);
		workspace = step.workspace;
		requests.push(...(step.requests ?? []));
	}
	return { workspace, requests };
}

const loaded = run(opening, { kind: "classes", view: given.library }).workspace;
const inHydrology = run(loaded, { kind: "pick", className: given.hydrology }).workspace;

function withChats(start: Workspace): Workspace {
	const asked = run(start, { kind: "launch" });
	const views = { [given.hydrology]: given.hydrologyConversations, [given.cellBiology]: given.cellBiologyConversations };
	return Object.entries(views).reduce(
		(now, [className, view]) => run(now, { kind: "listed", className, ticket: now.lists[className]?.newest ?? 0, view }).workspace,
		asked.workspace,
	);
}

const chatsListed = withChats(inHydrology);

function chatNumbers(now: Workspace, className: string): number[] {
	return chatsOf(now, className).map((chat) => chat.number);
}

function micIn(node: Node): Node | undefined {
	return node.attrs["aria-label"] === "Ask by voice" ? node : node.children.flatMap((each) => (typeof each === "string" ? [] : (micIn(each) ?? []))).at(0);
}

const review = (message: ReviewMessage): Message => ({ kind: "review", message });

const notesCard: ReviewCard = {
	id: 21,
	question: "Fill in the missing word: Infiltration is water soaking from the surface into the _____.",
	file: "watershed-notes.pdf",
	unit: "page",
	pageOrSlide: 6,
	passageId: "p-0-1-6",
};
const slidesCard: ReviewCard = { ...notesCard, id: 22, question: "Fill in the missing word: An _____ holds and moves water.", file: "groundwater-week-5.pptx", unit: "slide", passageId: "p-1-1-4" };
const infiltration: QuizTopic = { title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 5, lastPage: 8 } };

const notesFile = { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } as const;
const slidesFile = { kind: "file", className: given.hydrology, id: "d-9f42", filename: "groundwater-week-5.pptx" } as const;

function begun(topic?: QuizTopic): Workspace {
	return run(inHydrology, review({ kind: "begin", className: given.hydrology, ...(topic === undefined ? {} : { topic }) })).workspace;
}

function reviewing(cards: ReviewCard[], topic?: QuizTopic): Workspace {
	return run(begun(topic), review({ kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards, total: cards.length, trouble: null } })).workspace;
}

function notesRenamed(name: string): Message {
	return { kind: "renamed-file", className: given.hydrology, id: notesFile.id, view: { shown: "renamed", name } };
}

function graded(view: ReviewResultView): Message {
	return review({ kind: "graded", ticket: 1, view });
}

function remembered(card: ReviewCard): Message {
	const { id, file, unit, pageOrSlide, passageId } = card;
	return graded({ shown: "result", className: given.hydrology, question: id, outcome: "remembered", quote: "Water soaks into the soil.", file, unit, pageOrSlide, passageId, days: 3 });
}

const answers = review({ kind: "answer", answer: "soil" });
const goesNext = review({ kind: "next" });

function deleted(from: Workspace, target: Target): Workspace {
	const { workspace } = run(from, { kind: "remove", target });
	const id = workspace.ticket;
	return run(workspace, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
}

function askedNow(now: Workspace): string | undefined {
	const { session } = now.review;
	return session?.phase === "asking" ? session.cards[session.at]?.question : undefined;
}

function guiding(start: Workspace, className: string): Workspace {
	const hint: GuideHint = { shown: "hint", className, notice: null, hint: "Look at what surrounds it.", citations: [], question: "What surrounds it?", choices: ["A membrane", "A shell"] };
	return run(start, { kind: "pick", className }, { kind: "guideStart", question: "What is it made of?" }, { kind: "guided", view: hint }, { kind: "say", text: "A shell" }, { kind: "guided", view: hint }).workspace;
}

test("while one class waits for its answer, no way of asking in another class sends anything or takes over the wait", () => {
	const inCells = run(loaded, { kind: "pick", className: given.cellBiology }).workspace;
	const asksInHydrology: Message[] = [{ kind: "pick", className: given.hydrology }, { kind: "ask", question: "What is base flow?" }, { kind: "pick", className: given.cellBiology }];
	const guided = run(guiding(loaded, given.cellBiology), ...asksInHydrology).workspace;
	const example = run(inCells, { kind: "asked", view: { shown: "answered", className: given.cellBiology, conversation: 1, notice: null, reply: given.solvedExample } }, ...asksInHydrology).workspace;
	const failed = run(
		guiding(loaded, given.hydrology),
		{ kind: "pick", className: given.cellBiology },
		{ kind: "ask", question: "What is a cell?" },
		{ kind: "asked", view: given.askProblem },
		{ kind: "pick", className: given.hydrology },
		{ kind: "anotherHint" },
		{ kind: "pick", className: given.cellBiology },
	).workspace;
	const ways: [Workspace, Message][] = [
		[example, { kind: "ask", question: "What is a cell?" }],
		[example, { kind: "send", question: "What is a cell?" }],
		[example, { kind: "guideStart", question: "What is a cell?" }],
		[example, { kind: "reask", question: "What is a cell?", understoodAs: null }],
		[example, { kind: "practice", reply: 0 }],
		[guided, { kind: "say", text: "A membrane" }],
		[guided, { kind: "anotherHint" }],
		[guided, { kind: "explain" }],
		[failed, { kind: "askAgain" }],
	];
	for (const [waiting, way] of ways) {
		assert.equal(waiting.asking?.className, given.hydrology);
		const tried = run(waiting, way);
		assert.deepEqual(tried.requests, [], `${way.kind} sent a second question`);
		assert.deepEqual(tried.workspace.asking, waiting.asking, `${way.kind} took over the wait`);
		assert.deepEqual(tried.workspace.guides, waiting.guides, `${way.kind} changed the guided session`);
		const free = run({ ...waiting, asking: undefined }, way);
		assert.equal(free.requests.length, 1, `${way.kind} would send nothing here even with no question waiting`);
	}
	const answered = run(guided, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	assert.deepEqual(answered.talks[given.hydrology]?.replies.map((said) => said.reply.question), [given.grounded.question]);
	assert.equal(answered.talks[given.cellBiology], undefined);
});

test("the microphone cannot be pressed, and starts nothing, while a question waits in any class", () => {
	const micOff = (now: Workspace): boolean => micIn(view(now))?.attrs["disabled"] === "";
	const waiting = run(inHydrology, { kind: "ask", question: "What is base flow?" }).workspace;
	const elsewhere = run(waiting, { kind: "pick", className: given.cellBiology }).workspace;
	assert.equal(micOff(inHydrology), false);
	for (const now of [waiting, elsewhere]) {
		assert.equal(micOff(now), true);
		const pressed = run(now, { kind: "listen" });
		assert.deepEqual(pressed.requests, []);
		assert.equal(pressed.workspace.voice, undefined);
	}
});

test("files dropped while others are still being added are refused in words, and the adding under way keeps its progress", () => {
	const adding = run(inHydrology, { kind: "drop", paths: ["/a/rivers-lab.pdf"] }, { kind: "progress", progress: { batch: 1, step: "started", file: "/a/rivers-lab.pdf" } }).workspace;
	const dropped = run(adding, { kind: "drop", paths: ["/a/more.pdf"] });
	assert.deepEqual(dropped.requests.filter((each) => each.call !== "hold"), []);
	assert.equal(dropped.workspace.toast?.text, "Files are still being added. Stop them or wait before dropping more.");
	assert.equal(dropped.workspace.importing, adding.importing);
	assert.equal(dropped.workspace.batch, adding.batch);
});

test("deleting a chat hides that chat alone, not the chat with the same number in another class", () => {
	const removed = run(chatsListed, { kind: "remove", target: { kind: "chat", className: given.hydrology, conversation: 1 } }).workspace;
	assert.deepEqual(chatNumbers(removed, given.hydrology), [3, 2]);
	assert.deepEqual(chatNumbers(removed, given.cellBiology), [1]);
});

test("a deleted chat or class does not come back once its delete is done, even before the lists are read again", () => {
	const chatGone = deleted(chatsListed, { kind: "chat", className: given.hydrology, conversation: 1 });
	assert.deepEqual(chatGone.pending, []);
	assert.deepEqual(chatNumbers(chatGone, given.hydrology), [3, 2]);

	const classGone = deleted(chatsListed, { kind: "class", name: given.hydrology });
	assert.deepEqual(classGone.pending, []);
	assert.deepEqual(classNamed(classGone), ["Medieval Trade", given.cellBiology]);
});

test("a chat's new name shows in the list at once, on that chat alone", () => {
	const target = { kind: "chat", className: given.hydrology, conversation: 2 } as const;
	const renamed = run(chatsListed, { kind: "rename-start", target }, { kind: "rename", name: "Storm flow" }).workspace;
	assert.deepEqual(chatsOf(renamed, given.hydrology).map(chatName), [given.flagged.question, "Storm flow", given.grounded.question]);
});

test("a file can be renamed while a deleted chat in its class can still be undone, and the chat keeps its Undo", () => {
	const chat = { kind: "chat", className: given.hydrology, conversation: 1 } as const;
	const renamed = run(chatsListed, { kind: "remove", target: chat }, { kind: "rename-start", target: notesFile }, { kind: "rename", name: "week1.pdf" });
	assert.deepEqual(renamed.requests.filter((each) => each.call !== "hold"), [{ call: "renameFile", className: given.hydrology, fileId: notesFile.id, name: "week1.pdf" }]);
	assert.deepEqual(chatNumbers(run(renamed.workspace, { kind: "undo" }).workspace, given.hydrology), [3, 2, 1]);
});

test("after a worked example's answer is judged not right yet, another try can be checked, and its class can be renamed or deleted again", () => {
	const example = run(inHydrology, { kind: "asked", view: given.answered(given.solvedExample, 4) }).workspace;
	const judged = run(example, { kind: "check", reply: 0, answer: "2 million" }, { kind: "checked", className: given.hydrology, conversation: 4, reply: 0, view: { shown: "checked", verdict: "not yet", feedback: "Look at the loss rate again." } }).workspace;
	assert.deepEqual(run(judged, { kind: "check", reply: 0, answer: "0.2 million" }).requests, [
		{ call: "checkAnswer", className: given.hydrology, conversation: 4, reply: 1, answer: "0.2 million" },
	]);
	const target = { kind: "class", name: given.hydrology } as const;
	assert.deepEqual(run(judged, { kind: "rename-start", target }).workspace.renaming?.target, target);
	assert.deepEqual(run(judged, { kind: "remove", target }).workspace.pending.map((held) => held.target), [target]);
});

test("a class the student folds or unfolds while chats load at launch stays as they left it", () => {
	const settledAfter = (...folds: Message[]): Workspace => {
		const launching = run(loaded, { kind: "launch" }, ...folds).workspace;
		const lists = ["Medieval Trade", given.cellBiology, given.hydrology].map((className): Message => ({
			kind: "listed",
			className,
			ticket: launching.lists[className]?.newest ?? 0,
			view: className === given.hydrology ? given.hydrologyConversations : { shown: "conversations", className, conversations: [] },
		}));
		const settled = run(launching, ...lists).workspace;
		assert.equal(settled.launched, true);
		return settled;
	};
	const foldHydrology: Message = { kind: "fold", className: given.hydrology };
	assert.deepEqual(settledAfter({ kind: "fold", className: given.cellBiology }).expanded, { [given.cellBiology]: true });
	assert.deepEqual(settledAfter(foldHydrology, foldHydrology).expanded, { [given.hydrology]: false });
});

test("Quiz me on a topic whose last quiz is finished or could not start asks for new questions, not the old ending", () => {
	const mapping = run(inHydrology, { kind: "tab", tab: "map" });
	const onMap = run(mapping.workspace, { kind: "mapped", className: given.hydrology, ticket: 1, view: given.hydrologyMap }).workspace;
	const topic = given.hydrologyMap.shown === "map" ? given.hydrologyMap.files[0]?.topics.find((each) => each.title === infiltration.title) : undefined;
	assert.ok(topic);
	const quizMe: Message = { kind: "fromTopic", mode: "quiz" };
	const quiz = run(onMap, { kind: "topic", id: topic.id }, quizMe).workspace;
	const finished = run(quiz, review({ kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [notesCard], total: 1, trouble: null } }), answers, remembered(notesCard), goesNext).workspace;
	const failed = run(quiz, review({ kind: "started", ticket: 1, view: { shown: "problem", message: "The tutor could not write questions." } })).workspace;
	assert.equal(finished.review.session?.phase, "done");
	assert.equal(failed.review.session?.phase, "failed");
	for (const ended of [finished, failed]) {
		const again = run(ended, { kind: "tab", tab: "map" }, quizMe);
		assert.deepEqual(again.requests.filter((each) => each.call === "startReview"), [{ call: "startReview", className: given.hydrology, ticket: 2, scope: infiltration.scope }]);
		assert.equal(again.workspace.review.session?.phase, "starting");
	}
});

test("when the tutor stops while a review is starting or an answer is being checked, its words show and the typed answer is kept", () => {
	const stopped = { shown: "stopped", message: "The tutor stopped. Open Fathom again." } as const;
	const starting = run(begun(), review({ kind: "started", ticket: 1, view: stopped })).workspace.review.session;
	assert.equal(starting?.phase, "failed");
	assert.equal(starting.message, stopped.message);

	const checking = run(reviewing([notesCard]), review({ kind: "typed", answer: "soil" }), answers, graded(stopped)).workspace;
	assert.equal(askedNow(checking), notesCard.question);
	assert.equal(checking.review.session?.message, stopped.message);
	assert.equal(checking.review.session.typed, "soil");
	assert.deepEqual(checking.review.session.results, []);
});

test("renaming a file renames it on its own review questions and leaves questions from other files alone", () => {
	const renamed = run(reviewing([notesCard, slidesCard]), { kind: "renamed-file", className: given.hydrology, id: notesFile.id, view: { shown: "renamed", name: "week1.pdf" } }).workspace;
	assert.deepEqual(renamed.review.session?.cards.map((card) => card.file), ["week1.pdf", slidesCard.file]);
});

test("deleting another file while a topic quiz checks an answer does not cut the quiz short", () => {
	const second = { ...notesCard, id: 23, question: "Fill in the missing word: Sandy soil drains _____." };
	const checking = run(reviewing([notesCard, second], infiltration), answers).workspace;
	const next = run(deleted(checking, slidesFile), remembered(notesCard), goesNext).workspace;
	assert.equal(askedNow(next), second.question);
	assert.deepEqual(next.review.session?.results, ["remembered"]);
});

test("deleting a topic's file after an answer is graded ends its quiz, with no more questions from the deleted file", () => {
	const second = { ...notesCard, id: 23, question: "Fill in the missing word: Sandy soil drains _____." };
	const gradedFirst = run(reviewing([notesCard, second], infiltration), answers, remembered(notesCard)).workspace;
	const next = run(deleted(gradedFirst, notesFile), goesNext);
	assert.equal(next.workspace.review.session?.phase, "done");
	assert.deepEqual(next.workspace.review.session.results, ["remembered"]);
	assert.deepEqual(next.requests, [{ call: "reviewOverview" }]);
});

test("a topic quiz that could not start closes when its file is deleted, so Try again never asks about a deleted file", () => {
	const failed = run(begun(infiltration), review({ kind: "started", ticket: 1, view: { shown: "problem", message: "The tutor could not write questions." } })).workspace;
	assert.equal(failed.review.session?.phase, "failed");
	assert.deepEqual(deleted(failed, slidesFile).review.session, failed.review.session);
	assert.equal(deleted(failed, notesFile).review.session, undefined);
});

test("after a graded question's file is deleted, the next question stays when checking its answer fails", () => {
	const onSlides = run(deleted(run(reviewing([notesCard, slidesCard]), answers, remembered(notesCard)).workspace, notesFile), goesNext).workspace;
	assert.equal(askedNow(onSlides), slidesCard.question);
	const failed = run(onSlides, answers, graded({ shown: "problem", message: "Claude could not check this answer." })).workspace;
	assert.equal(askedNow(failed), slidesCard.question);
});

test("a file renamed while a review waits for a reply, and renamed again later, keeps its newest name on the grade", () => {
	const card = { ...notesCard, documentId: notesFile.id };
	const next = { ...card, id: 23 };
	const starts = (cards: ReviewCard[], total: number): Message => review({ kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards, total, trouble: null } });
	const once = notesRenamed("week1.pdf");
	const waits: Record<string, Message[]> = {
		"the first question": [once, starts([card], 1)],
		"a check that fails": [starts([card], 1), answers, once, graded({ shown: "problem", message: "Claude could not check this answer." })],
		"a grade": [starts([card, next], 2), answers, once, remembered(card), goesNext],
		"the next question": [starts([card], 2), answers, remembered(card), once, review({ kind: "more", ticket: 1, view: { shown: "more", className: given.hydrology, card: next, trouble: null } }), goesNext],
	};
	for (const [wait, messages] of Object.entries(waits)) {
		const asking = run(begun(), ...messages).workspace;
		assert.equal(asking.review.session?.phase, "asking", wait);
		const checked = run(asking, notesRenamed("rivers.pdf"), answers, remembered({ ...card, file: "rivers.pdf" })).workspace;
		assert.equal(checked.review.session?.graded?.file, "rivers.pdf", `first renamed during ${wait}`);
	}
});

test("when Claude turns out to be signed out as a Review answer is checked, the window says so and the question stays open", () => {
	const ready = run(reviewing([notesCard]), { kind: "status", view: { shown: "ready", claude: { state: "ready", email: null, plan: null } } }).workspace;
	const after = run(ready, answers, graded({ shown: "problem", message: "Claude isn\u2019t signed in on this Mac.", signedOut: true })).workspace;
	assert.deepEqual(after.claude, { state: "signed-out" });
	assert.equal(askedNow(after), notesCard.question);
});
