import type { ClassesView, TutorBridge } from "../preload-bridge.ts";

interface PageElement {
	textContent: string | null;
	replaceChildren: (...children: PageElement[]) => void;
}

declare const document: {
	getElementById: (id: string) => PageElement | null;
	createElement: (tag: "p" | "ul" | "li") => PageElement;
};

declare const tutor: TutorBridge;

const noClassesYet = "You have no classes yet.";

const area = document.getElementById("classes");

function paragraph(text: string): PageElement {
	const shown = document.createElement("p");
	shown.textContent = text;
	return shown;
}

function list(names: string[]): PageElement {
	const shown = document.createElement("ul");
	shown.replaceChildren(
		...names.map((name) => {
			const item = document.createElement("li");
			item.textContent = name;
			return item;
		}),
	);
	return shown;
}

function show(view: ClassesView): void {
	if (view.shown === "classes") {
		const names = view.classes.map((each) => each.name);
		area?.replaceChildren(names.length === 0 ? paragraph(noClassesYet) : list(names));
		return;
	}
	area?.replaceChildren(paragraph(view.message));
}

let helperStopped = false;

tutor.onHelperStopped((message) => {
	helperStopped = true;
	show({ shown: "stopped", message });
});

void tutor.listClasses().then((classes) => {
	if (!helperStopped) {
		show(classes);
	}
});
