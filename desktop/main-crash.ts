import type { MessageBoxOptions } from "electron";

export const afterCrash = "--after-crash";
export const soonAgain = 60_000;

export const crashedAgain = {
	type: "error",
	message: "Fathom’s window stopped working again.",
	detail: "Your classes, files and saved chats are still on this Mac. Try once more, or quit Fathom and open it again later.",
	buttons: ["Try again", "Quit Fathom"],
	defaultId: 0,
	cancelId: 1,
} satisfies MessageBoxOptions;

interface App {
	relaunch: (options: { args: string[] }) => void;
	quit: () => void;
	once: (event: "before-quit", quitting: () => void) => unknown;
}

export function restartAfterCrash(
	app: App,
	started: { arguments: readonly string[]; at: number },
	ask: (question: MessageBoxOptions) => Promise<{ response: number }>,
	now: () => number = Date.now,
): (reason: string) => Promise<void> {
	let ending = false;
	app.once("before-quit", () => {
		ending = true;
	});
	return async (reason) => {
		if (reason === "clean-exit" || ending) {
			return;
		}
		ending = true;
		const again = started.arguments.includes(afterCrash) && now() - started.at < soonAgain;
		if (!again || (await ask(crashedAgain)).response === 0) {
			app.relaunch({ args: [...started.arguments.filter((each) => each !== afterCrash), afterCrash] });
		}
		app.quit();
	};
}
