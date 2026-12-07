import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { modelFolderRefusal, ticketSandbox } from "./model-folder.ts";

const desktopFolder = path.resolve(import.meta.dirname, "..");
const sandbox = path.join("/", "Users", "someone", "repos", "tutor-worktrees", "t277");
const ownCheckout = path.join("/", "Users", "someone", "repos", "grounded-class-tutor");

test("a checkout in a -worktrees folder, or a clone inside one, is a ticket sandbox; the owner's checkout is not", () => {
	assert.equal(ticketSandbox(sandbox), sandbox);
	assert.equal(ticketSandbox(path.join(sandbox, ".work", "277", "fresh")), sandbox);
	assert.equal(ticketSandbox(ownCheckout), undefined);
});

test("in a sandbox, the build refuses without GCT_MODEL_DIR and says how to set it", () => {
	const refusal = modelFolderRefusal(sandbox, {});

	assert.ok(refusal !== undefined);
	assert.ok(refusal.includes("GCT_MODEL_DIR"), refusal);
	assert.ok(refusal.includes(`GCT_MODEL_DIR=${path.join(sandbox, ".work", "models")}`), refusal);
});

test("in a sandbox, a GCT_MODEL_DIR outside its .work folder is refused too", () => {
	for (const chosen of [
		path.join("/", "Users", "someone", "Library", "Application Support", "Grounded Class Tutor", "models"),
		path.join(sandbox, "models"),
		path.join(sandbox, ".work"),
		path.join(sandbox, ".work", "..", "models"),
		path.join(".work", "models"),
		"   ",
	]) {
		assert.ok(modelFolderRefusal(sandbox, { GCT_MODEL_DIR: chosen }) !== undefined, chosen);
	}
});

test("in a sandbox, a GCT_MODEL_DIR inside its .work folder lets the build run", () => {
	assert.equal(modelFolderRefusal(sandbox, { GCT_MODEL_DIR: path.join(sandbox, ".work", "277", "models") }), undefined);
});

test("in the owner's checkout, the build runs without GCT_MODEL_DIR and uses his model folder", () => {
	assert.equal(modelFolderRefusal(ownCheckout, {}), undefined);
});

function buildInFakeSandbox(t: TestContext, modelFolder: string | undefined): ReturnType<typeof spawnSync> {
	const checkout = path.join(scratchFolder(t, "build-refusal-"), "tutor-worktrees", "t999");
	mkdirSync(checkout, { recursive: true });
	cpSync(desktopFolder, path.join(checkout, "desktop"), { recursive: true });
	const env: Record<string, string> = { PATH: scratchFolder(t, "build-refusal-no-tools-"), HOME: scratchFolder(t, "build-refusal-home-") };
	if (modelFolder !== undefined) {
		env["GCT_MODEL_DIR"] = modelFolder;
	}
	return spawnSync(process.execPath, [path.join(checkout, "desktop", "packaging", "build-app.ts")], {
		cwd: checkout,
		env,
		encoding: "utf8",
	});
}

test("run in a sandbox without GCT_MODEL_DIR, the build stops before its first step and names the variable", (t) => {
	const run = buildInFakeSandbox(t, undefined);

	assert.notEqual(run.status, 0);
	assert.ok(String(run.stderr).includes("GCT_MODEL_DIR="), String(run.stderr));
	assert.ok(!String(run.stdout).includes("=="), String(run.stdout));
});

test("run in a sandbox with GCT_MODEL_DIR in the owner's model folder, the build stops before its first step", (t) => {
	const run = buildInFakeSandbox(
		t,
		path.join("/", "Users", "someone", "Library", "Application Support", "Grounded Class Tutor", "models"),
	);

	assert.notEqual(run.status, 0);
	assert.ok(String(run.stderr).includes("GCT_MODEL_DIR="), String(run.stderr));
	assert.ok(!String(run.stdout).includes("=="), String(run.stdout));
});
