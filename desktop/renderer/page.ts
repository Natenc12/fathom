import type { TutorBridge } from "./contract.ts";
import { firstFrame } from "./frame.ts";
import { mount } from "./mount.ts";
import { performOne } from "./perform.ts";
import type { PageRoot, Send } from "./mount.ts";
import { fromKept, opening } from "./workspace.ts";
import type { Message } from "./workspace.ts";

interface Box {
	className: string;
	append: (child: Box | string) => void;
	remove: () => void;
	getBoundingClientRect: () => { readonly width: number };
}

interface Shown extends Box {
	readonly dataset: { readonly words: string };
	contains: (node: unknown) => boolean;
	before: (sibling: Box) => void;
}

interface Selection {
	readonly rangeCount: number;
	containsNode: (node: Shown, partly: boolean) => boolean;
	getRangeAt: (index: number) => { readonly startContainer: unknown; readonly endContainer: unknown; setStartBefore: (node: Shown) => void; setEndAfter: (node: Shown) => void };
	toString: () => string;
}

interface CopyEvent {
	readonly clipboardData: { setData: (type: "text/plain", text: string) => void } | null;
	preventDefault: () => void;
}

declare function getSelection(): Selection | null;
declare const document: {
	getElementById: (id: string) => PageRoot | null;
	createElement: (tag: "div" | "span") => Box;
	querySelectorAll: (selector: "[data-words]") => Iterable<Shown>;
	addEventListener: (type: "copy", listener: (event: CopyEvent) => void) => void;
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

function copyFormulasAsWords(): void {
	document.addEventListener("copy", (event) => {
		const selection = getSelection();
		const chosen = selection === null || selection.rangeCount === 0 ? [] : [...document.querySelectorAll("[data-words]")].filter((each) => selection.containsNode(each, true));
		const [first, last] = [chosen[0], chosen.at(-1)];
		if (selection === null || first === undefined || last === undefined || !chosen.some((each) => each.className.startsWith("formula"))) {
			return;
		}
		const range = selection.getRangeAt(0);
		if (first.contains(range.startContainer)) {
			range.setStartBefore(first);
		}
		if (last.contains(range.endContainer)) {
			range.setEndAfter(last);
		}
		const words = chosen.map((each) => {
			const copied = document.createElement("span");
			copied.className = "copied";
			copied.append(each.dataset.words);
			each.before(copied);
			return copied;
		});
		event.clipboardData?.setData("text/plain", selection.toString());
		event.preventDefault();
		for (const each of words) {
			each.remove();
		}
	});
}

const clockNow = (): Message => ({ kind: "clock", clock: { at: Date.now(), hour: new Date().getHours() } });

const perform: Send = (requests, reply) => {
	const launching = (message: Message): void => {
		reply(message);
		if (message.kind === "classes" || message.kind === "made") {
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
	copyFormulasAsWords();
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
