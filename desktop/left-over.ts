import { lstatSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { importFile } from "./kept-import.ts";
import { draftsFile, leavingFile, questionFile } from "./kept-question.ts";
import { preloadFile } from "./saved-files.ts";
import { stateFile } from "./window-state.ts";

const halfWritten = /^(.+)\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/;
const longestWrite = 60_000;
const untilSecondLook = longestWrite + 5_000;

export function removeLeftOver(folder: string, now = Date.now()): void {
	const names = [questionFile, draftsFile, importFile, leavingFile, stateFile, preloadFile].map((file) => path.basename(file(folder)));
	let found: string[];
	try {
		found = readdirSync(folder);
	} catch {
		return;
	}
	for (const name of found.filter((each) => names.includes(halfWritten.exec(each)?.[1] ?? ""))) {
		const file = path.join(folder, name);
		try {
			const at = lstatSync(file);
			if (at.isFile() && now - at.mtimeMs > longestWrite) {
				rmSync(file);
			}
		} catch (error) {
			console.error("A half-written file could not be removed.", error);
		}
	}
}

export function removeLeftOverLater(folder: string): () => void {
	const waiting = setTimeout(() => {
		removeLeftOver(folder);
	}, untilSecondLook);
	waiting.unref();
	return () => {
		clearTimeout(waiting);
	};
}
