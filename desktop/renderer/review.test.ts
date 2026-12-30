import assert from "node:assert/strict";
import { test } from "node:test";
import type { Citation, ClaudeView, ReviewAddView, ReviewCard, ReviewClass, ReviewMoreView, ReviewResultView, ReviewTopic } from "./contract.ts";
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
	total: 2,
	totalMinutes: 2,
	daily: 6,
	week: [
		{ date: "2026-12-18", label: "Fri", count: 2 },
		{ date: "2026-12-19", label: "Sat", count: 0 },
		{ date: "2026-12-20", label: "Sun", count: 4 },
	],
	next: { date: "2026-12-20", label: "Sunday", count: 4 },
	minutesFor: [0, 1, 2, 2, 3, 4, 5],
	topics: [{ documentId: "d-1c0a", file: "watershed-notes.pdf", pages: 12, questions: 3, strength: 2, due: 2, left: 0, week: [], next: null }],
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
		...(card.part === undefined ? {} : { part: card.part }),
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
	assert.equal(texts(only(withClass(screen, "topic"))), "watershed-notes.pdf3 questions, 2 due");
	assert.equal(only(withClass(screen, "topic")).children.length, 4);
	assert.deepEqual(withClass(only(withClass(screen, "topic")), "icon").map((mark) => mark.attrs["aria-hidden"]), ["true"], "a standing sign that the row can be pressed, which a screen reader leaves out");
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
		["Check↵", "Show the page", "I don’t know"],
	);

	const form = only(withClass(session, "q-card"));
	assert.ok(form.submit);
	const checking = run(asking, form.submit({ answer: "groundwater" }));
	assert.deepEqual(checking.requests, [{ call: "checkReview", className: given.hydrology, question: 11, passageId: first.passageId, answer: "groundwater", ticket: ticketOf(checking.requests) }]);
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
	assert.deepEqual(second2.requests, [{ call: "checkReview", className: given.hydrology, question: 12, passageId: second.passageId, answer: null, ticket: ticketOf(second2.requests) }]);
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
	assert.deepEqual(run(asking, { kind: "review", message: { kind: "answer", answer: "  " } }).requests.map((each) => each.call), ["hold"], "only the notice's clock");
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	const broken = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: { shown: "problem", message: "Fathom could not check this answer." } } });
	assert.equal(texts(only(withClass(view(broken.workspace), "trouble"))), "Fathom could not check this answer.");
	assert.equal(broken.workspace.review.session?.phase, "asking");
});

function spoken(now: Workspace): string {
	return texts(only(nodes(view(now), (each) => each.key === "announcement")));
}

function saidBeside(now: Workspace): string[] {
	return nodes(only(withClass(view(now), "review-screen")), (each) => each.attrs["role"] === "status" || each.attrs["role"] === "alert").map(texts);
}

test("screen reader: a Review question belongs to its answer box, in a review and in a quiz", () => {
	const quiz = run(onReview.workspace, { kind: "review", message: { kind: "begin", className: given.hydrology, topic: { title: "Base flow", scope: { file: first.file, firstPage: 3, lastPage: 3 } } } }).workspace;
	const quizzing = run(quiz, { kind: "review", message: { kind: "started", ticket: quiz.review.ticket, view: { shown: "started", className: given.hydrology, cards: [first], total: 1, trouble: null } } }).workspace;
	for (const now of [started(onReview.workspace), quizzing]) {
		const described = only(nodes(view(now), (each) => each.tag === "textarea" && each.attrs["name"] === "answer")).attrs["aria-describedby"];
		assert.ok(described);
		assert.equal(texts(only(nodes(view(now), (each) => each.attrs["id"] === described))), first.question);
		assert.equal(spoken(now), "", "the cursor in the box already has the question read out");
	}
});

test("screen reader: a Review result and the end of a review are each said once, in the window's one line, and go when the student moves on", () => {
	const quote = "Your notes say: “Base flow is the part of stream flow that comes from groundwater seeping into the channel.” From watershed-notes.pdf, page";
	const graded = afterFirstAnswer();
	assert.equal(spoken(graded.workspace), `Remembered, back in 3 days. ${quote} 3.`);
	assert.deepEqual(saidBeside(graded.workspace), []);
	const grown = run(graded.workspace, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [hydrology] } } }, { kind: "review", message: { kind: "more", ticket: graded.more, view: { shown: "more", className: given.hydrology, card: second, trouble: null } } }).workspace;
	assert.equal(spoken(grown), spoken(graded.workspace), "a late reply says the result again or takes it back");
	const next = run(grown, { kind: "review", message: { kind: "next" } }).workspace;
	assert.equal(spoken(next), "");
	const checking = run(next, { kind: "review", message: { kind: "answer", answer: null } });
	const missed = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(second, "missed", 1) } }).workspace;
	assert.equal(spoken(missed), `Not yet, back tomorrow. ${quote} 4.`);
	const away = run(checking.workspace, { kind: "pick", className: given.cellBiology }, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(second, "missed", 1) } }).workspace;
	assert.equal(spoken(away), `Hydrology: Not yet, back tomorrow. ${quote} 4.`);

	const done = run(missed, { kind: "review", message: { kind: "next" } }).workspace;
	const card = only(withClass(view(done), "done"));
	const [heading, summary] = [only(nodes(card, (each) => each.tag === "h2")), only(withClass(card, "muted"))].map(texts);
	assert.equal(spoken(done), "Done for today. 1 remembered, 1 back tomorrow.");
	assert.equal(spoken(done), `${heading ?? ""}. ${summary ?? ""}`);
	assert.deepEqual(saidBeside(done), []);
	const refreshed = run(done, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ ...hydrology, due: 1 }] } } }).workspace;
	assert.equal(spoken(refreshed), spoken(done), "what is due later is not said on top");
	assert.equal(spoken(run(done, { kind: "review", message: { kind: "end" } }).workspace), "");

	const short = run(graded.workspace, { kind: "review", message: { kind: "next" } }, { kind: "review", message: { kind: "more", ticket: graded.more, view: { shown: "more", className: given.hydrology, card: null, trouble: null } } }).workspace;
	assert.equal(spoken(short), "Done for today. 1 remembered. No more questions could be written from your pages today.");
});

test("screen reader: a review that cannot start and an answer that cannot be checked are each said once, and only that it failed when a banner says why", () => {
	const problem = { shown: "problem", message: "Claude is busy." } as const;
	const signedOut = { shown: "problem", message: "Claude is signed out.", signedOut: true } as const;
	const stopped = { shown: "stopped", message: "The tutor stopped working." } as const;
	const begun = run(onReview.workspace, { kind: "review", message: { kind: "begin", className: given.hydrology } }).workspace;
	const checking = run(started(onReview.workspace), { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
	const start = (from: Workspace, view: typeof problem | typeof signedOut | typeof stopped): Workspace => run(from, { kind: "review", message: { kind: "started", ticket: from.review.ticket, view } }).workspace;
	const check = (from: Workspace, view: typeof problem | typeof signedOut | typeof stopped): Workspace => run(from, { kind: "review", message: { kind: "graded", ticket: from.review.ticket, view } }).workspace;
	const ends: [Workspace, string][] = [
		[start(begun, problem), "Claude is busy."],
		[start(begun, signedOut), signedOut.message],
		[start(run(begun, { kind: "stopped", message: stopped.message }).workspace, stopped), "Review did not start."],
		[check(checking, problem), "Claude is busy."],
		[check(checking, signedOut), signedOut.message],
		[check(run(checking, { kind: "stopped", message: stopped.message }).workspace, stopped), "Not checked."],
	];
	for (const [now, words] of ends) {
		assert.equal(spoken(now), words);
		assert.deepEqual(saidBeside(now), []);
		assert.equal(withClass(view(now), "trouble").length, 1, "the words are still on the page");
		assert.equal(withClass(view(now), "banner").length, words === signedOut.message || words === problem.message ? 0 : 1, "the line leaves the reason to a banner that is not there, or repeats one that is");
	}
	const graded = afterFirstAnswer();
	const score = "Done for today. 1 remembered.";
	const after = (from: Workspace, view: typeof problem | typeof signedOut | typeof stopped): Workspace[] => {
		const [next, more]: Message[] = [{ kind: "review", message: { kind: "next" } }, { kind: "review", message: { kind: "more", ticket: graded.more, view } }];
		assert.ok(next && more);
		return [run(from, next, more).workspace, run(from, more, next).workspace];
	};
	assert.deepEqual(after(graded.workspace, problem).map(spoken), [`${score} Claude is busy.`, `${score} Claude is busy.`]);
	assert.deepEqual(after(graded.workspace, signedOut).map(spoken), [`${score} ${signedOut.message}`, `${score} ${signedOut.message}`]);
	assert.deepEqual(after(run(graded.workspace, { kind: "stopped", message: stopped.message }).workspace, stopped).map(spoken), [score, score]);
	const onAsk = check(run(checking, { kind: "tab", tab: "ask" }).workspace, signedOut);
	assert.deepEqual([spoken(onAsk), withClass(view(onAsk), "banner").length], ["Not checked.", 1], "away from Review the banner says why");
	const again = run(check(checking, problem), { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
	assert.equal(spoken(again), "Checking your answer. You can stop it.", "a second try leaves the first failure in the line");
});

test("screen reader: a check that is stopped is said as stopped, once, and a grade for a review put aside, or for one that was ended, is said once with its class", () => {
	const checking = run(started(onReview.workspace), { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
	const { ticket } = checking.review;
	const graded = (view: Extract<Extract<Message, { kind: "review" }>["message"], { kind: "graded" }>["view"]): Message => ({ kind: "review", message: { kind: "graded", ticket, view } });
	const stopping = run(checking, { kind: "review", message: { kind: "stopCheck" } }).workspace;
	const everythingSaid = (now: Workspace): string[] => nodes(view(now), (each) => each.attrs["role"] === "status" || each.attrs["role"] === "alert").map(texts).filter((words) => words !== "");
	const stopped = run(stopping, graded({ shown: "cancelled" })).workspace;
	assert.deepEqual(everythingSaid(stopped), ["Stopped. Your answer was not checked."]);
	assert.deepEqual(everythingSaid(run(stopping, { kind: "tab", tab: "ask" }, graded({ shown: "cancelled" })).workspace), ["Stopped. Your answer in Hydrology was not checked."]);
	const twice = run(stopped, { kind: "review", message: { kind: "answer", answer: "groundwater" } }, { kind: "review", message: { kind: "stopCheck" } }, graded({ shown: "cancelled" })).workspace;
	assert.deepEqual(everythingSaid(twice), ["Stopped. Your answer was not checked."]);

	const there = toCellBiology(started(onReview.workspace));
	const begun = run(there, clicked(button(view(there), "Start review"))).workspace;
	const both = run(begun, { kind: "review", message: { kind: "started", ticket: begun.review.ticket, view: { shown: "started", className: given.cellBiology, cards: [second], total: 1, trouble: null } } }).workspace;
	const elsewhere = run(both, { kind: "reviewTab", className: given.hydrology }, { kind: "review", message: { kind: "answer", answer: "groundwater" } }, { kind: "reviewTab", className: given.cellBiology }).workspace;
	assert.equal(elsewhere.review.session?.className, given.cellBiology);
	const aside = run(elsewhere, graded(result(first, "remembered", 3))).workspace;
	assert.match(aside.announcement, /^Hydrology: Remembered, back in 3 days\. Your notes say: /);
	assert.equal(run(elsewhere, graded({ shown: "problem", message: "Claude is busy." })).workspace.announcement, "Hydrology: Claude is busy.");
	const ended = run(checking, { kind: "review", message: { kind: "end" } }, graded(result(first, "remembered", 3))).workspace;
	assert.deepEqual(everythingSaid(ended), ["Your last answer in Hydrology was already checked: remembered, back in 3 days."]);
});

test("Show the page (brief): opens the cited page in the reading panel and keeps the question", () => {
	const asking = started(onReview.workspace);
	const shown = run(asking, clicked(button(view(asking), "Show the page")));
	assert.equal(shown.workspace.tab, "review");
	assert.equal(shown.workspace.review.session?.phase, "asking");
	assert.equal(view(shown.workspace).attrs["data-panel"], "open");
	assert.deepEqual(shown.requests, [{ call: "openSource", className: given.hydrology, passageId: first.passageId }]);
});

test("Esc in a Review question closes the page it opened first, and ends the review only when no page is open", () => {
	const asking = started(onReview.workspace);
	const esc = (now: Workspace): Message | undefined => only(withClass(view(now), "review-session")).keys?.["Escape"]?.message;
	const endTip = (now: Workspace): string | undefined => only(nodes(view(now), (each) => each.attrs["aria-label"] === "End review")).attrs["data-tip"];
	assert.deepEqual(esc(asking), { kind: "review", message: { kind: "end" } });
	assert.equal(endTip(asking), "End review  Esc");
	const shown = run(asking, clicked(button(view(asking), "Show the page"))).workspace;
	assert.deepEqual(esc(shown), { kind: "back" });
	assert.equal(endTip(shown), "End review", "the End review tip leaves Esc out while Esc closes the page");
	const closed = run(shown, { kind: "back" }).workspace;
	assert.equal(closed.reading, undefined);
	assert.equal(closed.review.session?.phase, "asking");
	assert.deepEqual(esc(closed), { kind: "review", message: { kind: "end" } });

	const half = run(closed, { kind: "review", message: { kind: "typed", answer: "ground" } }).workspace;
	assert.deepEqual(only(withClass(view(half), "review-session")).keys?.["Escape"], { leave: true }, "with an answer typed, Esc only leaves the box");
	assert.equal(endTip(half), "End review");
	assert.equal(run(half, clicked(actionIcon(view(half), "End review"))).workspace.review.session, undefined);
	assert.deepEqual(esc(run(half, { kind: "review", message: { kind: "typed", answer: " " } }).workspace), { kind: "review", message: { kind: "end" } });
	const page = run(half, clicked(button(view(half), "Show the page"))).workspace;
	assert.deepEqual(esc(page), { kind: "back" });
});

test("Home (brief): shows the due count and one Review button that opens the class with the most due", () => {
	const home = view(withOverview);
	assert.equal(texts(only(withClass(home, "due-today"))), "2 questions due todayReview");
	const open = only(withClass(home, "due-today").flatMap((each) => nodes(each, (node) => node.tag === "button")));
	assert.equal(open.attrs["aria-label"], "Review the questions due in Hydrology");
	const opened = run(withOverview, clicked(open));
	assert.equal(opened.workspace.tab, "review");
	assert.equal(opened.workspace.chosen, given.hydrology);
	assert.match(texts(only(withClass(home, "class-card").filter((each) => texts(each).startsWith("Hydrology")))), /2 due/);

	const none = run(withOverview, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ ...hydrology, due: 0 }] } } }).workspace;
	assert.deepEqual(withClass(view(none), "due-today"), []);
});

function reviewButton(home: Workspace): Node {
	return only(nodes(only(withClass(view(home), "due-today")), (each) => each.tag === "button"));
}

test("Home asks what is due each time it opens, so its count is right after answering part of a review", () => {
	const home = run(afterFirstAnswer().workspace, { kind: "home" });
	assert.ok(home.requests.some((each) => each.call === "reviewOverview"));
	const counted = run(home.workspace, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ ...hydrology, due: 1 }] } } }).workspace;
	assert.equal(texts(only(withClass(view(counted), "due-today"))), "1 question due todayReview");
});

