import fs, { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { writePrivate } from "./kept-question.ts";
import type { LibraryCalls } from "./main-helper.ts";
import type { Batch, ImportStep, ImportView, LeftImport, ShownFile } from "./preload-bridge.ts";

export interface KeptImport {
	step: (step: ImportStep) => void;
	ended: (view: ImportView) => void;
}

export interface KeepingImports {
	begin: (className: string, files: readonly string[], batch?: number) => KeptImport;
	waiting: (lots: readonly Batch[]) => void;
	classGone: (className: string, newName?: string) => void;
	stopping: () => void;
	closing: () => void;
	left: (library: Pick<LibraryCalls, "listClasses">) => Promise<LeftImport[] | null>;
}

interface Waiting extends LeftImport {
	batch?: number;
}

interface Saved extends LeftImport {
	began: number;
	added: number;
	waiting?: Waiting[];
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

function isSaved(value: unknown): value is Saved {
	return (
		isLeft(value) &&
		"began" in value &&
		typeof value.began === "number" &&
		"added" in value &&
		typeof value.added === "number" &&
		(!("waiting" in value) || (Array.isArray(value.waiting) && value.waiting.every(isLeft)))
	);
}

function savedIn(file: string): Record<string, Saved> {
	try {
		const found: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
		return typeof found === "object" && found !== null ? Object.fromEntries(Object.entries(found).filter((entry): entry is [string, Saved] => isSaved(entry[1]))) : {};
	} catch {
		return {};
	}
}

function addedSince(began: number, files: readonly ShownFile[]): number {
	return files.filter((each) => each.addedAt !== null && Date.parse(each.addedAt) >= began).length;
}

export function keepingImportsIn(folder: string, library: string): KeepingImports {
	const file = importFile(folder);
	let closing = false;
	let lost = false;
	let noting = 0;
	let reading: Saved | null = null;
	let waiting: Waiting[] = [];
	const save = (left: Saved | null, queue = waiting): void => {
		reading = left;
		waiting = queue;
		const others = Object.entries(savedIn(file)).filter(([each]) => each !== library);
		const all = waiting.length === 0 && (left === null || left.files.length === 0) ? others : [...others, [library, { className: "", files: [], began: 0, added: 0, ...left, waiting }]];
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
		begin: (className, files, batch) => {
			if (lost) {
				return { step: () => undefined, ended: () => undefined };
			}
			noting += 1;
			const mine = noting;
			const began = Math.floor(Date.now() / 1000) * 1000;
			const cutOff: string[] = [];
			let coming = files.map((each) => path.basename(each));
			let added = 0;
			save({ className, files: coming, began, added }, waiting.filter((each) => each.batch !== batch));
			return {
				step: (step) => {
					if (step.step !== "finished" || mine !== noting) {
						return;
					}
					const [done, ...rest] = coming;
					if (step.imported && step.length !== null) {
						added += 1;
					}
					if (closing && !step.imported && done !== undefined) {
						cutOff.push(done);
					}
					coming = rest;
					save({ className, files: [...cutOff, ...coming], began, added });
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
				save(null, []);
			}
		},
		waiting: (lots) => {
			if (!lost) {
				save(reading, lots.map(({ className, batch, paths }) => ({ className, batch, files: paths.map((each) => path.basename(each)) })));
			}
		},
		classGone: (className, newName) => {
			const followed = <Lot extends LeftImport>(lots: Lot[]): Lot[] => lots.flatMap((each) => (each.className !== className ? [each] : newName === undefined ? [] : [{ ...each, className: newName }]));
			if ([reading, ...waiting].some((each) => each?.className === className)) {
				save(followed(reading === null ? [] : [reading])[0] ?? null, followed(waiting));
			}
		},
		closing: () => {
			closing = true;
		},
		left: async (calls) => {
			const saved = savedIn(file)[library];
			if (saved === undefined || noting > 0 || waiting.length > 0) {
				return null;
			}
			const listed = await calls.listClasses();
			if (listed.shown !== "classes") {
				return null;
			}
			save(reading);
			const lots = [saved, ...(saved.waiting ?? [])];
			const left = listed.classes.flatMap(({ name, files: held }) => {
				const files = lots.flatMap((each) => (each.className !== name ? [] : each === saved ? each.files.slice(Math.max(0, addedSince(saved.began, held) - saved.added)) : each.files));
				return files.length === 0 ? [] : [{ className: name, files }];
			});
			return left.length === 0 ? null : left;
		},
	};
}
