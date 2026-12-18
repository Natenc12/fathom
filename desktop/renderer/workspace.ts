import type {
	AddClassView,
	AskView,
	Citation,
	ClassesView,
	ConversationSummary,
	ConversationsView,
	ConversationView,
	ImportProgress,
	ImportStep,
	ImportView,
	SavedReply,
	ShownFile,
	SourceView,
} from "./contract.ts";

export interface Node {
	tag: string;
	attrs: Readonly<Record<string, string>>;
	children: (Node | string)[];
	click?: Message;
	submit?: (fields: Readonly<Record<string, string>>) => Message;
}

export type Request =
	| { call: "listClasses" }
	| { call: "addClass"; name: string }
	| { call: "chooseFiles" }
	| { call: "importFiles"; className: string; paths: string[]; batch: number }
	| { call: "ask"; className: string; question: string; conversation: number | null }
	| { call: "openSource"; className: string; passageId: string }
	| { call: "listConversations"; className: string; ticket: number }
	| { call: "showConversation"; className: string; conversation: number; ticket: number };

export type Message =
	| { kind: "pick"; className: string }
	| { kind: "make"; name: string }
	| { kind: "add" }
	| { kind: "chose"; paths: string[] }
	| { kind: "ask"; question: string }
	| { kind: "fresh" }
	| { kind: "resume"; conversation: number }
	| { kind: "open"; reply: number; citation: Citation }
	| { kind: "back" }
	| { kind: "classes"; view: ClassesView }
	| { kind: "made"; view: AddClassView }
	| { kind: "progress"; progress: ImportProgress }
	| { kind: "imported"; view: ImportView }
	| { kind: "asked"; view: AskView }
	| { kind: "source"; view: SourceView }
	| { kind: "listed"; className: string; ticket: number; view: ConversationsView }
	| { kind: "shown"; className: string; ticket: number; view: ConversationView }
	| { kind: "stopped"; message: string };

interface Said {
	reply: SavedReply;
	unsaved: string | null;
}

interface Talk {
	conversation: number | null;
	replies: Said[];
	opening: number | undefined;
	failed: string | undefined;
}

interface Listing {
	newest: number;
	view: ConversationsView | undefined;
}

interface Place {
	className: string;
	conversation: number | null;
	reply: number;
	citation: Citation;
}

export interface Workspace {
	classes: ClassesView | undefined;
	chosen: string | undefined;
	talks: Readonly<Record<string, Talk>>;
	lists: Readonly<Record<string, Listing>>;
	ticket: number;
	asking: { className: string; question: string } | undefined;
	failedAsk: { className: string; question: string; message: string } | undefined;
	note: { className: string; text: string } | undefined;
	batch: number;
	importing: { className: string; batch: number; steps: ImportStep[]; result: ImportView | undefined } | undefined;
	reading: (Place & { source: SourceView | undefined }) | undefined;
	returnTo: Place | undefined;
	refusedName: string | undefined;
	trouble: string | undefined;
}

export interface Step {
	workspace: Workspace;
	request?: Request;
}

export const opening: Workspace = {
	classes: undefined,
	chosen: undefined,
	talks: {},
	lists: {},
	ticket: 0,
	asking: undefined,
	failedAsk: undefined,
	note: undefined,
	batch: 0,
	importing: undefined,
	reading: undefined,
	returnTo: undefined,
	refusedName: undefined,
	trouble: undefined,
};

const newConversation: Talk = { conversation: null, replies: [], opening: undefined, failed: undefined };

function talkOf(now: Workspace, className: string): Talk {
	return now.talks[className] ?? newConversation;
}

function withReply(now: Workspace, className: string, conversation: number | null, said: Said): Workspace {
	const talk = talkOf(now, className);
	const replies = [...talk.replies, said];
	return { ...now, talks: { ...now.talks, [className]: { ...talk, conversation: conversation ?? talk.conversation, replies } } };
}

function listing(now: Workspace, className: string): Step {
	const ticket = now.ticket + 1;
	const lists = { ...now.lists, [className]: { newest: ticket, view: now.lists[className]?.view } };
	return { workspace: { ...now, ticket, lists }, request: { call: "listConversations", className, ticket } };
}

