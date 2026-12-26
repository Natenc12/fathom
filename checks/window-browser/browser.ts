import { execFile, spawn, type ChildProcess, type ChildProcessByStdio } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { Writable } from "node:stream";
import type { TestContext } from "node:test";
import { promisify } from "node:util";
import { scratchFolder } from "../scratch.ts";

const onMac = process.platform === "darwin";
export const chromePath = onMac ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/google-chrome";
export const browserMissing = !existsSync(chromePath);

if (browserMissing && process.env["FATHOM_REQUIRE_BROWSER"] === "1") {
	throw new Error(`Google Chrome is missing at ${chromePath}; the window checks cannot run, and this job requires them.`);
}

const rendererFolder = path.resolve(import.meta.dirname, "../../desktop/renderer");
const bridgeFile = path.join(import.meta.dirname, "bridge.ts");
const profileRemoverFile = path.join(import.meta.dirname, "profile-remover.ts");
const chromeCeilingMs = 60_000;
const updateCeilingMs = 20_000;
const helperGraceMs = 5_000;
const orphanedBrowserLimitMs = 10 * 60_000;
const removerPollMs = 500;
const processListLimitBytes = 64 * 1024 * 1024;
const pageScript = '<script type="module" src="page.ts"></script>';
const keepThePageShownWhileTheDisplaySleeps = "--disable-backgrounding-occluded-windows";
const run = promisify(execFile);

type Send = (method: string, params?: Record<string, unknown>) => Promise<unknown>;
interface Reply {
	id?: number;
	result?: unknown;
	error?: { message: string };
}

export interface WindowPage {
	evaluate<T>(expression: string): Promise<T>;
	click(selector: string): Promise<void>;
	pressAt(x: number, y: number, clickCount?: number): Promise<void>;
	centreOf(selector: string): Promise<{ x: number; y: number }>;
	type(text: string): Promise<void>;
	key(name: string, code: string, keyCode: number, modifiers?: number): Promise<void>;
	tick(): Promise<number>;
	wait(ms: number): Promise<void>;
	waitUntil(expression: string, ms?: number): Promise<boolean>;
	waitFor(expression: string, ms?: number): Promise<void>;
	send: Send;
}

function serveRenderer(): Promise<{ origin: string; close: () => void }> {
	const bridge = stripTypeScriptTypes(readFileSync(bridgeFile, "utf8"));
	const server: Server = createServer((request, response) => {
		const url = new URL(request.url ?? "/", "http://127.0.0.1");
		const name = url.pathname === "/" ? "/index.html" : url.pathname;
		if (name === "/bridge.js") {
			response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(bridge);
			return;
		}
		const file = path.join(rendererFolder, name);
		if (!file.startsWith(rendererFolder + path.sep) || !existsSync(file)) {
			response.writeHead(404).end("missing");
			return;
		}
		const source = readFileSync(file, "utf8");
		if (name.endsWith(".ts")) {
			response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(stripTypeScriptTypes(source));
			return;
		}
		if (name.endsWith(".html")) {
			if (!source.includes(pageScript)) {
				throw new Error("index.html no longer loads page.ts where the stand-in bridge is injected");
			}
			response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(source.replace(pageScript, `<script type="module" src="bridge.js"></script>\n\t\t${pageScript}`));
			return;
		}
		response.writeHead(200, { "content-type": name.endsWith(".css") ? "text/css; charset=utf-8" : "application/octet-stream" }).end(source);
	});
	return new Promise((done) => {
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			const port = typeof address === "object" && address !== null ? address.port : 0;
			done({ origin: `http://127.0.0.1:${String(port)}`, close: () => server.close() });
		});
	});
}

export interface ChromeProcess {
	pid: number;
	isBrowser: boolean;
}

export async function processesNamingProfile(profile: string): Promise<ChromeProcess[]> {
	const flag = `--user-data-dir=${profile}`;
	const { stdout } = await run("ps", ["-axww", "-o", "pid=,command="], { maxBuffer: processListLimitBytes });
	return stdout
		.split("\n")
		.filter((line) => line.endsWith(flag) || line.includes(`${flag} `))
		.map((line) => ({ pid: Number.parseInt(line, 10), isBrowser: !line.includes(" --type=") }));
}

