import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewCard, ReviewClass, ReviewMoreView, ReviewResultView } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import type { QuizTopic } from "./review.ts";
import { view } from "./view.ts";
import type { Node } from "./view.ts";
import { opening, update } from "./workspace.ts";
import type { Message, Request, Workspace } from "./workspace.ts";

type Child = Node | string;

function texts(node: Child): string {
	return typeof node === "string" ? node : node.children.map(texts).join("");
}

function nodes(node: Child, wanted: (each: Node) => boolean): Node[] {
	if (typeof node === "string") {
		return [];
	}
	return [...(wanted(node) ? [node] : []), ...node.children.flatMap((child) => nodes(child, wanted))];
}

function withClass(node: Node, name: string): Node[] {
	return nodes(node, (each) => (each.attrs["class"] ?? "").split(" ").includes(name));
}

function only(found: Node[]): Node {
	assert.equal(found.length, 1, `expected one node, found ${String(found.length)}`);
	const [first] = found;
	assert.ok(first);
	return first;
}

function actionIcon(node: Node, label: string): Node {
	return only(nodes(node, (each) => each.tag === "button" && each.attrs["aria-label"] === label));
}

function button(node: Node, words: string): Node {
	return only(nodes(node, (each) => each.tag === "button" && texts(each).startsWith(words)));
}

function clicked(node: Node): Message {
	assert.ok(node.click, `${texts(node)} does nothing when clicked`);
	return node.click;
}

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

const hydrology: ReviewClass = {
	name: given.hydrology,
	due: 2,
	minutes: 2,
	daily: 6,
	week: [
		{ date: "2026-12-18", label: "Fri", count: 2 },
		{ date: "2026-12-19", label: "Sat", count: 0 },
		{ date: "2026-12-20", label: "Sun", count: 4 },
	],
	next: { label: "Sunday", count: 4 },
	topics: [{ file: "watershed-notes.pdf", questions: 3, strength: 2 }],
};

const first: ReviewCard = {
	id: 11,
	question: "Fill in the missing word: Base flow is the part of stream flow that comes from _____ seeping into the channel.",
	file: "watershed-notes.pdf",
	unit: "page",
	pageOrSlide: 3,
	passageId: given.notesPage3.passageId,
};
const second: ReviewCard = { ...first, id: 12, question: "Fill in the missing word: Quick flow is the _____ response to a storm.", pageOrSlide: 4 };

function result(card: ReviewCard, outcome: "remembered" | "missed", days: number): ReviewResultView {
	return {
		shown: "result",
		className: given.hydrology,
		question: card.id,
		outcome,
		quote: "Base flow is the part of stream flow that comes from groundwater seeping into the channel.",
		file: card.file,
		unit: card.unit,
		pageOrSlide: card.pageOrSlide,
		passageId: card.passageId,
		days,
	};
}

const loaded = run(opening, { kind: "classes", view: given.library }).workspace;
const withOverview = run(loaded, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [hydrology] } } }).workspace;
const onReview = run(withOverview, { kind: "reviewTab", className: given.hydrology });

function started(from: Workspace): Workspace {
	const begun = run(from, { kind: "review", message: { kind: "begin", className: given.hydrology } });
	const ticket = begun.requests.flatMap((each) => (each.call === "startReview" ? [each.ticket] : []))[0];
	assert.ok(ticket !== undefined, "beginning asked the helper for no questions");
	return run(begun.workspace, {
		kind: "review",
		message: { kind: "started", ticket, view: { shown: "started", className: given.hydrology, cards: [first], total: 2, trouble: null } },
	}).workspace;
}

function ticketOf(requests: Request[]): number {
	const found = requests.flatMap((each) => (each.call === "checkReview" ? [each.ticket] : []))[0];
	assert.ok(found !== undefined);
	return found;
}

test("Review start screen (brief): shows today's due count in a ring, Start review, the week ahead as bars and strength by topic", () => {
	const screen = only(withClass(view(onReview.workspace), "review-screen"));
	assert.equal(texts(only(withClass(screen, "rv-ring"))), "2due");
	assert.equal(texts(only(withClass(screen, "rv-text"))), "Today’s review2 questions · about 2 minutesStart review");
	assert.deepEqual(withClass(screen, "day").map(texts), ["2Today", "0Sat", "4Sun"]);
	assert.equal(only(withClass(screen, "week")).attrs["aria-label"], "Questions due each day this week: Fri 2, Sat 0, Sun 4");
	assert.equal(texts(only(withClass(screen, "topic"))), "watershed-notes.pdf3 questions");
	assert.equal(only(withClass(screen, "topic")).children.length, 3);
	assert.equal(withClass(screen, "pips")[0]?.attrs["aria-label"], "Strength 2 of 5");
	assert.ok(onReview.requests.some((each) => each.call === "reviewOverview"));
});

