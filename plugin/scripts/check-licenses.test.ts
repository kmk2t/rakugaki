import { describe, expect, it } from "vitest";
// @ts-expect-error the script has no types
import { installedFrom, licenseProblems } from "./check-licenses.mjs";

const allowlist = {
  allow: ["MIT", "Apache-2.0"],
  exceptions: [
    { name: "tool", license: "MPL-2.0", distribute: false, reason: "only a build tool" },
  ],
};
const pkg = (name: string) => ({ name, versions: ["1.0.0"] });

describe("licenseProblems", () => {
  it("passes the allowed licenses and counts every package", () => {
    expect(
      licenseProblems(allowlist, { MIT: [pkg("a"), pkg("b")], "Apache-2.0": [pkg("c")] }),
    ).toEqual({ problems: [], total: 3 });
  });

  it("passes an expression when one choice of OR has only allowed licenses", () => {
    expect(
      licenseProblems(allowlist, {
        "MIT OR GPL-3.0": [pkg("a")],
        "(MIT AND Apache-2.0)": [pkg("b")],
      }).problems,
    ).toEqual([]);
  });

  it("fails a license out of the allowlist, and an AND with one of them", () => {
    expect(
      licenseProblems(allowlist, { "GPL-3.0": [pkg("a")], "MIT AND GPL-3.0": [pkg("b")] }).problems,
    ).toEqual([
      "a@1.0.0: GPL-3.0 is not on the allowlist",
      "b@1.0.0: MIT AND GPL-3.0 is not on the allowlist",
    ]);
  });

  it("keeps the grouping of parentheses, and AND before OR", () => {
    expect(
      licenseProblems(allowlist, {
        "(MIT OR GPL-3.0) AND BSD-3-Clause": [pkg("a")],
        "MIT OR GPL-3.0 AND BSD-3-Clause": [pkg("b")],
        "GPL-3.0 AND BSD-3-Clause OR MIT": [pkg("c")],
        "(MIT OR GPL-3.0) AND (Apache-2.0 OR BSD-3-Clause)": [pkg("d")],
      }).problems,
    ).toEqual(["a@1.0.0: (MIT OR GPL-3.0) AND BSD-3-Clause is not on the allowlist"]);
  });

  it("allows a license WITH an exception only when the allowlist has it whole", () => {
    const withLlvm = { allow: ["MIT", "Apache-2.0 WITH LLVM-exception"] };
    expect(
      licenseProblems(withLlvm, {
        "Apache-2.0 WITH LLVM-exception": [pkg("a")],
        "MIT WITH LLVM-exception": [pkg("b")],
        "MIT WITH": [pkg("c")],
        "MIT OR WITH": [pkg("d")],
      }).problems,
    ).toEqual([
      "b@1.0.0: MIT WITH LLVM-exception is not on the allowlist",
      "c@1.0.0: MIT WITH is not on the allowlist",
      "d@1.0.0: MIT OR WITH is not on the allowlist",
    ]);
  });

  it("fails an expression that does not parse", () => {
    expect(
      licenseProblems(allowlist, { "(MIT": [pkg("a")], "MIT AND": [pkg("b")], "MIT )": [pkg("c")] })
        .problems,
    ).toEqual([
      "a@1.0.0: (MIT is not on the allowlist",
      "b@1.0.0: MIT AND is not on the allowlist",
      "c@1.0.0: MIT ) is not on the allowlist",
    ]);
  });

  it("passes an exception only for its name and license", () => {
    expect(licenseProblems(allowlist, { "MPL-2.0": [pkg("tool"), pkg("other")] }).problems).toEqual(
      ["other@1.0.0: MPL-2.0 is not on the allowlist"],
    );
  });

  it("passes the packages that an exception ending with -* names by their start", () => {
    const binaries = {
      allow: ["MIT"],
      exceptions: [
        {
          name: "tool-*",
          license: "MPL-2.0",
          distribute: false,
          reason: "the binaries of a build tool",
        },
      ],
    };
    expect(
      licenseProblems(binaries, {
        "MPL-2.0": [
          pkg("tool-linux-x64-gnu"),
          pkg("tool-linux-x64-musl"),
          pkg("tool"),
          pkg("toolbox"),
        ],
      }).problems,
    ).toEqual([
      "tool@1.0.0: MPL-2.0 is not on the allowlist",
      "toolbox@1.0.0: MPL-2.0 is not on the allowlist",
    ]);
  });

  it("fails an exception without a reason, or without distribute", () => {
    expect(
      licenseProblems(
        {
          allow: ["MIT"],
          exceptions: [
            { name: "a", license: "MPL-2.0", distribute: false },
            { name: "b", license: "MPL-2.0", reason: "a build tool" },
          ],
        },
        {},
      ).problems,
    ).toEqual([
      'an exception needs a name, a license, a reason and distribute (true or false): {"name":"a","license":"MPL-2.0","distribute":false}',
      'an exception needs a name, a license, a reason and distribute (true or false): {"name":"b","license":"MPL-2.0","reason":"a build tool"}',
    ]);
  });
});

describe("installedFrom", () => {
  it("lists what the package.json of rakugaki brings in, directly or not", () => {
    const names: Set<string> = installedFrom(new URL("..", import.meta.url).pathname);
    expect(names.has("path2draw")).toBe(true);
    expect(names.has("vitest")).toBe(true);
    expect(names.has("playwright-core")).toBe(true);
  });

  it("follows the optional dependencies that are installed", () => {
    // typescript 7 (a devDependency) brings its binary for the platform as an optional dependency
    const names: Set<string> = installedFrom(new URL("..", import.meta.url).pathname);
    expect([...names].some((name) => name.startsWith("@typescript/typescript-"))).toBe(true);
  });
});
