import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { scratchFolder } from "./scratch.ts";
import { browserMissing, chromePath } from "./window-browser/browser.ts";

const skip = browserMissing ? `Google Chrome is not installed at ${chromePath}` : false;
const run = promisify(execFile);
const browserHelper = pathToFileURL(path.join(import.meta.dirname, "window-browser", "browser.ts")).href;
const browserQuitLimitMs = 60_000;
const windowOpened = "window opened";

const openWindowAndStayAlive = [
	`const { openWindow } = await import(${JSON.stringify(browserHelper)});`,
	`await openWindow({ after() {} }, "set=small");`,
	`process.stdout.write(${JSON.stringify(`${windowOpened}\n`)});`,
	"setInterval(() => {}, 60_000);",
].join("\n");

interface ChromeProcess {
	pid: number;
	isBrowser: boolean;
}

async function processesNaming(profile: string): Promise<ChromeProcess[]> {
	const flag = `--user-data-dir=${profile}`;
	const { stdout } = await run("ps", ["-axww", "-o", "pid=,command="], { maxBuffer: 64 * 1024 * 1024 });
	return stdout
		.split("\n")
		.filter((line) => line.endsWith(flag) || line.includes(`${flag} `))
		.map((line) => ({ pid: Number.parseInt(line, 10), isBrowser: !line.includes(" --type=") }));
}

async function untilGone(profile: string, which: (each: ChromeProcess) => boolean, ms: number): Promise<ChromeProcess[]> {
	const until = Date.now() + ms;
	let left = (await processesNaming(profile)).filter(which);
	while (left.length > 0 && Date.now() < until) {
		await wait(100);
		left = (await processesNaming(profile)).filter(which);
	}
	return left;
}

function killOutright(pid: number): void {
	try {
		process.kill(pid, "SIGKILL");
	} catch (error) {
		if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
	}
}

test("a window's Chrome quits when the test process that opened it is killed before closing it", { skip }, async (t: TestContext) => {
	const temp = scratchFolder(t, "window-lifetime-");
	const opener = spawn(process.execPath, ["--input-type=module", "--eval", openWindowAndStayAlive], {
		env: { ...process.env, TMPDIR: temp },
		stdio: ["ignore", "pipe", "pipe"],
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
		assert.equal((await processesNaming(profile)).filter((each) => each.isBrowser).length, 1, "Chrome's browser process runs for the open window");
		opener.kill("SIGKILL");
		await exited;
		const outlived = await untilGone(profile, (each) => each.isBrowser, browserQuitLimitMs);
		assert.deepEqual(outlived, [], `Chrome's browser process outlived the killed test process that started it by ${String(browserQuitLimitMs / 1000)} seconds`);
	} finally {
		if (running()) opener.kill("SIGKILL");
		for (const profile of chromeProfiles()) {
			(await processesNaming(profile)).forEach(({ pid }) => {
				killOutright(pid);
			});
			await untilGone(profile, () => true, browserQuitLimitMs);
		}
	}
});
