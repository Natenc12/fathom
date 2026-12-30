import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import { appFolder, appNames, bundledModels, editionOf, isInside, packagedSetup, type Setup, worktreeOf } from "../install.ts";
import { Helper, LibraryCalls, type HelperCommand } from "../main-helper.ts";
import { listenerFile, speechFolder } from "../main-listen.ts";
import { checkSignature, developerSwitchesOn, electronFramework, trialStart, wrongModes } from "./harden.ts";
import { bundleProblems } from "./inspect.ts";
import { usageKeys } from "./speech-build.ts";
import { appConfig, builtApp, bundleIds, formulaLibrary, formulaLibraryFiles, repositoryRoot, trackedFiles, windowCode } from "./layout.ts";

const app = path.resolve(process.env["GCT_BUILT_APP"] ?? builtApp(repositoryRoot, "app"));
const builtFrom = path.resolve(process.env["GCT_BUILT_FROM"] ?? repositoryRoot);
const buildTrees = (process.env["GCT_BUILD_TREES"] ?? "").split(path.delimiter).filter((folder) => folder !== "");
const resources = path.join(app, "Contents", "Resources");
const edition = editionOf(resources);
const name = appNames[edition];
const dockPath = "/usr/bin:/bin:/usr/sbin:/sbin";
const slow = { timeout: 600_000 };
const className = "Hydrology 101";
const question = "What is base flow?";
const runtimePackages = ["numpy", "onnxruntime", "pillow", "pypdf", "pypdfium2", "python-pptx", "tokenizers"];
const developmentPackages = ["pytest", "pytest-xdist", "execnet", "ruff", "mypy", "reportlab", "coverage"];

