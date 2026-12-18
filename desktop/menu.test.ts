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

test("each shortcut the vision's menus teach sends its page command, and Review and Map stay off until those screens exist", () => {
	const sent: Command[] = [];
	const template = menuTemplate({ name: "Fathom", isPackaged: true, send: (command) => sent.push(command) });
	const shortcuts: [string, string, Command][] = [
		["New chat", "CmdOrCtrl+N", "new-chat"],
		["New class", "Shift+CmdOrCtrl+N", "new-class"],
		["Add files…", "CmdOrCtrl+O", "add-files"],
		["Search", "CmdOrCtrl+K", "search"],
		["Ask", "CmdOrCtrl+1", "tab-ask"],
		["Files", "CmdOrCtrl+2", "tab-files"],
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
	assert.equal(titled(template, "Review").accelerator, "CmdOrCtrl+3");
	assert.equal(titled(template, "Review").enabled, false);
	assert.equal(titled(template, "Map").accelerator, "CmdOrCtrl+4");
	assert.equal(titled(template, "Map").enabled, false);
});

test("reload and developer tools exist only in a run from the repository, never in the packaged app", () => {
	const roles = (isPackaged: boolean): unknown[] =>
		items(menuTemplate({ name: "Fathom", isPackaged, send: () => undefined })).map((each) => each.role);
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
