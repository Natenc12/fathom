// makes prof.mjs from day.mjs: scene + css variants, per-frame main-thread cost by kind
import { readFileSync, writeFileSync } from "node:fs";
const s = readFileSync("/home/user/scratch/tools/day.mjs", "utf8");
const a = s.indexOf('  step = "type"; await page.click'), e = s.indexOf('} catch (e) { R.failed');
const mid = `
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
`;
writeFileSync("/home/user/scratch/tools/prof.mjs", s.slice(0, a) + mid + s.slice(e));
