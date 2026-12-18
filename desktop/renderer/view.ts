import type { Citation, GuideHint, ImportStep, SavedReply, ShownFile, SourcePicture, SourceView, Unit } from "./contract.ts";
import { askingIn, cannotAsk, triedOnce, waitingLine, chatsOf, chatTitle, classNamed, copyable, filesOf, hintsFor, paletteResults, peekKey, talkOf, unfinished, where } from "./workspace.ts";
import { lineAppearsAfter } from "./pacing.ts";
import type { Guided, Message, Mode, Said, Tab, Workspace } from "./workspace.ts";

export interface Key {
	message?: Message;
	fill?: string;
	whenEmpty?: boolean;
	submit?: boolean;
}

export interface Node {
	tag: string;
	attrs: Readonly<Record<string, string>>;
	children: (Node | string)[];
	click?: Message;
	submit?: (fields: Readonly<Record<string, string>>) => Message;
	input?: (value: string) => Message;
	keys?: Readonly<Record<string, Key>>;
}

type Child = Node | string | false | undefined;

export function h(tag: string, attrs: Readonly<Record<string, string>>, ...children: Child[]): Node {
	return { tag, attrs, children: children.filter((child) => child !== false && child !== undefined) };
}

function withBehaviour(node: Node, behaviour: Pick<Node, "click" | "submit" | "input" | "keys">): Node {
	return { ...node, ...behaviour };
}

const icons = {
	chevron: "M6.5 5 9.5 8l-3 3",
	down: "M5 6.5 8 9.5l3-3",
	go: "M6 3l5 5-5 5",
	search: "M7 2.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9zM10.5 10.5l3 3",
	home: "M2.5 7 8 2.5 13.5 7v6.5h-4V10h-3v3.5h-4z",
	plus: "M8 3v10M3 8h10",
	compose: "M7 3H3v10h10V9M12 2.5l1.5 1.5L8 9.5H6.5V8z",
	ask: "M2.5 3.5h11V11H7l-3.5 2.5V11h-1z",
	folder: "M2 4.5h4l1.5 1.5H14v6.5H2z",
	page: "M4 2h5l3 3v9H4zM9 2v3h3",
	guide: "M8 2v3M8 11v3M2 8h3M11 8h3M4 4l2 2M10 10l2 2M12 4l-2 2M6 10l-2 2",
	example: "M3 4h10M3 8h10M3 12h6",
	quiz: "M6.2 6.2a1.9 1.9 0 1 1 2.6 1.7c-.5.3-.8.7-.8 1.3M8 11.6v.1",
	send: "M8 13V3M4 7l4-4 4 4",
	check: "M3.5 8.5l3 3 6-7",
	close: "M4 4l8 8M12 4l-8 8",
	sidebar: "M4 3h8a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 12 13H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 3zM6.5 3v10",
	copy: "M5.5 5.5h7v7h-7zM3.5 10.5v-7h7",
	warning: "M8 2.5 14 13H2zM8 6.5v3M8 11.2v.1",
} as const;

type IconName = keyof typeof icons;

function icon(name: IconName, size = 16, attrs: Readonly<Record<string, string>> = {}): Node {
	return h(
		"svg",
		{ ...attrs, viewBox: "0 0 16 16", width: String(size), height: String(size), fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "icon" },
		h("path", { d: icons[name] }),
	);
}

function press(label: string, click: Message, attrs: Readonly<Record<string, string>> = {}, ...children: Child[]): Node {
	return withBehaviour(h("button", { type: "button", ...attrs }, ...(children.length === 0 ? [label] : children)), { click });
}

function iconButton(name: IconName, tip: string, click: Message, attrs: Readonly<Record<string, string>> = {}): Node {
	return press(tip, click, { class: "icon-button", "aria-label": tip, "data-tip": tip, ...attrs }, icon(name));
}

function status(kind: "working" | "trouble" | "note", text: string, attrs: Readonly<Record<string, string>> = {}): Node {
	return h("p", { class: kind, role: kind === "trouble" ? "alert" : "status", ...attrs }, text);
}

function listed(heading: string, items: string[]): Child {
	return items.length > 0 && h("div", { class: "listed" }, h("p", {}, heading), h("ul", {}, ...items.map((item) => h("li", {}, item))));
}

const classColours = ["#4a6fa5", "#2f6f68", "#7a5cc4"] as const;

