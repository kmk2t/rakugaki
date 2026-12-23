import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Decoded, decodePng, makePng, pattern, pixelOf } from "../testing/images.ts";
import { openChromium } from "../testing/launch-options.mjs";
import { writtenIn } from "../testing/written.ts";

const root = new URL("..", import.meta.url).pathname;
const ZOOM_STEP = 1.25;
const RED = [0xc8, 0x1e, 0x1e, 255];

interface Run {
  url: string;
  out: string;
  exit: Promise<number | null>;
  stdout(): string;
  kill(): void;
}

async function startCli(image: string): Promise<Run> {
  const cli = join(root, "bin/rakugaki");
  if (!existsSync(join(root, "dist/cli.mjs"))) throw new Error("run `bun run build` first");
  const out = await mkdtemp(join(tmpdir(), "rakugaki-image-"));
  const child = spawn(
    process.execPath,
    [cli, "--background", image, "--format", "both", "-o", out, "--timeout", "120"],
    {
      stdio: "pipe",
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => {
    stdout += String(d);
  });
  const exit = new Promise<number | null>((r) => child.on("exit", r));
  const url = await new Promise<string>((resolve, reject) => {
    child.stderr.on("data", (d) => {
      stderr += String(d);
      const m = /^url=(.+)$/m.exec(stderr);
      if (m) resolve(m[1] as string);
    });
    child.on("exit", () => reject(new Error(`exited early: ${stderr}`)));
  });
  return { url, out, exit, stdout: () => stdout, kill: () => child.kill("SIGKILL") };
}

async function writeImage(name: string, bytes: Uint8Array): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "rakugaki-image-src-"));
  const file = join(dir, name);
  await writeFile(file, bytes);
  return file;
}

let browser: Browser;
beforeAll(async () => {
  browser = await openChromium();
});
afterAll(async () => {
  await browser?.close();
});

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function open(run: Run, viewport = { width: 1440, height: 900 }) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.goto(run.url);
  const canvas = page.getByLabel("Drawing", { exact: true });
  await canvas.waitFor();
  const box = (await canvas.boundingBox()) as Box;
  return { page, canvas, box };
}

async function pick(page: Page, name: string) {
  const b = (await page.getByRole("radio", { name, exact: true }).boundingBox()) as Box;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

const bands = (x: number, y: number): [number, number, number, number] => [
  (y >> 3) & 255,
  ((x >> 4) * 9) & 255,
  ((x >> 5) + (y >> 5)) & 1 ? 230 : 40,
  255,
];

async function drag(page: Page, from: readonly [number, number], to: readonly [number, number]) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps: 10 });
  await page.mouse.up();
}

async function done(page: Page, run: Run): Promise<{ png: Decoded; svg: string }> {
  await page.getByRole("button", { name: "Done" }).click();
  await page.waitForFunction(() =>
    document.querySelector("#status")?.textContent?.startsWith("Sent"),
  );
  expect(await run.exit).toBe(0);
  expect(run.stdout()).toMatch(/^png=.+\nsvg=.+\nstrokes=\d+\n$/);
  return {
    png: decodePng(readFileSync(writtenIn(run.out, "png"))),
    svg: readFileSync(writtenIn(run.out, "svg"), "utf8"),
  };
}

const pointsOf = (svg: string): [number, number][][] =>
  [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => {
    const n = (m[1] ?? "").match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    return n.flatMap((v, i) => (i % 2 === 0 ? [[v, n[i + 1] as number] as [number, number]] : []));
  });

