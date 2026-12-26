import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

function versionIn(file: string, ...inside: string[]): string {
	let found: unknown = JSON.parse(readFileSync(file, "utf8"));
	for (const name of [...inside, "version"]) {
		found = typeof found === "object" && found !== null ? (found as Record<string, unknown>)[name] : undefined;
	}
	if (typeof found !== "string") {
		throw new Error(`${file} names no version of Electron.`);
	}
	return found;
}

export function lockedElectronIsInstalled(checkout: string): boolean {
	const installed = path.join(checkout, "node_modules", "electron", "package.json");
	return existsSync(installed) && versionIn(installed) === versionIn(path.join(checkout, "package-lock.json"), "packages", "node_modules/electron");
}
