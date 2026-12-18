import type { TutorBridge } from "./contract.ts";
import { mount } from "./mount.ts";
import { performOne } from "./perform.ts";
import type { PageRoot, Send } from "./mount.ts";

declare const document: {
	getElementById: (id: string) => PageRoot | null;
};

declare const tutor: TutorBridge;

declare const navigator: { clipboard: { writeText: (text: string) => Promise<void> } };

const perform: Send = (requests, reply) => {
	for (const request of requests) {
		performOne(request, reply, tutor, navigator.clipboard);
	}
};

const root = document.getElementById("app");

if (root !== null) {
	const dispatch = mount(root, perform);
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
}
