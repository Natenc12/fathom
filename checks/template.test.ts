import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

const manifestFile = ".board/template.json";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sharedFiles(): [string, unknown][] {
	const manifest: unknown = JSON.parse(
		readFileSync(path.join(repositoryRoot, manifestFile), "utf8"),
	);
	if (!isRecord(manifest) || !isRecord(manifest["files"])) {
		throw new TypeError(`${manifestFile} must list the shared files.`);
	}
	return Object.entries(manifest["files"]);
}

function fingerprint(file: string): string {
	const location = path.join(repositoryRoot, file);
	if (!existsSync(location)) {
		return "missing";
	}
	return createHash("sha256").update(readFileSync(location)).digest("hex");
}

test("the shared template files are listed", () => {
	assert.ok(sharedFiles().length > 0);
});

test("files from the shared template are unchanged", () => {
	const changed = sharedFiles()
		.filter(([file, expected]) => fingerprint(file) !== expected)
		.map(([file]) => file);

	assert.deepEqual(
		changed,
		[],
		"These files come from the shared template and are the same in every project. Do not edit or delete them here. Change them in the template, then run its update in this project.",
	);
});
