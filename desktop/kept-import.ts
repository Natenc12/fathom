import fs, { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { writePrivate } from "./kept-question.ts";
import type { LibraryCalls } from "./main-helper.ts";
import type { ImportStep, ImportView, LeftImport } from "./preload-bridge.ts";

export interface KeptImport {
	step: (step: ImportStep) => void;
	ended: (view: ImportView) => void;
}

export interface KeepingImports {
	begin: (className: string, files: readonly string[]) => KeptImport;
	closing: () => void;
	left: (library: Pick<LibraryCalls, "listClasses">) => Promise<LeftImport | null>;
}

export function importFile(folder: string): string {
	return path.join(folder, "import.json");
}

function isLeft(value: unknown): value is LeftImport {
	return (
		typeof value === "object" &&
		value !== null &&
		"className" in value &&
		typeof value.className === "string" &&
		"files" in value &&
		Array.isArray(value.files) &&
		value.files.every((file) => typeof file === "string")
	);
}

function savedIn(file: string): Record<string, LeftImport> {
	try {
		const found: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
		return typeof found === "object" && found !== null ? Object.fromEntries(Object.entries(found).filter((entry): entry is [string, LeftImport] => isLeft(entry[1]))) : {};
	} catch {
		return {};
	}
}

export function keepingImportsIn(folder: string, library: string): KeepingImports {
	const file = importFile(folder);
	let closing = false;
	const save = (left: LeftImport | null): void => {
		const others = Object.entries(savedIn(file)).filter(([each]) => each !== library);
		const all = left === null || left.files.length === 0 ? others : [...others, [library, left]];
		try {
			if (all.length === 0) {
				rmSync(file, { force: true });
				return;
			}
			mkdirSync(folder, { recursive: true });
			writePrivate(file, JSON.stringify(Object.fromEntries(all)));
		} catch (error) {
			console.error("The files still to be added could not be noted.", error);
		}
	};
	return {
		begin: (className, files) => {
			const cutOff: string[] = [];
			let waiting = files.map((each) => path.basename(each));
			save({ className, files: waiting });
			return {
				step: (step) => {
					if (step.step !== "finished") {
						return;
					}
					const [done, ...rest] = waiting;
					if (closing && !step.imported && done !== undefined) {
						cutOff.push(done);
					}
					waiting = rest;
					save({ className, files: [...cutOff, ...waiting] });
				},
				ended: (view) => {
					if (!closing && view.shown !== "stopped") {
						save(null);
					}
				},
			};
		},
		closing: () => {
			closing = true;
		},
		left: async (calls) => {
			const saved = savedIn(file)[library];
			if (saved === undefined) {
				return null;
			}
			const listed = await calls.listClasses();
			if (listed.shown !== "classes") {
				return null;
			}
			save(null);
			const held = listed.classes.find((each) => each.name === saved.className);
			const files = saved.files.filter((name) => held?.files.some((each) => each.filename.normalize() === name.normalize()) === false);
			return files.length === 0 ? null : { className: saved.className, files };
		},
	};
}
