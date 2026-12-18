import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../checks/scratch.ts";
import {
	demoCopy,
	developmentSetup,
	electronFolders,
	makeDemoFolders,
	packagedSetup,
	Refusal,
	sandboxUserData,
	type DemoCopy,
} from "./install.ts";
import { isNewUserWithNoLibrary } from "./main-helper.ts";

const someonesHome = path.join("/", "Users", "someone");
const conflictingShell = {
	HOME: someonesHome,
	PATH: "/opt/homebrew/bin:/usr/bin:/bin",
	TMPDIR: path.join("/", "private", "var", "folders", "xy", "T"),
	GCT_PROVIDERS: "claude",
	GCT_LIBRARY: path.join(someonesHome, "tutor.sqlite3"),
	GCT_MODEL_DIR: path.join(someonesHome, "Library", "Application Support", "Grounded Class Tutor", "models"),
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

function demoApp(t: TestContext, where?: string): Installed {
	return installed(t, "Grounded Class Tutor Demo.app", "demo", where);
}

function demoFolders(copy: DemoCopy): string[] {
	return [copy.home, copy.temp, copy.userData, copy.sessionData, copy.logs, copy.crashDumps];
}

test("in development, the window starts its helper with uv in the checkout and the shell's own settings, as before", () => {
	const checkout = path.join(someonesHome, "grounded-class-tutor");

	const setup = developmentSetup(checkout, conflictingShell);

	assert.deepEqual(setup.helper, {
		command: "uv",
		args: ["run", "--project", checkout, "python", "-m", "gct.library.helper"],
		cwd: checkout,
		env: conflictingShell,
	});
	assert.equal(setup.title, "Grounded Class Tutor");
	assert.equal(setup.label, undefined);
	assert.equal(setup.demo, undefined);
	assert.equal(setup.isNewUser, isNewUserWithNoLibrary);
});

test("the built app starts its own Python with its own search model and keeps every other setting, so its defaults stay", (t) => {
	const { resources } = installed(t, "Grounded Class Tutor.app", "app");

	const setup = packagedSetup(resources, conflictingShell, someonesHome);

	assert.deepEqual(setup.helper, {
		command: path.join(resources, "python", "bin", "python3"),
		args: ["-I", "-B", "-m", "gct.library.helper"],
		cwd: someonesHome,
		env: { ...conflictingShell, GCT_MODEL_DIR: path.join(resources, "models") },
	});
	assert.equal(setup.title, "Grounded Class Tutor");
	assert.equal(setup.label, undefined);
	assert.equal(setup.demo, undefined);
	assert.equal(setup.isNewUser, isNewUserWithNoLibrary);
});

test("the demo app starts its own Python with fixed settings inside its own data folder, whatever the shell sets", (t) => {
	const { where, resources } = demoApp(t);
	const data = path.join(where, "Grounded Class Tutor Demo data");

	for (const shell of [conflictingShell, {}]) {
		const setup = packagedSetup(resources, shell, someonesHome);

		assert.deepEqual(setup.helper, {
			command: path.join(resources, "python", "bin", "python3"),
			args: ["-I", "-B", "-m", "gct.library.helper", "--library", path.join(data, "library.sqlite3")],
			cwd: path.join(data, "home"),
			env: {
				HOME: path.join(data, "home"),
				TMPDIR: path.join(data, "tmp"),
				PATH: "/usr/bin:/bin",
				GCT_PROVIDERS: "standin",
				GCT_LIBRARY: path.join(data, "library.sqlite3"),
				GCT_MODEL_DIR: path.join(resources, "models"),
			},
		});
		assert.equal(setup.name, "Grounded Class Tutor Demo");
		assert.equal(setup.title, "Grounded Class Tutor Demo · stand-in answers");
		assert.equal(setup.label, "Demo · stand-in answers");
		assert.equal(setup.isNewUser(), false);
	}
});

test("each demo copy keeps its library, helper home and Electron profile, session, logs and crash reports in its own folder", (t) => {
	const folder = scratchFolder(t, "install-");
	const practice = demoCopy(demoApp(t, path.join(folder, "Practice")).resources);
	const take = demoCopy(demoApp(t, path.join(folder, "Take")).resources);

	for (const [copy, place] of [
		[practice, "Practice"],
		[take, "Take"],
	] as const) {
		const data = path.join(folder, place, "Grounded Class Tutor Demo data");
		assert.deepEqual(copy, {
			data,
			library: path.join(data, "library.sqlite3"),
			home: path.join(data, "home"),
			temp: path.join(data, "tmp"),
			userData: path.join(data, "electron"),
			sessionData: path.join(data, "electron", "session"),
			logs: path.join(data, "logs"),
			crashDumps: path.join(data, "crash reports"),
		});
		assert.deepEqual(electronFolders(copy), [
			["userData", path.join(data, "electron")],
			["sessionData", path.join(data, "electron", "session")],
			["crashDumps", path.join(data, "crash reports")],
		]);
	}
});

test("the demo makes its data folder with a note and every folder it writes to, and opens it again later", (t) => {
	const copy = demoCopy(demoApp(t).resources);

	makeDemoFolders(copy);
	makeDemoFolders(copy);

	assert.deepEqual(
		demoFolders(copy).filter((folder) => !existsSync(folder)),
		[],
	);
	assert.match(readFileSync(path.join(copy.data, "About this folder.txt"), "utf8"), /stand-in answers, never Claude/);
	assert.equal(existsSync(copy.library), false);
});

test("the demo will not use a data folder it did not make, or one that is a link or a file", (t) => {
	const shapes: [string, (data: string) => void][] = [
		["someone's own folder", (data) => {
			mkdirSync(data);
		}],
		["a file", (data) => {
			writeFileSync(data, "");
		}],
		["a link to a folder", (data) => {
			const elsewhere = scratchFolder(t, "install-elsewhere-");
			writeFileSync(path.join(elsewhere, "About this folder.txt"), "");
			symlinkSync(elsewhere, data);
		}],
	];
	for (const [shape, make] of shapes) {
		const copy = demoCopy(demoApp(t).resources);
		make(copy.data);

		assert.throws(() => {
			makeDemoFolders(copy);
		}, Refusal, shape);
	}
});

test("the demo will not keep data in a folder that became a link, or open a library that is not a plain file", (t) => {
	const shapes: [string, (copy: DemoCopy) => void][] = [
		["helper home as a link", (copy) => {
			rmSync(copy.home, { recursive: true });
			symlinkSync(scratchFolder(t, "install-elsewhere-"), copy.home);
		}],
		["Electron profile as a file", (copy) => {
			rmSync(copy.userData, { recursive: true });
			writeFileSync(copy.userData, "");
		}],
		["library as a folder", (copy) => {
			mkdirSync(copy.library);
		}],
		["library as a link", (copy) => {
			symlinkSync(path.join(scratchFolder(t, "install-elsewhere-"), "tutor.sqlite3"), copy.library);
		}],
	];
	for (const [shape, change] of shapes) {
		const copy = demoCopy(demoApp(t).resources);
		makeDemoFolders(copy);
		change(copy);

		assert.throws(() => {
			makeDemoFolders(copy);
		}, Refusal, shape);
	}
});

test("a built app that does not say which app it is refuses to start", (t) => {
	const unmarked = installed(t, "Grounded Class Tutor.app", undefined).resources;
	const unknown = installed(t, "Grounded Class Tutor.app", "pro").resources;
	const unreadable = installed(t, "Grounded Class Tutor.app", "app").resources;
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
	for (const edition of ["app", "demo"]) {
		for (const [breakage, change] of breakages) {
			const { resources } = installed(t, edition === "app" ? "Grounded Class Tutor.app" : "Grounded Class Tutor Demo.app", edition);
			change(resources);

			assert.throws(
				() => packagedSetup(resources, conflictingShell, someonesHome),
				Refusal,
				`${edition}: ${breakage}`,
			);
		}
	}
});

test("a demo app that macOS opened from a temporary place, or that sits outside an app bundle, refuses to start", (t) => {
	const translocated = path.join(scratchFolder(t, "install-"), "AppTranslocation", "3F2A", "d");
	mkdirSync(translocated, { recursive: true });
	const loose = installed(t, "Grounded Class Tutor Demo", "demo").resources;

	assert.throws(
		() => packagedSetup(demoApp(t, translocated).resources, {}, someonesHome),
		(error: unknown) => error instanceof Refusal && error.message.includes("Move it into a folder of your own"),
	);
	assert.throws(
		() => packagedSetup(loose, {}, someonesHome),
		(error: unknown) => error instanceof Refusal && error.message.includes("is not inside an app bundle"),
	);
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

test("code with no git folder above it leaves Electron's folder alone", (t) => {
	const root = realpathSync(scratchFolder(t, "loose-"));
	const code = path.join(root, "desktop");
	mkdirSync(code);
	assert.equal(sandboxUserData(code), undefined);
});
