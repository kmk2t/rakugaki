import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { withFixedFont } from "../../testing/fixed-font.ts";
import { decodePng, makePng } from "../../testing/images.ts";
import { openChromium } from "../../testing/launch-options.mjs";
import { type Cli, startCli } from "../../testing/start-cli.ts";
import { writtenIn } from "../../testing/written.ts";

const root = new URL("../..", import.meta.url).pathname;

const shots = process.env.RAKUGAKI_SHOTS;
const PAST_THE_SEND_LIMIT = 6 * 1024 * 1024;

type Point = readonly [number, number];

interface Screen {
  page: Page;
  requests: string[];
  stroke(points: readonly Point[]): Promise<void>;
  touchGesture(start: readonly Point[], end: readonly Point[]): Promise<void>;
  press(name: string, role?: "button" | "radio"): Promise<void>;
}

const canvasOf = (page: Page, lang = "en") =>
  page.getByLabel(lang === "ja" ? "絵" : "Drawing", { exact: true });

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function paperBox(page: Page, lang = "en"): Promise<Box> {
  const canvas = canvasOf(page, lang);
  const box = (await canvas.boundingBox()) as Box;
  const img = decodePng(await canvas.screenshot({ scale: "css" }));
  const rows = new Array<number>(img.height).fill(0);
  const columns = new Array<number>(img.width).fill(0);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (img.data[i] === 255 && img.data[i + 1] === 255 && img.data[i + 2] === 255) {
        rows[y] = (rows[y] as number) + 1;
        columns[x] = (columns[x] as number) + 1;
      }
    }
  }
  const span = (counts: number[]): [number, number] => {
    const least = Math.max(...counts) / 2;
    const at = counts.flatMap((n, i) => (n > 0 && n >= least ? [i] : []));
    if (at.length === 0) throw new Error("No paper on the canvas");
    return [at[0] as number, (at.at(-1) as number) + 1];
  };
  const [top, bottom] = span(rows);
  const [left, right] = span(columns);
  const sx = box.width / img.width;
  const sy = box.height / img.height;
  return {
    x: box.x + left * sx,
    y: box.y + top * sy,
    width: (right - left) * sx,
    height: (bottom - top) * sy,
  };
}

async function openScreen(
  browser: Browser,
  cli: Cli,
  options: Parameters<Browser["newContext"]>[0],
  strokes = 0,
  beforeOpen?: (page: Page) => Promise<void>,
): Promise<Screen & { context: BrowserContext }> {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  await beforeOpen?.(page);
  const requests: string[] = [];
  page.on("request", (r) => {
    requests.push(r.url());
  });
  await page.goto(cli.url);
  const lang = options?.locale?.startsWith("ja") ? "ja" : "en";
  const canvas = canvasOf(page, lang);
  await canvas.waitFor();
  await page.waitForFunction((n) => document.body.dataset.strokes === n, String(strokes));
  const touch = options?.hasTouch === true;
  const cdp = touch ? await context.newCDPSession(page) : undefined;

  const box = () => paperBox(page, lang);
  const sendTouch = async (
    type: "touchStart" | "touchMove" | "touchEnd",
    points: readonly Point[],
  ) => {
    if (!cdp) throw new Error("Touch input requires a touch context");
    await cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y]) => ({ x, y })),
    });
  };

  return {
    context,
    page,
    requests,
    async touchGesture(start, end) {
      await sendTouch("touchStart", start);
      await sendTouch("touchMove", end);
      await sendTouch("touchEnd", []);
    },
    async stroke(points) {
      const b = await box();
      const at = ([fx, fy]: Point): Point => [b.x + b.width * fx, b.y + b.height * fy];
      const first = at(points[0] as Point);
      if (cdp) {
        await sendTouch("touchStart", [first]);
        for (const p of points.slice(1)) await sendTouch("touchMove", [at(p)]);
        await sendTouch("touchEnd", []);
      } else {
        await page.mouse.move(...first);
        await page.mouse.down();
        for (const p of points.slice(1)) await page.mouse.move(...at(p), { steps: 8 });
        await page.mouse.up();
      }
    },
    async press(name, role = "button") {
      const tap = async (target: Locator) => {
        const b = (await target.boundingBox()) as {
          x: number;
          y: number;
          width: number;
          height: number;
        };
        const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        if (touch) await page.touchscreen.tap(at.x, at.y);
        else await page.mouse.click(at.x, at.y);
      };
      const eraser = page.locator('.p2d-tool[data-tool="eraser"]');
      if (role === "radio" && name === "Eraser") return tap(eraser);
      if (name === "Clear") {
        await tap(eraser);
        return tap(page.getByRole("menuitem", { name, exact: true }));
      }
      const target = page.getByRole(role, { name, exact: true });
      if (role !== "radio" || (await target.count()) > 0) return tap(target);
      const paint = page.locator(".p2d-paint-button");
      await tap(paint);
      await tap(target);
      await tap(paint);
    },
  };
}

async function strokeCount(page: Page): Promise<number> {
  return Number(await page.evaluate(() => document.body.dataset.strokes));
}

async function waitForStatus(page: Page, start: string): Promise<void> {
  await page.getByRole("status").filter({ hasText: start }).waitFor();
}

async function paint(page: Page, pngPath: string) {
  const png = readFileSync(pngPath).toString("base64");
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d") as CanvasRenderingContext2D;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const n = { red: 0, blue: 0, green: 0, black: 0, blackBottomRight: 0 };
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b] = [d[i] as number, d[i + 1] as number, d[i + 2] as number];
      if (r > 150 && g < 80 && b < 80) n.red++;
      else if (b > 150 && r < 80 && g < 120) n.blue++;
      else if (g > 90 && r < 60 && b < 90) n.green++;
      else if (r < 60 && g < 60 && b < 60) {
        n.black++;
        const pixel = i / 4;
        if (pixel % c.width > c.width / 2 && Math.floor(pixel / c.width) > c.height / 2) {
          n.blackBottomRight++;
        }
      }
    }
    return { ...n, width: img.width, height: img.height };
  }, png);
}

let browser: Browser;
const cleanup: (() => Promise<void> | void)[] = [];

beforeAll(async () => {
  browser = await openChromium();
  return async () => {
    await browser.close();
  };
});

afterEach(async () => {
  for (const f of cleanup.splice(0)) await f();
});

async function shot(page: Page, name: string): Promise<void> {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: join(shots, `${name}.png`) });
}

const profiles = {
  desktop: { viewport: { width: 1280, height: 800 } },
  mobile: {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  },
} as const;

