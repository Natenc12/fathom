import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { readLook, readState, restoredState, savedAfterStill, writeLook, writeState, type Rectangle } from "./window-state.ts";

const laptop: Rectangle = { x: 0, y: 0, width: 1512, height: 982 };
const external: Rectangle = { x: 1512, y: 0, width: 2560, height: 1440 };
const saved = { bounds: { x: 1700, y: 80, width: 1200, height: 800 }, maximized: false, fullScreen: false };

test("a window saved on a second display opens there while it is connected, and on the main display once it is unplugged", () => {
	const text = JSON.stringify(saved);
	assert.deepEqual(restoredState(text, [laptop, external]), saved);
	assert.equal(restoredState(text, [laptop]), undefined);
});

test("a window saved smaller than the window minimum, or from a damaged file, is not restored", () => {
	assert.equal(restoredState(JSON.stringify({ ...saved, bounds: { x: 0, y: 0, width: 500, height: 400 } }), [laptop]), undefined);
	assert.equal(restoredState("{not json", [laptop]), undefined);
	assert.equal(restoredState(undefined, [laptop]), undefined);
});

test("saved bounds and the maximised and full-screen flags come back from the file in the app's own folder", (t) => {
	const folder = scratchFolder(t, "window-state-");
	assert.equal(readState(path.join(folder, "none"), [laptop, external]), undefined);
	const state = { ...saved, maximized: true };
	writeState(path.join(folder, "app"), state);
	assert.deepEqual(readState(path.join(folder, "app"), [laptop, external]), state);
});

test("a chosen look is saved beside the window's place, survives the window moving, and is dropped when the Mac is followed again", (t) => {
	const folder = path.join(scratchFolder(t, "window-look-"), "app");
	assert.equal(readLook(folder), undefined);
	writeLook(folder, "dark");
	assert.equal(readLook(folder), "dark");
	writeState(folder, saved);
	assert.equal(readLook(folder), "dark");
	assert.deepEqual(readState(folder, [laptop, external]), saved);
	writeLook(folder, undefined);
	assert.equal(readLook(folder), undefined);
	assert.deepEqual(readState(folder, [laptop, external]), saved);
});

test("a look chosen before the window has ever been placed is kept", (t) => {
	const folder = path.join(scratchFolder(t, "window-look-"), "app");
	writeLook(folder, "light");
	assert.equal(readLook(folder), "light");
	assert.equal(readState(folder, [laptop]), undefined);
});

test("a burst of moves writes once, 500 ms after the last, and closing writes at once", () => {
	const pending = new Map<number, { run: () => void; at: number }>();
	let clock = 0;
	let next = 0;
	const timers = {
		set: (run: () => void, ms: number) => {
			pending.set(++next, { run, at: clock + ms });
			return next;
		},
		clear: (timer: unknown) => pending.delete(timer as number),
	};
	let writes = 0;
	const still = savedAfterStill(() => writes++, 500, timers);
	const advance = (to: number): void => {
		clock = to;
		for (const [id, timer] of [...pending]) {
			if (timer.at <= clock) {
				pending.delete(id);
				timer.run();
			}
		}
	};

	still.changed();
	advance(300);
	still.changed();
	advance(700);
	assert.equal(writes, 0);
	advance(800);
	assert.equal(writes, 1);
	still.changed();
	still.now();
	assert.equal(writes, 2);
	advance(5000);
	assert.equal(writes, 2);
});
