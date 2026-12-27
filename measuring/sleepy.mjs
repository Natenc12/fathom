// sleepy.mjs <tree> <answer|import|check|start> [seconds]: stop every process of the app, as a shut lid does, go on, and say what happens
import { readdirSync } from "node:fs"; import { S, open, scratch, sleep, tree } from "./app.mjs";
import { DatabaseSync } from "node:sqlite";
const [name, when, secs = "40"] = process.argv.slice(2); const box = scratch("evening");
const shut = async (root) => { const all = tree(root); for (const p of all) try { process.kill(+p, "SIGSTOP"); } catch {} await sleep(+secs * 1000); for (const p of all.reverse()) try { process.kill(+p, "SIGCONT"); } catch {} };
const slow = '[[[1,"thinking_delta"],[2,"text_delta"],[8,"text_delta"],[1,"end"]]]'; let a; const R = { name, when, secs };
try {
  if (when === "start") {
    const t = Date.now(); const going = open(name, box); let root;
    for (let i = 0; i < 200 && !root; i++) { await sleep(10); root = tree(process.pid).find((p) => { try { return p !== String(process.pid) && readdirSync(`/proc/${p}`) && true; } catch { return false; } }); }
    await sleep(250); await shut(root); a = await going; R.shown = (Date.now() - t) / 1000 - secs; await sleep(1500);
  } else {
    a = await open(name, box, when === "import" ? {} : { SLOW: slow, PYTHONPATH: S + "/tools/slow" }); const { page, ev } = a;
    if (!(await ev(() => q("[role=tab][aria-label=Files]") !== null))) await a.timed(`text(".class-toggle","Hydrology")`, `qq(".chat-row").length>0`);
    if (when === "answer") { await page.fill(".composer textarea", box.chat.ask); await page.focus(".composer textarea"); await page.keyboard.press("Enter"); await sleep(5000); await shut(a.root); const t = Date.now(); await ev(() => until(() => q(".waiting") === null, 60000)); R.after = (Date.now() - t) / 1000; R.said = await ev(() => qq(".replies > li, .trouble").at(-1)?.textContent.slice(0, 160)); }
    if (when === "import") { await ev(() => q("[role=tab][aria-label=Files]").click()); await sleep(400); const n = await ev(() => qq("button.file-open").length); const files = readdirSync(`${S}/libraries/extra12`).map((f) => `${S}/libraries/extra12/${f}`); await a.pick(files); await ev(() => q(".add-tile, .add-files").click()); await sleep(4000); await shut(a.root); const t = Date.now(); await ev((n) => until(() => qq("button.file-open").length >= n, 60000), n + 12); R.after = (Date.now() - t) / 1000; R.trouble = await ev(() => qq(".trouble").map((e) => e.textContent)); await sleep(1500); }
    if (when === "check") { await a.timed(`q("[role=tab][aria-label^=Review]")`, `qq(".review-screen button").length>0`); await a.timed(`qq(".review-screen button").find(e=>/start|review/i.test(e.textContent)&&!e.disabled)`, `q(".q-card textarea")!==null`, 90000); await page.fill(".q-card textarea", "storage river"); await ev(() => q(".q-card [type=submit]").click()); await sleep(4000); await shut(a.root); const t = Date.now(); await ev(() => until(() => q(".feedback, .q-card .trouble") !== null, 60000)); R.after = (Date.now() - t) / 1000; R.said = await ev(() => q(".feedback, .q-card .trouble").textContent.slice(0, 160)); }
  }
  R.window = await a.ev(() => qq(".trouble,.toast").map((e) => e.textContent)); R.classes = await a.ev(() => qq(".class-toggle").length);
} catch (e) { R.failed = String(e).slice(0, 500); await a?.page.screenshot({ path: `${S}/sleepy-${when}.png` }).catch(() => {}); }
R.quit = await a?.quit(); const d = new DatabaseSync(box.lib, { readOnly: true }); R.library = [d.prepare("pragma quick_check").get(), d.prepare("select count(*) n from documents").get().n, d.prepare("select count(*) n from messages").get().n]; d.close();
box.done(); console.log(JSON.stringify(R)); process.exit(0);