function colourOf(name: string): string {
	let hash = 2166136261;
	for (const letter of name) {
		hash = Math.imul(hash ^ (letter.codePointAt(0) ?? 0), 16777619) >>> 0;
	}
	return classColours[hash % classColours.length] ?? classColours[0];
}

function swatch(name: string): Node {
	return h("span", { class: "swatch", style: `--swatch: ${colourOf(name)}`, "aria-hidden": "true" });
}

function classTree(now: Workspace, name: string): Node {
	const open = now.expanded[name] === true;
	const chats = chatsOf(now, name);
	const opened = talkOf(now, name).conversation;
	const unsaved = name === now.chosen && opened === null;
	const view = now.lists[name]?.view;
	const held = askingIn(now, name) ? { disabled: "" } : {};
	const row = h(
		"div",
		{ class: "class-row" },
		press(
			name,
			{ kind: "fold", className: name },
			{ class: "class-toggle", "aria-expanded": String(open), ...(name === now.chosen ? { "data-chosen": "true" } : {}) },
			icon("chevron", 14, open ? { "data-enter": `chevron-${name}` } : {}),
			swatch(name),
			h("span", { class: "label" }, name),
			chats.length > 0 && h("small", { class: "count", "aria-hidden": "true" }, String(chats.length)),
		),
		iconButton("plus", `New chat in ${name}`, { kind: "fresh", className: name }, { class: "icon-button small add", ...held }),
	);
	const chatRow = (chat: { number: number; firstQuestion: string }): Node =>
		h(
			"li",
			{},
			press(
				chat.firstQuestion,
				{ kind: "chat", className: name, conversation: chat.number },
				{
					class: "chat-row",
					"aria-label": `Chat: ${chat.firstQuestion}`,
					...(name === now.chosen && chat.number === opened ? { "aria-current": "page" } : {}),
					...held,
				},
				h("span", { class: "label" }, chat.firstQuestion),
			),
		);
	return h(
		"li",
		{ class: "class", "data-open": String(open) },
		row,
		h(
			"div",
			{ class: "fold", "aria-hidden": String(!open), ...(open ? { "data-enter": `fold-${name}` } : {}) },
			h(
				"div",
				{ class: "fold-inner" },
				(unsaved || chats.length > 0) &&
					h(
						"ul",
						{ class: "chats" },
						unsaved && h("li", {}, press(chatTitle(now, name), { kind: "tab", tab: "ask" }, { class: "draft-row", "aria-label": `Chat: ${chatTitle(now, name)}`, "aria-current": "page" }, h("span", { class: "label" }, chatTitle(now, name)))),
						...chats.map(chatRow),
					),
				open && view?.shown === "conversations" && chats.length === 0 && h("p", { class: "quiet" }, "No saved chats yet"),
				open && view !== undefined && view.shown !== "conversations" && status("trouble", view.message),
			),
		),
	);
}

function makeForm(now: Workspace): Node {
	return withBehaviour(
		h(
			"form",
			{ class: "make" },
			withBehaviour(h("input", { name: "name", placeholder: "Class name, like Hydrology", "aria-label": "New class name", autocomplete: "off", "data-autofocus": "true" }), {
				keys: { Escape: { message: { kind: "making", open: false } } },
			}),
			now.refusedName !== undefined && h("p", { class: "refused", role: "alert" }, now.refusedName),
		),
		{ submit: (fields) => ({ kind: "make", name: fields["name"] ?? "" }) },
	);
}

function sidebar(now: Workspace): Node {
	const { classes, chosen } = now;
	const names = classNamed(now);
	return h(
		"aside",
		{ class: "sidebar", id: "side", "aria-label": "Sidebar" },
		h("div", { class: "titlebar" }),
		press("Search or ask", { kind: "search", open: true }, { class: "search", "aria-label": "Search or ask", "data-tip": "Search or ask  ⌘K" }, icon("search", 14), h("span", { class: "label" }, "Search or ask"), h("kbd", {}, "⌘K")),
		press("Home", { kind: "home" }, { class: "nav-row", ...(chosen === undefined ? { "aria-current": "page" } : {}) }, icon("home", 16), h("span", { class: "label" }, "Home")),
		h("div", { class: "section-head" }, h("span", {}, "Classes"), iconButton("plus", "New class", { kind: "making", open: true }, { class: "icon-button small" })),
		now.making && makeForm(now),
		classes === undefined && status("working", "Opening your library…"),
		h("nav", { class: "tree", "aria-label": "Classes" }, h("ul", {}, ...names.map((name) => classTree(now, name)))),
	);
}

