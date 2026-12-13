// Checks the npm package: the fields of package.json, and the tarball that is published (packed by
// scripts/pack-publish.mjs, as Publish packs it): its files, its package.json and the execute bit of the command.
//   node scripts/pack-check.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { packForPublish, REPOSITORY_ONLY_FIELDS } from "./pack-publish.mjs";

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

/** The problems of the package.json inside the published tarball, next to the one of the repository. */
export function publishedManifestProblems(published, manifest) {
  const problems = [];
  for (const field of REPOSITORY_ONLY_FIELDS) {
    if (Object.hasOwn(published, field)) {
      problems.push(`package.json in the tarball has ${field}, which only the repository uses`);
    }
  }
  for (const [field, value] of Object.entries(manifest)) {
    if (REPOSITORY_ONLY_FIELDS.includes(field)) continue;
    if (!isDeepStrictEqual(published[field], value)) {
      problems.push(`package.json in the tarball has another ${field} than the repository`);
    }
  }
  return problems;
}

/** The files of a tarball, from `tar -tvzf`: the path without `package/`, and whether it is executable. */
function tarballFiles(tarball) {
  return execFileSync("tar", ["-tvzf", tarball], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith("d"))
    .map((line) => {
      const columns = line.trim().split(/\s+/);
      return {
        path: columns[columns.length - 1].replace(/^package\//, ""),
        executable: columns[0].includes("x"),
      };
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const readJson = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
  const manifest = readJson("package.json");
  const plugin = readJson(".claude-plugin/plugin.json");
  const expected = {
    name: "rakugaki",
    // The version of a release comes from its tag: Publish writes it, and it is never committed.
    version: "0.0.0",
    // Taken off by scripts/pack-publish.mjs only, so `npm publish` in a clone publishes nothing.
    private: true,
    keywords: plugin.keywords,
    license: "MIT",
    homepage: "https://github.com/kmk2t/rakugaki#readme",
    bugs: { url: "https://github.com/kmk2t/rakugaki/issues" },
    repository: {
      type: "git",
      url: "git+https://github.com/kmk2t/rakugaki.git",
      directory: "plugin",
    },
    type: "module",
    bin: { rakugaki: "bin/rakugaki" },
    files: ["dist", "bin", "skills", ".claude-plugin/plugin.json"],
    engines: { node: ">=22" },
    publishConfig: {
      registry: "https://registry.npmjs.org/",
      access: "public",
      provenance: true,
    },
  };
  // The fields for development: scripts/pack-publish.mjs leaves them out of the published package.json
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

  const work = mkdtempSync(join(tmpdir(), "rakugaki-pack-check-"));
  let files = [];
  try {
    const tarball = packForPublish(root, work);
    files = tarballFiles(tarball);
    problems.push(...packedFileProblems(files));
    if (files.some(({ path, executable }) => path === "bin/rakugaki" && !executable)) {
      problems.push("bin/rakugaki is not executable in the tarball");
    }
    const published = JSON.parse(
      execFileSync("tar", ["-xOzf", tarball, "package/package.json"], { encoding: "utf8" }),
    );
    problems.push(...publishedManifestProblems(published, manifest));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`pack-check: ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(
      `pack-check ok (${files.length} files, executable bin, no dependencies, nothing of the repository only)`,
    );
  }
}
