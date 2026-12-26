import { randomUUID } from "node:crypto";
import fs, { constants, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function replaceFile(file: string, text: string): void {
	mkdirSync(path.dirname(file), { recursive: true });
	const temporary = `${file}.${randomUUID()}.tmp`;
	const handle = fs.openSync(temporary, "wx", 0o600);
	try {
		try {
			fs.writeFileSync(handle, text, { flush: true });
		} finally {
			fs.closeSync(handle);
		}
		fs.renameSync(temporary, file);
	} catch (error) {
		rmSync(temporary, { force: true });
		throw error;
	}
}

const unfinished = /^(?<name>.+)\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/;
const longestSave = 60_000;

export function removeUnfinished(folder: string, files: readonly string[], now = Date.now()): void {
	const names = new Set(files.map((file) => path.basename(file)));
	const quietly = (what: () => void): void => {
		try {
			what();
		} catch (error) {
			console.error("An unfinished copy of one of Fathom’s own files could not be removed.", error);
		}
	};
	quietly(() => {
		const left = fs.readdirSync(folder).filter((each) => names.has(unfinished.exec(each)?.groups?.["name"] ?? ""));
		for (const file of left.map((each) => path.join(folder, each))) {
			quietly(() => {
				const found = fs.lstatSync(file, { throwIfNoEntry: false });
				if (found?.isFile() === true && now - found.mtimeMs > longestSave) {
					fs.unlinkSync(file);
				}
			});
		}
	});
}

export function removeUnfinishedNowAndSoon(folder: string, files: readonly string[]): void {
	removeUnfinished(folder, files);
	setTimeout(() => {
		removeUnfinished(folder, files);
	}, 1.5 * longestSave).unref();
}

function holds(file: string, text: string): boolean {
	try {
		return readFileSync(file, "utf8") === text;
	} catch {
		return false;
	}
}

export function keepFile(file: string, text: string): void {
	if (!holds(file, text)) {
		replaceFile(file, text);
	}
}

function wholeIn<Value>(file: string, isWhole: (value: unknown) => value is Value): [string, Value][] {
	try {
		const found: unknown = JSON.parse(fs.readFileSync(file, { encoding: "utf8", flag: constants.O_RDONLY | constants.O_NOFOLLOW }));
		return isRecord(found) ? Object.entries(found).filter((entry): entry is [string, Value] => isWhole(entry[1])) : [];
	} catch (error) {
		if (error instanceof SyntaxError || (error instanceof Error && "code" in error && error.code === "ENOENT")) {
			return [];
		}
		throw error;
	}
}

export interface SavedForLibrary<Value> {
	read: () => Value | undefined;
	write: (value: Value | undefined) => void;
}

export function savedForLibrary<Value>(file: string, library: string, isWhole: (value: unknown) => value is Value): SavedForLibrary<Value> {
	return {
		read: () => wholeIn(file, isWhole).find(([each]) => each === library)?.[1],
		write: (value) => {
			const others = wholeIn(file, isWhole).filter(([each]) => each !== library);
			const all = value === undefined ? others : [...others, [library, value] as const];
			if (all.length === 0) {
				rmSync(file, { force: true });
			} else {
				replaceFile(file, JSON.stringify(Object.fromEntries(all)));
			}
		},
	};
}
