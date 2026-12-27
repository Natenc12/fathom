import assert from "node:assert/strict";
import { test } from "node:test";
import { howToRemove, showButton, whatIsSent } from "./privacy.ts";

const folder = "/Users/ana/Library/Application Support/Fathom";

test("what is sent names Claude, the passages, earlier turns, typed answers and the Claude program's own reports", () => {
	const said = whatIsSent().detail ?? "";
	for (const part of ["on your own Claude account", "few passages", "five earlier questions", "the answer you typed", "reports about how it runs", "Everything else stays on this Mac"]) {
		assert.ok(said.includes(part), part);
	}
});

test("removing everything names the one folder when the library is in it", () => {
	const { detail = "", buttons } = howToRemove(folder, `${folder}/tutor.sqlite3`);
	assert.ok(detail.includes("the folder \u201cFathom\u201d"));
	assert.equal(detail.includes("not in that folder"), false);
	assert.equal(howToRemove(folder, undefined).detail, detail, "with no library to be found the folder is still the answer");
	assert.equal(buttons?.[showButton], "Show in Finder");
});

test("removing everything also names a library kept in another place, and its copies from before updates", () => {
	const { detail = "" } = howToRemove(folder, "/Users/ana/tutor.sqlite3");
	assert.ok(detail.includes("Your library is not in that folder. Put this file in the Trash too: /Users/ana/tutor.sqlite3,"));
	assert.ok(detail.includes("\u201ctutor.before-upgrade\u201d"));
});
