import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

function versionIn(file: string, name: string, ...inside: string[]): string {
	let found: unknown = JSON.parse(readFileSync(file, "utf8"));
	for (const key of [...inside, "version"]) {
		found = typeof found === "object" && found !== null ? (found as Record<string, unknown>)[key] : undefined;
	}
	if (typeof found !== "string") {
		throw new Error(`${file} names no version of ${name}.`);
	}
	return found;
}

export function lockedIsInstalled(checkout: string, name: string): boolean {
	const installed = path.join(checkout, "node_modules", name, "package.json");
	return existsSync(installed) && versionIn(installed, name) === versionIn(path.join(checkout, "package-lock.json"), name, "packages", `node_modules/${name}`);
}
