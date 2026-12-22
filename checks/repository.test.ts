import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

const privateFile = [
	/(^|\/)auth\.json$/,
	/-credentials\.json$/,
	/(^|\/)\.env(\..*)?$/,
	/\.sqlite3?$/i,
	/^data\/staging\//i,
	/^data\/dogfood\/.*(?<!\/manifest\.md)$/i,
];

function isPrivate(file: string): boolean {
	return privateFile.some((pattern) => pattern.test(file));
}

function git(...args: string[]): string {
	return execFileSync("git", args, { cwd: repositoryRoot, encoding: "utf8" });
}

test("keys and private files are never tracked", () => {
	const tracked = git("ls-files", "-z", "--cached")
		.split("\0")
		.filter((file) => file !== "")
		.filter(isPrivate);

	assert.deepEqual(
		tracked,
		[],
		"These files hold keys or private data and must stay on this machine only. Take them out of git with `git rm --cached` and leave the ignore rules as they are.",
	);
});

test("the files AGENTS.md keeps out of git count as private: keys, .env files, libraries, staged uploads and course files", () => {
	for (const file of [
		"auth.json",
		"config/claude-credentials.json",
		".env",
		".env.local",
		"tutor.sqlite3",
		".work/lib.sqlite",
		"data/staging/lecture-3.pdf",
		"data/dogfood/religion/week-1-slides.pptx",
	]) {
		assert.equal(isPrivate(file), true, file);
	}
});

test("a course folder's manifest and the project's own files do not count as private", () => {
	for (const file of ["data/dogfood/religion/manifest.md", "README.md", "src/gct/library/store.py", "eval/synthetic/replies/claude.json"]) {
		assert.equal(isPrivate(file), false, file);
	}
});

test("git ignores a library and its journal, so one cannot be staged by accident", () => {
	const libraries = ["tutor.sqlite3", ".work/lib.sqlite3", "notes.sqlite", "tutor.sqlite3-journal", "notes.sqlite-journal"];

	const ignored = git("check-ignore", ...libraries).split("\n").filter((line) => line !== "");

	assert.deepEqual(ignored, libraries);
});

test("git ignores the .work scratch folder, so a search model or window profile inside it cannot be staged by accident", () => {
	const scratch = [".work", ".work/models/model.bin", ".work/lib.sqlite3", ".work/electron/Cookies"];

	const ignored = git("check-ignore", ...scratch).split("\n").filter((line) => line !== "");

	assert.deepEqual(ignored, scratch);
});
