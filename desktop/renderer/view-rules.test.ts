import assert from "node:assert/strict";
import { test } from "node:test";
import type { Citation, GuideHint, ReviewCard, ReviewClass, SavedReply } from "./contract.ts";
import * as given from "./fixtures/study.ts";
import type { ReviewMessage } from "./review.ts";
import { signedOutBanner, signInUnfinished, signInWaiting, view } from "./view.ts";
import type { Node } from "./view.ts";
import { opening, update } from "./workspace.ts";
import type { Message, SourceReply, Target, Workspace } from "./workspace.ts";

function run(start: Workspace, ...messages: Message[]): Workspace {
	return messages.reduce((now, message) => update(now, message).workspace, start);
}

function all(node: Node): Node[] {
	return [node, ...node.children.flatMap((child) => (typeof child === "string" ? [] : all(child)))];
}

function read(node: Node): Node[] {
	return node.attrs["aria-hidden"] === "true" ? [] : [node, ...node.children.flatMap((child) => (typeof child === "string" ? [] : read(child)))];
}

function words(node: Node): string {
	return node.children.map((child) => (typeof child === "string" ? child : child.tag === "svg" || child.attrs["aria-hidden"] === "true" ? "" : words(child))).join("");
}

function withRole(now: Workspace, role: string): string[] {
	return all(view(now)).filter((node) => node.attrs["role"] === role).map(words);
}

function liveWords(node: Node): string[] {
	if (node.attrs["aria-hidden"] === "true" || "inert" in node.attrs) {
		return [];
	}
	const live = ["alert", "status"].includes(node.attrs["role"] ?? "") || node.attrs["aria-live"] !== undefined;
	return live ? [words(node)] : node.children.flatMap((child) => (typeof child === "string" ? [] : liveWords(child)));
}

function saidOnce(now: Workspace, what: string, expected: string): void {
	const said = liveWords(view(now));
	assert.equal(said.join("\n").split(expected).length - 1, 1, `${what} says "${expected}" once: ${JSON.stringify(said)}`);
}

function nameOf(node: Node): string {
	return node.attrs["aria-label"] ?? words(node);
}

function buttons(now: Workspace, name: string): [Node, ...Node[]] {
	const [first, ...others] = all(view(now)).filter((node) => node.tag === "button" && nameOf(node) === name);
	assert.ok(first !== undefined, `there is no button named ${name}`);
	return [first, ...others];
}

function button(now: Workspace, name: string): Node {
	return buttons(now, name)[0];
}

function off(now: Workspace, name: string): boolean {
	const [first, ...others] = buttons(now, name).map((node) => "disabled" in node.attrs);
	assert.ok(first !== undefined && others.every((each) => each === first), `only some buttons named ${name} are disabled`);
	return first;
}

const review = (message: ReviewMessage): Message => ({ kind: "review", message });

const className = given.hydrology;
const loaded = run(opening, { kind: "clock", clock: { at: Date.parse("2026-12-17T09:00:00Z"), hour: 9 } }, { kind: "classes", view: given.library });
const inHydrology = run(loaded, { kind: "pick", className });
const launched = run(inHydrology, { kind: "launch" });
const chatsListed = run(launched, { kind: "listed", className, ticket: launched.lists[className]?.newest ?? 0, view: given.hydrologyConversations });
const asking = run(chatsListed, { kind: "ask", question: "What is base flow?" });

function answered(reply: SavedReply): Workspace {
	return run(asking, { kind: "asked", view: given.answered(reply) });
}

const groundedAnswer = answered(given.grounded);
const example = answered(given.solvedExample);
const practice = run(example, { kind: "practice", reply: 0 }, { kind: "asked", view: given.answered(given.practiceProblem) });
const tryingPractice = run(practice, { kind: "workOut", reply: 1 });

const hint: GuideHint = { shown: "hint", className, notice: null, hint: "Look at what feeds the stream [1].", citations: [given.notesPage3], question: "What feeds it between storms?", choices: ["Rain", "Groundwater"] };
const guiding = run(chatsListed, { kind: "guideStart", question: "Why does a river keep running?" }, { kind: "guided", view: hint });
const askedForHint = run(guiding, { kind: "say", text: "Rain" });
const guidedTwice = run(askedForHint, { kind: "guided", view: hint });

