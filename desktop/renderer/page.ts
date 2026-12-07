import type {
	AddClassView,
	ClassesView,
	ImportProgress,
	ImportView,
	ShownClass,
	TutorBridge,
} from "../preload-bridge.ts";

interface PageEvent {
	key?: string;
	dataTransfer?: { files: ArrayLike<File>; dropEffect: string } | null;
	preventDefault: () => void;
}

interface PageElement {
	textContent: string | null;
	hidden: boolean;
	replaceChildren: (...children: PageElement[]) => void;
	addEventListener: (type: string, listener: (event: PageEvent) => void) => void;
	setAttribute: (name: string, value: string) => void;
}

interface PageControl extends PageElement {
	disabled: boolean;
	focus: () => void;
}

interface PageField extends PageControl {
	value: string;
}

declare const document: {
	getElementById: (id: string) => PageElement | null;
	createElement: (tag: "p" | "ul" | "li" | "button") => PageElement;
	addEventListener: (type: string, listener: (event: PageEvent) => void) => void;
};

declare const tutor: TutorBridge;

const noClassesYet = "You have no classes yet.";

interface Read {
	unit: string;
	number: number;
	of: number;
}

type RowState =
	| { kind: "waiting" }
	| { kind: "importing"; read: Read | null }
	| { kind: "added"; length: string }
	| { kind: "refused"; message: string };

interface Row {
	path: string;
	filename: string;
	batch: number;
	state: RowState;
}

function element(id: string): PageElement {
	const found = document.getElementById(id);
	if (found === null) {
		throw new Error(`The page has no element with the id ${id}.`);
	}
	return found;
}

const library = element("library");
const classArea = element("classes");
const newClass = element("new-class") as PageControl;
const newClassForm = element("new-class-form");
const newClassName = element("new-class-name") as PageField;
const makeClass = element("make-class") as PageControl;
const cancelClass = element("cancel-class") as PageControl;
const newClassProblem = element("new-class-problem");
const filesArea = element("files-area");
const pickedName = element("picked-name");
const addFiles = element("add-files") as PageControl;
const noFiles = element("no-files");
const fileList = element("files");

let classes: ShownClass[] = [];
let listProblem: string | undefined;
let picked: string | undefined;
const rows = new Map<string, Row[]>();
let importsRunning = 0;
let addingClass = false;
let nextBatch = 1;
let helperStopped = false;

function paragraph(text: string): PageElement {
	const shown = document.createElement("p");
	shown.textContent = text;
	return shown;
}

function rowsOf(className: string): Row[] {
	const found = rows.get(className);
	if (found !== undefined) {
		return found;
	}
	const made: Row[] = [];
	rows.set(className, made);
	return made;
}

function rowText(row: Row): string {
	const { state } = row;
	switch (state.kind) {
		case "waiting":
			return `${row.filename} — Waiting…`;
		case "importing":
			return state.read === null
				? `${row.filename} — Importing…`
				: `${row.filename} — Importing… ${state.read.unit} ${String(state.read.number)} of ${String(state.read.of)}`;
		case "added":
			return `${row.filename} (${state.length})`;
		case "refused":
			return `${row.filename} — ${state.message}`;
	}
}

function listItem(text: string): PageElement {
	const item = document.createElement("li");
	item.textContent = text;
	return item;
}

function classButton(name: string): PageElement {
	const button = document.createElement("button");
	button.textContent = name;
	button.setAttribute("type", "button");
	button.setAttribute("aria-current", String(name === picked));
	button.addEventListener("click", () => {
		picked = name;
		render();
	});
	const item = document.createElement("li");
	item.replaceChildren(button);
	return item;
}

function renderClasses(): void {
	if (listProblem !== undefined) {
		classArea.replaceChildren(paragraph(listProblem));
		return;
	}
	if (classes.length === 0) {
		classArea.replaceChildren(paragraph(noClassesYet));
		return;
	}
	const list = document.createElement("ul");
	list.replaceChildren(...classes.map((each) => classButton(each.name)));
	classArea.replaceChildren(list);
}

function renderFiles(): void {
	const shown = classes.find((each) => each.name === picked);
	filesArea.hidden = shown === undefined;
	if (shown === undefined) {
		return;
	}
	pickedName.textContent = shown.name;
	const items = [
		...shown.files.map((file) => listItem(`${file.filename} (${file.length})`)),
		...rowsOf(shown.name).map((row) => listItem(rowText(row))),
	];
	noFiles.hidden = items.length > 0;
	fileList.replaceChildren(...items);
}