function closedFor(now: Workspace, className: string): Workspace {
	const failedAsk = now.failedAsk?.className === className ? undefined : now.failedAsk;
	const note = now.note?.className === className ? undefined : now.note;
	return { ...now, reading: undefined, returnTo: undefined, failedAsk, note };
}

function askingIn(now: Workspace, className: string): boolean {
	return now.asking?.className === className;
}

function cannotAsk(now: Workspace, className: string): boolean {
	const talk = talkOf(now, className);
	return now.asking !== undefined || talk.opening !== undefined || talk.failed !== undefined;
}

function withProgress(steps: ImportStep[], progress: ImportStep): ImportStep[] {
	const known = steps.some((step) => step.file === progress.file);
	return known ? steps.map((step) => (step.file === progress.file ? progress : step)) : [...steps, progress];
}

function unfinished(now: Workspace): boolean {
	return now.importing !== undefined && now.importing.result === undefined;
}

function answered(now: Workspace, view: AskView): Step {
	if (view.shown === "problem" || view.shown === "stopped") {
		if (now.asking !== undefined) {
			return { workspace: { ...now, asking: undefined, failedAsk: { ...now.asking, message: view.message } } };
		}
		return { workspace: view.shown === "stopped" ? { ...now, trouble: view.message } : now };
	}
	const note = view.notice === null ? undefined : { className: view.className, text: view.notice };
	if (view.shown === "unsaved") {
		const said = { reply: view.reply, unsaved: view.message };
		return { workspace: { ...withReply(now, view.className, null, said), asking: undefined, note } };
	}
	const said = { reply: view.reply, unsaved: null };
	return listing({ ...withReply(now, view.className, view.conversation, said), asking: undefined, note }, view.className);
}

function shown(now: Workspace, className: string, ticket: number, view: ConversationView): Workspace {
	const talk = now.talks[className];
	if (talk?.opening !== ticket) {
		return now;
	}
	const opened: Talk =
		view.shown === "conversation"
			? { ...newConversation, conversation: view.conversation, replies: view.replies.map((reply) => ({ reply, unsaved: null })) }
			: { ...talk, opening: undefined, failed: view.message };
	const trouble = view.shown === "stopped" ? view.message : now.trouble;
	return { ...now, trouble, talks: { ...now.talks, [className]: opened } };
}

function opened(now: Workspace, view: SourceView): Workspace {
	const { reading } = now;
	const current =
		view.shown === "problem" ||
		view.shown === "stopped" ||
		(view.className === reading?.className && view.passageId === reading.citation.passageId);
	return reading !== undefined && current ? { ...now, reading: { ...reading, source: view } } : now;
}