const card: ReviewCard = { id: 21, question: "Infiltration is water soaking into the _____.", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 6, passageId: "p-0-1-6" };
const reviewClass: ReviewClass = {
	name: className,
	due: 2,
	minutes: 1,
	total: 5,
	totalMinutes: 3,
	daily: 20,
	week: [{ date: "2026-12-17", label: "Thu", count: 2 }, { date: "2026-12-18", label: "Fri", count: 1 }],
	next: null,
	topics: [{ file: "watershed-notes.pdf", strength: 2, questions: 4 }],
};
const reviewHome = run(inHydrology, { kind: "tab", tab: "review" }, review({ kind: "overview", view: { shown: "overview", classes: [reviewClass] } }));
const startingReview = run(reviewHome, review({ kind: "begin", className }));
const ticket = startingReview.review.session?.ticket ?? 0;
const inReview = run(startingReview, review({ kind: "started", ticket, view: { shown: "started", className, cards: [card], total: 2, trouble: null } }));
const checkingReview = run(inReview, review({ kind: "answer", answer: "soil" }));
const gradedReview = run(checkingReview, review({ kind: "graded", ticket, view: { shown: "result", className, question: card.id, outcome: "missed", quote: "Water soaks into the soil.", file: card.file, unit: card.unit, pageOrSlide: card.pageOrSlide, passageId: card.passageId, days: 1 } }));
const writingNext = run(gradedReview, review({ kind: "next" }));

const readingSource = run(groundedAnswer, { kind: "open", reply: 0, citation: given.notesPage3 });
const sourceOpen = run(readingSource, { kind: "source", view: given.page3 });
const picturedSource = run(readingSource, { kind: "source", view: given.page3Pictured });
const lastPage = run(picturedSource, ...Array.from({ length: 9 }, (): Message => ({ kind: "stepPage", by: 1 })));
const openingFile = run(inHydrology, { kind: "tab", tab: "files" }, { kind: "open-file", id: "d-1c0a", page: 1 });
const fileOpen = run(openingFile, { kind: "paged", ticket: openingFile.viewing?.ticket ?? 0, view: { shown: "page", className, id: "d-1c0a", file: "watershed-notes.pdf", unit: "page", pageOrSlide: 1, pageCount: 12, text: "Watershed notes" } });
const mapOpen = run(inHydrology, { kind: "tab", tab: "map" });
const mapped = run(mapOpen, { kind: "mapped", className, ticket: mapOpen.maps[className]?.newest ?? 0, view: given.hydrologyMap });
const topicOpen = run(mapped, { kind: "topic", id: "0-2" });

const onFiles = run(inHydrology, { kind: "tab", tab: "files" });
const choosingFiles = run(onFiles, { kind: "add" });
const addingFiles = run(choosingFiles, { kind: "chose", paths: ["/a/rivers-lab.pdf", "/a/field-photos.pptx"] }, ...given.mixedImport.map((progress): Message => ({ kind: "progress", progress })));
const filesAdded = run(addingFiles, ...given.mixedImportEnds.map((progress): Message => ({ kind: "progress", progress })), { kind: "imported", view: given.mixedImportDone });

const chatTarget: Target = { kind: "chat", className, conversation: 1 };
const classTarget: Target = { kind: "class", name: className };
const fileTarget: Target = { kind: "file", className, id: "d-1c0a", filename: "watershed-notes.pdf" };
const menuOn = (now: Workspace, target: Target): Workspace => run(now, { kind: "menu", target, x: 10, y: 10 });

const signedOut = run(inHydrology, { kind: "status", view: { shown: "ready", claude: { state: "signed-out" } } });
const signingIn = run(signedOut, { kind: "signIn" });
const micOn = run(inHydrology, { kind: "listen" }, { kind: "heard", heard: { heard: "listening" } });

