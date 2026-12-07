import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";

type NotAPromise<T> = T extends PromiseLike<unknown> ? never : T;

function makeFolder(prefix: string): string {
	return mkdtempSync(path.join(tmpdir(), prefix));
}

function removeFolder(folder: string): void {
	rmSync(folder, { recursive: true, force: true });
}

export function scratchFolder(
	t: Pick<TestContext, "after">,
	prefix = "scratch-",
): string {
	const folder = makeFolder(prefix);
	t.after(() => {
		removeFolder(folder);
	});
	return folder;
}

export async function inScratchFolderAsync<T>(
	prefix: string,
	work: (folder: string) => Promise<T>,
): Promise<T> {
	const folder = makeFolder(prefix);
	try {
		return await work(folder);
	} finally {
		removeFolder(folder);
	}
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
