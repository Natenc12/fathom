import type { Trouble } from "./contract.ts";
import type { Message } from "./workspace.ts";

export const lineAppearsAfter = 200;
export const lineStaysFor = 400;
export const stillWorkingAfter = 10_000;

export const unfinished =
	"Something went wrong and this was not finished. Try again, and if it keeps happening, quit Fathom and open it again.";

export const pauseInTyping = 150;
export const restAfterTyping = 1000;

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

export const peeksAtOnce = 8;

export interface InTurn {
	run: <View>(call: () => Promise<View>) => Promise<View>;
	sendWaiting: () => void;
}

export function fewAtOnceNewestFirst(most: number): InTurn {
	let running = 0;
	const waiting: (() => void)[] = [];
	const ended = (): void => {
		running -= 1;
		if (running < most) {
			waiting.pop()?.();
		}
	};
	return {
		run: (call) =>
			new Promise((answer, fail) => {
				const send = (): void => {
					running += 1;
					call().then(answer, fail).finally(ended);
				};
				if (running < most) {
					send();
				} else {
					waiting.push(send);
				}
			}),
		sendWaiting: () => {
			for (const send of waiting.splice(0).reverse()) {
				send();
			}
		},
	};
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
