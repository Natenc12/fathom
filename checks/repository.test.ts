import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { readSettings } from "./project.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

const settings = readSettings(repositoryRoot);

const allowedProseFiles = new Set(settings.proseFiles);

const proseFile = /\.(md|mdx|markdown|txt|rst|adoc)$/i;

const privateFile = [
	/(^|\/)auth\.json$/,
	/-credentials\.json$/,
	/(^|\/)\.env(\..*)?$/,
	...settings.privateFiles.map((pattern) => new RegExp(pattern, "i")),
];

function listFiles(...selection: string[]): string[] {
	return execFileSync("git", ["ls-files", "-z", ...selection], {
		cwd: repositoryRoot,
		encoding: "utf8",
	})
		.split("\0")
		.filter((file) => file !== "");
}

test("prose is limited to the allowed files", () => {
	const unexpected = listFiles("--cached", "--others", "--exclude-standard")
		.filter((file) => proseFile.test(file))
		.filter((file) => !allowedProseFiles.has(file));

	assert.deepEqual(
		unexpected,
		[],
		"Prose files are limited to the ones listed under `proseFiles` in .board/project.json. Do not add notes, plans, guides or agent instruction files. Put behaviour in code and tests, and rulings on what the product will and will not do in the vision.",
	);
});

test("keys and private files are never tracked", () => {
	const tracked = listFiles("--cached").filter((file) =>
		privateFile.some((pattern) => pattern.test(file)),
	);

	assert.deepEqual(
		tracked,
		[],
		"These files hold keys or private data and must stay on this machine only. Take them out of git with `git rm --cached` and leave the ignore rules as they are.",
	);
});
