import { browserMissing, chromePath, type WindowPage } from "./browser.ts";

export const skip = browserMissing ? `Google Chrome is not installed at ${chromePath}` : false;

export const q = (selector: string): string => `document.querySelector(${JSON.stringify(selector)})`;
export const byText = (selector: string, text: string): string =>
	`[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}))`;
export const settledUnderPointer = (selector: string): string =>
	`(() => { const t = ${selector}; if (!t) return false; const r = t.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (!hit || !t.contains(hit)) return false; return document.getAnimations().every((a) => { const target = a.effect?.target; return !(target instanceof Element) || !(t.contains(target) || target.contains(t)) || a.playState === "finished"; }); })()`;

export const openHydrology = async (page: WindowPage): Promise<void> => {
	if (!(await page.evaluate<boolean>(`${q("[role=tab][aria-label=Files]")} !== null`))) {
		await page.click(byText(".class-toggle", "Hydrology"));
	}
};
const classListIsFilledAndStill = `${q('.class[data-open="true"] .chat-item')} !== null && ${q(".tree")}.getAnimations({ subtree: true }).length === 0`;
export const openClass = async (page: WindowPage, name: string): Promise<void> => {
	await page.waitFor(classListIsFilledAndStill);
	await page.click(byText(".class-toggle", name));
};
export const openChat = async (page: WindowPage, replies = 12): Promise<void> => {
	await openHydrology(page);
	await page.waitFor(settledUnderPointer(byText(".chat-row", "What is base flow")));
	await page.click(byText(".chat-row", "What is base flow"));
	await page.waitFor(`document.querySelectorAll('.replies > li').length >= ${String(replies)}`);
};
export const openFiles = async (page: WindowPage): Promise<void> => {
	await openHydrology(page);
	await page.click(q("[role=tab][aria-label=Files]"));
	await page.waitFor(q(".files-screen .scroll"));
};

export const openSearch = async (page: WindowPage): Promise<void> => {
	await page.click(q(".search"));
};
export const sidebarsRest = "document.querySelector('.app').getAnimations().length === 0";
export const inClassList = (selector: string): string => `(() => { const [row, list] = [${q(selector)}, ${q(".tree")}].map((each) => each.getBoundingClientRect()); return row.top >= list.top && row.bottom <= list.bottom; })()`;
export const classListShows = (shows: boolean): string => `${q(".sidebar")}.getClientRects().length === ${shows ? "1" : "0"}`;
export const openCitation = async (page: WindowPage): Promise<void> => {
	await openChat(page);
	await page.click(q(".replies > li .cite"));
	await page.waitFor(`${q(".source-scroll .row.marked")} !== null && ${sidebarsRest}`);
};
export const openMapTopic = async (page: WindowPage): Promise<void> => {
	await openHydrology(page);
	await page.click(q("[role=tab][aria-label=Map]"));
	await page.waitFor(q(".topic-row"));
	await page.click(q(".topic-row"));
	await page.waitFor(`${q("#topic .topic-scroll")} !== null && ${sidebarsRest}`);
};

export const lastDragAreaAt = "(x, y) => [...document.querySelectorAll('.app *')].findLast((e) => { const { left, right, top, bottom } = e.getBoundingClientRect(); return getComputedStyle(e).webkitAppRegion !== 'none' && left <= x && x < right && top <= y && y < bottom; })";
export const scrollOf = (page: WindowPage, selector: string): Promise<number> => page.evaluate<number>(`${q(selector)}.scrollTop`);

export const inChat = (selector: string): string => `(() => { const box = (${selector}).getBoundingClientRect(); return box.top >= ${q("#scroll")}.getBoundingClientRect().top && box.bottom <= ${q(".composer .box")}.getBoundingClientRect().top; })()`;

export const scrollChatTo = (page: WindowPage, top: number): Promise<number> => page.evaluate<number>(`(() => { const s = ${q("#scroll")}; s.scrollTop = ${String(top)}; return s.scrollTop; })()`);
export const guideReplies = (view: string): string => `tutor.guide = (className, question, move, turns) => Promise.resolve({ className, notice: null, ...(${view}) })`;
export const hintStep = `{ shown: "hint", hint: "Look at the part of your notes that follows the stream after the rain stops. ".repeat(turns.length < 3 ? 2 : 2 * turns.length), citations: [], question: "What comes at step " + (turns.length + 1) + "?", choices: ["Quick flow", "Base flow", "Interflow"], answeredBy: "stand-in" }`;
export const onStep = (step: number): string => `${q(".guide-question")}?.textContent === "What comes at step ${String(step)}?"`;
export const holdReplies = (page: WindowPage): Promise<void> =>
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
export const releaseReply = (page: WindowPage): Promise<void> => page.evaluate("window.__release()");
export const guideMeThrough = `[...document.querySelectorAll('[aria-label="Guide me through this"]')].at(-1)`;

export const cursorOn = (selector: string): string => `document.activeElement === ${selector}`;
export const pressEsc = (page: WindowPage): Promise<void> => page.key("Escape", "Escape", 27);

export const questionBox = q("textarea[name=question]");

export interface Box {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

export const recordLiveRegions = `(() => {
	const live = '[role=status], [role=alert], [aria-live]';
	window.__said = [];
	new MutationObserver((changes) => {
		const added = changes.flatMap((change) => [...change.addedNodes]).filter((node) => node instanceof Element);
		const touched = changes.map(({ target }) => (target instanceof Element ? target : target.parentElement)?.closest(live) ?? null);
		const regions = new Set([...touched, ...added.flatMap((element) => [element.closest(live), ...element.querySelectorAll(live)])]);
		for (const region of regions) if (region !== null && region.isConnected && region.textContent.trim() !== "") window.__said.push(region.textContent.trim());
	}).observe(document.body, { subtree: true, childList: true, characterData: true });
})()`;
export const saidSince = (page: WindowPage): Promise<string[]> => page.evaluate<string[]>("window.__said.splice(0)");
