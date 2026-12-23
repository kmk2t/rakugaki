import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Page } from "playwright";
import { expect, it } from "vitest";
import { decodePng, pixelOf } from "../testing/images.ts";
import { openChromium } from "../testing/launch-options.mjs";
import { writtenIn } from "../testing/written.ts";

const root = new URL("..", import.meta.url).pathname;

function darkPixels(path: string): number {
  const png = decodePng(readFileSync(path));
  let count = 0;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) if ((pixelOf(png, x, y)[0] as number) < 128) count++;
  }
  return count;
}

const statusIs = (page: Page, text: string) =>
  page.waitForFunction((t) => document.querySelector("#status")?.textContent === t, text, {
    timeout: 5_000,
  });

it("draws one stroke in the screen and Done makes a PNG and an SVG", async () => {
  const cli = join(root, "bin/rakugaki");
  if (!existsSync(join(root, "dist/cli.mjs"))) throw new Error("run `bun run build` first");
  const out = await mkdtemp(join(tmpdir(), "rakugaki-e2e-"));

  const child = spawn(
    process.execPath,
    [cli, "--format", "both", "-o", out, "--title", "Login screen", "--timeout", "60"],
    { stdio: "pipe" },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => {
    stdout += String(d);
  });
  const url = await new Promise<string>((resolve, reject) => {
    child.stderr.on("data", (d) => {
      stderr += String(d);
      const m = /^url=(.+)$/m.exec(stderr);
      if (m) resolve(m[1] as string);
    });
    child.on("exit", () => reject(new Error(`exited early: ${stderr}`)));
  });
  const exit = new Promise<number | null>((r) => child.on("exit", r));

  const browser = await openChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.goto(url);
    const canvas = page.getByLabel("Drawing", { exact: true });
    await canvas.waitFor();
    const box = (await canvas.boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.6, { steps: 8 });
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.3, { steps: 8 });
    await page.mouse.up();
    await page.getByRole("button", { name: "Done" }).click();
    await page.waitForFunction(() =>
      document.querySelector("#status")?.textContent?.startsWith("Sent"),
    );

    expect(await exit).toBe(0);
    await expect(fetch(url)).rejects.toThrow();

    const lines = stdout.trimEnd().split("\n");
    expect(lines).toEqual([
      `png=${writtenIn(out, "png", "Login-screen")}`,
      `svg=${writtenIn(out, "svg", "Login-screen")}`,
      "strokes=1",
    ]);
    const svg = readFileSync(writtenIn(out, "svg", "Login-screen"), "utf8");
    expect(svg.match(/<path\b/g)).toHaveLength(1);
    const [, svgWidth, svgHeight] = /<svg[^>]* width="(\d+)" height="(\d+)"/.exec(svg) ?? [];

    const png = readFileSync(writtenIn(out, "png", "Login-screen")).toString("base64");
    const dark = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d") as CanvasRenderingContext2D;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if ((data[i] as number) < 128) count++;
      return { count, width: img.width, height: img.height };
    }, png);
    expect([dark.width, dark.height]).toEqual([Number(svgWidth), Number(svgHeight)]);
    expect(dark.width).toBeGreaterThan(box.width * 0.6);
    expect(dark.width).toBeLessThan(box.width * 0.6 + 60);
    expect(dark.count).toBeGreaterThan(500);
  } finally {
    await browser.close();
    child.kill("SIGKILL");
  }
});

