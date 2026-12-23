import type { ChildProcess } from "node:child_process";

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
	if (child.pid === undefined) {
		return;
	}
	try {
		process.kill(-child.pid, signal);
	} catch {
		return;
	}
}

function groupGone(child: ChildProcess): boolean {
	if (child.pid === undefined) {
		return true;
	}
	try {
		process.kill(-child.pid, 0);
		return false;
	} catch (error) {
		return error instanceof Error && "code" in error && error.code === "ESRCH";
	}
}

function groupEnds(child: ChildProcess, within: number): Promise<boolean> {
	const giveUp = Date.now() + within;
	return new Promise((resolve) => {
		const check = setInterval(() => {
			const gone = groupGone(child);
			if (gone || Date.now() >= giveUp) {
				clearInterval(check);
				resolve(gone);
			}
		}, 50);
	});
}

export async function endGroup(child: ChildProcess, graceBeforeKill: number): Promise<void> {
	signalGroup(child, "SIGTERM");
	if (!(await groupEnds(child, graceBeforeKill))) {
		signalGroup(child, "SIGKILL");
		await groupEnds(child, graceBeforeKill);
	}
}
