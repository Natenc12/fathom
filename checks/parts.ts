import { globSync } from "node:fs";

const layout = "checks/window-layout.test.ts";
const redraw = "checks/window-redraw.test.ts";

export const windowChecks: readonly string[] = [layout, redraw];

const shares = 2;

const shared = (kind: string): readonly string[] => Array.from({ length: shares }, (_, before) => `${kind}-${String(before + 1)}`);

export const partsOnLinux: readonly string[] = shared("redraw");

export const windowPartsOnAMac: readonly string[] = shared("windows");

export const partsOnAMac: readonly string[] = [...windowPartsOnAMac, "rest"];

export const whatOnlyAMacShows = "mac ";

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
	const share = (among: readonly string[]): string => `${String(among.indexOf(name) + 1)}/${String(shares)}`;
	if (partsOnLinux.includes(name)) {
		return { files: [redraw], share: share(partsOnLinux) };
	}
	if (windowPartsOnAMac.includes(name)) {
		return { files: windowChecks, share: `${whatOnlyAMacShows}${share(windowPartsOnAMac)}` };
	}
	return {
		files: ["checks", "desktop"]
			.flatMap((folder) => globSync(`${folder}/**/*.test.ts`, { cwd: root }))
			.filter((file) => !windowChecks.includes(file))
			.sort(),
	};
}
