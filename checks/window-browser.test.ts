import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { scratchFolder } from "./scratch.ts";
import { browserMissing, chromePath, killOutright, processesNamingProfile, openWindowIn, processesNamingProfileAfter, startBrowser, type Browser, type ChromeStart, type WindowPage } from "./window-browser/browser.ts";
import { firstWindowOf, runningChromes, withWindow } from "./window-browser/one-chrome.ts";

const skip = browserMissing ? `Google Chrome is not installed at ${chromePath}` : false;
const browserHelper = pathToFileURL(path.join(import.meta.dirname, "window-browser", "browser.ts")).href;
const browserQuitLimitMs = 60_000;
const profileRemovalLimitMs = 2 * browserQuitLimitMs;
const stayGoneMs = 5_000;
const nameShortEnoughForChromesSocketOnLinux = "life-";
const windowOpened = "window opened";

const openWindowUntilStdinCloses = (start?: ChromeStart): string => [
	'process.stdin.on("end", () => process.exit()).resume();',
	`const { openWindow } = await import(${JSON.stringify(browserHelper)});`,
	`await openWindow({ after() {} }, "set=small", undefined, undefined, ${JSON.stringify(start)});`,
	`process.stdout.write(${JSON.stringify(`${windowOpened}\n`)});`,
].join("\n");