const tabs: { tab: Tab; label: string; shortcut: string; icon: IconName }[] = [
	{ tab: "ask", label: "Ask", shortcut: "⌘1", icon: "ask" },
	{ tab: "files", label: "Files", shortcut: "⌘2", icon: "folder" },
];

function header(now: Workspace): Node {
	const { chosen } = now;
	const crumb =
		chosen === undefined
			? h("div", { class: "crumb" }, h("span", { class: "title" }, "Home"))
			: h("div", { class: "crumb" }, h("span", { class: "class-name" }, chosen), now.tab === "ask" && h("span", { class: "chat-name" }, chatTitle(now, chosen)));
	const tabBar =
		chosen === undefined
			? false
			: h(
					"div",
					{ class: "tabs", role: "tablist", "aria-label": "Views" },
					...tabs.map((each) =>
						press(
							each.label,
							{ kind: "tab", tab: each.tab },
							{
								class: "tab",
								role: "tab",
								"aria-selected": String(each.tab === now.tab),
								"aria-label": each.label,
								"data-tip": `${each.label}  ${each.shortcut}`,
							},
							icon(each.icon, 16),
							h("span", { class: "tab-name", ...(each.tab === now.tab ? { "data-enter": `tab-name-${each.tab}` } : {}) }, each.label),
						),
					),
				);
	const actions = h(
		"div",
		{ class: "head-actions" },
		chosen !== undefined && iconButton("compose", "New chat  ⌘N", { kind: "fresh" }, { "aria-label": "New chat", ...(askingIn(now, chosen) ? { disabled: "" } : {}) }),
		iconButton("sidebar", "Show or hide sidebar", { kind: "sidebar" }, { "aria-pressed": String(now.sidebar) }),
	);
	return h("header", { class: "head" }, crumb, tabBar, actions);
}

function preview(now: Workspace, className: string, citation: Citation): Node {
	const peek = now.peeks[peekKey(className, citation.passageId)];
	const excerpt = peek?.shown === "source" ? peek.marked.replace(/\s+/g, " ").trim() : undefined;
	return h(
		"span",
		{ class: "preview", role: "tooltip" },
		h("span", { class: "preview-where" }, h("b", {}, citation.file), ` · ${where(citation)}`),
		excerpt !== undefined && excerpt !== "" && h("q", { class: "preview-text" }, excerpt),
	);
}

function citeButton(now: Workspace, className: string, citation: Citation, reply: number): Node {
	const at = (place: { reply: number; citation: Citation } | undefined): boolean => place?.reply === reply && place.citation.number === citation.number;
	return h(
		"span",
		{ class: "cite-wrap" },
		press(
			String(citation.number),
			{ kind: "open", reply, citation },
			{
				class: "cite",
				"aria-label": `Source ${String(citation.number)}: ${citation.file}, ${where(citation)}`,
				"aria-pressed": String(at(now.reading)),
				...(at(now.returnTo) ? { "data-return": "true" } : {}),
			},
		),
		preview(now, className, citation),
	);
}

function paragraphsOf(text: string): string[] {
	return text.split(/\n\s*\n/).filter((paragraph) => paragraph.trim() !== "");
}

function linked(now: Workspace, className: string, paragraph: string, citations: Citation[], index: number): Child[] {
	return paragraph.split(/\[(\d+)\]/).map((piece, at) => {
		if (at % 2 === 0) {
			return piece;
		}
		const citation = citations.find((each) => String(each.number) === piece);
		return citation === undefined ? `[${piece}]` : citeButton(now, className, citation, index);
	});
}

function copyRow(now: Workspace, className: string, index: number, reply: SavedReply): Child {
	if (!copyable(reply)) {
		return false;
	}
	const done = now.copied?.className === className && now.copied.conversation === talkOf(now, className).conversation && now.copied.reply === index;
	const guide = press("Guide me through this", { kind: "guideStart", question: reply.understoodAs ?? reply.question, fromAnswer: true }, { class: "guide-through", "aria-label": "Guide me through this question", ...(cannotAsk(now, className) ? { disabled: "" } : {}) }, icon("guide", 13), "Guide me through this");
	return h("div", { class: "acts", "aria-live": "polite" }, press(done ? "Copied" : "Copy", { kind: "copy", reply: index }, { "aria-label": "Copy answer" }, icon(done ? "check" : "copy", 13), done ? "Copied" : "Copy"), guide);
}

