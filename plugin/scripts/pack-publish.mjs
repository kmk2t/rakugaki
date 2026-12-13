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

export const VERSION_UNTIL_A_RELEASE_TAG = "0.0.0";
export const ACCIDENTAL_PUBLISH_GUARD = "private";
export const DEVELOPMENT_FIELDS = ["scripts", "devDependencies", "devEngines"];
export const REPOSITORY_ONLY_FIELDS = [ACCIDENTAL_PUBLISH_GUARD, ...DEVELOPMENT_FIELDS];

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

export function packForPublish(root, destination) {
  const work = mkdtempSync(resolve(tmpdir(), "rakugaki-publish-"));
  try {
    const first = resolve(work, "first");
    mkdirSync(first);
    const npmPackPrintingOnlyErrors = (destination, cwd) =>
      execFileSync(
        "npm",
        ["pack", "--ignore-scripts", "--pack-destination", destination, "--loglevel=error"],
        { cwd, stdio: ["ignore", "ignore", 2] },
      );
    npmPackPrintingOnlyErrors(first, root);
    execFileSync("tar", ["-xzf", tarballIn(first), "-C", work]);
    const pkgPath = resolve(work, "package/package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    writeFileSync(pkgPath, `${JSON.stringify(publishedManifest(pkg), null, 2)}\n`);
    const out = resolve(work, "out");
    mkdirSync(out);
    npmPackPrintingOnlyErrors(out, resolve(work, "package"));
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