async function darkCenter(page: Page, canvas: Box) {
  const box = {
    x: canvas.x + canvas.width / 4,
    y: canvas.y + canvas.height / 4,
    width: canvas.width / 2,
    height: canvas.height / 2,
  };
  const shot = decodePng(await page.screenshot({ clip: box }));
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let y = 0; y < shot.height; y++) {
    for (let x = 0; x < shot.width; x++) {
      const [r, g, b] = pixelOf(shot, x, y) as [number, number, number];
      if (r < 60 && g < 60 && b < 60) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  if (x1 < 0) throw new Error("no dark pixels");
  return { x: box.x + (x0 + x1 + 1) / 2, y: box.y + (y0 + y1 + 1) / 2, size: x1 - x0 + 1, shot };
}

it("marks up a 1440x900 PNG: drawing.png is the picture with the marks, drawing.svg the marks only", async () => {
  const source = makePng(1440, 900, pattern);
  const run = await startCli(await writeImage("shot.png", source));
  try {
    const { page, box } = await open(run);
    expect(await page.locator("#message").textContent()).toBe("Mark up what you want changed");
    await pick(page, "Rectangle");
    const at = (x: number, y: number) =>
      [box.x + (x / 1440) * box.width, box.y + (y / 900) * box.height] as const;
    await drag(page, at(300, 200), at(900, 600));
    const { png, svg } = await done(page, run);

    expect([png.width, png.height]).toEqual([1440, 900]);
    expect(svg).not.toContain("<rect");
    expect(svg).toContain('viewBox="0 0 1440 900"');
    expect(svg.match(/<path\b/g)).toHaveLength(1);

    const original = decodePng(source);
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed % n;
    };
    let checked = 0;
    while (checked < 100) {
      const x = random(1440);
      const y = random(900);
      if (x > 260 && x < 940 && y > 160 && y < 640) continue;
      expect(pixelOf(png, x, y), `${x},${y}`).toEqual(pixelOf(original, x, y));
      checked++;
    }
    const corners = pointsOf(svg)[0] ?? [];
    const top = Math.min(...corners.map(([, y]) => y));
    const left = Math.min(...corners.map(([x]) => x));
    expect(pixelOf(png, 600, Math.round(top))).toEqual(RED);
    expect(pixelOf(png, Math.round(left), 400)).toEqual(RED);
  } finally {
    run.kill();
  }
});

it("a line drawn at 195% zoom lands on the same pixel of the picture as at 100%", async () => {
  const source = makePng(1440, 900, (x, y) =>
    x >= 700 && x < 740 && y >= 430 && y < 470 ? [0, 0, 0, 255] : [255, 255, 255, 255],
  );
  const run = await startCli(await writeImage("marker.png", source));
  try {
    const { page, box } = await open(run);
    await pick(page, "Line");
    await page.mouse.move(box.x + 5, box.y + 5);

    const plain = await darkCenter(page, box);
    await drag(page, [plain.x - 80, plain.y], [plain.x + 80, plain.y]);
    await page.keyboard.press("Escape"); // the Line button draws a line of pieces: end this one

    const zoom = page.getByRole("button", { name: /^Zoom \d/ });
    await zoom.click();
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Zoom in" }).click();
    await zoom.click();
    await page.mouse.move(box.x + 5, box.y + 5);
    const zoomed = await darkCenter(page, box);
    expect(Math.abs(zoomed.size / plain.size - ZOOM_STEP ** 3)).toBeLessThan(0.15);
    await drag(page, [zoomed.x, zoomed.y - 150], [zoomed.x, zoomed.y + 150]);

    await page.mouse.move(box.x + 5, box.y + 5);
    const shot = decodePng(await page.screenshot({ clip: box }));
    const row = Math.round(zoomed.y - box.y - 120);
    const red: number[] = [];
    for (let x = 0; x < shot.width; x++) {
      const [r, g, b] = pixelOf(shot, x, row) as [number, number, number];
      if (r > 150 && g < 90 && b < 90) red.push(x);
    }
    expect(red.length).toBeGreaterThan(0);
    const middle = box.x + (Math.min(...red) + Math.max(...red) + 1) / 2;
    expect(Math.abs(middle - zoomed.x)).toBeLessThanOrEqual(2);

    const { svg } = await done(page, run);
    const [horizontal, vertical] = pointsOf(svg);
    for (const [, y] of horizontal ?? []) expect(Math.abs(y - 450)).toBeLessThanOrEqual(2);
    for (const [x] of vertical ?? []) expect(Math.abs(x - 720)).toBeLessThanOrEqual(2);
    expect(vertical?.length).toBeGreaterThan(0);
  } finally {
    run.kill();
  }
});

