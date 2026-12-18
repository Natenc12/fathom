import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isNewUserWithNoLibrary, type HelperCommand } from "./main-helper.ts";
import { listenerFile, speechFolder, type ListenerSource } from "./main-listen.ts";

export const helperModule = "gct.library.helper";
export const prepareModule = "gct.library.prepare";
export const bundledPython = ["python", "bin", "python3"] as const;
export const bundledModels = "models";
export const appFolder = "app";
export const editionFile = "edition.json";
export const appNames = { app: "Fathom", demo: "Fathom Demo" } as const;
export const demoLabel = "Demo · stand-in answers";
export const demoNote = "About this folder.txt";
export const demoPath = "/usr/bin:/bin";
export const modelFolderVariable = "GCT_MODEL_DIR";

export type Edition = keyof typeof appNames;
export type Environment = Readonly<Record<string, string | undefined>>;
export type ElectronFolder = "userData" | "sessionData" | "crashDumps";

export class Refusal extends Error {}

export interface DemoCopy {
	readonly data: string;
	readonly library: string;
	readonly home: string;
	readonly temp: string;
	readonly userData: string;
	readonly sessionData: string;
	readonly logs: string;
	readonly crashDumps: string;
}

export interface Setup {
	readonly name: string;
	readonly title: string;
	readonly label: string | undefined;
	readonly helper: HelperCommand;
	readonly demo: DemoCopy | undefined;
	readonly isNewUser: () => boolean;
	readonly listener: (userData: string) => ListenerSource;
}

