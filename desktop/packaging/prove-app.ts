import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { scratchFolder } from "../../checks/scratch.ts";
import {
	appFolder,
	appNames,
	bundledModels,
	demoEnvironment,
	demoPath,
	editionOf,
	isInside,
	makeDemoFolders,
	packagedSetup,
	preparation,
	prepared,
	type DemoCopy,
	type Environment,
	type Setup,
} from "../install.ts";
import { Helper, LibraryCalls, type HelperCommand } from "../main-helper.ts";
import { listenerFile, speechFolder } from "../main-listen.ts";
import { bundleProblems } from "./inspect.ts";
import { usageKeys } from "./speech-build.ts";
import { appConfig, builtApp, bundleIds, repositoryRoot, trackedFiles, windowCode } from "./layout.ts";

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
const standInModel = "standin-quoted-sentence-v1";
const runtimePackages = ["numpy", "onnxruntime", "pillow", "pypdf", "pypdfium2", "python-pptx", "tokenizers"];
const developmentPackages = ["pytest", "ruff", "mypy", "reportlab", "coverage"];

const noteLines = [
	"Hydrology 101, week 3 notes.",
	"Base flow is the part of a stream's flow that comes from groundwater seeping into the channel.",
	"Base flow keeps a stream running between storms, when no rain has fallen for weeks.",
	"Storm flow is the quick rise in a stream right after heavy rain runs off the land.",
];

