import type { TutorBridge } from "./contract.ts";
import { firstFrame } from "./frame.ts";
import { mount } from "./mount.ts";
import { performOne } from "./perform.ts";
import type { PageRoot, Send } from "./mount.ts";
import { fromKept, opening } from "./workspace.ts";
import type { Message } from "./workspace.ts";

interface Box {
	className: string;
	append: (child: Box) => void;
	getBoundingClientRect: () => { readonly width: number };
}

declare const document: {
	getElementById: (id: string) => PageRoot | null;
	createElement: (tag: "div") => Box;
	readonly body: Box;
	readonly documentElement: { readonly style: { setProperty: (name: string, value: string) => void } };
};

declare class ResizeObserver {
	constructor(changed: () => void);
	observe(target: Box): void;
}

declare const tutor: TutorBridge;

declare const navigator: { clipboard: { writeText: (text: string) => Promise<void> } };
declare const window: { addEventListener: (type: "beforeunload" | "focus", listener: () => void) => void };
declare function setInterval(run: () => void, ms: number): unknown;

function keepScrollBarRoomOnThePage(): void {
	const ruler = document.createElement("div");
	const rulerContent = document.createElement("div");
	ruler.className = "scroll-bar-ruler";
	ruler.append(rulerContent);
	document.body.append(ruler);
	const readScrollBarRoom = (): void => {
		const scrollBarRoom = ruler.getBoundingClientRect().width - rulerContent.getBoundingClientRect().width;
		document.documentElement.style.setProperty("--scroll-bar", `${String(scrollBarRoom)}px`);
	};
	readScrollBarRoom();
	const rereadWhenScrollBarsChangeKind = new ResizeObserver(readScrollBarRoom);
	rereadWhenScrollBarsChangeKind.observe(rulerContent);
}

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
const [frame, drafts] = await Promise.all([tutor.frame().catch(() => firstFrame), tutor.keptDrafts().catch(() => undefined)]);

if (root !== null) {
	keepScrollBarRoomOnThePage();
	const dispatch = mount(root, perform, undefined, { pathsOf: (files) => tutor.pathsOfDropped(files) }, { ...opening, frame, ...fromKept(drafts ?? {}) });
	if (drafts === undefined) {
		dispatch({ kind: "questionProblem", action: "drafts" });
	}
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
