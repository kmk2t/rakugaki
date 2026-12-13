import type { Browser } from "playwright";

export const launchOptions: { args?: string[] };
export function openChromium(): Promise<Browser>;
