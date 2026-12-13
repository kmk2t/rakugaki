import { chromium } from "playwright";

export const launchOptions =
  process.platform === "darwin"
    ? { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] }
    : {};

export function openChromium() {
  const endpoint = process.env.PW_TEST_CONNECT_WS_ENDPOINT;
  return endpoint
    ? chromium.connect(endpoint, { timeout: 15_000 })
    : chromium.launch(launchOptions);
}
