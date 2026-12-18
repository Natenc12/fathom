import type { Citation, ExampleBody, ExamplePart, ImportStep, MapFile, MapTopic, SavedReply, ShownFile, SourcePicture, SourceView, Unit } from "./contract.ts";
import { askingIn, cannotAsk, chosenTopic, fileProgress, mapOf, shownThumbnails, sitsAt, thumbKey, topicNamed, topicProgress, topicsOf, waitingLine, chatsOf, chatTitle, classNamed, copyable, filesOf, hintsFor, listeningNow, madeUp, modeNames, paletteResults, peekKey, talkOf, unfinished, where, workedOf } from "./workspace.ts";
import { lineAppearsAfter } from "./pacing.ts";
import type { AskMode, Message, Placed, Said, Tab, Workspace } from "./workspace.ts";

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
	map: "M8 3v3M8 10v3M3.5 8h9M8 5.2a1.4 1.4 0 1 0 0 .01M3 8a1.2 1.2 0 1 0 0 .01M13 8a1.2 1.2 0 1 0 0 .01M8 11a1.4 1.4 0 1 0 0 .01",
	link: "M6.5 9.5l3-3M5 7.5 3.8 8.7a2.1 2.1 0 0 0 3 3L8 10.5M11 8.5l1.2-1.2a2.1 2.1 0 0 0-3-3L8 5.5",
	pin: "M8 14s4.5-3.9 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 10.1 8 14 8 14zM8 8.3a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z",
	page: "M4 2h5l3 3v9H4zM9 2v3h3",
	guide: "M8 2v3M8 11v3M2 8h3M11 8h3M4 4l2 2M10 10l2 2M12 4l-2 2M6 10l-2 2",
	example: "M3 4h10M3 8h10M3 12h6",
	quiz: "M6.2 6.2a1.9 1.9 0 1 1 2.6 1.7c-.5.3-.8.7-.8 1.3M8 11.6v.1",
	send: "M8 13V3M4 7l4-4 4 4",
	mic: "M8 2a2 2 0 0 0-2 2v4a2 2 0 0 0 4 0V4a2 2 0 0 0-2-2zM3.8 7.5a4.2 4.2 0 0 0 8.4 0M8 11.7V14",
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
	{ tab: "map", label: "Map", shortcut: "⌘4", icon: "map" },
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

function linked(now: Workspace, className: string, paragraph: string, reply: SavedReply, index: number): Child[] {
	return paragraph.split(/\[(\d+)\]/).map((piece, at) => {
		if (at % 2 === 0) {
			return piece;
		}
		const citation = reply.citations.find((each) => String(each.number) === piece);
		return citation === undefined ? `[${piece}]` : citeButton(now, className, citation, index);
	});
}

function copyButton(now: Workspace, className: string, index: number, reply: SavedReply): Child {
	if (!copyable(reply)) {
		return false;
	}
	const done = now.copied?.className === className && now.copied.conversation === talkOf(now, className).conversation && now.copied.reply === index;
	return press(done ? "Copied" : "Copy", { kind: "copy", reply: index }, { "aria-label": "Copy answer" }, icon(done ? "check" : "copy", 13), done ? "Copied" : "Copy");
}

function sitsButton(now: Workspace, className: string, index: number, reply: SavedReply): Child {
	const placed = sitsAt(now, className, reply);
	return placed !== undefined && press("Where this sits", { kind: "sits", reply: index }, { "aria-label": `Where this sits: ${placed.topic.title}`, "data-tip": `Show ${placed.topic.title} on the map` }, icon("pin", 13), "Where this sits");
}

function actsRow(now: Workspace, className: string, index: number, reply: SavedReply): Child {
	const buttons = [copyButton(now, className, index, reply), sitsButton(now, className, index, reply)];
	return buttons.some((each) => each !== false) && h("div", { class: "acts", "aria-live": "polite" }, ...buttons);
}

function worked(now: Workspace, className: string, part: ExamplePart, reply: SavedReply, index: number, kind: string): Node[] {
	const marked = `${part.text}${part.citations.map((number) => `[${String(number)}]`).join("")}`;
	return paragraphsOf(marked).map((paragraph) => h("p", { class: kind }, ...linked(now, className, paragraph, reply, index)));
}

