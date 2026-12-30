import assert from "node:assert/strict";
import { type TestContext } from "node:test";
import { smallest } from "../desktop/window-state.ts";
import { hideEveryScrollBarAsTheMacDoesWhenAMouseIsRemoved, type WindowPage } from "./window-browser/browser.ts";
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

const onlyWeekOneAskedAndHalfwayDownTheMap = `void (tutor.courseMap = ((drawn) => async (className) => {
	const map = await drawn(className);
	const [weekOne, ...others] = map.files;
	const files = others.map((file) => ({ ...file, topics: file.topics.map((topic) => ({ ...topic, questions: 0 })) }));
	return { ...map, files: [...files.slice(0, 15), weekOne, ...files.slice(15)] };
})(tutor.courseMap))`;
const markedTopic = (page: WindowPage): Promise<{ topic: string; inView: boolean; offCentre: number; scrolled: number }> =>
	page.evaluate(`(() => {
		const row = ${q(".topic-row[aria-current]")};
		const list = ${q(".map-screen .scroll")};
		const [r, l] = [row.getBoundingClientRect(), list.getBoundingClientRect()];
		return { topic: row.querySelector(".label").textContent, inView: r.top > l.top - 1 && r.bottom < l.bottom + 1, offCentre: Math.round(Math.abs((r.top + r.bottom - l.top - l.bottom) / 2)), scrolled: list.scrollTop };
	})()`);

test("Where this sits opens the Map with the answer's topic in the middle of the list, and coming back to the Map tab shows that topic again", { skip }, (t: TestContext) =>
	withWindow(t, "set=big&replies=2", async (page) => {
		await page.evaluate(onlyWeekOneAskedAndHalfwayDownTheMap);
		await openChat(page, 2);
		const sits = q('.replies > li:last-child [aria-label="Where this sits on the Map"]');
		await page.waitFor(sits);
		await page.click(sits);
		const opened = await markedTopic(page);
		assert.equal(opened.topic, "hydrology-week-01 topic 1");
		assert.ok(opened.offCentre <= 1, `the topic is in the middle of the list, not ${String(opened.offCentre)}px from it`);
		await page.click(q("[role=tab][aria-label=Ask]"));
		await page.click(q("[role=tab][aria-label=Map]"));
		const again = await markedTopic(page);
		assert.equal(again.topic, "hydrology-week-01 topic 1");
		assert.equal(again.inView, true, "the topic is in view after coming back to the Map");
	}),
);

test("the Map's first visit shows its marked topic as soon as the topics arrive, then stays where it is scrolled to by hand; a linked topic scrolls only when its row is out of view", { skip }, (t: TestContext) =>
	withWindow(t, "set=big", async (page) => {
		await page.evaluate(onlyWeekOneAskedAndHalfwayDownTheMap);
		await openHydrology(page);
		await page.click(q("[role=tab][aria-label=Map]"));
		await page.waitFor(q(".topic-row"));
		const first = await markedTopic(page);
		assert.equal(first.topic, "hydrology-week-01 topic 1");
		assert.equal(first.inView, true, "the marked topic is in view on the first visit");

		await page.evaluate(`${q(".map-screen .scroll")}.scrollTop = 200`);
		await page.click(q("[role=tab][aria-label=Map]"));
		await page.waitFor("__harness.calls.filter((each) => each.call === 'courseMap').length === 2");
		await page.wait(200);
		await page.tick();
		assert.equal(await scrollOf(page, ".map-screen .scroll"), 200, "a map read again leaves the list where it was scrolled to");

		await page.click(byText(".link-row", "hydrology-week-01 topic 3"));
		const linked = await markedTopic(page);
		assert.equal(linked.topic, "hydrology-week-01 topic 3");
		assert.equal(linked.inView, true, "a linked topic's row is brought into view");
		await page.click(byText(".link-row", "hydrology-week-01 topic 2"));
		const beside = await markedTopic(page);
		assert.equal(beside.topic, "hydrology-week-01 topic 2");
		assert.equal(beside.scrolled, linked.scrolled, "a row already in view does not move");
	}),
);

test("a Map read again with files that come in above keeps the row the cursor is on, its place on screen and the topic beside it", { skip }, (t: TestContext) =>
	withWindow(t, "set=big", async (page) => {
		await page.evaluate(`window.__from = 6; void (tutor.courseMap = ((drawn) => async (className) => {
			const map = await drawn(className);
			return { ...map, files: map.files.slice(window.__from), links: [] };
		})(tutor.courseMap))`);
		await openHydrology(page);
		await page.click(q("[role=tab][aria-label=Map]"));
		await page.waitFor(q(".topic-row"));
		const place = "(() => { const row = document.activeElement; return { row: row.textContent, top: Math.round(row.getBoundingClientRect().top), marked: document.querySelector('.topic-row[aria-current]').textContent, beside: document.querySelector('.topic-panel h2').textContent }; })()";
		const grown = async (from: number): Promise<void> => {
			const files = await page.evaluate<number>("document.querySelectorAll('.outline-file').length");
			await page.evaluate(`window.__from = ${String(from)}; ${q("[role=tab][aria-label=Map]")}.click()`);
			await page.waitFor(`document.querySelectorAll('.outline-file').length > ${String(files)}`);
			await page.tick();
			await page.tick();
		};
		const between = async (above: string): Promise<void> => {
			await page.evaluate(`void (tutor.courseMap = ((drawn) => async (className) => {
				const map = await drawn(className);
				const [first, ...others] = map.files;
				return { ...map, files: [first, { ...first, documentId: "d-${above}", filename: "${above}.pdf", topics: first.topics.map((topic) => ({ ...topic, id: "${above}-" + topic.id })) }, ...others] };
			})(tutor.courseMap))`);
		};
		for (const [from, scrolled] of [[4, 0], [2, 700], [0, 1500]] as const) {
			await page.evaluate(`${q(".map-screen .scroll")}.scrollTop = ${String(scrolled)}`);
			await page.evaluate(`(() => { const top = ${q(".map-screen .scroll")}.getBoundingClientRect().top; [...document.querySelectorAll('.topic-row')].filter((row) => row.getBoundingClientRect().top > top + 100)[1].focus({ preventScroll: true }); })()`);
			const before = await page.evaluate(place);
			await grown(from);
			assert.deepEqual(await page.evaluate(place), before, `with the list scrolled by ${String(scrolled)}`);
		}
		await page.evaluate(`${q(".map-screen .scroll")}.scrollTop = 0`);
		await page.evaluate("document.querySelectorAll('.outline-file')[1].querySelector('.topic-row').focus({ preventScroll: true })");
		const below = await page.evaluate(place);
		await between("Chapter 1");
		await grown(0);
		assert.deepEqual(await page.evaluate(place), below, "with a file that comes in between the top row and the one the cursor is on");
	}),
);

const fadeHeight = 24;
const atChatTop = (selector: string): string => `Math.abs(${q(selector)}.getBoundingClientRect().top - ${q("#scroll")}.getBoundingClientRect().top - ${String(fadeHeight)}) < 1`;

test("a long chat opens at the start of its last answer, then shows a sent question's waiting line above the message box, and the start of its answer at once or, after scrolling up, at a press of the button", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=6",
		async (page) => {
			await openChat(page, 6);
			assert.equal(await page.evaluate<boolean>(atChatTop(".replies > li:last-child")), true, "an opened chat shows the start of its last answer");

			await holdReplies(page);
			await scrollChatTo(page, 100_000);
			await page.click(q("textarea[name=question]"));
			const longQuestion = "What drives base flow in late summer? ".repeat(24);
			await page.type(longQuestion);
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".pending .waiting"));
			assert.equal(await page.evaluate<boolean>(inChat(q(".pending .waiting"))), true, "the waiting line is on screen once a question taller than the chat is sent");
			await scrollChatTo(page, 100);
			await page.evaluate("__harness.listeners.stage.forEach((listener) => { listener({ stage: 'writing' }); })");
			await page.waitFor(byText(".pending .waiting", "Writing the answer"));
			assert.equal(await scrollOf(page, "#scroll"), 100, "a progress update while waiting leaves the chat where the reader scrolled it");
			await releaseReply(page);
			await page.waitFor(`document.querySelectorAll('.replies > li').length === 7 && ${q(".pending")} === null`);
			assert.deepEqual(
				[await scrollOf(page, "#scroll"), await page.evaluate(`${q(".to-answer")}.checkVisibility() && ${q(".to-answer")}.textContent`)],
				[100, "Answer ready"],
				"the answer that arrives leaves it there too, and a button says it is ready",
			);
			await page.click(q(".to-answer"));
			assert.equal(await page.evaluate<boolean>(atChatTop(".replies > li:last-child .answer")), true, "the button shows its start, also under a question taller than the chat");
			assert.equal(await page.evaluate(`${q(".to-answer")}.checkVisibility()`), false, "the button goes once its answer is shown");

			await page.type(longQuestion);
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".pending .waiting"));
			await releaseReply(page);
			await page.waitFor(`document.querySelectorAll('.replies > li').length === 8 && ${q(".pending")} === null`);
			await page.waitFor("document.getAnimations().every((each) => each.playState !== 'running')");
			const fromTop = await page.evaluate<number>(`${q(".replies > li:last-child .answer")}.getBoundingClientRect().top - ${q("#scroll")}.getBoundingClientRect().top - ${String(fadeHeight)}`);
			assert.ok(Math.abs(fromTop) < 7, `the answer starts at the top of the chat, give or take the 6px it rises as it appears, not ${String(fromTop)}px from it`);
			assert.equal(await page.evaluate(`${q(".to-answer")}.checkVisibility()`), false, "a student who stayed at the end is shown the start of the answer without a press");

			await page.click(q("[role=tab][aria-label=Map]"));
			await page.waitFor(q(".topic-row"));
			await page.click(q(".topic-row"));
			await page.waitFor(byText("#topic .primary-small", "Ask about it"));
			await page.click(byText("#topic .primary-small", "Ask about it"));
			await page.waitFor(q(".pending .waiting"));
			assert.equal(await page.evaluate<boolean>(inChat(q(".pending .waiting"))), true, "the waiting line of a question asked from the Map is on screen too");
		},
		{ width: 760, height: 520 },
	),
);

test("the chat runs behind the message box and never below it, its last message ends 26px above the box however tall the box is, and what is moved to or answered comes into view above the box", { skip }, async (t: TestContext) => {
	const longQuestion = "What drives base flow in late summer? ".repeat(24);
	for (const size of [{ width: 1280, height: 800 }, { width: 760, height: 520 }]) {
		await withWindow(
			t,
			"set=small&replies=6",
			async (page) => {
				const inWindow = `in a ${String(size.width)}px window`;
				const measure = async (): Promise<{ boxHeight: number; lastMessageAboveBox: number; scrolled: number }> => {
					await nextFrame(page);
					return page.evaluate(`(() => { const box = ${q(".composer .box")}.getBoundingClientRect(); return { boxHeight: box.height, lastMessageAboveBox: Math.round(box.top - ${q(".replies > li:last-child")}.getBoundingClientRect().bottom), scrolled: ${q("#scroll")}.scrollTop }; })()`);
				};
				await openChat(page, 6);
				await scrollChatTo(page, 100_000);
				const atRest = await measure();
				assert.equal(atRest.lastMessageAboveBox, 26, `at the end of the chat ${inWindow}`);
				await page.click(q("textarea[name=question]"));
				await page.type(longQuestion);
				const grown = await measure();
				assert.ok(grown.boxHeight > atRest.boxHeight + 100, `the box grew ${inWindow}`);
				assert.equal(grown.lastMessageAboveBox, 26, `still at the end once the box has grown ${inWindow}`);
				assert.deepEqual(
					await page.evaluate<number[]>(`["What is base flow?", ${JSON.stringify(longQuestion)}].map((words) => { const field = ${q("textarea[name=question]")}; field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); return Math.round(${q(".composer .box")}.getBoundingClientRect().top - ${q(".replies > li:last-child")}.getBoundingClientRect().bottom); })`),
					[26, 26],
					`the end of the chat moves with the box at once, not a moment later ${inWindow}`,
				);

				await scrollChatTo(page, 300);
				assert.deepEqual(
					await page.evaluate(`(() => { const box = ${q(".composer .box")}.getBoundingClientRect(); const chatAt = (x, y) => document.elementFromPoint(x, y).closest("#scroll") !== null; return { beside: chatAt(box.left - 6, box.top + 20), belowCorner: chatAt(box.left + 1, box.bottom - 1), below: chatAt(box.left + 60, box.bottom + 8) }; })()`),
					{ beside: true, belowCorner: false, below: false },
					`the chat reaches down beside the box and stops before its lower corners ${inWindow}`,
				);
				await page.evaluate(`(() => { const [before, next] = [...document.querySelectorAll(".replies > li:nth-child(3) button")]; ${q("#scroll")}.scrollTop += next.getBoundingClientRect().top - ${q(".composer .box")}.getBoundingClientRect().top - 20; before.focus({ preventScroll: true }); window.__next = next; })()`);
				assert.equal(await page.evaluate<boolean>(inChat("window.__next")), false, `the next button starts out behind the box ${inWindow}`);
				await page.key("Tab", "Tab", 9);
				assert.equal(await page.evaluate<boolean>(`document.activeElement === window.__next && ${inChat("window.__next")}`), true, `Tab brings the button it moves to above the box ${inWindow}`);

				await holdReplies(page);
				const reading = await scrollChatTo(page, 40);
				await page.click(q("textarea[name=question]"));
				const typeOver = async (question: string): Promise<{ boxHeight: number; scrolled: number }> => {
					await page.evaluate(`${q("textarea[name=question]")}.select()`);
					await page.type(question);
					const { boxHeight, scrolled } = await measure();
					return { boxHeight, scrolled };
				};
				assert.deepEqual(
					[await typeOver("What is base flow?"), await typeOver(longQuestion)],
					[{ boxHeight: atRest.boxHeight, scrolled: reading }, { boxHeight: grown.boxHeight, scrolled: reading }],
					`the text being read stays where it is while the box shrinks and grows ${inWindow}`,
				);
				await page.key("Enter", "Enter", 13);
				await page.waitFor(q(".pending .waiting"));
				assert.equal((await measure()).lastMessageAboveBox, 26, `the waiting line of a question asked from far up ${inWindow}`);
				await page.evaluate(`(() => { const { openSource } = tutor; tutor.openSource = async (...given) => ({ ...(await openSource(...given)), marked: "Base flow comes from groundwater. ".repeat(12) }); __harness.answer = "Groundwater does. [1]"; })()`);
				await releaseReply(page);
				await page.waitFor(`document.querySelectorAll('.replies > li').length === 7 && ${q(".pending")} === null`);
				assert.equal((await measure()).lastMessageAboveBox, 26, `its answer ${inWindow}`);
				await page.waitFor(byText(".replies > li:last-child .preview-text", "Base flow comes from groundwater. Base flow"));
				await scrollChatTo(page, 100_000);
				assert.equal((await measure()).lastMessageAboveBox, 26, `the hidden preview of a source in the last line adds no room to the end ${inWindow}`);
			},
			size,
		);
	}
});

test("nothing is drawn over the chat above the message box, and a source preview scrolled down to the box goes behind it", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=6",
		async (page) => {
			const boxTop = `${q(".composer .box")}.getBoundingClientRect().top`;
			const drawnOnTop = (across: string, fromBoxTop: number): Promise<string> =>
				page.evaluate(`(() => { const all = new CSSStyleSheet(); all.replaceSync("*, ::before, ::after { pointer-events: auto !important; }"); document.adoptedStyleSheets = [all]; const top = document.elementFromPoint(${across}, ${boxTop} + ${String(fromBoxTop)}); document.adoptedStyleSheets = []; return top.closest("#scroll, .composer").className; })()`);
			await openChat(page, 6);
			await scrollChatTo(page, 300);
			for (const above of [1, 14, 27]) assert.equal(await drawnOnTop(`${q(".composer .box")}.getBoundingClientRect().left + 100`, -above), "scroll", `${String(above)}px above the box`);

			await page.evaluate(`(() => { const [before, next] = [...document.querySelectorAll(".replies > li:nth-child(3) .cite")]; ${q("#scroll")}.scrollTop += next.getBoundingClientRect().top - ${q("#scroll")}.getBoundingClientRect().top - 40; before.focus({ preventScroll: true }); window.__next = next; })()`);
			await page.key("Tab", "Tab", 9);
			const preview = "window.__next.nextElementSibling";
			await page.waitFor(`document.activeElement === window.__next && getComputedStyle(${preview}).visibility === "visible"`);
			await page.evaluate(`${q("#scroll")}.scrollTop -= ${boxTop} - 20 - window.__next.getBoundingClientRect().bottom`);
			assert.equal(await page.evaluate<boolean>(`(() => { const shown = ${preview}.getBoundingClientRect(); return shown.top < ${boxTop} && shown.bottom > ${boxTop} + 10; })()`), true, "the preview reaches past the top of the box");
			assert.equal(await drawnOnTop(`${preview}.getBoundingClientRect().left + 100`, 10), "composer", "the box is drawn over the preview");
		},
		{ width: 760, height: 520 },
	),
);

test("each Guide me step shows its question and choices, then its waiting line, above the message box, however many steps came before", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=6",
		async (page) => {
			await page.evaluate(guideReplies(`turns.length < 8 ? ${hintStep} : { shown: "problem", message: "That step did not go through." }`));
			await openChat(page, 6);
			await holdReplies(page);
			await scrollChatTo(page, 100_000);
			await page.evaluate(`${guideMeThrough}.click()`);
			const hidden: string[] = [];
			const mustShow = async (name: string, selector: string): Promise<void> => {
				if (!(await page.evaluate<boolean>(inChat(selector)))) hidden.push(name);
			};
			const mustShowWhole = async (name: string): Promise<void> => {
				await mustShow(`the whole panel of ${name}, which fits in the chat`, q(".guide-panel"));
				const belowFade = `${q(".guide-question")}.getBoundingClientRect().top >= ${q("#scroll")}.getBoundingClientRect().top + ${String(fadeHeight)}`;
				if (!(await page.evaluate<boolean>(belowFade))) hidden.push(`the question of ${name}, under the fade of the top bar`);
			};
			for (let step = 1; step <= 8; step++) {
				await mustShow(`the waiting line before step ${String(step)}`, q(".guide .waiting"));
				await releaseReply(page);
				await page.waitFor(onStep(step));
				await page.evaluate(`Promise.all(${q(".guide-card")}.getAnimations().map((a) => a.finished))`);
				if (step <= 3) await mustShowWhole(`step ${String(step)}`);
				await mustShow(`the last choice of step ${String(step)}`, "[...document.querySelectorAll('.guide .choice')].at(-1)");
				if (step === 3) {
					await page.evaluate(`${q(".guide [aria-label='Free response']")}.click()`);
					await mustShowWhole("step 3 with Free response chosen");
					await page.evaluate(`${q(".guide [aria-label='Multiple choice']")}.click()`);
				}
				await page.evaluate(`${q(".guide .choice")}.click()`);
			}
			await releaseReply(page);
			await page.waitFor(q(".guide .failed"));
			await mustShow("the message that the next step failed", q(".guide .failed"));
			assert.deepEqual(hidden, [], "nothing new is left out of sight");
		},
		{ width: 760, height: 520 },
	),
);

test("the Undo notice stays clear of the question box, its open menu, the chat rows, their menu and the last answer's buttons, Undo works with search open, a question can be typed and sent while it shows, a file dragged in covers the open menu, and on Files the notice rests at the bottom of the window", { skip }, async (t: TestContext) => {
	for (const size of [
		{ width: 1280, height: 800 },
		{ width: 760, height: 620 },
	]) {
		await withWindow(
			t,
			"set=small&replies=3",
			async (page) => {
				const edges = (): Promise<{ notice: number; noticeEnds: number; noticeLeft: number; sidebarRight: number; box: number; buttonsEnd: number }> =>
					page.evaluate(`(() => { const box = (e) => e.getBoundingClientRect(); return { notice: box(${q(".toast")}).top, noticeEnds: box(${q(".toast")}).bottom, noticeLeft: box(${q(".toast")}).left, sidebarRight: box(${q(".sidebar")}).right, box: box(${q(".composer .box")}).top, buttonsEnd: box(${q(".replies > li:last-child .answer-acts button")}).bottom }; })()`);
				const inWindow = `in a ${String(size.width)}px window`;
				await openChat(page, 3);
				await page.evaluate("(() => { const wait = setTimeout; window.setTimeout = (run, ms) => wait(run, ms === 7000 ? 60000 : ms); })()");
				await page.evaluate(`${byText(".chat-row", "How is a rating curve")}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 200 }))`);
				await page.waitFor(q(".popup"));
				await page.click(byText(".popup .menu-item", "Delete"));
				await page.waitFor(q(".toast-undo"));
				await page.evaluate(`(() => { ${q(".toast-text")}.textContent = "hydrology-week-01-groundwater-and-the-water-cycle.pdf was removed, so questions search all files again"; ${q("#scroll")}.scrollTop = 1e6; return Promise.all(${q(".toast")}.getAnimations().map((each) => each.finished)).then(() => true); })()`);
				const first = await edges();
				assert.ok(first.noticeEnds <= first.box, `the notice ends above the question box ${inWindow}: ${JSON.stringify(first)}`);
				assert.ok(first.notice >= first.buttonsEnd, `a long notice starts below the last answer's buttons ${inWindow}: ${JSON.stringify(first)}`);
				assert.ok(first.noticeLeft >= first.sidebarRight, `a long notice leaves the chat rows and their More buttons clear ${inWindow}: ${JSON.stringify(first)}`);

				await page.evaluate(`${byText(".chat-row", "What is base flow")}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: innerHeight - 20 }))`);
				await page.waitFor(q(".popup"));
				assert.equal(await page.evaluate<boolean>(`(() => { const item = ${byText(".popup .menu-item", "Delete")}; const r = item.getBoundingClientRect(); return item.contains(document.elementFromPoint(r.right - 8, (r.top + r.bottom) / 2)); })()`), true, `Delete in a low chat row's menu lies over the notice ${inWindow}`);
				await page.key("Escape", "Escape", 27);
				await page.waitFor(`${q(".popup")} === null`);

				await openSearch(page);
				await page.waitFor(q(".scrim"));
				assert.equal(await page.evaluate<boolean>(`(() => { const undo = ${q(".toast-undo")}; const r = undo.getBoundingClientRect(); return undo.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)); })()`), true, `Undo can be pressed with search open ${inWindow}`);
				await page.key("Escape", "Escape", 27);
				await page.waitFor(`${q(".scrim")} === null`);

				await page.click(q(".mode-button"));
				await page.waitFor(q(".mode-menu"));
				assert.equal(await page.evaluate<boolean>(`(() => { const r = ${q(".toast")}.getBoundingClientRect(); return document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)?.closest(".mode-menu") !== null; })()`), true, `the open mode menu lies over the notice ${inWindow}`);
				const drag = (type: string): string => `(() => { const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File([], "new-a.pdf")); document.body.firstElementChild.dispatchEvent(new DragEvent(${JSON.stringify(type)}, { bubbles: true, cancelable: true, dataTransfer })); })()`;
				await page.evaluate(drag("dragenter"));
				await page.waitFor(q(".drop-overlay"));
				assert.equal(await page.evaluate<boolean>(`(() => { const r = ${q(".mode-menu")}.getBoundingClientRect(); ${q(".drop-overlay")}.style.pointerEvents = "auto"; return document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)?.closest(".drop-overlay") !== null; })()`), true, `a file dragged in shows its drop card over the open mode menu ${inWindow}`);
				await page.evaluate(drag("dragleave"));
				await page.waitFor(`${q(".drop-overlay")} === null`);
				await page.click(q(".mode-button"));

				await page.click(q("textarea[name=question]"));
				await page.type("Where does base flow\ncome from in\nlate summer?");
				const grown = await edges();
				assert.ok(grown.box < first.box, `the question box grew ${inWindow}`);
				assert.ok(grown.noticeEnds <= grown.box, `the notice ends above a question three lines long ${inWindow}: ${JSON.stringify(grown)}`);

				await page.click(q(".replies > li:last-child .cite"));
				await page.waitFor(`${q(".source-scroll .row.marked")} !== null && ${sidebarsRest}`);
				await page.click(q(".composer .send"));
				assert.equal(await page.evaluate<unknown>("__harness.calls.find((each) => each.call === 'ask')?.args[1]"), "Where does base flow\ncome from in\nlate summer?", `Send works beside an open source ${inWindow}`);
				assert.equal(await page.evaluate<boolean>(`${q(".toast-undo")} !== null`), true, `the notice still showed when Send was pressed ${inWindow}`);

				await page.click(q("[role=tab][aria-label=Files]"));
				await page.waitFor(q(".files-screen .scroll"));
				assert.equal(await page.evaluate<number>(`Math.round(innerHeight - ${q(".toast")}.getBoundingClientRect().bottom)`), 20, `with no question box the notice rests 20px above the bottom of the window ${inWindow}`);
			},
			size,
		);
	}
});

