import assert from "node:assert/strict";
import { test } from "node:test";
import { Refusal } from "./install.ts";
import { openOnceReady, whyItCannotOpen } from "./opening.ts";

function failure(code: string, file?: string): Error {
	return Object.assign(new Error(`${code}: it did not work`), { code, ...(file === undefined ? {} : { path: file }) });
}

test("an app that cannot start says why in plain words, instead of running on with no window", async () => {
	const said: string[] = [];
	const refuse = (message: string): void => {
		said.push(message);
	};
	await openOnceReady(
		Promise.resolve(),
		() => {
			throw failure("ENOSPC");
		},
		refuse,
	);
	await openOnceReady(Promise.reject(failure("EIO")), () => assert.fail("started before the app was ready"), refuse);
	assert.deepEqual(said, [whyItCannotOpen(failure("ENOSPC")), whyItCannotOpen(failure("EIO"))]);
	let started = 0;
	await openOnceReady(Promise.resolve(), () => started++, refuse);
	assert.equal(started, 1);
	assert.equal(said.length, 2);
});

test("a full disk and a folder that cannot be changed each say what to do, and anything else keeps its own words", () => {
	for (const code of ["ENOSPC", "EDQUOT"]) {
		const said = whyItCannotOpen(failure(code, "/Users/me/Library/Fathom/preload.js"));
		assert.match(said, /disk is full.*Free up some space, then open Fathom again/);
		assert.doesNotMatch(said, /E[A-Z]{4}|preload/);
	}
	for (const code of ["EACCES", "EPERM", "EROFS"]) {
		const said = whyItCannotOpen(failure(code, "/Users/me/Library/Fathom/preload.js.tmp"));
		assert.match(said, /\n\/Users\/me\/Library\/Fathom\n/);
		assert.doesNotMatch(said, /E[A-Z]{4}|preload/);
	}
	assert.match(whyItCannotOpen(new Error("no such display")), /went wrong while Fathom was opening.*no such display/s);
	assert.equal(whyItCannotOpen(new Refusal("This copy of the tutor is incomplete.")), "This copy of the tutor is incomplete.");
});
