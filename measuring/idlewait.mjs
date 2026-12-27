// idlewait.mjs <tree> [css]: processor time in 10 quiet seconds while an answer is waited for, and without a wait
import { S, cpu, open, scratch, sleep } from "./app.mjs";
const [name, css] = process.argv.slice(2); const box = scratch("evening"); const a = await open(name, box, { SLOW: '[[[60,"end"]]]', PYTHONPATH: S + "/tools/slow" }); const { page, ev } = a;
if (!(await ev(() => q("[role=tab][aria-label=Files]") !== null))) await a.timed(`text(".class-toggle","Hydrology")`, `qq(".chat-row").length>0`);
if (css) await page.addStyleTag({ content: css }); await sleep(4000);
const span = async () => { const x = cpu(a.root); await sleep(10000); const y = cpu(a.root); return { window: +(y.window - x.window).toFixed(2), all: +(y.total - x.total).toFixed(2), python: +(y.python - x.python).toFixed(2) }; };
const rest = await span(); await page.fill(".composer textarea", box.chat.ask); await page.focus(".composer textarea"); await page.keyboard.press("Enter"); await sleep(3000); const wait = await span();
console.log(name, css ?? "", JSON.stringify({ rest, wait, animations: await ev(() => document.getAnimations().map((x) => [x.animationName, x.effect.target?.className, x.effect.pseudoElement])) })); await a.quit(); box.done(); process.exit(0);