const screens: Readonly<Record<string, Workspace>> = {
	"before the library opens": opening,
	"Home": run(chatsListed, { kind: "home" }),
	"New class": run(loaded, { kind: "making", open: true }),
	"a class with no files": run(loaded, { kind: "pick", className: "Medieval Trade" }),
	"a new chat": chatsListed,
	"a hidden sidebar": run(chatsListed, { kind: "sidebar" }),
	"an answer with its sources": run(groundedAnswer, { kind: "sources", reply: 0 }),
	"a partly answered question": run(answered(given.partial), { kind: "gaps", reply: 0 }),
	"a question with no answer": answered(given.refusal),
	"an unchecked answer": answered(given.flagged),
	"a worked example": example,
	"a practice problem": tryingPractice,
	"Guide me": guidedTwice,
	"Guide me in free response": run(guidedTwice, { kind: "guideHow", how: "write" }),
	"the mode menu": run(inHydrology, { kind: "modes", open: true }),
	"the plus menu": run(inHydrology, { kind: "adding", open: "menu" }),
	"the file picker": run(inHydrology, { kind: "adding", open: "files" }, { kind: "aim", className, id: "d-1c0a" }),
	"the microphone": micOn,
	"a source": sourceOpen,
	"a source with its picture": picturedSource,
	"a file": fileOpen,
	"the Files tab": onFiles,
	"files being added": addingFiles,
	"files added": filesAdded,
	"the map": mapped,
	"a topic": topicOpen,
	"Review's first screen": reviewHome,
	"a Review question": inReview,
	"a graded Review question": gradedReview,
	"Search": run(chatsListed, { kind: "search", open: true }),
	"a chat's menu": menuOn(chatsListed, chatTarget),
	"moving a chat": run(menuOn(chatsListed, chatTarget), { kind: "menu-move" }),
	"a class's menu": menuOn(chatsListed, classTarget),
	"a file's menu": menuOn(onFiles, fileTarget),
	"renaming a chat": run(chatsListed, { kind: "rename-start", target: chatTarget }),
	"renaming a class": run(chatsListed, { kind: "rename-start", target: classTarget }),
	"renaming a file": run(onFiles, { kind: "rename-start", target: fileTarget }),
	"a deleted chat": run(chatsListed, { kind: "remove", target: chatTarget }),
	"signed out": signedOut,
	"signing in": signingIn,
};

const cannotOpen = "The library could not be opened.";
const problem = (message: string): { shown: "problem"; message: string } => ({ shown: "problem", message });
const signedOutTrouble = { ...problem("Claude is not signed in."), signedOut: true } as const;

test("everything a student can press, type in or open has a name a screen reader can say, on every screen", () => {
	const named = ["aside", "nav"];
	const namedRoles = ["menu", "group", "radiogroup", "tablist", "dialog", "img", "separator", "combobox"];
	for (const [screen, now] of Object.entries(screens)) {
		for (const node of all(view(now))) {
			const { role = "", id } = node.attrs;
			const at = `${screen}: <${node.tag} class="${node.attrs["class"] ?? ""}">`;
			if (node.tag === "button") {
				assert.notEqual(nameOf(node).trim(), "", `${at} has no name`);
			}
			if (["input", "textarea", ...named].includes(node.tag) || namedRoles.includes(role) || (node.tag === "section" && id !== undefined)) {
				assert.notEqual(node.attrs["aria-label"] ?? "", "", `${at} has no name`);
			}
			if (node.tag === "img") {
				assert.notEqual(node.attrs["alt"], undefined, `${at} has no words for its picture`);
			}
		}
		for (const node of read(view(now))) {
			assert.ok(node.tag !== "svg" || node.attrs["role"] === "img", `${screen}: <svg class="${node.attrs["class"] ?? ""}"> is read out as an unnamed picture`);
		}
	}
});

test("a control that shows only a number, a cover or a picture is named by what it opens", () => {
	for (const [screen, names] of [
		["Home", ["Open Hydrology", "More for Hydrology"]],
		["the Files tab", ["Open watershed-notes.pdf", "More for watershed-notes.pdf"]],
		["a topic", ["Open watershed-notes.pdf, page 9", "Close topic"]],
		["an answer with its sources", ["2 sources", "Source 1: watershed-notes.pdf, page 3"]],
		["a graded Review question", ["Show watershed-notes.pdf, page 6", "End review"]],
		["the file picker", ["Stop limiting questions to watershed-notes.pdf"]],
		["Guide me", ["Multiple choice", "Free response"]],
	] as const) {
		const now = screens[screen];
		assert.ok(now !== undefined);
		for (const name of names) {
			assert.equal(button(now, name).attrs["aria-label"], name, screen);
		}
	}
	const alts = (now: Workspace): (string | undefined)[] => all(view(now)).filter((node) => node.tag === "img").map((node) => node.attrs["alt"]);
	assert.deepEqual(alts(picturedSource), ["The page that watershed-notes.pdf cites, page 3"]);
	const nextDrawn = run(picturedSource, { kind: "stepPage", by: 1 }, { kind: "drew", className, passageId: given.notesPage3.passageId, page: 4, view: { shown: "picture", picture: { src: "data:image/webp;base64,AAAA", width: 10, height: 13, marks: [] } } });
	assert.deepEqual(alts(nextDrawn), ["Page 4 of watershed-notes.pdf"]);
});

