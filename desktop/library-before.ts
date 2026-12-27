import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { importFile } from "./kept-import.ts";
import { draftsFile, questionFile } from "./kept-question.ts";
import { usualPlaces, type UsedBefore } from "./main-helper.ts";
import { readUsedLibrary, writeUsedLibrary } from "./window-state.ts";

const olderCopy = /^tutor\.before-upgrade-to-v[0-9]+(?:-[0-9]+)?\.sqlite3$/;
const usualLibrary = "";

function keptFor(file: string): boolean {
	try {
		const found: unknown = JSON.parse(readFileSync(file, "utf8"));
		return typeof found === "object" && found !== null && !Array.isArray(found) && Object.hasOwn(found, usualLibrary);
	} catch {
		return false;
	}
}

function holdsOlderCopy(folder: string): boolean {
	try {
		return readdirSync(folder).some((name) => olderCopy.test(name));
	} catch {
		return false;
	}
}

function keptFilesShowOne(folder: string): boolean {
	return [questionFile(folder), draftsFile(folder), importFile(folder)].some(keptFor) || usualPlaces().some((library) => holdsOlderCopy(path.dirname(library)));
}

export function usedBeforeIn(folder: string, library: string): UsedBefore {
	if (library !== usualLibrary) {
		return { was: () => false, note: () => undefined };
	}
	let noted = readUsedLibrary(folder);
	let used = noted || keptFilesShowOne(folder);
	return {
		was: () => used,
		note: () => {
			used = true;
			if (noted) {
				return;
			}
			noted = true;
			try {
				writeUsedLibrary(folder);
			} catch (error) {
				console.error("That there is a library could not be noted.", error);
			}
		},
	};
}
