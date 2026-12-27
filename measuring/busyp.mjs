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
const init = "  window.stalls = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) stalls.push([e.startTime, e.duration]); }).observe({ type: \"longtask\" });\n  window.q = (s) => document.querySelector(s); window.qq = (s) => [...document.querySelectorAll(s)];\n  window.text = (s, t) => qq(s).find((e) => (e.getAttribute(\"aria-label\") ?? e.textContent).trim().startsWith(t) || e.textContent.trim().startsWith(t));\n  window.frame = () => new Promise((r) => requestAnimationFrame(r));\n  window.until = async (c, ms = 15000) => { const t = performance.now(); const f = c; while (!f()) { if (performance.now() - t > ms) throw new Error(\"never: \" + c + \" \" + document.body.innerText.slice(0, 600)); await frame(); } };\n  window.timed = async (act, cond) => { const el = act(); if (!el) throw new Error(\"no \" + act); const t = performance.now(); el.click(); await until(cond); await frame(); await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); return Math.round(performance.now() - t); };\n  window.keys = []; addEventListener(\"keydown\", () => { const t = performance.now(); requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => keys.push(performance.now() - t); c.port2.postMessage(0); }); }, true);\n  window.scrollIt = async (s, step = +(window.STEP ?? 400)) => { const e = q(s); const gaps = []; e.scrollTop = 0; let last = performance.now(); for (let i = 0; i < 60; i++) { e.scrollTop += step; await frame(); const n = performance.now(); gaps.push(n - last); last = n; } gaps.sort((a, b) => a - b); return [Math.round(gaps[30]), Math.round(gaps[59])]; };\n  window.stall = (since) => Math.round(Math.max(0, ...stalls.filter((s) => s[0] >= since).map((s) => s[1])));\n";
await page.evaluate(init);
const ev = (f, ...a) => page.evaluate(f, ...a);
const timed = (act, cond) => page.evaluate(`timed(() => (${act}), () => (${cond}))`);
const now = () => ev(() => performance.now()), stall = (t) => ev((t) => stall(t), t);
const type = async (words) => { await ev(() => { keys.length = 0; }); await page.keyboard.type(words, { delay: 50 }); await sleep(100); return ev(() => { const k = [...keys].sort((a, b) => a - b).map(Math.round); return [k[k.length >> 1], k.at(-1)]; }); };
let step = "";
try {
  R.memOpen = memory();
  const chat = JSON.parse(readFileSync(`${S}/libraries/${size}.json`));
  step = "class"; if (!(await ev(() => q("[role=tab][aria-label=Files]") !== null))) R.openClass = await timed(`text(".class-toggle","Hydrology")`, `q("[role=tab][aria-label=Files]")!==null && qq(".chat-row").length>0`);

  await sleep(500);
  const T = {}; const note = (k, v) => (T[k] ??= []).push(v);
  const peak = {}; const watch = setInterval(() => { const m = memory(); for (const k in m) peak[k] = Math.max(peak[k] ?? 0, m[k]); }, 700);
  const chats = () => ev((q) => text(".chat-row", q).click(), chat.question);
  await ev(() => q("[role=tab][aria-label=Files]").click()); await sleep(500); const cards = await ev(() => qq("button.file-open").length); const ta = Date.now();
  if (process.env.ADD !== "0") {
    const files = [`${S}/heavy/Textbook 1000 pages.pdf`, ...readdirSync(`${S}/libraries/extra30`).map((f) => `${S}/libraries/extra30/${f}`)];
    await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, files);
    await ev(() => q(".add-tile, .add-files").click()); await sleep(2000);
  }
  const adding = () => ev(() => /Adding|Reading|Drawing/.test((q(".adding") ?? q(".import-here") ?? { textContent: "" }).textContent) || qq(".file-card.loading,.file-card.queued").length > 0);
  const ask = async (k, words) => { await page.fill(".composer textarea", words); await sleep(150); const n = await ev(() => qq(".replies > li").length); const sent = ev((n) => (async () => { const t = performance.now(); await until(() => qq(".replies > li").length > n && qq(".reply.pending,.waiting").length === 0, 60000); await frame(); return Math.round(performance.now() - t); })(), n); await page.focus(".composer textarea"); await page.keyboard.press("Enter"); note(k, await sent); };
  const t0m = await now();
  for (let round = 0; round < +(process.env.ROUNDS ?? 3); round++) {
    step = "new chat"; await ev(() => (q("[aria-label='New chat']") ?? text("button", "New chat")).click()); await sleep(300);
    step = "ask"; const cdp = round === 1 ? await page.context().newCDPSession(page) : undefined; if (cdp) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.start"); await ev(() => { window.marks = []; const t0 = performance.now(); window.marksT = t0; new MutationObserver((l) => marks.push([Math.round(performance.now() - t0), l.length, (document.querySelector(".replies > li:last-child")?.innerText ?? "").replace(/\s+/g, " ").slice(0, 70)])).observe(document.body, { subtree: true, childList: true, characterData: true }); }); } await ask("ask", chat.ask.replace("How", ["How", "Why", "When", "Where"][round % 4]));
    if (cdp) { const { profile: p } = await cdp.send("Profiler.stop"); const self = {}, tot = {}; const by = new Map(p.nodes.map((n) => [n.id, n])); const par = {}; for (const n of p.nodes) for (const c of n.children ?? []) par[c] = n.id; const nm = (n) => `${n.callFrame.functionName || "anon"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber + 1}`; p.samples.forEach((s, i) => { const d = p.timeDeltas[i] / 1000; let n = by.get(s); self[nm(n)] = (self[nm(n)] ?? 0) + d; const seen = new Set(); while (n) { const k = nm(n); if (!seen.has(k)) { seen.add(k); tot[k] = (tot[k] ?? 0) + d; } n = by.get(par[n.id]); } }); const top = (o, c) => Object.entries(o).sort((x, y) => y[1] - x[1]).slice(0, c).map(([k, v]) => `   ${Math.round(v)} ${k}`).join("\n"); console.log(`self\n${top(self, 14)}\ntotal\n${top(tot, 24)}`); console.log((await ev(() => marks)).map((m) => m.join(" ")).join("\n")); } step = "follow-up"; await ask("followup", "Then why does the quorum storage change it?");
    step = "cite"; if (await ev(() => qq(".replies > li .cite").length > 0)) { note("cite", await timed(`qq(".replies > li .cite").at(-1)`, `q(".source-panel mark, .source-panel .passage-mark, .source-scroll .row.marked")!==null`)); await sleep(200); note("picture", await ev(() => (async () => { const t = performance.now(); await until(() => q(".source-panel .page-picture") !== null, 5000).catch(() => {}); return Math.round(performance.now() - t); })())); await ev(() => q("[aria-label='Close source']")?.click()); await sleep(400); }
    step = "search"; await ev(() => q(".search").click()); await sleep(200); await page.keyboard.type("lattice signal"); note("search", await ev(() => (async () => { const t = performance.now(); await until(() => qq(".palette [role=option], .palette li").length > 0); await frame(); return Math.round(performance.now() - t); })())); await page.keyboard.press("Escape"); await sleep(300);
    step = "map"; note("map", await timed(`q("[role=tab][aria-label=Map]")`, `q(".topic-row")!==null`)); await sleep(200);
    step = "review"; note("review", await timed(`qq("[role=tab]").find((e)=>/^Review/.test(e.getAttribute("aria-label")))`, `q(".review-screen")!==null && qq(".review-screen button").length>0`)); await sleep(200);
    step = "files"; note("files", await timed(`q("[role=tab][aria-label=Files]")`, `q("button.file-open")!==null`)); await sleep(200);
    step = "open file"; note("file", await timed(`qq("button.file-open")[${round + 1}]`, `q("[aria-label='Close file']")!==null && [...qq("aside, .source-panel")].some(e=>e.textContent.length>500)`)); await ev(() => q("[aria-label='Close file']")?.click()); await sleep(300);
    step = "big chat"; note("chat", await timed(`text(".chat-row",${JSON.stringify(chat.question)})`, `qq(".replies > li").length>=${chat.replies}`)); await sleep(1500);
    note("adding", await adding());
  }
  step = "guide"; await ev(() => (q("[aria-label='New chat']") ?? text("button", "New chat")).click()); await sleep(300); await ev(() => q(".mode-button").click()); await sleep(200); await ev(() => text(".mode-menu .menu-item", "Guide me").click()); await sleep(200);
  await page.fill(".composer textarea", chat.ask); { const g = ev(() => (async () => { const t = performance.now(); await until(() => q(".guide-card .choices, .guide-card textarea") !== null, 60000); return Math.round(performance.now() - t); })()); await page.focus(".composer textarea"); await page.keyboard.press("Enter"); note("guide", await g); }
  note("adding", await adding()); R.stall = await stall(t0m); R.T = T; await page.screenshot({ path: `${S}/busy-${tree}.png` });
  if (process.env.STOP) { step = "stop"; await ev(() => text("button", "Stop adding")?.click()); const ts = Date.now(); while (await adding() && Date.now() - ts < 60000) await sleep(100); R.stopped = Date.now() - ts; await sleep(500); await page.screenshot({ path: `${S}/stop-${tree}.png` }); }
  clearInterval(watch); R.peak = peak; R.busyFor = Date.now() - ta;
} catch (e) { R.failed = step + ": " + String(e).slice(0, 500); await page.screenshot({ path: `${S}/fail-${tree}-${size}.png` }).catch(() => {}); }
const tq = Date.now(); const gone = new Promise((r) => app.process().once("exit", r)); await ev(() => window.close()).catch(() => {}); await Promise.race([gone, sleep(20000)]); R.quit = Date.now() - tq;
if (errors.length) R.errors = errors.slice(0, 3);
if (process.env.CHECK) { const { execFileSync } = await import('node:child_process'); R.after = execFileSync(W + '/.venv/bin/python', ['-c', `import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);print(d.execute('pragma quick_check').fetchone()[0], d.execute('select count(*) from documents').fetchone()[0])`, dir + '/lib/lib.sqlite3'], { encoding: 'utf8' }).trim(); }
rmSync(dir, { recursive: true, force: true });
if (out) appendFileSync(out, JSON.stringify(R) + "\n"); else console.log(JSON.stringify(R));
process.exit(0);
