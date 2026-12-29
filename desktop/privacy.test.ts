import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { howToRemove, showButton, whatIsSent } from "./privacy.ts";

const folder = "/Users/ana/Library/Application Support/Fathom";

test("what is sent names Claude, the passages, the pictures of named pages, earlier turns, typed answers, the number for this Mac and that the Claude program's own reports are off", () => {
	const said = whatIsSent().detail ?? "";
	for (const part of ["on your own Claude account", "few passages", "names and page numbers", "When the question names a slide or page, the picture of that slide or page goes along, for three of them at most", "five earlier questions", "earlier hints and your replies", "Add to Review", "what you look up in Search, and your voice", "the answer you typed", "a number that stands for this Mac", "reports about how it runs; Fathom turns those off", "Everything else stays on this Mac"]) {
		assert.ok(said.includes(part), part);
	}
});

test("the number of earlier questions is the one a follow-up really sends", () => {
	const rewrite = readFileSync(path.join(import.meta.dirname, "..", "src/gct/library/rewrite.py"), "utf8");
	assert.match(rewrite, /^EARLIER_LIMIT = 5$/m);
});

test("the number of pictures is the one a question really sends", () => {
	const shown = readFileSync(path.join(import.meta.dirname, "..", "src/gct/library/shown.py"), "utf8");
	assert.match(shown, /^MOST_PICTURES = 3$/m);
});

test("removing everything names the one folder when the library is in it", () => {
	const { detail = "", buttons } = howToRemove(folder, `${folder}/tutor.sqlite3`);
	assert.ok(detail.includes("the folder \u201cFathom\u201d"));
	assert.ok(detail.includes("The folder holds your classes, the copies of your files, your chats"));
	assert.ok(detail.includes("in your home folder"), "an older library or copy left there is named too");
	assert.equal(howToRemove(folder, undefined).detail, detail, "with no library to be found the folder and the older place are still the answer");
	assert.equal(buttons?.[showButton], "Show in Finder");
});

test("removing everything also names a library kept in another place, and its copies from before updates", () => {
	const { detail = "" } = howToRemove(folder, "/Users/ana/study.sqlite3");
	assert.equal(detail.includes("The folder holds your classes"), false);
	assert.ok(detail.includes("with your classes, files and chats, is /Users/ana/study.sqlite3."));
	assert.ok(detail.includes("\u201cstudy.before-upgrade\u201d"));
});

test("removing one file says that a chat which used it keeps its name and quotes", () => {
	const { detail = "" } = howToRemove(folder, undefined);
	assert.ok(detail.includes("keeps the file\u2019s name and the words it quoted until you delete that chat too"));
});

test("removing everything names the questions earlier versions left in the Claude program's history, and only Fathom's folders there", () => {
	for (const library of [undefined, "/Users/ana/study.sqlite3"]) {
		const { detail = "" } = howToRemove(folder, library);
		assert.ok(detail.includes("Go > Go to Folder and type ~/.claude/projects"));
		assert.ok(detail.includes("only the folders with \u201cgct-claude-\u201d in their name"));
	}
});