test("Review session (brief): one question at a time with progress, Check with the answer, feedback quoting the page, then Next and a done screen with results", () => {
	const asking = started(onReview.workspace);
	const session = only(withClass(view(asking), "review-session"));
	assert.equal(texts(only(withClass(session, "r-count"))), "1 of 2");
	assert.equal(texts(only(withClass(session, "q-card").flatMap((card) => withClass(card, "q-source")))), "From watershed-notes.pdf, page 3");
	assert.equal(texts(only(nodes(session, (each) => each.tag === "h3"))), first.question);
	assert.deepEqual(
		nodes(session, (each) => each.tag === "button").map(texts).filter((words) => words !== ""),
		["Check⌘↵", "Show the page", "I don’t know"],
	);

	const form = only(withClass(session, "q-card"));
	assert.ok(form.submit);
	const checking = run(asking, form.submit({ answer: "groundwater" }));
	assert.deepEqual(checking.requests, [{ call: "checkReview", className: given.hydrology, question: 11, answer: "groundwater", ticket: ticketOf(checking.requests) }]);
	assert.equal(texts(only(nodes(view(checking.workspace), (each) => each.tag === "button" && each.attrs["type"] === "submit"))), "Checking…");

	const graded = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(first, "remembered", 3) } });
	const feedback = only(withClass(view(graded.workspace), "feedback"));
	assert.deepEqual(withClass(feedback, "quote").map(texts), ["Base flow is the part of stream flow that comes from groundwater seeping into the channel."]);
	assert.match(texts(feedback), /^Remembered · back in 3 days/);
	assert.match(texts(feedback), /watershed-notes\.pdf · page 3$/);
	assert.equal(only(withClass(feedback, "source-card")).click?.kind, "showPage");

	const writing = graded.requests.flatMap((each) => (each.call === "moreReview" ? [each] : []));
	assert.deepEqual(writing, [{ call: "moreReview", className: given.hydrology, ticket: writing[0]?.ticket ?? -1 }]);
	assert.equal(withClass(view(graded.workspace), "pip-strip")[0]?.children.length, 2);
	const arrived = run(graded.workspace, { kind: "review", message: { kind: "more", ticket: writing[0]?.ticket ?? -1, view: { shown: "more", className: given.hydrology, card: second, trouble: null } } });
	assert.equal(arrived.workspace.review.session?.phase, "graded");
	const next = run(arrived.workspace, clicked(button(view(arrived.workspace), "Next")));
	assert.equal(texts(only(withClass(view(next.workspace), "r-count"))), "2 of 2");
	const second2 = run(next.workspace, { kind: "review", message: { kind: "answer", answer: null } });
	const missed = run(second2.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(second2.requests), view: result(second, "missed", 1) } });
	assert.deepEqual(second2.requests, [{ call: "checkReview", className: given.hydrology, question: 12, answer: null, ticket: ticketOf(second2.requests) }]);
	assert.match(texts(only(withClass(view(missed.workspace), "feedback"))), /^Not yet · back tomorrow/);
	assert.equal(texts(button(view(missed.workspace), "See how it went")), "See how it went↵");

	const done = run(missed.workspace, clicked(button(view(missed.workspace), "See how it went")));
	assert.equal(texts(only(withClass(view(done.workspace), "done"))).startsWith("Done for today1 remembered, 1 back tomorrow."), true);
	assert.deepEqual(withClass(view(done.workspace), "seg").map((each) => each.attrs["class"]), ["seg ok", "seg no"]);
	assert.deepEqual(done.requests, [{ call: "reviewOverview" }]);

	const back = run(done.workspace, { kind: "review", message: { kind: "end" } });
	assert.equal(back.workspace.review.session, undefined);
	assert.equal(withClass(view(back.workspace), "review-screen").length, 1);
});

test("an empty answer cannot be sent, and a check that fails keeps the question open with the helper's words", () => {
	const asking = started(onReview.workspace);
	assert.deepEqual(run(asking, { kind: "review", message: { kind: "answer", answer: "  " } }).requests, []);
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	const broken = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: { shown: "problem", message: "The tutor could not check this answer." } } });
	assert.equal(texts(only(withClass(view(broken.workspace), "trouble"))), "The tutor could not check this answer.");
	assert.equal(broken.workspace.review.session?.phase, "asking");
});

