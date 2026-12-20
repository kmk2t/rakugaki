import { expect, it } from "vitest";
import { outFolderProblem, parseArgs, REMOVED } from "./args.ts";
import { USAGE } from "./options.ts";

const ok = (argv: string[]) => {
  const r = parseArgs(argv);
  if (!r.ok) throw new Error(r.message);
  return r.options;
};

const message = (argv: string[]) => {
  const r = parseArgs(argv);
  if (r.ok) throw new Error("expected an error");
  return r.message;
};

it("has defaults", () => {
  expect(ok([])).toEqual({
    timeoutSec: 600,
    out: undefined,
    format: "png",
    size: undefined,
    open: false,
    title: undefined,
    background: undefined,
    draft: undefined,
    port: 0,
    help: false,
  });
});

it("reads --title and --open", () => {
  expect(ok(["--title", "draw the layout", "--open"])).toMatchObject({
    title: "draw the layout",
    open: true,
  });
  expect(ok(["--title", "あ".repeat(200)]).title).toHaveLength(200);
  expect(ok(["--title", "../a/b"]).title).toBe("../a/b");
});

it.each([
  [["--title"], "--title needs some text"],
  [["--title", ""], "--title needs some text"],
  [["--title", "   "], "--title needs some text"],
  [["--title", "a".repeat(201)], "--title must be 200 characters or fewer"],
  [["--title", "あ".repeat(201)], "--title must be 200 characters or fewer"],
])("rejects %j with %s", (argv, text) => {
  expect(message(argv)).toBe(text);
});

it("reads -o and --out as the folder", () => {
  expect(ok(["-o", "./out"]).out).toBe("./out");
  expect(ok(["--out", "/tmp/a b/ログイン"]).out).toBe("/tmp/a b/ログイン");
  expect(ok(["-o", "out/"]).out).toBe("out/");
  expect(ok(["-o", ".."]).out).toBe("..");
});

it.each([
  [["-o"], "-o needs a folder"],
  [["--out"], "--out needs a folder"],
  [["-o", ""], "-o needs a folder"],
  [["-o", "  "], "-o needs a folder"],
  [["-o", "a\u0000b"], "-o must not have a control character"],
  [["--out", "out/\nx"], "--out must not have a control character"],
])("rejects %j with %s", (argv, text) => {
  expect(message(argv)).toBe(text);
});

it.each([["out/login.png"], ["login.SVG"]])("tells that -o %j is a file name", (folder) => {
  expect(outFolderProblem(folder)).toMatch(/^takes a folder, not a file/);
  expect(message(["-o", folder])).toMatch(
    /^-o takes a folder, not a file: the file name comes from --title/,
  );
});

it("reads --timeout, -h", () => {
  expect(ok(["--timeout", "5"])).toMatchObject({ timeoutSec: 5 });
  expect(ok(["-h"]).help).toBe(true);
  expect(ok(["--help"]).help).toBe(true);
});

it.each([
  [["--timeout"]],
  [["--timeout", "abc"]],
  [["--timeout", "0"]],
  [["--timeout", "86401"]],
  [["--timeout", "-3"]],
  [["--port"]],
  [["--port", "0"]],
  [["--port", "70000"]],
  [["--port", "x"]],
  [["nope"]],
])("rejects %j", (argv) => {
  expect(parseArgs(argv).ok).toBe(false);
});

it("reads --port", () => {
  expect(ok(["--port", "8080"]).port).toBe(8080);
});

it("reads --background with --title and --open", () => {
  expect(ok(["--open", "--background", "shot.png", "--title", "fix this"])).toMatchObject({
    background: "shot.png",
    open: true,
    title: "fix this",
  });
});

it.each([
  [["--background"], "--background needs a file"],
  [["--background", ""], "--background needs a file"],
  [
    ["--background", "a.png", "--size", "800x600"],
    "--size and --background cannot be used together: the drawing gets the picture's size",
  ],
  [
    ["--size", "800x600", "--background", "a.png"],
    "--size and --background cannot be used together: the drawing gets the picture's size",
  ],
])("rejects %j with %s", (argv, text) => {
  expect(message(argv)).toBe(text);
});

it("reads --format", () => {
  expect(ok(["--format", "png"]).format).toBe("png");
  expect(ok(["--format", "svg"]).format).toBe("svg");
  expect(ok(["--format", "both"]).format).toBe("both");
});

it.each([[["--format"]], [["--format", "jpg"]], [["--format", "PNG"]], [["--format", ""]]])(
  "rejects %j",
  (argv) => {
    expect(message(argv)).toBe("--format must be png, svg or both");
  },
);

it("reads --size", () => {
  expect(ok(["--size", "800x600"]).size).toEqual({ width: 800, height: 600 });
  expect(ok(["--size", "100x4000"]).size).toEqual({ width: 100, height: 4000 });
});

it.each([
  [["--size"]],
  [["--size", "800"]],
  [["--size", "800*600"]],
  [["--size", "800X600"]],
  [["--size", "800x"]],
  [["--size", "99x600"]],
  [["--size", "800x4001"]],
  [["--size", "0x0"]],
  [["--size", "-800x600"]],
  [["--size", "800.5x600"]],
])("rejects %j", (argv) => {
  expect(message(argv)).toMatch(/^--size must be <width>x<height>/);
});

it.each(Object.keys(REMOVED))("tells how to move on from the removed %s", (option) => {
  const result = parseArgs([option, "x"]);
  expect(result).toEqual({ ok: false, message: REMOVED[option] });
  expect(message([option])).toContain(`${option} was removed`);
});

it("points each removed option to what replaced it", () => {
  for (const option of ["--description", "--message", "--name"]) {
    expect(message([option, "login"])).toContain("use --title <text>");
  }
  expect(message(["--save", "out/login"])).toContain("-o ./out --title login");
  expect(message(["--image", "shot.png"])).toContain("use --background <file>");
  expect(message(["--colors", "#000"])).toContain("black, red, blue and green");
  expect(message(["--lan"])).toContain("always listens on the local network");
  expect(message(["--host", "10.0.0.2"])).toContain("first local network address");
});

it("lists no removed option in the usage", () => {
  for (const option of Object.keys(REMOVED)) expect(USAGE).not.toContain(`  ${option} `);
  expect(USAGE).not.toMatch(/--(description|message|save|image|colors)\b/);
});

it("reads --draft as the file of the draft, also with --background", () => {
  expect(ok(["--draft", "draft.json"]).draft).toBe("draft.json");
  expect(ok(["--draft", "d.json", "--background", "shot.png"])).toMatchObject({
    draft: "d.json",
    background: "shot.png",
  });
});

it.each([
  [["--draft"], "--draft needs a file"],
  [["--draft", ""], "--draft needs a file"],
])("rejects %j with %s", (argv, text) => {
  expect(message(argv)).toBe(text);
});
