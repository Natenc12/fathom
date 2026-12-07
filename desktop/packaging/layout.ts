import path from "node:path";

export const appName = "Grounded Class Tutor";
export const repositoryRoot = path.resolve(import.meta.dirname, "..", "..");
export const builtApp = path.join(repositoryRoot, "dist", `${appName}.app`);
