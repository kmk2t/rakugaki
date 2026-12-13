// Checks that the committed dist is what the source builds: builds again into a temporary folder and
// compares every file, byte for byte. There is no CI, so `bun run check` runs it before a push.
//   node scripts/build-check.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const committed = join(root, "dist");
const work = mkdtempSync(join(tmpdir(), "rakugaki-build-check-"));
const fresh = join(work, "dist");
const bin = (name) => join(root, "node_modules/.bin", name);
const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: "pipe" });

try {
  run(bin("tsdown"), ["--out-dir", fresh]);
  run(bin("vite"), ["build", "--outDir", join(work, "dist-web")]);
  run(process.execPath, [join(root, "scripts/assemble.mjs"), "--out", fresh]);

  const files = (dir) => readdirSync(dir).sort();
  const problems = [];
  const want = files(fresh);
  const have = files(committed);
  for (const file of want.filter((f) => !have.includes(f))) {
    problems.push(`dist has no ${file}`);
  }
  for (const file of have.filter((f) => !want.includes(f))) {
    problems.push(`dist has ${file}, which the build does not make`);
  }
  for (const file of want.filter((f) => have.includes(f))) {
    if (!readFileSync(join(fresh, file)).equals(readFileSync(join(committed, file)))) {
      problems.push(`dist/${file} differs from what the source builds`);
    }
    const executable = (dir) => (statSync(join(dir, file)).mode & 0o111) !== 0;
    if (executable(fresh) !== executable(committed)) {
      problems.push(`dist/${file} has another execute bit than the build gives it`);
    }
  }
  if (problems.length > 0) {
    for (const p of problems) console.error(`NG ${p}`);
    console.error("Run `bun run build` and commit dist.");
    process.exitCode = 1;
  } else {
    console.log(`OK dist is what the source builds (${want.join(", ")})`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
