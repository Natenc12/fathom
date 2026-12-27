import { globSync } from "node:fs";

const layout = "checks/window-layout.test.ts";
const redraw = "checks/window-redraw.test.ts";

export const windowChecks: readonly string[] = [layout, redraw];

export const startsPrograms: readonly string[] = ["checks/run-tests.test.ts", "desktop/packaging/speech-build.test.ts"];

const shared = (kind: string, among: number): readonly string[] => Array.from({ length: among }, (_, before) => `${kind}-${String(before + 1)}`);

export const partsOnLinux: readonly string[] = shared("redraw", 2);

export const othersOnMainsMacs: readonly string[] = shared("others", 2);

export const windowPartsOnAMac: readonly string[] = shared("windows", 3);

export const programs = "programs";

export const rest = "rest";

export const redrawPartsOnAMac: readonly string[] = [...windowPartsOnAMac, rest];

export const partsOnAMac: readonly string[] = [...redrawPartsOnAMac, programs];

export const whatOnlyAMacShows = "mac ";

export const whatLinuxShowsToo = "others ";

export const alwaysOnAMac = (file: string): boolean => file.endsWith(layout);

export const parts: readonly string[] = [...partsOnLinux, ...othersOnMainsMacs, ...partsOnAMac];

export interface Part {
	files: readonly string[];
	shareOf: (file: string) => string;
}

function testsWithoutAWindow(root: string): string[] {
	return ["checks", "desktop"]
		.flatMap((folder) => globSync(`${folder}/**/*.test.ts`, { cwd: root }))
		.filter((file) => !windowChecks.includes(file))
		.sort();
}

export const everyTestFile = (root: string): string[] => [...windowChecks, ...testsWithoutAWindow(root)];

const sideBySide = 4;

const processorsThatKeepsBusy = 2;

export function sharesSideBySide(file: string, idleProcessors: number, share = "1/1"): string[] {
	if (!windowChecks.includes(file) || idleProcessors <= processorsThatKeepsBusy) {
		return [share];
	}
	return Array.from({ length: sideBySide }, (_, before) => `${share},${String(before + 1)}/${String(sideBySide)}`);
}

export function partCalled(name: string, root: string): Part {
	if (!parts.includes(name)) {
		throw new Error(`There is no part "${name}" of the tests. The parts are ${parts.join(", ")}.`);
	}
	const share = (among: readonly string[]): string => `${String(among.indexOf(name) + 1)}/${String(among.length)}`;
	const onLinux = partsOnLinux.includes(name);
	const onMainsMacs = othersOnMainsMacs.includes(name);
	const shareOf = (file: string): string => {
		if (!windowChecks.includes(file)) {
			return "1/1";
		}
		if (onMainsMacs) {
			return `${whatLinuxShowsToo}${share(othersOnMainsMacs)}`;
		}
		return onLinux ? share(partsOnLinux) : `${whatOnlyAMacShows}${share(file === layout ? windowPartsOnAMac : redrawPartsOnAMac)}`;
	};
	if (onLinux || onMainsMacs) {
		return { files: [redraw], shareOf };
	}
	if (windowPartsOnAMac.includes(name)) {
		return { files: windowChecks, shareOf };
	}
	if (name === programs) {
		return { files: startsPrograms, shareOf };
	}
	return { files: [...testsWithoutAWindow(root).filter((file) => !startsPrograms.includes(file)), redraw], shareOf };
}