function replyView(now: Workspace, className: string, said: Said, index: number, fresh: boolean): Node {
	const { reply, unsaved } = said;
	const source = (citation: Citation): Node => {
		const label = `${String(citation.number)}  ${citation.file}, ${where(citation)}`;
		return h("li", {}, press(label, { kind: "open", reply: index, citation }, { class: "source-card", "aria-pressed": String(now.reading?.reply === index && now.reading.citation.number === citation.number) }, h("span", { class: `cover-thumb ${citation.unit === "slide" ? "slides" : ""}`.trim() }, String(citation.number)), h("span", { class: "label" }, h("b", {}, citation.file), h("span", { class: "place" }, ` · ${where(citation)}`))));
	};
	const found: Child[] = reply.nothingMatched
		? [h("p", {}, "Nothing in your files for this class matched this question.")]
		: [
				...paragraphsOf(reply.answer).map((paragraph) => h("p", { class: "text" }, ...linked(now, className, paragraph, reply.citations, index))),
				listed("Why it could not be checked:", reply.uncheckedBecause),
				reply.citations.length > 0 && h("ul", { class: "sources" }, ...reply.citations.map(source)),
				listed("Not covered by your files:", reply.gaps),
				copyRow(now, className, index, reply),
				h("p", { class: "muted" }, `Answered by ${reply.answeredBy}.`),
			];
	return h(
		"li",
		{ class: "reply", "data-reply": String(index) },
		h("p", { class: "question" }, reply.question),
		h(
			"article",
			{ class: `answer state-${reply.state.toLowerCase()}`, ...(fresh ? { "data-enter": `answer-${className}-${String(index)}-${reply.question}` } : {}) },
			reply.state !== "GROUNDED" && h("p", { class: "heading" }, reply.heading),
			reply.understoodAs !== null && h("p", { class: "muted" }, `Understood as: ${reply.understoodAs}`),
			...found,
			unsaved !== null && h("p", { class: "unsaved" }, unsaved),
		),
	);
}

const modes: { mode: Mode | undefined; name: string; line: string; icon: IconName }[] = [
	{ mode: "answer", name: "Answer now", line: "A cited answer from your files", icon: "ask" },
	{ mode: "guide", name: "Guide me", line: "Hints first, full answer on request", icon: "guide" },
	{ mode: undefined, name: "Worked example", line: "Step by step from a solved problem", icon: "example" },
	{ mode: undefined, name: "Quiz me", line: "Questions checked against your pages", icon: "quiz" },
];

function composer(now: Workspace, className: string): Node {
	const trying = now.guides[className]?.step !== undefined;
	const hints = trying || now.mode === "guide" ? [] : hintsFor(now, className);
	const suggestion = hints.length === 0 ? undefined : hints[now.hint % hints.length];
	const blocked = cannotAsk(now, className);
	const field = withBehaviour(
		h("textarea", {
			name: "question",
			rows: "1",
			placeholder: trying ? "Type your try, or pick a choice above" : now.mode === "guide" ? "What do you want to work out?" : (suggestion ?? `Ask about ${className}`),
			"aria-label": "Your question",
			"data-grow": "true",
		}),
		{
			keys: {
				Enter: { submit: true },
				Tab: suggestion === undefined ? {} : { fill: suggestion, whenEmpty: true },
				ArrowDown: { message: { kind: "hint", step: 1 }, whenEmpty: true },
				ArrowUp: { message: { kind: "hint", step: -1 }, whenEmpty: true },
			},
		},
	);
	const current = modes.find((each) => each.mode === now.mode) ?? modes[0];
	const mode = h(
		"div",
		{ class: "mode" },
		press(current?.name ?? "Answer now", { kind: "modes", open: !now.modes }, { class: "mode-button", "aria-haspopup": "menu", "aria-expanded": String(now.modes) }, icon(current?.icon ?? "ask", 14), h("span", {}, current?.name ?? "Answer now"), icon("down", 14)),
		now.modes &&
			h(
				"div",
				{ class: "menu", role: "menu", "aria-label": "Mode", "data-enter": "menu" },
				...modes.map((each) => {
					const tile = h("span", { class: "tile" }, icon(each.icon, each.icon === "guide" ? 11 : 16));
					const name = h("b", { class: "name" }, each.name, each.mode === undefined && h("span", { class: "soon" }, "Soon"));
					const body: Child[] = [tile, h("span", { class: "label" }, name, h("small", {}, each.line))];
					const { mode: chosenMode } = each;
					if (chosenMode === undefined) {
						return h("button", { type: "button", class: "menu-item", role: "menuitemradio", "aria-checked": "false", disabled: "" }, ...body);
					}
					const on = chosenMode === now.mode;
					return press(each.name, { kind: "mode", mode: chosenMode }, { class: "menu-item", role: "menuitemradio", "aria-checked": String(on) }, ...body, on && icon("check", 14, { class: "icon tick" }));
				}),
			),
	);
	const send = h("button", { type: "submit", class: "send", "aria-label": "Send", "data-tip": "Send  ↵", ...(blocked ? { disabled: "" } : {}) }, icon("send", 16));
	return withBehaviour(
		h(
			"form",
			{ class: "composer" },
			h("div", { class: "box" }, field, suggestion !== undefined && h("span", { class: "ghost", "aria-hidden": "true" }, h("span", { class: "ghost-text" }, suggestion), h("kbd", { class: "tab-hint" }, "Tab")), h("div", { class: "box-row" }, mode, send)),
		),
		{ submit: (fields) => ({ kind: "send", question: fields["question"] ?? "" }) },
	);
}