describe.each(Object.entries(profiles))(
  "full flow on %s on the paper of --size 1280x960",
  (name, profile) => {
    it("colour, width, eraser, undo, redo, clear and its undo, draw, Done keeps the strokes on the page", async () => {
      const cli = await startCli("--size", "1280x960");
      cleanup.push(() => void cli.child.kill("SIGKILL"));
      const s = await openScreen(browser, cli, { ...profile, locale: "en-US" });
      cleanup.push(() => s.context.close());
      const { page } = s;
      const origin = new URL(cli.url).origin;
      const box = await paperBox(page);
      const [width, height] = name === "mobile" ? [374, 279] : [818, 614];
      expect(Math.abs(box.width - width)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.height - height)).toBeLessThanOrEqual(1);
      expect(await page.locator(".p2d-scroll:visible").count()).toBe(0);

      await s.press("Red", "radio");
      await s.press("Thick", "radio");
      await s.stroke([
        [0.15, 0.3],
        [0.35, 0.3],
        [0.55, 0.3],
      ]);
      expect(await strokeCount(page)).toBe(1);

      await s.press("Eraser", "radio");
      await s.stroke([
        [0.35, 0.15],
        [0.35, 0.3],
        [0.35, 0.45],
      ]);
      expect(await strokeCount(page)).toBe(0);

      await s.press("Undo");
      expect(await strokeCount(page)).toBe(1);
      await s.press("Redo");
      expect(await strokeCount(page)).toBe(0);

      await s.press("Pen", "radio");
      await s.press("Blue", "radio");
      await s.stroke([
        [0.15, 0.4],
        [0.5, 0.45],
      ]);
      expect(await strokeCount(page)).toBe(1);
      await shot(page, `${name}-drawn-en`);

      const notice = page.locator(".p2d-notice-box");
      await s.press("Clear");
      await page.waitForFunction(() => document.body.dataset.strokes === "0");
      expect(await page.getByRole("dialog").count()).toBe(0);
      await notice.waitFor();
      expect(await notice.textContent()).toContain("Everything erased");
      await shot(page, `${name}-cleared-en`);
      await notice.getByRole("button", { name: "Undo" }).click();
      await page.waitForFunction(() => document.body.dataset.strokes === "1");
      expect(await notice.count()).toBe(0);
      await s.press("Clear");
      await page.waitForFunction(() => document.body.dataset.strokes === "0");

      await s.press("Pen", "radio");
      await s.press("Green", "radio");
      await s.stroke([
        [0.2, 0.55],
        [0.4, 0.7],
        [0.6, 0.55],
      ]);
      expect(await strokeCount(page)).toBe(1);
      await s.press("Done");
      await waitForStatus(page, "Sent");
      await shot(page, `${name}-sent-en`);
      expect(await cli.exit).toBe(0);
      expect(await page.getByRole("button", { name: "Undo" }).isDisabled()).toBe(true);
      expect(await page.getByRole("radio", { name: "Red", includeHidden: true }).isDisabled()).toBe(
        true,
      );
      expect(await page.getByRole("button", { name: "Cancel" }).isDisabled()).toBe(true);

      const svg = readFileSync(writtenIn(cli.out, "svg"), "utf8");
      expect(svg.match(/<path\b/g)).toHaveLength(1);
      expect(svg).toContain("#15803d");
      const counts = await paint(page, writtenIn(cli.out, "png"));
      expect(counts.width).toBe(1280);
      expect(counts.height).toBe(960);
      expect(counts.green).toBeGreaterThan(500);
      expect(counts.red).toBe(0);
      expect(counts.blue).toBe(0);
      expect(counts.black).toBe(0);

      const foreign = s.requests.filter(
        (u) => !u.startsWith("data:") && !u.startsWith("about:") && new URL(u).origin !== origin,
      );
      expect(foreign).toEqual([]);
    });
  },
);

const scrollBar = (page: Page, axis: "x" | "y") => page.locator(`.p2d-scroll[data-axis="${axis}"]`);
const thumbPosition = (page: Page, axis: "x" | "y") =>
  scrollBar(page, axis)
    .locator(".p2d-scroll-thumb")
    .evaluate((thumb, axis) => {
      const bounds = thumb.getBoundingClientRect();
      return axis === "x" ? bounds.x : bounds.y;
    }, axis);

async function scrollToEnd(page: Page, touch: boolean, axes: readonly ("x" | "y")[] = ["x", "y"]) {
  for (const axis of axes) {
    const bar = scrollBar(page, axis);
    const b = await bar.boundingBox();
    if (!b) throw new Error(`Missing ${axis} scrollbar`);
    const x = b.x + (axis === "x" ? b.width - 1 : b.width / 2);
    const y = b.y + (axis === "y" ? b.height - 1 : b.height / 2);
    if (touch) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    const thumb = await bar.locator(".p2d-scroll-thumb").boundingBox();
    if (!thumb) throw new Error(`Missing ${axis} scrollbar thumb`);
    const gap =
      axis === "x"
        ? b.x + b.width - thumb.x - thumb.width
        : b.y + b.height - thumb.y - thumb.height;
    expect(Math.abs(gap)).toBeLessThanOrEqual(1);
  }
}

