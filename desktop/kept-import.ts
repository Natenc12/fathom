import fs, { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { writePrivate } from "./kept-question.ts";
import type { LibraryCalls } from "./main-helper.ts";
import type { ClassesView, ImportStep, ImportView, LeftImport, ShownFile, WaitingFiles } from "./preload-bridge.ts";

export interface KeptImport {
	step: (step: ImportStep) => void;
	ended: (view: ImportView) => void;
}

export interface KeepingImports {
	begin: (className: string, files: readonly string[], library: Listing) => KeptImport;
	waiting: (lots: readonly WaitingFiles[]) => void;
	classGone: (className: string, newName?: string) => void;
	libraryStarted: () => void;
	stopping: () => () => void;
	closing: () => void;
	left: (library: Listing) => Promise<LeftImport | null>;
}

interface WaitingLot {
	className: string;
	files: string[];
}

interface Saved extends LeftImport {
	held?: string[];
	added: number;
}

export function importFile(folder: string): string {
	return path.join(folder, "import.json");
}

function isLot(value: unknown): value is { className: string; files: string[] } {
	return typeof value === "object" && value !== null && "className" in value && typeof value.className === "string" && "files" in value && Array.isArray(value.files) && value.files.every((file) => typeof file === "string");
}

function isSaved(value: unknown): value is Saved {
	return (
		isLot(value) &&
		(!("held" in value) || (Array.isArray(value.held) && value.held.every((id) => typeof id === "string"))) &&
		"added" in value &&
		typeof value.added === "number" &&
		(!("waiting" in value) || (Array.isArray(value.waiting) && value.waiting.every(isLot)))
	);
}

function withWaitingRead(value: unknown): unknown {
	return isLot(value) && "waiting" in value ? { ...value, waiting: Array.isArray(value.waiting) ? value.waiting.filter(isLot) : [] } : value;
}

function savedIn(file: string): Record<string, Saved> {
	try {
		const found: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
		return typeof found === "object" && found !== null ? Object.fromEntries(Object.entries(found).map(([library, value]) => [library, withWaitingRead(value)]).filter((entry): entry is [string, Saved] => isSaved(entry[1]))) : {};
	} catch {
		return {};
	}
}

type Listing = Pick<LibraryCalls, "listClasses">;

function filesOf(listed: ClassesView, className: string): ShownFile[] | undefined {
	return listed.shown === "classes" ? (listed.classes.find((each) => each.name === className)?.files ?? []) : undefined;
}

function lotsOf(lots: readonly WaitingLot[], className: string, newName: string | undefined): WaitingLot[] {
	return lots.flatMap((each) => (each.className !== className ? [each] : newName === undefined ? [] : [{ ...each, className: newName }]));
}

function followed(saved: Saved, className: string, newName: string | undefined): Saved {
	const { files, waiting } = saved;
	const mine = saved.className === className;
	return { ...saved, className: mine ? (newName ?? "") : saved.className, files: mine && newName === undefined ? [] : files, ...(waiting === undefined ? {} : { waiting: lotsOf(waiting, className, newName) }) };
}

function newSince(held: string[] | undefined, files: readonly ShownFile[]): number {
	return held === undefined ? 0 : files.filter(({ id }) => !held.includes(id)).length;
}

export function keepingImportsIn(folder: string, library: string): KeepingImports {
	const file = importFile(folder);
	let closing = false;
	let lost = false;
	let before = savedIn(file)[library];
	const lastTime = (): Saved | undefined => before;
	let current: (Saved & { stopped: boolean }) | null = null;
	let waiting: { className: string; files: string[] }[] = [];
	const save = (): void => {
		const noted = current === null || current.stopped || current.files.length === 0 ? null : { className: current.className, files: current.files, added: current.added, ...(current.held === undefined ? {} : { held: current.held }) };
		const left: Saved | null = noted === null && waiting.length === 0 ? null : { ...(noted ?? { className: "", files: [], added: 0 }), waiting };
		const others = Object.entries(savedIn(file)).filter(([each]) => each !== library);
		const all = left === null ? others : [...others, [library, left]];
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
		begin: (className, files, calls) => {
			if (lost || closing) {
				return { step: () => undefined, ended: () => undefined };
			}
			const cutOff: string[] = [];
			let coming = files.map((each) => path.basename(each));
			const lot: NonNullable<typeof current> = { className, files: coming, added: 0, stopped: false };
			current = lot;
			const turn = waiting.findIndex((each) => each.className === className && isDeepStrictEqual(each.files, coming));
			waiting = waiting.filter((_each, at) => at !== turn);
			save();
			const heldBeforeItIsSent = calls.listClasses();
			void heldBeforeItIsSent.then(
				(listed) => {
					const held = filesOf(listed, className);
					if (current === lot && held !== undefined) {
						lot.held = held.map(({ id }) => id);
						save();
					}
				},
				() => undefined,
			);
			return {
				step: (step) => {
					if (step.step !== "finished" || current !== lot) {
						return;
					}
					const [done, ...rest] = coming;
					if (step.imported && step.length !== null) {
						lot.added += 1;
					}
					if (closing && !step.imported && done !== undefined) {
						cutOff.push(done);
					}
					coming = rest;
					lot.files = [...cutOff, ...coming];
					save();
				},
				ended: (view) => {
					if (closing || lost) {
						return;
					}
					const died = view.shown === "stopped";
					if (current === lot && (!died || lot.stopped)) {
						current = null;
						save();
					}
					lost = died;
				},
			};
		},
		waiting: (lots) => {
			if (!lost && !closing) {
				waiting = lots.map(({ className, paths }) => ({ className, files: paths.map((each) => path.basename(each)) }));
				save();
			}
		},
		classGone: (className, newName) => {
			if (before !== undefined) {
				before = followed(before, className, newName);
			}
			const mine = current?.className === className;
			if (current !== null && mine) {
				if (newName === undefined) {
					current = null;
				} else {
					current.className = newName;
				}
			}
			if (mine || waiting.some((each) => each.className === className)) {
				waiting = lotsOf(waiting, className, newName);
				save();
			}
		},
		libraryStarted: () => {
			before = undefined;
			save();
		},
		stopping: () => {
			const lot = current;
			if (!lost) {
				waiting = [];
				if (lot !== null) {
					lot.stopped = true;
				}
				save();
			}
			return () => {
				if (lot !== null && current === lot && !lost && !closing) {
					lot.stopped = false;
					save();
				}
			};
		},
		closing: () => {
			closing = true;
		},
		left: async (calls) => {
			if (lastTime() === undefined) {
				return null;
			}
			const listed = await calls.listClasses();
			const saved = lastTime();
			if (listed.shown !== "classes" || saved === undefined) {
				return null;
			}
			before = undefined;
			save();
			const files = listed.classes.some((each) => each.name === saved.className) ? saved.files.slice(Math.max(0, newSince(saved.held, filesOf(listed, saved.className) ?? []) - saved.added)) : [];
			const later = (saved.waiting ?? []).filter((lot) => lot.files.length > 0 && listed.classes.some((each) => each.name === lot.className));
			const [first, ...rest] = files.length === 0 ? later : [{ className: saved.className, files }, ...later];
			return first === undefined ? null : { ...first, ...(rest.length === 0 ? {} : { waiting: rest }) };
		},
	};
}
