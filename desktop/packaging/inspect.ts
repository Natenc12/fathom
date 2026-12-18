import { readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { isInside } from "../install.ts";

const unsafeNames = [
	/\.sqlite3?(-journal|-wal|-shm)?$/i,
	/^\.env(\..*)?$/,
	/^auth\.json$/,
	/-credentials\.json$/,
	/\.log$/i,
];

export function bundleProblems(app: string, forbidden: readonly string[]): string[] {
	const root = realpathSync(app);
	const needles = [...new Set(forbidden.filter((text) => text.length > 1))].map((text) => Buffer.from(text));
	const problems: string[] = [];
	for (const entry of readdirSync(app, { recursive: true, withFileTypes: true })) {
		const where = path.join(entry.parentPath, entry.name);
		const shown = path.relative(app, where);
		if (entry.isSymbolicLink()) {
			let real: string;
			try {
				real = realpathSync(where);
			} catch {
				problems.push(`${shown} is a broken link`);
				continue;
			}
			if (real !== root && !isInside(root, real)) {
				problems.push(`${shown} links outside the app, to ${real}`);
			}
			continue;
		}
		if (!entry.isFile()) {
			continue;
		}
		if (unsafeNames.some((pattern) => pattern.test(entry.name))) {
			problems.push(`${shown} is a database, key or log, which never ships`);
		}
		const bytes = readFileSync(where);
		for (const needle of needles) {
			if (bytes.includes(needle)) {
				problems.push(`${shown} names ${needle.toString()}`);
			}
		}
	}
	return problems;
}
