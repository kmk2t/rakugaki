#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { main } from "./cli.ts";

const here = (name: string) => new URL(`./${name}`, import.meta.url);

function openUrl(url: string): Promise<void> {
  const [command, args]: [string, string[]] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore", detached: true, shell: false });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

const address = process.env.RAKUGAKI_LAN_ADDRESS;
if (address !== undefined && !/^[A-Za-z0-9.-]+$/.test(address)) {
  process.stderr.write("RAKUGAKI_LAN_ADDRESS must be a host name or an IP address\n");
  process.exit(2);
}

const code = await main(process.argv.slice(2), {
  stdout: (text) => void process.stdout.write(text),
  stderr: (text) => void process.stderr.write(text),
  ...(address === undefined ? {} : { lanAddresses: () => [address] }),
  openUrl,
  loadHtml: () => readFile(here("index.html"), "utf8"),
  async readStdin() {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8");
  },
  onInterrupt(listener) {
    process.once("SIGINT", listener);
    process.once("SIGTERM", listener);
    return () => {
      process.off("SIGINT", listener);
      process.off("SIGTERM", listener);
    };
  },
});
process.exit(code);