test("each problem is read out at once and only once by a screen reader, in the words it is shown in", () => {
	const listFailed = run(launched, { kind: "listed", className, ticket: launched.lists[className]?.newest ?? 0, view: problem("Chats could not be read.") });
	const openingChat = run(chatsListed, { kind: "chat", className, conversation: 1 });
	const topicTicket = mapOpen.maps[className]?.newest ?? 0;
	const failedReview = run(startingReview, review({ kind: "started", ticket, view: problem("The questions could not be made.") }));
	const cases: [string, Workspace, string][] = [
		["the library", run(opening, { kind: "classes", view: problem(cannotOpen) }), cannotOpen],
		["the helper stopping", run(inHydrology, { kind: "stopped", message: "The tutor stopped working." }), "The tutor stopped working."],
		["a class's chats", listFailed, "Chats could not be read."],
		["a chat", run(openingChat, { kind: "shown", className, ticket: openingChat.talks[className]?.opening ?? 0, view: given.noConversation }), given.noConversation.shown === "problem" ? given.noConversation.message : ""],
		["a new class's name", run(loaded, { kind: "making", open: true }, { kind: "make", name: "Hydrology" }, { kind: "made", view: problem("That name is taken.") }), "That name is taken."],
		["a file's new name", run(onFiles, { kind: "rename-start", target: fileTarget }, { kind: "rename", name: "a/b" }, { kind: "renamed-file", className, id: "d-1c0a", view: problem("A name cannot hold a slash.") }), "A name cannot hold a slash."],
		["the microphone", run(micOn, { kind: "heard", heard: { heard: "unavailable", message: "Voice input is off." } }), "Voice input is off."],
		["the map", run(mapOpen, { kind: "mapped", className, ticket: topicTicket, view: problem("The map could not be drawn.") }), "The map could not be drawn."],
		["a source", run(readingSource, { kind: "source", view: { ...problem("The page could not be read."), className, passageId: given.notesPage3.passageId } }), "The page could not be read."],
		["a file", run(openingFile, { kind: "paged", ticket: openingFile.viewing?.ticket ?? 0, view: problem("The file could not be read.") }), "The file could not be read."],
		["a review that did not start", failedReview, "The questions could not be made."],
		["being signed out", signedOut, signedOutBanner],
		["a sign-in that did not finish", run(signingIn, { kind: "signInEnded", end: "not-finished" }), signInUnfinished],
	];
	for (const [what, now, message] of cases) {
		saidOnce(now, what, message);
		assert.ok(withRole(now, "alert").some((said) => said.includes(message)), `${what} is read out at once`);
	}
});

test("each wait is said once to a screen reader, in the words it is shown in", () => {
	const cases: [string, Workspace, string][] = [
		["a question", asking, "Looking through your 2 files…"],
		["a chat", run(chatsListed, { kind: "chat", className, conversation: 1 }), "Opening this chat…"],
		["a guided step", askedForHint, "Looking through your 2 files…"],
		["the microphone", micOn, "Listening"],
		["choosing files", choosingFiles, "Choose PDF or PowerPoint files to add…"],
		["a file being read", addingFiles, "Reading page 2 of 6"],
		["the map", mapOpen, "Drawing the map…"],
		["a source", readingSource, "Opening page 3…"],
		["a page's picture", run(picturedSource, { kind: "stepPage", by: 1 }), "Drawing page 4…"],
		["a file", openingFile, "Opening page 1…"],
		["Review opening", run(inHydrology, { kind: "tab", tab: "review" }), "Opening Review…"],
		["Review starting", startingReview, "Writing questions from your pages…"],
		["Review's next question", writingNext, "Writing the next question…"],
		["a new class waiting for files", run(addingFiles, { kind: "making", open: true }), "The new class is made once your files are in."],
		["signing in", signingIn, signInWaiting],
	];
	for (const [what, now, expected] of cases) {
		saidOnce(now, what, expected);
	}
});

