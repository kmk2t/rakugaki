import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { launchOptions } from "../plugin/testing/launch-options.mjs";

const HOST_FROM_README_EXAMPLE = "192.168.0.12";
const [outArg, lang = "en"] = process.argv.slice(2);
if (!outArg) throw new Error("usage: node scripts/page-shots.mjs <output folder> [en|ja]");
const shots = resolve(outArg);
mkdirSync(shots, { recursive: true });
const root = join(import.meta.dirname, "..");
const ja = lang === "ja";
const message = ja
  ? "ログイン画面のラフを描いてください"
  : "Draw a rough layout of the login screen";

function startCli(env) {
  const work = join(tmpdir(), `rakugaki-shots-${Date.now()}`);
  const child = spawn(
    process.execPath,
    [join(root, "plugin/dist/cli.mjs"), "-o", work, "--timeout", "600", "--title", message],
    { stdio: "pipe", env: { ...process.env, ...env } },
  );
  let stderr = "";
  const exit = new Promise((r) => child.on("exit", r));
  const url = new Promise((res, rej) => {
    child.stderr.on("data", (d) => {
      stderr += String(d);
      const m = /^url=(.+)$/m.exec(stderr);
      if (m) res(m[1]);
    });
    child.on("exit", () => rej(new Error(`exited early: ${stderr}`)));
  });
  return { url, exit, child };
}

const browser = await chromium.launch({
  args: [
    ...(launchOptions.args ?? []),
    `--host-resolver-rules=MAP ${HOST_FROM_README_EXAMPLE} 127.0.0.1`,
  ],
});
try {
  for (const [name, options, onThisPc] of [
    ["desktop", { viewport: { width: 1280, height: 800 } }, true],
    [
      "phone",
      {
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      },
      false,
    ],
  ]) {
    const cli = startCli({ RAKUGAKI_LAN_ADDRESS: HOST_FROM_README_EXAMPLE });
    const context = await browser.newContext({ ...options, locale: ja ? "ja-JP" : "en-US" });
    const page = await context.newPage();
    const shown = new URL(await cli.url);
    if (onThisPc) shown.hostname = "127.0.0.1";
    await page.goto(shown.href);
    const canvas = page.getByLabel(ja ? "絵" : "Drawing", { exact: true });
    await canvas.waitFor();
    const shot = (state) => page.screenshot({ path: join(shots, `${name}-${state}.png`) });
    await shot("1-empty");

    const box = await canvas.boundingBox();
    const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
    const stroke = async (points) => {
      await page.mouse.move(...points[0]);
      await page.mouse.down();
      for (const p of points.slice(1)) await page.mouse.move(...p, { steps: 8 });
      await page.mouse.up();
    };
    await stroke([at(0.3, 0.2), at(0.7, 0.2), at(0.7, 0.8), at(0.3, 0.8), at(0.3, 0.2)]);
    await page.locator(".p2d-paint-button").click();
    await page.getByRole("radio", { name: ja ? "赤" : "Red" }).check({ force: true });
    await page.getByRole("radio", { name: ja ? "太い" : "Thick" }).check({ force: true });
    await page.locator(".p2d-paint-button").click();
    await stroke([at(0.38, 0.4), at(0.62, 0.4)]);
    await stroke([at(0.38, 0.55), at(0.62, 0.55)]);
    await shot("2-drawn");
    await page.locator('.p2d-tool[data-tool="eraser"]').click();
    await page.getByRole("menuitem", { name: ja ? "全消し" : "Clear", exact: true }).click();
    const notice = page.locator(".p2d-notice-box");
    await notice.waitFor();
    await shot("3-clear");
    await notice.getByRole("button").click();
    await page.getByRole("button", { name: "Done" }).click();
    await page.waitForFunction(() => document.body.dataset.state === "sent");
    await page.waitForTimeout(600);
    await shot("4-sent");
    await cli.exit;
    await context.close();
  }
} finally {
  await browser.close();
}
console.log(`wrote ${shots}`);