export async function processesNamingProfileAfter(profile: string, ms: number, counted: (each: ChromeProcess) => boolean = () => true, pollMs = 50): Promise<ChromeProcess[]> {
	const until = Date.now() + ms;
	let left = (await processesNamingProfile(profile)).filter(counted);
	while (left.length > 0 && Date.now() < until) {
		await wait(pollMs);
		left = (await processesNamingProfile(profile)).filter(counted);
	}
	return left;
}

export function killOutright({ pid }: ChromeProcess): void {
	try {
		process.kill(pid, "SIGKILL");
	} catch (error) {
		if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
	}
}

async function untilNoChromeHelperWritesToProfile(profile: string): Promise<void> {
	(await processesNamingProfileAfter(profile, helperGraceMs)).forEach(killOutright);
	const unkilled = await processesNamingProfileAfter(profile, helperGraceMs);
	if (unkilled.length > 0) {
		throw new Error(`Chrome processes ${unkilled.map(({ pid }) => pid).join(", ")} still use ${profile} after a kill`);
	}
}

function removeProfile(profile: string): void {
	rmSync(profile, { recursive: true, force: true });
}

export async function removeProfileOnceItsChromeHasQuit(profile: string): Promise<void> {
	const browsers = await processesNamingProfileAfter(profile, orphanedBrowserLimitMs, (each) => each.isBrowser, removerPollMs);
	if (browsers.length > 0) {
		throw new Error(`Chrome's browser process ${browsers.map(({ pid }) => pid).join(", ")} still uses ${profile} ${String(orphanedBrowserLimitMs / 60_000)} minutes after its test process ended, so the profile stays`);
	}
	await untilNoChromeHelperWritesToProfile(profile);
	removeProfile(profile);
}

async function removeProfileOnceThisProcessEnds(profile: string): Promise<ChildProcessByStdio<Writable, null, null>> {
	const remover = spawn(process.execPath, [profileRemoverFile, profile], { detached: true, stdio: ["pipe", "ignore", "ignore"] });
	await once(remover, "spawn");
	remover.unref();
	return remover;
}

const standsStill = (selector: string): string =>
	`new Promise((still, never) => {
		const until = performance.now() + ${String(updateCeilingMs)};
		let last;
		const look = () => {
			const box = JSON.stringify(${selector}?.getBoundingClientRect());
			if (box === last && !document.getAnimations().some((each) => each.pending)) return still();
			if (performance.now() > until) return never(new Error("it keeps moving"));
			last = box;
			requestAnimationFrame(() => requestAnimationFrame(look));
		};
		look();
	})`;

const readyForAPress = (selector: string): string =>
	`new Promise((ready, never) => {
		const until = performance.now() + ${String(updateCeilingMs)};
		const moves = (animation, target) => {
			const moved = animation.effect?.target;
			return animation.playState === "running" && animation.effect.getComputedTiming().endTime !== Infinity && moved instanceof Element && (moved.contains(target) || target.contains(moved));
		};
		const look = () => {
			try {
				lookOnce();
			} catch (error) {
				never(error);
			}
		};
		const lookOnce = () => {
			const target = ${selector};
			target?.scrollIntoView({ block: "nearest" });
			const { left, top, width, height } = target?.getBoundingClientRect() ?? {};
			const onTop = target && document.elementFromPoint(left + width / 2, top + height / 2);
			if (onTop && target.contains(onTop) && !document.getAnimations().some((each) => moves(each, target))) return ready();
			if (performance.now() > until) return never(new Error(target ? "it is moving, or covered by " + (onTop?.outerHTML.slice(0, 120) ?? "nothing: it is off screen") : "it is not in the window"));
			requestAnimationFrame(look);
		};
		look();
	})`;

const noteWhereThePressLands = (selector: string): string =>
	`(() => {
		window.__pressLandedElsewhere = "nothing in the window";
		addEventListener("pointerdown", ({ target }) => {
			window.__pressLandedElsewhere = (${selector})?.contains(target) ? null : target.outerHTML.slice(0, 120);
		}, { capture: true, once: true });
	})()`;