test("Home's Review button after a finished review opens the start screen, not the old result; a review still going on stays", () => {
	const { workspace: going, more } = afterFirstAnswer();
	const fromHome = (now: Workspace): Workspace => {
		const home = run(now, { kind: "home" }).workspace;
		return run(home, clicked(reviewButton(home))).workspace;
	};
	assert.equal(fromHome(going).review.session, going.review.session);

	const done = run(going, { kind: "review", message: { kind: "next" } }, { kind: "review", message: { kind: "more", ticket: more, view: { shown: "more", className: given.hydrology, card: null, trouble: null } } }).workspace;
	assert.equal(done.review.session?.phase, "done");
	assert.equal(texts(only(withClass(view(fromHome(done)), "rv-text"))), "Today’s review2 questions · about 2 minutesStart review");
});

test("Review's start line gives the session's real length, new questions included, while the ring, Home and the class cards still count what is due", () => {
	const filledUp = overview({ ...hydrology, total: 6, totalMinutes: 5 });
	const start = view(run(onReview.workspace, filledUp).workspace);
	assert.equal(texts(only(withClass(start, "rv-text"))), "Today’s review2 due and 4 new questions · about 5 minutesStart review");
	assert.equal(texts(only(withClass(start, "rv-ring"))), "2due");
	const many = view(run(onReview.workspace, overview({ ...hydrology, due: 40, total: 6, totalMinutes: 5 })).workspace);
	assert.equal(texts(only(withClass(many, "rv-text"))), "Today’s review6 of the 40 questions due · about 5 minutesStart review");
	assert.equal(texts(only(withClass(many, "rv-ring"))), "40due");

	const home = view(run(withOverview, { kind: "home" }, filledUp).workspace);
	assert.equal(texts(only(withClass(home, "due-today"))), "2 questions due todayReview");
	assert.match(withClass(home, "card-body").map(texts).join("\n"), / · 2 due/);
	assert.doesNotMatch(texts(home), /6 questions|6 due/);
});

test("while the window knows Claude is signed out, Review's start line gives only the questions that are due, up to the daily number, and the full length again once Claude is signed in", () => {
	const lineOf = (info: ReviewClass, claude: ClaudeView): string =>
		texts(only(withClass(view(run(onReview.workspace, overview(info), { kind: "status", view: { shown: "ready", claude } }).workspace), "rv-text")));
	const filledUp = { ...hydrology, total: 6, totalMinutes: 5 };
	assert.equal(lineOf(filledUp, { state: "signed-out" }), "Today’s review2 questions · about 2 minutesStart review");
	assert.equal(lineOf({ ...filledUp, due: 8, minutes: 5 }, { state: "signed-out" }), "Today’s review6 of the 8 questions due · about 5 minutesStart review");
	assert.equal(lineOf(filledUp, { state: "unknown" }), "Today’s review2 due and 4 new questions · about 5 minutesStart review");

	const signedOut = run(onReview.workspace, overview(filledUp), { kind: "status", view: { shown: "ready", claude: { state: "signed-out" } } }).workspace;
	const signedIn = run(signedOut, { kind: "status", view: { shown: "ready", claude: { state: "ready", email: null, plan: null } } }).workspace;
	assert.equal(texts(only(withClass(view(signedIn), "rv-text"))), "Today’s review2 due and 4 new questions · about 5 minutesStart review");
});

test("Home counts only the classes it lists: a deleted class leaves the total at once, and Undo brings it back", () => {
	const both = run(loaded, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [hydrology, { ...hydrology, name: "Cell Biology", due: 1 }] } } }).workspace;
	assert.equal(texts(only(withClass(view(both), "due-today"))), "3 questions due todayReview");
	const removed = run(both, { kind: "remove", target: { kind: "class", name: given.hydrology } }).workspace;
	assert.equal(texts(only(withClass(view(removed), "due-today"))), "1 question due todayReview");
	assert.equal(reviewButton(removed).attrs["aria-label"], "Review the questions due in Cell Biology");
	assert.equal(texts(only(withClass(view(run(removed, { kind: "undo" }).workspace), "due-today"))), "3 questions due todayReview");
});

test("a file deleted and added again can have its sources added to Review again", () => {
	const pick: Message = { kind: "pick", className: given.hydrology };
	const answer: Message = { kind: "asked", view: given.answered(given.grounded) };
	const added = run(loaded, pick, answer, { kind: "review", message: { kind: "added", className: given.hydrology, passageId: given.notesPage3.passageId, view: { shown: "added", className: given.hydrology, added: true } } }).workspace;
	assert.ok(actionIcon(view(added), "Added to Review"));
	const removing = run(added, { kind: "remove", target: { kind: "file", className: given.hydrology, id: "2", filename: given.notesPage3.file } }).workspace;
	const id = removing.ticket;
	const again = run(removing, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }, { kind: "classes", view: given.library }, pick, answer).workspace;
	const labels = nodes(view(again), (each) => each.attrs["aria-label"]?.endsWith("to Review") === true).map((each) => each.attrs["aria-label"]);
	assert.ok(labels.length > 0 && labels.every((label) => label === "Add to Review"), labels.join(", "));
});

test("an answer adds a question to Review: the button asks once, then says added or already there", () => {
	const answered = run(run(loaded, { kind: "pick", className: given.hydrology }).workspace, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	const add = actionIcon(view(answered), "Add to Review");
	const adding = run(answered, clicked(add));
	assert.deepEqual(adding.requests, [{ call: "addReview", className: given.hydrology, passageId: given.notesPage3.passageId }]);
	assert.equal(actionIcon(view(adding.workspace), "Adding to Review…").attrs["data-tip"], "Adding to Review…");
	assert.deepEqual(run(adding.workspace, clicked(actionIcon(view(adding.workspace), "Adding to Review…"))).requests, []);
	const added = run(adding.workspace, { kind: "review", message: { kind: "added", className: given.hydrology, passageId: given.notesPage3.passageId, view: { shown: "added", className: given.hydrology, added: true } } });
	assert.equal(actionIcon(view(added.workspace), "Added to Review").attrs["data-state"], undefined);
	assert.deepEqual(added.requests, [{ call: "reviewOverview" }]);
	const already = run(adding.workspace, { kind: "review", message: { kind: "added", className: given.hydrology, passageId: given.notesPage3.passageId, view: { shown: "added", className: given.hydrology, added: false } } });
	assert.equal(actionIcon(view(already.workspace), "Already in Review").attrs["data-state"], undefined);
	const failed = run(adding.workspace, { kind: "review", message: { kind: "added", className: given.hydrology, passageId: given.notesPage3.passageId, view: { shown: "problem", message: "Review could not be reached." } } });
	assert.equal(actionIcon(view(failed.workspace), "Review could not be reached.").attrs["data-state"], "failed");
});

test("Add to Review (#1147): writes from the first cited page with words, and from a page without words only when no other is cited", () => {
	const [first] = given.grounded.citations;
	assert.ok(first !== undefined);
	const second = { ...first, number: 2, passageId: "p-second" };
	const wordless = { ...first, passageId: `page:${"a".repeat(64)}:${"b".repeat(36)}:14` };
	const requestsFor = (citations: Citation[]): Request[] => {
		const answered = run(run(loaded, { kind: "pick", className: given.hydrology }).workspace, { kind: "asked", view: given.answered({ ...given.grounded, citations }) }).workspace;
		return run(answered, clicked(actionIcon(view(answered), "Add to Review"))).requests;
	};
	assert.deepEqual(requestsFor([wordless, second]), [{ call: "addReview", className: "Hydrology", passageId: second.passageId }]);
	assert.deepEqual(requestsFor([wordless]), [{ call: "addReview", className: "Hydrology", passageId: wordless.passageId }]);
});

test("what Add to Review said about a page is shown in the class it was asked in, also under that class's new name, and not in another class that cites the page", () => {
	const passageId = given.notesPage3.passageId;
	const line = "This page is in another class, so it cannot be added to this class's Review.";
	const here = run(run(loaded, { kind: "pick", className: "Medieval Trade" }).workspace, { kind: "asked", view: { shown: "answered", className: "Medieval Trade", conversation: 9, notice: null, reply: given.grounded } }).workspace;
	const both = run(run(here, { kind: "pick", className: given.hydrology }).workspace, { kind: "asked", view: given.answered(given.grounded) }, { kind: "pick", className: "Medieval Trade" }).workspace;
	const adding = run(both, clicked(actionIcon(view(both), "Add to Review"))).workspace;
	const stops = (now: Workspace): number => nodes(view(now), (each) => each.attrs["aria-label"] === "Stop adding to Review").length;
	const old = (now: Workspace): Workspace => run(now, { kind: "pick", className: given.hydrology }).workspace;
	assert.deepEqual([stops(adding), stops(old(adding))], [1, 0]);
	const refused = run(adding, { kind: "review", message: { kind: "added", className: "Medieval Trade", passageId, view: { shown: "problem", message: line } } }).workspace;
	assert.equal(actionIcon(view(refused), line).attrs["data-state"], "failed");
	assert.equal(actionIcon(view(old(refused)), "Add to Review").attrs["data-state"], undefined);
	const renamed = run(refused, { kind: "renamed-class", name: "Medieval Trade", view: { shown: "renamed", name: "Trade" } }).workspace;
	assert.equal(actionIcon(view(renamed), line).attrs["data-state"], "failed");
});

test("two classes that cite the same page each ask, stop and keep their own word about adding it to Review", () => {
	const passageId = given.notesPage3.passageId;
	const reply = (className: string, view: ReviewAddView): Message => ({ kind: "review", message: { kind: "added", className, passageId, view } });
	const to = (now: Workspace, className: string): Workspace => run(now, { kind: "pick", className }).workspace;
	const trade = run(to(loaded, "Medieval Trade"), { kind: "asked", view: { shown: "answered", className: "Medieval Trade", conversation: 9, notice: null, reply: given.grounded } }).workspace;
	const both = run(to(trade, given.hydrology), { kind: "asked", view: given.answered(given.grounded) }).workspace;
	const first = run(both, clicked(actionIcon(view(both), "Add to Review"))).workspace;
	const second = to(first, "Medieval Trade");
	const asked = run(second, clicked(actionIcon(view(second), "Add to Review")));
	assert.deepEqual(asked.requests, [{ call: "addReview", className: "Medieval Trade", passageId }]);
	const stopping = run(asked.workspace, clicked(actionIcon(view(asked.workspace), "Stop adding to Review")));
	assert.deepEqual(stopping.requests, [{ call: "stopAddReview", className: "Medieval Trade", passageId }]);
	const added = run(stopping.workspace, reply(given.hydrology, { shown: "added", className: given.hydrology, added: true })).workspace;
	assert.ok(actionIcon(view(added), "Stopping…"));
	const refused = run(added, reply("Medieval Trade", { shown: "problem", message: "Review could not be reached." })).workspace;
	assert.ok(actionIcon(view(refused), "Review could not be reached."));
	assert.ok(actionIcon(view(to(refused, given.hydrology)), "Added to Review"));

	const renamed = run(asked.workspace, { kind: "renamed-class", name: "Medieval Trade", view: { shown: "renamed", name: "Trade" } }).workspace;
	const stop = run(renamed, clicked(actionIcon(view(renamed), "Stop adding to Review")));
	assert.deepEqual(stop.requests, [{ call: "stopAddReview", className: "Medieval Trade", passageId }], "the add still runs under the name it began with");
	assert.ok(actionIcon(view(run(stop.workspace, reply("Medieval Trade", { shown: "cancelled" })).workspace), "Add to Review"));
});

test("Stop adding to Review asks once and takes the button back to Add to Review with a word, a question already saved is shown as added, and a refused stop can be pressed again", () => {
	const passageId = given.notesPage3.passageId;
	const added = (reply: ReviewAddView): Message => ({ kind: "review", message: { kind: "added", className: given.hydrology, passageId, view: reply } });
	const answered = run(run(loaded, { kind: "pick", className: given.hydrology }).workspace, { kind: "asked", view: given.answered(given.grounded) }).workspace;
	const stops = (now: Workspace, name = "Stop adding to Review"): Node[] => nodes(view(now), (each) => each.attrs["aria-label"] === name);
	assert.equal(stops(answered).length, 0);
	const adding = run(answered, clicked(actionIcon(view(answered), "Add to Review"))).workspace;
	const stopping = run(adding, clicked(only(stops(adding))));
	assert.deepEqual(stopping.requests, [{ call: "stopAddReview", className: given.hydrology, passageId }]);
	assert.equal(only(stops(stopping.workspace, "Stopping…")).attrs["disabled"], "");
	assert.deepEqual(only(withClass(view(stopping.workspace), "answer-acts")).children.flatMap((each) => (typeof each === "string" || each.attrs["role"] !== "status" ? [] : [texts(each)])), ["Stopping…"]);
	assert.deepEqual(run(stopping.workspace, { kind: "review", message: { kind: "stopAdd", className: given.hydrology, passageId, reply: 0 } }).requests, []);

	const stopped = run(stopping.workspace, added({ shown: "cancelled" }));
	assert.deepEqual(toastWords(stopped.workspace), ["Stopped. Nothing was added to Review."]);
	assert.deepEqual([stops(stopped.workspace), stops(stopped.workspace, "Stopping…")], [[], []]);
	const addingAgain = run(stopped.workspace, clicked(actionIcon(view(stopped.workspace), "Add to Review")));
	assert.equal(addingAgain.requests[0]?.call, "addReview");
	assert.deepEqual(toastWords(addingAgain.workspace), [], "adding it again takes the notice away");
	const away = run(stopping.workspace, { kind: "pick", className: given.cellBiology }, added({ shown: "cancelled" })).workspace;
	assert.deepEqual(toastWords(away), ["Stopped. Nothing was added to Review in Hydrology."]);
	const backHere: Workspace = run(away, { kind: "pick", className: given.hydrology }).workspace;
	assert.deepEqual(toastWords(run(backHere, clicked(actionIcon(view(backHere), "Add to Review"))).workspace), [], "also when it was given in another class");
	const saved = run(stopping.workspace, added({ shown: "added", className: given.hydrology, added: true })).workspace;
	actionIcon(view(saved), "Added to Review");
	assert.deepEqual([stops(saved), toastWords(saved)], [[], []]);

	const request = stopping.requests.find((each) => each.call === "stopAddReview");
	assert.ok(request !== undefined);
	const refused: Message = { kind: "stopRefused", request };
	const back = run(stopping.workspace, refused).workspace;
	assert.deepEqual(toastWords(back), ["Fathom could not stop adding to Review. Press Stop adding to Review to try again."]);
	const again = run(back, clicked(only(stops(back))));
	assert.deepEqual([again.requests, toastWords(again.workspace)], [[{ call: "stopAddReview", className: given.hydrology, passageId }], []]);
	assert.equal(run(again.workspace, refused).workspace, again.workspace);
	assert.equal(run(saved, refused).workspace, saved);
	assert.deepEqual(toastWords(run(back, added({ shown: "added", className: given.hydrology, added: true })).workspace), []);
});

test("a class with no questions yet explains Review and starts one; a failed start offers Try again", () => {
	const fresh = run(withOverview, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ ...hydrology, due: 0, topics: [], week: [], next: null }] } } }).workspace;
	const screen = only(withClass(view(run(fresh, { kind: "reviewTab", className: given.hydrology }).workspace), "review-screen"));
	assert.match(texts(only(withClass(screen, "rv-text"))), /^ReviewFathom writes questions from your pages.*Start review$/);
	const begun = run(fresh, { kind: "reviewTab", className: given.hydrology }, { kind: "review", message: { kind: "begin", className: given.hydrology } });
	const failed = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "problem", message: "Fathom could not write questions." } } }).workspace;
	assert.equal(texts(only(withClass(view(failed), "trouble"))), "Fathom could not write questions.");
	button(view(failed), "Try again");
});

