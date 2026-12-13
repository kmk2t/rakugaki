import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build as tsdown } from "tsdown";
import { build as vite } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundleLicenses, mergeLicenses } from "./bundle-licenses.mjs";

const allowlist = {
  allow: ["MIT", "Apache-2.0"],
  exceptions: [
    { name: "test-tool", license: "MPL-2.0", distribute: false, reason: "only the tests run it" },
    { name: "shipped-*", license: "MPL-2.0", distribute: true, reason: "its files ship unchanged" },
  ],
};

let app: string;

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(app, path)), { recursive: true });
  writeFileSync(join(app, path), text);
};

const fakePackage = (
  name: string,
  {
    license = "MIT" as string | null,
    licenseFile = true,
    notice = false,
    dependencies = {} as Record<string, string>,
  } = {},
) => {
  const manifest = {
    name,
    version: "1.2.3",
    type: "module",
    main: "index.js",
    license,
    dependencies,
  };
  if (license === null) delete (manifest as { license?: string | null }).license;
  write(`node_modules/${name}/package.json`, JSON.stringify(manifest));
  write(
    `node_modules/${name}/index.js`,
    `export const ${name.replace(/\W/g, "_")} = () => "${name} runs";\n`,
  );
  if (licenseFile)
    write(`node_modules/${name}/LICENSE`, `Copyright (c) 2026 the ${name} authors\n`);
  if (notice) write(`node_modules/${name}/NOTICE`, `${name} includes software of others\n`);
};

const appImports = (...names: string[]) => {
  const id = (name: string) => name.replace(/\W/g, "_");
  write(
    "main.js",
    `${names.map((n) => `import { ${id(n)} } from "${n}";`).join("\n")}\n` +
      `console.log("app"${names.map((n) => `, ${id(n)}()`).join("")});\n`,
  );
};

type Options = Parameters<typeof bundleLicenses>[0];
const plugin = (options: Partial<Options> = {}) =>
  bundleLicenses({ allowlist, root: app, ...options });

const viteBuild = (options?: Partial<Options>) =>
  vite({
    root: app,
    configFile: false,
    logLevel: "silent",
    plugins: [plugin(options)],
    build: { outDir: "dist", emptyOutDir: true },
  });

const tsdownBuild = (options?: Partial<Options>) =>
  tsdown({
    cwd: app,
    config: false,
    entry: { main: "main.js" },
    outDir: "dist",
    fixedExtension: false,
    dts: false,
    tsconfig: false,
    logLevel: "silent",
    plugins: [plugin(options)],
  });

const read = (path: string) => readFileSync(join(app, path), "utf8");
const exists = (path: string) => {
  try {
    readFileSync(join(app, path));
    return true;
  } catch {
    return false;
  }
};

beforeEach(() => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "bundle-licenses-")));
  write("package.json", JSON.stringify({ name: "app", private: true, type: "module" }));
  write("index.html", '<script type="module" src="./main.js"></script>\n');
});
afterEach(() => rmSync(app, { recursive: true, force: true }));

