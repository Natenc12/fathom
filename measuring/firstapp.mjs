import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, appendFileSync, rmSync } from "node:fs";
const require = createRequire("/opt/node22/lib/node_modules/");
const { _electron } = require("playwright");
const [tree, size, out] = process.argv.slice(2); const only = process.env.ONLY?.split(",");
const S = "/home/user/scratch", W = `/home/user/wt/${tree}`;
const dir = mkdtempSync(`${S}/run-`); mkdirSync(dir + "/home"); mkdirSync(dir + "/lib");
const R = { tree, size }; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { CGROUP: process.env.CGROUP ?? "", ELECTRON: W + "/node_modules/electron/dist/electron", PATH: process.env.PATH, DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY, HOME: dir + "/home", GCT_PROVIDERS: "standin", GCT_LIBRARY: dir + "/lib/lib.sqlite3", GCT_MODEL_DIR: S + "/models", UV_CACHE_DIR: "/root/.cache/uv", UV_OFFLINE: "1", TMPDIR: "/tmp" };
const t0 = Date.now();
const app = await _electron.launch({ executablePath: W + "/node_modules/electron/dist/electron", args: ["--no-sandbox", ...(process.env.DPR ? ["--force-device-scale-factor=" + process.env.DPR] : []), `--user-data-dir=${dir}/data`, W + "/desktop/main.ts"], env, cwd: W });
const page = await app.firstWindow();
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
await page.waitForSelector("input[name=name], .home", { timeout: 60000 });
R.open = Date.now() - t0;
const root = app.process().pid;
function memory() {
  const kids = {}; for (const p of readdirSync("/proc")) if (/^\d+$/.test(p)) try { const s = readFileSync(`/proc/${p}/stat`, "utf8"); (kids[s.slice(s.lastIndexOf(")") + 2).split(" ")[1]] ??= []).push(p); } catch {}
  let all = { python: 0, window: 0, total: 0 }; const go = (p) => { try { const pss = +/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${p}/smaps_rollup`, "utf8"))[1] / 1024, c = readFileSync(`/proc/${p}/cmdline`, "utf8"); all.total += pss; if (c.includes("python")) all.python += pss; if (c.includes("type=renderer")) all.window += pss; } catch {} (kids[p] ?? []).forEach(go); };
  go(String(root)); for (const k in all) all[k] = Math.round(all[k]); all;
}
const init = "  window.stalls = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) stalls.push([e.startTime, e.duration]); }).observe({ type: \"longtask\" });\n  window.q = (s) => document.querySelector(s); window.qq = (s) => [...document.querySelectorAll(s)];\n  window.text = (s, t) => qq(s).find((e) => (e.getAttribute(\"aria-label\") ?? e.textContent).trim().startsWith(t) || e.textContent.trim().startsWith(t));\n  window.frame = () => new Promise((r) => requestAnimationFrame(r));\n  window.until = async (c, ms = 15000) => { const t = performance.now(); const f = c; while (!f()) { if (performance.now() - t > ms) throw new Error(\"never: \" + c + \" \" + document.body.innerText.slice(0, 600)); await frame(); } };\n  window.timed = async (act, cond) => { const el = act(); if (!el) throw new Error(\"no \" + act); const t = performance.now(); el.click(); await until(cond); await frame(); await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); Math.round(performance.now() - t); };\n  window.keys = []; addEventListener(\"keydown\", () => { const t = performance.now(); requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => keys.push(performance.now() - t); c.port2.postMessage(0); }); }, true);\n  window.scrollIt = async (s, step = +(window.STEP ?? 400)) => { const e = q(s); const gaps = []; e.scrollTop = 0; let last = performance.now(); for (let i = 0; i < 60; i++) { e.scrollTop += step; await frame(); const n = performance.now(); gaps.push(n - last); last = n; } gaps.sort((a, b) => a - b); return [Math.round(gaps[30]), Math.round(gaps[59])]; };\n  window.stall = (since) => Math.round(Math.max(0, ...stalls.filter((s) => s[0] >= since).map((s) => s[1])));\n";
await page.evaluate(init);
const ev = (f, ...a) => page.evaluate(f, ...a);
const timed = (act, cond) => page.evaluate(`timed(() => (${act}), () => (${cond}))`);
const now = () => ev(() => performance.now()), stall = (t) => ev((t) => stall(t), t);
const type = async (words) => { await ev(() => { keys.length = 0; }); await page.keyboard.type(words, { delay: 50 }); await sleep(100); ev(() => { const k = [...keys].sort((a, b) => a - b).map(Math.round); return [k[k.length >> 1], k.at(-1)]; }); };
let step = "";
try {

  const shots = []; const shot = async (n) => { shots.push(n); await page.screenshot({ path: `${S}/first-${n}.png` }); };
  await shot("1-open");
  step = "class"; if (!(await ev(() => q("input[name=name]") !== null))) await ev(() => qq("button").find((e) => /new class|add a class|class/i.test(e.getAttribute("aria-label") ?? e.textContent)).click());
  await sleep(300); await page.fill("input[name=name]", "Hydrology"); let t = Date.now(); await page.keyboard.press("Enter"); await ev(() => until(() => q("[role=tab][aria-label=Files]") !== null)); R.classMade = Date.now() - t; await sleep(300); await shot("2-class");
  const names = readdirSync(`${S}/libraries/normal-files`).slice(0, +(process.env.FILES ?? 1)); const files = names.map((f) => `${S}/libraries/normal-files/${f}`); R.files = names;
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, files);
  step = "add"; t = Date.now(); await ev(() => { const b = q(".add-tile, .add-files") ?? qq("button").find((e) => /add files|choose files|add your/i.test(e.textContent) && e.offsetParent); b.click(); });
  const said = []; const watch = (async () => { while (!said.over) { const w = await ev(() => (q("main") ?? document.body).innerText.replace(/\s+/g, " ").slice(0, 260)); if (said.at(-1)?.[1] !== w) said.push([Date.now() - t, w]); await sleep(60); } })().catch(() => {});
  await sleep(700); await shot("3-adding");
  step = "added"; await ev(() => until(() => window.q(".composer textarea")?.disabled === false, 60000)); R.added = Date.now() - t; await shot("4-added");
  step = "ask"; said.over = true; await watch; await page.fill(".composer textarea", process.env.Q ?? "What is this file about?"); t = Date.now(); await page.focus(".composer textarea"); await page.keyboard.press("Enter"); await sleep(150); await shot("5-asking");
  await ev(() => until(() => qq(".replies > li").length > 0 && qq(".reply.pending,.waiting").length === 0, 60000)); R.answer = Date.now() - t; await sleep(500); await shot("6-answer"); await ev(() => window.q("[role=tab][aria-label=Files]").click()); await sleep(500); await shot("7-files"); R.said = said;
} catch (e) { R.failed = step + ": " + String(e).slice(0, 500); await page.screenshot({ path: `${S}/fail-${tree}-${size}.png` }).catch(() => {}); }
const tq = Date.now(); const gone = new Promise((r) => app.process().once("exit", r)); await ev(() => window.close()).catch(() => {}); await Promise.race([gone, sleep(20000)]); R.quit = Date.now() - tq;
if (errors.length) R.errors = errors.slice(0, 3);
if (process.env.CHECK) { const { execFileSync } = await import('node:child_process'); R.after = execFileSync(W + '/.venv/bin/python', ['-c', `import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);print(d.execute('pragma quick_check').fetchone()[0], d.execute('select count(*) from documents').fetchone()[0])`, dir + '/lib/lib.sqlite3'], { encoding: 'utf8' }).trim(); }
rmSync(dir, { recursive: true, force: true });
if (out) appendFileSync(out, JSON.stringify(R) + "\n"); else console.log(JSON.stringify(R));
process.exit(0);
