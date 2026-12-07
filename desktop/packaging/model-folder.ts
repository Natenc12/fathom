import path from "node:path";

export const modelFolderVariable = "GCT_MODEL_DIR";

export function ticketSandbox(checkout: string): string | undefined {
	let folder = path.resolve(checkout);
	while (path.dirname(folder) !== folder) {
		if (path.basename(path.dirname(folder)).endsWith("-worktrees")) {
			return folder;
		}
		folder = path.dirname(folder);
	}
	return undefined;
}

function isInside(folder: string, target: string): boolean {
	const relative = path.relative(folder, target);
	return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

export function modelFolderRefusal(
	checkout: string,
	environment: Record<string, string | undefined>,
): string | undefined {
	const sandbox = ticketSandbox(checkout);
	if (sandbox === undefined) {
		return undefined;
	}
	const work = path.join(sandbox, ".work");
	const chosen = environment[modelFolderVariable]?.trim() ?? "";
	if (chosen !== "" && path.isAbsolute(chosen) && isInside(work, path.resolve(chosen))) {
		return undefined;
	}
	return [
		`This build runs in the ticket sandbox ${sandbox}, so it will not read or fetch the search model in the owner's own model folder.`,
		`Set ${modelFolderVariable} to an absolute path inside ${work}, for example:`,
		`  ${modelFolderVariable}=${path.join(work, "models")} npm run build-app`,
	].join("\n");
}
