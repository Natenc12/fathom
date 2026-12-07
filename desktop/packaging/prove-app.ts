import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { scratchFolder } from "../../checks/scratch.ts";
import { helperCommand, type HelperCommand } from "../main-helper.ts";
import { appName, builtApp, repositoryRoot } from "./layout.ts";

const app = process.env["GCT_BUILT_APP"] ?? builtApp;
const resources = path.join(app, "Contents", "Resources");
const executable = path.join(app, "Contents", "MacOS", appName);
const dockPath = "/usr/bin:/bin:/usr/sbin:/sbin";
const className = "Proof Class";
const longestWait = 30_000;
const slow = { timeout: 120_000 };

function bundledHelper(home: string): HelperCommand {
	return helperCommand({ packaged: true, resources, repositoryRoot, home });
}

function bundledPython(home: string, args: string[], input = ""): string {
	const how = bundledHelper(home);
	return execFileSync(how.command, args, {
		cwd: how.cwd,
		env: { HOME: home, PATH: dockPath, ...how.env },
		input,
		encoding: "utf8",
	});
}

function libraryWithOneClass(t: TestContext, home: string): string {
	const library = path.join(scratchFolder(t, "prove-app-library-"), "lib.sqlite3");
	const how = bundledHelper(home);
	const reply = JSON.parse(
		bundledPython(home, [...how.args, "--library", library], `${JSON.stringify({ id: 1, op: "add-class", name: className })}\n`),
	) as { ok?: unknown };
	assert.equal(reply.ok, true, JSON.stringify(reply));
	return library;
}

interface Page {
	type: string;
	url: string;
	webSocketDebuggerUrl?: string;
}

async function pageSocket(port: string): Promise<WebSocket> {
	const giveUpAt = Date.now() + longestWait;
	for (;;) {
		const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Page[];
		const page = pages.find((each) => each.type === "page" && each.url.startsWith("tutor:"));
		if (page?.webSocketDebuggerUrl !== undefined) {
			const socket = new WebSocket(page.webSocketDebuggerUrl);
			await once(socket, "open");
			return socket;
		}
		assert.ok(Date.now() < giveUpAt, `The window's page never appeared: ${JSON.stringify(pages)}`);
		await sleep(200);
	}
}

async function pageText(socket: WebSocket): Promise<string> {
	const id = Math.floor(Math.random() * 1e9);
	const replied = new Promise<string>((resolve) => {
		const listener = (event: MessageEvent): void => {
			const reply = JSON.parse(String(event.data)) as { id?: number; result?: { result?: { value?: unknown } } };
			if (reply.id === id) {
				socket.removeEventListener("message", listener);
				const value = reply.result?.result?.value;
				resolve(typeof value === "string" ? value : "");
			}
		};
		socket.addEventListener("message", listener);
	});
	socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: "document.body.innerText", returnByValue: true } }));
	return replied;
}

test("no file in the built app names the repo it was built from, so moving the repo cannot break it", () => {
	let found = "";
	try {
		found = execFileSync("grep", ["-rlF", "--exclude=*.pyc", repositoryRoot, app], { encoding: "utf8" });
	} catch (error) {
		assert.ok(error instanceof Error && "status" in error && error.status === 1, String(error));
	}
	assert.equal(found, "");
});

test("the app holds only the window's code that git tracks in desktop/, without tests or the build", () => {
	const appCode = path.join(resources, "app");
	const tracked = new Set(
		execFileSync("git", ["ls-files", "-z", "--", "desktop"], { cwd: repositoryRoot, encoding: "utf8" })
			.split("\0")
			.filter((file) => file !== "")
			.map((file) => path.relative("desktop", file)),
	);
	const shipped = readdirSync(appCode, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => path.relative(appCode, path.join(entry.parentPath, entry.name)))
		.filter((file) => file !== "package.json");

	const unwanted = shipped.filter(
		(file) => !tracked.has(file) || /\.(spec|test)\.ts$/.test(file) || file.startsWith(`packaging${path.sep}`),
	);

	assert.deepEqual(unwanted, []);
	assert.ok(shipped.includes("main.ts"), JSON.stringify(shipped));
});

test("the app's own Python loads and runs the search model the app carries", slow, (t) => {
	const home = scratchFolder(t, "prove-app-home-");

	const shape = bundledPython(home, [
		"-I",
		"-B",
		"-c",
		"from gct.search.model import load; print(load().embed(['What is base flow?']).shape)",
	]);

	assert.equal(shape.trim(), "(1, 384)");
});

test("opened with only the Dock's PATH and no uv, the built app lists a class", slow, async (t) => {
	const home = scratchFolder(t, "prove-app-home-");
	const library = libraryWithOneClass(t, home);
	const running = spawn(
		executable,
		[`--user-data-dir=${scratchFolder(t, "prove-app-user-data-")}`, "--remote-debugging-port=0"],
		{
			cwd: "/",
			env: { HOME: home, PATH: dockPath, GCT_LIBRARY: library, GCT_PROVIDERS: "standin" },
			stdio: ["ignore", "inherit", "pipe"],
		},
	);
	const exited = once(running, "exit");
	t.after(async () => {
		if (running.exitCode === null && running.signalCode === null) {
			running.kill("SIGTERM");
			await exited;
		}
	});
	const port = await new Promise<string>((resolve, reject) => {
		let seen = "";
		running.stderr.on("data", (chunk: Buffer) => {
			process.stderr.write(chunk);
			seen += chunk.toString();
			const found = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(seen);
			if (found?.[1] !== undefined) {
				resolve(found[1]);
			}
		});
		running.on("exit", () => {
			reject(new Error(`The app exited before it showed a window:\n${seen}`));
		});
	});
	const socket = await pageSocket(port);
	t.after(() => {
		socket.close();
	});

	const giveUpAt = Date.now() + longestWait;
	let text = await pageText(socket);
	while (!text.includes(className) && Date.now() < giveUpAt) {
		await sleep(200);
		text = await pageText(socket);
	}

	assert.ok(text.includes(className), text);
});