function driveWith(send: Send): WindowPage {
	const evaluate = async <T>(expression: string): Promise<T> => {
		const result = (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })) as { exceptionDetails?: { text: string; exception?: { description?: string } }; result: { value: T } };
		if (result.exceptionDetails !== undefined) {
			throw new Error(`evaluate failed: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}\n${expression}`);
		}
		return result.result.value;
	};
	const page: WindowPage = {
		evaluate,
		send,
		wait: (ms) => wait(ms),
		async waitUntil(expression, ms = updateCeilingMs) {
			const until = Date.now() + ms;
			while (Date.now() < until) {
				if (await evaluate<boolean>(`Boolean(${expression})`)) return true;
				await wait(50);
			}
			return false;
		},
		async waitFor(expression, ms) {
			if (!(await page.waitUntil(expression, ms))) throw new Error(`timed out waiting for ${expression}`);
		},
		async centreOf(selector) {
			await evaluate(standsStill(selector));
			const box = await evaluate<{ x: number; y: number } | null>(`(() => { const e = ${selector}; if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
			if (box === null) throw new Error(`no element for ${selector}`);
			return box;
		},
		async pressAt(x, y, clickCount = 1) {
			await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
			await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount });
			await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount });
			await wait(150);
		},
		async click(selector) {
			await evaluate(readyForAPress(selector));
			const { x, y } = await page.centreOf(selector);
			await evaluate(noteWhereThePressLands(selector));
			await page.pressAt(x, y);
			const landedElsewhere = await evaluate<string | null>("window.__pressLandedElsewhere");
			if (landedElsewhere !== null) throw new Error(`the press on ${selector} landed on ${landedElsewhere}`);
		},
		async type(text) {
			await send("Input.insertText", { text });
			await wait(50);
		},
		async key(name, code, keyCode, modifiers = 0) {
			await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: name, code, windowsVirtualKeyCode: keyCode, modifiers });
			await send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code, windowsVirtualKeyCode: keyCode, modifiers });
			await wait(100);
		},
		async tick() {
			return evaluate<number>("(() => { const t0 = performance.now(); __harness.tick(); return performance.now() - t0; })()");
		},
	};
	return page;
}

function startChromeThatQuitsWithThisProcess(chromeArguments: string[], folder: string): ChildProcess {
	return spawn(chromePath, ["--remote-debugging-pipe", ...chromeArguments], { cwd: folder, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
}

export type ScrollBars = "always" | "when-scrolling";

export const hideEveryScrollBarAsTheMacDoesWhenAMouseIsRemoved = `(() => { const style = document.createElement("style"); style.id = "no-scroll-bars"; style.textContent = "* { scrollbar-width: none; }"; (document.head ?? document.documentElement).append(style); })()`;

const showScrollBars: Record<ScrollBars, string> = { always: "Always", "when-scrolling": "WhenScrolling" };

function firstPageSettingScrollBars(profile: string, scrollBars: ScrollBars | undefined): string[] {
	if (scrollBars === undefined || !onMac) {
		return ["about:blank"];
	}
	const setting = showScrollBars[scrollBars];
	const emptyLocalPageNamedLikeTheSetting = path.join(profile, setting);
	writeFileSync(emptyLocalPageNamedLikeTheSetting, "");
	return ["-AppleShowScrollBars", setting];
}

export async function openWindow(t: Pick<TestContext, "after">, query: string, size = { width: 1280, height: 800 }, scrollBars?: ScrollBars): Promise<WindowPage & { close: () => Promise<void> }> {
	const profile = scratchFolder(t, "window-chrome-");
	const remover = await removeProfileOnceThisProcessEnds(profile);
	const served = await serveRenderer();
	const chrome = startChromeThatQuitsWithThisProcess(
		["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", keepThePageShownWhileTheDisplaySleeps, `--window-size=${String(size.width)},${String(size.height)}`, ...firstPageSettingScrollBars(profile, scrollBars)],
		profile,
	);
	const exited = new Promise<void>((done) => {
		chrome.once("exit", () => {
			done();
		});
	});
	const stopBrowser = async (): Promise<void> => {
		try {
			chrome.kill("SIGTERM");
			await Promise.race([exited, wait(3000)]);
			if (chrome.exitCode === null) chrome.kill("SIGKILL");
			served.close();
			await untilNoChromeHelperWritesToProfile(profile);
			removeProfile(profile);
		} finally {
			remover.stdin.destroy();
		}
	};
	let socket: WebSocket | undefined;
	const pendingReplies = new Map<number, (message: Reply) => void>();
	const settle = (message: Reply): void => {
		const pending = pendingReplies.get(message.id ?? -1);
		pendingReplies.delete(message.id ?? -1);
		pending?.(message);
	};
	try {
		const portFile = path.join(profile, "DevToolsActivePort");
		const startedBy = Date.now() + chromeCeilingMs;
		while (!existsSync(portFile) && Date.now() < startedBy) await wait(50);
		const [port = ""] = readFileSync(portFile, "utf8").split("\n");
		const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
		const target = targets.find((each) => each.type === "page");
		if (target === undefined) {
			throw new Error("Chrome opened no page to drive");
		}
		const connected = new WebSocket(target.webSocketDebuggerUrl);
		socket = connected;
		await new Promise((done, fail) => {
			const timer = setTimeout(() => {
				fail(new Error(`Chrome did not accept the debugging connection within ${String(chromeCeilingMs / 1000)} seconds`));
			}, chromeCeilingMs);
			connected.addEventListener("open", () => {
				clearTimeout(timer);
				done(undefined);
			});
			connected.addEventListener("error", () => {
				clearTimeout(timer);
				fail(new Error("the debugging connection to Chrome failed"));
			});
		});
		connected.addEventListener("message", (event) => {
			const message = JSON.parse(String(event.data)) as Reply;
			settle(message);
		});
		connected.addEventListener("close", () => {
			for (const [id] of pendingReplies) {
				settle({ id, error: { message: "Chrome closed the debugging connection" } });
			}
		});
		let nextId = 0;
		const send: Send = (method, params = {}) =>
			new Promise((done, fail) => {
				const id = ++nextId;
				const timer = setTimeout(() => {
					settle({ id, error: { message: `no answer within ${String(chromeCeilingMs / 1000)} seconds` } });
				}, chromeCeilingMs);
				pendingReplies.set(id, (message) => {
					clearTimeout(timer);
					if (message.error !== undefined) {
						fail(new Error(`${method}: ${message.error.message}`));
						return;
					}
					done(message.result);
				});
				connected.send(JSON.stringify({ id, method, params }));
			});

		await send("Runtime.enable");
		await send("Page.enable");
		await send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: 2, mobile: false });
		await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "no-preference" }] });
		if (scrollBars === "when-scrolling" && !onMac) {
			await send("Page.addScriptToEvaluateOnNewDocument", { source: `document.addEventListener("readystatechange", () => ${hideEveryScrollBarAsTheMacDoesWhenAMouseIsRemoved}, { once: true })` });
		}
		await send("Page.navigate", { url: `${served.origin}/?${query}` });
		const page = driveWith(send);
		await page.waitFor("document.getElementById('app')?.children.length > 0", chromeCeilingMs);
		await wait(300);
		return {
			...page,
			close: async () => {
				connected.close();
				await stopBrowser();
			},
		};
	} catch (error) {
		socket?.close();
		try {
			await stopBrowser();
		} catch (stopError) {
			const startFailure = error instanceof Error ? error.message : "Chrome did not start";
			throw new AggregateError([error, stopError], `${startFailure}, and stopping Chrome afterwards failed too`, { cause: stopError });
		}
		throw error;
	}
}

export async function withWindow<T>(t: Pick<TestContext, "after">, query: string, work: (page: WindowPage) => Promise<T>, size?: { width: number; height: number }, scrollBars?: ScrollBars): Promise<T> {
	const page = await openWindow(t, query, size, scrollBars);
	try {
		return await work(page);
	} finally {
		await page.close();
	}
}
