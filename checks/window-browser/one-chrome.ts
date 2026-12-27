import { after, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { failedAfterStopping, openWindowIn, startBrowser, type Browser, type ScrollBars, type WindowPage } from "./browser.ts";

const running = new Map<ScrollBars | undefined, Browser>();
export const runningChromes = (): (number | undefined)[] => [...running.values()].map(({ pid }) => pid);

const whenTheFileEnds: (() => void)[] = [];

after(async () => {
	try {
		await Promise.all([...running.values()].map((browser) => browser.stop()));
	} finally {
		for (const clean of whenTheFileEnds) {
			clean();
		}
	}
});

const file: Pick<TestContext, "after"> = {
	after(clean) {
		whenTheFileEnds.push(clean as () => void);
	},
};

async function browserFor(scrollBars: ScrollBars | undefined): Promise<Browser> {
	const before = running.get(scrollBars);
	if (before !== undefined && !before.hasQuit()) {
		return before;
	}
	await before?.stop();
	const browser = await startBrowser(file, undefined, scrollBars);
	running.set(scrollBars, browser);
	return browser;
}

const firstWindowPatienceMs = 30_000;
const tookTooLong = Symbol("took too long");

export async function firstWindowOf<T extends { close: () => Promise<void> }>(start: () => Promise<Browser>, open: (browser: Browser) => Promise<T>, patienceMs = firstWindowPatienceMs): Promise<T> {
	const browser = await start();
	const opening = open(browser);
	const patience = new AbortController();
	try {
		const opened = await Promise.race([opening, wait(patienceMs, tookTooLong, { signal: patience.signal })]);
		if (opened !== tookTooLong) return opened;
	} finally {
		patience.abort();
	}
	process.stderr.write(`The first window of a fresh Chrome did not open within ${String(patienceMs / 1000)} seconds. Another Chrome is started, once.\n`);
	void opening.then((late) => late.close()).catch(() => undefined);
	await browser.stop();
	return open(await start());
}

export async function withWindow<T>(_t: Pick<TestContext, "after">, query: string, work: (page: WindowPage) => Promise<T>, size?: { width: number; height: number }, scrollBars?: ScrollBars): Promise<T> {
	const isFirst = running.get(scrollBars)?.hasQuit() ?? true;
	let browser = await browserFor(scrollBars);
	const start = async (): Promise<Browser> => (browser = await browserFor(scrollBars));
	const open = (within: Browser): ReturnType<typeof openWindowIn> => openWindowIn(within, query, size, scrollBars);
	let page: Awaited<ReturnType<typeof openWindowIn>> | undefined;
	try {
		page = isFirst ? await firstWindowOf(start, open) : await open(browser);
		const made = await work(page);
		await page.close();
		return made;
	} catch (error) {
		void page?.close().catch(() => undefined);
		running.delete(scrollBars);
		return failedAfterStopping(error, "The window check failed", browser.stop);
	}
}
