import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseArgs, REMOVED } from "./args.ts";
import { EXIT_CODES, flagsOf, OPTIONS, USAGE } from "./options.ts";

const SAMPLE_VALUES: Record<string, string> = {
  "<text>": "Draw the login screen",
  "<file>": "shot.png",
  "<WxH>": "200x100",
  "<f>": "svg",
  "<folder>": "./out",
  "<n>": "8080",
  "<sec>": "30",
};

it("parseArgs reads exactly the names in OPTIONS, no more and no fewer", () => {
  const source = readFileSync(new URL("./args.ts", import.meta.url), "utf8");
  const parsed = [...source.matchAll(/^\s*case "(-[^"]+)":/gm)].map((m) => m[1]);
  const documented = OPTIONS.flatMap((option) => option.names);
  expect(parsed.length).toBeGreaterThan(0);
  expect([...parsed].sort()).toEqual([...documented].sort());
  for (const name of Object.keys(REMOVED)) expect(documented).not.toContain(name);
});

describe("the options that --help and the READMEs list", () => {
  it.each(
    OPTIONS.flatMap(({ names, value }) =>
      names.map((name) => (value === undefined ? [name] : [name, SAMPLE_VALUES[value] ?? "?"])),
    ),
  )("parseArgs takes %s %s", (...argv) => {
    expect(parseArgs(argv).ok, argv.join(" ")).toBe(true);
  });

  it("are each in --help once, in their order", () => {
    const listed = [...USAGE.matchAll(/^ {2}(-\S.*?)(?: {2,}|$)/gm)].map((m) => m[1]);
    expect(listed).toEqual(OPTIONS.map(flagsOf));
  });

  it("have a text for each README, of 200 characters at most and with no | that would split a cell of the table", () => {
    for (const option of [...OPTIONS, ...EXIT_CODES]) {
      for (const text of [option.readme.en, option.readme.ja]) {
        expect(text.trim(), JSON.stringify(option)).not.toBe("");
        expect(text.length, text).toBeLessThanOrEqual(200);
        expect(text, JSON.stringify(option)).not.toContain("|");
      }
    }
  });
});

it("--help has every exit code, and lines of 100 characters at most", () => {
  const codes = [...USAGE.matchAll(/^ {2}(\d+) +\S/gm)].map((m) => Number(m[1]));
  expect(codes).toEqual(EXIT_CODES.map((exit) => exit.code));
  for (const line of USAGE.split("\n")) expect(line.length, line).toBeLessThanOrEqual(100);
});
