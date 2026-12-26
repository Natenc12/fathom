import type { Session, WebContents } from "electron";

export type LimitedWindow = Pick<WebContents, "setWindowOpenHandler" | "setWebRTCIPHandlingPolicy"> & {
	on: (event: "will-navigate", listener: (event: { preventDefault: () => void }) => void) => unknown;
	session: Pick<Session, "setPermissionRequestHandler" | "setPermissionCheckHandler" | "setDevicePermissionHandler">;
};

function isNeeded(permission: string): boolean {
	return permission === "clipboard-sanitized-write";
}

export function limitWindow(contents: LimitedWindow): void {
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
}