function choiceButtons(now: Workspace, className: string, guided: Guided, step: GuideHint): Node {
	const blocked = cannotAsk(now, className);
	const off = blocked ? { disabled: "" } : {};
	return h(
		"div",
		{ class: "choices", role: "group", "aria-label": "Choices" },
		...step.choices.map((choice) => press(choice, { kind: "say", text: choice }, { class: "choice", ...off })),
		press("Give me a hint", { kind: "anotherHint" }, { class: "choice aside", ...off }),
		triedOnce(guided) && press("Explain it to me", { kind: "explain" }, { class: "choice aside", ...off }),
	);
}

function earlierStep(now: Workspace, className: string, past: Guided["shown"][number], at: number): Node {
	return h(
		"div",
		{ class: "guide-past" },
		h("p", { class: "text hint" }, ...linked(now, className, past.step.hint, past.step.citations, at)),
		h("p", { class: "guide-question" }, past.step.question),
		h("div", { class: "choices", role: "group", "aria-label": "Earlier choices" }, ...past.step.choices.map((choice) => h("span", { class: choice === past.said ? "choice picked" : "choice", ...(choice === past.said ? { "aria-current": "true" } : {}) }, choice))),
	);
}

function guideCard(now: Workspace, className: string, guided: Guided): Node {
	const { step } = guided;
	const asking = now.asking?.className === className && now.asking.guide === true;
	const stop = press("Stop guiding", { kind: "stopGuide" }, { class: "guide-act quiet", ...(asking ? { disabled: "" } : {}) });
	return h(
		"li",
		{ class: "reply guide", "data-reply": "guide" },
		h("p", { class: "question" }, guided.question),
		h(
			"article",
			{ class: "answer guide-card", "aria-label": "Guide me", "data-enter": `guide-${className}-${String(guided.done.length)}-${guided.question}` },
			h("div", { class: "guide-thread" },
			step !== undefined && h("div", { class: "pips", role: "img", "aria-label": `Step ${String(guided.shown.length + 1)}` }, ...[...guided.shown, undefined].map((each) => h("i", { class: each === undefined ? "on" : "" }))),
			...guided.shown.map((past, at) => earlierStep(now, className, past, -(at + 1))),
			step !== undefined && h("p", { class: "text hint" }, ...linked(now, className, step.hint, step.citations, -(guided.shown.length + 1))),
			step !== undefined && h("p", { class: "guide-question" }, step.question),
			step !== undefined && choiceButtons(now, className, guided, step),
			guided.ended?.shown === "refusal" && h("p", { class: "text" }, "Nothing in your files for this class covers this question, so there is nothing to guide you through."),
			guided.ended?.shown === "refusal" && listed("Not covered by your files:", guided.ended.gaps),
			guided.ended?.shown === "unchecked" && h("p", { class: "text" }, "This step could not be checked against your pages, so it is not shown."),
			guided.ended?.shown === "unchecked" && listed("Why it could not be checked:", guided.ended.reasons),
			guided.failed !== undefined && h("p", { class: "trouble failed", role: "alert" }, guided.failed),
			),
			asking && h("p", { class: "waiting", role: "status", "data-enter": `guide-waiting-${className}-${String(guided.done.length)}` }, waitingLine(now, className)),
			h("div", { class: "acts" }, stop),
		),
	);
}

function counted(total: number, unit: string): string {
	return `${total.toLocaleString("en-US")} ${unit}${total === 1 ? "" : "s"}`;
}

