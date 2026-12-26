import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { scratchFolder } from "./scratch.ts";
import { browserMissing, chromePath, killOutright, processesNamingProfile, processesNamingProfileAfter } from "./window-browser/browser.ts";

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
