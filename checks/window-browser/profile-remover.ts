import { once } from "node:events";
import { removeProfileOnceItsChromeHasQuit } from "./browser.ts";

const [profile] = process.argv.slice(2);
if (profile === undefined) {
	throw new Error("profile-remover.ts needs the Chrome profile folder it removes once its test process ends");
}
process.stdin.resume();
await once(process.stdin, "end");
await removeProfileOnceItsChromeHasQuit(profile);
