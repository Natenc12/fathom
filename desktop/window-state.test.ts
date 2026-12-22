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

test("a window saved larger than the display it opens on is made to fit that display, and stays maximised or full screen", () => {
	const state = { ...saved, maximized: true, fullScreen: true };
	const opened = (bounds: Rectangle, displays: Rectangle[]): unknown => restoredState(JSON.stringify({ ...state, bounds }), displays);
	const area = { x: 0, y: 38, width: 1512, height: 944 };
	assert.deepEqual(opened({ x: 100, y: 60, width: 2300, height: 1300 }, [area]), { ...state, bounds: area });
	assert.deepEqual(opened({ x: 900, y: 500, width: 1600, height: 800 }, [area]), { ...state, bounds: { x: 0, y: 182, width: 1512, height: 800 } });
	assert.deepEqual(opened({ x: 900, y: 200, width: 1100, height: 1300 }, [area]), { ...state, bounds: { x: 412, y: 38, width: 1100, height: 944 } });
	assert.deepEqual(opened({ x: 1000, y: 60, width: 2600, height: 1000 }, [laptop, external]), { ...state, bounds: { x: 1512, y: 60, width: 2560, height: 1000 } });
	const above = { ...external, x: 0, y: -1440 };
	assert.deepEqual(opened({ x: 100, y: 60, width: 1600, height: 800 }, [above, external, laptop]), { ...state, bounds: { x: 0, y: 60, width: 1512, height: 800 } });
});

test("a window that fits its display keeps its place, even partly off an edge or across two displays", () => {
	const opened = (bounds: Rectangle, displays: Rectangle[]): unknown => restoredState(JSON.stringify({ ...saved, bounds }), displays)?.bounds;
	const offTheEdge = { x: 1340, y: 60, width: 1100, height: 760 };
	const across = { x: 1300, y: 60, width: 2300, height: 1300 };
	const onTheLaptop = { x: 0, y: 60, width: 1100, height: 760 };
	const smallAndFarOff = { x: 4072, y: 1440, width: 1024, height: 768 };
	assert.deepEqual(opened(offTheEdge, [laptop]), offTheEdge);
	assert.deepEqual(opened(across, [laptop, external]), across);
	assert.deepEqual(opened(onTheLaptop, [laptop, external, smallAndFarOff]), onTheLaptop);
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
