import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { appFolder, appNames, bundledModels, bundledPython, editionFile, type Edition } from "../install.ts";
import { lockedIsInstalled } from "./electron-package.ts";
import { electronFramework, openToEveryoneButChangedByNone, sign, turnOffDeveloperSwitches } from "./harden.ts";
import { bundleIds, builtApp, copyFormulaLibrary, editionFromArguments, formulaLibrary, putInPlace, repositoryRoot, runTests, trackedFiles, windowCode } from "./layout.ts";
import { modelFolderRefusal } from "./model-folder.ts";
import { addListener, setInfo, setUsageDescriptions, speechSources } from "./speech-build.ts";

const placeholderPrefix = "/install";

function step(what: string): void {
	console.log(`\n== ${what}`);
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): void {
	execFileSync(command, args, { cwd: repositoryRoot, env, stdio: "inherit" });
}

function read(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): string {
	return execFileSync(command, args, { cwd: repositoryRoot, env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
}

function onlyManagedPython(): NodeJS.ProcessEnv {
	const settings = ["UV_PYTHON_PREFERENCE", "UV_MANAGED_PYTHON", "UV_NO_MANAGED_PYTHON"];
	return Object.fromEntries(Object.entries(process.env).filter(([name]) => !settings.includes(name)));
}

function projectVersion(): string {
	const found = /^version\s*=\s*"([^"]+)"/m.exec(readFileSync(path.join(repositoryRoot, "pyproject.toml"), "utf8"));
	if (found?.[1] === undefined) {
		throw new Error("pyproject.toml names no version.");
	}
	return found[1];
}

function electronApp(): string {
	const electronPackage = path.join(repositoryRoot, "node_modules", "electron");
	if (!["electron", formulaLibrary].every((name) => lockedIsInstalled(repositoryRoot, name))) {
		step("Install the Node packages");
		run("npm", ["ci"]);
	}
	step("Unpack Electron, unless this version is there already");
	run(process.execPath, [path.join(electronPackage, "install.js")]);
	return path.join(electronPackage, "dist", "Electron.app");
}

function makeWindowApp(edition: Edition, stagedApp: string): void {
	const name = appNames[edition];
	const contents = path.join(stagedApp, "Contents");
	const resources = path.join(contents, "Resources");
	const plist = path.join(contents, "Info.plist");
	const version = projectVersion();

	step(`Copy Electron and name it ${name}`);
	run("ditto", [electronApp(), stagedApp]);
	renameSync(path.join(contents, "MacOS", "Electron"), path.join(contents, "MacOS", name));
	setInfo(plist, "CFBundleExecutable", name);
	setInfo(plist, "CFBundleName", name);
	setInfo(plist, "CFBundleDisplayName", name);
	setInfo(plist, "CFBundleIdentifier", bundleIds[edition]);
	setInfo(plist, "CFBundleShortVersionString", version);
	setInfo(plist, "CFBundleVersion", version);
	if (read("plutil", ["-convert", "xml1", "-o", "-", plist]).includes("<key>ElectronAsarIntegrity</key>")) {
		run("plutil", ["-remove", "ElectronAsarIntegrity", plist]);
	}
	rmSync(path.join(resources, "default_app.asar"), { force: true });

	step("Add the speech helper and the microphone and speech usage descriptions");
	setUsageDescriptions(plist, speechSources(repositoryRoot).plist);
	addListener(repositoryRoot, resources);

	step("Copy the window's code that git tracks, and the library that draws formulas");
	const appCode = path.join(resources, appFolder);
	for (const file of windowCode(repositoryRoot)) {
		mkdirSync(path.dirname(path.join(appCode, file)), { recursive: true });
		copyFileSync(path.join(repositoryRoot, "desktop", file), path.join(appCode, file));
	}
	copyFormulaLibrary(repositoryRoot, resources);
	const manifest = { name: "fathom", productName: name, version, private: true, type: "module", main: "main.ts" };
	writeFileSync(path.join(appCode, "package.json"), `${JSON.stringify(manifest, null, "\t")}\n`);
	const changed = read("git", ["status", "--porcelain", "--untracked-files=no", "--", "desktop", "src/gct", "pyproject.toml", "uv.lock"]) !== "";
	const identity = { edition, commit: read("git", ["rev-parse", "HEAD"]), uncommittedChanges: changed };
	writeFileSync(path.join(appCode, editionFile), `${JSON.stringify(identity, null, "\t")}\n`);
}

