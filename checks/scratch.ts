import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

interface Ending {
	after: (done: () => void) => void;
}

type NotAPromise<T> = T extends PromiseLike<unknown> ? never : T;

function makeFolder(prefix: string): string {
	return mkdtempSync(path.join(tmpdir(), prefix));
}

function removeFolder(folder: string): void {
	rmSync(folder, { recursive: true, force: true });
}

export function scratchFolder(
	t: Ending,
	prefix = "scratch-",
): string {
	const folder = makeFolder(prefix);
	t.after(() => {
		removeFolder(folder);
	});
	return folder;
}

export function inScratchFolder<T>(
	prefix: string,
	work: (folder: string) => NotAPromise<T>,
): NotAPromise<T> {
	const folder = makeFolder(prefix);
	try {
		return work(folder);
	} finally {
		removeFolder(folder);
	}
}
