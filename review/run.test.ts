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
	git(folder, "checkout", "--quiet", base);
	const environment = { ...process.env };
	delete environment["GITHUB_OUTPUT"];
	return execFileSync("node", ["review/run.ts", "scope", base, head], {
		cwd: folder,
		encoding: "utf8",
		env: environment,
	});
}

test("the code that reads the settings, moved out of its folder, still goes to the owner", () => {
	assert.match(
		scopeOfRename("checks/project.ts", "src/project.ts"),
		/^This change touches the rules, or the files that guard them, so it goes to the owner: .*checks\/project\.ts/,
	);
});

test("a check moved out of its folder goes to the owner, since the checks guard the rules", () => {
	assert.match(
		scopeOfRename("checks/vision.test.ts", "src/vision.ts"),
		/^This change touches the rules, or the files that guard them, so it goes to the owner: .*checks\/vision\.test\.ts/,
	);
});

test("a rule file moved to another name still goes to the owner", () => {
	assert.match(
		scopeOfRename("docs/vision.md", "docs-old.md"),
		/^This change touches the rules, or the files that guard them, so it goes to the owner: .*docs\/vision\.md/,
	);
});
