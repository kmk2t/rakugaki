import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { makePng } from "../testing/images.ts";
import { launchOptions } from "../testing/launch-options.mjs";
import { writtenIn } from "../testing/written.ts";

const folder = resolve(process.argv[2] ?? "image-check");
mkdirSync(folder, { recursive: true });
const cli = new URL("../dist/cli.mjs", import.meta.url).pathname;
const work = mkdtempSync(join(tmpdir(), "rakugaki-image-check-"));
const browser = await chromium.launch(launchOptions);

const card = (title, body) =>
  `<section><h2>${title}</h2><p>${body}</p><button>Save</button> <button class="ghost">Cancel</button></section>`;
const mock = (sections) => `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #1f2937; background: #f3f4f6; }
  header { display: flex; gap: 24px; align-items: center; padding: 16px 32px; background: #111827; color: #fff; }
  header b { font-size: 20px; margin-right: auto; }
  main { display: grid; grid-template-columns: repeat(2, 1fr); gap: 24px; padding: 32px; }
  section { background: #fff; border-radius: 12px; padding: 20px 24px; box-shadow: 0 1px 3px #0002; }
  h2 { margin: 0 0 8px; font-size: 18px; }
  button { font: inherit; padding: 6px 14px; border-radius: 8px; border: 0; background: #2563eb; color: #fff; }
  button.ghost { background: #e5e7eb; color: #111827; }
</style><header><b>Acme Console</b><span>Projects</span><span>Billing</span><span>Settings</span></header>
<main>${sections.join("")}</main>`;
const lorem =
  "Choose how the project is built and who can see it. Changes apply to the next deploy, and the log keeps every change for 30 days.";

async function screenshotOf(html, viewport, fullPage) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.setContent(html);
  const png = await page.screenshot({ fullPage });
  await page.close();
  return png;
}

function startCli(image) {
  const out = mkdtempSync(join(work, "out-"));
  const child = spawn(
    process.execPath,
    [cli, "--background", image, "--format", "both", "-o", out, "--timeout", "300"],
    {
      stdio: "pipe",
    },
  );
  let stdout = "";
  let stderr = "";
  const printed = new Promise((resolve) =>
    child.stdout.on("data", (d) => {
      stdout += String(d);
      if (stdout.includes("strokes=")) resolve(performance.now());
    }),
  );
  const url = new Promise((resolve, reject) => {
    child.stderr.on("data", (d) => {
      stderr += String(d);
      const m = /^url=(.+)$/m.exec(stderr);
      if (m) resolve(m[1]);
    });
    child.on("exit", (code) => reject(new Error(`exited ${code}: ${stderr}`)));
  });
  const exit = new Promise((resolve) => child.on("exit", resolve));
  return { out, url, exit, printed };
}

async function openPage(run) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  await page.goto(await run.url);
  const canvas = page.getByLabel("Drawing", { exact: true });
  await canvas.waitFor({ timeout: 60_000 });
  return { page, box: await canvas.boundingBox() };
}

async function pick(page, name) {
  const radio = page.getByRole("radio", { name, exact: true });
  const inThePanel = (await radio.count()) === 0;
  const paint = page.locator(".p2d-paint-button");
  if (inThePanel) await paint.click();
  const b = await radio.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  if (inThePanel) await paint.click();
}

async function drag(page, points) {
  await page.mouse.move(...points[0]);
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...p, { steps: 8 });
  await page.mouse.up();
}

async function done(page, run) {
  const start = performance.now();
  await page.getByRole("button", { name: "Done" }).click();
  const ms = (await run.printed) - start;
  const code = await run.exit;
  if (code !== 0) throw new Error(`exit code ${code}`);
  return Math.round(ms);
}

const times = {};

{
  const file = join(work, "wide.png");
  writeFileSync(
    file,
    await screenshotOf(
      mock([1, 2, 3, 4].map((i) => card(`Section ${i}`, lorem))),
      { width: 1440, height: 900 },
      false,
    ),
  );
  const run = startCli(file);
  const { page, box } = await openPage(run);
  const at = (x, y) => [box.x + (x / 1440) * box.width, box.y + (y / 900) * box.height];
  await pick(page, "Rect");
  await drag(page, [at(40, 208), at(216, 268)]);
  await pick(page, "Pen");
  await drag(page, [at(740, 127), at(800, 100), at(860, 127), at(800, 154), at(740, 127)]);
  await page.mouse.move(box.x + 4, box.y + 4);
  await page.screenshot({ path: join(folder, "wide-page.png") });
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Zoom in" }).click();
  await page.screenshot({ path: join(folder, "wide-zoomed.png") });
  times.wide = await done(page, run);
  copyFileSync(writtenIn(run.out, "png"), join(folder, "wide-drawing.png"));
  await page.close();
}

{
  const file = join(work, "tall.png");
  const sections = Array.from({ length: 40 }, (_, i) => card(`Section ${i + 1}`, lorem));
  writeFileSync(file, await screenshotOf(mock(sections), { width: 1280, height: 800 }, true));
  const run = startCli(file);
  const { page, box } = await openPage(run);
  await page.mouse.move(box.x + 4, box.y + 4);
  await page.screenshot({ path: join(folder, "tall-top.png") });
  await page.keyboard.press("End");
  await page.keyboard.press("PageUp");
  await pick(page, "Line");
  const y = box.y + box.height * 0.45;
  await drag(page, [
    [box.x + box.width * 0.1, y],
    [box.x + box.width * 0.45, y],
  ]);
  await page.mouse.move(box.x + 4, box.y + 4);
  await page.screenshot({ path: join(folder, "tall-scrolled.png") });
  times.tall = await done(page, run);
  copyFileSync(writtenIn(run.out, "png"), join(folder, "tall-drawing.png"));
  await page.close();
}

const bands = (x, y) => [
  (y >> 3) & 255,
  ((x >> 4) * 9) & 255,
  ((x >> 5) + (y >> 5)) & 1 ? 230 : 40,
  255,
];
for (const [name, w, h] of [
  ["8000x5000", 8000, 5000],
  ["2560x15000", 2560, 15_000],
]) {
  const file = join(work, `${name}.png`);
  const bytes = makePng(w, h, bands);
  writeFileSync(file, bytes);
  const run = startCli(file);
  const { page, box } = await openPage(run);
  await drag(page, [
    [box.x + box.width * 0.3, box.y + box.height * 0.3],
    [box.x + box.width * 0.6, box.y + box.height * 0.6],
  ]);
  times[`${name} Done to png=`] = await done(page, run);
  await page.close();
}

await browser.close();
console.log(JSON.stringify({ folder, ms: times }, null, 2));
