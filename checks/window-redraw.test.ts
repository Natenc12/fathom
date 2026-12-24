import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { smallest } from "../desktop/window-state.ts";
import { browserMissing, browserRequired, chromePath, withWindow, type WindowPage } from "./window-browser/browser.ts";

const skip = browserMissing ? `Google Chrome is not installed at ${chromePath}` : false;

if (browserMissing && browserRequired) {
	test("Google Chrome is installed where the window checks must run", () => {
		assert.fail(`Google Chrome is missing at ${chromePath}; the window checks cannot run, and this job requires them.`);
	});
}

const q = (selector: string): string => `document.querySelector(${JSON.stringify(selector)})`;
const byText = (selector: string, text: string): string =>
	`[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}))`;
const settledUnderPointer = (selector: string): string =>
	`(() => { const t = ${selector}; if (!t) return false; const r = t.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (!hit || !t.contains(hit)) return false; return document.getAnimations().every((a) => { const target = a.effect?.target; return !(target instanceof Element) || !(t.contains(target) || target.contains(t)) || a.playState === "finished"; }); })()`;
const cellBiologyRows = "[...document.querySelectorAll('.chat-row')].filter((e) => e.textContent.includes('Cell Biology')).length";

const openHydrology = async (page: WindowPage): Promise<void> => {
	if (!(await page.evaluate<boolean>(`${q("[role=tab][aria-label=Files]")} !== null`))) {
		await page.click(byText(".class-toggle", "Hydrology"));
	}
};
const openChat = async (page: WindowPage, replies = 12): Promise<void> => {
	await openHydrology(page);
	await page.waitFor(settledUnderPointer(byText(".chat-row", "What is base flow")));
	await page.click(byText(".chat-row", "What is base flow"));
	await page.waitFor(`document.querySelectorAll('.replies > li').length >= ${String(replies)}`);
};
const openFiles = async (page: WindowPage): Promise<void> => {
	await openHydrology(page);
	await page.click(q("[role=tab][aria-label=Files]"));
	await page.waitFor(q(".files-screen .scroll"));
};
const openCellBiology = async (page: WindowPage): Promise<void> => {
	await page.click(byText(".class-toggle", "Cell Biology"));
	await page.waitFor(`${cellBiologyRows} > 0`);
};
const openSearch = async (page: WindowPage): Promise<void> => {
	await page.click(q(".search"));
};
const sidebarsRest = "document.querySelector('.app').getAnimations().length === 0";
const inClassList = (selector: string): string => `(() => { const [row, list] = [${q(selector)}, ${q(".tree")}].map((each) => each.getBoundingClientRect()); return row.top >= list.top && row.bottom <= list.bottom; })()`;
const classListShows = (shows: boolean): string => `${q(".sidebar")}.getClientRects().length === ${shows ? "1" : "0"}`;
const openCitation = async (page: WindowPage): Promise<void> => {
	await openChat(page);
	await page.click(q(".replies > li .cite"));
	await page.waitFor(`${q(".source-scroll .row.marked")} !== null && ${sidebarsRest}`);
};
const openMapTopic = async (page: WindowPage): Promise<void> => {
	await openHydrology(page);
	await page.click(q("[role=tab][aria-label=Map]"));
	await page.waitFor(q(".topic-row"));
	await page.click(q(".topic-row"));
	await page.waitFor(`${q("#topic .topic-scroll")} !== null && ${sidebarsRest}`);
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
const progressSent = (page: WindowPage): Promise<number> => page.evaluate<number>("__harness.progressSent");
const lastDragAreaAt = "(x, y) => [...document.querySelectorAll('.app *')].findLast((e) => { const { left, right, top, bottom } = e.getBoundingClientRect(); return getComputedStyle(e).webkitAppRegion !== 'none' && left <= x && x < right && top <= y && y < bottom; })";
const scrollOf = (page: WindowPage, selector: string): Promise<number> => page.evaluate<number>(`${q(selector)}.scrollTop`);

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
		const sits = q('.replies > li:last-child [aria-label="Where this sits"]');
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
			const stepsAtStart = await progressSent(page);
			const previewsAtStart = await page.evaluate<number>("__harness.thumbnailReplies");
			const set = await page.evaluate<number>(`(() => { const s = ${q(area.selector)}; s.scrollTop = 300; return s.scrollTop; })()`);
			assert.equal(set, 300, `${area.name} took the scroll position it was set to`);
			const afterTick = await page.evaluate<number>(`(() => { __harness.tick(); return ${q(area.selector)}.scrollTop; })()`);
			if (afterTick !== 300) lost.push(`${area.name} lost its scroll on a minute tick (300 to ${String(afterTick)})`);
			await page.evaluate("__harness.releaseThumbnails()");
			const previewLanded = area.name === "Map topic panel" ? ` && __harness.thumbnailReplies > ${String(previewsAtStart)}` : "";
			await page.waitUntil(`__harness.progressSent - ${String(stepsAtStart)} >= 2${previewLanded}`);
			const duringImport = await scrollOf(page, area.selector);
			if (duringImport !== 300) lost.push(`${area.name} lost its scroll while import steps arrived (300 to ${String(duringImport)})`);
			assert.ok((await progressSent(page)) - stepsAtStart >= 2, `${area.name}: import steps arrived after the position was set`);
			if (area.name === "Map topic panel") {
				assert.ok((await page.evaluate<number>("__harness.thumbnailReplies")) > previewsAtStart, "a preview fetch landed after the position was set");
			}
			await stopImport(page);
		});
	}
	assert.deepEqual(lost, [], "every scroll area keeps its place through an unrelated update");
});

