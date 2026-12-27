import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, rmSync } from "node:fs";
const require = createRequire("/opt/node22/lib/node_modules/");
const { _electron } = require("playwright");
export const S = "/home/user/scratch";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function scratch(size) {
  const dir = mkdtempSync(`${S}/run-`); mkdirSync(dir + "/home"); mkdirSync(dir + "/lib");
  copyFileSync(`${S}/libraries/${size}.sqlite3`, dir + "/lib/lib.sqlite3");
  return { dir, lib: dir + "/lib/lib.sqlite3", bytes: () => Math.round(readdirSync(dir + "/lib").filter((f) => f.startsWith("lib.sqlite3")).reduce((n, f) => n + statSync(`${dir}/lib/${f}`).size, 0) / 1e5) / 10, chat: JSON.parse(readFileSync(`${S}/libraries/${size}.json`)), done: () => rmSync(dir, { recursive: true, force: true }) };
}
export function tree(root) {
  const kids = {}; for (const p of readdirSync("/proc")) if (/^\d+$/.test(p)) try { const s = readFileSync(`/proc/${p}/stat`, "utf8"); (kids[s.slice(s.lastIndexOf(")") + 2).split(" ")[1]] ??= []).push(p); } catch {}
  const all = []; const go = (p) => { all.push(p); (kids[p] ?? []).forEach(go); }; go(String(root)); return all;
}
export function memory(root) {
  const all = { python: 0, window: 0, total: 0 };
  for (const p of tree(root)) try { const pss = +/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${p}/smaps_rollup`, "utf8"))[1] / 1024, c = readFileSync(`/proc/${p}/cmdline`, "utf8"); all.total += pss; if (c.includes("python")) all.python += pss; if (c.includes("type=renderer")) all.window += pss; } catch {}
  for (const k in all) all[k] = Math.round(all[k]); return all;
}
export function cpu(root) {
  const got = { python: 0, window: 0, total: 0 };
  for (const p of tree(root)) try { const s = readFileSync(`/proc/${p}/stat`, "utf8"), f = s.slice(s.lastIndexOf(")") + 2).split(" "), t = (+f[11] + +f[12] + +f[13] + +f[14]) / 100, c = readFileSync(`/proc/${p}/cmdline`, "utf8"); got.total += t; if (c.includes("python")) got.python += t; if (c.includes("type=renderer")) got.window += t; } catch {}
  for (const k in got) got[k] = Math.round(got[k] * 100) / 100; return got;
}
export async function open(name, box, more = {}) {
  const W = existsSync(`/home/user/wt/${name}`) ? `/home/user/wt/${name}` : name;
  const env = { PATH: process.env.PATH, DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY, HOME: box.dir + "/home", GCT_PROVIDERS: "standin", GCT_LIBRARY: box.lib, GCT_MODEL_DIR: S + "/models", UV_CACHE_DIR: "/root/.cache/uv", UV_OFFLINE: "1", TMPDIR: "/tmp", ...more };
  const t0 = Date.now();
  const app = await _electron.launch({ executablePath: W + "/node_modules/electron/dist/electron", args: ["--no-sandbox", `--user-data-dir=${box.dir}/data`, W + "/desktop/main.ts"], env, cwd: W });
  const page = await app.firstWindow(); const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
  await page.waitForSelector(".class-toggle", { timeout: 60000 }); const opened = Date.now() - t0;
  const root = app.process().pid;
  await page.evaluate(() => {
    window.stalls = []; window.watching = new PerformanceObserver((l) => { for (const e of l.getEntries()) stalls.push([e.startTime, e.duration]); }); watching.observe({ type: "longtask" });
    window.q = (s) => document.querySelector(s); window.qq = (s) => [...document.querySelectorAll(s)];
    window.text = (s, t) => qq(s).find((e) => (e.getAttribute("aria-label") ?? e.textContent).trim().startsWith(t) || e.textContent.trim().startsWith(t));
    window.frame = () => new Promise((r) => requestAnimationFrame(r));
    window.painted = async () => { await frame(); await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); };
    window.until = async (c, ms = 15000) => { const t = performance.now(); while (!c()) { if (performance.now() - t > ms) throw new Error("never: " + c + " " + document.body.innerText.slice(0, 600)); await frame(); } };
    window.timed = async (act, cond, ms) => { const el = act(); if (!el) throw new Error("no " + act); const t = performance.now(); el.click(); await until(cond, ms); await painted(); return Math.round(performance.now() - t); };
    window.keys = []; addEventListener("keydown", () => { const t = performance.now(); requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => keys.push(performance.now() - t); c.port2.postMessage(0); }); }, true);
    window.stall = (since) => Math.round(Math.max(0, ...stalls.filter((s) => s[0] >= since).map((s) => s[1])));
    window.adding = () => qq("button,[aria-label]").some((e) => /^Stop adding/.test(e.getAttribute("aria-label") ?? e.textContent.trim())) || qq(".import-here").length > 0 || /Adding files|ready to search/.test(document.body.innerText);
  });
  const ev = (f, ...a) => page.evaluate(f, ...a);
  const timed = (act, cond, ms = 15000) => page.evaluate(`timed(() => (${act}), () => (${cond}), ${ms})`);
  const type = async (words) => { await ev(() => { keys.length = 0; }); await page.keyboard.type(words, { delay: 50 }); await sleep(100); return ev(() => { const k = [...keys].sort((a, b) => a - b).map(Math.round); return [k[k.length >> 1], k.at(-1)]; }); };
  const press = async (k, cond, ms = 15000) => { const w = page.evaluate(`(async()=>{let t=0;addEventListener("keydown",()=>{t||=performance.now()},{capture:true,once:true});await until(()=>t>0);await until(()=>(${cond}),${ms});await painted();return Math.round(performance.now()-t)})()`); await sleep(30); await page.keyboard.press(k); return w; };
  const pick = (files) => app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, files);
  const quit = async () => { const t = Date.now(); const gone = new Promise((r) => app.process().once("exit", r)); await ev(() => window.close()).catch(() => {}); await Promise.race([gone, sleep(20000)]); return Date.now() - t; };
  return { app, page, root, opened, errors, ev, timed, type, press, pick, quit, now: () => ev(() => performance.now()), stall: (t) => ev((t) => stall(t), t) };
}
