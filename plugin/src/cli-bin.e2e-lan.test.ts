import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import { expect, it } from "vitest";
import { openChromium } from "../testing/launch-options.mjs";
import { writtenIn } from "../testing/written.ts";

const root = new URL("..", import.meta.url).pathname;

const hasLan = Object.values(networkInterfaces()).some((list) =>
  (list ?? []).some((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")),
);

async function draw(page: Page): Promise<void> {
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
}

it.skipIf(!hasLan)(
  "the PC screen (127.0.0.1) shows url with Copy URL, the phone screen (the network address) does not, and drawing over the network address works",
  async () => {
    const cli = join(root, "bin/rakugaki");
    if (!existsSync(join(root, "dist/cli.mjs"))) throw new Error("run `bun run build` first");
    const out = await mkdtemp(join(tmpdir(), "rakugaki-e2e-lan-"));
    const child = spawn(
      process.execPath,
      [cli, "--format", "both", "-o", out, "--timeout", "600"],
      {
        stdio: "pipe",
      },
    );
    let stderr = "";
    const urls = await new Promise<{ url: string; lanUrl: string }>((resolve, reject) => {
      child.stderr.on("data", (d) => {
        stderr += String(d);
        const u = /^url=(.+)$/m.exec(stderr);
        if (u) {
          const lanUrl = u[1] as string;
          const local = new URL(lanUrl);
          local.hostname = "127.0.0.1";
          resolve({ url: local.href, lanUrl });
        }
      });
      child.on("exit", () => reject(new Error(`exited early: ${stderr}`)));
    });
    const exit = new Promise<number | null>((r) => child.on("exit", r));

    const browser = await openChromium();
    try {
      const pc = await browser.newPage({ viewport: { width: 1000, height: 900 } });
      const requested: string[] = [];
      pc.on("request", (r) => requested.push(r.url()));
      await pc.goto(urls.url);
      await pc.locator("#lan").waitFor();
      expect(await pc.locator("#lan-url").textContent()).toBe(urls.lanUrl);
      expect(await pc.getByRole("button", { name: "Copy URL" }).isVisible()).toBe(true);

      const origin = new URL(urls.url).origin;
      expect(requested.filter((u) => !u.startsWith(origin) && !u.startsWith("data:"))).toEqual([]);

      const phone = await browser.newPage({ viewport: { width: 400, height: 800 } });
      await phone.goto(urls.lanUrl);
      await phone.getByLabel("Drawing", { exact: true }).waitFor();
      await phone.waitForFunction(() => document.querySelector("#status")?.textContent === "");
      expect(await phone.locator("#lan").isVisible()).toBe(false);

      await draw(phone);
      await phone.getByRole("button", { name: "Done" }).click();
      await phone.waitForFunction(() =>
        document.querySelector("#status")?.textContent?.startsWith("Sent"),
      );
      expect(await exit).toBe(0);
      expect(readFileSync(writtenIn(out, "svg"), "utf8").match(/<path\b/g)).toHaveLength(1);
    } finally {
      await browser.close();
      child.kill("SIGKILL");
    }
  },
);
