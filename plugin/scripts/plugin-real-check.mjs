// Real check of the plugin: asks a fresh `claude -p` with the local plugin for a rough sketch, and draws on the page.
// Usage: node scripts/plugin-real-check.mjs [plugin-directory]
// Playwright opens the URL that Claude gives in its reply (or that a fake `open` on PATH records, with --open), draws and presses Done.
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openChromium } from "../testing/launch-options.mjs";

const plugin = resolve(process.argv[2] ?? join(import.meta.dirname, ".."));
const screenshot = process.env.RAKUGAKI_PLUGIN_CHECK_SCREENSHOT;
const work = mkdtempSync(join(tmpdir(), "rakugaki-plugin-check-"));
const bin = join(work, "bin");
mkdirSync(bin, { recursive: true });
const recorded = join(work, "opened-url.txt");
writeFileSync(join(bin, "open"), `#!/bin/sh\nprintf '%s' "$1" > "${recorded}"\n`);
chmodSync(join(bin, "open"), 0o755);

// The skill runs the bare `rakugaki`: with none on PATH here, a recorded URL shows that the plugin's bin/ is on
// the PATH of Claude's Bash
const outside = (process.env.PATH ?? "")
  .split(":")
  .filter((dir) => dir !== "")
  .map((dir) => join(dir, "rakugaki"))
  .filter(existsSync);
if (outside.length > 0) {
  console.log(
    `note: rakugaki is on PATH outside the plugin (${outside.join(", ")}), so this check`,
  );
  console.log("does not show that the plugin's bin/ is on the PATH of Claude's Bash");
}

const prompt =
  "Let me draw a rough login screen. I will draw in this PC's browser (not on a phone). Do not ask questions; once you have read the PNG, say in one sentence what is drawn.";
const child = spawn(
  "claude",
  [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--plugin-dir",
    plugin,
    "--allowedTools",
    "Bash",
    "Read",
    "--",
    prompt,
  ],
  {
    cwd: work,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
// The text of Claude's replies as they come (stream-json): the plain output shows only the last one, at the end
let stdout = "";
let partial = "";
let stderr = "";
child.stdout.on("data", (d) => {
  const lines = (partial + String(d)).split("\n");
  partial = lines.pop() ?? "";
  for (const line of lines) {
    if (line.trim() === "") continue;
    const event = JSON.parse(line);
    if (event.type !== "assistant") continue;
    for (const part of event.message?.content ?? []) {
      if (part.type === "text") stdout += `${part.text}\n`;
    }
  }
});
child.stderr.on("data", (d) => {
  stderr += String(d);
});
const exit = new Promise((resolve, reject) => {
  child.once("close", resolve);
  child.once("error", reject);
});

// The skill runs the command without --open and gives the URL in its reply; with --open the fake open gets it
const URL_IN_REPLY = /^(https?:\/\/\S+\?t=[\w-]+)\s*$/m;
let url = "";
for (let i = 0; i < 1200 && !url; i++) {
  if (existsSync(recorded)) url = readFileSync(recorded, "utf8");
  else url = URL_IN_REPLY.exec(stdout)?.[1] ?? "";
  if (!url) await new Promise((r) => setTimeout(r, 100));
  if (child.exitCode !== null) break;
}
try {
  if (!url) throw new Error("Claude did not give a drawing URL");
  console.log(
    existsSync(recorded)
      ? "the skill ran the command with --open; the fake open got a URL"
      : "the skill ran the command and gave the URL in its reply, on a line of its own",
  );
  const browser = await openChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.goto(url);
    await page.getByLabel("Drawing", { exact: true }).waitFor();
    const box = await page.getByLabel("Drawing", { exact: true }).boundingBox();
    const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
    // a box with two small marks: a rough login form
    for (const [a, b] of [
      [at(0.3, 0.2), at(0.7, 0.2)],
      [at(0.7, 0.2), at(0.7, 0.8)],
      [at(0.7, 0.8), at(0.3, 0.8)],
      [at(0.3, 0.8), at(0.3, 0.2)],
      [at(0.35, 0.4), at(0.65, 0.4)],
      [at(0.35, 0.55), at(0.65, 0.55)],
    ]) {
      await page.mouse.move(...a);
      await page.mouse.down();
      await page.mouse.move(...b, { steps: 10 });
      await page.mouse.up();
    }
    if (screenshot) {
      await page.screenshot({ path: screenshot, mask: [page.locator("#lan-url")] });
    }
    await page.getByRole("button", { name: "Done" }).click();
    await page.waitForFunction(() =>
      document.querySelector("#status")?.textContent?.startsWith("Sent"),
    );
  } finally {
    await browser.close();
  }
  const timer = setTimeout(() => child.kill("SIGTERM"), 180000);
  const code = await exit.finally(() => clearTimeout(timer));
  console.log(`claude exit=${code}`);
  if (code !== 0) throw new Error(`Claude exited with ${code}`);
  const [png] = globSync("[0-9]*-*.png", { cwd: work });
  if (!png || readFileSync(join(work, png)).subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("The plugin did not produce a PNG");
  }
  console.log("PNG validated");
} finally {
  child.kill("SIGTERM");
  await exit;
  console.log(`--- claude stdout ---\n${stdout.trim().replace(URL_IN_REPLY, "<drawing URL>")}`);
  console.log(`--- claude stderr ---\n${stderr.trim()}`);
  console.log(`work=${work}`);
}