test("first class made on a first launch: the review counts are asked for again, so Review opened while its files are added says to add files, not that there is no library", () => {
	const noLibrary = "There is no library at /Users/someone/Fathom Data/library.sqlite3. Make a class to start a new one.";
	const firstLaunch = run(opening, { kind: "classes", view: given.emptyLibrary }, { kind: "review", message: { kind: "overview", view: { shown: "problem", message: noLibrary } } }).workspace;
	const made = run(firstLaunch, { kind: "made", view: { shown: "made", name: given.hydrology, pair: 0, classes: { shown: "classes", classes: [{ name: given.hydrology, pair: 0, pagesCited: 0, files: [] }] } } });
	assert.ok(made.requests.some((each) => each.call === "reviewOverview"), "making the class left the old refusal in place");

	const uncountedReview = run({ ...made.workspace, review: { ...made.workspace.review, overviewProblem: undefined } }, { kind: "tab", tab: "review" }).workspace;
	assert.equal(texts(only(withClass(view(uncountedReview), "review-screen"))), "ReviewAdd files to this class to start reviewing.Start review", "a class without files does not wait for the counts, which wait for Claude's answer elsewhere");

	const comingIn: Workspace = { ...uncountedReview, queue: [{ batch: 1, className: given.hydrology, paths: ["/Users/someone/notes.pdf"] }] };
	assert.equal(texts(only(withClass(view(comingIn), "review-screen"))), "Opening Review…", "a class whose files are on their way is told to add files");
	const withFiles: Workspace = { ...withOverview, review: { ...withOverview.review, overviews: {} } };
	assert.equal(texts(only(withClass(view(run(withFiles, { kind: "reviewTab", className: given.hydrology }).workspace), "review-screen"))), "Opening Review…", "a class with files is told to add some");

	const counted: Message = { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ ...hydrology, due: 0, topics: [], week: [], next: null }] } } };
	const screen = view(run(made.workspace, counted, { kind: "tab", tab: "review" }).workspace);
	assert.equal(texts(only(withClass(screen, "rv-text"))), "ReviewAdd files to this class to start reviewing.Start review");
	const counting = run(made.workspace, counted, { kind: "tab", tab: "review" }).workspace;
	const lineWhile = (...paths: string[]): string => texts(only(withClass(view({ ...counting, queue: [{ batch: 1, className: given.hydrology, paths }] }), "rv-text")));
	assert.equal(lineWhile("/a/notes.pdf"), "ReviewYou can start reviewing once adding finishes.Start review");
	const reading = run(counting, { kind: "drop", paths: ["/a/notes.pdf", "/a/tides.pdf"] }).workspace;
	assert.equal(texts(only(withClass(view({ ...reading, tab: "review" }), "rv-text"))), "ReviewYou can start reviewing once the first file is in.Start review");
	assert.deepEqual(withClass(screen, "trouble"), []);
});

const infiltration: QuizTopic = { title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 5, lastPage: 8 } };

test("Quiz me on a map topic: a topic with nothing due and nothing to write ends with a sentence naming it, and Try again keeps the topic", () => {
	const inReview = run(loaded, { kind: "pick", className: given.hydrology }, { kind: "reviewTab", className: given.hydrology }).workspace;
	const begun = run(inReview, { kind: "review", message: { kind: "begin", className: given.hydrology, topic: infiltration } });
	assert.deepEqual(begun.requests, [{ call: "startReview", className: given.hydrology, ticket: 1, scope: infiltration.scope }]);
	const none = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [], total: 0, trouble: "the reply was not one QUESTION line and one ANSWER line" } } }).workspace;
	assert.match(texts(only(withClass(view(none), "done"))), /^Nothing to review yetNothing on Infiltration is due today, and no new question could be written from its pages\./);

	const failed = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "problem", message: "Fathom could not write questions." } } }).workspace;
	assert.deepEqual(run(failed, clicked(button(view(failed), "Try again"))).requests, [{ call: "startReview", className: given.hydrology, ticket: 2, scope: infiltration.scope }]);
});

function checkingAnswer(): { asking: Workspace; checking: Workspace; ticket: number } {
	const asking = run(started(onReview.workspace), { kind: "review", message: { kind: "typed", answer: "groundwater" } }).workspace;
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	return { asking, checking: checking.workspace, ticket: ticketOf(checking.requests) };
}

const toastWords = (now: Workspace): string[] => withClass(view(now), "toast-text").map(texts);
const gradedLate = (from: Workspace, ticket: number, reply: ReviewResultView): { workspace: Workspace; requests: Request[] } => run(from, { kind: "review", message: { kind: "graded", ticket, view: reply } });

test("Esc ends nothing while an answer is being checked, typed or not known, and once End review has stopped the check the student still learns a grade that was saved", () => {
	const unknown = run(started(onReview.workspace), { kind: "review", message: { kind: "answer", answer: null } });
	const typedAnswer = checkingAnswer();
	for (const { checking, ticket } of [typedAnswer, { checking: unknown.workspace, ticket: ticketOf(unknown.requests) }]) {
		const end = actionIcon(view(checking), "End review");
		assert.equal(end.attrs["disabled"], undefined);
		assert.equal(end.attrs["data-tip"], "End review");
		assert.deepEqual(only(withClass(view(checking), "review-session")).keys?.["Escape"], { leave: true });
		const ended = run(checking, clicked(end));
		assert.equal(ended.workspace.review.session, undefined);
		assert.deepEqual(ended.requests, [{ call: "stopReview", className: given.hydrology, work: "check" }, { call: "reviewOverview" }]);

		assert.equal(gradedLate(ended.workspace, ticket, { shown: "cancelled" }).workspace, ended.workspace, "nothing is said when nothing was saved");
		const remembered = gradedLate(ended.workspace, ticket, result(first, "remembered", 3));
		assert.equal(remembered.workspace.review.session, undefined);
		assert.deepEqual(toastWords(remembered.workspace), ["Your last answer in Hydrology was already checked: remembered, back in 3 days."]);
		assert.ok(remembered.requests.some((each) => each.call === "reviewOverview"), "what is due is counted again");
		assert.deepEqual(toastWords(gradedLate(ended.workspace, ticket, result(first, "missed", 1)).workspace), ["Your last answer in Hydrology was already checked: not yet remembered, back tomorrow."]);
	}
});