function managedPython(): string {
	const version = readFileSync(path.join(repositoryRoot, ".python-version"), "utf8").trim();
	const managed = onlyManagedPython();
	run("uv", ["python", "install", "--managed-python", "--no-bin", version], managed);
	const interpreter = read("uv", ["python", "find", "--managed-python", "--system", "--no-project", version], managed);
	const [prefix, basePrefix] = read(interpreter, [
		"-I",
		"-B",
		"-c",
		"import os, sys; print(os.path.realpath(sys.prefix)); print(os.path.realpath(sys.base_prefix))",
	]).split("\n");
	if (prefix === undefined || prefix !== basePrefix) {
		throw new Error(`${interpreter} is not a whole Python install that can be copied.`);
	}
	return prefix;
}

function filesUnder(folder: string): string[] {
	return readdirSync(folder, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => path.join(entry.parentPath, entry.name));
}

function forgetWhereItWasInstalled(python: string, installedAt: string[]): void {
	for (const folder of readdirSync(python, { recursive: true, withFileTypes: true })) {
		if (folder.isDirectory() && folder.name === "__pycache__") {
			rmSync(path.join(folder.parentPath, folder.name), { recursive: true, force: true });
		}
	}
	const bin = path.join(python, "bin");
	for (const name of readdirSync(bin)) {
		if (!/^python(\d(\.\d+)?)?$/.test(name)) {
			rmSync(path.join(bin, name), { recursive: true, force: true });
		}
	}
	const lib = path.join(python, "lib");
	for (const embeddingLibrary of readdirSync(lib).filter((name) => /^libpython.*\.dylib$/.test(name))) {
		rmSync(path.join(lib, embeddingLibrary));
	}
	const needles = installedAt.map((text) => Buffer.from(text));
	for (const file of filesUnder(python)) {
		const bytes = readFileSync(file);
		if (!needles.some((needle) => bytes.includes(needle))) {
			continue;
		}
		if (bytes.includes(0)) {
			throw new Error(`${file} names the folder Python was installed in and is not text, so it cannot be corrected.`);
		}
		let text = bytes.toString("utf8");
		for (const where of installedAt) {
			text = text.replaceAll(where, placeholderPrefix);
		}
		writeFileSync(file, text);
	}
}

function addPython(resources: string): string {
	step("Copy Python into the app");
	const installed = managedPython();
	const python = path.join(resources, bundledPython[0]);
	run("ditto", [installed, python]);
	const interpreter = path.join(resources, ...bundledPython);
	const library = read(interpreter, ["-I", "-B", "-c", "import sysconfig; print(sysconfig.get_path('stdlib'))"]);
	const stdlib = path.join(python, "lib", path.basename(library));
	const sitePackages = path.join(stdlib, "site-packages");
	rmSync(sitePackages, { recursive: true, force: true });
	mkdirSync(sitePackages);
	forgetWhereItWasInstalled(python, [...new Set([installed, realpathSync(installed)])]);

	step("Install the packages uv.lock pins");
	const requirements = path.join(path.dirname(path.dirname(path.dirname(resources))), "requirements.txt");
	run("uv", [
		"export",
		"--quiet",
		"--locked",
		"--format",
		"requirements.txt",
		"--no-dev",
		"--extra",
		"claude",
		"--no-emit-project",
		"--no-header",
		"--output-file",
		requirements,
	]);
	run("uv", [
		"pip",
		"install",
		"--python",
		interpreter,
		"--target",
		sitePackages,
		"--link-mode",
		"copy",
		"--no-deps",
		"--require-hashes",
		"--only-binary",
		":all:",
		"-r",
		requirements,
	]);
	rmSync(path.join(sitePackages, "bin"), { recursive: true, force: true });
	rmSync(path.join(sitePackages, ".lock"), { force: true });

	step("Copy the tutor's Python code that git tracks");
	for (const file of trackedFiles(repositoryRoot, "src/gct")) {
		mkdirSync(path.dirname(path.join(sitePackages, "gct", file)), { recursive: true });
		copyFileSync(path.join(repositoryRoot, "src", "gct", file), path.join(sitePackages, "gct", file));
	}
	return stdlib;
}

