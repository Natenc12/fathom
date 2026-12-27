import assert from "node:assert/strict";
import { test } from "node:test";
import type { MenuItemConstructorOptions } from "electron";
import { contextTemplate, menuTemplate } from "./menu.ts";
import type { Command } from "./renderer/contract.ts";

function items(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
	return template.flatMap((each) => (Array.isArray(each.submenu) ? each.submenu : []));
}

function titled(template: MenuItemConstructorOptions[], label: string): MenuItemConstructorOptions {
	const found = items(template).find((each) => each.label === label);
	assert.ok(found, `no menu item called ${label}`);
	return found;
}

test("each shortcut the vision's menus teach sends its page command", () => {
	const sent: Command[] = [];
	const template = menuTemplate({ name: "Fathom", isPackaged: true, send: (command) => sent.push(command), undoElsewhere: () => undefined, showLibrary: () => undefined, tellWhatIsSent: () => undefined, tellHowToRemove: () => undefined });
	const shortcuts: [string, string, Command][] = [
		["New chat", "CmdOrCtrl+N", "new-chat"],
		["New class", "Shift+CmdOrCtrl+N", "new-class"],
		["Add files…", "CmdOrCtrl+O", "add-files"],
		["Search", "CmdOrCtrl+K", "search"],
		["Ask", "CmdOrCtrl+1", "tab-ask"],
		["Review", "CmdOrCtrl+2", "tab-review"],
		["Map", "CmdOrCtrl+3", "tab-map"],
		["Files", "CmdOrCtrl+4", "tab-files"],
		["Home", "Shift+CmdOrCtrl+H", "home"],
		["Back", "CmdOrCtrl+[", "back"],
		["Focus the question box", "CmdOrCtrl+L", "focus-question"],
		["Show or hide sidebar", "Ctrl+CmdOrCtrl+S", "toggle-sidebar"],
	];
	for (const [label, accelerator, command] of shortcuts) {
		const item = titled(template, label);
		assert.equal(item.accelerator, accelerator, label);
		(item.click as () => void)();
		assert.equal(sent.at(-1), command, label);
	}
	const pages = items(template).flatMap(({ label }) => (label !== undefined && ["Ask", "Review", "Map", "Files"].includes(label) ? [label] : []));
	assert.deepEqual(pages, ["Ask", "Review", "Map", "Files"], "the View menu lists the four pages in the order of their shortcuts");
});

test("Cmd-Z and Edit > Undo ask the page to undo, and undo in the system's own panel when that has the keyboard, and Redo stays the system's", () => {
	const done: string[] = [];
	const edit = menuTemplate({ name: "Fathom", isPackaged: true, send: (command) => done.push(command), undoElsewhere: () => done.push("in the panel"), showLibrary: () => undefined, tellWhatIsSent: () => undefined, tellHowToRemove: () => undefined }).filter((each) => each.label === "Edit");
	const undo = titled(edit, "Undo");
	assert.equal(undo.accelerator, "CmdOrCtrl+Z");
	const press = undo.click as (item: unknown, focusedWindow: unknown) => void;
	press(undefined, {});
	press(undefined, undefined);
	assert.deepEqual(done, ["undo", "in the panel"]);
	assert.ok(items(edit).some((each) => each.role === "redo" && each.click === undefined));
});

test("Show library in Finder is in the File menu and asks for the library's file", () => {
	let asked = 0;
	const template = menuTemplate({
		name: "Fathom",
		isPackaged: true,
		send: () => undefined,
		undoElsewhere: () => undefined,
		showLibrary: () => {
			asked += 1;
		},
		tellWhatIsSent: () => undefined,
		tellHowToRemove: () => undefined,
	});
	const item = titled(template.filter((each) => each.label === "File"), "Show library in Finder");
	(item.click as () => void)();
	assert.equal(asked, 1);
});

test("Help answers what is sent and how to remove everything, and nothing in it is greyed out", () => {
	const told: string[] = [];
	const template = menuTemplate({ name: "Fathom", isPackaged: true, send: () => undefined, undoElsewhere: () => undefined, showLibrary: () => undefined, tellWhatIsSent: () => told.push("sent"), tellHowToRemove: () => told.push("remove") });
	const help = items(template.filter((each) => each.role === "help"));
	assert.deepEqual(help.map(({ label, enabled }) => [label, enabled]), [["What is sent when I ask?", undefined], ["How do I remove everything?", undefined]]);
	for (const { click } of help) {
		(click as () => void)();
	}
	assert.deepEqual(told, ["sent", "remove"]);
});

test("reload and developer tools exist only in a run from the repository, never in the packaged app", () => {
	const roles = (isPackaged: boolean): unknown[] =>
		items(menuTemplate({ name: "Fathom", isPackaged, send: () => undefined, undoElsewhere: () => undefined, showLibrary: () => undefined, tellWhatIsSent: () => undefined, tellHowToRemove: () => undefined })).map((each) => each.role);
	assert.ok(roles(false).includes("toggleDevTools") && roles(false).includes("reload"));
	assert.equal(roles(true).includes("toggleDevTools"), false);
	assert.equal(roles(true).includes("reload"), false);
	assert.equal(roles(true).includes("forceReload"), false);
});

test("right-click offers editing in a text field, Copy over selected text, and nothing anywhere else", () => {
	const roles = (target: { isEditable: boolean; selectionText: string }): unknown[] =>
		contextTemplate(target).map((each) => each.role ?? each.type);
	assert.deepEqual(roles({ isEditable: true, selectionText: "" }), ["cut", "copy", "paste", "separator", "selectAll"]);
	assert.deepEqual(roles({ isEditable: false, selectionText: "base flow" }), ["copy"]);
	assert.deepEqual(roles({ isEditable: false, selectionText: "  " }), []);
});
