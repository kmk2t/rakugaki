// Real check on a PC: runs a built CLI, draws with Playwright, presses Done, checks the PNG and SVG.
// Usage: node scripts/real-check-pc.mjs <cli.js> <mode: plain|open> <label> [portrait|landscape|desktop]
//  - plain: opens the printed url= itself.
//  - open: puts a fake `open` on PATH that records the URL, so the CLI's --open path runs for real
//    (the real `open` would start the default browser, which Playwright cannot drive).
//  - portrait / landscape: emulates a phone with touch and checks the page neither scrolls nor zooms while drawing.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, devices } from "playwright";
import { launchOptions } from "../testing/launch-options.mjs";

const [cliArg, mode = "plain", label = "check", shape = "desktop"] = process.argv.slice(2);
const cli = resolve(cliArg);
const work = join(tmpdir(), `rakugaki-r7-${label}-${Date.now()}`);
mkdirSync(work, { recursive: true });
const out = join(work, "out");
const env = { ...process.env };
let recorded = "";
if (mode === "open") {
  const bin = join(work, "bin");
  mkdirSync(bin);
  recorded = join(work, "opened-url.txt");
  writeFileSync(join(bin, "open"), `#!/bin/sh\nprintf '%s' "$1" > "${recorded}"\n`);
  chmodSync(join(bin, "open"), 0o755);
  env.PATH = `${bin}:${process.env.PATH}`;
}

const args = [
  cli,
  "--format",
  "both",
  "-o",
  out,
  "--timeout",
  "60",
  "--title",
  "Rough login screen",
];
if (mode === "open") args.push("--open");
const child = spawn(process.execPath, args, { cwd: work, stdio: "pipe", env });
let stdout = "";
let stderr = "";
child.stdout.on("data", (d) => {
  stdout += String(d);
});
child.stderr.on("data", (d) => {
  stderr += String(d);
});
const exit = new Promise((r) => child.on("exit", r));
const url = await new Promise((res, rej) => {
  const t = setInterval(() => {
    const m = /^url=(.+)$/m.exec(stderr);
    if (m) {
      clearInterval(t);
      res(m[1]);
    }
  }, 50);
  child.on("exit", () => rej(new Error(`exited early: ${stderr}`)));
});

if (mode === "open") {
  for (let i = 0; i < 100 && !existsSync(recorded); i++)
    await new Promise((r) => setTimeout(r, 50));
  const got = existsSync(recorded) ? readFileSync(recorded, "utf8") : "";
  const onThisPc = new URL(url);
  onThisPc.hostname = "127.0.0.1";
  console.log(`open called with the printed url on 127.0.0.1: ${got === onThisPc.href}`);
  if (got !== onThisPc.href) {
    throw new Error(`open got ${JSON.stringify(got)}, url= is ${url} (expected ${onThisPc.href})`);
  }
}

const phone = shape === "portrait" || shape === "landscape";
const browser = await chromium.launch(launchOptions);
let report = {};
try {
  const context = await browser.newContext(
    phone
      ? shape === "portrait"
        ? devices["iPhone 15"]
        : devices["iPhone 15 landscape"]
      : { viewport: { width: 1000, height: 900 } },
  );
  const page = await context.newPage();
  await page.goto(url);
  await page.getByLabel("Drawing", { exact: true }).waitFor();
  const box = await page.getByLabel("Drawing", { exact: true }).boundingBox();
  const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
  const points = [at(0.15, 0.25), at(0.5, 0.6), at(0.85, 0.25), at(0.85, 0.75), at(0.15, 0.75)];

  const before = await page.evaluate(() => ({
    scrollY: window.scrollY,
    scale: window.visualViewport?.scale,
    docH: document.documentElement.scrollHeight,
    innerH: window.innerHeight,
  }));
  if (phone) {
    const cdp = await context.newCDPSession(page);
    const touch = (type, p) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: p[0], y: p[1] }],
      });
    await touch("touchStart", points[0]);
    for (let i = 1; i < points.length; i++)
      for (let s = 1; s <= 10; s++) {
        const a = points[i - 1];
        const b = points[i];
        await touch("touchMove", [
          a[0] + ((b[0] - a[0]) * s) / 10,
          a[1] + ((b[1] - a[1]) * s) / 10,
        ]);
      }
    await touch("touchEnd", points.at(-1));
  } else {
    await page.mouse.move(...points[0]);
    await page.mouse.down();
    for (let i = 1; i < points.length; i++) await page.mouse.move(...points[i], { steps: 12 });
    await page.mouse.up();
  }
  const after = await page.evaluate(() => ({
    scrollY: window.scrollY,
    scale: window.visualViewport?.scale,
  }));
  report = {
    shape,
    before,
    after,
    scrolledOrZoomed: after.scrollY !== before.scrollY || after.scale !== before.scale,
  };
  await page.screenshot({ path: join(work, "screen.png") });
  await page.getByRole("button", { name: "Done" }).click();
  await page.waitForFunction(() =>
    document.querySelector("#status")?.textContent?.startsWith("Sent"),
  );
} finally {
  await browser.close();
}
const code = await exit;
console.log(
  JSON.stringify({ label, mode, exitCode: code, stdout: stdout.trim().split("\n"), ...report }),
);
const png = /^png=(.+)$/m.exec(stdout)?.[1];
if (code !== 0 || !png) process.exit(1);
const stats = spawnSync(process.execPath, [join(import.meta.dirname, "png-stats.mjs"), png], {
  encoding: "utf8",
});
console.log(stats.stdout.trim());
console.log(`screen=${join(work, "screen.png")}`);
process.exit(stats.status === 0 && !report.scrolledOrZoomed ? 0 : 1);