export function update(now: Workspace, message: Message): Step {
	const { chosen } = now;
	switch (message.kind) {
		case "pick":
			return listing({ ...now, chosen: message.className, reading: undefined, returnTo: undefined, refusedName: undefined }, message.className);
		case "make": {
			const name = message.name.trim();
			const cleared = { ...now, refusedName: undefined };
			return name === "" ? { workspace: cleared } : { workspace: cleared, request: { call: "addClass", name } };
		}
		case "add": {
			if (chosen === undefined || unfinished(now)) {
				return { workspace: now };
			}
			const batch = now.batch + 1;
			const importing = { className: chosen, batch, steps: [], result: undefined };
			return { workspace: { ...now, batch, importing }, request: { call: "chooseFiles" } };
		}
		case "chose": {
			const { importing } = now;
			if (importing === undefined) {
				return { workspace: now };
			}
			const { className, batch } = importing;
			return message.paths.length === 0
				? { workspace: { ...now, importing: undefined } }
				: { workspace: now, request: { call: "importFiles", className, paths: message.paths, batch } };
		}
		case "ask": {
			const question = message.question.trim();
			if (chosen === undefined || question === "" || cannotAsk(now, chosen)) {
				return { workspace: now };
			}
			const { conversation } = talkOf(now, chosen);
			const asking = { className: chosen, question };
			return {
				workspace: { ...now, asking, failedAsk: undefined, note: undefined, returnTo: undefined },
				request: { call: "ask", className: chosen, question, conversation },
			};
		}
		case "fresh": {
			if (chosen === undefined || askingIn(now, chosen)) {
				return { workspace: now };
			}
			return { workspace: { ...closedFor(now, chosen), talks: { ...now.talks, [chosen]: newConversation } } };
		}
		case "resume": {
			if (chosen === undefined || askingIn(now, chosen)) {
				return { workspace: now };
			}
			const { conversation } = message;
			const ticket = now.ticket + 1;
			const talk = { ...newConversation, conversation, opening: ticket };
			return {
				workspace: { ...closedFor(now, chosen), ticket, talks: { ...now.talks, [chosen]: talk } },
				request: { call: "showConversation", className: chosen, conversation, ticket },
			};
		}
		case "open": {
			if (chosen === undefined) {
				return { workspace: now };
			}
			const { reply, citation } = message;
			const reading = { className: chosen, conversation: talkOf(now, chosen).conversation, reply, citation, source: undefined };
			return {
				workspace: { ...now, reading, returnTo: undefined },
				request: { call: "openSource", className: chosen, passageId: citation.passageId },
			};
		}
		case "back": {
			const { reading } = now;
			if (reading === undefined) {
				return { workspace: now };
			}
			const { className, conversation, reply, citation } = reading;
			const returnTo = { className, conversation, reply, citation };
			return { workspace: { ...now, chosen: className, reading: undefined, returnTo } };
		}
		case "classes":
			return { workspace: { ...now, classes: message.view } };
		case "made": {
			const { view } = message;
			if (view.shown === "problem") {
				return { workspace: { ...now, refusedName: view.message } };
			}
			if (view.shown === "stopped") {
				return { workspace: { ...now, trouble: view.message } };
			}
			return listing({ ...now, classes: view.classes, chosen: view.name, reading: undefined, returnTo: undefined }, view.name);
		}
		case "progress": {
			const { importing } = now;
			if (importing?.batch !== message.progress.batch) {
				return { workspace: now };
			}
			return { workspace: { ...now, importing: { ...importing, steps: withProgress(importing.steps, message.progress) } } };
		}
		case "imported": {
			const { importing } = now;
			if (importing === undefined) {
				return { workspace: now };
			}
			return { workspace: { ...now, importing: { ...importing, result: message.view } }, request: { call: "listClasses" } };
		}
		case "asked":
			return answered(now, message.view);
		case "source":
			return { workspace: opened(now, message.view) };
		case "listed": {
			const { className, ticket, view } = message;
			if (now.lists[className]?.newest !== ticket) {
				return { workspace: now };
			}
			return { workspace: { ...now, lists: { ...now.lists, [className]: { newest: ticket, view } } } };
		}
		case "shown":
			return { workspace: shown(now, message.className, message.ticket, message.view) };
		case "stopped":
			return { workspace: { ...now, trouble: message.message } };
	}
}

type Child = Node | string | false | undefined;

function h(tag: string, attrs: Readonly<Record<string, string>>, ...children: Child[]): Node {
	return { tag, attrs, children: children.filter((child) => child !== false && child !== undefined) };
}

function button(label: string, click: Message, attrs: Readonly<Record<string, string>> = {}): Node {
	return { tag: "button", attrs: { type: "button", ...attrs }, children: [label], click };
}

function status(kind: "working" | "trouble" | "note", text: string): Node {
	return h("p", { class: kind, role: kind === "trouble" ? "alert" : "status" }, text);
}

function where(citation: Citation): string {
	return `${citation.unit} ${String(citation.pageOrSlide)}`;
}

function listed(heading: string, items: string[]): Child {
	return items.length > 0 && h("div", { class: "listed" }, h("p", {}, heading), h("ul", {}, ...items.map((item) => h("li", {}, item))));
}