function render(): void {
	if (helperStopped) {
		return;
	}
	newClass.disabled = importsRunning > 0;
	makeClass.disabled = importsRunning > 0 || addingClass;
	renderClasses();
	renderFiles();
}

function stop(message: string): void {
	helperStopped = true;
	library.replaceChildren(paragraph(message));
}

function showClasses(view: ClassesView): void {
	if (view.shown === "stopped") {
		stop(view.message);
		return;
	}
	if (view.shown === "problem") {
		listProblem = view.message;
		classes = [];
	} else {
		listProblem = undefined;
		classes = view.classes;
		for (const [name, shown] of rows) {
			rows.set(
				name,
				shown.filter((row) => row.state.kind !== "added"),
			);
		}
	}
	if (!classes.some((each) => each.name === picked)) {
		picked = classes[0]?.name;
	}
	render();
}

function isUnfinished(row: Row): boolean {
	return row.state.kind === "waiting" || row.state.kind === "importing";
}

function settle(batch: number, view: ImportView): void {
	if (view.shown === "stopped") {
		stop(view.message);
		return;
	}
	if (view.shown === "problem") {
		for (const row of [...rows.values()].flat()) {
			if (row.batch === batch && isUnfinished(row)) {
				row.state = { kind: "refused", message: view.message };
			}
		}
	}
	render();
}

function startImport(className: string, paths: string[]): void {
	const files = paths.filter((each) => each !== "");
	if (files.length === 0) {
		return;
	}
	const batch = nextBatch++;
	const nothingRunning = importsRunning === 0;
	rowsOf(className).push(
		...files.map(
			(path, index): Row => ({
				path,
				filename: path.split("/").pop() ?? path,
				batch,
				state:
					nothingRunning && index === 0
						? { kind: "importing", read: null }
						: { kind: "waiting" },
			}),
		),
	);
	importsRunning += 1;
	render();
	void tutor
		.importFiles(className, files, batch)
		.then((view) => {
			settle(batch, view);
		})
		.finally(() => {
			importsRunning -= 1;
			render();
		});
}

function progressed(progress: ImportProgress): void {
	const row = [...rows.values()]
		.flat()
		.find((each) => each.batch === progress.batch && each.path === progress.file && isUnfinished(each));
	if (row === undefined) {
		return;
	}
	if (progress.step === "started") {
		row.state = { kind: "importing", read: null };
	} else if (progress.step === "read") {
		row.state = { kind: "importing", read: progress };
	} else {
		row.state =
			progress.length === null
				? { kind: "refused", message: progress.message }
				: { kind: "added", length: progress.length };
	}
	render();
}

function closeNewClass(): void {
	newClassForm.hidden = true;
	newClassProblem.textContent = "";
}

async function submitNewClass(): Promise<void> {
	if (addingClass || importsRunning > 0) {
		return;
	}
	addingClass = true;
	render();
	let made: AddClassView;
	try {
		made = await tutor.addClass(newClassName.value);
	} finally {
		addingClass = false;
		render();
	}
	if (made.shown === "stopped") {
		stop(made.message);
		return;
	}
	if (made.shown === "problem") {
		newClassProblem.textContent = made.message;
		render();
		return;
	}
	closeNewClass();
	picked = made.name;
	showClasses(made.classes);
}

newClass.addEventListener("click", () => {
	newClassForm.hidden = false;
	newClassName.value = "";
	newClassProblem.textContent = "";
	newClassName.focus();
});

newClassForm.addEventListener("submit", (event) => {
	event.preventDefault();
	void submitNewClass();
});

cancelClass.addEventListener("click", closeNewClass);

newClassName.addEventListener("keydown", (event) => {
	if (event.key === "Escape") {
		closeNewClass();
	}
});

addFiles.addEventListener("click", () => {
	const target = picked;
	if (target === undefined) {
		return;
	}
	void tutor.chooseFiles().then((paths) => {
		startImport(target, paths);
	});
});

for (const type of ["dragover", "drop"]) {
	document.addEventListener(type, (event) => {
		event.preventDefault();
	});
}

filesArea.addEventListener("dragover", (event) => {
	if (event.dataTransfer) {
		event.dataTransfer.dropEffect = "copy";
	}
});

filesArea.addEventListener("drop", (event) => {
	const target = picked;
	if (target === undefined || !event.dataTransfer) {
		return;
	}
	startImport(target, tutor.droppedPaths(Array.from(event.dataTransfer.files)));
});

tutor.onImportProgress(progressed);

tutor.onHelperStopped(stop);

void tutor.listClasses().then(showClasses);
