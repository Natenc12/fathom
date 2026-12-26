import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { developerSwitchesOn, electronFramework, sign, trialStart, turnOffDeveloperSwitches } from "./desktop/packaging/harden.ts";

const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "try-")));
const app = path.join(folder, "Electron.app");
cpSync("node_modules/electron/dist/Electron.app", app, { recursive: true, verbatimSymlinks: true });
console.log("before:", developerSwitchesOn(readFileSync(electronFramework(app))));
turnOffDeveloperSwitches(electronFramework(app));
sign(app);
assert.deepEqual(developerSwitchesOn(readFileSync(electronFramework(app))), []);
console.log("starts:", trialStart(app, "Electron", folder));
console.log("with the variable:", trialStart(app, "Electron", folder, { ELECTRON_RUN_AS_NODE: "1" }));
