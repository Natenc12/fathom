import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { worktreeOf } from "../install.ts";
import { modelFolderRefusal } from "./model-folder.ts";

const desktopFolder = path.resolve(import.meta.dirname, "..");
const ownModelFolder = path.join("/", "Users", "someone", "Library", "Application Support", "Grounded Class Tutor", "models");

function gitWorktree(t: TestContext, name = "study-notes"): string {
	const worktree = path.join(scratchFolder(t, "model-folder-"), name);
	mkdirSync(path.join(worktree, ".work"), { recursive: true });
	writeFileSync(path.join(worktree, ".git"), "gitdir: /elsewhere/.git/worktrees/study-notes\n");
	return worktree;
}

function ownCheckout(t: TestContext): string {
	const checkout = path.join(scratchFolder(t, "model-folder-"), "grounded-class-tutor");
	mkdirSync(path.join(checkout, ".git"), { recursive: true });
	return checkout;
}

test("a checkout whose nearest .git is a file is a git worktree, whatever its folder is called", (t) => {
	const worktree = gitWorktree(t, "plain-name");

	assert.equal(worktreeOf(worktree), worktree);
	assert.equal(worktreeOf(path.join(worktree, "desktop")), worktree);
});

test("a checkout whose nearest .git is a folder is not a git worktree, even inside one", (t) => {
	const clone = path.join(gitWorktree(t), ".work", "clone");
	mkdirSync(path.join(clone, ".git"), { recursive: true });

	assert.equal(worktreeOf(ownCheckout(t)), undefined);
	assert.equal(worktreeOf(clone), undefined);
});

test("in a git worktree, the build refuses an unset GCT_MODEL_DIR and shows a path inside its .work folder", (t) => {
	const worktree = gitWorktree(t);

	const refusal = modelFolderRefusal(worktree, {});

	assert.ok(refusal?.includes("GCT_MODEL_DIR is not set"), refusal);
	assert.ok(refusal?.includes(`export GCT_MODEL_DIR="${path.join(worktree, ".work", "models")}"`), refusal);
});

test("in a git worktree, a GCT_MODEL_DIR that is blank, relative or outside its .work folder is refused, saying which", (t) => {
	const worktree = gitWorktree(t);
	const outside = `is not inside ${path.join(worktree, ".work")}`;

	const cases: [string, string][] = [
		["   ", "GCT_MODEL_DIR is not set"],
		[path.join(".work", "models"), "is not an absolute path"],
		[ownModelFolder, outside],
		[path.join(worktree, "models"), outside],
		[path.join(worktree, ".work"), outside],
		[path.join(worktree, ".work", "..", "models"), outside],
	];
	for (const [chosen, reason] of cases) {
		const refusal = modelFolderRefusal(worktree, { GCT_MODEL_DIR: chosen });
		assert.ok(refusal?.includes(reason), `${chosen}: ${String(refusal)}`);
	}
});

test("in a git worktree, a GCT_MODEL_DIR that leaves its .work folder through a link is refused", (t) => {
	const worktree = gitWorktree(t);
	const elsewhere = scratchFolder(t, "model-folder-elsewhere-");
	symlinkSync(elsewhere, path.join(worktree, ".work", "linked"));

	const refusal = modelFolderRefusal(worktree, { GCT_MODEL_DIR: path.join(worktree, ".work", "linked", "models") });

	assert.ok(refusal?.includes("through a link"), refusal);
});

test("in a git worktree whose .work folder is itself a link elsewhere, every GCT_MODEL_DIR in it is refused", (t) => {
	const worktree = path.join(scratchFolder(t, "model-folder-"), "study-notes");
	mkdirSync(worktree);
	writeFileSync(path.join(worktree, ".git"), "gitdir: /elsewhere/.git/worktrees/study-notes\n");
	symlinkSync(scratchFolder(t, "model-folder-elsewhere-"), path.join(worktree, ".work"));

	const refusal = modelFolderRefusal(worktree, { GCT_MODEL_DIR: path.join(worktree, ".work", "models") });

	assert.ok(refusal?.includes("through a link"), refusal);
});

test("in a git worktree, a GCT_MODEL_DIR inside its .work folder lets the build run, made yet or not", (t) => {
	const worktree = gitWorktree(t);

	assert.equal(modelFolderRefusal(worktree, { GCT_MODEL_DIR: path.join(worktree, ".work", "grct", "models") }), undefined);
});

test("in the owner's own checkout, the build runs without GCT_MODEL_DIR", (t) => {
	assert.equal(modelFolderRefusal(ownCheckout(t), {}), undefined);
});

function buildIn(t: TestContext, checkout: string, modelFolder: string | undefined): SpawnSyncReturns<string> {
	cpSync(desktopFolder, path.join(checkout, "desktop"), { recursive: true });
	const env: Record<string, string> = {
		PATH: scratchFolder(t, "model-folder-no-tools-"),
		HOME: scratchFolder(t, "model-folder-home-"),
	};
	if (modelFolder !== undefined) {
		env["GCT_MODEL_DIR"] = modelFolder;
	}
	return spawnSync(process.execPath, [path.join(checkout, "desktop", "packaging", "build-app.ts")], {
		cwd: checkout,
		env,
		encoding: "utf8",
	});
}

test("run in a git worktree with no GCT_MODEL_DIR or the owner's model folder, the build stops before its first step", (t) => {
	for (const chosen of [undefined, ownModelFolder]) {
		const run = buildIn(t, gitWorktree(t), chosen);

		assert.equal(run.status, 1, run.stderr);
		assert.ok(run.stderr.includes("export GCT_MODEL_DIR="), run.stderr);
		assert.equal(run.stdout, "");
	}
});