function fictionalPdf(lines: readonly string[]): Buffer {
	const text = lines.map((line) => `(${line.replace(/[\\()]/g, (found) => `\\${found}`)}) Tj T*`).join("\n");
	const content = `BT /F1 12 Tf 16 TL 72 720 Td\n${text}\nET`;
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		`<< /Length ${String(Buffer.byteLength(content, "latin1"))} >>\nstream\n${content}\nendstream`,
	];
	let pdf = "%PDF-1.4\n";
	const offsets = objects.map((body, index) => {
		const offset = Buffer.byteLength(pdf, "latin1");
		pdf += `${String(index + 1)} 0 obj\n${body}\nendobj\n`;
		return offset;
	});
	const table = Buffer.byteLength(pdf, "latin1");
	pdf += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
	pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
	pdf += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(table)}\n%%EOF\n`;
	return Buffer.from(pdf, "latin1");
}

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

function copyOfApp(t: TestContext, folderName: string): string {
	const place = path.join(scratchFolder(t, "prove-app-copy-"), folderName);
	mkdirSync(place);
	execFileSync("cp", ["-cR", app, place]);
	return path.join(place, path.basename(app), "Contents", "Resources");
}

function appSetup(t: TestContext): Setup {
	const home = scratchFolder(t, "prove-app-home-");
	const environment = {
		HOME: home,
		PATH: dockPath,
		GCT_PROVIDERS: "standin",
		GCT_LIBRARY: path.join(home, "library.sqlite3"),
	};
	return packagedSetup(resources, environment, home);
}

interface ReadyDemo extends Setup {
	readonly demo: DemoCopy;
	readonly resources: string;
}

async function readyDemo(copyResources: string, environment: Environment, home: string): Promise<ReadyDemo> {
	const setup = packagedSetup(copyResources, environment, home);
	const { demo } = setup;
	assert.ok(demo !== undefined, "the demo app gave no demo folders");
	makeDemoFolders(demo);
	assert.equal(await prepared(preparation(setup.helper, demo)), undefined);
	return { ...setup, demo, resources: copyResources };
}

async function eitherSetup(t: TestContext): Promise<{ setup: Setup; bundle: string }> {
	if (edition === "app") {
		return { setup: appSetup(t), bundle: app };
	}
	const copyResources = copyOfApp(t, "Demo");
	return {
		setup: await readyDemo(copyResources, {}, scratchFolder(t, "prove-app-home-")),
		bundle: path.resolve(copyResources, "..", ".."),
	};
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

test("the app's Python is its own 3.14 with exactly the runtime packages uv.lock pins", slow, async (t) => {
	const { setup, bundle } = await eitherSetup(t);
	const report = JSON.parse(
		python(
			setup.helper,
			"import gct, importlib.metadata as m, json, os, sys; print(json.dumps({'version': list(sys.version_info[:2]), 'prefix': os.path.realpath(sys.prefix), 'gct': os.path.realpath(gct.__file__), 'packages': {d.metadata['Name']: d.version for d in m.distributions()}}))",
		),
	) as { version: number[]; prefix: string; gct: string; packages: Record<string, string> };
	const locked = lockedVersions();
	const shipped = Object.fromEntries(Object.entries(report.packages).map(([packageName, version]) => [normalized(packageName), version]));
	const real = realpathSync(bundle);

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
	assert.equal(shipped["claude-agent-sdk"] !== undefined, edition === "app");
});

test("the app holds no database, key, log, outside link or name of the folders it was built in", () => {
	const forbidden = [builtFrom, ...buildTrees, homedir()].flatMap((folder) =>
		existsSync(folder) ? [folder, realpathSync(folder)] : [folder],
	);

	assert.deepEqual(bundleProblems(app, forbidden), []);
});

if (edition === "app") {
	test("with only the Dock's settings, the app's own Python runs the search model the app carries", slow, (t) => {
		const [folder, shape] = python(
			appSetup(t).helper,
			`from gct.search.model import load, model_dir; print(model_dir()); print(load().embed([${JSON.stringify(question)}]).shape)`,
		).split("\n");

		assert.equal(folder, path.join(resources, bundledModels, path.basename(folder ?? "")));
		assert.equal(shape, "(1, 384)");
	});

	test("a helper started the way the window starts it keeps a class across a restart", slow, async (t) => {
		const setup = appSetup(t);

		const made = await withHelper(setup, (calls) => calls.addClass(className));
		const listed = await withHelper(setup, classNames);

		assert.equal(made.shown, "made");
		assert.deepEqual(listed, [className]);
		assert.ok(existsSync(setup.helper.env["GCT_LIBRARY"] ?? ""));
	});
}

if (edition === "demo") {
	test("the demo's own Python runs the search model the app carries, whatever the shell sets", slow, async (t) => {
		const decoy = scratchFolder(t, "prove-app-decoy-");
		const setup = await readyDemo(copyOfApp(t, "Practice"), { GCT_MODEL_DIR: decoy, HOME: decoy }, decoy);

		const [folder, shape] = python(
			setup.helper,
			`from gct.search.model import load, model_dir; print(model_dir()); print(load().embed([${JSON.stringify(question)}]).shape)`,
		).split("\n");

		assert.equal(folder, path.join(setup.resources, bundledModels, path.basename(folder ?? "")));
		assert.equal(shape, "(1, 384)");
		assert.deepEqual(readdirSync(decoy), []);
	});

	test("two demo copies keep apart, ignore the shell's settings and answer only from the stand-in", slow, async (t) => {
		const decoy = scratchFolder(t, "prove-app-decoy-");
		const shell = {
			HOME: path.join(decoy, "home"),
			PATH: process.env["PATH"],
			TMPDIR: path.join(decoy, "tmp"),
			GCT_PROVIDERS: "claude",
			GCT_LIBRARY: path.join(decoy, "tutor.sqlite3"),
			GCT_MODEL_DIR: path.join(decoy, "models"),
			ANTHROPIC_API_KEY: "fictional-key-that-must-not-reach-the-demo",
		};
		const notes = path.join(scratchFolder(t, "prove-app-notes-"), "hydrology-notes.pdf");
		writeFileSync(notes, fictionalPdf(noteLines));
		const practice = await readyDemo(copyOfApp(t, "Practice"), shell, decoy);
		const take = await readyDemo(copyOfApp(t, "Take"), {}, decoy);

		const asked = await withHelper(practice, async (calls) => {
			assert.equal((await calls.addClass(className)).shown, "made");
			const imported = await calls.importFiles(className, [notes], () => undefined);
			assert.equal(imported.shown, "done", JSON.stringify(imported));
			return calls.ask(className, question, null);
		});
		const practiceAfterRestart = await withHelper(practice, classNames);
		const takeClasses = await withHelper(take, classNames);

		for (const copy of [practice, take]) {
			const { demo } = copy;
			for (const folder of [demo.library, demo.home, demo.temp, demo.userData, demo.sessionData, demo.logs, demo.crashDumps]) {
				assert.ok(isInside(demo.data, folder), folder);
			}
			assert.deepEqual(copy.helper.env, demoEnvironment(demo, path.join(copy.resources, bundledModels)));
			assert.equal(copy.helper.env["PATH"], demoPath);
			assert.ok(existsSync(demo.library), demo.library);
		}
		assert.notEqual(practice.demo.data, take.demo.data);
		assert.ok(asked.shown === "answered", JSON.stringify(asked));
		assert.ok(asked.reply.answeredBy.includes(standInModel), asked.reply.answeredBy);
		assert.deepEqual(practiceAfterRestart, [className]);
		assert.deepEqual(takeClasses, []);
		assert.deepEqual(readdirSync(decoy), []);
		assert.equal(
			python(practice.helper, "import importlib.util; print(importlib.util.find_spec('claude_agent_sdk'))"),
			"None",
		);
	});

	test("a demo copy whose search model was altered refuses to start and names the model check", slow, async (t) => {
		const copyResources = copyOfApp(t, "Altered");
		const [modelFolder] = readdirSync(path.join(copyResources, bundledModels));
		const model = path.join(copyResources, bundledModels, modelFolder ?? "", "model.onnx");
		const bytes = readFileSync(model);
		bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 0xff;
		writeFileSync(model, bytes);
		const setup = packagedSetup(copyResources, {}, homedir());
		assert.ok(setup.demo !== undefined);
		makeDemoFolders(setup.demo);

		const problem = await prepared(preparation(setup.helper, setup.demo));

		assert.match(problem ?? "", /is not the pinned \S*model\.onnx/);
	});
}
