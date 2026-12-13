// Writes the generated parts of the docs: the tables of the options and the exit codes (from
// plugin/src/options.ts) in the manuals, and the settings that install the plugin (from the marketplace and
// package.json) in the READMEs. Also checks the marketplace (the npm package, at a released version), that the READMEs
// install the plugin from it, and that the manuals match the command.
//   node scripts/docs.mjs [--check]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { REMOVED } from "../plugin/src/args.ts";
import {
  DEFAULT_TIMEOUT_SEC,
  EXIT_CODES,
  MAX_TIMEOUT_SEC,
  MAX_TITLE_LENGTH,
  OPTIONS,
  USAGE,
} from "../plugin/src/options.ts";
import { markdownTable, updateGenerated } from "./generated.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const check = process.argv.includes("--check");

const flagsCell = ({ names, value }) =>
  names.map((name) => `\`${value === undefined ? name : `${name} ${value}`}\``).join(", ");

const optionsTable = (lang) =>
  markdownTable([
    lang === "ja" ? ["オプション", "意味"] : ["Option", "Meaning"],
    ...OPTIONS.map((option) => [flagsCell(option), option.readme[lang]]),
  ]);

const exitCodesTable = (lang) =>
  markdownTable([
    lang === "ja" ? ["コード", "意味"] : ["Code", "Meaning"],
    ...EXIT_CODES.map((exit) => [String(exit.code), exit.readme[lang]]),
  ]);

const manual = (lang) => ({ options: optionsTable(lang), "exit-codes": exitCodesTable(lang) });

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const marketplace = readJson(resolve(root, ".claude-plugin/marketplace.json"));
const githubRepo = /github\.com\/([^/]+\/[^/.]+)/.exec(
  readJson(resolve(root, "package.json")).repository.url,
)?.[1];
if (githubRepo === undefined) throw new Error("package.json has no GitHub URL");
const plugins = marketplace.plugins.map((plugin) => `"${plugin.name}@${marketplace.name}": true`);
const settings = `\`\`\`json
{
  "extraKnownMarketplaces": {
    "${marketplace.name}": {
      "source": { "source": "github", "repo": "${githubRepo}" },
      "autoUpdate": true
    }
  },
  "enabledPlugins": { ${plugins.join(", ")} }
}
\`\`\``;

const parts = new Map([
  [resolve(root, "README.md"), { settings, options: optionsTable("en") }],
  [resolve(root, "README.ja.md"), { settings, options: optionsTable("ja") }],
  [resolve(root, "docs/rakugaki.md"), manual("en")],
  [resolve(root, "docs/rakugaki.ja.md"), manual("ja")],
]);

