import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

export const swappedFilesVariable = "SWAPPED_FILES";

function readSwaps(): Map<string, string> {
	const manifest = process.env[swappedFilesVariable];
	if (manifest === undefined || manifest === "") {
		return new Map();
	}
	const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"));
	if (typeof parsed !== "object" || parsed === null) {
		throw new TypeError(`${swappedFilesVariable} must name a file holding one object.`);
	}
	return new Map(
		Object.entries(parsed).map(([file, replacement]): [string, string] => {
			if (typeof replacement !== "string") {
				throw new TypeError(`${swappedFilesVariable}: each file must map to a file holding its stand-in.`);
			}
			return [pathToFileURL(file).href, replacement];
		}),
	);
}

const swaps = readSwaps();

if (swaps.size > 0) {
	registerHooks({
		load(url, context, nextLoad) {
			const loaded = nextLoad(url, context);
			const replacement = swaps.get(url);
			return replacement === undefined
				? loaded
				: { ...loaded, source: readFileSync(replacement, "utf8") };
		},
	});
}
