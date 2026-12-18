import assert from "node:assert/strict";
import { test } from "node:test";
import type { AskView } from "./contract.ts";
import { askPaced, holdBeforeShowing, type Timers } from "./pacing.ts";
import type { Message } from "./workspace.ts";

test("the waiting line's timing: nothing held when the answer beats 200 ms, and the line stays 400 ms once it has shown", () => {
	assert.equal(holdBeforeShowing(0), 0);
	assert.equal(holdBeforeShowing(199), 0);
	assert.equal(holdBeforeShowing(200), 400);
	assert.equal(holdBeforeShowing(350), 250);
	assert.equal(holdBeforeShowing(599), 1);
	assert.equal(holdBeforeShowing(600), 0);
	assert.equal(holdBeforeShowing(30_000), 0);
});

class Clock implements Timers {
	time = 0;
	readonly #due: { at: number; run: () => void; live: boolean }[] = [];

	now = (): number => this.time;

	after = (milliseconds: number, run: () => void): (() => void) => {
		const entry = { at: this.time + milliseconds, run, live: true };
		this.#due.push(entry);
		return () => {
			entry.live = false;
		};
	};

	advance(to: number): void {
		this.time = to;
		for (const entry of this.#due) {
			if (entry.live && entry.at <= to) {
				entry.live = false;
				entry.run();
			}
		}
	}
}

const view: AskView = { shown: "problem", message: "Nothing to show." };

async function settled(): Promise<void> {
	await Promise.resolve();
	await Promise.resolve();
}

function begin(): { clock: Clock; heard: Message[]; answer: () => Promise<void> } {
	const clock = new Clock();
	const heard: Message[] = [];
	let resolve: (shown: AskView) => void = () => undefined;
	askPaced(
		() => new Promise<AskView>((done) => (resolve = done)),
		(message) => heard.push(message),
		clock,
		(shown) => ({ kind: "asked", view: shown }),
	);
	return {
		clock,
		heard,
		answer: async () => {
			resolve(view);
			await settled();
		},
	};
}

test("an answer that beats 200 ms is shown at once, and one that comes after the line appeared waits until it has shown 400 ms", async () => {
	const quick = begin();
	quick.clock.advance(120);
	await quick.answer();
	quick.clock.advance(120);
	assert.deepEqual(quick.heard, [{ kind: "asked", view }]);

	const between = begin();
	between.clock.advance(250);
	await between.answer();
	between.clock.advance(599);
	assert.deepEqual(between.heard, []);
	between.clock.advance(650);
	assert.deepEqual(between.heard, [{ kind: "asked", view }]);
});

test("after 10 seconds without an answer the window is told it is still working, and an answer that came first cancels that", async () => {
	const slow = begin();
	slow.clock.advance(9_999);
	assert.deepEqual(slow.heard, []);
	slow.clock.advance(10_000);
	assert.deepEqual(slow.heard, [{ kind: "late" }]);
	await slow.answer();
	slow.clock.advance(10_001);
	assert.deepEqual(slow.heard, [{ kind: "late" }, { kind: "asked", view }]);

	const early = begin();
	early.clock.advance(700);
	await early.answer();
	early.clock.advance(20_000);
	assert.deepEqual(early.heard, [{ kind: "asked", view }]);
});
