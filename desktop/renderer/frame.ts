import type { Frame } from "./contract.ts";

export const sidebarLimits = { least: 220, most: 360 } as const;

export const firstFrame: Frame = { sidebar: 264 };

export function fits(width: unknown): width is number {
	return typeof width === "number" && width >= sidebarLimits.least && width <= sidebarLimits.most;
}

export function withinLimits(width: number): number {
	return Math.min(Math.max(Math.round(width), sidebarLimits.least), sidebarLimits.most);
}