test("what came of a press is said once to a screen reader: a copy, a graded answer, a deleted chat, the page on screen and the sign-in", () => {
	for (const [what, now, expected] of [
		["Copy", run(groundedAnswer, { kind: "copy", reply: 0 }, { kind: "copied", reply: 0, ok: true }), "Copied"],
		["a graded answer", gradedReview, "Not yet · back tomorrow"],
		["the words behind a grade", gradedReview, "Water soaks into the soil."],
		["a deleted chat", run(chatsListed, { kind: "remove", target: chatTarget }), "Deleted"],
		["the page of a source", picturedSource, "3 / 12"],
		["the page of a file", fileOpen, "Page 1 of 12"],
		["Open in Preview", run(picturedSource, { kind: "previewed", className, passageId: given.notesPage3.passageId, page: 3, view: { shown: "done" } }), "Opened in Preview. Go to page 3."],
		["a sign-in under way", signingIn, "Signing in…"],
		["being signed out", signedOut, "Not signed in"],
	] as const) {
		saidOnce(now, what, expected);
	}
});

test("a control that can do nothing now is disabled, and works again once it can", () => {
	const free = (now: Workspace): Workspace => ({ ...now, asking: undefined });
	const flagged = run(answered(given.flagged), { kind: "ask", question: "What is a flood?" });
	const askedAgain = (start: Workspace): Workspace => run(start, { kind: "ask", question: "What is a flood?" });
	const refused = answered(given.refusal);
	const unknown = run(inHydrology, { kind: "status", view: { shown: "ready", claude: { state: "unknown" } } });
	const onlyClass = given.library.shown === "classes" ? run(chatsListed, { kind: "classes", view: { ...given.library, classes: given.library.classes.slice(0, 1) } }) : chatsListed;
	const writes = run(askedForHint, { kind: "guideHow", how: "write" });
	const checkingTry = run(tryingPractice, { kind: "check", reply: 1, answer: "0.3" });
	const unsavedPractice = run(example, { kind: "practice", reply: 0 }, { kind: "asked", view: { shown: "unsaved", className, notice: null, reply: given.practiceProblem, message: "Not saved." } }, { kind: "workOut", reply: 1 });
	const firstPage = run(picturedSource, { kind: "stepPage", by: -1 }, { kind: "stepPage", by: -1 });
	const fileAt = (at: number): Workspace => {
		const turning = run(fileOpen, { kind: "open-file", id: "d-1c0a", page: at });
		return run(turning, { kind: "paged", ticket: turning.viewing?.ticket ?? 0, view: { shown: "page", className, id: "d-1c0a", file: "watershed-notes.pdf", unit: "page", pageOrSlide: at, pageCount: 12, text: "More" } });
	};
	const middlePage = fileAt(2);
	const fileEnd = fileAt(12);
	assert.ok(all(view(fileEnd)).some((node) => words(node) === "Page 12 of 12"));
	const cases: [string, Workspace, Workspace][] = [
		["Guide me through this", askedAgain(groundedAnswer), groundedAnswer],
		["Practice problem, made up by Claude", askedAgain(example), example],
		["Ask again", flagged, free(flagged)],
		["Ask by voice", asking, free(asking)],
		["Rain", askedForHint, guidedTwice],
		["Give me a hint", askedForHint, guidedTwice],
		["Explain it to me", run(guidedTwice, { kind: "anotherHint" }), guidedTwice],
		["Stop guiding", askedForHint, guidedTwice],
		["Send your answer", writes, free(writes)],
		["Checking…", checkingTry, { ...checkingTry, worked: tryingPractice.worked }],
		["Check", unsavedPractice, tryingPractice],
		["Add files", choosingFiles, run(filesAdded, { kind: "tab", tab: "files" })],
		["Add filesPDF or PowerPoint, or drop them anywhere", choosingFiles, onFiles],
		["Add files that cover it", run(refused, { kind: "add" }), refused],
		["Move to another class", menuOn(onlyClass, chatTarget), menuOn(chatsListed, chatTarget)],
		["Stop adding", run(addingFiles, { kind: "stop" }), addingFiles],
		["Previous page", firstPage, picturedSource],
		["Next page", lastPage, picturedSource],
		["Previous page", fileOpen, middlePage],
		["Next page", fileEnd, middlePage],
		["End review", checkingReview, inReview],
		["Try again", run(unknown, { kind: "recheck" }), unknown],
		["I don’t know", checkingReview, inReview],
	];
	for (const [name, stopped, works] of cases) {
		assert.equal(off(stopped, name), true, `${name} can be pressed though it does nothing`);
		assert.equal(off(works, name === "Checking…" ? "Check" : name), false, `${name} cannot be pressed`);
	}
	const answerBox = (now: Workspace): boolean => all(view(now)).some((node) => node.attrs["name"] === "answer-1" && "disabled" in node.attrs);
	assert.deepEqual([answerBox(unsavedPractice), answerBox(tryingPractice)], [true, false]);
	const canSend = (now: Workspace): boolean => all(view(now)).some((node) => node.tag === "button" && nameOf(node) === "Send" && !("disabled" in node.attrs));
	assert.deepEqual([canSend(asking), canSend(free(asking))], [false, true]);
	const chatRow = "Chat: What is a losing stream?";
	assert.deepEqual([off(asking, chatRow), off(chatsListed, chatRow)], [true, false]);
});

