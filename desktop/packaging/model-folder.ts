import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { isInside, modelFolderVariable, type Environment } from "../install.ts";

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

function throughLinks(target: string): string {
	let existing = target;
	for (;;) {
		try {
			return path.join(realpathSync(existing), path.relative(existing, target));
		} catch {
			const parent = path.dirname(existing);
			if (parent === existing) {
				return target;
			}
			existing = parent;
		}
	}
}

function why(chosen: string, worktree: string): string | undefined {
	const work = path.join(worktree, ".work");
	if (chosen.trim() === "") {
		return `${modelFolderVariable} is not set`;
	}
	if (!path.isAbsolute(chosen)) {
		return `${modelFolderVariable}=${chosen} is not an absolute path`;
	}
	const target = path.resolve(chosen);
	if (!isInside(work, target)) {
		return `${modelFolderVariable}=${chosen} is not inside ${work}`;
	}
	if (!isInside(path.join(throughLinks(worktree), ".work"), throughLinks(target))) {
		return `${modelFolderVariable}=${chosen} leads out of ${work} through a link`;
	}
	return undefined;
}

export function modelFolderRefusal(checkout: string, environment: Environment): string | undefined {
	const worktree = worktreeOf(checkout);
	if (worktree === undefined) {
		return undefined;
	}
	const work = path.join(worktree, ".work");
	const problem = why(environment[modelFolderVariable] ?? "", worktree);
	if (problem === undefined) {
		return undefined;
	}
	return [
		`This build runs in the git worktree ${worktree}, so it will not read or fetch the search model in your own model folder: ${problem}.`,
		`Set ${modelFolderVariable} to an absolute path inside ${work}, for example:`,
		`  export ${modelFolderVariable}="${path.join(work, "models")}"`,
		"  npm run build-app",
	].join("\n");
}