test("many quick deletes: the notices stay inside the window and off the message box, the newest in sight and the oldest a scroll away, in a chat, a new chat and on Files", { skip }, async (t: TestContext) => {
	for (const size of [
		{ width: 1280, height: 800 },
		{ width: 760, height: 520 },
		{ width: 380, height: 520 },
		{ width: 380, height: 260 },
	]) {
		await withWindow(
			t,
			"set=big&replies=3",
			async (page) => {
				await openHydrology(page);
				await page.evaluate("(() => { const wait = setTimeout; window.setTimeout = (run, ms) => wait(run, ms === 7000 ? 60000 : ms); })()");
				for (let at = 0; at < 8; at++) {
					await page.evaluate("[...document.querySelectorAll('.class[data-chosen] .chat-item .more')].at(-1).click()");
					await page.waitFor(q(".popup"));
					await page.evaluate(`${byText(".popup .menu-item", "Delete")}.click()`);
				}
				const inPlace = async (where: string): Promise<void> => {
					await page.wait(400);
					const seen = await page.evaluate<{ count: number; top: number; bottom: number; box: number[] | null; undoShown: boolean; oldestShown: boolean }>(`(() => {
						const list = ${q(".toasts")};
						const { top, bottom } = list.getBoundingClientRect();
						const box = ${q(".composer .box")}?.getBoundingClientRect();
						const shown = (undo) => { undo.scrollIntoView({ block: "nearest" }); const r = undo.getBoundingClientRect(); return undo.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)); };
						const undos = [...document.querySelectorAll(".toast-undo")];
						const [undoShown, oldestShown] = [list.scrollTop === 0 && shown(undos[0]), shown(undos.at(-1))];
						list.scrollTop = 0;
						return { count: undos.length, top, bottom: bottom - 24, box: box ? [box.top, box.bottom] : null, undoShown, oldestShown };
					})()`);
					const said = `${where} at ${String(size.width)}x${String(size.height)}: ${JSON.stringify(seen)}`;
					assert.equal(seen.count, 8, said);
					assert.ok(seen.top >= 48 && seen.bottom <= size.height, `inside the window ${said}`);
					const noRoom = where === "with a long question" && size.height === 260;
					assert.ok(noRoom || seen.box === null || seen.bottom <= (seen.box[0] ?? 0) || seen.top + 8 >= (seen.box[1] ?? 0), `off the message box ${said}`);
					assert.ok(seen.undoShown && seen.oldestShown, `the newest shows and the oldest can be scrolled to ${said}`);
				};
				await page.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false });
				await inPlace("in a new chat");
				await page.evaluate(`${q(".class[data-chosen] .chat-row")}.click()`);
				await page.waitFor("document.querySelectorAll('.replies > li').length === 3");
				await inPlace("in a chat");
				await page.evaluate(`(() => { const box = ${q(".composer textarea")}; box.value = "line\\n".repeat(7) + "line"; box.dispatchEvent(new Event("input", { bubbles: true })); })()`);
				await inPlace("with a long question");
				await page.evaluate(`${q("[role=tab][aria-label=Files]")}.click()`);
				await page.waitFor(q(".files-screen .scroll"));
				await inPlace("on Files");
			},
			{ width: 1280, height: 800 },
		);
	}
});

const noticeStack = (page: WindowPage): Promise<{ whole: boolean[]; cut: number; more: string[]; count: number }> => page.evaluate(`(() => {
	const list = ${q(".toasts")}.getBoundingClientRect();
	const all = [...document.querySelectorAll(".toast")];
	const seen = all.filter((each) => each.getBoundingClientRect().bottom > list.top + 1);
	const whole = seen.map((each) => each.getBoundingClientRect().top >= list.top && [each, each.querySelector(".toast-undo")].every((part) => { const r = part.getBoundingClientRect(); return [r.top + 2, r.bottom - 2].every((y) => each.contains(document.elementFromPoint(r.left + r.width / 2, y))); }));
	return { whole, cut: whole.filter((each) => !each).length, more: [...document.querySelectorAll(".toast-more")].filter((each) => each.checkVisibility({ visibilityProperty: true })).map((each) => each.textContent), count: all.length };
})()`);

test("four quick deletes: every notice in sight is whole with its Undo, one says how many are above it, and the pointer or the cursor brings the rest up whole (issue 915)", { skip }, async (t: TestContext) => {
	for (const size of [{ width: 1280, height: 800 }, { width: 1100, height: 640 }, { width: 760, height: 520 }]) {
		await withWindow(t, "set=big&replies=3", async (page) => {
			const stack = (): ReturnType<typeof noticeStack> => noticeStack(page);
			const small = size.width < 900;
			await openHydrology(page);
			await page.evaluate("(() => { const wait = setTimeout; window.setTimeout = (run, ms) => wait(run, ms === 7000 ? 60000 : ms); })()");
			for (const where of ["in a new chat", "in a chat"]) {
				const inWindow = `${where} at ${String(size.width)}x${String(size.height)}`;
				if (where === "in a chat") {
					await page.evaluate(`${q(".class[data-chosen] .chat-row")}.click()`);
					await page.waitFor("document.querySelectorAll('.replies > li').length === 3");
				}
				for (let at = await page.evaluate<number>("document.querySelectorAll('.toast').length"); at < 4; at++) {
					await page.evaluate("[...document.querySelectorAll('.class[data-chosen] .chat-item .more')].at(-1).click()");
					await page.waitFor(q(".popup"));
					await page.evaluate(`${byText(".popup .menu-item", "Delete")}.click()`);
				}
				await page.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false });
				await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 200 });
				await page.wait(400);
				const resting = await stack();
				assert.deepEqual([resting.count, resting.cut], [4, 0], `${inWindow}: ${JSON.stringify(resting)}`);
				assert.ok(resting.whole.length >= (small ? 1 : 2), `${inWindow}: ${JSON.stringify(resting)}`);
				assert.deepEqual(resting.more, [`${String(4 - resting.whole.length)} more`], inWindow);

				const undo = await page.centreOf(q(".toast-undo"));
				await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: undo.x, y: undo.y });
				await page.wait(100);
				assert.deepEqual((await stack()).whole, [true, true, true, true], `under the pointer ${inWindow}`);
				await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 200 });
				await page.evaluate("[...document.querySelectorAll('.toast-undo')].at(-1).focus()");
				await page.wait(100);
				assert.deepEqual((await stack()).whole, [true, true, true, true], `with the cursor on the oldest ${inWindow}`);
				await page.evaluate(`${questionBox}.focus()`);
				await page.wait(100);
				assert.deepEqual(await stack(), resting, `as before once the cursor left ${inWindow}`);
			}
		}, { width: 1280, height: 800 });
	}
});

test("a file that was not added stays told with files of other classes that are ready or refused, and under deletes: four notices, some of several lines, are never cut, and Open goes to the ready files (issue 915)", { skip }, async (t: TestContext) => {
	for (const size of [{ width: 1280, height: 800 }, { width: 760, height: 520 }]) {
		await withWindow(t, "set=big&replies=3", async (page) => {
			const at = `${String(size.width)}x${String(size.height)}`;
			const first = q(".toasts > .toast:last-child");
			const open = async (className: string): Promise<void> => {
				await page.evaluate(`${byText(".class-toggle", className)}.click()`);
				await page.waitFor(`${byText(".class-toggle", className)}.getAttribute("aria-current") === "true"`);
			};
			const add = async (className: string, name: string): Promise<void> => {
				await open(className);
				await page.evaluate(`(() => { const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File(["words"], ${JSON.stringify(name)})); ${q(".app")}.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer })); })()`);
			};
			const ends = async (imported: boolean): Promise<void> => {
				await page.waitFor("window.__ends !== undefined");
				await page.evaluate(`(() => { const end = __ends; __ends = undefined; end(${String(imported)}); })()`);
			};
			await page.evaluate(`(() => {
				const wait = setTimeout;
				window.setTimeout = (run, ms) => wait(run, ms === 7000 ? 60000 : ms);
				tutor.importFiles = (className, paths, batch) => new Promise((done) => {
					window.__ends = (imported) => {
						for (const file of paths) for (const listener of __harness.listeners.progress) listener({ step: "finished", file, imported, message: "", length: imported ? "4 pages" : null, batch });
						done({ shown: "done", className, files: paths.map((file) => ({ file, imported, message: "" })), stopped: false });
					};
				});
			})()`);
			await add("Cell Biology", "Week 3 - Membranes, transport and signalling between cells.pdf");
			await add("Medieval Trade", "towns.pdf");
			await add("Cell Biology", "Week 4 - The cell cycle.pdf");
			await open("Hydrology");
			await ends(false);
			await page.waitFor(`${first}?.textContent.includes("was not added to Cell Biology.") === true`);
			await ends(true);
			await page.waitFor(`${q(".toast-open")} !== null`);
			assert.match(await page.evaluate<string>(`${q(".toast-text")}.textContent`), /Week 3.* was not added to Cell Biology\. See Files in that class\. Your new file in Medieval Trade is ready\.$/);
			for (let deleted = 0; deleted < 3; deleted++) {
				await page.evaluate("[...document.querySelectorAll('.class[data-chosen] .chat-item .more')].at(-1).click()");
				await page.waitFor(q(".popup"));
				await page.evaluate(`${byText(".popup .menu-item", "Delete")}.click()`);
			}
			await ends(false);
			await page.waitFor(`${q(".toast-text")}.textContent.includes("Week 4")`);
			await page.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false });
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 200 });
			await page.wait(400);
			const resting = await noticeStack(page);
			assert.deepEqual([resting.count, resting.cut], [4, 0], `${at}: ${JSON.stringify(resting)}`);
			assert.deepEqual(resting.more, [`${String(4 - resting.whole.length)} more`], at);
			await page.evaluate(`${q(".toast-open")}.focus()`);
			await page.wait(100);
			assert.deepEqual((await noticeStack(page)).whole, [true, true, true, true], `with the cursor on Open ${at}`);
			await page.evaluate(`${q(".toast-open")}.click()`);
			await page.waitFor(`${byText(".class-toggle", "Medieval Trade")}.getAttribute("aria-current") === "true"`);
			assert.match(await page.evaluate<string>(`${first}.querySelector(".toast-text").textContent`), /was not added to Cell Biology\. See Files in that class\.$/, "only the words that are done with go");
		}, { width: 1280, height: 800 });
	}
});

test("in a small window the newest notice stands alone and says how many are under it, opens to the rest under the pointer or the cursor, leaves the whole of Search, a refusal, Review and Files reachable, and going does not move the page", { skip }, async (t: TestContext) => {
	for (const size of [{ width: 400, height: 640 }, { width: 760, height: 520 }, { width: 640, height: 360 }]) {
		await withWindow(t, "set=big&replies=3", async (page) => {
			const inWindow = `at ${String(size.width)}x${String(size.height)}`;
			const newestOnly = [true, false, false, false, false];
			const inSight = "(e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }";
			const undosInSight = (): Promise<boolean[]> => page.evaluate(`[...document.querySelectorAll(".toast-undo")].map(${inSight})`);
			const clears = async (selector: string, what: string): Promise<void> => {
				const { bottom, top } = await page.evaluate<{ bottom: number; top: number }>(`(() => { const last = [...document.querySelectorAll(${JSON.stringify(selector)})].at(-1); last.scrollIntoView({ block: "nearest" }); return { bottom: last.getBoundingClientRect().bottom, top: ${q(".toast")}.getBoundingClientRect().top }; })()`);
				assert.ok(bottom <= top, `${what} can be scrolled clear of the notice ${inWindow}: ${String(bottom)} over ${String(top)}`);
			};
			await page.evaluate(recordLiveRegions);
			await page.evaluate(oneReviewCard);
			await openHydrology(page);
			await page.evaluate("(() => { const wait = setTimeout; window.__due = []; window.setTimeout = (run, ms) => (ms === 7000 ? window.__due.push(run) : wait(run, ms)); })()");
			for (let at = 0; at < 5; at++) {
				await page.evaluate("[...document.querySelectorAll('.class[data-chosen] .chat-item .more')].at(-1).click()");
				await page.waitFor(q(".popup"));
				await page.evaluate(`${byText(".popup .menu-item", "Delete")}.click()`);
			}
			if (size.width === 640) {
				await page.send("Emulation.setDeviceMetricsOverride", { width: 640, height: 400, deviceScaleFactor: 1, mobile: false });
				await page.evaluate("document.querySelector('.class[data-chosen] [aria-label^=\"New chat\"]').click()");
				await page.waitFor(q(".begin"));
				await page.evaluate("document.querySelector('.toast-undo').focus()");
				await page.wait(100);
				assert.deepEqual((await undosInSight()).slice(0, 3), [true, true, true], "in a new chat the others come up over the message box");
				await page.evaluate(`${questionBox}.focus()`);
			}
			await page.evaluate(`${q(".class[data-chosen] .chat-row")}.click()`);
			await page.waitFor("document.querySelectorAll('.replies > li').length === 3");
			await page.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false });
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 200 });
			await page.wait(400);
			await saidSince(page);
			assert.deepEqual(await undosInSight(), newestOnly, `only the newest shows ${inWindow}`);
			assert.equal(await page.evaluate(`${q(".toast-more")}.checkVisibility() && ${q(".toast-more")}.textContent`), "4 more");
			await clears(".replies > li:last-child button", "the last answer's buttons");

			const { x, y } = await page.centreOf(q(".toast-text"));
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
			await page.tick();
			assert.deepEqual((await undosInSight()).slice(0, 2), [true, true], `the pointer brings the others up ${inWindow}`);
			for (const step of [4, 5, 6, 7]) {
				for (const older of [1, 2]) {
					await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 200 });
					await page.wait(50);
					const from = await page.centreOf(q(".toast-undo"));
					await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...from });
					await page.tick();
					const to = await page.centreOf(`document.querySelectorAll(".toast-undo")[${String(older)}]`);
					const steps = Math.ceil((from.y - to.y) / step);
					for (let at = 1; at <= steps; at++) {
						await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + ((to.x - from.x) * at) / steps, y: Math.max(to.y, from.y - step * at) });
						await page.tick();
					}
					assert.ok(await page.evaluate(`document.querySelectorAll(".toast-undo")[${String(older)}].matches(":hover")`), `the pointer reaches older Undo ${String(older)}, ${String(step)}px at a time ${inWindow}`);
				}
			}
			await page.evaluate(`${q(".toasts")}.scrollTop = -1000`);
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 200 });
			await page.wait(100);
			assert.deepEqual(await undosInSight(), newestOnly, `the newest is back when the pointer leaves ${inWindow}`);
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 200 });
			await page.evaluate("[...document.querySelectorAll('.toast-undo')].at(-1).focus()");
			assert.equal((await undosInSight()).at(-1), true, `the cursor brings the oldest up ${inWindow}`);
			await page.evaluate(`${questionBox}.focus()`);
			await page.wait(100);
			assert.deepEqual(await undosInSight(), newestOnly, `the newest is back when the cursor leaves ${inWindow}`);
			assert.deepEqual(await saidSince(page), [], `folding and unfolding say nothing ${inWindow}`);

			await page.evaluate(`${q(".search")}.click()`);
			await page.wait(100);
			const search = await page.evaluate<{ ends: number; top: number }>(`({ ends: ${q(".palette")}.getBoundingClientRect().bottom, top: ${q(".toast")}.getBoundingClientRect().top })`);
			assert.ok(search.ends <= search.top, `Search ends above the notice ${inWindow}: ${JSON.stringify(search)}`);
			assert.deepEqual(await undosInSight(), newestOnly);
			await page.key("Escape", "Escape", 27);

			await page.evaluate(`${q("[role=tab][aria-label=Review]")}.click()`);
			await page.waitFor(byText(".review-screen .big-button", "Start review"));
			await page.evaluate(`${byText(".review-screen .big-button", "Start review")}.click()`);
			await page.waitFor(q(".q-card .big-button kbd"));
			await clears(".review-screen .scroll button", "the last button of Review");
			await page.evaluate(`${q("[role=tab][aria-label=Files]")}.click()`);
			await page.waitFor(q(".files-screen .scroll"));
			await clears(".files-screen .scroll button", "the last button of Files");

			await page.evaluate(`${q(".files-screen .scroll")}.scrollTop = 1e6`);
			const reading = (): Promise<number> => page.evaluate("Math.round([...document.querySelectorAll('.files-screen .scroll button')].at(-1).getBoundingClientRect().top)");
			const before = await reading();
			for (let round = 0; round < 5; round++) {
				await page.evaluate("window.__due.splice(0).forEach((run) => run())");
				await page.tick();
			}
			await page.waitFor(`${q(".toast")} === null`);
			assert.equal(await reading(), before, `the page stays where it was when the notices go ${inWindow}`);
			await page.evaluate(`${q(".files-screen .scroll")}.scrollTop = 0`);
			await page.evaluate(`${q("[role=tab][aria-label=Ask]")}.click()`);
			await page.waitFor(q(".replies"));
		}, { width: 1280, height: 800 });
	}
});

const hintOf = (selector: string): string => `(() => {
	const e = ${selector};
	const s = getComputedStyle(e, "::after");
	const at = e.getBoundingClientRect();
	const moved = new DOMMatrix(s.transform);
	const left = at.left + parseFloat(s.left) + moved.e;
	const top = at.top + parseFloat(s.top) + moved.f;
	const right = left + parseFloat(s.width) + parseFloat(s.paddingLeft) + parseFloat(s.paddingRight);
	const bottom = top + parseFloat(s.height) + parseFloat(s.paddingTop) + parseFloat(s.paddingBottom);
	const cutBy = left < 0 || top < 0 || right > innerWidth || bottom > innerHeight ? ["window"] : [];
	for (let each = e; each !== document.body; each = each.parentElement) {
		const box = each.getBoundingClientRect();
		if (getComputedStyle(each).overflow !== "visible" && (left < box.left || top < box.top || right > box.right || bottom > box.bottom)) cutBy.push(each.className);
	}
	const covers = [...e.parentElement.children].filter((each) => {
		const box = each.getBoundingClientRect();
		return each !== e && left < box.right && right > box.left && top < box.bottom && bottom > box.top;
	}).map((each) => each.textContent);
	return { shown: s.display !== "none" && s.opacity === "1", cutBy, covers };
})()`;
const pointAt = async (page: WindowPage, selector: string): Promise<void> => {
	await page.waitFor(settledUnderPointer(selector));
	await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...(await page.centreOf(selector)) });
};
const deleteOtherClasses = async (page: WindowPage): Promise<void> => {
	await page.evaluate("(() => { const all = tutor.listClasses; tutor.listClasses = () => all().then((view) => ({ ...view, classes: view.classes.slice(0, 1) })); })()");
	for (const more of ["Cell Biology", "Medieval Trade"].map((name) => q(`.class-row [aria-label='More for ${name}']`))) {
		await page.click(more);
		await page.waitFor(byText(".popup .menu-item", "Delete"));
		await page.click(byText(".popup .menu-item", "Delete"));
		await page.waitFor(`${more} === null`);
	}
};

test("each hint shows whole when the pointer rests on its control, the + hint stays off its open menu and New class off the name being typed, and a hint in the Map's topic sidebar leaves nothing to scroll sideways", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		const showsWhole = async (what: string, selector: string): Promise<void> => {
			await pointAt(page, selector);
			assert.equal(await page.waitUntil(`${hintOf(selector)}.shown`), true, `${what}: the hint shows`);
			assert.deepEqual(await page.evaluate<string[]>(`${hintOf(selector)}.cutBy`), [], `${what}: nothing cuts the hint`);
		};
		await showsWhole("the bar on a class card", q(".class-card .bar"));
		const bar = await page.centreOf(q(".class-card .bar"));
		await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: bar.x, y: bar.y - 6 });
		await page.wait(700);
		assert.equal(await page.evaluate(`${hintOf(q(".class-card .bar"))}.shown`), true, "the bar's hint also shows from just above its thin line");
		await showsWhole("… on a class card", q(".class-card .more"));
		await openFiles(page);
		await showsWhole("… on a file card", q(".file-card .more"));
		await showsWhole("… on the last chat of a class", q(".class[data-open=true] .chat-item:last-child .more"));
		await page.click(q("[role=tab][aria-label=Ask]"));
		await showsWhole("+", q(".plus-button"));
		await page.click(q(".plus-button"));
		await page.waitFor(q(".plus .menu"));
		assert.equal(await page.evaluate<boolean>(`${hintOf(q(".plus-button"))}.shown`), false, "the + hint does not cover the open menu");
		await page.click(q(".plus-button"));

		const newClass = q(".section-head [aria-label='New class']");
		await showsWhole("+ beside Classes", newClass);
		await page.click(newClass);
		await page.waitFor(q(".make input"));
		assert.equal(await page.evaluate<boolean>(`${hintOf(newClass)}.shown`), false, "the + hint does not cover the name being typed");
		await page.key("Escape", "Escape", 27);

		await openMapTopic(page);
		await page.evaluate(`(() => { const link = ${q(".citing-page")}; link.dataset.tip = "Open Chapter 4 – Groundwater and base flow (a first look at aquifers).pdf"; link.scrollIntoView({ block: "center" }); })()`);
		await showsWhole("the page that links to a topic, in a file with a long name", q(".citing-page"));
		assert.equal(await page.evaluate<number>(`${q(".topic-scroll")}.scrollWidth - ${q(".topic-scroll")}.clientWidth`), 0, "the topic sidebar has nothing to scroll sideways");
		await page.click(q("[role=tab][aria-label=Ask]"));

		await deleteOtherClasses(page);
		await page.click(q(".chat-item .more"));
		const move = q(".popup .menu-item:disabled");
		await showsWhole("Move to another class, with no other class", move);
		assert.deepEqual(await page.evaluate<string[]>(`${hintOf(move)}.covers`), [], "the Move hint covers no other row of its menu");
		assert.equal(await page.evaluate<string>(`getComputedStyle(${move}).opacity`), "1", "the greyed Move row does not fade its hint");
	}),
);

const oneReviewCard = `(() => {
	tutor.reviewOverview = () => Promise.resolve({ shown: "overview", classes: [{ name: "Hydrology", due: 1, minutes: 1, total: 1, totalMinutes: 1, daily: 6, week: [], next: null, topics: [] }] });
	tutor.startReview = (className) => Promise.resolve({ shown: "started", className, cards: [{ id: 1, question: "What feeds base flow?", file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-hydrology-week-01.pdf-3" }], total: 1, trouble: null });
})()`;
const startReviewOfOneCard = async (page: WindowPage): Promise<void> => {
	await page.click(q("[role=tab][aria-label=Review]"));
	await page.waitFor(byText(".review-screen .big-button", "Start review"));
	await page.click(byText(".review-screen .big-button", "Start review"));
	await page.waitFor(q(".q-card .big-button kbd"));
};

test("a menu row that cannot be chosen looks faded, and a Review button's shortcut is as readable as the button's words", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate("tutor.chooseFiles = () => new Promise(() => undefined)");
		await openHydrology(page);
		await page.click(q(".plus-button"));
		await page.click(byText(".plus .menu-item", "Add files"));
		await page.click(q(".plus-button"));
		await page.waitFor(q(".plus .menu-item:disabled"));
		assert.equal(await page.evaluate<string>(`getComputedStyle(${q(".plus .menu-item:disabled")}).opacity`), "0.5");

		await page.evaluate(oneReviewCard);
		await page.click(byText(".class-toggle", "Hydrology"));
		await startReviewOfOneCard(page);
		const [words, shortcut] = await page.evaluate<string[][]>(`[${q(".q-card .big-button")}, ${q(".q-card .big-button kbd")}].map((e) => { const s = getComputedStyle(e); return [s.color, s.opacity]; })`);
		assert.deepEqual(shortcut, words);
	}),
);

const contrastOver = `((behind, colour) => {
	const paint = new OffscreenCanvas(1, 1).getContext("2d");
	const [mark, ground] = [colour, "transparent"].map((top) => {
		for (const each of [...behind, top]) {
			paint.fillStyle = each;
			paint.fillRect(0, 0, 1, 1);
		}
		const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].map((each) => (each / 255 <= 0.04045 ? each / 255 / 12.92 : ((each / 255 + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
	});
	return Math.max(mark, ground) / Math.min(mark, ground);
})`;
const groundsOf = `((e) => {
	const grounds = [];
	for (let each = e; each !== null; each = each.parentElement) grounds.unshift(getComputedStyle(each).backgroundColor);
	return grounds;
})`;
const ringContrast = `(() => {
	const e = document.activeElement;
	const s = getComputedStyle(e);
	return s.outlineStyle === "none" ? 0 : ${contrastOver}(${groundsOf}(parseFloat(s.outlineOffset) < 0 ? e : e.parentElement), s.outlineColor);
})()`;

const markContrast = (mark: string, part: "backgroundColor" | "color" | "stroke", track: string): string => `(() => {
	const [mark, track] = [${q(mark)}, ${q(track)}];
	const under = ${groundsOf}(track);
	return ${contrastOver}("${part}" === "stroke" ? [...under, getComputedStyle(track).stroke] : under, getComputedStyle(mark)["${part}"]);
})()`;

test("the marks that show progress stand out at least 3 to 1 from their tracks, in light and dark, with Increase contrast on or off, on Home, the Map and Review", { skip }, async (t: TestContext) => {
	for (const [look, contrast] of [["light", "no-preference"], ["dark", "no-preference"], ["light", "more"], ["dark", "more"]] as const) {
		await withWindow(t, "set=small&replies=2", async (page) => {
			const standsOut = async (what: string, ...of: Parameters<typeof markContrast>): Promise<void> => {
				await page.waitFor(`${q(of[0])} !== null && document.getAnimations().every((each) => each.playState !== "running")`);
				const found = await page.evaluate<number>(markContrast(...of));
				assert.ok(found >= 3, `${what} is ${found.toFixed(2)} to 1 from its track in ${look}, contrast ${contrast}`);
			};
			await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: look }, { name: "prefers-contrast", value: contrast }] });
			await page.evaluate(`(() => {
				const info = { name: "Hydrology", due: 2, minutes: 2, total: 2, totalMinutes: 2, daily: 6, week: [{ date: "2026-12-23", label: "Today", count: 2 }, { date: "2026-12-24", label: "Thu", count: 0 }], next: null, topics: [{ file: "hydrology-week-01.pdf", questions: 2, strength: 3 }] };
				tutor.reviewOverview = () => Promise.resolve({ shown: "overview", classes: [info] });
			})()`);
			await standsOut("a class's progress on Home", ".class-card .fill", "backgroundColor", ".class-card .bar");
			await standsOut("the chat to pick up on Home", ".resume-tile", "color", ".resume-tile");
			await openHydrology(page);
			await page.click(q("[role=tab][aria-label=Map]"));
			await standsOut("a file's ring on the Map", ".ring-value", "stroke", ".ring-track");
			await standsOut("a topic's bar on the Map", ".mini-bar .fill:not([style='width: 0%'])", "backgroundColor", ".mini-bar");
			await standsOut("a topic's dot on the Map", ".topic-dot[data-state=asked]", "backgroundColor", ".topic-row");
			await page.click(q("[role=tab][aria-label=Review]"));
			await standsOut("a topic's strength in Review", ".pips i.on", "backgroundColor", ".pips i:not(.on)");
			await standsOut("today's bar in Review", ".week .today i", "backgroundColor", ".rv-panel");
		});
	}
});

