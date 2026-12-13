// Prints the section of a version of CHANGELOG.md, for the notes of its GitHub Release.
//   node scripts/changelog-section.mjs <version>
// Exits with 1 when CHANGELOG.md has no section "## [<version>]", or an empty one.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const version = process.argv[2];
if (!version) {
  console.error("usage: node scripts/changelog-section.mjs <version>");
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lines = readFileSync(resolve(root, "CHANGELOG.md"), "utf8").split("\n");
const heading = new RegExp(`^## \\[${version.replaceAll(".", "\\.")}\\]( |$)`);
const start = lines.findIndex((line) => heading.test(line));
if (start === -1) process.exit(1);
let end = lines.findIndex((line, i) => i > start && /^## /.test(line));
if (end === -1) end = lines.length;
const body = lines
  .slice(start + 1, end)
  .join("\n")
  .trim();
if (body === "") process.exit(1);
console.log(body);
