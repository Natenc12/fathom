import path from "node:path";
import type { LibraryCalls } from "./main-helper.ts";
import type { ImportStep, ImportView, LeftImport, ShownFile } from "./preload-bridge.ts";
import { isRecord, savedForLibrary } from "./saved-files.ts";

export interface KeptImport {
	step: (step: ImportStep) => void;
	ended: (view: ImportView) => void;
}

export interface KeepingImports {
	begin: (className: string, files: readonly string[]) => KeptImport;
	stopping: () => void;
	closing: () => void;
	left: (library: Pick<LibraryCalls, "listClasses">) => Promise<LeftImport | null>;
}

interface Saved extends LeftImport {
	began: number;
	added: number;
}

export function importFile(folder: string): string {
	return path.join(folder, "import.json");
}

function isSaved(value: unknown): value is Saved {
	if (!isRecord(value)) {
		return false;
	}
	const { className, files, began, added } = value;
	return typeof className === "string" && Array.isArray(files) && files.every((file) => typeof file === "string") && typeof began === "number" && typeof added === "number";
}

function addedSince(began: number, files: readonly ShownFile[]): number {
	return files.filter((each) => each.addedAt !== null && Date.parse(each.addedAt) >= began).length;
}

export function keepingImportsIn(folder: string, library: string): KeepingImports {
	const kept = savedForLibrary(importFile(folder), library, isSaved);
	let closing = false;
	let lost = false;
	let noting = 0;
	const save = (left: Saved | null): void => {
		try {
			kept.write(left === null || left.files.length === 0 ? undefined : left);
		} catch (error) {
			console.error("The files still to be added could not be noted.", error);
		}
	};
	const read = (): Saved | undefined => {
		try {
			return kept.read();
		} catch (error) {
			console.error("The files still to be added could not be read.", error);
			return undefined;
		}
	};
	return {
		begin: (className, files) => {
			if (lost) {
				return { step: () => undefined, ended: () => undefined };
			}
			noting += 1;
			const mine = noting;
			const began = Math.floor(Date.now() / 1000) * 1000;
			const cutOff: string[] = [];
			let waiting = files.map((each) => path.basename(each));
			let added = 0;
			save({ className, files: waiting, began, added });
			return {
				step: (step) => {
					if (step.step !== "finished" || mine !== noting) {
						return;
					}
					const [done, ...rest] = waiting;
					if (step.imported && step.length !== null) {
						added += 1;
					}
					if (closing && !step.imported && done !== undefined) {
						cutOff.push(done);
					}
					waiting = rest;
					save({ className, files: [...cutOff, ...waiting], began, added });
				},
				ended: (view) => {
					if (mine !== noting || closing) {
						return;
					}
					if (view.shown === "stopped") {
						lost = true;
					} else {
						save(null);
					}
				},
			};
		},
		stopping: () => {
			if (!lost) {
				noting += 1;
				save(null);
			}
		},
		closing: () => {
			closing = true;
		},
		left: async (calls) => {
			const saved = read();
			if (saved === undefined || noting > 0) {
				return null;
			}
			const listed = await calls.listClasses();
			if (listed.shown !== "classes") {
				return null;
			}
			save(null);
			const held = listed.classes.find((each) => each.name === saved.className);
			if (held === undefined) {
				return null;
			}
			const files = saved.files.slice(Math.max(0, addedSince(saved.began, held.files) - saved.added));
			return files.length === 0 ? null : { className: saved.className, files };
		},
	};
}
