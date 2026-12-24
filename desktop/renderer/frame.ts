import type { Frame } from "./contract.ts";

export type Edge = Exclude<keyof Frame, "sidebarHidden">;

export const edgeLimits: Readonly<Record<Edge, { readonly least: number; readonly most: number }>> = {
	sidebar: { least: 220, most: 360 },
	panel: { least: 300, most: 520 },
};

export const firstFrame: Frame = { sidebar: 264, panel: 360 };

export function fits(edge: Edge, width: unknown): width is number {
	return typeof width === "number" && width >= edgeLimits[edge].least && width <= edgeLimits[edge].most;
}

export function withinLimits(edge: Edge, width: number): number {
	return Math.min(Math.max(Math.round(width), edgeLimits[edge].least), edgeLimits[edge].most);
}
