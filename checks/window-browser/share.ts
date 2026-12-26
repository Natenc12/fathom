import { test as runTest, type TestContext } from "node:test";

export function inShare(share: string, nth: number): boolean {
	const [, mine = "", of = ""] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(share) ?? [];
	if (mine === "" || Number(mine) > Number(of)) {
		throw new Error(`"${share}" is not a share of the tests, such as 1/2 or 2/2.`);
	}
	return nth % Number(of) === Number(mine) - 1;
}

const share = process.env["FATHOM_WINDOW_SHARE"] ?? "1/1";

let named = 0;

type Check = (t: TestContext) => Promise<void> | void;

export function test(name: string, ...given: [Check] | [{ skip: string | false }, Check]): void {
	if (inShare(share, named)) {
		const [options, run] = given.length === 1 ? [{}, given[0]] : given;
		void runTest(name, options, run);
	}
	named += 1;
}
