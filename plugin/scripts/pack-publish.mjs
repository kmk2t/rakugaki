// Packs the tarball that is published to npm and attached to the Release.
//   node scripts/pack-publish.mjs <destination folder>
// It runs npm pack, unpacks the tarball, writes the package.json a user needs (publishedManifest:
// no private, scripts, devDependencies or devEngines) and packs that folder again. The package.json
// of the repository is not changed. Prints the path of the tarball.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The fields of package.json that only the repository uses: the published package.json has none.
 * `private` keeps `npm publish` in a clone from publishing by accident; only this script takes it off.
 */
export const REPOSITORY_ONLY_FIELDS = ["private", "scripts", "devDependencies", "devEngines"];

/** The package.json to publish: the one of the repository without REPOSITORY_ONLY_FIELDS. */
export function publishedManifest(pkg) {
  return Object.fromEntries(
    Object.entries(pkg).filter(([field]) => !REPOSITORY_ONLY_FIELDS.includes(field)),
  );
}

const tarballIn = (folder) => {
  const tarballs = readdirSync(folder).filter((f) => f.endsWith(".tgz"));
  if (tarballs.length !== 1) throw new Error(`${folder} has ${tarballs.length} tarballs, not 1`);
  return resolve(folder, tarballs[0]);
};

/** Packs the package in `root` into `destination`, and returns the path of the tarball. */
export function packForPublish(root, destination) {
  const work = mkdtempSync(resolve(tmpdir(), "rakugaki-publish-"));
  try {
    const first = resolve(work, "first");
    mkdirSync(first);
    // npm pack says nothing unless it fails, so that stdout is the path of the tarball.
    const npm = (args, cwd) =>
      execFileSync("npm", [...args, "--loglevel=error"], { cwd, stdio: ["ignore", "ignore", 2] });
    npm(["pack", "--ignore-scripts", "--pack-destination", first], root);
    execFileSync("tar", ["-xzf", tarballIn(first), "-C", work]);
    const pkgPath = resolve(work, "package/package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    writeFileSync(pkgPath, `${JSON.stringify(publishedManifest(pkg), null, 2)}\n`);
    const out = resolve(work, "out");
    mkdirSync(out);
    npm(["pack", "--ignore-scripts", "--pack-destination", out], resolve(work, "package"));
    mkdirSync(destination, { recursive: true });
    const tarball = resolve(destination, basename(tarballIn(out)));
    copyFileSync(tarballIn(out), tarball);
    return tarball;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) {
    console.error("usage: node scripts/pack-publish.mjs <destination folder>");
    process.exit(2);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  console.log(packForPublish(root, resolve(process.argv[2])));
}
