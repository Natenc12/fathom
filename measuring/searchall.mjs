import { createRequire } from "node:module"; import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const require = createRequire("/opt/node22/lib/node_modules/"); const { _electron } = require("playwright");
const tree = process.argv[2], S = "/home/user/scratch", W = `/tmp/w/${tree}`, dir = mkdtempSync(`${S}/run-`); mkdirSync(dir + "/home"); mkdirSync(dir + "/lib"); copyFileSync(`${S}/libraries/term.sqlite3`, dir + "/lib/lib.sqlite3");
const env = { ELECTRON: W + "/node_modules/electron/dist/electron", PATH: process.env.PATH, DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY, HOME: dir + "/home", GCT_PROVIDERS: "standin", GCT_LIBRARY: dir + "/lib/lib.sqlite3", GCT_MODEL_DIR: S + "/models", UV_CACHE_DIR: "/root/.cache/uv", UV_OFFLINE: "1", TMPDIR: "/tmp" };
const app = await _electron.launch({ executablePath: env.ELECTRON, args: ["--no-sandbox", `--user-data-dir=${dir}/data`, W + "/desktop/main.ts"], env, cwd: W });
const page = await app.firstWindow(); await page.waitForSelector(".class-toggle", { timeout: 60000 }); const chat = JSON.parse(readFileSync(`${S}/libraries/large.json`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); await sleep(1500);

const run = await page.evaluate(async () => { const f = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); const t = performance.now(); document.querySelector(".search").click(); while (!document.querySelector(".palette input")) await f(); return Math.round(performance.now() - t); });
await sleep(1500); await page.evaluate(() => { window.__k = []; const inp = document.querySelector(".palette input"); addEventListener("keydown", () => { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => window.__k.push(Math.round(performance.now() - t)), 0)); }, true); });
for (const c of "how does the lattice signal") { await page.keyboard.type(c); await sleep(120); }
console.log(tree, "open", run, "keys", JSON.stringify(await page.evaluate(() => window.__k)), "rows", await page.evaluate(() => document.querySelectorAll(".palette [role=option]").length));
await page.screenshot({ path: `${S}/search-${tree}.png` }); await app.close(); rmSync(dir, { recursive: true, force: true }); process.exit(0);
