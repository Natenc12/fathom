import { globSync } from "node:fs";

/** Each window check file is most of a run on its own, so CI gives it a Mac of its own. */
const alone: ReadonlyMap<string, string> = new Map([
	["window-layout", "checks/window-layout.test.ts"],
	["window-redraw", "checks/window-redraw.test.ts"],
]);

export const parts: readonly string[] = [...alone.keys(), "rest"];

export function filesOf(part: string, root: string): string[] {
	const own = alone.get(part);
	if (own !== undefined) {
		return [own];
	}
	if (part !== "rest") {
		throw new Error(`There is no part "${part}" of the tests. The parts are ${parts.join(", ")}.`);
	}
	const elsewhere = new Set(alone.values());
	return ["checks", "desktop"]
		.flatMap((folder) => globSync(`${folder}/**/*.test.ts`, { cwd: root }))
		.filter((file) => !elsewhere.has(file))
		.sort();
}
