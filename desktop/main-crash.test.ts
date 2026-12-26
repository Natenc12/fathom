import assert from "node:assert/strict";
import { test } from "node:test";
import { afterCrash, crashedAgain, restartAfterCrash, soonAgain } from "./main-crash.ts";

async function crash(reason: string, given: string[], open: number, response = 0, { quitting = false, times = 1 } = {}): Promise<unknown[]> {
	const did: unknown[] = [];
	let quits = (): void => undefined;
	const crashed = restartAfterCrash(
		{ relaunch: ({ args }) => did.push(args), quit: () => did.push("quit"), once: (_event, told) => (quits = told) },
		{ arguments: given, at: 1000 },
		(question) => {
			assert.equal(question, crashedAgain);
			did.push("ask");
			return Promise.resolve({ response });
		},
		() => 1000 + open,
	);
	if (quitting) {
		quits();
	}
	await Promise.all(Array.from({ length: times }, () => crashed(reason)));
	return did;
}

test("a window whose page crashes makes Fathom quit and open again, and a page that ended by itself does not", async () => {
	assert.deepEqual(await crash("clean-exit", ["."], 0), []);
	assert.deepEqual(await crash("crashed", ["."], 0), [[".", afterCrash], "quit"]);
	assert.deepEqual(await crash("oom", [".", afterCrash], soonAgain), [[".", afterCrash], "quit"]);
});

test("a page that crashes soon after Fathom opened again for a crash asks first, so it never opens in a loop", async () => {
	assert.deepEqual(await crash("crashed", [".", afterCrash], soonAgain - 1), ["ask", [".", afterCrash], "quit"]);
	assert.deepEqual(await crash("crashed", [".", afterCrash], soonAgain - 1, 1), ["ask", "quit"]);
	assert.deepEqual([crashedAgain.buttons[0], crashedAgain.buttons[crashedAgain.cancelId]], ["Try again", "Quit Fathom"]);
});

test("a page that crashes while Fathom is quitting does not open it again, and two crashes at once open it only once", async () => {
	assert.deepEqual(await crash("crashed", ["."], 0, 0, { quitting: true }), []);
	assert.deepEqual(await crash("crashed", ["."], 0, 0, { times: 2 }), [[".", afterCrash], "quit"]);
	assert.deepEqual(await crash("crashed", [".", afterCrash], 0, 0, { times: 2 }), ["ask", [".", afterCrash], "quit"]);
});
