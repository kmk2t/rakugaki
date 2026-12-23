import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, devices } from "playwright";
import { launchOptions } from "../plugin/testing/launch-options.mjs";
import { HOST_FROM_README_EXAMPLE, MESSAGE, sketchArea, strokes } from "./demo-sketch.mjs";

const root = join(import.meta.dirname, "..");
const media = join(root, "media");
const rakugaki = join(root, "plugin/bin/rakugaki");
const wanted = process.argv.slice(2);
const want = (name) => wanted.length === 0 || wanted.includes(name);

const FPS = 12.5;
// The command writes to the folder it runs in; the picture shows that folder as this, without a user name
const SHOWN_FOLDER = "~/project";
const COLOR_NAMES = { "#111111": "Black", "#c81e1e": "Red", "#1d4ed8": "Blue", "#15803d": "Green" };

async function areaOn(page) {
  const canvas = await page.getByLabel("Drawing", { exact: true }).boundingBox();
  // the buttons lie over the canvas: the tools at the bottom, or at the left of a screen that is not tall
  const undo = await page.getByRole("button", { name: "Undo", exact: true }).boundingBox();
  const pen = await page.locator('.p2d-tool[data-tool="pen"]').boundingBox();
  const color = await page.locator(".p2d-paint-button").boundingBox();
  if (pen.y > canvas.y + canvas.height / 2) {
    const top = undo.y + undo.height + 8;
    return sketchArea({ ...canvas, y: top }, pen.y - 12);
  }
  const left = color.x + color.width + 12;
  return sketchArea(
    { ...canvas, x: left, width: undo.x - 12 - left },
    Math.min(canvas.y + canvas.height, page.viewportSize().height),
  );
}

function startCli(args, env = {}, cwd = undefined) {
  const child = spawn(process.execPath, [rakugaki, ...args], {
    cwd,
    stdio: "pipe",
    env: { ...process.env, ...env },
  });
  const io = { stdout: "", stderr: "" };
  child.stdout.on("data", (d) => {
    io.stdout += String(d);
  });
  const exit = new Promise((r) => child.on("exit", r));
  const url = new Promise((resolve, reject) => {
    child.stderr.on("data", (d) => {
      io.stderr += String(d);
      if (/Exits after/.test(io.stderr)) resolve(/^url=(.+)$/m.exec(io.stderr)?.[1]);
    });
    child.on("exit", () => reject(new Error(`exited early: ${io.stderr}`)));
  });
  return { child, io, exit, url };
}

function useExampleToken(page) {
  return page.route("**/config?*", async (route) => {
    const response = await route.fetch();
    const config = await response.json();
    const demoUrl = new URL(config.lanUrl);
    demoUrl.searchParams.set("t", "example");
    await route.fulfill({ response, json: { ...config, lanUrl: demoUrl.href } });
  });
}

const dataUrl = (buffer) => `data:image/png;base64,${buffer.toString("base64")}`;
const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const hideToken = (s) => s.replace(/\?t=[\w-]+/g, "?t=<token>");

