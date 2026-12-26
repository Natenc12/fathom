import { globSync } from "node:fs";

const layout = "checks/window-layout.test.ts";
const redraw = "checks/window-redraw.test.ts";

export const windowChecks: readonly string[] = [layout, redraw];

const shares = 2;

export const partsOnLinux: readonly string[] = Array.from({ length: shares }, (_, before) => `redraw-${String(before + 1)}`);

export const partsOnAMac: readonly string[] = ["windows", "rest"];

export const whatOnlyAMacShows = "mac";

export const alwaysOnAMac = (file: string): boolean => file.endsWith(layout);

export const parts: readonly string[] = [...partsOnLinux, ...partsOnAMac];

export interface Part {
	files: readonly string[];
	share?: string;
}

export function partCalled(name: string, root: string): Part {
	if (!parts.includes(name)) {
		throw new Error(`There is no part "${name}" of the tests. The parts are ${parts.join(", ")}.`);
	}
	if (partsOnLinux.includes(name)) {
		return { files: [redraw], share: `${String(partsOnLinux.indexOf(name) + 1)}/${String(shares)}` };
	}
	if (name === "windows") {
		return { files: windowChecks, share: whatOnlyAMacShows };
	}
	return {
		files: ["checks", "desktop"]
			.flatMap((folder) => globSync(`${folder}/**/*.test.ts`, { cwd: root }))
			.filter((file) => !windowChecks.includes(file))
			.sort(),
	};
}