test("each menu, tab and switch says what kind of control it is, which one is chosen and whether it is open", () => {
	const roles = (now: Workspace, role: string, state: string): [string, string | undefined][] => all(view(now)).filter((node) => node.attrs["role"] === role).map((node) => [nameOf(node), node.attrs[state]]);
	const menus = (now: Workspace): [string | undefined, string[]][] =>
		all(view(now)).filter((node) => node.attrs["role"] === "menu").map((menu) => [menu.attrs["aria-label"], all(menu).filter((node) => node.tag === "button").map((node) => node.attrs["role"] ?? "no role")]);
	const opener = (now: Workspace, name: string): (string | undefined)[] => [button(now, name).attrs["aria-haspopup"], button(now, name).attrs["aria-expanded"]];

	assert.deepEqual(roles(mapped, "tab", "aria-selected"), [["Ask", "false"], ["Review", "false"], ["Map", "true"], ["Files", "false"]]);
	assert.deepEqual(roles(mapped, "tablist", "aria-label"), [["Views", "Views"]]);
	assert.deepEqual(roles(guiding, "group", "aria-label").map(([name]) => name), ["Choices"]);
	assert.deepEqual(roles(run(inHydrology, { kind: "aim", className, id: "d-1c0a" }), "group", "aria-label").map(([name]) => name), ["Asking only about"]);
	assert.deepEqual(roles(guiding, "radio", "aria-checked"), [["Multiple choice", "true"], ["Free response", "false"]]);

	const modeMenu = run(inHydrology, { kind: "mode", mode: "guide" }, { kind: "modes", open: true });
	assert.deepEqual(menus(modeMenu), [["Mode", ["menuitemradio", "menuitemradio", "menuitemradio"]]]);
	assert.deepEqual(roles(modeMenu, "menuitemradio", "aria-checked").map(([, on]) => on), ["false", "true", "false"]);
	const picked = run(inHydrology, { kind: "adding", open: "files" }, { kind: "aim", className, id: "d-9f42" });
	assert.deepEqual(menus(picked), [["Files in Hydrology", ["menuitemcheckbox", "menuitemcheckbox"]]]);
	assert.deepEqual(roles(picked, "menuitemcheckbox", "aria-checked").map(([, on]) => on), ["false", "true"]);
	assert.deepEqual(menus(run(inHydrology, { kind: "adding", open: "menu" })), [["Files", ["menuitem", "menuitem"]]]);

	assert.deepEqual([opener(inHydrology, "Answer now"), opener(run(inHydrology, { kind: "modes", open: true }), "Answer now")], [["menu", "false"], ["menu", "true"]]);
	assert.deepEqual([opener(inHydrology, "Add or choose files"), opener(picked, "Add or choose files")], [["menu", "false"], ["menu", "true"]]);
	assert.equal(button(chatsListed, "More for Hydrology").attrs["aria-haspopup"], "menu");

	const toggled = (screen: Workspace, name: string, state: string): string | undefined => button(screen, name).attrs[state];
	assert.deepEqual([toggled(onFiles, "Open watershed-notes.pdf", "aria-pressed"), toggled(fileOpen, "Open watershed-notes.pdf", "aria-pressed")], ["false", "true"]);
	assert.deepEqual([toggled(groundedAnswer, "2 sources", "aria-expanded"), toggled(run(groundedAnswer, { kind: "sources", reply: 0 }), "2 sources", "aria-expanded")], ["false", "true"]);
	assert.deepEqual([toggled(inHydrology, "Ask by voice", "aria-pressed"), toggled(micOn, "Ask by voice", "aria-pressed")], ["false", "true"]);
});

