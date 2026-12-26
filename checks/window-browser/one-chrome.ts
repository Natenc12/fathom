import { after, type TestContext } from "node:test";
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

export async function withWindow<T>(_t: Pick<TestContext, "after">, query: string, work: (page: WindowPage) => Promise<T>, size?: { width: number; height: number }, scrollBars?: ScrollBars): Promise<T> {
	const browser = await browserFor(scrollBars);
	let page: Awaited<ReturnType<typeof openWindowIn>> | undefined;
	try {
		page = await openWindowIn(browser, query, size, scrollBars);
		const made = await work(page);
		await page.close();
		return made;
	} catch (error) {
		void page?.close().catch(() => undefined);
		running.delete(scrollBars);
		return failedAfterStopping(error, "The window check failed", browser.stop);
	}
}