describe("an infinite canvas, without --size", () => {
  it("has no paper controls, and shows a grid of dots, a button that fits everything drawn and how to move", async () => {
    for (const [name, profile] of Object.entries(profiles)) {
      const cli = await startCli();
      cleanup.push(() => void cli.child.kill("SIGKILL"));
      const s = await openScreen(browser, cli, { ...profile, locale: "en-US" });
      cleanup.push(() => s.context.close());
      const { page } = s;
      expect(await page.getByRole("button", { name: /Swap width|Paper size/ }).count()).toBe(0);
      expect(await page.getByRole("dialog").count()).toBe(0);
      const zoom = page.getByRole("button", { name: "Zoom 100%", exact: true });
      await zoom.click();
      expect(
        await page.getByRole("button", { name: "Show everything", exact: true }).isVisible(),
      ).toBe(true);
      await zoom.click();
      const hint =
        name === "mobile"
          ? "Draw with your finger or pen. Pan with two fingers."
          : "Draw with your mouse or pen. Pan with the wheel.";
      expect(await page.getByText(hint, { exact: true }).isVisible()).toBe(true);

      const canvas = (await canvasOf(page).boundingBox()) as Box;
      // the canvas takes the whole app, and the controls lie over its edges
      const box = await paperBox(page);
      expect(box.width).toBeGreaterThan(canvas.width - 2);
      expect(box.height).toBeGreaterThan(canvas.height - 80);
      const img = decodePng(await canvasOf(page).screenshot({ scale: "css" }));
      let grey = 0;
      for (let i = 0; i < img.data.length; i += 4) {
        const [r, g, b] = [img.data[i], img.data[i + 1], img.data[i + 2]] as number[];
        if (r === g && g === b && (r as number) > 100 && (r as number) < 240) grey++;
      }
      expect(grey).toBeGreaterThan(((canvas.width / 24) * (canvas.height / 24)) / 2);
      await shot(page, `${name}-infinite-en`);
    }
  });

  it("takes a line drawn left of and above where the page starts in the SVG and the PNG of Done", async () => {
    for (const [name, profile] of Object.entries(profiles)) {
      const cli = await startCli();
      cleanup.push(() => void cli.child.kill("SIGKILL"));
      const s = await openScreen(browser, cli, { ...profile, locale: "en-US" });
      cleanup.push(() => s.context.close());
      const { page } = s;
      const canvas = (await canvasOf(page).boundingBox()) as Box;
      if (name === "mobile") {
        const start = [
          [canvas.x + 100, canvas.y + 200],
          [canvas.x + 160, canvas.y + 260],
        ] as const;
        await s.touchGesture(
          start,
          start.map(([x, y]) => [x + 200, y + 200]),
        );
      } else {
        await canvasOf(page).hover();
        await page.mouse.wheel(-300, -300);
      }
      expect(await strokeCount(page)).toBe(0);
      // below the buttons that lie over the top left corner
      await s.stroke([
        [0.04, 0.16],
        [0.1, 0.2],
        [0.16, 0.16],
      ]);
      expect(await strokeCount(page)).toBe(1);
      await s.press("Done");
      await waitForStatus(page, "Sent");
      expect(await cli.exit).toBe(0);

      const svg = readFileSync(writtenIn(cli.out, "svg"), "utf8");
      const [x, y, width, height] = (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "")
        .split(" ")
        .map(Number) as number[];
      expect(x).toBeLessThan(0);
      expect(y).toBeLessThan(0);
      expect(svg).toContain(`width="${width}" height="${height}"`);
      const counts = await paint(page, writtenIn(cli.out, "png"));
      expect([counts.width, counts.height]).toEqual([width, height]);
      expect(counts.black).toBeGreaterThan(100);
    }
  });

  it("makes the PNG of a drawing wider than 4000 smaller, to 4000 on its long side", async () => {
    const cli = await startCli(
      "--draft",
      await draftFile({ add: [{ line: { x1: 0, y1: 0, x2: 9000, y2: 600 } }] }),
    );
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" }, 1);
    cleanup.push(() => s.context.close());
    await s.press("Done");
    await waitForStatus(s.page, "Sent");
    expect(await cli.exit).toBe(0);
    const svg = readFileSync(writtenIn(cli.out, "svg"), "utf8");
    const [, width, height] = (/<svg[^>]* width="(\d+)" height="(\d+)"/.exec(svg) ?? []).map(
      Number,
    ) as number[];
    expect(width).toBeGreaterThan(9000);
    const png = decodePng(readFileSync(writtenIn(cli.out, "png")));
    expect(png.width).toBe(4000);
    expect(Math.abs(png.height - ((height as number) * 4000) / (width as number))).toBeLessThan(2);
  });
});

describe("paper size", () => {
  it("keeps the hint on the screen of a phone when the paper is larger", async () => {
    const cli = await startCli("--size", "2000x3000");
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.mobile, locale: "en-US" });
    cleanup.push(() => s.context.close());
    const hint = s.page.getByText("Draw with your finger or pen. Scroll with two fingers.", {
      exact: true,
    });
    const box = await canvasOf(s.page).boundingBox();
    const label = await hint.boundingBox();
    if (!box || !label) throw new Error("Missing canvas or hint");
    expect(label.x).toBeGreaterThanOrEqual(box.x);
    expect(label.x + label.width).toBeLessThanOrEqual(box.x + box.width);
  });

  it("pans with two fingers and exports the line drawn at the lower right on a phone", async () => {
    const cli = await startCli("--size", "2000x3000");
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.mobile, locale: "en-US" });
    cleanup.push(() => s.context.close());
    const { page } = s;
    const hint = page.getByText("Draw with your finger or pen. Scroll with two fingers.", {
      exact: true,
    });
    expect(await hint.isVisible()).toBe(true);
    const box = await canvasOf(page).boundingBox();
    if (!box) throw new Error("Missing canvas");
    expect(box.width).toBeGreaterThanOrEqual(370);
    expect(await scrollBar(page, "x").isVisible()).toBe(true);
    expect(await scrollBar(page, "y").isVisible()).toBe(true);
    const left = await thumbPosition(page, "x");
    const top = await thumbPosition(page, "y");
    const start = [
      [box.x + 225, box.y + 300],
      [box.x + 270, box.y + 355],
    ] as const;
    await s.touchGesture(
      start,
      start.map(([x, y]) => [x - 200, y - 200]),
    );
    await expect.poll(() => thumbPosition(page, "x")).toBeGreaterThan(left);
    await expect.poll(() => thumbPosition(page, "y")).toBeGreaterThan(top);
    expect(await strokeCount(page)).toBe(0);

    await scrollToEnd(page, true);
    await s.press("Black", "radio");
    await s.stroke([
      [0.6, 0.7],
      [0.7, 0.8],
      [0.8, 0.7],
    ]);
    expect(await strokeCount(page)).toBe(1);
    await s.press("Done");
    await waitForStatus(page, "Sent");
    expect(await cli.exit).toBe(0);

    const pngPath = writtenIn(cli.out, "png");
    const png = readFileSync(pngPath);
    expect(png.toString("ascii", 12, 16)).toBe("IHDR");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([2000, 3000]);
    const counts = await paint(page, pngPath);
    expect(counts.blackBottomRight).toBeGreaterThan(0);
    expect(counts.black).toBe(counts.blackBottomRight);

    const svg = readFileSync(writtenIn(cli.out, "svg"), "utf8");
    expect(svg).toContain('viewBox="0 0 2000 3000"');
    const startOfLine = /<path\b[^>]*\bd="M\s*([\d.]+)[ ,]+([\d.]+)/.exec(svg);
    expect(Number(startOfLine?.[1])).toBeGreaterThan(1000);
    expect(Number(startOfLine?.[2])).toBeGreaterThan(1500);
  });

  it("scrolls the overflowing axes with the wheel, Shift and the scrollbars on a PC", async () => {
    for (const [size, scrollsHorizontally] of [
      ["2000x3000", false],
      ["4000x3000", true],
    ] as const) {
      const cli = await startCli("--size", size);
      cleanup.push(() => void cli.child.kill("SIGKILL"));
      const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
      cleanup.push(() => s.context.close());
      const { page } = s;
      expect(
        await page
          .getByText("Draw with your mouse or pen. Scroll with the wheel.", { exact: true })
          .isVisible(),
      ).toBe(true);
      await scrollBar(page, "y").waitFor();
      expect(await scrollBar(page, "x").isVisible()).toBe(scrollsHorizontally);
      const top = await thumbPosition(page, "y");
      const left = await thumbPosition(page, "x");
      await canvasOf(page).hover();
      await page.mouse.wheel(0, 100);
      await expect.poll(() => thumbPosition(page, "y")).toBeGreaterThan(top);
      expect(await thumbPosition(page, "x")).toBe(left);

      await page.keyboard.down("Shift");
      await page.mouse.wheel(0, 100);
      await page.keyboard.up("Shift");
      if (scrollsHorizontally) {
        await expect.poll(() => thumbPosition(page, "x")).toBeGreaterThan(left);
      } else {
        expect(await scrollBar(page, "x").isVisible()).toBe(false);
      }
      await scrollToEnd(page, false, scrollsHorizontally ? ["x", "y"] : ["y"]);
      expect(await strokeCount(page)).toBe(0);
    }
  });

  it("shows the whole page when the size is within its reference dimensions", async () => {
    for (const [size, aspect] of [
      ["960x1280", 3 / 4],
      ["800x600", 4 / 3],
    ] as const) {
      const cli = await startCli("--size", size);
      cleanup.push(() => void cli.child.kill("SIGKILL"));
      for (const profile of Object.values(profiles)) {
        const s = await openScreen(browser, cli, { ...profile, locale: "en-US" });
        cleanup.push(() => s.context.close());
        const box = await paperBox(s.page);
        expect(box.width / box.height).toBeCloseTo(aspect, 1);
        expect(await s.page.locator(".p2d-scroll:visible").count()).toBe(0);
      }
    }
  });
});

