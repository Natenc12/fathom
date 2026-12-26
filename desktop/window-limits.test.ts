import assert from "node:assert/strict";
import { test } from "node:test";
import { pageOrigin, servePage } from "./main-page.ts";
import { limitWindow, type LimitedWindow } from "./window-limits.ts";

type Handler<Name extends keyof LimitedWindow["session"]> = Parameters<LimitedWindow["session"][Name]>[0];

function limited() {
	const set: {
		open?: Parameters<LimitedWindow["setWindowOpenHandler"]>[0];
		navigate?: (event: { preventDefault: () => void }) => void;
		network?: string;
		request?: Handler<"setPermissionRequestHandler">;
		check?: Handler<"setPermissionCheckHandler">;
		device?: Handler<"setDevicePermissionHandler">;
	} = {};
	limitWindow({
		setWindowOpenHandler: (handler) => {
			set.open = handler;
		},
		setWebRTCIPHandlingPolicy: (policy) => {
			set.network = policy;
		},
		on: (_event, listener) => {
			set.navigate = listener;
		},
		session: {
			setPermissionRequestHandler: (handler) => {
				set.request = handler;
			},
			setPermissionCheckHandler: (handler) => {
				set.check = handler;
			},
			setDevicePermissionHandler: (handler) => {
				set.device = handler;
			},
		},
	});
	return set;
}

const permissions = [
	["clipboard-sanitized-write", true],
	["clipboard-read", false],
	["media", false],
	["display-capture", false],
	["geolocation", false],
	["notifications", false],
	["fileSystem", false],
	["openExternal", false],
	["a permission added later", false],
] as const;

for (const [permission, allowed] of permissions) {
	test(`the page ${allowed ? "may copy text" : `is refused ${permission}`}`, () => {
		const { request, check } = limited();
		const answers: boolean[] = [];
		Reflect.apply(request ?? assert.fail(), undefined, [null, permission, (answer: boolean) => answers.push(answer), {}]);
		assert.deepEqual(answers, [allowed]);
		assert.equal(Reflect.apply(check ?? assert.fail(), undefined, [null, permission, pageOrigin, {}]), allowed);
	});
}

test("the page is refused devices, new windows and other pages, and has no network path of its own", () => {
	const { open, navigate, network, device } = limited();
	assert.equal(Reflect.apply(device ?? assert.fail(), undefined, [{}]), false);
	assert.deepEqual(Reflect.apply(open ?? assert.fail(), undefined, [{}]), { action: "deny" });
	let stopped = 0;
	navigate?.({
		preventDefault: () => {
			stopped++;
		},
	});
	assert.equal(stopped, 1);
	assert.equal(network, "disable_non_proxied_udp");
});

test("the page's content policy allows only its own scripts and styles and pictures given as data", async () => {
	const page = await servePage(new Request(`${pageOrigin}/`)).text();
	const policy = /Content-Security-Policy"\s+content="([^"]+)"/.exec(page)?.[1];
	assert.deepEqual(policy?.split("; "), [
		"default-src 'none'",
		"script-src 'self'",
		"style-src 'self' 'unsafe-inline'",
		"img-src data:",
		"base-uri 'none'",
		"form-action 'none'",
	]);
});
