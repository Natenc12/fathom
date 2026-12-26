import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, appendFileSync, rmSync } from "node:fs";
const require = createRequire("/opt/node22/lib/node_modules/");
const { _electron } = require("playwright");
const [tree, size, out] = process.argv.slice(2); const only = process.env.ONLY?.split(",");
const S = "/home/user/scratch", W = `/home/user/wt/${tree}`;
const dir = mkdtempSync(`${S}/run-`); mkdirSync(dir + "/home"); mkdirSync(dir + "/lib");
copyFileSync(`${S}/libraries/${size}.sqlite3`, dir + "/lib/lib.sqlite3");
const R = { tree, size }; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { CGROUP: process.env.CGROUP ?? "", ELECTRON: W + "/node_modules/electron/dist/electron", PATH: process.env.PATH, DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY, HOME: dir + "/home", GCT_PROVIDERS: "standin", GCT_LIBRARY: dir + "/lib/lib.sqlite3", GCT_MODEL_DIR: S + "/models", UV_CACHE_DIR: "/root/.cache/uv", UV_OFFLINE: "1", TMPDIR: "/tmp" };
const t0 = Date.now();
const app = await _electron.launch({ executablePath: W + "/node_modules/electron/dist/electron", args: ["--no-sandbox", ...(process.env.DPR ? ["--force-device-scale-factor=" + process.env.DPR] : []), `--user-data-dir=${dir}/data`, W + "/desktop/main.ts"], env, cwd: W });
const page = await app.firstWindow();
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
await page.waitForSelector(".class-toggle", { timeout: 60000 });
R.open = Date.now() - t0;
const root = app.process().pid;
function memory() {
  const kids = {}; for (const p of readdirSync("/proc")) if (/^\d+$/.test(p)) try { const s = readFileSync(`/proc/${p}/stat`, "utf8"); (kids[s.slice(s.lastIndexOf(")") + 2).split(" ")[1]] ??= []).push(p); } catch {}
  let all = { python: 0, window: 0, total: 0 }; const go = (p) => { try { const pss = +/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${p}/smaps_rollup`, "utf8"))[1] / 1024, c = readFileSync(`/proc/${p}/cmdline`, "utf8"); all.total += pss; if (c.includes("python")) all.python += pss; if (c.includes("type=renderer")) all.window += pss; } catch {} (kids[p] ?? []).forEach(go); };
  go(String(root)); for (const k in all) all[k] = Math.round(all[k]); return all;
}
await page.evaluate(() => {
  window.stalls = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) stalls.push([e.startTime, e.duration]); }).observe({ type: "longtask" });
  window.q = (s) => document.querySelector(s); window.qq = (s) => [...document.querySelectorAll(s)];
  window.text = (s, t) => qq(s).find((e) => (e.getAttribute("aria-label") ?? e.textContent).trim().startsWith(t) || e.textContent.trim().startsWith(t));
  window.frame = () => new Promise((r) => requestAnimationFrame(r));
  window.until = async (c, ms = 15000) => { const t = performance.now(); const f = c; while (!f()) { if (performance.now() - t > ms) throw new Error("never: " + c + " " + document.body.innerText.slice(0, 600)); await frame(); } };
  window.timed = async (act, cond) => { const el = act(); if (!el) throw new Error("no " + act); const t = performance.now(); el.click(); await until(cond); await frame(); await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); return Math.round(performance.now() - t); };
  window.keys = []; addEventListener("keydown", () => { const t = performance.now(); requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => keys.push(performance.now() - t); c.port2.postMessage(0); }); }, true);
  window.scrollIt = async (s, step = +(window.STEP ?? 400)) => { const e = q(s); const gaps = []; e.scrollTop = 0; let last = performance.now(); for (let i = 0; i < 60; i++) { e.scrollTop += step; await frame(); const n = performance.now(); gaps.push(n - last); last = n; } gaps.sort((a, b) => a - b); return [Math.round(gaps[30]), Math.round(gaps[59])]; };
  window.stall = (since) => Math.round(Math.max(0, ...stalls.filter((s) => s[0] >= since).map((s) => s[1])));
});
const ev = (f, ...a) => page.evaluate(f, ...a);
const timed = (act, cond) => page.evaluate(`timed(() => (${act}), () => (${cond}))`);
const now = () => ev(() => performance.now()), stall = (t) => ev((t) => stall(t), t);
const type = async (words) => { await ev(() => { keys.length = 0; }); await page.keyboard.type(words, { delay: 50 }); await sleep(100); return ev(() => { const k = [...keys].sort((a, b) => a - b).map(Math.round); return [k[k.length >> 1], k.at(-1)]; }); };
let step = "";
try {
  const chat = JSON.parse(readFileSync(`${S}/libraries/${size}.json`));
  step = "class"; if (!(await ev(() => q("[role=tab][aria-label=Files]") !== null))) R.openClass = await timed(`text(".class-toggle","Hydrology")`, `q("[role=tab][aria-label=Files]")!==null && qq(".chat-row").length>0`);
  step = "chat"; let t = await now();
  R.openChat = await timed(`text(".chat-row",${JSON.stringify(chat.question)})`, `qq(".replies > li").length>=${chat.replies}`);
  await sleep(+(process.env.PAUSE??0));
  step = "ask"; await page.fill(".composer textarea", chat.ask); await sleep(200);
  R.enter = undefined; t = await now(); const n = chat.replies;
  await ev(() => { window.t1 = 0; addEventListener("keydown", (e) => { if (e.key === "Enter") t1 = performance.now(); }, { capture: true, once: true }); });
  const sent = ev((n) => (async () => { await until(() => (t1>0 && (qq(".waiting").length>0 || qq(".replies > li").length>n))); await frame(); const a = performance.now() - t1; await until(() => (qq(".replies > li").length>n && qq(".reply.pending,.waiting").length===0)); await frame(); return [Math.round(a), Math.round(performance.now() - t1)]; })(), n);
  await page.focus(".composer textarea"); await page.keyboard.press("Enter"); [R.enter, R.answer] = await sent; R.askStall = await stall(t);
  R.lastAnswer = await ev(() => qq(".replies > li").at(-1).textContent.slice(0, 80));
  step = "ask again"; await sleep(1500); await page.fill(".composer textarea", chat.ask.replace("How", "Then how")); 
  await ev(() => { window.t1 = 0; addEventListener("keydown", (e) => { if (e.key === "Enter") t1 = performance.now(); }, { capture: true, once: true }); });
  const again = ev((n) => (async () => { await until(() => (t1>0)); await until(() => (qq(".replies > li").length>n && qq(".reply.pending,.waiting").length===0)); return Math.round(performance.now() - t1); })(), n + 1);
  await page.focus(".composer textarea"); await page.keyboard.press("Enter"); R.answer2 = await again; await sleep(1000);
} catch (e) { R.failed = step + ": " + String(e).slice(0, 500); await page.screenshot({ path: `${S}/fail-${tree}-${size}.png` }).catch(() => {}); }
const tq = Date.now(); const gone = new Promise((r) => app.process().once("exit", r)); await ev(() => window.close()).catch(() => {}); await Promise.race([gone, sleep(20000)]); R.quit = Date.now() - tq;
if (errors.length) R.errors = errors.slice(0, 3);
rmSync(dir, { recursive: true, force: true });
if (out) appendFileSync(out, JSON.stringify(R) + "\n"); else console.log(JSON.stringify(R));
process.exit(0);