describe("other screen behaviour", () => {
  it("Cancel ends the CLI with exit code 3 and stops the app", async () => {
    const cli = await startCli();
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
    cleanup.push(() => s.context.close());
    await s.press("Cancel");
    await waitForStatus(s.page, "Cancelled");
    expect(await cli.exit).toBe(3);
    expect(cli.stdout()).toBe("");
    expect(cli.stderr()).toContain("Cancelled by the user");
    expect(await s.page.getByRole("button", { name: "Done" }).isDisabled()).toBe(true);
    expect(await s.page.getByRole("radio", { name: "Eraser" }).isDisabled()).toBe(true);
    await expect(fetch(cli.url)).rejects.toThrow();
  });

  it("the timeout ends the screen too, and nothing keeps listening", async () => {
    const cli = await startCli("--timeout", "3");
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
    cleanup.push(() => s.context.close());
    await s.page.getByRole("status").filter({ hasText: "Time is up" }).waitFor({ timeout: 10_000 });
    expect(await cli.exit).toBe(124);
    expect(await s.page.getByRole("button", { name: "Done" }).isDisabled()).toBe(true);
    await expect(fetch(cli.url)).rejects.toThrow();
  });

  it("a tab that a script may close closes itself after Done", async () => {
    const cli = await startCli();
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const context = await browser.newContext({ ...profiles.desktop, locale: "en-US" });
    cleanup.push(() => context.close());
    const opener = await context.newPage();
    const [tab] = await Promise.all([
      context.waitForEvent("page"),
      opener.evaluate((url) => void window.open(url), cli.url),
    ]);
    await canvasOf(tab).waitFor();
    const closed = tab.waitForEvent("close", { timeout: 10_000 });
    await tab.getByRole("button", { name: "Done" }).click();
    await tab.getByRole("button", { name: "Send" }).click();
    await closed;
    expect(await cli.exit).toBe(0);
  });

  it.each([
    ["en-US", "The drawing is too large to send. Remove some strokes, then press Done again."],
    ["ja-JP", "絵が大きすぎて送信できません。線を減らして、もう一度 Done を押してください"],
  ])("tells that the drawing is too large when the CLI answers 413 (%s)", async (locale, words) => {
    const cli = await startCli();
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.mobile, locale });
    cleanup.push(() => s.context.close());
    const { page } = s;
    await s.stroke([
      [0.2, 0.3],
      [0.5, 0.5],
    ]);
    await page.route("**/done?*", (route) =>
      route.continue({ postData: route.request().postData() + " ".repeat(PAST_THE_SEND_LIMIT) }),
    );
    await s.press("Done");
    await waitForStatus(page, words);
    expect(await page.locator("#status").textContent()).toBe(words);
    await shot(page, `mobile-too-large-${locale}`);
    const note = (await page.locator("#status").boundingBox()) as Box;
    const undo = locale === "ja-JP" ? "取り消し" : "Undo";
    const above = (await page
      .getByRole("button", { name: undo, exact: true })
      .boundingBox()) as Box;
    expect(note.y).toBeGreaterThanOrEqual(above.y + above.height);
    const below = (await page.locator('.p2d-tool[data-tool="pen"]').boundingBox()) as Box;
    expect(note.y + note.height).toBeLessThanOrEqual(below.y);
    expect(await page.getByRole("button", { name: "Done" }).isDisabled()).toBe(false);
  });

  it.each([403, "no answer"] as const)(
    "asks to press Done again when sending fails with %s, also after a 413",
    async (failure) => {
      const cli = await startCli();
      cleanup.push(() => void cli.child.kill("SIGKILL"));
      const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
      cleanup.push(() => s.context.close());
      const { page } = s;
      await s.stroke([
        [0.2, 0.3],
        [0.5, 0.5],
      ]);
      let status: number | "no answer" = 413;
      await page.route("**/done?*", (route) =>
        status === "no answer" ? route.abort() : route.fulfill({ status }),
      );
      await s.press("Done");
      await waitForStatus(page, "The drawing is too large");
      status = failure;
      await s.press("Done");
      await waitForStatus(page, "Could not send");
      expect(await page.locator("#status").textContent()).toBe("Could not send. Press Done again.");
    },
  );

  it("Done with no strokes asks first", async () => {
    const cli = await startCli();
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
    cleanup.push(() => s.context.close());
    const { page } = s;
    await s.press("Done");
    await page.getByRole("dialog").waitFor();
    await shot(page, "desktop-empty-done-en");
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await s.press("Done");
    await page.getByRole("button", { name: "Send" }).click();
    expect(await cli.exit).toBe(0);
    expect(cli.stdout()).toContain("strokes=0");
  });

  it("the keys of the app stay off while a question is open", async () => {
    const cli = await startCli();
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
    cleanup.push(() => s.context.close());
    const { page } = s;
    await s.stroke([
      [0.2, 0.3],
      [0.5, 0.5],
    ]);
    await page.keyboard.press("ControlOrMeta+z");
    expect(await strokeCount(page)).toBe(0);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    expect(await strokeCount(page)).toBe(1);
    await page.keyboard.press("ControlOrMeta+z");
    expect(await strokeCount(page)).toBe(0);
    await s.press("Done");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    expect(await strokeCount(page)).toBe(0);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    expect(await strokeCount(page)).toBe(0);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    expect(await strokeCount(page)).toBe(1);
  });

  it("every control fits the screen of a phone and can be pressed, in portrait and landscape", async () => {
    const cli = await startCli("--title", "Sketch the layout.  ".repeat(10));
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.mobile, locale: "en-US" });
    cleanup.push(() => s.context.close());
    const { page } = s;
    const actions = [
      ["button", "Done"],
      ["button", "Cancel"],
    ] as const;
    const controls = [
      ...actions,
      ["button", "Zoom 100%"],
      ["button", "Undo"],
      ["button", "Redo"],
      ["radio", "Pen"],
      ["radio", "Eraser: Erase whole lines"],
      ["button", "Color and width"],
    ] as const;
    const inThePanel = [
      ["radio", "Black"],
      ["radio", "Green"],
      ["radio", "Thin"],
      ["radio", "Thick"],
    ] as const;
    for (const size of [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 667, height: 375 },
    ]) {
      await page.setViewportSize(size);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBe(size.width);
      const message = await page.locator("#message").boundingBox();
      const cancel = await page.locator("#cancel").boundingBox();
      if (!message || !cancel) throw new Error("Missing description or Cancel");
      const labelsFit = async (font: string) => {
        const widths = await page.locator("#actions button").evaluateAll((buttons) =>
          buttons.map(({ id, clientWidth, scrollWidth }) => ({
            id,
            clientWidth,
            scrollWidth,
          })),
        );
        for (const { id, clientWidth, scrollWidth } of widths) {
          expect(
            scrollWidth,
            `${id} at ${size.width}x${size.height} (${font})`,
          ).toBeLessThanOrEqual(clientWidth);
        }
      };
      await labelsFit("system font");
      expect(message.x + message.width <= cancel.x || message.y + message.height <= cancel.y).toBe(
        true,
      );
      const fits = async (
        list: readonly (readonly ["button" | "radio" | "menuitem", string])[],
      ) => {
        for (const [role, name] of list) {
          await expect
            .poll(
              () =>
                page.getByRole(role, { name, exact: true }).evaluate((el) => {
                  const face = el instanceof HTMLInputElement ? (el.nextElementSibling ?? el) : el;
                  const r = face.getBoundingClientRect();
                  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
                  const inside =
                    r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
                  return inside && hit !== null && face.contains(hit);
                }),
              { message: `${name} at ${size.width}x${size.height}` },
            )
            .toBe(true);
        }
      };
      await withFixedFont(page, async () => {
        await fits(controls);
        await s.press("Zoom 100%");
        await fits([["button", "Show everything"]]);
        await s.press("Zoom 100%");
        await s.press("Eraser", "radio");
        await fits([["menuitem", "Clear"]]);
        await s.press("Pen", "radio");
        await s.press("Color and width");
        await fits(inThePanel);
        await s.press("Color and width");
        const widerLetters = await page.addStyleTag({
          content: "#actions button { letter-spacing: 2px; }",
        });
        try {
          await labelsFit("wider letters");
          await fits(actions);
        } finally {
          await widerLetters.evaluate((style) => {
            style.parentNode?.removeChild(style);
          });
        }
      });
      for (const name of ["Green", "Thick"]) {
        await s.press(name, "radio");
        expect(
          await page.getByRole("radio", { name, exact: true, includeHidden: true }).isChecked(),
          name,
        ).toBe(true);
      }
      expect(await page.getByText("Draw with your finger or pen").isVisible()).toBe(true);
      await shot(page, `mobile-${size.width}x${size.height}`);
    }
  });

  it.each([
    ["ja-JP", "ja", "取り消し", "全消し", "マウスかペンで描き、ホイールで移動"],
    ["en-US", "en", "Undo", "Clear", "Draw with your mouse or pen. Pan with the wheel."],
  ])("texts follow the language %s", async (locale, lang, undo, clear, hint) => {
    const cli = await startCli();
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale });
    cleanup.push(() => s.context.close());
    const { page } = s;
    expect(await page.locator("html").getAttribute("lang")).toBe(lang);
    expect(await page.getByRole("button", { name: undo, exact: true }).count()).toBe(1);
    const eraser = page.locator('.p2d-tool[data-tool="eraser"]');
    await eraser.click();
    expect(await page.getByRole("menuitem", { name: clear, exact: true }).count()).toBe(1);
    await page.locator('.p2d-tool[data-tool="pen"]').click();
    expect(await page.getByText(hint, { exact: true }).isVisible()).toBe(true);
    await shot(page, `desktop-${lang}`);
    if (lang === "ja") {
      await s.press("赤", "radio");
      await s.stroke([
        [0.2, 0.3],
        [0.5, 0.5],
      ]);
      await s.press("Done");
      await waitForStatus(page, "送信しました");
      await shot(page, "desktop-sent-ja");
      expect((await page.locator("#status").textContent())?.trim()).toBe(
        "送信しました。ページを閉じて大丈夫です",
      );
      expect(await cli.exit).toBe(0);
    }
  });
});

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface DrawingState {
  width: number;
  height: number;
  shapes: { id: string; bounds: Bounds }[];
  selectedIds: string[];
  canUndo: boolean;
  error?: string;
}