const inChat = (selector: string): string => `(() => { const box = (${selector}).getBoundingClientRect(); return box.top >= ${q("#scroll")}.getBoundingClientRect().top && box.bottom <= ${q(".composer .box")}.getBoundingClientRect().top; })()`;
const fadeHeight = 24;
const atChatTop = (selector: string): string => `Math.abs(${q(selector)}.getBoundingClientRect().top - ${q("#scroll")}.getBoundingClientRect().top - ${String(fadeHeight)}) < 1`;
const scrollChatTo = (page: WindowPage, top: number): Promise<number> => page.evaluate<number>(`(() => { const s = ${q("#scroll")}; s.scrollTop = ${String(top)}; return s.scrollTop; })()`);
const guideReplies = (view: string): string => `tutor.guide = (className, question, move, turns) => Promise.resolve({ className, notice: null, ...(${view}) })`;
const hintStep = `{ shown: "hint", hint: "Look at the part of your notes that follows the stream after the rain stops. ".repeat(turns.length < 3 ? 2 : 2 * turns.length), citations: [], question: "What comes at step " + (turns.length + 1) + "?", choices: ["Quick flow", "Base flow", "Interflow"], answeredBy: "stand-in" }`;
const onStep = (step: number): string => `${q(".guide-question")}?.textContent === "What comes at step ${String(step)}?"`;
const holdReplies = (page: WindowPage): Promise<void> =>
	page.evaluate(`(() => {
		for (const call of ["ask", "guide", "showConversation"]) {
			const reply = tutor[call];
			tutor[call] = (...given) => new Promise((deliver) => {
				window.__release = async () => {
					window.__release = undefined;
					deliver(await reply(...given));
					await new Promise((drawn) => { setTimeout(drawn, 0); });
				};
			});
		}
	})()`);
const releaseReply = (page: WindowPage): Promise<void> => page.evaluate("window.__release()");
const guideMeThrough = `[...document.querySelectorAll('[aria-label="Guide me through this"]')].at(-1)`;