function filesIn(folder: string): string[] {
	return readdirSync(folder, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
		.sort();
}

function info(key: string): string {
	return execFileSync("plutil", ["-extract", key, "raw", "-o", "-", path.join(app, "Contents", "Info.plist")], {
		encoding: "utf8",
	}).trim();
}

function python(how: HelperCommand, code: string): string {
	return execFileSync(how.command, ["-I", "-B", "-c", code], { cwd: how.cwd, env: how.env, encoding: "utf8" }).trim();
}

function normalized(packageName: string): string {
	return packageName.toLowerCase().replace(/[-_.]+/g, "-");
}

function lockedVersions(): Map<string, string> {
	const locked = new Map<string, string>();
	for (const found of readFileSync(path.join(builtFrom, "uv.lock"), "utf8").matchAll(
		/^\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"/gm,
	)) {
		const [, packageName, version] = found;
		if (packageName !== undefined && version !== undefined) {
			locked.set(normalized(packageName), version);
		}
	}
	return locked;
}

function movedApp(t: TestContext): string {
	const place = realpathSync(scratchFolder(t, "prove-app-moved-"));
	execFileSync("cp", ["-cR", app, place]);
	const moved = path.join(place, path.basename(app));
	assert.equal(worktreeOf(moved), undefined, `${moved} is still inside a git worktree`);
	return moved;
}

function appSetup(t: TestContext, moved: string): Setup {
	const home = scratchFolder(t, "prove-app-home-");
	const environment = {
		HOME: home,
		PATH: dockPath,
		GCT_PROVIDERS: "standin",
		GCT_LIBRARY: path.join(home, "library.sqlite3"),
	};
	return packagedSetup(path.join(moved, "Contents", "Resources"), environment, home);
}

async function withHelper<T>(setup: Setup, work: (calls: LibraryCalls) => Promise<T>): Promise<T> {
	const stopped: string[] = [];
	const helper = new Helper(setup.helper, (message) => {
		stopped.push(message);
	});
	try {
		return await work(new LibraryCalls(helper, setup.isNewUser));
	} finally {
		await helper.stop();
		assert.deepEqual(stopped, []);
	}
}

function classNames(calls: LibraryCalls): Promise<string[] | string> {
	return calls.listClasses().then((view) => (view.shown === "classes" ? view.classes.map((each) => each.name) : view.message));
}

test(`${name} is Electron under its own name and identifier`, () => {
	assert.equal(info("CFBundleIdentifier"), bundleIds[edition]);
	assert.equal(info("CFBundleExecutable"), name);
	assert.equal(info("CFBundleName"), name);
	assert.ok((statSync(path.join(app, "Contents", "MacOS", name)).mode & 0o111) !== 0);
	assert.equal(existsSync(path.join(app, "Contents", "MacOS", "Electron")), false);
	assert.equal(existsSync(path.join(resources, "default_app.asar")), false);
	assert.ok(existsSync(path.join(app, "Contents", "Frameworks", "Electron Framework.framework")));
});

test(`${name} asks for the microphone and speech recognition in words, and carries its speech helper`, () => {
	for (const key of usageKeys) {
		assert.match(info(key), /never sent/, key);
	}
	const helper = path.join(resources, speechFolder, listenerFile);
	assert.ok((statSync(helper).mode & 0o111) !== 0);
});

test("the app is signed as built, starts, and has Electron's developer switches off", slow, (t) => {
	checkSignature(app);
	assert.deepEqual(developerSwitchesOn(readFileSync(electronFramework(app))), []);
	const folder = realpathSync(scratchFolder(t, "prove-app-start-"));
	assert.equal(trialStart(app, name, folder), "ready");
	assert.equal(trialStart(app, name, folder, { ELECTRON_RUN_AS_NODE: "1" }), "ready");
});

test("the app's window code is exactly what git tracks in desktop/, without tests, fixtures or the build", () => {
	const shipped = filesIn(path.join(resources, appFolder));
	const tracked = new Set(trackedFiles(builtFrom, "desktop"));
	const code = shipped.filter((file) => !(appConfig as readonly string[]).includes(file));

	assert.deepEqual(shipped, [...windowCode(builtFrom), ...appConfig].sort());
	assert.deepEqual(
		code.filter((file) => !tracked.has(file) || file.endsWith(".test.ts") || file.startsWith("packaging/") || file.startsWith("speech/") || file.includes("fixtures/")),
		[],
	);
	assert.ok(code.includes("main.ts") && code.includes("preload.ts") && code.includes("renderer/index.html"), JSON.stringify(code));
});

test("the app holds the library that draws formulas, of the version package-lock.json pins and with its licence, and nothing else from Node", () => {
	const carried = path.join(resources, "node_modules");
	const locked = JSON.parse(readFileSync(path.join(builtFrom, "package-lock.json"), "utf8")) as { packages: Record<string, { version: string }> };
	const shipped = JSON.parse(readFileSync(path.join(carried, formulaLibrary, "package.json"), "utf8")) as { version: string };

	assert.deepEqual(filesIn(carried), formulaLibraryFiles.map((file) => `${formulaLibrary}/${file}`));
	assert.equal(shipped.version, locked.packages[`node_modules/${formulaLibrary}`]?.version);
});

test("the app's Python is its own 3.14 with exactly the runtime packages uv.lock pins", slow, (t) => {
	const moved = movedApp(t);
	const setup = appSetup(t, moved);
	const report = JSON.parse(
		python(
			setup.helper,
			"import gct, importlib.metadata as m, json, os, sys; print(json.dumps({'version': list(sys.version_info[:2]), 'prefix': os.path.realpath(sys.prefix), 'gct': os.path.realpath(gct.__file__), 'packages': {d.metadata['Name']: d.version for d in m.distributions()}}))",
		),
	) as { version: number[]; prefix: string; gct: string; packages: Record<string, string> };
	const locked = lockedVersions();
	const shipped = Object.fromEntries(Object.entries(report.packages).map(([packageName, version]) => [normalized(packageName), version]));
	const real = realpathSync(moved);

	assert.deepEqual(report.version, [3, 14]);
	assert.ok(isInside(real, report.prefix), report.prefix);
	assert.ok(isInside(real, report.gct), report.gct);
	assert.deepEqual(
		Object.entries(shipped).filter(([packageName, version]) => locked.get(packageName) !== version),
		[],
	);
	assert.deepEqual(
		runtimePackages.filter((packageName) => shipped[packageName] === undefined),
		[],
	);
	assert.deepEqual(
		developmentPackages.filter((packageName) => shipped[packageName] !== undefined),
		[],
	);
	assert.ok(shipped["claude-agent-sdk"] !== undefined, "the app ships the Claude Agent SDK");
});

test("the app holds no database, key, log, outside link or name of the folders it was built in", () => {
	const forbidden = [builtFrom, ...buildTrees, homedir()].flatMap((folder) =>
		existsSync(folder) ? [folder, realpathSync(folder)] : [folder],
	);

	assert.deepEqual(bundleProblems(app, forbidden), []);
});

test("every account on this Mac can open the app and only its owner can change it", () => {
	assert.deepEqual(wrongModes(app), []);
});

test("with only the Dock's settings, the app's own Python runs the search model the app carries", slow, (t) => {
	const moved = movedApp(t);
	const [folder, shape] = python(
		appSetup(t, moved).helper,
		`from gct.search.model import load, model_dir; print(model_dir()); print(load().embed([${JSON.stringify(question)}]).shape)`,
	).split("\n");

	assert.equal(folder, path.join(moved, "Contents", "Resources", bundledModels, path.basename(folder ?? "")));
	assert.equal(shape, "(1, 384)");
});

test("a helper started the way the window starts it keeps a class across a restart", slow, async (t) => {
	const setup = appSetup(t, movedApp(t));

	const made = await withHelper(setup, (calls) => calls.addClass(className));
	const listed = await withHelper(setup, classNames);

	assert.equal(made.shown, "made");
	assert.deepEqual(listed, [className]);
	assert.ok(existsSync(setup.helper.env["GCT_LIBRARY"] ?? ""));
});