function compilePython(resources: string, stdlib: string): void {
	step("Compile the app's Python ahead of time");
	run(path.join(resources, ...bundledPython), [
		"-I",
		"-B",
		"-m",
		"compileall",
		"-f",
		"-q",
		"-j",
		"0",
		"--invalidation-mode",
		"unchecked-hash",
		"-s",
		stdlib,
		stdlib,
	]);
}

function addSearchModel(resources: string): void {
	step("Fetch, check and copy the pinned search model");
	const interpreter = path.join(resources, ...bundledPython);
	run(interpreter, ["-I", "-B", "-m", "gct.search.model"]);
	const found = JSON.parse(
		read(interpreter, [
			"-I",
			"-B",
			"-c",
			"import json; from gct.search.model import PINNED, model_dir; print(json.dumps({'folder': str(model_dir()), 'files': [each.local for each in PINNED]}))",
		]),
	) as { folder: string; files: string[] };
	const carried = path.join(resources, bundledModels, path.basename(found.folder));
	mkdirSync(carried, { recursive: true });
	for (const file of found.files) {
		copyFileSync(path.join(found.folder, file), path.join(carried, file));
	}
}

function build(edition: Edition): void {
	const name = appNames[edition];
	const staging = path.join(repositoryRoot, "dist", `.building ${name}`);
	const stagedApp = path.join(staging, `${name}.app`);
	const resources = path.join(stagedApp, "Contents", "Resources");
	const final = builtApp(repositoryRoot, edition);
	rmSync(staging, { recursive: true, force: true });
	mkdirSync(staging, { recursive: true });
	try {
		makeWindowApp(edition, stagedApp);
		const stdlib = addPython(resources);
		addSearchModel(resources);
		compilePython(resources, stdlib);

		step("Turn off Electron's developer switches and sign the app for this Mac");
		turnOffDeveloperSwitches(electronFramework(stagedApp));
		openToEveryoneButChangedByNone(stagedApp);
		sign(stagedApp);

		step("Check the app before it replaces any earlier build");
		const checks = runTests(repositoryRoot, path.join(repositoryRoot, "desktop", "packaging", "prove-app.ts"), {
			GCT_BUILT_APP: stagedApp,
			GCT_BUILT_FROM: repositoryRoot,
			GCT_BUILD_TREES: staging,
		});
		if (checks !== 0) {
			throw new Error("The new app failed its checks.");
		}

		step("Put the app in place");
		putInPlace(stagedApp, final);
	} catch (error) {
		console.error(`\n${error instanceof Error ? error.message : String(error)}`);
		console.error(`The build stopped, so ${final} was left as it was.`);
		process.exitCode = 1;
		return;
	} finally {
		rmSync(staging, { recursive: true, force: true });
	}
	console.log(`\nBuilt ${final}`);
}

const edition = editionFromArguments(process.argv.slice(2));
const refusal = modelFolderRefusal(repositoryRoot, process.env);
if (edition === undefined) {
	console.error("Usage: npm run build-app");
	process.exitCode = 2;
} else if (refusal !== undefined) {
	console.error(refusal);
	process.exitCode = 1;
} else if (process.platform !== "darwin") {
	console.error("The app is built on a Mac, for that Mac.");
	process.exitCode = 1;
} else {
	process.umask(0o022);
	build(edition);
}