function holding(files: ShownFile[]): string {
	if (files.length === 0) {
		return "No files yet";
	}
	const count = (unit: string): number => files.filter((file) => file.length.endsWith(unit) || file.length.endsWith(`${unit}s`)).reduce((sum, file) => sum + Number.parseInt(file.length.replaceAll(",", ""), 10), 0);
	const parts = (["page", "slide"] as const).map((unit): [string, number] => [unit, count(unit)]).filter(([, total]) => total > 0);
	return [counted(files.length, "file"), ...parts.map(([unit, total]) => counted(total, unit))].join(" · ");
}

function conversation(now: Workspace, className: string): Node {
	const { replies, opening, failed: notOpened } = talkOf(now, className);
	const asking = now.asking?.className === className ? now.asking : undefined;
	const failed = now.failedAsk?.className === className ? now.failedAsk : undefined;
	const empty = replies.length === 0 && !asking && now.guides[className] === undefined && !failed && opening === undefined && notOpened === undefined;
	return h(
		"section",
		{ class: "chat", id: "conversation", "aria-label": "Conversation" },
		h(
			"div",
			{ class: "scroll", id: "scroll" },
			h(
				"div",
				{ class: "column" },
				empty && h("div", { class: "empty" }, h("span", { class: "empty-mark classed", style: `--swatch: ${colourOf(className)}`, "aria-hidden": "true" }), h("h2", {}, className), h("p", { class: "summary" }, holding(filesOf(now, className)))),
				h(
					"ol",
					{ class: "replies" },
					...replies.map((reply, index) => replyView(now, className, reply, index, index === replies.length - 1)),
					now.guides[className] !== undefined && guideCard(now, className, now.guides[className]),
					asking &&
						asking.guide !== true &&
						h(
							"li",
							{ class: "reply pending" },
							h("p", { class: "question" }, asking.question),
							h("p", { class: "waiting", role: "status", "data-enter": `waiting-${className}-${asking.question}`, "data-enter-delay": String(lineAppearsAfter) }, waitingLine(now, className)),
						),
					failed &&
						h(
							"li",
							{ class: "reply" },
							h("p", { class: "question" }, failed.question),
							h("article", { class: "answer state-error", "data-enter": `failed-${className}-${failed.question}` }, ...paragraphsOf(failed.message).map((paragraph) => h("p", { class: "text" }, paragraph))),
						),
				),
				opening !== undefined && status("working", "Opening this chat…"),
				notOpened !== undefined && notOpened !== now.trouble && h("p", { class: "trouble failed", role: "alert" }, notOpened),
				now.note?.className === className && status("note", now.note.text),
			),
		),
		composer(now, className),
	);
}

function fileRow(kind: string, file: string, state: string, fraction?: number): Node {
	const name = file.split("/").pop() ?? file;
	const type = name.toLowerCase().endsWith(".pptx") ? "PPT" : "PDF";
	return h(
		"li",
		{ class: `file ${kind}` },
		h("span", { class: `cover ${type === "PPT" ? "slides" : "pages"}`, "aria-hidden": "true" }, type),
		h("span", { class: "file-text" }, h("span", { class: "name" }, name), h("span", { class: "muted" }, state)),
		fraction !== undefined && h("span", { class: "bar", "aria-hidden": "true" }, h("span", { class: "fill", style: `width: ${String(Math.round(fraction * 100))}%` })),
	);
}

function finishedWithNothingAdded(step: ImportStep): boolean {
	return step.step === "finished" && step.imported && step.length === null;
}

function importRow(step: ImportStep): Node {
	switch (step.step) {
		case "started":
			return fileRow("importing", step.file, "Starting…", 0);
		case "read":
			return fileRow("importing", step.file, `Reading ${step.unit} ${String(step.number)} of ${String(step.of)}`, step.number / step.of);
		case "finished":
			if (step.imported && step.length !== null) {
				return fileRow("added", step.file, `Added · ${step.length}`);
			}
			return fileRow(step.imported ? "unchanged" : "failed", step.file, step.message);
	}
}

function importSummary(now: Workspace): Child {
	const result = now.importing?.result;
	if (result === undefined) {
		return false;
	}
	if (result.shown !== "done") {
		return status("trouble", result.message);
	}
	const unchanged = (now.importing?.steps ?? []).filter(finishedWithNothingAdded).map((step) => step.file);
	const added = result.files.filter((file) => file.imported && !unchanged.includes(file.file)).length;
	const total = result.files.length;
	return status("note", `${String(added)} of ${String(total)} ${total === 1 ? "file" : "files"} added.`);
}

