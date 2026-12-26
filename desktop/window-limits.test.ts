import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pageOrigin, servePage } from "./main-page.ts";
import { limitLookups, openLimited, type LimitedWindow } from "./window-limits.ts";

type Handler<Name extends keyof LimitedWindow["session"]> = Parameters<LimitedWindow["session"][Name]>[0];

async function limited(closed = false) {
	const set: {
		steps: string[];
		open?: Parameters<LimitedWindow["setWindowOpenHandler"]>[0];
		navigate?: (event: { preventDefault: () => void }) => void;
		network?: string;
		request?: Handler<"setPermissionRequestHandler">;
		check?: Handler<"setPermissionCheckHandler">;
		device?: Handler<"setDevicePermissionHandler">;
	} = { steps: [] };
	await openLimited({
		setWindowOpenHandler: (handler) => {
			set.open = handler;
		},
		setWebRTCIPHandlingPolicy: (policy) => {
			set.network = policy;
		},
		on: (_event, listener) => {
			set.navigate = listener;
		},
		isDestroyed: () => closed,
		loadURL: (address) => {
			set.steps.push(`open ${address}`);
			return Promise.resolve();
		},
		session: {
			setProxy: async (config) => {
				await Promise.resolve();
				set.steps.push(`send every connection to ${String(config.proxyRules)} except ${String(config.proxyBypassRules)}`);
			},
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
	}, `${pageOrigin}/`);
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
	test(`the page ${allowed ? "may copy text" : `is refused ${permission}`}`, async () => {
		const { request, check } = await limited();
		const answers: boolean[] = [];
		Reflect.apply(request ?? assert.fail(), undefined, [null, permission, (answer: boolean) => answers.push(answer), {}]);
		assert.deepEqual(answers, [allowed]);
		assert.equal(Reflect.apply(check ?? assert.fail(), undefined, [null, permission, pageOrigin, {}]), allowed);
	});
}

test("the page is refused devices, new windows and other pages", async () => {
	const { open, navigate, device } = await limited();
	assert.equal(Reflect.apply(device ?? assert.fail(), undefined, [{}]), false);
	assert.deepEqual(Reflect.apply(open ?? assert.fail(), undefined, [{}]), { action: "deny" });
	let stopped = 0;
	navigate?.({
		preventDefault: () => {
			stopped++;
		},
	});
	assert.equal(stopped, 1);
});

test("the page opens only once its connections, its own machine's included, are sent nowhere", async () => {
	const { steps, network } = await limited();
	assert.deepEqual(steps, ["send every connection to http://127.0.0.1:9 except <-loopback>", `open ${pageOrigin}/`]);
	assert.equal(network, "disable_non_proxied_udp");
	assert.equal((await limited(true)).steps.length, 1);
});

test("the window looks up no address by name", () => {
	const switches: (string | undefined)[][] = [];
	limitLookups({ commandLine: { appendSwitch: (...given) => switches.push(given) } });
	assert.deepEqual(switches, [["host-resolver-rules", "MAP * ~NOTFOUND"]]);
});

test("the app limits lookups before it is ready and opens its page only through the limits", () => {
	const main = readFileSync(new URL("main.ts", import.meta.url), "utf8");
	assert.match(main, /limitLookups\(app\);[\s\S]*app\.whenReady\(\)/);
	assert.match(main, /openLimited\(window\.webContents, /);
	assert.doesNotMatch(main, /\.load(?:URL|File)\(/);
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