async function agentCall(
  cli: Cli,
  tool: string,
  input?: unknown,
): Promise<{ code: number | null; result: Record<string, unknown> }> {
  const argv = [join(root, "bin/rakugaki"), "call", cli.url, tool];
  if (input !== undefined) argv.push(JSON.stringify(input));
  const child = spawn(process.execPath, argv, { stdio: "pipe" });
  let stdout = "";
  child.stdout?.on("data", (d) => {
    stdout += String(d);
  });
  const code = await new Promise<number | null>((r) => child.on("exit", r));
  return { code, result: stdout ? JSON.parse(stdout) : {} };
}

const readDrawing = async (cli: Cli) =>
  (await agentCall(cli, "path2draw_read_drawing")).result as unknown as DrawingState;

const boundsOf = (state: DrawingState, id: string) =>
  state.shapes.find((shape) => shape.id === id)?.bounds;

const DRAFT = {
  add: [
    { id: "header", rect: { x: 100, y: 100, width: 1080, height: 120, radius: 16 } },
    {
      id: "button",
      rect: { x: 100, y: 600, width: 300, height: 100 },
      style: { strokeStyle: "#1d4ed8", lineWidth: 14 },
    },
  ],
};

async function draftFile(draft: unknown): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "rakugaki-draft-"));
  const path = join(dir, "draft.json");
  await writeFile(path, JSON.stringify(draft));
  return path;
}