function quizEndedDuringItsCheck(cards: ReviewCard[]): { workspace: Workspace; ticket: number } {
	const topic: QuizTopic = { title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 7, lastPage: 7 } };
	const begin = (more: { topic?: QuizTopic }): Message => ({ kind: "review", message: { kind: "begin", className: given.hydrology, ...more } });
	const written = (ticket: number, asked: ReviewCard[]): Message => ({ kind: "review", message: { kind: "started", ticket, view: { shown: "started", className: given.hydrology, cards: asked, total: asked.length, trouble: null } } });
	const quiz = run(onReview.workspace, begin({}), written(1, cards), typed("ground"), begin({ topic }), written(2, [first]), { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	return { workspace: run(quiz.workspace, { kind: "review", message: { kind: "end" } }).workspace, ticket: ticketOf(quiz.requests) };
}

test("a grade that lands after its quiz was ended takes its question out of the review the quiz put aside, wherever that review has got to", () => {
	const late = result(first, "remembered", 3);
	const asksNow = (now: Workspace): string => texts(only(nodes(view(now), (each) => each.tag === "h3")));
	const current = quizEndedDuringItsCheck([first, second]);
	assert.equal(asksNow(current.workspace), first.question);
	const without = gradedLate(current.workspace, current.ticket, late).workspace;
	assert.deepEqual([asksNow(without), answerIn(without), without.review.session?.total], [second.question, "", 1]);

	const later = quizEndedDuringItsCheck([second, first]);
	const checkingSecond = run(later.workspace, { kind: "review", message: { kind: "answer", answer: "fast" } }).workspace;
	const landed = gradedLate(checkingSecond, later.ticket, late);
	assert.deepEqual(landed.workspace.review.session?.cards, [second], "while another of its answers is checked");
	assert.deepEqual(landed.requests.filter((each) => each.call === "stopReview"), [], "the check of the other answer goes on");
	const gradedSecond = gradedLate(checkingSecond, 1, result(second, "missed", 1)).workspace;
	const last = gradedLate(gradedSecond, later.ticket, late).workspace;
	assert.deepEqual(last.review.session?.cards, [second], "while its last grade shows");
	assert.match(texts(only(withClass(view(last), "feedback"))), /^Not yet/);
});

test("a question sent for a second check before its first grade lands is not graded twice: that check is stopped and the question leaves", () => {
	const { workspace, ticket } = quizEndedDuringItsCheck([first, second]);
	const again = run(workspace, { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
	const landed = gradedLate(again, ticket, result(first, "remembered", 3));
	assert.deepEqual(landed.requests.filter((each) => each.call === "stopReview"), [{ call: "stopReview", className: given.hydrology, work: "check" }]);
	const stopped = gradedLate(landed.workspace, 1, { shown: "cancelled" }).workspace;
	assert.deepEqual(toastWords(stopped), ["Your last answer in Hydrology was already checked: remembered, back in 3 days."]);
	assert.deepEqual([stopped.review.session?.cards, stopped.review.session?.phase], [[second], "asking"]);
});

test("when the call to stop a check is refused, Stop checking comes back with a word, also in a review put aside, and nothing is said once that check has ended", () => {
	const { checking, ticket } = checkingAnswer();
	const press = (from: Workspace): { workspace: Workspace; refused: Message } => {
		const { workspace, requests } = run(from, { kind: "review", message: { kind: "stopCheck" } });
		const request = requests.find((each) => each.call === "stopReview");
		assert.ok(request !== undefined);
		return { workspace, refused: { kind: "stopRefused", request } };
	};
	const stopping = press(checking);
	const back = run(stopping.workspace, stopping.refused).workspace;
	assert.equal(button(view(back), "Stop checking").attrs["disabled"], undefined);
	assert.equal(answerIn(back), "groundwater");
	assert.deepEqual(toastWords(back), ["Fathom could not stop checking your answer. Press Stop checking to try again."]);
	const again = press(back).workspace;
	for (const over of [again, gradedLate(back, ticket, result(first, "remembered", 3)).workspace, run(back, { kind: "review", message: { kind: "end" } }).workspace]) {
		assert.deepEqual(toastWords(over), [], "the words go when Stop checking is pressed again, or the check or its review ends");
	}
	assert.equal(run(again, stopping.refused).workspace, again, "a refusal of the first press leaves the second alone");

	const away = run(toCellBiology(stopping.workspace), stopping.refused).workspace;
	assert.deepEqual(toastWords(away), ["Fathom could not stop checking your answer in Hydrology. Press Stop checking to try again."]);
	for (const over of [gradedLate(stopping.workspace, ticket, result(first, "remembered", 3)).workspace, run(stopping.workspace, { kind: "review", message: { kind: "end" } }).workspace]) {
		assert.equal(run(over, stopping.refused).workspace, over);
	}

	const put = quizEndedDuringItsCheck([first, second]);
	const twice = run(put.workspace, { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
	const landed = gradedLate(twice, put.ticket, result(first, "remembered", 3));
	const request = landed.requests.find((each) => each.call === "stopReview");
	assert.ok(request !== undefined);
	const offered = run(landed.workspace, { kind: "stopRefused", request }).workspace;
	assert.equal(button(view(offered), "Stop checking").attrs["disabled"], undefined, "a stop Fathom asked for itself can then be pressed");
});

test("when the call to stop the writing of a review is refused, Stop writing comes back with a word, and the questions that come are shown", () => {
	const begin = (className: string): Message => ({ kind: "review", message: { kind: "begin", className } });
	const cards: Message = { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [first], total: 1, trouble: null } } };
	const press = (from: Workspace): { workspace: Workspace; refused: Message } => {
		const { workspace, requests } = run(from, { kind: "review", message: { kind: "end" } });
		const request = requests.find((each) => each.call === "stopReview");
		assert.ok(request !== undefined);
		return { workspace, refused: { kind: "stopRefused", request } };
	};
	const words = "Fathom could not stop writing questions. Press Stop writing to try again.";
	const pressed = press(run(onReview.workspace, begin(given.hydrology)).workspace);
	button(view(pressed.workspace), "Start review");
	const back = run(pressed.workspace, pressed.refused).workspace;
	button(view(back), "Stop writing");
	assert.deepEqual([toastWords(back), back.announcement], [[words], words]);
	const shown = run(back, cards).workspace;
	assert.deepEqual([shown.review.session?.phase, shown.review.session?.cards, toastWords(shown)], ["asking", [first], []]);

	const again = press(back);
	assert.deepEqual(toastWords(again.workspace), [], "the words go when Stop writing is pressed again");
	assert.equal(run(again.workspace, pressed.refused).workspace, again.workspace, "a refusal of the first press leaves the second alone");
	assert.deepEqual(toastWords(run(again.workspace, again.refused).workspace), [words]);
	const ended = run(pressed.workspace, cards).workspace;
	assert.equal(run(ended, pressed.refused).workspace, ended, "nothing is said once the writing has ended");
	const anew = run(pressed.workspace, begin(given.hydrology)).workspace;
	assert.equal(run(anew, pressed.refused).workspace, anew, "a review started since stays");

	const away = run(toCellBiology(pressed.workspace), begin(given.cellBiology), pressed.refused).workspace;
	assert.deepEqual(toastWords(away), ["Fathom could not stop writing questions in Hydrology. Press Stop writing to try again."]);
	assert.deepEqual([away.review.session?.className, away.review.aside.map((each) => each.className)], [given.cellBiology, [given.hydrology]]);
	const renamed = run(pressed.workspace, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }, pressed.refused).workspace;
	assert.equal(renamed.review.session?.className, "Rivers");

	const both = press(run(toCellBiology(pressed.workspace), begin(given.cellBiology)).workspace);
	const oneBack = run(both.workspace, pressed.refused).workspace;
	assert.deepEqual([oneBack.review.session?.className, toastWords(oneBack)], [given.hydrology, ["Fathom could not stop writing questions in Hydrology. Press Stop writing to try again."]], "the stop of one class was forgotten when another's was stopped");
	const second = run(oneBack, both.refused).workspace;
	assert.deepEqual([second.review.session?.className, second.review.aside.map((each) => each.className), second.review.stopped], [given.cellBiology, [given.hydrology], []]);
});

test("Stop checking asks once, and puts the card back as it was with the typed answer and no grade", () => {
	const { asking, checking, ticket } = checkingAnswer();
	assert.equal(nodes(view(asking), (each) => texts(each) === "Stop checking").length, 0);
	const stopping = run(checking, clicked(button(view(checking), "Stop checking")));
	assert.deepEqual(stopping.requests, [{ call: "stopReview", className: given.hydrology, work: "check" }]);
	assert.equal(button(view(stopping.workspace), "Stopping…").attrs["disabled"], "");
	const spoken = (now: Workspace): string => texts(only(nodes(only(withClass(view(now), "q-actions")), (each) => each.attrs["role"] === "status")));
	assert.deepEqual([spoken(checking), spoken(stopping.workspace)], ["", "Stopping…"]);
	assert.deepEqual(run(stopping.workspace, { kind: "review", message: { kind: "stopCheck" } }).requests, []);

	const stopped = run(stopping.workspace, { kind: "review", message: { kind: "graded", ticket, view: { shown: "cancelled" } } });
	assert.deepEqual(stopped.requests.map((each) => each.call), ["hold"], "only the notice's own timer");
	assert.equal(JSON.stringify(withClass(view(stopped.workspace), "q-card")), JSON.stringify(withClass(view(asking), "q-card")));
	assert.deepEqual(withClass(view(stopped.workspace), "toast-text").map(texts), ["Stopped. Your answer was not checked."]);
	const again = run(stopped.workspace, { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
	button(view(again), "Stop checking");

	const elsewhere = run(stopping.workspace, { kind: "tab", tab: "ask" }, { kind: "review", message: { kind: "graded", ticket, view: { shown: "cancelled" } } }).workspace;
	assert.deepEqual(withClass(view(elsewhere), "toast-text").map(texts), ["Stopped. Your answer in Hydrology was not checked."]);
});

test("a grade that was already saved when Stop checking was pressed is shown", () => {
	const { checking, ticket } = checkingAnswer();
	const graded = run(checking, { kind: "review", message: { kind: "stopCheck" } }, { kind: "review", message: { kind: "graded", ticket, view: result(first, "remembered", 3) } }).workspace;
	assert.match(texts(only(withClass(view(graded), "feedback"))), /^Remembered/);
	assert.deepEqual(withClass(view(graded), "toast-text"), []);
});

test("a review whose first questions are still being written can be stopped, and one ended while its next question is written stops that", () => {
	const begun = run(onReview.workspace, { kind: "review", message: { kind: "begin", className: given.hydrology } }).workspace;
	const stopped = run(begun, clicked(button(view(begun), "Stop writing")));
	assert.equal(stopped.workspace.review.session, undefined);
	assert.deepEqual(stopped.requests, [{ call: "stopReview", className: given.hydrology, work: "start" }, { call: "reviewOverview" }]);
	button(view(stopped.workspace), "Start review");

	const { workspace } = afterFirstAnswer();
	assert.deepEqual(run(workspace, { kind: "review", message: { kind: "end" } }).requests, [{ call: "stopReview", className: given.hydrology, work: "more" }, { call: "reviewOverview" }]);

	const quiz = (className: string): string[] => run(workspace, { kind: "review", message: { kind: "begin", className, topic: infiltration } }).requests.flatMap((each) => (each.call === "stopReview" ? [`${each.className} ${each.work}`] : []));
	assert.deepEqual(quiz(given.hydrology), [`${given.hydrology} more`], "a quiz that replaces the review stops it too");
	assert.deepEqual(quiz(given.cellBiology), [], "a review set aside goes on");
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

test("Review distinguishes a slide from its speaker notes on the question, the feedback and the link to the source", () => {
	for (const part of ["slide", "notes"] as const) {
		const card = { ...aquifer, part, passageId: `p-${part}` };
		const place = part === "notes" ? "slide 4 · speaker notes" : "slide 4";
		const asking = asked([card], 1);
		assert.equal(texts(only(withClass(view(asking), "q-source"))), `From ${card.file}, ${place}`);
		const show = actionIcon(view(asking), `Show the page, ${card.file}, ${place}`);
		const graded = answered(asking, card);
		const link = actionIcon(view(graded), `Show ${card.file}, ${place}`);
		assert.equal(texts(link), `${card.file} · ${place}`);
		for (const opened of [run(asking, clicked(show)), run(graded, clicked(link))]) {
			assert.equal(opened.workspace.reading?.citation.part, part);
			assert.deepEqual(opened.requests, [{ call: "openSource", className: given.hydrology, passageId: card.passageId }]);
		}
	}
});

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
	assert.deepEqual(run(next, { kind: "review", message: { kind: "answer", answer: null } }).requests, [{ call: "checkReview", className: given.hydrology, question: aquifer.id, passageId: aquifer.passageId, answer: null, ticket: 1 }]);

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

const later: ReviewCard = { ...second, file: "later-notes.pdf", passageId: "p-later" };
const renameLater = (name: string): Message => ({ kind: "renamed-file", className: given.hydrology, id: "d-later", view: { shown: "renamed", name } });

function withSecondPdf(queued: ReviewCard): Message {
	assert.ok(given.library.shown === "classes");
	const classes = given.library.classes.map((each) => each.name !== given.hydrology ? each : {
		...each,
		files: each.files.flatMap((file) => file.filename === first.file ? [file, { ...file, id: "d-later", filename: queued.file }] : []),
	});
	return { kind: "classes", view: { shown: "classes", classes } };
}

function reviewingTwoPdfs(queued = later): Workspace {
	return run(asked([first, queued], 2), withSecondPdf(queued)).workspace;
}

const original = { ...first, documentId: "d-1c0a" };
const twin = { ...later, documentId: "d-later", file: first.file };
const removedTwin: Message = { kind: "remove", target: { kind: "file", className: given.hydrology, id: twin.documentId, filename: "rivers.pdf" } };

function deleteTwin(from: Workspace): Workspace {
	const pending = run(from, removedTwin).workspace;
	const id = pending.ticket;
	return run(pending, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
}

function startingTwins(topic?: QuizTopic): Workspace {
	return run(onReview.workspace, withSecondPdf(twin), { kind: "review", message: { kind: "begin", className: given.hydrology, ...(topic === undefined ? {} : { topic }) } }).workspace;
}

function startedTwins(cards: ReviewCard[]): Message {
	return { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards, total: 2, trouble: null } } };
}

test("a document ID removes a renamed question before grading or on a failed check and keeps its namesake", () => {
	const asking = run(startingTwins(), startedTwins([twin, original]), renameLater("rivers.pdf")).workspace;
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "fast" } }).workspace;
	const failed = run(deleteTwin(checking), { kind: "review", message: { kind: "graded", ticket: 1, view: { shown: "problem", message: "Question deleted." } } }).workspace;
	for (const next of [deleteTwin(asking), failed]) {
		assert.deepEqual(onScreen(next), { count: "1 of 1", question: original.question });
		assert.deepEqual(run(next, { kind: "review", message: { kind: "answer", answer: null } }).requests, [{ call: "checkReview", className: given.hydrology, question: original.id, passageId: original.passageId, answer: null, ticket: 1 }]);
	}
	assert.equal(texts(only(withClass(view(asking), "q-source"))), "From rivers.pdf, page 4");
});

test("a document ID distinguishes questions from same-named files arriving after a rename or deletion", () => {
	const waiting = run(startingTwins(), renameLater("rivers.pdf")).workspace;
	const cards = startedTwins([original, twin]);
	assert.deepEqual(run(waiting, cards).workspace.review.session?.cards, [original, { ...twin, file: "rivers.pdf" }]);
	assert.deepEqual(run(deleteTwin(waiting), cards).workspace.review.session?.cards, [original]);
	const asking = run(startingTwins(), startedTwins([original])).workspace;
	const writing = run(answered(asking, original), { kind: "review", message: { kind: "next" } }, renameLater("rivers.pdf")).workspace;
	const next: Message = { kind: "review", message: { kind: "more", ticket: 1, view: { shown: "more", className: given.hydrology, card: twin, trouble: null } } };
	assert.equal(run(writing, next).workspace.review.session?.cards[1]?.file, "rivers.pdf");
	assert.equal(run(deleteTwin(writing), next).workspace.review.session?.phase, "done");
});

test("a document ID keeps a topic attached to the active file when its namesake is deleted", () => {
	const card = { ...twin, pageOrSlide: 6 };
	const asking = run(startingTwins(infiltration), startedTwins([card]), { kind: "review", message: { kind: "typed", answer: "fast" } }).workspace;
	const held = fileDeleted(asking);
	assert.equal(held.review.session?.typed, "fast");
	const waiting = run(startingTwins(infiltration), renameLater("rivers.pdf")).workspace;
	for (const edited of [run(asking, renameLater("rivers.pdf")).workspace, run(waiting, startedTwins([card])).workspace, run(fileDeleted(waiting), startedTwins([card])).workspace]) {
		assert.equal(edited.review.session?.topic?.scope.file, "rivers.pdf");
		assert.equal(deleteTwin(edited).review.session, undefined);
	}
});

test("a document ID distinguishes a late grade from the renamed file waiting next", () => {
	const card = { ...original, pageOrSlide: 6 };
	const queued = { ...twin, pageOrSlide: 7 };
	const asking = run(startingTwins(infiltration), startedTwins([card, queued])).workspace;
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "fast" } }, renameLater("rivers.pdf")).workspace;
	const graded = run(checking, { kind: "review", message: { kind: "graded", ticket: 1, view: result(card, "remembered", 3) } }).workspace;
	assert.equal(graded.review.session?.graded?.file, first.file);
	const next = run(graded, { kind: "review", message: { kind: "next" } }).workspace;
	assert.equal(next.review.session?.topic?.scope.file, "rivers.pdf");
	assert.equal(texts(only(withClass(view(next), "q-source"))), "From rivers.pdf, page 7");
});

test("a grade identifies which same-named file was renamed and follows any further rename during checking", () => {
	const firstGraded = answered(reviewingTwoPdfs({ ...later, file: first.file }), first);
	const asking = run(firstGraded, clicked(button(view(firstGraded), "Next question")), renameLater("rivers.pdf")).workspace;
	assert.equal(texts(only(withClass(view(asking), "q-source"))), "From watershed-notes.pdf, page 4");
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "fast" } }).workspace;
	const grade: Message = { kind: "review", message: { kind: "graded", ticket: 1, view: result({ ...later, file: "rivers.pdf" }, "remembered", 3) } };
	for (const file of ["rivers.pdf", "streams.pdf"]) {
		const waiting = file === "rivers.pdf" ? checking : run(checking, renameLater(file)).workspace;
		const graded: Workspace = run(waiting, grade).workspace;
		assert.equal(texts(only(withClass(view(graded), "q-source"))), `From ${file}, page 4`);
		const link = actionIcon(view(graded), `Show ${file}, page 4`);
		const opened = run(graded, clicked(link)).workspace;
		assert.equal(opened.reading?.citation.file, file);
		assert.equal(opened.reading.citation.passageId, later.passageId);
		assert.equal(graded.review.session?.cards[0]?.file, first.file);
	}
});

test("a topic follows the file named by the grade unless that file disappeared during grading", () => {
	const card = { ...later, file: first.file, pageOrSlide: 6 };
	const classes = reviewingTwoPdfs(card).classes;
	assert.ok(classes);
	const checking = run(
		onReview.workspace,
		{ kind: "classes", view: classes },
		{ kind: "review", message: { kind: "begin", className: given.hydrology, topic: infiltration } },
		{ kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [card], total: 2, trouble: null } } },
		renameLater("rivers.pdf"),
		{ kind: "review", message: { kind: "answer", answer: "fast" } },
	).workspace;
	const grade: Message = { kind: "review", message: { kind: "graded", ticket: 1, view: result({ ...card, file: "rivers.pdf" }, "remembered", 3) } };
	const more = run(checking, grade).requests.find((request) => request.call === "moreReview");
	assert.deepEqual(more?.scope, { ...infiltration.scope, file: "rivers.pdf" });

	const removed = run(checking, { kind: "remove", target: { kind: "file", className: given.hydrology, id: "d-later", filename: "rivers.pdf" } }).workspace;
	const id = removed.ticket;
	const gone = run(removed, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
	const finished = run(gone, grade);
	assert.deepEqual(finished.requests, [{ call: "reviewOverview" }]);
	assert.equal(finished.workspace.review.session?.graded?.file, "rivers.pdf");
	assert.equal(run(finished.workspace, { kind: "review", message: { kind: "next" } }).workspace.review.session?.phase, "done");
});

