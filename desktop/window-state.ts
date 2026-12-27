import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { writePrivate } from "./private-file.ts";
import type { Frame } from "./renderer/contract.ts";
import { firstFrame, fits } from "./renderer/frame.ts";

export interface Rectangle {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface WindowState {
	bounds: Rectangle;
	maximized: boolean;
	fullScreen: boolean;
}

export const smallest = { width: 760, height: 520 } as const;

export const fallback: Rectangle = { x: 0, y: 0, width: 1100, height: 760 };

const fileName = "window.json";

function isNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rectangleOf(found: unknown): Rectangle | undefined {
	if (!isRecord(found)) {
		return undefined;
	}
	const { x, y, width, height } = found;
	return isNumber(x) && isNumber(y) && isNumber(width) && isNumber(height) ? { x, y, width, height } : undefined;
}

export function parsedState(text: string): WindowState | undefined {
	let found: unknown;
	try {
		found = JSON.parse(text);
	} catch {
		return undefined;
	}
	const bounds = isRecord(found) ? rectangleOf(found["bounds"]) : undefined;
	if (!isRecord(found) || bounds === undefined || bounds.width < smallest.width || bounds.height < smallest.height) {
		return undefined;
	}
	return { bounds, maximized: found["maximized"] === true, fullScreen: found["fullScreen"] === true };
}

export function onSomeDisplay(bounds: Rectangle, displays: readonly Rectangle[]): boolean {
	return displays.some((area) => {
		const overlap = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
		const top = bounds.y >= area.y - 8 && bounds.y < area.y + area.height - 48;
		return overlap >= 160 && top;
	});
}

export function restoredState(text: string | undefined, displays: readonly Rectangle[]): WindowState | undefined {
	const state = text === undefined ? undefined : parsedState(text);
	return state !== undefined && onSomeDisplay(state.bounds, displays) ? state : undefined;
}

export function stateFile(folder: string): string {
	return path.join(folder, fileName);
}

export function readState(folder: string, displays: readonly Rectangle[]): WindowState | undefined {
	try {
		return restoredState(readFileSync(stateFile(folder), "utf8"), displays);
	} catch {
		return undefined;
	}
}

export function writeState(folder: string, state: WindowState): void {
	keep(folder, { ...savedText(folder), ...state });
}

function write(folder: string, saved: object): void {
	mkdirSync(folder, { recursive: true });
	writePrivate(stateFile(folder), JSON.stringify(saved));
}

function keep(folder: string, saved: object): void {
	try {
		write(folder, saved);
	} catch (error) {
		console.error("How the window looked could not be saved.", error);
	}
}

export type Look = "light" | "dark";

export function parsedLook(text: string): Look | undefined {
	try {
		const found: unknown = JSON.parse(text);
		const look = isRecord(found) ? found["look"] : undefined;
		return look === "light" || look === "dark" ? look : undefined;
	} catch {
		return undefined;
	}
}

export function readLook(folder: string): Look | undefined {
	try {
		return parsedLook(readFileSync(stateFile(folder), "utf8"));
	} catch {
		return undefined;
	}
}

function savedText(folder: string): Record<string, unknown> {
	try {
		const found: unknown = JSON.parse(readFileSync(stateFile(folder), "utf8"));
		return isRecord(found) ? found : {};
	} catch {
		return {};
	}
}

export function writeLook(folder: string, look: Look | undefined): void {
	const rest: Record<string, unknown> = { ...savedText(folder) };
	delete rest["look"];
	keep(folder, look === undefined ? rest : { ...rest, look });
}

export function readFrame(folder: string): Frame {
	const saved = savedText(folder)["frame"];
	const { sidebar, panel, sidebarHidden }: Record<string, unknown> = isRecord(saved) ? saved : {};
	return {
		sidebar: fits("sidebar", sidebar) ? sidebar : firstFrame.sidebar,
		panel: fits("panel", panel) ? panel : firstFrame.panel,
		...(sidebarHidden === true ? { sidebarHidden } : {}),
	};
}

export function writeFrame(folder: string, frame: Frame): void {
	keep(folder, { ...savedText(folder), frame });
}

export function readUsedLibrary(folder: string): boolean {
	return savedText(folder)["usedLibrary"] === true;
}

export function writeUsedLibrary(folder: string): void {
	write(folder, { ...savedText(folder), usedLibrary: true });
}

export const saveDelay = 500;

export function savedAfterStill(
	save: () => void,
	delay: number = saveDelay,
	timers: { set: (run: () => void, ms: number) => unknown; clear: (timer: unknown) => void } = {
		set: (run, ms) => setTimeout(run, ms),
		clear: (timer) => {
			clearTimeout(timer as NodeJS.Timeout);
		},
	},
): { changed: () => void; now: () => void } {
	let waiting: unknown;
	return {
		changed: () => {
			if (waiting !== undefined) {
				timers.clear(waiting);
			}
			waiting = timers.set(() => {
				waiting = undefined;
				save();
			}, delay);
		},
		now: () => {
			if (waiting !== undefined) {
				timers.clear(waiting);
				waiting = undefined;
			}
			save();
		},
	};
}
