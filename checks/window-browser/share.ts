import { test as runTest, type TestContext } from "node:test";
import { alwaysOnAMac, whatOnlyAMacShows } from "../parts.ts";

export function inShare(share: string, nth: number): boolean {
	const [, mine = "", of = ""] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(share) ?? [];
	if (mine === "" || Number(mine) > Number(of)) {
		throw new Error(`"${share}" is not a share of the tests, such as 1/2 or 2/2.`);
	}
	return nth % Number(of) === Number(mine) - 1;
}

const differsOnAMac = [
	/\bmeta\b|command|modifiers|\.key\([^,()]*,[^,()]*,[^,()]*,/i,
	/wheel|scroll|swipe/i,
	/focus-visible|outline/,
	/reduced-motion|reducedMotion/,
	/\bfont|measureText|(offset|client)Width|getClientRects/,
];

export function needsAMac(file: string, run: string): boolean {
	return alwaysOnAMac(file) || differsOnAMac.some((each) => each.test(run));
}

const share = process.env["FATHOM_WINDOW_SHARE"] ?? "1/1";

let named = 0;

export function test(name: string, options: { skip: string | false }, run: (t: TestContext) => Promise<void> | void): void {
	if (share === whatOnlyAMacShows ? needsAMac(process.argv[1] ?? "", String(run)) : inShare(share, named)) {
		void runTest(name, options, run);
	}
	named += 1;
}
