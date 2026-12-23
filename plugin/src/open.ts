import { spawn } from "node:child_process";

export function openerOf(platform: NodeJS.Platform, url: string): [string, string[]] {
  if (platform === "darwin") return ["open", [url]];
  if (platform === "win32") return ["cmd", ["/c", "start", "", url]];
  return ["xdg-open", [url]];
}

/** A command that still runs after `waitMs` counts as success: some openers run as long as the browser */
export function runOpener(command: string, args: string[], waitMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore", detached: true, shell: false });
    const timer = setTimeout(() => {
      child.unref();
      resolve();
    }, waitMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else if (signal) reject(new Error(`${command} was stopped by ${signal}`));
      else reject(new Error(`${command} exited with code ${code}`));
    });
  });
}
