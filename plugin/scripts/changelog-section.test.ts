import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

const script = resolve(import.meta.dirname, "../../scripts/changelog-section.mjs");

const changelog = [
  "# Changelog",
  "",
  "## [Unreleased]",
  "",
  "## [1.2.3] - 2026-01-02",
  "",
  "- the notes of 1.2.3",
  "",
  "more of 1.2.3",
  "",
  "## [1x2x3]",
  "",
  "- the notes of 1x2x3",
  "",
  "## [1.2.4]",
  "",
  "## [1.2.5] - 2026-01-03",
  "",
  "- the notes of 1.2.5",
  "",
  "## [2.0.0-rc.1+build]",
  "",
  "- the notes of the build",
  "",
].join("\n");

let dir = "";

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "changelog-section-"));
  mkdirSync(join(dir, "scripts"));
  copyFileSync(script, join(dir, "scripts", "changelog-section.mjs"));
  writeFileSync(join(dir, "CHANGELOG.md"), changelog);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(...args: string[]) {
  const result = spawnSync("node", [join(dir, "scripts", "changelog-section.mjs"), ...args], {
    encoding: "utf8",
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

it("prints the body of a section whose heading has a date, up to the next heading", () => {
  const { status, stdout } = run("1.2.3");
  expect(status).toBe(0);
  expect(stdout).toBe("- the notes of 1.2.3\n\nmore of 1.2.3\n");
});

it("prints the body of a section whose heading has no date", () => {
  const { status, stdout } = run("1x2x3");
  expect(status).toBe(0);
  expect(stdout).toBe("- the notes of 1x2x3\n");
});

it("exits with 1 when the version has no section", () => {
  expect(run("9.9.9").status).toBe(1);
});

it("exits with 1 when the section has no body", () => {
  expect(run("1.2.4").status).toBe(1);
});

it("does not take a dot for any character: 1.2.3 is not 1x2x3", () => {
  expect(run("1.2.3").stdout).not.toContain("1x2x3");
  expect(run("1x2.3").status).toBe(1);
  expect(run("1.2x3").status).toBe(1);
});

it("does not take a part of a heading for the version", () => {
  expect(run("1.2.").status).toBe(1);
  expect(run("1.2.3 ").status).toBe(1);
  expect(run("1.2.3] - 2026-01-02").status).toBe(1);
});

it.each(["(", "[", "1.2.3]", ".*", "^## ", "(a+)+$", "\\", "1.2.3|1.2.5", "[1.2.3"])(
  "takes %j as text: no exception, and no section",
  (version) => {
    const { status, stderr } = run(version);
    expect(status).toBe(1);
    expect(stderr).toBe("");
  },
);

it("matches a version with regular-expression characters by its text", () => {
  const { status, stdout } = run("2.0.0-rc.1+build");
  expect(status).toBe(0);
  expect(stdout).toBe("- the notes of the build\n");
});

it("exits with 2 and a usage line when there is no version", () => {
  const { status, stderr } = run();
  expect(status).toBe(2);
  expect(stderr).toContain("usage:");
});
