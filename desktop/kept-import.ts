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
	before?: unknown;
	waiting?: unknown;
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
		typeof value.added === "number"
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

function addedSince({ began, before, added }: Saved, files: readonly ShownFile[]): number {
	const since = files.filter((each) => each.addedAt !== null && Date.parse(each.addedAt) >= began).map((each) => each.filename.normalize());
	const ofEarlierLots = (Array.isArray(before) ? before : []).filter((each) => {
		const { name, ext } = path.parse(String(each).normalize());
		return since.some((held) => held === `${name}${ext}` || (held.startsWith(`${name} (`) && held.endsWith(`)${ext}`)));
	});
	return Math.max(0, since.length - ofEarlierLots.length - added);
}

export function keepingImportsIn(folder: string, library: string): KeepingImports {
	const file = importFile(folder);
	let closing = false;
	let lost = false;
	let noting = 0;
	let reading: Saved | null = null;
	let waiting: Waiting[] = [];
	const went: { className: string; name: string; at: number }[] = [];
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
			const before = went.filter((each) => each.className === className && each.at >= began).map((each) => each.name);
			let added = 0;
			save({ className, files: coming, began, before, added }, waiting.filter((each) => each.batch !== batch));
			return {
				step: (step) => {
					if (step.step !== "finished") {
						return;
					}
					const isNew = step.imported && step.length !== null;
					if (isNew) {
						went.push({ className, name: path.basename(step.file), at: Date.now() });
					}
					if (mine !== noting) {
						return;
					}
					const [done, ...rest] = coming;
					if (isNew) {
						added += 1;
					}
					if (closing && !step.imported && done !== undefined) {
						cutOff.push(done);
					}
					coming = rest;
					save({ className, files: [...cutOff, ...coming], began, before, added });
				},
				ended: (view) => {
					if (closing) {
						return;
					}
					if (view.shown === "stopped") {
						lost = true;
					} else if (mine === noting) {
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
			if (waiting.some((each) => each.className === className)) {
				save(reading, waiting.flatMap((each) => (each.className !== className ? [each] : newName === undefined ? [] : [{ ...each, className: newName }])));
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
			const lots = [saved, ...(Array.isArray(saved.waiting) ? saved.waiting.filter(isLeft) : [])];
			const left = listed.classes.flatMap(({ name, files: held }) => {
				const files = lots.flatMap((each) => (each.className !== name ? [] : each === saved ? each.files.slice(addedSince(saved, held)) : each.files));
				return files.length === 0 ? [] : [{ className: name, files }];
			});
			return left.length === 0 ? null : left;
		},
	};
}