const problems = updateGenerated({ parts, prefix: "", check, root, command: "bun run docs" });
const absoluteUrlOnGitHub = (target, base) =>
  /^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(target)
    ? target
    : new URL(target.replace(/^\//, ""), base).href;
const pageOnGitHub = (target) =>
  absoluteUrlOnGitHub(target, `https://github.com/${githubRepo}/blob/main/`);
const imageServedByGitHub = (target) =>
  absoluteUrlOnGitHub(target, `https://raw.githubusercontent.com/${githubRepo}/main/`);
const packageReadme = readFileSync(resolve(root, "README.md"), "utf8").replace(
  /^```[^\n]*\n[\s\S]*?^```[ \t]*$|(!?\[[^\]\n]*\]\()([^\s)]+)(\))|\b(href|src)=(["'])([^"'\n]+)\5/gm,
  (match, label, target, close, attribute, quote, value) => {
    if (label) {
      const url = label.startsWith("!") ? imageServedByGitHub(target) : pageOnGitHub(target);
      return `${label}${url}${close}`;
    }
    if (attribute) {
      const url = attribute === "src" ? imageServedByGitHub(value) : pageOnGitHub(value);
      return `${attribute}=${quote}${url}${quote}`;
    }
    return match;
  },
);
const packageReadmePath = resolve(root, "plugin/README.md");
if (existsSync(packageReadmePath) && readFileSync(packageReadmePath, "utf8") === packageReadme) {
  console.log("OK plugin/README.md");
} else if (check) {
  problems.push("plugin/README.md is missing or out of date. Run `bun run docs` and commit it");
} else {
  writeFileSync(packageReadmePath, packageReadme);
  console.log("wrote plugin/README.md");
}

const plugin = readJson(resolve(root, "plugin/.claude-plugin/plugin.json"));
if (marketplace.name !== "rakugaki") {
  problems.push(`.claude-plugin/marketplace.json is named ${marketplace.name}; keep it rakugaki`);
}
const entry = marketplace.plugins.find((p) => p.name === plugin.name);
if (!entry) {
  problems.push(`.claude-plugin/marketplace.json has no plugin named ${plugin.name}`);
} else {
  const { source } = entry;
  if (source?.source !== "npm" || source.package !== plugin.name) {
    problems.push(
      `.claude-plugin/marketplace.json: the source of ${plugin.name} is not the npm package ${plugin.name}`,
    );
  }
  if (!/^\d+\.\d+\.\d+$/.test(entry.version ?? "")) {
    problems.push(
      `.claude-plugin/marketplace.json: ${plugin.name} has no version like 1.2.3 (Claude Code finds an update by it)`,
    );
  } else {
    if (source?.version !== entry.version) {
      problems.push(
        `.claude-plugin/marketplace.json: ${plugin.name} is ${entry.version} but its source fetches ${source?.version ?? "the latest version"}`,
      );
    }
    const changelog = readFileSync(resolve(root, "CHANGELOG.md"), "utf8");
    if (!changelog.includes(`\n## [${entry.version}]`)) {
      problems.push(
        `.claude-plugin/marketplace.json: ${plugin.name} is ${entry.version}, which CHANGELOG.md does not have: name a version that is released`,
      );
    }
  }
}

for (const readme of ["README.md", "README.ja.md"]) {
  const text = readFileSync(resolve(root, readme), "utf8");
  for (const line of [
    "/plugin marketplace add kmk2t/rakugaki\n",
    "/plugin install rakugaki@rakugaki",
    "rakugaki --open --title",
  ]) {
    if (!text.includes(line)) problems.push(`${readme} does not have ${JSON.stringify(line)}`);
  }
  if (/npx github:|\bp2d\b|rakugaki@path2draw|dist\/cli\.m?js/.test(text)) {
    problems.push(`${readme} installs or runs the command another way than the plugin's rakugaki`);
  }
}

// The removed options appear only in the table of the removed ones in the manuals
for (const file of ["README.md", "README.ja.md", "plugin/skills/rakugaki/SKILL.md"]) {
  const text = readFileSync(resolve(root, file), "utf8");
  for (const option of Object.keys(REMOVED)) {
    if (new RegExp(`${option}(?![\\w-])`).test(text)) {
      problems.push(`${file} has the removed option ${option}`);
    }
  }
}

const optionsInUsage = [...USAGE.matchAll(/^\s+((?:-\w, )?--[\w-]+)/gm)].flatMap((m) =>
  m[1].split(", "),
);
const exitCodesInUsage = [...USAGE.matchAll(/^\s+(\d+)\s{2,}\S/gm)].map((m) => m[1]);
if (!optionsInUsage.includes("--title") || exitCodesInUsage.length === 0) {
  problems.push(
    "the options or the exit codes of --help could not be read from plugin/src/options.ts",
  );
}
for (const manual of ["docs/rakugaki.md", "docs/rakugaki.ja.md"]) {
  const text = readFileSync(resolve(root, manual), "utf8");
  for (const option of optionsInUsage) {
    if (!text.includes(`\`${option}`)) problems.push(`${manual} does not document ${option}`);
  }
  for (const code of exitCodesInUsage) {
    if (!new RegExp(`^\\| ${code}\\s+\\|`, "m").test(text)) {
      problems.push(`${manual} does not document the exit code ${code}`);
    }
  }
  for (const limit of [MAX_TITLE_LENGTH, DEFAULT_TIMEOUT_SEC, MAX_TIMEOUT_SEC]) {
    if (!text.includes(String(limit))) problems.push(`${manual} does not state ${limit}`);
  }
  if (!text.includes("rakugaki --open --title")) {
    problems.push(`${manual} does not run rakugaki --open --title`);
  }
  if (/npx github:|\bp2d\b|dist\/cli\.m?js/.test(text)) {
    problems.push(`${manual} runs the command another way than rakugaki`);
  }
  if (/\/Users\/|\/home\/|C:\\\\Users/.test(text))
    problems.push(`${manual} has an absolute local path`);
}

for (const problem of problems) console.error(`NG ${problem}`);
process.exit(problems.length > 0 ? 1 : 0);
