// bundle-licenses: a Rolldown plugin (it works as it is in Vite 8 and in tsdown, which both build with
// Rolldown) that lists the third-party packages a build bundles, fails the build when one of them breaks the
// license policy, and writes the full text of their licenses next to the output.
//
//   import { bundleLicenses } from "./bundle-licenses.mjs";
//   plugins: [bundleLicenses({ allowlist: "license-allowlist.json" })]
//
// A third-party package is the package (the nearest package.json with a "name") of a module in the output
// that is not the package being built (the nearest package.json of `root`, by default the folder the build
// runs in). It may be in node_modules or be another package of the same workspace. Virtual modules (ids
// that start with "\0") and the code the bundler adds itself are not counted. The dependencies of such a
// package ("dependencies" in its package.json, the ones that are installed) are counted too, and theirs: a
// package may ship a prebuilt file with its dependencies inlined, and the modules of the output do not show
// them.
//
// The build fails, with what, why and how to fix it, when a bundled package
//   - has a license that the allowlist does not allow,
//   - is an exception of the allowlist that is only for building and testing ("distribute": false), or
//   - has no file with the full text of its license (LICENSE, LICENCE or COPYING, in the folder of the
//     package), and none is given in the option `licenseFiles`.
// Otherwise, when the build bundles at least one package, it writes THIRD-PARTY-LICENSES (the option
// `fileName`) at the root of the output: for each package its name, version, license and source, and the full
// text of its license files (with the copyright notices they hold) and of its NOTICE file. Each output file
// that holds third-party code ends with a short /*! comment that names it. A build that bundles none writes
// no file.
//
// The allowlist (a path to a JSON file, or the object):
//   {
//     "allow": ["MIT", "Apache-2.0", ...],          // SPDX ids; "<id> WITH <exception>" only as a whole
//     "exceptions": [                                // packages allowed by name, whatever "allow" says
//       { "name": "axe-core", "license": "MPL-2.0", "distribute": false, "reason": "..." },
//       { "name": "lightningcss-*", ... }           // "-*" at the end: every name that starts with it
//     ]
//   }
// A license is an SPDX expression: AND binds tighter than OR, parentheses group, and an expression that does
// not parse is not allowed. isAllowed and namesMatch are what a check of the installed packages can share.
//
// Options:
//   allowlist     the path of the allowlist (relative to the folder the build runs in), or the object
//   root          the folder of the package being built (default: process.cwd())
//   fileName      the name of the license file in the output (default: "THIRD-PARTY-LICENSES")
//   licenseFiles  { "<package name>": "<path of a file with its license>" } for a package that ships none
//   merge         true: add to the license file that an earlier build left in the same output folder
//
// It needs Node.js 22 or later, and nothing else. Run the build on every update of the dependencies too: a
// new version of a bundled package can change its license or leave out its license file.
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

export const LICENSE_FILE_NAME = "THIRD-PARTY-LICENSES";
const LICENSE_FILE_RE = /^(?:licen[cs]e|copying)(?:[-._].*)?$/i;
const NOTICE_FILE_RE = /^notice(?:\..*)?$/i;
const NOT_TEXT_FILE_RE = /\.(?:json|[cm]?[jt]sx?|map|ya?ml|toml)$/i;
const RULE = "=".repeat(60);
const HEADER_RE = new RegExp(`^${RULE}\\n([^\\n]+)\\n${RULE}\\n`, "gm");
const STYLE_RE = /\.(?:css|scss|sass|less|styl|stylus|pcss|postcss)$/;

export function namesMatch(pattern, name) {
  return pattern.endsWith("-*") ? name.startsWith(pattern.slice(0, -1)) : pattern === name;
}

/** Whether the SPDX expression is allowed by the set of allowed ids. */
export function isAllowed(expression, allowed) {
  const tokens = expression.match(/\(|\)|[^\s()]+/g) ?? [];
  let at = 0;
  const atom = () => {
    const token = tokens[at++];
    if (token === "(") {
      const value = or();
      if (tokens[at++] !== ")") throw new Error("no )");
      return value;
    }
    if ([undefined, ")", "AND", "OR", "WITH"].includes(token)) {
      throw new Error(`unexpected ${token}`);
    }
    if (tokens[at] === "WITH") {
      at += 1;
      const exception = tokens[at++];
      if (exception === undefined || ["(", ")", "AND", "OR", "WITH"].includes(exception)) {
        throw new Error("no exception after WITH");
      }
      return allowed.has(`${token} WITH ${exception}`);
    }
    return allowed.has(token);
  };
  const and = () => {
    let value = atom();
    while (tokens[at] === "AND") {
      at += 1;
      value = atom() && value;
    }
    return value;
  };
  const or = () => {
    let value = and();
    while (tokens[at] === "OR") {
      at += 1;
      value = and() || value;
    }
    return value;
  };
  try {
    const value = or();
    return at === tokens.length && value;
  } catch {
    return false;
  }
}

