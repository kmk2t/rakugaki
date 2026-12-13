// The last step of `bun run build`: makes the page one dist/index.html (its script and style inline) and
// merges the license texts of the page into dist/THIRD-PARTY-LICENSES.
//   node scripts/assemble.mjs [--out <folder>]
// --out writes to another folder, which already has cli.mjs (scripts/build-check.mjs builds there).
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LICENSE_FILE_NAME, mergeLicenses } from "./bundle-licenses.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outAt = process.argv.indexOf("--out");
const out = outAt === -1 ? undefined : process.argv[outAt + 1];
if (outAt !== -1 && out === undefined) throw new Error("--out needs a folder");
const web = out === undefined ? join(root, "dist-web") : resolve(out, "../dist-web");
const dist = out === undefined ? join(root, "dist") : resolve(out);
const FILES = ["cli.mjs", "index.html"];

let html = readFileSync(join(web, "index.html"), "utf8");
html = html.replace(/<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/, (_, file) => {
  const code = readFileSync(join(web, file), "utf8").replaceAll("</script", "<\\/script");
  return `<script type="module">${code}</script>`;
});
html = html.replace(/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/, (_, file) => {
  return `<style>${readFileSync(join(web, file), "utf8")}</style>`;
});
if (/(src|href)="\.\//.test(html)) throw new Error("index.html still has external references");
writeFileSync(join(dist, "index.html"), html);

const pageLicenses = join(web, LICENSE_FILE_NAME);
if (existsSync(pageLicenses)) {
  const commandLicenses = join(dist, LICENSE_FILE_NAME);
  const texts = [pageLicenses, commandLicenses]
    .filter(existsSync)
    .map((f) => readFileSync(f, "utf8"));
  writeFileSync(commandLicenses, mergeLicenses(...texts));
}

rmSync(web, { recursive: true, force: true });
const missing = FILES.filter((file) => !existsSync(join(dist, file)));
if (missing.length > 0) throw new Error(`${dist} has no ${missing.join(", ")}`);
console.log(`dist: ${FILES.join(", ")}`);
