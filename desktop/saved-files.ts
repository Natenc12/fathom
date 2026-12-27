import { randomUUID } from "node:crypto";
import fs, { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

export function replaceFile(file: string, text: string): void {
	mkdirSync(path.dirname(file), { recursive: true });
	const temporary = `${file}.${randomUUID()}.tmp`;
	try {
		fs.writeFileSync(temporary, text, { flag: "wx", flush: true });
		fs.renameSync(temporary, file);
	} catch (error) {
		rmSync(temporary, { force: true });
		throw error;
	}
}

function holds(file: string, text: string): boolean {
	try {
		return readFileSync(file, "utf8") === text;
	} catch {
		return false;
	}
}

export function keepFile(file: string, text: string): void {
	if (!holds(file, text)) {
		replaceFile(file, text);
	}
}

export function preloadFile(folder: string): string {
	return path.join(folder, "preload.js");
}
