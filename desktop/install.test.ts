import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import { developmentSetup, packagedSetup, Refusal, sandboxUserData } from "./install.ts";
import { isNewUserWithNoLibrary } from "./main-helper.ts";

const someonesHome = path.join("/", "Users", "someone");
const conflictingShell = {
	HOME: someonesHome,
	PATH: "/opt/homebrew/bin:/usr/bin:/bin",
	TMPDIR: path.join("/", "private", "var", "folders", "xy", "T"),
	GCT_PROVIDERS: "claude",
	GCT_LIBRARY: path.join(someonesHome, "tutor.sqlite3"),
	GCT_MODEL_DIR: path.join(someonesHome, "Library", "Application Support", "Fathom", "models"),
	ANTHROPIC_API_KEY: "fictional-key",
};

interface Installed {
	readonly where: string;
	readonly resources: string;
}

function installed(t: TestContext, bundle: string, edition: string | undefined, where = scratchFolder(t, "install-")): Installed {
	const resources = path.join(where, bundle, "Contents", "Resources");
	mkdirSync(path.join(resources, "app"), { recursive: true });
	if (edition !== undefined) {
		writeFileSync(path.join(resources, "app", "edition.json"), `${JSON.stringify({ edition })}\n`);
	}
	mkdirSync(path.join(resources, "python", "bin"), { recursive: true });
	writeFileSync(path.join(resources, "python", "bin", "python3"), "");
	mkdirSync(path.join(resources, "models", "search-model"), { recursive: true });
	writeFileSync(path.join(resources, "models", "search-model", "model.onnx"), "");
	return { where, resources };
}

test("in development, the window starts its helper with uv in the checkout and the shell's own settings, as before", () => {
	const checkout = path.join(someonesHome, "fathom");

	const setup = developmentSetup(checkout, conflictingShell);

	assert.deepEqual(setup.helper, {
		command: "uv",
		args: ["run", "--project", checkout, "python", "-m", "gct.library.helper"],
		cwd: checkout,
		env: conflictingShell,
	});
	assert.equal(setup.title, "Fathom");
	assert.equal(setup.isNewUser, isNewUserWithNoLibrary);
});

test("the built app starts its own Python with its own search model and keeps every other setting, so its defaults stay", (t) => {
	const { resources } = installed(t, "Fathom.app", "app");

	const setup = packagedSetup(resources, conflictingShell, someonesHome);

	assert.deepEqual(setup.helper, {
		command: path.join(resources, "python", "bin", "python3"),
		args: ["-I", "-B", "-m", "gct.library.helper"],
		cwd: someonesHome,
		env: { ...conflictingShell, GCT_MODEL_DIR: path.join(resources, "models") },
	});
	assert.equal(setup.title, "Fathom");
	assert.equal(setup.isNewUser, isNewUserWithNoLibrary);
});

test("sign-in to Claude (issue #418's plan): the sign-in runs as its own Python module beside the helper, with uv in development and the app's own isolated Python when built", (t) => {
	const checkout = path.join(someonesHome, "fathom");
	const { resources } = installed(t, "Fathom.app", "app");

	assert.deepEqual(developmentSetup(checkout, conflictingShell).signIn, {
		command: "uv",
		args: ["run", "--project", checkout, "python", "-m", "gct.providers.sign_in"],
		cwd: checkout,
		env: conflictingShell,
	});
	assert.deepEqual(packagedSetup(resources, conflictingShell, someonesHome).signIn, {
		command: path.join(resources, "python", "bin", "python3"),
		args: ["-I", "-B", "-m", "gct.providers.sign_in"],
		cwd: someonesHome,
		env: conflictingShell,
	});
});

test("a built app that does not say which app it is refuses to start", (t) => {
	const unmarked = installed(t, "Fathom.app", undefined).resources;
	const unknown = installed(t, "Fathom.app", "pro").resources;
	const unreadable = installed(t, "Fathom.app", "app").resources;
	writeFileSync(path.join(unreadable, "app", "edition.json"), "{");

	for (const resources of [unmarked, unknown, unreadable]) {
		assert.throws(
			() => packagedSetup(resources, conflictingShell, someonesHome),
			(error: unknown) => error instanceof Refusal && error.message.includes("npm run build-app"),
			resources,
		);
	}
});