function classesNav(now: Workspace): Node {
	const { classes } = now;
	const shown = classes?.shown === "classes" ? classes.classes : [];
	const pick = (name: string): Node =>
		h("li", {}, button(name, { kind: "pick", className: name }, name === now.chosen ? { "aria-current": "true" } : {}));
	const make: Node = {
		...h(
			"form",
			{ class: "make" },
			h("input", { name: "name", placeholder: "New class, like Hydrology", "aria-label": "New class name", autocomplete: "off" }),
			h("button", { type: "submit" }, "Make class"),
			now.refusedName !== undefined && h("p", { class: "refused", role: "alert" }, now.refusedName),
		),
		submit: (fields) => ({ kind: "make", name: fields["name"] ?? "" }),
	};
	return h(
		"nav",
		{ class: "classes", "aria-label": "Classes" },
		h("h1", {}, "Your classes"),
		classes === undefined && status("working", "Opening your library…"),
		classes !== undefined && classes.shown !== "classes" && status("trouble", classes.message),
		h("ul", {}, ...shown.map((each) => pick(each.name))),
		make,
	);
}

function questionsIn(summary: ConversationSummary): string {
	return `${String(summary.questions)} ${summary.questions === 1 ? "question" : "questions"}`;
}

function historyNav(now: Workspace, className: string): Node {
	const view = now.lists[className]?.view;
	const open = talkOf(now, className).conversation;
	const held = askingIn(now, className) ? { disabled: "" } : {};
	const saved = view?.shown === "conversations" ? [...view.conversations].sort((a, b) => b.number - a.number) : [];
	const item = (summary: ConversationSummary): Node =>
		h("li", {}, {
			tag: "button",
			attrs: {
				type: "button",
				"aria-label": `Conversation ${String(summary.number)}: ${summary.firstQuestion}`,
				...(summary.number === open ? { "aria-current": "true" } : {}),
				...held,
			},
			children: [h("span", { class: "first" }, summary.firstQuestion), h("span", { class: "muted" }, questionsIn(summary))],
			click: { kind: "resume", conversation: summary.number },
		});
	return h(
		"nav",
		{ class: "history", "aria-label": `Conversations in ${className}` },
		h("h2", {}, "Conversations"),
		button("New conversation", { kind: "fresh" }, { class: "fresh", ...held }),
		view === undefined && status("working", "Opening saved conversations…"),
		view !== undefined && view.shown !== "conversations" && status("trouble", view.message),
		view?.shown === "conversations" && saved.length === 0 && h("p", { class: "empty" }, "No saved conversations yet."),
		saved.length > 0 && h("ol", { class: "past" }, ...saved.map(item)),
	);
}

function fileRow(kind: string, file: string, state: string): Node {
	const name = file.split("/").pop() ?? file;
	return h("li", { class: `file ${kind}` }, h("span", { class: "name" }, name), h("span", { class: "muted" }, state));
}

function finishedWithNothingAdded(step: ImportStep): boolean {
	return step.step === "finished" && step.imported && step.length === null;
}

function importRow(step: ImportStep): Node {
	switch (step.step) {
		case "started":
			return fileRow("importing", step.file, "Starting…");
		case "read":
			return fileRow("importing", step.file, `Reading ${step.unit} ${String(step.number)} of ${String(step.of)}`);
		case "finished":
			if (step.imported && step.length !== null) {
				return fileRow("added", step.file, `Added · ${step.length}`);
			}
			return fileRow(step.imported ? "unchanged" : "failed", step.file, step.message);
	}
}

function summary(result: ImportView, steps: ImportStep[]): Node {
	if (result.shown !== "done") {
		return status("trouble", result.message);
	}
	const unchanged = steps.filter(finishedWithNothingAdded).map((step) => step.file);
	const added = result.files.filter((file) => file.imported && !unchanged.includes(file.file)).length;
	const total = result.files.length;
	return status("note", `${String(added)} of ${String(total)} ${total === 1 ? "file" : "files"} added.`);
}

function materials(files: ShownFile[], importing: Workspace["importing"]): Node {
	const result = importing?.result;
	const steps =
		importing?.steps.filter(
			(step) => result === undefined || (step.step === "finished" && !step.imported) || finishedWithNothingAdded(step),
		) ?? [];
	return h(
		"section",
		{ class: "materials", "aria-label": "Material" },
		h("ul", {}, ...files.map((file) => fileRow("ready", file.filename, file.length)), ...steps.map(importRow)),
		files.length === 0 &&
			steps.length === 0 &&
			h("p", { class: "empty" }, "No material yet. Add PDF or PowerPoint files and the tutor reads them, page by page."),
		importing?.steps.length === 0 && result === undefined && status("working", "Choose PDF or PowerPoint files to add…"),
		result && summary(result, importing.steps),
	);
}

