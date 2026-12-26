import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { isNewUserWithNoLibrary, type HelperCommand } from "./main-helper.ts";
import { listenerFile, speechFolder, type ListenerSource } from "./main-listen.ts";
import type { SignInCommand } from "./main-sign-in.ts";

export const helperModule = "gct.library.helper";
export const signInModule = "gct.providers.sign_in";
export const bundledPython = ["python", "bin", "python3"] as const;
export const bundledModels = "models";
export const appFolder = "app";
export const editionFile = "edition.json";
export const appNames = { app: "Fathom" } as const;
export const modelFolderVariable = "GCT_MODEL_DIR";

export type Edition = keyof typeof appNames;
export type Environment = Readonly<Record<string, string | undefined>>;

export class Refusal extends Error {}

export interface Setup {
	readonly name: string;
	readonly title: string;
	readonly helper: HelperCommand;
	readonly signIn: SignInCommand;
	readonly isNewUser: () => boolean;
	readonly listener: () => ListenerSource;
}

const rebuild = "Put a fresh copy of Fathom on this Mac (from the code, run npm run build-app), then open that copy.";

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
		isNewUser: isNewUserWithNoLibrary,
		listener: () => ({ kind: "development" }),
		helper: {
			command: "uv",
			args: ["run", "--project", repositoryRoot, "python", "-m", helperModule],
			cwd: repositoryRoot,
			env: environment,
		},
		signIn: {
			command: "uv",
			args: ["run", "--project", repositoryRoot, "python", "-m", signInModule],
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
		throw new Refusal(`This copy of Fathom is incomplete: ${file} is missing or unreadable. ${rebuild}`);
	}
	const edition = isRecord(found) ? found["edition"] : undefined;
	if (edition === "app") {
		return edition;
	}
	throw new Refusal(`This copy of Fathom does not say which app it is: ${file} names no known edition. ${rebuild}`);
}

function carried(resources: string, parts: readonly string[], kind: "file" | "folder"): string {
	const target = path.join(resources, ...parts);
	const root = realOrNothing(resources);
	const real = realOrNothing(target);
	const found = real === undefined ? undefined : statSync(real);
	const fits = kind === "file" ? found?.isFile() : found?.isDirectory();
	if (root === undefined || real === undefined || fits !== true || !isInside(root, real)) {
		throw new Refusal(`This copy of Fathom is incomplete: ${target} is missing or leaves the app. ${rebuild}`);
	}
	if (kind === "folder") {
		for (const entry of readdirSync(target, { recursive: true, withFileTypes: true })) {
			const inner = realOrNothing(path.join(entry.parentPath, entry.name));
			if (inner === undefined || !isInside(root, inner)) {
				throw new Refusal(
					`This copy of Fathom is incomplete: ${path.join(entry.parentPath, entry.name)} is broken or leaves the app. ${rebuild}`,
				);
			}
		}
	}
	return target;
}

export function builtListener(resources: string): ListenerSource {
	return { kind: "built", file: path.join(resources, speechFolder, listenerFile) };
}

function refuseInsideWorktree(name: string, resources: string): void {
	const worktree = worktreeOf(realOrNothing(resources) ?? resources);
	if (worktree === undefined) {
		return;
	}
	const bundle = path.basename(path.resolve(resources, "..", ".."));
	throw new Refusal(
		`This copy of ${name} is inside the git worktree ${worktree}, so it does not open: a copy there is kept away from your own library and Claude login. To use it as your own app, move ${bundle} out of that folder, for example into Applications, then open it again.`,
	);
}

export function packagedSetup(resources: string, environment: Environment, home: string): Setup {
	const name = appNames[editionOf(resources)];
	refuseInsideWorktree(name, resources);
	const python = carried(resources, bundledPython, "file");
	const models = carried(resources, [bundledModels], "folder");
	return {
		name,
		title: name,
		isNewUser: isNewUserWithNoLibrary,
		listener: () => builtListener(resources),
		helper: {
			command: python,
			args: ["-I", "-B", "-m", helperModule],
			cwd: home,
			env: { ...environment, [modelFolderVariable]: models },
		},
		signIn: {
			command: python,
			args: ["-I", "-B", "-m", signInModule],
			cwd: home,
			env: environment,
		},
	};
}