const WINDOW_CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
  .win { border-radius: 10px; overflow: hidden; box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35); }
  .bar { height: 26px; display: flex; align-items: center; gap: 6px; padding: 0 10px; font-size: 11px; }
  .bar i { width: 9px; height: 9px; border-radius: 50%; background: #64748b; }
  .bar b { margin-left: 8px; font-weight: 500; }
  .web { background: #fff; }
  .web .bar { background: #e2e8f0; color: #475569; }
  .web .bar i { background: #94a3b8; }
  img { display: block; }
`;

const PENCIL = `<svg viewBox="0 0 24 24" width="26" height="26"><path d="M3 21l1.4-5.4L16.2 3.8a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8L8.4 19.6z" fill="#fbbf24" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/><path d="M3 21l1.4-5.4 4 4z" fill="#0f172a"/></svg>`;

const HERO_HTML = `<!doctype html><meta charset="utf-8"><style>${WINDOW_CSS}
  body { width: 900px; height: 462px; background: #0f172a; color: #e2e8f0; padding: 14px 16px 16px; }
  #caption { height: 34px; display: flex; align-items: center; gap: 10px; font-size: 17px; font-weight: 650; }
  #caption span { flex: none; width: 24px; height: 24px; border-radius: 50%; background: #fbbf24; color: #0f172a;
    display: flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 800; }
  #row { display: flex; gap: 16px; margin-top: 12px; }
  .term { width: 312px; height: 386px; background: #020617; border: 1px solid #1e293b; position: relative; }
  .term .bar { background: #1e293b; color: #94a3b8; }
  pre { margin: 0; padding: 10px 12px; font: 11px/1.55 ui-monospace, Menlo, Consolas, monospace;
    white-space: pre-wrap; word-break: break-all; color: #e2e8f0; }
  pre .dim { color: #64748b; }
  pre .out { color: #86efac; }
  pre .caret { display: inline-block; width: 6px; height: 12px; background: #e2e8f0; vertical-align: -2px; }
  #preview { position: absolute; left: 12px; right: 12px; bottom: 12px; display: flex; gap: 10px;
    align-items: flex-end; font-size: 11px; color: #94a3b8; }
  #preview[hidden] { display: none; }
  #preview img { width: 176px; height: 132px; border-radius: 6px; background: #fff; }
  .web { width: 540px; height: 386px; }
  .web[hidden] { display: block; visibility: hidden; }
  #view { position: relative; width: 540px; height: 360px; overflow: hidden; }
  #shot { width: 540px; height: 360px; }
  #cursor { position: absolute; left: 0; top: 0; margin: -24px 0 0 -2px; }
  #cursor[hidden] { display: none; }
</style>
<div id="caption"><span id="step"></span><div id="cap"></div></div>
<div id="row">
  <div class="win term">
    <div class="bar"><i></i><i></i><i></i><b>the agent's shell</b></div>
    <pre id="term"></pre>
    <div id="preview" hidden><img id="png" alt=""><div>the PNG<br>the agent reads</div></div>
  </div>
  <div class="win web" id="web" hidden>
    <div class="bar"><i></i><i></i><i></i><b id="addr"></b></div>
    <div id="view"><img id="shot" alt=""><div id="cursor" hidden>${PENCIL}</div></div>
  </div>
</div>
<script>
  const $ = (id) => document.getElementById(id);
  window.caption = (n, text) => { $("step").textContent = n; $("cap").textContent = text; };
  window.term = (html) => { $("term").innerHTML = html; };
  window.addr = (text) => { $("addr").textContent = text; $("web").hidden = false; };
  window.preview = async (src) => { $("png").src = src; await $("png").decode(); $("preview").hidden = false; };
  window.shot = async (src, cursor) => {
    $("shot").src = src;
    await $("shot").decode();
    $("cursor").hidden = !cursor;
    if (cursor) $("cursor").style.transform = "translate(" + cursor[0] + "px," + cursor[1] + "px)";
  };
</script>`;

async function hero(browser) {
  const work = mkdtempSync(join(tmpdir(), "rakugaki-demo-"));
  const frames = join(work, "frames");
  mkdirSync(frames);
  const view = { width: 720, height: 480 };
  const scale = 540 / view.width;

  const stage = await (
    await browser.newContext({ viewport: { width: 900, height: 462 } })
  ).newPage();
  await stage.setContent(HERO_HTML);
  const draw = await (
    await browser.newContext({ viewport: view, deviceScaleFactor: 1.5, locale: "en-US" })
  ).newPage();

  let count = 0;
  let opened = false;
  let cursor;
  async function frame(hold = 1) {
    if (opened) {
      const at = cursor && [cursor[0] * scale, cursor[1] * scale];
      await stage.evaluate(
        ([src, c]) => window.shot(src, c),
        [dataUrl(await draw.screenshot()), at],
      );
    }
    const first = join(frames, `${String(count++).padStart(4, "0")}.png`);
    await stage.screenshot({ path: first });
    for (let i = 1; i < hold; i++) {
      copyFileSync(first, join(frames, `${String(count++).padStart(4, "0")}.png`));
    }
  }
  const seconds = (s) => Math.round(s * FPS);
  const caption = (n, text) => stage.evaluate(([a, b]) => window.caption(a, b), [n, text]);
  const term = (html) => stage.evaluate((h) => window.term(h), html);

  const shown = `rakugaki --title "${MESSAGE}"`;
  const prompt = (typed, caret) =>
    `<span class="dim">$</span> ${escapeHtml(typed)}${caret ? '<span class="caret"></span>' : ""}`;
  await caption("1", "Your agent asks you for a sketch");
  await term(prompt("", true));
  await frame(seconds(0.6));
  for (let i = 3; i < shown.length + 3; i += 3) {
    await term(prompt(shown.slice(0, i), true));
    await frame();
  }
  const project = join(realpathSync(work), "project");
  mkdirSync(project);
  const cli = startCli(
    ["--title", MESSAGE],
    { RAKUGAKI_LAN_ADDRESS: HOST_FROM_README_EXAMPLE },
    project,
  );
  const url = await cli.url;
  const errLines = () => `<span class="dim">${escapeHtml(hideToken(cli.io.stderr.trim()))}</span>`;
  await term(`${prompt(shown, false)}\n${errLines()}`);
  await frame(seconds(0.9));

  const onThisPc = new URL(url);
  onThisPc.hostname = "127.0.0.1";
  await useExampleToken(draw);
  await draw.goto(onThisPc.href);
  await draw.getByLabel("Drawing", { exact: true }).waitFor();
  opened = true;
  await stage.evaluate((a) => window.addr(a), new URL(url).host);
  await caption("2", "You draw it, on your phone or your computer");
  await frame(seconds(1.1));

  const box = await areaOn(draw);
  const click = async (target, hold) => {
    const b = await target.boundingBox();
    cursor = [b.x + b.width / 2, b.y + b.height / 2];
    await frame(2);
    await draw.mouse.click(...cursor);
    await frame(hold);
  };
  let color = strokes[0].color;
  for (const stroke of strokes) {
    if (stroke.color !== color) {
      color = stroke.color;
      await click(draw.locator(".p2d-paint-button"), 2);
      await click(draw.getByRole("radio", { name: COLOR_NAMES[color] }), 2);
      await click(draw.locator(".p2d-paint-button"), 2);
    }
    const points = stroke.points.map(([fx, fy]) => [
      box.x + box.width * fx,
      box.y + box.height * fy,
    ]);
    cursor = points[0];
    await draw.mouse.move(...points[0]);
    await draw.mouse.down();
    for (let i = 1; i < points.length; i++) {
      await draw.mouse.move(...points[i]);
      cursor = points[i];
      if (i % 16 === 0) await frame();
    }
    await draw.mouse.up();
    await frame();
  }
  await frame(seconds(0.7));

  await click(draw.getByRole("button", { name: "Done" }), 1);
  await draw.waitForFunction(() => document.body.dataset.state === "sent");
  const code = await cli.exit;
  if (code !== 0) throw new Error(`exit ${code}: ${cli.io.stderr}`);
  cursor = undefined;
  await draw.waitForTimeout(300);
  await caption("3", "The agent gets it as a PNG");
  await term(
    `${prompt(shown, false)}\n${errLines()}\n<span class="out">${escapeHtml(cli.io.stdout.trim().replaceAll(project, SHOWN_FOLDER))}</span>`,
  );
  await frame(seconds(0.9));
  const png = /^png=(.+)$/m.exec(cli.io.stdout)?.[1];
  await stage.evaluate((src) => window.preview(src), dataUrl(readFileSync(png)));
  await frame(seconds(3.2));

  const palette = join(work, "palette.png");
  const input = ["-framerate", String(FPS), "-i", join(frames, "%04d.png")];
  const run = (args) => {
    const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { stdio: "inherit" });
    if (r.status !== 0) throw new Error("ffmpeg failed (is it installed?)");
  };
  run([...input, "-vf", "palettegen=max_colors=200:stats_mode=diff", palette]);
  run([
    ...input,
    "-i",
    palette,
    "-lavfi",
    "paletteuse=dither=none:diff_mode=rectangle",
    "-loop",
    "0",
    join(media, "demo.gif"),
  ]);
  console.log(`wrote media/demo.gif (${count} frames)`);
  console.log(cli.io.stdout.trim());
}

const PHONE_HTML = `<!doctype html><meta charset="utf-8"><style>${WINDOW_CSS}
  body { width: 1000px; background: #0f172a; color: #e2e8f0; padding: 28px 28px 30px; }
  #row { display: flex; align-items: center; gap: 22px; }
  .web { width: 450px; flex: none; }
  .web img { width: 450px; }
  #arrow { flex: none; width: 40px; text-align: center; font-size: 30px; color: #fbbf24; }
  #phone { flex: none; width: 388px; padding: 9px 13px; border-radius: 30px; background: #020617;
    border: 2px solid #334155; box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35); }
  #phone img { width: 100%; border-radius: 18px; }
  #labels { display: flex; gap: 22px; margin-top: 16px; font-size: 15px; color: #cbd5e1; }
  #labels div:first-child { width: 450px; }
  #labels div:last-child { margin-left: 40px; }
  #labels b { color: #fbbf24; }
</style>
<div id="row">
  <div class="win web"><div class="bar"><i></i><i></i><i></i><b id="addr"></b></div><img id="pc" alt=""></div>
  <div id="arrow">→</div>
  <div id="phone"><img id="mobile" alt=""></div>
</div>
<div id="labels"><div><b>1</b>&nbsp; Open the URL on your phone</div><div><b>2</b>&nbsp; Draw with your finger</div></div>`;

async function phone(browser) {
  const out = mkdtempSync(join(tmpdir(), "rakugaki-demo-phone-"));
  const cli = startCli(["--title", MESSAGE, "-o", out], {
    RAKUGAKI_LAN_ADDRESS: HOST_FROM_README_EXAMPLE,
  });
  const lanUrl = await cli.url;
  const onThisPc = new URL(lanUrl);
  onThisPc.hostname = "127.0.0.1";
  const url = onThisPc.href;

  const pc = await (
    await browser.newContext({
      viewport: { width: 940, height: 600 },
      deviceScaleFactor: 2,
      locale: "en-US",
    })
  ).newPage();
  await useExampleToken(pc);
  await pc.goto(url);
  await pc.locator("#lan-url").waitFor();
  const pcShot = await pc.screenshot();

  const context = await browser.newContext({
    ...devices["iPhone 15 landscape"],
    locale: "en-US",
  });
  const mobile = await context.newPage();
  await mobile.goto(lanUrl);
  await mobile.getByLabel("Drawing", { exact: true }).waitFor();
  const box = await areaOn(mobile);
  const cdp = await context.newCDPSession(mobile);
  const touch = (type, p) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: p[0], y: p[1] }],
    });
  let color = strokes[0].color;
  for (const stroke of strokes) {
    if (stroke.color !== color) {
      color = stroke.color;
      await mobile.locator(".p2d-paint-button").tap();
      const b = await mobile.getByRole("radio", { name: COLOR_NAMES[color] }).boundingBox();
      await mobile.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await mobile.locator(".p2d-paint-button").tap();
    }
    const points = stroke.points.map(([fx, fy]) => [
      box.x + box.width * fx,
      box.y + box.height * fy,
    ]);
    await touch("touchStart", points[0]);
    for (const p of points.slice(1)) await touch("touchMove", p);
    await touch("touchEnd", points.at(-1));
  }
  await mobile.waitForTimeout(200);
  const mobileShot = await mobile.screenshot();
  await mobile.getByRole("button", { name: "Done" }).tap();
  const code = await cli.exit;
  if (code !== 0) throw new Error(`exit ${code}: ${cli.io.stderr}`);

  const stage = await (
    await browser.newContext({ viewport: { width: 1000, height: 500 }, deviceScaleFactor: 2 })
  ).newPage();
  await stage.setContent(PHONE_HTML);
  await stage.evaluate(
    async ([a, b, host]) => {
      document.getElementById("addr").textContent = host;
      for (const [id, src] of [
        ["pc", a],
        ["mobile", b],
      ]) {
        const img = document.getElementById(id);
        img.src = src;
        await img.decode();
      }
    },
    [dataUrl(pcShot), dataUrl(mobileShot), new URL(url).host],
  );
  await stage.locator("body").screenshot({ path: join(media, "phone.png") });
  console.log(`wrote media/phone.png (${cli.io.stdout.trim().split("\n").at(-1)})`);
}

async function social(browser) {
  const sketch = dataUrl(readFileSync(join(media, "example.png")));
  const page = await (
    await browser.newContext({ viewport: { width: 1280, height: 640 } })
  ).newPage();
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; width: 1280px; height: 640px; background: #0f172a; color: #f8fafc; display: flex;
      align-items: center; gap: 56px; padding: 0 72px; box-sizing: border-box;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    h1 { margin: 0; font-size: 92px; letter-spacing: -2px; }
    p { margin: 18px 0 0; font-size: 36px; line-height: 1.3; color: #cbd5e1; }
    small { display: block; margin-top: 34px; font-size: 24px; color: #fbbf24; }
    img { flex: none; width: 520px; border-radius: 14px; transform: rotate(2deg);
      box-shadow: 0 18px 50px rgba(0, 0, 0, 0.5); }
  </style>
  <div><h1>rakugaki</h1><p>Let your coding agent ask you for a sketch.</p>
  <small>Draw on your phone or computer. The agent gets a PNG and an SVG.</small></div>
  <img src="${sketch}" alt="">`);
  await page.locator("img").evaluate((img) => img.decode());
  await page.screenshot({ path: join(media, "social-preview.png") });
  console.log("wrote media/social-preview.png");
}

const browser = await chromium.launch({
  args: [
    ...(launchOptions.args ?? []),
    `--host-resolver-rules=MAP ${HOST_FROM_README_EXAMPLE} 127.0.0.1`,
  ],
});
try {
  if (want("hero")) await hero(browser);
  if (want("phone")) await phone(browser);
  if (want("social")) await social(browser);
} finally {
  await browser.close();
}