function filesScreen(now: Workspace, className: string): Node {
	const files: ShownFile[] = filesOf(now, className);
	const importing = now.importing?.className === className ? now.importing : undefined;
	const result = importing?.result;
	const steps = importing?.steps.filter((step) => result === undefined || (step.step === "finished" && !step.imported) || finishedWithNothingAdded(step)) ?? [];
	return h(
		"section",
		{ class: "files-screen", id: "files", "aria-label": "Files" },
		h(
			"div",
			{ class: "scroll" },
			h(
				"div",
				{ class: "column wide" },
				h(
					"div",
					{ class: "files-head" },
					h("div", {}, h("h2", {}, "Files"), h("p", { class: "muted" }, holding(files))),
					press("Add files", { kind: "add" }, { class: "quiet-button", ...(unfinished(now) ? { disabled: "" } : {}) }, icon("plus", 14), h("span", {}, "Add files")),
				),
				importing?.steps.length === 0 && result === undefined && status("working", "Choose PDF or PowerPoint files to add…"),
				importSummary(now),
				h("ul", { class: "file-list", "aria-label": "Files in this class" }, ...files.map((file) => fileRow("ready", file.filename, file.length)), ...steps.map(importRow)),
				files.length === 0 && steps.length === 0 && importing === undefined && h("div", { class: "empty" }, h("span", { class: "empty-mark" }, icon("page", 20)), h("h2", {}, "Add your first files"), h("p", {}, "PDF and PowerPoint files. Fathom reads them page by page.")),
			),
		),
	);
}

function homeScreen(now: Workspace): Node {
	const names = classNamed(now);
	const none = now.classes?.shown === "classes" && names.length === 0;
	const card = (name: string): Node => {
		const count = filesOf(now, name).length;
		return press(name, { kind: "pick", className: name }, { class: "class-card" }, swatch(name), h("span", { class: "card-name" }, name), h("span", { class: "muted" }, `${String(count)} ${count === 1 ? "file" : "files"}`));
	};
	return h(
		"section",
		{ class: "home", id: "home", "aria-label": "Home" },
		h(
			"div",
			{ class: "scroll" },
			h(
				"div",
				{ class: "column wide" },
				h("h2", { class: "page-title" }, none ? "Make your first class" : "Your classes"),
				now.classes === undefined && status("working", "Opening your library…"),
				now.classes !== undefined && now.classes.shown !== "classes" && status("trouble", now.classes.message),
				none && h("p", { class: "muted" }, "A class holds the course files you study from, like Hydrology."),
				h("div", { class: "cards" }, ...names.map(card), press("New class", { kind: "making", open: true }, { class: "class-card new" }, icon("plus", 18), h("span", { class: "card-name" }, "New class"))),
			),
		),
	);
}