test("a built app missing its Python or search model, or whose files link outside it, refuses to start", (t) => {
	const breakages: [string, (resources: string) => void][] = [
		["no Python", (resources) => {
			rmSync(path.join(resources, "python"), { recursive: true });
		}],
		["no search model", (resources) => {
			rmSync(path.join(resources, "models"), { recursive: true });
		}],
		["Python linked outside", (resources) => {
			const outside = path.join(scratchFolder(t, "install-elsewhere-"), "python3");
			writeFileSync(outside, "");
			rmSync(path.join(resources, "python", "bin", "python3"));
			symlinkSync(outside, path.join(resources, "python", "bin", "python3"));
		}],
		["search model folder linked outside", (resources) => {
			rmSync(path.join(resources, "models"), { recursive: true });
			symlinkSync(scratchFolder(t, "install-elsewhere-"), path.join(resources, "models"));
		}],
		["model file linked outside", (resources) => {
			const outside = path.join(scratchFolder(t, "install-elsewhere-"), "model.onnx");
			writeFileSync(outside, "");
			rmSync(path.join(resources, "models", "search-model", "model.onnx"));
			symlinkSync(outside, path.join(resources, "models", "search-model", "model.onnx"));
		}],
		["broken link in the search model", (resources) => {
			symlinkSync(path.join(resources, "models", "gone"), path.join(resources, "models", "search-model", "tokenizer.json"));
		}],
	];
	for (const [breakage, change] of breakages) {
		const { resources } = installed(t, "Fathom.app", "app");
		change(resources);

		assert.throws(
			() => packagedSetup(resources, conflictingShell, someonesHome),
			Refusal,
			breakage,
		);
	}
});

function gitMarker(folder: string, kind: "file" | "folder"): void {
	mkdirSync(folder, { recursive: true });
	if (kind === "file") {
		writeFileSync(path.join(folder, ".git"), "gitdir: /elsewhere/.git/worktrees/x\n");
	} else {
		mkdirSync(path.join(folder, ".git"));
	}
}

test("code inside a test copy (a git worktree) keeps Electron's folder inside that copy's .work", (t) => {
	const root = realpathSync(scratchFolder(t, "sandbox-"));
	const copy = path.join(root, "any-name-at-all");
	gitMarker(copy, "file");
	const code = path.join(copy, "desktop");
	mkdirSync(code);
	assert.equal(sandboxUserData(code), path.join(copy, ".work", "electron"));
});

test("code inside an owner checkout (a real .git folder) leaves Electron's folder alone", (t) => {
	const root = realpathSync(scratchFolder(t, "checkout-"));
	gitMarker(root, "folder");
	const code = path.join(root, "desktop");
	mkdirSync(code);
	assert.equal(sandboxUserData(code), undefined);
});

test("a test copy nested inside an owner checkout counts as the test copy", (t) => {
	const root = realpathSync(scratchFolder(t, "nested-"));
	gitMarker(root, "folder");
	const copy = path.join(root, "copies", "ticket");
	gitMarker(copy, "file");
	const code = path.join(copy, "desktop");
	mkdirSync(code);
	assert.equal(sandboxUserData(code), path.join(copy, ".work", "electron"));
});

function refusedAsInsideWorktree(resources: string, worktree: string, bundle: string): void {
	assert.throws(
		() => packagedSetup(resources, conflictingShell, someonesHome),
		(error: unknown) => {
			assert.ok(error instanceof Refusal, String(error));
			assert.ok(error.message.includes(`inside the git worktree ${worktree}`), error.message);
			assert.ok(error.message.includes(`move ${bundle} out of that folder`), error.message);
			assert.doesNotMatch(error.message, /GCT_|export |npm /);
			return true;
		},
	);
}

test("a built app inside a git worktree refuses to start, naming the worktree and asking to be moved out, with no setting to change", (t) => {
	const worktree = realpathSync(scratchFolder(t, "worktree-"));
	gitMarker(worktree, "file");

	refusedAsInsideWorktree(installed(t, "Fathom.app", "app", path.join(worktree, "dist")).resources, worktree, "Fathom.app");
	refusedAsInsideWorktree(installed(t, "Fathom copy.app", "app", path.join(worktree, "dist", "old")).resources, worktree, "Fathom copy.app");
});

test("a built app reached through a link into a git worktree refuses to start like one inside it", (t) => {
	const worktree = realpathSync(scratchFolder(t, "worktree-"));
	gitMarker(worktree, "file");
	installed(t, "Fathom.app", "app", path.join(worktree, "dist"));
	const link = path.join(realpathSync(scratchFolder(t, "link-")), "dist");
	symlinkSync(path.join(worktree, "dist"), link);

	refusedAsInsideWorktree(path.join(link, "Fathom.app", "Contents", "Resources"), worktree, "Fathom.app");
});

test("a built app in an owner checkout, or in a checkout nested inside a git worktree, starts", (t) => {
	const checkout = realpathSync(scratchFolder(t, "checkout-"));
	gitMarker(checkout, "folder");
	const worktree = realpathSync(scratchFolder(t, "worktree-"));
	gitMarker(worktree, "file");
	const nested = path.join(worktree, "clones", "fathom");
	gitMarker(nested, "folder");

	for (const where of [path.join(checkout, "dist"), path.join(nested, "dist")]) {
		const { resources } = installed(t, "Fathom.app", "app", where);
		assert.equal(packagedSetup(resources, conflictingShell, someonesHome).helper.command, path.join(resources, "python", "bin", "python3"));
	}
});

test("code with no git folder above it leaves Electron's folder alone", (t) => {
	const root = realpathSync(scratchFolder(t, "loose-"));
	const code = path.join(root, "desktop");
	mkdirSync(code);
	assert.equal(sandboxUserData(code), undefined);
});