test("a long chat opens at the start of its last answer, then shows a sent question's waiting line above the message box and the start of its answer", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=6",
		async (page) => {
			await openChat(page, 6);
			assert.equal(await page.evaluate<boolean>(atChatTop(".replies > li:last-child")), true, "an opened chat shows the start of its last answer");

			await holdReplies(page);
			await scrollChatTo(page, 100_000);
			await page.click(q("textarea[name=question]"));
			await page.type("What drives base flow in late summer? ".repeat(24));
			await page.key("Enter", "Enter", 13);
			await page.waitFor(q(".pending .waiting"));
			assert.equal(await page.evaluate<boolean>(inChat(q(".pending .waiting"))), true, "the waiting line is on screen once a question taller than the chat is sent");
			await scrollChatTo(page, 100);
			await page.evaluate("__harness.listeners.stage.forEach((listener) => { listener({ stage: 'writing' }); })");
			await page.waitFor(byText(".pending .waiting", "Writing the answer"));
			assert.equal(await scrollOf(page, "#scroll"), 100, "a progress update while waiting leaves the chat where the reader scrolled it");
			await releaseReply(page);
			await page.waitFor(`document.querySelectorAll('.replies > li').length === 7 && ${q(".pending")} === null`);
			assert.equal(await page.evaluate<boolean>(atChatTop(".replies > li:last-child")), true, "the answer that arrives shows its start");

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

test("selected text stays selected across an unrelated update", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=6", async (page) => {
		await startImport(page);
		await openChat(page, 6);
		const expected = await page.evaluate<string>(`(() => { const p = document.querySelector('.replies > li .answer p.text'); const r = document.createRange(); r.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString(); })()`);
		assert.ok(expected.length > 100, "the selected answer text is long enough to test");
		const stepsAtStart = await progressSent(page);
		await page.tick();
		await page.wait(100);
		assert.equal(await page.evaluate<string>("getSelection().toString()"), expected, "the minute tick kept the selection");
		await page.waitUntil(`__harness.progressSent - ${String(stepsAtStart)} >= 2`);
		assert.ok((await progressSent(page)) - stepsAtStart >= 2, "import steps arrived after the selection was made");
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
		const appearsLastAndMovesTheButtonsAfterIt = q("[aria-label='Where this sits']");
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

test("keyboard focus returns to the button that was pressed also when a Guide me step arrives before what it asked for: Next page in Files, Try again on Home", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=2&claude=unknown", async (page) => {
		const nextPage = q(".source-panel [aria-label='Next page']");
		const tryAgain = q(".claude-foot.unknown .act");
		const stepPending = q(".chat-row:disabled");
		const stepArrivesFirst = async (startStep: string, leaveAsk: () => Promise<void>, button: string, name: string): Promise<void> => {
			await page.click(q("[role=tab][aria-label=Ask]"));
			await page.click(startStep);
			await leaveAsk();
			await page.evaluate("window.__answer = undefined");
			await page.click(button);
			await page.waitFor(`window.__answer !== undefined && ${button}.disabled && ${stepPending} !== null`);
			await page.evaluate("__step()");
			await page.waitFor(`${stepPending} === null`);
			assert.ok(await page.evaluate<boolean>(`${button}.disabled`), `the step arrives while ${name} is still waiting`);
			await page.evaluate("__answer()");
			await page.waitFor(`!${button}.disabled`);
			assert.ok(await page.evaluate<boolean>(`document.activeElement === ${button}`), `${name} has focus again once it is enabled`);
		};
		await openChat(page, 2);
		await openFiles(page);
		await page.click(q(".file-card"));
		await page.waitFor(`${nextPage}?.disabled === false`);
		await page.evaluate(`(() => {
			const { readPage, status } = tutor;
			tutor.readPage = (...asked) => new Promise((done) => { window.__answer = () => done(readPage(...asked)); });
			tutor.status = () => new Promise((done) => { window.__answer = () => done(status()); });
			tutor.guide = (className) => new Promise((done) => { window.__step = () => done({ shown: "hint", className, notice: null, hint: "Reread the page.", citations: [], question: "Which one?", choices: ["Groundwater", "Rain"] }); });
		})()`);
		await stepArrivesFirst(q("[aria-label='Guide me through this']"), () => openFiles(page), nextPage, "Next page");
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
		const before = await progressSent(page);
		await page.waitUntil(`__harness.progressSent - ${String(before)} >= 2`);
		const after = await page.evaluate<{ value: string; start: number | null; end: number | null; focused: boolean; steps: number }>(`(() => { const t = ${q("textarea[name=question]")}; return { value: t.value, start: t.selectionStart, end: t.selectionEnd, focused: document.activeElement === t, steps: __harness.progressSent }; })()`);
		assert.ok(after.steps - before >= 2, "import steps arrived while the question box held the text");
		assert.equal(after.value, "What drives base flow in late summer");
		assert.equal(after.start, 5);
		assert.equal(after.end, 11);
		assert.equal(after.focused, true);
		await stopImport(page);
	}),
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
	tutor.startReview = (className) => Promise.resolve({ shown: "started", className, cards: [{ id: 1, question: "What feeds base flow?", file: "hydrology-week-01.pdf", unit: "page", pageOrSlide: 3, passageId: "p-1" }], total: 1, trouble: null });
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

test("the marks that show progress stand out at least 3 to 1 from their tracks, in light and dark, on Home, the Map and Review", { skip }, async (t: TestContext) => {
	for (const look of ["light", "dark"]) {
		await withWindow(t, "set=small&replies=2", async (page) => {
			const standsOut = async (what: string, ...of: Parameters<typeof markContrast>): Promise<void> => {
				await page.waitFor(`${q(of[0])} !== null && document.getAnimations().every((each) => each.playState !== "running")`);
				const contrast = await page.evaluate<number>(markContrast(...of));
				assert.ok(contrast >= 3, `${what} is ${contrast.toFixed(2)} to 1 from its track in ${look}`);
			};
			await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: look }] });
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
			await page.evaluate(`${q(".ghost")}?.remove()`);
			await readable("the message box", q("textarea[name=question]"));
			await startReviewOfOneCard(page);
			await readable("Review", q(".q-card textarea"));
		});
	}
});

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
			await page.key("Tab", "Tab", 9);
			await ringStandsOut("a tab", q("[role=tab][aria-label=Review]"));

			await page.click(q(".chat-item .more"));
			await page.waitFor(`document.activeElement === ${byText(".popup .menu-item", "Rename")}`);
			assert.equal(await page.evaluate<number>(ringContrast), 0, "a menu opened with the mouse shows no ring");
			await page.key("Tab", "Tab", 9);
			await page.key("Tab", "Tab", 9);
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

