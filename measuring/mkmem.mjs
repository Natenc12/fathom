import { readFileSync, writeFileSync } from "node:fs";
let s = readFileSync("/home/user/scratch/tools/day.mjs", "utf8");
const a = s.indexOf('  step = "type"; await page.click'), e = s.indexOf('} catch (e) { R.failed');
const mid = `
  delete R.memOpen; delete R.memChat; const files = (process.env.FILES ?? "").split("|"); const CG = "/sys/fs/cgroup/memory/fathomtest/";
  const peak = {}; let samples = 0;
  const sample = () => { const kids = {}, all = {}; for (const p of readdirSync("/proc")) if (/^\\d+$/.test(p)) try { const s = readFileSync("/proc/" + p + "/stat", "utf8"); (kids[s.slice(s.lastIndexOf(")") + 2).split(" ")[1]] ??= []).push(p); } catch {}
    const go = (p) => { try { const c = readFileSync("/proc/" + p + "/cmdline", "utf8").replaceAll("\\0", " "); const rss = +/^VmRSS:\\s+(\\d+)/m.exec(readFileSync("/proc/" + p + "/status", "utf8"))[1] / 1024; const r = c.includes("ingest.apart") ? "apart" + p : c.includes("library.helper") && c.includes("python") && !c.startsWith("uv") ? "helper" : /type=(\\S+)/.exec(c)?.[1] ?? "main"; all[r] = (all[r] ?? 0) + rss; } catch {} (kids[p] ?? []).forEach(go); }; go(String(root));
    all.sum = Object.values(all).reduce((a, b) => a + b, 0); for (const k in all) if (all[k] > (peak[k] ?? 0)) peak[k] = Math.round(all[k]); samples++; };
  const timer = setInterval(sample, 300);
  step = "add"; await ev(() => q("[role=tab][aria-label=Files]").click()); await sleep(500);
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, files);
  const cards = await ev(() => qq("button.file-open").length); const ta = Date.now();
  await ev(() => q(".add-tile, .add-files").click()); await sleep(1500);
  step = "ask"; await ev((q) => text(".chat-row", q).click(), chat.question); await sleep(300); R.typeAdding = [];
  for (let i = 0; i < 3; i++) { await page.click(".composer textarea"); await page.fill(".composer textarea", ""); R.typeAdding.push(await type("What does the glacier")); await sleep(1500); }
  if (process.env.ASK) { await page.fill(".composer textarea", chat.ask); await page.keyboard.press("Enter"); const n = chat.replies; const t = Date.now(); await ev((n) => until(() => qq(".replies > li").length > n && qq(".reply.pending,.waiting").length === 0, 120000), n).catch(() => {}); R.asked = Date.now() - t; }
  await ev(() => q("[role=tab][aria-label=Files]").click()); await sleep(300); R.openFile = await timed('qq("button.file-open")[1]', 'q("[aria-label=\\'Close file\\']")!==null && [...qq("aside, .source-panel")].some(e=>e.textContent.length>500)');
  const T = +(process.env.WAIT ?? 150) * 1000, t9 = Date.now(); let last = "";
  while (Date.now() - t9 < T) { await sleep(500); const s = await ev(() => { const m = document.body.innerText; return { n: qq("button.file-open").length, busy: /Reading|Adding|Drawing|Getting|ready to search|Waiting/.test(m) }; }); if (!s.busy && Date.now() - ta > 4000) break; }
  R.add = Date.now() - ta; R.newFiles = (await ev(() => qq("button.file-open").length)) - cards; clearInterval(timer);
  R.says = await ev(() => qq(".file-list .file, .toast-text, [role=status], [role=alert]").map((e) => e.innerText.trim()).filter(Boolean).slice(0, 6)); R.peak = peak; await page.screenshot({ path: S + "/mem-" + tree + ".png" });
  try { R.cgPeak = Math.round(+readFileSync(CG + "memory.max_usage_in_bytes", "utf8") / 1e6); R.oom = readFileSync(CG + "memory.oom_control", "utf8").trim().replaceAll("\\n", " "); R.fail = +readFileSync(CG + "memory.failcnt", "utf8"); } catch {}
`;
s = s.slice(0, a) + mid + s.slice(e);
s = s.replace('executablePath: W + "/node_modules/electron/dist/electron", args: [', 'executablePath: "/home/user/scratch/tools/incg.sh", args: [');
writeFileSync("/home/user/scratch/tools/mem.mjs", s);