it("rakugaki call runs rakugaki_snapshot in the page opened last, even when called before it is opened", async () => {
  const cli = join(root, "bin/rakugaki");
  if (!existsSync(join(root, "dist/cli.mjs"))) throw new Error("run `bun run build` first");
  const out = await mkdtemp(join(tmpdir(), "rakugaki-e2e-call-"));

  const child = spawn(process.execPath, [cli, "-o", out, "--timeout", "60"], { stdio: "pipe" });
  let stderr = "";
  const url = await new Promise<string>((resolve, reject) => {
    child.stderr.on("data", (d) => {
      stderr += String(d);
      const m = /^url=(.+)$/m.exec(stderr);
      if (m) resolve(m[1] as string);
    });
    child.on("exit", () => reject(new Error(`exited early: ${stderr}`)));
  });
  const exit = new Promise<number | null>((r) => child.on("exit", r));
  const call = (...argv: string[]) =>
    new Promise<{ code: number | null; stdout: string }>((resolve) => {
      const c = spawn(process.execPath, [cli, "call", url, ...argv], { stdio: "pipe" });
      let stdout = "";
      c.stdout.on("data", (d) => {
        stdout += String(d);
      });
      c.on("exit", (code) => resolve({ code, stdout }));
    });

  const browser = await openChromium();
  try {
    const waiting = call("rakugaki_snapshot");
    await new Promise((r) => setTimeout(r, 300));
    const first = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await first.goto(url);
    const canvas = first.getByLabel("Drawing", { exact: true });
    await canvas.waitFor();
    const before = await waiting;
    expect(before.code).toBe(0);
    const blank = JSON.parse(before.stdout) as { png: string };
    expect(blank.png).toBe(writtenIn(out, "png", "drawing-snapshot"));
    expect(decodePng(readFileSync(blank.png))).toMatchObject({ width: 1, height: 1 });
    await statusIs(first, "The agent looked at the drawing");

    const box = (await canvas.boundingBox()) as { x: number; y: number; width: number };
    await first.mouse.move(box.x + 100, box.y + 100);
    await first.mouse.down();
    await first.mouse.move(box.x + 400, box.y + 300, { steps: 8 });
    await first.mouse.up();

    const drawn = JSON.parse((await call("rakugaki_snapshot")).stdout) as { png: string };
    expect(darkPixels(drawn.png)).toBeGreaterThan(300);
    const { width, height } = decodePng(readFileSync(drawn.png));
    expect(width).toBeGreaterThan(300);
    expect(width).toBeLessThan(360);
    expect(height).toBeGreaterThan(200);
    expect(height).toBeLessThan(260);
    expect(await first.locator("#elsewhere").isVisible()).toBe(false);

    const second = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await second.goto(url);
    await second.getByLabel("Drawing", { exact: true }).waitFor();
    const list = await call("--list");
    expect(list.code).toBe(0);
    expect(JSON.parse(list.stdout)).toMatchObject({
      tools: expect.arrayContaining([expect.objectContaining({ name: "rakugaki_snapshot" })]),
    });
    const fromSecond = JSON.parse((await call("rakugaki_snapshot")).stdout) as { png: string };
    expect(darkPixels(fromSecond.png)).toBe(0);
    await statusIs(first, "The agent is editing the page open on your other screen");
    expect(await first.locator("#elsewhere").isVisible()).toBe(true);
    expect(await first.locator("#status").getAttribute("data-quiet")).toBe("");

    child.kill("SIGINT");
    expect(await exit).toBe(130);
    const ended = await call("rakugaki_snapshot");
    expect(ended.code).toBe(3);
  } finally {
    await browser.close();
    child.kill("SIGKILL");
  }
});

it.skipIf(process.platform === "win32")(
  "--open says so when the command that opens the browser fails",
  async () => {
    const cli = join(root, "bin/rakugaki");
    if (!existsSync(join(root, "dist/cli.mjs"))) throw new Error("run `bun run build` first");
    const bin = await mkdtemp(join(tmpdir(), "rakugaki-e2e-open-"));
    for (const name of ["open", "xdg-open"]) {
      await writeFile(join(bin, name), "#!/bin/sh\nexit 7\n", { mode: 0o755 });
    }

    const child = spawn(process.execPath, [cli, "--open", "--timeout", "1", "-o", bin], {
      stdio: "pipe",
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
    });
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    try {
      expect(await new Promise<number | null>((r) => child.on("close", r))).toBe(124);
      expect(stderr).toMatch(/^url=/m);
      expect(stderr).toMatch(/Could not open the browser \(.*exited with code 7/);
    } finally {
      child.kill("SIGKILL");
    }
  },
);

it("a <script> in --title is shown as text and never runs", async () => {
  const cli = join(root, "bin/rakugaki");
  if (!existsSync(join(root, "dist/cli.mjs"))) throw new Error("run `bun run build` first");
  const payload = '<script>window.__pwned=1</script><img src=x onerror="window.__pwned=2">';

  const child = spawn(process.execPath, [cli, "--title", payload, "--timeout", "60"], {
    stdio: "pipe",
  });
  let stderr = "";
  const url = await new Promise<string>((resolve, reject) => {
    child.stderr.on("data", (d) => {
      stderr += String(d);
      const m = /^url=(.+)$/m.exec(stderr);
      if (m) resolve(m[1] as string);
    });
    child.on("exit", () => reject(new Error(`exited early: ${stderr}`)));
  });
  const exit = new Promise<number | null>((r) => child.on("exit", r));

  const browser = await openChromium();
  try {
    const page = await browser.newPage();
    await page.goto(url);
    await page.locator("#message:not([hidden])").waitFor();
    expect(await page.locator("#message").textContent()).toBe(payload);
    expect(await page.locator("#message *").count()).toBe(0);
    expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
    child.kill("SIGINT");
    expect(await exit).toBe(130);
    await expect(fetch(url)).rejects.toThrow();
  } finally {
    await browser.close();
    child.kill("SIGKILL");
  }
});
