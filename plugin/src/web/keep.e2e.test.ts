import { readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { decodePng } from "../../testing/images.ts";
import { openChromium } from "../../testing/launch-options.mjs";
import { type Cli, startCli } from "../../testing/start-cli.ts";
import { writtenIn } from "../../testing/written.ts";

const shots = process.env.RAKUGAKI_SHOTS;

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

async function start(...args: string[]): Promise<Cli> {
  const cli = await startCli(...args);
  cleanup.push(() => void cli.child.kill("SIGKILL"));
  return cli;
}

const strokesAre = (page: Page, n: number) =>
  page.waitForFunction((count) => document.body.dataset.strokes === count, String(n));

async function open(cli: Cli, strokes = 0, beforeOpen?: (page: Page) => Promise<void>) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "en-US",
  });
  cleanup.push(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  await beforeOpen?.(page);
  await page.goto(cli.url);
  await page.getByLabel("Drawing", { exact: true }).waitFor();
  await strokesAre(page, strokes);
  return page;
}

async function draw(page: Page, y = 0.4): Promise<void> {
  const box = await page.getByLabel("Drawing", { exact: true }).boundingBox();
  if (!box) throw new Error("no canvas");
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * y, { steps: 8 });
  await page.mouse.up();
}

const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

const status = (page: Page, words: string) =>
  page.getByRole("status").filter({ hasText: words }).waitFor();

async function shot(page: Page, name: string): Promise<void> {
  if (!shots) return;
  await mkdir(shots, { recursive: true });
  await page.screenshot({ path: join(shots, `${name}.png`) });
}

function darkPixels(pngPath: string): number {
  const { data } = decodePng(readFileSync(pngPath));
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i] as number) < 60 && (data[i + 1] as number) < 60 && data[i + 3] === 255) n++;
  }
  return n;
}

async function draft(): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), "rakugaki-draft-")), "draft.json");
  const add = [{ id: "header", rect: { x: 40, y: 40, width: 600, height: 80 } }];
  await writeFile(path, JSON.stringify({ add }));
  return path;
}

describe("a reload of the page", () => {
  it("keeps what was drawn, and Done sends it", async () => {
    const cli = await start();
    const page = await open(cli);
    await draw(page);
    await page.reload();
    await strokesAre(page, 1);
    await shot(page, "reloaded");
    await press(page, "Done");
    await status(page, "Sent");
    expect(await cli.exit).toBe(0);
    expect(cli.stdout()).toContain("strokes=1\n");
    expect(darkPixels(writtenIn(cli.out, "png"))).toBeGreaterThan(100);
  });

  const motion = { type: "move", x: 40, y: 0, duration: 1 };
  it.each([
    ["motion", { motion }],
    ["the motion of a group", { groups: ["box"], groupMotions: { box: motion } }],
  ])("does not restore a shape with %s", async (_, moving) => {
    const cli = await start();
    const page = await open(cli);
    await draw(page);
    const key = `rakugaki:${new URL(cli.url).searchParams.get("t")}`;
    await page.waitForFunction((key) => {
      const saved = sessionStorage.getItem(key);
      return saved !== null && Object.keys(JSON.parse(saved).drawing.shapes).length === 1;
    }, key);
    await page.addInitScript(
      ({ key, moving }) => {
        const kept = JSON.parse(sessionStorage.getItem(key) ?? "null");
        const [id] = Object.keys(kept.drawing.shapes);
        if (!id) throw new Error("No shape was saved");
        Object.assign(kept.drawing.shapes[id], moving);
        sessionStorage.setItem(key, JSON.stringify(kept));
      },
      { key, moving },
    );
    await page.reload();
    await strokesAre(page, 0);
    expect(await page.getByRole("button", { name: "Undo" }).isDisabled()).toBe(true);
  });

  it("keeps the draft with what was drawn on it, and does not place the draft again", async () => {
    const cli = await start("--draft", await draft());
    const page = await open(cli, 1);
    await draw(page);
    await page.reload();
    await strokesAre(page, 2);
    await press(page, "Cancel");
    await page.getByRole("dialog").waitFor();
    await press(page, "Back");
    await press(page, "Done");
    await status(page, "Sent");
    expect(await cli.exit).toBe(0);
    expect(cli.stdout()).toContain("strokes=2\n");
    expect(darkPixels(writtenIn(cli.out, "png"))).toBeGreaterThan(100);
  });
});

