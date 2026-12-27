import { randomUUID } from "node:crypto";
import fs, { rmSync } from "node:fs";

export function writePrivate(file: string, text: string): void {
	const temporary = `${file}.${randomUUID()}.tmp`;
	const handle = fs.openSync(temporary, "wx", 0o600);
	try {
		try {
			fs.writeFileSync(handle, text, { flush: true });
		} finally {
			fs.closeSync(handle);
		}
		fs.renameSync(temporary, file);
	} catch (error) {
		rmSync(temporary, { force: true });
		throw error;
	}
}
