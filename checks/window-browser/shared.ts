import { after, type TestContext } from "node:test";
import { openWindowIn, startBrowser, type Browser, type ScrollBars, type WindowPage } from "./browser.ts";

const started = new Map<ScrollBars | undefined, Browser>();
const whenTheFileEnds: (() => void)[] = [];

after(async () => {
	try {
		await Promise.all([...started.values()].map((browser) => browser.stop()));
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
	const running = started.get(scrollBars);
	if (running !== undefined && !running.hasQuit()) {
		return running;
	}
	const browser = await startBrowser(file, undefined, scrollBars);
	started.set(scrollBars, browser);
	return browser;
}

export async function withWindow<T>(_t: TestContext, query: string, work: (page: WindowPage) => Promise<T>, size?: { width: number; height: number }, scrollBars?: ScrollBars): Promise<T> {
	const page = await openWindowIn(await browserFor(scrollBars), query, size);
	try {
		return await work(page);
	} finally {
		await page.close();
	}
}
