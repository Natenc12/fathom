import { globSync } from "node:fs";

const onAMacOfTheirOwn: ReadonlyMap<string, string> = new Map([
	["window-layout", "checks/window-layout.test.ts"],
	["window-redraw", "checks/window-redraw.test.ts"],
]);

export const parts: readonly string[] = [...onAMacOfTheirOwn.keys(), "rest"];

export function filesOf(part: string, root: string): string[] {
	const own = onAMacOfTheirOwn.get(part);
	if (own !== undefined) {
		return [own];
	}
	if (part !== "rest") {
		throw new Error(`There is no part "${part}" of the tests. The parts are ${parts.join(", ")}.`);
	}
	const elsewhere = new Set(onAMacOfTheirOwn.values());
	return ["checks", "desktop"]
		.flatMap((folder) => globSync(`${folder}/**/*.test.ts`, { cwd: root }))
		.filter((file) => !elsewhere.has(file))
		.sort();
}
