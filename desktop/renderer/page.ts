import type { TutorBridge } from "./contract.ts";
import { mount } from "./mount.ts";
import { performOne } from "./perform.ts";
import type { PageRoot, Send } from "./mount.ts";
import type { Message } from "./workspace.ts";

declare const document: {
	getElementById: (id: string) => PageRoot | null;
};

declare const tutor: TutorBridge;

declare const navigator: { clipboard: { writeText: (text: string) => Promise<void> } };
declare const window: { addEventListener: (type: "beforeunload" | "focus", listener: () => void) => void };
declare function setInterval(run: () => void, ms: number): unknown;

const clockNow = (): Message => ({ kind: "clock", clock: { at: Date.now(), hour: new Date().getHours() } });

let opened = false;

const perform: Send = (requests, reply) => {
	const launching = (message: Message): void => {
		reply(message);
		if (message.kind === "classes" && !opened) {
			opened = true;
			reply({ kind: "launch" });
		}
	};
	for (const request of requests) {
		performOne(request, launching, tutor, navigator.clipboard);
	}
};

const root = document.getElementById("app");

if (root !== null) {
	const dispatch = mount(root, perform, undefined, { pathsOf: (files) => tutor.pathsOfDropped(files) });
	dispatch(clockNow());
	setInterval(() => {
		dispatch(clockNow());
	}, 60_000);
	window.addEventListener("beforeunload", () => {
		dispatch({ kind: "closing" });
	});
	tutor.onImportProgress((progress) => {
		dispatch({ kind: "progress", progress });
	});
	tutor.onAskStage((stage) => {
		dispatch({ kind: "stage", stage });
	});
	tutor.onCommand((command) => {
		dispatch({ kind: "command", command });
	});
	tutor.onHeard((heard) => {
		dispatch({ kind: "heard", heard });
	});
	tutor.onHelperStopped((message) => {
		dispatch({ kind: "stopped", message });
	});
	window.addEventListener("focus", () => {
		dispatch({ kind: "focused" });
	});
}