test("a delayed grade keeps the deleted file's name when a queued file reuses it and changes again", () => {
	const checking = fileDeleted(run(reviewingTwoPdfs(), { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace);
	const graded = run(checking, renameLater(first.file), renameLater("rivers.pdf"), { kind: "review", message: { kind: "graded", ticket: 1, view: result(first, "remembered", 3) } }).workspace;
	assert.equal(graded.review.session?.graded?.file, first.file);
	assert.equal(graded.review.session.cards[1]?.file, "rivers.pdf");
});

test("a queued Review file can reuse a deleted name and change again without renaming the grade", () => {
	const graded = fileDeleted(answered(reviewingTwoPdfs(), first));
	const renamed = run(graded, renameLater(first.file), renameLater("rivers.pdf")).workspace;
	assert.equal(only(withClass(view(renamed), "source-card")).attrs["aria-label"], "Show watershed-notes.pdf, page 3");
	const next = run(renamed, clicked(button(view(renamed), "Next question"))).workspace;
	assert.equal(texts(only(withClass(view(next), "q-source"))), "From rivers.pdf, page 4");
});

test("a failed grade drops only the deleted question when a queued Review file has reused its name", () => {
	const checking = fileDeleted(run(reviewingTwoPdfs(), { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace);
	const next = run(checking, renameLater(first.file), { kind: "review", message: { kind: "graded", ticket: 1, view: { shown: "problem", message: "Question deleted." } } }).workspace;
	assert.deepEqual(onScreen(next), { count: "1 of 1", question: later.question });
	assert.deepEqual(withClass(view(next), "trouble"), []);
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

	const quiet = run(workspace, { kind: "review", message: { kind: "more", ticket: more, view: { shown: "problem", message: "Fathom could not write the next question." } } });
	assert.equal(texts(button(view(quiet.workspace), "See how it went")), "See how it went↵");
	const done = run(quiet.workspace, clicked(button(view(quiet.workspace), "See how it went")));
	assert.equal(done.workspace.review.session?.phase, "done");
	assert.match(texts(only(withClass(view(done.workspace), "done"))), / Fathom could not write the next question\./);
});

function countedDue(due: number): Message {
	return { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ ...hydrology, due }] } } };
}

function finishedReview(topic?: QuizTopic): Workspace {
	const begun = run(onReview.workspace, countedDue(11), { kind: "review", message: { kind: "begin", className: given.hydrology, ...(topic === undefined ? {} : { topic }) } });
	const checking = run(
		begun.workspace,
		{ kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [first], total: 1, trouble: null } } },
		{ kind: "review", message: { kind: "answer", answer: "groundwater" } },
	);
	const graded = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(first, "remembered", 3) } }).workspace;
	return run(graded, clicked(button(view(graded), "See how it went"))).workspace;
}

function finishedWords(now: Workspace): string {
	return texts(only(withClass(view(now), "done")));
}

test("a finished review with questions still due today says how many in place of the next review day, and is only done for today when none are", () => {
	const more = run(finishedReview(), countedDue(5)).workspace;
	assert.equal(finishedWords(more), "Done for now1 remembered. 5 more are due today.Back to AskBack to Review");
	assert.equal(finishedWords(run(finishedReview(infiltration), countedDue(5)).workspace), finishedWords(more));
	assert.equal(finishedWords(run(more, countedDue(1)).workspace), "Done for now1 remembered. 1 more is due today.Back to AskBack to Review");
	assert.equal(finishedWords(run(more, countedDue(0)).workspace), "Done for today1 remembered. Next review Sunday, 4 questions.Back to AskBack to Review");

	const back = run(more, clicked(button(view(more), "Back to Review"))).workspace;
	button(view(back), "Start review");
});

test("until what is due has been counted again after the last answer, a finished review gives no old count or next review day", () => {
	assert.equal(finishedWords(finishedReview()), "Done for today1 remembered.Back to AskBack to Review");
});

test("a next question that arrives after the review was ended or restarted is dropped", () => {
	const { workspace, more } = afterFirstAnswer();
	const ended = run(workspace, { kind: "review", message: { kind: "end" } }).workspace;
	const late = run(ended, { kind: "review", message: { kind: "more", ticket: more, view: { shown: "more", className: given.hydrology, card: second, trouble: null } } });
	assert.equal(late.workspace.review.session, undefined);
	assert.deepEqual(late.requests, []);
});

const cellBiology: ReviewClass = { ...hydrology, name: given.cellBiology };

function toCellBiology(from: Workspace): Workspace {
	const both: Message = { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [hydrology, cellBiology] } } };
	return run(from, both, { kind: "pick", className: given.cellBiology }, { kind: "tab", tab: "review" }).workspace;
}

test("sidebar (approved design): a class you are not in shows how many questions are due, also in its spoken name, and nothing when none are or when you are in it", () => {
	const due = (now: Workspace): unknown[] => withClass(view(now), "class").map((each) => [only(withClass(each, "class-toggle")).attrs["aria-label"], ...withClass(each, "due").map((small) => [texts(small), small.attrs["aria-hidden"]])]);
	const home = run(loaded, { kind: "review", message: { kind: "overview", view: { shown: "overview", classes: [{ ...hydrology, due: 0 }, { ...cellBiology, due: 6 }] } } }).workspace;
	assert.deepEqual(due(home), [[undefined], [undefined], [`${given.cellBiology}, 6 due`, ["6 due", "true"]]]);
	assert.deepEqual(due(run(home, { kind: "pick", className: given.cellBiology }).workspace), [[undefined], [undefined], [undefined]]);
});

test("sidebar (approved design): the count is right after a review left halfway, also when the grade or a newly written question arrives once another class is open", () => {
	const dueRow = (now: Workspace): string[] => withClass(view(now), "due").map(texts);
	const counted: Request[] = [{ call: "reviewOverview" }];
	const asked = run(toCellBiology(onReview.workspace), { kind: "review", message: { kind: "begin", className: given.cellBiology } }).workspace;
	const begun = run(asked, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.cellBiology, cards: [first], total: 2, trouble: null } } });
	assert.deepEqual(begun.requests, counted, "the first question may have just been written, and is due");
	const checking = run(begun.workspace, { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
	const grade: Message = { kind: "review", message: { kind: "graded", ticket: 1, view: result(first, "remembered", 3) } };
	const leave: Message = { kind: "pick", className: given.hydrology };
	for (const order of [[grade, leave], [leave, grade]]) {
		const left = run(checking, ...order);
		assert.deepEqual(left.requests.filter((each) => each.call === "reviewOverview"), counted);
		assert.deepEqual(dueRow(left.workspace), ["2 due"]);
		assert.deepEqual(dueRow(run(left.workspace, overview(hydrology, { ...cellBiology, due: 1 })).workspace), ["1 due"]);
		const written = run(left.workspace, { kind: "review", message: { kind: "more", ticket: 1, view: { shown: "more", className: given.cellBiology, card: second, trouble: null } } });
		assert.deepEqual(written.requests, counted);
	}
});

test("Start review in a second class starts it while the first class's questions are still being written, and the first class's questions are there on the way back", () => {
	const writing = run(onReview.workspace, { kind: "review", message: { kind: "begin", className: given.hydrology } }).workspace;
	const there = toCellBiology(writing);
	const begun = run(there, clicked(button(view(there), "Start review")));
	assert.deepEqual(begun.requests, [{ call: "startReview", className: given.cellBiology, ticket: 2 }]);
	assert.equal(texts(only(withClass(view(begun.workspace), "waiting"))), "Waiting for the review in Hydrology to finish…");
	assert.deepEqual(run(begun.workspace, { kind: "review", message: { kind: "begin", className: given.cellBiology } }).requests, []);

	const late = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [first], total: 2, trouble: null } } });
	assert.equal(late.workspace.review.session, begun.workspace.review.session);
	assert.equal(texts(only(withClass(view(late.workspace), "waiting"))), "Writing questions from your pages…");
	const asking = run(late.workspace, { kind: "review", message: { kind: "started", ticket: 2, view: { shown: "started", className: given.cellBiology, cards: [second], total: 1, trouble: null } } }).workspace;
	assert.equal(asking.review.session?.className, given.cellBiology);
	assert.equal(texts(only(nodes(view(asking), (each) => each.tag === "h3"))), second.question);
	const back = run(asking, { kind: "reviewTab", className: given.hydrology }).workspace;
	assert.equal(texts(only(nodes(view(back), (each) => each.tag === "h3"))), first.question);
});

const typed = (answer: string): Message => ({ kind: "review", message: { kind: "typed", answer } });
const answerIn = (now: Workspace): string => texts(only(nodes(view(now), (each) => each.attrs["name"] === "answer")));

test("each class keeps its own review with the answer being typed, and a renamed or deleted class takes its own along", () => {
	const there = toCellBiology(run(started(onReview.workspace), typed("ground")).workspace);
	const begun = run(there, clicked(button(view(there), "Start review")));
	const asking = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: 2, view: { shown: "started", className: given.cellBiology, cards: [second], total: 1, trouble: null } } }, typed("fast")).workspace;
	const reviewIn = (now: Workspace, className: string): Workspace => run(now, { kind: "pick", className }, { kind: "tab", tab: "review" }).workspace;
	const back = reviewIn(asking, given.hydrology);
	assert.equal(answerIn(back), "ground");
	assert.equal(answerIn(reviewIn(back, given.cellBiology)), "fast");
	assert.deepEqual(run(back, { kind: "review", message: { kind: "answer", answer: "ground" } }).requests, [{ call: "checkReview", className: given.hydrology, question: first.id, passageId: first.passageId, answer: "ground", ticket: 1 }]);

	const renamed = run(asking, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name: "Rivers" } }).workspace;
	assert.equal(answerIn(reviewIn(renamed, "Rivers")), "ground");
	const removed = run(asking, { kind: "remove", target: { kind: "class", name: given.hydrology } });
	const id = removed.workspace.ticket;
	const gone = run(removed.workspace, { kind: "expired", id }, { kind: "removed", id, view: { shown: "done" } }).workspace;
	assert.deepEqual(gone.review.aside, []);
	assert.equal(answerIn(gone), "fast");
});

test("a second quiz in a class puts a half-typed answer aside, and it is back when that quiz ends", () => {
	const topic: QuizTopic = { title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 7, lastPage: 7 } };
	const begin: Message = { kind: "review", message: { kind: "begin", className: given.hydrology, topic } };
	const end: Message = { kind: "review", message: { kind: "end" } };
	const written: Message = { kind: "review", message: { kind: "started", ticket: 2, view: { shown: "started", className: given.hydrology, cards: [second], total: 1, trouble: null } } };
	const asking = started(onReview.workspace);
	assert.equal(answerIn(run(asking, typed("ground"), begin, written).workspace), "");
	assert.equal(answerIn(run(asking, typed("ground"), begin, written, end).workspace), "ground");
	assert.equal(run(asking, begin, written, end).workspace.review.session, undefined);
});

test("a question answered in a quiz is not asked again by the review the quiz put aside, and other questions keep their typed answer", () => {
	const topic: QuizTopic = { title: "Infiltration", scope: { file: "watershed-notes.pdf", firstPage: 7, lastPage: 7 } };
	const answeredInQuiz = (cards: ReviewCard[], asked: ReviewCard): Workspace => {
		const begun = run(onReview.workspace, { kind: "review", message: { kind: "begin", className: given.hydrology } }, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards, total: cards.length, trouble: null } } }, typed("ground")).workspace;
		const quiz = run(begun, { kind: "review", message: { kind: "begin", className: given.hydrology, topic } }, { kind: "review", message: { kind: "started", ticket: 2, view: { shown: "started", className: given.hydrology, cards: [asked], total: 1, trouble: null } } }, { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
		return run(quiz, { kind: "review", message: { kind: "graded", ticket: 2, view: result(asked, "remembered", 3) } }, { kind: "review", message: { kind: "end" } }).workspace;
	};
	const asksNow = (now: Workspace): string => texts(only(nodes(view(now), (each) => each.tag === "h3")));
	const current = answeredInQuiz([first, second], first);
	assert.deepEqual([asksNow(current), answerIn(current), current.review.session?.total], [second.question, "", 1]);
	const later = answeredInQuiz([first, second], second);
	assert.deepEqual([asksNow(later), answerIn(later), later.review.session?.total], [first.question, "ground", 1]);
	assert.equal(answeredInQuiz([first], first).review.session, undefined);
});

test("a finished review is still there after a look at another class that has its own", () => {
	const there = run(toCellBiology(started(onReview.workspace)), { kind: "review", message: { kind: "begin", className: given.cellBiology } }).workspace;
	const failed = run(there, { kind: "review", message: { kind: "started", ticket: 2, view: { shown: "problem", message: "Claude is busy." } } }).workspace;
	const back = run(failed, { kind: "pick", className: given.hydrology }, { kind: "pick", className: given.cellBiology }).workspace;
	assert.equal(back.review.session?.message, "Claude is busy.");
});

test("a finished review of another class is gone too once the day changes, and one being answered stays", () => {
	const ended = run(toCellBiology(started(onReview.workspace)), { kind: "review", message: { kind: "begin", className: given.cellBiology } }, { kind: "review", message: { kind: "started", ticket: 2, view: { shown: "started", className: given.cellBiology, cards: [], total: 0, trouble: null } } }, { kind: "pick", className: given.hydrology }).workspace;
	assert.deepEqual([ended.review.session?.phase, ended.review.aside.map((each) => each.phase)], ["asking", ["done"]]);
	const at = new Date(2026, 8, 21, 23, 0).getTime();
	const nextDay = run(ended, { kind: "clock", clock: { at, hour: 12 } }, { kind: "clock", clock: { at: at + 2 * 3_600_000, hour: 12 } }).workspace;
	assert.deepEqual([nextDay.review.session?.phase, nextDay.review.aside], ["asking", []]);
});

test("an answer still being checked when a class with its own review is opened is graded in its own class", () => {
	const there = toCellBiology(started(onReview.workspace));
	const begun = run(there, clicked(button(view(there), "Start review")), { kind: "review", message: { kind: "started", ticket: 2, view: { shown: "started", className: given.cellBiology, cards: [second], total: 1, trouble: null } } }, { kind: "reviewTab", className: given.hydrology }).workspace;
	const checking = run(begun, { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	const away = run(checking.workspace, { kind: "reviewTab", className: given.cellBiology }).workspace;
	const graded = run(away, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(first, "remembered", 3) } }).workspace;
	assert.deepEqual(withClass(view(graded), "feedback"), []);
	assert.equal(graded.review.session, away.review.session);
	const back = run(graded, { kind: "reviewTab", className: given.hydrology }).workspace;
	assert.match(texts(only(withClass(view(back), "feedback"))), /^Remembered/);
});

test("a class is not deleted while an answer in its review is being checked, from there or from another class, and is once the answer is graded", () => {
	const checking = run(started(onReview.workspace), { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	const remove: Message = { kind: "remove", target: { kind: "class", name: given.hydrology } };
	for (const from of [checking.workspace, toCellBiology(checking.workspace), run(toCellBiology(checking.workspace), { kind: "reviewTab", className: given.cellBiology }).workspace]) {
		const refused: Workspace = run(from, remove).workspace;
		assert.deepEqual(refused.pending, []);
		assert.equal(refused.toast?.text, "Wait for your answer in Hydrology to be checked, then try again.");
		const other = run(from, { kind: "remove", target: { kind: "class", name: given.cellBiology } }).workspace;
		assert.equal(other.pending.length, 1);
	}
	const graded = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(first, "remembered", 3) } }, remove).workspace;
	assert.equal(graded.pending.length, 1);
});

