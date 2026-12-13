import { expect, it } from "vitest";
import { packedFileProblems } from "./pack-check.mjs";

const files = [
  "package.json",
  "README.md",
  "LICENSE",
  "dist/cli.mjs",
  "dist/index.html",
  "dist/THIRD-PARTY-LICENSES",
  "bin/rakugaki",
  "skills/rakugaki/SKILL.md",
  ".claude-plugin/plugin.json",
].map((path) => ({ path }));

it("accepts the nine distribution files in any order", () => {
  expect(packedFileProblems(files.toReversed())).toEqual([]);
});

it("reports both a missing built page and an unexpected source file", () => {
  expect(
    packedFileProblems([
      ...files.filter(({ path }) => path !== "dist/index.html"),
      { path: "src/cli-bin.ts" },
    ]),
  ).toEqual([
    "Missing from the tarball: dist/index.html",
    "Unexpected in the tarball: src/cli-bin.ts",
  ]);
});
