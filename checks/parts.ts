import { globSync } from "node:fs";

export const windowChecks: readonly string[] = ["checks/window-layout.test.ts", "checks/window-redraw.test.ts"];

const shares = 2;

export const parts: readonly string[] = [...Array.from({ length: shares }, (_, before) => `windows-${String(before + 1)}`), "rest"];

export interface Part {
	files: readonly string[];
	share?: string;
}

export function partCalled(name: string, root: string): Part {
	const at = parts.indexOf(name);
	if (at === -1) {
		throw new Error(`There is no part "${name}" of the tests. The parts are ${parts.join(", ")}.`);
	}
	if (name !== "rest") {
		return { files: windowChecks, share: `${String(at + 1)}/${String(shares)}` };
	}
	return {
		files: ["checks", "desktop"]
			.flatMap((folder) => globSync(`${folder}/**/*.test.ts`, { cwd: root }))
			.filter((file) => !windowChecks.includes(file))
			.sort(),
	};
}
