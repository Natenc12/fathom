// quitadd.mjs <tree>: add 12 files, quit
import { readdirSync } from "node:fs"; import { S, open, scratch, sleep } from "./app.mjs";
const box = scratch("evening"), a = await open(process.argv[2], box); const { ev } = a;
if (!(await ev(() => q("[role=tab][aria-label=Files]") !== null))) await a.timed(`text(".class-toggle","Hydrology")`, `qq(".chat-row").length>0`);
await ev(() => q("[role=tab][aria-label=Files]").click()); await sleep(400); const n = await ev(() => qq("button.file-open").length);
await a.pick(readdirSync(`${S}/libraries/extra12`).slice(0, 4).map((f) => `${S}/libraries/extra12/${f}`)); await ev(() => q(".add-tile, .add-files").click());
await ev((n) => until(() => qq("button.file-open").length >= n, 60000), n + 4); await sleep(3000); console.log(process.argv[2], process.env.R ?? "", "quit", await a.quit()); box.done(); process.exit(0);