describe("Cancel", () => {
  it("asks once something is drawn: Back goes on, Stop ends with exit code 3", async () => {
    const cli = await start();
    const page = await open(cli);
    await draw(page);
    await press(page, "Cancel");
    await page.getByRole("dialog").waitFor();
    await shot(page, "cancel-asks");
    await press(page, "Back");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await draw(page, 0.6);
    await strokesAre(page, 2);
    await press(page, "Cancel");
    await press(page, "Stop");
    await status(page, "Cancelled");
    expect(await cli.exit).toBe(3);
  });

  it("does not ask when only the draft is there", async () => {
    const cli = await start("--draft", await draft());
    const page = await open(cli, 1);
    await page.reload();
    await strokesAre(page, 1);
    await press(page, "Cancel");
    await status(page, "Cancelled");
    expect(await cli.exit).toBe(3);
  });
});

it("tells the time left at two minutes and at 30 seconds, until the time is up", async () => {
  const cli = await start("--timeout", "125");
  const page = await open(cli, 0, (p) => p.clock.install());
  const note = page.locator("#status");
  expect(await note.textContent()).toBe("");
  await page.clock.fastForward(6_000);
  await status(page, "Less than 2 minutes left. Press Done when you are ready.");
  await draw(page);
  await page.clock.fastForward(10_000);
  expect(await note.textContent()).toContain("Less than 2 minutes left");
  const box = await note.boundingBox();
  const undo = await page.getByRole("button", { name: "Undo", exact: true }).boundingBox();
  expect(box?.y).toBeGreaterThanOrEqual((undo?.y ?? 0) + (undo?.height ?? 0));
  await shot(page, "two-minutes-left");
  await page.clock.fastForward(80_000);
  await status(page, "Less than 30 seconds left. Press Done now.");
  await page.clock.fastForward(40_000);
  await status(page, "Time is up");
  expect(await note.textContent()).not.toContain("left");
});

describe("a drawing that is not sent", () => {
  const left = (page: Page, what: "png" | "nothing") =>
    page.waitForResponse((res) => {
      if (new URL(res.url()).pathname !== "/unsent" || !res.ok()) return false;
      return "png" in res.request().postDataJSON() === (what === "png");
    });

  it("is saved as a snapshot when the time is up, and only when something was drawn", async () => {
    const clis = await Promise.all([start("--timeout", "5"), start("--timeout", "5")]);
    const [drawnOn, blank] = clis;
    const pages = await Promise.all([open(drawnOn), open(blank)]);
    await draw(pages[0]);
    await Promise.all([
      status(
        pages[0],
        "Time is up. Your drawing was not sent, but the agent has it as it was. Go back to the chat.",
      ).then(() => shot(pages[0], "expired-kept")),
      status(pages[1], "Time is up. You can close this page."),
    ]);
    expect(await Promise.all(clis.map((cli) => cli.exit))).toEqual([124, 124]);
    expect(clis.map((cli) => cli.stdout())).toEqual(["", ""]);
    const path = writtenIn(drawnOn.out, "png", "drawing-snapshot");
    expect(drawnOn.stderr()).toContain(`\nsnapshot=${path}\n`);
    expect(darkPixels(path)).toBeGreaterThan(100);
    expect(blank.stderr()).not.toContain("snapshot=");
    expect(readdirSync(blank.out)).toEqual([]);
  });

  it("goes to the command when the page is hidden, and Cancel drops it", async () => {
    const cli = await start();
    const page = await open(cli);
    await draw(page);
    const first = left(page, "png");
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await first;
    const takenBack = left(page, "nothing");
    await press(page, "Undo");
    await takenBack;
    const again = left(page, "png");
    await draw(page);
    await again;
    await press(page, "Cancel");
    await press(page, "Stop");
    expect(await cli.exit).toBe(3);
    expect(readdirSync(cli.out)).toEqual([]);
  });
});

describe("a Done that the command does not take", () => {
  it("tells why the drawing was refused", async () => {
    const cli = await start();
    const page = await open(cli);
    await draw(page);
    await page.route("**/done?*", (route) => {
      const body = route.request().postDataJSON() as { svg: string };
      body.svg = body.svg.replace("</svg>", '<image width="1" height="1"/></svg>');
      return route.continue({ postData: JSON.stringify(body) });
    });
    await press(page, "Done");
    await status(
      page,
      "This drawing has something rakugaki cannot take (element <image> is not allowed). Tell the agent.",
    );
    await shot(page, "refused");
  });

  it("says that it could not be saved, and offers no other try", async () => {
    const folder = join(await mkdtemp(join(tmpdir(), "rakugaki-out-")), "out");
    const cli = await start("-o", folder);
    const page = await open(cli);
    await writeFile(folder, "");
    await draw(page);
    await press(page, "Done");
    await status(page, "The drawing could not be saved. Tell the agent.");
    await shot(page, "unsaved");
    expect(await page.getByRole("button", { name: "Done" }).isDisabled()).toBe(true);
    expect(await cli.exit).toBe(1);
  });
});