test("a class is not deleted while its review questions are being written, and is once they are there", () => {
	const writing = run(onReview.workspace, clicked(button(view(onReview.workspace), "Start review"))).workspace;
	assert.equal(writing.review.session?.phase, "starting");
	const remove: Message = { kind: "remove", target: { kind: "class", name: given.hydrology } };
	const refused = run(writing, remove).workspace;
	assert.deepEqual(refused.pending, []);
	assert.equal(refused.toast?.text, "Wait for the review questions in Hydrology to be written, or stop them, then try again.");
	assert.equal(run(started(onReview.workspace), remove).workspace.pending.length, 1);
});

test("Start review in a second class while an answer in the first is being checked says to wait, so the first class's grade is still shown", () => {
	const checking = run(started(onReview.workspace), { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	const there = toCellBiology(checking.workspace);
	const pressed = run(there, clicked(button(view(there), "Start review")));
	assert.deepEqual(pressed.requests.filter((each) => each.call !== "hold"), []);
	assert.equal(pressed.workspace.toast?.text, "Wait for your answer in Hydrology to be checked, then try again.");

	const graded = run(pressed.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(first, "remembered", 3) } }, { kind: "reviewTab", className: given.hydrology }).workspace;
	assert.match(texts(only(withClass(view(graded), "feedback"))), /^Remembered · back in 3 days/);
	const back = toCellBiology(graded);
	assert.deepEqual(run(back, clicked(button(view(back), "Start review"))).requests, [{ call: "startReview", className: given.cellBiology, ticket: 2 }]);
});

test("a class where nothing can be written says so in a plain sentence, never the writer's reason", () => {
	const begun = run(onReview.workspace, { kind: "review", message: { kind: "begin", className: given.hydrology } });
	const none = run(begun.workspace, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [], total: 0, trouble: "the reply was not one QUESTION line and one ANSWER line" } } });
	assert.match(texts(only(withClass(view(none.workspace), "done"))), /^Done for nowNo more questions could be written from your pages today\. 2 more are due today\.Back to Ask/);
	assert.doesNotMatch(texts(view(none.workspace)), /QUESTION line/);
});

const tomorrow: ReviewClass = { ...hydrology, due: 0, week: [], next: { date: "2026-12-19", label: "tomorrow", count: 4 } };

function overview(...classes: ReviewClass[]): Message {
	return { kind: "review", message: { kind: "overview", view: { shown: "overview", classes } } };
}

function nothingAsked(info: ReviewClass, trouble: string | null = null, topic?: QuizTopic): Workspace {
	const begin: Message = { kind: "review", message: { kind: "begin", className: given.hydrology, ...(topic === undefined ? {} : { topic }) } };
	return run(onReview.workspace, overview(info), begin, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [], total: 0, trouble } } }).workspace;
}

function answeredAll(): Workspace {
	const begin: Message = { kind: "review", message: { kind: "begin", className: given.hydrology } };
	const asking = run(onReview.workspace, begin, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [first], total: 1, trouble: null } } }).workspace;
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	return run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(first, "remembered", 3) } }, { kind: "review", message: { kind: "next" } }).workspace;
}

function doneWords(now: Workspace): string {
	return texts(only(withClass(view(now), "done")));
}

test("with every page already asked about, Review says All caught up and when the next review is, with no button that could bring nothing; a class with no questions still says there is nothing to review yet", () => {
	const start = run(onReview.workspace, overview(tomorrow)).workspace;
	assert.equal(texts(only(withClass(view(start), "rv-text"))), "All caught upThere is nothing left to write questions from. Next review tomorrow · 4 questions");
	assert.match(doneWords(nothingAsked(tomorrow)), /^All caught upNext review tomorrow · 4 questions\.Back to Ask/);
	assert.match(doneWords(nothingAsked({ ...tomorrow, next: null, topics: [{ documentId: "d-1c0a", file: "watershed-notes.pdf", pages: 12, questions: 0, strength: 0, due: 0, left: 0, week: [], next: null }] })), /^Nothing to review yetThere is nothing to review in this class yet\.Back to Ask/);
});

test("with nothing left due, a class whose pages gave no question, a topic and an answered review keep their own words, never All caught up", () => {
	assert.match(doneWords(nothingAsked(tomorrow, "the reply was not one QUESTION line and one ANSWER line")), /^Done for todayNo more questions could be written from your pages today\. Next review tomorrow, 4 questions\.Back to Ask/);
	assert.match(doneWords(nothingAsked(tomorrow, null, infiltration)), /^Nothing to ask hereNothing on Infiltration is due today, and no new question could be written from its pages\. Next review tomorrow, 4 questions\.Back to Ask/);
	assert.match(doneWords(run(answeredAll(), overview(tomorrow)).workspace), /^Done for today1 remembered\. Next review tomorrow, 4 questions\.Back to Ask/);
});

test("a review that could write no question yet offers to try again, and a shorter one says it can be tried again", () => {
	const begin: Message = { kind: "review", message: { kind: "begin", className: given.hydrology, topic: infiltration } };
	const none: Message = { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [], total: 0, trouble: "the reply was not one QUESTION line and one ANSWER line", again: true } } };
	const failed = run(onReview.workspace, overview(tomorrow), begin, none).workspace;
	assert.match(texts(view(failed)), /No question could be written from the pages Fathom tried\. Try again\./);
	assert.equal(failed.announcement, "No question could be written from the pages Fathom tried. Try again.");
	assert.deepEqual(run(failed, clicked(button(view(failed), "Try again"))).requests, [{ call: "startReview", className: given.hydrology, ticket: 2, scope: infiltration.scope }]);

	const target = { kind: "file", className: given.hydrology, id: "d-1c0a", filename: infiltration.scope.file } as const;
	const deleting = run(failed, { kind: "remove", target }).workspace;
	const [held] = deleting.pending;
	assert.ok(held !== undefined);
	assert.equal(run(deleting, { kind: "expired", id: held.id }, { kind: "removed", id: held.id, view: { shown: "done" } }).workspace.review.session, undefined);
	const whole = run(onReview.workspace, overview(tomorrow), { kind: "review", message: { kind: "begin", className: given.hydrology } }, none).workspace;
	const oneDue = run(whole, overview({ ...tomorrow, due: 1, minutes: 1, total: 1, totalMinutes: 1 })).workspace;
	assert.equal(texts(only(withClass(view(oneDue), "rv-text"))), "Today’s review1 question · about 1 minuteStart review");

	const more: Message = { kind: "review", message: { kind: "more", ticket: 1, view: { shown: "more", className: given.hydrology, card: null, trouble: "the question was empty or too long", again: true } } };
	const asking = run(onReview.workspace, { kind: "review", message: { kind: "begin", className: given.hydrology } }, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [first], total: 2, trouble: null } } }).workspace;
	const checking = run(asking, { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	const graded = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(first, "remembered", 3) } }, { kind: "review", message: { kind: "next" } }, more).workspace;
	assert.match(doneWords(graded), /1 remembered\..* No other question could be written from the pages Fathom tried this time\./);
	const signedOut = run({ ...checking.workspace, claude: { state: "signed-out" } }, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: result(first, "remembered", 3) } }, { kind: "review", message: { kind: "next" } }, more).workspace;
	assert.match(spoken(signedOut), /1 remembered\..* No other question could be written from the pages Fathom tried this time\./);
});

test("a topic with nothing to ask says so, a class with nothing to ask after an earlier review says done for today, and nothing to review yet only when no question was ever made", () => {
	const never: ReviewClass = { ...tomorrow, next: null, topics: [{ documentId: "d-1c0a", file: "watershed-notes.pdf", pages: 12, questions: 0, strength: 0, due: 0, left: 0, week: [], next: null }] };
	assert.match(doneWords(nothingAsked({ ...tomorrow, next: null }, "no question")), /^Done for todayNo more questions could be written from your pages today\. Nothing else is scheduled yet\.Back to Ask/);
	assert.match(doneWords(nothingAsked(hydrology, null, infiltration)), /^Nothing to ask hereNothing on Infiltration is due today, and no new question could be written from its pages\. 2 more are due today\.Back to Ask/);
	assert.match(doneWords(nothingAsked(never, "no question")), /^Nothing to review yetNo more questions could be written from your pages today\.Back to Ask/);
	assert.match(doneWords(nothingAsked(never, null, infiltration)), /^Nothing to review yetNothing on Infiltration is due today, and no new question could be written from its pages\.Back to Ask/);
});

test("a review that found nothing to ask closes once a question in its class is due, so Review offers it; a topic's result, an answered review and one just starting stay", () => {
	const oneDue: ReviewClass = { ...tomorrow, due: 1, minutes: 1, total: 1, totalMinutes: 1 };
	const added = run(nothingAsked(tomorrow), overview(oneDue)).workspace;
	assert.equal(texts(only(withClass(view(added), "rv-text"))), "Today’s review1 question · about 1 minuteStart review");
	assert.match(doneWords(run(nothingAsked(tomorrow), overview(tomorrow, { ...oneDue, name: "Another class" })).workspace), /^All caught up/);
	assert.match(doneWords(run(nothingAsked(tomorrow, null, infiltration), overview(oneDue)).workspace), /Nothing on Infiltration is due today/);
	assert.match(doneWords(run(answeredAll(), overview(oneDue)).workspace), /1 remembered\./);
	const starting = run(onReview.workspace, { kind: "review", message: { kind: "begin", className: given.hydrology } }).workspace;
	assert.equal(run(starting, overview(oneDue)).workspace.review.session, starting.review.session);
});

function at(day: number, hour: number, minute = 0): Message {
	return { kind: "clock", clock: { at: new Date(2026, 11, day, hour, minute).getTime(), hour } };
}

test("an app left open overnight asks again what is due when the day changes where the person is, and only then", (t) => {
	const zone = process.env["TZ"];
	t.after(() => {
		if (zone === undefined) {
			delete process.env["TZ"];
		} else {
			process.env["TZ"] = zone;
		}
	});
	process.env["TZ"] = "America/Chicago";
	const night = run(onReview.workspace, overview(tomorrow)).workspace;
	const late = run(night, at(18, 0, 5), at(18, 23, 59));
	assert.deepEqual(late.requests, []);
	const morning = run(late.workspace, at(19, 0, 0));
	assert.deepEqual(morning.requests, [{ call: "reviewOverview" }]);
	assert.deepEqual(run(morning.workspace, at(19, 0, 1)).requests, []);
	assert.deepEqual(run(night, at(18, 9), at(21, 10)).requests, [{ call: "reviewOverview" }]);
	assert.deepEqual(run(opening, at(18, 23, 59), at(19, 0, 0)).requests, []);
	assert.deepEqual(run(opening, { kind: "classes", view: { shown: "problem", message: "The library could not be opened." } }, at(18, 23, 59), at(19, 0, 0)).requests, []);
});

