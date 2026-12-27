import { test as runTest, type TestContext } from "node:test";
import { alwaysOnAMac, whatLinuxShowsToo, whatOnlyAMacShows } from "../parts.ts";
import { slowChecks, usualSeconds } from "./slow-checks.ts";

export const secondsOf = (name: string): number => slowChecks.find(([start]) => name.startsWith(start))?.[1] ?? usualSeconds;

export function dealer(share: string): (seconds: number) => boolean {
	const deals = share.split(",").map((each) => {
		const [, mine = "", of = ""] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(each) ?? [];
		if (mine === "" || Number(mine) > Number(of)) {
			throw new Error(`"${share}" is not a share of the tests, such as 1/2, or 1/2,3/4 for the third quarter of the first half.`);
		}
		return { mine: Number(mine) - 1, dealt: Array.from({ length: Number(of) }, () => 0) };
	});
	return (seconds) =>
		deals.every(({ mine, dealt }) => {
			const next = dealt.indexOf(Math.min(...dealt));
			dealt[next] = (dealt[next] ?? 0) + seconds;
			return next === mine;
		});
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

const kind = [whatOnlyAMacShows, whatLinuxShowsToo].find((each) => share.startsWith(each));

const isMine = dealer(share.slice(kind?.length ?? 0));

export function test(name: string, options: { skip: string | false }, run: (t: TestContext) => Promise<void> | void): void {
	if (kind !== undefined && needsAMac(process.argv[1] ?? "", name, String(run)) !== (kind === whatOnlyAMacShows)) {
		return;
	}
	if (isMine(secondsOf(name))) {
		void runTest(name, options, run);
	}
}
