import type { Trouble } from "./contract.ts";
import type { Message } from "./workspace.ts";

export const lineAppearsAfter = 200;
export const lineStaysFor = 400;
export const stillWorkingAfter = 10_000;

export const unfinished =
	"Something went wrong and this was not finished. Try again, and if it keeps happening, quit Fathom and open it again.";

export const pauseInTyping = 150;
export const restAfterTyping = 1000;
export const wordsAreHeardFor = 4000;

export function holdBeforeShowing(elapsed: number): number {
	return elapsed < lineAppearsAfter ? 0 : Math.max(0, lineAppearsAfter + lineStaysFor - elapsed);
}

export interface Timers {
	now: () => number;
	after: (milliseconds: number, run: () => void) => () => void;
}

export function realTimers(): Timers {
	return {
		now: () => Date.now(),
		after: (milliseconds, run) => {
			const timer = setTimeout(run, milliseconds);
			return () => {
				clearTimeout(timer);
			};
		},
	};
}

export function orUnfinished<View>(call: Promise<View>): Promise<View | Trouble> {
	return call.catch((): Trouble => ({ shown: "problem", message: unfinished }));
}

export function askPaced<View>(
	call: () => Promise<View>,
	reply: (message: Message) => void,
	timers: Timers,
	arrived: (view: View | Trouble) => Message,
): void {
	const started = timers.now();
	const cancelLate = timers.after(stillWorkingAfter, () => {
		reply({ kind: "late" });
	});
	void orUnfinished(call()).then((view) => {
		cancelLate();
		timers.after(holdBeforeShowing(timers.now() - started), () => {
			reply(arrived(view));
		});
	});
}