test("the hint words in an empty field stand out at least 4.5 to 1, in light and dark, in New class, Review and the message box", { skip }, async (t: TestContext) => {
	for (const look of ["light", "dark"]) {
		await withWindow(t, "set=small", async (page) => {
			const readable = async (where: string, field: string): Promise<void> => {
				await page.waitFor(field);
				const contrast = await page.evaluate<number>(`${contrastOver}(${groundsOf}(${field}), getComputedStyle(${field}, "::placeholder").color)`);
				assert.ok(contrast >= 4.5, `${where}, ${look}: ${contrast.toFixed(2)} to 1`);
			};
			await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: look }] });
			await page.evaluate(oneReviewCard);
			await page.click(q("[aria-label='New class']"));
			await readable("New class", q(".make input"));
			await page.key("Escape", "Escape", 27);
			await openHydrology(page);
			await page.waitFor(q("textarea[name=question]"));
			await page.evaluate(`${q(".ghost")}?.remove(), ${q("textarea[name=question]")}.removeAttribute("data-suggests")`);
			await readable("the message box", q("textarea[name=question]"));
			await startReviewOfOneCard(page);
			await readable("Review", q(".q-card textarea"));
		});
	}
});

const edgeContrast = (target: string): string => `(() => {
	const e = ${target};
	const s = getComputedStyle(e);
	const under = ${groundsOf}(e.parentElement);
	const colour = parseFloat(s.borderTopWidth) > 0 ? s.borderTopColor : (/^(rgba?\\([^)]*\\)|color\\([^)]*\\))/.exec(s.boxShadow)?.[0] ?? "transparent");
	return ${contrastOver}(s.boxShadow.includes("inset") || parseFloat(s.borderTopWidth) > 0 ? [...under, s.backgroundColor] : under, colour);
})()`;
const wordContrast = (target: string): string => `${contrastOver}(${groundsOf}(${target}), getComputedStyle(${target}).color)`;

test("contrast (goal): the words on a selected row stand out 4.5 to 1 and the ring of a name field 3 to 1, and with Increase contrast on so do the edges of fields and selected rows, in light and dark", { skip }, async (t: TestContext) => {
	for (const look of ["light", "dark"]) {
		for (const contrast of ["no-preference", "more"]) {
			await withWindow(t, "set=small&replies=2", async (page) => {
				const seen: string[] = [];
				const atLeast = async (least: number, what: string, measured: string): Promise<void> => {
					const found = await page.evaluate<number>(measured);
					if (found < least) seen.push(`${what} ${found.toFixed(2)}`);
				};
				const edges = async (...of: string[]): Promise<void> => {
					for (const each of contrast === "more" ? of : []) {
						await page.waitFor(q(each));
						await page.waitFor("document.getAnimations().every((each) => each.playState !== 'running')");
						await atLeast(3, each, edgeContrast(q(each)));
					}
				};
				await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: look }, { name: "prefers-contrast", value: contrast }] });
				await page.evaluate(oneReviewCard);
				await page.click(q("[aria-label='New class']"));
				await page.waitFor(q(".make input"));
				await atLeast(3, "New class", edgeContrast(q(".make input")));
				await pressEsc(page);
				await openSearch(page);
				await page.waitFor(q(".palette li[aria-selected=true] kbd"));
				await atLeast(4.5, "a hint in Search", wordContrast(q(".palette li[aria-selected=true] small")));
				await atLeast(4.5, "the key in Search", wordContrast(q(".palette li[aria-selected=true] kbd")));
				await edges(".palette li[aria-selected=true]", ".nav-row[aria-current]");
				await pressEsc(page);
				await openChat(page, 2);
				await edges(".composer .box", ".chat-row[aria-current]", ".tab[aria-selected=true]");
				await page.click(q(".replies > li:last-child .sources-line"));
				await page.click(q(".source-pill"));
				await page.waitFor(q(".source-pill[aria-pressed=true]"));
				await atLeast(4.5, "the open source's page", wordContrast(q(".source-pill[aria-pressed=true] .pill-place")));
				await edges(".source-pill[aria-pressed=true]", ".source-pill:not([aria-pressed=true])");
				await pressEsc(page);
				await openMapTopic(page);
				await page.waitFor("document.getAnimations().every((each) => each.playState !== 'running')");
				await atLeast(4.5, "the chosen topic's page", wordContrast(q(".topic-row[aria-current] .span")));
				await edges(".topic-row[aria-current]");
				await startReviewOfOneCard(page);
				await edges(".q-card textarea", ".q-card .quiet-button");
				assert.deepEqual(seen, [], `${look}, contrast ${contrast}`);
			});
		}
	}
});

test("a source's number takes a press 24px wide and high, numbers side by side never take each other's, and only the last answer shows its buttons at rest", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2", async (page) => {
		await page.evaluate("(() => { const { showConversation } = tutor; tutor.showConversation = async (...given) => { const view = await showConversation(...given); view.replies[1].answer = 'Base flow is steady. [1] It comes from groundwater. [1][2][1]'; return view; }; })()");
		await openChat(page, 2);
		await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
		const areas = await page.evaluate<{ left: number; right: number; height: number }[]>(`[...document.querySelectorAll(".replies > li:last-child .cite")].map((e) => { const { left, right, top, bottom } = e.getBoundingClientRect(); const s = getComputedStyle(e, "::before"); return { left: left + parseFloat(s.left), right: right - parseFloat(s.right), height: bottom - top - parseFloat(s.top) - parseFloat(s.bottom) }; })`);
		const [, first, second, third] = areas;
		assert.ok(first !== undefined && second !== undefined && third !== undefined && areas.length === 4);
		assert.ok(areas.every((each) => each.right - each.left >= 24 && each.height >= 24), JSON.stringify(areas));
		assert.ok(first.right <= second.left && second.right <= third.left, JSON.stringify(areas));
		const shown = "[...document.querySelectorAll('.replies .answer-acts')].map((e) => getComputedStyle(e).opacity)";
		assert.deepEqual(await page.evaluate<string[]>(shown), ["0", "1"]);
		await holdReplies(page);
		await page.click(questionBox);
		await page.type("How is it measured?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".reply.pending"));
		await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
		assert.deepEqual(await page.evaluate<string[]>(shown), ["0", "1"], "the last answer keeps its buttons while the next question is waiting");
	}),
);

test("the keyboard focus ring stands out at least 3 to 1 from what is behind it, in light and dark, on a tab, a menu row and Undo, and a menu opened with the mouse shows none", { skip }, async (t: TestContext) => {
	for (const look of ["light", "dark"]) {
		await withWindow(t, "set=small", async (page) => {
			const ringStandsOut = async (where: string, target: string): Promise<void> => {
				await page.waitFor(`document.activeElement === ${target}`);
				const contrast = await page.evaluate<number>(ringContrast);
				assert.ok(contrast >= 3, `${where}, ${look}: ${contrast.toFixed(2)} to 1`);
			};
			await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: look }] });
			await openHydrology(page);
			await page.waitFor(q(".chat-item .more"));
			await page.evaluate(`${q("[role=tab][aria-label=Ask]")}.focus()`);
			await page.key("ArrowRight", "ArrowRight", 39);
			await ringStandsOut("a tab", q("[role=tab][aria-label=Review]"));

			await page.click(q(".chat-item .more"));
			await page.waitFor(`document.activeElement === ${byText(".popup .menu-item", "Rename")}`);
			assert.equal(await page.evaluate<number>(ringContrast), 0, "a menu opened with the mouse shows no ring");
			await page.key("ArrowDown", "ArrowDown", 40);
			await page.key("ArrowDown", "ArrowDown", 40);
			await ringStandsOut("Delete in a menu", byText(".popup .menu-item", "Delete"));

			await page.click(byText(".popup .menu-item", "Delete"));
			await page.waitFor(q(".toast-undo"));
			await page.evaluate(`${q(".toast-undo")}.focus()`);
			await page.key("Shift", "ShiftLeft", 16);
			await page.key("Tab", "Tab", 9, 8);
			await page.key("Tab", "Tab", 9);
			await ringStandsOut("Undo", q(".toast-undo"));
		});
	}
});

test("the keyboard focus ring shows whole on every row and button of the class list, and clear of a class's name", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.evaluate("tutor.ask = () => Promise.resolve({ shown: 'problem', message: 'No answer.' })");
		await page.type("What is a losing stream?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".draft-row"));
		await page.waitFor(`${q(".chat-item .more")} !== null && ${q(".tree")}.getAnimations({ subtree: true }).every((each) => each.playState !== "running")`);
		await page.key("Tab", "Tab", 9);
		const rings = await page.evaluate<{ control: string; contrast: number; cutBy: string[] }[]>(`[...document.querySelectorAll(".class-row button, .chat-item:not([inert]) button")].map((e) => {
			e.focus();
			const s = getComputedStyle(e);
			const reach = parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset);
			const at = e.getBoundingClientRect();
			const cutBy = [];
			for (let each = e.parentElement; each !== document.body; each = each.parentElement) {
				const box = each.getBoundingClientRect();
				if (getComputedStyle(each).overflow !== "visible" && (at.left - reach < box.left || at.top - reach < box.top || at.right + reach > box.right || at.bottom + reach > box.bottom)) cutBy.push(each.className);
			}
			return { control: e.className, contrast: parseFloat(s.outlineWidth) < 2 ? 0 : ${ringContrast}, cutBy };
		})`);
		assert.deepEqual([...new Set(rings.map((each) => each.control))].sort(), ["chat-row", "class-fold", "class-toggle", "draft-row", "icon-button add", "icon-button small more"]);
		assert.deepEqual(rings.filter((each) => each.contrast < 3 || each.cutBy.length > 0), []);
		const crossed = await page.evaluate<string[]>(`[...document.querySelectorAll(".class-toggle")].filter((e) => { e.focus(); const s = getComputedStyle(e); const words = document.createRange(); words.selectNodeContents(e.querySelector(".label")); return words.getBoundingClientRect().right + 1 > e.getBoundingClientRect().right + parseFloat(s.outlineOffset); }).map((e) => e.textContent)`);
		assert.deepEqual(crossed, [], "the ring runs through a class's name");
	}),
);

test("the class you are in and its chats, or Home, lie on the one panel of the page's colour, which runs into the page at every width, also beside a scroll bar that takes room", { skip }, async (t: TestContext) => {
	for (const [sidebar, scrollBars] of [[220, undefined], [264, "always"], [360, "always"]] as const) {
		await withWindow(
			t,
			`set=big&sidebar=${String(sidebar)}`,
			async (page) => {
				const panel = `(() => {
					const box = (e) => { const { left, right, top, bottom } = e.getBoundingClientRect(); return { left, right, top, bottom }; };
					const page = getComputedStyle(document.body).backgroundColor;
					return { found: [...document.querySelectorAll(".sidebar, .sidebar *")].filter((e) => getComputedStyle(e).backgroundColor === page).map(box), around: box(${q(".class[data-chosen]")} ?? ${q(".home-place")}) };
				})()`;
				const joined = `(({ found: [one, ...more], around }) => more.length === 0 && one?.left === 8 && one.right === ${String(sidebar)} && Math.abs(one.top - around.top) < 1 && Math.abs(one.bottom - around.bottom) < 1)(${panel})`;
				const where = `${String(sidebar)}px wide`;
				await page.waitFor(q(".class-fold"));
				assert.ok(await page.evaluate<boolean>(joined), `Home, ${where}: ${JSON.stringify(await page.evaluate(panel))}`);
				await openChat(page, 1);
				await page.waitFor(joined);
				const lines = await page.evaluate<number[][]>(`[[".search .icon", ".nav-row .icon", ".class-toggle .swatch"], [".search .label", ".nav-row .label", ".class-toggle .label", ".chat-row .label"]].map((each) => [...new Set(each.map((selector) => document.querySelector(selector).getBoundingClientRect().left))])`);
				assert.deepEqual(lines, [[20], [46]], `the icons and the words do not line up, ${where}`);
				await page.evaluate(`${q(".tree")}.scrollTop = 40`);
				await page.waitFor(joined);
				if (sidebar === 360) await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
				const sliding = await page.evaluate<boolean>(`(${q(".class[data-chosen] .class-fold")}.click(), ${q(".tree")}.getAnimations({ subtree: true }).some((each) => each.transitionProperty === "height"))`);
				assert.equal(sliding, sidebar !== 360, "folding slides, but not for someone who asked for less motion");
				await page.waitFor(`${q(".tree")}.getAnimations({ subtree: true }).every((each) => each.playState !== "running") && ${joined}`);
				assert.equal(await page.evaluate<number>("[...document.querySelectorAll('.class[data-chosen] .chat-item')].filter((e) => e.offsetHeight > 0).length"), 1, "a folded class shows its open chat alone");
			},
			undefined,
			scrollBars,
		);
	}
});

test("in a class with more chats than fit, opening a chat that is in sight leaves the class list where it was, and so do deleting it and going back to the class by its name", { skip }, (t: TestContext) =>
	withWindow(t, "set=big", async (page) => {
		await openHydrology(page);
		const chat = byText(".chat-row", "What is base flow (Hydrology 21)");
		const listRests = `${q(".tree")}.getAnimations({ subtree: true }).length === 0`;
		await page.waitFor(`${chat} !== undefined && ${listRests}`);
		await page.evaluate(`${chat}.scrollIntoView({ block: "center" })`);
		const before = await scrollOf(page, ".tree");
		assert.ok(before > 200, `the list is scrolled well away from the class's own row: ${String(before)}px`);
		const chatOpens = `${chat}.matches("[aria-current]") && ${listRests}`;

		await page.click(chat);
		await page.waitFor(chatOpens);
		assert.equal(await scrollOf(page, ".tree"), before, "opening a chat in sight");

		await page.click(q(".nav-row"));
		await page.waitFor(q(".class-card"));
		await page.evaluate(`${q(".tree")}.scrollTop = 0`);
		await page.click(byText(".class-toggle", "Hydrology"));
		await page.waitFor(chatOpens);
		assert.equal(await scrollOf(page, ".tree"), 0, "pressing the class's name, with its open chat far below");

		await page.evaluate(`${q(".tree")}.scrollTop = ${String(before)}`);
		await page.evaluate(`(() => { const e = ${chat}; const r = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); })()`);
		const remove = byText(".popup .menu-item", "Delete");
		await page.waitFor(remove);
		await page.click(remove);
		await page.waitFor(`${chat} === undefined && ${listRests}`);
		assert.equal(await scrollOf(page, ".tree"), before, "deleting the open chat");
	}),
);

test("a question in a chat far down the class list puts the chat first and shows it there, and nothing in the list moves when the answer comes", { skip }, (t: TestContext) =>
	withWindow(t, "set=big&replies=1", async (page) => {
		await openHydrology(page);
		const chat = byText(".chat-row", "What is base flow (Hydrology 21)");
		const listRests = `${q(".tree")}.getAnimations({ subtree: true }).length === 0`;
		await page.waitFor(`${chat} !== undefined && ${listRests}`);
		await page.evaluate(`${chat}.scrollIntoView({ block: "center" })`);
		await page.click(chat);
		await page.waitFor(`${chat}.matches("[aria-current]") && document.querySelectorAll(".replies > li").length === 1 && ${listRests}`);
		const rows = "[...document.querySelectorAll('.chat-row')].map((e) => [e.textContent, e.getBoundingClientRect().top])";
		const first = `${q(".chat-row")}.textContent`;
		assert.match(await page.evaluate<string>(first), /Hydrology 40/, "opening a chat leaves the order");

		await holdReplies(page);
		await page.click(q("textarea[name=question]"));
		await page.type("How is it measured?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(`${first}.includes("Hydrology 21") && ${listRests}`);
		assert.equal(await page.evaluate(inClassList(".chat-row[aria-current]")), true, "the open chat's row is in sight at its new place");
		const whileAsking = await page.evaluate<unknown[]>(rows);

		await releaseReply(page);
		await page.waitFor(`document.querySelectorAll(".replies > li").length === 2 && ${q(".reply.pending")} === null`);
		await page.wait(100);
		assert.deepEqual(await page.evaluate<unknown[]>(rows), whileAsking);

		await page.evaluate(`${q(".tree")}.scrollTop = 600`);
		await page.click(q("textarea[name=question]"));
		await page.type("And in winter?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(`${q(".reply.pending")} !== null && ${listRests}`);
		await page.wait(100);
		assert.equal(await scrollOf(page, ".tree"), 600, "the next question in the chat that is first already moves no row, so the list stays where it is");
	}),
);

test("Move to another class keeps every class inside the window, on a chat low in the list and with more classes than fit", { skip }, async (t: TestContext) => {
	const lowestChat = "[...document.querySelectorAll('.chat-row')].filter((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + 20, r.top + r.height / 2)); }).at(-1)";
	const openMenu = async (page: WindowPage, chat: string): Promise<void> => {
		await page.waitFor(chat);
		await page.evaluate(`(() => { const e = ${chat}; const r = e.getBoundingClientRect(); e.closest('li').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 10 })); })()`);
		await page.wait(150);
	};
	const moveTo = async (page: WindowPage): Promise<void> => {
		await page.click(byText(".popup .menu-item", "Move to another class"));
		await page.waitFor(byText(".popup .menu-title", "Move to"));
	};
	const cutOff = "[...document.querySelectorAll('.popup .menu-item')].filter((e) => { const r = e.getBoundingClientRect(); return r.top < 0 || r.bottom > innerHeight; }).map((e) => e.textContent)";
	await withWindow(
		t,
		"set=big",
		async (page) => {
			await openHydrology(page);
			await openMenu(page, lowestChat);
			assert.equal(await page.evaluate<number>("innerHeight - document.querySelector('.popup').getBoundingClientRect().top"), 190, "the chat's own menu keeps its place");
			await moveTo(page);
			assert.equal(await page.evaluate<number>("document.querySelectorAll('.popup .menu-item').length"), 9);
			assert.deepEqual(await page.evaluate<string[]>(cutOff), []);
		},
		{ width: 900, height: 600 },
	);
	await withWindow(
		t,
		"set=small&moreClasses=20",
		async (page) => {
			await openHydrology(page);
			await openMenu(page, byText(".chat-row", "What is base flow"));
			await moveTo(page);
			assert.deepEqual(await page.evaluate<{ top: number; bottom: number }>("(() => { const r = document.querySelector('.popup').getBoundingClientRect(); return { top: r.top, bottom: innerHeight - r.bottom }; })()"), { top: 8, bottom: 8 });
			assert.deepEqual(await page.evaluate<number[]>("[...new Set([...document.querySelectorAll('.popup .menu-item')].map((e) => e.offsetHeight))]"), [28], "the rows scroll instead of shrinking");
			await page.click(byText(".popup .menu-item", "Seminar 20"));
			await page.waitFor(`${q(".toast-text")}?.textContent.includes('Seminar 20')`);
		},
		smallest,
	);
});

test("code in a question and its answer keeps its lines and indentation", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const question = "What does this loop do?\nfor x in scores:\n    total += x";
		const answer = "for x in scores:\n    if x > 1:\n        total += x\n    count += 1";
		await page.evaluate(`__harness.answer = ${JSON.stringify(answer)}`);
		await openHydrology(page);
		await page.click(q("textarea[name=question]"));
		await page.type(question);
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".replies .answer .text"));
		assert.equal(await page.evaluate<string>(`${q(".replies .question")}.innerText`), question);
		assert.equal(await page.evaluate<string>(`${q(".replies .answer .text")}.innerText`), answer);
	}),
);

test("code and lists in an answer (goal): in the smallest window long code scrolls sideways in its own box and stays there on a minute tick, nothing reaches past the conversation's column, a source preview in code is not cut off, and a screen reader is told of the code and the lists", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small",
		async (page) => {
			const code = 'for x in scores:\n    if x > 1 and x < 200 and x not in broken_gauges and x not in frozen_gauges:\n        total += x';
			const answer = `${"The gauges are read once a day. ".repeat(12)}Add them in a loop [1]:\n\n\`\`\`python\n${code} [2]\n\`\`\`\n\n1. Read the gauges [1].\n   - Skip a broken one, and any gauge that was moved during the storm that week\n2. Add them up:\n   \`\`\`\n   ${"total + ".repeat(20)}1\n   \`\`\``;
			await page.evaluate(`__harness.answer = ${JSON.stringify(answer)}`);
			await openHydrology(page);
			await page.click(q("textarea[name=question]"));
			await page.type("What does this loop do?");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".replies .answer .points"));
			await page.waitFor(`${q(".replies .answer")}.getAnimations().every((each) => each.playState === 'finished')`);

			const box = q(".answer .code code");
			const sizes = await page.evaluate<{ inside: number; wide: number; past: string[] }>(`(() => {
				const end = ${q(".column")}.getBoundingClientRect().right;
				const drawn = [...document.querySelectorAll(".answer .text, .answer .code, .answer .points")];
				return { inside: ${box}.scrollWidth, wide: ${box}.clientWidth, past: drawn.filter((each) => each.getBoundingClientRect().right > end).map((each) => each.textContent) };
			})()`);
			assert.ok(sizes.inside > sizes.wide, `the long line is cut to the box and scrolls: ${JSON.stringify(sizes)}`);
			assert.deepEqual(sizes.past, []);
			assert.match(await page.evaluate<string>(`getComputedStyle(${box}).fontFamily`), /^ui-monospace/);
			assert.ok((await page.evaluate<string>(`${box}.innerText`)).startsWith(code));

			await page.evaluate(`${box}.scrollLeft = 60`);
			await page.tick();
			assert.equal(await page.evaluate<number>(`${box}.scrollLeft`), 60);

			for (const [edge, side] of [["start", "below"], ["end", "above"]] as const) {
				await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
				await page.waitFor(`getComputedStyle(${q(".code .preview")}).visibility === 'hidden'`);
				await page.evaluate(`${q(".code .cite")}.scrollIntoView({ block: "${edge}", inline: "nearest" })`);
				await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...(await page.centreOf(q(".code .cite"))) });
				await page.waitFor(`getComputedStyle(${q(".code .preview")}).visibility === 'visible'`);
				await page.evaluate(`Promise.all(${q(".code .preview")}.getAnimations().map((each) => each.finished)).then(() => true)`);
				const preview = await page.evaluate<{ below: number; above: number; offCentre: number; heldBy: string; roomInBox: number; font: string }>(`(() => {
					const [chip, shown] = [${q(".code .cite-wrap")}, ${q(".code .preview")}];
					const [c, p] = [chip.getBoundingClientRect(), shown.getBoundingClientRect()];
					return { below: Math.round(p.top - c.bottom), above: Math.round(c.top - p.bottom), offCentre: Math.round(Math.abs(p.left + p.right - c.left - c.right) / 2 - Math.abs(parseFloat(shown.style.getPropertyValue("--nudge")))), heldBy: shown.offsetParent.tagName, roomInBox: ${box}.scrollHeight - ${box}.clientHeight, font: getComputedStyle(shown).fontFamily };
				})()`);
				assert.deepEqual({ gap: preview[side], offCentre: preview.offCentre, heldBy: preview.heldBy, roomInBox: preview.roomInBox }, { gap: 8, offCentre: 0, heldBy: "PRE", roomInBox: 0 }, `with room only ${side} it, the preview sits by its button, held by the code block and not by the part of it that scrolls`);
				assert.doesNotMatch(preview.font, /monospace/);
			}

			await page.send("Accessibility.enable");
			const tree = (await page.send("Accessibility.getFullAXTree")) as { nodes: { ignored: boolean; role?: { value: string }; name?: { value: string } }[] };
			const told = tree.nodes.filter((each) => !each.ignored).map((each) => `${each.role?.value ?? ""} ${each.name?.value ?? ""}`.trim());
			assert.deepEqual(told.filter((each) => /^(group Code|code|ListMarker .*)$/.test(each)).sort(), ["ListMarker 1.", "ListMarker 2.", "ListMarker •", "code", "code", "group Code", "group Code"]);
		},
		smallest,
	),
);

test("the source panel slides in and out at the window's right edge while the chat narrows and widens with it, the number clicked stays in view, and with reduced motion nothing moves", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=12",
		async (page) => {
			const edges = "[document.querySelector('.main'), document.querySelector('.source-panel')].map((e) => Math.round(e?.getBoundingClientRect()[e.className === 'main' ? 'right' : 'left'] ?? innerWidth))";
			const halfway = (button: string): Promise<number[]> =>
				page.evaluate(`(() => { ${q(button)}.click(); for (const slide of document.querySelector('.app').getAnimations()) { slide.pause(); slide.currentTime = 65; } return ${edges}; })()`);
			const finish = async (): Promise<number[]> => {
				await page.evaluate("document.querySelector('.app').getAnimations().forEach((slide) => { slide.finish(); })");
				await page.waitFor(sidebarsRest);
				return page.evaluate(edges);
			};
			const cite = ".replies > li:nth-child(6) .cite";
			const close = ".source-panel:not([inert]) .back";
			await openChat(page);
			await page.evaluate(`${q(cite)}.scrollIntoView({ block: "end" })`);
			const width = await page.evaluate<number>("innerWidth");
			const open = [width - 360, width - 360];
			await page.evaluate(`${questionBox}.focus({ preventScroll: true })`);
			await page.type("How does the water table change what a well can give in a dry summer?");
			const box = `[${questionBox}.clientHeight, ${questionBox}.scrollHeight]`;
			const [oneLine = 0] = await page.evaluate<number[]>(box);
			const boxFits = (lines: string): string => `(([shown, words]) => shown === words && shown ${lines} ${String(oneLine)})(${box})`;
			for (const [button, ends] of [[cite, open], [close, [width, width]]] as const) {
				const [chat = 0, panel = 0] = await halfway(button);
				assert.equal(chat, panel, `on ${button} the chat ends where the panel starts, all the way`);
				assert.ok(panel > width - 360 && panel < width, `on ${button} the panel is on its way at ${String(panel)}px`);
				assert.deepEqual(await finish(), ends);
				await page.waitFor(`document.querySelectorAll('.source-panel').length === ${button === cite ? "1" : "0"}`);
				assert.ok(await page.waitUntil(boxFits(button === cite ? ">" : "===")), "the message box shows all lines of a typed question in the narrower chat, and has one line again in the wider one");
				assert.ok(await page.waitUntil(`${q(cite)}.getBoundingClientRect().bottom <= ${q(".composer .box")}.getBoundingClientRect().top`), "the number clicked just above the message box is still in view once the chat has narrowed");
			}
			await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
			assert.deepEqual(await halfway(cite), open);
			assert.equal(await page.evaluate(boxFits(">")), true, "with reduced motion the message box fits its words at once");
			assert.deepEqual(await halfway(close), [width, width]);
			assert.equal(await page.evaluate(q(".source-panel")), null);
		},
		{ width: 940, height: 700 },
	),
);

