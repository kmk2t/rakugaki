// Checks the plugin: no version in plugin.json (the marketplace names it), it carries the built command
// (bin/rakugaki and dist/) and no hook, and the skill runs `rakugaki --title`. The marketplace and the READMEs at
// the root of the repository are checked by `bun run docs:check` there.
//   node scripts/plugin-check.mjs
import { existsSync, readFileSync, statSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const path = (file) => new URL(`../${file}`, import.meta.url);
const text = (file) => readFileSync(path(file), "utf8");
const json = (file) => JSON.parse(text(file));
const errors = [];

function checkManifests() {
  const plugin = json(".claude-plugin/plugin.json");
  const pkg = json("package.json");

  for (const field of ["name", "license", "keywords"]) {
    if (!isDeepStrictEqual(pkg[field], plugin[field])) {
      errors.push(`package.json and plugin.json disagree on ${field}`);
    }
  }
  if (pkg.repository?.url?.replace(/^git\+|\.git$/g, "") !== plugin.repository) {
    errors.push("package.json and plugin.json disagree on repository");
  }

  if (plugin.version !== undefined) {
    errors.push(
      `.claude-plugin/plugin.json has a version (${plugin.version}); remove it (the marketplace names the version)`,
    );
  }
  if (plugin.hooks !== undefined) {
    errors.push(".claude-plugin/plugin.json has hooks; the plugin has no hook");
  }
  if (plugin.network !== undefined) {
    errors.push(".claude-plugin/plugin.json has network; the plugin makes no network calls");
  }
}

function checkPluginFolder() {
  for (const file of ["dist/cli.mjs", "dist/index.html", "LICENSE"]) {
    if (!existsSync(path(file))) errors.push(`${file} is missing (run \`bun run build\`)`);
  }
  const bin = "bin/rakugaki";
  if (!existsSync(path(bin))) {
    errors.push(`${bin} is missing`);
  } else {
    if ((statSync(path(bin)).mode & 0o111) === 0) errors.push(`${bin} is not executable`);
    if (!text(bin).includes('import("../dist/cli.mjs")')) {
      errors.push(`${bin} does not import ../dist/cli.mjs`);
    }
  }
  if (existsSync(path("hooks"))) errors.push("hooks/ exists; the plugin has no hook");
}

function checkSkill() {
  const skill = text("skills/rakugaki/SKILL.md");
  if (!/^\s*rakugaki --title /m.test(skill)) {
    errors.push("plugin SKILL.md does not run rakugaki --title");
  }
  if (/\bnpx\b|pnpm dlx|bunx|CLAUDE_PLUGIN_ROOT|\b\d+\.\d+\.\d+\b|--version|\bp2d\b/.test(skill)) {
    errors.push(
      "plugin SKILL.md must not use npx, the plugin's folder, a version, --version or p2d",
    );
  }
}

checkManifests();
checkPluginFolder();
checkSkill();

if (errors.length > 0) {
  for (const e of errors) console.error(`plugin-check: ${e}`);
  process.exit(1);
}
console.log(
  "plugin-check ok (no version in plugin.json, the plugin carries the built command and no hook)",
);
