// slow.mjs <tree> <evening|big> '<SLOW json>' [limit]: what the window says, second by second
import { S, cpu, open, scratch, sleep } from "./app.mjs";
const [name, size, slow, limit = "120"] = process.argv.slice(2); const box = scratch(size); let a;
try {
  a = await open(name, box, { SLOW: slow, SLOW_LIMIT: limit, PYTHONPATH: S + "/tools/slow" }); const { page, ev } = a;
  if (!(await ev(() => q("[role=tab][aria-label=Files]") !== null))) { await a.timed(`text(".class-toggle","Hydrology")`, `qq(".chat-row").length>0`); }
  await sleep(500); await ev((t) => text(".chat-row", t).click(), box.chat.question); await sleep(3000);
  await ev(() => (q("[aria-label='New chat']") ?? text("button", "New chat")).click()); await sleep(300); await page.fill(".composer textarea", box.chat.ask); await sleep(1500);
  await ev(() => { window.said = []; window.draws = 0; let last = ""; const t = performance.now(); new MutationObserver(() => { draws++; const now = q(".waiting")?.textContent ?? (qq(".trouble,.failed").at(-1)?.textContent || (qq(".replies > li").at(-1)?.textContent ?? "").slice(0, 60)); if (now !== last) said.push([Math.round((performance.now() - t) / 100) / 10, last = now]); }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true }); });
  const c0 = cpu(a.root), t0 = Date.now(); await page.focus(".composer textarea"); await page.keyboard.press("Enter"); await sleep(+(process.env.SNAP ?? 2000)); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await ev(() => until(() => q(".waiting") === null, 400000)); await sleep(500); const c1 = cpu(a.root);
  console.log(JSON.stringify({ tree: name, took: (Date.now() - t0) / 1000, cpu: { helper: +(c1.python - c0.python).toFixed(2), window: +(c1.window - c0.window).toFixed(2), all: +(c1.total - c0.total).toFixed(2) }, draws: await ev(() => draws), said: await ev(() => said) }));
} catch (e) { console.log("failed", String(e).slice(0, 800)); }
await a?.quit(); box.done(); process.exit(0);