test("a source's or a topic's header moves the window, but not while Search or a menu is open over it, so a press there reaches what is shown", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=12",
		async (page) => {
			const movesTheWindow = (head: string, over = head): Promise<boolean> =>
				page.evaluate(`(() => {
					const lastDragAreaAt = ${lastDragAreaAt};
					const [head, over] = [${q(head)}, ${q(over)}].map((e) => e.getBoundingClientRect());
					const [left, right, bottom] = [Math.max(head.left, over.left), Math.min(head.right, over.right), Math.min(head.bottom, over.bottom)];
					if (left + 30 > right || bottom - 2 < Math.max(head.top, over.top)) throw new Error("nothing lies over the header here");
					return getComputedStyle(lastDragAreaAt(left + 30, bottom - 2) ?? document.body).webkitAppRegion === 'drag';
				})()`);
			await openMapTopic(page);
			assert.equal(await movesTheWindow(".topic-head"), true);
			await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('search'); })");
			await page.waitFor(cursorOn(q("input[name=query]")));
			assert.equal(await movesTheWindow(".topic-head", "input[name=query]"), false, "a press on Search's field where it lies over the topic's header");
			await pressEsc(page);
			assert.equal(await movesTheWindow(".topic-head"), true, "with Search closed again");

			await page.send("Emulation.setDeviceMetricsOverride", { ...smallest, width: 1100, deviceScaleFactor: 1, mobile: false });
			await openCitation(page);
			for (const [button, menu] of [[".chat-item .more", ".popup"], [".plus-button", ".composer .menu"]] as const) {
				await page.click(q(button));
				await page.waitFor(q(menu));
				assert.equal(await movesTheWindow(".source-head"), false, `with ${menu} open`);
				await pressEsc(page);
				await page.waitFor(`${q(menu)} === null`);
				assert.equal(await movesTheWindow(".source-head"), true, `with ${menu} closed`);
			}
		},
		smallest,
	),
);

async function tooltipBox(page: WindowPage, selector: string): Promise<Box> {
	const { root } = (await page.send("DOM.getDocument", { depth: 0 })) as { root: { nodeId: number } };
	const { nodeId } = (await page.send("DOM.querySelector", { nodeId: root.nodeId, selector })) as { nodeId: number };
	const { node } = (await page.send("DOM.describeNode", { nodeId })) as { node: { pseudoElements?: { pseudoType: string; backendNodeId: number }[] } };
	const tip = node.pseudoElements?.find((each) => each.pseudoType === "after");
	assert.ok(tip, `${selector} draws a tooltip`);
	const { model } = (await page.send("DOM.getBoxModel", { backendNodeId: tip.backendNodeId })) as { model: { border: number[] } };
	const xs = model.border.filter((_, at) => at % 2 === 0);
	const ys = model.border.filter((_, at) => at % 2 === 1);
	return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

const openFile = async (page: WindowPage): Promise<void> => {
	await openFiles(page);
	await page.click(q(".file-card"));
	await page.waitFor(`${q(".source-panel .source-body")} !== null`);
};
const pageWidth = "({ window: innerWidth, html: document.documentElement.scrollWidth, body: document.body.scrollWidth })";

const longClass = "Hydrology and Water Resources Engineering for Drylands and Deltas";
const makeClass = async (page: WindowPage, name: string): Promise<void> => {
	await page.click(q("[aria-label='New class']"));
	await page.waitFor(q(".make input"));
	await page.type(name);
	await page.evaluate(`${q(".make")}.requestSubmit()`);
	await page.waitFor(`${q(".make")} === null && ${byText(".class-toggle", name)} !== undefined`);
};

test("a long class name stops before its row's buttons while they show, and in Move to another class it keeps to its own line and says the whole name on hover", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&sidebar=220", async (page) => {
		await openHydrology(page);
		await page.evaluate(`(() => {
			const classes = [...document.querySelectorAll(".class-toggle .label")].map((e) => ({ name: e.textContent, due: 6, daily: 6, minutes: 5, total: 6, totalMinutes: 5, week: [], next: null, topics: [] }));
			tutor.reviewOverview = () => Promise.resolve({ shown: "overview", classes });
		})()`);
		const names = ["Organic Chemistry II", longClass];
		for (const name of names) await makeClass(page, name);
		for (const name of names) {
			const toggle = byText(".class-toggle", name);
			const room = `(() => { const row = ${toggle}.closest(".class-row"); return row.querySelector(".more .icon").getBoundingClientRect().left - row.querySelector(".label").getBoundingClientRect().right; })()`;
			const buttons = `getComputedStyle(${toggle}.closest(".class-row").querySelector(".more")).opacity`;
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...(await page.centreOf(toggle)) });
			await page.waitFor(`${buttons} === '1'`);
			assert.ok((await page.evaluate<number>(room)) >= 0, `${name} runs into the ... button under the pointer`);
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 400 });
			await page.waitFor(`${buttons} === '0'`);
			assert.ok((await page.evaluate<number>(room)) < 0, `${name} takes the buttons' room while they are hidden`);
			await page.evaluate(`${toggle}.focus()`);
			await page.key("Tab", "Tab", 9);
			await page.waitFor(`${buttons} === '1'`);
			assert.ok((await page.evaluate<number>(room)) >= 0, `${name} runs into the ... button the keyboard is on`);
		}
		const arrow = q(".class-fold");
		const arrowRow = `${arrow}.closest(".class-row")`;
		const shown = `[".label", ".class-fold", ".due", ".more", ".add"].map((part) => ${arrowRow}.querySelector(part)).filter((e) => e !== null && e.offsetWidth > 0 && getComputedStyle(e).opacity === "1")`;
		const together = async (parts: string[]): Promise<void> => {
			await page.waitFor(`${shown}.map((e) => e.className.split(" ").at(-1)).join() === ${JSON.stringify(parts.join())}`);
			assert.ok(await page.evaluate<boolean>(`${shown}.map((e) => e.getBoundingClientRect()).every((each, at, all) => at === 0 || each.left >= all[at - 1].right)`), `a long name and what follows it lie over each other: ${parts.join()}`);
		};
		for (const atRest of [["label", "class-fold", "due"], ["label", "class-fold", "add"]]) {
			await page.evaluate(`${arrowRow}.querySelector(".label").textContent = ${JSON.stringify(longClass)}`);
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 400 });
			await together(atRest);
			const { x, y } = await page.centreOf(arrow);
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
			await together(["label", "class-fold", "more", "add"]);
			assert.ok(await page.evaluate<boolean>(`document.elementFromPoint(${String(x)}, ${String(y)}).closest("button") === ${arrow}`), "the arrow runs away from the pointer");
			await page.click(`${arrowRow}.querySelector(".class-toggle")`);
			await page.waitFor(`${arrow}.closest(".class").dataset.chosen === "true"`);
		}
		await page.click(q(".chat-item .more"));
		await page.click(byText(".popup .menu-item", "Move to another class"));
		await page.waitFor(q(".popup .menu-title"));
		const rows = await page.evaluate<{ name: string; title: string; spills: boolean }[]>(
			"[...document.querySelectorAll('.popup .menu-item')].map((e) => ({ name: e.textContent, title: e.title, spills: e.querySelector('.label').offsetHeight > e.offsetHeight }))",
		);
		assert.ok(rows.some((row) => row.name === longClass));
		assert.deepEqual(rows, rows.map(({ name }) => ({ name, title: name, spills: false })));
	}),
);

test("a class whose chats are folded away says Not answered beside a long name, and its arrow stays where it is under the pointer (issue 1145)", { skip }, (t: TestContext) => {
	const kept = { className: "Hydrology", conversation: null, question: "What is base flow?", mode: "answer", files: [], failed: true, onCard: true };
	return withWindow(t, `set=small&sidebar=220&kept=${encodeURIComponent(JSON.stringify(kept))}`, async (page) => {
		const arrow = q(".class-fold");
		const row = `${arrow}.closest(".class-row")`;
		await page.waitFor(`${q(".draft-row")} !== null`);
		await page.click(arrow);
		for (const chosen of [false, true]) {
			await page.waitFor(`${row}.querySelector(".due")?.textContent === "Not answered"`);
			await page.evaluate(`${row}.querySelector(".label").textContent = ${JSON.stringify(longClass)}`);
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 400 });
			const [name, fold, mark] = await page.evaluate<{ left: number; right: number }[]>(`[".label", ".class-fold", ".due"].map((part) => ${row}.querySelector(part).getBoundingClientRect()).map(({ left, right }) => ({ left, right }))`);
			assert.ok(name && fold && mark && name.right <= fold.left && fold.right <= mark.left && name.right - name.left > 20, JSON.stringify([chosen, name, fold, mark]));
			const { x, y } = await page.centreOf(arrow);
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
			await page.waitFor(`getComputedStyle(${row}.querySelector(".more")).opacity === "1"`);
			assert.equal((await page.centreOf(arrow)).x, x);
			assert.ok(await page.evaluate(`(() => { const mark = ${row}.querySelector(".due"); return mark.offsetWidth === 0 || getComputedStyle(mark).opacity === "0"; })()`), "the mark makes way for the row's buttons");
			if (!chosen) {
				await page.click(`${row}.querySelector(".class-toggle")`);
				await page.waitFor(`${arrow}.closest(".class").dataset.chosen === "true"`);
				await page.waitFor(`${arrow}.getAttribute("aria-expanded") === "true"`);
				await page.click(arrow);
			}
		}
	});
});

test("a chat that was not answered and has a guide under way keeps room for its name beside its mark, inside a class list of any width (issue 1145)", { skip }, async (t: TestContext) => {
	const kept = { className: "Hydrology", conversation: 1, question: "What feeds a spring?", mode: "answer", files: [], failed: true, onCard: true };
	for (const sidebar of [220, 264]) {
		await withWindow(t, `set=small&sidebar=${String(sidebar)}&kept=${encodeURIComponent(JSON.stringify(kept))}`, async (page) => {
			const row = byText(".chat-row", "What is base flow");
			await openHydrology(page);
			await page.evaluate(`${row}.click()`);
			await page.waitFor(`${q(".failed-acts")} !== null`);
			await page.evaluate(guideReplies(hintStep));
			await page.evaluate(`${guideMeThrough}.click()`);
			await page.waitFor(onStep(1));
			await page.evaluate(`${q(".nav-row")}.click()`);
			await page.waitFor(`${row}.querySelector("small") !== null`);
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 400 });
			const [label, marks] = await page.evaluate<[string, string[]]>(`[${row}.getAttribute("aria-label"), [...${row}.querySelectorAll("small")].map((each) => each.textContent)]`);
			assert.match(label, /Guide me, not finished, 1 question not answered$/);
			assert.deepEqual(marks, ["Not answered"]);
			const [name, mark, whole] = await page.evaluate<{ left: number; right: number }[]>(`[${row}.querySelector(".label"), ${row}.querySelector("small"), ${row}].map((each) => each.getBoundingClientRect()).map(({ left, right }) => ({ left, right }))`);
			assert.ok(name && mark && whole && name.right - name.left >= 60 && name.right <= mark.left && mark.right <= whole.right, JSON.stringify([sidebar, name, mark, whole]));
		});
	}
});

test("long file names that start the same can be told apart: Files says the whole name on hover and the + menu's list shows it, and an open file's page shows beside a long class name", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const names = ["CEE_461_Spring_2026_Lecture_01_Base_flow.pdf", "CEE_461_Spring_2026_Lecture_02_Aquifers.pdf"];
		await makeClass(page, longClass);
		await page.evaluate(`Object.assign(__harness, { importPagesPerFile: 1, chosen: ${JSON.stringify(names.map((name) => `/fictional/${name}`))} })`);
		await page.click(q("[role=tab][aria-label=Files]"));
		await page.click(q(".files-head .quiet-button"));
		await page.waitFor("document.querySelectorAll('button.file-open').length === 2");
		assert.deepEqual(await page.evaluate<string[]>("[...document.querySelectorAll('.file-name')].map((e) => e.title)"), names);
		await page.click(q(".file-open"));
		const where = q(".source-name .where");
		await page.waitFor(`${where}?.textContent.includes("Page 1 of 12")`);
		const line = await page.evaluate<{ pageEnds: number; ends: number; cut: boolean }>(
			`(() => { const line = ${where}; const [box, className] = [".page-box", ".of-class"].map((each) => line.querySelector(each)); return { pageEnds: box.getBoundingClientRect().right, ends: line.getBoundingClientRect().right, cut: className.scrollWidth > className.clientWidth }; })()`,
		);
		assert.ok(line.cut && line.pageEnds < line.ends, `the page ends at ${String(line.pageEnds)}px, but its line is cut at ${String(line.ends)}px`);
		await page.click(q("[role=tab][aria-label=Ask]"));
		await page.click(q(".plus-button"));
		await page.click(byText(".menu-item", "Ask about specific files"));
		await page.waitFor(q(".menu.files .menu-item"));
		assert.deepEqual(await page.evaluate<string[]>("[...document.querySelectorAll('.menu.files .label')].filter((e) => e.scrollWidth <= e.clientWidth).map((e) => e.querySelector('.name').textContent)"), names);
	}),
);

test("the side panel's Close tooltip (goal: with a source open, hovering Close shows Close Esc whole inside the window, and the page is no wider than the window), and every button in its header is level with the top bar's", { skip }, async (t: TestContext) => {
	const size = { width: 1040, height: 1024 };
	const panels = [
		{ name: "source", query: "set=big&replies=12", closeSelector: ".source-panel .back[aria-label='Close source']", buttons: ["Close source"], arrange: openCitation },
		{ name: "file", query: "set=small", closeSelector: ".source-panel .back[aria-label='Close file']", buttons: ["Previous page", "Next page", "Close file"], arrange: openFile },
		{ name: "topic", query: "set=small", closeSelector: ".topic-panel .back[aria-label='Close topic']", buttons: ["Close topic"], arrange: openMapTopic },
	];
	for (const panel of panels) {
		await withWindow(
			t,
			panel.query,
			async (page) => {
				const close = q(panel.closeSelector);
				await panel.arrange(page);
				await page.waitFor(sidebarsRest);
				const tops = await page.evaluate<Record<string, number>>("Object.fromEntries([...document.querySelectorAll('.sidebar-button, .source-head button, .topic-head button')].map((each) => [each.getAttribute('aria-label'), each.getBoundingClientRect().top]))");
				assert.deepEqual(tops, Object.fromEntries(["Show or hide sidebar", ...panel.buttons].map((each) => [each, 10])), `${panel.name} open: every button of its header is level with the top bar's`);
				const noWider = { window: size.width, html: size.width, body: size.width };
				assert.deepEqual(await page.evaluate(pageWidth), noWider, `${panel.name} open: the page is no wider than the window before the hover`);

				await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...(await page.centreOf(close)) });
				await page.waitFor(`getComputedStyle(${close}, '::after').opacity === '1'`);
				assert.equal(await page.evaluate<string>(`getComputedStyle(${close}, '::after').content`), '"Close  Esc"');
				const tip = await tooltipBox(page, panel.closeSelector);
				const button = await page.evaluate<Box>(`(() => { const r = ${close}.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`);
				assert.ok(tip.left >= 0 && tip.right <= size.width, `${panel.name} open: the Close tooltip (${String(tip.left)} to ${String(tip.right)}) sits whole inside the ${String(size.width)}px window`);
				assert.ok(tip.top >= button.bottom && tip.left < button.right && tip.right > button.left, `${panel.name} open: the tooltip shows under its Close button`);
				assert.deepEqual(await page.evaluate(pageWidth), noWider, `${panel.name} open: the page is no wider than the window while the tooltip shows`);
			},
			size,
		);
	}
});

test("a Guide me choice grows with its words: beside an open source every line stays clear of its button's edges and no two choices overlap, and a one-line choice stays 44px high", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=1",
		async (page) => {
			const longest = "Rain that soaked into the ground weeks ago and now seeps slowly into the stream.";
			await page.evaluate(`(() => { tutor.guide = async (className) => ({ shown: "hint", className, notice: null, hint: "Reread the notes.", citations: [], question: "What feeds a stream?", choices: ${JSON.stringify([longest, "Rain", longest])} }); })()`);
			await openChat(page, 1);
			await page.click(q(".replies > li .cite"));
			await page.waitFor(q(".source-panel"));
			await page.evaluate(`${q('[aria-label="Guide me through this"]')}.click()`);
			await page.waitFor(q(".choice"));
			await page.evaluate(`Promise.all(${q(".guide-card")}.getAnimations().map((a) => a.finished)).then(() => true)`);
			const choices = await page.evaluate<{ height: number; words: number; above: number; below: number; gap: number }[]>(
				`[...document.querySelectorAll(".choice")].map((each) => { const box = (e) => e.getBoundingClientRect(); const button = box(each); const words = box(each.querySelector("span")); const before = each.previousElementSibling; return { height: button.height, words: words.height, above: words.top - button.top, below: button.bottom - words.bottom, gap: before === null ? 8 : button.top - box(before).bottom }; })`,
			);
			const seen = JSON.stringify(choices);
			assert.equal(choices.length, 3);
			assert.ok((choices[0]?.words ?? 0) > 60, `the longest choice needs three lines or more here: ${seen}`);
			assert.ok(choices.every(({ above, below }) => above >= 6 && below >= 6), `every choice's words stay clear of the top and bottom of its button: ${seen}`);
			assert.ok(choices.every(({ gap }) => gap > 0), `each choice starts below the one before it: ${seen}`);
			assert.equal(choices[1]?.height, 44, "a one-line choice is 44px high");
		},
		{ width: 940, height: 800 },
	),
);

test("source reader (AS-14): the cited words lead, the page picture follows with its highlight, Next swaps in the next page's picture and the page in the header, and Open in Preview names the file and page, then says which page to go to", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3&pictures=1", async (page) => {
		await openChat(page, 3);
		await page.click(q(".replies > li .cite"));
		await page.waitFor("document.querySelector('.source-scroll .page-picture') !== null");
		await page.wait(700);
		const opened = await page.evaluate<{ title: string; where: string; quote: string; marks: number; rows: number; order: string[] }>(`(() => {
			const body = document.querySelector('.source-body');
			return {
				title: document.querySelector('.source-title').textContent,
				where: document.querySelector('#beside-page').textContent,
				quote: body.querySelector('.cited-quote').textContent,
				marks: body.querySelectorAll('.passage-mark').length,
				rows: body.querySelectorAll('.row').length,
				order: [...body.children].map((e) => e.className.split(' ')[0]),
			};
		})()`);
		assert.match(opened.title, /\.pdf$/);
		assert.match(opened.where, /^Page \d+ of 12$/);
		assert.ok(opened.quote.length > 10);
		assert.equal(opened.marks, 1);
		assert.equal(opened.rows, 0, "with a picture the text rows give way to it");
		assert.deepEqual(opened.order, ["cited-quote", "quote-actions", "reader-label", "page-picture", "page-acts"]);
		const cited = Number(/^Page (\d+) of 12$/.exec(opened.where)?.[1]);

		await page.click(q(".source-head button[aria-label='Next page']"));
		await page.waitFor(`document.querySelector('#beside-page').textContent === 'Page ${String(cited + 1)} of 12' && document.querySelector('.page-picture img') !== null`);
		const stepped = await page.evaluate<{ src: string; marks: number; where: string }>(`({ src: decodeURIComponent(document.querySelector('.page-picture img').src), marks: document.querySelectorAll('.passage-mark').length, where: document.querySelector('#beside-page').textContent })`);
		assert.match(stepped.src, new RegExp(`page ${String(cited + 1)}<`));
		assert.equal(stepped.marks, 0);
		assert.equal(stepped.where, `Page ${String(cited + 1)} of 12`);

		await page.click(q(".page-acts button[aria-label='Open in Preview']"));
		await page.waitFor("document.querySelector('.source-body .reader-hint') !== null");
		const calls = await page.evaluate<unknown[][]>("__harness.calls.filter((c) => c.call === 'pagePicture' || c.call === 'openInPreview').map((c) => [c.call, ...c.args])");
		assert.deepEqual(calls.map((each) => each[0]), ["pagePicture", "openInPreview"]);
		assert.deepEqual(calls[1]?.slice(2), [`p-${opened.title}-${String(cited)}`, cited + 1]);
		const hint = await page.evaluate<{ text: string; after: string }>("({ text: document.querySelector('.reader-hint').textContent, after: document.querySelector('.reader-hint').previousElementSibling.className })");
		assert.deepEqual(hint, { text: `Opened in Preview. Go to page ${String(cited + 1)}.`, after: "page-acts" });
	}),
);

test("a long line on Files about a file's new name leaves Add files on one line", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openFiles(page);
		const height = `${byText(".files-head .quiet-button", "Add files")}.getBoundingClientRect().height`;
		const before = await page.evaluate<number>(height);
		await page.evaluate(`${q(".files-title .muted")}.append(" · 1 of 1 file added. Added as “Week 1 - Streamflow and base flow in small rivers and streams (2).pdf”: its name was taken.".repeat(2))`);
		assert.equal(await page.evaluate(height), before);
	}),
);

const readerRests = async (page: WindowPage, place: string, shows = "true"): Promise<void> => {
	let [before, now]: unknown[] = [0, 1];
	while (before !== now) {
		await page.waitFor(`document.querySelector(".source-scroll .page-picture img") !== null && document.getAnimations().every((each) => each.playState !== "running") && (${shows})`);
		before = await page.evaluate(`JSON.stringify(${place})`);
		await nextFrame(page);
		now = await page.evaluate(`JSON.stringify(${place})`);
	}
};

test("source reader: Next, Previous and the arrow keys start at the top of the page, a turn back does too, and opening a source still starts at its cited words", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3&pictures=1", async (page) => {
		await openChat(page, 3);
		await page.click(q(".replies > li .cite"));
		await readerRests(page, `${q(".source-body")}.getBoundingClientRect().top`);
		const area = q(".source-scroll");
		const counter = `${q("#beside-page")}.textContent`;
		const pageTop = (): Promise<number> => page.evaluate(`Math.round(${q(".source-body")}.getBoundingClientRect().top - ${area}.getBoundingClientRect().top)`);
		assert.equal(await page.evaluate(`${area}.scrollTop`), 0);
		const cited = Number(/^Page (\d+) of/.exec(await page.evaluate<string>(counter))?.[1]);
		const turns: [string, number, () => Promise<void>][] = [
			["Next", cited + 1, () => page.evaluate(`${q(".source-head button[aria-label='Next page']")}.click()`)],
			["the arrow key", cited + 2, async () => {
				await page.evaluate(`${area}.focus({ preventScroll: true })`);
				await page.key("ArrowRight", "ArrowRight", 39);
			}],
			["Previous", cited + 1, () => page.evaluate(`${q(".source-head button[aria-label='Previous page']")}.click()`)],
			["a turn back to the cited page", cited, () => page.evaluate(`${q(".source-head button[aria-label='Previous page']")}.click()`)],
		];
		for (const [name, to, turn] of turns) {
			await page.evaluate(`${area}.style.maxHeight = "300px", ${area}.scrollTop = 1e6`);
			assert.ok((await pageTop()) < -20, `${name}: the page is not scrolled`);
			await turn();
			await page.waitFor(`${counter}.startsWith("Page ${String(to)} of") && ${q(".page-picture img")} !== null`);
			assert.ok(Math.abs(await pageTop()) <= 1, `${name} starts at ${String(await pageTop())}px`);
		}
	}),
);

test("source reader: pressing a source's number again goes back to its cited words, after scrolling and after turning pages", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3&pictures=1", async (page) => {
		await openChat(page, 3);
		const cite = q(".replies > li .cite");
		const area = q(".source-scroll");
		const press = async (): Promise<void> => {
			await page.evaluate(`${cite}.click()`);
			await page.waitFor("document.querySelector('.source-scroll .page-picture img') !== null");
		};
		const top = `Math.round(${q(".source-body")}.getBoundingClientRect().top - ${area}.getBoundingClientRect().top)`;
		const quoteTop = (): Promise<number> => page.evaluate(top);
		const counter = `${q("#beside-page")}.textContent`;
		await press();
		const cited = await page.evaluate<string>(counter);
		for (const [width, height] of [[640, 400], [1100, 330], [760, 520]] as const) {
			await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
			await press();
			await readerRests(page, `[${top}, ${area}.clientWidth]`, `innerWidth === ${String(width)} && ${counter} === ${JSON.stringify(cited)}`);
			await page.evaluate(`${area}.scrollTop = 0`);
			const start = await quoteTop();
			for (const turns of [0, 1]) {
				const name = `${String(width)}x${String(height)}, ${String(turns)} pages turned`;
				for (let turned = 0; turned < turns; turned += 1) {
					await page.evaluate(`${q(".source-head button[aria-label='Next page']")}.click()`);
					await page.waitFor("document.querySelector('.page-picture img') !== null");
				}
				await page.evaluate(`${area}.scrollTop = 1e6`);
				assert.ok((await quoteTop()) < start - 20, `${name}: the reader is not scrolled`);
				await press();
				await page.waitUntil(`${counter} === ${JSON.stringify(cited)} && ${top} >= -1 && ${top} <= ${String(start)}`);
				await nextFrame(page);
				const at = await quoteTop();
				assert.ok(at >= -1 && at <= start, `${name}: the cited words are at ${String(at)}px`);
				assert.deepEqual(await page.evaluate("(() => { const up = []; for (let e = document.querySelector('.source-scroll').parentElement; e !== null; e = e.parentElement) if (e.scrollTop !== 0) up.push(e.className); return up; })()"), [], `${name}: nothing around the reader scrolled`);
			}
		}
	}),
);