function tryBox(now: Workspace, className: string, index: number, unsaved: boolean): Node | false {
	const { attempt } = workedOf(now, className, index);
	const pending = attempt !== undefined && attempt.view === undefined;
	const view = attempt?.view;
	const right = view?.shown === "checked" && view.verdict === "correct";
	const result =
		view === undefined
			? false
			: view.shown !== "checked"
				? h("span", { class: "try-result trouble", role: "alert" }, view.message)
				: right
					? h("span", { class: "try-result correct", role: "status" }, icon("check", 14), "That is right.")
					: h("span", { class: "try-result not-yet", role: "status" }, view.feedback === "" ? "Not yet." : `Not yet. ${view.feedback}`);
	return h(
		"div",
		{ class: "try" },
		!right &&
			withBehaviour(
				h(
					"form",
					{ class: "try-form" },
					h("label", { for: `try-${String(index)}` }, "or work out the answer yourself:"),
					h("input", { name: `answer-${String(index)}`, id: `try-${String(index)}`, class: "tryi", placeholder: unsaved ? "Not saved, so it cannot be checked" : "Your answer", autocomplete: "off", "aria-label": "Your answer", ...(unsaved ? { disabled: "" } : {}) }),
					h("button", { type: "submit", class: "check-button", ...(pending || unsaved ? { disabled: "" } : {}) }, pending ? "Checking…" : "Check"),
				),
				{ submit: (fields) => ({ kind: "check", reply: index, answer: fields[`answer-${String(index)}`] ?? "" }) },
			),
		result,
	);
}

function row(locked: boolean, mark: string, current: boolean, key: string, body: Node[]): Node {
	return h(
		"li",
		{ class: `stp ${locked ? "lk" : "dn"}`, ...(locked ? { inert: "" } : {}), ...(!locked && current ? { "data-enter": key } : {}) },
		h("span", { class: "step-number", "aria-hidden": "true" }, mark),
		h("div", { class: "step-body" }, ...body),
	);
}

function exampleView(now: Workspace, className: string, reply: SavedReply, example: ExampleBody, index: number, unsaved: boolean): Node {
	const made = example.kind === "practice";
	const total = example.steps.length;
	const { revealed, attempt } = workedOf(now, className, index);
	const solved = attempt?.view?.shown === "checked" && attempt.view.verdict === "correct";
	const shown = solved ? total + 1 : Math.min((made ? 0 : 1) + revealed, total + 1);
	const place = reply.citations.find((each) => each.number === example.problem.citations[0]);
	const topic = (reply.understoodAs ?? reply.question).trim();
	const title = made ? "Try one more" : `Worked example · ${topic.charAt(0).toUpperCase()}${topic.slice(1)}`;
	const small = made
		? [h("small", { class: "made-up-label" }, icon("warning", 13), `${madeUp} · no page to check it against`)]
		: [h("small", {}, `${place === undefined ? "Problem" : `Problem from ${place.file}, ${where(place)}`} · ${String(total)} ${total === 1 ? "step" : "steps"} · every step cited`)];
	const next = shown < total ? "Show next step" : "Show the answer";
	const key = `${className}-${String(index)}`;
	return h(
		"div",
		{ class: `worked ex ${made ? "made-up" : "from-files"}` },
		h("div", { class: "exh" }, h("b", {}, title), ...small),
		h(
			"ol",
			{ class: "worked-steps", "aria-label": made ? "Practice problem and steps" : "Problem and steps" },
			row(false, "?", false, `problem-${key}`, worked(now, className, example.problem, reply, index, "text")),
			...example.steps.map((step, at) => row(at >= shown, String(at + 1), at === shown - 1 && at > 0, `step-${key}-${String(at)}`, worked(now, className, step, reply, index, "text"))),
			row(shown <= total, "=", shown > total, `answer-${key}`, [h("p", { class: "kicker" }, "Answer"), ...worked(now, className, example.answer, reply, index, "text")]),
		),
		h(
			"div",
			{ class: "exf" },
			shown <= total && press(next, { kind: "reveal", reply: index }, { class: "reveal" }, next),
			tryBox(now, className, index, unsaved),
		),
		!made && h("div", { class: "acts" }, press("Practice problem", { kind: "practice", reply: index }, { class: "practice-button", "aria-label": "Practice problem, made up by Claude", ...(cannotAsk(now, className) ? { disabled: "" } : {}) }, icon("example", 13), "Practice problem")),
	);
}