describe("texts", () => {
  const field = (page: Page) => page.getByRole("textbox", { name: "Text", exact: true });

  it("writes two lines with the text tool, keeps the letters of the shortcuts in the text, and Done has the text", async () => {
    const cli = await startCli();
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
    cleanup.push(() => s.context.close());
    const { page } = s;
    await s.press("Text", "radio");
    const canvas = (await canvasOf(page).boundingBox()) as Box;
    await page.mouse.click(canvas.x + 200, canvas.y + 200);
    await field(page).waitFor();
    await page.keyboard.type("Login & <p>");
    await page.keyboard.press("Enter");
    await page.keyboard.type("pt reset");
    expect(await field(page).inputValue()).toBe("Login & <p>\npt reset");
    expect(await page.getByRole("radio", { name: "Text", exact: true }).isChecked()).toBe(true);
    await page.keyboard.press("Escape");
    await field(page).waitFor({ state: "hidden" });
    expect(await strokeCount(page)).toBe(1);

    const state = (await agentCall(cli, "path2draw_read_drawing")).result as {
      shapes: { text?: { value: string } }[];
    };
    expect(state.shapes.map((shape) => shape.text?.value)).toEqual(["Login & <p>\npt reset"]);

    await s.press("Done");
    await waitForStatus(page, "Sent");
    expect(await cli.exit).toBe(0);
    expect(cli.stdout()).toContain("strokes=1\n");
    const svg = readFileSync(writtenIn(cli.out, "svg"), "utf8");
    expect(svg.match(/<text\b/g)).toHaveLength(1);
    expect(svg.match(/<tspan\b/g)).toHaveLength(2);
    expect(svg).toContain("Login &#38; &#60;p&#62;");
    expect(svg).toContain('font-size="20"');
    const counts = await paint(page, writtenIn(cli.out, "png"));
    expect(counts.black).toBeGreaterThan(100);
  });

  it.each(Object.entries(profiles))(
    "edits a text with a double press of the edit tool on %s",
    async (name, profile) => {
      const cli = await startCli("--size", "1280x960");
      cleanup.push(() => void cli.child.kill("SIGKILL"));
      const s = await openScreen(browser, cli, { ...profile, locale: "en-US" });
      cleanup.push(() => s.context.close());
      const { page } = s;
      await s.press("Text", "radio");
      const box = await paperBox(page);
      const at = { x: box.x + box.width * 0.3, y: box.y + box.height * 0.3 };
      const tap = (x: number, y: number) =>
        name === "mobile" ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
      await tap(at.x, at.y);
      await page.keyboard.type("Logn");
      await page.keyboard.press("Escape");
      await field(page).waitFor({ state: "hidden" });
      await page.keyboard.press("a");
      expect(
        await page
          .getByRole("radio", { name: "Edit", exact: true, includeHidden: true })
          .isChecked(),
      ).toBe(true);
      if (name === "mobile") {
        await tap(at.x, at.y);
        await tap(at.x, at.y);
      } else {
        await page.mouse.dblclick(at.x, at.y);
      }
      await field(page).waitFor();
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.type("i");
      await page.keyboard.press("Escape");
      await field(page).waitFor({ state: "hidden" });
      await s.press("Done");
      await waitForStatus(page, "Sent");
      expect(await cli.exit).toBe(0);
      expect(readFileSync(writtenIn(cli.out, "svg"), "utf8")).toContain(">Login</tspan>");
    },
  );

  it("writes on --background in a size that follows the scale of the picture, in red", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-text-image-"));
    const image = join(dir, "image.png");
    await writeFile(
      image,
      makePng(2560, 1920, () => [255, 255, 255, 255]),
    );
    const cli = await startCli("--background", image);
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
    cleanup.push(() => s.context.close());
    const { page } = s;
    await s.press("Text", "radio");
    const canvas = (await canvasOf(page).boundingBox()) as Box;
    await page.mouse.click(canvas.x + canvas.width / 3, canvas.y + canvas.height / 3);
    await page.keyboard.type("Too small");
    await page.keyboard.press("Escape");
    await field(page).waitFor({ state: "hidden" });
    await s.press("Done");
    await waitForStatus(page, "Sent");
    expect(await cli.exit).toBe(0);
    const svg = readFileSync(writtenIn(cli.out, "svg"), "utf8");
    expect(svg).toMatch(/<text\b[^>]* fill="#c81e1e"[^>]* font-size="40"/);
    const counts = await paint(page, writtenIn(cli.out, "png"));
    expect(counts.red).toBeGreaterThan(100);
  });
});