test("Show the page (brief): opens the cited page in the reading panel and keeps the question", () => {
	const asking = started(onReview.workspace);
	const shown = run(asking, clicked(button(view(asking), "Show the page")));
	assert.equal(shown.workspace.tab, "review");
	assert.equal(shown.workspace.review.session?.phase, "asking");
	assert.equal(view(shown.workspace).attrs["data-panel"], "open");
	assert.deepEqual(shown.requests, [{ call: "openSource", className: given.hydrology, passageId: first.passageId }]);
});

test("Home (brief): shows the due count and one Review button that opens the class with the most due", () => {
	const home = view(withOverview);
	assert.equal(texts(only(withClass(home, "due-today"))), "2 questions due todayReview 2");
	const open = only(withClass(home, "due-today").flatMap((each) => nodes(each, (node) => node.tag === "button")));
	assert.equal(open.attrs["aria-label"], "Review 2 due questions in Hydrology");
	const opened = run(withOverview, clicked(open));
	assert.equal(opened.workspace.tab, "review");
	assert.equal(opened.workspace.chosen, given.hydrology);
	assert.match(texts(only(withClass(home, "class-card").filter((each) => texts(each).startsWith("Hydrology")))), /2 due/);

	const none = run(withOverview, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ ...hydrology, due: 0 }] } } }).workspace;
	assert.deepEqual(withClass(view(none), "due-today"), []);
});

test("an answer adds a question to Review: the button asks once, then says added or already there", () => {
	const answered = run(run(loaded, { kind: "pick", className: given.hydrology }).workspace, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	const add = actionIcon(view(answered), "Add to Review");
	const adding = run(answered, clicked(add));
	assert.deepEqual(adding.requests, [{ call: "addReview", className: given.hydrology, passageId: given.notesPage3.passageId }]);
	assert.equal(actionIcon(view(adding.workspace), "Adding to Review…").attrs["data-tip"], "Adding to Review…");
	assert.deepEqual(run(adding.workspace, clicked(actionIcon(view(adding.workspace), "Adding to Review…"))).requests, []);
	const added = run(adding.workspace, { kind: "review", message: { kind: "added", passageId: given.notesPage3.passageId, view: { shown: "added", className: given.hydrology, added: true } } });
	assert.equal(actionIcon(view(added.workspace), "Added to Review").attrs["data-state"], undefined);
	assert.deepEqual(added.requests, [{ call: "reviewOverview" }]);
	const already = run(adding.workspace, { kind: "review", message: { kind: "added", passageId: given.notesPage3.passageId, view: { shown: "added", className: given.hydrology, added: false } } });
	assert.equal(actionIcon(view(already.workspace), "Already in Review").attrs["data-state"], undefined);
	const failed = run(adding.workspace, { kind: "review", message: { kind: "added", passageId: given.notesPage3.passageId, view: { shown: "problem", message: "Review could not be reached." } } });
	assert.equal(actionIcon(view(failed.workspace), "Review could not be reached.").attrs["data-state"], "failed");
});

test("a class with no questions yet explains Review and starts one; a failed start offers Try again", () => {
	const fresh = run(withOverview, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ ...hydrology, due: 0, topics: [], week: [], next: null }] } } }).workspace;
	const screen = only(withClass(view(run(fresh, { kind: "reviewTab", className: given.hydrology }).workspace), "review-screen"));
	assert.match(texts(only(withClass(screen, "rv-text"))), /^ReviewFathom writes questions from your pages.*Start review$/);
	const begun = run(fresh, { kind: "reviewTab", className: given.hydrology }, { kind: "review", message: { kind: "begin", className: given.hydrology } });
	const failed = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "problem", message: "The tutor could not write questions." } } }).workspace;
	assert.equal(texts(only(withClass(view(failed), "trouble"))), "The tutor could not write questions.");
	button(view(failed), "Try again");
});

const infiltration: QuizTopic = { id: "0-1", title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 5, lastPage: 8 } };