function licenseOf(manifest) {
  if (typeof manifest.license === "string") return manifest.license;
  if (typeof manifest.license?.type === "string") return manifest.license.type;
  if (Array.isArray(manifest.licenses)) {
    const ids = manifest.licenses.map((l) => (typeof l === "string" ? l : l?.type)).filter(Boolean);
    if (ids.length > 0) return ids.length === 1 ? ids[0] : `(${ids.join(" OR ")})`;
  }
  return undefined;
}

function sourceOf(manifest) {
  const repository =
    typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url;
  const url = repository ?? manifest.homepage;
  if (typeof url !== "string") return undefined;
  return url
    .replace(/^git\+/, "")
    .replace(/^git@([^:/]+):/, "https://$1/")
    .replace(/^(?:github:)?([\w.-]+\/[\w.-]+)$/, "https://github.com/$1")
    .replace(/^([a-z][a-z+.-]*:\/\/)[^/@]*@/i, "$1")
    .replace(/^(?:git|ssh):\/\//, "https://")
    .replace(/\.git$/, "");
}

/** Finds the package of a file: the nearest package.json with a name, from the folder of the file up. */
export function packageOf(file, cache = new Map()) {
  const visited = [];
  let dir = dirname(file);
  let found;
  while (true) {
    if (cache.has(dir)) {
      found = cache.get(dir);
      break;
    }
    visited.push(dir);
    const manifestPath = join(dir, "package.json");
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (typeof manifest.name === "string") {
        found = {
          name: manifest.name,
          version: typeof manifest.version === "string" ? manifest.version : "unknown",
          license: licenseOf(manifest),
          source: sourceOf(manifest),
          dir,
          dependencies: Object.keys(manifest.dependencies ?? {}),
        };
        break;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const d of visited) cache.set(d, found);
  return found;
}

/** The folder of an installed package, looked up from a folder as Node.js does; undefined if not installed. */
export function installedDir(name, fromDir) {
  let dir = fromDir;
  while (true) {
    if (basename(dir) !== "node_modules") {
      const candidate = join(dir, "node_modules", name);
      if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** The packages and the installed packages they depend on, and so on, each once, by name@version. */
export function withDependencies(packages, { self, cache = new Map() } = {}) {
  const all = new Map(packages.map((pkg) => [`${pkg.name}@${pkg.version}`, pkg]));
  const queue = [...all.values()];
  while (queue.length > 0) {
    const pkg = queue.pop();
    for (const name of pkg.dependencies ?? []) {
      const dir = installedDir(name, pkg.dir);
      const dep = dir && packageOf(join(dir, "package.json"), cache);
      if (!dep || dep.dir === self?.dir) continue;
      const key = `${dep.name}@${dep.version}`;
      if (all.has(key)) continue;
      all.set(key, dep);
      queue.push(dep);
    }
  }
  return [...all.values()];
}

/** The license files (LICENSE, LICENCE, COPYING …) and the NOTICE files in the folder of a package. */
export function textFilesOf(dir) {
  const names = readdirSync(dir)
    .filter((n) => !NOT_TEXT_FILE_RE.test(n))
    .sort();
  return {
    licenses: names.filter((n) => LICENSE_FILE_RE.test(n)).map((n) => join(dir, n)),
    notices: names.filter((n) => NOTICE_FILE_RE.test(n)).map((n) => join(dir, n)),
  };
}

const where = (root, dir) => relative(root, dir) || ".";

/**
 * What is wrong with the bundled packages, as messages that say what, why and how to fix it.
 * Each package is { name, version, license, dir, licenseFiles }.
 */
export function bundleProblems(
  { allow, exceptions = [] },
  packages,
  { root = process.cwd() } = {},
) {
  const allowed = new Set(allow);
  const problems = [];
  for (const pkg of packages) {
    const label = `${pkg.name}@${pkg.version} (${pkg.license ?? "no license"}, in ${where(root, pkg.dir)})`;
    const exception = exceptions.find(
      (e) => namesMatch(e.name, pkg.name) && e.license === pkg.license,
    );
    if (pkg.license === undefined) {
      problems.push(
        `${label}: its package.json has no "license", so it cannot be checked against the allowlist. ` +
          "Stop bundling it, or use a version of it that states its license.",
      );
    } else if (exception && exception.distribute !== true) {
      problems.push(
        `${label}: it is an exception of the allowlist only to build and test with ` +
          `("distribute": false: ${exception.reason}), but the build put its code in the output. ` +
          "Find what imports it and stop bundling it (remove the import, or make it external). " +
          'If it is meant to ship, check that its license lets you, then set "distribute": true.',
      );
    } else if (!exception && !isAllowed(pkg.license, allowed)) {
      problems.push(
        `${label}: ${pkg.license} is not on the allowlist, so it may not ship in the output. ` +
          "Stop bundling it (remove the import, or make it external). If its license lets you ship it, " +
          'add the license to "allow", or the package to "exceptions" with "distribute": true and a reason.',
      );
    }
    if (pkg.licenseFiles.length === 0) {
      problems.push(
        `${label}: there is no file with the full text of its license (LICENSE, LICENCE or COPYING) ` +
          "in its folder, and the output must carry it. Use a version of the package that has one, " +
          'or give the file in the option licenseFiles: { "<name>": "<path>" }.',
      );
    }
  }
  return problems;
}

/** The text of the license file for the bundled packages (sorted by name), or "" for none. */
export function renderLicenses(packages) {
  const sections = new Map();
  for (const pkg of packages) {
    const header = `${pkg.name}@${pkg.version} (${pkg.license})`;
    let body = pkg.source ? `Source: ${pkg.source}\n` : "";
    for (const file of [...pkg.licenseFiles, ...(pkg.noticeFiles ?? [])]) {
      const name = file.split(/[\\/]/).pop();
      body += `\n--- ${name} ---\n\n${readFileSync(file, "utf8").trimEnd()}\n`;
    }
    sections.set(header, body);
  }
  return joinSections(sections);
}

function joinSections(sections) {
  if (sections.size === 0) return "";
  let text =
    "The third-party software bundled into this output, with the full text of their licenses.\n" +
    "The build writes this file; do not edit it.\n";
  for (const header of [...sections.keys()].sort()) {
    text += `\n${RULE}\n${header}\n${RULE}\n${sections.get(header)}`;
  }
  return text;
}

function splitSections(text) {
  const sections = new Map();
  const matches = [...text.replaceAll("\r\n", "\n").matchAll(HEADER_RE)];
  matches.forEach((match, i) => {
    const end = i + 1 < matches.length ? matches[i + 1].index : undefined;
    const body = text.replaceAll("\r\n", "\n").slice(match.index + match[0].length, end);
    sections.set(match[1], body.replace(/\n+$/, "\n"));
  });
  return sections;
}

/** One license file from several (of the builds that make one output), with each package once. */
export function mergeLicenses(...texts) {
  const sections = new Map();
  for (const text of texts) {
    for (const [header, body] of splitSections(text)) sections.set(header, body);
  }
  return joinSections(sections);
}

function readAllowlist(allowlist) {
  if (typeof allowlist !== "string") return { allowlist, label: "the allowlist" };
  return { allowlist: JSON.parse(readFileSync(resolve(allowlist), "utf8")), label: allowlist };
}

function posixRelative(from, to) {
  const path = relative(from, to).replaceAll("\\", "/");
  return path.startsWith(".") ? path : `./${path}`;
}

/** The Rolldown plugin (for Vite 8 and tsdown). */
export function bundleLicenses({
  allowlist: allowlistOption,
  root = process.cwd(),
  fileName = LICENSE_FILE_NAME,
  licenseFiles = {},
  merge = false,
}) {
  if (allowlistOption === undefined) throw new Error("bundleLicenses needs the option allowlist");
  const { allowlist, label } = readAllowlist(allowlistOption);
  const rootDir = resolve(root);
  const self = packageOf(join(rootDir, "package.json"));
  return {
    name: "bundle-licenses",
    generateBundle(outputOptions, bundle) {
      const cache = new Map();
      const packages = new Map();
      const chunksWithThirdParty = [];
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk") continue;
        let hasThirdParty = false;
        for (const [id, module] of Object.entries(output.modules)) {
          if (id.startsWith("\0")) continue;
          const file = id.split("?")[0];
          if (!isAbsolute(file)) continue;
          if (module.renderedLength === 0 && !STYLE_RE.test(file)) continue;
          const pkg = packageOf(file, cache);
          if (!pkg || pkg.dir === self?.dir) continue;
          hasThirdParty = true;
          packages.set(`${pkg.name}@${pkg.version}`, pkg);
        }
        if (hasThirdParty) chunksWithThirdParty.push(output);
      }
      const bundled = withDependencies([...packages.values()], { self, cache }).map((pkg) => {
        const files = textFilesOf(pkg.dir);
        const given = licenseFiles[pkg.name];
        return {
          ...pkg,
          licenseFiles: given ? [resolve(given)] : files.licenses,
          noticeFiles: files.notices,
        };
      });
      const problems = bundleProblems(allowlist, bundled, { root: rootDir });
      if (problems.length > 0) {
        this.error(
          `The build bundled third-party code that breaks the license policy of ${label}:\n` +
            problems.map((p) => `  - ${p}`).join("\n"),
        );
      }
      let text = renderLicenses(bundled);
      if (merge && outputOptions.dir) {
        const earlier = join(resolve(outputOptions.dir), fileName);
        if (existsSync(earlier)) text = mergeLicenses(readFileSync(earlier, "utf8"), text);
      }
      if (text === "") return;
      for (const chunk of chunksWithThirdParty) {
        const path = posixRelative(dirname(chunk.fileName), fileName);
        chunk.code = `${chunk.code.replace(/\n?$/, "\n")}/*! Bundled third-party software and their licenses: ${path} */\n`;
      }
      this.emitFile({ type: "asset", fileName, source: text });
    },
  };
}
