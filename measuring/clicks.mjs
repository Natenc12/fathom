// clicks.mjs <tree> <size>: small clicks in a quiet app, several times each, with a profile of the window
import { open, scratch, sleep } from "./app.mjs";
const [name, size] = process.argv.slice(2); const box = scratch(size); const T = {}; let a;
const note = (k, v) => (T[k] ??= []).push(v);
try {
  a = await open(name, box); const { page, ev, timed } = a; const cdp = await page.context().newCDPSession(page); await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  if (!(await ev(() => q("[role=tab][aria-label=Files]") !== null))) await timed(`text(".class-toggle","Hydrology")`, `qq(".chat-row").length>0`); await sleep(500);
  if (process.env.CHAT) { await ev((t) => text(".chat-row", t).click(), box.chat.question); await sleep(3000); }
  const runs = +(process.env.N ?? 6);
  if (process.env.PROF) await cdp.send("Profiler.start");
  for (let i = 0; i < runs; i++) { note("search", await timed(`q(".search")`, `q(".palette input")!==null`)); await sleep(200); await page.keyboard.press("Escape"); await sleep(300); }
  await timed(`q("[role=tab][aria-label=Map]")`, `q(".topic-row")!==null`); await sleep(500);
  for (let i = 0; i < runs; i++) { note("topic", await timed(`qq(".topic-row")[${i * 2 + 1}]`, `q("#topic")!==null&&qq(".topic-row")[${i * 2 + 1}]?.getAttribute("aria-expanded")!=="x"`)); await sleep(300); await page.keyboard.press("Escape"); await sleep(300); }
  if (process.env.PROF) { const { profile } = await cdp.send("Profiler.stop"); const self = {}, total = {}, by = new Map(profile.nodes.map((n) => [n.id, n])); const parent = new Map(); for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    const nm = (n) => `${n.callFrame.functionName || "(anon)"}:${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber + 1}`;
    profile.samples.forEach((id, i) => { const d = profile.timeDeltas[i] / 1000; self[nm(by.get(id))] = (self[nm(by.get(id))] ?? 0) + d; const seen = new Set(); for (let x = id; x; x = parent.get(x)) { const k = nm(by.get(x)); if (!seen.has(k)) { seen.add(k); total[k] = (total[k] ?? 0) + d; } } });
    const top = (o, n) => Object.entries(o).filter(([k]) => !/^\((idle|root|program)/.test(k)).sort((x, y) => y[1] - x[1]).slice(0, n).map(([k, v]) => `${v.toFixed(0)}ms ${k}`).join("\n  ");
    console.log("SELF\n  " + top(self, 22) + "\nTOTAL\n  " + top(total, 40)); }
} catch (e) { console.log("failed", String(e).slice(0, 600)); }
await a?.quit(); box.done(); console.log(name, size, JSON.stringify(T)); process.exit(0);