test("Quiz me on a map topic: a topic with nothing due and nothing to write ends with a sentence naming it, and Try again keeps the topic", () => {
	const inReview = run(loaded, { kind: "pick", className: given.hydrology }, { kind: "reviewTab", className: given.hydrology }).workspace;
	const begun = run(inReview, { kind: "review", message: { kind: "begin", className: given.hydrology, topic: infiltration } });
	assert.deepEqual(begun.requests, [{ call: "startReview", className: given.hydrology, ticket: 1, scope: infiltration.scope }]);
	const none = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [], total: 0, trouble: "the reply was not one QUESTION line and one ANSWER line" } } }).workspace;
	assert.match(texts(only(withClass(view(none), "done"))), /^Nothing to review yetNothing on Infiltration is due today, and no new question could be written from its pages\./);

	const failed = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "problem", message: "The tutor could not write questions." } } }).workspace;
	assert.deepEqual(run(failed, clicked(button(view(failed), "Try again"))).requests, [{ call: "startReview", className: given.hydrology, ticket: 2, scope: infiltration.scope }]);
});

test("Esc or End while an answer is being checked changes nothing, so the student still sees the grade", () => {
	const asking = started(onReview.workspace);
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	const ended = run(checking.workspace, { kind: "review", message: { kind: "end" } });
	assert.equal(ended.workspace, checking.workspace);
	assert.deepEqual(ended.requests, []);
});

test("Next does nothing until the answer has been graded", () => {
	const asking = started(onReview.workspace);
	const early = run(asking, { kind: "review", message: { kind: "next" } });
	assert.equal(early.workspace, asking);
	assert.deepEqual(early.requests, []);
});

function afterFirstAnswer(): { workspace: Workspace; more: number } {
	const asking = started(onReview.workspace);
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	const graded = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(first, "remembered", 3) } });
	const more = graded.requests.flatMap((each) => (each.call === "moreReview" ? [each.ticket] : []))[0];
	assert.ok(more !== undefined, "grading the first answer did not ask for the next question");
	return { workspace: graded.workspace, more };
}

test("first question once written, each next written after an answer: Next waits with a line until the question arrives, then shows it", () => {
	const { workspace, more } = afterFirstAnswer();
	const waiting = run(workspace, clicked(button(view(workspace), "Next")));
	assert.equal(waiting.workspace.review.session?.phase, "writing");
	assert.equal(texts(only(withClass(view(waiting.workspace), "waiting"))), "Writing the next question…");
	assert.deepEqual(withClass(view(waiting.workspace), "q-actions").flatMap((each) => nodes(each, (node) => node.tag === "button")), []);
	assert.deepEqual(run(waiting.workspace, { kind: "review", message: { kind: "next" } }).requests, []);

	const arrived = run(waiting.workspace, { kind: "review", message: { kind: "more", ticket: more, view: { shown: "more", className: given.hydrology, card: second, trouble: null } } });
	assert.equal(arrived.workspace.review.session?.phase, "asking");
	assert.equal(texts(only(withClass(view(arrived.workspace), "r-count"))), "2 of 2");
	assert.equal(texts(only(nodes(view(arrived.workspace), (each) => each.tag === "h3"))), second.question);
	assert.deepEqual(withClass(view(arrived.workspace), "waiting"), []);
});

const aquifer: ReviewCard = { ...first, id: 13, question: "Fill in the missing word: An _____ is rock that holds and moves water.", file: "groundwater-week-5.pptx", unit: "slide", pageOrSlide: 4 };

function asked(cards: ReviewCard[], total: number): Workspace {
	return run(
		onReview.workspace,
		{ kind: "review", message: { kind: "begin", className: given.hydrology } },
		{ kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards, total, trouble: null } } },
	).workspace;
}

function answered(from: Workspace, card: ReviewCard): Workspace {
	return run(from, { kind: "review", message: { kind: "answer", answer: "groundwater" } }, { kind: "review", message: { kind: "graded", ticket: 1, view: result(card, "remembered", 3) } }).workspace;
}

function deleting(from: Workspace): { waiting: Workspace; id: number } {
	assert.ok(given.library.shown === "classes");
	const file = given.library.classes.flatMap((each) => each.files).find((each) => each.filename === first.file);
	assert.ok(file);
	const waiting = run(from, { kind: "remove", target: { kind: "file", className: given.hydrology, id: file.id, filename: file.filename } }).workspace;
	return { waiting, id: waiting.ticket };
}