const rebuild = "Build it again with npm run build-app.";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isInside(folder: string, target: string): boolean {
	const relative = path.relative(folder, target);
	return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function realOrNothing(target: string): string | undefined {
	try {
		return realpathSync(target);
	} catch {
		return undefined;
	}
}

function kindOf(target: string): "file" | "folder" | "link" | "other" | undefined {
	let found;
	try {
		found = lstatSync(target);
	} catch {
		return undefined;
	}
	if (found.isSymbolicLink()) {
		return "link";
	}
	if (found.isDirectory()) {
		return "folder";
	}
	return found.isFile() ? "file" : "other";
}

export function worktreeOf(checkout: string): string | undefined {
	for (let folder = path.resolve(checkout); ; folder = path.dirname(folder)) {
		let marker;
		try {
			marker = lstatSync(path.join(folder, ".git"));
		} catch {
			marker = undefined;
		}
		if (marker !== undefined) {
			return marker.isFile() ? folder : undefined;
		}
		if (path.dirname(folder) === folder) {
			return undefined;
		}
	}
}

const sandboxElectronFolder = path.join(".work", "electron");

export function sandboxUserData(codeFolder: string): string | undefined {
	const worktree = worktreeOf(codeFolder);
	return worktree === undefined ? undefined : path.join(worktree, sandboxElectronFolder);
}

export function developmentSetup(repositoryRoot: string, environment: Environment): Setup {
	return {
		name: appNames.app,
		title: appNames.app,
		label: undefined,
		demo: undefined,
		isNewUser: isNewUserWithNoLibrary,
		listener: (userData) => ({
			kind: "source",
			swift: path.join(repositoryRoot, "desktop", speechFolder, "listen.swift"),
			plist: path.join(repositoryRoot, "desktop", speechFolder, "Info.plist"),
			into: path.join(userData, speechFolder, listenerFile),
		}),
		helper: {
			command: "uv",
			args: ["run", "--project", repositoryRoot, "python", "-m", helperModule],
			cwd: repositoryRoot,
			env: environment,
		},
	};
}

export function editionOf(resources: string): Edition {
	const file = path.join(resources, appFolder, editionFile);
	let found: unknown;
	try {
		found = JSON.parse(readFileSync(file, "utf8"));
	} catch {
		throw new Refusal(`This copy of the tutor is incomplete: ${file} is missing or unreadable. ${rebuild}`);
	}
	const edition = isRecord(found) ? found["edition"] : undefined;
	if (edition === "app" || edition === "demo") {
		return edition;
	}
	throw new Refusal(`This copy of the tutor does not say which app it is: ${file} names no known edition. ${rebuild}`);
}

function carried(resources: string, parts: readonly string[], kind: "file" | "folder"): string {
	const target = path.join(resources, ...parts);
	const root = realOrNothing(resources);
	const real = realOrNothing(target);
	const found = real === undefined ? undefined : statSync(real);
	const fits = kind === "file" ? found?.isFile() : found?.isDirectory();
	if (root === undefined || real === undefined || fits !== true || !isInside(root, real)) {
		throw new Refusal(`This copy of the tutor is incomplete: ${target} is missing or leaves the app. ${rebuild}`);
	}
	if (kind === "folder") {
		for (const entry of readdirSync(target, { recursive: true, withFileTypes: true })) {
			const inner = realOrNothing(path.join(entry.parentPath, entry.name));
			if (inner === undefined || !isInside(root, inner)) {
				throw new Refusal(
					`This copy of the tutor is incomplete: ${path.join(entry.parentPath, entry.name)} is broken or leaves the app. ${rebuild}`,
				);
			}
		}
	}
	return target;
}

export function demoCopy(resources: string): DemoCopy {
	const bundle = path.resolve(resources, "..", "..");
	if (path.extname(bundle) !== ".app") {
		throw new Refusal(`The demo app is not inside an app bundle (${bundle}). ${rebuild}`);
	}
	if (bundle.split(path.sep).includes("AppTranslocation")) {
		throw new Refusal(
			"macOS opened this demo app from a temporary read-only place. Move it into a folder of your own, then open it again from there.",
		);
	}
	const data = path.join(path.dirname(bundle), `${path.basename(bundle, ".app")} data`);
	const electron = path.join(data, "electron");
	return {
		data,
		library: path.join(data, "library.sqlite3"),
		home: path.join(data, "home"),
		temp: path.join(data, "tmp"),
		userData: electron,
		sessionData: path.join(electron, "session"),
		logs: path.join(data, "logs"),
		crashDumps: path.join(data, "crash reports"),
	};
}

export function demoEnvironment(copy: DemoCopy, models: string): Environment {
	return {
		HOME: copy.home,
		TMPDIR: copy.temp,
		PATH: demoPath,
		GCT_PROVIDERS: "standin",
		GCT_LIBRARY: copy.library,
		[modelFolderVariable]: models,
	};
}

export function builtListener(resources: string): ListenerSource {
	return { kind: "built", file: path.join(resources, speechFolder, listenerFile) };
}

export function packagedSetup(resources: string, environment: Environment, home: string): Setup {
	const edition = editionOf(resources);
	const python = carried(resources, bundledPython, "file");
	const models = carried(resources, [bundledModels], "folder");
	if (edition === "app") {
		return {
			name: appNames.app,
			title: appNames.app,
			label: undefined,
			demo: undefined,
			isNewUser: isNewUserWithNoLibrary,
			listener: () => builtListener(resources),
			helper: {
				command: python,
				args: ["-I", "-B", "-m", helperModule],
				cwd: home,
				env: { ...environment, [modelFolderVariable]: models },
			},
		};
	}
	const demo = demoCopy(resources);
	return {
		name: appNames.demo,
		title: `${appNames.demo} · stand-in answers`,
		label: demoLabel,
		demo,
		isNewUser: () => false,
		listener: () => builtListener(resources),
		helper: {
			command: python,
			args: ["-I", "-B", "-m", helperModule, "--library", demo.library],
			cwd: demo.home,
			env: demoEnvironment(demo, models),
		},
	};
}

export function electronFolders(copy: DemoCopy): [ElectronFolder, string][] {
	return [
		["userData", copy.userData],
		["sessionData", copy.sessionData],
		["crashDumps", copy.crashDumps],
	];
}

const noteText =
	"Fathom Demo keeps this copy's classes, conversations and window data here.\nIt uses fictional course files and stand-in answers, never Claude. Delete this folder to start the demo afresh.\n";

export function makeDemoFolders(copy: DemoCopy): void {
	const notInTheWay = `Move it away, or put the demo app in a folder of its own, then open the app again.`;
	const found = kindOf(copy.data);
	if (found === undefined) {
		try {
			mkdirSync(copy.data);
			writeFileSync(path.join(copy.data, demoNote), noteText, { flag: "wx" });
		} catch (error) {
			throw new Refusal(`The demo could not make its folder ${copy.data}: ${String(error)}`);
		}
	} else if (found !== "folder" || kindOf(path.join(copy.data, demoNote)) !== "file") {
		throw new Refusal(`${copy.data} is already there and was not made by this demo. ${notInTheWay}`);
	}
	for (const folder of [copy.home, copy.temp, copy.userData, copy.sessionData, copy.logs, copy.crashDumps]) {
		const kind = kindOf(folder);
		if (kind === undefined) {
			try {
				mkdirSync(folder, { recursive: true });
			} catch (error) {
				throw new Refusal(`The demo could not make its folder ${folder}: ${String(error)}`);
			}
		} else if (kind !== "folder") {
			throw new Refusal(`${folder} is not a plain folder, so the demo cannot keep its data in it. ${notInTheWay}`);
		}
	}
	const library = kindOf(copy.library);
	if (library !== undefined && library !== "file") {
		throw new Refusal(`${copy.library} is not a plain file, so the demo will not open it. ${notInTheWay}`);
	}
}

export function preparation(helper: HelperCommand, copy: DemoCopy): HelperCommand {
	return {
		command: helper.command,
		args: ["-I", "-B", "-m", prepareModule, "--library", copy.library],
		cwd: helper.cwd,
		env: helper.env,
	};
}

export function prepared(how: HelperCommand): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile(how.command, how.args, { cwd: how.cwd, env: how.env, encoding: "utf8", timeout: 120_000 }, (error, stdout, stderr) => {
			let reply: unknown;
			try {
				reply = JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
			} catch {
				reply = undefined;
			}
			if (error === null && isRecord(reply) && reply["ok"] === true) {
				resolve(undefined);
				return;
			}
			const said = isRecord(reply) ? reply["error"] : undefined;
			resolve(
				typeof said === "string"
					? said
					: `The demo could not check its library and search model. ${stderr.trim().split("\n").at(-1) ?? ""}`.trim(),
			);
		});
	});
}
