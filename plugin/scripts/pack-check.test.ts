import { expect, it } from "vitest";
import { packedFileProblems, publishedManifestProblems } from "./pack-check.mjs";
import { publishedManifest } from "./pack-publish.mjs";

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

const manifest = {
  name: "rakugaki",
  version: "0.0.0",
  private: true,
  bin: { rakugaki: "bin/rakugaki" },
  scripts: { build: "tsdown" },
  devDependencies: { vitest: "5.1.2" },
  devEngines: { runtime: { name: "node" } },
};

it("publishes the package.json without what only the repository uses", () => {
  const published = publishedManifest(manifest);
  expect(published).toEqual({
    name: "rakugaki",
    version: "0.0.0",
    bin: { rakugaki: "bin/rakugaki" },
  });
  expect(publishedManifestProblems(published, manifest)).toEqual([]);
});

it("reports a published package.json that is private, or that lost a field", () => {
  expect(publishedManifestProblems({ name: "rakugaki", private: true }, manifest)).toEqual([
    "package.json in the tarball has private, which only the repository uses",
    "package.json in the tarball has another version than the repository",
    "package.json in the tarball has another bin than the repository",
  ]);
});
