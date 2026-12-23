import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openerOf, runOpener } from "./open.ts";

const url = "http://127.0.0.1:1234/?t=abc&x=1";

describe("openerOf", () => {
  it("uses the command of each platform", () => {
    expect(openerOf("darwin", url)).toEqual(["open", [url]]);
    expect(openerOf("win32", url)).toEqual(["cmd", ["/c", "start", "", url]]);
    expect(openerOf("linux", url)).toEqual(["xdg-open", [url]]);
  });
});

describe("runOpener", () => {
  const node = process.execPath;

  it("resolves when the command exits with 0", async () => {
    await expect(runOpener(node, ["-e", ""])).resolves.toBeUndefined();
  });

  it("rejects with the exit code of a command that fails", async () => {
    await expect(runOpener(node, ["-e", "process.exit(3)"])).rejects.toThrow("exited with code 3");
  });

  it.skipIf(process.platform === "win32")("rejects when a signal stops the command", async () => {
    const stop = "process.kill(process.pid, 'SIGKILL')";
    await expect(runOpener(node, ["-e", stop])).rejects.toThrow("was stopped by SIGKILL");
  });

  it("resolves while the command is still running after the wait", async () => {
    const pidFile = join(tmpdir(), `rakugaki-open-test-${process.pid}`);
    const script = `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 10000)`;
    await expect(runOpener(node, ["-e", script], 100)).resolves.toBeUndefined();
    const written = async () => Number(await readFile(pidFile, "utf8").catch(() => ""));
    await expect.poll(written).toBeGreaterThan(0);
    const pid = await written();
    expect(process.kill(pid, 0)).toBe(true);
    process.kill(pid);
    await rm(pidFile);
  });

  it("rejects a command that does not exist", async () => {
    await expect(runOpener("rakugaki-no-such-command", [])).rejects.toThrow("ENOENT");
  });
});
