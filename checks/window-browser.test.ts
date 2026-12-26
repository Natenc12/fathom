import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { scratchFolder } from "./scratch.ts";
import { browserMissing, chromePath, killOutright, processesNamingProfile, processesNamingProfileAfter, withWindow, type WindowPage } from "./window-browser/browser.ts";

const skip = browserMissing ? `Google Chrome is not installed at ${chromePath}` : false;
const browserHelper = pathToFileURL(path.join(import.meta.dirname, "window-browser", "browser.ts")).href;
const browserQuitLimitMs = 60_000;
const profileRemovalLimitMs = 2 * browserQuitLimitMs;
const stayGoneMs = 5_000;
const nameShortEnoughForChromesSocketOnLinux = "life-";
const windowOpened = "window opened";

const openWindowUntilStdinCloses = [
	'process.stdin.on("end", () => process.exit()).resume();',
	`const { openWindow } = await import(${JSON.stringify(browserHelper)});`,
	`await openWindow({ after() {} }, "set=small");`,
	`process.stdout.write(${JSON.stringify(`${windowOpened}\n`)});`,
].join("\n");

async function killTheTestProcessThatOpenedAWindow(t: TestContext, afterTheKill: (profile: string) => Promise<void>): Promise<void> {
	const temp = scratchFolder(t, nameShortEnoughForChromesSocketOnLinux);
	const opener = spawn(process.execPath, ["--input-type=module", "--eval", openWindowUntilStdinCloses], {
		env: { ...process.env, TMPDIR: temp },
		stdio: ["pipe", "pipe", "pipe"],
	});
	let output = "";
	const collect = (chunk: Buffer): void => {
		output += chunk.toString();
	};
	opener.stdout.on("data", collect);
	opener.stderr.on("data", collect);
	const exited = new Promise<void>((done) => {
		opener.once("exit", () => {
			done();
		});
	});
	const running = (): boolean => opener.exitCode === null && opener.signalCode === null;
	const chromeProfiles = (): string[] => readdirSync(temp).filter((name) => name.startsWith("window-chrome-")).map((name) => path.join(temp, name));
	try {
		while (!output.includes(windowOpened) && running()) {
			await Promise.race([exited, wait(100)]);
		}
		assert.ok(output.includes(windowOpened), `the test process could not open a window:\n${output}`);
		const [profile] = chromeProfiles();
		assert.ok(profile !== undefined, "the window's Chrome profile is in the test process's temp folder");
		assert.equal((await processesNamingProfile(profile)).filter((each) => each.isBrowser).length, 1, "Chrome's browser process runs for the open window");
		opener.kill("SIGKILL");
		await exited;
		await afterTheKill(profile);
	} finally {
		if (running()) opener.kill("SIGKILL");
		for (const profile of chromeProfiles()) {
			(await processesNamingProfile(profile)).forEach(killOutright);
			await processesNamingProfileAfter(profile, browserQuitLimitMs);
			await goneWithin(profile, profileRemovalLimitMs);
		}
	}
}

async function goneWithin(folder: string, ms: number): Promise<boolean> {
	const until = Date.now() + ms;
	while (existsSync(folder) && Date.now() < until) {
		await wait(100);
	}
	return !existsSync(folder);
}

test("a window's Chrome quits when the test process that opened it is killed before closing it", { skip }, (t: TestContext) =>
	killTheTestProcessThatOpenedAWindow(t, async (profile) => {
		const outlived = await processesNamingProfileAfter(profile, browserQuitLimitMs, (each) => each.isBrowser);
		assert.deepEqual(outlived, [], `Chrome's browser process outlived the killed test process that started it by ${String(browserQuitLimitMs / 1000)} seconds`);
	}),
);

test("a window's Chrome profile folder is removed once the test process that opened it is killed and its Chrome has quit", { skip }, (t: TestContext) =>
	killTheTestProcessThatOpenedAWindow(t, async (profile) => {
		assert.ok(await goneWithin(profile, profileRemovalLimitMs), `the killed test process's Chrome profile ${profile} was still there ${String(profileRemovalLimitMs / 1000)} seconds after the kill`);
		assert.deepEqual(await processesNamingProfile(profile), [], "Chrome processes still named the profile when its folder was removed, so they can write it back");
		await wait(stayGoneMs);
		assert.equal(existsSync(profile), false, `the removed profile folder came back within ${String(stayGoneMs / 1000)} seconds`);
	}),
);

const putAButtonInTheWindow = (page: WindowPage): Promise<void> =>
	page.evaluate(`(() => {
		const button = document.createElement("button");
		button.id = "pressed";
		button.style.cssText = "position: fixed; z-index: 9; top: 200px; left: 100px; width: 40px; height: 40px";
		button.addEventListener("click", () => { button.dataset.clicked = "yes"; });
		document.body.append(button);
	})()`);
const button = "document.getElementById('pressed')";

const asSlowAsABusyMachineBeforeThePress = `addEventListener("mousemove", () => { const until = performance.now() + 600; while (performance.now() < until); }, { once: true })`;

test("a press waits for a control that stands still at the start of a slide and moves later", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await putAButtonInTheWindow(page);
		await page.evaluate(`void ${button}.animate([{ left: "100px" }, { left: "100px", offset: 0.5 }, { left: "400px" }], { duration: 1000, fill: "forwards" })`);
		await page.evaluate(asSlowAsABusyMachineBeforeThePress);
		await page.click(button);
		assert.equal(await page.evaluate<string | undefined>(`${button}.dataset.clicked`), "yes");
	}),
);

const coverTheWindow = (kind: "div" | "button"): string => `(() => { const cover = document.createElement("${kind}"); cover.id = "arrived-late"; cover.disabled = true; cover.style.cssText = "position: fixed; z-index: 10; inset: 0"; document.body.append(cover); })()`;

test("a press waits until what covers a control is gone", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await putAButtonInTheWindow(page);
		await page.evaluate(`${coverTheWindow("div")}; setTimeout(() => { document.getElementById("arrived-late").remove(); }, 500)`);
		await page.click(button);
		assert.equal(await page.evaluate<string | undefined>(`${button}.dataset.clicked`), "yes");
	}),
);

for (const [cover, named] of [["div", "something else"], ["button", "a disabled button"]] as const) {
	test(`a press that lands on ${named} fails, names what it hit, and leaves the next press alone`, { skip }, (t: TestContext) =>
		withWindow(t, "set=small", async (page) => {
			await putAButtonInTheWindow(page);
			await page.evaluate(`addEventListener("mousemove", () => ${coverTheWindow(cover)}, { once: true })`);
			await assert.rejects(page.click(button), new RegExp(`landed on <${cover} id="arrived-late"`));
			assert.equal(await page.evaluate<string | undefined>(`${button}.dataset.clicked`), undefined);
			await page.evaluate("document.getElementById('arrived-late').remove()");
			await page.click(button);
			assert.equal(await page.evaluate<string | undefined>(`${button}.dataset.clicked`), "yes");
		}),
	);
}

test("a press on a control that goes away while it is waited for fails at once", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await putAButtonInTheWindow(page);
		await page.evaluate(`${coverTheWindow("div")}; setTimeout(() => { ${button}.remove(); }, 300)`);
		await assert.rejects(page.click(`${button}.closest("button")`), /null/);
	}),
);