function fileDeleted(from: Workspace): Workspace {
	const { waiting, id } = deleting(from);
	return run(waiting, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
}

function onScreen(now: Workspace): { count: string; question: string } {
	const screen = only(withClass(view(now), "review-session"));
	return { count: texts(only(withClass(screen, "r-count"))), question: texts(only(nodes(screen, (each) => each.tag === "h3"))) };
}

test("deleting a file takes its unanswered questions out of the review: it goes on with the next one, or closes when no other is waiting", () => {
	const typing = run(asked([first, second, aquifer], 4), { kind: "review", message: { kind: "typed", answer: "ground" } }).workspace;
	const next = fileDeleted(typing);
	assert.deepEqual(onScreen(next), { count: "1 of 2", question: aquifer.question });
	assert.equal(texts(only(nodes(view(next), (each) => each.attrs["name"] === "answer"))), "");
	assert.deepEqual(run(next, { kind: "review", message: { kind: "answer", answer: null } }).requests, [{ call: "checkReview", className: given.hydrology, question: aquifer.id, answer: null, ticket: 1 }]);

	const later = fileDeleted(run(asked([aquifer, first], 2), { kind: "review", message: { kind: "typed", answer: "aqui" } }).workspace);
	assert.deepEqual(onScreen(later), { count: "1 of 1", question: aquifer.question });
	assert.equal(texts(only(nodes(view(later), (each) => each.attrs["name"] === "answer"))), "aqui");

	const none = fileDeleted(asked([first, second], 4));
	assert.equal(none.review.session, undefined);
	button(view(none), "Start review");
});

test("a review keeps a file's questions until the time to undo is over, after Undo or a deletion that failed, and when the file of that name was deleted from another class", () => {
	const asking = asked([first, aquifer], 2);
	const { waiting, id } = deleting(asking);
	assert.equal(waiting.review, asking.review);
	assert.equal(run(waiting, { kind: "undo" }, { kind: "expired", id }).workspace.review, asking.review);
	assert.equal(run(waiting, { kind: "expired", id }, { kind: "removed", id, view: { shown: "problem", message: "The library is busy." } }).workspace.review, asking.review);
	const elsewhere = run(asking, { kind: "remove", target: { kind: "file", className: given.cellBiology, id: "another", filename: first.file } }).workspace;
	assert.equal(run(elsewhere, { kind: "expired", id: elsewhere.ticket }, { kind: "removed", id: elsewhere.ticket, view: { shown: "done" } }).workspace.review, asking.review);
});

test("a graded question stays when its file is deleted, with its result, and Next goes to a question from another file, writing one if there is none", () => {
	const graded = fileDeleted(answered(asked([first, second, aquifer], 3), first));
	assert.deepEqual(onScreen(graded), { count: "1 of 2", question: first.question });
	assert.match(texts(only(withClass(view(graded), "feedback"))), /^Remembered/);
	const next = run(graded, clicked(button(view(graded), "Next question"))).workspace;
	assert.deepEqual(onScreen(next), { count: "2 of 2", question: aquifer.question });
	assert.deepEqual(next.review.session?.results, ["remembered"]);

	const last = fileDeleted(answered(asked([first, second], 2), first));
	const done = run(last, clicked(button(view(last), "See how it went"))).workspace;
	assert.match(texts(only(withClass(view(done), "done"))), /^Done for today1 remembered\./);

	const more = fileDeleted(answered(asked([first, second], 3), first));
	const writing = run(more, clicked(button(view(more), "Next question")));
	assert.deepEqual(writing.requests, [{ call: "moreReview", className: given.hydrology, ticket: 1 }]);
	assert.equal(texts(only(withClass(view(writing.workspace), "waiting"))), "Writing the next question…");
	const written = run(writing.workspace, { kind: "review", message: { kind: "more", ticket: 1, view: { shown: "more", className: given.hydrology, card: aquifer, trouble: null } } }).workspace;
	assert.deepEqual(onScreen(written), { count: "2 of 2", question: aquifer.question });
});

test("a question being checked when its file is deleted still shows its result, and goes to the next question if it can no longer be checked", () => {
	const checking = fileDeleted(run(asked([first, aquifer], 2), { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace);
	assert.equal(texts(only(nodes(view(checking), (each) => each.tag === "button" && each.attrs["type"] === "submit"))), "Checking…");
	assert.deepEqual(onScreen(checking), { count: "1 of 2", question: first.question });
	const graded = run(checking, { kind: "review", message: { kind: "graded", ticket: 1, view: result(first, "remembered", 3) } }).workspace;
	assert.match(texts(only(withClass(view(graded), "feedback"))), /^Remembered/);

	const refused: Message = { kind: "review", message: { kind: "graded", ticket: 1, view: { shown: "problem", message: "That review question is not in this class; it may have been deleted." } } };
	const next = run(checking, refused).workspace;
	assert.deepEqual(onScreen(next), { count: "1 of 1", question: aquifer.question });
	assert.deepEqual(withClass(view(next), "trouble"), []);
	const only1 = fileDeleted(run(asked([first], 1), { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace);
	assert.equal(run(only1, refused).workspace.review.session, undefined);
});

test("a question still being written when a file is deleted is asked when it arrives, and one from that file that arrived before is not", () => {
	const { workspace, more } = afterFirstAnswer();
	const arrives = (card: ReviewCard): Message => ({ kind: "review", message: { kind: "more", ticket: more, view: { shown: "more", className: given.hydrology, card, trouble: null } } });
	const pressed = run(workspace, clicked(button(view(workspace), "Next")));
	assert.deepEqual(pressed.requests, []);
	const waiting = fileDeleted(pressed.workspace);
	assert.equal(texts(only(withClass(view(waiting), "waiting"))), "Writing the next question…");
	assert.deepEqual(onScreen(run(waiting, arrives(aquifer)).workspace), { count: "2 of 2", question: aquifer.question });

	const gone = fileDeleted(run(workspace, arrives(second)).workspace);
	assert.equal(texts(button(view(gone), "See how it went")), "See how it went↵");
});

test("a question that cannot be written ends the review early with the reason, whether the student is waiting or not", () => {
	const { workspace, more } = afterFirstAnswer();
	const none: ReviewMoreView = { shown: "more", className: given.hydrology, card: null, trouble: "the passage holds nothing worth asking" };
	const waiting = run(workspace, clicked(button(view(workspace), "Next")));
	const early = run(waiting.workspace, { kind: "review", message: { kind: "more", ticket: more, view: none } });
	assert.equal(early.workspace.review.session?.phase, "done");
	assert.match(texts(only(withClass(view(early.workspace), "done"))), /^Done for today1 remembered\..* No more questions could be written from your pages today\./);
	assert.deepEqual(early.requests, [{ call: "reviewOverview" }]);

	const quiet = run(workspace, { kind: "review", message: { kind: "more", ticket: more, view: { shown: "problem", message: "The tutor could not write the next question." } } });
	assert.equal(texts(button(view(quiet.workspace), "See how it went")), "See how it went↵");
	const done = run(quiet.workspace, clicked(button(view(quiet.workspace), "See how it went")));
	assert.equal(done.workspace.review.session?.phase, "done");
	assert.match(texts(only(withClass(view(done.workspace), "done"))), / The tutor could not write the next question\./);
});

test("a next question that arrives after the review was ended or restarted is dropped", () => {
	const { workspace, more } = afterFirstAnswer();
	const ended = run(workspace, { kind: "review", message: { kind: "end" } }).workspace;
	const late = run(ended, { kind: "review", message: { kind: "more", ticket: more, view: { shown: "more", className: given.hydrology, card: second, trouble: null } } });
	assert.equal(late.workspace.review.session, undefined);
	assert.deepEqual(late.requests, []);
});

test("a class where nothing can be written says so in a plain sentence, never the writer's reason", () => {
	const begun = run(onReview.workspace, { kind: "review", message: { kind: "begin", className: given.hydrology } });
	const none = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [], total: 0, trouble: "the reply was not one QUESTION line and one ANSWER line" } } });
	assert.match(texts(only(withClass(view(none.workspace), "done"))), /^Nothing to review yetNo more questions could be written from your pages today\./);
	assert.doesNotMatch(texts(view(none.workspace)), /QUESTION line/);
});

test("a class renamed with a Review session open keeps the session, its due line and its class name for fetching more, and a deleted class loses them (brief: rename and remove classes)", () => {
	const session = started(onReview.workspace);
	assert.equal(session.review.session?.className, given.hydrology);

	const renamed = run(
		session,
		{ kind: "rename-start", target: { kind: "class", name: given.hydrology } },
		{ kind: "rename", name: "Rivers" },
		{ kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } },
	).workspace;
	assert.equal(renamed.review.session?.className, "Rivers");
	assert.deepEqual(Object.keys(renamed.review.overviews), ["Rivers"]);

	const removed = run(session, { kind: "remove", target: { kind: "class", name: given.hydrology } });
	const id = removed.workspace.ticket;
	const gone = run(removed.workspace, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
	assert.equal(gone.review.session, undefined);
	assert.deepEqual(gone.review.overviews, {});
});
