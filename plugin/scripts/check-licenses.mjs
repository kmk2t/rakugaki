// Checks the licenses of the installed packages that rakugaki brings in (its package.json, directly or not)
// against license-allowlist.json.
//   node scripts/check-licenses.mjs
// The name of an exception that ends with "-*" stands for every package whose name starts with what is before the
// "*": the binaries of a package for each platform, of which a machine installs only some.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isAllowed, namesMatch } from "./bundle-licenses.mjs";

export function licenseProblems({ allow, exceptions = [] }, licenses) {
  const problems = [];
  for (const e of exceptions) {
    if (!e.name || !e.license || !e.reason || typeof e.distribute !== "boolean") {
      problems.push(
        `an exception needs a name, a license, a reason and distribute (true or false): ${JSON.stringify(e)}`,
      );
    }
  }
  const allowed = new Set(allow);
  let total = 0;
  for (const [license, packages] of Object.entries(licenses)) {
    for (const pkg of packages) {
      total += 1;
      if (isAllowed(license, allowed)) continue;
      if (exceptions.some((e) => namesMatch(e.name, pkg.name) && e.license === license)) continue;
      problems.push(`${pkg.name}@${pkg.versions.join(", ")}: ${license} is not on the allowlist`);
    }
  }
  return { problems, total };
}

export function installedFrom(dir) {
  const names = new Set();
  const visited = new Set();
  const installed = (name, from) => {
    try {
      const found = findPackageJSON(name, from);
      return found && realpathSync(found);
    } catch (error) {
      // an optional or peer dependency that is not installed (an optional one for another platform)
      if (error?.code === "ERR_MODULE_NOT_FOUND") return undefined;
      throw error;
    }
  };
  const visit = (packageJson, own) => {
    const manifest = JSON.parse(readFileSync(packageJson, "utf8"));
    const from = pathToFileURL(packageJson);
    for (const name of Object.keys({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
      ...(own ? manifest.devDependencies : {}),
    })) {
      const found = installed(name, from);
      if (found === undefined) continue;
      names.add(name);
      // Each version of a package is a folder of its own, with dependencies of its own
      if (visited.has(found)) continue;
      visited.add(found);
      visit(found, false);
    }
  };
  visit(resolve(dir, "package.json"), true);
  return names;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pkg = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const allowlist = JSON.parse(readFileSync(resolve(pkg, "license-allowlist.json"), "utf8"));
  const output = execFileSync("bun", ["pm", "licenses", "--json"], {
    cwd: pkg,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const ours = installedFrom(pkg);
  const licenses = Object.fromEntries(
    Object.entries(JSON.parse(output))
      .map(([license, packages]) => [license, packages.filter((p) => ours.has(p.name))])
      .filter(([, packages]) => packages.length > 0),
  );
  const { problems, total } = licenseProblems(allowlist, licenses);
  if (problems.length > 0) {
    for (const p of problems) console.error(`NG ${p}`);
    console.error(
      'Add the license to allow in license-allowlist.json, or the package to exceptions with a reason and "distribute" (false when it only builds or tests and must not be bundled).',
    );
    process.exit(1);
  }
  console.log(`OK the licenses of ${total} packages`);
}