it("a 1280x5000 PNG fits the width, scrolls, and takes a mark near the bottom", async () => {
  const source = makePng(1280, 5000, bands);
  const run = await startCli(await writeImage("tall.png", source));
  try {
    const { page, canvas } = await open(run);
    const stage = (await page.locator(".p2d-app-stage").boundingBox()) as Box;
    const paper = (await canvas.boundingBox()) as Box;
    expect(paper.width / stage.width).toBeGreaterThanOrEqual(0.9);
    await expect.poll(() => page.locator(".p2d-scroll").isVisible()).toBe(true);

    await page.keyboard.press("End");
    await pick(page, "Line");
    const y = paper.y + paper.height / 2;
    await drag(page, [paper.x + paper.width * 0.2, y], [paper.x + paper.width * 0.8, y]);
    const { png, svg } = await done(page, run);

    expect([png.width, png.height]).toEqual([1280, 5000]);
    const points = pointsOf(svg)[0] ?? [];
    expect(points.length).toBeGreaterThan(0);
    for (const [, py] of points) expect(py).toBeGreaterThan(4000);
    const [px, py] = points[0] as [number, number];
    expect(pixelOf(png, Math.round(px) + 20, Math.round(py))).toEqual(RED);
  } finally {
    run.kill();
  }
});

it("takes a JPEG", async () => {
  const page = await browser.newPage();
  const base64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1440;
    c.height = 900;
    const ctx = c.getContext("2d") as CanvasRenderingContext2D;
    const g = ctx.createLinearGradient(0, 0, 1440, 900);
    g.addColorStop(0, "#3b82f6");
    g.addColorStop(1, "#f59e0b");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1440, 900);
    return c.toDataURL("image/jpeg", 0.9).split(",")[1] as string;
  });
  await page.close();
  const run = await startCli(await writeImage("shot.jpg", Buffer.from(base64, "base64")));
  try {
    const { page: screen, box } = await open(run);
    await drag(
      screen,
      [box.x + box.width * 0.3, box.y + box.height * 0.3],
      [box.x + box.width * 0.6, box.y + box.height * 0.5],
    );
    const { png } = await done(screen, run);
    expect([png.width, png.height]).toEqual([1440, 900]);
  } finally {
    run.kill();
  }
});

it("on a picture, a 413 says that the picture is too large, not to remove strokes", async () => {
  const run = await startCli(await writeImage("big.png", makePng(400, 300, pattern)));
  try {
    const { page } = await open(run);
    await page.route("**/done?*", (route) => route.fulfill({ status: 413 }));
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Send" }).click();
    await page.waitForFunction(() => document.body.dataset.state === "failed");
    expect(await page.locator("#status").textContent()).toBe(
      "The picture is too large to send. Press Cancel and ask the agent to start again with a smaller one.",
    );
  } finally {
    run.kill();
  }
});

it("a transparent part of a PNG is white in drawing.png", async () => {
  const source = makePng(400, 300, (x, y) => (x < 200 ? [0, 0, 255, 0] : pattern(x, y)));
  const run = await startCli(await writeImage("clear.png", source));
  try {
    const { page, box } = await open(run);
    await drag(
      page,
      [box.x + box.width * 0.6, box.y + box.height * 0.5],
      [box.x + box.width * 0.9, box.y + box.height * 0.6],
    );
    const { png } = await done(page, run);
    const original = decodePng(source);
    for (const [x, y] of [
      [0, 0],
      [100, 20],
      [199, 299],
    ] as const) {
      expect(pixelOf(png, x, y)).toEqual([255, 255, 255, 255]);
    }
    expect(pixelOf(png, 300, 10)).toEqual(pixelOf(original, 300, 10));
  } finally {
    run.kill();
  }
});