test("when the day changes, a review still being answered stays, and a finished one gives way to the new day's review", () => {
	const asking = run(started(onReview.workspace), at(18, 23, 59)).workspace;
	const still = run(asking, at(19, 0, 0));
	assert.equal(still.workspace.review.session, asking.review.session);

	const done = run(answeredAll(), at(18, 23, 59)).workspace;
	assert.match(doneWords(done), /^Done for today/);
	const morning = run(done, at(19, 0, 0));
	assert.deepEqual(morning.requests, [{ call: "reviewOverview" }]);
	assert.equal(texts(only(withClass(view(morning.workspace), "rv-text"))), "Today’s review2 questions · about 2 minutesStart review");
	assert.deepEqual(run(morning.workspace, at(19, 0, 1)).requests, []);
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

const signedOutWords = "Fathom couldn’t answer: Claude isn’t signed in on this Mac, or its sign-in has expired.";
const signedOutReply = { shown: "problem", message: signedOutWords, signedOut: true } as const;
const claudeReady: Message = { kind: "status", view: { shown: "ready", claude: { state: "ready", email: null, plan: null } } };
const signedInAgain: Message[] = [{ kind: "signIn" }, { kind: "signInEnded", end: "signed-in" }, claudeReady];
const signInButton = (now: Workspace): Node => only(nodes(view(now), (each) => "data-sign-in" in each.attrs));

function signInFirst(failed: Workspace, screen: string): Workspace {
	assert.deepEqual(withClass(view(failed), "banner"), [], "the banner offers the sign-in a second time");
	assert.ok(texts(only(withClass(view(failed), "review-screen"))).includes(signedOutWords));
	assert.deepEqual(run(failed, clicked(signInButton(failed))).requests, [{ call: "signIn" }], screen);
	assert.deepEqual(nodes(only(withClass(view(failed), "review-screen")), (each) => each.tag === "button" && texts(each).startsWith("Try again")), [], "Try again would fail again");
	const waiting = run(failed, { kind: "signIn" }).workspace;
	assert.deepEqual([texts(signInButton(waiting)), signInButton(waiting).attrs["disabled"], signInButton(waiting).click], ["Signing in…", "", undefined]);
	assert.equal(texts(signInButton(run(waiting, { kind: "signInEnded", end: "cancelled" }).workspace)), "Sign in to Claude");
	const back = run(failed, ...signedInAgain).workspace;
	assert.match(texts(signInButton(back)), /^Try again/);
	return back;
}

test("sign-in to Claude: a review, or a quiz, that cannot start because Claude is signed out offers Sign in to Claude, then Try again with the same topic", () => {
	const topic: QuizTopic = { title: "Base flow", scope: { file: first.file, firstPage: 3, lastPage: 3 } };
	for (const asked of [{}, { topic }] satisfies { topic?: QuizTopic }[]) {
		const begun: Workspace = run(onReview.workspace, claudeReady, { kind: "review", message: { kind: "begin", className: given.hydrology, ...asked } }).workspace;
		const failed = run(begun, { kind: "review", message: { kind: "started", ticket: begun.review.ticket, view: signedOutReply } }).workspace;
		const back = signInFirst(failed, "a review that did not start");
		assert.ok(button(view(back), "Close"));
		const again = run(back, clicked(signInButton(back)));
		assert.deepEqual(again.requests, [{ call: "startReview", className: given.hydrology, ticket: begun.review.ticket + 1, ...("topic" in asked ? { scope: topic.scope } : {}) }]);

		const other = run(begun, { kind: "review", message: { kind: "started", ticket: begun.review.ticket, view: { shown: "problem", message: "The library is busy." } } }).workspace;
		assert.deepEqual(clicked(button(view(other), "Try again")).kind, "review", "any other failure keeps Try again");
	}
});

test("sign-in to Claude: an answer that cannot be checked because Claude is signed out keeps its words and offers Sign in to Claude in Check's place, then Try again checks it", () => {
	const typed = run(started(onReview.workspace), claudeReady, { kind: "review", message: { kind: "typed", answer: "groundwater" } }).workspace;
	const checking = run(typed, { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
	const back = signInFirst(run(checking, { kind: "review", message: { kind: "graded", ticket: checking.review.ticket, view: signedOutReply } }).workspace, "an answer that was not checked");
	const form = only(withClass(view(back), "q-card"));
	assert.equal(texts(only(nodes(form, (each) => each.tag === "textarea"))), "groundwater");
	assert.equal(only(nodes(form, (each) => each.attrs["type"] === "submit")).attrs["data-sign-in"], "");
	assert.ok(form.submit);
	const again = run(back, form.submit({ answer: "groundwater" }));
	assert.deepEqual(again.requests, [{ call: "checkReview", className: given.hydrology, question: first.id, passageId: first.passageId, answer: "groundwater", ticket: checking.review.ticket }]);
	const other = run(again.workspace, { kind: "review", message: { kind: "graded", ticket: checking.review.ticket, view: { shown: "problem", message: "Claude is busy." } } }).workspace;
	assert.ok(button(view(other), "Check"), "a later failure of another kind still offers the sign-in");
});

test("sign-in to Claude: an answer whose check fails while another class's review is open offers Sign in to Claude on the way back, not in the other review", () => {
	const { ticket } = started(onReview.workspace).review;
	const there = toCellBiology(run(started(onReview.workspace), claudeReady).workspace);
	const begun = run(there, clicked(button(view(there), "Start review"))).workspace;
	const both = run(begun, { kind: "review", message: { kind: "started", ticket: begun.review.ticket, view: { shown: "started", className: given.cellBiology, cards: [second], total: 1, trouble: null } } }).workspace;
	const checking = run(both, { kind: "reviewTab", className: given.hydrology }, typed("groundwater"), { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
	const away = run(checking, { kind: "reviewTab", className: given.cellBiology }, { kind: "review", message: { kind: "graded", ticket, view: signedOutReply } }).workspace;
	assert.equal(away.review.session?.className, given.cellBiology);
	assert.ok(button(view(away), "Check"));
	const back = signInFirst(run(away, { kind: "reviewTab", className: given.hydrology }).workspace, "an answer that was not checked while away");
	assert.equal(answerIn(back), "groundwater");
});

test("sign-in to Claude: a review that ends early because Claude is signed out offers Sign in to Claude at its end, then Try again starts another", () => {
	const graded = afterFirstAnswer();
	const ended = run(graded.workspace, claudeReady, { kind: "review", message: { kind: "next" } }, { kind: "review", message: { kind: "more", ticket: graded.more, view: signedOutReply } }).workspace;
	const back = signInFirst(ended, "a review that ended early");
	assert.ok(texts(only(withClass(view(back), "done"))).startsWith("Done for today1 remembered."));
	assert.deepEqual(run(back, clicked(signInButton(back))).requests, [{ call: "startReview", className: given.hydrology, ticket: graded.workspace.review.ticket + 1 }]);

	const stillGraded = run(graded.workspace, claudeReady, { kind: "review", message: { kind: "more", ticket: graded.more, view: signedOutReply } }).workspace;
	assert.equal(nodes(view(stillGraded), (each) => "data-sign-in" in each.attrs).length, 0, "a result that is on screen is not covered by the sign-in");
	assert.equal(withClass(view(stillGraded), "banner").length, 1, "the banner says it meanwhile");
	assert.ok(signInButton(run(stillGraded, { kind: "review", message: { kind: "next" } }).workspace));
});

const banners = (now: Workspace): string[] => withClass(view(now), "banner").map(texts);

test("sign-in to Claude: only the Review that failed hides the banner: it is there on another tab, in another class and on Home, and stays hidden while the answer is checked again", () => {
	const typed = run(started(onReview.workspace), claudeReady).workspace;
	const checked = (from: Workspace, view: ReviewResultView): Workspace => {
		const checking = run(from, { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
		return run(checking, { kind: "review", message: { kind: "graded", ticket: checking.review.ticket, view } }).workspace;
	};
	const failed = checked(typed, signedOutReply);
	assert.deepEqual(banners(failed), []);
	for (const away of [{ kind: "tab", tab: "files" }, { kind: "tab", tab: "ask" }, { kind: "home" }, { kind: "reviewTab", className: given.cellBiology }] satisfies Message[]) {
		const left = run(failed, away).workspace;
		assert.ok(left.review.session, "the review is still there");
		assert.deepEqual(banners(left), ["Fathom can’t answer yet: Claude isn’t signed in on this Mac.Sign in to Claude"], JSON.stringify(away));
	}
	const again = run(failed, { kind: "review", message: { kind: "answer", answer: "groundwater" } }).workspace;
	assert.deepEqual(banners(again), [], "the banner flashes while the answer is checked again");
	assert.deepEqual(banners(checked(failed, signedOutReply)), []);
	const other = checked(failed, { shown: "problem", message: "Claude is busy." });
	assert.equal(banners(other).length, 1, "another failure offers no sign-in of its own");
	const unfinished = run(failed, { kind: "signIn" }, { kind: "signInEnded", end: "not-finished" }).workspace;
	assert.deepEqual(banners(unfinished), ["Fathom can’t answer yet: the sign-in to Claude didn’t finish."], "a second offer beside the one in Review");
	assert.deepEqual(banners(run(unfinished, { kind: "home" }).workspace), ["Fathom can’t answer yet: the sign-in to Claude didn’t finish.Try again"]);
});

test("screen reader: a Review question, quote and topic in Hebrew keep their own direction on the page, and the line holds them whole with no marks", () => {
	const title = "\u05d6\u05e8\u05d9\u05de\u05ea \u05d1\u05e1\u05d9\u05e1";
	const hebrew = { ...first, question: `${title}?` };
	const checking = run(onReview.workspace, { kind: "review", message: { kind: "begin", className: given.hydrology } }, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [hebrew], total: 1, trouble: null } } }, { kind: "review", message: { kind: "answer", answer: "groundwater" } });
	const reply = result(hebrew, "remembered", 3);
	assert.ok(reply.shown === "result");
	const graded = run(checking.workspace, { kind: "review", message: { kind: "graded", ticket: ticketOf(checking.requests), view: { ...reply, quote: title } } }).workspace;
	const question = only(nodes(view(graded), (each) => each.attrs["id"] === "review-question"));
	assert.deepEqual([question.attrs["dir"], only(withClass(view(graded), "quote")).attrs["dir"]], ["rtl", "rtl"]);
	assert.match(spoken(graded), new RegExp(`Your notes say: \u201c${title}\u201d`));

	const none = nothingAsked(tomorrow, null, { ...infiltration, title });
	const name = { tag: "bdi", attrs: { dir: "rtl" }, children: [title] };
	assert.deepEqual(only(withClass(only(withClass(view(none), "done")), "muted")).children, ["Nothing on ", name, " is due today, and no new question could be written from its pages. Next review tomorrow, 4 questions."]);
	assert.equal(spoken(none), `Nothing to ask here. Nothing on ${title} is due today, and no new question could be written from its pages. Next review tomorrow, 4 questions.`);
});

test("a Hebrew class is kept apart in what is said about an answer checked for it: stopped from elsewhere, a stop that was refused, and a grade that came late", () => {
	const name = "\u05ea\u05d5\u05e8\u05ea \u05d4\u05de\u05d9\u05dd";
	const apart = `\u2067${name}\u2069`;
	const { checking, ticket } = checkingAnswer();
	const renamed = run(checking, { kind: "renamed-class", name: given.hydrology, view: { shown: "renamed", name } }).workspace;
	const away = run(renamed, { kind: "review", message: { kind: "stopCheck" } }, { kind: "tab", tab: "ask" });
	const request = away.requests.find((each) => each.call === "stopReview");
	assert.ok(request !== undefined);
	assert.equal(run(away.workspace, { kind: "stopRefused", request }).workspace.toast?.text, `Fathom could not stop checking your answer in ${apart}. Press Stop checking to try again.`);
	assert.equal(gradedLate(away.workspace, ticket, { shown: "cancelled" }).workspace.toast?.text, `Stopped. Your answer in ${apart} was not checked.`);
	const ended = run(renamed, { kind: "review", message: { kind: "end" } }).workspace;
	const grade = result(first, "remembered", 3);
	assert.ok(grade.shown === "result");
	assert.equal(gradedLate(ended, ticket, { ...grade, className: name }).workspace.toast?.text, `Your last answer in ${apart} was already checked: remembered, back in 3 days.`);
});

const notesTopic: ReviewTopic = { documentId: "d-1c0a", file: "watershed-notes.pdf", pages: 12, questions: 3, strength: 2, due: 0, left: 6, week: [], next: null };
const slidesTopic: ReviewTopic = { documentId: "d-9f42", file: "groundwater-week-5.pptx", pages: 18, questions: 0, strength: 0, due: 0, left: 6, week: [], next: null };
const halfCovered: ReviewClass = { ...tomorrow, topics: [notesTopic, slidesTopic] };
const fileRows = (now: Workspace): Node[] => withClass(only(withClass(view(now), "review-screen")), "topic");
const startWords = (info: ReviewClass): string => texts(only(withClass(view(run(onReview.workspace, overview(info)).workspace), "rv-text")));

test("the start of Review says how many files have questions so far, what its button brings, and All caught up only with nothing due and nothing left to write", () => {
	assert.equal(startWords(halfCovered), "Nothing due today1 of 2 files has questions so far. Next review tomorrow \u00b7 4 questionsNew questions");
	assert.equal(startWords({ ...halfCovered, topics: [notesTopic, { ...slidesTopic, questions: 1 }] }), "Nothing due todayAll 2 files have questions, but some parts have none yet. Next review tomorrow \u00b7 4 questionsNew questions");
	assert.equal(startWords({ ...halfCovered, due: 2 }), "Today\u2019s review2 questions \u00b7 about 2 minutes. 1 of 2 files has questions so far.Start review");
	assert.equal(startWords({ ...halfCovered, topics: [{ ...notesTopic, left: 0 }, { ...slidesTopic, left: 0 }] }), "All caught upThere is nothing left to write questions from. Next review tomorrow \u00b7 4 questions");
	assert.match(startWords({ ...halfCovered, next: null, topics: [{ ...notesTopic, questions: 0 }, slidesTopic] }), /^ReviewFathom writes questions .*Start review$/);
	const start = run(onReview.workspace, overview(halfCovered)).workspace;
	assert.deepEqual(run(start, clicked(button(view(start), "New questions"))).requests, [{ call: "startReview", className: given.hydrology, ticket: 1 }]);
});

test("the end of a round says how many files have questions so far, and Done for now while there are pages left to ask about", () => {
	const ended = run(answeredAll(), overview(halfCovered)).workspace;
	assert.match(doneWords(ended), /^Done for now1 remembered\. 1 of 2 files has questions so far\. Next review tomorrow, 4 questions\.Back to Ask/);
	assert.match(doneWords(run(answeredAll(), overview({ ...halfCovered, due: 3 })).workspace), /^Done for now1 remembered\. 3 more are due today\.Back to Ask/);
});

test("a file's row starts a review of that file alone, and its name says how it stands", () => {
	const start = run(onReview.workspace, overview({ ...halfCovered, topics: [{ ...notesTopic, due: 2 }, slidesTopic, { ...notesTopic, documentId: "d-3", left: 0 }, { ...slidesTopic, documentId: "d-4", left: 0 }] })).workspace;
	const rows = fileRows(start);
	assert.deepEqual(rows.map((row) => [row.tag, row.attrs["aria-label"]]), [
		["button", "Review watershed-notes.pdf, 3 questions, 2 due, strength 2 of 5"],
		["button", "Review groundwater-week-5.pptx, no questions yet"],
		["li", undefined],
		["li", undefined],
	]);
	assert.deepEqual(rows.slice(2).map((row) => [texts(row), row.click, withClass(row, "icon").length]), [["watershed-notes.pdf3 questions, nothing left today", undefined, 0], ["groundwater-week-5.pptxNothing to ask about", undefined, 0]]);
	const row = rows[1];
	assert.ok(row !== undefined);
	const begun = run(start, clicked(row));
	assert.deepEqual(begun.requests, [{ call: "startReview", className: given.hydrology, ticket: 1, scope: { file: "groundwater-week-5.pptx", documentId: "d-9f42", firstPage: 1, lastPage: 18 } }]);
});

function reviewedFile(...after: Message[]): Workspace {
	const start = run(onReview.workspace, overview(halfCovered)).workspace;
	const [row] = fileRows(start);
	assert.ok(row !== undefined);
	const asked = run(start, clicked(row), { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [{ ...first, documentId: "d-1c0a" }], total: 1, trouble: null } } });
	return run(asked.workspace, { kind: "review", message: { kind: "answer", answer: "groundwater" } }, { kind: "review", message: { kind: "graded", ticket: 1, view: result(first, "remembered", 3) } }, ...after, { kind: "review", message: { kind: "next" } }).workspace;
}

test("the end of a file's review says whether the file has more to ask, names it as it is called now, and is said once", () => {
	const more = reviewedFile(overview({ ...halfCovered }, { ...halfCovered, name: "Other" }));
	const words = "1 remembered. Some parts of watershed-notes.pdf have no questions yet. Next review tomorrow, 4 questions.";
	assert.match(doneWords(more), new RegExp(`^Done for now${words.replaceAll(".", "\\.")}`));
	assert.equal(spoken(more), `Done for now. ${words}`);
	const all = { ...halfCovered, topics: [{ ...notesTopic, left: 0 }, slidesTopic] };
	assert.match(doneWords(reviewedFile(overview(all))), /^Done for now1 remembered\. That is all on watershed-notes\.pdf for today\. Next review tomorrow/);
	const renamed: Message = { kind: "renamed-file", className: given.hydrology, id: "d-1c0a", view: { shown: "renamed", name: "Lecture 5.pdf" } };
	assert.match(doneWords(reviewedFile(renamed, overview(all))), /That is all on Lecture 5\.pdf for today\./);
});

test("a file with nothing left to ask says so plainly, and never that the whole class has nothing left", () => {
	const start = run(onReview.workspace, overview({ ...halfCovered, topics: [{ ...notesTopic, left: 0 }, slidesTopic] })).workspace;
	const ask: Message = { kind: "reviewFile", id: "d-1c0a" };
	const none = run(start, ask, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [], total: 0, trouble: null } } }).workspace;
	assert.match(doneWords(none), /^Nothing to ask hereNothing on watershed-notes\.pdf is due today, and no new question could be written from its pages\. Next review tomorrow/);

	const shorter = run(start, ask, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [{ ...first, documentId: "d-1c0a" }], total: 2, trouble: null } } }, { kind: "review", message: { kind: "answer", answer: "groundwater" } }, { kind: "review", message: { kind: "graded", ticket: 1, view: result(first, "remembered", 3) } }, overview(halfCovered), { kind: "review", message: { kind: "next" } }, { kind: "review", message: { kind: "more", ticket: 1, view: { shown: "more", className: given.hydrology, card: null, trouble: "no question" } } }).workspace;
	assert.match(doneWords(shorter), /^Done for now1 remembered\. Next review tomorrow, 4 questions\. No more questions could be written on watershed-notes\.pdf today\./);
});

