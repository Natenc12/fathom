import type { App, Session, WebContents } from "electron";

export type LimitedWindow = Pick<WebContents, "setWindowOpenHandler" | "setWebRTCIPHandlingPolicy" | "isDestroyed" | "loadURL"> & {
	on: (event: "will-navigate", listener: (event: { preventDefault: () => void }) => void) => unknown;
	session: Pick<Session, "setPermissionRequestHandler" | "setPermissionCheckHandler" | "setDevicePermissionHandler" | "setProxy">;
};

function isNeeded(permission: string): boolean {
	return permission === "clipboard-sanitized-write";
}

const nowhere = { mode: "fixed_servers", proxyRules: "http://127.0.0.1:9", proxyBypassRules: "<-loopback>" } as const;

export function limitLookups(app: { commandLine: Pick<App["commandLine"], "appendSwitch"> }): void {
	app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");
}

export async function openLimited(contents: LimitedWindow, page: string): Promise<void> {
	contents.setWindowOpenHandler(() => ({ action: "deny" }));
	contents.on("will-navigate", (event) => {
		event.preventDefault();
	});
	contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
	contents.session.setPermissionRequestHandler((_contents, permission, answer) => {
		answer(isNeeded(permission));
	});
	contents.session.setPermissionCheckHandler((_contents, permission) => isNeeded(permission));
	contents.session.setDevicePermissionHandler(() => false);
	await contents.session.setProxy(nowhere).catch(() => undefined);
	if (!contents.isDestroyed()) {
		await contents.loadURL(page);
	}
}