describe.each([
  ["vite", viteBuild],
  ["tsdown", tsdownBuild],
] as const)("bundleLicenses in %s", (_, buildWith) => {
  it("writes the license file with each bundled package, and a comment that names it", async () => {
    fakePackage("allowed-mit");
    fakePackage("allowed-apache", { license: "Apache-2.0", notice: true });
    appImports("allowed-mit", "allowed-apache");
    await buildWith();
    const text = read("dist/THIRD-PARTY-LICENSES");
    expect(text).toMatch(/^={60}\nallowed-apache@1\.2\.3 \(Apache-2\.0\)\n={60}\n/m);
    expect(text).toMatch(/^={60}\nallowed-mit@1\.2\.3 \(MIT\)\n={60}\n/m);
    expect(text).toContain("Copyright (c) 2026 the allowed-mit authors");
    expect(text).toContain("--- NOTICE ---\n\nallowed-apache includes software of others");
    expect(text).not.toContain(app);
    const code = buildWith === viteBuild ? findAsset(".js") : read("dist/main.js");
    expect(code).toMatch(
      /\/\*! Bundled third-party software and their licenses: (\.\.|\.)\/THIRD-PARTY-LICENSES \*\/\n$/,
    );
  });

  it("writes no license file when the build bundles no package", async () => {
    appImports();
    await buildWith();
    expect(exists("dist/THIRD-PARTY-LICENSES")).toBe(false);
  });

  it("fails on a license out of the allowlist, and says how to fix it", async () => {
    fakePackage("copyleft", { license: "GPL-3.0" });
    appImports("copyleft");
    await expect(buildWith()).rejects.toThrow(
      /copyleft@1\.2\.3 \(GPL-3\.0, in node_modules\/copyleft\): GPL-3\.0 is not on the allowlist[^\n]*Stop bundling it/,
    );
  });

  it('fails on an exception that is only to build and test ("distribute": false)', async () => {
    fakePackage("test-tool", { license: "MPL-2.0" });
    appImports("test-tool");
    await expect(buildWith()).rejects.toThrow(
      /test-tool@1\.2\.3 \(MPL-2\.0, [^)]*\): it is an exception of the allowlist only to build and test with \("distribute": false: only the tests run it\)/,
    );
  });

  it('passes an exception that may be distributed ("distribute": true)', async () => {
    fakePackage("shipped-mpl", { license: "MPL-2.0" });
    appImports("shipped-mpl");
    await buildWith();
    expect(read("dist/THIRD-PARTY-LICENSES")).toContain("shipped-mpl@1.2.3 (MPL-2.0)");
  });

  it("fails on a package with no license file, and on one with no license", async () => {
    fakePackage("no-file", { licenseFile: false });
    fakePackage("no-license", { license: null });
    appImports("no-file", "no-license");
    const failure = buildWith();
    await expect(failure).rejects.toThrow(
      /no-file@1\.2\.3 \(MIT, [^)]*\): there is no file with the full text of its license/,
    );
    await expect(failure).rejects.toThrow(
      /no-license@1\.2\.3 \(no license, [^)]*\): its package\.json has no "license"/,
    );
  });

  it("does not take a file named like a license that holds data or code, such as license-allowlist.json", async () => {
    fakePackage("with-allowlist");
    write("node_modules/with-allowlist/license-allowlist.json", '{ "allow": ["MPL-2.0"] }\n');
    write("node_modules/with-allowlist/notice.js", "export const notice = 1;\n");
    write("node_modules/with-allowlist/LICENSE-MIT.txt", "MIT text by name\n");
    appImports("with-allowlist");
    await buildWith();
    const text = read("dist/THIRD-PARTY-LICENSES");
    expect(text).toContain("--- LICENSE ---");
    expect(text).toContain("--- LICENSE-MIT.txt ---\n\nMIT text by name");
    expect(text).not.toContain("license-allowlist.json");
    expect(text).not.toContain("MPL-2.0");
    expect(text).not.toContain("notice.js");
  });

  it("counts the installed dependencies of a bundled package, which a prebuilt file may inline", async () => {
    fakePackage("prebuilt", { dependencies: { inlined: "^1.0.0", "not-installed": "^1.0.0" } });
    fakePackage("inlined", { license: "Apache-2.0", dependencies: { "inlined-deeper": "^1.0.0" } });
    fakePackage("inlined-deeper", { license: "GPL-3.0" });
    appImports("prebuilt");
    await expect(buildWith()).rejects.toThrow(
      /inlined-deeper@1\.2\.3 \(GPL-3\.0, in node_modules\/inlined-deeper\): GPL-3\.0 is not on the allowlist/,
    );
    fakePackage("inlined-deeper");
    await buildWith();
    const text = read("dist/THIRD-PARTY-LICENSES");
    for (const name of ["prebuilt", "inlined", "inlined-deeper"]) {
      expect(text).toMatch(new RegExp(`^${name}@1\\.2\\.3 \\(`, "m"));
    }
    expect(text).not.toContain("not-installed");
  });

  it("writes the source as an https URL without a user name", async () => {
    const repositories = {
      "src-ssh": "git+ssh://git@github.com/o/ssh.git",
      "src-scp": "git@github.com:o/scp.git",
      "src-user": "https://git@github.com/o/user.git",
      "src-short": "github:o/short",
      "src-bare": "o/bare",
    };
    for (const [name, repository] of Object.entries(repositories)) {
      fakePackage(name);
      const path = `node_modules/${name}/package.json`;
      write(path, JSON.stringify({ ...JSON.parse(read(path)), repository }));
    }
    appImports(...Object.keys(repositories));
    await buildWith();
    const sources = [...read("dist/THIRD-PARTY-LICENSES").matchAll(/^Source: (.+)$/gm)].map(
      (m) => m[1],
    );
    expect(sources).toEqual([
      "https://github.com/o/bare",
      "https://github.com/o/scp",
      "https://github.com/o/short",
      "https://github.com/o/ssh",
      "https://github.com/o/user",
    ]);
  });

  it("takes the license file of a package that has none from the option licenseFiles", async () => {
    fakePackage("no-file", { licenseFile: false });
    write("licenses/no-file.txt", "Copyright (c) 2026 written by hand\n");
    appImports("no-file");
    await buildWith({ licenseFiles: { "no-file": join(app, "licenses/no-file.txt") } });
    expect(read("dist/THIRD-PARTY-LICENSES")).toContain("Copyright (c) 2026 written by hand");
  });
});

const findAsset = (extension: string) => {
  const html = read("dist/index.html");
  const src = /src="\.?\/?([^"]+)"/.exec(html)?.[1];
  if (!src?.endsWith(extension)) throw new Error(`no ${extension} in ${html}`);
  return read(`dist/${src}`);
};

describe("bundleLicenses with merge", () => {
  it("adds to the license file of an earlier build in the same output folder", async () => {
    fakePackage("first");
    fakePackage("second");
    appImports("first");
    await viteBuild();
    appImports("second");
    await vite({
      root: app,
      configFile: false,
      logLevel: "silent",
      plugins: [plugin({ merge: true })],
      build: {
        outDir: "dist",
        emptyOutDir: false,
        lib: { entry: "main.js", formats: ["es"], fileName: () => "second.js" },
      },
    });
    const text = read("dist/THIRD-PARTY-LICENSES");
    expect(text).toContain("first@1.2.3 (MIT)");
    expect(text).toContain("second@1.2.3 (MIT)");
  });
});

describe("mergeLicenses", () => {
  const section = (header: string, body: string) =>
    `${"=".repeat(60)}\n${header}\n${"=".repeat(60)}\n${body}`;
  const file = (...sections: string[]) => `Intro.\n\n${sections.join("\n")}`;

  it("keeps each package once, sorted by name", () => {
    const merged = mergeLicenses(
      file(section("b@1 (MIT)", "B\n"), section("a@1 (MIT)", "A\n")),
      file(section("a@1 (MIT)", "A\n"), section("c@1 (ISC)", "C\n")),
    );
    expect([...merged.matchAll(/^={60}\n(.+)\n={60}$/gm)].map((m) => m[1])).toEqual([
      "a@1 (MIT)",
      "b@1 (MIT)",
      "c@1 (ISC)",
    ]);
  });

  it("is empty for no packages", () => {
    expect(mergeLicenses("", "")).toBe("");
  });
});