async function killTheTestProcessThatOpenedAWindow(t: TestContext, afterTheKill: (profile: string, output: string) => Promise<void>, start?: ChromeStart): Promise<void> {
	const temp = scratchFolder(t, nameShortEnoughForChromesSocketOnLinux);
	const opener = spawn(process.execPath, ["--input-type=module", "--eval", openWindowUntilStdinCloses(start)], {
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
		await afterTheKill(profile, output);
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

async function itsChromeQuits(profile: string): Promise<void> {
	const outlived = await processesNamingProfileAfter(profile, browserQuitLimitMs, (each) => each.isBrowser);
	assert.deepEqual(outlived, [], `Chrome's browser process outlived the killed test process that started it by ${String(browserQuitLimitMs / 1000)} seconds`);
}

test("a window's Chrome quits when the test process that opened it is killed before closing it", { skip }, (t: TestContext) =>
	killTheTestProcessThatOpenedAWindow(t, itsChromeQuits),
);

type SilentFrom = "the connection" | "its first page";
const hangingChrome = (silentFrom: SilentFrom): string => `
	const { createHash } = require("node:crypto");
	const { writeFileSync } = require("node:fs");
	const { createServer } = require("node:http");
	const { Socket } = require("node:net");
	new Socket({ fd: 3 }).on("end", () => process.exit()).resume();
	const at = (name) => "ws://127.0.0.1:" + server.address().port + "/devtools/" + name;
	const server = createServer((_, response) => { response.end(JSON.stringify([{ type: "page", webSocketDebuggerUrl: at("page/made-up") }])); });
	server.on("upgrade", ({ headers }, socket) => {
		if (${String(silentFrom === "the connection")}) return;
		const accepted = createHash("sha1").update(headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
		socket.write(["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Accept: " + accepted, "", ""].join("\\r\\n"));
	});
	server.listen(0, "127.0.0.1", () => {
		writeFileSync("DevToolsActivePort", "");
		setTimeout(() => { writeFileSync("DevToolsActivePort", server.address().port + "\\n/devtools/browser/made-up"); }, 300);
	});
`;

function madeUpChrome(t: TestContext, hangs: "once" | "always", silentFrom: SilentFrom): { program: string; hung: string } {
	const folder = scratchFolder(t, "made-up-chrome-");
	const program = path.join(folder, "chrome");
	const script = path.join(folder, "hangs.cjs");
	const hung = path.join(folder, "hung");
	writeFileSync(script, hangingChrome(silentFrom));
	const hang = `echo "$$" >> '${hung}'; echo "made-up trouble" >&2; exec '${process.execPath}' '${script}' "$@"`;
	writeFileSync(program, `#!/bin/sh\n${hangs === "always" ? hang : `[ -e '${hung}' ] || { ${hang}; }\nexec '${chromePath}' "$@"`}\n`, { mode: 0o755 });
	return { program, hung };
}

const isRunning = (pid: number): boolean => {
	try {
		return process.kill(pid, 0);
	} catch {
		return false;
	}
};
const pidsIn = (hung: string): number[] => readFileSync(hung, "utf8").trim().split("\n").map(Number);

test("a Chrome whose first page never answers is ended and a fresh one opens the window, which also quits when the test process is killed", { skip }, async (t: TestContext) => {
	const { program, hung } = madeUpChrome(t, "once", "its first page");
	await killTheTestProcessThatOpenedAWindow(
		t,
		async (profile, output) => {
			assert.match(output, /Start 1 of 3: Chrome did not answer within 3 seconds of its start\. It wrote:\nmade-up trouble/);
			assert.deepEqual(pidsIn(hung).filter(isRunning), [], "the one that hung is gone");
			await itsChromeQuits(profile);
		},
		{ program, patienceMs: [3_000, 20_000, 60_000] },
	);
});

test("when no Chrome answers, the failure gives each start and what it wrote, and nothing is left running", async (t: TestContext) => {
	const { program, hung } = madeUpChrome(t, "always", "the connection");
	await assert.rejects(startBrowser(t, undefined, undefined, { program, patienceMs: [3_000, 3_000] }), /Chrome did not start\.\nStart 1 of 2: [^]*made-up trouble\nStart 2 of 2: [^]*made-up trouble/);
	const pids = pidsIn(hung);
	assert.equal(pids.length, 2);
	assert.deepEqual(pids.filter(isRunning), []);
});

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

test("a press fails, and names what it is under, when something lies over the control for seconds", { skip }, (t: TestContext) =>
	withWindow(t, "set=small", async (page) => {
		await putAButtonInTheWindow(page);
		await page.evaluate(`${coverTheWindow("div")}; setTimeout(() => { document.getElementById("arrived-late").remove(); }, 10_000)`);
		await assert.rejects(page.click(button), /covered by <div id="arrived-late"/);
		assert.equal(await page.evaluate<string | undefined>(`${button}.dataset.clicked`), undefined);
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

test("a fresh Chrome whose first window hangs while it opens is ended and another is started, once; a window that fails is not tried again", { skip }, async (t: TestContext) => {
	const patienceMs = 5_000;
	const started: Browser[] = [];
	const start = async (): Promise<Browser> => {
		assert.ok(started.length < 5, "a second window that hangs gets no third Chrome");
		const browser = await startBrowser(t);
		started.push(browser);
		return browser;
	};
	const open = (browser: Browser): ReturnType<typeof openWindowIn> => openWindowIn(browser, "set=small");
	const hang = async (browser: Browser): ReturnType<typeof openWindowIn> => {
		const page = await open(browser);
		try {
			await page.evaluate("(() => { for (;;); })()");
			return page;
		} finally {
			await page.close().catch(() => undefined);
		}
	};
	const untilStarted = async (chromes: number): Promise<void> => {
		while (started.length < chromes) await wait(100);
	};
	try {
		const page = await firstWindowOf(start, (browser) => started.length === 1 ? hang(browser) : open(browser), patienceMs);
		assert.equal(await page.evaluate<number>("1 + 1"), 2);
		await page.close();
		assert.deepEqual(started.map((each) => each.hasQuit()), [true, false], "the one that hung is gone, and one other was started");

		await assert.rejects(firstWindowOf(start, () => Promise.reject(new Error("the window is broken"))), /the window is broken/);
		assert.equal(started.length, 3, "a window that fails gets no second Chrome");

		const hungAgain = firstWindowOf(start, hang, patienceMs);
		const failed = assert.rejects(hungAgain, /Chrome closed the debugging connection/);
		await untilStarted(5);
		await wait(patienceMs + 3_000);
		await started[4]?.stop();
		await failed;
	} finally {
		await Promise.all(started.map((each) => each.stop()));
	}
});

test("windows opened one after another carry nothing over to the next", { skip }, async (t: TestContext) => {
	const kept = `JSON.stringify([
		Object.keys(localStorage).filter((key) => key.startsWith("left-")), Object.keys(sessionStorage).filter((key) => key.startsWith("left-")), document.cookie,
		matchMedia("(prefers-color-scheme: dark)").matches, matchMedia("(prefers-reduced-motion: reduce)").matches,
		innerWidth, innerHeight, devicePixelRatio, visualViewport.scale, document.visibilityState, document.hasFocus(), window.leftHere ?? null,
	])`;
	const before = await withWindow(t, "set=small", async (page) => {
		const fresh = await page.evaluate<string>(kept);
		await page.evaluate(`localStorage.setItem("left-1", "x"), sessionStorage.setItem("left-2", "x"), (document.cookie = "left=x"), (window.leftHere = true)`);
		await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "reduce" }] });
		await page.send("Emulation.setDeviceMetricsOverride", { width: 700, height: 500, deviceScaleFactor: 1, mobile: false });
		await page.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
		assert.notEqual(await page.evaluate<string>(kept), fresh, "the first window was changed");
		return fresh;
	});
	assert.equal(await withWindow(t, "set=small", (page) => page.evaluate<string>(kept)), before);
});

test("a check whose Chrome crashes fails by itself, and the next one gets a Chrome of its own", { skip }, async (t: TestContext) => {
	const first = await withWindow(t, "set=small", () => Promise.resolve(runningChromes()));
	assert.equal(first.length, 1);
	assert.deepEqual(await withWindow(t, "set=small", () => Promise.resolve(runningChromes())), first, "windows share one Chrome");
	await assert.rejects(
		withWindow(t, "set=small", async (page) => {
			assert.ok(first[0] !== undefined);
			killOutright({ pid: first[0], isBrowser: true });
			await page.evaluate("new Promise(() => {})");
		}),
		/Chrome closed the debugging connection/,
	);
	const next = await withWindow(t, "set=small", () => Promise.resolve(runningChromes()));
	assert.equal(next.length, 1);
	assert.notDeepEqual(next, first);
});

test("a check whose window hangs fails by itself, and the next one still opens", { skip }, async (t: TestContext) => {
	await assert.rejects(
		withWindow(t, "set=small", async (page) => {
			void page.evaluate("(() => { for (;;); })()").catch(() => undefined);
			await page.wait(200);
			throw new Error("this check gave up");
		}),
		/this check gave up/,
	);
	assert.equal(await withWindow(t, "set=small", (page) => page.evaluate<number>("1 + 1")), 2);
});
