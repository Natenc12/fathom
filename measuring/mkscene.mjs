import { readFileSync, writeFileSync } from "node:fs";
const s = readFileSync("/home/user/scratch/tools/day.mjs", "utf8");
const a = s.indexOf('  step = "type"; await page.click'), e = s.indexOf('} catch (e) { R.failed');
const mid = `
  delete R.memOpen; delete R.memChat; step = "map"; await timed('q("[role=tab][aria-label=Map]")', 'q(".topic-row")!==null'); await sleep(1000); R.topics = [];
  for (let i = 3; i < 9; i++) { R.topics.push(await timed('qq(".topic-row")[' + i * 5 + ']', 'q("#topic")!==null && qq(".topic-row")[' + i * 5 + '].matches("[aria-current],[data-return]")')); await sleep(400); }
  await ev(() => q("[aria-label='Close topic']")?.click()); await sleep(400);
  await timed('q("[role=tab][aria-label=Files]")', 'q("button.file-open")!==null'); await sleep(1000); R.scrolls = [];
  for (let i = 0; i < 4; i++) R.scrolls.push(await ev(() => { q(".files-screen .scroll").id ||= "fscroll"; return scrollIt("#" + q(".files-screen .scroll").id); }));
`;
writeFileSync("/home/user/scratch/tools/scene.mjs", s.slice(0, a) + mid + s.slice(e));