function replyView(now: Workspace, className: string, said: Said, index: number, fresh: boolean): Node {
	const { reply, unsaved } = said;
	const source = (citation: Citation): Node => {
		const label = `${String(citation.number)}  ${citation.file}, ${where(citation)}`;
		return h("li", {}, press(label, { kind: "open", reply: index, citation }, { class: "source-card", "aria-pressed": String(now.reading?.reply === index && now.reading.citation.number === citation.number) }, h("span", { class: `cover-thumb ${citation.unit === "slide" ? "slides" : ""}`.trim() }, String(citation.number)), h("span", { class: "label" }, h("b", {}, citation.file), h("span", { class: "place" }, ` · ${where(citation)}`))));
	};
	const found: Child[] = reply.nothingMatched
		? [h("p", {}, "Nothing in your files for this class matched this question.")]
		: reply.example !== null
			? [
					exampleView(now, className, reply, reply.example, index, unsaved !== null),
					reply.citations.length > 0 && h("ul", { class: "sources" }, ...reply.citations.map(source)),
					actsRow(now, className, index, reply),
					h("p", { class: "muted" }, `Written by ${reply.answeredBy}.`),
				]
			: [
				...paragraphsOf(reply.answer).map((paragraph) => h("p", { class: "text" }, ...linked(now, className, paragraph, reply, index))),
				listed("Why it could not be checked:", reply.uncheckedBecause),
				reply.citations.length > 0 && h("ul", { class: "sources" }, ...reply.citations.map(source)),
				listed("Not covered by your files:", reply.gaps),
				actsRow(now, className, index, reply),
				h("p", { class: "muted" }, `Answered by ${reply.answeredBy}.`),
			];
	return h(
		"li",
		{ class: "reply", "data-reply": String(index) },
		reply.example?.kind !== "practice" && h("p", { class: "question" }, reply.question),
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

const modes: { name: string; line: string; icon: IconName; mode: AskMode | undefined }[] = [
	{ name: modeNames.answer, line: "A cited answer from your files", icon: "ask", mode: "answer" },
	{ name: "Guide me", line: "Hints first; you work it out", icon: "guide", mode: undefined },
	{ name: modeNames.example, line: "Step by step from a solved problem in your files", icon: "example", mode: "example" },
	{ name: "Quiz me", line: "Questions checked against your pages", icon: "quiz", mode: undefined },
];

function composer(now: Workspace, className: string): Node {
	const hints = now.mode === "answer" ? hintsFor(now, className) : [];
	const suggestion = hints.length === 0 ? undefined : hints[now.hint % hints.length];
	const blocked = cannotAsk(now, className);
	const field = withBehaviour(
		h("textarea", {
			name: "question",
			rows: "1",
			...(now.voice !== undefined && now.voice.phase !== "unavailable" ? { class: "hearing" } : {}),
			placeholder: listeningNow(now) ? "" : (suggestion ?? (now.mode === "example" ? "Name a topic to see a solved example" : `Ask about ${className}`)),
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
	const mode = h(
		"div",
		{ class: "mode" },
		press(modeNames[now.mode], { kind: "modes", open: !now.modes }, { class: "mode-button", "aria-haspopup": "menu", "aria-expanded": String(now.modes) }, icon(now.mode === "example" ? "example" : "ask", 14), h("span", {}, modeNames[now.mode]), icon("down", 14)),
		now.modes &&
			h(
				"div",
				{ class: "menu", role: "menu", "aria-label": "Mode", "data-enter": "menu" },
				...modes.map((each) => {
					const tile = h("span", { class: "tile" }, icon(each.icon, each.icon === "guide" ? 11 : 16));
					const name = h("b", { class: "name" }, each.name, each.mode === undefined && h("span", { class: "soon" }, "Soon"));
					const body: Child[] = [tile, h("span", { class: "label" }, name, h("small", {}, each.line))];
					const { mode: choice } = each;
					return choice !== undefined
						? press(each.name, { kind: "mode", mode: choice }, { class: "menu-item", role: "menuitemradio", "aria-checked": String(choice === now.mode) }, ...body, choice === now.mode && icon("check", 14, { class: "icon tick" }))
						: h("button", { type: "button", class: "menu-item", role: "menuitemradio", "aria-checked": "false", disabled: "" }, ...body);
				}),
			),
	);
	const voice = now.voice;
	const listening = listeningNow(now);
	const mic = press(
		"Ask by voice",
		{ kind: "listen" },
		{
			class: `mic${listening ? " on" : ""}`,
			"aria-label": "Ask by voice",
			"aria-pressed": String(listening),
			"data-tip": listening ? "Stop  Esc" : "Ask by voice",
			...(blocked && !listening ? { disabled: "" } : {}),
		},
		icon("mic", 16),
	);
	const heard = voice?.phase === "unavailable" ? h("p", { class: "voice-note", role: "alert" }, icon("warning", 14), h("span", {}, voice.message)) : undefined;
	const level = voice?.phase === "listening" ? voice.level : 0;
	const hearing = h(
		"span",
		{ class: "hear", role: "status" },
		h("span", {}, voice?.phase === "starting" ? "Starting…" : "Listening"),
		h("span", { class: "meter", "aria-hidden": "true", "data-meter": "", style: `--level: ${String(level)}` }, ...[0.5, 0.8, 1, 0.8, 0.5].map((weight) => h("i", { style: `--weight: ${String(weight)}` }))),
	);
	const send = h("button", { type: "submit", class: "send", "aria-label": "Send", "data-tip": "Send  ↵", ...(blocked ? { disabled: "" } : {}) }, icon("send", 16));
	return withBehaviour(
		h(
			"form",
			{ class: "composer" },
			h("div", { class: "box" }, field, listening && hearing, !listening && suggestion !== undefined && h("span", { class: "ghost", "aria-hidden": "true" }, h("span", { class: "ghost-text" }, suggestion), h("kbd", { class: "tab-hint" }, "Tab")), heard, h("div", { class: "box-row" }, mode, h("div", { class: "actions" }, mic, send))),
		),
		{ keys: listening ? { Escape: { message: { kind: "unlisten" } } } : {}, submit: (fields) => ({ kind: "ask", question: fields["question"] ?? "" }) },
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
	const empty = replies.length === 0 && !asking && !failed && opening === undefined && notOpened === undefined;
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
					asking &&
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

function ring(fraction: number, size: number): Node {
	const percent = String(Math.round(fraction * 100));
	return h(
		"svg",
		{ viewBox: "0 0 20 20", width: String(size), height: String(size), class: "ring", role: "img", "aria-label": `${percent}% of topics asked about` },
		h("circle", { cx: "10", cy: "10", r: "7.5", class: "ring-track", fill: "none", "stroke-width": "2.5" }),
		fraction > 0 && h("circle", { cx: "10", cy: "10", r: "7.5", class: "ring-value", fill: "none", "stroke-width": "2.5", pathLength: "100", "stroke-dasharray": `${percent} 100`, "stroke-linecap": "round", transform: "rotate(-90 10 10)" }),
	);
}

function pagesOf(file: MapFile, topic: MapTopic): string {
	const unit = file.unit;
	return topic.firstPage === topic.lastPage ? `${unit} ${String(topic.firstPage)}` : `${unit}s ${String(topic.firstPage)}\u2013${String(topic.lastPage)}`;
}

function linkedTopics(now: Workspace, className: string, id: string): { out: { placed: Placed; page: number }[]; into: { placed: Placed; page: number }[] } {
	const links = mapOf(now, className)?.links ?? [];
	const known = (topicId: string): Placed | undefined => topicNamed(now, className, topicId);
	const collect = (own: "from" | "to"): { placed: Placed; page: number }[] =>
		links.flatMap((link) => {
			const other = known(own === "from" ? link.to : link.from);
			return link[own] === id && other !== undefined ? [{ placed: other, page: link.page }] : [];
		});
	return { out: collect("from"), into: collect("to") };
}

function hasLink(now: Workspace, className: string, id: string): boolean {
	return (mapOf(now, className)?.links ?? []).some((link) => link.from === id || link.to === id);
}

function topicRow(now: Workspace, className: string, file: MapFile, topic: MapTopic): Node {
	const chosen = chosenTopic(now, className)?.topic.id === topic.id;
	const linkMark = hasLink(now, className, topic.id);
	const done = topicProgress(topic);
	return h(
		"li",
		{},
		press(
			topic.title,
			{ kind: "topic", id: topic.id },
			{ class: "topic-row", "aria-label": `${topic.title}, ${pagesOf(file, topic)}${linkMark ? ", linked to another file" : ""}`, ...(chosen ? { "aria-current": "true" } : {}) },
			h("span", { class: "topic-dot", "data-state": topic.questions > 0 ? "asked" : "new", "aria-hidden": "true" }),
			h("span", { class: "label" }, topic.title),
			linkMark && h("span", { class: "link-mark", "data-tip": "Linked to another file", "aria-hidden": "true" }, icon("link", 14)),
			h("small", { class: "span" }, pagesOf(file, topic)),
			h("span", { class: "mini-bar", "aria-hidden": "true" }, h("span", { class: "fill", style: `width: ${String(Math.round(done * 100))}%` })),
		),
	);
}

function stateLine(topic: MapTopic): string {
	if (topic.questions === 0) {
		return "Not asked about yet";
	}
	const asked = `Asked about in ${String(topic.questions)} ${topic.questions === 1 ? "answer" : "answers"}`;
	return `${asked} \u00b7 ${String(topic.pagesCited)} of ${String(topic.pages.length)} pages cited`;
}

function pageTile(now: Workspace, className: string, placed: Placed, page: { page: number; passage: string | null }): Node {
	const thumb = now.thumbs[thumbKey(className, placed.file.filename, page.page)];
	const face = thumb === undefined ? h("span", { class: "thumb blank", "aria-hidden": "true" }) : h("img", { class: "thumb", src: thumb.src, width: String(thumb.width), height: String(thumb.height), alt: "", decoding: "async" });
	const label = `${placed.file.unit} ${String(page.page)}`;
	return page.passage === null
		? h("li", {}, h("span", { class: "page-tile" }, face, h("small", {}, label)))
		: h("li", {}, press(label, { kind: "openPage", file: placed.file.filename, unit: placed.file.unit, page: page.page, passage: page.passage }, { class: "page-tile", "aria-label": `Open ${placed.file.filename}, ${label}` }, face, h("small", {}, label)));
}

function linkedRows(here: Placed, rows: { placed: Placed; page: number; outgoing: boolean }[]): Child {
	return (
		rows.length > 0 &&
		h(
			"div",
			{ class: "detail-block" },
			h("h3", {}, "Linked in your files"),
			h(
				"ul",
				{ class: "link-list" },
				...rows.map((row) => {
					const citing = row.outgoing ? here : row.placed;
					const passage = citing.topic.pages.find((each) => each.page === row.page)?.passage ?? null;
					const where = `${citing.file.unit} ${String(row.page)}`;
					return h(
						"li",
						{},
						press(row.placed.topic.title, { kind: "topic", id: row.placed.topic.id }, { class: "link-row" }, icon("link", 14), h("span", { class: "label" }, h("b", {}, row.placed.topic.title), h("small", {}, `${citing.file.filename}, ${where} names both`))),
						passage !== null && press(where, { kind: "openPage", file: citing.file.filename, unit: citing.file.unit, page: row.page, passage }, { class: "citing-page", "aria-label": `Open ${citing.file.filename}, ${where}`, "data-tip": `Open ${citing.file.filename}` }, where),
					);
				}),
			),
		)
	);
}

function topicDetail(now: Workspace, className: string): Child {
	const placed = chosenTopic(now, className);
	if (placed === undefined) {
		return false;
	}
	const { file, topic } = placed;
	const { out, into } = linkedTopics(now, className, topic.id);
	const more = topic.pages.length - shownThumbnails;
	const question = `Explain \u201c${topic.title}\u201d from ${file.filename}.`;
	const count = topic.pages.length;
	return h(
		"aside",
		{ class: "topic-panel", id: "topic", "aria-label": "Topic", "data-enter": `topic-panel-${className}` },
		h(
			"div",
			{ class: "topic-head" },
			h("span", { class: "state", "data-state": topic.questions > 0 ? "asked" : "new" }, h("i", { class: "topic-dot", "data-state": topic.questions > 0 ? "asked" : "new", "aria-hidden": "true" }), stateLine(topic)),
			h("h2", {}, topic.title),
			h("small", { class: "where" }, `${file.filename} \u00b7 ${pagesOf(file, topic)}`),
			h("span", { class: "mini-bar wide", "aria-hidden": "true" }, h("span", { class: "fill", style: `width: ${String(Math.round(topicProgress(topic) * 100))}%` })),
		),
		h(
			"div",
			{ class: "topic-scroll" },
			h(
				"div",
				{ class: "detail-block" },
				h("h3", {}, `On ${String(count)} ${count === 1 ? file.unit : `${file.unit}s`}`),
				h("ul", { class: "page-tiles" }, ...topic.pages.slice(0, shownThumbnails).map((page) => pageTile(now, className, placed, page))),
				more > 0 && h("p", { class: "muted" }, `and ${String(more)} more ${more === 1 ? file.unit : `${file.unit}s`}`),
			),
			linkedRows(placed, [...out.map((row) => ({ ...row, outgoing: true })), ...into.map((row) => ({ ...row, outgoing: false }))]),
		),
		h("div", { class: "topic-actions" }, press("Ask about it", { kind: "askIn", className, question }, { class: "primary-small", ...(cannotAsk(now, className) ? { disabled: "" } : {}) }, icon("ask", 14), "Ask about it")),
	);
}

function mapScreen(now: Workspace, className: string): Node {
	const view = now.maps[className]?.view;
	const map = mapOf(now, className);
	const files = filesOf(now, className);
	const topics = topicsOf(now, className);
	return h(
		"section",
		{ class: "map-screen", id: "map", "aria-label": "Map" },
		h(
			"div",
			{ class: "scroll" },
			h(
				"div",
				{ class: "column wide" },
				h("div", { class: "files-head" }, h("div", {}, h("h2", {}, "Map"), h("p", { class: "muted" }, map === undefined ? (view === undefined ? "Reading your files\u2026" : "") : `${String(topics.length)} ${topics.length === 1 ? "topic" : "topics"} in ${String(map.files.length)} ${map.files.length === 1 ? "file" : "files"}, in course order`))),
				map !== undefined && h("p", { class: "legend", "aria-label": "Key" }, h("span", {}, h("i", { class: "topic-dot", "data-state": "asked", "aria-hidden": "true" }), "Asked about"), h("span", {}, h("i", { class: "topic-dot", "data-state": "new", "aria-hidden": "true" }), "Not asked yet"), h("span", {}, icon("link", 14), "Linked to another file")),
				view === undefined && files.length > 0 && status("working", "Drawing the map\u2026"),
				view !== undefined && view.shown !== "map" && status("trouble", view.message),
				files.length === 0 && h("div", { class: "empty" }, h("span", { class: "empty-mark", "aria-hidden": "true" }, icon("map", 20)), h("h2", {}, "Nothing to map yet"), h("p", {}, "Add files and Fathom lays their topics out in course order."), press("Add files", { kind: "tab", tab: "files" }, { class: "quiet-button" }, icon("folder", 14), "Add files")),
				map !== undefined &&
					h(
						"ol",
						{ class: "outline", "aria-label": "Course outline" },
						...map.files.map((file) =>
							h(
								"li",
								{ class: "outline-file" },
								h("div", { class: "outline-head" }, ring(fileProgress(file), 20), h("span", { class: `cover ${file.unit === "slide" ? "slides" : "pages"}`, "aria-hidden": "true" }, file.unit === "slide" ? "PPT" : "PDF"), h("span", { class: "file-text" }, h("span", { class: "name" }, file.filename), h("span", { class: "muted" }, `${String(file.topics.filter((topic) => topic.questions > 0).length)} of ${String(file.topics.length)} topics asked about`))),
								h("ul", { class: "topics", "aria-label": `Topics in ${file.filename}` }, ...file.topics.map((topic) => topicRow(now, className, file, topic))),
							),
						),
					),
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
		chosen === undefined ? homeScreen(now) : tab === "files" ? filesScreen(now, chosen) : tab === "map" ? mapScreen(now, chosen) : conversation(now, chosen);
	const beside = chosen === undefined ? false : reading !== undefined && (tab === "ask" || tab === "map") ? evidence(reading) : tab === "map" && topicDetail(now, chosen);
	return h(
		"div",
		{ class: "app", "data-sidebar": now.sidebar ? "open" : "closed", "data-panel": reading !== undefined && chosen !== undefined && (tab === "ask" || tab === "map") ? "open" : "closed" },
		sidebar(now),
		h(
			"div",
			{ class: "main" },
			header(now),
			now.trouble !== undefined && h("div", { class: "banner" }, icon("warning", 16), h("p", { role: "alert" }, now.trouble)),
			h("div", { class: "content" }, main, beside),
		),
		searchPalette(now),
	);
}