function sourceRows(source: { before: string; marked: string; after: string }): { number: number; pieces: { text: string; marked: boolean }[] }[] {
	const rows: { number: number; pieces: { text: string; marked: boolean }[] }[] = [{ number: 1, pieces: [] }];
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

function markedLines(source: { before: string; marked: string; after: string }): { rows: ReturnType<typeof sourceRows>; first: number; last: number } {
	const rows = sourceRows(source);
	const marked = rows.filter((row) => row.pieces.some((piece) => piece.marked)).map((row) => row.number);
	return { rows, first: Math.min(...marked), last: Math.max(...marked) };
}

function placeOf(className: string, citation: Citation, source: SourceView | undefined): string {
	if (source?.shown !== "source") {
		return `${className} · ${where(citation)}`;
	}
	const { first, last } = markedLines(source);
	const lines = first === last ? `line ${String(first)}` : `lines ${String(first)}–${String(last)}`;
	const span = Number.isFinite(first) ? ` · ${lines}` : "";
	return `${className} · ${source.unit} ${String(source.pageOrSlide)} of ${String(source.pageCount)}${span}`;
}

function pagePicture(picture: SourcePicture, citation: Citation, unit: Unit): Node {
	const percent = (fraction: number): string => `${(fraction * 100).toFixed(2)}%`;
	return h(
		"figure",
		{ class: "page-picture", style: `aspect-ratio: ${String(picture.width)} / ${String(picture.height)}` },
		h("img", { src: picture.src, width: String(picture.width), height: String(picture.height), alt: `The ${unit} that ${citation.file} cites, ${where(citation)}`, decoding: "sync" }),
		...picture.marks.map((mark) =>
			h("span", { class: "passage-mark", style: `left: ${percent(mark.left)}; top: ${percent(mark.top)}; width: ${percent(mark.right - mark.left)}; height: ${percent(mark.bottom - mark.top)}`, "aria-hidden": "true" }),
		),
	);
}

function sourceBody(className: string, citation: Citation, source: SourceView): Node {
	if (source.shown === "missing") {
		const cited = `Cited from ${citation.file}, ${where(citation)}.`;
		return h("div", { class: "missing" }, h("p", {}, source.message), h("p", { class: "muted" }, cited));
	}
	if (source.shown !== "source") {
		return status("trouble", source.message);
	}
	const { rows, first, last } = markedLines(source);
	return h(
		"div",
		{ class: "source-body", "data-enter": `source-${className}-${citation.passageId}` },
		source.picture !== null && pagePicture(source.picture, citation, source.unit),
		source.picture !== null && source.unit === "slide" && h("p", { class: "picture-note" }, "A slide is one passage, so its picture carries no mark."),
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
	return withBehaviour(
		h(
			"aside",
			{ class: "source-panel", id: "evidence", "aria-label": "Source" },
			h(
				"div",
				{ class: "source-head" },
				h("div", { class: "source-name" }, h("b", { class: "source-title" }, citation.file), h("small", { class: source?.shown === "source" ? "where" : "place" }, placeOf(className, citation, source))),
				press("Back to conversation", { kind: "back" }, { class: "icon-button back", "aria-label": "Close source", "data-tip": "Close  Esc" }, icon("close", 16)),
			),
			h("div", { class: "source-scroll" }, source === undefined ? h("p", { class: "waiting", role: "status", "data-enter": `opening-${citation.passageId}`, "data-enter-delay": "200" }, `Opening ${where(citation)}…`) : sourceBody(className, citation, source)),
		),
		{ keys: { Escape: { message: { kind: "back" } } } },
	);
}

function paletteIcon(message: Message): IconName {
	switch (message.kind) {
		case "chat":
		case "askIn":
			return "ask";
		case "open":
			return "page";
		default:
			return "go";
	}
}

function searchPalette(now: Workspace): Node | false {
	const { palette } = now;
	if (palette === undefined) {
		return false;
	}
	const results = paletteResults(now);
	const field = withBehaviour(
		h("input", { name: "query", placeholder: "Search or ask anything…", "aria-label": "Search", autocomplete: "off", "data-autofocus": "true", role: "combobox", "aria-expanded": "true", "aria-controls": "palette-results" }),
		{
			input: (query) => ({ kind: "typed", query }),
			keys: {
				ArrowDown: { message: { kind: "move", step: 1 } },
				ArrowUp: { message: { kind: "move", step: -1 } },
				Escape: { message: { kind: "search", open: false } },
				Enter: { message: { kind: "choose" } },
			},
		},
	);
	return withBehaviour(
		h(
			"div",
			{ class: "scrim", "data-self-click": "true" },
			h(
				"div",
				{ class: "palette", role: "dialog", "aria-label": "Search" },
				field,
				h(
					"ul",
					{ id: "palette-results", role: "listbox" },
					...results.map((result, at) =>
						withBehaviour(
								h(
									"li",
									{ role: "option", "aria-selected": String(at === palette.selected) },
									icon(paletteIcon(result.message), 14),
									h("span", { class: "label" }, result.label),
									h("small", {}, result.hint),
									at === palette.selected && h("kbd", { "aria-hidden": "true" }, "↵"),
								),
								{ click: { kind: "choose", at } },
							),
					),
					results.length === 0 && h("li", { class: "none" }, "Nothing matches"),
				),
			),
		),
		{ click: { kind: "search", open: false } },
	);
}

export function view(now: Workspace): Node {
	const { chosen, reading, tab } = now;
	const main =
		chosen === undefined ? homeScreen(now) : tab === "files" ? filesScreen(now, chosen) : conversation(now, chosen);
	return h(
		"div",
		{ class: "app", "data-sidebar": now.sidebar ? "open" : "closed", "data-panel": reading !== undefined && chosen !== undefined && tab === "ask" ? "open" : "closed" },
		sidebar(now),
		h(
			"div",
			{ class: "main" },
			header(now),
			now.trouble !== undefined && h("div", { class: "banner" }, icon("warning", 16), h("p", { role: "alert" }, now.trouble)),
			h("div", { class: "content" }, main, reading !== undefined && tab === "ask" && chosen !== undefined && evidence(reading)),
		),
		searchPalette(now),
	);
}