test("a file being deleted has no row in Review and is not counted, and Undo brings it back", () => {
	const start = run(onReview.workspace, overview(halfCovered)).workspace;
	const deleting = run(start, { kind: "remove", target: { kind: "file", className: given.hydrology, id: "d-9f42", filename: "groundwater-week-5.pptx" } }).workspace;
	assert.equal(fileRows(deleting).length, 1);
	assert.match(texts(only(withClass(view(deleting), "rv-text"))), /Some parts of your file have no questions yet\./);
	assert.equal(fileRows(run(deleting, { kind: "undo" }).workspace).length, 2);
});

test("Review this file in a file's menu starts its review, goes back to one put aside with its typed answer, and waits while a review starts", () => {
	const target = { kind: "file", className: given.hydrology, id: "d-1c0a", filename: "watershed-notes.pdf" } as const;
	const menu = run(withOverview, { kind: "pick", className: given.hydrology }, { kind: "tab", tab: "files" }, { kind: "menu", target, x: 0, y: 0 }).workspace;
	const item = (now: Workspace): Node => button(only(withClass(view(now), "popup")), "Review this file");
	const begun = run(menu, clicked(item(menu)));
	assert.deepEqual(begun.requests, [{ call: "reviewOverview" }, { call: "startReview", className: given.hydrology, ticket: 1, scope: { file: "watershed-notes.pdf", documentId: "d-1c0a", firstPage: 1, lastPage: 12 } }]);
	assert.deepEqual([begun.workspace.tab, begun.workspace.menu], ["review", undefined]);
	const again = run(begun.workspace, { kind: "tab", tab: "files" }, { kind: "menu", target, x: 0, y: 0 }).workspace;
	assert.equal(item(again).attrs["disabled"], "");
	const typing = run(again, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [{ ...first, documentId: "d-1c0a" }], total: 1, trouble: null } } }, { kind: "review", message: { kind: "typed", answer: "ground" } }).workspace;
	const other = run(typing, { kind: "reviewFile", id: "d-9f42" }, { kind: "review", message: { kind: "started", ticket: 2, view: { shown: "started", className: given.hydrology, cards: [{ ...second, documentId: "d-9f42" }], total: 1, trouble: null } } }).workspace;
	assert.equal(other.review.session?.topic?.scope.documentId, "d-9f42");
	const back = run(other, { kind: "reviewFile", id: "d-1c0a" });
	assert.deepEqual(back.requests, [{ call: "reviewOverview" }]);
	assert.equal(back.workspace.review.session?.typed, "ground");
});

test("a file that can never have a question is left out of the count, and a class of only such files is told so with no button", () => {
	const short = { ...slidesTopic, left: 0 };
	assert.match(startWords({ ...halfCovered, topics: [notesTopic, short] }), /^Nothing due todaySome parts of your file have no questions yet\./);
	const third = { ...slidesTopic, documentId: "d-3" };
	assert.match(startWords({ ...halfCovered, topics: [notesTopic, third, short] }), /1 of 2 files has questions so far\./);
	assert.match(doneWords(run(answeredAll(), overview({ ...halfCovered, topics: [notesTopic, third, short] })).workspace), /1 of 2 files has questions so far\./);
	assert.equal(startWords({ ...halfCovered, next: null, topics: [short] }), "Nothing to review yetFathom found nothing in this class\u2019s files to write questions from.");
});

test("while a file is being deleted its questions are in none of Review's numbers, and Undo puts them back", () => {
	const leaving: ReviewTopic = { ...slidesTopic, questions: 4, due: 3, left: 6, week: [3, 1, 0], next: { date: "2026-12-19", label: "tomorrow", count: 1 } };
	const staying: ReviewTopic = { ...notesTopic, questions: 4, due: 1, left: 2, week: [1, 0, 2], next: { date: "2026-12-20", label: "Sunday", count: 2 } };
	const info: ReviewClass = { ...hydrology, due: 4, minutes: 3, total: 6, totalMinutes: 5, week: hydrology.week.map((day, at) => ({ ...day, count: [4, 1, 2][at] ?? 0 })), next: { date: "2026-12-19", label: "tomorrow", count: 1 }, topics: [staying, leaving] };
	const target = { kind: "file", className: given.hydrology, id: "d-9f42", filename: "groundwater-week-5.pptx" } as const;
	const numbers = (now: Workspace): unknown[] => {
		const [there, home] = [view(now), view(run(now, { kind: "home" }).workspace)];
		return [texts(only(withClass(there, "rv-ring"))), texts(only(withClass(there, "rv-text"))), withClass(there, "day").map(texts), nodes(there, (each) => each.attrs["role"] === "tab").map((tab) => tab.attrs["aria-label"])[1], texts(only(withClass(home, "due-today")))];
	};
	const start = run(onReview.workspace, overview(info)).workspace;
	const before = numbers(start);
	const deleting = run(start, { kind: "remove", target }).workspace;
	assert.deepEqual(numbers(deleting), [
		"1due",
		"Today\u2019s review1 due and 2 new questions \u00b7 about 2 minutes. Some parts of your file have no questions yet.Start review",
		["1Today", "0Sat", "2Sun"],
		"Review, 1 due",
		"1 question due todayReview",
	]);
	assert.deepEqual(numbers(run(deleting, { kind: "undo" }).workspace), before);
	const ended = run(answeredAll(), { kind: "remove", target }, overview({ ...info, topics: [{ ...staying, due: 0 }, leaving] })).workspace;
	assert.match(doneWords(ended), /^Done for now1 remembered\. Some parts of your file have no questions yet\. Next review Sunday, 2 questions\./);
});

test("the end card of a file's round offers another round of that file while it has more, and only then", () => {
	const more = reviewedFile(overview({ ...halfCovered }));
	assert.deepEqual(run(more, clicked(button(view(more), "Another round on this file"))).requests, [{ call: "startReview", className: given.hydrology, ticket: 2, scope: { file: "watershed-notes.pdf", documentId: "d-1c0a", firstPage: 1, lastPage: 12 } }]);
	const offers = (now: Workspace): number => nodes(view(now), (each) => each.tag === "button" && texts(each).startsWith("Another round")).length;
	assert.equal(offers(reviewedFile(overview({ ...halfCovered, topics: [{ ...notesTopic, left: 0 }, slidesTopic] }))), 0);
	assert.equal(offers(run(answeredAll(), overview(halfCovered)).workspace), 0);
});

test("a file's round cut short says why once, and does not also say that parts have no questions", () => {
	const begin: Message = { kind: "reviewFile", id: "d-1c0a" };
	const cut = run(run(onReview.workspace, overview(halfCovered)).workspace, begin, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [{ ...first, documentId: "d-1c0a" }], total: 2, trouble: null } } }, { kind: "review", message: { kind: "answer", answer: "groundwater" } }, { kind: "review", message: { kind: "graded", ticket: 1, view: result(first, "remembered", 3) } }, overview({ ...halfCovered }), { kind: "review", message: { kind: "next" } }, { kind: "review", message: { kind: "more", ticket: 1, view: { shown: "more", className: given.hydrology, card: null, trouble: "no question", again: true } } }).workspace;
	assert.match(doneWords(cut), /^Done for now1 remembered\. Next review tomorrow, 4 questions\. No other question could be written from the pages Fathom tried this time\.Back to AskAnother round on this file/);
});

function reviewOfFiles(...topics: ReviewTopic[]): ReviewClass {
	return { ...hydrology, due: 9, minutes: 5, total: 6, totalMinutes: 5, topics: [...topics, { ...slidesTopic, questions: 9, due: 9, week: [9, 9, 9], next: { date: "2026-12-19", label: "tomorrow", count: 9 } }] };
}

const slides = { kind: "file", className: given.hydrology, id: "d-9f42", filename: "groundwater-week-5.pptx" } as const;

function removedSlides(from: Workspace, ...after: Message[]): Workspace {
	const deleting = run(from, { kind: "remove", target: slides }).workspace;
	const [held] = deleting.pending;
	assert.ok(held !== undefined);
	return run(deleting, { kind: "expired", id: held.id }, { kind: "removed", id: held.id, view: { shown: "done" } }, ...after).workspace;
}

test("a file that has been deleted stays out of Review and its numbers before the helper has counted again", () => {
	const staying: ReviewTopic = { ...notesTopic, due: 1, left: 2, week: [1, 0, 2], next: { date: "2026-12-20", label: "Sunday", count: 2 } };
	const gone = removedSlides(run(onReview.workspace, overview(reviewOfFiles(staying))).workspace);
	assert.deepEqual(gone.pending, []);
	assert.deepEqual(fileRows(gone).map((row) => row.attrs["data-review"]), ["d-1c0a"]);
	assert.match(texts(only(withClass(view(gone), "rv-text"))), /1 due and 2 new questions \u00b7 about 2 minutes\./);
	assert.deepEqual(withClass(view(gone), "day").map(texts), ["1Today", "0Sat", "2Sun"]);

	const ended = removedSlides(run(answeredAll(), overview(reviewOfFiles(staying))).workspace);
	assert.match(doneWords(ended), /^Done for now1 remembered\. 1 more is due today\./);
});

test("a file deleted between a grade and the next count leaves the end card without numbers from before the grade", () => {
	const start = run(onReview.workspace, overview(reviewOfFiles({ ...notesTopic, due: 1 }))).workspace;
	const asking = run(start, { kind: "review", message: { kind: "begin", className: given.hydrology } }, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: [{ ...first, documentId: "d-1c0a" }], total: 1, trouble: null } } }, { kind: "review", message: { kind: "answer", answer: "groundwater" } }, { kind: "review", message: { kind: "graded", ticket: 1, view: result(first, "remembered", 3) } }).workspace;
	const ended = removedSlides(asking, { kind: "review", message: { kind: "next" } });
	assert.equal(texts(only(withClass(only(withClass(view(ended), "done")), "muted"))), "1 remembered.");
	const counted = run(ended, overview({ ...halfCovered, topics: [notesTopic] })).workspace;
	assert.match(doneWords(counted), /Next review tomorrow, 4 questions\./);
});

test("the numbers without a deleted file: six questions at most with their minutes, and the soonest next review with every file's questions of that day", () => {
	const start = (...topics: ReviewTopic[]): string => texts(only(withClass(view(run(onReview.workspace, overview(reviewOfFiles(...topics)), { kind: "remove", target: slides }).workspace), "rv-text")));
	const other = { ...notesTopic, documentId: "d-3" };
	assert.match(start({ ...notesTopic, due: 2, left: 6 }, { ...other, left: 6 }), /^Today\u2019s review2 due and 4 new questions \u00b7 about 5 minutes\./);
	assert.match(start({ ...notesTopic, due: 5 }, { ...other, due: 4 }), /^Today\u2019s review6 of the 9 questions due \u00b7 about 5 minutes\./);
	assert.match(start({ ...notesTopic, due: 3, left: 0 }), /^Today\u2019s review3 questions \u00b7 about 2 minutes/);
	const signedOut = run(onReview.workspace, overview(reviewOfFiles({ ...notesTopic, due: 2, left: 6 })), { kind: "remove", target: slides }).workspace;
	assert.match(texts(only(withClass(view({ ...signedOut, claude: { state: "signed-out" } }), "rv-text"))), /^Today\u2019s review2 questions \u00b7 about 2 minutes\./);
	const sunday = { date: "2026-12-20", label: "Sunday", count: 2 };
	const later = { date: "2027-01-02", label: "in 15 days", count: 7 };
	assert.match(start({ ...notesTopic, next: later }, { ...other, next: sunday }, { ...other, documentId: "d-4", next: { ...sunday, count: 3 } }), /Next review Sunday \u00b7 5 questions/);
});

test("another round is offered only from a fresh count, after a question on a whole file, with more due or left and Claude signed in", () => {
	const offers = (now: Workspace): boolean => nodes(view(now), (each) => each.tag === "button" && texts(each) === "Another round on this file").length === 1;
	const withNotes = (notes: Partial<ReviewTopic>): Message => overview({ ...halfCovered, topics: [{ ...notesTopic, ...notes }, slidesTopic] });
	assert.equal(offers(reviewedFile()), false, "before the helper has counted again");
	assert.equal(offers(reviewedFile(withNotes({ due: 1, left: 0 }))), true, "due, and none left to write");
	assert.equal(offers(reviewedFile(withNotes({ due: 0, left: 1 }))), true);
	assert.equal(offers(reviewedFile(withNotes({ due: 0, left: 0 }))), false);

	const begun = (topic: QuizTopic, total: number): Workspace => run(onReview.workspace, overview(halfCovered), { kind: "review", message: { kind: "begin", className: given.hydrology, topic } }, { kind: "review", message: { kind: "started", ticket: 1, view: { shown: "started", className: given.hydrology, cards: total === 0 ? [] : [{ ...first, documentId: "d-1c0a" }], total, trouble: null } } }).workspace;
	const answered = (from: Workspace, ...after: Message[]): Workspace => run(from, { kind: "review", message: { kind: "answer", answer: "groundwater" } }, { kind: "review", message: { kind: "graded", ticket: 1, view: result(first, "remembered", 3) } }, withNotes({}), { kind: "review", message: { kind: "next" } }, ...after).workspace;
	const notes: QuizTopic = { scope: { file: "watershed-notes.pdf", documentId: "d-1c0a", firstPage: 1, lastPage: 12 } };
	const more = (reply: ReviewMoreView): Message => ({ kind: "review", message: { kind: "more", ticket: 1, view: reply } });
	assert.equal(offers(answered(begun(notes, 1))), true);
	assert.equal(offers(run(begun(notes, 0), withNotes({})).workspace), false, "no question was asked");
	assert.equal(offers(answered(begun({ ...notes, title: "Watershed basics" }, 1))), false, "a quiz from the Map");
	assert.equal(offers(answered(begun(notes, 2), more({ shown: "more", className: given.hydrology, card: null, trouble: "no question" }))), false, "nothing more could be written");
	const signedOut = answered(begun(notes, 2), more(signedOutReply));
	assert.equal(offers(signedOut), false, "signed out");
	assert.equal(signedOut.review.session?.phase, "done");
});

test("the end of a file's round says how many more of the file are due, unless they are all that is due in the class", () => {
	const ended = (due: number, ofFile: number): string => doneWords(reviewedFile(overview({ ...halfCovered, due, topics: [{ ...notesTopic, due: ofFile }, slidesTopic] })));
	assert.match(ended(5, 2), /^Done for now1 remembered\. 2 more on watershed-notes\.pdf are due today\. 5 more are due today\.Back/);
	assert.match(ended(5, 1), /1 remembered\. 1 more on watershed-notes\.pdf is due today\. 5 more/);
	assert.match(ended(2, 2), /^Done for now1 remembered\. 2 more are due today\.Back/);
});
