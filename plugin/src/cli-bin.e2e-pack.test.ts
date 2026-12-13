import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const run = promisify(execFile);

it("runs the drawing page and help through npx from a local tarball, offline", async () => {
  const work = await mkdtemp(join(tmpdir(), "rakugaki-e2e-pack-"));
  try {
    const cwd = join(work, "empty");
    await mkdir(cwd);
    const env = {
      ...process.env,
      npm_config_cache: join(work, "cache"),
      npm_config_offline: "true",
      RAKUGAKI_LAN_ADDRESS: "127.0.0.1",
    };
    const { stdout } = await run(
      "npm",
      ["pack", "--json", "--ignore-scripts", "--pack-destination", work, "."],
      { cwd: new URL("..", import.meta.url), env, timeout: 10_000 },
    );
    const [{ filename }] = JSON.parse(stdout) as [{ filename: string }];
    const args = ["--yes", "--package", join(work, filename), "rakugaki"];
    const options = { cwd, env, timeout: 10_000 };
    const command = run("npx", [...args, "--timeout", "1"], options);
    const exit = command.then(
      () => 0,
      (error: NodeJS.ErrnoException) => error.code,
    );
    const output = command.child.stderr;
    if (!output) throw new Error("npx stderr is unavailable");
    const lines = createInterface({ input: output });
    try {
      let url: string | undefined;
      for await (const line of lines) {
        if (line.startsWith("url=")) {
          url = line.slice("url=".length);
          break;
        }
      }
      if (!url) {
        await command;
        throw new Error("npx rakugaki did not print url=");
      }

      const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/^text\/html/);
      expect(await response.text()).toContain("<title>rakugaki</title>");
      expect(await exit).toBe(124);
    } finally {
      lines.close();
      await exit;
    }

    const help = await run("npx", [...args, "--help"], options);
    expect(help.stdout).toContain("Usage: rakugaki [options]");
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
