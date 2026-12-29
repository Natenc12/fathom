import assert from "node:assert/strict";
import { type TestContext } from "node:test";
import { smallest } from "../desktop/window-state.ts";
import type { WindowPage } from "./window-browser/browser.ts";
import { withWindow } from "./window-browser/one-chrome.ts";
import {
	byText,
	classListShows,
	cursorOn,
	guideMeThrough,
	guideReplies,
	hintStep,
	holdReplies,
	inChat,
	inClassList,
	lastDragAreaAt,
	onStep,
	openChat,
	openCitation,
	openFiles,
	openHydrology,
	openMapTopic,
	openSearch,
	pressEsc,
	q,
	questionBox,
	recordLiveRegions,
	releaseReply,
	saidSince,
	scrollChatTo,
	scrollOf,
	settledUnderPointer,
	sidebarsRest,
	skip,
	type Box,
} from "./window-browser/actions.ts";
import { test } from "./window-browser/share.ts";

const newChat = q('[aria-label="New chat in Hydrology"]');
const cellBiologyRows = "[...document.querySelectorAll('.chat-row')].filter((e) => e.textContent.includes('Cell Biology')).length";

const openCellBiology = async (page: WindowPage): Promise<void> => {
	await page.click(byText(".class-toggle", "Cell Biology"));
	await page.waitFor(`${cellBiologyRows} > 0`);
};

const startImport = async (page: WindowPage): Promise<void> => {
	await page.evaluate("__harness.chosen = ['/fictional/new-a.pdf', '/fictional/new-b.pdf', '/fictional/new-c.pdf']");
	await openFiles(page);
	await page.click(q(".files-head .quiet-button"));
	await page.waitFor("__harness.progressSent >= 1");
};
const stopImport = async (page: WindowPage): Promise<void> => {
	await page.evaluate("__harness.stopRequested = true");
	await page.wait(400);
};
const pagesDrawnFrom = async (page: WindowPage): Promise<string> => {
	const sent = await page.evaluate<number>(`(() => {
		window.__redraws = 0;
		new MutationObserver((seen) => { window.__redraws += seen.length; }).observe(${q(".app")}, { attributes: true, attributeFilter: ["data-slides"] });
		return __harness.progressSent;
	})()`);
	return `__harness.progressSent - ${String(sent)} >= 4 && window.__redraws >= 2`;
};

test("scroll positions survive an unrelated update in the chat, Files, source page, class list and Map topic panel", { skip }, async (t: TestContext) => {
	const areas: { name: string; selector: string; arrange: (page: WindowPage) => Promise<void> }[] = [
		{ name: "chat", selector: "#scroll", arrange: openChat },
		{ name: "Files", selector: ".files-screen .scroll", arrange: openFiles },
		{ name: "source page", selector: ".source-scroll", arrange: openCitation },
		{ name: "class list", selector: ".tree", arrange: openHydrology },
		{ name: "Map topic panel", selector: "#topic .topic-scroll", arrange: openMapTopic },
	];
	const lost: string[] = [];
	for (const area of areas) {
		await withWindow(t, "set=big&replies=12", async (page) => {
			await startImport(page);
			await page.evaluate("__harness.holdThumbnails = true");
			await area.arrange(page);
			const height = await page.evaluate<{ scrollHeight: number; clientHeight: number }>(`(() => { const s = ${q(area.selector)}; return { scrollHeight: s.scrollHeight, clientHeight: s.clientHeight }; })()`);
			assert.ok(height.scrollHeight > height.clientHeight + 300, `${area.name} must be scrollable to test it (scrollHeight ${String(height.scrollHeight)}, clientHeight ${String(height.clientHeight)})`);
			const previewsAtStart = await page.evaluate<number>("__harness.thumbnailReplies");
			const set = await page.evaluate<number>(`(() => { const s = ${q(area.selector)}; s.scrollTop = 300; return s.scrollTop; })()`);
			assert.equal(set, 300, `${area.name} took the scroll position it was set to`);
			const afterTick = await page.evaluate<number>(`(() => { __harness.tick(); return ${q(area.selector)}.scrollTop; })()`);
			if (afterTick !== 300) lost.push(`${area.name} lost its scroll on a minute tick (300 to ${String(afterTick)})`);
			const pagesDrawn = await pagesDrawnFrom(page);
			await page.evaluate("__harness.releaseThumbnails()");
			const previewLanded = area.name === "Map topic panel" ? ` && __harness.thumbnailReplies > ${String(previewsAtStart)}` : "";
			await page.waitUntil(`${pagesDrawn}${previewLanded}`);
			const duringImport = await scrollOf(page, area.selector);
			if (duringImport !== 300) lost.push(`${area.name} lost its scroll while import steps arrived (300 to ${String(duringImport)})`);
			assert.ok(await page.evaluate<boolean>(pagesDrawn), `${area.name}: import steps were drawn after the position was set`);
			if (area.name === "Map topic panel") {
				assert.ok((await page.evaluate<number>("__harness.thumbnailReplies")) > previewsAtStart, "a preview fetch landed after the position was set");
			}
			await stopImport(page);
		});
	}
	assert.deepEqual(lost, [], "every scroll area keeps its place through an unrelated update");
});

test("a reply that arrives for another class leaves the chat being read where it is: an opened chat, an answer and a Guide me step", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		await page.evaluate(guideReplies(hintStep));
		await openChat(page);
		await holdReplies(page);
		await page.evaluate(`${guideMeThrough}.click()`);
		await releaseReply(page);
		await page.waitFor(onStep(1));

		const moved: string[] = [];
		const arrivesWhileReading = async (name: string, start: () => Promise<void>): Promise<void> => {
			await page.click(byText(".class-toggle", "Cell Biology"));
			await start();
			await page.click(byText(".class-toggle", "Hydrology"));
			await page.waitFor(onStep(1));
			assert.equal(await scrollChatTo(page, 100), 100, `${name}: the Hydrology chat took the scroll position it was set to`);
			await releaseReply(page);
			await page.waitFor(`!${q(".composer .send")}.disabled`);
			const after = await scrollOf(page, "#scroll");
			if (after !== 100) moved.push(`${name} for Cell Biology moved the Hydrology chat (100 to ${String(after)})`);
		};
		await arrivesWhileReading("an opened chat", async () => {
			const chat = "[...document.querySelectorAll('.chat-row')].find((e) => e.textContent.includes('Cell Biology'))";
			await page.waitFor(settledUnderPointer(chat));
			await page.click(chat);
		});
		await arrivesWhileReading("an answer", async () => {
			await page.click(q("textarea[name=question]"));
			await page.type("What does the membrane let through");
			await page.key("Enter", "Enter", 13);
		});
		await arrivesWhileReading("a Guide me step", async () => {
			await page.evaluate(`${guideMeThrough}.click()`);
		});
		assert.deepEqual(moved, [], "the chat being read keeps its place");
	}),
);

test("Guide me kept: a step that arrives after New chat and another chat of the class leaves the chat being read where it is, and Enter on the guide's row shows its last step, with the cursor in the message box", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const row = `[...document.querySelectorAll('.draft-row')].find((e) => e.getAttribute('aria-label').includes(', Guide me, not finished'))`;
		await page.evaluate(guideReplies(hintStep));
		await openHydrology(page);
		await page.click(newChat);
		await page.waitFor(q(".begin"));
		await page.click(q(".mode-button"));
		await page.click(byText(".mode-menu .menu-item", "Guide me"));
		await page.click(questionBox);
		await page.type("Why does the river keep flowing");
		await page.key("Enter", "Enter", 13);
		for (const step of [1, 2, 3]) {
			await page.waitFor(onStep(step));
			await page.evaluate(`${q(".choice")}.click()`);
		}
		await page.waitFor(onStep(4));
		await holdReplies(page);
		await page.evaluate(`${q(".choice")}.click()`);
		await page.click(newChat);
		await page.waitFor(`${q(".begin")} !== null && ${q(".guide-card")} === null`);
		await page.evaluate("window.__step = window.__release");
		await page.waitFor(settledUnderPointer(byText(".chat-row", "What is base flow")));
		await page.click(byText(".chat-row", "What is base flow"));
		await releaseReply(page);
		await page.waitFor("document.querySelectorAll('.replies > li').length >= 12");
		assert.equal(await scrollChatTo(page, 100), 100);
		await page.evaluate("window.__step()");
		await page.waitFor(`!${q(".composer .send")}.disabled`);
		assert.equal(await scrollOf(page, "#scroll"), 100, "the chat being read keeps its place");
		assert.equal(await page.evaluate<boolean>(`${q(".guide-card")} === null`), true);
		await page.evaluate(`${row}.focus()`);
		await press(page, "Enter", "Enter", "\r");
		await page.waitFor(onStep(5));
		assert.equal(await page.evaluate<number>("document.querySelectorAll('.guide-past').length"), 4);
		assert.equal(await page.evaluate<boolean>(inChat(q(".guide-question"))), true, "the last step is in view");
		assert.equal(await page.evaluate<boolean>(cursorOn(questionBox)), true);
	}),
);

test("Guide me kept: a long guide in a saved chat opens on its last step when the chat is opened again", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3", async (page) => {
		await page.evaluate(guideReplies(hintStep));
		await openChat(page, 3);
		await page.evaluate(`${guideMeThrough}.click()`);
		for (const step of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
			await page.waitFor(onStep(step));
			await page.evaluate(`${q(".choice")}.click()`);
		}
		await page.waitFor(onStep(11));
		await page.click(newChat);
		await page.waitFor(q(".begin"));
		const comesBack = async (way: string): Promise<void> => {
			await page.waitFor(onStep(11));
			assert.equal(await page.evaluate<boolean>(inChat(q(".guide-question"))), true, `${way}: the last step is in view`);
		};
		const bySearch = async (): Promise<void> => {
			await openSearch(page);
			await page.type("go back to guide");
			await press(page, "Enter", "Enter", "\r");
		};
		const home = async (): Promise<void> => {
			await page.click(byText(".nav-row", "Home"));
			await page.waitFor(`${q(".guide-card")} === null`);
		};
		await openChat(page, 3);
		await comesBack("the chat's row");
		await page.click(newChat);
		await page.waitFor(q(".begin"));
		await bySearch();
		await comesBack("Search, from a new chat");
		await home();
		await bySearch();
		await comesBack("Search, from Home");
		await home();
		await page.click(byText(".class-toggle", "Hydrology"));
		await comesBack("the class, from Home");
		await home();
		await page.click(byText(".chat-row", "What is base flow"));
		await comesBack("the chat's row, from Home");
	}),
);

test("Guide me kept: a long guide in a new chat opens on its last step from Search and Home", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3", async (page) => {
		await page.evaluate(guideReplies(hintStep));
		await openHydrology(page);
		await page.click(newChat);
		await page.waitFor(q(".begin"));
		await page.click(q(".mode-button"));
		await page.click(byText(".mode-menu .menu-item", "Guide me"));
		await page.click(questionBox);
		await page.type("Why does the river keep flowing");
		await page.key("Enter", "Enter", 13);
		for (const step of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
			await page.waitFor(onStep(step));
			await page.evaluate(`${q(".choice")}.click()`);
		}
		await page.waitFor(onStep(11));
		const ways: Record<string, () => Promise<void>> = {
			"its row": () => page.click(byText(".draft-row", "Why does the river")),
			"the class": () => page.click(byText(".class-toggle", "Hydrology")),
			Search: async () => {
				await openSearch(page);
				await page.type("go back to guide");
				await press(page, "Enter", "Enter", "\r");
			},
		};
		for (const [way, back] of Object.entries(ways)) {
			await page.click(byText(".nav-row", "Home"));
			await page.waitFor(`${q(".guide-card")} === null`);
			await back();
			await page.waitFor(onStep(11));
			assert.equal(await page.evaluate<boolean>(inChat(q(".guide-question"))), true, `${way}: the last step is in view`);
		}
		await page.click(newChat);
		await page.waitFor(q(".begin"));
		await ways["Search"]?.();
		await page.waitFor(onStep(11));
		assert.equal(await page.evaluate<boolean>(inChat(q(".guide-question"))), true, "Search from a new chat: the last step is in view");
	}),
);

test("Guide me kept: a guided chat opens on its step, not at the place it was left, also while a side panel slides away", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		await page.evaluate(guideReplies(hintStep));
		await openChat(page, 12);
		await page.evaluate(`${guideMeThrough}.click()`);
		await page.waitFor(onStep(1));
		await page.evaluate("document.documentElement.style.setProperty('--open', '0.5s')");
		const ways: Record<string, [() => Promise<void>, () => Promise<void>]> = {
			Files: [() => page.click(q("[role=tab][aria-label=Files]")), () => page.click(q("[role=tab][aria-label=Ask]"))],
			Home: [() => page.click(byText(".nav-row", "Home")), () => page.click(byText(".class-toggle", "Hydrology"))],
			"New chat": [() => page.click(newChat), () => page.click(byText(".chat-row", "What is base flow"))],
			"Home, with a source open": [
				async () => {
					await page.evaluate(`${q(".replies > li:nth-child(2) .cite")}.click()`);
					await page.waitFor(`${q(".source-scroll .row.marked")} !== null && ${sidebarsRest}`);
					await scrollChatTo(page, 100);
					await page.click(byText(".nav-row", "Home"));
				},
				() => page.click(byText(".class-toggle", "Hydrology")),
			],
		};
		for (const [way, [leave, back]] of Object.entries(ways)) {
			assert.equal(await scrollChatTo(page, 100), 100);
			await leave();
			await page.waitFor(`${q(".guide-card")} === null`);
			await back();
			await page.waitFor(`${onStep(1)} && ${sidebarsRest}`);
			await page.wait(50);
			assert.equal(await page.evaluate<boolean>(inChat(q(".guide-question"))), true, `${way}: the step is in view`);
		}
	}),
);

test("Guide me kept: a guided chat with no step to show opens on the guide's card: a first step still being written, and one refused or not checked while Home was open", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const home = async (): Promise<void> => {
			await page.click(byText(".nav-row", "Home"));
			await page.waitFor(`${q(".guide-card")} === null`);
		};
		const comesBack = async (shows: string): Promise<void> => {
			await page.click(byText(".class-toggle", "Hydrology"));
			await page.waitFor(`${q(".guide-card")}?.textContent.includes(${JSON.stringify(shows)}) && ${sidebarsRest}`);
			await page.wait(50);
			assert.equal(await page.evaluate<boolean>(inChat(q(".guide-card"))), true, shows);
		};
		const endings = {
			"so there is nothing to guide you through": `{ shown: "refusal", gaps: ["volcanoes"] }`,
			"This step could not be checked": `{ shown: "unchecked", reasons: ["No page says so."] }`,
		};
		await openChat(page, 12);
		for (const [shows, view] of Object.entries(endings)) {
			await page.evaluate(guideReplies(view));
			await holdReplies(page);
			await page.evaluate(`${guideMeThrough}.click()`);
			await page.waitFor(q(".guide-card .waiting"));
			assert.equal(await scrollChatTo(page, 100), 100);
			await home();
			await comesBack("Stop guiding");
			assert.equal(await scrollChatTo(page, 100), 100);
			await home();
			await releaseReply(page);
			await page.waitFor("__harness.calls.findLast((each) => each.call === 'keepQuestion').args[0] === null");
			await comesBack(shows);
			await page.click(byText(".guide-card button", "Stop guiding"));
			await page.waitFor(`${q(".guide-card")} === null`);
		}
	}),
);

test("Guide me kept: a step that arrives while Files is open leaves the class's other chat, the open one, at the place it was left", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		await page.evaluate(guideReplies(hintStep));
		await openHydrology(page);
		await page.click(newChat);
		await page.waitFor(q(".begin"));
		await page.click(q(".mode-button"));
		await page.click(byText(".mode-menu .menu-item", "Guide me"));
		await page.click(questionBox);
		await page.type("Why does the river keep flowing");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(onStep(1));
		await holdReplies(page);
		await page.evaluate(`${q(".choice")}.click()`);
		await page.evaluate("window.__step = window.__release");
		await page.click(byText(".chat-row", "What is base flow"));
		await releaseReply(page);
		await page.waitFor("document.querySelectorAll('.replies > li').length >= 12");
		assert.equal(await scrollChatTo(page, 100), 100);
		await page.click(q("[role=tab][aria-label=Files]"));
		await page.evaluate("window.__step()");
		await page.waitFor("__harness.calls.findLast((each) => each.call === 'keepQuestion').args[0] === null");
		await page.click(q("[role=tab][aria-label=Ask]"));
		await page.waitFor("document.querySelectorAll('.replies > li').length >= 12");
		assert.equal(await scrollOf(page, "#scroll"), 100);
	}),
);

const goTab = async (page: WindowPage, name: string): Promise<void> => {
	await page.click(q(`[role=tab][aria-label=${name}]`));
};
const pageScroll = ".content .scroll";

test("coming back to a chat puts you where you were in it: from each tab, Home, another class, another chat, a source left open and the chat's own row", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		await openChat(page, 12);
		const messageAtTop = `(() => { const top = ${q("#scroll")}.getBoundingClientRect().top; return [...document.querySelectorAll(".replies > li")].findLastIndex((each) => each.getBoundingClientRect().top <= top + 1); })()`;
		const toClass = (): Promise<void> => page.click(byText(".class-toggle", "Hydrology"));
		const ways: { name: string; leave: () => Promise<void>; comeBack: () => Promise<void> }[] = [
			...["Files", "Map", "Review"].map((tab) => ({ name: tab, leave: () => goTab(page, tab), comeBack: () => goTab(page, "Ask") })),
			{ name: "Home", leave: () => page.click(byText(".nav-row", "Home")), comeBack: toClass },
			{ name: "another class", leave: () => openCellBiology(page), comeBack: toClass },
			{ name: "New chat", leave: () => page.click(q('[aria-label="New chat in Hydrology"]')), comeBack: () => openChat(page, 12) },
			{ name: "the chat's own row", leave: () => Promise.resolve(), comeBack: () => openChat(page, 12) },
		];
		const lost: string[] = [];
		for (const { name, leave, comeBack } of ways) {
			assert.equal(await scrollChatTo(page, 300), 300, `${name}: the chat took the scroll position it was set to`);
			await leave();
			await comeBack();
			await page.waitFor(`document.querySelectorAll('.replies > li').length === 12 && ${sidebarsRest}`);
			await page.wait(50);
			const after = await scrollOf(page, "#scroll");
			if (after !== 300) lost.push(`${name}: 300 to ${String(after)}`);
		}
		assert.deepEqual(lost, []);

		await page.click(q(".replies > li:nth-child(8) .cite"));
		await page.waitFor(`${q(".source-scroll .row.marked")} !== null && ${sidebarsRest}`);
		await page.evaluate(`${q("#scroll")}.scrollTop += ${q(".replies > li:nth-child(8)")}.getBoundingClientRect().top - ${q("#scroll")}.getBoundingClientRect().top + 5`);
		assert.equal(await page.evaluate<number>(messageAtTop), 7);
		await page.click(byText(".nav-row", "Home"));
		await page.waitFor(sidebarsRest);
		await toClass();
		assert.equal(await page.evaluate<number>(messageAtTop), 7, "with the source closed the chat is wider, and the same message is at its top");
	}),
);

test("a question found in Search opens its chat at that question, over the place left in it and in a narrow window, with the cursor in the message box", { skip }, async (t: TestContext) => {
	for (const size of [{ width: 1280, height: 800 }, { width: 760, height: 520 }]) {
		await withWindow(
			t,
			"set=small&replies=30",
			async (page) => {
				const top = (at: number): string => `(${q(`.replies > li[data-reply="${String(at)}"]`)}.getBoundingClientRect().top - ${q(".chat > .scroll")}.getBoundingClientRect().top)`;
				const goTo = async (words: string): Promise<void> => {
					await page.evaluate("window.__questionsRead = false");
					await openSearch(page);
					await page.waitFor("window.__questionsRead");
					await page.type(words);
					await page.waitFor(byText("#palette-results [aria-selected=true] .in-chat", "in \u201cWhy does infiltration slow down"));
					await page.key("Enter", "Enter", 13);
				};
				await openHydrology(page);
				await page.evaluate("(() => { const read = tutor.askedQuestions; tutor.askedQuestions = async () => { const view = await read(); setTimeout(() => { window.__questionsRead = true; }); return { ...view, questions: view.questions.filter((each) => each.className === 'Hydrology' && each.conversation === 3) }; }; })()");
				for (const at of [11, 3]) {
					await goTo(`Question ${String(at + 1)}:`);
					assert.ok(await page.waitUntil(`${q(`.replies > li[data-reply="${String(at)}"]`)} !== null && Math.abs(${top(at)} - 24) <= 2`), `question ${String(at + 1)} is at the top at ${String(size.width)}px: ${String(await page.evaluate<number>(top(at)))}`);
					assert.equal(await page.evaluate<boolean>(`document.activeElement === ${q("textarea[name=question]")}`), true);
				}
				await page.click(q("[role=tab][aria-label=Files]"));
				await page.waitFor(q(".files-screen .scroll"));
				await page.click(q("[role=tab][aria-label=Ask]"));
				await page.waitFor(q(".replies > li"));
				assert.ok(Math.abs((await page.evaluate<number>(top(3))) - 24) <= 2, "another tab and back keeps the place, wherever it is by then");
			},
			size,
		);
	}
});

test("an answer that arrives while another page is open is in sight on coming back, once", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		await openChat(page, 12);
		await holdReplies(page);
		const last = q(".replies > li:last-child");
		const answerStartsInSight = `(() => { const top = ${last}.querySelector(".answer").getBoundingClientRect().top; return top >= ${q("#scroll")}.getBoundingClientRect().top && top < ${q(".composer .box")}.getBoundingClientRect().top; })()`;
		for (const [index, away] of ["Files", "Home"].entries()) {
			await page.click(questionBox);
			await page.type("What does the gradient mean");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".reply.pending"));
			await scrollChatTo(page, 300);
			await page.click(away === "Home" ? byText(".nav-row", "Home") : q("[role=tab][aria-label=Files]"));
			await releaseReply(page);
			await page.click(away === "Home" ? byText(".class-toggle", "Hydrology") : q("[role=tab][aria-label=Ask]"));
			await page.waitFor(`document.querySelectorAll('.replies > li').length === ${String(13 + index)}`);
			assert.equal(await page.evaluate<boolean>(answerStartsInSight), true, `${away}: the new answer's start is in sight`);
			await scrollChatTo(page, 300);
			await goTab(page, "Files");
			await goTab(page, "Ask");
			assert.equal(await scrollOf(page, "#scroll"), 300, `${away}: an answer already shown does not move the chat again`);
		}
	}),
);

test("Files, Map and Review come back where they were left, while Where this sits shows its topic, and files chosen or dropped show Files from its top", { skip }, (t: TestContext) =>
	withWindow(t, "set=big&replies=2", async (page) => {
		await page.evaluate(`(() => {
			const topics = Array.from({ length: 60 }, (_, at) => ({ file: "week-" + at + ".pdf", questions: 1, strength: 1 }));
			const info = { name: "Hydrology", due: 0, minutes: 0, total: 1, totalMinutes: 1, daily: 6, week: [], next: null, topics };
			tutor.reviewOverview = () => Promise.resolve({ shown: "overview", classes: [info] });
		})()`);
		await openChat(page, 2);
		for (const [tab, ready] of [["Files", ".file-card"], ["Map", ".topic-row"], ["Review", ".rv-head"]] as const) {
			await goTab(page, tab);
			await page.waitFor(`${q(ready)} !== null && ${sidebarsRest}`);
			await page.evaluate(`${q(pageScroll)}.scrollTop = 300`);
			await goTab(page, "Ask");
			await goTab(page, tab);
			assert.equal(await scrollOf(page, pageScroll), 300, tab);
		}
		await goTab(page, "Map");
		await page.evaluate(`${q(pageScroll)}.scrollTop = 1e6`);
		await goTab(page, "Ask");
		await page.click(q('.replies > li:last-child [aria-label="Where this sits on the Map"]'));
		assert.equal(await page.evaluate<boolean>(`(() => { const [row, list] = [${q(".topic-row[aria-current]")}, ${q(pageScroll)}].map((each) => each.getBoundingClientRect()); return row.top >= list.top && row.bottom <= list.bottom; })()`), true, "the answer's topic is in view, not the place the Map was left at");

		await goTab(page, "Ask");
		await page.evaluate("__harness.chosen = ['/fictional/new-a.pdf']");
		await page.click(q(".plus-button"));
		await page.click(byText(".plus .menu-item", "Add files"));
		await page.waitFor(q(".files-screen"));
		assert.equal(await scrollOf(page, pageScroll), 0, "the files chosen are named at the top of Files");
		await stopImport(page);
		await page.evaluate(`${q(pageScroll)}.scrollTop = 300`);
		await goTab(page, "Ask");
		await page.evaluate(`(() => { const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File(["words"], "week 1.pdf")); ${q(".app")}.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer })); })()`);
		await page.waitFor(q(".files-screen"));
		assert.equal(await scrollOf(page, pageScroll), 0, "the files being added are named at the top of Files");
	}),
);

const rowMenu = async (page: WindowPage, more: string, item: string): Promise<void> => {
	await page.click(more);
	await page.waitFor(byText(".popup .menu-item", item));
	await page.click(byText(".popup .menu-item", item));
};
const sendQuestion = async (page: WindowPage): Promise<void> => {
	await page.click(questionBox);
	await page.type("What does the gradient mean");
	await page.key("Enter", "Enter", 13);
	await page.waitFor(q(".reply.pending"));
};
const newestAnswerStartsInSight = `(() => { const top = ${q(".replies > li:last-child .answer")}.getBoundingClientRect().top; return top >= ${q("#scroll")}.getBoundingClientRect().top && top < ${q(".composer .box")}.getBoundingClientRect().top; })()`;

const toAnswer = q(".to-answer");
const toAnswerShown = `(${toAnswer}?.checkVisibility() === true ? ${toAnswer}.textContent : null)`;
const scrollTopNow = `${q("#scroll")}.scrollTop`;
const answeredWhole = `${q(".reply.pending")} === null && ${q(".composer .send")} !== null`;

test("an answer, a failed question and a Guide me step that arrive while an earlier message is being read leave it where it is, and a button over the message box says so, goes there by mouse and by keyboard, and goes away once there", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const arrives = async (words: string, start: () => Promise<void>, release: () => Promise<void>): Promise<void> => {
			await start();
			assert.equal(await page.evaluate(toAnswerShown), null, `${words}: nothing to go to while waiting`);
			assert.equal(await scrollChatTo(page, 300), 300);
			await release();
			await page.waitFor(answeredWhole);
			assert.deepEqual(await page.evaluate(`[${scrollTopNow}, ${toAnswerShown}]`), [300, words]);
		};
		await openChat(page, 12);
		await holdReplies(page);
		const release = (): Promise<void> => releaseReply(page);
		await arrives("Answer ready", () => sendQuestion(page), release);
		await page.click(toAnswer);
		assert.deepEqual(await page.evaluate(`[${newestAnswerStartsInSight}, ${toAnswerShown}, ${cursorOn(questionBox)}]`), [true, null, true]);

		await arrives("Answer ready", () => sendQuestion(page), release);
		await pressByKey(page, toAnswer);
		assert.deepEqual(await page.evaluate(`[${newestAnswerStartsInSight}, ${toAnswerShown}, ${cursorOn(q(".replies > li:last-child .answer"))}]`), [true, null, true]);

		await arrives("Answer ready", () => sendQuestion(page), release);
		await scrollChatTo(page, 100);
		await page.wait(100);
		assert.equal(await page.evaluate(toAnswerShown), "Answer ready", "it stays while the answer is out of sight");
		await scrollChatTo(page, 1_000_000);
		await page.waitFor(`${toAnswerShown} === null`);
		await scrollChatTo(page, 300);
		await page.wait(100);
		assert.equal(await page.evaluate(toAnswerShown), null, "an answer that was seen is not offered again");

		await page.evaluate(guideReplies(hintStep));
		await holdReplies(page);
		await arrives("Hint ready", () => page.evaluate(`${guideMeThrough}.click()`), release);
		await page.click(toAnswer);
		await page.waitFor(`${toAnswerShown} === null && ${q(".guide-panel")}.getBoundingClientRect().top < ${q(".composer .box")}.getBoundingClientRect().top`);
		await arrives("Hint ready", () => page.evaluate(`${q(".choice")}.click()`), release);
		await page.evaluate(`${byText("button", "Stop guiding")}.click()`);

		await page.evaluate("tutor.ask = () => new Promise((settle) => { window.__fail = () => { settle({ shown: 'problem', message: 'Claude is busy.' }); }; })");
		await arrives("Not answered", () => sendQuestion(page), () => page.evaluate("window.__fail()"));
	}),
);

test("an answer leaves the page at an earlier question found in Search meanwhile, and at the start of a new chat's long first question", { skip }, async (t: TestContext) => {
	await withWindow(t, "set=small&replies=12", async (page) => {
		await openChat(page, 12);
		await holdReplies(page);
		await sendQuestion(page);
		await openSearch(page);
		await page.type("Question 2:");
		await page.waitFor(q("#palette-results .in-chat"));
		await page.click(q("#palette-results .in-chat"));
		await page.waitFor(`${q("input[name=query]")} === null`);
		const at = await scrollOf(page, "#scroll");
		assert.ok(at > 0 && (await page.evaluate<boolean>(`${q(".reply.pending")}.getBoundingClientRect().top > innerHeight`)), "Search went to an earlier question");
		await releaseReply(page);
		await page.waitFor(answeredWhole);
		assert.deepEqual(await page.evaluate(`[${scrollTopNow}, ${toAnswerShown}]`), [at, "Answer ready"]);
	});
	await withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await holdReplies(page);
		await page.click(questionBox);
		await page.type("and what does the river do next ".repeat(120));
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".reply.pending"));
		await scrollChatTo(page, 60);
		await releaseReply(page);
		await page.waitFor(answeredWhole);
		assert.deepEqual(await page.evaluate(`[${scrollTopNow}, ${toAnswerShown}]`), [60, "Answer ready"]);
		await page.click(toAnswer);
		assert.deepEqual(await page.evaluate(`[${newestAnswerStartsInSight}, ${toAnswerShown}]`), [true, null]);
	});
});

test("a Guide me step written for one chat offers nothing in another chat of the class that is being read, nor does the answer to a question, which stays with its own chat (issue 916)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const other = byText(".chat-row", "Why does infiltration slow down");
		await page.evaluate(guideReplies(hintStep));
		await openChat(page, 12);
		await page.evaluate("window.__show = tutor.showConversation");
		await holdReplies(page);
		await page.evaluate("tutor.showConversation = window.__show");
		await sendQuestion(page);
		const own = byText(".chat-row", "What is base flow");
		const otherOpen = `${q(".reply.pending")} === null && ${other}.getAttribute("aria-current") === "page" && document.querySelectorAll(".replies > li").length === 12`;
		await page.evaluate(`${other}.click()`);
		await page.waitFor(otherOpen);
		assert.equal(await page.evaluate<string>(`${q(".still-answering span")}.textContent`), "Still answering your question in another chat.");
		await page.evaluate(`${own}.click()`);
		await page.waitFor(`${q(".reply.pending")} !== null && document.querySelectorAll(".replies > li").length === 13`);
		await page.evaluate(`${other}.click()`);
		await page.waitFor(otherOpen);
		await page.wait(100);
		assert.equal(await scrollChatTo(page, 300), 300);
		await releaseReply(page);
		await page.waitFor(`${q(".still-answering")} === null`);
		assert.deepEqual(await page.evaluate(`[${scrollTopNow}, ${toAnswerShown}, document.querySelectorAll(".replies > li").length]`), [300, null, 12]);
		await page.evaluate(`${own}.click()`);
		await page.waitFor(`${own}.getAttribute("aria-current") === "page" && document.querySelectorAll(".replies > li").length === 12`);
		await page.evaluate(`${guideMeThrough}.click()`);
		await page.waitFor(q(".stop-answer"));
		await page.click(other);
		await page.waitFor(`${q(".guide-card")} === null && document.querySelectorAll(".replies > li").length === 12`);
		await page.wait(100);
		assert.equal(await scrollChatTo(page, 300), 300);
		await releaseReply(page);
		await page.waitFor(`${q(".still-answering")} === null`);
		assert.deepEqual(await page.evaluate(`[${scrollTopNow}, ${toAnswerShown}]`), [300, null]);
	}),
);

test("a window made larger again while waiting, or zoomed out, does not count as scrolling up, also beside an open source, and one jump up after it does", { skip }, async (t: TestContext) => {
	const sizes: Record<string, [number, number][]> = {
		"narrower, then taller": [[900, 700], [900, 800]],
		"narrower, then wider": [[800, 700], [860, 700]],
		"narrower, then wider and taller": [[760, 700], [900, 800]],
		"zoomed to 200%, then 150%": [[640, 400], [853, 533]],
	};
	await withWindow(t, "set=small&replies=12", async (page) => {
		await openChat(page, 12);
		await holdReplies(page);
		const resize = async ([width, height]: [number, number]): Promise<void> => {
			await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
			await page.waitFor(`innerWidth === ${String(width)} && innerHeight === ${String(height)} && ${sidebarsRest}`);
			await page.wait(100);
		};
		await resize([1200, 800]);
		await sendQuestion(page);
		await resize([1500, 800]);
		const notchUp = await page.evaluate<number>(`(() => { const chat = ${q("#scroll")}; chat.scrollTop -= 100; return chat.scrollTop; })()`);
		await page.wait(100);
		await releaseReply(page);
		await page.waitFor(answeredWhole);
		assert.deepEqual(await page.evaluate(`[${scrollTopNow}, ${toAnswerShown}]`), [notchUp, "Answer ready"], "wider, then one notch up");
		for (const source of [false, true]) {
			for (const [name, steps] of Object.entries(sizes)) {
				for (const jumps of name === "narrower, then taller" ? [false, true] : [false]) {
					const which = `${name}${source ? ", source open" : ""}${jumps ? ", then a jump" : ""}`;
					await resize([1280, 800]);
					await sendQuestion(page);
					if (source) {
						await page.evaluate(`[...document.querySelectorAll(".replies .cite")].at(-1).click()`);
						await page.waitFor(`${q(".source-head .back")} !== null && ${sidebarsRest}`);
					}
					for (const step of steps) {
						await resize(step);
					}
					if (jumps) {
						await scrollChatTo(page, 300);
					}
					await releaseReply(page);
					await page.waitFor(answeredWhole);
					assert.deepEqual(await page.evaluate(`[${jumps ? `${scrollTopNow} === 300` : newestAnswerStartsInSight}, ${toAnswerShown}]`), [true, jumps ? "Answer ready" : null], which);
					await page.evaluate(`${q(".source-head .back")}?.click()`);
					await page.waitFor(sidebarsRest);
				}
			}
		}
	});
});

test("a notice with Undo, of one line or two, stands below the button that goes to the answer, and covers none of it, also in the smallest window", { skip }, async (t: TestContext) => {
	const longName = "Regional hydrology and the management of shared rivers";
	for (const size of [undefined, smallest]) {
		await withWindow(t, "set=small&replies=12", async (page) => {
			await openHydrology(page);
			await page.click(q(".section-head [aria-label='New class']"));
			await page.waitFor(q(".make input"));
			await page.type(longName);
			await enter(page);
			await page.waitFor(byText(".class-toggle", longName));
			await openChat(page, 12);
			await holdReplies(page);
			await sendQuestion(page);
			await scrollChatTo(page, 300);
			await releaseReply(page);
			await page.waitFor(answeredWhole);
			const heights: number[] = [];
			for (const [index, name] of [longName, "Cell Biology"].entries()) {
				await chooseByKey(page, q(`[aria-label='More for ${name}']`), "Delete");
				await page.waitFor(`document.querySelectorAll(".toast-undo").length === ${String(index + 1)} && ${q(".toasts")}.getAnimations({ subtree: true }).every((each) => each.playState === "finished")`);
				const seen = await page.evaluate<{ top: number; height: number }[]>(`[...document.querySelectorAll(".toast")].flatMap((each) => { const { left, top, width, height } = each.getBoundingClientRect(); return each.contains(document.elementFromPoint(left + width / 2, top + height / 2)) ? [{ top, height }] : []; })`);
				const bottom = await page.evaluate<number>(`${toAnswer}.getBoundingClientRect().bottom`);
				assert.ok(seen.length > 0 && seen.every(({ top }) => bottom <= top), `${name}: ${String(bottom)} is above ${JSON.stringify(seen)}`);
				heights.push(seen[0]?.height ?? 0);
			}
			const [two = 0, one = 0] = heights;
			assert.ok(size === undefined || two > one, `the long name takes two lines: ${JSON.stringify(heights)}`);
		}, size);
	}
});

test("a student who stayed at the end of the chat is shown the answer, also after a nudge of the page, words typed meanwhile and a source opened and closed", { skip }, async (t: TestContext) => {
	const ways: Record<string, (page: WindowPage) => Promise<void>> = {
		stayed: () => Promise.resolve(),
		nudged: async (page) => {
			await page.evaluate(`${q("#scroll")}.scrollTop -= 30`);
		},
		typed: async (page) => {
			await page.click(questionBox);
			await page.type("and then what happens to it ".repeat(20));
		},
		"source opened": async (page) => {
			await page.evaluate(`[...document.querySelectorAll(".replies .cite")].at(-1).click()`);
			await page.waitFor(`${q(".source-head .back")} !== null && ${sidebarsRest}`);
		},
		"scrolled up and back": async (page) => {
			await scrollChatTo(page, 300);
			await page.wait(50);
			await scrollChatTo(page, 1_000_000);
		},
	};
	await withWindow(t, "set=small&replies=12", async (page) => {
		await openChat(page, 12);
		await holdReplies(page);
		for (const [name, way] of Object.entries(ways)) {
			await sendQuestion(page);
			await way(page);
			await page.wait(50);
			await releaseReply(page);
			await page.waitFor(answeredWhole);
			assert.deepEqual(await page.evaluate(`[${newestAnswerStartsInSight}, ${toAnswerShown}]`), [true, null], name);
			await page.evaluate(`${q(".source-head .back")}?.click()`);
			await page.evaluate(`${questionBox}.select()`);
			await page.key("Backspace", "Backspace", 8);
			await page.waitFor(sidebarsRest);
		}
	});
});

test("an answer not gone to yet is still offered after a look at Files, and no longer once the next question is sent or Stop was pressed while reading", { skip }, async (t: TestContext) => {
	await withWindow(t, "set=small&replies=12", async (page) => {
		await openChat(page, 12);
		await holdReplies(page);
		await sendQuestion(page);
		await scrollChatTo(page, 300);
		await releaseReply(page);
		await page.waitFor(answeredWhole);
		await goTab(page, "Files");
		await goTab(page, "Ask");
		assert.deepEqual(await page.evaluate(`[${scrollTopNow}, ${toAnswerShown}]`), [300, "Answer ready"]);
		await sendQuestion(page);
		assert.equal(await page.evaluate(toAnswerShown), null);
	});
	await withWindow(t, "set=small&replies=12&askDelay=60000", async (page) => {
		await openChat(page, 12);
		await sendQuestion(page);
		await scrollChatTo(page, 300);
		await page.evaluate(`${q(".stop-answer")}.click()`);
		await page.waitFor(answeredWhole);
		assert.deepEqual(await page.evaluate(`[${scrollTopNow}, ${toAnswerShown}]`), [300, null]);
	});
});

test("a renamed class keeps its places and an answer not yet seen, and a rename does not move the chat being read", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		await page.evaluate(`(() => {
			const { listClasses, renameClass } = tutor;
			let name = "Hydrology";
			tutor.renameClass = (from, to) => { name = to; return renameClass(from, to); };
			tutor.listClasses = async () => { const view = await listClasses(); return { ...view, classes: view.classes.map((each) => each.name === "Hydrology" ? { ...each, name } : each) }; };
		})()`);
		const rename = async (from: string, to: string): Promise<void> => {
			await rowMenu(page, q(`[aria-label='More for ${from}']`), "Rename");
			await page.waitFor(cursorOn(q("input[name=rename]")));
			await page.evaluate(`${q("input[name=rename]")}.select()`);
			await page.type(to);
			await press(page, "Enter", "Enter", "\r");
			await page.waitFor(byText(".class-toggle", to));
			await page.wait(50);
		};
		await openChat(page, 12);
		await rename("Hydrology", "Rivers");
		await scrollChatTo(page, 300);
		await rename("Rivers", "Hydrology");
		assert.equal(await scrollOf(page, "#scroll"), 300, "the chat stays put when its class is named back");

		await scrollChatTo(page, 700);
		await goTab(page, "Files");
		await rename("Hydrology", "Rivers");
		await goTab(page, "Ask");
		assert.equal(await scrollOf(page, "#scroll"), 700, "the place left before the rename");

		await holdReplies(page);
		await sendQuestion(page);
		await scrollChatTo(page, 300);
		await goTab(page, "Files");
		await releaseReply(page);
		await rename("Rivers", "Hydrology");
		await goTab(page, "Ask");
		assert.equal(await page.evaluate<boolean>(newestAnswerStartsInSight), true, "the answer that came in before the rename is in sight");
	}),
);

test("a chat that takes a deleted chat's number, or a class that takes a deleted class's name, does not open at the old place", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		await page.evaluate("(() => { const { deleteConversation, deleteClass } = tutor; window.__deleted = 0; tutor.deleteConversation = (...given) => { window.__deleted++; return deleteConversation(...given); }; tutor.deleteClass = (...given) => { window.__deleted++; return deleteClass(...given); }; })()");
		for (const [index, more] of [".class[data-chosen] .chat-item:has([aria-current]) .more", "[aria-label='More for Hydrology']"].entries()) {
			await openChat(page, 12);
			await page.waitFor(sidebarsRest);
			const opened = await scrollOf(page, "#scroll");
			await scrollChatTo(page, 300);
			await rowMenu(page, q(more), "Delete");
			await page.waitUntil(`window.__deleted === ${String(index + 1)}`, 15_000);
			await page.waitFor(byText(".chat-row", "What is base flow"));
			await openChat(page, 12);
			assert.notEqual(opened, 300);
			assert.equal(await scrollOf(page, "#scroll"), opened, more);
		}
	}),
);

test("a chat moved to another class opens there at the place it was left, or at an answer not yet seen", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		await page.evaluate("window.__show = tutor.showConversation");
		const moveTo = async (name: string): Promise<void> => {
			await rowMenu(page, `${byText(".chat-item", "What is base flow")}.querySelector(".more")`, "Move to another class");
			await page.waitFor(byText(".popup .menu-item", name));
			await page.click(byText(".popup .menu-item", name));
			await page.waitFor(`${byText(".class-toggle", name)}.getAttribute("aria-current") !== null`);
			await goTab(page, "Ask");
			await page.waitFor("document.querySelectorAll('.replies > li').length === 12");
		};
		await openChat(page, 12);
		await holdReplies(page);
		await sendQuestion(page);
		await scrollChatTo(page, 300);
		await goTab(page, "Files");
		await releaseReply(page);
		await page.waitFor(`${q(".toast-open")} !== null`);
		await page.evaluate("tutor.showConversation = window.__show");
		await moveTo("Cell Biology");
		assert.equal(await page.evaluate<boolean>(newestAnswerStartsInSight), true, "the answer not yet seen");

		await openChat(page, 12);
		await scrollChatTo(page, 300);
		await moveTo("Medieval Trade");
		assert.equal(await scrollOf(page, "#scroll"), 300, "the place left");
	}),
);

test("an answer seen because the next question was asked from Search does not move the chat on later visits", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		await openChat(page, 12);
		await holdReplies(page);
		await sendQuestion(page);
		await goTab(page, "Files");
		await releaseReply(page);
		await openSearch(page);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await page.type("What does the recession limb show");
		await page.waitFor(byText("#palette-results [role=option]", "Ask"));
		await page.click(byText("#palette-results [role=option]", "Ask"));
		await page.waitFor(q(".reply.pending"));
		await releaseReply(page);
		await page.waitFor(`document.querySelectorAll('.replies > li').length === 14 && ${q(".reply.pending")} === null`);
		await scrollChatTo(page, 300);
		await goTab(page, "Files");
		await goTab(page, "Ask");
		assert.equal(await scrollOf(page, "#scroll"), 300);
	}),
);

test("two new chats whose questions failed each come back where they were left", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.evaluate('tutor.ask = () => Promise.resolve({ shown: "problem", message: "Claude is busy." })');
		const failLong = async (name: string): Promise<void> => {
			await page.click(q('[aria-label="New chat in Hydrology"]'));
			for (const [failed, part] of ["first", "second", "third"].entries()) {
				await page.evaluate(`${questionBox}.select()`);
				await page.type(`${name} ${part} `.repeat(200));
				await enter(page);
				await page.waitFor(`document.querySelectorAll(".chat .failed-acts").length === ${String(failed + 1)}`);
			}
		};
		const open = async (name: string): Promise<void> => {
			await page.click(byText(".draft-row", name));
			await page.waitFor(`${q(".content .scroll")}?.textContent.includes(${JSON.stringify(`${name} first`)})`);
		};
		await failLong("Glacier");
		await failLong("Volcano");
		await page.evaluate(`${q(pageScroll)}.scrollTop = 120`);
		await open("Glacier");
		await page.evaluate(`${q(pageScroll)}.scrollTop = 300`);
		await open("Volcano");
		assert.equal(await page.evaluate(`${q(pageScroll)}.scrollTop`), 120);
		await open("Glacier");
		assert.equal(await page.evaluate(`${q(pageScroll)}.scrollTop`), 300);
	}),
);

test("scrolling a chat while a side panel still slides is not undone", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		await openChat(page, 12);
		await page.evaluate("document.documentElement.style.setProperty('--open', '1s')");
		for (const input of ['new WheelEvent("wheel", { bubbles: true })', 'new PointerEvent("pointerdown", { bubbles: true })', 'new KeyboardEvent("keydown", { bubbles: true, key: "PageDown" })']) {
			await page.click(q(".replies > li .cite"));
			await page.waitFor(`${q(".source-scroll .row.marked")} !== null && ${sidebarsRest}`);
			await scrollChatTo(page, 300);
			const seen = await page.evaluate(`(async () => {
				const frames = async () => { for (let frame = 0; frame < 3; frame++) await new Promise((done) => { requestAnimationFrame(done); }); };
				${byText(".nav-row", "Home")}.click();
				const slides = ${q(".app")}.getAnimations();
				for (const slide of slides) slide.pause();
				await frames();
				${byText(".class-toggle", "Hydrology")}.click();
				await frames();
				const chat = ${q("#scroll")};
				chat.dispatchEvent(${input});
				chat.scrollTop = 900;
				await frames();
				const seen = { sliding: ${q(".app")}.getAnimations().length > 0, at: chat.scrollTop };
				for (const slide of slides) slide.play();
				return seen;
			})()`);
			assert.deepEqual(seen, { sliding: true, at: 900 }, input);
			await page.waitFor(sidebarsRest);
		}
	}),
);

test("the previews of a chat's sources take no layout until one is pointed at or reached with the keyboard, and then show their words", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=6", async (page) => {
		await openChat(page, 6);
		await page.waitFor(q(".preview-text"));
		const laidOut = "[...document.querySelectorAll('.preview')].filter((each) => each.getClientRects().length > 0)";
		assert.equal(await page.evaluate<number>(`${laidOut}.length`), 0);
		const shown = `${laidOut}.map((each) => [getComputedStyle(each).opacity, each.textContent.length > 20].join())`;
		await page.evaluate(`${q(".replies > li:last-child .cite")}.scrollIntoView({ block: "center" })`);
		const chip = await page.centreOf(q(".replies > li:last-child .cite"));
		await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...chip });
		await page.waitFor(`${shown}.join() === "1,true"`);
		await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
		await page.waitFor(`${laidOut}.length === 0`);
		await page.key("Tab", "Tab", 9);
		await page.evaluate(`${q(".replies > li:last-child .cite")}.focus({ focusVisible: true })`);
		await page.waitFor(`${shown}.join() === "1,true"`);
	}),
);

test("selected text stays selected across an unrelated update", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=6", async (page) => {
		await startImport(page);
		await openChat(page, 6);
		const expected = await page.evaluate<string>(`(() => { const p = document.querySelector('.replies > li .answer p.text'); const r = document.createRange(); r.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString(); })()`);
		assert.ok(expected.length > 100, "the selected answer text is long enough to test");
		await page.tick();
		await page.wait(100);
		assert.equal(await page.evaluate<string>("getSelection().toString()"), expected, "the minute tick kept the selection");
		const pagesDrawn = await pagesDrawnFrom(page);
		await page.waitUntil(pagesDrawn);
		assert.ok(await page.evaluate<boolean>(pagesDrawn), "import steps were drawn after the selection was made");
		assert.equal(await page.evaluate<string>("getSelection().toString()"), expected, "import steps kept the selection");
		await stopImport(page);
	}),
);

test("Guide me: after an answer, a choice, a hint, a try that fails, Stop guiding or Explain it to me, the next words can be typed without a click, also when Chrome reports no cursor change, as when another window is in front, and a cursor or selected text elsewhere stays where it is", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		const question = q("textarea[name=question]");
		const answer = q(".guide-free textarea[name=answer]");
		const act = (name: string): string => byText(".guide-act", name);
		const typesInto = async (box: string, after: string): Promise<void> => {
			await page.evaluate(`${box}.value = ""`);
			await page.type("water");
			assert.equal(await page.evaluate<string>(`${box}.value`), "water", `words typed after ${after}`);
		};
		const step = async (send: () => Promise<void>, whileWaiting?: () => Promise<void>): Promise<void> => {
			await send();
			await page.waitFor(`window.__reply !== undefined && ${q(".guide-card .waiting")} !== null`);
			await whileWaiting?.();
			await page.evaluate("(() => { __reply(); window.__reply = undefined; })()");
			await page.waitFor(`${q(".guide-card")} !== null && ${q(".guide-card .waiting")} === null`);
		};
		const enter = (): Promise<void> => page.key("Enter", "Enter", 13);
		const choose = (): Promise<void> => page.click(q(".choice"));
		const selectEarlierAnswer = (): Promise<void> => page.evaluate("getSelection().selectAllChildren(document.querySelector('.replies > li .answer p.text'))");
		const assertStillSelected = async (when: string): Promise<void> => {
			assert.ok((await page.evaluate<string>("getSelection().toString()")).length > 100, `text selected while waiting stays selected when ${when}`);
		};
		const hideCursorChanges = (): Promise<void> => page.evaluate("window.addEventListener('focusin', window.__hide = (event) => { event.stopPropagation(); }, true)");
		const showCursorChanges = (): Promise<void> => page.evaluate("window.removeEventListener('focusin', window.__hide, true)");
		await page.evaluate(`(() => {
			const hint = (className, step) => ({ shown: "hint", className, notice: null, hint: "Reread the page.", citations: [], question: "Step " + step, choices: ["Groundwater", "Rain"] });
			tutor.guide = (className, question, move, turns) => new Promise((done) => { window.__reply = () => done(window.__fails ? { shown: "problem", message: "Claude is busy." } : hint(className, turns.length + 1)); });
		})()`);
		await openChat(page, 2);
		const appearsLastAndMovesTheButtonsAfterIt = q("[aria-label='Where this sits on the Map']");
		await page.waitFor(appearsLastAndMovesTheButtonsAfterIt);

		await step(() => page.click(q("[aria-label='Guide me through this']")));
		await typesInto(question, "Guide me through this");
		await step(choose);
		await typesInto(question, "a choice");
		await page.click(q("[aria-label='Free response']"));
		await page.type("rain");
		await step(enter);
		await typesInto(answer, "an answer sent with Enter");
		await step(() => page.click(q(".guide-send")));
		await typesInto(answer, "an answer sent with its arrow");
		await step(() => page.click(act("Give me a hint")));
		await typesInto(answer, "a hint");
		await page.evaluate("window.__fails = true");
		await step(() => page.click(q(".guide-send")));
		assert.equal(await page.evaluate(`document.activeElement === ${answer} && ${answer}.value`), "water", "a try that fails leaves the cursor in the answer it kept");
		await step(enter, selectEarlierAnswer);
		await assertStillSelected("a try fails");
		await page.evaluate("window.__fails = false");

		await page.click(answer);
		await step(enter, async () => {
			await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('search'); })");
			await page.type("hydro");
		});
		await page.type("logy");
		assert.equal(await page.evaluate(`${q("input[name=query]")}.value`), "hydrology", "Search keeps the cursor when the next step arrives");
		await page.key("Escape", "Escape", 27);
		await page.click(answer);
		await page.type("rain");
		await step(enter, async () => {
			await page.click(q("[aria-label='More for Cell Biology']"));
			await page.click(byText(".popup .menu-item", "Rename"));
			await page.type("Cells and ");
		});
		await page.type("tissues");
		assert.equal(await page.evaluate(`${q("input[name=rename]")}.value`), "Cells and tissues", "a name being changed keeps the cursor when the next step arrives");
		await page.key("Escape", "Escape", 27);

		await page.click(answer);
		await page.type("rain");
		await step(enter, selectEarlierAnswer);
		await assertStillSelected("the next step arrives");

		await page.click(act("Stop guiding"));
		await typesInto(question, "Stop guiding");
		await step(() => page.click(q("[aria-label='Guide me through this']")), hideCursorChanges);
		await showCursorChanges();
		assert.ok(await page.evaluate<boolean>(`document.activeElement === ${question}`), "a step that arrives while Chrome reports no cursor change puts the cursor in the question box");
		await step(choose);
		await page.click(act("Explain it to me"));
		await typesInto(question, "Explain it to me");
	}),
);

test("keyboard focus returns to the button that was pressed also when a Guide me step arrives before what it asked for: Add files in Files, Try again on Home", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2&claude=unknown", async (page) => {
		const addFiles = q(".add-tile");
		const tryAgain = q(".claude-foot.unknown .act");
		const stepsDone = "(Object.values(__harness.calls.findLast((each) => each.call === 'keepDrafts')?.args[0] ?? {}).find((each) => each.guide !== undefined)?.guide.shown.length ?? -1)";
		const stepArrivesFirst = async (startStep: string, leaveAsk: () => Promise<void>, button: string, name: string): Promise<void> => {
			await page.click(q("[role=tab][aria-label=Ask]"));
			await page.click(startStep);
			await leaveAsk();
			await page.evaluate("window.__answer = undefined");
			await page.click(button);
			await page.waitFor(`window.__answer !== undefined && ${button}.disabled`);
			const before = await page.evaluate<number>(stepsDone);
			await page.evaluate("__step()");
			await page.waitFor(`${stepsDone} === ${String(before + 1)}`);
			assert.ok(await page.evaluate<boolean>(`${button}.disabled`), `the step arrives while ${name} is still waiting`);
			await page.evaluate("__answer()");
			await page.waitFor(`!${button}.disabled`);
			assert.ok(await page.evaluate<boolean>(`document.activeElement === ${button}`), `${name} has focus again once it is enabled`);
		};
		await openChat(page, 2);
		await page.evaluate(`(() => {
			const { status } = tutor;
			__harness.chosen = ["/fictional/new-a.pdf"];
			tutor.chooseFiles = () => new Promise((done) => { window.__answer = () => done([]); });
			tutor.status = () => new Promise((done) => { window.__answer = () => done(status()); });
			tutor.guide = (className) => new Promise((done) => { window.__step = () => done({ shown: "hint", className, notice: null, hint: "Reread the page.", citations: [], question: "Which one?", choices: ["Groundwater", "Rain"] }); });
		})()`);
		await stepArrivesFirst(q("[aria-label='Guide me through this']"), () => openFiles(page), addFiles, "Add files");
		await stepArrivesFirst(q(".choice"), () => page.click(byText(".nav-row", "Home")), tryAgain, "Try again");
	}),
);

test("typed text, caret and focus stay in the question box while import steps arrive", { skip }, (t: TestContext) =>
	withWindow(t, "set=big", async (page) => {
		await startImport(page);
		await openHydrology(page);
		await page.click(q("[role=tab][aria-label=Ask]"));
		await page.click(q("textarea[name=question]"));
		await page.type("What drives base flow in late summer");
		await page.evaluate(`${q("textarea[name=question]")}.setSelectionRange(5, 11, "forward")`);
		const pagesDrawn = await pagesDrawnFrom(page);
		await page.waitUntil(pagesDrawn);
		const after = await page.evaluate<{ value: string; start: number | null; end: number | null; focused: boolean; drawn: boolean }>(`(() => { const t = ${q("textarea[name=question]")}; return { value: t.value, start: t.selectionStart, end: t.selectionEnd, focused: document.activeElement === t, drawn: ${pagesDrawn} }; })()`);
		assert.ok(after.drawn, "import steps were drawn while the question box held the text");
		assert.equal(after.value, "What drives base flow in late summer");
		assert.equal(after.start, 5);
		assert.equal(after.end, 11);
		assert.equal(after.focused, true);
		await stopImport(page);
	}),
);

test("coming back to the window asks Claude's state again and leaves the question box alone", { skip }, (t: TestContext) =>
	withWindow(t, "set=big&claude=ready", async (page) => {
		await openHydrology(page);
		await page.click(q("[role=tab][aria-label=Ask]"));
		await page.click(q("textarea[name=question]"));
		await page.type("What drives base flow");
		await page.evaluate(`${q("textarea[name=question]")}.setSelectionRange(5, 11, "forward")`);
		const asked = "__harness.calls.filter((each) => each.call === 'status').length";
		const before = await page.evaluate<number>(asked);
		await page.evaluate("void window.dispatchEvent(new Event('focus'))");
		await page.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
		assert.equal(await page.evaluate<number>(asked), before + 1);
		const after = await page.evaluate(`(() => { const t = ${q("textarea[name=question]")}; return [t.value, t.selectionStart, t.selectionEnd, document.activeElement === t]; })()`);
		assert.deepEqual(after, ["What drives base flow", 5, 11, true]);
	}),
);

async function pressWhileUpdating(page: WindowPage, selector: string, between: () => Promise<void>): Promise<string> {
	await page.evaluate(`(${selector}).scrollIntoView({ block: "center" })`);
	await page.waitFor(settledUnderPointer(selector));
	const at = await page.centreOf(selector);
	const under = await page.evaluate<string>(`(() => { const e = document.elementFromPoint(${String(at.x)}, ${String(at.y)}); const b = e?.closest('button'); return b ? b.className + ' | ' + (b.getAttribute('aria-label') ?? b.textContent.trim()) : 'no button'; })()`);
	await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
	await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
	await page.wait(100);
	await between();
	await page.wait(250);
	await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
	await page.wait(300);
	return under;
}

test("once a file's last page is read its bar moves and is never full, and keeps still for people who ask for less motion", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await startImport(page);
		const lastPageRead = `(() => {
			for (const listener of __harness.listeners.progress) listener({ step: "read", file: "/fictional/new-a.pdf", unit: "page", number: 1000, of: 1000, batch: 1 });
			const bar = ${q(".file-card.loading .bar")}, fill = bar.firstElementChild;
			const along = () => { const b = bar.getBoundingClientRect(), f = fill.getBoundingClientRect(); return [f.left - b.left, f.right - b.left].map((x) => Math.round((x / b.width) * 100)); };
			const [moving] = fill.getAnimations();
			if (moving === undefined) return [along()];
			return [0, 1200].map((at) => { moving.currentTime = at; return along(); });
		})()`;
		assert.deepEqual(await page.evaluate<number[][]>(lastPageRead), [[0, 40], [60, 100]]);
		await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
		assert.deepEqual(await page.evaluate<number[][]>(lastPageRead), [[0, 40]]);
		await stopImport(page);
	}),
);

const stopAdding = byText(".files-head .quiet-button", "Stop adding");
const stopsOnFiles = "[...document.querySelectorAll('.files-screen button')].filter((b) => /^Stop/.test(b.getAttribute('aria-label') ?? b.textContent.trim())).length";
const boxOf = (selector: string): string => `JSON.stringify((${selector}).getBoundingClientRect())`;
const readingCard = (file: string): string => `[...document.querySelectorAll('.file-card.loading')].some((c) => c.getAttribute('aria-label').startsWith(${JSON.stringify(`${file}: Reading`)}))`;
const finishFileThenWaitFor = (page: WindowPage, expression: string) => async (): Promise<void> => {
	await page.evaluate("__harness.finishFileAfterNextPage = true");
	await page.waitFor(expression);
};

test("the arrow keys keep Search's selected row in view in the smallest window, and typing after them shows the first match", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=big",
		async (page) => {
			await openSearch(page);
			await page.waitFor("document.querySelectorAll('#palette-results [role=option]').length === 12");
			const outOfView: string[] = [];
			const look = async (after: string): Promise<void> => {
				const row = await page.evaluate<{ label: string; shown: boolean }>(`(() => { const list = ${q("#palette-results")}.getBoundingClientRect(); const row = ${q("#palette-results [aria-selected=true]")}; const box = row.getBoundingClientRect(); return { label: row.textContent, shown: box.top >= list.top && box.bottom <= list.bottom }; })()`);
				if (!row.shown) outOfView.push(`${after}: ${row.label}`);
			};
			for (let press = 1; press <= 12; press++) {
				await page.key("ArrowDown", "ArrowDown", 40);
				await look(`Down ${String(press)}`);
			}
			await page.key("ArrowUp", "ArrowUp", 38);
			await look("Up from the first row");
			await page.type("e");
			await look("typing");
			assert.deepEqual(outOfView, [], "the selected row is always inside the list");
		},
		smallest,
	),
);

test("Tab passes over the chats of a folded class and reaches them once it is open", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.waitFor(`${cellBiologyRows} > 0`);
		const stopsAfter = async (presses: number): Promise<string[]> => {
			await page.evaluate(`${byText(".class-toggle", "Cell Biology")}.focus()`);
			const stops: string[] = [];
			for (let press = 1; press <= presses; press++) {
				await page.key("Tab", "Tab", 9);
				stops.push(await page.evaluate<string>("document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent"));
			}
			return stops;
		};
		assert.deepEqual(await stopsAfter(4), ["Show chats in Cell Biology", "More for Cell Biology", "New chat in Cell Biology", "Medieval Trade"]);
		await openCellBiology(page);
		assert.deepEqual(await stopsAfter(4), ["Hide chats in Cell Biology", "More for Cell Biology", "New chat in Cell Biology", "Chat: How is a rating curve built (Cell Biology 2)?"]);
	}),
);

test("a press on Undo or Stop lands when updates arrive between press and release", { skip }, async (t: TestContext) => {
	await withWindow(t, "set=big", async (page) => {
		await startImport(page);
		await openFiles(page);
		const under = await pressWhileUpdating(page, stopAdding, () => page.tick().then(() => undefined));
		assert.equal(await page.evaluate<number>("__harness.stopCalls"), 1, `the Stop press reached the bridge exactly once (pressed on: ${under})`);
		await page.waitFor("document.body.textContent.includes('Stopped.')");
		await stopImport(page);
	});
	await withWindow(t, "set=big", async (page) => {
		await startImport(page);
		await openHydrology(page);
		await openCellBiology(page);
		const rowsBefore = await page.evaluate<number>(cellBiologyRows);
		await page.evaluate(`(() => { const e = [...document.querySelectorAll('.chat-row')].find((x) => x.textContent.includes('Cell Biology')); const r = e.getBoundingClientRect(); e.closest('li').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); })()`);
		await page.wait(150);
		await page.click(byText(".popup .menu-item", "Delete"));
		await page.waitFor(q(".toast-undo"));
		assert.ok((await page.evaluate<number>(cellBiologyRows)) < rowsBefore, "the delete removed a chat");
		await pressWhileUpdating(page, q(".toast-undo"), () => page.tick().then(() => undefined));
		assert.equal(await page.evaluate<number>(cellBiologyRows), rowsBefore, "the Undo press restored the deleted chat");
		await stopImport(page);
	});
});

test("a file deleted just before the window closes is deleted, though its Undo was still on screen", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openFiles(page);
		await page.evaluate("tutor.deleteFile = (...given) => { localStorage.setItem('deleted', JSON.stringify(given)); return Promise.resolve({ shown: 'done' }); }");
		await page.evaluate(`(() => { const e = ${q(".file-card")}; const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); })()`);
		await page.waitFor(byText(".popup .menu-item", "Delete"));
		await page.click(byText(".popup .menu-item", "Delete"));
		await page.waitFor(q(".toast-undo"));
		assert.equal(await page.evaluate<string | null>("localStorage.getItem('deleted')"), null, "the delete waits while its Undo is on screen");
		await page.send("Page.navigate", { url: await page.evaluate<string>("location.origin + '/style.css'") });
		assert.equal(await page.evaluate<string>("location.pathname"), "/style.css", "the window's page is gone");
		assert.equal(await page.evaluate<string | null>("localStorage.getItem('deleted')"), JSON.stringify(["Hydrology", "d-hyd-0"]));
	}),
);

test("a question asked while a deleted file still has its Undo on screen deletes the file first, and the notice goes away", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openFiles(page);
		await page.evaluate("(() => { globalThis.sent = []; for (const call of ['deleteFile', 'ask']) { const real = tutor[call]; tutor[call] = (...given) => { sent.push([call, given[0], given[1]]); return call === 'ask' ? real(...given) : Promise.resolve({ shown: 'done' }); }; } })()");
		await page.evaluate(`(() => { const e = ${q(".file-card")}; const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); })()`);
		await page.waitFor(byText(".popup .menu-item", "Delete"));
		await page.click(byText(".popup .menu-item", "Delete"));
		await page.waitFor(q(".toast-undo"));
		await page.click(q("[role=tab][aria-label=Ask]"));
		await page.click(q("textarea[name=question]"));
		await page.type("What is base flow?");
		assert.deepEqual(await page.evaluate("sent"), [], "the delete waits while its Undo is on screen");
		await page.key("Enter", "Enter", 13);
		await page.waitFor("sent.length > 1");
		assert.deepEqual(await page.evaluate("sent"), [["deleteFile", "Hydrology", "d-hyd-0"], ["ask", "Hydrology", "What is base flow?"]]);
		assert.equal(await page.evaluate<boolean>(`${q(".toast")} === null`), true, "the notice is still on screen");
	}),
);

test("Stop adding keeps its place while files finish, so a Stop held across a file's end stops the import (goal: a Stop press always stops the import)", { skip }, async (t: TestContext) => {
	await withWindow(t, "set=big", async (page) => {
		await startImport(page);
		await page.waitFor(stopAdding);
		const under = await pressWhileUpdating(page, stopAdding, finishFileThenWaitFor(page, readingCard("new-b.pdf")));
		assert.equal(await page.evaluate<number>("__harness.stopCalls"), 1, `the Stop held while new-a.pdf finished reached the bridge exactly once (pressed on: ${under})`);
		await page.waitFor("document.body.textContent.includes('Stopped.')");
		assert.equal(await page.evaluate<string>(`${q(".files-head .note")}.textContent`), "Stopped. 1 of 2 files added.", "new-a.pdf was added, new-b.pdf was stopped and new-c.pdf never started");
	});
	await withWindow(t, "set=big", async (page) => {
		await startImport(page);
		await page.waitFor(stopAdding);
		await page.evaluate(`window.__stopAtStart = ${stopAdding}`);
		const boxAtStart = await page.evaluate<string>(boxOf(stopAdding));
		for (const [finishing, next] of [["new-a.pdf", "new-b.pdf"], ["new-b.pdf", "new-c.pdf"]] as const) {
			await finishFileThenWaitFor(page, readingCard(next))();
			const seen = await page.evaluate<{ same: boolean; box: string; stops: number }>(`({ same: ${stopAdding} === window.__stopAtStart, box: ${boxOf(stopAdding)}, stops: ${stopsOnFiles} })`);
			assert.deepEqual(seen, { same: true, box: boxAtStart, stops: 1 }, `after ${finishing} finished, the one Stop is the element and place it was when the import started`);
		}
		const chooserAsks = "__harness.calls.filter((c) => c.call === 'chooseFiles').length";
		assert.equal(await page.evaluate<number>(chooserAsks), 1);
		await pressWhileUpdating(page, stopAdding, finishFileThenWaitFor(page, "document.body.textContent.includes('3 of 3 files added.')"));
		assert.equal(await page.evaluate<number>(chooserAsks), 1, "a Stop held while the import ended did not become a click on Add files, which opens the file chooser");
		assert.equal(await page.evaluate<number>("__harness.stopCalls"), 0);
		assert.equal(await page.evaluate<boolean>(`${byText(".files-head .quiet-button", "Add files")}.disabled`), false, "Add files is back once the import ended");
	});
	await withWindow(t, "set=small", async (page) => {
		const twelve = Array.from({ length: 12 }, (_, i) => `/fictional/new-${String(i + 1).padStart(2, "0")}.pdf`);
		await page.evaluate(`__harness.refuseQuestions = true; __harness.chosen = ${JSON.stringify(twelve)}`);
		await openHydrology(page);
		await page.click(q("textarea[name=question]"));
		await page.type("Who first described the water cycle");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(byText(".cover-button", "Add files that cover it"));
		await page.click(byText(".cover-button", "Add files that cover it"));
		await page.waitFor("__harness.progressSent >= 1");
		const askStop = byText(".import-here .quiet-button", "Stop adding");
		const read = (count: number): string => `document.body.textContent.includes('Adding files: ${String(count)} of 12 read')`;
		await page.waitFor(settledUnderPointer(askStop));
		await page.evaluate(`window.__stopAtStart = ${askStop}`);
		const boxAtStart = await page.evaluate<string>(boxOf(askStop));
		const typeOf = (selector: string): string => `(() => { const s = getComputedStyle(${q(selector)}); return [s.fontSize, s.fontWeight, s.color].join(" "); })()`;
		assert.equal(await page.evaluate<string>(typeOf(".import-here .working > span > span > span")), await page.evaluate<string>(typeOf(".import-here .working > span")), "the file count reads in the same size, weight and colour as the words around it");
		for (let finished = 1; finished <= 10; finished++) {
			await finishFileThenWaitFor(page, read(finished))();
			const seen = await page.evaluate<{ same: boolean; box: string }>(`({ same: ${askStop} === window.__stopAtStart, box: ${boxOf(askStop)} })`);
			assert.deepEqual(seen, { same: true, box: boxAtStart }, `at ${String(finished)} of 12 read, Stop adding is the element and place it was at 0 of 12`);
		}
		const under = await pressWhileUpdating(page, askStop, finishFileThenWaitFor(page, read(11)));
		assert.equal(await page.evaluate<number>("__harness.stopCalls"), 1, `the Stop adding under the unanswered question, held while its count went from 10 to 11 of 12, reached the bridge exactly once (pressed on: ${under})`);
		await page.waitFor("document.body.textContent.includes('Stopped. 11 of 12 files added.')");
	});
});

test("focus goes where each action sends it: a citation's Back, the search field, a rename's text, the question box after send", { skip }, async (t: TestContext) => {
	await withWindow(t, "set=small&replies=3", async (page) => {
		await openChat(page, 3);
		await page.click(q(".replies > li .cite"));
		await page.waitFor("document.querySelector('.source-panel .back') !== null && document.querySelector('.source-scroll .row.marked') !== null");
		assert.equal(await page.evaluate<boolean>(`document.activeElement === ${q(".source-panel .back")}`), true, "opening a citation focuses Back");
		await page.waitFor(sidebarsRest);
		await page.click(q(".source-panel .back"));
		await page.waitFor("document.querySelector('.source-panel') === null");
		await page.wait(100);
		assert.equal(await page.evaluate<boolean>("document.activeElement?.tagName === 'BUTTON' && document.activeElement.classList.contains('cite') && document.activeElement.hasAttribute('data-return')"), true, "Back returns focus to the citation it came from");
	});
	await withWindow(t, "set=small", async (page) => {
		await openSearch(page);
		await page.waitFor(q("input[name=query]"));
		await page.wait(200);
		assert.equal(await page.evaluate<boolean>(`document.activeElement === ${q("input[name=query]")}`), true, "the search button focuses the search field");
	});
	await withWindow(t, "set=small", async (page) => {
		await page.evaluate(`(() => { const e = ${byText(".class-toggle", "Hydrology")}; const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 10 })); })()`);
		await page.wait(150);
		await page.click(byText(".popup .menu-item", "Rename"));
		await page.waitFor(q("input[name=rename]"));
		const renaming = await page.evaluate<{ focused: boolean; start: number | null; end: number | null; length: number }>(`(() => { const i = ${q("input[name=rename]")}; return { focused: document.activeElement === i, start: i.selectionStart, end: i.selectionEnd, length: i.value.length }; })()`);
		assert.deepEqual(renaming, { focused: true, start: 0, end: renaming.length, length: renaming.length }, "the rename text is focused and selected");
	});
	await withWindow(
		t,
		"set=small&moreClasses=20",
		async (page) => {
			const nextTo = async (name: string): Promise<void> => {
				await openSearch(page);
				await page.waitFor(cursorOn(q("input[name=query]")));
				await page.type(name);
				await page.key("Enter", "Enter", 13);
			};
			await nextTo("Seminar 19");
			assert.ok(await page.waitUntil(`${q(".class-toggle[aria-current]")}?.textContent === "Seminar 19" && ${inClassList(".class-toggle[aria-current]")}`), "a class opened in Search is in sight in the class list");
			await page.click(q(".nav-row"));
			await page.evaluate(`${q(".tree")}.scrollTop = 0`);
			const card = byText(".class-card", "Seminar 20");
			await page.waitFor(card);
			await page.evaluate(`${card}.scrollIntoView()`);
			await page.click(`${card}.querySelector(".more")`);
			await page.click(byText(".popup .menu-item", "Rename"));
			await page.waitFor(cursorOn(q("input[name=rename]")));
			assert.equal(await page.evaluate(inClassList("input[name=rename]")), true, "the name field opened from a card on Home is in sight in the class list");
		},
		smallest,
	);
	await withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.click(q("textarea[name=question]"));
		await page.type("What drives base flow in late summer");
		await page.key("Enter", "Enter", 13);
		await page.wait(400);
		assert.equal(await page.evaluate<boolean>(`document.activeElement === ${q("textarea[name=question]")}`), true, "send leaves focus in the question box");
	});
});

test("a settled reply's entrance animation does not replay on a minute tick", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=6", async (page) => {
		await page.evaluate(`(() => { window.__entrances = 0; document.addEventListener('animationstart', (e) => { if (e.target.closest?.('[data-enter^=answer-]')) window.__entrances++; }, true); })()`);
		await openChat(page, 6);
		const newest = "document.querySelector('.replies > li:last-child .answer')";
		await page.waitUntil(`window.__entrances >= 1 && ${newest}.getAnimations().every((x) => x.playState !== "running")`);
		assert.ok((await page.evaluate<number>("window.__entrances")) >= 1, "the newest reply's entrance ran when it arrived");
		const settled = await page.evaluate<{ running: number; opacity: string; transform: string }>(`(() => { const a = ${newest}; return { running: a.getAnimations().filter((x) => x.playState === "running").length, opacity: getComputedStyle(a).opacity, transform: getComputedStyle(a).transform }; })()`);
		assert.equal(settled.running, 0, "the reply has settled before the tick");
		await page.tick();
		const sync = await page.evaluate<{ running: number; opacity: string; transform: string }>(`(() => { const a = ${newest}; return { running: a.getAnimations().filter((x) => x.playState === "running").length, opacity: getComputedStyle(a).opacity, transform: getComputedStyle(a).transform }; })()`);
		assert.deepEqual(sync, settled, "the minute tick left the reply looking the same, with no entrance running");
		await page.wait(200);
		assert.deepEqual(await page.evaluate<{ running: number; opacity: string; transform: string }>(`(() => { const a = ${newest}; return { running: a.getAnimations().filter((x) => x.playState === "running").length, opacity: getComputedStyle(a).opacity, transform: getComputedStyle(a).transform }; })()`), settled, "the reply still looks the same 200 ms later");
	}),
);

test("Cmd-K opens the search field (the same command the native menu sends)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openChat(page, 3);
		await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('search'); })");
		await page.waitFor(`document.activeElement === ${q("input[name=query]")}`);
		assert.equal(await page.evaluate<boolean>(`document.activeElement === ${q("input[name=query]")}`), true, "the search command focuses the search field");
	}),
);

const press = async (page: WindowPage, key: string, code: string, text: string): Promise<void> => {
	const pressed = { key, code, windowsVirtualKeyCode: text.charCodeAt(0) };
	await page.send("Input.dispatchKeyEvent", { type: "keyDown", text, ...pressed });
	await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...pressed });
	await page.wait(60);
};
const enterTwice = async (page: WindowPage): Promise<void> => {
	await press(page, "Enter", "Enter", "\r");
	await press(page, "Enter", "Enter", "\r");
};
test("a file's row in Review starts that file's review from the keyboard with its question in sight, and Stop writing puts the cursor back on the row", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate(`(() => {
			const topics = Array.from({ length: 40 }, (_, at) => ({ documentId: "d-" + at, file: "week-" + at + ".pdf", pages: 9, questions: 0, strength: 0, due: 0, left: 6, week: [], next: null }));
			const info = { name: "Hydrology", due: 0, minutes: 0, total: 6, totalMinutes: 5, daily: 6, week: [], next: null, topics };
			tutor.reviewOverview = () => Promise.resolve({ shown: "overview", classes: [info] });
			tutor.startReview = (className, scope) => new Promise((done) => { window.__start = () => done({ shown: "started", className, cards: [{ id: 1, question: "What is on " + scope.documentId + "?", file: scope.file, documentId: scope.documentId, unit: "page", pageOrSlide: 1, passageId: "p-1" }], total: 1, trouble: null }); });
		})()`);
		await openHydrology(page);
		await page.click(q("[role=tab][aria-label=Review]"));
		const row = q('[data-review="d-30"]');
		await page.waitFor(row);
		await pressByKey(page, row);
		await page.waitFor(q(".stop-writing"));
		await page.click(q(".stop-writing"));
		await page.waitFor(cursorOn(row));
		assert.equal(await page.evaluate(`(() => { const [at, list] = [${row}, ${q(pageScroll)}].map((each) => each.getBoundingClientRect()); return at.top >= list.top && at.bottom <= list.bottom; })()`), true, "the row is in sight again");
		await page.click(row);
		await page.waitFor(q(".stop-writing"));
		await page.evaluate("__start()");
		await page.waitFor(cursorOn(answerBox));
		assert.equal(await page.evaluate(`${q("#review-question")}.textContent`), "What is on d-30?");
		assert.equal(await page.evaluate(`(() => { const [at, list] = [${q(".r-top")}, ${q(pageScroll)}].map((each) => each.getBoundingClientRect()); return at.top >= list.top; })()`), true, "the question is shown from its start");
	}),
);

const searchCommand = "__harness.listeners.command.forEach((listener) => { listener('search'); })";
const answerBox = q("textarea[name=answer]");

const openQuestion = async (page: WindowPage): Promise<void> => {
	await page.evaluate(`(() => {
		const info = { name: "Hydrology", due: 1, minutes: 1, total: 1, totalMinutes: 1, daily: 6, week: [], next: null, topics: [] };
		tutor.reviewOverview = () => Promise.resolve({ shown: "overview", classes: [info] });
		const card = { id: 1, question: "What feeds base flow?", file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-hydrology-week-01.pdf-3" };
		tutor.startReview = (className) => Promise.resolve({ shown: "started", className, cards: [card], total: 1, trouble: null });
	})()`);
	await openHydrology(page);
	await page.click(q("[role=tab][aria-label=Review]"));
	await page.waitFor(byText(".review-screen .big-button", "Start review"));
	await page.click(byText(".review-screen .big-button", "Start review"));
	await page.waitFor(cursorOn(answerBox));
	await page.type("my answer");
};

test("while Claude checks or writes, or files are added, the cursor is on what stands there meanwhile and then goes on (issue 887)", { skip }, async (t: TestContext) => {
	const waiting = q(".review-session .waiting");
	const button = (words: string): string => byText(".review-screen .big-button", words);
	const slowly = `(() => {
		window.__waiting = [];
		for (const call of ["startReview", "checkReview", "moreReview"]) {
			const quick = tutor[call];
			tutor[call] = (...given) => new Promise((done) => { window.__waiting.push(() => done(quick(...given))); });
		}
	})()`;
	const goesOn = "__waiting.shift()()";
	const twoCards = `(() => {
		const start = tutor.startReview;
		tutor.startReview = async (...given) => ({ ...(await start(...given)), total: 2 });
		tutor.moreReview = (className) => Promise.resolve({ shown: "more", className, card: { id: 2, question: "What is recharge?", file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 4, passageId: "p-hydrology-week-01.pdf-4" } });
		tutor.checkReview = (className, question) => Promise.resolve({ shown: "result", className, question, outcome: "missed", quote: "Groundwater.", file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-hydrology-week-01.pdf-3", days: 1 });
	})()`;
	await t.test("Start review, Check, I don't know and Next question", (each) =>
		withWindow(each, "set=small", async (page) => {
			await openQuestion(page);
			await page.evaluate(twoCards);
			await page.evaluate(slowly);
			await page.click(q("[aria-label='End review']"));
			await pressByKey(page, button("Start review"));
			await page.waitFor(waiting);
			assert.equal(await page.evaluate(cursorOn(waiting)), true, "Start review");
			await enter(page);
			await page.evaluate(goesOn);
			await page.waitFor(answerBox);
			assert.equal(await page.evaluate(cursorOn(answerBox)), true, "the question");
			await page.type("Rain");
			await pressByKey(page, button("Check"));
			assert.equal(await page.evaluate(cursorOn(answerBox)), true, "Check");
			await page.evaluate(goesOn);
			await page.waitFor(q(".feedback"));
			assert.equal(await page.evaluate(cursorOn(button("Next question"))), true, "the result");
			await enter(page);
			await page.waitFor(waiting);
			assert.equal(await page.evaluate(cursorOn(waiting)), true, "Next question");
			await page.evaluate(goesOn);
			await page.waitFor(`${waiting} === null`);
			assert.equal(await page.evaluate(cursorOn(answerBox)), true, "the next question");
			await pressByKey(page, byText(".q-card .link-button", "I don\u2019t know"));
			assert.equal(await page.evaluate(cursorOn(answerBox)), true, "I don't know");
			await page.evaluate(`${q("[role=tab][aria-label^=Review]")}.focus()`);
			await page.evaluate(goesOn);
			await page.waitFor(q(".feedback"));
			assert.equal(await page.evaluate(cursorOn(q("[role=tab][aria-label^=Review]"))), true, "a cursor that was moved stays");
		}),
	);
	await t.test("Quiz me on the Map, with a source open", (each) =>
		withWindow(each, "set=small", async (page) => {
			await openQuestion(page);
			await page.evaluate(slowly);
			await page.click(q("[aria-label='End review']"));
			await page.click(q("[role=tab][aria-label^=Map]"));
			await page.waitFor(q(".topic-row"));
			await page.click(q(".topic-row"));
			await page.waitFor(byText("button", "Quiz me"));
			await pressByKey(page, byText("button", "Quiz me"));
			await page.waitFor(waiting);
			assert.equal(await page.evaluate(cursorOn(waiting)), true);
			await page.evaluate(goesOn);
			await page.waitFor(answerBox);
			assert.equal(await page.evaluate(cursorOn(answerBox)), true);
		}),
	);
	await t.test("Check under a worked example, by its button", (each) =>
		withWindow(each, "set=small", async (page) => {
			await page.evaluate(`(() => {
				const ask = tutor.ask;
				const part = (text) => ({ text, citations: [1] });
				tutor.ask = async (...asked) => { const view = await ask(...asked); view.reply.example = { kind: "example", problem: part("What is Q?"), steps: [part("Multiply.")], answer: part("20") }; return view; };
				tutor.checkAnswer = () => new Promise((done) => { window.__checked = done; });
			})()`);
			await openHydrology(page);
			await page.click(questionBox);
			await page.type("What is lost?");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".work-out"));
			await page.click(q(".work-out"));
			await page.waitFor(cursorOn(q(".tryi")));
			await page.type("Q is 20");
			await pressByKey(page, q(".check-button"));
			assert.equal(await page.evaluate(cursorOn(q(".tryi"))), true, "while it is checked");
			await page.evaluate("__checked({ shown: 'checked', verdict: 'not yet', feedback: '' })");
			await page.waitFor(q(".try-result"));
			assert.equal(await page.evaluate(cursorOn(q(".tryi"))), true, "after the verdict");
		}),
	);
	await t.test("Cancel while signing in, after the cursor was elsewhere", (each) =>
		withWindow(each, "set=small&claude=signed-out", async (page) => {
			await openHydrology(page);
			await pressByKey(page, q(".banner.sign-in .primary-small"));
			await page.waitFor(q(".banner.signing-in"));
			await page.evaluate(`${questionBox}.focus()`);
			await pressByKey(page, byText(".banner button", "Cancel"));
			await page.waitFor(`${q(".banner.signing-in")} === null`);
			await page.wait(60);
			assert.equal(await page.evaluate(cursorOn(q(".banner.sign-in button"))), true, await page.evaluate("document.activeElement.outerHTML"));
		}),
	);
	await t.test("Add files in a class without files", (each) =>
		withWindow(each, "set=small", async (page) => {
			await page.evaluate("(() => { tutor.chooseFiles = () => new Promise((chosen) => { window.__choose = chosen; }); Object.assign(__harness, { importPagesPerFile: 3 }); })()");
			await page.click(byText(".class-toggle", "Medieval Trade"));
			const add = q(".empty .add-files, .add-files");
			await page.waitFor(add);
			await pressByKey(page, add);
			assert.equal(await page.evaluate(cursorOn(q(".main h2"))), true, "while files are chosen");
			await page.evaluate("__choose([])");
			await page.waitFor(add);
			assert.equal(await page.evaluate(cursorOn(add)), true, "back on the button when none was chosen");
			await enter(page);
			await page.evaluate("__choose(['/fictional/new-a.pdf'])");
			await page.wait(50);
			assert.equal(await page.evaluate(cursorOn(q(".main h2"))), true, "while they are added");
			await page.waitFor(`${questionBox}?.disabled === false`);
			await page.wait(50);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, "once they are in");
		}),
	);
	await t.test("Add files in a class without files while another class's files are added", (each) =>
		withWindow(each, "set=small", async (page) => {
			await page.evaluate("(() => { tutor.chooseFiles = () => new Promise((chosen) => { window.__choose = chosen; }); const add = tutor.importFiles; tutor.importFiles = (...all) => new Promise((go) => { window.__add = go; }).then(() => add(...all)); Object.assign(__harness, { importPagesPerFile: 3 }); })()");
			await page.click(byText(".class-toggle", "Hydrology"));
			await page.waitFor(questionBox);
			await sendCommand(page, "add-files");
			await page.waitFor("window.__choose !== undefined");
			await page.evaluate("__choose(['/fictional/new-a.pdf'])");
			await page.waitFor("window.__add !== undefined");
			await page.click(byText(".class-toggle", "Medieval Trade"));
			const add = q(".empty .add-files");
			await page.waitFor(add);
			await pressByKey(page, add);
			assert.equal(await page.evaluate(cursorOn(q(".empty h2"))), true, "while files are chosen");
			await page.evaluate("__choose([])");
			await page.wait(100);
			assert.equal(await page.evaluate(cursorOn(add)), true, "back on the button when none was chosen");
			await enter(page);
			await page.evaluate("__choose(['/fictional/new-b.pdf'])");
			await page.waitFor(byText(".empty h2", "Your files are waiting"));
			assert.equal(await page.evaluate(cursorOn(q(".empty h2"))), true, "while they wait");
			await page.evaluate("(() => { const go = __add; __add = undefined; go(); })()");
			await page.waitFor(`window.__add !== undefined && ${byText(".empty h2", "Adding files")} !== undefined`);
			assert.equal(await page.evaluate(cursorOn(q(".empty h2"))), true, "while they are added");
			await page.evaluate("__add()");
			await page.waitFor(`${questionBox}?.disabled === false`);
			await page.wait(50);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, "once they are in");
		}),
	);
});

test("without a class the menu's commands put the cursor in the new class's name field, also with the class list hidden (issue 887)", { skip }, async (t: TestContext) => {
	for (const command of ["new-chat", "add-files", "tab-files", "tab-review", "focus-question"]) {
		await withWindow(t, "set=none&hidden=1", async (page) => {
			await page.waitFor(byText(".main h2", "Make your first class"));
			await sendCommand(page, command);
			const field = q("input[name=name]");
			assert.equal(await page.evaluate(cursorOn(field)), true, command);
			assert.equal(await page.evaluate(`${q(".toast-text")}.textContent`), "Make a class first.");
			await page.type("Geology");
			await sendCommand(page, command);
			assert.deepEqual([await page.evaluate(cursorOn(field)), await page.evaluate(`${field}.value`)], [true, "Geology"], "pressed again");
		});
	}
});

test("in Ask, a letter pressed on a button or on nothing goes to the message box, after the words there, and shortcuts, Space, page keys, open menus and fields keep theirs", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3&pictures=1", async (page) => {
		const back = q(".source-panel .back");
		const words = `${questionBox}.value`;
		const typesOn = async (place: string, key: string): Promise<void> => {
			await page.evaluate(place === "nothing" ? "document.activeElement.blur()" : `${place}.focus()`);
			await press(page, key, "", key);
		};
		await openChat(page, 3);
		await page.click(q(".replies > li .cite"));
		await page.waitFor(`${cursorOn(back)} && ${sidebarsRest}`);
		await press(page, "W", "KeyW", "W");
		assert.deepEqual(await page.evaluate(`[${words}, ${cursorOn(questionBox)}]`), ["W", true], "the first letter is there");
		await page.type("hy");
		assert.equal(await page.evaluate(words), "Why");
		await typesOn("nothing", "7");
		await typesOn(back, "\u0645");
		assert.equal(await page.evaluate(words), "Why7\u0645");
		await page.evaluate(`(${questionBox}.select(), ${back}.focus())`);
		await press(page, "s", "KeyS", "s");
		assert.equal(await page.evaluate(words), "Why7\u0645s", "words selected before are not typed over");

		const stays = async (what: string, place: string): Promise<void> => {
			assert.deepEqual(await page.evaluate(`[${words}, ${cursorOn(place)}]`), ["Why7\u0645s", true], what);
		};
		await page.evaluate(`${back}.focus()`);
		for (const modifiers of [1, 2, 4, 3]) {
			await page.key("j", "KeyJ", 74, modifiers);
		}
		for (const given of ["{ key: 'Dead' }", "{ key: 'n', isComposing: true }", "{ key: 'n', repeat: true }"]) {
			await page.evaluate(`${back}.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...${given} }))`);
		}
		await page.key("ArrowRight", "ArrowRight", 39);
		await stays("shortcuts, an accent, composing, a held key and a page key", back);
		const mode = q(".mode-button");
		await page.evaluate(`${mode}.focus()`);
		await press(page, " ", "Space", " ");
		await page.waitFor(q(".mode-menu"));
		await press(page, "g", "KeyG", "g");
		await stays("an open menu", q(".mode-menu [aria-checked=true]"));
		await pressEsc(page);
		await openSearch(page);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await page.type("x");
		await stays("Search", q("input[name=query]"));
		await pressEsc(page);
		for (const name of ["Files", "Map", "Review"]) {
			const tab = q(`[role=tab][aria-label^=${name}]`);
			await page.click(tab);
			await page.evaluate(`${tab}.focus()`);
			await press(page, "k", "KeyK", "k");
			assert.equal(await page.evaluate(cursorOn(tab)), true, name);
		}
	}),
);

test("Return in Review checks the answer once, Shift-Return adds a line, a held Return and an empty answer check nothing, and the page shown for a question closes when the next one comes", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const held = async (): Promise<void> => {
			await page.send("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, autoRepeat: true });
		};
		await openQuestion(page);
		await page.evaluate(`(() => {
			window.__checked = [];
			const start = tutor.startReview;
			tutor.startReview = async (...given) => ({ ...(await start(...given)), total: 2 });
			tutor.moreReview = (className) => Promise.resolve({ shown: "more", className, card: { id: 2, question: "What is recharge?", file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 4, passageId: "p-hydrology-week-01.pdf-4" } });
			tutor.checkReview = (className, question, answer) => { window.__checked.push(answer); return Promise.resolve({ shown: "result", className, question, outcome: "missed", quote: "Groundwater.", file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-hydrology-week-01.pdf-3", days: 1 }); };
		})()`);
		await page.click(q("[aria-label='End review']"));
		await page.click(byText(".review-screen .big-button", "Start review"));
		await page.waitFor(cursorOn(answerBox));
		await page.evaluate(`${answerBox}.select()`);
		await page.key("Backspace", "Backspace", 8);
		await press(page, "Enter", "Enter", "\r");
		await page.type("rain");
		await page.send("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8 });
		await page.type("snow");
		await held();
		assert.deepEqual(await page.evaluate(`[${answerBox}.value, window.__checked]`), ["rain\nsnow", []]);

		await page.click(byText(".q-card .quiet-button", "Show the page"));
		await page.waitFor(`${q(".source-panel")} !== null && ${sidebarsRest}`);
		await page.evaluate(`${answerBox}.focus()`);
		await press(page, "Enter", "Enter", "\r");
		const next = byText(".q-card .big-button", "Next question");
		await page.waitFor(cursorOn(next));
		assert.deepEqual(await page.evaluate(`[window.__checked, ${q(".source-panel")} !== null]`), [["rain\nsnow"], true]);
		await enterTwice(page);
		await page.waitFor(`${q(".source-panel")} === null && ${cursorOn(answerBox)}`);
		assert.deepEqual(await page.evaluate(`[${q("#review-question")}.textContent, ${answerBox}.value, window.__checked.length]`), ["What is recharge?", "", 1]);
	}),
);

test("a second Return that follows the cursor from a button to a half-typed answer sends nothing, and a later one does", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		const own = q("[aria-label='Free response']");
		const tryBox = q(".guide-free textarea[name=answer]");
		await page.evaluate(guideReplies(hintStep));
		await openChat(page, 2);
		await page.evaluate(`${guideMeThrough}.click()`);
		await page.waitFor(onStep(1));
		await page.click(own);
		await page.waitFor(cursorOn(tryBox));
		await page.type("my try");
		await page.click(q("[aria-label='Multiple choice']"));
		await page.waitFor(`${tryBox} === null`);
		await page.evaluate(`${own}.focus()`);
		await enterTwice(page);
		assert.deepEqual(await page.evaluate(`[${tryBox}?.value, ${cursorOn(tryBox)}, ${onStep(1)}]`), ["my try", true, true]);
		await page.wait(800);
		await press(page, "Enter", "Enter", "\r");
		await page.waitFor(onStep(2));
	}),
);

test("Search and a row menu opened during a Review question take the typing and Esc, and the question keeps its half-typed answer", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openQuestion(page);
		await page.evaluate(searchCommand);
		await page.waitFor(q(".palette"));
		await page.type("hydro");
		assert.deepEqual(await page.evaluate(`({ query: ${q("input[name=query]")}.value, answer: ${answerBox}.value })`), { query: "hydro", answer: "my answer" }, "the words went to the search field");
		await pressEsc(page);
		assert.deepEqual(await page.evaluate(`({ search: ${q(".palette")} !== null, answer: ${answerBox}?.value })`), { search: false, answer: "my answer" }, "Esc closed Search and left the question open");
		await page.type(" goes on");
		assert.equal(await page.evaluate(`${answerBox}.value`), "my answer goes on");

		await page.click(q("[aria-label='More for Hydrology']"));
		await page.waitFor(cursorOn(byText(".popup .menu-item", "Rename")));
		await pressEsc(page);
		assert.deepEqual(await page.evaluate(`({ menu: ${q(".popup")} !== null, answer: ${answerBox}?.value })`), { menu: false, answer: "my answer goes on" }, "Esc closed the menu and left the question open");

		await page.evaluate("tutor.checkReview = (className, question) => new Promise((done) => { window.__grade = () => done({ shown: 'result', className, question, outcome: 'remembered', quote: 'Groundwater feeds base flow.', file: 'hydrology-week-01.pdf', unit: 'page', pageOrSlide: 3, passageId: 'p-hydrology-week-01.pdf-3', days: 3 }); })");
		await page.click(byText(".q-card .big-button", "Check"));
		await page.evaluate(searchCommand);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await page.evaluate("__grade()");
		await page.waitFor(q(".feedback"));
		assert.equal(await page.evaluate(cursorOn(q("input[name=query]"))), true, "a result that arrives while Search is open leaves the cursor in Search");
	}),
);

test("a Review result is in sight at 200% zoom (issue 887): with room for both the cursor is on Next question, without it on the result, where Return skips nothing", { skip }, async (t: TestContext) => {
	const inSight = (what: string): string => `(() => { const place = ${what}.getBoundingClientRect(); const page = document.querySelector(".review-screen .scroll").getBoundingClientRect(); return place.top >= page.top && place.top < page.bottom; })()`;
	const results: [string, string, [number, number]][] = [
		["a short quote", "Groundwater feeds it.", [600, 400]],
		["a long quote", "Base flow is the part of a river that is fed by groundwater all year. ".repeat(14), [600, 400]],
		["a long quote in a large window", "Base flow is the part of a river that is fed by groundwater all year. ".repeat(14), [1200, 800]],
	];
	for (const [name, quote, [width, height]] of results) {
		await t.test(name, (each) =>
			withWindow(each, "set=small", async (page) => {
				await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
				await openQuestion(page);
				await page.evaluate(`tutor.checkReview = (className) => Promise.resolve({ shown: "result", className, question: 1, outcome: "missed", quote: ${JSON.stringify(quote)}, file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-hydrology-week-01.pdf-3", next: null })`);
				await page.type("Rain");
				await page.click(byText(".q-card .big-button", "Check"));
				await page.waitFor(q(".feedback"));
				await page.wait(400);
				const next = q(".q-card .big-button");
				const fits = await page.evaluate<boolean>(`${next}.getBoundingClientRect().bottom - ${q(".feedback")}.getBoundingClientRect().top < ${q(".review-screen .scroll")}.clientHeight`);
				assert.equal(fits, name !== "a long quote");
				assert.equal(await page.evaluate(inSight(q(".feedback"))), true, "the start of the result is in sight");
				assert.equal(await page.evaluate(cursorOn(fits ? next : q(".feedback"))), true, await page.evaluate("document.activeElement.outerHTML"));
				assert.equal(await page.evaluate(inSight("document.activeElement")), true, "the cursor is in sight");
				await press(page, "Enter", "Enter", "\r");
				assert.equal(await page.evaluate(`${q(".done")} !== null`), fits, "Return goes on only once all of it was in sight");
			}),
		);
	}
});

test("a Review result that came while a source, Search or Ask was open is in sight at 200% zoom on the way back (issue 887), and Return skips none of it", { skip }, async (t: TestContext) => {
	const [next, result] = [q(".q-card .big-button"), q(".feedback")];
	const send = (command: string) => (page: WindowPage): Promise<void> => sendCommand(page, command);
	const esc = (page: WindowPage): Promise<void> => page.key("Escape", "Escape", 27);
	const routes: [string, (page: WindowPage) => Promise<void>, string, (page: WindowPage) => Promise<void>][] = [
		["Show the page, then Esc", (page) => pressByKey(page, byText(".q-card .quiet-button", "Show the page")), q(".source-panel .back"), esc],
		["Show the page, then Back from the menu", (page) => pressByKey(page, byText(".q-card .quiet-button", "Show the page")), q(".source-panel .back"), send("back")],
		["Search, then Esc", send("search"), q("input[name=query]"), esc],
		["\u2318L, then Review from the menu", send("focus-question"), questionBox, send("tab-review")],
	];
	for (const [name, leave, there, back] of routes) {
		for (const long of [false, true]) {
			await t.test(`${name}, ${long ? "a long" : "a short"} quote`, (each) =>
				withWindow(each, "set=small", async (page) => {
					await page.send("Emulation.setDeviceMetricsOverride", { width: 600, height: 400, deviceScaleFactor: 1, mobile: false });
					await openQuestion(page);
					const quote = "Base flow is the part of a river that is fed by groundwater all year. ".repeat(long ? 14 : 1);
					await page.evaluate(`tutor.checkReview = (className) => new Promise((done) => { window.__grade = () => done({ shown: "result", className, question: 1, outcome: "missed", quote: ${JSON.stringify(quote)}, file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-hydrology-week-01.pdf-3", days: 1 }); })`);
					await pressByKey(page, byText(".q-card .big-button", "Check"));
					await leave(page);
					await page.waitFor(there);
					await onceNothingSlides(page, 400);
					await page.evaluate("__grade()");
					await page.wait(100);
					await back(page);
					await page.waitFor(result);
					await onceNothingSlides(page, 500);
					const inSight = await page.evaluate<boolean>(`(() => { const [place, cursor, area] = [${result}, document.activeElement, document.querySelector(".review-screen .scroll")].map((each) => each.getBoundingClientRect()); return place.top >= area.top - 1 && place.top < area.bottom && cursor.top < area.bottom && (cursor.bottom <= area.bottom + 1 || document.activeElement === ${result}); })()`);
					assert.equal(inSight, true, "the start of the result and the cursor are in sight");
					assert.equal(await page.evaluate(cursorOn(long ? result : next)), true, await page.evaluate("document.activeElement.outerHTML"));
					await enter(page);
					assert.equal(await page.evaluate(`${q(".done")} !== null`), !long);
				}),
			);
		}
	}
});

const longResult = async (page: WindowPage, sentences: number, [width, height]: readonly [number, number]): Promise<void> => {
	await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
	await openQuestion(page);
	const quote = "Base flow is the part of a river that is fed by groundwater all year. ".repeat(sentences);
	await page.evaluate(`tutor.checkReview = (className) => new Promise((done) => { window.__grade = () => done({ shown: "result", className, question: 1, outcome: "missed", quote: ${JSON.stringify(quote)}, file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-hydrology-week-01.pdf-3", days: 1 }); })`);
	await pressByKey(page, byText(".q-card .big-button", "Check"));
};
const reviewPage = q(".review-screen .scroll");
const onceNothingSlides = async (page: WindowPage, ms: number): Promise<void> => {
	await page.wait(ms);
	await page.waitFor(sidebarsRest);
};

test("a Review result that comes while a notice stands is in sight above it (issue 887): Return goes on only when the whole result and Next question are", { skip }, async (t: TestContext) => {
	const [small, large] = [[600, 400], [1200, 800]] as const;
	for (const [size, sentences] of [[small, 1], [small, 2], [small, 3], [small, 4], [small, 5], [small, 14], [large, 3], [large, 60]] as const) {
		await t.test(`${String(sentences)} sentences at ${size.join(" x ")}`, (each) =>
			withWindow(each, "set=small", async (page) => {
				await longResult(page, sentences, size);
				await page.evaluate(`${q("[aria-label='More for Medieval Trade']")}.click()`);
				await page.waitFor(q(".popup"));
				await page.click(byText(".popup .menu-item", "Delete"));
				await page.waitFor(q(".toast-undo"));
				await page.evaluate(`${answerBox}.focus({ preventScroll: true })`);
				await page.evaluate("__grade()");
				await page.waitFor(q(".feedback"));
				await page.wait(400);
				const [top, bottom, start, button] = await page.evaluate<[number, number, number, number]>(`[${reviewPage}.getBoundingClientRect().top, ${q(".toast")}.getBoundingClientRect().top, ${q(".feedback")}.getBoundingClientRect().top, ${q(".q-card .big-button")}.getBoundingClientRect().bottom]`);
				assert.ok(start >= top && start < bottom, `the result starts at ${String(start)}, between ${String(top)} and the notice at ${String(bottom)}`);
				const whole = button <= bottom;
				assert.equal(await page.evaluate(cursorOn(whole ? q(".q-card .big-button") : q(".feedback"))), true, await page.evaluate("document.activeElement.outerHTML"));
				assert.equal(whole, size === small ? sentences <= 2 : sentences < 60);
				await enter(page);
				assert.equal(await page.evaluate(`${q(".done")} !== null`), whole);
			}),
		);
	}
});

test("a long Review result that came beside an open source stays where it was read to, with the cursor on Next question, after Search (issue 887)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await longResult(page, 60, [1200, 800]);
		await pressByKey(page, byText(".q-card .quiet-button", "Show the page"));
		await page.waitFor(cursorOn(q(".source-panel .back")));
		await onceNothingSlides(page, 400);
		await page.evaluate("__grade()");
		await page.waitFor(q(".feedback"));
		await page.evaluate(`(${q(".q-card .big-button")}.focus({ preventScroll: true }), ${reviewPage}.scrollTop = 99999)`);
		const was = await page.evaluate<number>(`${reviewPage}.scrollTop`);
		await sendCommand(page, "search");
		await page.waitFor(q("input[name=query]"));
		await page.key("Escape", "Escape", 27);
		await page.waitFor(`${q("input[name=query]")} === null`);
		await onceNothingSlides(page, 400);
		assert.equal(await page.evaluate(`${reviewPage}.scrollTop`), was);
		assert.equal(await page.evaluate(cursorOn(q(".q-card .big-button"))), true, await page.evaluate("document.activeElement.outerHTML"));
	}),
);

test("a Review result put back after the window got smaller meanwhile has the control with the cursor in sight (issue 887)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await longResult(page, 5, [1200, 800]);
		await page.evaluate("__grade()");
		await page.waitFor(cursorOn(q(".q-card .big-button")));
		await sendCommand(page, "search");
		await page.waitFor(q("input[name=query]"));
		await page.send("Emulation.setDeviceMetricsOverride", { width: 600, height: 400, deviceScaleFactor: 1, mobile: false });
		await onceNothingSlides(page, 400);
		await page.key("Escape", "Escape", 27);
		await page.waitFor(cursorOn(q(".q-card .big-button")));
		await onceNothingSlides(page, 400);
		const [bottom, button] = await page.evaluate<[number, number]>(`[${reviewPage}.getBoundingClientRect().bottom, ${q(".q-card .big-button")}.getBoundingClientRect().bottom]`);
		assert.ok(button <= bottom, `the button ends at ${String(button)}, the page at ${String(bottom)}`);
	}),
);

test("a long Review result that comes beside an open source with the cursor in it takes the cursor when the source closes, not Next question below the window (issue 887)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await longResult(page, 60, [1200, 800]);
		await pressByKey(page, byText(".q-card .quiet-button", "Show the page"));
		await page.waitFor(cursorOn(q(".source-panel .back")));
		await onceNothingSlides(page, 400);
		await page.evaluate("__grade()");
		await page.waitFor(q(".feedback"));
		await page.evaluate(`${q(".source-panel .back")}.focus()`);
		await sendCommand(page, "toggle-sidebar");
		await onceNothingSlides(page, 400);
		await pressByKey(page, q(".source-panel .back"));
		await onceNothingSlides(page, 400);
		assert.equal(await page.evaluate(cursorOn(q(".feedback"))), true, await page.evaluate("document.activeElement.outerHTML"));
	}),
);

test("a Review result that was seen is where it was, with the cursor where it was, after its source, Search or Ask (issue 887)", { skip }, async (t: TestContext) => {
	const esc = (page: WindowPage): Promise<void> => page.key("Escape", "Escape", 27);
	const onButton = q(".q-card .big-button");
	const onSource = q(".feedback .source-card");
	const ways: [string, string, (page: WindowPage) => Promise<void>, string, (page: WindowPage) => Promise<void>][] = [
		["Search", onButton, (page) => sendCommand(page, "search"), q("input[name=query]"), esc],
		["Search", q(".feedback"), (page) => sendCommand(page, "search"), q("input[name=query]"), esc],
		["its source", onSource, enter, q(".source-panel .back"), esc],
		["Ask", onButton, (page) => sendCommand(page, "focus-question"), questionBox, (page) => sendCommand(page, "tab-review")],
		["Ask", q(".feedback"), (page) => sendCommand(page, "focus-question"), questionBox, (page) => sendCommand(page, "tab-review")],
	];
	for (const [size, places] of [[[600, 400], [420, 640]], [[1200, 800], [300]]] as const) {
		for (const [name, cursor, leave, there, back] of ways) {
			await t.test(`${name}, from ${cursor}, at ${size.join(" x ")}`, (each) =>
				withWindow(each, "set=small", async (page) => {
					await longResult(page, size[0] === 600 ? 14 : 60, size);
					await page.evaluate("__grade()");
					await page.waitFor(cursorOn(q(".feedback")));
					for (const place of places) {
						await page.evaluate(`(${cursor}.focus({ preventScroll: true }), ${reviewPage}.scrollTop = ${String(place)})`);
						const was = await page.evaluate<number>(`${reviewPage}.scrollTop`);
						await leave(page);
						await page.waitFor(there);
						await onceNothingSlides(page, 400);
						await back(page);
						await page.waitFor(`${there} === null && ${q(".feedback")} !== null`);
						await onceNothingSlides(page, 500);
						assert.equal(await page.evaluate(`${reviewPage}.scrollTop`), was, `left at ${String(place)}`);
						assert.equal(await page.evaluate(cursorOn(cursor)), true, await page.evaluate("document.activeElement.outerHTML"));
					}
				}),
			);
		}
	}
});

test("back in Review from the Map, another class or Home, what is typed goes on after the half-typed answer, not in front of it, and so does a try in a Guide me step", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openQuestion(page);
		const tab = (name: string): Promise<void> => page.click(q(`[role=tab][aria-label^=${name}]`));
		const ways: [string, () => Promise<void>][] = [
			["Map", () => tab("Map")],
			["Cell Biology", () => page.click(byText(".class-toggle", "Cell Biology"))],
			["Home", () => page.click(byText(".nav-row", "Home"))],
		];
		let words = "my answer";
		for (const [name, leave] of ways) {
			await leave();
			await page.waitFor(`${answerBox} === null`);
			if (name !== "Map") {
				await page.click(byText(".class-toggle", "Hydrology"));
			}
			await tab("Review");
			await page.waitFor(`${answerBox} !== null`);
			await page.evaluate(`${answerBox}.focus()`);
			await page.type(` ${name}`);
			words += ` ${name}`;
			assert.equal(await page.evaluate(`${answerBox}.value`), words);
		}

		await page.evaluate("tutor.guide = (className) => Promise.resolve({ shown: 'hint', className, notice: null, hint: 'Reread the page.', citations: [], question: 'What feeds it?', choices: ['Groundwater', 'Rain'] })");
		await tab("Ask");
		await page.click(q(".mode-button"));
		await page.click(byText(".mode-menu .menu-item", "Guide me"));
		await page.click(q("textarea[name=question]"));
		await page.type("What is base flow?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".choice"));
		await page.click(q("[aria-label='Free response']"));
		const tryBox = q(".guide-free textarea[name=answer]");
		await page.waitFor(cursorOn(tryBox));
		await page.type("my try");
		await tab("Map");
		await page.waitFor(`${tryBox} === null`);
		await tab("Ask");
		await page.waitFor(`${tryBox} !== null`);
		await page.evaluate(`${tryBox}.focus()`);
		await page.type(" goes on");
		assert.equal(await page.evaluate(`${tryBox}.value`), "my try goes on", "a try in a Guide me step");
	}),
);

test("coming back to a half-typed answer to a worked example (issue 872), or to a try in a Guide me step, the cursor is after its last word, unless the message box has words or the answer is out of sight", { skip }, async (t: TestContext) => {
	const [tryBox, stopCheck] = [q(".tryi"), q(".try .stop-check")];
	const tab = (page: WindowPage, name: string): Promise<void> => page.click(q(`[role=tab][aria-label^=${name}]`));
	const openTry = async (page: WindowPage, chat?: string): Promise<void> => {
		await page.evaluate(`(() => {
			const ask = tutor.ask;
			const part = (text) => ({ text, citations: [1] });
			tutor.ask = async (...asked) => { const view = await ask(...asked); if (typeof asked[2] === "number") { view.conversation = asked[2]; } view.reply.example = { kind: "example", problem: part("What is Q?"), steps: [part("Multiply.")], answer: part("20") }; return view; };
			tutor.checkAnswer = () => new Promise((done) => { window.__checked = done; });
			tutor.stopCheckAnswer = () => { __checked({ shown: "cancelled" }); return Promise.resolve(); };
		})()`);
		await openHydrology(page);
		if (chat !== undefined) {
			await page.click(byText(".chat-row", chat));
			await page.waitFor(q(".replies > li"));
		}
		await page.click(questionBox);
		await page.type("What is lost?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".work-out"));
		await page.click(q(".work-out"));
		await page.waitFor(cursorOn(tryBox));
		await page.type("Q is");
	};
	const ways: [string, (page: WindowPage) => Promise<void>, (page: WindowPage) => Promise<void>][] = [
		["another class", (page) => page.click(byText(".class-toggle", "Cell Biology")), (page) => page.click(byText(".class-toggle", "Hydrology"))],
		["Home", (page) => page.click(byText(".nav-row", "Home")), (page) => page.click(byText(".class-toggle", "Hydrology"))],
		["Map", (page) => tab(page, "Map"), (page) => tab(page, "Ask")],
	];
	await t.test("after another class, Home and Map, and after Check and Stop checking", (each) =>
		withWindow(each, "set=small", async (page) => {
			await openTry(page);
			let words = "Q is";
			for (const [name, leave, back] of ways) {
				await leave(page);
				await page.waitFor(`${tryBox} === null`);
				await back(page);
				await page.waitFor(`${tryBox} !== null`);
				assert.equal(await page.evaluate(cursorOn(tryBox)), true, name);
				await page.type(` ${name}`);
				words += ` ${name}`;
				assert.equal(await page.evaluate(`${tryBox}.value`), words);
			}
			await page.click(questionBox);
			await page.type("Why?");
			await tab(page, "Map");
			await tab(page, "Ask");
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, "a half-typed question keeps the cursor");
			await page.click(q(".check-button"));
			await page.waitFor(stopCheck);
			await page.click(stopCheck);
			await page.waitFor(`${stopCheck} === null`);
			await page.type(" 2 x 10");
			assert.equal(await page.evaluate(`${tryBox}.value`), `${words} 2 x 10`, "after Stop checking");
		}),
	);
	await t.test("a checked answer and one out of sight leave the cursor in the message box", (each) =>
		withWindow(each, "set=small", async (page) => {
			await openTry(page);
			await page.click(q(".check-button"));
			await page.waitFor(stopCheck);
			await page.evaluate("__checked({ shown: 'checked', verdict: 'not yet', feedback: '' })");
			await page.waitFor(q(".try-result"));
			await tab(page, "Map");
			await tab(page, "Ask");
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, "checked");
			await page.click(tryBox);
			await page.type(" 20");
			await tab(page, "Map");
			await tab(page, "Ask");
			assert.equal(await page.evaluate(cursorOn(tryBox)), true, "changed since");
			await page.send("Emulation.setDeviceMetricsOverride", { width: 760, height: 420, deviceScaleFactor: 1, mobile: false });
			await page.wait(200);
			await page.evaluate(`${q(".chat > .scroll")}.scrollTop = 0`);
			await page.wait(100);
			await tab(page, "Map");
			await tab(page, "Ask");
			assert.equal(await page.evaluate<boolean>(`${tryBox}.getBoundingClientRect().bottom > ${q(".composer")}.getBoundingClientRect().top`), true);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, "out of sight");
		}),
	);
	await t.test("a class rename that ends late leaves the cursor in the empty message box", (each) =>
		withWindow(each, "set=small", async (page) => {
			await openTry(page);
			await page.evaluate(`(() => {
				tutor.renameClass = (from, to) => new Promise((done) => { window.__renamed = () => {
					const list = tutor.listClasses;
					tutor.listClasses = async () => { const view = await list(); return { ...view, classes: view.classes.map((each) => (each.name === from ? { ...each, name: to } : each)) }; };
					done({ shown: "renamed", name: to });
				}; });
			})()`);
			await chooseByKey(page, q("[aria-label='More for Hydrology']"), "Rename");
			await page.waitFor(cursorOn(q("input[name=rename]")));
			await page.type("Rivers");
			await enter(page);
			await page.waitFor("window.__renamed !== undefined");
			await page.click(questionBox);
			await page.evaluate("__renamed()");
			await page.waitFor(byText(".class-toggle", "Rivers"));
			await page.wait(200);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true);
		}),
	);
	await t.test("a chat move that ends late leaves the cursor in the empty message box", (each) =>
		withWindow(each, "set=small", async (page) => {
			await page.evaluate(`(() => {
				const { moveConversation: move, showConversation } = tutor;
				const asked = tutor.ask;
				tutor.ask = async (...of) => { const view = await asked(...of); window.__asked = view.reply; return view; };
				tutor.showConversation = async (...of) => { const view = await showConversation(...of); return of[0] === "Cell Biology" ? { ...view, replies: [...view.replies, __asked] } : view; };
				tutor.moveConversation = (...asked) => new Promise((done) => { window.__moved = () => done(move(...asked)); });
			})()`);
			await openTry(page, "What is base flow (Hydrology 1)?");
			await chooseByKey(page, `[...document.querySelectorAll(".chat-item")].find((each) => each.querySelector(".chat-row[aria-current]")).querySelector(".more")`, "Move to another class");
			await page.waitFor(cursorOn(byText(".popup .menu-item", "Cell Biology")));
			await enter(page);
			await page.waitFor("window.__moved !== undefined");
			await page.click(questionBox);
			await page.evaluate("__moved()");
			await page.waitFor(`${q(".class[data-chosen]")}?.textContent.startsWith("Cell Biology")`);
			await page.waitFor(`${tryBox} !== null`);
			await page.wait(200);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true);
		}),
	);
	await t.test("\u2318L from the Map goes to the message box", (each) =>
		withWindow(each, "set=small", async (page) => {
			await openTry(page);
			await tab(page, "Map");
			await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('focus-question'); })");
			await page.waitFor(`${tryBox} !== null`);
			await page.wait(100);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true);
		}),
	);
	await t.test("of two half-typed answers, the one the cursor was in last, and the message box once the cursor was there", (each) =>
		withWindow(each, "set=small", async (page) => {
			await page.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 1500, deviceScaleFactor: 1, mobile: false });
			await openTry(page);
			await page.click(questionBox);
			await page.type("What else?");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".work-out"));
			await page.click(q(".work-out"));
			const [upper, lower] = ["[...document.querySelectorAll('.tryi')][0]", "[...document.querySelectorAll('.tryi')][1]"];
			await page.waitFor(cursorOn(lower));
			await page.type("R is");
			for (const last of [upper, lower]) {
				await page.click(last);
				for (const [name, leave, back] of ways) {
					await leave(page);
					await page.waitFor(`${tryBox} === null`);
					await back(page);
					await page.waitFor(`${lower} !== undefined`);
					assert.equal(await page.evaluate(cursorOn(last)), true, name);
				}
			}
			await page.click(questionBox);
			await tab(page, "Map");
			await tab(page, "Ask");
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, "left from the empty message box");
		}),
	);
	await t.test("a try in a Guide me step", (each) =>
		withWindow(each, "set=small", async (page) => {
			await openHydrology(page);
			await page.evaluate("tutor.guide = (className) => Promise.resolve({ shown: 'hint', className, notice: null, hint: 'Reread the page.', citations: [], question: 'What feeds it?', choices: ['Groundwater', 'Rain'] })");
			await page.click(q(".mode-button"));
			await page.click(byText(".mode-menu .menu-item", "Guide me"));
			await page.click(questionBox);
			await page.type("What is base flow?");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".choice"));
			await page.click(q("[aria-label='Free response']"));
			const field = q(".guide-free textarea[name=answer]");
			await page.waitFor(cursorOn(field));
			await page.type("my try");
			for (const [name, leave, back] of ways) {
				await leave(page);
				await page.waitFor(`${field} === null`);
				await back(page);
				await page.waitFor(`${field} !== null`);
				assert.equal(await page.evaluate(cursorOn(field)), true, name);
			}
			await page.type(" goes on");
			assert.equal(await page.evaluate(`${field}.value`), "my try goes on");
		}),
	);
});

test("Stop checking puts the cursor back in the answer with its words, and Stop writing puts it on Start review", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openQuestion(page);
		await page.evaluate("tutor.checkReview = () => new Promise((done) => { tutor.stopReview = () => { window.__stopped = () => done({ shown: 'cancelled' }); return Promise.resolve(); }; })");
		await page.click(byText(".q-card .big-button", "Check"));
		await page.waitFor(byText(".q-card .quiet-button", "Stop checking"));
		await page.key("Tab", "Tab", 9);
		assert.equal(await page.evaluate(cursorOn(byText(".q-card .quiet-button", "Stop checking"))), true, "Tab from the answer goes to Stop checking");
		await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " });
		await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
		await page.waitFor(byText(".q-card .quiet-button", "Stopping"));
		assert.equal(await page.evaluate(cursorOn(answerBox)), true, "the cursor is back in the answer while the check is being stopped");
		await page.evaluate("__stopped()");
		await page.waitFor(`${byText(".q-card .big-button", "Check")}?.disabled === false`);
		await page.type(" and more");
		assert.equal(await page.evaluate(`${answerBox}.value`), "my answer and more");

		await page.evaluate("tutor.startReview = () => new Promise((done) => { window.__cancelled = () => done({ shown: 'cancelled' }); })");
		await page.click(q('[aria-label="End review"]'));
		await page.click(byText(".review-screen .big-button", "Start review"));
		await page.waitFor(q(".stop-writing"));
		const comesIn = (selector: string): Promise<unknown> => page.evaluate(`(({ animationName, animationDelay }) => [animationName, parseFloat(animationDelay) > 0])(getComputedStyle(${q(selector)}))`);
		assert.deepEqual(await comesIn(".q-actions"), await comesIn(".waiting"), "Stop writing comes in with its words");
		assert.deepEqual(await comesIn(".q-actions"), ["fade", true]);
		await page.click(q(".stop-writing"));
		await page.waitFor(cursorOn(byText(".review-screen .big-button", "Start review")));
		await page.evaluate("__cancelled()");

		await page.evaluate("tutor.stopReview = () => new Promise((_, fail) => { window.__refuse = () => fail(new Error('refused')); })");
		await page.click(byText(".review-screen .big-button", "Start review"));
		await page.waitFor(q(".stop-writing"));
		await page.click(q(".stop-writing"));
		await page.waitFor(cursorOn(byText(".review-screen .big-button", "Start review")));
		await page.evaluate("__refuse()");
		await page.waitFor(cursorOn(q(".stop-writing")));
		assert.equal(await page.evaluate(`${q(".toast-text")}.textContent`), "Fathom could not stop writing questions. Press Stop writing to try again.");
	}),
);

test("a Stop that is refused comes back with a word, for an answer, a check, a question for Review and adding files, and the cursor is never lost", { skip }, async (t: TestContext) => {
	const refuses = "for (const each of ['stopAsk', 'stopReview', 'stopCheckAnswer', 'stopAddReview', 'stopImport']) tutor[each] = () => new Promise((_, fail) => { window.__refuse = () => fail(new Error('refused')); });";
	const refusedStop = async (page: WindowPage, stop: string, cursor: string): Promise<void> => {
		await page.evaluate(refuses);
		await page.waitFor(stop);
		for (const time of ["first", "second"]) {
			await page.evaluate(`${stop}.focus()`);
			await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " });
			await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
			await page.waitFor(`${stop.replace(/"Stop (checking|adding to Review)"/, '"Stopping"')}?.disabled === true`);
			assert.equal(await page.evaluate(cursorOn(cursor)), true, `the cursor while the ${time} stop is on its way`);
			await page.evaluate("__refuse()");
			await page.waitFor(`${stop}?.disabled === false`);
			assert.equal(await page.evaluate(cursorOn(cursor)), true, `the cursor once the ${time} stop is refused`);
			assert.match(await page.evaluate<string>(`${q(".toast-text")}.textContent`), /^Fathom could not stop /);
		}
		await page.key("Tab", "Tab", 9);
		assert.equal(await page.evaluate("document.activeElement !== document.body"), true);
	};
	await t.test("an answer", (each) =>
		withWindow(each, "set=small&askDelay=60000", async (page) => {
			await openHydrology(page);
			await page.click(questionBox);
			await page.type("What is base flow?");
			await page.key("Enter", "Enter", 13);
			await refusedStop(page, q(".composer .stop-answer"), questionBox);
		}),
	);
	for (const [name, start] of [["a typed answer's check", "Check"], ["the check of an answer that is not known", "I don"]] as const) {
		await t.test(name, (each) =>
			withWindow(each, "set=small", async (page) => {
				await openQuestion(page);
				await page.evaluate("tutor.checkReview = () => new Promise(() => undefined)");
				if (start !== "Check") {
					await page.evaluate(`${answerBox}.select()`);
					await page.key("Backspace", "Backspace", 8);
				}
				await page.click(byText(".q-card button", start));
				await refusedStop(page, byText(".q-card .quiet-button", "Stop checking"), answerBox);
			}),
		);
	}
	await t.test("the check of a worked example's answer", (each) =>
		withWindow(each, "set=small", async (page) => {
			await page.evaluate(`(() => {
				const ask = tutor.ask;
				const part = (text) => ({ text, citations: [1] });
				tutor.ask = async (...asked) => { const view = await ask(...asked); view.reply.example = { kind: "example", problem: part("What is 8 million times 0.02?"), steps: [part("Multiply.")], answer: part("0.16 million") }; return view; };
				tutor.checkAnswer = () => new Promise((done) => { window.__checked = done; });
			})()`);
			await openHydrology(page);
			await page.click(questionBox);
			await page.type("What is lost?");
			await page.key("Enter", "Enter", 13);
			const tryBox = q(".tryi");
			await page.waitFor(q(".work-out"));
			await page.click(q(".work-out"));
			await page.waitFor(cursorOn(tryBox));
			await page.type("0.2 million");
			const row = `${q(".try-form")}.offsetHeight`;
			const before = await page.evaluate<number>(row);
			await page.click(q(".check-button"));
			await page.waitFor(q(".try .stop-check"));
			assert.equal(await page.evaluate<number>(row), before, "Stop checking moves nothing below it");
			await refusedStop(page, byText(".try .quiet-button", "Stop checking"), tryBox);
			await page.evaluate("__checked({ shown: 'cancelled' })");
			await page.waitFor(`${q(".try .stop-check")} === null`);
			assert.equal(await page.evaluate(`${tryBox}.value`), "0.2 million");
			assert.equal(await page.evaluate(`${q(".check-button")}.disabled`), false);
		}),
	);
	await t.test("a question being added to Review", (each) =>
		withWindow(each, "set=small", async (page) => {
			await page.evaluate("tutor.addReview = () => new Promise(() => undefined)");
			await openHydrology(page);
			await page.click(questionBox);
			await page.type("What is base flow?");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".answer-acts [aria-label='Add to Review']"));
			await page.click(q(".answer-acts [aria-label='Add to Review']"));
			await refusedStop(page, q(".answer-acts .stop-check"), q(".answer-acts [data-adds]"));
		}),
	);
	await t.test("adding files", (each) =>
		withWindow(each, "set=small", async (page) => {
			await startImport(page);
			await refusedStop(page, stopAdding, q(".files-title h2"));
			await stopImport(page);
		}),
	);
});

test("Stop checking and the Stop beside Add to Review take no other button's place, leave room for the answer, and never lose the cursor when the work ends", { skip }, async (t: TestContext) => {
	const [tryBox, check, stopCheck] = [q(".tryi"), q(".check-button"), q(".try .stop-check")];
	const calls = (page: WindowPage): Promise<string> => page.evaluate("__called.join()");
	const openExample = async (page: WindowPage): Promise<void> => {
		await page.evaluate(`(() => {
			const ask = tutor.ask;
			const part = (text) => ({ text, citations: [1] });
			tutor.ask = async (...asked) => { const view = await ask(...asked); view.reply.example = { kind: "example", problem: part("What is 8 million times 0.02?"), steps: [part("Multiply.")], answer: part("0.16 million") }; return view; };
			window.__called = [];
			tutor.checkAnswer = () => { __called.push("check"); return new Promise((done) => { window.__checked = done; }); };
			tutor.stopCheckAnswer = () => { __called.push("stop"); __checked({ shown: "cancelled" }); return Promise.resolve(); };
		})()`);
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("What is lost?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".work-out"));
		await page.click(q(".work-out"));
		await page.waitFor(cursorOn(tryBox));
		await page.type("0.2 million");
	};
	const startAdding = async (page: WindowPage): Promise<void> => {
		await page.evaluate("tutor.addReview = () => new Promise((done) => { window.__added = done; })");
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("What is base flow?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".answer-acts [data-adds]"));
		await page.click(q(".answer-acts [data-adds]"));
		await page.waitFor(q(".answer-acts .stop-check"));
	};
	for (const secondCounts of [2, 1]) {
		await t.test(`two presses at one point, the second counting as ${String(secondCounts)}`, (each) =>
			withWindow(each, "set=small", async (page) => {
				await openExample(page);
				const { x, y } = await page.centreOf(check);
				await page.pressAt(x, y);
				await page.waitFor(stopCheck);
				await page.pressAt(x, y, secondCounts);
				await page.wait(100);
				assert.equal(await calls(page), "check", "a double click on Check does not stop the check");
				const stop = await page.centreOf(stopCheck);
				await page.wait(800);
				await page.pressAt(stop.x, stop.y);
				await page.waitFor(`${stopCheck} === null`);
				await page.pressAt(stop.x, stop.y, secondCounts);
				await page.wait(100);
				assert.equal(await calls(page), "check,stop", "a double click on Stop checking does not check again");
			}),
		);
	}
	await t.test("a double click on Check with a verdict at once checks once", (each) =>
		withWindow(each, "set=small", async (page) => {
			await openExample(page);
			await page.evaluate("tutor.checkAnswer = () => { __called.push('check'); return Promise.resolve({ shown: 'checked', verdict: 'not yet', feedback: '' }); }");
			const { x, y } = await page.centreOf(check);
			await page.pressAt(x, y);
			await page.waitFor(q(".try-result"));
			await page.pressAt(x, y, 2);
			await page.wait(100);
			assert.equal(await calls(page), "check");
		}),
	);
	for (const width of [760, 400, 380]) {
		await t.test(`the typed answer can be read during a check, ${String(width)} px wide`, (each) =>
			withWindow(each, "set=small", async (page) => {
				await openExample(page);
				await page.send("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 1, mobile: false });
				await page.wait(100);
				const place = `JSON.stringify([${q(".try-form")}.offsetHeight, ${q(".try-form")}.getBoundingClientRect().top])`;
				const before = await page.evaluate<string>(place);
				await page.click(check);
				await page.waitFor(stopCheck);
				assert.equal(await page.evaluate<boolean>(`${tryBox}.scrollWidth <= ${tryBox}.clientWidth && ${tryBox}.clientWidth > 24 + 60`), true, `the box is ${String(await page.evaluate<number>(`${tryBox}.clientWidth`))} px`);
				assert.equal(await page.evaluate<string>(`${stopCheck}.getAttribute("aria-label")`), "Stop checking");
				assert.equal(await page.evaluate<string>(place), before, "the page does not jump");
			}),
		);
	}
	for (const [verdict, lands] of [["not yet", tryBox], ["correct", q(".worked-answer")]] as const) {
		await t.test(`the cursor on Stop checking when the verdict is ${verdict}`, (each) =>
			withWindow(each, "set=small", async (page) => {
				await openExample(page);
				await page.click(q(".show-answer, .reveal"));
				await page.click(check);
				await page.waitFor(stopCheck);
				await page.evaluate(`${stopCheck}.focus()`);
				await page.evaluate(`__checked({ shown: "checked", verdict: "${verdict}", feedback: "" })`);
				await page.waitFor(q(".try-result"));
				assert.equal(await page.evaluate<boolean>(cursorOn(lands)), true);
			}),
		);
	}
	await t.test("a question added to Review leaves nothing under a late press, and the cursor on its button", (each) =>
		withWindow(each, "set=small", async (page) => {
			await startAdding(page);
			const others = "[...document.querySelectorAll('.answer-acts button:not(.stop-check)')].map((each) => Math.round(each.getBoundingClientRect().left)).join()";
			const [during, stop] = [await page.evaluate<string>(others), await page.centreOf(q(".answer-acts .stop-check"))];
			await page.evaluate(`${q(".answer-acts .stop-check")}.focus()`);
			await page.evaluate("__added({ shown: 'added', className: 'Hydrology', added: true })");
			await page.waitFor(`${q(".answer-acts .stop-check")} === null`);
			assert.equal(await page.evaluate<boolean>(cursorOn(q(".answer-acts [data-adds]"))), true);
			assert.equal(await page.evaluate<string>(others), during, "the other buttons stay where they were");
			assert.equal(await page.evaluate<boolean>(`document.elementFromPoint(${String(stop.x)}, ${String(stop.y)}).closest("button") === null`), true);
		}),
	);
});

test("closing Search, a row menu or New class, or leaving a rename with Esc, puts the cursor back where it was, or on the renamed row if that place is gone, and Move to can be used and closed from the keyboard", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("half a que");
		await page.evaluate(searchCommand);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await pressEsc(page);
		await page.type("stion");
		assert.equal(await page.evaluate(`${questionBox}.value`), "half a question");

		const more = q(".chat-item .more");
		await page.click(more);
		await page.waitFor(cursorOn(byText(".popup .menu-item", "Rename")));
		await page.click(byText(".popup .menu-item", "Move to another class"));
		await page.waitFor(cursorOn(byText(".popup .menu-item", "Cell Biology")));
		await pressEsc(page);
		assert.equal(await page.evaluate(`${q(".popup")} === null`), true, "Esc closed Move to");
		assert.equal(await page.evaluate(cursorOn(more)), true, "the cursor is back on the button that opened the menu");

		await page.click(more);
		await page.click(byText(".popup .menu-item", "Rename"));
		await page.waitFor(cursorOn(q("input[name=rename]")));
		await page.evaluate(searchCommand);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await pressEsc(page);
		assert.equal(await page.evaluate(cursorOn(q("input[name=rename]"))), true, "closing Search over a rename puts the cursor back in the name being changed");
		await pressEsc(page);
		assert.equal(await page.evaluate(`${q("input[name=rename]")} === null`), true, "Esc closed the rename");
		assert.equal(await page.evaluate(cursorOn(q(".chat-item"))), true, "the row's button is drawn again, so the cursor goes to the row");

		await openSearch(page);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await page.pressAt(5, 795);
		assert.equal(await page.evaluate(`${q(".palette")} === null`), true, "a press outside closed Search");
		assert.equal(await page.evaluate(cursorOn(q(".search"))), true, "the cursor is back on the button that opened Search");
		for (const words of [q(".section-head span"), q(".empty h2")]) {
			await page.click(words);
			await page.waitFor(cursorOn("document.body"));
			await page.tick();
			assert.equal(await page.evaluate(cursorOn("document.body")), true, "the once-a-minute update leaves the cursor nowhere");
			await page.evaluate(searchCommand);
			await page.waitFor(cursorOn(q("input[name=query]")));
			await pressEsc(page);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, "Search opened with the cursor nowhere leaves it in the question box");
		}

		await page.click(q("[aria-label='New class']"));
		await page.waitFor(cursorOn(q("input[name=name]")));
		await pressEsc(page);
		assert.equal(await page.evaluate(cursorOn(q("[aria-label='New class']"))), true, "Esc in New class puts the cursor back on its button");
		await page.click(q("[aria-label='New class']"));
		await page.waitFor(cursorOn(q("input[name=name]")));
		await page.click(questionBox);
		await page.evaluate(searchCommand);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await pressEsc(page);
		assert.equal(await page.evaluate(cursorOn(questionBox)), true, "the cursor is back in the question box, which had it last, not on New class");
	}),
);

test("Enter pressed again after a new name, Delete or Move to does not send the half-typed question, which stays in its box", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3", async (page) => {
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("half a que");
		const nothingSent = async (after: string): Promise<void> => {
			assert.deepEqual(await page.evaluate(`({ asked: __harness.calls.filter((each) => each.call === "ask"), draft: ${questionBox}.value })`), { asked: [], draft: "half a que" }, after);
		};
		const pressEnter = async (times: number): Promise<void> => {
			for (let pressed = 0; pressed < times; pressed++) {
				await press(page, "Enter", "Enter", "\r");
			}
		};
		const rename = async (more: string, name: string): Promise<void> => {
			await page.click(more);
			await page.click(byText(".popup .menu-item", "Rename"));
			await page.waitFor(cursorOn(q("input[name=rename]")));
			await page.type(name);
			await enterTwice(page);
			await page.waitFor(`${q("input[name=rename]")} === null`);
		};
		await rename(q(".chat-item .more"), "Storm runoff");
		await page.waitFor(byText(".chat-row", "Storm runoff"));
		await nothingSent("a chat's new name");
		await rename(q(".chat-item .more"), "Storm runoff");
		await nothingSent("a chat's name left as it was");

		await page.click(q("[aria-label='More for Cell Biology']"));
		await page.evaluate(`${byText(".popup .menu-item", "Delete")}.focus()`);
		await enterTwice(page);
		await page.waitFor(`${byText(".class-toggle", "Cell Biology")} === undefined`);
		await nothingSent("Delete on another class");
		await page.click(q(".toast-undo"));

		const rightClick = async (row: string, cursorAt: string, item: string): Promise<void> => {
			await page.evaluate(`${cursorAt}.focus()`);
			await page.evaluate(`(() => { const r = ${row}.getBoundingClientRect(); ${row}.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); })()`);
			await page.evaluate(`${byText(".popup .menu-item", item)}.focus()`);
		};
		const rating = byText(".chat-row", "How is a rating curve built (Hydrology");
		const asOpened = { "on the row": rating, "in the question box": questionBox };
		for (const [where, cursorAt] of Object.entries(asOpened)) {
			await rightClick(rating, cursorAt, "Delete");
			await pressEnter(4);
			await page.waitFor(`${rating} === undefined`);
			await nothingSent(`Delete on a chat, right-clicked with the cursor ${where}`);
			await page.click(q(".toast-undo"));
			await page.evaluate(`window.__before = ${q(".toast")}`);
			await rightClick(rating, cursorAt, "Move to another class");
			await pressEnter(5);
			await page.waitFor(`${q(".toast")} !== window.__before && /^Moved .How is a rating curve built .+ to Cell Biology/.test(${q(".toast-text")}?.textContent)`);
			await nothingSent(`Move to on a chat, right-clicked with the cursor ${where}`);
		}

		await startImport(page);
		await page.click(q("[role=tab][aria-label=Ask]"));
		await rightClick(rating, rating, "Rename");
		await pressEnter(4);
		await nothingSent("Rename on a chat of a class that is busy adding files, which closes the menu and renames nothing");
		await stopImport(page);

		await page.click(byText(".chat-row", "What is base flow"));
		await page.waitFor(q(".replies > li .cite"));
		await page.click(q(".replies > li .cite"));
		await page.waitFor(`${q(".source-scroll .row.marked")} !== null && ${sidebarsRest}`);
		await rightClick(byText(".chat-row", "What is base flow"), byText(".chat-row", "What is base flow"), "Move to another class");
		await enterTwice(page);
		await page.waitFor(`${q(".source-panel")} === null`);
		await enterTwice(page);
		await nothingSent("moving the open chat, which closes the page open beside it once the move is done");

		await page.evaluate("tutor.renameClass = (from, name) => { window.__newName = name; return Promise.resolve({ shown: 'renamed', name }); }");
		await rightClick(byText(".class-toggle", "Hydrology"), questionBox, "Rename");
		await pressEnter(1);
		await page.type("River Flow");
		await enterTwice(page);
		assert.equal(await page.evaluate("window.__newName"), "River Flow");
		await nothingSent("a class's new name");
	}),
);

test("making a class puts the cursor on its name over Add files, where a second Enter opens no file dialog and no outline or tip shows, not back on the + button, whose tip covers the first class row", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const heading = q(".empty h2");
		const name = async (words: string): Promise<void> => {
			await page.click(q("[aria-label='New class']"));
			await page.waitFor(cursorOn(q("input[name=name]")));
			await page.type(words);
			await enterTwice(page);
		};
		const made = (words: string): Promise<void> => page.waitFor(`${q("input[name=name]")} === null && ${byText(".empty h2", words)} !== undefined`);
		await name("Soil Science");
		await made("Soil Science");
		assert.equal(await page.evaluate(cursorOn(heading)), true);
		assert.equal(await page.evaluate(`getComputedStyle(${heading}).outlineStyle`), "none");
		await press(page, "Enter", "Enter", "\r");
		await press(page, " ", "Space", " ");
		const asked = "__harness.calls.map((each) => each.call).filter((call) => call === 'addClass' || call === 'chooseFiles')";
		assert.deepEqual(await page.evaluate(asked), ["addClass"], "the class was made once, and no file dialog opened");
		assert.equal(await page.evaluate(cursorOn(heading)), true, "Enter and Space leave the cursor on the class name");
		await page.key("Tab", "Tab", 9);
		assert.equal(await page.evaluate(cursorOn(byText(".empty button", "Add files"))), true, "one Tab leads to Add files");

		await page.click(q("[aria-label='New class']"));
		await page.waitFor(cursorOn(q("input[name=name]")));
		await pressEsc(page);
		assert.equal(await page.evaluate(cursorOn(q("[aria-label='New class']"))), true, "Esc makes no class, so the cursor goes back where it was");

		await startImport(page);
		await name("Botany");
		await stopImport(page);
		await made("Botany");
		assert.equal(await page.evaluate(cursorOn(heading)), true, "also once the files being added to another class are in");
	}),
);

test("going Home by shortcut with the cursor on the Ask tab of a class with no files, or on New chat, does not put it on the sidebar button, so Enter does not hide the sidebar", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const newChat = q("[aria-label='New chat']");
		const sidebarButton = q("[aria-label='Show or hide sidebar']");
		const homeThenEnter = async (from: string, shows: boolean): Promise<void> => {
			await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('home'); })");
			await page.waitFor(`${q(".home")} !== null && ${newChat} === null`);
			assert.equal(await page.evaluate(cursorOn(sidebarButton)), false, `from ${from}`);
			await press(page, "Enter", "Enter", "\r");
			assert.equal(await page.evaluate(`${sidebarButton}.getAttribute("aria-pressed")`), String(shows), `Enter leaves the sidebar as it was, from ${from}`);
		};
		await page.click(q("[aria-label='New class']"));
		await page.waitFor(cursorOn(q("input[name=name]")));
		await page.type("Soil Science");
		await press(page, "Enter", "Enter", "\r");
		await page.waitFor(cursorOn(q(".empty h2")));
		await page.click(q("[role=tab][aria-label=Ask]"));
		assert.equal(await page.evaluate(cursorOn(q("[role=tab][aria-label=Ask]"))), true);
		await homeThenEnter("the Ask tab", true);

		await page.click(byText(".class-toggle", "Soil Science"));
		await page.click(sidebarButton);
		await page.waitFor(`${newChat} !== null && ${sidebarsRest}`);
		await page.click(newChat);
		assert.equal(await page.evaluate(cursorOn(newChat)), true, "a class with no files has no question box to go to");
		await homeThenEnter("New chat", false);
	}),
);

test("Esc closes the page or file just opened, from a Review question, Files, the Map and Search, and the question and its half-typed answer stay", { skip }, async (t: TestContext) => {
	const panelOpened = cursorOn(q(".source-panel .back"));
	const panelClosed = "document.querySelector('.source-panel') === null";
	await withWindow(t, "set=small", async (page) => {
		await openQuestion(page);
		await page.click(byText(".q-card .quiet-button", "Show the page"));
		await page.waitFor(panelOpened);
		await pressEsc(page);
		await page.waitFor(panelClosed);
		await page.waitFor(cursorOn(answerBox));
		assert.equal(await page.evaluate(`${answerBox}.value`), "my answer");

		await page.click(byText(".q-card .quiet-button", "Show the page"));
		await page.waitFor(`${panelOpened} && ${sidebarsRest}`);
		await page.click(answerBox);
		await pressEsc(page);
		await page.waitFor(panelClosed);
		assert.equal(await page.evaluate(`${answerBox}?.value`), "my answer", "Esc in the answer box closes the page first, not the review");
		await page.click(answerBox);
		await pressEsc(page);
		assert.deepEqual(await page.evaluate(`[${answerBox}?.value, ${cursorOn(answerBox)}]`), ["my answer", false], "Esc again leaves the answer box and keeps the review");

		await page.evaluate("tutor.checkReview = () => new Promise(() => undefined)");
		await page.click(byText(".q-card .big-button", "Check"));
		await page.click(byText(".q-card .quiet-button", "Show the page"));
		await page.waitFor(panelOpened);
		await pressEsc(page);
		await page.waitFor(panelClosed);
		await page.waitFor(cursorOn(byText(".q-card .quiet-button", "Show the page")));
	});
	await withWindow(t, "set=small", async (page) => {
		await openFiles(page);
		const cover = (at: number): string => `document.querySelectorAll('.file-open')[${String(at)}]`;
		await page.click(cover(0));
		await page.waitFor(panelOpened);
		await page.click(cover(1));
		await page.waitFor(`${panelOpened} && ${q(".source-panel .page")} !== null`);
		await pressEsc(page);
		await page.waitFor(panelClosed);
		assert.equal(await page.evaluate(cursorOn(cover(1))), true, "the cursor is back on the file that was open");

		await page.click(cover(1));
		await page.waitFor(`${panelOpened} && ${sidebarsRest}`);
		await page.evaluate(`${q("[data-edge=panel]")}.focus()`);
		await page.key("ArrowLeft", "ArrowLeft", 37);
		await pressEsc(page);
		await page.waitFor(panelClosed);
		assert.equal(await page.evaluate(cursorOn(cover(1))), true, "Esc on the sidebar's edge, which goes with it, also puts the cursor back on the file");

		const { x, y } = await page.centreOf(cover(0));
		await page.pressAt(x, y);
		await page.pressAt(x, y);
		assert.equal(await page.evaluate(panelOpened), true, "a second press on the same file leaves the cursor in its panel");
		await pressEsc(page);
		await page.waitFor(panelClosed);

		await page.evaluate("tutor.readPage = (className, id, pageOrSlide) => Promise.resolve({ shown: 'page', className, id, file: 'short.pdf', unit: 'page', pageOrSlide, pageCount: 2, text: 'Short.' })");
		await page.click(cover(1));
		await page.waitFor(q(".source-panel [aria-label='Next page']:enabled"));
		await page.click(q(".source-panel [aria-label='Next page']"));
		const onThePage = cursorOn(q(".source-panel .source-scroll"));
		await page.waitFor(`${onThePage} && ${q(".source-panel [aria-label='Next page']:disabled")} !== null`);
		assert.equal(await page.evaluate("document.activeElement.matches(':focus-visible')"), false, "after a press with the mouse no ring shows");
		await page.tick();
		assert.equal(await page.evaluate(onThePage), true, "a minute tick does not move the cursor");
		await page.click(q(".source-panel .back"));
		await page.waitFor(panelClosed);
		assert.equal(await page.evaluate(cursorOn(cover(1))), true, "Close pressed on the last page also puts the cursor back on the file");

		await page.click(cover(1));
		await page.waitFor(panelOpened);
		await page.waitFor(q(".source-panel [aria-label='Previous page']:enabled"));
		await page.evaluate("tutor.readPage = () => new Promise(() => undefined)");
		await page.click(q(".source-panel [aria-label='Previous page']"));
		await page.waitFor(`${q(".source-panel [aria-live]")}.textContent.startsWith("Page 1 of ")`);
		assert.equal(await page.evaluate(panelOpened), false, "while the next page loads, Close does not take the cursor, so a second Return on the page button cannot close the file");
	});
	await withWindow(t, "set=small", async (page) => {
		await openMapTopic(page);
		await page.click(q("button.page-tile"));
		await page.waitFor(panelOpened);
		await pressEsc(page);
		await page.waitFor(panelClosed);
		assert.equal(await page.evaluate(cursorOn(q("button.page-tile"))), true, "Escape restores the page tile in the rebuilt Map topic");
	});
	await withWindow(t, "set=small&replies=3", async (page) => {
		await openChat(page, 3);
		await page.evaluate(searchCommand);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await page.type("open hydrology");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(panelOpened);
		await page.evaluate(searchCommand);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await pressEsc(page);
		assert.equal(await page.evaluate(panelOpened), true, "closing Search over an open page puts the cursor back in the page panel, so the next Esc closes the page");

		await page.waitFor(sidebarsRest);
		await page.click(questionBox);
		const chooseInSearch = async (words: string): Promise<void> => {
			await page.evaluate(searchCommand);
			await page.waitFor(cursorOn(q("input[name=query]")));
			await page.type(words);
			await page.key("Enter", "Enter", 13);
		};
		await chooseInSearch("show or hide");
		assert.equal(await page.evaluate(cursorOn(questionBox)), true, "a choice in Search that opens no page leaves the cursor out of the page panel already open");
		await chooseInSearch("open hydrology");
		assert.equal(await page.evaluate(panelOpened), true, "choosing the page that is already open puts the cursor in its panel");
		await page.evaluate(`${q("[role=tab][aria-label=Ask]")}.focus()`);
		await chooseInSearch("cell biology");
		await page.waitFor(panelClosed);
		assert.equal(await page.evaluate(cursorOn(questionBox)), true, "choosing a class closes the page and puts the cursor in the question box");
	});
});

test("while a guide runs the mode menu says by keyboard why it is locked, and Stop guiding there ends the guide with the cursor in the message box and the mode free again", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		const button = q(".mode-button");
		const menu = q(".mode-menu");
		const enter = (): Promise<void> => press(page, "Enter", "Enter", "\r");
		await page.evaluate(guideReplies(hintStep));
		await openChat(page, 2);
		await page.evaluate(`${guideMeThrough}.click()`);
		await page.waitFor(onStep(1));
		assert.deepEqual(await page.evaluate(`[${button}.textContent, ${button}.getAttribute("aria-label")]`), ["Guide me", "Mode: Guide me, locked while you are being guided"]);

		await page.click(button);
		await page.waitFor(menu);
		await page.click(byText(".mode-menu .menu-item", "Answer now"));
		assert.deepEqual(
			await page.evaluate(`({ menu: ${menu} !== null, mode: ${button}.textContent, says: ${q(".toast-text")}.textContent, cursor: ${cursorOn(questionBox)} })`),
			{ menu: false, mode: "Guide me", says: "You are being guided in this chat. Press Stop guiding first, or start a new chat.", cursor: true },
			"a press on another mode only says why",
		);

		await page.evaluate(`${button}.focus()`);
		await enter();
		await page.waitFor(menu);
		const cursorAt = "document.activeElement.querySelector('.name')?.textContent";
		assert.equal(await page.evaluate(cursorAt), "Guide me", "the menu opens on the mode in use");
		await page.key("ArrowDown", "ArrowDown", 40);
		assert.equal(await page.evaluate(cursorAt), "Worked example", "a mode that is off can still be read by keyboard");
		await page.key("ArrowDown", "ArrowDown", 40);
		assert.equal(await page.evaluate<string>("document.activeElement.textContent"), "Stop guidingThe mode is locked while you are being guided");
		await enter();
		await page.waitFor(`${q(".guide-card")} === null`);
		assert.deepEqual(await page.evaluate(`({ menu: ${menu} !== null, mode: ${button}.textContent, locked: ${button}.getAttribute("aria-label").includes("locked"), cursor: ${cursorOn(questionBox)} })`), { menu: false, mode: "Answer now", locked: false, cursor: true });
	}),
);

test("the mode menu and the + menu close with Esc and with a press outside them, and picking files keeps the + menu open", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		const modeMenu = q(".mode-menu");
		const plusMenu = q(".plus .menu");
		await page.click(q(".mode-button"));
		await page.waitFor(modeMenu);
		await page.waitFor(cursorOn(byText(".mode-menu .menu-item", "Answer now")));
		assert.equal(await page.evaluate("document.activeElement.matches(':focus-visible')"), false, "a menu opened with the mouse shows no ring");
		await pressEsc(page);
		assert.equal(await page.evaluate(`${modeMenu} === null`), true, "Esc closed the mode menu");
		assert.equal(await page.evaluate(cursorOn(q(".mode-button"))), true, "Esc puts the cursor back on the mode button");

		await page.click(q(".mode-button"));
		await page.waitFor(modeMenu);
		await page.click(q(".section-head span"));
		assert.equal(await page.evaluate(`${modeMenu} === null`), true, "a press outside closed the mode menu");

		await page.click(q(".mode-button"));
		await page.waitFor(modeMenu);
		await page.click(q(".mode-button"));
		assert.equal(await page.evaluate(`${modeMenu} === null`), true, "a second press on the mode button closed its menu");

		await page.click(q(".mode-button"));
		await page.click(byText(".mode-menu .menu-item", "Worked example"));
		await page.type("Darcy flux");
		assert.deepEqual(await page.evaluate(`({ menu: ${modeMenu} !== null, mode: ${q(".mode-button")}.textContent, question: ${questionBox}.value })`), { menu: false, mode: "Worked example", question: "Darcy flux" }, "a press on a mode chooses it, and the question typed next lands in the question box");

		await page.click(q(".plus-button"));
		await page.waitFor(plusMenu);
		await page.click(q(".section-head span"));
		assert.equal(await page.evaluate(`${plusMenu} === null`), true, "a press outside closed the + menu");

		await page.click(byText(".class-toggle", "Cell Biology"));
		await page.click(q(".plus-button"));
		await page.click(byText(".plus .menu-item", "Ask about specific files"));
		await page.waitFor(cursorOn(q(".plus .files .menu-item")));
		await page.click(byText(".plus .menu-item", "cell-biology-week-01.pdf"));
		assert.equal(await page.evaluate(`${q(".plus .menu-item[aria-checked=true]")} !== null && ${q(".aim")} !== null`), true, "a picked file is ticked in the list, which stays open");
		await pressEsc(page);
		assert.equal(await page.evaluate(`${q(".plus .menu")} === null`), true, "Esc closed the file list");
		assert.equal(await page.evaluate(cursorOn(q(".plus-button"))), true);
	}),
);

test("the list of files to pick (issue 967): letters and spaces typed on a file search for one and tick nothing, Space ticks the file the arrows are on, Escape clears and then closes, and the field stays put", { skip }, async (t: TestContext) => {
	const field = q(".find input");
	const rows = "[...document.querySelectorAll('.file-rows .name')].map((each) => each.textContent)";
	const ticked = "[...document.querySelectorAll('.file-rows [aria-checked=true] .name')].map((each) => each.textContent)";
	const openFiles = async (page: WindowPage): Promise<void> => {
		await page.click(q(".plus-button"));
		await page.click(byText(".plus .menu-item", "Ask about specific files"));
		await page.waitFor(q(".file-rows .menu-item"));
	};
	await withWindow(t, "set=small&replies=3", async (page) => {
		await page.click(byText(".class-toggle", "Cell Biology"));
		await openFiles(page);
		assert.deepEqual(await page.evaluate(`[${field}, ${cursorOn(q(".file-rows .menu-item"))}]`), [null, true], "few files have no field");
		for (const key of ["w", "e", "e", "k"]) await press(page, key, `Key${key.toUpperCase()}`, key);
		await press(page, " ", "Space", " ");
		await press(page, "1", "Digit1", "1");
		assert.deepEqual(await page.evaluate(`[${field}.value, ${cursorOn(field)}, ${ticked}]`), ["week 1", true, []]);
	});
	await withWindow(t, "set=big&replies=2", async (page) => {
		await openHydrology(page);
		await openChat(page, 2);
		await openFiles(page);
		assert.equal(await page.evaluate(cursorOn(field)), true);
		const top = `${field}.getBoundingClientRect().top`;
		const stood = await page.evaluate<number>(top);
		const last = await page.evaluate<string>(`${rows}.at(-1)`);
		await page.type(last);
		await page.waitFor(`${rows}[0] === ${JSON.stringify(last)}`);
		assert.equal(await page.evaluate<number>(top), stood, "a shorter list leaves the field where it is");
		await page.key("ArrowDown", "ArrowDown", 40);
		assert.equal(await page.evaluate(cursorOn(q(".file-rows .menu-item"))), true);
		await press(page, " ", "Space", " ");
		await page.waitFor(`${ticked}.length === 1`);
		await page.key("ArrowUp", "ArrowUp", 38);
		assert.equal(await page.evaluate(cursorOn(field)), true);
		await page.evaluate(`${field}.select()`);
		await page.type("zzz");
		await page.waitFor(q(".file-rows .none"));
		assert.deepEqual(await page.evaluate(`[${rows}, ${ticked}]`), [[last], [last]], "what is picked stays in sight");
		await page.evaluate(`${q(".also .menu-item")}.focus()`);
		await pressEsc(page);
		assert.deepEqual(await page.evaluate(`[${field}.value, ${cursorOn(field)}, ${rows}.length > 6]`), ["", true, true], "Escape on a picked file clears the words and leaves the cursor in the field");
		await page.type("zzz");
		await page.waitFor(q(".file-rows .none"));
		const composing = `${field}.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true, isComposing: true }))`;
		assert.deepEqual(await page.evaluate(`[${composing}, ${cursorOn(field)}]`), [true, true], "an input method keeps its arrows");
		await page.evaluate(`${q(".also .menu-item")}.focus()`);
		await press(page, " ", "Space", " ");
		await page.waitFor(`${rows}.length === 0`);
		assert.equal(await page.evaluate(cursorOn(field)), true, "the row that went leaves the cursor in the field");
		await pressEsc(page);
		assert.deepEqual(await page.evaluate(`[${field}.value, ${rows}.length > 6]`), ["", true]);
		await pressEsc(page);
		assert.deepEqual(await page.evaluate(`[${q(".plus .menu")} === null, ${cursorOn(q(".plus-button"))}, ${questionBox}.value]`), [true, true, ""]);
	});
});

test("the mode menu, the + menu and a More menu work from the keyboard: opening one puts the cursor in it, the arrows, Home and End move it past what is off, and Tab closes the menu", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3", async (page) => {
		await openHydrology(page);
		const visits = async (selector: string, steps: [string, string][]): Promise<void> => {
			for (const [key, item] of steps) {
				await page.key(key, key, 0);
				assert.equal(await page.evaluate(cursorOn(byText(selector, item))), true, `${key} goes to ${item}`);
			}
		};
		const openByKey = async (button: string): Promise<void> => {
			await page.evaluate(`${button}.focus()`);
			await press(page, "Enter", "Enter", "\r");
		};
		const modeItem = ".mode-menu .menu-item";
		await openByKey(q(".mode-button"));
		await page.waitFor(cursorOn(byText(modeItem, "Answer now")));
		await visits(modeItem, [["ArrowDown", "Guide me"], ["End", "Worked example"], ["ArrowDown", "Answer now"], ["ArrowUp", "Worked example"], ["Home", "Answer now"], ["ArrowDown", "Guide me"]]);
		await press(page, "Enter", "Enter", "\r");
		await openByKey(q(".mode-button"));
		await page.waitFor(cursorOn(byText(modeItem, "Guide me")));
		await page.key("Tab", "Tab", 9);
		assert.equal(await page.evaluate(`${q(".mode-menu")} === null`), true, "Tab closed the mode menu");
		assert.equal(await page.evaluate(cursorOn(q(".mic"))), true, "Tab goes on from the button that opened the menu");

		await openByKey(q(".plus-button"));
		await page.waitFor(cursorOn(byText(".plus .menu-item", "Add files")));
		await visits(".plus .menu-item", [["ArrowDown", "Ask about specific files"], ["ArrowDown", "Add files"]]);
		await pressEsc(page);
		assert.equal(await page.evaluate(cursorOn(q(".plus-button"))), true);

		const more = q(".chat-item .more");
		await openByKey(more);
		await page.waitFor(cursorOn(byText(".popup .menu-item", "Rename")));
		await visits(".popup .menu-item", [["ArrowUp", "Delete"], ["ArrowUp", "Move to another class"]]);
		await page.key("Tab", "Tab", 9);
		assert.equal(await page.evaluate(`${q(".popup")} === null && document.activeElement !== document.body`), true, "Tab closed the More menu and went on from its button");
	}),
);

test("the arrow keys move along the Ask, Review, Map and Files buttons, which are one stop for Tab, and Enter opens the one under the cursor", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		const tab = (name: string): string => q(`[role=tab][aria-label^=${name}]`);
		await page.evaluate(`${tab("Ask")}.focus()`);
		for (const [key, name] of [["ArrowRight", "Review"], ["End", "Files"], ["ArrowRight", "Ask"], ["ArrowLeft", "Files"]] as const) {
			await page.key(key, key, 0);
			assert.equal(await page.evaluate(cursorOn(tab(name))), true, `${key} goes to ${name}`);
		}
		assert.equal(await page.evaluate(`${tab("Ask")}.getAttribute("aria-selected")`), "true", "the arrows open nothing");
		await press(page, "Enter", "Enter", "\r");
		await page.waitFor(q(".files-screen"));
		assert.deepEqual(await page.evaluate("[...document.querySelectorAll('[role=tab]')].map((each) => each.tabIndex)"), [-1, -1, -1, 0]);
	}),
);

test("the cursor stays near what was done from the keyboard: a renamed row, the neighbour of a deleted one, what Undo brings back, the topic an answer sits in, and Review after its end", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3", async (page) => {
		const enter = (): Promise<void> => press(page, "Enter", "Enter", "\r");
		const choose = async (more: string, item: string): Promise<void> => {
			await page.evaluate(`${more}.focus()`);
			await enter();
			await page.waitFor(q(".popup"));
			await page.evaluate(`${byText(".popup .menu-item", item)}.focus()`);
			await enter();
		};
		const undo = async (): Promise<void> => {
			await page.evaluate(`${q(".toast-undo")}.focus()`);
			await enter();
		};
		const cursorWithin = (selector: string, words: string): string => `(document.activeElement.matches(${JSON.stringify(selector)}) && document.activeElement.textContent.includes(${JSON.stringify(words)}))`;
		await openChat(page, 3);

		const names = await page.evaluate<string[]>("[...document.querySelectorAll('.class[data-chosen] .chat-item')].map((each) => each.textContent)");
		const [first = "", second = ""] = names;
		assert.ok(names.length > 1, "the class has two chats");
		await choose(q(".class[data-chosen] .chat-item .more"), "Delete");
		await page.waitFor(cursorWithin(".chat-item", second));
		await undo();
		await page.waitFor(cursorWithin(".chat-item", first));
		await choose(q(".class[data-chosen] .chat-item .more"), "Rename");
		await page.waitFor(cursorOn(q("input[name=rename]")));
		await page.type("Storm runoff");
		await enter();
		await page.waitFor(cursorWithin(".chat-item", "Storm runoff"));

		await choose(q("[aria-label='More for Cell Biology']"), "Delete");
		await page.waitFor(`document.activeElement.matches(".class-row") && ${byText(".class-toggle", "Cell Biology")} === undefined`);
		await undo();
		await page.waitFor(cursorWithin(".class-row", "Cell Biology"));

		const sits = q("[aria-label='Where this sits on the Map']");
		await page.waitFor(sits);
		await page.evaluate(`${sits}.focus()`);
		await enter();
		await page.waitFor(cursorOn(q(".topic-row[aria-current]")));

		await openFiles(page);
		const files = await page.evaluate<string[]>("[...document.querySelectorAll('.file-card .file-name')].map((each) => each.textContent)");
		await choose(q(".file-card .more"), "Delete");
		await page.waitFor(cursorWithin(".file-card", files[1] ?? "no second file"));
		await undo();
		await page.waitFor(cursorWithin(".file-card", files[0] ?? "no file"));
		await choose(q(".file-card .more"), "Rename");
		await page.waitFor(cursorOn(q("input[name=rename]")));
		await pressEsc(page);
		await page.waitFor(cursorWithin(".file-card", files[0] ?? "no file"));

		await openQuestion(page);
		await page.evaluate(`${q("[aria-label='End review']")}.focus()`);
		await enter();
		await page.waitFor(cursorOn(q(".rv-head h2")));
	}),
);

const enter = (page: WindowPage): Promise<void> => press(page, "Enter", "Enter", "\r");
const pressByKey = async (page: WindowPage, button: string): Promise<void> => {
	await page.evaluate(`${button}.focus()`);
	await enter(page);
};
const chooseByKey = async (page: WindowPage, more: string, item: string): Promise<void> => {
	await pressByKey(page, more);
	await page.waitFor(q(".popup"));
	await pressByKey(page, byText(".popup .menu-item", item));
};
const chatMore = q(".class[data-chosen] .chat-item .more");
const undoButton = q(".toast-undo");
const cursorAt = (selector: string, words: string): string => `(document.activeElement.matches(${JSON.stringify(selector)}) && document.activeElement.textContent.includes(${JSON.stringify(words)}))`;
const holdNoticeClock = (page: WindowPage): Promise<void> =>
	page.evaluate(`(() => {
		const wait = window.setTimeout;
		window.__noticesDue = [];
		window.setTimeout = (run, ms, ...more) => (ms === 7000 ? window.__noticesDue.push(run) : wait(run, ms, ...more));
		window.__deleted = [];
		for (const call of ["deleteConversation", "deleteClass", "deleteFile"]) {
			const send = tutor[call];
			tutor[call] = (...given) => { window.__deleted.push(call); return send(...given); };
		}
	})()`);
const noticeTimePasses = async (page: WindowPage, times = 1): Promise<void> => {
	for (let round = 0; round < times; round += 1) {
		await page.evaluate("window.__noticesDue.splice(0).forEach((run) => run())");
		await page.wait(50);
	}
};
const deletesSent = (page: WindowPage): Promise<string[]> => page.evaluate("window.__deleted");

test("the Undo notice stays while the cursor or the pointer is on it, Undo still works then, and it goes and the delete is sent a moment after both have left", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await holdNoticeClock(page);
		const stays = async (why: string): Promise<void> => {
			await noticeTimePasses(page, 3);
			assert.equal(await page.evaluate(`${undoButton} !== null`), true, why);
			assert.deepEqual(await deletesSent(page), [], why);
		};
		const name = await page.evaluate<string>(`${q(".class[data-chosen] .chat-item")}.textContent`);

		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${undoButton}.focus()`);
		await stays("the cursor is on Undo");
		assert.equal(await page.evaluate(cursorOn(undoButton)), true);
		await enter(page);
		await page.waitFor(cursorAt(".chat-item", name));
		await noticeTimePasses(page, 2);
		assert.deepEqual(await deletesSent(page), [], "Undo pressed late still brings the chat back");

		await chooseByKey(page, chatMore, "Delete");
		const { x, y } = await page.centreOf(q(".toast-text"));
		const pointTo = (left: number, top: number): Promise<unknown> => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: left, y: top });
		await pointTo(x, y);
		await page.evaluate(`${undoButton}.focus()`);
		await page.evaluate(`${questionBox}.focus()`);
		await stays("the pointer is on the notice after the cursor left it");
		await page.evaluate(`${undoButton}.focus()`);
		await pointTo(x, 200);
		await stays("the cursor is on Undo after the pointer left it");
		await page.evaluate(`${questionBox}.focus()`);
		assert.equal(await page.evaluate(`${undoButton} !== null`), true, "it does not go the moment it is left");
		await noticeTimePasses(page);
		await page.waitFor(`${undoButton} === null`);
		assert.deepEqual(await deletesSent(page), ["deleteConversation"]);
		assert.equal(await page.evaluate(cursorOn(questionBox)), true);

		await chooseByKey(page, chatMore, "Delete");
		await pointTo(x, y);
		await page.evaluate(`document.querySelector(".toast").dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: null }))`);
		await noticeTimePasses(page);
		await page.waitFor(`${undoButton} === null`);
		assert.equal((await deletesSent(page)).length, 2, "the pointer left the window");
	}),
);

test("the Undo notice goes once the cursor on it goes nowhere, as after a click on the blank page", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await holdNoticeClock(page);
		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${undoButton}.focus()`);
		await noticeTimePasses(page, 2);
		await page.evaluate(`${undoButton}.blur()`);
		await noticeTimePasses(page);
		await page.waitFor(`${undoButton} === null`);
		assert.deepEqual(await deletesSent(page), ["deleteConversation"]);
	}),
);

test("a notice that goes from under the cursor, with Undo or without, leaves it on what Undo brought back, or in the message box or on the page's heading when that is out of sight, also with the class list hidden", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await holdNoticeClock(page);
		const chat = await page.evaluate<string>(`${q(".class[data-chosen] .chat-item")}.textContent`);
		const hideList = async (): Promise<void> => {
			await page.click(q(".sidebar-button"));
			await page.waitFor(`${classListShows(false)} && ${sidebarsRest}`);
		};
		const showList = async (): Promise<void> => {
			await page.click(q(".sidebar-button"));
			await page.waitFor(`${classListShows(true)} && ${sidebarsRest}`);
		};

		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${undoButton}.focus()`);
		await hideList();
		await pressByKey(page, undoButton);
		assert.equal(await page.evaluate(`${undoButton} === null`), true);
		assert.equal(await page.evaluate(cursorOn(q(".empty h2"))), true, "Undo of a chat with the class list hidden");
		await showList();
		assert.equal(await page.evaluate(`${q(".class[data-chosen] .chat-item")}.textContent`), chat, "the chat is back");

		await openChat(page, 4);
		await chooseByKey(page, q("[aria-label='More for Cell Biology']"), "Delete");
		await page.evaluate(`${undoButton}.focus()`);
		await hideList();
		await pressByKey(page, undoButton);
		assert.equal(await page.evaluate(cursorOn(questionBox)), true, "Undo of a class with the class list hidden");
		await showList();
		assert.equal(await page.evaluate(`${byText(".class-toggle", "Cell Biology")} !== undefined`), true, "the class is back");

		const files = q(".files-head h2");
		await openFiles(page);
		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${undoButton}.focus()`);
		await hideList();
		await pressByKey(page, undoButton);
		assert.equal(await page.evaluate(cursorOn(files)), true, "Undo on Files with the class list hidden");

		await chooseByKey(page, q(".file-card .more"), "Delete");
		await page.evaluate(`${undoButton}.focus()`);
		await page.evaluate("__harness.chosen = ['/fictional/new-a.pdf']");
		await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('add-files'); })");
		await page.waitFor(`${undoButton} === null`);
		assert.deepEqual(await deletesSent(page), ["deleteFile"]);
		assert.equal(await page.evaluate(cursorOn(files)), true, "adding files sends the delete, and its notice goes from under the cursor");
	}),
);

test("several Undo notices stand one above the other, the newest lowest, each with a name of its own and in reach of Tab, and undoing one leaves the others as they are", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await holdNoticeClock(page);
		const names = await page.evaluate<string[]>("[...document.querySelectorAll('.class[data-chosen] .chat-row')].map((each) => each.textContent)");
		const [first = "", second = ""] = names;
		const undoOf = (name: string): string => q(`[aria-label="Undo: Deleted “${name}”"]`);
		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${undoOf(first)}.focus()`);
		await page.evaluate(`(() => {
			window.__first = ${undoOf(first)}.closest(".toast");
			window.__said = [];
			new MutationObserver((changes) => { for (const each of changes) window.__said.push(...[...each.addedNodes].map((node) => node.textContent), ...(each.type === "characterData" ? [each.target.data] : [])); }).observe(document.querySelector(".toasts"), { childList: true, subtree: true, characterData: true });
		})()`);
		await page.evaluate(`${chatMore}.click()`);
		await page.waitFor(q(".popup"));
		await page.evaluate(`${undoOf(first)}.focus()`);
		await page.evaluate(`${byText(".popup .menu-item", "Delete")}.click()`);
		await page.waitFor(undoOf(second));
		assert.equal(await page.evaluate(`${undoOf(first)}.closest(".toast") === window.__first`), true, "the first is the same element");
		assert.deepEqual(await page.evaluate("window.__said.length"), 1, "only the new notice is added to the page, so only it is read out");
		assert.equal(await page.evaluate(`window.__said[0].includes(${JSON.stringify(second)})`), true);
		const live = "[role=status], [role=alert], [aria-live]";
		assert.equal(await page.evaluate(`document.querySelector(".toasts").closest("${live}") === null && document.querySelector(".toasts").querySelector("${live}") === null`), true, "a notice is a status beside the line that says it");
		assert.equal(await page.evaluate(`${q(".app > .sr-only[role=status]")}.textContent`), `Deleted “${second}” Undo is available.`, "each notice is read by itself");
		assert.equal(await page.evaluate(`${undoOf(first)}.getBoundingClientRect().bottom <= ${undoOf(second)}.closest(".toast").getBoundingClientRect().top`), true);

		await page.evaluate(`${undoOf(second)}.focus()`);
		await page.key("Tab", "Tab", 9);
		assert.equal(await page.evaluate(cursorOn(undoOf(first))), true, "Tab goes on to the older one");
		await noticeTimePasses(page, 3);
		assert.equal(await page.evaluate("document.querySelectorAll('.toast').length"), 2, "the cursor on one holds both");
		await enter(page);
		await page.waitFor(cursorAt(".chat-item", first));
		assert.equal(await page.evaluate(`${undoOf(second)} !== null`), true, "the other keeps its Undo");
		assert.deepEqual(await deletesSent(page), []);
		await noticeTimePasses(page);
		await page.waitFor(`${q(".toast")} === null`);
		assert.deepEqual(await deletesSent(page), ["deleteConversation"]);
	}),
);

const commandZ = (page: WindowPage): Promise<void> => page.evaluate("for (const listener of __harness.listeners.command) listener('undo')");
const undosShown = (page: WindowPage): Promise<number> => page.evaluate<number>("document.querySelectorAll('.toast-undo').length");
const typedIn = (field: string): string => `${field}.value`;

test("Cmd-Z presses the newest Undo on screen and takes the cursor to what came back, and with none on screen it does nothing", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		const names = await page.evaluate<string[]>("[...document.querySelectorAll('.class[data-chosen] .chat-row')].map((each) => each.textContent)");
		const [first = "", second = ""] = names;
		await commandZ(page);
		await chooseByKey(page, chatMore, "Delete");
		await chooseByKey(page, chatMore, "Delete");
		assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.toast-undo')].map((each) => [each.getAttribute('data-tip'), each.getAttribute('aria-keyshortcuts')])"), [["Undo  ⌘Z", "Meta+Z"], [null, null]], "only the newest answers the key");
		await commandZ(page);
		await page.waitFor(cursorAt(".chat-item", second));
		assert.equal(await undosShown(page), 1);
		assert.equal(await page.evaluate(`${undoButton}.getAttribute("aria-keyshortcuts")`), "Meta+Z");
		await commandZ(page);
		await page.waitFor(cursorAt(".chat-item", first));
		assert.equal(await undosShown(page), 0);
		await commandZ(page);
		assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.class[data-chosen] .chat-row')].map((each) => each.textContent)"), names);

		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${q(".search")}.focus()`);
		await commandZ(page);
		assert.equal(await undosShown(page), 0);
		assert.equal(await page.evaluate(cursorOn(q(".search"))), true, "a cursor that was moved since the delete stays");

		await chooseByKey(page, chatMore, "Delete");
		await pressByKey(page, chatMore);
		await page.waitFor(q(".popup"));
		await commandZ(page);
		assert.equal(await undosShown(page), 0);
		assert.equal(await page.evaluate(`${q(".popup")} === null`), true, "an open menu closes, as for the other commands");
	}),
);

test("Cmd-Z takes back what came last: words typed after a delete before the delete, and the delete before words typed earlier", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		const box = typedIn(questionBox);
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("What is");
		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${questionBox}.focus()`);
		await commandZ(page);
		assert.deepEqual([await undosShown(page), await page.evaluate(box)], [0, "What is"], "the delete came later");
		assert.equal(await page.evaluate(cursorOn(questionBox)), true);
		await commandZ(page);
		assert.equal(await page.evaluate(box), "", "then the words");
		await page.evaluate("document.execCommand('redo')");
		assert.equal(await page.evaluate(box), "What is", "and redo brings them again");

		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${questionBox}.focus()`);
		await page.type(" base flow?");
		await commandZ(page);
		assert.deepEqual([await undosShown(page), await page.evaluate(box)], [1, "What is"], "the words came later");
		await commandZ(page);
		assert.deepEqual([await undosShown(page), await page.evaluate(box)], [0, "What is"], "then the delete");

		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${questionBox}.focus()`);
		await page.type(" runoff?");
		await openSearch(page);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await page.type("map");
		await commandZ(page);
		assert.deepEqual([await undosShown(page), await page.evaluate(typedIn(q("input[name=query]")))], [1, ""], "the words in Search came last");
		await commandZ(page);
		assert.equal(await undosShown(page), 0, "Search has none left");
		assert.equal(await page.evaluate(`${q("input[name=query]")} !== null && ${cursorOn(q("input[name=query]"))}`), true, "Search stays open with the cursor in it");
		assert.equal(await page.evaluate(box), "What is runoff?", "the message box is left alone");
	}),
);

test("on the card of a file being made ready, the words with the percent are not cut off, also at 100% and in the smallest window", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate(`(() => {
			__harness.chosen = ["/a/one.pdf"];
			tutor.importFiles = (className, [file], batch) => {
				window.isReady = (percent) => { for (const listener of __harness.listeners.progress) listener({ step: "ready", file, percent, batch }); };
				return new Promise(() => {});
			};
		})()`);
		await openFiles(page);
		await page.click(q(".files-head .quiet-button"));
		await page.waitFor("window.isReady !== undefined");
		const words = q(".file-card.loading small");
		for (const { width, height } of [{ width: 1440, height: 900 }, smallest]) {
			await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
			for (const percent of [40, 100]) {
				await page.evaluate(`window.isReady(${String(percent)})`);
				await page.waitFor(`innerWidth === ${String(width)} && ${words}?.textContent.endsWith("${String(percent)}%") === true`);
				const [needs, has] = await page.evaluate<[number, number]>(`(() => { const words = document.createRange(); words.selectNodeContents(${words}); return [words.getBoundingClientRect().width, ${words}.clientWidth]; })()`);
				assert.ok(needs <= has, `${String(percent)}% in a ${String(width)}px window needs ${String(needs)}px and has ${String(has)}px`);
			}
		}
	}),
);

test("taking a file that was not added off the list by keyboard (issue 894) puts the cursor on the next one's button, then on the one before, then on the Files heading", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate(`(() => {
			__harness.chosen = ["/a/one.pdf", "/a/two.pdf", "/a/three.pdf"];
			tutor.importFiles = async (className, paths, batch) => {
				for (const file of paths) for (const listener of __harness.listeners.progress) listener({ step: "finished", file, imported: false, message: "It cannot be opened.", length: null, batch });
				return { shown: "done", className, files: paths.map((file) => ({ file, imported: false, message: "It cannot be opened." })), stopped: false };
			};
		})()`);
		await openFiles(page);
		await page.click(q(".files-head .quiet-button"));
		const off = (name: string): string => q(`[aria-label='Take ${name}.pdf off the list']`);
		await page.waitFor(`${off("three")} !== null`);
		assert.equal(await page.evaluate(`[...document.querySelectorAll("*")].filter((each) => each.contains(${off("three")}) && ["auto", "scroll"].includes(getComputedStyle(each).overflowX) && each.scrollWidth > each.clientWidth).length`), 0, "the hint of the button leaves nothing to scroll sideways");
		const drop = (file: string): Promise<void> => page.evaluate(`(() => {
			const files = new DataTransfer();
			files.items.add(new File(["x"], ${JSON.stringify(file)}));
			document.querySelector(".app").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: files }));
		})()`);
		await page.evaluate("tutor.importFiles = () => new Promise(() => {}); tutor.pathsOfDropped = () => ['/a/two.pdf']");
		await page.evaluate(`${off("two")}.focus()`);
		await drop("two.pdf");
		await page.waitFor(`${off("two")} === null`);
		assert.equal(await page.evaluate(cursorOn(off("three"))), true, "also when the file is added again");
		await enter(page);
		assert.equal(await page.evaluate(cursorOn(off("one"))), true, "the one before");
		await enter(page);
		assert.equal(await page.evaluate(cursorOn(q(".files-title h2"))), true);
		assert.equal(await page.evaluate(`${q("[aria-label='Files that were not added']")} === null`), true);
	}),
);

test("deleting an earlier file whose name a new one wanted (issue 1033) works by keyboard from the end of a long list, row by row, and nothing the cursor is on is under the offer in the smallest window", { skip }, (t: TestContext) =>
	withWindow(t, "set=big", async (page) => {
		await page.send("Emulation.setDeviceMetricsOverride", { width: 760, height: 600, deviceScaleFactor: 1, mobile: false });
		const long = [1, 2, 3, 5, 6].map((week) => `Week ${String(week)} - Streamflow and base flow in small rivers and streams of the northern uplands, part ${String(week)}.pdf`);
		await page.evaluate(`(() => {
			const list = tutor.listClasses;
			const names = ${JSON.stringify(long)};
			tutor.listClasses = async () => {
				const view = await list();
				const files = view.classes[0].files;
				return { ...view, classes: view.classes.map((each, at) => (at === 0 ? { ...each, files: files.map((file) => ({ ...file, filename: file.filename.replace(/^hydrology-week-0([12356])/, (_all, week) => names[[1, 2, 3, 5, 6].indexOf(Number(week))].slice(0, -4)) })) } : each)) };
			};
			Object.assign(__harness, { importPagesPerFile: 3, chosen: [1, 2, 3, 5, 6].map((week) => "/new/hydrology-week-0" + week + ".pdf") });
			const add = tutor.importFiles;
			tutor.importFiles = (className, paths, batch) => {
				const real = __harness.listeners.progress;
				__harness.listeners.progress = real.map((tell) => (step) => tell({ ...step, file: "/new/" + names[paths.indexOf(step.file)], ...(step.message === undefined ? {} : { message: "Added " + names[paths.indexOf(step.file)].replace(".pdf", " (2).pdf") }) }));
				return add(className, paths, batch).finally(() => { __harness.listeners.progress = real; });
			};
		})()`);
		await openFiles(page);
		await page.evaluate(`${q(".add-tile")}.scrollIntoView()`);
		await page.click(q(".add-tile"));
		await page.waitFor(`document.querySelectorAll(".earlier li").length === 5`);
		assert.equal(await page.evaluate(`(() => { const box = ${q(".earlier")}.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight && ${q(".earlier")}.scrollWidth <= ${q(".earlier")}.clientWidth; })()`), true, "the offer is in sight");
		assert.deepEqual(await page.evaluate(`[...document.querySelectorAll(".earlier .name")].map((each) => { const [box, words] = [each.getBoundingClientRect(), document.createRange()]; words.selectNodeContents(each); const drawn = words.getBoundingClientRect(); return drawn.right <= box.right + 1 && drawn.bottom <= box.bottom + 1 && getComputedStyle(each).textOverflow !== "ellipsis"; })`), Array(5).fill(true), "each name is shown to its end");

		const covered = `(() => {
			const [offer, held] = [${q(".earlier")}, document.activeElement];
			if (offer === null || offer.contains(held)) return "";
			const [over, under] = [offer, held].map((each) => each.getBoundingClientRect());
			return under.top < over.bottom && under.bottom > over.top && under.left < over.right ? held.getAttribute("aria-label") + " " + Math.round(over.bottom - under.top) : "";
		})()`;
		await page.evaluate(`${q(".add-tile")}.focus()`);
		for (let press = 0; press < 30; press++) {
			await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 8 });
			await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: 8 });
			assert.equal(await page.evaluate(covered), "", `covered after ${String(press + 1)} times Shift+Tab`);
		}

		await page.evaluate("new Promise((done) => setTimeout(done, 750))");
		await page.evaluate(`document.querySelectorAll(".delete-earlier")[1].focus()`);
		await enter(page);
		await page.waitFor(`document.querySelectorAll(".earlier li").length === 4`);
		assert.match(await page.evaluate<string>("document.activeElement.getAttribute('aria-label') ?? ''"), /^Delete the Week 3 /, "the cursor goes to the next row");
		await page.evaluate(`${byText(".earlier-acts button", "Delete the 4 that were already there")}.focus()`);
		await enter(page);
		await page.waitFor(`${q(".earlier")} === null`);
		assert.equal(await page.evaluate("document.activeElement.closest('.file-card') !== null"), true, "the cursor goes to a file");
		await commandZ(page);
		await page.waitFor(`${q(".earlier")} !== null`);
		assert.equal(await page.evaluate(covered), "", "the offer came back over the cursor");
		await page.evaluate(`${byText(".earlier-acts button", "Keep all")}.focus()`);
		await enter(page);
		await page.waitFor(`${q(".earlier")} === null`);
		assert.equal(await page.evaluate(cursorOn(q(".files-title h2"))), true);
	}),
);

test("while a batch comes in the offer to delete an earlier file (issue 1033) stays as it is, and when it grows the cursor goes to the same file's own button and no press that was on its way deletes anything", { skip }, (t: TestContext) =>
	withWindow(t, "set=big", async (page) => {
		const on = "document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent";
		const gone = `${byText(".toast", "Deleted")} !== undefined`;
		const add = async (...files: string[]): Promise<void> => {
			await page.evaluate(`Object.assign(__harness, { importPagesPerFile: 1e6, chosen: ${JSON.stringify(files.map((file) => `/new/${file}.pdf`))} })`);
			await page.click(byText(".files-head button", "Add files"));
		};
		const nextFileIsIn = (): Promise<void> => page.evaluate("__harness.finishFileAfterNextPage = true");
		await openFiles(page);
		await add("hydrology-week-05");
		await nextFileIsIn();
		await page.waitFor(`${q(".delete-earlier")} !== null`);
		await page.evaluate("new Promise((done) => setTimeout(done, 750))");
		for (const [held, lands] of [[".delete-earlier", "Delete the hydrology-week-05.pdf that was already there"], [".earlier-acts button", "3 files of the same names"]] as const) {
			const [before, next] = lands.startsWith("3") ? ["Delete the 2 that were already there", "hydrology-week-02"] : [lands, "hydrology-week-06"];
			await add(next, `${next}-long`);
			await page.evaluate(`${q(held)}.focus()`);
			await page.evaluate(`(() => {
				const seen = document.querySelectorAll(".earlier li").length;
				window.__landed = undefined;
				new MutationObserver((_all, watch) => {
					if (document.querySelectorAll(".earlier li").length > seen) {
						watch.disconnect();
						window.__landed = ${on};
						document.activeElement.click();
						document.querySelector(".earlier-acts button").click();
					}
				}).observe(document.body, { childList: true, subtree: true });
			})()`);
			await nextFileIsIn();
			await page.waitFor(`${q(`[data-file="d-new-/new/${next}.pdf"]`)} !== null`);
			assert.deepEqual(await page.evaluate(`[${on}, window.__landed ?? null]`), [before, null], "the offer changes before the batch has ended");
			await nextFileIsIn();
			await page.waitFor("window.__landed !== undefined");
			assert.ok((await page.evaluate<string>("window.__landed")).startsWith(lands), await page.evaluate<string>("window.__landed"));
			assert.equal(await page.evaluate(gone), false, "a press on its way to the old button deletes");
			await page.evaluate("new Promise((done) => setTimeout(done, 750))");
		}
		await enter(page);
		assert.equal(await page.evaluate(gone), false, "Return on the words of the offer does something");
		await page.evaluate(`${q('[aria-label="Delete the hydrology-week-05.pdf that was already there"]')}.focus()`);
		await enter(page);
		await page.waitFor(gone);
		assert.equal(await page.evaluate("document.querySelectorAll('.earlier li').length"), 2);
	}),
);

test("a letter typed on a button of the offer to delete an earlier file (issue 1033) goes to the message box in Ask, and does nothing on Files, which has none", { skip }, (t: TestContext) =>
	withWindow(t, "set=big", async (page) => {
		const mine = q(".earlier .delete-earlier");
		await openHydrology(page);
		await page.evaluate(`Object.assign(__harness, { refuseQuestions: true, importPagesPerFile: 3, chosen: ["/new/hydrology-week-05.pdf"] })`);
		await page.type("What is baseflow?");
		await enter(page);
		await page.waitFor(byText(".cover-button", "Add files that cover it"));
		await page.click(byText(".cover-button", "Add files that cover it"));
		await page.waitFor(`${mine} !== null`);
		await page.evaluate("new Promise((done) => setTimeout(done, 750))");
		await page.evaluate(`${mine}.focus()`);
		await press(page, "w", "KeyW", "w");
		assert.deepEqual(await page.evaluate(`[${questionBox}.value, ${cursorOn(questionBox)}]`), ["w", true]);

		await openFiles(page);
		await page.waitFor(`${mine} !== null`);
		await page.evaluate(`${mine}.focus()`);
		await press(page, "h", "KeyH", "h");
		assert.deepEqual(await page.evaluate(`[${cursorOn(mine)}, ${byText(".toast", "Deleted")} === undefined]`), [true, true]);
		await enter(page);
		await page.waitFor(byText(".toast", "Deleted"));
		assert.equal(await page.evaluate("document.activeElement !== document.body"), true, "the cursor has a place");
	}),
);

test("a double click on a row's Delete in the offer (issue 1033) deletes that file and not the next one, which moves under the pointer, while a quick click on another row counts", { skip }, async (t: TestContext) => {
	for (const secondCounts of [1, 2]) {
		await t.test(`the second click counts as ${String(secondCounts)}`, (each) =>
			withWindow(each, "set=big", async (page) => {
				const left = "[...document.querySelectorAll('.earlier li .name')].map((each) => each.textContent.slice(-6, -4)).join()";
				const row = (at: number): string => `document.querySelectorAll(".earlier li button")[${String(at)}]`;
				await page.evaluate(`Object.assign(__harness, { importPagesPerFile: 1, chosen: [1, 2, 3, 5, 6].map((week) => "/new/hydrology-week-0" + week + ".pdf") })`);
				await openFiles(page);
				await page.click(byText(".files-head button", "Add files"));
				await page.waitFor(`${left} === "01,02,03,05,06"`);
				await page.evaluate("new Promise((done) => setTimeout(done, 750))");
				const { x, y } = await page.centreOf(row(0));
				const began = Date.now() / 1000;
				await pressStamped(page, x, y, began);
				await page.waitFor(`${left} === "02,03,05,06"`);
				await pressStamped(page, x + 1, y + 1, began + 0.2, secondCounts);
				assert.equal(await page.evaluate(left), "02,03,05,06");
				const other = await page.centreOf(row(1));
				await pressStamped(page, other.x, other.y, began + 0.5);
				await page.waitFor(`${left} === "02,05,06"`);
			}),
		);
	}
});

test("a class that is made while another name is being typed leaves the words and the cursor where they are (issue 894)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const nameBox = q("input[name=name]");
		await openHydrology(page);
		await page.evaluate("(() => { const add = tutor.addClass; tutor.addClass = async (name) => { await new Promise((done) => { window.__make = done; }); return add(name); }; })()");
		await page.click(q("[aria-label='New class']"));
		await page.waitFor(cursorOn(nameBox));
		await page.type("Biology");
		await enter(page);
		await page.type("Chemis");
		await page.evaluate(`${nameBox}.setSelectionRange(2, 2)`);
		await page.evaluate("__make()");
		await page.waitFor(`${byText(".class-toggle", "Biology")} !== undefined`);
		assert.equal(await page.evaluate(cursorOn(nameBox)), true);
		assert.deepEqual(await page.evaluate(`[${nameBox}.value, ${nameBox}.selectionStart, ${nameBox}.selectionEnd]`), ["Chemis", 2, 2]);
		assert.equal(await page.evaluate(`${q(".class[data-chosen]")}.textContent.includes("Hydrology")`), true);
		await enter(page);
		await page.evaluate("__make()");
		await page.waitFor(`${nameBox} === null && ${byText(".empty h2", "Chemis")} !== undefined`);
	}),
);

test("redo does not bring words typed in another class (issue 894), and brings back words typed in this one", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const box = typedIn(questionBox);
		const redo = async (): Promise<unknown> => {
			await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 12, commands: ["redo"] });
			await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 12 });
			return page.evaluate(box);
		};
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("What is base flow?");
		await commandZ(page);
		assert.equal(await page.evaluate(box), "");
		assert.equal(await redo(), "What is base flow?", "in the class it was typed in");
		await commandZ(page);
		await page.click(byText(".class-toggle", "Cell Biology"));
		await page.waitFor(`${q(".class[data-chosen]")}?.textContent.includes("Cell Biology") ?? false`);
		await page.click(questionBox);
		assert.equal(await redo(), "", "in another class");
		await page.type("What is a cell?");
		await commandZ(page);
		assert.equal(await page.evaluate(box), "");
		await commandZ(page);
		assert.equal(await page.evaluate(box), "", "undo stays in this class too");
		assert.equal(await redo(), "What is a cell?");
		await page.click(byText(".class-toggle", "Hydrology"));
		await page.click(questionBox);
		assert.equal(await redo(), "", "back in the first class");
		await page.click(byText(".class-toggle", "Cell Biology"));
		await page.waitFor(`${box} === "What is a cell?"`);
	}),
);

test("redo brings undone words back in the class they were typed in, also after a look at another class with nothing typed there (issue 894)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const box = typedIn(questionBox);
		const redo = async (): Promise<unknown> => {
			await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 12, commands: ["redo"] });
			await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 12 });
			return page.evaluate(box);
		};
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("What is base flow?");
		await commandZ(page);
		for (const name of ["Cell Biology", "Hydrology"]) {
			await page.click(byText(".class-toggle", name));
			await page.waitFor(`${q(".class[data-chosen]")}?.textContent.includes(${JSON.stringify(name)}) ?? false`);
			await page.click(questionBox);
			assert.equal(await redo(), name === "Hydrology" ? "What is base flow?" : "", name);
		}
	}),
);

test("Cmd-Z goes through words typed and deleted after a delete before it brings the chat back, and a press that changes another field leaves the Undo", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		const box = typedIn(questionBox);
		const state = async (): Promise<unknown> => [await undosShown(page), await page.evaluate(box)];
		const afterZ = async (): Promise<unknown> => {
			await commandZ(page);
			return state();
		};
		const clear = async (): Promise<void> => {
			await page.evaluate(`${questionBox}.select()`);
			await page.key("Backspace", "Backspace", 8);
		};
		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("What is");
		await clear();
		await page.type("How");
		await clear();
		assert.deepEqual(await state(), [1, ""]);
		assert.deepEqual([await afterZ(), await afterZ(), await afterZ()], [[1, "How"], [1, "What is"], [1, ""]]);
		assert.deepEqual(await afterZ(), [0, ""], "then the chat");

		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${questionBox}.focus()`);
		for (const words of ["How", "What", "How"]) {
			await page.type(words);
			await clear();
		}
		assert.deepEqual([await afterZ(), await afterZ(), await afterZ(), await afterZ()], [[1, "How"], [1, "What"], [1, "How"], [1, ""]], "the same words typed twice");
		assert.deepEqual(await afterZ(), [0, ""]);

		await chooseByKey(page, chatMore, "Delete");
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("Why");
		await page.click(q("[aria-label='New class']"));
		const name = q("input[name=name]");
		await page.waitFor(cursorOn(name));
		await page.type("Soil");
		await page.evaluate(`${questionBox}.focus()`);
		assert.deepEqual(await afterZ(), [1, "Why"]);
		assert.equal(await page.evaluate(typedIn(name)), "", "one press undoes one thing");
	}),
);

test("Cmd-Z after a question was sent brings back the class deleted before, not the words that were sent, and moves a chat back", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("What is");
		await chooseByKey(page, q("[aria-label='More for Cell Biology']"), "Delete");
		await page.evaluate(`${questionBox}.focus()`);
		await page.type(" base flow?");
		await enter(page);
		await page.waitFor(`${typedIn(questionBox)} === ""`);
		assert.equal(await undosShown(page), 1);
		await commandZ(page);
		assert.deepEqual([await undosShown(page), await page.evaluate(typedIn(questionBox))], [0, ""]);
		await page.waitFor(q(".replies .answer"));

		await page.evaluate("(() => { const move = tutor.moveConversation; window.__moves = []; tutor.moveConversation = (...given) => { window.__moves.push(given.slice(0, 3)); return move(...given); }; })()");
		await chooseByKey(page, chatMore, "Move to another class");
		await page.waitFor(cursorOn(byText(".popup .menu-item", "Cell Biology")));
		await enter(page);
		await page.waitFor(undoButton);
		await commandZ(page);
		await page.waitFor("window.__moves.length === 2");
		assert.deepEqual(await page.evaluate("[window.__moves[1][0], window.__moves[1][2]]"), ["Cell Biology", "Hydrology"]);
	}),
);

test("Cmd-Z in a box whose words Fathom changed: once a failed question's words are back in it one press brings back the class, and words typed after a question was sent go first", { skip }, async (t: TestContext) => {
	const deletedThenTyped = async (page: WindowPage): Promise<() => Promise<unknown>> => {
		await openHydrology(page);
		await chooseByKey(page, q("[aria-label='More for Cell Biology']"), "Delete");
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("How");
		await page.evaluate(`${questionBox}.select()`);
		await page.key("Backspace", "Backspace", 8);
		await page.type("What is base flow?");
		return async () => {
			await commandZ(page);
			return [await undosShown(page), await page.evaluate(typedIn(questionBox))];
		};
	};
	await withWindow(t, "set=small", async (page) => {
		const afterZ = await deletedThenTyped(page);
		await page.evaluate("__harness.askSignedOut = true");
		await enter(page);
		await page.waitFor(`${typedIn(questionBox)} === ""`);
		await page.waitFor(`${typedIn(questionBox)} === "What is base flow?"`);
		await page.evaluate(`${questionBox}.focus()`);
		assert.deepEqual(await afterZ(), [0, "What is base flow?"]);
	});
	await withWindow(t, "set=small", async (page) => {
		const afterZ = await deletedThenTyped(page);
		await enter(page);
		await page.waitFor(`${typedIn(questionBox)} === ""`);
		await page.type("Why");
		assert.deepEqual([await afterZ(), await afterZ()], [[1, ""], [0, ""]]);
	});
});

test("Cmd-Z takes back only what was typed in the box since Fathom last changed it: after another class was opened, and after Stop put the question back", { skip }, async (t: TestContext) => {
	const pressing = (page: WindowPage) => async (): Promise<unknown> => {
		await commandZ(page);
		return [await undosShown(page), await page.evaluate(typedIn(questionBox))];
	};
	const typeAndClear = async (page: WindowPage, words: string): Promise<void> => {
		await page.type(words);
		await page.evaluate(`${questionBox}.select()`);
		await page.key("Backspace", "Backspace", 8);
	};
	await withWindow(t, "set=small", async (page) => {
		const afterZ = pressing(page);
		await openHydrology(page);
		await chooseByKey(page, q("[aria-label='More for Medieval Trade']"), "Delete");
		await page.evaluate(`${questionBox}.focus()`);
		await typeAndClear(page, "Why");
		await page.type("How do rivers");
		await openCellBiology(page);
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("cells");
		assert.deepEqual([await afterZ(), await afterZ(), await afterZ()], [[1, ""], [0, ""], [0, ""]]);
		await page.click(byText(".class-toggle", "Hydrology"));
		await page.waitFor(`${typedIn(questionBox)} === "How do rivers"`);
		await page.evaluate(`${questionBox}.select()`);
		await page.key("Backspace", "Backspace", 8);
		await openCellBiology(page);
		await page.evaluate(`${questionBox}.focus()`);
		assert.deepEqual(await afterZ(), [0, ""], "words cleared in one class do not come back in another");
		await page.click(byText(".class-toggle", "Hydrology"));
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("How do rivers");
		await openCellBiology(page);
		await page.click(byText(".class-toggle", "Hydrology"));
		await page.waitFor(`${typedIn(questionBox)} === "How do rivers"`);
		await page.evaluate(`${questionBox}.focus()`);
		assert.deepEqual(await afterZ(), [0, "How do rivers"], "the words of the other class stay as they were");
		await page.type(" rise");
		assert.deepEqual([await afterZ(), await afterZ()], [[0, "How do rivers"], [0, "How do rivers"]]);
		await page.evaluate(`${questionBox}.blur()`);
		assert.deepEqual(await afterZ(), [0, "How do rivers"], "with the cursor outside the box too");
	});
	await withWindow(t, "set=small&askDelay=60000", async (page) => {
		const afterZ = pressing(page);
		await openHydrology(page);
		await page.evaluate(`${questionBox}.focus()`);
		await typeAndClear(page, "Why");
		await page.type("What is base flow?");
		await chooseByKey(page, q("[aria-label='More for Cell Biology']"), "Delete");
		await page.evaluate(`${questionBox}.focus()`);
		await enter(page);
		await page.waitFor(q(".stop-answer"));
		await pressByKey(page, q(".stop-answer"));
		await page.waitFor(`${typedIn(questionBox)} === "What is base flow?" && ${cursorOn(questionBox)}`);
		assert.deepEqual([await afterZ(), await afterZ()], [[0, "What is base flow?"], [0, "What is base flow?"]]);
		await page.type(" Now");
		assert.deepEqual([await afterZ(), await afterZ()], [[0, "What is base flow?"], [0, "What is base flow?"]]);
	});
});

test("Guide me (issue 846): while a step is written the cursor is in the message box, and goes back to the card's own field unless words were typed in the box", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		const answer = q(".guide-free textarea[name=answer]");
		const pressed = async (button: string, sent: string): Promise<void> => {
			await page.evaluate(`${button}.focus()`);
			await press(page, "Enter", "Enter", "\r");
			await page.waitFor(q(".guide-card .waiting"));
			await page.wait(50);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, `the message box has the cursor after ${sent}`);
			assert.equal(await page.evaluate(inChat(q(".guide-card .waiting"))), true, `the chat still shows the step being written after ${sent}`);
		};
		const arrives = async (step: number): Promise<void> => {
			await releaseReply(page);
			await page.waitFor(`${onStep(step)} && ${q(".guide-card .waiting")} === null`);
			await page.wait(50);
		};
		await openChat(page, 2);
		await page.evaluate(guideReplies(hintStep));
		await holdReplies(page);
		await pressed(guideMeThrough, "Guide me through this");
		await arrives(1);
		await pressed(q(".choice"), "a choice");
		await arrives(2);
		assert.equal(await page.evaluate(cursorOn(questionBox)), true);
		await pressed(byText(".guide-act", "Give me a hint"), "a hint");
		await page.type("Next");
		await arrives(3);
		assert.deepEqual(await page.evaluate(`[${cursorOn(questionBox)}, ${questionBox}.value]`), [true, "Next"]);
		await page.evaluate(`${questionBox}.select()`);
		await page.key("Backspace", "Backspace", 8);
		await page.click(q("[aria-label='Free response']"));
		await page.type("rain");
		await pressed(answer, "an answer in the card");
		await arrives(4);
		assert.equal(await page.evaluate(cursorOn(answer)), true, "back in the card's own field");
		await page.type("rain");
		await pressed(answer, "an answer in the card");
		await page.type("Then");
		await arrives(5);
		assert.deepEqual(await page.evaluate(`[${cursorOn(questionBox)}, ${questionBox}.value]`), [true, "Then"], "words typed meanwhile keep the cursor");
	}),
);

test("Add files that cover it (issue 846): while the files are added the cursor is in the message box, without moving the chat, and then back on the button, unless words were typed, under a refusal and under a guide not covered", { skip }, async (t: TestContext) => {
	for (const guide of [false, true]) {
		await withWindow(t, "set=small&replies=2", async (page) => {
			const cover = byText(".cover-button", "Add files that cover it");
			const place = "document.querySelector('#scroll').scrollTop";
			await page.evaluate("__harness.refuseQuestions = true; __harness.chosen = []");
			await page.evaluate(guideReplies(`{ shown: "refusal", gaps: ["volcanoes"] }`));
			await openChat(page, 2);
			if (guide) {
				await page.evaluate(`${guideMeThrough}.click()`);
			} else {
				await page.click(questionBox);
				await page.type("Who first described the water cycle");
				await page.key("Enter", "Enter", 13);
			}
			await page.waitFor(cover);
			await page.evaluate(`${cover}.focus()`);
			const before = await page.evaluate<number>(place);
			await press(page, "Enter", "Enter", "\r");
			await page.waitFor(`__harness.calls.some((each) => each.call === "chooseFiles") && !${cover}.disabled`);
			await page.wait(50);
			assert.equal(await page.evaluate(cursorOn(cover)), true, "choosing no file leaves the cursor on the button");

			await page.evaluate("__harness.chosen = ['/fictional/rivers.pdf']");
			await press(page, "Enter", "Enter", "\r");
			await page.waitFor(q(".import-here"));
			await page.wait(50);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, "while the files are added");
			assert.equal(await page.evaluate<number>(place), before);
			await page.evaluate("__harness.finishFileAfterNextPage = true");
			await page.waitFor(`${byText(".refused-acts button", "Ask again")} && !${cover}.disabled`);
			await page.wait(50);
			assert.equal(await page.evaluate("document.activeElement.closest('.refused-acts') !== null"), true, "back at the buttons once they are in");

			await page.evaluate(`__harness.chosen = ['/fictional/lakes.pdf']; ${questionBox}.focus()`);
			await page.type("La");
			await page.evaluate(`${cover}.focus()`);
			const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
			await page.send("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", ...enter });
			await page.waitFor(`${q(".import-here")} && ${cursorOn(questionBox)}`);
			await page.send("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", autoRepeat: true, ...enter });
			await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
			assert.equal(await page.evaluate(`${questionBox}.value`), "La", "a Return still held down does not send the words in the box");
			await page.type("kes");
			await page.evaluate("__harness.finishFileAfterNextPage = true");
			await page.waitFor(`${q(".import-here")} === null && !${cover}.disabled`);
			await page.wait(50);
			assert.deepEqual(await page.evaluate(`[${cursorOn(questionBox)}, ${questionBox}.value]`), [true, "Lakes"]);
		});
	}
});

for (const [how, take] of [
	["pressing \u2318L", (page: WindowPage) => page.evaluate("__harness.listeners.command.forEach((listener) => { listener('focus-question'); })")],
	["pressing an arrow key", (page: WindowPage) => page.key("ArrowLeft", "ArrowLeft", 37)],
	["selecting its words", (page: WindowPage) => page.evaluate(`${questionBox}.select()`)],
] satisfies [string, (page: WindowPage) => Promise<unknown>][]) {
	test(`the cursor waiting in the message box (issue 846) stays there after ${how}, when the files are in and when the step has come`, { skip }, (t: TestContext) =>
		withWindow(t, "set=small&replies=2", async (page) => {
			const cover = byText(".cover-button", "Add files that cover it");
			await page.evaluate("__harness.refuseQuestions = true; __harness.chosen = ['/fictional/rivers.pdf']");
			await openChat(page, 2);
			await page.click(questionBox);
			await page.type("Who first described the water cycle");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(cover);
			await page.type("Lakes");
			await page.evaluate(`${cover}.focus()`);
			await press(page, "Enter", "Enter", "\r");
			await page.waitFor(`${q(".import-here")} && ${cursorOn(questionBox)}`);
			await take(page);
			await page.evaluate("__harness.finishFileAfterNextPage = true");
			await page.waitFor(`${byText(".refused-acts button", "Ask again")} && !${cover}.disabled`);
			await page.wait(50);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, "once the files are in");

			await page.evaluate(guideReplies(hintStep));
			await page.evaluate(`${guideMeThrough}.click()`);
			await page.waitFor(onStep(1));
			await page.click(questionBox);
			await page.type("Then");
			await holdReplies(page);
			await page.click(q("[aria-label='Free response']"));
			await page.type("rain");
			await press(page, "Enter", "Enter", "\r");
			await page.waitFor(`${q(".guide-card .waiting")} && ${cursorOn(questionBox)}`);
			await take(page);
			await releaseReply(page);
			await page.waitFor(`${onStep(2)} && ${q(".guide-card .waiting")} === null`);
			await page.wait(50);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true, "once the step has come");
		}),
	);
}

test("Guide me's try (issue 817): the message box shows the words of the guide or of the class with the chat that opens, fits them, and Cmd-Z there never brings the other's", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		const box = `${questionBox}.value`;
		const height = `${questionBox}.getBoundingClientRect().height`;
		const guided = byText(".chat-row", "What is base flow");
		await page.evaluate(guideReplies(hintStep));
		await openChat(page, 2);
		await page.evaluate(`${guideMeThrough}.click()`);
		await page.waitFor(onStep(1));
		await page.click(questionBox);
		await page.type("It");
		await page.key("Backspace", "Backspace", 8);
		await page.key("Backspace", "Backspace", 8);
		await page.click(newChat);
		await page.waitFor(q(".begin"));
		await page.evaluate(`${questionBox}.focus()`);
		await commandZ(page);
		assert.equal(await page.evaluate(box), "", "words erased in the guide's box do not come back in this one");
		await page.type("What is runoff?");
		const oneLine = await page.evaluate<number>(height);

		await page.click(guided);
		await page.waitFor(onStep(1));
		assert.equal(await page.evaluate(box), "");
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("The water seeps slowly out of the ground. ".repeat(6));
		const grown = await page.evaluate<number>(height);
		assert.ok(grown > oneLine);
		await page.click(newChat);
		await page.waitFor(`${q(".guide-card")} === null`);
		assert.deepEqual(await page.evaluate(`[${box}, ${height}]`), ["What is runoff?", oneLine]);
		await page.evaluate(`${questionBox}.focus()`);
		await commandZ(page);
		assert.equal(await page.evaluate(box), "What is runoff?");
		await page.click(guided);
		await page.waitFor(onStep(1));
		assert.deepEqual(await page.evaluate(`[${box}, ${height}]`), ["The water seeps slowly out of the ground. ".repeat(6), grown]);
		await page.evaluate(`${questionBox}.focus()`);
		await page.key("Enter", "Enter", 13);
		await page.waitFor(onStep(2));
		assert.equal(await page.evaluate(box), "");
		await page.click(byText(".guide-card button", "Stop guiding"));
		await page.waitFor(`${q(".guide-card")} === null`);
		assert.equal(await page.evaluate(box), "What is runoff?");
	}),
);

test("Guide me's try (issue 817): the box's line that the class's unsent words are kept, and its line about a try, fit beside an open source with scroll bars drawn, from the smallest window up", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=2",
		async (page) => {
			const fits = async (line: string): Promise<void> => {
				for (const { width, height } of [smallest, { width: 900, height: 800 }, { width: 940, height: 800 }, { width: 960, height: 800 }]) {
					await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
					await page.waitFor(`innerWidth === ${String(width)} && ${classListShows(width >= 880)} && ${sidebarsRest}`);
					const [shown, bar, room] = await page.evaluate<[string, number, number]>(`(() => { const field = ${questionBox}; const style = getComputedStyle(field); const pen = document.createElement("canvas").getContext("2d"); pen.font = style.font; const source = ${q(".source-scroll")}; return [field.placeholder, source.offsetWidth - source.clientWidth, field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - pen.measureText(field.placeholder).width]; })()`);
					assert.ok(bar > 0, "scroll bars are drawn");
					assert.ok(room > 0, `${String(width)}px wide: ${String(room)}px left for ${shown}`);
					assert.equal(shown, line);
				}
			};
			await page.evaluate(guideReplies(hintStep));
			await openChat(page, 2);
			await page.evaluate(`${questionBox}.focus()`);
			await page.type("What is runoff?");
			await page.evaluate(`${guideMeThrough}.click()`);
			await page.waitFor(onStep(1));
			await page.evaluate(`${q(".replies > li .cite")}.click()`);
			await page.waitFor(q(".source-scroll .row.marked"));
			await fits("Your unsent words are kept");
			await page.evaluate(`${q(".guide-card .choice")}.click()`);
			await page.waitFor(onStep(2));
			await fits("Type your try, or pick above");
		},
		undefined,
		"always",
	),
);

test("Cmd-Z brings back an answer that was wiped before a new one of 320 characters was typed", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.evaluate(`${questionBox}.focus()`);
		const byKeys = async (words: string): Promise<void> => {
			for (const text of words) {
				await page.send("Input.dispatchKeyEvent", { type: "char", text });
			}
		};
		await byKeys("Rain that sinks in.");
		await page.evaluate(`${questionBox}.select()`);
		await page.key("Backspace", "Backspace", 8);
		await byKeys("Water ends up in rivers. ".repeat(13).slice(0, 320));
		const seen: string[] = [];
		for (let press = 0; press < 2; press += 1) {
			await commandZ(page);
			seen.push(await page.evaluate<string>(typedIn(questionBox)));
		}
		assert.equal(seen.at(-1), "Rain that sinks in.", JSON.stringify(seen));
	}));

test("Cmd-Z still takes back what was typed in the message box after the open class was renamed", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate(`tutor.renameClass = async (from, to) => {
			const list = tutor.listClasses;
			tutor.listClasses = async () => { const view = await list(); return { ...view, classes: view.classes.map((each) => (each.name === from ? { ...each, name: to } : each)) }; };
			return { shown: "renamed", name: to };
		}`);
		await openHydrology(page);
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("How do rivers");
		await chooseByKey(page, q("[aria-label='More for Hydrology']"), "Rename");
		await page.waitFor(cursorOn(q('[name=rename]')));
		await page.evaluate(`${q('[name=rename]')}.select()`);
		await page.type("Rivers");
		await enter(page);
		await page.waitFor(`${byText(".class-toggle", "Rivers")} && ${q('[name=rename]')} === null`);
		await page.evaluate(`${questionBox}.focus()`);
		assert.equal(await page.evaluate(typedIn(questionBox)), "How do rivers");
		await commandZ(page);
		assert.equal(await page.evaluate(typedIn(questionBox)), "");
	}));

test("Cmd-Z in a guide's half-typed try takes back its last words, then the delete, and leaves the try when its chat was left and opened again", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		const answer = q(".guide-free [name=answer]");
		const seen = async (): Promise<unknown> => {
			await commandZ(page);
			return [await undosShown(page), await page.evaluate(typedIn(answer))];
		};
		await page.evaluate(guideReplies(hintStep));
		await openChat(page, 2);
		await page.evaluate(`${guideMeThrough}.click()`);
		await page.waitFor(onStep(1));
		await page.evaluate(`document.querySelector(".how-pick[aria-checked=false]")?.click()`);
		await page.waitFor(answer);
		await page.evaluate(`${answer}.focus()`);
		await page.type("The water");
		await chooseByKey(page, q("[aria-label='More for Medieval Trade']"), "Delete");
		await page.evaluate(`${answer}.focus()`);
		await page.type(" table");
		assert.deepEqual([await seen(), await seen(), await seen()], [[1, "The water"], [0, "The water"], [0, ""]]);
		await page.type("It sinks");
		await openCellBiology(page);
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("cells");
		await openChat(page, 2);
		await page.waitFor(`${typedIn(answer)} === "It sinks"`);
		await page.evaluate(`${answer}.focus()`);
		assert.deepEqual([await seen(), await seen()], [[0, "It sinks"], [0, "It sinks"]]);
	}));

test("the cursor goes with a chat moved to another class and back with Undo, and to a class that was renamed", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.evaluate(`(() => {
			const { listConversations, moveConversation } = tutor;
			const moved = [];
			tutor.moveConversation = async (from, number, to, want) => {
				const chat = (await tutor.listConversations(from)).conversations.find((each) => each.number === number);
				const conversation = want ?? 100 + number;
				moved.push({ from, number, to, chat: { ...chat, number: conversation } });
				return { ...(await moveConversation(from, number, to)), conversation };
			};
			tutor.listConversations = async (name) => {
				const view = await listConversations(name);
				const conversations = moved.reduce((list, each) => [...list.filter((chat) => each.from !== name || chat.number !== each.number), ...(each.to === name ? [each.chat] : [])], view.conversations);
				return { ...view, conversations };
			};
			tutor.renameClass = async (from, to) => {
				const list = tutor.listClasses;
				tutor.listClasses = async () => { const view = await list(); return { ...view, classes: view.classes.map((each) => (each.name === from ? { ...each, name: to } : each)) }; };
				return { shown: "renamed", name: to };
			};
		})()`);
		const name = await page.evaluate<string>(`${q(".class[data-chosen] .chat-item .chat-row")}.textContent`);
		const inClass = (className: string): string => `(${cursorAt(".chat-item", name)} && document.activeElement.closest(".class").textContent.startsWith(${JSON.stringify(className)}))`;
		await chooseByKey(page, chatMore, "Move to another class");
		await page.waitFor(cursorOn(byText(".popup .menu-item", "Cell Biology")));
		await enter(page);
		await page.waitFor(inClass("Cell Biology"));
		await page.wait(100);
		assert.equal(await page.evaluate(inClass("Cell Biology")), true, "it is still there once the lists are read again");
		await pressByKey(page, undoButton);
		await page.waitFor(inClass("Hydrology"));
		await page.wait(100);
		assert.equal(await page.evaluate(inClass("Hydrology")), true, "it is still there once the lists are read again");

		await chooseByKey(page, q("[aria-label='More for Cell Biology']"), "Rename");
		await page.waitFor(cursorOn(q("input[name=rename]")));
		await page.type("Cells");
		await enter(page);
		await page.waitFor(cursorAt(".class-row", "Cells"));
		await page.wait(100);
		assert.equal(await page.evaluate(cursorAt(".class-row", "Cells")), true, "it is still there once the classes are read again");
	}),
);

test("a name typed after a Rename that has to wait, by keyboard or mouse, on a chat, a class, another class or the chat's title, is neither put in the message box nor sent, and a letter reaches the box again once the cursor was moved or the notice has gone", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3&askDelay=60000", async (page) => {
		const waits = byText(".toast", "Wait for ");
		const state = `[${questionBox}.value, window.__asked, document.querySelector(".popup, input[name=rename]") === null, ${q("[role=tab][aria-selected=true]")}.getAttribute("aria-label"), ${q(".chat-name")}?.textContent]`;
		const name = async (): Promise<void> => {
			for (const key of "New name") {
				await press(page, key, "", key);
			}
			await enter(page);
		};
		const byMouse = async (row: string): Promise<void> => {
			await page.evaluate(`${questionBox}.focus()`);
			const { x, y } = await page.centreOf(row);
			await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", clickCount: 1 });
			await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", clickCount: 1 });
			await page.waitFor(q(".popup"));
			await page.click(byText(".popup .menu-item", "Rename"));
		};
		await openChat(page, 3);
		await page.evaluate("(() => { const ask = tutor.ask; window.__asked = 0; tutor.ask = (...given) => { window.__asked++; return ask(...given); }; })()");
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("What is an aquifer?");
		await enter(page);
		await page.waitFor(q(".stop-answer"));
		await page.type("And why ");
		const refusedOn = async (what: string, rename: () => Promise<void>): Promise<void> => {
			const before = await page.evaluate(state);
			await rename();
			await page.waitFor(waits);
			await name();
			assert.deepEqual(await page.evaluate(state), before, what);
			await rename();
			await press(page, "x", "KeyX", "x");
			assert.deepEqual(await page.evaluate(state), before, `${what}, a second time`);
			await page.key("Tab", "Tab", 9);
			await press(page, "y", "KeyY", "y");
			assert.deepEqual(await page.evaluate(`[${questionBox}.value, ${cursorOn(questionBox)}]`), ["And why y", true], `${what}: a letter after Tab`);
			await page.key("Backspace", "Backspace", 8);
		};
		const classRow = q("[aria-label='More for Hydrology']");
		await refusedOn("a chat", () => chooseByKey(page, chatMore, "Rename"));
		await refusedOn("a chat by mouse", () => byMouse(q(".class[data-chosen] .chat-item .chat-row")));
		await refusedOn("a class", () => chooseByKey(page, classRow, "Rename"));
		await refusedOn("a class by mouse", () => byMouse(byText(".class-toggle", "Hydrology")));
		await refusedOn("the title", () => chooseByKey(page, q(".chat-name"), "Rename"));
		for (const more of [chatMore, q(".chat-name")]) {
			await chooseByKey(page, more, "Rename");
			await page.waitFor(waits);
			await page.waitFor(`${waits} === undefined`);
			await press(page, "z", "KeyZ", "z");
			assert.deepEqual(await page.evaluate(`[${questionBox}.value, ${cursorOn(questionBox)}]`), ["And why z", true], "a question typed once the notice has gone");
			await page.key("Backspace", "Backspace", 8);
		}
		await openCellBiology(page);
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("And why ");
		await refusedOn("another class", () => chooseByKey(page, classRow, "Rename"));
	}),
);

test("the cursor goes back to what was to be renamed or moved when its class is busy or the move has to wait: a chat, a class, a file, a card on Home, and a chat's title with the class list hidden", { skip }, async (t: TestContext) => {
	const shut = "document.querySelector('.popup') === null";
	const lands = async (page: WindowPage, on: string, words: string, why: string): Promise<void> => {
		await page.waitFor(shut);
		assert.equal(await page.evaluate(cursorAt(on, words)), true, `${why}: the cursor is on ${await page.evaluate<string>("document.activeElement.outerHTML.slice(0, 120)")}`);
	};
	const firstChat = `${q(".class[data-chosen] .chat-item .chat-row")}.textContent`;
	const ask = async (page: WindowPage): Promise<void> => {
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("What is an aquifer?");
		await enter(page);
		await page.waitFor(q(".stop-answer"));
	};
	await withWindow(t, "set=small&replies=3&askDelay=60000", async (page) => {
		await openChat(page, 3);
		await ask(page);
		const name = await page.evaluate<string>(firstChat);
		await chooseByKey(page, chatMore, "Rename");
		await lands(page, ".chat-item", name, "Rename of a chat");
		await chooseByKey(page, chatMore, "Move to another class");
		await page.waitFor(cursorOn(byText(".popup .menu-item", "Cell Biology")));
		await enter(page);
		await lands(page, ".chat-item", name, "a move out of the busy class");
		await chooseByKey(page, q("[aria-label='More for Hydrology']"), "Rename");
		await lands(page, ".class-row", "Hydrology", "Rename of a class");

		await page.click(q(".sidebar-button"));
		await page.waitFor(classListShows(false));
		for (const item of ["Rename", "Move to another class"]) {
			await chooseByKey(page, q(".chat-name"), item);
			if (item !== "Rename") {
				await page.waitFor(cursorOn(byText(".popup .menu-item", "Cell Biology")));
				await enter(page);
			}
			await lands(page, ".chat-name", "", `${item} from the chat's title`);
		}

		await page.click(q("[role=tab][aria-label=Files]"));
		await page.waitFor(q(".file-card .more"));
		const file = await page.evaluate<string>(`${q(".file-card .file-name")}.textContent`);
		await chooseByKey(page, q(".file-card .more"), "Rename");
		await lands(page, ".file-card", file, "Rename of a file");
	});
	await withWindow(t, "set=small&askDelay=60000", async (page) => {
		await openCellBiology(page);
		await ask(page);
		await page.click(byText(".nav-row", "Home"));
		await page.waitFor(q(".class-card .more"));
		await chooseByKey(page, q(".class-card [aria-label='More for Cell Biology']"), "Rename");
		await lands(page, ".class-card", "Cell Biology", "Rename of a card");

		await page.evaluate("tutor.moveConversation = (from, number, to) => new Promise((settle) => { window.__moveRefused = () => { settle({ shown: 'problem', message: 'It could not be moved.' }); }; })");
		await openHydrology(page);
		const name = await page.evaluate<string>(firstChat);
		await chooseByKey(page, chatMore, "Move to another class");
		await page.waitFor(cursorOn(byText(".popup .menu-item", "Cell Biology")));
		await pressByKey(page, byText(".popup .menu-item", "Medieval Trade"));
		await lands(page, ".chat-item", name, "a move that waits");
		await page.evaluate("window.__moveRefused()");
		await page.wait(100);
		await lands(page, ".chat-item", name, "once that move was refused");
	});
});

test("a Rename or Move that is refused while another name is being typed puts the cursor back in that name, where the next key adds to it", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&askDelay=60000", async (page) => {
		const field = q("input[name=rename]");
		await openHydrology(page);
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("What is an aquifer?");
		await enter(page);
		await page.waitFor(q(".stop-answer"));
		await chooseByKey(page, q("[aria-label='More for Cell Biology']"), "Rename");
		await page.waitFor(cursorOn(field));
		await page.type("Cel");
		await chooseByKey(page, chatMore, "Rename");
		await page.waitFor("document.querySelector('.popup') === null");
		assert.equal(await page.evaluate(cursorOn(field)), true, "after Rename");
		await page.type("ls");
		assert.deepEqual(await page.evaluate(`[${field}.value, ${cursorOn(field)}]`), ["Cells", true], "after Rename");
		await chooseByKey(page, chatMore, "Move to another class");
		await page.waitFor("document.activeElement.matches('.popup .menu-item:not([disabled])') && document.querySelector('.popup .menu-title') !== null");
		await enter(page);
		await page.waitFor("document.querySelector('.popup') === null");
		assert.equal(await page.evaluate(cursorOn(field)), true, "after Move");
		await page.type(" 1");
		assert.deepEqual(await page.evaluate(`[${field}.value, ${cursorOn(field)}, ${field}.tabIndex]`), ["Cells 1", true, 0], "after Move");
	}),
);

test("a name being typed for a chat keeps its field, its words and the cursor when the rename of another class is saved", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.evaluate(`tutor.renameClass = (from, to) => new Promise((settle) => {
			const list = tutor.listClasses;
			window.__saved = () => {
				tutor.listClasses = async () => { const view = await list(); return { ...view, classes: view.classes.map((each) => (each.name === from ? { ...each, name: to } : each)) }; };
				settle({ shown: "renamed", name: to });
			};
		})`);
		const field = q("input[name=rename]");
		await chooseByKey(page, q("[aria-label='More for Cell Biology']"), "Rename");
		await page.waitFor(cursorOn(field));
		await page.type("Cells");
		await enter(page);
		await page.waitFor("window.__saved !== undefined");
		await chooseByKey(page, chatMore, "Rename");
		await page.waitFor(`${cursorOn(field)} && ${field}.closest(".chat-item") !== null`);
		await page.type("Storm run");
		await page.evaluate("window.__saved()");
		await page.waitFor(byText(".class-toggle", "Cells"));
		await page.wait(100);
		await page.type("off");
		assert.deepEqual(await page.evaluate(`[${field}?.value, ${cursorOn(field)}]`), ["Storm runoff", true]);
		await enter(page);
		await page.waitFor(cursorAt(".chat-item", "Storm runoff"));
	}),
);

test("the arrow keys go past an item that is off: with one class left, a chat cannot be moved", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.evaluate(`(() => {
			const { listClasses, deleteClass } = tutor;
			const gone = [];
			tutor.deleteClass = (name) => { gone.push(name); return deleteClass(name); };
			tutor.listClasses = async () => { const view = await listClasses(); return { ...view, classes: view.classes.filter((each) => !gone.includes(each.name)) }; };
		})()`);
		for (const name of ["Cell Biology", "Medieval Trade"]) {
			await chooseByKey(page, q(`[aria-label='More for ${name}']`), "Delete");
		}
		await pressByKey(page, chatMore);
		const item = (name: string): string => byText(".popup .menu-item", name);
		await page.waitFor(cursorOn(item("Rename")));
		assert.equal(await page.evaluate(`${item("Move to another class")}.disabled`), true);
		for (const [key, name] of [["ArrowDown", "Delete"], ["ArrowDown", "Rename"], ["ArrowUp", "Delete"], ["ArrowUp", "Rename"]] as const) {
			await page.key(key, key, 0);
			assert.equal(await page.evaluate(cursorOn(item(name))), true, `${key} goes to ${name}`);
		}
	}),
);

test("taking a picked file off the question with its x leaves the cursor on the next one, and after the last in the message box", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.click(q(".plus-button"));
		await page.click(byText(".plus .menu-item", "Ask about specific files"));
		await page.waitFor(q(".plus [role=menuitemcheckbox]"));
		for (const at of [0, 1, 2]) {
			await page.evaluate(`document.querySelectorAll(".plus [role=menuitemcheckbox]")[${String(at)}].click()`);
		}
		await pressEsc(page);
		const names = await page.evaluate<string[]>("[...document.querySelectorAll('.aim-name')].map((each) => each.textContent)");
		assert.equal(names.length, 3);
		const [first = "", second = "", third = ""] = names;
		const off = (name: string): Promise<void> => pressByKey(page, q(`[aria-label="Stop limiting questions to ${name}"]`));
		await off(second);
		assert.equal(await page.evaluate(cursorAt(".aim", third)), true);
		await off(third);
		assert.equal(await page.evaluate(cursorAt(".aim", first)), true);
		await off(first);
		assert.equal(await page.evaluate(cursorOn(questionBox)), true);
	}),
);

test("after files were added from the Add files tile, the cursor is back on the tile, also when the class list was hidden meanwhile", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openFiles(page);
		await page.evaluate("Object.assign(__harness, { importPagesPerFile: 3, chosen: ['/fictional/new-a.pdf', '/fictional/new-b.pdf'] })");
		const tile = q(".add-tile");
		await pressByKey(page, tile);
		await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('toggle-sidebar'); })");
		await page.waitFor(`!${tile}.disabled && ${byText(".file-card .file-name", "new-b.pdf")} !== undefined`);
		await page.wait(100);
		assert.equal(await page.evaluate(cursorOn(tile)), true);
	}),
);

const sendCommand = (page: WindowPage, command: string): Promise<void> => page.evaluate(`__harness.listeners.command.forEach((listener) => { listener(${JSON.stringify(command)}); })`);
const heading = (words: string): string => `(${q(".main h2")}.textContent === ${JSON.stringify(words)} && ${cursorOn(q(".main h2"))})`;

test("Return on a Map topic takes the cursor into the topic's panel and Esc back to the topic, also from a linked topic, and a click on either leaves it on the topic in the list", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.click(q("[role=tab][aria-label=Map]"));
		const row = (at: number): string => `document.querySelectorAll('.topic-row')[${String(at)}]`;
		const close = q(".topic-panel .back");
		const title = q(".topic-panel h2");
		await page.waitFor(row(3));
		await pressByKey(page, row(3));
		await page.waitFor(cursorOn(title));
		assert.equal(await page.evaluate(`${q(".topic-panel h2")}.textContent === ${row(3)}.querySelector(".label").textContent`), true);
		await enter(page);
		assert.equal(await page.evaluate(cursorOn(title)), true, "a second or held Return does not shut the topic");
		await pressEsc(page);
		await page.waitFor(`${close} === null && ${cursorOn(row(3))}`);

		await pressByKey(page, row(3));
		await page.waitFor(cursorOn(title));
		const linked = await page.evaluate<string>(`${q(".link-row b")}.textContent`);
		await pressByKey(page, q(".link-row"));
		await page.waitFor(`${q(".topic-panel h2")}.textContent === ${JSON.stringify(linked)} && ${cursorOn(title)}`);
		await pressEsc(page);
		await page.waitFor(cursorOn(q(".topic-row[data-return]")));
		assert.equal(await page.evaluate("document.activeElement.querySelector('.label').textContent"), linked);

		await page.waitFor(sidebarsRest);
		await page.click(row(1));
		await page.waitFor(close);
		assert.equal(await page.evaluate(cursorOn(row(1))), true, "a click leaves the cursor on the topic");
		await page.click(row(3));
		await page.waitFor(`${title}.textContent === ${row(3)}.querySelector(".label").textContent && ${sidebarsRest}`);
		await page.click(q(".link-row"));
		await page.waitFor(`${title}.textContent === ${JSON.stringify(linked)}`);
		assert.equal(await page.evaluate(cursorOn(q(".topic-row[aria-current]"))), true, "a click on a linked topic puts it on that topic in the list");
	}),
);

test("Files, Map and Review opened by shortcut from the message box put the cursor on their heading, or in the answer box of a review that is going on, also from the class list", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3", async (page) => {
		await openChat(page, 3);
		for (const [command, words] of [["tab-files", "Files"], ["tab-map", "Map"]] as const) {
			await page.evaluate(`${questionBox}.focus()`);
			await sendCommand(page, command);
			await page.waitFor(heading(words));
			await sendCommand(page, "tab-ask");
			await page.waitFor(cursorOn(questionBox));
		}
		await openQuestion(page);
		await sendCommand(page, "tab-files");
		await page.waitFor(heading("Files"));
		await page.evaluate("document.activeElement.blur()");
		await sendCommand(page, "tab-review");
		await page.waitFor(cursorOn(answerBox));
		await pressByKey(page, q("[aria-label='End review']"));
		await sendCommand(page, "tab-ask");
		await sendCommand(page, "tab-review");
		await page.waitFor(heading("Today\u2019s review"));
		await sendCommand(page, "tab-files");
		await page.waitFor(heading("Files"));
		await page.evaluate("document.activeElement.blur()");
		await sendCommand(page, "tab-files");
		await page.waitFor(heading("Files"));

		await sendCommand(page, "tab-ask");
		const chat = q(".class[data-chosen] .chat-row");
		await page.evaluate(`${chat}.focus()`);
		await sendCommand(page, "tab-files");
		await page.waitFor(heading("Files"));

		await sendCommand(page, "tab-ask");
		await sendCommand(page, "search");
		await page.waitFor(cursorOn(q("input[name=query]")));
		await page.type("files");
		await page.waitFor(`${q("#palette-results [aria-selected=true] .label")}?.textContent === "Files"`);
		await enter(page);
		await page.waitFor(heading("Files"));
	}),
);

test("Home by its shortcut puts the cursor on Home's heading from the message box and from the class list, and Esc in New class there puts it on the button that opened it (issue 963)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3", async (page) => {
		const homeHeading = cursorOn(q(".home h2"));
		await openChat(page, 3);
		for (const from of [questionBox, q(".class[data-chosen] .chat-row"), q(".home-place .nav-row")]) {
			await page.evaluate(`${from}.focus()`);
			await sendCommand(page, "home");
			await page.waitFor(homeHeading);
			await openChat(page, 3);
		}
		await sendCommand(page, "home");
		await page.waitFor(homeHeading);
		const card = q(".class-card .new-open");
		for (const button of [card, q("[aria-label='New class']")]) {
			await pressByKey(page, button);
			await page.waitFor(cursorOn(q("input[name=name]")));
			await pressEsc(page);
			await page.waitFor(cursorOn(button));
		}
		await page.evaluate("document.activeElement.blur()");
		await sendCommand(page, "new-class");
		await page.waitFor(cursorOn(q("input[name=name]")));
		await pressEsc(page);
		await page.waitFor(cursorOn(card));
	}),
);

test("Esc in a half-typed Review answer puts the cursor on the question, where the next word typed goes on in the answer, a second Esc ends nothing, and a result still takes the cursor on (issue 963)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const question = cursorOn(q("#review-question"));
		await openQuestion(page);
		await pressEsc(page);
		await page.waitFor(question);
		await pressEsc(page);
		assert.equal(await page.evaluate(question), true);
		await press(page, "s", "KeyS", "s");
		assert.deepEqual(await page.evaluate(`[${cursorOn(answerBox)}, ${answerBox}.value]`), [true, "my answers"]);
		await page.evaluate("tutor.checkReview = (className, question) => new Promise((done) => { window.__grade = () => done({ shown: 'result', className, question, outcome: 'remembered', quote: 'Groundwater feeds base flow.', file: 'hydrology-week-01.pdf', unit: 'page', pageOrSlide: 3, passageId: 'p-hydrology-week-01.pdf-3', days: 3 }); })");
		await pressByKey(page, byText(".q-card .big-button", "Check"));
		await pressEsc(page);
		await page.waitFor(question);
		await page.evaluate("__grade()");
		await page.waitFor(cursorOn(byText(".q-card .big-button", "See how it went")));
	}),
);

test("Practice problem pressed by keyboard waits in the message box and lands on the new problem, unless the student typed meanwhile, and a mouse press leaves the cursor in the box (issue 963)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3", async (page) => {
		await page.evaluate(`(() => {
			const ask = tutor.ask;
			const part = (text) => ({ text, citations: [] });
			tutor.ask = async (...given) => {
				if (given[3] === "practice") await new Promise((done) => { window.__deliver = done; });
				const view = await ask(...given);
				return { ...view, reply: { ...view.reply, example: { kind: given[3] ?? "example", problem: part("Find the flux."), steps: [part("Write it down."), part("Multiply.")], answer: part("0.2 metres per day") } } };
			};
		})()`);
		await openChat(page, 3);
		await page.click(questionBox);
		await page.type("Darcy flux");
		await enter(page);
		const practice = "[...document.querySelectorAll('.practice-button')].at(-1)";
		const problems = "document.querySelectorAll('.worked.made-up').length";
		await page.waitFor(`${practice} !== undefined && !${practice}.disabled`);
		await pressByKey(page, practice);
		await page.waitFor(cursorOn(questionBox));
		await page.evaluate("__deliver()");
		await page.waitFor(`${problems} === 1 && ${cursorOn(q(".worked.made-up"))}`);
		assert.deepEqual((await focusedInTree(page))?.name, "Practice problem");

		await pressByKey(page, practice);
		await page.waitFor(cursorOn(questionBox));
		await page.type("next");
		await page.evaluate("__deliver()");
		await page.waitFor(`${problems} === 2`);
		assert.deepEqual(await page.evaluate(`[${cursorOn(questionBox)}, ${questionBox}.value]`), [true, "next"]);

		await page.evaluate(`${practice}.scrollIntoView({ block: "center" })`);
		await page.waitFor(settledUnderPointer(practice));
		await page.click(practice);
		await page.waitFor(cursorOn(questionBox));
		await page.evaluate("__deliver()");
		await page.waitFor(`${problems} === 3`);
		assert.equal(await page.evaluate(cursorOn(questionBox)), true);
	}),
);

test("Page Up and Page Down in the message box move the conversation by what is shown of it, unless the box has more words than it shows (issue 963)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const turn = async (key: "PageUp" | "PageDown"): Promise<number> => {
			const from = await scrollOf(page, "#scroll");
			await page.key(key, key, key === "PageUp" ? 33 : 34);
			await page.wait(100);
			return (await scrollOf(page, "#scroll")) - from;
		};
		await openChat(page);
		await page.evaluate(`${questionBox}.focus()`);
		await scrollChatTo(page, 1500);
		const seen = await page.evaluate<number>(`${q(".composer .box")}.getBoundingClientRect().top - ${q("#scroll")}.getBoundingClientRect().top`);
		const [up, down] = [await turn("PageUp"), await turn("PageDown")];
		assert.ok(Math.abs(up + down) < 2, `${String(up)} and ${String(down)}`);
		assert.ok(down > seen * 0.8 && down < seen, `${String(down)} of ${String(seen)}`);
		assert.equal(await page.evaluate(cursorOn(questionBox)), true);
		await page.evaluate(`(() => { const box = ${questionBox}; box.value = "line\\n".repeat(30); box.dispatchEvent(new Event("input", { bubbles: true })); })()`);
		await page.waitFor(`${questionBox}.scrollHeight > ${questionBox}.clientHeight`);
		assert.equal(await turn("PageUp"), 0);
	}),
);

test("Back after Where this sits on the Map returns to that answer, with the cursor on its button, also after a page was opened there (issue 963)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=6", async (page) => {
		const second = "document.querySelectorAll('.replies > li')[1].querySelector('[aria-label^=Where]')";
		await openChat(page, 6);
		await page.waitFor(`${second} !== null`);
		await page.evaluate(`${second}.scrollIntoView({ block: "center" })`);
		const top = await scrollOf(page, "#scroll");
		await pressByKey(page, second);
		await page.waitFor(q(".topic-panel"));
		await page.click(q(".topic-panel .page-tile"));
		await page.waitFor(q(".source-panel"));
		await sendCommand(page, "back");
		await page.waitFor(`${q(".source-panel")} === null && ${q(".topic-panel")} !== null`);
		await sendCommand(page, "back");
		await page.waitFor(`${q(".topic-panel")} === null && ${cursorOn(second)}`);
		assert.ok(Math.abs((await scrollOf(page, "#scroll")) - top) < 2);

		await pressByKey(page, second);
		await page.waitFor(q(".topic-panel"));
		await sendCommand(page, "tab-ask");
		await sendCommand(page, "tab-map");
		await page.waitFor(heading("Map"));
		await sendCommand(page, "back");
		assert.equal(await page.evaluate(heading("Map")), true, "the Map opened from its own button has nothing to go back to");
	}),
);

test("File > Add files leaves the cursor where it was when the chooser closes without files, and on Files' heading when files take the page there or its button away", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3", async (page) => {
		await openChat(page, 3);
		await page.evaluate("(() => { tutor.chooseFiles = () => new Promise((chosen) => { window.__choose = chosen; }); Object.assign(__harness, { importPagesPerFile: 3 }); })()");
		const chooses = async (files: string[], from: string): Promise<void> => {
			await sendCommand(page, "add-files");
			assert.equal(await page.evaluate(cursorOn(from)), true, "while the chooser is open");
			await page.evaluate(`window.__choose(${JSON.stringify(files)})`);
		};
		const chat = q(".class[data-chosen] .chat-row");
		for (const from of [questionBox, chat]) {
			await page.evaluate(`${from}.focus()`);
			await chooses([], from);
			await page.wait(100);
			assert.equal(await page.evaluate(cursorOn(from)), true);
		}
		const added = (name: string): Promise<void> => page.waitFor(`${byText(".file-card .file-name", name)} !== undefined && ${byText(".files-head .quiet-button", "Add files")} !== undefined && ${q(".file-card.loading")} === null`);
		await page.evaluate(`${questionBox}.focus()`);
		await chooses(["/fictional/new-a.pdf"], questionBox);
		await page.waitFor(heading("Files"));
		await added("new-a.pdf");
		assert.equal(await page.evaluate(heading("Files")), true, "it stays there while the file is read");

		const card = q(".file-card .file-open");
		await page.evaluate(`${card}.focus()`);
		await chooses(["/fictional/new-b.pdf"], card);
		await added("new-b.pdf");
		assert.equal(await page.evaluate(cursorOn(card)), true, "a cursor on a file stays on it");

		await page.evaluate("document.activeElement.blur()");
		await sendCommand(page, "add-files");
		await page.waitFor(heading("Files"));
		await page.evaluate("window.__choose([])");

		await pressByKey(page, q(".files-head .quiet-button"));
		await page.evaluate("window.__choose(['/fictional/new-c.pdf'])");
		await page.waitFor(heading("Files"));
		await added("new-c.pdf");
	}),
);

test("Show the answer puts the cursor on the answer, and the arrows move between a Guide me step's two ways to answer, from the keyboard", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate(guideReplies(hintStep));
		await page.evaluate(`(() => {
			const ask = tutor.ask;
			const part = (text) => ({ text, citations: [] });
			tutor.ask = async (...given) => {
				const view = await ask(...given);
				return { ...view, reply: { ...view.reply, example: { kind: "example", problem: part("Find the flux."), steps: [part("Write it down."), part("Multiply.")], answer: part("0.2 metres per day") } } };
			};
		})()`);
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("Darcy flux");
		await press(page, "Enter", "Enter", "\r");
		await page.waitFor(q(".show-answer"));
		await page.evaluate(`${q(".show-answer")}.focus()`);
		await press(page, "Enter", "Enter", "\r");
		await page.waitFor(cursorOn(q(".worked-answer")));

		await page.evaluate(`${guideMeThrough}.click()`);
		await page.waitFor(onStep(1));
		await page.evaluate(`${q("[aria-label='Multiple choice']")}.focus()`);
		await page.key("ArrowRight", "ArrowRight", 39);
		assert.equal(await page.evaluate(cursorOn(q("[aria-label='Free response']"))), true);
		assert.equal(await page.evaluate(`${q("[aria-label='Multiple choice']")}.getAttribute("aria-checked")`), "true", "the arrows choose nothing");
		await press(page, "Enter", "Enter", "\r");
		await page.waitFor(cursorOn(q(".guide-free [name=answer]")));
	}),
);

test("Show step by keyboard says the step and puts the cursor on it, so that a second Return shows nothing more and Tab goes on to the next button, and a click leaves the cursor on the button (issue 964)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate(recordLiveRegions);
		await page.evaluate(`(() => {
			const ask = tutor.ask;
			const part = (text) => ({ text, citations: [] });
			tutor.ask = async (...given) => {
				const view = await ask(...given);
				return { ...view, reply: { ...view.reply, example: { kind: "example", problem: part("Find the flux."), steps: ["Write it down.", "Multiply.", "Round it."].map(part), answer: part("0.2 metres per day") } } };
			};
		})()`);
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("Darcy flux");
		await enter(page);
		const step = (at: number): string => `document.querySelectorAll('.worked-step')[${String(at)}]`;
		const reveal = q(".reveal");
		const shown = "document.querySelectorAll('.is-shown').length";
		await page.waitFor(reveal);
		await saidSince(page);
		await pressByKey(page, reveal);
		await page.waitFor(cursorOn(step(1)));
		assert.deepEqual(await saidSince(page), ["Step 2: Multiply."]);
		assert.deepEqual((await focusedInTree(page))?.name, "Step 2");
		await enter(page);
		assert.equal(await page.evaluate(shown), 2);
		await page.key("Tab", "Tab", 9);
		assert.equal(await page.evaluate(cursorOn(reveal)), true);
		await page.click(reveal);
		await page.waitFor(`${shown} === 3`);
		assert.equal(await page.evaluate(cursorOn(reveal)), true, "a click leaves the cursor on the button");
		await saidSince(page);
		await pressByKey(page, reveal);
		await page.waitFor(cursorOn(q(".worked-answer")));
		assert.deepEqual(await saidSince(page), ["Answer: 0.2 metres per day"]);
		await press(page, "w", "KeyW", "w");
		assert.deepEqual(await page.evaluate(`[${cursorOn(questionBox)}, ${questionBox}.value]`), [true, "w"], "a letter typed on the answer goes to the message box");
	}),
);

test("a question that failed comes back in the box selected, so that the next words typed take its place, and one that was stopped does not (issue 964)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const back = "What is base flow made of?";
		const selected = `getSelection().toString() || ${questionBox}.value.slice(${questionBox}.selectionStart, ${questionBox}.selectionEnd)`;
		await openHydrology(page);
		await page.evaluate("(() => { const ask = tutor.ask; window.__ask = ask; tutor.ask = () => Promise.resolve({ shown: 'problem', message: 'Claude is busy.' }); })()");
		await page.click(questionBox);
		await page.type(back);
		await enter(page);
		await page.waitFor(`${q(".failed-acts")} !== null && ${questionBox}.value === ${JSON.stringify(back)}`);
		assert.deepEqual(await page.evaluate(`[${cursorOn(questionBox)}, ${selected}, ${q(".toast-text")}?.textContent]`), [true, back, "Your question is back in the message box."]);
		await page.type("And quick flow?");
		assert.deepEqual(await page.evaluate(`[${questionBox}.value, ${q(".toast-text")} === null]`), ["And quick flow?", true]);

		await page.evaluate("(() => { __harness.askDelay = 60000; tutor.ask = window.__ask; })()");
		await enter(page);
		await page.waitFor(q(".stop-answer"));
		await page.evaluate(`${q(".stop-answer")}.click()`);
		await page.waitFor(`${questionBox}.value === "And quick flow?"`);
		assert.deepEqual(await page.evaluate(`[${cursorOn(questionBox)}, ${selected}]`), [true, ""]);
	}),
);

test("on every way into the box the next words typed or spoken take the place of a question that a card holds, and never of one that only the box holds (issue 964)", { skip }, async (t: TestContext) => {
	const back = "What is base flow made of?";
	const cite = q(".replies > li .cite");
	const heard = (text: string): string => `__harness.listeners.heard.forEach((listener) => { listener(${text}); })`;
	const typed = "And why";
	const ways: [string, (page: WindowPage) => Promise<void>, string, string][] = [
		["Tab", async (page) => {
			for (let presses = 0; presses < 20 && !(await page.evaluate<boolean>(cursorOn(questionBox))); presses += 1) {
				await page.key("Tab", "Tab", 9);
			}
		}, typed, `${back}${typed}`],
		["Files and back", async (page) => {
			await sendCommand(page, "tab-files");
			await page.waitFor(cursorOn(q(".main h2")));
			await sendCommand(page, "tab-ask");
		}, typed, `${back}${typed}`],
		["another class and back through the class list", async (page) => {
			const other = "[...document.querySelectorAll('.class-toggle')].find((each) => each.getAttribute('aria-current') === null)";
			const own = "[...document.querySelectorAll('.class-toggle')].find((each) => each.textContent.includes('Hydrology'))";
			await pressByKey(page, other);
			await page.waitFor(`${questionBox}?.value !== ${JSON.stringify(back)}`);
			await pressByKey(page, own);
		}, typed, `${back}${typed}`],
		["New chat", (page) => sendCommand(page, "new-chat"), typed, `${back}${typed}`],
		["dictation", async (page) => {
			await page.evaluate(`${q(".mic")}.click()`);
			await page.evaluate(heard("{ heard: 'listening' }"));
			await page.evaluate(heard("{ heard: 'text', text: 'In rivers,', final: true }"));
			await page.evaluate(`${questionBox}.focus()`);
		}, `In rivers,${typed}`, `${back} In rivers,${typed}`],
		["a letter typed on a button", async (page) => {
			await press(page, "S", "KeyS", "S");
		}, `S${typed}`, `${back}S${typed}`],
	];
	for (const [name, comes, onCard, onlyInBox] of ways) {
		for (const [view, held, expected] of [["{ shown: 'problem', message: 'Claude is busy.' }", "on a card", onCard], ["{ shown: 'cancelled' }", "only in the box", onlyInBox]] as const) {
			await t.test(`${name}, ${held}`, (each) =>
				withWindow(each, "set=small&replies=2&pictures=1", async (page) => {
					await openChat(page, 2);
					await page.evaluate(`tutor.ask = () => new Promise((done) => { window.__end = () => done(${view}); })`);
					await page.click(questionBox);
					await page.type(back);
					await enter(page);
					await page.waitFor(q(".stop-answer"));
					await page.evaluate(`${cite}.focus()`);
					await page.evaluate("__end()");
					await page.waitFor(`${questionBox}.value === ${JSON.stringify(back)}`);
					assert.equal(await page.evaluate(cursorOn(cite)), true);
					await comes(page);
					await page.waitFor(cursorOn(questionBox));
					await page.type(typed);
					assert.equal(await page.evaluate(`${questionBox}.value`), expected);
				}),
			);
		}
	}
});

test("an arrow key or a click in the box, or another mode, keeps a failed question for editing, and coming back to it selects nothing (issue 964)", { skip }, async (t: TestContext) => {
	const back = "What is base flow made of?";
	const uses: [string, (page: WindowPage) => Promise<void>][] = [
		["an arrow key", (page) => page.key("ArrowRight", "ArrowRight", 39)],
		["a click", (page) => page.click(questionBox)],
		["another mode", async (page) => {
			await page.click(q(".mode-button"));
			await page.click(byText("[role=menuitemradio]", "Worked example"));
		}],
	];
	for (const [name, use] of uses) {
		await t.test(name, (each) =>
			withWindow(each, "set=small&replies=2&pictures=1", async (page) => {
				const selected = `${questionBox}.value.slice(${questionBox}.selectionStart, ${questionBox}.selectionEnd)`;
				await openChat(page, 2);
				await page.evaluate("tutor.ask = () => Promise.resolve({ shown: 'problem', message: 'Claude is busy.' })");
				await page.click(questionBox);
				await page.type(back);
				await enter(page);
				await page.waitFor(`${selected} === ${JSON.stringify(back)}`);
				await use(page);
				await page.evaluate(`${q(".replies > li .cite")}.focus()`);
				await sendCommand(page, "focus-question");
				await page.waitFor(cursorOn(questionBox));
				await page.evaluate(`${questionBox}.focus()`);
				assert.deepEqual(await page.evaluate(`[${questionBox}.value, ${selected}]`), [back, ""]);
				await page.type("!");
				assert.equal(await page.evaluate(`${questionBox}.value.length`), back.length + 1);
			}),
		);
	}
});

test("a failed try in a Guide me step comes back without being selected, because only the box holds it (issue 964)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		await page.evaluate(guideReplies(hintStep));
		await openChat(page, 2);
		await page.evaluate(`${guideMeThrough}.click()`);
		await page.waitFor(onStep(1));
		await page.evaluate("tutor.guide = () => Promise.resolve({ shown: 'problem', message: 'Claude is busy.' })");
		await page.click(questionBox);
		await page.type("my try");
		await enter(page);
		await page.waitFor(`document.body.textContent.includes("Claude is busy.") && ${questionBox}.value === "my try"`);
		await page.evaluate(`${questionBox}.focus()`);
		await page.type("!");
		assert.equal(await page.evaluate(`${questionBox}.value`), "my try!");
	}),
);

test("a letter typed while the cursor is on the pages of an open source goes to the message box, and Page Down still moves the pages (issue 963)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3&pictures=1", async (page) => {
		const pages = q(".source-scroll");
		await openChat(page, 3);
		await page.click(q(".replies > li .cite"));
		await page.waitFor(`${pages} !== null && ${sidebarsRest}`);
		await page.evaluate(`${pages}.focus()`);
		await page.key("PageDown", "PageDown", 34);
		assert.equal(await page.evaluate(cursorOn(pages)), true);
		await press(page, "W", "KeyW", "W");
		assert.deepEqual(await page.evaluate(`[${cursorOn(questionBox)}, ${questionBox}.value]`), [true, "W"]);
	}),
);

test("Return right after Esc closed a source over a typed Review answer checks it, as it does a moment later (issue 963)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openQuestion(page);
		await page.evaluate("tutor.checkReview = () => new Promise(() => undefined)");
		await page.click(byText(".q-card .quiet-button", "Show the page"));
		await page.waitFor(`${cursorOn(q(".source-panel .back"))} && ${sidebarsRest}`);
		await pressEsc(page);
		await enter(page);
		await page.waitFor(q(".stop-check"));
	}),
);

test("each sidebar's edge, dragged and moved by key, leaves the chat 360px at every window size, with nothing covered or cut off, and the widths chosen come back when there is room", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=3&pictures=1",
		async (page) => {
			interface Shown {
				list: Box | null;
				chat: Box;
				source: Box | null;
				close: Box | null;
				cover: Box | null;
				spills: string[];
				movesTheWindow: string[];
			}
			const shown = (): Promise<Shown> =>
				page.evaluate(`(() => {
					const box = (selector) => { const e = document.querySelector(selector); if (e === null || e.getClientRects().length === 0) return null; const { left, right, top, bottom } = e.getBoundingClientRect(); return { left, right, top, bottom }; };
					const spills = ['.main', '.head', '.composer .box', '.source-panel', '.source-scroll'].filter((each) => { const e = document.querySelector(each); return e !== null && e.scrollWidth > e.clientWidth; });
					if (box('.tabs').right > box('.head-actions').left) spills.push('.tabs');
					const lastDragAreaAt = ${lastDragAreaAt};
					const movesTheWindow = [...document.querySelectorAll('.drag-edge')].filter((edge) => { const { left, right } = edge.getBoundingClientRect(); return edge.getClientRects().length > 0 && [left + 1, right - 1].some((x) => lastDragAreaAt(x, 6) !== edge); }).map((edge) => edge.dataset.edge);
					return { list: box('.sidebar'), chat: box('.main'), source: box('.source-panel'), close: box('.source-panel .back'), cover: box('.drop-overlay'), spills, movesTheWindow };
				})()`);
			const edge = (side: string): string => q(`.drag-edge[data-edge=${side}]`);
			const press = async (side: string): Promise<{ to: (x: number) => Promise<void>; letGo: () => Promise<void> }> => {
				const { x, y } = await page.centreOf(edge(side));
				const mouse = (type: string, more: object): Promise<unknown> => page.send("Input.dispatchMouseEvent", { type, y, button: "left", ...more });
				let at = x;
				await mouse("mousePressed", { x, clickCount: 1 });
				return {
					to: async (next) => {
						await mouse("mouseMoved", { x: (at + next) / 2, buttons: 1 });
						await mouse("mouseMoved", { x: next, buttons: 1 });
						at = next;
					},
					letGo: async () => {
						await mouse("mouseReleased", { x: at, clickCount: 1 });
					},
				};
			};
			const drag = async (side: string, to: number): Promise<void> => {
				const held = await press(side);
				await held.to(to);
				await held.letGo();
			};
			const byKey = async (side: string, key: string, code: number): Promise<void> => {
				await page.evaluate(`${edge(side)}.focus()`);
				await page.key(key, key, code);
			};
			const saved = (): Promise<unknown> => page.evaluate("__harness.calls.filter((each) => each.call === 'setFrame').map((each) => [each.args[0].sidebar, each.args[0].panel])");
			const open = async (): Promise<void> => {
				await page.click(q(".replies > li .cite"));
				await page.waitFor(`${q(".source-scroll .page-picture")} !== null && ${sidebarsRest}`);
			};
			const wide = (of: Box | null): number => (of === null ? 0 : of.right - of.left);
			await openChat(page, 3);
			assert.equal(wide((await shown()).list), 264);
			await drag("sidebar", 20);
			await byKey("sidebar", "ArrowRight", 39);
			await drag("sidebar", 1000);
			await open();
			for (const [width, list] of [[1000, 280], [1100, 360], [1440, 360]] as const) {
				await page.send("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 1, mobile: false });
				await page.waitFor(`innerWidth === ${String(width)} && ${q(".source-panel")}.getBoundingClientRect().right === ${String(width)}`);
				const beside = await shown();
				assert.deepEqual([wide(beside.list), wide(beside.chat), wide(beside.source), beside.spills, beside.movesTheWindow], [list, width - list - 360, 360, [], []], `beside a source of 360px at ${String(width)}px: ${JSON.stringify(beside)}`);
			}
			await drag("panel", 1430);
			await byKey("panel", "ArrowLeft", 37);
			const picture = `${q(".page-picture")}.getBoundingClientRect().width`;
			const pictureBefore = await page.evaluate<number>(picture);
			await drag("panel", 400);
			assert.deepEqual(await saved(), [[220, 360], [230, 360], [360, 360], [360, 300], [360, 310], [360, 520]]);
			assert.ok((await page.evaluate<number>(picture)) > pictureBefore + 150, "the page's picture grows with its panel");

			await page.send("Emulation.setDeviceMetricsOverride", { width: 528, height: 361, deviceScaleFactor: 1, mobile: false });
			await page.waitFor(`innerWidth === 528 && ${classListShows(false)}`);
			const zoomed = await shown();
			const reaches = await page.evaluate<boolean[]>("['.composer .send', '.head-actions .icon-button:last-child', '.source-panel .back'].map((each) => { const button = document.querySelector(each); const { left, right, top, bottom } = button.getBoundingClientRect(); return button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)); })");
			assert.deepEqual([zoomed.chat.left, zoomed.chat.right, zoomed.source?.left, zoomed.source?.right, zoomed.spills, reaches], [0, 360, 360, 528, [], [true, true, true]], `with the smallest window zoomed in to 144% the chat keeps 360px, nothing lies over the source, and Send, the sidebar button and Close take a press: ${JSON.stringify(zoomed)}`);
			await page.key("Escape", "Escape", 27);
			await page.waitFor(`${q(".source-panel")} === null && ${classListShows(true)} && ${sidebarsRest}`);
			const beside = await shown();
			const sendEnds = await page.evaluate<number>(`${q(".composer .send")}.getBoundingClientRect().right`);
			assert.deepEqual([beside.chat.left, beside.chat.right, beside.spills, sendEnds < 528], [220, 528, [], true], `beside the class list, which leaves less than 360px at that zoom, the chat narrows instead of being cut off: ${JSON.stringify(beside)}`);
			await open();

			const sizes: Record<number, { list: number; source: number }> = {
				760: { list: 0, source: 400 },
				879: { list: 0, source: 519 },
				880: { list: 220, source: 300 },
				932: { list: 220, source: 352 },
				1100: { list: 220, source: 520 },
				1440: { list: 360, source: 520 },
			};
			await page.evaluate(`(() => { const data = new DataTransfer(); data.items.add(new File([""], "week-1.pdf")); ${q(".app")}.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: data })); })()`);
			await page.waitFor(q(".drop-overlay"));
			for (const [size, { list, source }] of Object.entries(sizes)) {
				const width = Number(size);
				await page.send("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 1, mobile: false });
				await page.waitFor(`innerWidth === ${size} && ${classListShows(list > 0)}`);
				const both = await shown();
				const seen = `at ${size}px: ${JSON.stringify(both)}`;
				assert.deepEqual([wide(both.list), wide(both.source)], [list, source], seen);
				assert.ok(wide(both.chat) >= 360, seen);
				assert.deepEqual([both.chat.left, both.source?.left, both.source?.right], [list, both.chat.right, width], `the three touch and fill the window ${seen}`);
				assert.deepEqual([both.close?.top, both.close?.right], [10, width - 12], `Close is level with the top bar's buttons, 12px from the window's edge ${seen}`);
				assert.deepEqual([both.source?.top, both.source?.bottom], [0, 700], `the source has the window's whole height ${seen}`);
				assert.deepEqual(both.spills, [], seen);
				assert.deepEqual(both.movesTheWindow, [], `a press at the top of an edge drags that edge, not the window ${seen}`);
				assert.equal(both.cover?.left, list, `the drop cover starts where the class list ends ${seen}`);
				await page.key("Escape", "Escape", 27);
				await page.waitFor(`${q(".source-panel")} === null`);
				const one = await shown();
				assert.deepEqual([wide(one.list), one.cover?.left, one.chat.left, one.chat.right, one.spills, one.movesTheWindow], [360, 360, 360, width, [], []], `with the source closed at ${size}px: ${JSON.stringify(one)}`);
				await open();
			}

			const held = await press("sidebar");
			await held.to(330);
			await page.key("Escape", "Escape", 27);
			await held.to(300);
			await page.waitFor(`${q(".source-panel")} === null`);
			await held.to(282);
			await held.letGo();
			assert.equal(wide((await shown()).list), 280, "closing the source in the middle of a drag leaves the class list's edge in the hand");

			const toggle = "__harness.listeners.command.forEach((listener) => { listener('toggle-sidebar'); })";
			const hiding = await press("sidebar");
			await hiding.to(332);
			await page.evaluate(`(() => { ${toggle}; document.getAnimations().forEach((slide) => { slide.pause(); slide.currentTime = 130; }); })()`);
			await hiding.letGo();
			await page.evaluate("document.getAnimations().forEach((slide) => { slide.play(); })");
			await page.waitFor(`${q(".sidebar")}.getClientRects().length === 0 && ${sidebarsRest}`);
			await page.evaluate(toggle);
			await page.waitFor(sidebarsRest);
			assert.equal(wide((await shown()).list), 330, "a list hidden in the middle of a drag, and let go while it slides away, comes back as wide as it was dragged");
		},
		{ width: 1440, height: 700 },
	),
);

test("Search keeps the keyboard: Tab moves the selected row, Cmd-K again keeps the typed words and their list, and Esc closes it", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const seen = (): Promise<{ typed: string; focused: boolean; rows: string[]; selected: number }> => page.evaluate(`(() => { const field = ${q("input[name=query]")}; const rows = [...document.querySelectorAll('#palette-results [role=option]')]; return { typed: field.value, focused: document.activeElement === field, rows: rows.map((row) => row.querySelector('.label').textContent), selected: rows.findIndex((row) => row.getAttribute('aria-selected') === 'true') }; })()`);
		await openSearch(page);
		await page.type("class");
		const typed = await seen();
		assert.ok(typed.rows.length > 2, "the typed words match more than two rows");
		await page.key("Tab", "Tab", 9);
		await page.key("Tab", "Tab", 9);
		assert.deepEqual(await seen(), { ...typed, focused: true, selected: 2 });
		await page.key("Tab", "Tab", 9, 8);
		await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('search'); })");
		assert.deepEqual(await seen(), { ...typed, focused: true, selected: 1 });
		await page.key("Escape", "Escape", 27);
		assert.equal(await page.evaluate<boolean>(`${q(".palette")} === null`), true, "Esc still closes Search");
	}),
);

test("source reader: each press on Next turns one more slide and leaves the arrow under the pointer with the cursor on it, also with the panel scrolled to its end, and then Esc closes the source", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=1&pictures=1&deck=1",
		async (page) => {
			await openChat(page, 1);
			const cite = q(".replies > li .cite");
			const next = q(".source-head button[aria-label='Next slide']");
			const arrow = `(() => { const r = ${next}.getBoundingClientRect(); return { left: r.left, top: r.top, focused: document.activeElement === ${next}, note: ${q(".source-body")}.innerText.includes('carries no mark') }; })()`;
			for (const scrolled of ["just to the arrows", "to its end"]) {
				await page.waitFor(settledUnderPointer(cite));
				await page.click(cite);
				await page.waitFor(q(".source-body .page-picture img"));
				await page.evaluate(scrolled === "to its end" ? `${q(".source-scroll")}.scrollTo(0, 9999)` : `${next}.scrollIntoView({ block: "nearest" })`);
				await page.waitFor(settledUnderPointer(next));
				const { x, y } = await page.centreOf(next);
				const before = await page.evaluate<{ left: number; top: number; focused: boolean; note: boolean }>(arrow);
				assert.equal(before.note, true, "the cited slide says why its picture carries no mark");
				for (const slide of [3, 4]) {
					await page.pressAt(x, y);
					await page.waitFor(`document.querySelector('#beside-page').textContent === 'Slide ${String(slide)} of 5' && ${q(".source-body .page-picture img")} !== null`);
					assert.deepEqual(await page.evaluate(arrow), { ...before, focused: true, note: false }, `panel scrolled ${scrolled}: on slide ${String(slide)} the arrow is where it was, with the cursor on it, and the line about the cited slide's picture is not shown`);
				}
				await page.key("Escape", "Escape", 27);
				await page.waitFor("document.querySelector('.source-panel') === null");
			}
		},
		{ width: 900, height: 600 },
	),
);

test("after Send is pressed with the mouse, the next question can be typed at once, and the answer arriving does not take the cursor away", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&askDelay=1500", async (page) => {
		const box = q("textarea[name=question]");
		const pressKeys = async (words: string): Promise<void> => {
			for (const key of words) {
				await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, text: key });
				await page.send("Input.dispatchKeyEvent", { type: "keyUp", key });
			}
		};
		await openHydrology(page);
		await page.click(box);
		await page.type("What is base flow?");
		await page.click(q(".composer .send"));
		await page.waitFor("__harness.calls.some((each) => each.call === 'ask')");
		await pressKeys("How is it ");
		assert.equal(await page.evaluate<string>(`${box}.value`), "How is it ", "the question box takes the typing while the first question is being answered");
		await page.waitFor(`${q(".composer .send")}?.disabled === false`);
		await pressKeys("measured?");
		assert.equal(await page.evaluate<string>(`${box}.value`), "How is it measured?", "the question box still takes the typing after the answer is in");
	}),
);

test("Stop is reached with Tab, puts the question back with the cursor in the box, and from another class puts it back in its own", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&askDelay=60000", async (page) => {
		const stop = q('.composer [aria-label^="Stop answering"]');
		const typed = `${questionBox}.value`;
		const enter = (): Promise<void> => page.key("Enter", "Enter", 13);
		const stops = (): Promise<number> => page.evaluate("__harness.calls.filter((each) => each.call === 'stopAsk').length");
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("What is base flow?");
		await enter();
		await page.waitFor(`${stop} !== null`);
		await enter();
		assert.equal(await stops(), 0, "Enter in the message box does not stop the answer");
		for (let tabs = 0; tabs < 6 && !(await page.evaluate<boolean>(cursorOn(stop))); tabs += 1) {
			await page.key("Tab", "Tab", 9);
		}
		assert.equal(await page.evaluate<boolean>(cursorOn(stop)), true);
		await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " });
		await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
		await page.waitFor(`${stop} === null && ${typed} === "What is base flow?"`);
		assert.equal(await page.evaluate<boolean>(cursorOn(questionBox)), true);
		assert.equal(await page.evaluate<string>(`${q(".toast-text")}.textContent`), "Stopped. Your question is back in the message box.");
		await page.type("!");
		await page.waitFor(`${typed} === "What is base flow?!"`);
		await page.waitFor(`${q(".toast-text")} === null`);
		await page.key("Backspace", "Backspace", 8);
		await page.waitFor(`${typed} === "What is base flow?"`);
		assert.equal(await page.evaluate<boolean>(cursorOn(questionBox)), true);

		await enter();
		await page.waitFor(`${stop} !== null`);
		await page.click(byText(".class-toggle", "Cell Biology"));
		await page.waitFor(`${q(".still-answering span")}?.textContent === "Still answering your question in Hydrology."`);
		await page.click(stop);
		await page.waitFor(`${q(".still-answering")} === null`);
		assert.equal(await page.evaluate<string>(typed), "");
		assert.equal(await page.evaluate<boolean>(cursorOn(questionBox)), true);
		assert.equal(await stops(), 2);
		await page.click(byText(".class-toggle", "Hydrology"));
		await page.waitFor(`${typed} === "What is base flow?"`);
	}),
);

test("an answer that comes while another class is open is told in a notice whose Open, by keyboard, goes to it with the cursor in the message box, and the class is marked until then (issue 916)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const marks = `[...document.querySelectorAll(".unseen")].filter((each) => each.checkVisibility()).length`;
		await openChat(page, 12);
		await page.evaluate("window.__show = tutor.showConversation");
		await holdReplies(page);
		await page.evaluate("tutor.showConversation = window.__show");
		await sendQuestion(page);
		await page.click(byText(".class-toggle", "Cell Biology"));
		await page.waitFor(`${q(".still-answering span")}?.textContent === "Still answering your question in Hydrology."`);
		assert.equal(await page.evaluate<number>(marks), 0);
		await releaseReply(page);
		await page.waitFor(q(".toast-open"));
		assert.equal(await page.evaluate<string>(`${q(".toast-text")}.textContent`), "Your answer in Hydrology is ready.");
		assert.ok(await page.evaluate<number>(marks) >= 1);
		await page.evaluate(`${q(".toast-open")}.focus()`);
		await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " });
		await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
		await page.waitFor(`${q(".toast-open")} === null && ${byText(".class-toggle", "Hydrology")}.getAttribute("aria-current") === "true" && document.querySelectorAll(".replies > li").length >= 12`);
		assert.deepEqual(await page.evaluate(`[${marks}, ${cursorOn(questionBox)}]`), [0, true]);
	}),
);

test("an answer that takes Stop away from under the cursor leaves the cursor in the message box", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const stop = q(".stop-answer");
		await openHydrology(page);
		await holdReplies(page);
		await page.click(questionBox);
		await page.type("What is base flow?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(`${stop} !== null`);
		await page.evaluate(`${stop}.focus()`);
		assert.equal(await page.evaluate<boolean>(cursorOn(stop)), true);
		await releaseReply(page);
		await page.waitFor(`${stop} === null`);
		assert.equal(await page.evaluate<boolean>(cursorOn(questionBox)), true);
	}),
);

async function scrollsDown(t: TestContext, page: WindowPage, area: string, spare: { presses: number }, pressTheKey: () => Promise<void>): Promise<void> {
	await page.evaluate(`(async () => {
		${area}.scrollTo(0, 0);
		for (let frame = 0; frame < 2; frame++) await new Promise((done) => { requestAnimationFrame(done); });
		window.__stopWatching?.abort();
		window.__stopWatching = new AbortController();
		window.__keys = [];
		window.__moves = [];
		window.__movedAt = 0;
		addEventListener("keydown", (event) => { __keys.push(event); }, { capture: true, signal: __stopWatching.signal });
		addEventListener("scroll", ({ target }) => {
			if (target !== ${area}) return;
			__moves.push(target.scrollTop);
			__movedAt = performance.now();
		}, { capture: true, signal: __stopWatching.signal });
	})()`);
	const seen = `JSON.stringify({ keys: __keys.map(({ key, target, defaultPrevented }) => ({ key, on: target.className, defaultPrevented })), moves: __moves, at: ${area}.scrollTop })`;
	for (;;) {
		assert.equal(await page.evaluate(cursorOn(area)), true, "the cursor left the page");
		await pressTheKey();
		const moved = await page.waitUntil("__moves.some((top) => top > 0)", 5_000);
		assert.equal(await page.evaluate("__keys.some(({ defaultPrevented }) => defaultPrevented)"), false, `the window held the key back: ${await page.evaluate<string>(seen)}`);
		if (moved) {
			await page.waitFor("performance.now() - __movedAt >= 200");
			assert.equal(await page.evaluate(`${area}.scrollTop > 0`), true, `the page went back up: ${await page.evaluate<string>(seen)}`);
			return;
		}
		assert.ok(spare.presses > 0, `a key moved nothing, and not for the first time: ${await page.evaluate<string>(seen)}`);
		spare.presses -= 1;
		t.diagnostic(`A key moved nothing, so it is pressed again: ${await page.evaluate<string>(seen)}`);
	}
}

test("a source's number pressed again after turning pages puts its page back in the page box, whose number was typed over before", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3&pictures=1", async (page) => {
		const box = q(".source-panel [name=page]");
		const cite = q(".replies > li .cite");
		await openChat(page, 3);
		await page.click(cite);
		await page.waitFor(`${q(".page-picture")} !== null && ${sidebarsRest}`);
		const cited = Number(await page.evaluate<string>(`${box}.value`));
		await page.click(box);
		await page.type("7");
		for (const by of [1, 2]) {
			await page.click(q(".source-panel [aria-label='Next page']"));
			await page.waitFor(`${box}.value === ${JSON.stringify(String(cited + by))}`);
		}
		await page.click(cite);
		await page.waitFor(`${q("#beside-page")}.textContent.includes(${JSON.stringify(` ${String(cited)} of`)})`);
		assert.equal(await page.evaluate(`${box}.value`), String(cited));
	}),
);

test("page keys and scrolling work together in the file and source readers: after a click on the page, and after a page arrow goes off under the cursor, where Enter does not turn back", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3&pictures=1", async (page) => {
		const area = q(".source-panel .source-scroll");
		const box = q(".source-panel [name=page]");
		const next = q(".source-panel [aria-label='Next page']");
		const shows = (number: number): string => `${box}.value === ${JSON.stringify(String(number))}`;
		const spare = { presses: 1 };
		const scrolls = (key: string, code: number, text?: string): Promise<void> =>
			scrollsDown(t, page, area, spare, () => (text === undefined ? page.key(key, key, code) : press(page, text, key, text)));
		const readers: [string, () => Promise<void>, string][] = [
			["file", async () => { await openFiles(page); await page.click(q(".file-card")); await page.waitFor(`${q(".source-body .row")} !== null`); }, ".source-body .row .t"],
			["source", async () => { await openChat(page, 3); await page.click(q(".replies > li .cite")); await page.waitFor(`${q(".page-picture")} !== null`); }, ".reader-label"],
		];
		await page.send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 420, deviceScaleFactor: 1, mobile: false });
		for (const [name, open, words] of readers) {
			await open();
			await page.waitFor(sidebarsRest);
			await page.click(q(words));
			assert.equal(await page.evaluate(cursorOn(area)), true, `${name}: a click on the page puts the cursor there`);
			await scrolls("ArrowDown", 40);
			await scrolls("Space", 32, " ");
			await page.key("Home", "Home", 36);
			await page.waitFor(shows(1));
			await page.key("ArrowRight", "ArrowRight", 39);
			await page.waitFor(shows(2));

			await page.evaluate(`${next}.focus()`);
			for (const number of [3, 4, 5]) {
				await page.key("ArrowRight", "ArrowRight", 39);
				await page.waitFor(shows(number));
			}
			assert.equal(await page.evaluate(cursorOn(next)), true, `${name}: Next keeps the cursor while pages load`);
			await page.key("End", "End", 35);
			await page.waitFor(`${next}.disabled && ${cursorOn(area)}`);
			await press(page, "Enter", "Enter", "\r");
			await press(page, "Enter", "Enter", "\r");
			assert.equal(await page.evaluate(shows(12)), true, `${name}: Enter on the last page does not turn back`);
			await page.key("ArrowLeft", "ArrowLeft", 37);
			await page.waitFor(shows(11));
			await pressEsc(page);
			await page.waitFor(`${q(".source-panel")} === null`);
		}
	}),
);

test("keyboard focus returns to Try again after the check it asked for ends and the button comes back", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&claude=unknown", async (page) => {
		await openFiles(page);
		const again = q(".claude-foot.unknown .act");
		await page.waitFor(`${again}?.disabled === false`);
		await page.evaluate("(() => { const { status } = tutor; tutor.status = () => new Promise((done) => { window.__answer = () => done(status()); }); })()");
		await page.click(again);
		await page.waitFor(`window.__answer !== undefined && ${again}.disabled`);
		await page.evaluate("__answer()");
		await page.waitFor(`!${again}.disabled`);
		await page.wait(300);
		assert.equal(await page.evaluate<boolean>(`document.activeElement === ${again}`), true, "Try again has focus again once it is enabled");
	}),
);

test("an element that comes or goes beside a same-tag sibling leaves its neighbours alone: the error banner, a tab change, another topic, the Undo notice and a drop", { skip }, async (t: TestContext) => {
	await withWindow(t, "set=small&replies=12", async (page) => {
		await openChat(page, 12);
		await page.click(q("textarea[name=question]"));
		await page.evaluate(`${q("#scroll")}.scrollTop = 300`);
		const kept = await page.evaluate<number>(`${q("#scroll")}.scrollTop`);
		assert.ok(kept > 0, "the chat is scrolled before the banner");
		await page.evaluate("__harness.listeners.stopped.forEach((listener) => listener('The helper stopped.'))");
		await page.waitFor(q(".banner"));
		assert.equal(await scrollOf(page, "#scroll"), kept, "the chat keeps its scroll when the banner appears");
		assert.equal(await page.evaluate<boolean>(`document.activeElement === ${q("textarea[name=question]")}`), true, "the question box keeps focus when the banner appears");
	});
	await withWindow(t, "set=small", async (page) => {
		await openFiles(page);
		await page.evaluate("window.__screen = document.querySelector('.content > :first-child')");
		await page.click(q("[role=tab][aria-label=Map]"));
		await page.waitFor(q(".topic-row"));
		assert.equal(await page.evaluate<boolean>("document.querySelector('.content > :first-child') !== window.__screen"), true, "a tab change opens a new screen, so no scroll carries over");
	});
	await withWindow(t, "set=small", async (page) => {
		await openMapTopic(page);
		await page.evaluate("window.__panel = document.querySelector('#topic'); document.querySelector('#topic .topic-scroll').scrollTop = 100");
		await page.click(`[...document.querySelectorAll('.topic-row')][1]`);
		await page.wait(300);
		assert.equal(await page.evaluate<boolean>("document.querySelector('#topic') === window.__panel"), true, "picking another topic keeps the panel, so its slide-in does not play again");
		assert.equal(await scrollOf(page, "#topic .topic-scroll"), 0, "the other topic opens at the top");
	});
	await withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await openCellBiology(page);
		await page.evaluate(`(() => { const e = [...document.querySelectorAll('.chat-row')].find((x) => x.textContent.includes('Cell Biology')); const r = e.getBoundingClientRect(); e.closest('li').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); })()`);
		await page.wait(150);
		await page.click(byText(".popup .menu-item", "Delete"));
		await page.waitFor(q(".toast-undo"));
		await page.evaluate("window.__toast = document.querySelector('.toast')");
		await openSearch(page);
		await page.waitFor(q("input[name=query]"));
		assert.equal(await page.evaluate<boolean>("document.querySelector('.toast') === window.__toast"), true, "opening the search keeps the Undo notice, so it does not slide in again");
	});
	await withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await openCellBiology(page);
		const dropped = await page.evaluate<string[]>(`(() => {
			const from = document.querySelector('.chat-item');
			const data = new DataTransfer();
			const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
			fire(from, 'dragstart');
			fire(${byText(".class-toggle", "Cell Biology")}, 'dragover');
			const over = [...document.querySelectorAll('[data-drop="over"]')].length;
			fire(${byText(".class-toggle", "Cell Biology")}, 'drop');
			return [String(over), String(document.querySelectorAll('[data-drop="over"]').length)];
		})()`);
		assert.equal(dropped[0], "1", "the class row lights up while a chat is over it");
		assert.equal(dropped[1], "0", "the highlight is gone after the drop");
	});
});

test("files dropped on the window (issue 590) are added to the class, and a drop with none it can read says so", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		const drop = (...names: string[]): Promise<unknown> =>
			page.evaluate(`(() => { const dataTransfer = new DataTransfer(); for (const name of ${JSON.stringify(names)}) dataTransfer.items.add(new File(["words"], name)); ${q(".app")}.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer })); })()`);
		const added = "__harness.calls.filter((each) => each.call === 'importFiles').map((each) => each.args.slice(0, 2))";

		await drop("readme.txt");
		await page.waitFor(`${q(".toast")}?.innerText.includes("Only PDF and PowerPoint files can be added.")`);
		assert.deepEqual(await page.evaluate<unknown>(added), []);

		await drop("week 1.pdf", "readme.txt", "slides.pptx");
		await page.waitFor(`${added}.length > 0`);
		assert.deepEqual(await page.evaluate<unknown>(added), [["Hydrology", ["/dropped/week 1.pdf", "/dropped/slides.pptx"]]]);
	}),
);

test("files dropped while others are read are added after them, Stop is reached by Tab from another class and leaves the cursor on the page, and the line about it fits a narrow page", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const line = q(".adding");
		const stop = q(".adding .act");
		const sent = "__harness.calls.filter((each) => each.call === 'importFiles').map((each) => each.args.slice(0, 2))";
		const drop = (name: string): Promise<unknown> =>
			page.evaluate(`(() => { const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File(["words"], ${JSON.stringify(name)})); ${q(".app")}.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer })); })()`);
		await openHydrology(page);
		await drop("week 1.pdf");
		await page.waitFor(`${sent}.length === 1`);
		await drop("week 2.pdf");
		await page.waitFor(`${q(".file-card.queued")}?.innerText.includes("week 2.pdf")`);
		assert.equal(await page.evaluate<boolean>(`${line} === null`), true, "the Files page of the class says it already");
		await page.evaluate("__harness.finishFileAfterNextPage = true");
		await page.waitFor(`${sent}.length === 2`);
		assert.deepEqual(await page.evaluate<unknown>(`${sent}[1]`), ["Hydrology", ["/dropped/week 2.pdf"]]);

		await drop("week 3.pdf");
		await page.click(q("[role=tab][aria-label=Ask]"));
		await page.waitFor(`${line} !== null`);
		await page.evaluate(`${q(".adding-name b")}.textContent = "Sediment and transport ".repeat(8)`);
		const fits = `(() => { const [line, stop] = [${line}, ${stop}].map((each) => each.getBoundingClientRect()); return line.right <= innerWidth && stop.right <= line.right && stop.left >= ${q(".adding-words")}.getBoundingClientRect().right && line.height < 70; })()`;
		for (const width of [1100, 380]) {
			await page.send("Emulation.setDeviceMetricsOverride", { width, height: 620, deviceScaleFactor: 1, mobile: false });
			for (const place of width === 380 ? [".main", ".sidebar"] : [".sidebar", ".main"]) {
				await page.waitFor(`${q(`${place} > .adding`)} !== null`);
				assert.equal(await page.evaluate<boolean>(fits), true, `${place} at ${String(width)}px`);
				await page.click(q(".sidebar-button"));
			}
		}
		await page.evaluate(`${q(".sidebar-button")}.focus()`);
		for (let presses = 0; presses < 80 && !(await page.evaluate<boolean>(cursorOn(stop))); presses++) {
			await page.key("Tab", "Tab", 9);
		}
		assert.equal(await page.evaluate<boolean>(cursorOn(stop)), true, "Tab does not reach Stop");
		await enter(page);
		await page.waitFor(`${line} === null`);
		assert.equal(await page.evaluate<number>("__harness.stopCalls"), 1);
		assert.equal(await page.evaluate<string>(`${q(".toast-text")}.textContent`), "Stopped. The file already added stays, and 2 were not added.");
		assert.equal(await page.evaluate<boolean>(cursorOn(questionBox)), true, "the cursor was lost with the Stop button");
		assert.equal(await page.evaluate<number>(`${sent}.length`), 2, "a waiting file was sent after Stop");
	}),
);

test("while an answer is written in a narrow window or at 200% zoom, the line about files going to a Hebrew class and its Stop fit beside the question's Stop, and stay in reach over an open source", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		const name = "\u05ea\u05d5\u05e8\u05ea \u05d4\u05de\u05d9\u05dd";
		const [line, act, answer] = [q(".main > .adding"), q(".main > .adding .act"), q(".composer .stop-answer")];
		const drop = (file: string): Promise<unknown> =>
			page.evaluate(`(() => { const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File(["words"], ${JSON.stringify(file)})); ${q(".app")}.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer })); })()`);
		await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('new-class'); })");
		await page.waitFor(cursorOn(q(".make input")));
		await page.type(name);
		await enter(page);
		await page.waitFor(`[...document.querySelectorAll(".class-toggle")].some((each) => each.textContent.includes(${JSON.stringify(name)}))`);
		await drop("one.pdf");
		await drop("two.pdf");
		await openChat(page, 2);
		await page.click(questionBox);
		await page.evaluate("tutor.ask = () => new Promise(() => undefined)");
		await page.type("What is base flow?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(answer);
		await page.waitFor(`${q(".waiting")}?.textContent.includes("Looking through your")`);
		const seen = (element: string): string => `(() => { const box = ${element}.getBoundingClientRect(); const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]; return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight && ${element}.contains(document.elementFromPoint(x, y)); })()`;
		for (const [width, height] of [[380, 620], [550, 310]] as const) {
			await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
			if (width === 550) {
				await page.waitFor(`${q(".app")}.dataset.tight === "false"`);
				await page.click(q(".sidebar-button"));
			}
			await page.waitFor(`${line} !== null && ${sidebarsRest}`);
			assert.deepEqual(await page.evaluate(`[${seen(act)}, ${seen(answer)}, ${line}.getBoundingClientRect().height < 60, getComputedStyle(${q(".main > .adding b")}).direction]`), [true, true, true, "rtl"], `${String(width)} by ${String(height)}`);
			assert.deepEqual(await page.evaluate(`[${act}, ${answer}].map((each) => each.getAttribute("aria-label"))`), [`Stop adding files to \u2067${name}\u2069, and 1 waiting file`, "Stop answering"]);
			await page.evaluate(`${q(".replies > li .cite")}.click()`);
			await page.waitFor(`${q(".source-panel")} !== null && ${sidebarsRest}`);
			assert.equal(await page.evaluate(seen(act)), true, `the line is under the source at ${String(width)}`);
			assert.equal(await page.evaluate(`${line}.getBoundingClientRect().bottom <= ${q(".source-panel")}.getBoundingClientRect().top + 1 || ${line}.getBoundingClientRect().right <= ${q(".source-panel")}.getBoundingClientRect().left + 1`), true, `the source covers the line at ${String(width)}`);
			await page.evaluate(`${q(".source-panel .back")}.click()`);
			await page.waitFor(`${q(".source-panel")} === null`);
		}
		await page.evaluate(`${act}.focus()`);
		await enter(page);
		await page.waitFor(`${line} === null`);
		assert.deepEqual(await page.evaluate(`[__harness.stopCalls, ${answer}.disabled]`), [1, false], "stopping the files stopped the question too");
	}),
);

test("the second press of a double click does nothing to what has moved under it: closing a source keeps a guided answer and its typed try, and hiding the class list opens no menu", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		const list = q(".sidebar-button");
		const typed = q(".guide-free textarea[name=answer]");
		const doublePress = async (selector: string, done: string, nowThere: string): Promise<void> => {
			const { x, y } = await page.centreOf(selector);
			await page.pressAt(x, y);
			await page.waitFor(`${done} && ${sidebarsRest}`);
			assert.equal(await page.evaluate<boolean>(`document.elementFromPoint(${String(x)}, ${String(y)})?.closest(${JSON.stringify(nowThere)}) !== null`), true, `${nowThere} has moved under the pointer`);
			await page.pressAt(x, y, 2);
		};
		const stillGuiding = (): Promise<{ steps: number; typed: string | undefined }> => page.evaluate(`({ steps: document.querySelectorAll(".guide-card").length, typed: ${typed}?.value })`);
		await page.evaluate(guideReplies(hintStep));
		await openChat(page, 2);
		await page.evaluate(`${guideMeThrough}.click()`);
		await page.waitFor(q("[aria-label='Free response']"));
		await page.click(q("[aria-label='Free response']"));
		await page.waitFor(cursorOn(typed));
		await page.type("Water from the ground");
		await doublePress(list, classListShows(false), ".chat-name");
		assert.equal(await page.evaluate<boolean>(`${q(".popup")} === null && ${classListShows(false)}`), true, "the class list is hidden and no menu is open");
		await page.click(q(".replies > li .cite"));
		await page.waitFor(`${q(".source-panel")} !== null && ${sidebarsRest}`);
		await doublePress(q(".source-panel .back"), `${q(".source-panel")} === null`, "[aria-label='New chat']");
		assert.deepEqual(await stillGuiding(), { steps: 1, typed: "Water from the ground" });
	}),
);

test("after a double click on Ask, a chat or New chat, what is typed lands in the message box, and one on a class on Home presses nothing on the page it opens, while two quick clicks on two buttons both count", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=3",
		async (page) => {
			const typesAfterDoubleClick = async (selector: string, what: string): Promise<void> => {
				const { x, y } = await page.centreOf(selector);
				await page.pressAt(x, y);
				await page.pressAt(x, y, 2);
				for (const key of "abc def") {
					await press(page, key, key === " " ? "Space" : `Key${key.toUpperCase()}`, key);
				}
				assert.equal(await page.evaluate(`${questionBox}.value`), "abc def", what);
				await page.evaluate(`(() => { const box = ${questionBox}; box.value = ""; box.dispatchEvent(new Event("input", { bubbles: true })); })()`);
			};
			const [map, ask] = [q("[role=tab][aria-label=Map]"), q("[role=tab][aria-label=Ask]")];
			await openChat(page, 3);
			await page.click(map);
			await page.waitFor(`${q(".topic-row")} !== null && ${sidebarsRest}`);
			await typesAfterDoubleClick(ask, "Ask, from the Map");
			await page.click(q("[aria-label='New chat in Hydrology']"));
			await typesAfterDoubleClick(byText(".chat-row", "What is base flow"), "a chat");

			await page.click(byText(".nav-row", "Home"));
			await page.click(q("[aria-label='Open Hydrology']"));
			await page.waitFor(q(".replies > li .cite"));
			const cite = await page.centreOf(q(".replies > li .cite"));
			await page.pressAt(cite.x, cite.y, 2);
			assert.equal(await page.evaluate(`${q(".source-panel")} === null`), true, "the second press on the class did not open the source that came up under it");
			await page.pressAt(cite.x, cite.y);
			await page.waitFor(`${q(".source-panel")} !== null && ${sidebarsRest}`);
			await page.click(q(".source-panel .back"));
			await page.waitFor(`${q(".source-panel")} === null && ${classListShows(true)} && ${sidebarsRest}`);

			const [files, list] = [await page.centreOf(q("[role=tab][aria-label=Files]")), await page.centreOf(q(".sidebar-button"))];
			await page.pressAt(files.x, files.y);
			await page.pressAt(list.x, list.y);
			await page.waitFor(`${q(".files-screen")} !== null && ${classListShows(false)} && ${sidebarsRest}`);
			await typesAfterDoubleClick(q(".head [aria-label='New chat']"), "New chat in the top bar");
		},
		smallest,
	),
);

async function pressStamped(page: WindowPage, x: number, y: number, seconds: number, clickCount = 1): Promise<void> {
	for (const type of ["mousePressed", "mouseReleased"]) {
		await page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount, timestamp: seconds });
	}
}

test("a double click on Send sends once and stops nothing, also when the hand is unsteady or the answer is already in, and what is typed next lands in the message box", { skip }, async (t: TestContext) => {
	const send = q(".composer .send");
	const calls = (page: WindowPage): Promise<{ asks: number; stops: number }> =>
		page.evaluate("Object.fromEntries([['asks', 'ask'], ['stops', 'stopAsk']].map(([name, call]) => [name, __harness.calls.filter((each) => each.call === call).length]))");
	const sentOnce = { asks: 1, stops: 0 };
	for (const [askDelay, inNewChat] of [[60_000, false], [60_000, true], [0, false], [0, true]] as const) {
		for (const secondCounts of [2, 1]) {
			await withWindow(t, `set=small&replies=2&askDelay=${String(askDelay)}`, async (page) => {
				const what = `${inNewChat ? "a new chat" : "an open chat"}, ${askDelay === 0 ? "answered at once" : "still answering"}, the second press counts as ${String(secondCounts)}`;
				await (inNewChat ? openHydrology(page) : openChat(page, 2));
				await page.click(questionBox);
				await page.type("What is base flow?");
				const { x, y } = await page.centreOf(send);
				const began = Date.now() / 1000;
				await pressStamped(page, x, y, began);
				await page.waitFor(askDelay === 0 ? `${send} !== null && document.querySelectorAll(".replies > li").length === ${inNewChat ? "1" : "3"}` : `${q(".composer .stop-answer")} !== null`);
				await pressStamped(page, x + 2, y + 1, began + 0.2, secondCounts);
				await page.type("How is it measured?");
				assert.deepEqual(await calls(page), sentOnce, what);
				assert.equal(await page.evaluate<string>(`${questionBox}.value`), "How is it measured?", what);
			});
		}
	}
});

test("a Return meant for a Stop button that comes just as the work ends does not start that work again or send what is in the box (issue 894), and a later one counts", { skip }, async (t: TestContext) => {
	const enter = (page: WindowPage): Promise<void> => press(page, "Enter", "Enter", "\r");
	const holdReturnClock = (page: WindowPage): Promise<void> =>
		page.evaluate("(() => { const wait = window.setTimeout; window.__returnsDue = []; window.setTimeout = (run, ms, ...more) => (ms === 700 ? window.__returnsDue.push(run) : wait(run, ms, ...more)); })()");
	const returnTimePasses = (page: WindowPage): Promise<void> => page.evaluate("window.__returnsDue.splice(0).forEach((run) => { run(); })");
	await t.test("Stop checking", (each) =>
		withWindow(each, "set=small", async (page) => {
			const [tryBox, stop] = [q(".tryi"), q(".try .stop-check")];
			await page.evaluate(`(() => {
				const ask = tutor.ask;
				const part = (text) => ({ text, citations: [1] });
				tutor.ask = async (...asked) => { const view = await ask(...asked); view.reply.example = { kind: "example", problem: part("What is 8 million times 0.02?"), steps: [part("Multiply.")], answer: part("0.16 million") }; return view; };
				window.__checks = 0;
				tutor.checkAnswer = () => { __checks += 1; return new Promise((done) => { window.__checked = done; }); };
				tutor.stopCheckAnswer = () => { __checked({ shown: "cancelled" }); return Promise.resolve(); };
			})()`);
			await holdReturnClock(page);
			await openHydrology(page);
			await page.click(questionBox);
			await page.type("What is lost?");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".work-out"));
			await page.click(q(".work-out"));
			await page.waitFor(cursorOn(tryBox));
			await page.type("0.2 million");
			const checks = (): Promise<number> => page.evaluate("__checks");
			let count = 0;
			for (const end of ["__checked({ shown: 'problem', message: 'Claude is busy.' })", undefined]) {
				await enter(page);
				await page.waitFor(`${stop} !== null`);
				count += 1;
				await page.evaluate(`${stop}.focus()`);
				await (end === undefined ? enter(page) : page.evaluate(end));
				await page.waitFor(`${stop} === null`);
				assert.equal(await page.evaluate(cursorOn(tryBox)), true);
				await enter(page);
				assert.equal(await checks(), count, end ?? "stopped by Return");
				await returnTimePasses(page);
			}
			await enter(page);
			assert.equal(await checks(), count + 1, "a Return later on checks it");
			await page.evaluate(`${stop}.focus()`);
			const held = { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
			await page.send("Input.dispatchKeyEvent", held);
			await page.waitFor(`${stop} === null`);
			await returnTimePasses(page);
			await page.send("Input.dispatchKeyEvent", { ...held, autoRepeat: true });
			await page.wait(60);
			assert.equal(await checks(), count + 1, "Return still held down");
			await page.send("Input.dispatchKeyEvent", { ...held, type: "keyUp", text: undefined });
			await enter(page);
			assert.equal(await checks(), count + 2, "pressed afresh");
		}),
	);
	await t.test("Stop writing in Review", (each) =>
		withWindow(each, "set=small", async (page) => {
			await holdReturnClock(page);
			await openQuestion(page);
			await page.evaluate("(() => { window.__starts = 0; tutor.stopReview = () => Promise.resolve(); tutor.startReview = () => { __starts += 1; return new Promise((done) => { window.__failed = () => done({ shown: 'problem', message: 'Claude is busy.' }); }); }; })()");
			await page.click(q('[aria-label="End review"]'));
			const [start, stop, again] = [byText(".review-screen .big-button", "Start review"), q(".stop-writing"), byText(".review-screen .big-button", "Try again")];
			const starts = (): Promise<number> => page.evaluate("__starts");
			await page.waitFor(`${start} !== undefined`);
			await pressByKey(page, start);
			await page.waitFor(`${stop} !== null`);
			await pressByKey(page, stop);
			assert.equal(await page.evaluate(cursorOn(start)), true);
			await enter(page);
			assert.equal(await starts(), 1, "a second Return on Stop writing starts no review");
			await returnTimePasses(page);
			await enter(page);
			assert.equal(await starts(), 2, "a Return later on does");
			await page.waitFor(`${stop} !== null`);
			await page.evaluate(`${stop}.focus()`);
			await page.evaluate("__failed()");
			await page.waitFor(cursorOn(again));
			await enter(page);
			assert.equal(await starts(), 2, "nor does one that comes as the writing fails");
			await returnTimePasses(page);
			await enter(page);
			assert.equal(await starts(), 3);
		}),
	);
	await t.test("the Stop of an answer", (each) =>
		withWindow(each, "set=small&replies=2", async (page) => {
			await holdReturnClock(page);
			await page.evaluate("(() => { const ask = tutor.ask; tutor.ask = async (...asked) => { const due = new Promise((done) => { window.__answer = done; }); const view = await ask(...asked); await due; return view; }; })()");
			await openChat(page, 2);
			await page.click(questionBox);
			await page.type("What is base flow?");
			await enter(page);
			await page.waitFor(q(".composer .stop-answer"));
			await page.type("How is it measured?");
			await page.evaluate(`${q(".composer .stop-answer")}.focus()`);
			await page.evaluate("window.__answer()");
			await page.waitFor(`${q(".composer .stop-answer")} === null`);
			assert.equal(await page.evaluate(cursorOn(questionBox)), true);
			await enter(page);
			const asks = "__harness.calls.filter((each) => each.call === 'ask').length";
			assert.deepEqual([await page.evaluate(asks), await page.evaluate(`${questionBox}.value`)], [1, "How is it measured?"]);
			await page.type(" Now");
			await enter(page);
			assert.equal(await page.evaluate(asks), 2, "a Return after typing counts at once");
		}),
	);
});

test("Stop counts a press right after Return, right after a click on another part of Send, and on the same spot once a double click is over; pressed twice it stops once, does not send again and keeps the cursor in the message box", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2&askDelay=60000", async (page) => {
		const [send, stop] = [q(".composer .send"), q(".composer .stop-answer")];
		const stops = (): Promise<number> => page.evaluate("__harness.calls.filter((each) => each.call === 'stopAsk').length");
		const asks = (): Promise<number> => page.evaluate("__harness.calls.filter((each) => each.call === 'ask').length");
		const isBack = `${send} !== null && ${questionBox}.value === "What is base flow?"`;
		await openChat(page, 2);
		await page.click(questionBox);
		await page.type("What is base flow?");
		const { x, y } = await page.centreOf(send);

		const isAsking = `${stop} !== null`;
		let at = Date.now() / 1000;
		const pressAfter = async (seconds: number, left = x, clickCount = 1): Promise<void> => {
			at += seconds;
			await pressStamped(page, left, y, at, clickCount);
		};

		await page.key("Enter", "Enter", 13);
		await page.waitFor(isAsking);
		await pressAfter(0);
		await page.waitFor(isBack);
		assert.equal(await stops(), 1, "after Return");

		await pressAfter(0.8);
		await page.waitFor(isAsking);
		await pressAfter(0.15, x - 11);
		await page.waitFor(isBack);
		assert.equal(await stops(), 2, "a press elsewhere on the button is a press of its own");

		await pressAfter(0.8);
		await page.waitFor(isAsking);
		await pressAfter(0.8);
		await page.waitFor(isBack);
		await pressAfter(0.15);
		assert.deepEqual([await stops(), await asks()], [3, 3], "a second press on Stop does not send the question again");
		assert.equal(await page.evaluate(isBack), true);

		await page.evaluate("void (tutor.stopAsk = () => Promise.resolve())");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(isAsking);
		await pressAfter(0.8);
		assert.equal(await page.evaluate<boolean>(`${stop}.disabled`), true, "stopping takes a while");
		await pressAfter(0.15, x, 2);
		assert.equal(await page.evaluate<boolean>(cursorOn(questionBox)), true, "a double click on Stop leaves the cursor in the message box");
	}),
);

test("presses on Stop that follow each other fast stop the answer once 0.7 seconds have gone by since Send, although the browser counts them all as one run, and do not send the question again", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2&askDelay=60000", async (page) => {
		const calls = (call: string): Promise<number> => page.evaluate(`__harness.calls.filter((each) => each.call === ${JSON.stringify(call)}).length`);
		await openChat(page, 2);
		await page.click(questionBox);
		await page.type("What is base flow?");
		const { x, y } = await page.centreOf(q(".composer .send"));
		const began = Date.now() / 1000;
		const stops: number[] = [];
		for (const [after, clickCount] of [[0, 1], [580, 1], [950, 2], [1320, 3], [1690, 4]] as const) {
			await pressStamped(page, x, y, began + after / 1000, clickCount);
			stops.push(await calls("stopAsk"));
			await page.waitFor(`${q(stops.at(-1) === 0 ? ".composer .stop-answer" : ".composer .send")} !== null`);
		}
		assert.deepEqual(stops, [0, 0, 1, 1, 1]);
		assert.equal(await calls("ask"), 1);
		assert.deepEqual(await page.evaluate(`[${questionBox}.value, ${cursorOn(questionBox)}]`), ["What is base flow?", true]);
	}),
);

test("each of several quick presses on the × of a picked file removes one file, also when the next file's × has slid under the pointer", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const picked = (): Promise<number> => page.evaluate<number>("document.querySelectorAll('.composer .aim').length");
		await openHydrology(page);
		await page.click(q("[aria-label='Add or choose files']"));
		await page.click(byText(".plus .menu-item", "Ask about specific files"));
		for (const file of ["01", "02", "03"]) {
			await page.click(byText(".plus .files .menu-item", `hydrology-week-${file}.pdf`));
		}
		await pressEsc(page);
		await page.waitFor(`${q(".menu")} === null && document.querySelectorAll('.composer .aim').length === 3`);
		const { x, y } = await page.centreOf(q(".aim-x"));
		const left: number[] = [];
		for (const clickCount of [1, 2, 3]) {
			await page.pressAt(x, y, clickCount);
			left.push(await picked());
		}
		assert.deepEqual(left, [2, 1, 0]);
	}),
);

test("the class list hides from a button in its own corner, which goes along with its slide to just right of the window's own buttons, keeps the cursor and brings the list back from there", { skip }, async (t: TestContext) => {
	for (const [size, list] of [[{ width: 1280, height: 860 }, 264], [smallest, 220]] as const) {
		await withWindow(
			t,
			`set=small&replies=3&sidebar=${String(list)}`,
			async (page) => {
				const button = q("[aria-label='Show or hide sidebar']");
				const seen = `(() => {
					const box = (selector) => { const e = document.querySelector(selector); if (e === null || e.getClientRects().length === 0) return null; const { left, right, top, width, height } = e.getBoundingClientRect(); return { left, right, top, width, height }; };
					const lastDragAreaAt = ${lastDragAreaAt};
					const { left, right, top, width, height } = box("[aria-label='Show or hide sidebar']");
					const around = [[left - 2, 24], [right + 2, 24], [left + 14, 5], [left + 14, 43]];
					return {
						button: [left, top, width, height],
						buttons: document.querySelectorAll("[aria-label='Show or hide sidebar']").length,
						pressed: [document.elementFromPoint(left + 14, 24), lastDragAreaAt(left + 14, 24)].every((each) => each?.closest("button") === ${button}),
						movesTheWindow: around.every(([x, y]) => getComputedStyle(lastDragAreaAt(x, y) ?? document.body).webkitAppRegion === "drag"),
						list: box(".sidebar")?.right ?? 0,
						shape: box(".head .swatch")?.left ?? null,
						title: document.querySelector(".crumb").textContent,
						newChat: box(".head [aria-label='New chat']")?.right ?? null,
					};
				})()`;
				const chat = "What is base flow (Hydrology 1)?";
				const shown = { button: [list - 40, 10, 28, 28], buttons: 1, pressed: true, movesTheWindow: true, list, shape: null, title: chat, newChat: null };
				const hidden = { button: [82, 10, 28, 28], buttons: 1, pressed: true, movesTheWindow: true, list: 0, shape: 120, title: `Hydrology/${chat}`, newChat: size.width - 12 };
				const settles = async (listed: boolean): Promise<void> => {
					await page.waitFor(`${q(".sidebar")}.getClientRects().length === ${listed ? "1" : "0"} && ${sidebarsRest}`);
				};
				await openChat(page, 3);
				await scrollChatTo(page, 0);
				assert.deepEqual(await page.evaluate(seen), shown);

				await page.evaluate(`${button}.focus()`);
				for (const ends of [hidden, shown]) {
					const along = await page.evaluate<{ button: number[]; list: number }[]>(
						`(() => { ${button}.click(); const slides = document.querySelector(".app").getAnimations(); return [20, 65, 130].map((at) => { slides.forEach((slide) => { slide.currentTime = at; }); return ${seen}; }); })()`,
					);
					assert.ok(along.every(({ button: [left = 0], list: edge }) => edge > 0 && edge < list && Math.abs(left - Math.max(82, edge - 40)) < 0.1), `the button goes along with the list's edge: ${JSON.stringify(along)}`);
					await settles(ends === shown);
					assert.deepEqual(await page.evaluate(seen), ends);
					assert.equal(await page.evaluate(cursorOn(button)), true, "a second press brings the list back");
				}

				await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
				await press(page, "Enter", "Enter", "\r");
				assert.deepEqual(await page.evaluate(seen), hidden, "with less motion it is there at once");
				await page.key("Tab", "Tab", 9);
				assert.equal(await page.evaluate(cursorOn(q(".head button.chat-name"))), true, "Tab passes over the hidden list");
				await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('toggle-sidebar'); })");
				assert.deepEqual(await page.evaluate(seen), shown, "the menu brings it back too");
				const overThePage = `(() => { const all = new CSSStyleSheet(); all.replaceSync("*, ::before, ::after { pointer-events: auto !important; }"); document.adoptedStyleSheets = [all]; const top = document.elementFromPoint(${String(list + 20)}, 60); document.adoptedStyleSheets = []; return top.closest("button") === ${button}; })()`;
				assert.equal(await page.evaluate(overThePage), true, "the button's hint lies over the page beside the list");
			},
			size,
		);
	}
	await withWindow(t, "set=small&hidden=1", async (page) => {
		await page.waitFor(q(".home"));
		const start = `[${q(".app")}.dataset.sidebar, ${q("[aria-label='Show or hide sidebar']")}.getBoundingClientRect().left, ${q(".head")}.textContent, ${q(".head")}.querySelectorAll("button").length]`;
		assert.deepEqual(await page.evaluate(start), ["closed", 82, "", 0], "a list hidden when Fathom was closed is hidden at the start, and on Home the bar is empty but for the button");
	});
});

test("an update with 80 replies is timed (measurement only, no threshold)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=80", async (page) => {
		await openChat(page, 80);
		await page.wait(300);
		const times: number[] = [];
		for (let i = 0; i < 15; i++) {
			times.push(await page.tick());
		}
		times.sort((a, b) => a - b);
		const median = Math.round((times[7] ?? 0) * 10) / 10;
		t.diagnostic(`median time per unrelated update with 80 replies: ${String(median)} ms (min ${String(Math.round((times[0] ?? 0) * 10) / 10)}, max ${String(Math.round((times[14] ?? 0) * 10) / 10)}); measured in headless Chrome, not a pass or fail`);
		assert.ok(Number.isFinite(median));
	}),
);

const textOf = (page: WindowPage, selector: string): Promise<string | null> => page.evaluate<string | null>(`${q(selector)}?.textContent ?? null`);
const signInCalls = (page: WindowPage): Promise<string[]> =>
	page.evaluate<string[]>("__harness.calls.map((each) => each.call).filter((call) => ['signIn', 'signInAgain', 'cancelSignIn'].includes(call))");

test("sign-in to Claude (issue #418's plan): on the real page, signed out leads through Sign in, Open the page again and Cancel, then a finished sign-in shows Claude ready", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=1&claude=signed-out", async (page) => {
		await page.waitFor(`${q(".claude-foot.signed-out")} !== null`);
		assert.equal(await textOf(page, ".banner.sign-in p"), "Fathom can’t answer yet: Claude isn’t signed in on this Mac.");
		await page.click(byText(".banner.sign-in button", "Sign in to Claude"));
		await page.waitFor(`${q(".banner.sign-in.signing-in")} !== null`);
		assert.equal(await textOf(page, ".claude-foot"), "Signing in…");
		await page.click(byText(".banner.sign-in button", "Open the page again"));
		await page.click(byText(".banner.sign-in button", "Cancel"));
		await page.waitFor(`${q(".claude-foot.signed-out")} !== null`);
		assert.deepEqual(await signInCalls(page), ["signIn", "signInAgain", "cancelSignIn"]);

		await page.click(byText(".claude-foot button", "Sign in"));
		await page.waitFor(`${q(".banner.sign-in.signing-in")} !== null`);
		await page.evaluate("__harness.finishSignIn('signed-in')");
		await page.waitFor(`${q(".claude-foot.ready")} !== null`);
		assert.equal(await textOf(page, ".toast-text"), "Signed in to Claude. Fathom is ready to answer.");
		assert.equal(await textOf(page, ".claude-foot"), "Claude readyyou@example.com");
		assert.equal(await page.evaluate<boolean>(`${q(".banner.sign-in")} === null`), true);
	}),
);

test("class names typed one after another while the library is busy are asked for one by one, not joined, also when + is pressed between them", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate("window.__names = []; tutor.addClass = (name) => { __names.push(name); return new Promise(() => undefined); }");
		const plus = q("[aria-label='New class']");
		const send = async (name: string): Promise<void> => {
			await page.type(name);
			await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
			await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
		};
		await page.click(plus);
		await send("Biology");
		await send("Physics");
		await page.click(plus);
		await send("Chemistry");
		assert.deepEqual(await page.evaluate("__names"), ["Biology", "Physics", "Chemistry"]);
	}),
);

test("a long question that fails goes back in the message box with the reason, and the Sign in to Claude button when signed out, on screen above it", { skip }, async (t: TestContext) => {
	const hidden: string[] = [];
	for (const size of [{ width: 1100, height: 720 }, { width: 760, height: 520 }]) {
		for (const [failure, shown] of [["busy", ".replies .state-error"], ["signed out", ".claude-needed .primary-small"], ["busy in Guide me", ".guide .failed"]] as const) {
			await withWindow(
				t,
				`set=small&replies=6&askDelay=20${failure === "signed out" ? "&askSignedOut=1" : ""}`,
				async (page) => {
					if (failure === "busy") {
						await page.evaluate(`tutor.ask = () => Promise.resolve({ shown: "problem", message: "Claude is busy. Ask again in a minute." })`);
					}
					await openChat(page, 6);
					if (failure === "busy in Guide me") {
						await page.evaluate(`tutor.guide = () => Promise.resolve({ shown: "problem", message: "Claude is busy. Ask again in a minute." })`);
						await page.click(q(".mode-button"));
						await page.click(byText(".menu-item", "Guide me"));
					}
					const question = "What drives base flow in late summer? ".repeat(24).trim();
					await page.click(q("textarea[name=question]"));
					await page.type(question);
					await page.key("Enter", "Enter", 13);
					await page.waitFor(q(shown));
					assert.equal(await page.evaluate<string>(`${q("textarea[name=question]")}.value`), question);
					const place = await page.evaluate<{ top: number; bottom: number; above: number; below: number }>(`(() => { const e = ${q(shown)}.getBoundingClientRect(); return { top: e.top, bottom: e.bottom, above: ${q("#scroll")}.getBoundingClientRect().top, below: ${q(".composer .box")}.getBoundingClientRect().top }; })()`);
					if (place.above - place.top >= 1 || place.bottom - place.below >= 1) hidden.push(`${failure} at ${String(size.width)}x${String(size.height)}: ${JSON.stringify(place)}`);
					if (failure !== "signed out" && !(await page.evaluate<boolean>(inChat(q(".replies > li:last-child .again-button"))))) hidden.push(`Ask again, ${failure} at ${String(size.width)}x${String(size.height)}`);
				},
				size,
			);
		}
	}
	assert.deepEqual(hidden, [], "the reason and the button are inside the visible chat");
});

test("on the real page, a question Fathom was closed on is back in the message box at the start, with a plain line above it, and is sent only by Enter", { skip }, async (t: TestContext) => {
	const question = "How is base flow measured in late summer? ".repeat(20).trim();
	const kept = (conversation: number | null): string => `set=small&replies=6&kept=${encodeURIComponent(JSON.stringify({ className: "Hydrology", conversation, question, mode: "answer", files: [] }))}`;
	const lineOnScreen = `${q(".replies .note")} !== null && ${inChat(q(".replies .note"))}`;
	const size = { width: 760, height: 520 };
	await withWindow(
		t,
		kept(3),
		async (page) => {
			await page.waitFor("document.querySelectorAll('.replies > li').length === 7");
			await page.waitFor(lineOnScreen);
		},
		size,
	);
	await withWindow(
		t,
		kept(null),
		async (page) => {
			const asked = "__harness.calls.filter((each) => each.call === 'ask').map((each) => each.args.slice(0, 3))";
			await page.waitFor(`${q("textarea[name=question]")}?.value === ${JSON.stringify(question)}`);
			assert.equal(await textOf(page, ".replies .note"), "Fathom closed before this was answered. It is back in the message box, ready to send again.");
			await page.waitFor(lineOnScreen);
			assert.deepEqual(await page.evaluate<unknown[][]>(asked), []);
			await page.key("Enter", "Enter", 13);
			await page.waitFor(`${q(".replies .note")} === null && document.querySelectorAll('.replies > li .answer').length > 0`);
			assert.deepEqual(await page.evaluate<unknown[][]>(asked), [["Hydrology", question, null]]);
			assert.deepEqual(await page.evaluate<unknown[]>("__harness.calls.filter((each) => each.call === 'keepQuestion').map((each) => each.args[0]?.question ?? null)"), [question, null]);
		},
		size,
	);
});

test("on the real page, the line about a question Fathom was closed on goes when its words are typed over, its card comes, and the new words and the cursor stay in the box", { skip }, (t: TestContext) => {
	const kept = { className: "Hydrology", conversation: null, question: "What is base flow?", mode: "answer", files: [] };
	return withWindow(t, `set=small&kept=${encodeURIComponent(JSON.stringify(kept))}`, async (page) => {
		await page.waitFor(`${q(".replies .note")} !== null`);
		await page.evaluate(`${q("textarea[name=question]")}.select()`);
		await page.type("How do dams work?");
		await page.waitFor(`${q(".replies .note")} === null && ${q(".failed-acts")} !== null`);
		assert.deepEqual(await page.evaluate<unknown>(`(() => { const box = ${q("textarea[name=question]")}; return [box.value, box === document.activeElement, box.selectionStart]; })()`), ["How do dams work?", true, 17]);
		assert.deepEqual(await page.evaluate<unknown[]>("__harness.calls.filter((each) => each.call === 'keepQuestion').map((each) => each.args[0]?.question ?? null)"), ["What is base flow?", "What is base flow?"]);
	});
});

test("on the real page, a question Fathom was closed on that was then edited in the box is on its card after the next restart, and the edited words are in the box", { skip }, async (t: TestContext) => {
	const box = q("textarea[name=question]");
	const kept = { className: "Hydrology", conversation: null, question: "What is base flow?", mode: "answer", files: [] };
	const last = (call: string): string => `__harness.calls.findLast((each) => each.call === ${JSON.stringify(call)}).args[0]`;
	const start = (question: unknown, drafts: unknown): string => `set=small&kept=${encodeURIComponent(JSON.stringify(question))}&drafts=${encodeURIComponent(JSON.stringify(drafts))}`;
	const left = await withWindow(t, start(kept, {}), async (page) => {
		await page.waitFor(`${q(".replies .note")} !== null`);
		await page.evaluate(`(() => { ${box}.focus(); ${box}.setSelectionRange(17, 17); })()`);
		await page.type(" in winter");
		return page.evaluate<{ question: unknown; drafts: unknown }>(`({ question: ${last("keepQuestion")}, drafts: ${last("keepDrafts")} })`);
	});
	await withWindow(t, start(left.question, left.drafts), async (page) => {
		await page.waitFor(`${byText(".draft-row", "What is base flow?")}?.textContent.includes("Not answered")`);
		await page.click(byText(".draft-row", "What is base flow?"));
		await page.waitFor(`${q(".failed-acts")} !== null`);
		assert.deepEqual(await page.evaluate(`[${box}.value, ${q(".replies .note")} === null, [...document.querySelectorAll(".replies .question")].map((each) => each.textContent)]`), ["What is base flow in winter?", true, ["What is base flow?"]]);
	});
});

test("on the real page, a chat that opens shows the start of its last answer, also while a question that came back waits in the message box of another class (issue 1145)", { skip }, async (t: TestContext) => {
	const kept = { className: "Cell Biology", conversation: null, question: "What is a cell wall?", mode: "answer", files: [] };
	const top = `${q(".replies > li:last-child")}.getBoundingClientRect().top - ${q("#scroll")}.getBoundingClientRect().top`;
	const tops: number[] = [];
	for (const query of ["set=small", `set=small&kept=${encodeURIComponent(JSON.stringify(kept))}`]) {
		await withWindow(
			t,
			query,
			async (page) => {
				if (query !== "set=small") {
					await page.waitFor(`${q("textarea[name=question]")}?.value === ${JSON.stringify(kept.question)}`);
				}
				await openHydrology(page);
				await page.evaluate(`${byText(".chat-row", "What is base flow")}.click()`);
				await page.waitFor(`${q(".replies > li .answer")} !== null`);
				await page.wait(400);
				tops.push(await page.evaluate<number>(top));
			},
			{ width: 700, height: 420 },
		);
	}
	assert.equal(tops[1], tops[0], JSON.stringify(tops));
});

test("on the real page, two questions that failed in two new chats are both back after a quit: the last in the message box, the first on a card in its own chat, neither is sent, and typing over the last one leaves both on their cards at the next start (issue 1145)", { skip }, async (t: TestContext) => {
	const box = q("textarea[name=question]");
	const last = (call: string): string => `__harness.calls.findLast((each) => each.call === ${JSON.stringify(call)}).args[0]`;
	const start = (question: unknown, drafts: unknown): string => `set=small&kept=${encodeURIComponent(JSON.stringify(question))}&drafts=${encodeURIComponent(JSON.stringify(drafts))}`;
	const [first, second] = ["What feeds a spring?", "How deep is a well?"];
	const left = await withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.evaluate('tutor.ask = () => Promise.resolve({ shown: "problem", message: "Claude can\u2019t be reached." })');
		for (const question of [first, second]) {
			await page.click(newChat);
			await page.waitFor(`${q(".begin")} !== null && ${box}.value === ""`);
			await page.click(box);
			await page.type(question);
			await enter(page);
			await page.waitFor(`${q(".failed-acts")} !== null && ${box}.value === ${JSON.stringify(question)}`);
		}
		return page.evaluate<{ question: unknown; drafts: unknown }>(`({ question: ${last("keepQuestion")}, drafts: ${last("keepDrafts")} })`);
	});
	await withWindow(t, start(left.question, left.drafts), async (page) => {
		await page.waitFor(`${q(".replies .note")} !== null`);
		assert.equal(await textOf(page, ".replies .note"), "This question was not answered. It is back in the message box, ready to send again.");
		assert.deepEqual(await page.evaluate(`[${box}.value, ${q(".failed-acts")} === null, [...document.querySelectorAll(".draft-row")].map((row) => row.textContent)]`), [second, true, [second, `${first}Not answered`]]);
		await page.click(byText(".draft-row", first));
		await page.waitFor(`${q(".failed-acts")} !== null`);
		const card = await page.evaluate<string>(`${q(".replies > li:last-child")}.textContent`);
		assert.ok(card.includes(first) && card.includes("This question was not answered. Press Ask again to send it."), card);
		assert.equal(await page.evaluate("__harness.calls.filter((each) => each.call === 'ask').length"), 0);
	});
	const typedOver = await withWindow(t, start(left.question, left.drafts), async (page) => {
		await page.waitFor(`${q(".replies .note")} !== null`);
		await page.evaluate(`${box}.select()`);
		await page.type("Define porosity");
		await page.waitFor(`${q(".replies .note")} === null && ${q(".failed-acts")} !== null`);
		return page.evaluate<{ question: unknown; drafts: unknown }>(`({ question: ${last("keepQuestion")}, drafts: ${last("keepDrafts")} })`);
	});
	await withWindow(t, start(typedOver.question, typedOver.drafts), async (page) => {
		await page.waitFor(`${q(".draft-row")} !== null`);
		await page.click(byText(".class-toggle", "Hydrology"));
		await page.waitFor(`document.querySelectorAll(".draft-row").length === 2 && ${box}?.value === "Define porosity"`);
		assert.deepEqual(await page.evaluate(`[...document.querySelectorAll(".draft-row")].map((row) => row.textContent)`), [`${second}Not answered`, `${first}Not answered`]);
	});
});

test("on the real page, a question Fathom was closed on is on a card in sight in its long chat, above other words; with files picked for those they are on a new chat, and Open on the notice leads to the card", { skip }, async (t: TestContext) => {
	const box = q("textarea[name=question]");
	for (const mode of ["answer", "practice"]) {
		const kept = { className: "Hydrology", conversation: 3, question: "And downstream?", mode, files: [] };
		const start = (words: unknown): string => `set=small&replies=12&kept=${encodeURIComponent(JSON.stringify(kept))}&drafts=${encodeURIComponent(JSON.stringify({ Hydrology: words }))}`;
		const cardInSight = async (page: WindowPage): Promise<void> => {
			await page.waitFor("document.querySelectorAll('.replies > li').length === 13");
			await page.wait(300);
			assert.deepEqual(await page.evaluate(`(() => { const card = [...document.querySelectorAll(".replies > li")].at(-1); const again = card.querySelector(".again-button").getBoundingClientRect(); return [card.querySelector(".question").textContent, again.top >= ${q("#scroll")}.getBoundingClientRect().top, again.bottom <= ${q(".composer .box")}.getBoundingClientRect().top, ${box}.value, ${q(".toast-text")}?.textContent ?? null]; })()`), ["And downstream?", true, true, "And why four?", null]);
		};
		await withWindow(t, start("And why four?"), cardInSight);
		await withWindow(t, start({ words: "And why four?", files: ["d-hyd-0"] }), async (page) => {
			await page.waitFor(`${q(".toast-open")} !== null`);
			await page.wait(5_500);
			assert.deepEqual(await page.evaluate(`[${box}.value, document.querySelectorAll(".replies > li").length, ${q(".aim")}?.textContent]`), ["And why four?", 0, "hydrology-week-01.pdf"]);
			await page.click(q(".toast-open"));
			await cardInSight(page);
			assert.equal(await page.evaluate(`${q(".aim")} === null`), true);
		});
	}
});

test("on the real page, the files picked for an unsent question are back beside its words after a quit, and Enter asks about those files only", { skip }, async (t: TestContext) => {
	const box = q("textarea[name=question]");
	const kept = await withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.click(q(".plus-button"));
		await page.click(byText(".plus .menu-item", "Ask about specific files"));
		await page.click(byText(".plus .menu-item", "hydrology-week-01.pdf"));
		await page.click(box);
		await page.type("What feeds a spring?");
		return page.evaluate<unknown>("__harness.calls.findLast((each) => each.call === 'keepDrafts').args[0]");
	});
	await withWindow(t, `set=small&drafts=${encodeURIComponent(JSON.stringify(kept))}`, async (page) => {
		await openHydrology(page);
		await page.waitFor(`${q(".aim")} !== null`);
		assert.equal(await textOf(page, ".aim"), "hydrology-week-01.pdf");
		assert.equal(await page.evaluate(`${box}.value`), "What feeds a spring?");
		await page.click(box);
		await page.key("Enter", "Enter", 13);
		await page.waitFor("__harness.calls.some((each) => each.call === 'ask')");
		assert.deepEqual(await page.evaluate("__harness.calls.find((each) => each.call === 'ask').args.at(-1)"), ["d-hyd-0"]);
	});
});

test("on the real page, a Guide me under way is put aside in its chat after a quit, with the try half typed in it and the files picked for its question", { skip }, async (t: TestContext) => {
	const box = q("textarea[name=question]");
	const kept = await withWindow(t, "set=small", async (page) => {
		await page.evaluate("tutor.guide = (className) => Promise.resolve({ shown: 'hint', className, notice: null, hint: 'Reread the page.', citations: [], question: 'What feeds it?', choices: ['Groundwater', 'Rain'] })");
		await openHydrology(page);
		await page.click(q(".plus-button"));
		await page.click(byText(".plus .menu-item", "Ask about specific files"));
		await page.click(byText(".plus .menu-item", "hydrology-week-01.pdf"));
		await page.click(q(".mode-button"));
		await page.click(byText(".mode-menu .menu-item", "Guide me"));
		await page.click(box);
		await page.type("What is base flow?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".choice"));
		await page.click(box);
		await page.type("Water seeps");
		return page.evaluate<unknown>("__harness.calls.findLast((each) => each.call === 'keepDrafts').args[0]");
	});
	await withWindow(t, `set=small&drafts=${encodeURIComponent(JSON.stringify(kept))}`, async (page) => {
		await openHydrology(page);
		const row = q(".draft-row");
		await page.waitFor(`${row} !== null`);
		assert.deepEqual(await page.evaluate(`[${q(".guide-card")} === null, ${box}.value]`), [true, ""]);
		await page.click(row);
		await page.waitFor(`${q(".guide-card .choice")} !== null`);
		assert.equal(await page.evaluate(`${box}.value`), "Water seeps");
		await page.evaluate("tutor.guide = (...sent) => { window.__guide = sent; return new Promise(() => undefined); }");
		await page.click(box);
		await page.key("Enter", "Enter", 13);
		await page.waitFor("window.__guide !== undefined");
		assert.deepEqual(await page.evaluate("(() => { const [, question, , turns, files] = __guide; return [question, turns.map((each) => each.said), files]; })()"), ["What is base flow?", ["Water seeps"], ["d-hyd-0"]]);
	});
});

test("on the real page, a question Fathom was closed on in a class with no files left shows its line and an Add files button inside the small window", { skip }, (t: TestContext) => {
	const kept = { className: "Medieval Trade", conversation: null, question: "Why did the Hanseatic League decline?", mode: "answer", files: [] };
	return withWindow(
		t,
		`set=small&kept=${encodeURIComponent(JSON.stringify(kept))}`,
		async (page) => {
			await page.waitFor(`${q(".replies .add-files")} !== null`);
			assert.equal(await textOf(page, ".replies .note"), "Fathom closed before this was answered. Once this class has a file, you can send it again.");
			const hidden = await page.evaluate<string[]>(`(() => { const chat = ${q("#scroll")}.getBoundingClientRect(); return [".replies .question", ".replies .note", ".replies h2", ".replies .empty-lead", ".replies .add-files"].filter((each) => { const at = document.querySelector(each).getBoundingClientRect(); return at.top < chat.top || at.bottom > chat.bottom; }); })()`);
			assert.deepEqual(hidden, []);
			assert.equal(await page.evaluate(`${q(".composer")} === null`), true, "a class with no files has no message box");
			await page.click(q(".replies .add-files"));
			await page.waitFor("__harness.calls.some((each) => each.call === 'chooseFiles')");
		},
		{ width: 760, height: 520 },
	);
});

test("sign-in to Claude (issue #418's plan): on the real page, a question that fails because Claude is signed out offers Sign in to Claude, then Ask again sends it once more", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=1&claude=ready&askSignedOut=1&askDelay=20", async (page) => {
		await openHydrology(page);
		await page.click(q("textarea[name=question]"));
		await page.type("How is base flow measured?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(`${q(".claude-needed")} !== null`);
		assert.equal(await textOf(page, ".claude-needed p"), "Fathom couldn’t answer: Claude isn’t signed in on this Mac, or its sign-in has expired.");
		assert.equal(await textOf(page, ".claude-foot"), "Not signed inSign in");
		await page.click(byText(".claude-needed button", "Sign in to Claude"));
		await page.waitFor(`${byText(".claude-needed button", "Signing in")}?.disabled === true`);
		await page.evaluate("__harness.finishSignIn('signed-in')");
		await page.waitFor(`${byText(".claude-needed button", "Ask again")} !== undefined`);
		await page.click(byText(".claude-needed button", "Ask again"));
		await page.waitFor(`${q(".claude-needed")} === null && document.querySelectorAll('.replies > li .answer').length > 0`);
		const asked = await page.evaluate<unknown[][]>("__harness.calls.filter((each) => each.call === 'ask').map((each) => each.args.slice(0, 2))");
		assert.deepEqual(asked, [
			["Hydrology", "How is base flow measured?"],
			["Hydrology", "How is base flow measured?"],
		]);
	}),
);

const edgeChip = "window.__edgeChip";
const pickEdgeChip = `${edgeChip} = [...document.querySelectorAll('#conversation .cite-wrap')].sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0]`;
const conversationArea = `(() => { const s = ${q("#conversation .scroll")}; const r = s.getBoundingClientRect(); return { left: r.left, visibleRight: r.left + s.clientLeft + s.clientWidth, scrollLeft: s.scrollLeft, scrollTop: s.scrollTop, roomBelow: s.scrollHeight - s.clientHeight - s.scrollTop }; })()`;

const pauseBetweenSwipes = 1_000;
const mostUprightSwipes = 8;

async function swipeSidewaysThenUpright(t: TestContext, page: WindowPage, from: { x: number; y: number }, area: { scrollTop: number; roomBelow: number }): Promise<void> {
	const seen = "JSON.stringify(__wheels.map(({ deltaX, deltaY, target, defaultPrevented }) => ({ deltaX, deltaY, on: target.className, defaultPrevented })))";
	await page.evaluate("window.__wheels = []; addEventListener('wheel', (event) => { __wheels.push(event); }, { capture: true, passive: true })");
	await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...from, deltaX: 200, deltaY: 0 });
	await page.waitFor("__wheels.some(({ deltaX }) => deltaX > 0)");
	for (let swipe = 1; swipe <= mostUprightSwipes; swipe += 1) {
		await page.wait(pauseBetweenSwipes);
		const elsewhere = { x: from.x + (swipe % 2 === 1 ? 30 : -30), y: from.y };
		await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...elsewhere });
		await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...elsewhere, deltaX: 0, deltaY: area.roomBelow > 0 ? 200 : -200 });
		if (await page.waitUntil(`${q("#conversation .scroll")}.scrollTop !== ${String(area.scrollTop)}`, 2_000)) {
			assert.equal(await page.evaluate<boolean>("__wheels.some(({ defaultPrevented }) => defaultPrevented)"), false, `the window itself stopped a turn of the wheel: ${await page.evaluate<string>(seen)}`);
			if (swipe > 1) t.diagnostic(`Chrome lost ${String(swipe - 1)} upright turns of the wheel before one moved the conversation`);
			return;
		}
	}
	assert.fail(`${String(mostUprightSwipes)} upright swipes left the conversation at ${String(area.scrollTop)}, with ${String(area.roomBelow)} below; the page saw ${await page.evaluate<string>(seen)}`);
}

test("hidden source previews (goal): in a narrow window and beside an open source, a sideways swipe leaves the Ask conversation in place, and a preview shown at its right edge appears whole", { skip }, async (t: TestContext) => {
	const layouts = [
		{ name: "800x700 window", size: { width: 800, height: 700 }, arrange: (page: WindowPage) => openChat(page) },
		{ name: "1040x1024 window with a source open", size: { width: 1040, height: 1024 }, arrange: openCitation },
	];
	for (const layout of layouts) {
		await withWindow(
			t,
			"set=big&replies=12",
			async (page) => {
				await layout.arrange(page);
				await page.waitFor(sidebarsRest);
				await page.evaluate(`${pickEdgeChip}; ${edgeChip}.scrollIntoView({ block: "center" })`);
				const area = await page.evaluate<{ left: number; visibleRight: number; scrollLeft: number; scrollTop: number; roomBelow: number }>(conversationArea);
				const reach = await page.evaluate<number>(`(() => { const chip = ${edgeChip}.getBoundingClientRect(); return (chip.left + chip.right + parseFloat(getComputedStyle(${edgeChip}.querySelector('.preview')).width)) / 2; })()`);
				assert.ok(reach > area.visibleRight, `${layout.name}: a preview in the middle under its source button would reach past the conversation's right edge (${String(reach)} past ${String(area.visibleRight)}), the case this check covers`);

				const middle = { x: (area.left + area.visibleRight) / 2, y: layout.size.height / 2 };
				await swipeSidewaysThenUpright(t, page, middle, area);
				assert.equal(await page.evaluate<number>(`${q("#conversation .scroll")}.scrollLeft`), 0, `${layout.name}: the sideways swipe left the conversation in place, and the swipe after it scrolled it up or down`);

				await page.evaluate(`${edgeChip}.scrollIntoView({ block: "center" })`);
				const chip = await page.centreOf(`${edgeChip}.querySelector('.cite')`);
				await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...chip });
				await page.waitFor(`getComputedStyle(${edgeChip}.querySelector('.preview')).visibility === 'visible'`);
				await page.evaluate(`Promise.all(${edgeChip}.querySelector('.preview').getAnimations().map((a) => a.finished)).then(() => true)`);
				const shown = await page.evaluate<{ left: number; right: number; where: string }>(`(() => { const p = ${edgeChip}.querySelector('.preview'); const r = p.getBoundingClientRect(); return { left: r.left, right: r.right, where: p.querySelector('.preview-where').textContent }; })()`);
				const visible = await page.evaluate<{ left: number; visibleRight: number }>(conversationArea);
				assert.ok(shown.where.length > 0, `${layout.name}: the shown preview names its source`);
				assert.ok(shown.left >= visible.left && shown.right <= visible.visibleRight, `${layout.name}: the shown preview (${String(shown.left)} to ${String(shown.right)}) sits whole inside the conversation's visible width (${String(visible.left)} to ${String(visible.visibleRight)})`);
			},
			layout.size,
		);
	}
});

const cursorWords = (page: WindowPage): Promise<string> => page.evaluate<string>("document.activeElement === document.body ? 'nowhere' : (document.activeElement.innerText || document.activeElement.name || '').split('\\n')[0].trim()");
const pressEnter = (page: WindowPage): Promise<void> => press(page, "Enter", "Enter", "\r");
const signInRuns = `${q(".banner.sign-in.signing-in")} !== null`;
const signedIn = `${q(".toast-text")}?.textContent.startsWith("Signed in to Claude") === true`;
const signInTo = async (page: WindowPage, end: string): Promise<void> => {
	await page.evaluate(`__harness.finishSignIn(${JSON.stringify(end)})`);
	await page.waitFor(`!(${signInRuns})`);
	await page.wait(60);
};
const signedOutReview = `(() => {
	const info = { name: "Hydrology", due: 1, minutes: 1, total: 1, totalMinutes: 1, daily: 6, week: [], next: null, topics: [] };
	const card = { id: 1, question: "What feeds base flow?", file: "week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-week-01.pdf-3" };
	const signedOut = { shown: "problem", message: "Claude isn’t signed in on this Mac.", signedOut: true };
	const unless = (reply) => (...given) => Promise.resolve(__harness.askSignedOut ? signedOut : reply(...given));
	tutor.reviewOverview = () => Promise.resolve({ shown: "overview", classes: [info] });
	tutor.startReview = unless((className) => ({ shown: "started", className, cards: [card], total: 1, trouble: null }));
	tutor.checkReview = unless((className, question) => ({ ...card, shown: "result", className, question, outcome: "remembered", quote: "Groundwater.", days: 3 }));
})()`;

test("sign-in to Claude: with the keyboard, Review that is signed out leads through Sign in, the page's button and Try again to the question, and the same for a check", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&claude=ready&askSignedOut=1", async (page) => {
		await page.evaluate(signedOutReview);
		await openHydrology(page);
		await page.click(q("[role=tab][aria-label^=Review]"));
		await page.waitFor(byText(".review-screen .big-button", "Start review"));
		await page.evaluate(`${byText(".review-screen .big-button", "Start review")}.focus()`);
		await pressEnter(page);
		await page.waitFor(cursorOn(q("[data-sign-in]")));
		assert.equal(await cursorWords(page), "Sign in to Claude");
		await pressEnter(page);
		await page.waitFor(signInRuns);
		assert.equal(await cursorWords(page), "Open the page again");
		await signInTo(page, "cancelled");
		assert.equal(await cursorWords(page), "Sign in to Claude", "after a sign-in that was cancelled");
		await pressEnter(page);
		await page.waitFor(signInRuns);
		await signInTo(page, "not-finished");
		assert.equal(await cursorWords(page), "Sign in to Claude", "after a sign-in that did not finish");
		await pressEnter(page);
		await page.waitFor(signInRuns);
		await signInTo(page, "signed-in");
		await page.waitFor(signedIn);
		assert.equal(await cursorWords(page), "Try again");
		await pressEnter(page);
		await page.waitFor(cursorOn(answerBox));

		await page.type("rain");
		await page.evaluate("__harness.askSignedOut = true");
		await page.key("Enter", "Enter", 13, 4);
		await page.waitFor(byText(".q-card [data-sign-in]", "Sign in to Claude"));
		assert.equal(await cursorWords(page), "answer", "the cursor stays in the answer");
		await page.evaluate(`${q("[data-sign-in]")}.focus()`);
		await pressEnter(page);
		await page.waitFor(signInRuns);
		await page.click(answerBox);
		await page.type(" and groundwater");
		await signInTo(page, "signed-in");
		await page.waitFor(byText(".q-card [data-sign-in]", "Try again"));
		await page.type(".");
		assert.equal(await page.evaluate(`${answerBox}.value`), "rain and groundwater.", "the end of the sign-in took the cursor out of the answer");
		await page.click(q(".q-card [data-sign-in]"));
		await page.waitFor(q(".feedback"));
	}),
);

test("sign-in to Claude: with the keyboard, a chat question ends on Ask again, a sign-in from the banner or the foot of the class list ends in the message box, and a student who types meanwhile is left alone", { skip }, async (t: TestContext) => {
	await withWindow(t, "set=small&replies=1&claude=ready&askSignedOut=1&askDelay=20", async (page) => {
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("What is base flow?");
		await pressEnter(page);
		await page.waitFor(q("[data-sign-in]"));
		await page.evaluate(`${q("[data-sign-in]")}.focus()`);
		await pressEnter(page);
		await page.waitFor(signInRuns);
		assert.equal(await cursorWords(page), "Open the page again");
		await signInTo(page, "signed-in");
		await page.waitFor(signedIn);
		assert.equal(await cursorWords(page), "Ask again");
	});
	for (const from of [".banner.sign-in .primary-small", ".claude-foot .act"]) {
		await withWindow(t, "set=small&replies=1&claude=signed-out", async (page) => {
			await openHydrology(page);
			await page.evaluate(`${q(from)}.focus()`);
			await pressEnter(page);
			await page.waitFor(signInRuns);
			assert.equal(await cursorWords(page), "Open the page again", from);
			await signInTo(page, "signed-in");
			await page.waitFor(signedIn);
			assert.equal(await cursorWords(page), "question", from);
		});
	}
	await withWindow(t, "set=small&replies=1&claude=signed-out", async (page) => {
		await openHydrology(page);
		await page.evaluate(`${q(".claude-foot .act")}.focus()`);
		await pressEnter(page);
		await page.waitFor(signInRuns);
		await page.click(q(".content"));
		await page.evaluate("document.activeElement.blur()");
		await signInTo(page, "signed-in");
		await page.waitFor(signedIn);
		assert.equal(await cursorWords(page), "nowhere", "a student who pressed elsewhere meanwhile is not moved");
	});
});

test("sign-in to Claude: a check pressed by its button that ends signed out puts the cursor on Sign in to Claude, unless the student moved it meanwhile", { skip }, async (t: TestContext) => {
	for (const moves of [false, true]) {
		await withWindow(t, "set=small&claude=ready", async (page) => {
			await page.evaluate(signedOutReview);
			await openHydrology(page);
			await page.click(q("[role=tab][aria-label^=Review]"));
			await page.waitFor(byText(".review-screen .big-button", "Start review"));
			await page.click(byText(".review-screen .big-button", "Start review"));
			await page.waitFor(cursorOn(answerBox));
			await page.type("rain");
			await page.evaluate("(() => { __harness.askSignedOut = true; const check = tutor.checkReview; tutor.checkReview = (...given) => new Promise((done) => { window.__check = () => done(check(...given)); }); })()");
			await pressByKey(page, byText(".q-card .big-button", "Check"));
			assert.equal(await page.evaluate(cursorOn(answerBox)), true, "while it is checked");
			const elsewhere = byText(".q-card .quiet-button", "Show the page");
			if (moves) {
				await page.evaluate(`${elsewhere}.focus()`);
			}
			await page.evaluate("__check()");
			await page.waitFor(q(".q-card [data-sign-in]"));
			await page.wait(60);
			assert.equal(await cursorWords(page), moves ? "Show the page" : "Sign in to Claude");
		});
	}
});

test("sign-in to Claude: with two failed questions, the cursor ends on Ask again of the one whose Sign in to Claude was pressed", { skip }, async (t: TestContext) => {
	for (const pressed of ["What is base flow?", "What is recharge?"]) {
		await withWindow(t, "set=small&replies=1&claude=ready&askSignedOut=1&askDelay=20", async (page) => {
			await openHydrology(page);
			for (const [failed, question] of ["What is base flow?", "What is recharge?"].entries()) {
				await page.evaluate(`${questionBox}.focus()`);
				await page.evaluate(`${questionBox}.select()`);
				await page.type(question);
				await pressEnter(page);
				await page.waitFor(`document.querySelectorAll("[data-sign-in]").length === ${String(failed + 1)}`);
			}
			await page.evaluate(`[...document.querySelectorAll(".reply")].find((each) => each.textContent.startsWith(${JSON.stringify(pressed)})).querySelector("[data-sign-in]").focus()`);
			await pressEnter(page);
			await page.waitFor(signInRuns);
			await signInTo(page, "signed-in");
			await page.waitFor(signedIn);
			assert.equal(await cursorWords(page), "Ask again");
			assert.equal(await page.evaluate(`document.activeElement.closest(".reply").querySelector(".question").textContent`), pressed);
		});
	}
});

test("sign-in to Claude: with the source page open and slow replies, a signed-out check ends on Sign in to Claude and Try again ends on Next question", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&claude=ready", async (page) => {
		await page.evaluate(signedOutReview);
		await openHydrology(page);
		await page.click(q("[role=tab][aria-label^=Review]"));
		await page.waitFor(byText(".review-screen .big-button", "Start review"));
		await page.click(byText(".review-screen .big-button", "Start review"));
		await page.waitFor(cursorOn(answerBox));
		await page.type("rain");
		await page.click(byText(".q-card .quiet-button", "Show the page"));
		await page.waitFor(`${q(".source-panel")} !== null && ${sidebarsRest}`);
		await page.evaluate("(() => { __harness.askSignedOut = true; const check = tutor.checkReview; tutor.checkReview = (...given) => new Promise((done) => { setTimeout(() => done(check(...given)), 150); }); })()");
		await page.click(byText(".q-card .big-button", "Check"));
		await page.waitFor(q(".q-card [data-sign-in]"));
		await page.wait(60);
		assert.equal(await cursorWords(page), "Sign in to Claude");
		await pressEnter(page);
		await page.waitFor(signInRuns);
		await signInTo(page, "signed-in");
		await page.waitFor(signedIn);
		assert.equal(await cursorWords(page), "Try again");
		await pressEnter(page);
		await page.waitFor(q(".feedback"));
		await page.wait(60);
		assert.match(await cursorWords(page), /^(?:Next question|See how it went)/);
	}),
);

test("sign-in to Claude: signing in outside Fathom with the cursor on Sign in to Claude moves it to the message box, or to the heading on Home", { skip }, async (t: TestContext) => {
	for (const [open, ends] of [[true, "question"], [false, "Home"]] as const) {
		await withWindow(t, "set=small&replies=1&claude=signed-out", async (page) => {
			if (open) {
				await openHydrology(page);
			}
			await page.evaluate(`${q(".banner.sign-in .primary-small")}.focus()`);
			await page.evaluate("(() => { __harness.finishSignIn('signed-in'); window.dispatchEvent(new Event('focus')); })()");
			await page.waitFor(`${q(".claude-foot.ready")} !== null`);
			await page.wait(60);
			assert.equal(await page.evaluate(open ? cursorOn(questionBox) : cursorOn(q(".main h2"))), true, `${ends}: the cursor is on ${await cursorWords(page)}`);
		});
	}
});

const focusedInTree = async (page: WindowPage): Promise<{ role: unknown; name: unknown; description: unknown } | undefined> => {
	interface Value {
		value: unknown;
	}
	const { nodes } = (await page.send("Accessibility.getFullAXTree")) as { nodes: { role?: Value; name?: Value; description?: Value; properties?: { name: string; value: Value }[] }[] };
	const found = nodes.findLast((each) => each.properties?.some(({ name, value }) => name === "focused" && value.value === true));
	return found && { role: found.role?.value, name: found.name?.value, description: found.description?.value };
};

test("screen reader: in Chrome's accessibility tree the mode button, Where this sits on the Map, a topic, and the button a source or a file opens on say what they are", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=1&pictures=1", async (page) => {
		const focus = async (selector: string): Promise<string[]> => {
			await page.evaluate(`${selector}.focus()`);
			return heard();
		};
		const heard = async (): Promise<string[]> => {
			const { name, description } = (await focusedInTree(page)) ?? assert.fail("the cursor is on nothing");
			return [name, description].map((each) => (typeof each === "string" ? each : ""));
		};
		await openChat(page, 1);
		assert.deepEqual(await focus(q(".mode-button")), ["Mode: Answer now", ""]);
		await page.click(q(".replies > li .cite"));
		await page.waitFor("document.querySelector('.page-picture img') !== null");
		const [close, about = ""] = await heard();
		assert.equal(close, "Close source");
		assert.match(about, /^hydrology-week-\d+\.\w+ (Page|Slide) \d+ of \d+$/);
		await page.key("Escape", "Escape", 27);
		const sits = q('[aria-label="Where this sits on the Map"]');
		await page.waitFor(sits);
		assert.deepEqual(await focus(sits), ["Where this sits on the Map", ""]);
		await press(page, "Enter", "Enter", "\r");
		await page.waitFor(q(".topic-row"));
		const [topic = ""] = await focus(q(".topic-row"));
		assert.match(topic, /, (page|slide)s? \d+(\u2013\d+)?, (asked about|not asked yet)(, linked to another file)?$/);
		await openFiles(page);
		await page.click(q(".file-card"));
		await page.waitFor(q(".source-panel .source-body"));
		assert.deepEqual(await heard(), ["Close file", "hydrology-week-01.pdf Page 1 of 12"]);
		await press(page, "Enter", "Enter", "\r");
		await page.waitFor("document.querySelector('.source-panel') === null");
	}),
);

test("a citation opened with Return keeps the cursor on Close source when its page comes, so the next Return closes it and turns no page", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=1&pictures=1", async (page) => {
		await page.evaluate("(() => { const { openSource, peekSource } = tutor; const held = new Promise((come) => { window.pageComes = come; }); tutor.openSource = async (...given) => { await held; return openSource(...given); }; tutor.peekSource = async (...given) => { await held; return peekSource(...given); }; })()");
		await openChat(page, 1);
		await page.evaluate(`${q(".replies > li .cite")}.focus()`);
		await press(page, "Enter", "Enter", "\r");
		const close = q(".source-panel [aria-label='Close source']");
		await page.waitFor(`${close} !== null && ${cursorOn(close)}`);
		assert.equal(await page.evaluate(`${q(".source-panel [aria-label^='Previous']")} === null`), true, "the page has not come yet");
		await page.evaluate("window.pageComes()");
		await page.waitFor("document.querySelector('.page-picture img') !== null");
		assert.equal(await page.evaluate(cursorOn(close)), true, `the cursor is on ${await cursorWords(page)}`);
		await press(page, "Enter", "Enter", "\r");
		await page.waitFor("document.querySelector('.source-panel') === null");
	}),
);

test("screen reader: in Chrome's accessibility tree the cursor lands in a box that carries the question, and the result, the end, a step and a notice are each said once", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate(recordLiveRegions);
		await page.evaluate(`(() => {
			const info = { name: "Hydrology", due: 2, minutes: 1, total: 2, totalMinutes: 1, daily: 6, week: [], next: null, topics: [] };
			tutor.reviewOverview = () => Promise.resolve({ shown: "overview", classes: [info] });
			const card = (id, question) => ({ id, question, file: "week-01.pdf", unit: "page", pageOrSlide: id, passageId: "p-week-01.pdf-" + id });
			tutor.startReview = (className) => Promise.resolve({ shown: "started", className, cards: [card(1, "What feeds base flow?"), card(2, "What is quick flow?")], total: 2, trouble: null });
			const results = [{ shown: "problem", message: "Claude is busy." }, { outcome: "remembered", days: 3 }, { outcome: "missed", days: 1 }];
			tutor.checkReview = (className, question) => Promise.resolve({ shown: "result", className, question, quote: "Quote " + question + ".", file: "week-01.pdf", unit: "page", pageOrSlide: question, passageId: "p-week-01.pdf-" + question, ...results.shift() });
		})()`);
		await openHydrology(page);
		await page.click(q("[role=tab][aria-label^=Review]"));
		await page.waitFor(byText(".review-screen .big-button", "Start review"));
		await saidSince(page);

		await page.click(byText(".review-screen .big-button", "Start review"));
		await page.waitFor(cursorOn(answerBox));
		assert.deepEqual(await focusedInTree(page), { role: "textbox", name: "Your answer", description: "What feeds base flow?" });
		await saidSince(page);

		await page.type("rain");
		await page.click(byText(".q-card .big-button", "Check"));
		await page.waitFor(byText(".q-card .trouble", "Claude is busy."));
		assert.deepEqual(await saidSince(page), ["Checking your answer. You can stop it.", "Claude is busy."]);

		await page.click(byText(".q-card .big-button", "Check"));
		await page.waitFor(cursorOn(byText(".q-card .big-button", "Next question")));
		assert.deepEqual(await saidSince(page), ["Checking your answer. You can stop it.", "Remembered, back in 3 days. Your notes say: “Quote 1.” From week-01.pdf, page 1."]);

		await press(page, "Enter", "Enter", "\r");
		await page.waitFor(cursorOn(answerBox));
		assert.deepEqual(await focusedInTree(page), { role: "textbox", name: "Your answer", description: "What is quick flow?" });
		await page.click(byText(".q-card .link-button", "I don’t know"));
		await page.waitFor(cursorOn(byText(".q-card .big-button", "See how it went")));
		assert.deepEqual(await saidSince(page), ["Not yet, back tomorrow. Your notes say: “Quote 2.” From week-01.pdf, page 2."]);

		await press(page, "Enter", "Enter", "\r");
		await page.waitFor(cursorOn(byText(".done .big-button", "Back to Ask")));
		const [end, ...more] = await saidSince(page);
		assert.match(end ?? "", /^Done for (?:today|now)\. 1 remembered, 1 back tomorrow\./);
		assert.deepEqual(more, []);

		await page.click(q("[role=tab][aria-label=Ask]"));
		await page.evaluate(guideReplies(hintStep));
		await openChat(page, 4);
		await saidSince(page);
		await page.click(guideMeThrough);
		await page.waitFor(onStep(1));
		assert.deepEqual((await saidSince(page)).filter((words) => words.includes("What comes")), ["Hint ready. What comes at step 1?"]);

		await page.click(q("[aria-label='More for Medieval Trade']"));
		await page.click(byText(".popup .menu-item", "Delete"));
		await page.waitFor(q(".toast-undo"));
		assert.deepEqual(await saidSince(page), ["Deleted Medieval Trade. Undo is available."]);
	}),
);

test("screen reader: in the window files being added, waiting, in and stopped are each said once, from their class and from another", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const drop = (name: string): Promise<unknown> =>
			page.evaluate(`(() => { const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File(["words"], ${JSON.stringify(name)})); ${q(".app")}.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer })); })()`);
		const once = async (words: string): Promise<void> => {
			await page.waitFor(`window.__said.some((each) => each.includes(${JSON.stringify(words)}))`);
			await page.wait(120);
			assert.deepEqual(await saidSince(page), [words]);
		};
		await page.evaluate(recordLiveRegions);
		await openHydrology(page);
		await page.click(q("[role=tab][aria-label^=Files]"));
		await page.waitFor(q(".files-screen"));
		await saidSince(page);
		await drop("week 1.pdf");
		await once("Adding 1 file to Hydrology.");
		await drop("week 2.pdf");
		await once("1 file waiting to be added to Hydrology.");
		await page.evaluate("__harness.finishFileAfterNextPage = true");
		await once("1 of 1 file added. Adding 1 file to Hydrology.");
		await page.click(q("[role=tab][aria-label=Ask]"));
		await page.waitFor(`${q(".adding .act")} !== null`);
		await saidSince(page);
		await page.click(q(".adding .act"));
		await page.waitFor(`${q(".toast-text")} !== null`);
		await page.wait(120);
		assert.deepEqual(await saidSince(page), ["Stopping.", "Stopped. The file already added stays, and 1 was not added."]);
	}),
);

test("Check pressed with the source page open, and Next while a question is still being written, take the cursor on once a slow reply comes, unless the student went elsewhere", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openQuestion(page);
		await page.evaluate(`(() => {
			const slow = (reply) => new Promise((done) => { window.__reply = () => { window.__reply = undefined; done(reply); }; });
			const card = { id: 2, question: "What is quick flow?", file: "week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-week-01.pdf-3" };
			tutor.startReview = (className) => Promise.resolve({ shown: "started", className, cards: [card], total: 2, trouble: null });
			tutor.checkReview = (className, question) => slow({ ...card, shown: "result", className, question, outcome: "missed", quote: "Rain.", days: 1 });
			tutor.moreReview = (className) => slow({ shown: "more", className, card: { ...card, id: 3 }, trouble: null });
		})()`);
		const check = byText(".q-card .big-button", "Check");
		const reply = async (): Promise<void> => {
			await page.wait(150);
			await page.evaluate("window.__reply()");
		};
		const dontKnow = byText(".q-card .link-button", "I don’t know");
		for (const [button, elsewhere] of [[check, false], [dontKnow, false], [check, "search"], [check, "page"]] as const) {
			await page.click(q("[aria-label='End review']"));
			await page.click(byText(".review-screen .big-button", "Start review"));
			await page.waitFor(cursorOn(answerBox));
			await page.type("rain");
			await page.click(byText(".q-card .quiet-button", "Show the page"));
			await page.waitFor(`${q(".source-panel")} !== null && ${sidebarsRest}`);
			await page.click(button);
			if (elsewhere === "page") {
				await page.click(q(".source-panel .row .t"));
			} else if (elsewhere === "search") {
				await page.click(q(".search"));
				await page.waitFor(cursorOn(q("input[name=query]")));
				await pressEsc(page);
				await page.evaluate("document.activeElement.blur()");
			}
			await reply();
			await page.waitFor(q(".feedback"));
			await page.wait(60);
			const next = byText(".q-card .big-button", "Next question");
			assert.equal(await page.evaluate(cursorOn(next)), elsewhere === false, elsewhere !== false ? `a student who went to the ${elsewhere} is moved` : `after ${button}`);
			await page.evaluate(`${next}.focus()`);
			await press(page, "Enter", "Enter", "\r");
			await reply();
			await page.waitFor(cursorOn(answerBox));
			await page.evaluate("window.__reply = undefined");
			await page.waitFor(`${q(".source-panel")} === null`);
		}
	}),
);

test("a check that fails after the student pressed the name of the open source leaves the cursor there, and one that fails with nothing pressed leaves it in the answer box", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openQuestion(page);
		await page.evaluate("void (tutor.checkReview = () => new Promise((done) => { window.__reply = () => done({ shown: 'problem', message: 'Claude is busy.' }); }))");
		await page.type("rain");
		await page.click(byText(".q-card .quiet-button", "Show the page"));
		await page.waitFor(`${q(".source-panel")} !== null && ${sidebarsRest}`);
		const check = byText(".q-card .big-button", "Check");
		for (const pressed of [true, false]) {
			await page.click(check);
			await page.waitFor(`${byText(".q-card .big-button", "Checking")}?.disabled === true`);
			await page.waitFor("document.activeElement.disabled !== true");
			if (pressed) {
				await page.click(q(".source-title"));
			}
			await page.evaluate("void (window.__was = document.activeElement, window.__reply())");
			await page.waitFor(`${check}?.disabled === false && ${q(".q-card .trouble")} !== null`);
			await page.wait(60);
			await page.waitFor(`(document.activeElement.closest(".q-card") === null) === ${String(pressed)}`);
			assert.equal(await page.evaluate(pressed ? "document.activeElement === window.__was" : cursorOn(answerBox)), true, pressed ? "the cursor is where the student put it" : "the cursor is in the answer box");
		}
	}),
);

test("in Search a file picked with the arrows, or held under the mouse, is never swapped for a class to ask when an answer arrives and rows come in above it", { skip }, async (t: TestContext) => {
	const picked = `${q("#palette-results [aria-selected=true] .label")}?.textContent`;
	const asks = byText("#palette-results li", "Ask Hydrology: ");
	const file = byText("#palette-results li", "hydrology-week-01.pdf");
	const waitingInSearch = async (page: WindowPage): Promise<void> => {
		await openHydrology(page);
		await holdReplies(page);
		await page.evaluate("void (window.__asked = [], tutor.ask = ((ask) => (...given) => { window.__asked.push(given[1]); return ask(...given); })(tutor.ask))");
		await page.click(questionBox);
		await page.type("What is base flow?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor("window.__release !== undefined");
		await page.click(byText(".nav-row", "Home"));
		await openSearch(page);
		await page.type("week 01 pdf?");
		await page.waitFor(file);
	};
	await withWindow(t, "set=small&replies=2&askDelay=0", async (page) => {
		await waitingInSearch(page);
		await page.key("ArrowDown", "ArrowDown", 40);
		const before = await page.evaluate<string>(picked);
		assert.match(before, /pdf$/);
		await releaseReply(page);
		await page.waitFor(asks);
		assert.equal(await page.evaluate(picked), before);
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".source-head .page-box"));
		assert.deepEqual(await page.evaluate("window.__asked"), ["What is base flow?"]);
	});
	await withWindow(t, "set=small&replies=2&askDelay=0", async (page) => {
		await waitingInSearch(page);
		await pressWhileUpdating(page, file, async () => {
			await releaseReply(page);
			await page.waitFor(asks);
		});
		assert.deepEqual(await page.evaluate("window.__asked"), ["What is base flow?"]);
	});
});

test("in Search the pages of the files come in below the rows that are there, and Return opens one from Home with the cursor in it", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		const rows = "[...document.querySelectorAll('#palette-results > li')]";
		const pageRow = `${rows}.find((row) => row.querySelector(".found-place"))`;
		const drawn = `JSON.stringify(${rows}.filter((row) => row.getAttribute("role") === "option" && !row.querySelector(".found-place")).map((row) => [row.id, row.textContent, Math.round(row.getBoundingClientRect().top)]))`;
		await page.evaluate("void (tutor.findPages = ((find) => async (query, ...rest) => { const view = await find(query, ...rest); if (query !== '') await new Promise((go) => { window.__found = go; }); return view; })(tutor.findPages))");
		await openSearch(page);
		await page.type("discharge");
		await page.waitFor("window.__found !== undefined");
		const before = await page.evaluate<string>(drawn);
		assert.equal(await page.evaluate(`${pageRow} === undefined`), true);
		await page.evaluate("window.__found()");
		await page.waitFor(pageRow);
		assert.equal(await page.evaluate(drawn), before, "no row that was there moved");
		assert.deepEqual(await page.evaluate(`[...${pageRow}.querySelectorAll("mark")].map((each) => each.textContent)`), ["discharge"]);
		const name = await page.evaluate<string>(`${pageRow}.getAttribute("aria-label")`);
		assert.match(name, /^\S+ notes, \S+\.(pdf|pptx), (page|slide) 2, /);
		await page.key("ArrowUp", "ArrowUp", 38);
		await page.waitFor(`${q("#palette-results [aria-selected=true]")}?.querySelector(".found-place") && ${q(".palette input")}.getAttribute("aria-activedescendant") === ${q("#palette-results [aria-selected=true]")}.id`);
		const file = await page.evaluate<string>(`${q("#palette-results [aria-selected=true] .found-file")}.textContent`);
		await page.key("Enter", "Enter", 13);
		await page.waitFor(`${q("#beside-name")}?.textContent === ${JSON.stringify(file)}`);
		assert.equal(await page.evaluate(`${q(".source-head .page-box input")}.value`), "2");
		assert.equal(await page.evaluate("document.querySelector('.palette') === null && document.activeElement !== document.body"), true);
		await page.key("Escape", "Escape", 27);
		await page.waitFor(`${q("#beside-name")} === null`);
		assert.equal(await page.evaluate(`document.activeElement.textContent.includes(${JSON.stringify(file)})`), true, "closing it puts the cursor on its file");
	}));

test("in Search the picked row stays in sight when questions come in above it, and the list does not scroll while the mouse is held", { skip }, async (t: TestContext) => {
	const list = q("#palette-results");
	const picked = q("#palette-results [aria-selected=true]");
	const inSight = `(() => { const row = ${picked}.getBoundingClientRect(), box = ${list}.getBoundingClientRect(); return row.top >= box.top - 1 && row.bottom <= box.bottom + 1; })()`;
	const asksPicked = async (page: WindowPage): Promise<void> => {
		await openHydrology(page);
		await page.evaluate("void (tutor.askedQuestions = ((read) => async () => { await new Promise((go) => { window.__read = go; }); return read(); })(tutor.askedQuestions))");
		await openSearch(page);
		await page.type("question");
		await page.key("ArrowUp", "ArrowUp", 38);
		await page.waitFor(`${picked}?.textContent.includes("Ask Hydrology")`);
	};
	const comeIn = async (page: WindowPage): Promise<void> => {
		await page.evaluate("window.__read()");
		await page.waitFor(q("#palette-results .in-chat"));
	};
	const size = { width: 760, height: 320 };
	await withWindow(t, "set=small&replies=12", async (page) => {
		await asksPicked(page);
		await comeIn(page);
		await page.waitFor(`${picked}?.textContent.includes("Ask Hydrology")`);
		assert.equal(await page.evaluate(`${list}.scrollHeight > ${list}.clientHeight`), true, "the list is longer than its box");
		assert.equal(await page.evaluate(inSight), true);
	}, size);
	await withWindow(t, "set=small&replies=12", async (page) => {
		await asksPicked(page);
		await pressWhileUpdating(page, picked, async () => {
			await comeIn(page);
			assert.equal(await page.evaluate(`${list}.scrollTop`), 0);
			assert.equal(await page.evaluate(inSight), false);
		});
	}, size);
});

const waitingLine = `(${q(".still-answering")}?.firstElementChild.textContent ?? null)`;

test("next question: a question typed while an answer is being written waits and goes when it is in, which leaves the start of that answer in sight with the next question below, and what is being read further up stays put", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const firstAnswer = `[...document.querySelectorAll(".replies > li:not(.pending) .answer")].at(-1)`;
		const startInSight = `(() => { const { top } = ${firstAnswer}.getBoundingClientRect(); return top >= ${q("#scroll")}.getBoundingClientRect().top && top < ${q(".composer .box")}.getBoundingClientRect().top; })()`;
		const answers = `document.querySelectorAll(".replies > li:not(.pending)").length`;
		const stop = `JSON.stringify(${q(".stop-answer")}.getBoundingClientRect())`;
		const typeNext = async (): Promise<void> => {
			await page.type("And what does it mean downstream");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(`${waitingLine} === "Sends when this answer is ready"`);
		};
		await openChat(page, 12);
		await holdReplies(page);
		await sendQuestion(page);
		assert.equal(await page.evaluate(`${q(".send-next")}.checkVisibility()`), false, "nothing typed, nothing to send next");
		const stood = await page.evaluate<string>(stop);
		await typeNext();
		assert.equal(await page.evaluate<string>(stop), stood, "Stop does not move");
		await releaseReply(page);
		await page.waitFor(`${answers} === 13 && ${q(".reply.pending")} !== null`);
		assert.deepEqual(await page.evaluate(`[${startInSight}, ${questionBox}.value, ${cursorOn(questionBox)}, ${waitingLine}, ${q(".reply.pending .question")}.textContent]`), [true, "", true, null, "And what does it mean downstream"]);

		await typeNext();
		assert.equal(await scrollChatTo(page, 300), 300);
		await releaseReply(page);
		await page.waitFor(`${answers} === 14 && ${q(".reply.pending")} !== null`);
		assert.deepEqual(await page.evaluate(`[${scrollTopNow}, ${toAnswerShown}]`), [300, "Answer ready"]);
		await page.click(toAnswer);
		assert.deepEqual(await page.evaluate(`[${startInSight}, ${toAnswerShown}]`), [true, null], "it goes to the answer, not to the question still being answered");
		assert.equal(await scrollChatTo(page, 300), 300);
		await releaseReply(page);
		await page.waitFor(`${answers} === 15`);
		assert.deepEqual(await page.evaluate(`[${scrollTopNow}, ${toAnswerShown}]`), [300, "Answer ready"]);
	}),
);

test("next question: a change typed, pasted over or put in with an input method while another chat is on show opens its own chat, with the cursor where it was and the composition whole", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const shownChat = `(${q(".chat-row[aria-current]")}?.textContent ?? "New chat")`;
		const box = `[${questionBox}.value, ${questionBox}.selectionStart, ${questionBox}.selectionEnd, ${cursorOn(questionBox)}]`;
		await page.evaluate("(() => { tutor.ask = () => new Promise(() => {}); })()");
		await openChat(page, 12);
		await sendQuestion(page);
		const visit = async (chat: string): Promise<void> => {
			await page.click(chat === "New chat" ? `document.querySelector('.class [aria-label^="New chat"]')` : byText(".chat-row", chat));
			await page.waitFor(`${shownChat}.includes(${JSON.stringify(chat)}) && document.querySelector("textarea[name=question]:not([disabled])") !== null`);
			await page.wait(100);
		};
		const other = await page.evaluate<string>(`[...document.querySelectorAll(".chat-row:not([aria-current])")].map((each) => each.textContent.trim()).filter((each) => each.includes("(Hydrology"))[0]`);
		for (const [own, onShow] of [["New chat", other], [other, "New chat"]] as const) {
			const waitThere = async (): Promise<void> => {
				await visit(own);
				await page.evaluate(`(() => { ${questionBox}.focus(); ${questionBox}.select(); })()`);
				await page.type("And downstream?");
				await page.key("Enter", "Enter", 13);
				await page.waitFor(`${waitingLine} !== null`);
				await visit(onShow);
				assert.match(await page.evaluate(waitingLine), /^Sends in its own chat/);
				await page.evaluate(`(() => { window.__box = ${questionBox}; window.__ended = 0; __box.__counted ??= [__box.addEventListener("compositionend", () => { window.__ended += 1; })]; __box.focus(); __box.setSelectionRange(4, 4); })()`);
			};
			const isOpen = async (words: string, caret: number): Promise<void> => {
				await page.waitFor(`${waitingLine} !== null && !${waitingLine}.startsWith("Sends")`);
				assert.deepEqual(await page.evaluate(`[${shownChat}.includes(${JSON.stringify(own)}), window.__box === ${questionBox}, ${box}]`), [true, true, [words, caret, caret, true]]);
			};
			await waitThere();
			await page.type("x");
			await isOpen("And xdownstream?", 5);
			await page.type("y");
			await isOpen("And xydownstream?", 6);

			await waitThere();
			await page.evaluate(`${questionBox}.select()`);
			await page.type("Where is the delta?");
			await isOpen("Where is the delta?", 19);

			await waitThere();
			await page.compose("に");
			await isOpen("And にdownstream?", 5);
			await page.compose("にほん");
			await isOpen("And にほんdownstream?", 7);
			assert.equal(await page.evaluate("window.__ended"), 0, "the composition goes on");
			await page.type("日本");
			await isOpen("And 日本downstream?", 6);
			assert.equal(await page.evaluate("window.__ended"), 1);
		}
	}),
);

test("next question: when the answer before it fails while a third chat is open, its own chat opens with the card and Ask again in sight, also from a place far above", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const own = byText(".chat-row", "Why does infiltration slow down");
		const opened = `${own}.getAttribute("aria-current") === "page" && document.querySelectorAll(".replies > li").length >= 12`;
		await page.evaluate("tutor.ask = () => new Promise((settle) => { window.__fail = () => { settle({ shown: 'problem', message: 'Claude is busy.' }); }; })");
		await openChat(page, 12);
		await sendQuestion(page);
		await page.click(own);
		await page.waitFor(opened);
		await page.click(questionBox);
		await page.type("And downstream?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(`${waitingLine} !== null`);
		await page.wait(100);
		assert.equal(await scrollChatTo(page, 300), 300);
		await page.click(`document.querySelector('.class [aria-label^="New chat"]')`);
		await page.waitFor("document.querySelectorAll('.replies > li').length === 0");
		await page.evaluate("window.__fail()");
		await page.waitFor(`${waitingLine} === null`);
		await page.click(own);
		await page.waitFor(opened);
		await page.wait(300);
		assert.deepEqual(await page.evaluate(`(() => { const card = [...document.querySelectorAll(".replies > li")].at(-1); const again = card.querySelector(".again-button").getBoundingClientRect(); return [card.querySelector(".question").textContent, again.top >= ${q("#scroll")}.getBoundingClientRect().top, again.bottom <= ${q(".composer .box")}.getBoundingClientRect().top]; })()`), ["And downstream?", true, true]);
	}),
);

test("next question: a double click on Send next only makes it wait, Don’t send yet takes it back, and a double click on Stop stops the answer and not the question that then goes", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const middle = (selector: string): Promise<[number, number]> => page.evaluate(`(() => { const r = ${q(selector)}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
		await page.evaluate("(() => { tutor.ask = () => new Promise((settle) => { window.__stopped = () => { settle({ shown: 'cancelled' }); }; }); tutor.stopAsk = () => { (window.__stops ??= []).push(1); return Promise.resolve(); }; })()");
		await openChat(page, 12);
		await sendQuestion(page);
		await page.type("And downstream?");
		const [x, y] = await middle(".send-next");
		await pressStamped(page, x, y, 1_000);
		await pressStamped(page, x, y, 1_000.2, 2);
		await page.waitFor(`${waitingLine} === "Sends when this answer is ready"`);
		await page.click(q(".not-yet"));
		await page.waitFor(`${waitingLine} === null`);
		assert.deepEqual(await page.evaluate(`[${questionBox}.value, ${cursorOn(questionBox)}]`), ["And downstream?", true]);
		await page.key("Enter", "Enter", 13);
		await page.waitFor(`${waitingLine} !== null`);
		const [stopX, stopY] = await middle(".stop-answer");
		await pressStamped(page, stopX, stopY, 1_010);
		await page.evaluate("window.__stopped()");
		await page.waitFor(`${q(".reply.pending .question")}?.textContent === "And downstream?"`);
		await pressStamped(page, stopX, stopY, 1_010.4, 2);
		await page.wait(100);
		assert.equal(await page.evaluate("window.__stops.length"), 1);
		assert.equal(await page.evaluate(`${q(".toast-text")}.textContent`), "Stopped. Your question is kept in the chat.");
	}),
);

test("next question: when the answer lands while the cursor is on Don’t send yet or Send next, the cursor goes to the message box, and a click on Stop right then stops nothing and leaves it there", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=12", async (page) => {
		const answers = `document.querySelectorAll(".replies > li:not(.pending)").length`;
		const typeNext = (): Promise<void> => page.type("And what does it mean downstream");
		await openChat(page, 12);
		await holdReplies(page);
		await sendQuestion(page);
		await typeNext();
		await page.key("Enter", "Enter", 13);
		await page.waitFor(`${waitingLine} !== null`);
		await page.evaluate(`${q(".not-yet")}.focus()`);
		const [x, y] = await page.evaluate<[number, number]>(`(() => { const r = ${q(".stop-answer")}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
		await page.evaluate(`(() => { window.__stops = []; const { stopAsk } = tutor; tutor.stopAsk = () => { window.__stops.push(1); return stopAsk(); }; })()`);
		await page.evaluate(`(() => { new MutationObserver((_, seen) => { if (${answers} === 13 && ${q(".stop-answer")} !== null) { seen.disconnect(); window.__cursor = document.activeElement.getAttribute("name"); for (const type of ["mousedown", "mouseup", "click"]) { window.__kept = document.elementFromPoint(${String(x)}, ${String(y)}).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 })) && window.__kept !== false; } } }).observe(document.body, { subtree: true, childList: true }); })()`);
		await releaseReply(page);
		await page.waitFor(`${answers} === 13 && window.__cursor !== undefined`);
		assert.deepEqual(await page.evaluate(`[window.__cursor, ${cursorOn(questionBox)}, window.__stops.length, window.__kept]`), ["question", true, 0, false]);

		await page.waitFor(q(".reply.pending"));
		await typeNext();
		await page.evaluate(`${q(".send-next")}.focus()`);
		await releaseReply(page);
		await page.waitFor(`${answers} === 14 && ${q(".reply.pending")} === null`);
		assert.deepEqual(await page.evaluate(`[${cursorOn(questionBox)}, ${questionBox}.value]`), [true, "And what does it mean downstream"]);
	}),
);