test("a row's menu opens with its first choice ready for the keyboard, in every kind of menu", () => {
	for (const [now, items] of [
		[menuOn(chatsListed, chatTarget), ["Rename", "Move to another class", "Delete"]],
		[run(menuOn(chatsListed, chatTarget), { kind: "menu-move" }), ["Medieval Trade", "Cell Biology"]],
		[menuOn(chatsListed, classTarget), ["Rename", "Delete"]],
		[menuOn(onFiles, fileTarget), ["Open", "Rename", "Delete"]],
	] as const) {
		const menu = all(view(now)).find((node) => node.attrs["role"] === "menu" && node.attrs["aria-label"] === "Actions");
		assert.ok(menu !== undefined);
		const choices = all(menu).filter((node) => node.tag === "button");
		assert.deepEqual(choices.map((node) => [node.attrs["role"], nameOf(node), node.attrs["data-autofocus"]]), items.map((name, at) => ["menuitem", name, at === 0 ? "true" : undefined]));
	}
});

test("in Search, the field tells a screen reader which row the arrow keys have reached", () => {
	const open = run(chatsListed, { kind: "search", open: true });
	const reached = (now: Workspace): { row: string; chosen: string[] } => {
		const nodes = all(view(now));
		const field = nodes.find((node) => node.attrs["role"] === "combobox");
		const list = nodes.find((node) => node.attrs["id"] === field?.attrs["aria-controls"]);
		assert.equal(list?.attrs["role"], "listbox");
		const rows = all(list).filter((node) => node.attrs["role"] === "option");
		const active = rows.find((node) => node.attrs["id"] === field?.attrs["aria-activedescendant"]);
		assert.ok(active !== undefined, "the field names a row that is not there");
		return { row: words(active), chosen: rows.filter((node) => node.attrs["aria-selected"] === "true").map(words) };
	};
	const first = reached(open);
	const second = reached(run(open, { kind: "move", step: 1 }));
	assert.notEqual(second.row, first.row);
	assert.deepEqual([first.chosen, second.chosen], [[first.row], [second.row]]);
});

test("progress drawn as a picture is also said in words", () => {
	const pictures = (now: Workspace): (string | undefined)[] => all(view(now)).filter((node) => node.attrs["role"] === "img").map((node) => node.attrs["aria-label"]);
	assert.deepEqual(pictures(mapped), ["33% of topics asked about", "33% of topics asked about"]);
	assert.deepEqual(pictures(reviewHome), ["Questions due each day this week: Thu 2, Fri 1", "Strength 2 of 5"]);
	assert.deepEqual(pictures(inReview), ["Question 1 of 2"]);
	assert.deepEqual(pictures(run(loaded, { kind: "home" })).slice(0, 2), ["17% of this class's pages used in your answers", "0% of this class's pages used in your answers"]);
	const cards = all(view(addingFiles)).filter((node) => (node.attrs["class"] ?? "").startsWith("file-card loading"));
	assert.deepEqual(cards.map((node) => node.attrs["aria-label"]), ["rivers-lab.pdf: Reading page 2 of 6", "field-photos.pptx: Starting…"]);
});

test("being signed out is said, with a way to sign in, when Claude is needed for the next Review question or an added one", () => {
	const wrote = run(writingNext, review({ kind: "more", ticket, view: signedOutTrouble }));
	const added = run(groundedAnswer, review({ kind: "add", className, passageId: given.notesPage3.passageId }), review({ kind: "added", passageId: given.notesPage3.passageId, view: signedOutTrouble }));
	for (const now of [wrote, added]) {
		assert.deepEqual(now.claude, { state: "signed-out" });
		assert.ok(withRole(now, "alert").includes(signedOutBanner));
		assert.equal(off(now, "Sign in to Claude"), false);
	}
	const other = run(writingNext, review({ kind: "more", ticket, view: problem("The question could not be written.") }));
	assert.equal(other.claude, undefined);
});