describe("the agent edits the page", () => {
  it("--draft puts its shapes on the page, out of the reach of Undo, and Done counts them", async () => {
    const cli = await startCli("--draft", await draftFile(DRAFT));
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.mobile, locale: "en-US" }, 2);
    cleanup.push(() => s.context.close());
    const { page } = s;
    expect(await page.getByRole("button", { name: "Undo", exact: true }).isDisabled()).toBe(true);
    expect(await page.locator("#status").textContent()).toBe("");
    await shot(page, "mobile-draft-en");

    const state = await readDrawing(cli);
    expect(state.shapes.map((shape) => shape.id)).toEqual(["header", "button"]);
    expect(state.canUndo).toBe(false);
    await agentCall(cli, "path2draw_edit_shapes", {
      change: [{ id: "button", moveBy: { dx: 600, dy: 0 } }],
    });
    await waitForStatus(page, "The agent changed the drawing");
    await shot(page, "mobile-draft-changed-en");

    await s.press("Done");
    await waitForStatus(page, "Sent");
    expect(await cli.exit).toBe(0);
    expect(cli.stdout()).toContain("strokes=2\n");
    const svg = readFileSync(writtenIn(cli.out, "svg"), "utf8");
    expect(svg.match(/<path\b/g)).toHaveLength(2);
    expect(svg).toContain('stroke="#1d4ed8" stroke-width="14"');
  });

  it.each(Object.entries(profiles))(
    "shows the whole of a draft 1240 wide on %s",
    async (name, profile) => {
      const wide = {
        add: [
          { id: "header", rect: { x: 0, y: 0, width: 1240, height: 120 } },
          { id: "button", rect: { x: 0, y: 800, width: 400, height: 100 } },
          { id: "footer", line: { x1: 0, y1: 1000, x2: 1240, y2: 1000 } },
        ],
      };
      const cli = await startCli("--draft", await draftFile(wide));
      cleanup.push(() => void cli.child.kill("SIGKILL"));
      const s = await openScreen(browser, cli, { ...profile, locale: "en-US" }, 3);
      cleanup.push(() => s.context.close());
      const state = (await readDrawing(cli)) as DrawingState & {
        infinite?: boolean;
        x: number;
        y: number;
      };
      expect(state.infinite).toBe(true);
      expect(state.width).toBeLessThan(1240 * 2);
      for (const { id, bounds } of state.shapes) {
        expect(bounds.x, id).toBeGreaterThanOrEqual(state.x);
        expect(bounds.y, id).toBeGreaterThanOrEqual(state.y);
        expect(bounds.x + bounds.width, id).toBeLessThanOrEqual(state.x + state.width);
        expect(bounds.y + bounds.height, id).toBeLessThanOrEqual(state.y + state.height);
      }
      await shot(s.page, `${name}-draft-wide-en`);
    },
  );

  it("tells on the page why a draft could not be placed, and the page still works", async () => {
    const broken = { add: [{ rect: { x: 0, y: 0, width: -5, height: 10 } }] };
    const cli = await startCli("--draft", await draftFile(broken));
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.mobile, locale: "en-US" }, 0, (p) =>
      p.clock.install(),
    );
    cleanup.push(() => s.context.close());
    const { page } = s;
    await waitForStatus(page, "Could not place the draft");
    expect(await page.locator("#status").textContent()).toContain("add[0].rect.width");
    await shot(page, "mobile-draft-failed-en");
    // Past the time after which the page takes its other notes away.
    await page.clock.fastForward(10_000);
    expect(await page.locator("#status").textContent()).toContain("Could not place the draft");
    await s.stroke([
      [0.2, 0.3],
      [0.5, 0.5],
    ]);
    expect(await strokeCount(page)).toBe(1);
    await page.waitForFunction(() => document.getElementById("status")?.textContent === "");
  });

  it("moves a shape with rakugaki call, shows it on the page, undoes and redoes it, and Done has it", async () => {
    const cli = await startCli("--draft", await draftFile(DRAFT));
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" }, 2);
    cleanup.push(() => s.context.close());
    const { page } = s;
    const box = (await canvasOf(page).boundingBox()) as Box;
    // without the edges of the canvas, where the controls and the notes lie
    const middle = () =>
      page.screenshot({ clip: { ...box, y: box.y + 80, height: box.height - 160 } });
    const before = await middle();

    const moved = await agentCall(cli, "path2draw_edit_shapes", {
      change: [{ id: "button", moveBy: { dx: 600, dy: 0 } }],
    });
    expect(moved.code).toBe(0);
    expect(moved.result).toMatchObject({ changed: ["button"], undoSteps: 1 });
    await waitForStatus(page, "The agent changed the drawing");
    expect(await page.getByRole("button", { name: "Undo", exact: true }).isDisabled()).toBe(false);
    await expect.poll(async () => (await middle()).equals(before)).toBe(false);
    expect(boundsOf(await readDrawing(cli), "button")?.x).toBeCloseTo(700, -1);

    const undone = await agentCall(cli, "path2draw_undo");
    expect(undone.result).toMatchObject({ undone: 1, canUndo: false });
    expect(boundsOf(await readDrawing(cli), "button")?.x).toBeCloseTo(100, -1);
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await expect.poll(() => undo.isDisabled()).toBe(true);
    await expect.poll(async () => (await middle()).equals(before)).toBe(true);

    await agentCall(cli, "path2draw_redo");
    expect(boundsOf(await readDrawing(cli), "button")?.x).toBeCloseTo(700, -1);

    await s.press("Done");
    await waitForStatus(page, "Sent");
    expect(await cli.exit).toBe(0);
    expect(cli.stdout()).toContain("strokes=2\n");
    const svg = readFileSync(writtenIn(cli.out, "svg"), "utf8");
    expect(svg).toContain(
      'd="M100 600L400 600L400 700L100 700Z" transform="matrix(1 0 0 1 600 0)"',
    );
  });

  it("gives the shape the person selected in path2draw_read_drawing, on the paper of --size", async () => {
    const cli = await startCli("--size", "1280x960", "--draft", await draftFile(DRAFT));
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" }, 2);
    cleanup.push(() => s.context.close());
    const { page } = s;

    expect((await readDrawing(cli)).selectedIds).toEqual([]);
    await s.press("Move", "radio");
    const box = await paperBox(page);
    await page.mouse.click(box.x + (box.width * 100) / 1280, box.y + (box.height * 650) / 960);
    expect((await readDrawing(cli)).selectedIds).toEqual(["button"]);

    const added = await agentCall(cli, "path2draw_edit_shapes", {
      add: [{ id: "footer", line: { x1: 100, y1: 900, x2: 860, y2: 900 } }],
    });
    expect(added.result).toMatchObject({ added: ["footer"] });
    await page.waitForFunction(() => document.body.dataset.strokes === "3");

    await s.press("Done");
    await waitForStatus(page, "Sent");
    expect(await cli.exit).toBe(0);
    expect(cli.stdout()).toContain("strokes=3\n");
  });

  it.each(Object.entries(profiles))(
    "sends a shape the person rotated with the handle, also after a reload, on %s",
    async (name, profile) => {
      const cli = await startCli(
        "--draft",
        await draftFile({
          add: [
            {
              id: "bar",
              rect: { x: 100, y: 300, width: 600, height: 40 },
              style: { fillStyle: "#111111", strokeStyle: "#111111", lineWidth: 2 },
            },
          ],
        }),
      );
      cleanup.push(() => void cli.child.kill("SIGKILL"));
      const s = await openScreen(browser, cli, { ...profile, locale: "en-US" }, 1);
      cleanup.push(() => s.context.close());
      const { page } = s;

      const view = (await readDrawing(cli)) as DrawingState & { x: number; y: number };
      const canvas = (await canvasOf(page).boundingBox()) as Box;
      const at = (x: number, y: number): Point => [
        canvas.x + ((x - view.x) * canvas.width) / view.width,
        canvas.y + ((y - view.y) * canvas.height) / view.height,
      ];
      await s.press("Move", "radio");
      if (name === "mobile") await page.touchscreen.tap(...at(400, 320));
      else await page.mouse.click(...at(400, 320));
      expect((await readDrawing(cli)).selectedIds).toEqual(["bar"]);

      // The round handle is 24 CSS pixels above the frame
      const [centerX, top] = at(400, 299);
      const [, centerY] = at(400, 320);
      const from: Point = [centerX, top - 24];
      const to: Point = [centerX + (centerY - from[1]), centerY];
      if (name === "mobile") {
        await s.touchGesture([from], [to]);
      } else {
        await page.mouse.move(...from);
        await page.mouse.down();
        await page.mouse.move(...to, { steps: 8 });
        await page.mouse.up();
      }
      await shot(page, `${name}-rotated-en`);
      const turned = boundsOf(await readDrawing(cli), "bar") as Bounds;
      expect(turned.width).toBeLessThan(80);
      expect(turned.height).toBeGreaterThan(580);

      await page.reload();
      await page.waitForFunction(() => document.body.dataset.strokes === "1");
      await s.press("Done");
      await waitForStatus(page, "Sent");
      expect(await cli.exit).toBe(0);

      const svg = readFileSync(writtenIn(cli.out, "svg"), "utf8");
      const matrix = /transform="matrix\(([^)]+)\)"/.exec(svg)?.[1]?.split(/[\s,]+/) ?? [];
      const [a, b] = matrix.map(Number);
      expect(Math.abs(a as number)).toBeLessThan(0.05);
      expect(b).toBeGreaterThan(0.99);

      const png = decodePng(readFileSync(writtenIn(cli.out, "png")));
      expect(png.width).toBeLessThan(120);
      expect(png.height).toBeGreaterThan(600);
      for (const y of [30, png.height - 30]) {
        const i = (y * png.width + Math.floor(png.width / 2)) * 4;
        expect([png.data[i], png.data[i + 3]], `row ${y}`).toEqual([0x11, 255]);
      }
    },
  );

  it("lists the tools of path2draw, and gives an error as JSON with exit code 0 for a wrong call", async () => {
    const cli = await startCli();
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
    cleanup.push(() => s.context.close());

    const list = await agentCall(cli, "--list");
    expect(list.code).toBe(0);
    const names = (list.result.tools as { name: string }[]).map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "path2draw_read_drawing",
        "path2draw_edit_shapes",
        "path2draw_undo",
        "path2draw_redo",
        "path2draw_export",
        "rakugaki_snapshot",
      ]),
    );

    const unknown = await agentCall(cli, "path2draw_nope");
    expect(unknown.code).toBe(0);
    expect(unknown.result.error).toEqual(expect.stringContaining("path2draw_nope"));
    const wrong = await agentCall(cli, "path2draw_edit_shapes", { add: [{ rect: { x: 1 } }] });
    expect(wrong.code).toBe(0);
    expect(wrong.result.error).toEqual(expect.stringContaining("add[0].rect"));
    expect(await strokeCount(s.page)).toBe(0);
  });

  it("takes a drawing with a group and a text that the agent added", async () => {
    const cli = await startCli();
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
    cleanup.push(() => s.context.close());

    const added = await agentCall(cli, "path2draw_edit_shapes", {
      add: [
        { id: "box", rect: { x: 100, y: 100, width: 300, height: 200 }, groups: ["card"] },
        {
          id: "label",
          text: { value: "Login", x: 120, y: 120 },
          style: { fillStyle: "#111111" },
          groups: ["card"],
        },
      ],
    });
    expect(added.result).toMatchObject({ added: ["box", "label"] });
    await s.page.waitForFunction(() => document.body.dataset.strokes === "2");

    await s.press("Done");
    await waitForStatus(s.page, "Sent");
    expect(await cli.exit).toBe(0);
    expect(cli.stdout()).toContain("strokes=2\n");
    const svg = readFileSync(writtenIn(cli.out, "svg"), "utf8");
    expect(svg).toMatch(/<g>\s*<path [^>]*\/>\s*<text [\s\S]*<\/text>\s*<\/g>/);
  });

  it("refuses a draft with a shadow and agent edits with blur or motion", async () => {
    const shape = DRAFT.add[0];
    const cli = await startCli(
      "--draft",
      await draftFile({ add: [{ ...shape, style: { shadowColor: "#111111", shadowBlur: 4 } }] }),
    );
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" });
    cleanup.push(() => s.context.close());
    await waitForStatus(s.page, "Could not place the draft: add[0].style.shadowColor");

    const added = await agentCall(cli, "path2draw_edit_shapes", { add: [shape] });
    expect(added.result).toMatchObject({ added: ["header"] });
    const result = await agentCall(cli, "path2draw_edit_shapes", {
      add: [DRAFT.add[1]],
      change: [{ id: "header", style: { blur: 4 } }],
    });
    expect(result.result).toMatchObject({
      issues: [{ path: "change[0].style.blur" }],
      error: expect.stringContaining("change[0].style.blur"),
    });
    const motion = await agentCall(cli, "path2draw_edit_shapes", {
      change: [{ id: "header", motion: { type: "move", x: 40, y: 0, duration: 1 } }],
    });
    expect(motion.result).toMatchObject({
      issues: [{ path: "change[0].motion" }],
      error: expect.stringContaining("change[0].motion"),
    });
    expect((await readDrawing(cli)).shapes.map((shape) => shape.id)).toEqual(["header"]);
  });

  it("draws a shape added with a colour only in the width of the pen, from --draft and from rakugaki call", async () => {
    const colourOnly = { strokeStyle: "#c81e1e" };
    const cli = await startCli(
      "--draft",
      await draftFile({
        add: [{ id: "box", rect: { x: 100, y: 100, width: 300, height: 200 }, style: colourOnly }],
      }),
    );
    cleanup.push(() => void cli.child.kill("SIGKILL"));
    const s = await openScreen(browser, cli, { ...profiles.desktop, locale: "en-US" }, 1);
    cleanup.push(() => s.context.close());

    const added = await agentCall(cli, "path2draw_edit_shapes", {
      add: [
        { id: "ring", ellipse: { cx: 640, cy: 480, rx: 100, ry: 60 }, style: colourOnly },
        {
          id: "thick",
          line: { x1: 100, y1: 800, x2: 500, y2: 800 },
          style: { ...colourOnly, lineWidth: 14 },
        },
      ],
    });
    const state = added.result as unknown as {
      shapes: { id: string; style: Record<string, unknown> }[];
      defaults: { lineWidth: number };
    };
    const pen = state.defaults.lineWidth;
    expect(pen).toBeGreaterThan(1);
    const styleOf = (id: string) => state.shapes.find((shape) => shape.id === id)?.style;
    expect(styleOf("box")).toMatchObject({ ...colourOnly, lineWidth: pen, lineCap: "round" });
    expect(styleOf("ring")).toMatchObject({ ...colourOnly, lineWidth: pen, lineCap: "round" });
    expect(styleOf("thick")).toMatchObject({ lineWidth: 14 });
  });
});
