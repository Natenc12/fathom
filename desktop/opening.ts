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

export async function openOnceReady(ready: Promise<unknown>, start: () => void, refuse: (message: string) => void): Promise<void> {
	try {
		await ready;
		start();
	} catch (error) {
		refuse(whyItCannotOpen(error));
	}
}
