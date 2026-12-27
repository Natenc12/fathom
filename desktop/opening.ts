import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Refusal } from "./install.ts";

const fullDisk = ["ENOSPC", "EDQUOT"];
const notAllowed = ["EACCES", "EPERM", "EROFS"];

export function whyItCannotOpen(error: unknown): string {
	if (error instanceof Refusal) {
		return error.message;
	}
	const { code, path: file } = error instanceof Error ? (error as NodeJS.ErrnoException) : {};
	if (code !== undefined && fullDisk.includes(code)) {
		return "This Mac’s disk is full, so Fathom could not save a file it needs. Free up some space, then open Fathom again.";
	}
	if (code !== undefined && notAllowed.includes(code) && file !== undefined) {
		return `Fathom could not save a file it needs, because this Mac does not let it change this folder:\n\n${path.dirname(file)}\n\nIn Finder, choose Go > Go to Folder and paste that line. Check that you can add files there, then open Fathom again.`;
	}
	const detail = error instanceof Error ? error.message : String(error);
	return `Something went wrong while Fathom was opening. Open it again, and if it keeps happening, restart your Mac.\n\n${detail}`;
}

export async function openOnceReady<Opened>(ready: Promise<unknown>, start: () => Opened, refuse: (message: string) => void): Promise<Opened | undefined> {
	try {
		await ready;
		return start();
	} catch (error) {
		refuse(whyItCannotOpen(error));
		return undefined;
	}
}

interface Program {
	execPath: string;
	args: string[];
}

interface OneCopy {
	requestSingleInstanceLock: (program: Program) => boolean;
	on: (event: "second-instance", listener: (event: unknown, args: string[], folder: string, program: unknown) => void) => unknown;
	focus: (options: { steal: boolean }) => void;
	relaunch: (program?: Program) => void;
	quit: () => void;
}

interface OpenWindow {
	isDestroyed: () => boolean;
	isMinimized: () => boolean;
	restore: () => void;
	show: () => void;
}

function programOf(given: unknown): Program | undefined {
	const { execPath, args }: Partial<Record<keyof Program, unknown>> = typeof given === "object" && given !== null ? given : {};
	const known = typeof execPath === "string" && Array.isArray(args) && args.every((each) => typeof each === "string");
	return known && existsSync(execPath) ? { execPath, args } : undefined;
}

function tryToSaveIn(folder: string): void {
	const file = path.join(folder, `.opening-${String(process.pid)}`);
	try {
		mkdirSync(folder, { recursive: true });
		writeFileSync(file, "Fathom".repeat(1000));
	} finally {
		rmSync(file, { force: true });
	}
}

export function onlyCopy(app: OneCopy, folder: string, open: () => Promise<OpenWindow | undefined>, refuse: (message: string) => void): void {
	if (!app.requestSingleInstanceLock({ execPath: process.execPath, args: process.argv.slice(1) })) {
		try {
			tryToSaveIn(folder);
		} catch (error) {
			refuse(whyItCannotOpen(error));
			return;
		}
		app.quit();
		return;
	}
	const opened = open();
	let reopens = false;
	app.on("second-instance", (_event, _args, _folder, program) => {
		void opened.then((window) => {
			if (window === undefined || reopens) {
				return;
			}
			if (window.isDestroyed()) {
				reopens = true;
				app.relaunch(programOf(program));
				return;
			}
			if (window.isMinimized()) {
				window.restore();
			}
			window.show();
			app.focus({ steal: true });
		});
	});
}
