import type { AskView } from "./contract.ts";
import type { Message } from "./workspace.ts";

export const lineAppearsAfter = 200;
export const lineStaysFor = 400;
export const stillWorkingAfter = 10_000;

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

export function askPaced(
	call: () => Promise<AskView>,
	reply: (message: Message) => void,
	timers: Timers,
): void {
	const started = timers.now();
	const cancelLate = timers.after(stillWorkingAfter, () => {
		reply({ kind: "late" });
	});
	void call().then((view) => {
		cancelLate();
		timers.after(holdBeforeShowing(timers.now() - started), () => {
			reply({ kind: "asked", view });
		});
	});
}