test("source reader: in Chrome's accessibility tree a turned page has its words and not the cited quote; the cursor on Copy quote goes to the page", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3&pictures=1", async (page) => {
		const told = async (): Promise<string> => {
			const { nodes } = (await page.send("Accessibility.getFullAXTree")) as { nodes: { ignored: boolean; role?: { value: string }; name?: { value: string } }[] };
			return nodes.filter((each) => !each.ignored && each.role?.value === "StaticText").map((each) => each.name?.value ?? "").join(" ");
		};
		const area = q(".source-scroll");
		const words = `[...document.querySelectorAll('.source-body .t')].map((e) => e.textContent)`;
		await openChat(page, 3);
		await page.click(q(".replies > li .cite"));
		await readerRests(page, `${area}.getBoundingClientRect().left`);
		await page.send("Accessibility.enable");
		const quote = await page.evaluate<string>(`${q(".cited-quote")}.textContent`);
		assert.ok((await told()).includes(quote));

		await page.evaluate(`${q("[aria-label='Copy quote']")}.focus()`);
		await page.key("ArrowRight", "ArrowRight", 39);
		await page.waitFor(`${words}.length > 0 && document.querySelector('.page-picture img') !== null`);
		const [first = "", ...others] = await page.evaluate<string[]>(words);
		const heard = await told();
		assert.ok(heard.includes("Text on this page") && heard.includes(first) && heard.includes(others.at(-1) ?? ""));
		assert.equal((await page.evaluate<string>(`${area}.innerText`)).includes(quote), false);
		assert.equal(heard.split(quote).length - 1, await page.evaluate(`${q(".main")}.innerText.split(${JSON.stringify(quote)}).length - 1`), "the reader does not say the quote");
		assert.equal(await page.evaluate(cursorOn(area)), true);
		await page.key("ArrowLeft", "ArrowLeft", 37);
		await page.waitFor(`${words}.length === 0`);
		assert.ok((await page.evaluate<string>(`${area}.innerText`)).includes(quote));
	}),
);

test("source reader: Show the page in Review, pressed again, goes back to the cited words too", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&pictures=1", async (page) => {
		await openHydrology(page);
		await page.evaluate(oneReviewCard);
		await startReviewOfOneCard(page);
		const show = `${byText(".q-actions button", "Show the page")}.click()`;
		const area = q(".source-scroll");
		await page.evaluate(show);
		await readerRests(page, `${area}.getBoundingClientRect().left`);
		await page.evaluate(`${area}.style.maxHeight = "300px", ${area}.scrollTop = 1e6`);
		assert.ok((await page.evaluate<number>(`${area}.scrollTop`)) > 20);
		await page.evaluate(show);
		await page.waitUntil(`${area}.scrollTop === 0`);
		await nextFrame(page);
		assert.equal(await page.evaluate(`${area}.scrollTop`), 0);
	}),
);

test("source reader: in a low, a narrow and a zoomed window with a long or a Hebrew file name, the page arrows and Close stand still in the header through each turn, whole, with the name cut on one line", { skip }, async (t: TestContext) => {
	for (const name of ["Week 1 - Streamflow and base flow in small rivers and streams of dry regions, revised.pdf", "שבוע ראשון - זרימת בסיס בנחלים קטנים ובאזורים יבשים, מהדורה מתוקנת.pdf"]) {
		await withWindow(t, "set=small&replies=3&pictures=1", async (page) => {
			await page.evaluate(`(() => {
				const open = tutor.openSource;
				tutor.openSource = async (...at) => ({ ...(await open(...at)), file: ${JSON.stringify(name)} });
			})()`);
			await openChat(page, 3);
			const buttons = ["Previous page", "Next page", "Close source"].map((each) => q(`.source-head [aria-label='${each}']`));
			const boxes = `[${buttons.join(", ")}].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })`;
			const whole = `[${buttons.join(", ")}].every((e) => { const r = e.getBoundingClientRect(); const on = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const panel = ${q(".source-panel")}.getBoundingClientRect(); return e.contains(on) && r.left >= panel.left && r.right <= Math.min(panel.right, innerWidth) && r.bottom <= innerHeight; })`;
			await page.evaluate(`${q(".replies > li .cite")}.click()`);
			await page.waitFor(`${q(".source-title")}.textContent === ${JSON.stringify(name)} && document.querySelector('.page-picture img') !== null`);
			const cited = await page.evaluate<string>(`${q("#beside-page")}.textContent`);
			for (const [width, height, narrowest] of [[1280, 800, true], [1100, 330, false], [760, 520, false], [640, 400, false], [400, 640, false]] as const) {
				const where = `${String(width)}x${String(height)}, ${name.slice(0, 6)}`;
				await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
				await page.evaluate(`${q(".app")}.style.setProperty("--panel-width", "${narrowest ? "300px" : "360px"}")`);
				await page.evaluate(`${q(".replies > li .cite")}.click()`);
				await readerRests(page, boxes, `innerWidth === ${String(width)} && ${q("#beside-page")}.textContent === ${JSON.stringify(cited)}`);
				const still = await page.evaluate<number[][]>(boxes);
				assert.equal(await page.evaluate(whole), true, `${where}: an arrow or Close is cut`);
				assert.equal(new Set(still.map(([, top]) => top)).size, 1, `${where}: the arrows and Close are not in one row`);
				assert.ok(await page.evaluate<boolean>(`(() => { const e = ${q(".source-title")}; return e.offsetHeight === 24 && e.scrollWidth > e.clientWidth && e.clientWidth > 60; })()`), `${where}: the name is not cut on one line`);
				for (const turn of ["Next page", "Next page", "Previous page"]) {
					const arrow = q(`.source-head [aria-label='${turn}']`);
					await page.click(arrow);
					await page.waitFor("document.querySelector('.page-picture img') !== null");
					assert.deepEqual(await page.evaluate(boxes), still, `${where}: ${turn} moved the header`);
					assert.equal(await page.evaluate(cursorOn(arrow)), true, `${where}: the cursor left ${turn}`);
				}
			}
		});
	}
});

test("speaker notes (ruling 5, vision line 4, #419): a notes source reads slide 2 · speaker notes in the sources list; its reader names the notes in the header and in a label above the quote, and says why its slide's picture carries no mark; slide text and a passage from before the library update read as before", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=1&pictures=1&deck=1", async (page) => {
		await openChat(page, 1);
		const press = async (selector: string): Promise<void> => {
			await page.evaluate(`(${selector}).scrollIntoView({ block: "nearest" })`);
			await page.waitFor(settledUnderPointer(selector));
			await page.click(selector);
		};
		await press(q(".replies > li .sources-line"));
		await page.waitFor("document.querySelectorAll('.sources .source-pill').length === 3");
		const pills = await page.evaluate<{ place: string; label: string }[]>("[...document.querySelectorAll('.sources .source-pill')].map((e) => ({ place: e.querySelector('.pill-place').textContent, label: e.getAttribute('aria-label') }))");
		assert.deepEqual(pills, [
			{ place: "slide 2 · speaker notes", label: "Source 1: Lecture 07 Groundwater.pptx, slide 2 · speaker notes" },
			{ place: "slide 2", label: "Source 2: Lecture 07 Groundwater.pptx, slide 2" },
			{ place: "slide 4", label: "Source 3: Lecture 07 Groundwater.pptx, slide 4" },
		]);

		const reader = async (pill: number, passage: string): Promise<{ where: string; order: string[]; texts: Record<string, string | null>; labelAboveQuote: boolean | null }> => {
			await press(`document.querySelectorAll('.sources .source-pill')[${String(pill)}]`);
			await page.waitFor(`document.querySelector('.source-body')?.dataset.enter.endsWith('-${passage}') && document.querySelector('.source-body .page-picture img') !== null`);
			return page.evaluate(`(() => {
				const body = document.querySelector('.source-body');
				const text = (name) => body.querySelector('.' + name)?.textContent ?? null;
				const label = body.querySelector('.part-label')?.getBoundingClientRect();
				const quote = body.querySelector('.cited-quote').getBoundingClientRect();
				return {
					where: document.querySelector('#beside-page').textContent,
					order: [...body.children].map((e) => e.className.split(' ')[0]),
					texts: { label: text('part-label'), quote: [...body.querySelectorAll('.cited-quote p')].map((line) => line.textContent).join(' '), picture: text('reader-label'), note: text('picture-note') },
					labelAboveQuote: label === undefined ? null : label.bottom <= quote.top && label.left === quote.left,
				};
			})()`);
		};

		const notes = await reader(0, "p-deck-2-notes");
		assert.equal(notes.where, "Slide 2 of 5 · speaker notes");
		assert.deepEqual(notes.order, ["part-label", "cited-quote", "quote-actions", "reader-label", "page-picture", "page-acts", "picture-note"]);
		assert.deepEqual(notes.texts, {
			label: "Speaker notes",
			quote: "Ask the class which kind of aquifer the town of Edrin draws from. It is the unconfined one under the river terrace, which is why its wells fall quickly in a dry summer. The confined aquifer lies deeper, under the Marl clay, and the county keeps it in reserve for drought years. Point out on the map that the clay thins towards the north, where the two aquifers almost meet.",
			picture: "The slide these notes belong to",
			note: "Speaker notes are not on the slide, so its picture carries no mark.",
		});
		assert.equal(notes.labelAboveQuote, true, "the Speaker notes label sits directly above the quote");

		await press(q(".source-head button[aria-label='Next slide']"));
		await page.waitFor("document.querySelector('#beside-page').textContent === 'Slide 3 of 5' && document.querySelector('.page-picture img') !== null");
		const stepped = await page.evaluate<{ labels: number; notes: number; where: string }>("({ labels: document.querySelectorAll('.part-label, .reader-label').length, notes: document.querySelectorAll('.picture-note').length, where: document.querySelector('#beside-page').textContent })");
		assert.deepEqual(stepped, { labels: 0, notes: 0, where: "Slide 3 of 5" });

		const slide = await reader(1, "p-deck-2-slide");
		assert.equal(slide.where, "Slide 2 of 5");
		assert.deepEqual(slide.order, ["cited-quote", "quote-actions", "reader-label", "page-picture", "page-acts", "picture-note"]);
		assert.deepEqual(slide.texts, {
			label: null,
			quote: "Aquifers An aquifer is rock or sediment that holds water and lets it move. A confined aquifer sits between two layers that water cannot pass. An unconfined aquifer is open to the surface through the soil above it.",
			picture: "Where it sits on slide 2",
			note: "A slide is one passage, so its picture carries no mark.",
		});

		const earlier = await reader(2, "p-deck-4-earlier");
		assert.equal(earlier.where, "Slide 4 of 5");
		assert.deepEqual(earlier.order, ["cited-quote", "quote-actions", "reader-label", "page-picture", "page-acts", "picture-note"]);
		assert.deepEqual(earlier.texts, {
			label: null,
			quote: "Wells A well is screened where it meets the aquifer it is meant to draw from. A cone of depression forms around a pumping well as the water table falls. Speaker notes: Bring the logger chart from the Edrin terrace well.",
			picture: "Where it sits on slide 4",
			note: "A slide is one passage, so its picture carries no mark.",
		});
	}),
);

test("in a narrow window the Map keeps its topic names and the class list's button, and the source reader's Close stays inside the window", { skip }, async (t: TestContext) => {
	await withWindow(
		t,
		"set=small",
		async (page) => {
			await openMapTopic(page);
			const sizeTo = async (width: number): Promise<void> => {
				await page.send("Emulation.setDeviceMetricsOverride", { ...smallest, width, deviceScaleFactor: 2, mobile: false });
				await page.waitFor(`innerWidth === ${String(width)}`);
			};
			const columns = "['.sidebar', '.main', '.topic-panel'].map((each) => document.querySelector(each)?.getBoundingClientRect().width ?? 0)";
			const shows = (widths: number[]): string => `JSON.stringify(${columns}) === '${JSON.stringify(widths)}'`;
			const shortestName = "Math.min(...[...document.querySelectorAll('.topic-row .label')].map((e) => e.offsetWidth))";
			const rowHeights = "[...document.querySelectorAll('.topic-row')].map((e) => e.offsetHeight)";
			const keptParts = "['mini-bar', 'span'].filter((part) => document.querySelector(`.topic-row .${part}`).getClientRects().length > 0)";
			await sizeTo(1100);
			assert.ok(await page.evaluate<boolean>(`${q(".topic-row .span")}.offsetWidth > 0 && ${q(".topic-row .mini-bar")}.offsetWidth === 56`), "a row with room keeps its pages and its bar");
			const oneLine = await page.evaluate<number[]>(rowHeights);
			const cases = [
				{ width: 931, beside: [220, 360, 351], parts: ["span"] },
				{ width: 880, beside: [220, 360, 300], parts: ["span"] },
				{ width: 879, beside: [0, 519, 360], parts: ["mini-bar", "span"] },
				{ width: smallest.width, beside: [0, 400, 360], parts: ["mini-bar", "span"] },
				{ width: 600, beside: [0, 360, 240], parts: ["span"] },
				{ width: 520, beside: [0, 360, 160], parts: ["span"] },
			];
			for (const { width, beside, parts } of cases) {
				await sizeTo(width);
				assert.ok(await page.waitUntil(shows(beside)), `at ${String(width)}px the class list, the Map and the topic are ${JSON.stringify(await page.evaluate(columns))} wide`);
				const name = await page.evaluate<number>(shortestName);
				assert.ok(name >= 100, `at ${String(width)}px a topic name has only ${String(name)}px`);
				assert.deepEqual(await page.evaluate<number[]>(rowHeights), oneLine, `at ${String(width)}px every topic's row stays on one line`);
				assert.deepEqual(await page.evaluate<string[]>(keptParts), parts, `at ${String(width)}px a row drops its bar first`);
				const list = Math.max(220, Math.min(264, width - 360));
				for (const shown of width >= 880 ? [[0, width - 360, 360], beside] : [[list, width - list, 0], [0, width, 0]]) {
					await page.click(q("[aria-label='Show or hide sidebar']"));
					assert.ok(await page.waitUntil(shows(shown)), `at ${String(width)}px the button leaves ${JSON.stringify(await page.evaluate(columns))}, not ${JSON.stringify(shown)}`);
				}
				await page.click(q(".topic-row"));
				assert.ok(await page.waitUntil(shows(beside)), `at ${String(width)}px a click on a topic opens it beside the Map`);
			}
			await page.click(q("[aria-label='Show or hide sidebar']"));
			assert.ok(await page.waitUntil(shows([220, 300, 0])));
			assert.deepEqual(await page.evaluate<string[]>(keptParts), [], "a row in a 300px Map drops its pages too");
			assert.ok((await page.evaluate<number>(shortestName)) >= 100, "and its name keeps 100px");
			assert.deepEqual(await page.evaluate<number[]>(rowHeights), oneLine, "on one line");
			const mark = await page.evaluate<Box>(`(() => { const r = ${q(".topic-row .link-mark")}.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`);
			const tip = await tooltipBox(page, ".topic-row .link-mark");
			assert.ok(tip.left < mark.right && tip.right > mark.left, `a link mark's tooltip (${String(tip.left)} to ${String(tip.right)}) sits under its mark (${String(mark.left)} to ${String(mark.right)})`);
			const across = `${q(".map-screen .scroll")}.scrollWidth`;
			const marked = await page.evaluate<number>(across);
			await page.evaluate("document.querySelectorAll('.link-mark').forEach((e) => { e.remove(); })");
			assert.equal(marked, await page.evaluate<number>(across), "a link mark's tooltip does not make the Map scroll sideways");
			const unlinked = await page.evaluate<number>(shortestName);
			assert.ok(unlinked >= 100, `the name of a topic with no link mark has only ${String(unlinked)}px`);
		},
		smallest,
	);
	await withWindow(
		t,
		"set=small&replies=3",
		async (page) => {
			await openChat(page, 3);
			await page.click(q("[aria-label='New class']"));
			await page.waitFor(q("input[name=name]"));
			await page.click(q(".replies > li .cite"));
			await page.waitFor(q(".source-panel .back"));
			await page.waitFor(sidebarsRest);
			for (const width of [879, 880, 920, 940]) {
				await page.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 2, mobile: false });
				await page.waitFor(`innerWidth === ${String(width)} && ${classListShows(width >= 880)}`);
				assert.ok(await page.evaluate<boolean>(`${q(".source-panel")}.getBoundingClientRect().right <= innerWidth`), `at ${String(width)}px the reader ends inside the window`);
			}
			await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('new-class'); })");
			await page.waitFor(`document.activeElement === ${q("input[name=name]")}`);
			const columns = "[...document.querySelectorAll('.sidebar, .main, .source-panel')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => [r.left, r.right])";
			assert.deepEqual(await page.evaluate<number[][]>(columns), [[0, 220], [220, 580], [580, 940]], "at 940px an open source stays beside the class list while a class is named");
			await page.send("Emulation.setDeviceMetricsOverride", { ...smallest, deviceScaleFactor: 2, mobile: false });
			await page.waitFor(`innerWidth === ${String(smallest.width)} && ${q(".source-panel")} === null`);
			assert.deepEqual(await page.evaluate<number[][]>(columns), [[0, 264], [264, smallest.width]], "in a small window the open source steps aside while a class is named");
			await page.key("Escape", "Escape", 27);
			await page.waitFor(`${q("input[name=name]")} === null && ${sidebarsRest}`);
			assert.deepEqual(await page.evaluate<number[][]>(columns), [[0, 400], [400, smallest.width]], "and it is back once the name field closes");
			await page.evaluate(`(() => { const data = new DataTransfer(); data.items.add(new File([""], "week-1.pdf")); ${q(".app")}.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: data })); })()`);
			await page.waitFor(q(".drop-card"));
			const centre = await page.evaluate<number>(`(() => { const r = ${q(".drop-card")}.getBoundingClientRect(); return r.left + r.width / 2; })()`);
			assert.ok(Math.abs(centre - smallest.width / 2) < 1, `the drop message is centred at ${String(centre)}px, not in the middle of the window, once the class list is out of the way`);
		},
		{ width: 920, height: 800 },
	);
});

for (const scrollBars of ["always", "when-scrolling"] as const) {
	test(`the four icons stand in the middle of the chat, over the message box, and a very long title ends before them, at every window size, with the class list shown and hidden and scroll bars ${scrollBars}`, { skip }, (t: TestContext) =>
		withWindow(
			t,
			"set=small&replies=6",
			async (page) => {
				await openChat(page, 6);
				for (const list of ["shown", "hidden"]) {
					for (const width of [smallest.width, 940, 1280, 1600]) {
						await page.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 2, mobile: false });
						await page.waitFor(`innerWidth === ${String(width)}`);
						const seen = await page.evaluate<{ icons: number; box: number; gap: number; words: number; size: number[]; bar: number; className: boolean }>(
							`(() => { const label = ${q(".chat-name .label")}; label.textContent = "How is a rating curve built when the stage record has gaps in it? ".repeat(4); const [strip, box, title, bar] = [".tabs", ".composer .box", ".chat-name", ".head"].map((each) => document.querySelector(each).getBoundingClientRect()); const middle = (r) => (r.left + r.right) / 2; return { icons: middle(strip), box: middle(box), gap: strip.left - title.right, words: label.getBoundingClientRect().width, size: [strip.width, strip.height], bar: bar.height, className: (${q(".head .class-name")}?.getClientRects().length ?? 0) > 0 }; })()`,
						);
						const where = `in a ${String(width)}px window with the class list ${list}: ${JSON.stringify(seen)}`;
						assert.ok(Math.abs(seen.icons - seen.box) < 1, `the icons and the message box share one middle ${where}`);
						assert.ok(seen.gap >= 8 && seen.gap < 13, `the title ends just before the icons ${where}`);
						assert.ok(seen.words > (list === "shown" ? 100 : 35), `the title keeps room for its first words ${where}`);
						assert.deepEqual([seen.size, seen.bar, seen.className], [[156, 32], 48, list === "hidden"], where);
					}
					await page.click(q("[aria-label='Show or hide sidebar']"));
					await page.waitFor(sidebarsRest);
				}
			},
			undefined,
			scrollBars,
		),
	);
}

test("the chat's title opens its menu right under it, over the bar that moves the window, Esc gives the cursor back to the title, and Rename brings the class list back in the smallest window with a source open", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=3&moreClasses=20",
		async (page) => {
			await openChat(page, 3);
			await page.evaluate(`${q(".tree")}.scrollTop = 9999`);
			await page.click(q(".replies > li .cite"));
			await page.waitFor(`${q(".source-panel .back")} !== null && document.getAnimations().every((each) => each.playState !== "running")`);
			const title = q(".head button.chat-name");
			const rename = byText(".popup .menu-item", "Rename");
			await page.click(title);
			await page.waitFor(cursorOn(rename));
			const offset = await page.evaluate<number[]>(`(() => { const [menu, title] = [${q(".popup")}, ${title}].map((each) => each.getBoundingClientRect()); return [menu.left - title.left, menu.top - title.bottom]; })()`);
			assert.ok(offset.every((each) => Math.abs(each) < 1), `the menu is ${offset.join(" and ")}px from the title's lower left corner`);
			assert.equal(await page.evaluate(`getComputedStyle(${q(".menu-scrim")}).getPropertyValue("-webkit-app-region")`), "no-drag", "a press beside the menu closes it, also over the bar that moves the window");
			await pressEsc(page);
			assert.deepEqual([await page.evaluate(`${q(".popup")} === null`), await page.evaluate(cursorOn(title))], [true, true], "Esc closed the menu and the cursor is back on the title");

			await page.click(title);
			await page.click(rename);
			await page.waitFor(cursorOn(q("input[name=rename]")));
			assert.equal(await page.evaluate(inClassList("input[name=rename]")), true, "the name field is in sight, although the list was scrolled away from this chat");
			const shows = (here: string, gone: string): Promise<boolean> =>
				page.waitUntil(`(${q(here)}?.getClientRects().length ?? 0) > 0 && (${q(gone)}?.getClientRects().length ?? 0) === 0`);
			assert.ok(await shows("input[name=rename]", ".source-panel"), "the class list takes the source's place while the chat is renamed");
			await pressEsc(page);
			assert.ok(await shows(".source-panel", ".sidebar"), "the source is back once the field closes");
		},
		smallest,
	),
);

test("the greys and sizes around the page are the approved ones: the four icons and their strip, the hide button, Answer now, the down arrows, what a class's files hold, and an open class without chats", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const look = (selector: string, ...properties: string[]): Promise<string[]> => page.evaluate(`(() => { const s = getComputedStyle(${q(selector)}); return ${JSON.stringify(properties)}.map((each) => s.getPropertyValue(each)); })()`);
		await openHydrology(page);
		await page.waitFor(q(".holds"));
		assert.deepEqual(await look(".tabs", "background-color"), ["rgba(28, 28, 24, 0.06)"]);
		assert.deepEqual(await look(".tab[aria-selected=false]", "color"), ["rgb(100, 100, 94)"]);
		assert.deepEqual(await look(".holds", "color"), ["rgb(100, 100, 94)"]);
		assert.deepEqual(await look(".sidebar-button", "color"), await look(".class-row .add", "color"), "the hide button is as grey as its neighbours");
		assert.deepEqual(await look(".mode-button", "font-size", "font-weight"), ["13px", "400"]);
		await openChat(page, 1);
		assert.deepEqual(await page.evaluate<number[]>("['.class-fold', '.chat-name'].map((each) => { const arrow = document.querySelector(each + ' svg'); return (arrow.querySelector('path').getBBox().width * parseFloat(getComputedStyle(arrow).width)) / arrow.viewBox.baseVal.width; })"), [7, 7], "the arrows after an open class's name and after the title are 7px wide");
		await page.click(byText(".class-toggle", "Medieval Trade"));
		await page.waitFor(`${q(".class[data-chosen]")}.textContent.startsWith("Medieval Trade") && ${q(".tree")}.getAnimations({ subtree: true }).every((each) => each.playState !== "running")`);
		assert.deepEqual(await look(".class[data-chosen]", "height"), ["44px"]);
	}),
);

test("what scrolls up under the top bar softens on every page, the fade covers nothing before the page is scrolled, and it lets clicks through", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=big&replies=6",
		async (page) => {
			const fade = (): Promise<{ opacity: string; box: string[]; pointer: string }> =>
				page.evaluate(`(() => { const { opacity, position, top, height, pointerEvents } = getComputedStyle(${q(".main .scroll")}, "::before"); return { opacity, box: [position, top, height], pointer: pointerEvents }; })()`);
			const settles = (opacity: string): Promise<boolean> => page.waitUntil(`getComputedStyle(${q(".main .scroll")}, "::before").opacity === "${opacity}"`);
			const onPage = async (where: string): Promise<void> => {
				await page.evaluate(`${q(".main .scroll")}.scrollTop = 0`);
				assert.ok(await settles("0"), `${where}: at rest the fade covers nothing`);
				assert.ok(await page.evaluate<boolean>(`(() => { const s = ${q(".main .scroll")}; s.scrollTop = 40; return s.scrollTop === 40; })()`), `${where} scrolls`);
				assert.ok(await settles("1"), `${where}: the fade shows once the page is scrolled`);
				assert.deepEqual(await fade(), { opacity: "1", box: ["sticky", "0px", `${String(fadeHeight)}px`], pointer: "none" }, where);
			};
			await page.evaluate(`document.head.append(Object.assign(document.createElement("style"), { textContent: ".main .scroll > .column { min-height: 900px; }" }))`);
			await page.waitFor(q(".home .column"));
			await onPage("Home");
			await openChat(page, 6);
			await onPage("the chat");
			for (const [name, screen] of [["Review", ".review-screen"], ["Map", ".topic-row"], ["Files", ".files-screen"]] as const) {
				await page.click(q(`[role=tab][aria-label=${name}]`));
				await page.waitFor(q(screen));
				await onPage(name);
			}
		},
		smallest,
	),
);

