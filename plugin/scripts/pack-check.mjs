import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

const filesToPack = [
  ".claude-plugin/plugin.json",
  "LICENSE",
  "README.md",
  "bin/rakugaki",
  "dist/THIRD-PARTY-LICENSES",
  "dist/cli.mjs",
  "dist/index.html",
  "package.json",
  "skills/rakugaki/SKILL.md",
];

export function packedFileProblems(files) {
  const problems = [];
  const paths = new Set(files.map((file) => file.path));
  for (const path of filesToPack) {
    if (!paths.has(path)) problems.push(`Missing from the tarball: ${path}`);
  }
  for (const path of paths) {
    if (!filesToPack.includes(path)) problems.push(`Unexpected in the tarball: ${path}`);
  }
  if (paths.size !== files.length) problems.push("The tarball lists duplicate paths");
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const manifest = readJson("../package.json");
  const plugin = readJson("../.claude-plugin/plugin.json");
  const expected = {
    name: "rakugaki",
    version: "0.0.0",
    private: true,
    keywords: plugin.keywords,
    license: "MIT",
    homepage: "https://github.com/kmk2t/rakugaki#readme",
    repository: {
      type: "git",
      url: "git+https://github.com/kmk2t/rakugaki.git",
      directory: "plugin",
    },
    type: "module",
    bin: { rakugaki: "bin/rakugaki" },
    files: ["dist", "bin", "skills", ".claude-plugin/plugin.json"],
    engines: { node: ">=22" },
  };
  // The fields for development: npm leaves them in the packed package.json, where they do nothing
  const development = ["scripts", "devEngines", "devDependencies"];
  const problems = [];
  for (const key of new Set([...Object.keys(expected), ...Object.keys(manifest)])) {
    if (key === "description" || development.includes(key)) continue;
    if (!Object.hasOwn(expected, key)) {
      problems.push(`Unexpected field in package.json: ${key}`);
    } else if (!isDeepStrictEqual(manifest[key], expected[key])) {
      problems.push(`package.json: ${key} must be ${JSON.stringify(expected[key])}`);
    }
  }
  if (typeof manifest.description !== "string" || manifest.description === "") {
    problems.push("package.json has no description");
  }
  for (const name of Object.keys(manifest.scripts ?? {})) {
    if (
      /^(pre|post)?(install|prepare|prepack|pack|publish|prepublish|prepublishOnly)$/.test(name)
    ) {
      problems.push(
        `package.json: the script ${name} would run when the package is packed or installed`,
      );
    }
  }
  const [{ files }] = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts", "."], {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
    }),
  );
  problems.push(...packedFileProblems(files));
  const bin = files.find(({ path }) => path === "bin/rakugaki");
  if (bin && (statSync(new URL("../bin/rakugaki", import.meta.url)).mode & 0o111) === 0) {
    problems.push("bin/rakugaki is not executable");
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`pack-check: ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`pack-check ok (${files.length} files, executable bin, no dependencies)`);
  }
}
