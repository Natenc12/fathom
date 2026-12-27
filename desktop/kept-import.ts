import fs, { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { writePrivate } from "./kept-question.ts";
import type { LibraryCalls } from "./main-helper.ts";
import type { ClassesView, ImportStep, ImportView, LeftImport, RefusedFiles, ShownFile, WaitingFiles } from "./preload-bridge.ts";

export interface KeptImport {
	step: (step: ImportStep) => void;
	ended: (view: ImportView) => void;
}

export interface KeepingImports {
	begin: (className: string, files: readonly string[], library: Listing) => KeptImport;
	waiting: (lots: readonly WaitingFiles[]) => void;
	refused: (lots: readonly RefusedFiles[]) => void;
	classGone: (className: string, newName?: string) => void;
	libraryStarted: () => void;
	stopping: () => () => void;
	closing: () => void;
	waitsFor: (className: string) => boolean;
	left: (library: Listing) => Promise<LeftImport | null>;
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

function isRefusedFile(value: unknown): value is RefusedFiles["files"][number] {
	return typeof value === "object" && value !== null && "file" in value && typeof value.file === "string" && "message" in value && typeof value.message === "string";
}

export function isRefusedFiles(value: unknown): value is RefusedFiles[] {
	return Array.isArray(value) && value.every((each: unknown) => typeof each === "object" && each !== null && "className" in each && typeof each.className === "string" && "files" in each && Array.isArray(each.files) && each.files.every(isRefusedFile));
}

function refusedIn(value: unknown): RefusedFiles[] {
	if (typeof value !== "object" || value === null || !("refused" in value) || !Array.isArray(value.refused)) {
		return [];
	}
	return value.refused.flatMap((each: unknown) => {
		if (typeof each !== "object" || each === null || !("className" in each) || typeof each.className !== "string" || !("files" in each) || !Array.isArray(each.files)) {
			return [];
		}
		const files = each.files.filter(isRefusedFile).map(({ file, message }) => ({ file, message }));
		return files.length === 0 ? [] : [{ className: each.className, files }];
	});
}

function savedEntry(value: unknown): Saved | undefined {
	const read = withWaitingRead(value);
	const refused = refusedIn(value);
	const left = isSaved(read) ? read : refused.length === 0 ? undefined : { className: "", files: [], added: 0 };
	return left && { ...left, refused };
}

function savedIn(file: string): Record<string, Saved> {
	try {
		const found: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
		return typeof found === "object" && found !== null ? Object.fromEntries(Object.entries(found).flatMap(([library, value]): [string, Saved][] => {
			const saved = savedEntry(value);
			return saved === undefined ? [] : [[library, saved]];
		})) : {};
	} catch {
		return {};
	}
}

type Listing = Pick<LibraryCalls, "listClasses">;

function filesOf(listed: ClassesView, className: string): ShownFile[] | undefined {
	return listed.shown === "classes" ? (listed.classes.find((each) => each.name === className)?.files ?? []) : undefined;
}

function lotsOf<Lot extends { className: string }>(lots: readonly Lot[], className: string, newName: string | undefined): Lot[] {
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
	let refusedBefore: RefusedFiles[] = before?.refused ?? [];
	let refused: RefusedFiles[] = [];
	const save = (): void => {
		const noted = current === null || current.stopped || current.files.length === 0 ? null : { className: current.className, files: current.files, added: current.added, ...(current.held === undefined ? {} : { held: current.held }) };
		const notAdded = [...refusedBefore, ...refused];
		const nothing: Saved = { className: "", files: [], added: 0 };
		const { className, files, added, held, waiting: later } = before ?? nothing;
		const untold: Saved = { className, files, added, ...(held === undefined ? {} : { held }), ...(later === undefined ? {} : { waiting: later }) };
		const adding: Saved = noted === null && waiting.length === 0 ? untold : { ...(noted ?? nothing), waiting };
		const left: Saved | null = adding.files.length === 0 && (adding.waiting ?? []).length === 0 && notAdded.length === 0 ? null : { ...adding, ...(notAdded.length === 0 ? {} : { refused: notAdded }) };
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
		refused: (lots) => {
			refused = lots.map(({ className, files }) => ({ className, files: files.map(({ file, message }) => ({ file: path.basename(file), message })) }));
			save();
		},
		classGone: (className, newName) => {
			const mine = current?.className === className;
			if (current !== null && mine) {
				if (newName === undefined) {
					current = null;
				} else {
					current.className = newName;
				}
			}
			if (mine || [...(before === undefined ? [] : [before, ...(before.waiting ?? [])]), ...waiting, ...refusedBefore, ...refused].some((each) => each.className === className)) {
				before &&= followed(before, className, newName);
				waiting = lotsOf(waiting, className, newName);
				refusedBefore = lotsOf(refusedBefore, className, newName);
				refused = lotsOf(refused, className, newName);
				save();
			}
		},
		libraryStarted: () => {
			before = undefined;
			refusedBefore = [];
			refused = [];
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
		waitsFor: (className) => waiting.some((lot) => lot.className === className && lot.files.length > 0),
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
			const notAdded = refusedBefore.filter((lot) => listed.classes.some((each) => each.name === lot.className));
			refusedBefore = [];
			refused = [...notAdded, ...refused];
			save();
			const files = listed.classes.some((each) => each.name === saved.className) ? saved.files.slice(Math.max(0, newSince(saved.held, filesOf(listed, saved.className) ?? []) - saved.added)) : [];
			const later = (saved.waiting ?? []).filter((lot) => lot.files.length > 0 && listed.classes.some((each) => each.name === lot.className));
			const [first, ...rest] = files.length === 0 ? later : [{ className: saved.className, files }, ...later];
			if (first === undefined && notAdded.length === 0) {
				return null;
			}
			return { ...(first ?? { className: "", files: [] }), ...(rest.length === 0 ? {} : { waiting: rest }), ...(notAdded.length === 0 ? {} : { refused: notAdded }) };
		},
	};
}