test("in the header a long chat title is cut before the class name, which shows while the class list is hidden and stays whole up to 60% of their line, and neither reaches the tabs", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=1",
		async (page) => {
			await openChat(page, 1);
			const longTitle = "How is a rating curve built when the stage record has gaps in it?";
			for (const width of [760, 900, 1100]) {
				await page.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 2, mobile: false });
				await page.waitFor(`innerWidth === ${String(width)}`);
				const alone = await page.evaluate<{ titleWidth: number; titleEnds: number; lineEnds: number; tabsStart: number }>(
					`(() => { ${q(".head .chat-name .label")}.textContent = ${JSON.stringify(longTitle)}; const [line, title, tabs] = [".crumb", ".chat-name", ".tabs"].map((each) => document.querySelector(".head " + each).getBoundingClientRect()); return { titleWidth: title.width, titleEnds: title.right, lineEnds: line.right, tabsStart: tabs.left }; })()`,
				);
				assert.ok(alone.titleWidth > 40 && alone.titleEnds <= alone.lineEnds + 0.5 && alone.lineEnds < alone.tabsStart, `beside the class list the start of the chat title shows, and it ends before the tabs, in a ${String(width)}px window: ${JSON.stringify(alone)}`);
			}
			await page.click(q("[aria-label='Show or hide sidebar']"));
			await page.waitFor(`${q(".head .class-name")} !== null && ${sidebarsRest}`);
			const longName = "Introduction to the Comparative Political Economy of the Middle East and North Africa";
			const header = (name: string, title: string) =>
				page.evaluate<{ whole: boolean; share: number; titleWidth: number; titleEnds: number; lineEnds: number; tabsStart: number }>(
					`(() => { const [line, name, title, tabs] = [".crumb", ".class-name", ".chat-name", ".tabs"].map((each) => document.querySelector(".head " + each)); name.textContent = ${JSON.stringify(name)}; title.querySelector(".label").textContent = ${JSON.stringify(title)}; const box = (e) => e.getBoundingClientRect(); return { whole: name.scrollWidth <= name.clientWidth, share: box(name).width / (box(line).right - box(name).left), titleWidth: box(title).width, titleEnds: box(title).right, lineEnds: box(line).right, tabsStart: box(tabs).left }; })()`,
				);
			assert.equal((await header("Introduction to Organic Chemistry", "New chat")).whole, true, "a class name longer than 60% of the line is whole beside a short chat title");
			for (const width of [1100, 900, 760]) {
				await page.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 2, mobile: false });
				await page.waitFor(`innerWidth === ${String(width)}`);
				const short = await header("Hydrology", longTitle);
				const long = await header(longName, longTitle);
				const seen = `in a ${String(width)}px window: ${JSON.stringify({ short, long })}`;
				assert.ok(short.whole, `Hydrology is whole beside a long chat title ${seen}`);
				assert.ok(short.share < long.share, `Hydrology leaves the chat title the room it does not need, rather than always taking 60% ${seen}`);
				assert.ok(!long.whole && (width === 760 ? long.titleWidth >= 60 && long.titleWidth < 64 : Math.abs(long.share - 0.6) < 0.01), `a very long class name is cut at 60% of the line, or sooner to leave the chat title 60px ${seen}`);
				assert.ok([short, long].every((each) => each.titleWidth > 40 && each.titleEnds <= each.lineEnds + 0.5 && each.lineEnds < each.tabsStart), `the start of the chat title shows, and it ends with its line, before the tabs ${seen}`);
			}
		},
		{ width: 1100, height: 800 },
	),
);

test("beside a source or a topic of any width, the class name and the chat's title in the header show at least a letter and their dots or not at all, and the title's menu can always be opened", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=1",
		async (page) => {
			interface Shown {
				panel: number;
				page: number;
				shape: number;
				name: number;
				words: number;
				menu: number;
				fits: { name: number; words: number };
			}
			const atEveryWidth = (): Promise<Shown[]> =>
				page.evaluate(`(() => {
					const at = (selector) => document.querySelector(selector);
					const [app, name, words] = [at(".app"), at(".class-name"), at(".chat-name .label")];
					name.textContent = "Wetland ecology";
					if (words !== null) words.textContent = "What does a gap in the stage record do to a rating curve?";
					const width = (e) => e?.getBoundingClientRect().width ?? 0;
					const pen = document.createElement("canvas").getContext("2d");
					const letter = (e) => { if (e === null) return 0; pen.font = getComputedStyle(e).font; return pen.measureText("W…").width; };
					return Array.from({ length: 56 }, (_, step) => 300 + step * 4).map((panel) => {
						app.style.setProperty("--panel-width", panel + "px");
						return { panel, page: width(at(".main")), shape: width(at(".crumb .swatch")), name: width(name), words: width(words), menu: width(at("button.chat-name")), fits: { name: letter(name), words: letter(words) } };
					});
				})()`);
			const cut = (shown: Shown[]): Shown[] => shown.filter(({ name, words, fits }) => (name > 0 && name < fits.name) || (words > 0 && words < fits.words));
			await openChat(page, 1);
			await page.click(q(".replies > li .cite"));
			await page.waitFor(`${q(".source-panel")} !== null && ${sidebarsRest}`);
			await page.click(q("[aria-label='Show or hide sidebar']"));
			await page.waitFor(`${q(".source-panel")} !== null && ${q(".sidebar")}.getClientRects().length === 0 && ${sidebarsRest}`);
			for (const width of [900, smallest.width]) {
				await page.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 2, mobile: false });
				await page.waitFor(`innerWidth === ${String(width)}`);
				const shown = await atEveryWidth();
				assert.equal(Math.min(...shown.map((each) => each.page)), Math.max(360, width - 520));
				assert.deepEqual(cut(shown), [], `in a ${String(width)}px window`);
				assert.ok(shown.every(({ menu, name, words }) => menu >= 30 && (name === 0 || words > 0)), `the title stays when the class name goes, and its menu when its words go: ${JSON.stringify(shown)}`);
				assert.ok(shown.some(({ words }) => words > 0), "the title shows where there is room");
				assert.ok(shown.every((each) => each.shape > 0 === each.name > 0 && (each.name > 0 || each.page < 460)), `the class's shape and name come and go together, and show from 460px on: ${JSON.stringify(shown)}`);
			}
			await page.click(q(".source-panel .back"));
			await page.waitFor(`${q(".source-panel")} === null && ${sidebarsRest}`);
			await page.click(q("[role=tab][aria-label=Map]"));
			await page.waitFor(`${q(".topic-panel")} !== null && ${q(".source-panel")} === null && ${sidebarsRest}`);
			const map = await atEveryWidth();
			assert.deepEqual(cut(map), [], "on the Map");
			assert.ok(map.every(({ page, shape, name }) => shape > 0 && (name > 0 || page < 390)), `the Map has no title, so the class always has room for its shape, and its name does in all but the narrowest page: ${JSON.stringify(map)}`);
		},
		{ width: 900, height: 800 },
	),
);

test("the Tab hint beside a cut suggestion ends where the question box's text ends, not on the box's edge", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		await page.waitFor(q(".ghost"));
		const ends = await page.evaluate<{ cut: boolean; hint: number; text: number }>(
			`(() => { const words = ${q(".ghost-text")}; words.textContent = "What are the main ideas in " + "groundwater and base flow, ".repeat(8) + "?"; const right = (e) => e.getBoundingClientRect().right; return { cut: words.scrollWidth > words.clientWidth, hint: right(${q(".tab-hint")}), text: right(${q("textarea[name=question]")}) }; })()`,
		);
		assert.ok(ends.cut, "the suggestion is too long for the box");
		assert.equal(ends.hint, ends.text);
	}),
);

test("the question box is whiter than the page in light and lighter than it in dark, its outline and shadow deepen under the pointer, and it has a clear outline in the accent color while the cursor is in it", { skip }, async (t: TestContext) => {
	const approved = {
		light: { fill: "rgb(255, 255, 255)", outline: "1px rgba(28, 28, 24, 0.16)", height: 86, words: "15px" },
		dark: { fill: "rgb(34, 34, 33)", outline: "1px rgba(255, 255, 245, 0.2)", height: 86, words: "15px" },
	};
	for (const look of ["light", "dark"] as const) {
		await withWindow(t, "set=small", async (page) => {
			const box = q(".composer .box");
			const drawn = async (hovered: boolean, typing: boolean): Promise<{ fill: string; outline: string; height: number; words: string; shadow: string }> => {
				await page.waitFor(`${box}.matches(":hover") === ${String(hovered)} && ${box}.matches(":focus-within") === ${String(typing)} && ${box}.getAnimations().length === 0`);
				return page.evaluate(`(() => { const s = getComputedStyle(${box}); return { fill: s.backgroundColor, outline: s.borderTopWidth + " " + s.borderTopColor, height: ${box}.offsetHeight, words: getComputedStyle(${q("textarea[name=question]")}).fontSize, shadow: s.boxShadow }; })()`);
			};
			await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: look }] });
			await openHydrology(page);
			await page.waitFor(box);
			await page.evaluate("document.activeElement.blur()");
			await pointAt(page, q("#conversation .scroll"));
			const rest = await drawn(false, false);
			await pointAt(page, q("textarea[name=question]"));
			const under = await drawn(true, false);
			await page.click(q("textarea[name=question]"));
			await pointAt(page, q("#conversation .scroll"));
			const typing = await drawn(false, true);

			const { shadow, ...drawnAtRest } = rest;
			assert.deepEqual(drawnAtRest, approved[look], look);
			assert.notEqual(under.outline, rest.outline, `${look}: the outline is stronger under the pointer`);
			assert.notEqual(under.shadow, shadow, `${look}: the shadow is deeper under the pointer`);
			assert.equal(typing.outline, look === "light" ? "1px rgb(47, 111, 104)" : "1px rgb(115, 196, 185)", `${look}: the outline while typing`);
			assert.ok(typing.shadow.startsWith(look === "light" ? "rgb(47, 111, 104) 0px 0px 0px 1px" : "rgb(115, 196, 185) 0px 0px 0px 1px"), `${look}: it is 2px wide, like the ring of other fields: ${typing.shadow}`);
			if (look === "light") {
				assert.equal(shadow, "rgba(28, 28, 24, 0.06) 0px 1px 2px 0px, rgba(28, 28, 24, 0.13) 0px 8px 28px 0px");
				assert.equal(under.outline, "1px rgba(28, 28, 24, 0.26)");
				assert.equal(under.shadow, "rgba(28, 28, 24, 0.06) 0px 1px 2px 0px, rgba(28, 28, 24, 0.16) 0px 10px 32px 0px");
			}
		});
	}
});

interface Edges {
	left: number;
	right: number;
}
interface AskEdges {
	conversation: Edges;
	messageBox: Edges;
	scrollBarRoom: number;
}
const askEdges = (page: WindowPage): Promise<AskEdges> =>
	page.evaluate<AskEdges>(
		`(() => { const edges = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, right: r.right }; }; const scroll = ${q("#conversation .scroll")}; return { conversation: edges("#conversation ol.replies"), messageBox: edges("#conversation .composer .box"), scrollBarRoom: scroll.offsetWidth - scroll.clientWidth }; })()`,
	);
const nextFrame = (page: WindowPage): Promise<void> => page.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))");
const boardWindow = { width: 1040, height: 1024 };
const chatWiderThanItsCappedColumnByLessThanTwoScrollBars = 932;
const sizes = [chatWiderThanItsCappedColumnByLessThanTwoScrollBars, smallest.width];

for (const scrollBars of ["always", "when-scrolling"] as const) {
	const shown = scrollBars === "always" ? "always, as with a mouse attached" : "only while scrolling";
	test(`the Ask conversation and its message box share left and right edges at every window size, with scroll bars shown ${shown}`, { skip }, (t: TestContext) =>
		withWindow(
			t,
			"set=big&replies=12",
			async (page) => {
				await openChat(page);
				const lined = async (where: string): Promise<AskEdges> => {
					await nextFrame(page);
					const edges = await askEdges(page);
					assert.deepEqual(edges.messageBox, edges.conversation, `${where}: the message box has the conversation's left and right edges`);
					return edges;
				};
				const atBoard = await lined(`the approved board's ${String(boardWindow.width)}px window`);
				assert.equal(atBoard.conversation.right - atBoard.conversation.left, 600, "the conversation and its message box are 600px wide, as the approved Ask board draws them");
				if (scrollBars === "always") {
					assert.ok(atBoard.scrollBarRoom > 0, "the chat's scroll bar takes room beside the conversation, as on a Mac that always shows scroll bars");
				} else {
					assert.equal(atBoard.scrollBarRoom, 0, "the chat's scroll bar takes no room, as on a Mac that shows scroll bars only while scrolling");
				}
				for (const width of sizes) {
					await page.send("Emulation.setDeviceMetricsOverride", { width, height: boardWindow.height, deviceScaleFactor: 2, mobile: false });
					await lined(`a ${String(width)}px window`);
				}
				if (scrollBars === "always") {
					await page.evaluate(hideEveryScrollBarAsTheMacDoesWhenAMouseIsRemoved);
					const switched = await lined(`a ${String(smallest.width)}px window after its scroll bars stop taking room`);
					assert.equal(switched.scrollBarRoom, 0, "the chat's scroll bar no longer takes room");
					await page.evaluate(`document.getElementById("no-scroll-bars").remove()`);
					const back = await lined(`a ${String(smallest.width)}px window after its scroll bars take room again`);
					assert.ok(back.scrollBarRoom > 0, "the chat's scroll bar takes room again");
				}
				await page.send("Emulation.setDeviceMetricsOverride", { ...boardWindow, deviceScaleFactor: 2, mobile: false });
				await page.click(q(".replies > li .cite"));
				await page.waitFor("document.querySelector('.source-scroll .row.marked') !== null");
				await lined(`a ${String(boardWindow.width)}px window with a source open beside the chat`);
			},
			boardWindow,
			scrollBars,
		),
	);
}

const oneWordClass = "Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaften";
const longFile = "GEOG 4711 Advanced Watershed Hydrology and Water Resources Management - Lecture 04 - Unit hydrographs (final version 3).pdf";
const longNamesAndAReview = `(() => {
	const { showConversation } = tutor;
	const file = ${JSON.stringify(longFile)};
	tutor.showConversation = async (...given) => {
		const view = await showConversation(...given);
		Object.assign(view.replies.at(-1), { state: "PARTIAL", gaps: ["how base flow is measured in karst"] });
		return view;
	};
	const week = ["Today", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"].map((label, day) => ({ date: "2026-06-0" + (day + 1), label, count: day }));
	const info = { name: "Hydrology", due: 1, minutes: 1, total: 6, totalMinutes: 5, daily: 6, week, next: null, topics: [{ file, questions: 1, strength: 0.4 }] };
	tutor.reviewOverview = async () => ({ shown: "overview", classes: [info] });
	const card = { id: 1, question: "What is a unit hydrograph?", file, unit: "page", pageOrSlide: 10, passageId: "p-1" };
	tutor.startReview = async () => ({ shown: "started", className: "Hydrology", cards: [card], total: 1, trouble: null });
	tutor.checkReview = async () => ({ shown: "result", className: "Hydrology", question: 1, outcome: "remembered", quote: "The direct runoff from one unit of rain.", file, unit: "page", pageOrSlide: 10, passageId: "p-1", days: 3, overview: info });
})()`;

test("formulas in an answer are drawn as mathematics in the smallest window and at 200%: a long one alone on its line scrolls in its own box with its source beside it, a long one in a line goes on to a new line, nothing reaches past the conversation's column, and one that cannot be drawn is read as text", { skip }, (t: TestContext) => {
	const terms = Array.from({ length: 24 }, (_, at) => `a_{${String(at + 1)}}`).join(" + ");
	const answer = [
		String.raw`The density is \(\frac{1}{\sigma\sqrt{2\pi}}\) [1], so $5 and $10 stay.`,
		String.raw`\[ \begin{aligned} S &= ${terms} \\ &= \sum_{i=1}^{24} a_i \end{aligned} \] [2]`,
		String.raw`In a line it is \(${terms} = 1\) and here \(\frac{1}{2} \nosuch\) is text.`,
	].join("\n\n");
	return withWindow(
		t,
		"set=small",
		async (page) => {
			await page.evaluate(`__harness.answer = ${JSON.stringify(answer)}`);
			await openHydrology(page);
			await page.click(questionBox);
			await page.type("What is the density?");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".replies .answer .formula.display .cite"));
			await page.waitFor(`${q(".replies .answer")}.getAnimations().every((each) => each.playState === 'finished')`);

			for (const zoom of [1, 2]) {
				const at = `at ${String(zoom * 100)}%`;
				await page.send("Emulation.setDeviceMetricsOverride", { width: smallest.width / zoom, height: smallest.height / zoom, deviceScaleFactor: zoom, mobile: false });
				await page.waitFor(`innerWidth === ${String(smallest.width / zoom)} && ${sidebarsRest}`);

				const drawn = await page.evaluate<{ past: string[]; wide: boolean; fraction: boolean; rowsApart: boolean; cellsApart: boolean; scrolls: boolean; cite: boolean; lines: number; text: string }>(`(() => {
					const rect = (each) => each.getBoundingClientRect();
					const end = rect(${q(".column")}).right;
					const [density, display, inline, unread] = document.querySelectorAll(".answer .formula");
					const [over, under] = density.querySelector("mfrac").children;
					const [first, second] = display.querySelectorAll("mtr");
					const [box, cite] = [display.querySelector(".formula-box"), display.querySelector(".cite")];
					const outside = [...document.querySelectorAll(".answer .text, .answer .formula, .answer .formula-box, .answer .cite, .answer .formula:not(.display) math *")];
					return {
						past: outside.filter((each) => rect(each).right > end + 1).map((each) => each.tagName + " " + each.textContent),
						wide: document.documentElement.scrollWidth > innerWidth || ${q("#scroll")}.scrollWidth > ${q("#scroll")}.clientWidth,
						fraction: density.querySelector("math") instanceof MathMLElement && rect(over).bottom <= rect(under).top + 1,
						rowsApart: rect(first).bottom <= rect(second).top + 1,
						cellsApart: rect(first.children[0].querySelector("mi")).right <= rect(first.children[1].querySelector("mo")).left,
						scrolls: box.scrollWidth > box.clientWidth + 20,
						cite: rect(cite).left >= rect(box).right && rect(cite).top >= rect(box).top && rect(cite).bottom <= rect(box).bottom,
						lines: new Set([...inline.querySelectorAll("msub")].map((each) => Math.round(rect(each).top))).size,
						text: unread.querySelector("math") === null ? unread.innerText : "drawn",
					};
				})()`);
				assert.deepEqual({ ...drawn, lines: drawn.lines > 1 }, { past: [], wide: false, fraction: true, rowsApart: true, cellsApart: true, scrolls: true, cite: true, lines: true, text: "1/2 nosuch" }, at);

				await page.evaluate(`${q(".formula-box")}.scrollLeft = 40`);
				await page.tick();
				assert.equal(await page.evaluate<number>(`${q(".formula-box")}.scrollLeft`), 40, at);

				await page.send("Accessibility.enable");
				const tree = (await page.send("Accessibility.getFullAXTree")) as { nodes: { ignored: boolean; role?: { value: string } }[] };
				const roles = tree.nodes.filter((each) => !each.ignored).map((each) => each.role?.value);
				assert.ok(roles.includes("MathMLMath") && roles.includes("MathMLFraction"), `a screen reader is told of the formula and its fraction ${at}`);
			}
		},
		smallest,
	);
});

const squares = Array.from({ length: 12 }, (_, at) => `(${String(at + 1)} - 5)^2`).join(" + ");
const pairsOfDice = [1, 2, 3, 4, 5, 6].flatMap((one) => [1, 2, 3, 4, 5, 6].map((two) => `(${String(one)},${String(two)})`)).join(", ");
interface Formulas {
	fraction: string;
	list: string;
	root: string;
	words: string;
}
const long: Formulas = {
	fraction: String.raw`\(s^2 = \frac{${squares}}{12 - 1} = 4.57\)`,
	list: String.raw`\(S = \{${pairsOfDice}\}\)`,
	root: String.raw`\(s = \sqrt{\frac{${squares}}{12 - 1}}\)`,
	words: String.raw`\(z = \frac{\text{sample mean} - \text{population mean under the null hypothesis}}{\text{standard error of the sample mean}}\)`,
};
const middling: Formulas = {
	fraction: String.raw`\(\sum_{x} (x - \mu)^2 p(x)\)`,
	list: String.raw`\(P(X = k) = \binom{n}{k} p^k (1 - p)^{n - k}\)`,
	root: String.raw`\(\overline{A \cup B \cup C \cup D \cup E \cup F}\)`,
	words: String.raw`\(t = \frac{\bar{x}_1 - \bar{x}_2}{\sqrt{\frac{s_1^2}{n_1} + \frac{s_2^2}{n_2}}}\)`,
};
const everyPlaceWith = ({ fraction, list, root, words }: Formulas): Record<string, { start: string; formulas: number; reach: (page: WindowPage) => Promise<void> }> => ({
	"an answer": {
		start: "set=small",
		formulas: 4,
		reach: async (page) => {
			await page.evaluate(`__harness.answer = ${JSON.stringify(`The space is ${list} [1]. The variance is ${fraction} [1][2]. So ${root} [1], and ${words} [2].`)}`);
			await openHydrology(page);
			await page.click(questionBox);
			await page.type("What is the variance?");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".replies .answer .cite"));
		},
	},
	"the list of what is not covered": {
		start: "set=small&replies=1",
		formulas: 2,
		reach: async (page) => {
			await page.evaluate(`void (tutor.showConversation = ((show) => async (...given) => {
				const view = await show(...given);
				Object.assign(view.replies[0], { state: "PARTIAL", gaps: ${JSON.stringify([`why ${fraction} holds`, `the list ${list}`])} });
				return view;
			})(tutor.showConversation))`);
			await openChat(page, 1);
			await page.click(q(".partly-line"));
			await page.waitFor(q(".partly-box .formula"));
		},
	},
	"a Guide me step": {
		start: "set=small",
		formulas: 7,
		reach: async (page) => {
			const step = { shown: "hint", hint: `Look at the top of ${fraction} [1].`, citations: [{ number: 1, passageId: "p-hydrology-week-01.pdf-3", file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 3 }], question: `What does ${fraction} measure?`, choices: [fraction, words, root] };
			await page.evaluate(guideReplies(JSON.stringify(step)));
			await openHydrology(page);
			await page.click(q(".mode-button"));
			await page.click(byText(".menu-item", "Guide me"));
			await page.click(questionBox);
			await page.type("What is the variance?");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".choice"));
			await page.evaluate(`${q(".choice")}.click()`);
			await page.waitFor(q(".guide-past .formula"));
		},
	},
	"a Review question": {
		start: "set=small",
		formulas: 2,
		reach: async (page) => {
			const card = { id: 1, question: `What does ${fraction} say, and ${root}?`, file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-hydrology-week-01.pdf-3" };
			await page.evaluate(`(() => {
				tutor.reviewOverview = async () => ({ shown: "overview", classes: [{ name: "Hydrology", due: 1, minutes: 1, total: 1, totalMinutes: 1, daily: 6, week: [], next: null, topics: [] }] });
				tutor.startReview = async () => ({ shown: "started", className: "Hydrology", cards: [${JSON.stringify(card)}], total: 1, trouble: null });
			})()`);
			await openHydrology(page);
			await page.click(q("[role=tab][aria-label=Review]"));
			await page.waitFor(byText(".review-screen .big-button", "Start review"));
			await page.click(byText(".review-screen .big-button", "Start review"));
			await page.waitFor(q("#review-question .formula"));
		},
	},
	"a worked example and the feedback after Check": {
		start: "set=small&replies=1",
		formulas: 5,
		reach: async (page) => {
			const part = (text: string): { text: string; citations: number[] } => ({ text, citations: [1] });
			const example = { kind: "example", problem: part(`Find ${fraction}.`), steps: [part(`Take the root ${root}`), part(`List ${list}.`)], answer: part(fraction) };
			await page.evaluate(`(() => {
				tutor.showConversation = ((show) => async (...given) => {
					const view = await show(...given);
					view.replies[0].example = ${JSON.stringify(example)};
					return view;
				})(tutor.showConversation);
				tutor.checkAnswer = async () => (${JSON.stringify({ shown: "checked", verdict: "not yet", feedback: `Look again at ${fraction} in step 1.` })});
			})()`);
			await openChat(page, 1);
			await page.click(byText("button", "Show the answer"));
			await page.waitFor(byText("button", "Work it out yourself"));
			await page.evaluate(`${byText("button", "Work it out yourself")}.click()`);
			await page.waitFor(q(".tryi"));
			await page.evaluate(`${q(".tryi")}.focus()`);
			await page.type("11");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".try-result .formula"));
		},
	},
});

const setOverOrUnder = [
	String.raw`\overset{\text{observed}}{X - \mu} + 1`,
	String.raw`\overset{\text{likelihood}}{P(D \mid H)} \, \overset{\text{prior}}{P(H)}`,
	String.raw`P(H \mid D) = \frac{\overset{\text{likelihood}}{P(D \mid H)} \, P(H)}{\underset{\text{evidence}}{P(D)}}`,
	String.raw`f(x) \overset{\text{def}}{:=} x + 1`,
	String.raw`\overset{*}{AB}`,
	String.raw`\overset{a}{b} c`,
	String.raw`X \overset{iid}{\sim} N(\mu, \sigma^2)`,
	String.raw`\stackrel{\text{total}}{a + b + c}`,
	String.raw`X \stackrel{d}{=} Y`,
	String.raw`\underset{\text{signal}}{s_1 + s_2}`,
	String.raw`\underset{x}{\operatorname{argmax}} f(x)`,
	String.raw`\underset{H_1}{\overset{H_0}{\ge}} c`,
	String.raw`\[\mathop{\mathrm{arg\,min}}_x f(x)\]`,
];

