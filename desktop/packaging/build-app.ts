import { execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";
import { bundledModels, bundledPython } from "../main-helper.ts";
import { appName, builtApp, repositoryRoot } from "./layout.ts";
import { modelFolderRefusal } from "./model-folder.ts";

const desktopFolder = path.join(repositoryRoot, "desktop");
const outputFolder = path.dirname(builtApp);
const workFolder = path.join(outputFolder, ".work");
const stagedApp = path.join(workFolder, `${appName}.app`);
const contents = path.join(stagedApp, "Contents");
const resources = path.join(contents, "Resources");
const executable = appName;
const bundleIdentifier = "com.natenc12.grounded-class-tutor";
const leftOutOfApp = /(\.spec\.ts|\.test\.ts)$/;

function step(what: string): void {
	console.log(`\n== ${what}`);
}

function run(command: string, args: string[], cwd = repositoryRoot): void {
	execFileSync(command, args, { cwd, stdio: "inherit" });
}

function read(command: string, args: string[], cwd = repositoryRoot): string {
	return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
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
	if (!existsSync(path.join(electronPackage, "package.json"))) {
		step("Install the Node dependencies");
		run("npm", ["ci"]);
	}
	const app = path.join(electronPackage, "dist", "Electron.app");
	if (!existsSync(app)) {
		step("Unpack Electron");
		run(process.execPath, [path.join(electronPackage, "install.js")]);
	}
	return app;
}

function windowCode(): string[] {
	return read("git", ["ls-files", "-z", "--", "desktop"])
		.split("\0")
		.filter((file) => file !== "")
		.map((file) => path.relative("desktop", file))
		.filter((file) => !file.startsWith(`packaging${path.sep}`) && !leftOutOfApp.test(file))
		.filter((file) => existsSync(path.join(desktopFolder, file)));
}

function setInfo(key: string, value: string): void {
	run("plutil", ["-replace", key, "-string", value, path.join(contents, "Info.plist")]);
}

function makeWindowApp(electron: string, version: string): void {
	step("Copy Electron and name it");
	run("ditto", [electron, stagedApp]);
	renameSync(path.join(contents, "MacOS", "Electron"), path.join(contents, "MacOS", executable));
	setInfo("CFBundleExecutable", executable);
	setInfo("CFBundleName", appName);
	setInfo("CFBundleDisplayName", appName);
	setInfo("CFBundleIdentifier", bundleIdentifier);
	setInfo("CFBundleShortVersionString", version);
	setInfo("CFBundleVersion", version);
	setInfo("LSApplicationCategoryType", "public.app-category.education");
	run("plutil", ["-remove", "ElectronAsarIntegrity", path.join(contents, "Info.plist")]);
	rmSync(path.join(resources, "default_app.asar"));

	step("Copy the window's code");
	const appCode = path.join(resources, "app");
	for (const file of windowCode()) {
		mkdirSync(path.dirname(path.join(appCode, file)), { recursive: true });
		cpSync(path.join(desktopFolder, file), path.join(appCode, file));
	}
	writeFileSync(
		path.join(appCode, "package.json"),
		`${JSON.stringify({ name: "grounded-class-tutor", version, private: true, type: "module", main: "main.ts" }, null, "\t")}\n`,
	);
}

function managedPython(): string {
	const version = readFileSync(path.join(repositoryRoot, ".python-version"), "utf8").trim();
	run("uv", ["python", "install", "--managed-python", version]);
	const interpreter = read("uv", ["python", "find", "--managed-python", "--system", version]);
	const [prefix, basePrefix] = read(interpreter, [
		"-I",
		"-c",
		"import os, sys; print(os.path.realpath(sys.prefix)); print(os.path.realpath(sys.base_prefix))",
	]).split("\n");
	if (prefix === undefined || prefix !== basePrefix) {
		throw new Error(`${interpreter} is not a whole Python install that can be copied.`);
	}
	return prefix;
}

function addPython(): void {
	step("Copy a Python into the app");
	const python = path.join(resources, bundledPython[0]);
	run("ditto", [managedPython(), python]);
	const interpreter = path.join(resources, ...bundledPython);
	const minor = read(interpreter, ["-I", "-c", "import sys; print(f'python{sys.version_info[0]}.{sys.version_info[1]}')"]);
	const sitePackages = path.join(python, "lib", minor, "site-packages");
	for (const [folder, name] of [
		...readdirSync(sitePackages).map((name) => [sitePackages, name] as const),
		...readdirSync(path.join(python, "bin")).map((name) => [path.join(python, "bin"), name] as const),
	]) {
		if (/^pip(\d|-|$)/.test(name)) {
			rmSync(path.join(folder, name), { recursive: true });
		}
	}

	step("Install the tutor and what it needs into the app's Python");
	const requirements = path.join(workFolder, "requirements.txt");
	run("uv", [
		"export",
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
	const install = ["pip", "install", "--python", interpreter, "--target", sitePackages, "--link-mode", "copy", "--compile-bytecode", "--no-deps"];
	run("uv", [...install, "--require-hashes", "--only-binary", ":all:", "-r", requirements]);
	const wheels = path.join(workFolder, "wheel");
	run("uv", ["build", "--wheel", "--out-dir", wheels]);
	const [wheel, ...others] = readdirSync(wheels).filter((name) => name.endsWith(".whl"));
	if (wheel === undefined || others.length > 0) {
		throw new Error(`Expected one wheel of the tutor in ${wheels}.`);
	}
	run("uv", [...install, path.join(wheels, wheel)]);
	rmSync(path.join(sitePackages, "bin"), { recursive: true, force: true });
	for (const entry of readdirSync(sitePackages).filter((name) => name.endsWith(".dist-info"))) {
		rmSync(path.join(sitePackages, entry, "direct_url.json"), { force: true });
	}
}

function addSearchModel(): void {
	step("Fetch, check and copy the pinned search model");
	run("uv", ["run", "python", "-m", "gct.search.model"]);
	const fetched = read("uv", ["run", "python", "-c", "from gct.search.model import model_dir; print(model_dir())"]);
	cpSync(fetched, path.join(resources, bundledModels, path.basename(fetched)), {
		recursive: true,
		filter: (source) => !path.basename(source).startsWith("."),
	});
}

function build(): void {
	if (process.platform !== "darwin") {
		throw new Error("The app is built on a Mac, for that Mac.");
	}
	const refusal = modelFolderRefusal(repositoryRoot, process.env);
	if (refusal !== undefined) {
		console.error(refusal);
		process.exitCode = 1;
		return;
	}
	const electron = electronApp();
	const version = projectVersion();
	rmSync(workFolder, { recursive: true, force: true });
	mkdirSync(workFolder, { recursive: true });
	makeWindowApp(electron, version);
	addPython();
	addSearchModel();

	step("Prove the built app works");
	execFileSync(
		process.execPath,
		[path.join(repositoryRoot, "checks", "run-tests.ts"), path.join(desktopFolder, "packaging", "prove-app.ts")],
		{ cwd: repositoryRoot, stdio: "inherit", env: { ...process.env, GCT_BUILT_APP: stagedApp } },
	);

	step("Put the app in place");
	rmSync(builtApp, { recursive: true, force: true });
	renameSync(stagedApp, builtApp);
	rmSync(workFolder, { recursive: true, force: true });

	console.log(`\nBuilt ${builtApp}\nDrag it to Applications to install it.`);
}

build();