function citeButton(now: Workspace, citation: Citation, reply: number): Node {
	const at = (place: Place | undefined): boolean => place?.reply === reply && place.citation.number === citation.number;
	return button(String(citation.number), { kind: "open", reply, citation }, {
		class: "cite",
		"aria-label": `Source ${String(citation.number)}: ${citation.file}, ${where(citation)}`,
		"aria-pressed": String(at(now.reading)),
		...(at(now.returnTo) ? { "data-return": "true" } : {}),
	});
}

function paragraphsOf(text: string): string[] {
	return text.split(/\n\s*\n/).filter((paragraph) => paragraph.trim() !== "");
}

function linked(now: Workspace, paragraph: string, reply: SavedReply, index: number): Child[] {
	return paragraph.split(/\[(\d+)\]/).map((piece, at) => {
		if (at % 2 === 0) {
			return piece;
		}
		const citation = reply.citations.find((each) => String(each.number) === piece);
		return citation === undefined ? `[${piece}]` : citeButton(now, citation, index);
	});
}

function replyView(now: Workspace, said: Said, index: number): Node {
	const { reply, unsaved } = said;
	const source = (citation: Citation): Node => {
		const label = `${String(citation.number)}  ${citation.file}, ${where(citation)}`;
		return h("li", {}, button(label, { kind: "open", reply: index, citation }, { class: "source" }));
	};
	const found: Child[] = reply.nothingMatched
		? [h("p", {}, "Nothing in your files for this class matched this question.")]
		: [
				...paragraphsOf(reply.answer).map((paragraph) => h("p", { class: "text" }, ...linked(now, paragraph, reply, index))),
				listed("Why it could not be checked:", reply.uncheckedBecause),
				reply.citations.length > 0 && h("ul", { class: "sources" }, ...reply.citations.map(source)),
				listed("Not covered by your files:", reply.gaps),
				h("p", { class: "muted" }, `Answered by ${reply.answeredBy}.`),
			];
	return h(
		"li",
		{ "data-reply": String(index) },
		h("p", { class: "question" }, reply.question),
		h(
			"article",
			{ class: `answer state-${reply.state.toLowerCase()}` },
			h("p", { class: "label" }, reply.heading),
			reply.understoodAs !== null && h("p", { class: "muted" }, `Understood as: ${reply.understoodAs}`),
			...found,
			unsaved !== null && h("p", { class: "unsaved" }, unsaved),
		),
	);
}

function conversation(now: Workspace, className: string): Child[] {
	const files = now.classes?.shown === "classes" ? (now.classes.classes.find((each) => each.name === className)?.files ?? []) : [];
	const { replies, opening, failed: notOpened } = talkOf(now, className);
	const asking = now.asking?.className === className ? now.asking : undefined;
	const failed = now.failedAsk?.className === className ? now.failedAsk : undefined;
	const ask: Node = {
		tag: "form",
		attrs: { class: "ask" },
		children: [
			h("textarea", { name: "question", rows: "2", placeholder: `Ask about ${className}…`, "aria-label": "Your question" }),
			h("button", { type: "submit", class: "primary", ...(cannotAsk(now, className) ? { disabled: "" } : {}) }, "Ask"),
		],
		submit: (fields) => ({ kind: "ask", question: fields["question"] ?? "" }),
	};
	return [
		h("header", { class: "class-head" }, h("h2", {}, className), button("Add material", { kind: "add" }, { class: "primary", ...(unfinished(now) ? { disabled: "" } : {}) })),
		materials(files, now.importing?.className === className ? now.importing : undefined),
		h(
			"ol",
			{ class: "replies" },
			...replies.map((reply, index) => replyView(now, reply, index)),
			asking &&
				h("li", { class: "pending" }, h("p", { class: "question" }, asking.question), status("working", "Looking through your materials…")),
			failed &&
				h(
					"li",
					{},
					h("p", { class: "question" }, failed.question),
					h("article", { class: "answer state-error" }, ...paragraphsOf(failed.message).map((paragraph) => h("p", { class: "text" }, paragraph))),
				),
		),
		opening !== undefined && status("working", "Opening this conversation…"),
		notOpened !== undefined && notOpened !== now.trouble && h("p", { class: "trouble failed", role: "alert" }, notOpened),
		replies.length === 0 &&
			!asking &&
			!failed &&
			opening === undefined &&
			notOpened === undefined &&
			h("p", { class: "empty" }, "Ask anything about your materials. Each answer points to the page or slide it came from."),
		now.note?.className === className && status("note", now.note.text),
		ask,
	];
}