test("the signs of a formula stand beside each other, with what is set over or under them above or below, in a line and in a fraction", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small",
		async (page) => {
			await page.evaluate(`__harness.answer = ${JSON.stringify(setOverOrUnder.map((tex) => (tex.startsWith("\\[") ? tex : `Here \\(${tex}\\) stands [1].`)).join("\n\n"))}`);
			await openHydrology(page);
			await page.click(questionBox);
			await page.type("What is likely?");
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".replies .answer .cite"));
			const seen = await page.evaluate<{ drawn: number; stacked: number; faults: string[] }>(`(() => {
				const rect = (each) => each.getBoundingClientRect();
				const signs = (part) => [part, ...part.querySelectorAll("*")].filter((each) => each.matches("mi, mn, mo, mtext") && each.children.length === 0 && /[^\\s\\u2061]/.test(each.textContent));
				const stacks = [...document.querySelectorAll(".formula :is(mover, munder)")];
				const faults = [];
				for (const stack of stacks) {
					const [base, mark] = [signs(stack.children[0]), rect(stack.children[1])];
					const lone = base.filter((each) => each.closest("mover, munder") === stack);
					if (lone.some((each, at) => at > 0 && (rect(each).left < rect(lone[at - 1]).right - 1 || rect(each).top > rect(lone[at - 1]).bottom - 2))) faults.push(stack.textContent + " piles its signs up");
					if (stack.textContent.startsWith(":=") && signs(stack.closest(".formula")).filter((each) => !stack.contains(each)).some((each) => rect(each).right > rect(stack.children[0]).left - 3 && rect(each).left < rect(stack.children[0]).right + 3)) faults.push(stack.textContent + " has no room beside it");
					const [top, bottom] = [Math.min(...base.map((each) => rect(each).top)), Math.max(...base.map((each) => rect(each).bottom))];
					if (stack.localName === "mover" ? mark.top >= top || mark.bottom > (top + bottom) / 2 : mark.bottom <= bottom || mark.top < (top + bottom) / 2) faults.push(stack.textContent + " has its mark in the wrong place");
				}
				return { drawn: document.querySelectorAll(".formula:has(math)").length, stacked: stacks.length, faults };
			})()`);
			assert.deepEqual(seen, { drawn: setOverOrUnder.length, stacked: 16, faults: [] });
		},
		{ width: 1280, height: 800 },
	));

for (const [length, place, { start, formulas, reach }] of Object.entries({ long, middling }).flatMap(([length, given]) => Object.entries(everyPlaceWith(given)).map(([place, how]) => [length, place, how] as const))) {
	test(`a ${length} formula loses no part in ${place}, at 1280 x 800, in the smallest window and at 200%: it goes on to a new line or scrolls in its own box, a button shows it whole, and its source button stays beside its end`, { skip }, (t: TestContext) =>
		withWindow(
			t,
			start,
			async (page) => {
				await reach(page);
				for (const [at, width, height, zoom] of [["at 1280 x 800", 1280, 800, 1], ["in the smallest window", smallest.width, smallest.height, 1], ["at 200%", smallest.width, smallest.height, 2]] as const) {
					await page.send("Emulation.setDeviceMetricsOverride", { width: width / zoom, height: height / zoom, deviceScaleFactor: zoom, mobile: false });
					await page.waitFor(`innerWidth === ${String(width / zoom)} && ${sidebarsRest}`);
					const seen = await page.evaluate<{ formulas: number; faults: string[] }>(`(() => {
						const rect = (each) => each.getBoundingClientRect();
						const shown = [...document.querySelectorAll(".formula")];
						const faults = [];
						for (const part of document.querySelectorAll(".formula math, .formula-words, .formula-text")) {
							const room = rect(part.closest(".choice > span, .try-result, .q-card, .guide-card, .worked-problem, .partly-box, .column"));
							const box = part.closest(".formula-box");
							const edge = box === null ? 0 : parseFloat(getComputedStyle(box).paddingRight);
							const [left, right] = [rect(box ?? part).left + edge, rect(box ?? part).right - edge];
							const name = part.textContent.slice(0, 30);
							if (right > room.right + 1 || left < room.left - 1) faults.push(name + " sticks out by " + Math.round(Math.max(right - room.right, room.left - left)));
							if (box !== null && [...part.querySelectorAll("mi, mn, mo")].some((each) => getComputedStyle(each).color !== "rgba(0, 0, 0, 0)" && rect(each).bottom > rect(box).bottom + 1)) faults.push(name + " is cut off below");
							if (box !== null && box.scrollWidth > box.clientWidth + 1 && box.closest("button") !== null) faults.push(name + " must scroll in a button");
							if (box !== null && box.scrollWidth > box.clientWidth + 1 && box.scrollWidth < room.width / 2) faults.push(name + " scrolls where there is room");
						}
						for (const end of document.querySelectorAll(".formula-end:has(.cite)")) {
							const last = [...end.querySelectorAll(".formula-box, math, .formula-words")].at(-1);
							const [cite, lines] = [rect(end.querySelector(".cite")), [...last.getClientRects()]];
							if (cite.top > lines.at(-1).bottom || cite.bottom < lines.at(-1).top) faults.push("a source button left " + last.textContent.slice(0, 30));
						}
						for (const words of document.querySelectorAll(".formula-words")) {
							const next = words.nextElementSibling;
							if (next?.tagName === "math" && rect(next).top > [...words.getClientRects()].at(-1).bottom - 2) faults.push(next.textContent.slice(0, 10) + " starts a line after " + words.textContent);
						}
						for (const row of document.querySelectorAll(".try-result, .choice, .hint, .guide-question")) {
							if ([...row.querySelectorAll("math")].some((each) => rect(each).bottom > rect(row).bottom + 1)) faults.push(row.className + " is lower than its formula");
						}
						for (const list of document.querySelectorAll(".scroll")) if (list.scrollWidth > list.clientWidth) faults.push("the page scrolls sideways");
						return { formulas: shown.length, faults };
					})()`);
					assert.deepEqual(seen, { formulas, faults: [] }, `in ${place} ${at}`);
				}
			},
			{ width: 1280, height: 800 },
		));
}

test("copying a selection by hand gives a formula in words and its source in brackets, not one sign to a line, and leaves the page and an ordinary selection as they were", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate(`__harness.answer = ${JSON.stringify(String.raw`The mean is \(\bar{x} = \frac{1 + 2}{2}\) [1], so

\[ s^2 = \frac{a}{n} \] [2]

is less.`)}`);
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("What is the mean?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".replies .answer .cite"));
		const copied = (select: string): Promise<{ text: string; taken: boolean; left: number }> =>
			page.evaluate(`(() => {
				const range = document.createRange();
				${select};
				getSelection().removeAllRanges();
				getSelection().addRange(range);
				const event = new ClipboardEvent("copy", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
				document.dispatchEvent(event);
				return { text: event.clipboardData.getData("text/plain"), taken: event.defaultPrevented, left: document.querySelectorAll(".copied").length };
			})()`);
		const before = await page.evaluate<string>(`${q(".replies .answer")}.innerHTML`);
		assert.deepEqual(await copied(`const texts = document.querySelectorAll(".answer .text"); range.setStart(texts[0], 0); range.setEnd(texts[texts.length - 1], 1)`), { text: "The mean is x\u0304 = (1 + 2)/2 [1], so\n\ns^2 = a/n [2]\n\nis less.", taken: true, left: 0 });
		assert.deepEqual(await copied(`range.selectNodeContents(${q(".formula mfrac")}.firstElementChild)`), { text: "x\u0304 = (1 + 2)/2", taken: true, left: 0 });
		assert.deepEqual(await copied(`const words = ${q(".answer .text")}.firstChild; range.setStart(words, 4); range.setEnd(words, 8)`), { text: "", taken: false, left: 0 });
		assert.equal(await page.evaluate<string>(`${q(".replies .answer")}.innerHTML`), before);
	}));

test("long names and zoom (goal): in the smallest window, at 150% and at 200%, Send, Close, Undo, the + menu and the class list stay in the window, a review's card and its page do too, and the class list steps aside while less than 300px is left beside it", { skip }, async (t: TestContext) => {
	for (const width of [760, 550, 506, 380]) {
		const size = { width, height: Math.round((width / smallest.width) * smallest.height) };
		await withWindow(
			t,
			"set=small&replies=2",
			async (page) => {
				const at = `in a ${String(width)}px window`;
				const reached = async (selector: string): Promise<void> => {
					await page.waitFor(q(selector));
					await page.waitUntil(sidebarsRest);
					const { left, right, top, bottom, hit } = await page.evaluate<Box & { hit: boolean }>(`(() => { const e = ${q(selector)}; const { left, right, top, bottom } = e.getBoundingClientRect(); return { left, right, top, bottom, hit: e.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)) }; })()`);
					assert.ok(hit && left >= 0 && right <= width && top >= 0 && bottom <= size.height, `${selector} is whole and takes a press ${at}: ${JSON.stringify({ left, right, top, bottom, hit })}`);
				};
				const noneSideways = async (selector: string): Promise<void> => {
					assert.deepEqual(await page.evaluate(`(() => { const e = ${q(selector)}; return e.scrollWidth - e.clientWidth; })()`), 0, `${selector} does not scroll sideways ${at}`);
				};
				const withList = async (): Promise<void> => {
					if (width < 520) await page.click(q(".sidebar-button"));
					await page.waitFor(classListShows(true));
				};
				await page.waitFor(classListShows(width >= 520));
				await page.evaluate(longNamesAndAReview);
				await withList();
				if (width < 520) {
					await pressEsc(page);
					await page.waitFor(`${classListShows(false)} && ${cursorOn(q(".sidebar-button"))}`);
					await withList();
					await page.evaluate(`${q(".main")}.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
					await page.waitFor(classListShows(false));
					await withList();
				}
				await page.click(byText(".class-toggle", "Hydrology"));
				await page.waitFor(q("[role=tab][aria-label=Files]"));
				assert.equal(await page.evaluate<boolean>(classListShows(width >= 520)), true, `choosing a class puts the list away ${at}`);

				await withList();
				await page.waitFor(byText(".chat-row", "What is base flow"));
				await page.click(byText(".chat-row", "What is base flow"));
				await page.waitFor(q(".partly-line"));
				const line = await page.evaluate<{ sources: number; partly: number }>(`(() => ({ sources: Math.max(...[...${q(".replies > li:last-child .sources-line")}.children].map((e) => e.getBoundingClientRect().right)), partly: ${q(".partly-line")}.getBoundingClientRect().left }))()`);
				assert.ok(line.sources <= line.partly, `the sources end before Partly answered ${at}: ${JSON.stringify(line)}`);
				await reached(".composer .send");
				await reached(".head .tab:last-child");
				for (const menu of [".plus", ".mode"]) {
					await page.click(q(`${menu}-button`));
					await reached(`${menu} .menu`);
					await page.click(q(`${menu}-button`));
				}
				await page.evaluate(`${q(".replies .cite")}.click()`);
				await reached(".source-head .back");
				await pressEsc(page);
				await page.waitFor(`${q(".source-panel")} === null`);
				await reached(".composer .send");

				await page.click(q("[role=tab][aria-label^=Review]"));
				await page.waitFor(q(".rv-grid"));
				await noneSideways(".review-screen .scroll");
				await page.click(q(".rv-text .big-button"));
				await page.waitFor(q(".q-card textarea"));
				await page.type("runoff");
				await page.evaluate(`${q(".q-card [type=submit]")}.click()`);
				await page.waitFor(q(".source-card"));
				await noneSideways(".review-screen .scroll");
				await page.evaluate(`${q(".source-card")}.scrollIntoView({ block: "center" })`);
				await reached(".source-card .place");
				assert.equal(await page.evaluate<string>(`getComputedStyle(${q(".source-card .label b")}).textOverflow`), "ellipsis");

				await withList();
				await page.evaluate(`${byText(".chat-row", "What is base flow")}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }))`);
				await page.waitFor(q(".popup"));
				await page.click(byText(".popup .menu-item", "Delete"));
				await reached(".toast-undo");
			},
			size,
		);
	}
});

test("zoomed in: words being typed beside a source go on in the box, a failure shows above an open source, and the cursor follows what opens and closes", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=2&pictures=1",
		async (page) => {
			const sizeTo = async (width: number): Promise<void> => {
				await page.send("Emulation.setDeviceMetricsOverride", { ...smallest, width, deviceScaleFactor: 2, mobile: false });
				await page.waitFor(`innerWidth === ${String(width)} && ${q(".app")}.getAttribute("data-tight") === "${String(width < 520)}"`);
			};
			const cursor = async (on: string, why: string): Promise<void> => {
				assert.ok(await page.waitUntil(cursorOn(on)), why);
			};
			const listButton = q(".sidebar-button");
			await openChat(page, 2);
			await page.evaluate(`${q(".replies .cite")}.click()`);
			await page.waitFor(q(".source-head .back"));
			await page.click(questionBox);
			await page.type("half a quest");
			await sizeTo(506);
			await page.type("ion");
			assert.equal(await page.evaluate<string>(`${questionBox}.value`), "half a question");
			assert.equal(await page.evaluate<boolean>(`${q(".source-panel")} === null`), true, "the box being typed in is not covered");

			await page.evaluate("tutor.openInPreview = async () => ({ shown: 'stopped', message: 'Fathom lost touch with your library.' })");
			await page.evaluate(`${q(".replies .cite")}.click()`);
			const inPreview = q(".page-acts button[aria-label^=Open]");
			await page.waitFor(inPreview);
			await page.evaluate(`${inPreview}.click()`);
			await page.waitFor(q(".banner [role=alert]"));
			const [banner, panel] = await page.evaluate<[Box & { seen: boolean }, Box]>(`[".banner", ".source-panel"].map((each) => { const e = document.querySelector(each); const { left, right, top, bottom } = e.getBoundingClientRect(); return { left, right, top, bottom, seen: e.checkVisibility({ visibilityProperty: true }) && e.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)) }; })`);
			assert.ok(banner.seen && banner.bottom <= panel.top, JSON.stringify({ banner, panel }));
			await pressEsc(page);
			await page.waitFor(`${q(".source-panel")} === null`);

			await page.click(listButton);
			await page.waitFor(`${classListShows(true)} && ${sidebarsRest}`);
			await page.evaluate(`${q(".chat-row")}.focus()`);
			await pressEsc(page);
			await cursor(listButton, "Esc in the class list puts the cursor on its button");
			await page.click(listButton);
			await page.waitFor(`${classListShows(true)} && ${sidebarsRest}`);
			const command = (name: string): Promise<void> => page.evaluate(`__harness.listeners.command.forEach((listener) => { listener("${name}"); })`);
			await page.evaluate(`${q(".chat-row")}.focus()`);
			await command("add-files");
			await page.wait(100);
			assert.equal(await page.evaluate(cursorOn(q(".chat-row"))), true, "Add files closed without files leaves the cursor in the class list");
			await command("tab-files");
			await cursor(q(".main h2"), "a page opened by shortcut from the class list takes the cursor to its heading");
			await page.click(listButton);
			await page.waitFor(`${classListShows(true)} && ${sidebarsRest}`);
			await page.click(byText(".nav-row", "Home"));
			await cursor(listButton, "so does opening Home from it");

			await sizeTo(760);
			await openMapTopic(page);
			await sizeTo(506);
			await page.evaluate(`${q(".topic-panel .back")}?.click()`);
			await page.waitFor(`${q(".topic-panel")} === null`);
			await page.evaluate(`(() => { const row = ${q(".topic-row")}; row.focus(); row.click(); })()`);
			const title = q(".topic-panel h2");
			const returnKey = (): Promise<unknown> => page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
			await cursor(title, "a topic opened with the keyboard takes the cursor");
			await returnKey();
			assert.equal(await page.evaluate(cursorOn(title)), true, "a second Return does not shut it");
			await pressEsc(page);
			await cursor(q(".topic-row"), "and gives it back");
			await page.click(q(".topic-row"));
			await cursor(title, "a click takes it there too, as the list is out of sight");

			await pressEsc(page);
			await page.waitFor(`${q(".topic-panel")} === null`);
			await page.click(q("[role=tab][aria-label^=Ask]"));
			const sits = q('.replies > li:last-child [aria-label="Where this sits on the Map"]');
			await page.waitFor(sits);
			await page.evaluate(`${sits}.focus()`);
			await returnKey();
			await cursor(title, "Where this sits does the same");
			await returnKey();
			assert.equal(await page.evaluate(cursorOn(title)), true, "a second Return does not shut it");
		},
		{ width: 600, height: smallest.height },
	),
);

test("long names (goal): a class of one long word stays in its card on Home, a file's name takes two lines before its dots, and in Search a chat's title keeps more room than its class", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small",
		async (page) => {
			await page.click(q(".section-head [aria-label='New class']"));
			await page.waitFor(q(".make input"));
			await page.type(oneWordClass);
			await page.evaluate(`${q(".make input")}.form.requestSubmit()`);
			await page.waitFor(byText(".class-toggle", oneWordClass));
			await page.click(byText(".nav-row", "Home"));
			const name = byText(".card-name", oneWordClass);
			await page.waitFor(name);
			assert.equal(await page.evaluate<number>(`(() => { const e = ${name}; return Math.max(0, e.scrollWidth - e.clientWidth) + Math.max(0, e.getBoundingClientRect().right - e.closest('.class-card').getBoundingClientRect().right); })()`), 0);
			await openFiles(page);
			const lines = await page.evaluate<number>(`(() => { const e = ${q(".file-name")}; e.textContent = ${JSON.stringify(longFile)}; return Math.round(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)); })()`);
			assert.equal(lines, 2);
			await openSearch(page);
			await page.type("base");
			await page.waitFor(q(".palette li small"));
			const row = await page.evaluate<{ title: number; className: number; list: number; sideways: number }>(
				`(() => { const small = ${q(".palette li small")}; small.textContent = ${JSON.stringify(longFile)}; const list = ${q(".palette ul")}; const wide = (e) => e.getBoundingClientRect().width; const title = small.parentElement.querySelector(".label"); title.textContent = small.textContent; return { title: wide(title), className: wide(small), list: list.clientWidth, sideways: list.scrollWidth - list.clientWidth }; })()`,
			);
			assert.equal(row.sideways, 0);
			assert.ok(row.className < row.list / 2 && row.title > row.list / 3, JSON.stringify(row));
		},
		smallest,
	),
);

test("a source with a long file name keeps its slide number inside the chat beside an open source, in the smallest window and where the chat is narrowest", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=1",
		async (page) => {
			await page.evaluate(`(() => { const shown = tutor.showConversation; tutor.showConversation = async (...given) => { const view = await shown(...given); Object.assign(view.replies[0].citations[0], { file: "hydrology-midterm-review-all-lectures-combined.pptx", unit: "slide", pageOrSlide: 112 }); return view; }; })()`);
			await openChat(page, 1);
			await page.click(q(".sources-line"));
			await page.click(q(".source-pill"));
			await page.waitFor(q(".source-panel .back"));
			for (const { width, height } of [smallest, { width: 940, height: 800 }]) {
				await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
				await page.waitFor(`innerWidth === ${String(width)} && ${classListShows(width >= 880)} && ${sidebarsRest}`);
				const source = await page.evaluate<{ place: string; placeEnds: number; ends: number; textEnds: number }>(
					`(() => { const ends = (s) => document.querySelector(s).getBoundingClientRect().right; return { place: document.querySelector(".source-pill .pill-place").textContent, placeEnds: ends(".source-pill .pill-place"), ends: ends(".source-pill"), textEnds: ends(".answer") }; })()`,
				);
				assert.equal(source.place, "slide 112");
				assert.ok(source.placeEnds < source.ends && source.ends <= source.textEnds, `in a ${String(width)}px window the slide number ends at ${String(source.placeEnds)}px and its source at ${String(source.ends)}px, but the chat's text ends at ${String(source.textEnds)}px`);
			}
		},
		smallest,
	),
);

test("the note about a file's scanned pages looks the same in a chat as on the Files screen", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate("__harness.refuseQuestions = true; __harness.finishFileAfterNextPage = true; __harness.chosen = ['/fictional/reader.pdf']");
		await page.evaluate("(() => { const [show] = __harness.listeners.progress; __harness.listeners.progress = [(step) => show(step.step === 'finished' ? { ...step, message: 'Answers cannot use 40 of its pages.', partlyRead: `d-new-${step.file}` } : step)]; })()");
		const look = async (note: string): Promise<string[][]> => {
			await page.waitFor(q(note));
			return page.evaluate(`['.name', '.muted'].map((part) => { const s = getComputedStyle(${q(note)}.querySelector(part)); return [part, s.fontSize, s.lineHeight]; })`);
		};
		await openHydrology(page);
		await page.click(q("textarea[name=question]"));
		await page.type("Who first described the water cycle");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(byText(".cover-button", "Add files that cover it"));
		await page.click(byText(".cover-button", "Add files that cover it"));
		const inChat = await look(".replies .file.partly");
		await openFiles(page);
		assert.deepEqual(inChat, await look(".files-screen .file.partly"));
	}),
);

test("under a worked example not found, Answer now, Ask again and Add files stand in one row, and go under each other in a chat too narrow for them", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate("__harness.refuseQuestions = true; __harness.finishFileAfterNextPage = true; __harness.chosen = ['/fictional/reader.pdf']");
		await openHydrology(page);
		await page.click(q(".mode-button"));
		await page.click(byText(".mode-menu .menu-item", "Worked example"));
		await page.click(q("textarea[name=question]"));
		await page.type("Show me base flow");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(byText(".refused-acts button", "Answer now"));
		assert.equal(await page.evaluate<number>("document.querySelectorAll('.refused-acts button').length"), 2);
		await page.click(byText(".refused-acts button", "Add files that cover it"));
		await page.waitFor(byText(".refused-acts button", "Ask again"));
		for (const { width, rows } of [{ width: 1280, rows: 1 }, { width: 760, rows: 1 }, { width: 380, rows: 2 }]) {
			await page.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
			await page.waitFor(`innerWidth === ${String(width)} && ${sidebarsRest}`);
			const { card, buttons } = await page.evaluate<{ card: Box; buttons: (Box & { words: string; whole: boolean })[] }>(
				`(() => { const box = (e) => { const { left, right, top, bottom } = e.getBoundingClientRect(); return { left, right, top, bottom }; }; return { card: box(${q(".state-refusal")}), buttons: [...document.querySelectorAll(".refused-acts button")].map((e) => ({ ...box(e), words: e.textContent, whole: e.scrollWidth <= e.clientWidth })) }; })()`,
			);
			const seen = `${String(width)}px: ${JSON.stringify({ card, buttons })}`;
			assert.deepEqual(buttons.map((each) => each.words), ["Answer now", "Ask again", "Add files that cover it"]);
			assert.equal(new Set(buttons.map((each) => each.top)).size, rows, seen);
			assert.ok(buttons.every((each) => each.whole && each.left >= card.left && each.right <= card.right), `all words inside the chat ${seen}`);
			for (const [at, each] of buttons.entries()) {
				const before = buttons[at - 1];
				assert.ok(before === undefined || (each.top === before.top ? each.left - before.right === 8 : each.left === card.left && each.top - before.bottom === 12), seen);
			}
		}
	}),
);

test("beside an open source the signing-in banner's buttons go under its words, and a long address ends inside the narrowest class list", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=1&claude=signed-out&sidebar=220",
		async (page) => {
			await openChat(page, 1);
			await page.click(q(".replies > li .cite"));
			await page.waitFor(`${q(".source-panel")} !== null && ${sidebarsRest}`);
			await page.click(byText(".banner.sign-in button", "Sign in to Claude"));
			await page.waitFor(q(".banner.signing-in button"));
			const [banner, words, again, cancel] = await page.evaluate<Box[]>(`[".banner", ".banner p", ".banner button", ".banner button:last-child"].map((each) => { const { left, right, top, bottom } = document.querySelector(each).getBoundingClientRect(); return { left, right, top, bottom }; })`);
			assert.ok(banner && words && again && cancel);
			const seen = JSON.stringify({ banner, words, again, cancel });
			assert.ok(words.right - words.left > 250, `the words have the banner's width: ${seen}`);
			assert.ok(again.top >= words.bottom && cancel.top === again.top && cancel.left > again.right, `both buttons stand under them in one row: ${seen}`);

			await page.evaluate("(() => { __harness.finishSignIn('signed-in'); __harness.claude = { ...__harness.claude, email: 'firstname.lastname.students.university@example.edu', address: 'claude-gateway.it.students.university.example.edu' }; })()");
			await page.waitFor(q(".claude-foot.ready .who"));
			const address = await page.evaluate<{ ends: number; list: number; cut: boolean }>(`(() => { const who = ${q(".claude-foot .who")}; const words = document.createRange(); words.selectNodeContents(who); return { ends: who.getBoundingClientRect().right, list: ${q(".sidebar")}.getBoundingClientRect().right, cut: getComputedStyle(who).textOverflow === "ellipsis" && words.getBoundingClientRect().right > who.getBoundingClientRect().right }; })()`);
			assert.ok(address.cut && address.ends < address.list, `the address is cut inside the class list: ${JSON.stringify(address)}`);
			const through = await page.evaluate<{ wide: number; room: number; ends: number; list: number }>(`(() => { const line = ${q(".claude-foot .through")}; return { wide: line.scrollWidth, room: line.clientWidth, ends: line.getBoundingClientRect().right, list: ${q(".sidebar")}.getBoundingClientRect().right }; })()`);
			assert.ok(through.wide <= through.room && through.ends < through.list, `where questions go shows whole: ${JSON.stringify(through)}`);
		},
		{ width: 880, height: 600 },
	),
);

const animationsOf = (selector: string): string => `${q(selector)}.getAnimations().length`;

