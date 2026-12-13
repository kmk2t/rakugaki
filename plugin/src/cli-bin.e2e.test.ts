import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openChromium } from "../testing/launch-options.mjs";
import { writtenIn } from "../testing/written.ts";

const root = new URL("..", import.meta.url).pathname;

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
    expect(dark.width).toBe(1280);
    expect(dark.height).toBe(960);
    expect(dark.count).toBeGreaterThan(500);
  } finally {
    await browser.close();
    child.kill("SIGKILL");
  }
});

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