test("the question box says what it takes, for each state of the class", () => {
	const says = (now: Workspace): string | undefined => all(view(now)).find((node) => node.attrs["aria-label"] === "Your question")?.attrs["placeholder"];
	const filesGone = given.library.shown === "classes" ? { ...given.library, classes: given.library.classes.map((each) => ({ ...each, files: [] })) } : given.library;
	const bare = run(groundedAnswer, { kind: "classes", view: filesGone });
	assert.equal(says(groundedAnswer)?.endsWith("?"), true, "a class with files suggests a question");
	assert.deepEqual([says(guiding), says(run(inHydrology, { kind: "mode", mode: "guide" })), says(run(inHydrology, { kind: "mode", mode: "example" })), says(micOn), says(bare)], [
		"Type your try, or pick a choice above",
		"What do you want to work out?",
		"Name a topic to see a solved example",
		"",
		"Add a file first, then ask about Hydrology",
	]);
});

test("a guided question that cannot go on says why, with what the files lack or what could not be checked", () => {
	const start = run(chatsListed, { kind: "guideStart", question: "Who named it?" });
	const ended = (message: Message): string => {
		const guide = all(view(run(start, message))).find((node) => node.attrs["aria-label"] === "Guide me" && node.tag === "article");
		assert.ok(guide !== undefined);
		return words(guide);
	};
	assert.equal(ended({ kind: "guided", view: { shown: "refusal", className, notice: null, gaps: ["Who named base flow."] } }), "Nothing in your files for this class covers this question, so there is nothing to guide you through.Not covered by your files:Who named base flow.Stop guiding");
	assert.equal(ended({ kind: "guided", view: { shown: "refusal", className, notice: null, gaps: [] } }).includes("Not covered"), false);
	assert.equal(ended({ kind: "guided", view: { shown: "unchecked", className, notice: null, reasons: ["Its quote is not on page 3."] } }), "This step could not be checked against your pages, so it is not shown.Why it could not be checked:Its quote is not on page 3.Stop guiding");
});

test("a source is called speaker notes only when it is, and a slide's picture then says it carries no mark for them", () => {
	const shows = (citation: Citation, source: SourceReply): string[] => {
		const now = run(groundedAnswer, { kind: "open", reply: 0, citation }, { kind: "source", view: source });
		return all(view(now)).filter((node) => ["part-label", "reader-label", "picture-note"].includes(node.attrs["class"] ?? "")).map(words);
	};
	const picture = given.slide7Pictured.shown === "source" ? given.slide7Pictured.picture : null;
	assert.ok(given.slide7NotesSource.shown === "source" && picture !== null);
	assert.deepEqual(shows(given.slide7Notes, { ...given.slide7NotesSource, picture }), ["Speaker notes", "The slide these notes belong to", "Speaker notes are not on the slide, so its picture carries no mark."]);
	assert.deepEqual(shows(given.slide7, given.slide7Pictured), ["Where it sits on slide 7", "A slide is one passage, so its picture carries no mark."]);
	assert.deepEqual(shows(given.notesPage3, given.page3Pictured), ["Where it sits on page 3"]);
});

test("while signed out, one way to sign in is always there: beside a question that needed it, or in the banner after any other failure", () => {
	const asks = run(signedOut, { kind: "ask", question: "What is base flow?" });
	const ways = (now: Workspace): number => buttons(now, "Sign in to Claude").length;
	const needed = run(asks, { kind: "asked", view: signedOutTrouble });
	const banner = (now: Workspace): boolean => withRole(now, "alert").includes(signedOutBanner);
	assert.deepEqual([banner(needed), ways(needed)], [false, 1]);
	const otherwise = run(asks, { kind: "asked", view: problem("The search failed.") });
	assert.deepEqual([banner(otherwise), ways(otherwise)], [true, 1]);
	const elsewhere = run(needed, { kind: "tab", tab: "files" });
	assert.deepEqual([banner(elsewhere), ways(elsewhere)], [true, 1]);
});