interface Row {
	number: number;
	pieces: { text: string; marked: boolean }[];
}

function rowsOf(source: { before: string; marked: string; after: string }): Row[] {
	const rows: Row[] = [{ number: 1, pieces: [] }];
	for (const [text, marked] of [[source.before, false], [source.marked, true], [source.after, false]] as const) {
		text.split("\n").forEach((part, at) => {
			if (at > 0) {
				rows.push({ number: rows.length + 1, pieces: [] });
			}
			if (part !== "") {
				rows.at(-1)?.pieces.push({ text: part, marked });
			}
		});
	}
	return rows;
}

function sourceBody(className: string, citation: Citation, source: SourceView): Node {
	if (source.shown === "missing") {
		const cited = `Cited from ${citation.file}, ${where(citation)}.`;
		return h("div", { class: "missing" }, h("p", {}, source.message), h("p", { class: "muted" }, cited));
	}
	if (source.shown !== "source") {
		return status("trouble", source.message);
	}
	const rows = rowsOf(source);
	const marked = rows.filter((row) => row.pieces.some((piece) => piece.marked)).map((row) => row.number);
	const first = Math.min(...marked);
	const last = Math.max(...marked);
	const lines = first === last ? `line ${String(first)}` : `lines ${String(first)}–${String(last)}`;
	const span = marked.length === 0 ? "" : ` · ${lines}`;
	const page = `${source.unit} ${String(source.pageOrSlide)} of ${String(source.pageCount)}`;
	return h(
		"div",
		{},
		h("p", { class: "where" }, `${className} · ${page}${span}`),
		h(
			"div",
			{ class: "page" },
			...rows.map((row) =>
				h(
					"div",
					{ class: row.number >= first && row.number <= last ? "row marked" : "row" },
					h("span", { class: "n", "aria-hidden": "true" }, String(row.number)),
					h("span", { class: "t" }, ...row.pieces.map((piece) => (piece.marked ? h("mark", {}, piece.text) : piece.text))),
				),
			),
		),
	);
}

function evidence(reading: NonNullable<Workspace["reading"]>): Node {
	const { className, citation, source } = reading;
	return h(
		"aside",
		{ class: "evidence", id: "evidence", "aria-label": "Source" },
		button("Back to conversation", { kind: "back" }, { class: "back" }),
		h("h2", {}, h("span", { class: "badge" }, String(citation.number)), ` ${citation.file}`),
		source === undefined ? status("working", `Opening ${where(citation)}…`) : sourceBody(className, citation, source),
	);
}

export function view(now: Workspace): Node {
	const { chosen, classes, reading } = now;
	const none = classes?.shown === "classes" && classes.classes.length === 0;
	const welcome =
		classes !== undefined &&
		h(
			"div",
			{ class: "empty welcome" },
			h("h2", {}, none ? "Make your first class" : "Pick a class"),
			h(
				"p",
				{},
				none
					? "A class holds the course files you study from. Name one, like Hydrology, then add its PDF or PowerPoint files."
					: "Choose a class to see its material and ask about it.",
			),
		);
	return h(
		"div",
		{ class: reading === undefined ? "workspace" : "workspace reading" },
		h("div", { class: "side", id: "side" }, classesNav(now), chosen !== undefined && historyNav(now, chosen)),
		h(
			"main",
			{ class: "conversation", id: "conversation" },
			now.trouble !== undefined && status("trouble", now.trouble),
			...(chosen === undefined ? [welcome] : conversation(now, chosen)),
		),
		reading !== undefined && evidence(reading),
	);
}