test("Cmd-K opens the search field (the same command the native menu sends)", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openChat(page, 3);
		await page.evaluate("__harness.listeners.command.forEach((listener) => { listener('search'); })");
		await page.waitFor(`document.activeElement === ${q("input[name=query]")}`);
		assert.equal(await page.evaluate<boolean>(`document.activeElement === ${q("input[name=query]")}`), true, "the search command focuses the search field");
	}),
);

const cursorOn = (selector: string): string => `document.activeElement === ${selector}`;
const pressEsc = (page: WindowPage): Promise<void> => page.key("Escape", "Escape", 27);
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
const searchCommand = "__harness.listeners.command.forEach((listener) => { listener('search'); })";
const answerBox = q("textarea[name=answer]");
const questionBox = q("textarea[name=question]");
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

test("closing Search, a row menu or New class, or leaving a rename with Esc, puts the cursor back where it was, or in the question box if that place is gone, and Move to can be used and closed from the keyboard", { skip }, (t: TestContext) =>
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
		assert.equal(await page.evaluate(cursorOn(questionBox)), true, "the row is drawn again, so the cursor goes to the question box");

		await openSearch(page);
		await page.waitFor(cursorOn(q("input[name=query]")));
		await page.pressAt(5, 795);
		assert.equal(await page.evaluate(`${q(".palette")} === null`), true, "a press outside closed Search");
		assert.equal(await page.evaluate(cursorOn(q(".search"))), true, "the cursor is back on the button that opened Search");
		for (const words of [q(".section-head span"), q(".empty h2")]) {
			await page.click(words);
			await page.waitFor(cursorOn("document.body"));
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
			await rightClick(rating, cursorAt, "Move to another class");
			await pressEnter(5);
			await page.waitFor(byText(".toast-text", "Moved to Cell Biology"));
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
		const make = async (name: string): Promise<void> => {
			await page.click(q("[aria-label='New class']"));
			await page.waitFor(cursorOn(q("input[name=name]")));
			await page.type(name);
			await enterTwice(page);
			await page.waitFor(`${q("input[name=name]")} === null && ${byText(".empty h2", name)} !== undefined`);
		};
		await make("Soil Science");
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
		await make("Botany");
		assert.equal(await page.evaluate(cursorOn(heading)), true, "also while files are being added to another class");
		await stopImport(page);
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
		await page.waitFor(`${cursorOn("document.body")} && ${q(".source-panel [aria-label='Next page']:disabled")} !== null`);
		await page.tick();
		assert.equal(await page.evaluate(cursorOn("document.body")), true, "a minute tick does not move the cursor");
		await page.click(q(".source-panel .back"));
		await page.waitFor(panelClosed);
		assert.equal(await page.evaluate(cursorOn(cover(1))), true, "Close pressed on the last page also puts the cursor back on the file");

		await page.click(cover(1));
		await page.waitFor(panelOpened);
		await page.evaluate("tutor.readPage = () => new Promise(() => undefined)");
		await page.click(q(".source-panel [aria-label='Next page']"));
		assert.equal(await page.evaluate(panelOpened), false, "while the next page loads, Close does not take the cursor, so a second Return on Next page cannot close the file");
	});
	await withWindow(t, "set=small", async (page) => {
		await openMapTopic(page);
		await page.click(q("button.page-tile"));
		await page.waitFor(panelOpened);
		await pressEsc(page);
		await page.waitFor(panelClosed);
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

test("the mode menu and the + menu close with Esc and with a press outside them, and picking files keeps the + menu open", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openHydrology(page);
		const modeMenu = q(".mode-menu");
		const plusMenu = q(".plus .menu");
		await page.click(q(".mode-button"));
		await page.waitFor(modeMenu);
		await page.key("Tab", "Tab", 9);
		await page.waitFor(cursorOn(byText(".mode-menu .menu-item", "Answer now")));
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
		assert.equal(await page.evaluate(`${plusMenu} === null`), true, "Esc closed the file list");
		assert.equal(await page.evaluate(cursorOn(q(".plus-button"))), true);
	}),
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

interface Box {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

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
			`(() => { const line = ${where}; const page = document.createRange(); const at = line.textContent.indexOf("Page 1 of 12"); page.setStart(line.firstChild, at); page.setEnd(line.firstChild, at + 12); return { pageEnds: page.getBoundingClientRect().right, ends: line.getBoundingClientRect().right, cut: line.scrollWidth > line.clientWidth }; })()`,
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

test("source reader (AS-14): the cited words lead, the page picture follows with its highlight, Next swaps in the next page's picture and the counter, and Open in Preview names the file and page, then says which page to go to", { skip }, (t: TestContext) =>
	withWindow(t, "set=small&replies=3&pictures=1", async (page) => {
		await openChat(page, 3);
		await page.click(q(".replies > li .cite"));
		await page.waitFor("document.querySelector('.source-scroll .page-picture') !== null");
		await page.wait(700);
		const opened = await page.evaluate<{ title: string; where: string; quote: string; counter: string; marks: number; rows: number; order: string[] }>(`(() => {
			const body = document.querySelector('.source-body');
			return {
				title: document.querySelector('.source-title').textContent,
				where: document.querySelector('.source-name .where').textContent,
				quote: body.querySelector('.cited-quote').textContent,
				counter: body.querySelector('.pager .counter').textContent,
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
		assert.deepEqual(opened.order, ["cited-quote", "quote-actions", "reader-label", "page-picture", "pager"]);
		const cited = Number(/^(\d+) \/ 12$/.exec(opened.counter)?.[1]);

		await page.click(q(".pager button[aria-label='Next page']"));
		await page.waitFor(`document.querySelector('.pager .counter').textContent === '${String(cited + 1)} / 12' && document.querySelector('.page-picture img') !== null`);
		const stepped = await page.evaluate<{ src: string; marks: number; where: string }>(`({ src: decodeURIComponent(document.querySelector('.page-picture img').src), marks: document.querySelectorAll('.passage-mark').length, where: document.querySelector('.source-name .where').textContent })`);
		assert.match(stepped.src, new RegExp(`page ${String(cited + 1)}<`));
		assert.equal(stepped.marks, 0);
		assert.equal(stepped.where, opened.where);

		await page.click(q(".pager button[aria-label='Open in Preview']"));
		await page.waitFor("document.querySelector('.source-body .reader-hint') !== null");
		const calls = await page.evaluate<unknown[][]>("__harness.calls.filter((c) => c.call === 'pagePicture' || c.call === 'openInPreview').map((c) => [c.call, ...c.args])");
		assert.deepEqual(calls.map((each) => each[0]), ["pagePicture", "openInPreview"]);
		assert.deepEqual(calls[1]?.slice(2), [`p-${opened.title}-${String(cited)}`, cited + 1]);
		const hint = await page.evaluate<{ text: string; after: string }>("({ text: document.querySelector('.reader-hint').textContent, after: document.querySelector('.reader-hint').previousElementSibling.className })");
		assert.deepEqual(hint, { text: `Opened in Preview. Go to page ${String(cited + 1)}.`, after: "pager" });
	}),
);

test("source reader: each press on Next turns one more slide and leaves the arrow under the pointer with the cursor on it, also with the panel scrolled to its end, and then Esc closes the source", { skip }, (t: TestContext) =>
	withWindow(
		t,
		"set=small&replies=1&pictures=1&deck=1",
		async (page) => {
			await openChat(page, 1);
			const cite = q(".replies > li .cite");
			const next = q(".pager button[aria-label='Next slide']");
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
					await page.waitFor(`document.querySelector('.pager .counter').textContent === '${String(slide)} / 5' && ${q(".source-body .page-picture img")} !== null`);
					assert.deepEqual(await page.evaluate(arrow), { ...before, focused: true, note: false }, `panel scrolled ${scrolled}: on slide ${String(slide)} the arrow is where it was, with the cursor on it, and the line about the cited slide's picture is not shown`);
				}
				await page.key("Escape", "Escape", 27);
				await page.waitFor("document.querySelector('.source-panel') === null");
			}
		},
		{ width: 900, height: 600 },
	),
);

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
					where: document.querySelector('.source-name .where').textContent,
					order: [...body.children].map((e) => e.className.split(' ')[0]),
					texts: { label: text('part-label'), quote: text('cited-quote'), picture: text('reader-label'), note: text('picture-note') },
					labelAboveQuote: label === undefined ? null : label.bottom <= quote.top && label.left === quote.left,
				};
			})()`);
		};

		const notes = await reader(0, "p-deck-2-notes");
		assert.equal(notes.where, "Slide 2 of 5 · speaker notes");
		assert.deepEqual(notes.order, ["part-label", "cited-quote", "quote-actions", "reader-label", "page-picture", "pager", "picture-note"]);
		assert.deepEqual(notes.texts, {
			label: "Speaker notes",
			quote: "Ask the class which kind of aquifer the town of Edrin draws from. It is the unconfined one under the river terrace, which is why its wells fall quickly in a dry summer. The confined aquifer lies deeper, under the Marl clay, and the county keeps it in reserve for drought years. Point out on the map that the clay thins towards the north, where the two aquifers almost meet.",
			picture: "The slide these notes belong to",
			note: "Speaker notes are not on the slide, so its picture carries no mark.",
		});
		assert.equal(notes.labelAboveQuote, true, "the Speaker notes label sits directly above the quote");

		await press(q(".pager button[aria-label='Next slide']"));
		await page.waitFor("document.querySelector('.pager .counter').textContent === '3 / 5' && document.querySelector('.page-picture img') !== null");
		const stepped = await page.evaluate<{ picture: string; notes: number; where: string }>("({ picture: document.querySelector('.reader-label').textContent, notes: document.querySelectorAll('.picture-note').length, where: document.querySelector('.source-name .where').textContent })");
		assert.deepEqual(stepped, { picture: "Slide 3", notes: 0, where: "Slide 2 of 5 · speaker notes" });

		const slide = await reader(1, "p-deck-2-slide");
		assert.equal(slide.where, "Slide 2 of 5");
		assert.deepEqual(slide.order, ["cited-quote", "quote-actions", "reader-label", "page-picture", "pager", "picture-note"]);
		assert.deepEqual(slide.texts, {
			label: null,
			quote: "Aquifers An aquifer is rock or sediment that holds water and lets it move. A confined aquifer sits between two layers that water cannot pass. An unconfined aquifer is open to the surface through the soil above it.",
			picture: "Where it sits on slide 2",
			note: "A slide is one passage, so its picture carries no mark.",
		});

		const earlier = await reader(2, "p-deck-4-earlier");
		assert.equal(earlier.where, "Slide 4 of 5");
		assert.deepEqual(earlier.order, ["cited-quote", "quote-actions", "reader-label", "page-picture", "pager", "picture-note"]);
		assert.deepEqual(earlier.texts, {
			label: null,
			quote: "Wells A well is screened where it meets the aquifer it is meant to draw from. A cone of depression forms around a pumping well as the water table falls. Speaker notes: Bring the logger chart from the Edrin terrace well.",
			picture: "Where it sits on slide 4",
			note: "A slide is one passage, so its picture carries no mark.",
		});
	}),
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
		await page.waitFor(`${q(".composer .send")}.disabled === false`);
		await pressKeys("measured?");
		assert.equal(await page.evaluate<string>(`${box}.value`), "How is it measured?", "the question box still takes the typing after the answer is in");
	}),
);

test("keyboard focus returns to Next page after the page it asked for loads and the button comes back", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await openFiles(page);
		await page.click(q(".file-card"));
		await page.waitFor("document.querySelector('.source-panel [aria-label=\"Next page\"]') !== null && document.querySelector('.source-body') !== null");
		const next = "document.querySelector('.source-panel [aria-label=\"Next page\"]')";
		await page.click(next);
		await page.waitFor(`${next}.disabled === false && document.querySelector('.source-body') !== null`);
		await page.wait(300);
		assert.equal(await page.evaluate<boolean>(`document.activeElement === ${next}`), true, "Next page has focus again once it is enabled");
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
				{ width: 500, beside: [0, 360, 140], parts: ["span"] },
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
			assert.ok(await page.waitUntil(shows([220, 280, 0])));
			assert.deepEqual(await page.evaluate<string[]>(keptParts), [], "a row in a 280px Map drops its pages too");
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

test("the question box is whiter than the page in light and lighter than it in dark, its outline and shadow deepen under the pointer, and its outline is as strong while typing", { skip }, async (t: TestContext) => {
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
			assert.equal(typing.outline, under.outline, `${look}: the outline while typing is the one under the pointer`);
			if (look === "light") {
				assert.equal(shadow, "rgba(28, 28, 24, 0.06) 0px 1px 2px 0px, rgba(28, 28, 24, 0.13) 0px 8px 28px 0px");
				assert.equal(under.outline, "1px rgba(28, 28, 24, 0.26)");
				assert.equal(under.shadow, "rgba(28, 28, 24, 0.06) 0px 1px 2px 0px, rgba(28, 28, 24, 0.16) 0px 10px 32px 0px");
			}
		});
	}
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
const hideEveryScrollBarAsTheMacDoesWhenAMouseIsRemoved = `(() => { const style = document.createElement("style"); style.id = "no-scroll-bars"; style.textContent = "* { scrollbar-width: none; }"; document.head.append(style); })()`;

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

			await page.evaluate("(() => { __harness.finishSignIn('signed-in'); __harness.claude = { ...__harness.claude, email: 'firstname.lastname.students.university@example.edu' }; })()");
			await page.waitFor(q(".claude-foot.ready .who"));
			const address = await page.evaluate<{ ends: number; list: number; cut: boolean }>(`(() => { const who = ${q(".claude-foot .who")}; const words = document.createRange(); words.selectNodeContents(who); return { ends: who.getBoundingClientRect().right, list: ${q(".sidebar")}.getBoundingClientRect().right, cut: getComputedStyle(who).textOverflow === "ellipsis" && words.getBoundingClientRect().right > who.getBoundingClientRect().right }; })()`);
			assert.ok(address.cut && address.ends < address.list, `the address is cut inside the class list: ${JSON.stringify(address)}`);
		},
		{ width: 880, height: 600 },
	),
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

test("on the real page, the line about a question Fathom was closed on goes when its words are typed over, and the new words and the cursor stay in the box", { skip }, (t: TestContext) => {
	const kept = { className: "Hydrology", conversation: null, question: "What is base flow?", mode: "answer", files: [] };
	return withWindow(t, `set=small&kept=${encodeURIComponent(JSON.stringify(kept))}`, async (page) => {
		await page.waitFor(`${q(".replies .note")} !== null`);
		await page.evaluate(`${q("textarea[name=question]")}.select()`);
		await page.type("How do dams work?");
		await page.waitFor(`${q(".replies .note")} === null && ${q(".empty h2")} !== null`);
		assert.deepEqual(await page.evaluate<unknown>(`(() => { const box = ${q("textarea[name=question]")}; return [box.value, box === document.activeElement, box.selectionStart]; })()`), ["How do dams work?", true, 17]);
		assert.deepEqual(await page.evaluate<unknown[]>("__harness.calls.filter((each) => each.call === 'keepQuestion').map((each) => each.args[0]?.question ?? null)"), ["What is base flow?", null]);
	});
});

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
const pickEdgeChip = `${edgeChip} = [...document.querySelectorAll('#conversation .cite-wrap')].sort((a, b) => b.querySelector('.preview').getBoundingClientRect().right - a.querySelector('.preview').getBoundingClientRect().right)[0]`;
const conversationArea = `(() => { const s = ${q("#conversation .scroll")}; const r = s.getBoundingClientRect(); return { left: r.left, visibleRight: r.left + s.clientLeft + s.clientWidth, scrollLeft: s.scrollLeft, scrollTop: s.scrollTop, roomBelow: s.scrollHeight - s.clientHeight - s.scrollTop }; })()`;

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
				const reach = await page.evaluate<number>(`${edgeChip}.querySelector('.preview').getBoundingClientRect().right`);
				assert.ok(reach > area.visibleRight, `${layout.name}: a hidden preview reaches past the conversation's right edge (${String(reach)} past ${String(area.visibleRight)}), the case this check covers`);

				const middle = { x: (area.left + area.visibleRight) / 2, y: layout.size.height / 2 };
				await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...middle, deltaX: 200, deltaY: 0 });
				await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...middle, deltaX: 0, deltaY: area.roomBelow > 0 ? 200 : -200 });
				await page.waitFor(`${q("#conversation .scroll")}.scrollTop !== ${String(area.scrollTop)}`);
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
