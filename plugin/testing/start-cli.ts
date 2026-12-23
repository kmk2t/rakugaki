import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;

export interface Cli {
  url: string;
  out: string;
  exit: Promise<number | null>;
  stdout(): string;
  stderr(): string;
  child: ChildProcess;
}

export async function startCli(...args: string[]): Promise<Cli> {
  const cli = join(root, "bin/rakugaki");
  if (!existsSync(join(root, "dist/cli.mjs"))) throw new Error("run `bun run build` first");
  const out = await mkdtemp(join(tmpdir(), "rakugaki-screen-"));
  const child = spawn(
    process.execPath,
    [cli, "--format", "both", "-o", out, "--timeout", "600", ...args],
    { stdio: "pipe" },
  );
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (d) => {
    stdout += String(d);
  });
  const exit = new Promise<number | null>((r) => child.on("exit", r));
  const url = await new Promise<string>((resolve, reject) => {
    child.stderr?.on("data", (d) => {
      stderr += String(d);
      const m = /^url=(.+)$/m.exec(stderr);
      if (m) resolve(m[1] as string);
    });
    child.on("exit", () => reject(new Error(`exited early: ${stderr}`)));
  });
  return { url, out, exit, stdout: () => stdout, stderr: () => stderr, child };
}
