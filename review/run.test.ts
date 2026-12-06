import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

function git(folder: string, ...args: string[]): string {
	return execFileSync(
		"git",
		[
			"-c",
			"user.name=test",
			"-c",
			"user.email=test@example.invalid",
			"-c",
			"commit.gpgsign=false",
			...args,
		],
		{ cwd: folder, encoding: "utf8" },
	).trim();
}

function projectWithRules(): string {
	const folder = mkdtempSync(path.join(tmpdir(), "scope-"));
	for (const part of ["review", "checks"]) {
		cpSync(path.join(repositoryRoot, part), path.join(folder, part), {
			recursive: true,
		});
	}
	mkdirSync(path.join(folder, ".board"));
	writeFileSync(
		path.join(folder, ".board/project.json"),
		JSON.stringify({
			ruleFiles: ["docs/vision.md"],
			proseFiles: [],
			privateFiles: [],
			ownerOnly: [],
			reviewerNotes: [],
		}),
	);
	mkdirSync(path.join(folder, "docs"));
	writeFileSync(path.join(folder, "docs/vision.md"), "The vision.\n");
	git(folder, "init", "--quiet", "--initial-branch=main");
	git(folder, "add", ".");
	git(folder, "commit", "--quiet", "-m", "start");
	return folder;
}

function scopeOfRename(from: string, to: string): string {
	const folder = projectWithRules();
	const base = git(folder, "rev-parse", "HEAD");
	mkdirSync(path.dirname(path.join(folder, to)), { recursive: true });
	git(folder, "mv", from, to);
	git(folder, "commit", "--quiet", "-m", "move");
	const head = git(folder, "rev-parse", "HEAD");
	const environment = { ...process.env };
	delete environment["GITHUB_OUTPUT"];
	return execFileSync("node", ["review/run.ts", "scope", base, head], {
		cwd: folder,
		encoding: "utf8",
		env: environment,
	});
}

test("a check moved out of its folder is still the owner's, so the reviewer rules on it", () => {
	assert.match(
		scopeOfRename("checks/vision.test.ts", "src/vision.ts"),
		/^The reviewer rules on whether these owner's files may change without the owner: .*checks\/vision\.test\.ts/,
	);
});

test("a rule file moved to another name still goes to the owner", () => {
	assert.match(
		scopeOfRename("docs/vision.md", "docs-old.md"),
		/^This change touches files that always go to the owner: .*docs\/vision\.md/,
	);
});
