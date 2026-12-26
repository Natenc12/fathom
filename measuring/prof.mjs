import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, appendFileSync, rmSync } from "node:fs";
const require = createRequire("/opt/node22/lib/node_modules/");
const { _electron } = require("playwright");
const [tree, size, out] = process.argv.slice(2); const only = process.env.ONLY?.split(",");
const S = "/home/user/scratch", W = `/home/user/wt/${tree}`;
const dir = mkdtempSync(`${S}/run-`); mkdirSync(dir + "/home"); mkdirSync(dir + "/lib");
copyFileSync(`${S}/libraries/${size}.sqlite3`, dir + "/lib/lib.sqlite3");
const R = { tree, size }; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { PATH: process.env.PATH, DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY, HOME: dir + "/home", GCT_PROVIDERS: "standin", GCT_LIBRARY: dir + "/lib/lib.sqlite3", GCT_MODEL_DIR: S + "/models", UV_CACHE_DIR: "/root/.cache/uv", UV_OFFLINE: "1", TMPDIR: "/tmp" };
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
  R.memOpen = memory();
  const chat = JSON.parse(readFileSync(`${S}/libraries/${size}.json`));
  step = "class"; if (!(await ev(() => q("[role=tab][aria-label=Files]") !== null))) R.openClass = await timed(`text(".class-toggle","Hydrology")`, `q("[role=tab][aria-label=Files]")!==null && qq(".chat-row").length>0`);
  await sleep(500);
  step = "chat"; let t = await now();
  R.openChat = await timed(`text(".chat-row",${JSON.stringify(chat.question)})`, `qq(".replies > li").length>=${chat.replies}`);
  await sleep(3500); R.chatStall = await stall(t); R.memChat = memory();

  const scene = process.argv[4], css = JSON.parse(process.argv[5] ?? '[""]'); delete R.memOpen; delete R.memChat;
  const cdp = await page.context().newCDPSession(page);
  const trace = async (act) => { const seen = []; const on = (m) => seen.push(...m.value); cdp.on("Tracing.dataCollected", on);
    await cdp.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "cc", "blink", "toplevel", "blink.user_timing", "ui", "viz", "loading", "disabled-by-default-blink.debug", "benchmark", "rail"] } });
    const r = await act(); const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r)); await cdp.send("Tracing.end"); await done; cdp.off("Tracing.dataCollected", on);
    const main = seen.find((e) => e.name === "thread_name" && e.args?.name === "CrRendererMain"); const sum = {};
    const pid = seen.filter((e) => e.name === "UpdateLayoutTree" || e.name === "PrePaint")[0]?.pid;
    for (const e of seen) if (e.ph === "X" && e.pid === pid && ["UpdateLayoutTree", "Layout", "PrePaint", "Paint", "Layerize", "Commit", "FunctionCall", "HitTest", "RasterTask", "EventDispatch", "UpdateLayer", "FireAnimationFrame", "IntersectionObserverController::computeIntersections", "ParseHTML","MinorGC","MajorGC","RunTask"].includes(e.name)) { (sum[e.name] ??= [0, 0]); sum[e.name][0]++; sum[e.name][1] += e.dur / 1000; }
    if (process.env.TOP) { const tid = seen.find((e) => e.name === "PrePaint" && e.pid === pid)?.tid; const ev2 = seen.filter((e) => e.ph === "X" && e.pid === pid && e.tid === tid).sort((a, b) => a.ts - b.ts || b.dur - a.dur); const self = {}, st = []; for (const e of ev2) { while (st.length && st.at(-1).ts + st.at(-1).dur <= e.ts) st.pop(); self[e.name] = (self[e.name] ?? 0) + e.dur; if (st.length) self[st.at(-1).name] -= e.dur; st.push(e); } console.log("SELF", Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => k + " " + Math.round(v / 1000)).join(", ")); }
    return { r, sum: Object.fromEntries(Object.entries(sum).map(([k, [n, d]]) => [k, n + "x " + Math.round(d) + "ms"])) }; };
  await ev((v) => { window.STEP = v; }, process.env.STEP ?? 400);
  if (scene === "files" || scene === "map") { await ev((l) => q("[role=tab][aria-label=" + l + "]").click(), scene === "files" ? "Files" : "Map"); await sleep(1500); }
  if (scene === "enter") { await page.click(".composer textarea"); }
  if (process.env.CLONE) { await ev((n) => { const l = q("button.file-open").closest("ul"); const k = [...l.children]; for (let i = 0; i < n; i++) for (const c of k) l.append(c.cloneNode(true)); }, +process.env.CLONE); await sleep(800); }
  for (const c of css) {
    if (c) await ev((c) => { const s = new CSSStyleSheet(); s.replaceSync(c); document.adoptedStyleSheets = [s]; }, c); await sleep(600);
    for (let k = 0; k < 1; k++) {
    const got = process.env.WHEEL ? await trace(async () => { const box = await ev((sel) => { const e = qq(sel).filter((e) => e.scrollHeight > e.clientHeight + 50 && getComputedStyle(e).overflowY !== "visible" && getComputedStyle(e).overflowY !== "hidden")[0]; e.scrollTop = 0; e.id ||= "sc"; const b = e.getBoundingClientRect(); window.gaps = []; window.go = true; let last = performance.now(); const f = () => { const n = performance.now(); gaps.push(n - last); last = n; if (go) requestAnimationFrame(f); }; requestAnimationFrame(f); return [b.x + b.width / 2, b.y + b.height / 2]; }, scene === "files" ? ".files-screen .scroll" : scene === "map" ? ".map-screen, .map-screen *" : "#scroll"); await page.mouse.move(box[0], box[1]); for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 120); await sleep(16); } await sleep(200); return ev(() => { go = false; const g = [...gaps].sort((a, b) => a - b); return [Math.round(g[g.length >> 1]), Math.round(g[Math.floor(g.length * .9)]), Math.round(g.at(-1)), q("#scroll,#sc").scrollTop]; }); }) : scene === "enter" ? await trace(async () => { await page.fill(".composer textarea", chat.ask); await sleep(300); const t = await now(); await page.keyboard.press("Enter"); await sleep(2500); return stall(t); })
      : await trace(() => ev((sel) => { const e = qq(sel).filter((e) => e.scrollHeight > e.clientHeight + 50 && getComputedStyle(e).overflowY !== "visible" && getComputedStyle(e).overflowY !== "hidden")[0]; e.id ||= "sc"; return scrollIt("#" + e.id); }, scene === "files" ? ".files-screen .scroll" : scene === "map" ? ".map-screen, .map-screen *" : "#scroll"));
    console.log(tree, scene, JSON.stringify(c.slice(0, 60)), JSON.stringify(got)); }
    if (c) await ev(() => { document.adoptedStyleSheets = []; }); }
} catch (e) { R.failed = step + ": " + String(e).slice(0, 500); await page.screenshot({ path: `${S}/fail-${tree}-${size}.png` }).catch(() => {}); }
const tq = Date.now(); const gone = new Promise((r) => app.process().once("exit", r)); await ev(() => window.close()).catch(() => {}); await Promise.race([gone, sleep(20000)]); R.quit = Date.now() - tq;
if (errors.length) R.errors = errors.slice(0, 3);
rmSync(dir, { recursive: true, force: true });
if (out) appendFileSync(out, JSON.stringify(R) + "\n"); else console.log(JSON.stringify(R));
process.exit(0);