test("a new chat stands in the middle: the message box is under the title, which stays put as the box grows, the menus open inside the window, and the Undo notice is at the bottom", { skip }, async (t: TestContext) => {
	for (const size of [
		{ width: 1280, height: 860 },
		{ width: 760, height: 520 },
	]) {
		await withWindow(
			t,
			"set=small",
			async (page) => {
				const inWindow = `in a ${String(size.width)}px window`;
				const edges = (selector: string): Promise<{ left: number; right: number; top: number; bottom: number }> => page.evaluate(`Promise.all(${q(selector)}.getAnimations().map((each) => each.finished)).then(() => { const { left, right, top, bottom } = ${q(selector)}.getBoundingClientRect(); return { left, right, top, bottom }; })`);
				await openHydrology(page);
				const [main, title, box] = [await edges(".main"), await edges(".empty h2"), await edges(".composer .box")];
				const middle = (main.left + main.right) / 2;
				assert.ok(Math.abs((title.left + title.right) / 2 - middle) < 1 && Math.abs((box.left + box.right) / 2 - middle) < 1, `the title and the box are centred ${inWindow}`);
				assert.equal(Math.round(box.top - (await edges(".holds")).bottom), 28, `the box is right under the title's lines ${inWindow}`);
				assert.ok(size.height - box.bottom > box.bottom - box.top, `the box is not at the bottom ${inWindow}: ${JSON.stringify(box)}`);
				assert.equal(box.top, size.height / 2 - 10, `the box starts at its approved height ${inWindow}`);

				await page.click(questionBox);
				await page.type("Where does base flow\ncome from in\nlate summer?");
				const grown = await edges(".composer .box");
				assert.ok(grown.bottom > box.bottom + 40, `the box grew ${inWindow}`);
				assert.deepEqual(await edges(".empty h2"), title, `the title stays where it is ${inWindow}`);

				for (const [button, menu] of [[".mode-button", ".mode-menu"], [".plus-button", ".plus .menu"]] as const) {
					await page.click(q(button));
					await page.waitFor(q(menu));
					const at = await edges(menu);
					assert.ok(at.top >= main.top && at.bottom <= size.height && at.right <= size.width, `${menu} is inside the window ${inWindow}: ${JSON.stringify(at)}`);
					assert.ok(at.top >= grown.bottom || at.bottom <= grown.top, `${menu} leaves the box clear ${inWindow}: ${JSON.stringify(at)}`);
					assert.ok(at.top >= grown.bottom || size.height < 600, `${menu} opens downward where there is room ${inWindow}`);
					if (menu === ".mode-menu") {
						await page.key("Escape", "Escape", 27);
					}
				}
				await page.click(byText(".plus .menu-item", "Ask about specific files"));
				await page.waitFor(q(".menu.files .menu-item"));
				const list = await edges(".menu.files");
				await page.click(q(".menu.files .menu-item"));
				await page.waitFor(q(".menu.files [aria-checked=true]"));
				assert.deepEqual(await edges(".menu.files"), list, `picking a file leaves the list where it is ${inWindow}`);
				await page.key("Escape", "Escape", 27);
				await page.waitFor(q(".composer .aim"));

				await page.evaluate(`${byText(".chat-row", "How is a rating curve")}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 200 }))`);
				await page.waitFor(q(".popup"));
				await page.click(byText(".popup .menu-item", "Delete"));
				await page.waitFor(q(".toast-undo"));
				assert.equal(Math.round(size.height - (await edges(".toast")).bottom), 20, `the Undo notice rests at the bottom of the window ${inWindow}`);
			},
			size,
		);
	}
});

test("in the smallest window the typing line and Send stay on screen and the top bar stays free however many files are picked, on a new chat, in a chat and beside a source", { skip }, async (t: TestContext) => {
	for (const place of ["a new chat", "a chat", "a chat beside a source"]) {
		await withWindow(
			t,
			"set=big&replies=2&sidebar=360",
			async (page) => {
				await openHydrology(page);
				if (place !== "a new chat") await openChat(page, 2);
				if (place === "a chat beside a source") {
					await page.click(q(".replies > li .cite"));
					await page.waitFor(`${q(".source-scroll .page-picture, .source-scroll .row.marked")} !== null && ${sidebarsRest}`);
				}
				await page.click(q(".plus-button"));
				await page.click(byText(".plus .menu-item", "Ask about specific files"));
				await page.waitFor(q(".menu.files .menu-item"));
				const picked = await page.evaluate<number>("(() => { const files = [...document.querySelectorAll('.menu.files .menu-item')]; files.forEach((each) => { each.click(); }); return files.length; })()");
				await page.key("Escape", "Escape", 27);
				await page.waitFor(`${q(".menu")} === null && document.querySelectorAll('.composer .aim').length === ${String(picked)}`);
				const { bar, box, line, send, last } = await page.evaluate<Record<"bar" | "box" | "line" | "send" | "last", { top: number; bottom: number }>>(`(() => {
					const at = (e) => { const { top, bottom } = e.getBoundingClientRect(); return { top, bottom }; };
					const now = { bar: at(${q(".head")}), box: at(${q(".composer .box")}), line: at(${q("textarea[name=question]")}), send: at(${q(".composer .send")}) };
					${q(".aims")}.scrollTop = 100_000;
					return { ...now, last: at(${q(".aims .aim:last-child")}) };
				})()`);
				const seen = `${String(picked)} files picked on ${place}: ${JSON.stringify({ bar, box, line, send, last })}`;
				assert.ok(picked >= 30 && box.top >= bar.bottom, `the message box covers the top bar, ${seen}`);
				assert.ok(line.bottom < send.bottom && send.bottom < smallest.height, `the typing line or Send is outside the window, ${seen}`);
				assert.ok(last.top > box.top && last.bottom < line.top, `the last file cannot be scrolled to, ${seen}`);
			},
			smallest,
		);
	}
});

test("in a low window the picked files stand in one row, each comes into view whole for the keyboard, and one taken off leaves the cursor on a neighbour in view; at the usual size they wrap", { skip }, async (t: TestContext) => {
	for (const size of [{ width: 640, height: 400 }, smallest, { width: 1280, height: 800 }]) {
		const low = size.height < 620;
		await withWindow(
			t,
			"set=big&replies=2",
			async (page) => {
				const inWindow = `at ${String(size.width)}x${String(size.height)}`;
				const boxHeight = `${q(".composer .box")}.getBoundingClientRect().height`;
				const wholeInView = (e: string): string => `(() => { const [at, row] = [${e}, ${q(".aims")}].map((each) => each.getBoundingClientRect()); return at.left >= row.left - 1 && at.right <= row.right + 1 && at.top >= row.top - 1 && at.bottom <= row.bottom + 1; })()`;
				const rows = `new Set([...document.querySelectorAll(".aim")].map((each) => each.getBoundingClientRect().top)).size`;
				await openChat(page, 2);
				const before = await page.evaluate<number>(boxHeight);
				await page.click(q(".plus-button"));
				await page.click(byText(".plus .menu-item", "Ask about specific files"));
				await page.waitFor(q(".menu.files .menu-item"));
				await page.evaluate("[...document.querySelectorAll('.menu.files .menu-item')].slice(0, 6).forEach((each) => { each.click(); })");
				await pressEsc(page);
				await page.waitFor(`${q(".menu")} === null && document.querySelectorAll(".aim").length === 6`);
				const taken = (await page.evaluate<number>(boxHeight)) - before;
				assert.equal(await page.evaluate(rows), low ? 1 : 3, `the rows of files ${inWindow}`);
				assert.ok(low ? taken <= 50 : taken === 98, `the files take ${String(taken)}px from the chat ${inWindow}`);
				assert.equal(await page.evaluate(wholeInView(q(".aim"))), true);
				assert.equal(await page.evaluate("[...document.querySelectorAll('.aim-name')].every((each) => each.title === each.textContent && each.title !== '')"), true, "the pointer on a name shows all of it");
				const alike = await page.evaluate<boolean[]>(`[1, 2].map((part) => { const name = document.querySelectorAll(".aim-name")[part - 1]; const was = name.textContent; name.textContent = "Lecture 07 - Groundwater and aquifers part " + part + ".pdf"; const whole = name.scrollWidth <= name.clientWidth; name.textContent = was; return whole; })`);
				if (size.width >= smallest.width) assert.deepEqual(alike, [true, true], `two names that differ only at their end can be told apart ${inWindow}`);

				for (const [shift, order] of [[false, [0, 1, 2, 3, 4, 5]], [true, [4, 3, 2, 1, 0]]] as const) {
					if (!shift) await page.evaluate(`${q(".aim-x")}.focus()`);
					for (const at of order) {
						if (shift || at > 0) await page.key("Tab", "Tab", 9, shift ? 8 : 0);
						const x = `document.querySelectorAll(".aim-x")[${String(at)}]`;
						assert.equal(await page.evaluate(cursorOn(x)), true, `the cursor is on file ${String(at + 1)} ${inWindow}`);
						assert.equal(await page.evaluate(wholeInView(`${x}.closest(".aim")`)), true, `file ${String(at + 1)} is in view ${inWindow}`);
					}
				}
				await page.evaluate(`document.querySelectorAll(".aim-x")[5].focus()`);
				await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
				assert.equal(await page.evaluate("document.querySelectorAll('.aim').length"), 5);
				assert.equal(await page.evaluate(cursorOn(q(".aims .aim:last-child"))), true);
				assert.equal(await page.evaluate(wholeInView(q(".aims .aim:last-child"))), true, `the neighbour is in view ${inWindow}`);
			},
			size,
		);
	}
});

test("in the smallest window a long question on a new chat scrolls inside the message box, however many files are picked, so the line being typed and Send stay on screen, also when zoomed in or under a banner", { skip }, async (t: TestContext) => {
	const places = [
		{ place: "the smallest window", query: "", size: smallest },
		{ place: "zoomed in to 144%", query: "", size: { width: 528, height: 361 } },
		{ place: "under the banner to sign in", query: "&claude=signed-out", size: smallest },
	];
	for (const { place, query, size } of places) {
		await withWindow(
			t,
			`set=big${query}`,
			async (page) => {
				await openHydrology(page);
				let withoutFiles = 0;
				for (const files of [0, 1, 4, 14]) {
					if (files > 0) {
						await page.click(q(".plus-button"));
						await page.click(byText(".plus .menu-item", "Ask about specific files"));
						await page.waitFor(q(".menu.files .menu-item"));
						await page.evaluate(`[...document.querySelectorAll('.menu.files .menu-item')].slice(0, ${String(files)}).filter((each) => each.getAttribute("aria-checked") === "false").forEach((each) => { each.click(); })`);
						await page.key("Escape", "Escape", 27);
						await page.waitFor(`${q(".menu")} === null && document.querySelectorAll('.composer .aim').length === ${String(files)}`);
					}
					await page.evaluate(`(() => { ${questionBox}.focus(); ${questionBox}.select(); })()`);
					await page.type(Array.from({ length: 12 }, (_, line) => `line ${String(line + 1)}`).join("\n"));
					const shown = await page.evaluate<number>(`${questionBox}.clientHeight`);
					withoutFiles = files === 0 ? shown : withoutFiles;
					assert.equal(shown, withoutFiles, `the picked files take no lines from the question, ${String(files)} files picked, ${place}`);
					const seen = await page.evaluate<{ box: number; send: number; hiddenBelow: number; bar: number; heading: number }>(
						`(() => { const typed = ${questionBox}; return { box: ${q(".composer .box")}.getBoundingClientRect().top, send: ${q(".composer .send")}.getBoundingClientRect().bottom, hiddenBelow: typed.scrollHeight - typed.scrollTop - typed.clientHeight, bar: ${q(".head")}.getBoundingClientRect().bottom, heading: ${q(".empty .holds")}.getBoundingClientRect().bottom }; })()`,
					);
					const where = `${String(files)} files picked, ${place}: ${JSON.stringify(seen)}`;
					assert.ok(seen.send < size.height && seen.box >= seen.bar, `Send or the top of the message box is out of sight, ${where}`);
					assert.ok(seen.hiddenBelow < 12, `the line being typed is out of sight, ${where}`);
					if (place === "the smallest window") assert.ok(seen.box > seen.heading, `the message box covers the lines above it, ${where}`);
				}
			},
			size,
		);
	}
});

test("sending the first question slides the message box to the bottom, the same box with the cursor in it, and with less motion it is there at once", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		const fromBottom = `Math.round(innerHeight - ${q(".composer .box")}.getBoundingClientRect().bottom)`;
		await holdReplies(page);
		await openHydrology(page);
		await page.evaluate("(() => { const animate = Element.prototype.animate; Element.prototype.animate = function (...given) { window.__slides.push(this.className); return animate.apply(this, given); }; })()");
		for (const slides of [true, false]) {
			await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: slides ? "no-preference" : "reduce" }] });
			await page.click(questionBox);
			await page.type("What is base flow?");
			const before = await page.evaluate<number>(`(() => { window.__asked = ${questionBox}; window.__slides = []; return ${fromBottom}; })()`);
			assert.ok(before > 100, `the box starts in the middle, ${String(before)}px above the bottom`);
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".pending .waiting"));
			assert.deepEqual(await page.evaluate("window.__slides"), slides ? ["box"] : []);
			await page.type("And quick flow?");
			assert.deepEqual(await page.evaluate(`[${questionBox} === window.__asked, document.activeElement === window.__asked, window.__asked.value]`), [true, true, "And quick flow?"]);
			await page.waitUntil(`${animationsOf(".composer .box")} === 0`);
			assert.equal(await page.evaluate(fromBottom), 16);
			await releaseReply(page);
			await page.waitFor("document.querySelectorAll('.replies > li .answer').length > 0");
			await page.click(q("[aria-label='New chat in Hydrology']"));
			await page.waitFor(q(".begin .box"));
			await page.evaluate(`${questionBox}.select()`);
		}
	}),
);

test("the page on a file's card moves up under the pointer, and with less motion nothing on the card moves, nor does an arrow turn", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openFiles(page);
		const places = `[".file-card", ".file-card .cover-page"].map((each) => document.querySelector(each).getBoundingClientRect().top)`;
		const settled = `${q(".file-card")}.getAnimations({ subtree: true }).length === 0`;
		for (const moves of [true, false]) {
			await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: moves ? "no-preference" : "reduce" }] });
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
			await page.waitUntil(settled);
			const rest = await page.evaluate<number[]>(places);
			await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...(await page.centreOf(q(".file-card .cover-page"))) });
			await page.waitFor(`${q(".file-card")}.matches(":hover")`);
			await page.waitUntil(settled);
			const hovered = await page.evaluate<number[]>(places);
			assert.deepEqual(hovered.map((top, i) => top < (rest[i] ?? 0)), [moves, moves]);
		}
		await openChat(page, 4);
		assert.equal(await page.evaluate(`getComputedStyle(${q(".sources-line .icon")}).transitionProperty`), "none");
	}),
);

test("a question and an answer in Hebrew run from right to left with their marks and numbers in place, and English beside them and the layout stay as they are", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2&askDelay=0", async (page) => {
		const asked = "מהי זרימת בסיס (base flow)? הסבר בקצרה, ומה קורה לה בשנה יבשה במיוחד לעומת שנה רגילה.";
		await page.evaluate(`__harness.answer = ${JSON.stringify("זרימת בסיס (base flow) מגיעה ממי תהום. [1]\n\nBase flow comes from groundwater. [2]\n\n- מי תהום בנחל [1]\n- base flow\n\n```\nq = k * i [1]\n```")}`);
		const direction = (of: string): Promise<string> => page.evaluate(`getComputedStyle(${of}).direction`);
		const inPlace = (of: string): string => `(() => {
			const e = ${of};
			const words = [...e.childNodes].filter((each) => each.nodeType === 3 && each.data.trim() !== "");
			const at = (node, from) => { const range = document.createRange(); range.setStart(node, from); range.setEnd(node, from + 1); const { left, right, top } = range.getBoundingClientRect(); return { left, right, top }; };
			const last = words.at(-1);
			return { first: at(words[0], 0), last: at(last, last.data.trimEnd().length - 1), box: (({ left, right }) => ({ left, right }))(e.getBoundingClientRect()) };
		})()`;
		interface Placed {
			first: { left: number; right: number; top: number };
			last: { left: number; right: number; top: number };
			box: { left: number; right: number };
		}

		await openChat(page, 2);
		assert.equal(await direction(questionBox), "ltr", "an empty message box keeps its cursor at the left");
		await page.click(questionBox);
		await page.type(asked);
		assert.equal(await direction(questionBox), "rtl");
		await page.key("Enter", "Enter", 13);
		const answer = ".replies > li:last-child .answer";
		await page.waitFor(`document.querySelectorAll(".replies > li .answer").length === 3`);
		assert.equal(await direction(questionBox), "ltr", "the emptied box is back at the left");

		const [bubble, english] = [await page.evaluate<Placed>(inPlace(q(".replies > li:last-child .question"))), await page.evaluate<Placed>(inPlace(q(".replies > li:first-child .question")))];
		assert.ok(bubble.box.right - bubble.first.right <= 17, "the question starts at the right of its bubble");
		assert.ok(bubble.last.left < bubble.last.right && bubble.last.top > bubble.first.top, "the question takes more than one line");
		assert.equal(bubble.box.right, english.box.right, "the bubble is where an English one is");
		assert.ok(english.first.left - english.box.left <= 17);

		const hebrew = await page.evaluate<Placed>(inPlace(q(`${answer} > .text`)));
		const cite = await page.evaluate<{ left: number; right: number }>(`(({ left, right }) => ({ left, right }))(${q(`${answer} > .text .cite`)}.getBoundingClientRect())`);
		assert.ok(hebrew.box.right - hebrew.first.right <= 1 && hebrew.last.right < hebrew.first.left, "the full stop is at the left end of the sentence");
		assert.ok(cite.right <= hebrew.last.left && hebrew.last.left - cite.right <= 4, "its source number follows the full stop");
		assert.equal(await direction(q(`${answer} > .text .preview`)), "ltr");
		assert.equal(await direction(q(`${answer} > .text ~ .text`)), "ltr");
		assert.equal(await direction(q(`${answer} .code`)), "ltr");
		assert.deepEqual(await page.evaluate(`[...document.querySelectorAll("${answer} .points, ${answer} .points p")].map((e) => getComputedStyle(e).direction)`), ["rtl", "rtl", "ltr"], "each item has its own direction");
		assert.deepEqual(await page.evaluate(`(({ paddingLeft, paddingRight }) => [paddingLeft, paddingRight])(getComputedStyle(${q(`${answer} .points`)}))`), ["0px", "28px"]);
	}),
);

test("an English text that opens with an Arabic word stays left to right, a Hebrew one that opens with an English word does not, a list has its bullets on one side, and each line of a question goes its own way", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2&askDelay=0", async (page) => {
		await page.evaluate(`__harness.answer = ${JSON.stringify('كتاب (kitab) means "book" in English. [1]\n\npH הוא מדד לחומציות של תמיסה. [2]\n\n- كتاب means book\n- The plural of it is kutub\n- קטן\n\nEnd.\n\n- הוא מדד לחומציות של תמיסה\n- Base flow')}`);
		await openChat(page, 2);
		await page.click(questionBox);
		await page.evaluate(`(() => { ${questionBox}.value = "מהי זרימת בסיס?\\nWhat is base flow, in English?"; ${questionBox}.dispatchEvent(new Event("input", { bubbles: true })); })()`);
		await page.key("Enter", "Enter", 13);
		await page.waitFor(`document.querySelectorAll(".replies > li .answer").length === 3`);
		const last = ".replies > li:last-child";
		const all = (selector: string): Promise<string[]> => page.evaluate(`[...document.querySelectorAll("${last} ${selector}")].map((e) => getComputedStyle(e).direction)`);
		assert.deepEqual(await all(".answer > .text"), ["ltr", "rtl", "ltr"]);
		assert.deepEqual(await all(".points"), ["ltr", "rtl"]);
		assert.deepEqual(await all(".points p"), ["ltr", "ltr", "rtl", "rtl", "ltr"]);
		const besideTheirBullets = await page.evaluate<boolean[]>(`[...document.querySelectorAll("${last} .points p")].map((e) => { const range = document.createRange(); range.selectNodeContents(e); const [text, box] = [range.getBoundingClientRect(), e.closest("ul").getBoundingClientRect()]; return Math.abs(getComputedStyle(e.closest("ul")).direction === "ltr" ? text.left - box.left - 28 : box.right - 28 - text.right) <= 1; })`);
		assert.deepEqual(besideTheirBullets, [true, true, true, true, true], "each item stands beside its bullet");
		assert.deepEqual(await all(".question .line"), ["rtl", "ltr"]);
		const [hebrew, english, bubble] = await page.evaluate<{ left: number; right: number }[]>(`(() => { const e = ${q(`${last} .question`)}; return [...e.querySelectorAll(".line"), e].map((each) => { const range = document.createRange(); range.selectNodeContents(each); const { left, right } = each === e ? e.getBoundingClientRect() : range.getBoundingClientRect(); return { left, right }; }); })()`);
		assert.ok(hebrew !== undefined && english !== undefined && bubble !== undefined);
		assert.ok(bubble.right - hebrew.right <= 17 && english.left - bubble.left <= 17, "each line starts at its own side");
		assert.equal(await page.evaluate(`(() => { getSelection().selectAllChildren(${q(`${last} .question`)}); const copied = getSelection().toString(); getSelection().removeAllRanges(); return copied; })()`), "מהי זרימת בסיס?\nWhat is base flow, in English?");
	}),
);

test("a question keeps the side the message box gave it, however long its English terms are, and a Hebrew answer full of them runs from right to left", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2&askDelay=0", async (page) => {
		await page.evaluate(`__harness.answer = ${JSON.stringify("ההבדל: evapotranspiration כולל גם transpiration וגם evaporation. [1]\n\nלפי Darcy, המהירות תלויה ב-hydraulic conductivity [2]")}`);
		await openChat(page, 2);
		const questions: [string, string][] = [
			["מה ההבדל בין evapotranspiration ל-transpiration?", "rtl"],
			["מה זה evapotranspiration?", "rtl"],
			["מהי infiltration capacity?", "rtl"],
			["איך מחשבים את ה-standard deviation?", "rtl"],
			["הסבר לי על photosynthesis", "rtl"],
			["ما هو photosynthesis؟", "rtl"],
			["ما الفرق بين mitosis و meiosis؟", "rtl"],
			["pH הוא מדד לחומציות?", "ltr"],
		];
		for (const [at, [question, side]] of questions.entries()) {
			await page.click(questionBox);
			await page.type(question);
			assert.equal(await page.evaluate(`getComputedStyle(${questionBox}).direction`), side, question);
			await page.key("Enter", "Enter", 13);
			await page.waitFor(`document.querySelectorAll(".replies > li .answer").length === ${String(at + 3)}`);
			const [bubble, ...answer] = await page.evaluate<string[]>(`[...document.querySelectorAll(".replies > li:last-child :is(.question, .answer > .text)")].map((e) => getComputedStyle(e).direction)`);
			assert.equal(bubble, side, question);
			assert.deepEqual(answer, ["rtl", "rtl"]);
		}
	}),
);

test("a long name in Hebrew starts where an English one does, shows its beginning and is cut off at its end", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2&askDelay=0", async (page) => {
		await openHydrology(page);
		await page.evaluate(`void (tutor.listConversations = ((listed) => async (className) => { const view = await listed(className); view.conversations[0].title = "זרימת בסיס בנחלים בשנים יבשות ומה קורה למי התהום אחרי הגשם הראשון"; return view; })(tutor.listConversations))`);
		await page.click(questionBox);
		await page.type("What is base flow?");
		await page.key("Enter", "Enter", 13);
		const name = byText(".chat-row .label", "זרימת");
		await page.waitFor(name);
		const label = await page.evaluate<{ direction: string; cut: boolean; left: number; others: number[]; firstShows: boolean }>(`(() => {
			const label = ${name};
			const box = label.getBoundingClientRect();
			const range = document.createRange();
			range.setStart(label.firstChild, 0);
			range.setEnd(label.firstChild, 1);
			const first = range.getBoundingClientRect();
			return { direction: getComputedStyle(label).direction, cut: label.scrollWidth > label.clientWidth, left: box.left, others: [...document.querySelectorAll(".chat-row .label")].map((e) => e.getBoundingClientRect().left), firstShows: first.left >= box.left && first.right <= box.right + 1 };
		})()`);
		assert.deepEqual({ ...label, others: label.others.every((left) => left === label.left) }, { direction: "rtl", cut: true, left: label.left, others: true, firstShows: true });
		assert.equal(await page.evaluate(`(() => { const label = ${name}; label.textContent = "זרימה"; const range = document.createRange(); range.selectNodeContents(label); return Math.round(range.getBoundingClientRect().left - label.getBoundingClientRect().left); })()`), 0, "a short one stands beside its icon like an English one");
		await openMapTopic(page);
		assert.equal(await page.evaluate(`(() => { const title = ${q(".topic-head h2")}; title.textContent = "זרימה"; const range = document.createRange(); range.selectNodeContents(title); return Math.round(range.getBoundingClientRect().left - title.getBoundingClientRect().left); })()`), 0, "a topic's title too");
	}),
);

test("long feedback after Check wraps inside the window, at every width and with a word that has no spaces", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await page.evaluate(`(() => {
			const ask = tutor.ask;
			const part = (text) => ({ text, citations: [1] });
			tutor.ask = async (...asked) => { const view = await ask(...asked); view.reply.example = { kind: "example", problem: part("What is Q?"), steps: [part("Multiply.")], answer: part("20") }; return view; };
			tutor.checkAnswer = () => Promise.resolve({ shown: "checked", verdict: "not yet", feedback: "Look again at the step that turns the flow into a volume: " + "the flow is given for one day and the question asks for a whole year. ".repeat(4) + "overflow".repeat(50) });
		})()`);
		await openHydrology(page);
		await page.click(questionBox);
		await page.type("What is lost?");
		await page.key("Enter", "Enter", 13);
		await page.waitFor(q(".work-out"));
		await page.click(q(".work-out"));
		await page.waitFor(cursorOn(q(".tryi")));
		await page.type("Q is 20");
		await page.click(q(".check-button"));
		await page.waitFor(q(".try-result"));
		for (const width of [1280, smallest.width, 480]) {
			await page.send("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 1, mobile: false });
			await page.wait(100);
			const seen = await page.evaluate<{ past: number; lines: number; window: number }>(`(() => {
				const [words, box] = [".try-result", ".try"].map((each) => ${q(".try-result")}.closest(each));
				const drawn = document.createRange();
				drawn.selectNodeContents(words);
				const lines = [...drawn.getClientRects()];
				return { past: Math.round(Math.max(...lines.map(({ right }) => right)) - box.getBoundingClientRect().right), lines: new Set(lines.map(({ top }) => Math.round(top))).size, window: document.documentElement.scrollWidth - innerWidth };
			})()`);
			assert.ok(seen.past <= 0 && seen.lines > 1 && seen.window <= 0, `${String(width)} px wide: ${JSON.stringify(seen)}`);
		}
	}),
);
