import { test as runTest, type TestContext } from "node:test";
import { alwaysOnAMac, whatOnlyAMacShows } from "../parts.ts";

export function inShare(share: string, nth: number): boolean {
	const [, mine = "", of = ""] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(share) ?? [];
	if (mine === "" || Number(mine) > Number(of)) {
		throw new Error(`"${share}" is not a share of the tests, such as 1/2 or 2/2.`);
	}
	return nth % Number(of) === Number(mine) - 1;
}

const aMacDoesItsOwnWay = [
	/\bmeta\b|command|modifiers|\.key\([^,()]*,[^,()]*,[^,()]*,/i,
	/wheel|swipe|scroll-?bars/i,
	/double click|quick presses|page keys/,
	/focus-visible|outline/,
	/reduced-?motion/i,
	/\bfont|measureText/,
];

export function needsAMac(file: string, name: string, run: string): boolean {
	return alwaysOnAMac(file) || aMacDoesItsOwnWay.some((each) => each.test(name) || each.test(run));
}

const share = process.env["FATHOM_WINDOW_SHARE"] ?? "1/1";

let named = 0;

export function test(name: string, options: { skip: string | false }, run: (t: TestContext) => Promise<void> | void): void {
	if (share === whatOnlyAMacShows ? needsAMac(process.argv[1] ?? "", name, String(run)) : inShare(share, named)) {
		void runTest(name, options, run);
	}
	named += 1;
}
