import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodePng,
  exifOrientation,
  jpegHeader,
  makePng,
  pattern,
  pixelOf,
  pngHeader,
} from "../testing/images.ts";
import { type CliIO, main } from "./cli.ts";
import { MAX_BODY_BYTES, USAGE } from "./options.ts";

const root = new URL("..", import.meta.url).pathname;
const AT = new Date(2026, 11, 7, 1, 2, 3);
const NAME = "20261207-010203-drawing";
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="960" viewBox="0 0 1280 960"><rect width="1280" height="960" fill="#fff"/><path d="M100 100L600 500" fill="none" stroke="#000" stroke-width="8"/></svg>';
const PNG = pngHeader(1280, 960);

function makeIO(extra: Partial<CliIO> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  let resolveUrl: (url: string) => void = () => {};
  const url = new Promise<string>((r) => {
    resolveUrl = r;
  });
  const io: CliIO = {
    stdout: (t) => void out.push(t),
    stderr(t) {
      err.push(t);
      const m = /^url=(.+)$/m.exec(t);
      if (m) resolveUrl(m[1] as string);
    },
    loadHtml: async () => "<html>screen</html>",
    lanAddresses: () => [],
    now: () => AT,
    ...extra,
  };
  return { io, out, err, url };
}

const post = (url: string, svg = SVG, png: Buffer | undefined = PNG) => {
  const u = new URL(url);
  return fetch(`${u.origin}/done${u.search}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(png === undefined ? { svg } : { svg, png: png.toString("base64") }),
  });
};

it("receives an SVG, writes the png only by default, prints key=value lines only", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
  const { io, out, url } = makeIO();
  const done = main(["-o", dir], io);
  const res = await post(await url);
  expect(res.status).toBe(200);
  expect(await done).toBe(0);

  const lines = out.join("").trimEnd().split("\n");
  expect(lines).toEqual([`png=${join(dir, `${NAME}.png`)}`, "strokes=1"]);
  for (const line of lines) expect(line).toMatch(/^[a-z]+=\S+$/);
  const png = readFileSync(join(dir, `${NAME}.png`));
  expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  expect(existsSync(join(dir, `${NAME}.svg`))).toBe(false);
});

describe("--format, -o and --title", () => {
  const run = async (argv: string[], extra: Partial<CliIO> = {}) => {
    const { io, out, url } = makeIO(extra);
    const done = main(argv, io);
    expect((await post(await url)).status).toBe(200);
    expect(await done).toBe(0);
    return out.join("");
  };

  it("--format both writes png and svg and prints png=, svg= and strokes=", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    const base = join(dir, NAME);
    expect(await run(["--format", "both", "-o", dir])).toBe(
      `png=${base}.png\nsvg=${base}.svg\nstrokes=1\n`,
    );
    expect([...readFileSync(`${base}.png`).subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    expect(readFileSync(`${base}.svg`, "utf8")).toBe(SVG);
  });

  it("--format svg writes the svg only and prints svg= and strokes=", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    const base = join(dir, NAME);
    expect(await run(["--format", "svg", "--out", dir])).toBe(`svg=${base}.svg\nstrokes=1\n`);
    expect(readFileSync(`${base}.svg`, "utf8")).toBe(SVG);
    expect(existsSync(`${base}.png`)).toBe(false);
  });

  it("--title names the files after the date and time, and -o makes the folders", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    const base = join(dir, "a", "b c", "20261207-010203-login");
    expect(await run(["--format", "both", "-o", join(dir, "a", "b c"), "--title", "login"])).toBe(
      `png=${base}.png\nsvg=${base}.svg\nstrokes=1\n`,
    );
    expect(existsSync(`${base}.png`)).toBe(true);
    expect(existsSync(`${base}.svg`)).toBe(true);
  });

  it("the file name is made safe, while the screen shows the title as it is", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    const title = "../ログイン 画面: v1.2?";
    const { io, out, url } = makeIO();
    const done = main(["-o", dir, "--title", title], io);
    const full = await url;
    const u = new URL(full);
    const config = await (await fetch(`${u.origin}/config${u.search}`)).json();
    expect(config.message).toBe(title);
    await post(full);
    expect(await done).toBe(0);
    expect(out.join("")).toBe(
      `png=${join(dir, "20261207-010203-ログイン-画面-v1.2.png")}\nstrokes=1\n`,
    );
  });

  it("writes to the current folder by default, and the printed path is absolute", async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "rakugaki-test-")));
    const before = process.cwd();
    process.chdir(dir);
    try {
      expect(await run([])).toBe(`png=${join(dir, `${NAME}.png`)}\nstrokes=1\n`);
      expect(await run(["-o", "shots", "--title", "login"])).toBe(
        `png=${join(dir, "shots", "20261207-010203-login.png")}\nstrokes=1\n`,
      );
    } finally {
      process.chdir(before);
    }
  });

  it("never replaces a file: it adds -2, -3, ..., the same number for the png and the svg", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    await writeFile(join(dir, `${NAME}.png`), "earlier");
    await writeFile(join(dir, `${NAME}-2.svg`), "earlier");
    const base = join(dir, NAME);
    expect(await run(["--format", "both", "-o", dir])).toBe(
      `png=${base}-3.png\nsvg=${base}-3.svg\nstrokes=1\n`,
    );
    expect(await run(["-o", dir])).toBe(`png=${base}-4.png\nstrokes=1\n`);
    expect(await run(["--format", "svg", "-o", dir])).toBe(`svg=${base}-5.svg\nstrokes=1\n`);
    expect(readFileSync(`${base}.png`, "utf8")).toBe("earlier");
    expect(existsSync(`${base}.svg`)).toBe(false);
    expect(existsSync(`${base}-2.png`)).toBe(false);
  });

  it("exits 2 before it starts when -o is a file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    await writeFile(join(dir, "file"), "");
    const { io, out, err } = makeIO();
    expect(await main(["-o", join(dir, "file")], io)).toBe(2);
    expect(out).toEqual([]);
    expect(err.join("")).toBe(`-o ${join(dir, "file")} is a file, not a folder\n`);
  });

  // root writes anywhere, so there is nothing to refuse
  it.skipIf(process.getuid?.() === 0).each([
    ["a read-only folder", (dir: string) => dir],
    ["a folder to be made in a read-only one", (dir: string) => join(dir, "new", "deeper")],
    ["a folder below a file", (dir: string) => join(dir, "file", "sub")],
  ])("exits 2 before it gives a URL when -o is %s", async (name, folder) => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    await writeFile(join(dir, "file"), "");
    if (!name.includes("below a file")) await chmod(dir, 0o500);
    const { io, out, err } = makeIO();
    try {
      expect(await main(["-o", folder(dir), "--timeout", "2"], io)).toBe(2);
    } finally {
      await chmod(dir, 0o700);
    }
    expect(out).toEqual([]);
    expect(err.join("")).toMatch(/^-o .+ cannot be written: .+\n$/);
    expect(err.join("")).not.toContain("url=");
  });

  it.each([
    [["-o", ""], "-o needs a folder"],
    [["--out"], "--out needs a folder"],
    [["-o", "out/login.png"], "-o takes a folder, not a file"],
    [["--title", " "], "--title needs some text"],
    [["--format", "jpg"], "--format must be png, svg or both"],
    [["--description", "x"], "--description was removed: use --title <text>"],
    [["--message", "x"], "--message was removed: use --title <text>"],
    [["--name", "login"], "--name was removed: use --title <text>"],
    [["--save", "out/login"], "--save was removed: use -o <folder>"],
    [["--image", "shot.png"], "--image was removed: use --background <file>"],
    [["--colors", "#000"], "--colors was removed"],
    [["--lan"], "--lan was removed"],
    [["--host", "10.0.0.2"], "--host was removed"],
  ])("%j exits 2 with a message that starts with %s", async (argv, start) => {
    const { io, out, err } = makeIO();
    expect(await main(argv, io)).toBe(2);
    expect(out).toEqual([]);
    expect(err.join("").startsWith(start)).toBe(true);
    expect(err.join("")).toContain(USAGE);
  });
});

describe("--title and --size", () => {
  const config = async (full: string) => {
    const u = new URL(full);
    const { timeLeftMs, ...rest } = await (await fetch(`${u.origin}/config${u.search}`)).json();
    expect(timeLeftMs).toBeGreaterThan(0);
    return rest;
  };

  it("--title goes to the screen as the request", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    const { io, url } = makeIO();
    const done = main(["--title", "Draw the login", "-o", dir], io);
    const full = await url;
    expect(await config(full)).toEqual({ message: "Draw the login" });
    await post(full);
    expect(await done).toBe(0);
  });

  it("--size sets the size of the screen and only a drawing of that size is accepted", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    const { io, url } = makeIO();
    const done = main(["--size", "640x480", "-o", dir], io);
    const full = await url;
    expect(await config(full)).toEqual({ width: 640, height: 480 });
    expect((await post(full)).status).toBe(400);
    const small =
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><path d="M10 10L600 400" fill="none" stroke="#000" stroke-width="4"/></svg>';
    expect((await post(full, small)).status).toBe(400);
    expect((await post(full, small, pngHeader(640, 480))).status).toBe(200);
    expect(await done).toBe(0);
    expect(existsSync(join(dir, `${NAME}.png`))).toBe(true);
  });

  it("--size larger than the default works too", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    const { io, url } = makeIO();
    const done = main(["--size", "2000x1000", "-o", dir], io);
    const full = await url;
    expect(await config(full)).toEqual({ width: 2000, height: 1000 });
    const big =
      '<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="1000" viewBox="0 0 2000 1000"><path d="M10 10L1900 900" fill="none" stroke="#000" stroke-width="4"/></svg>';
    expect((await post(full, big, pngHeader(2000, 1000))).status).toBe(200);
    expect(await done).toBe(0);
  });
});

it("guards the real server", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
  const { io, url } = makeIO();
  const done = main(["-o", dir], io);
  const full = await url;
  const u = new URL(full);

  expect((await fetch(`${u.origin}/`)).status).toBe(404);
  expect((await fetch(`${u.origin}/?t=bad`)).status).toBe(404);
  expect((await fetch(full)).status).toBe(200);
  expect((await post(`${u.origin}/?t=bad`)).status).toBe(403);
  const forged = await fetch(`${u.origin}/done${u.search}`, {
    method: "POST",
    headers: { origin: "http://evil.example" },
    body: JSON.stringify({ svg: SVG }),
  });
  expect(forged.status).toBe(403);
  const big = await fetch(`${u.origin}/done${u.search}`, {
    method: "POST",
    body: JSON.stringify({ svg: "x".repeat(6 * 1024 * 1024) }),
  });
  expect(big.status).toBe(413);
  expect(existsSync(join(dir, `${NAME}.png`))).toBe(false);

  expect((await post(full)).status).toBe(200);
  expect(await done).toBe(0);
});

it("a second POST gets 409", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
  const { io, url } = makeIO();
  const done = main(["-o", dir], io);
  const full = await url;
  const [a, b] = await Promise.all([post(full), post(full)]);
  expect([a.status, b.status].sort()).toEqual([200, 409]);
  expect(await done).toBe(0);
});

it("tells the screen how long is left before the timeout", async () => {
  const { io, url } = makeIO();
  const done = main(["--timeout", "60"], io);
  const u = new URL(await url);
  const { timeLeftMs } = await (await fetch(`${u.origin}/config${u.search}`)).json();
  expect(timeLeftMs).toBeGreaterThan(55_000);
  expect(timeLeftMs).toBeLessThanOrEqual(60_000);
  await fetch(`${u.origin}/cancel${u.search}`, { method: "POST" });
  expect(await done).toBe(3);
});

it("exits 124 on timeout", async () => {
  const { io, err } = makeIO();
  expect(await main(["--timeout", "1"], io)).toBe(124);
  expect(err.join("")).toContain("nothing was sent");
});

describe("a drawing in progress that the page left with the command", () => {
  const WAITED = "Waited 1 seconds; nothing was sent\n";

  async function session(...argv: string[]) {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-unsent-"));
    const { io, out, err, url } = makeIO();
    const exit = main(["-o", dir, ...argv], io);
    const href = await url;
    const u = new URL(href);
    const send = async (path: string, body: unknown) => {
      const res = await fetch(`${u.origin}${path}${u.search}`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
    };
    return {
      dir,
      url: href,
      exit,
      leave: (png: Buffer) => send("/unsent", { png: png.toString("base64") }),
      takeBack: () => send("/unsent", {}),
      cancel: () => send("/cancel", {}),
      stdout: () => out.join(""),
      stderr: () => err.join(""),
    };
  }

  it("is saved at the timeout, the last one only, with nothing on standard output", async () => {
    const s = await session("--timeout", "1", "--title", "login", "--format", "svg");
    await s.leave(pngHeader(10, 10));
    await s.leave(PNG);
    expect(await s.exit).toBe(124);
    expect(s.stdout()).toBe("");
    const name = "20261207-010203-login-snapshot.png";
    expect(s.stderr()).toContain(
      `${WAITED}The drawing as the page last had it was saved (the user did not press Done):\nsnapshot=${join(s.dir, name)}\n`,
    );
    expect(await readdir(s.dir)).toEqual([name]);
    expect(readFileSync(join(s.dir, name)).equals(PNG)).toBe(true);
  });

  it("is not there at the timeout when the page left none, or took it back", async () => {
    const none = await session("--timeout", "1");
    const back = await session("--timeout", "1");
    await back.leave(PNG);
    await back.takeBack();
    expect([await none.exit, await back.exit]).toEqual([124, 124]);
    expect(none.stderr().endsWith(WAITED)).toBe(true);
    expect(back.stderr().endsWith(WAITED)).toBe(true);
    expect([await readdir(none.dir), await readdir(back.dir)]).toEqual([[], []]);
  });

  it("is dropped on Cancel and on Done", async () => {
    const cancelled = await session();
    await cancelled.leave(PNG);
    await cancelled.cancel();
    expect(await cancelled.exit).toBe(3);
    expect(await readdir(cancelled.dir)).toEqual([]);

    const done = await session();
    await done.leave(PNG);
    await post(done.url);
    expect(await done.exit).toBe(0);
    expect(await readdir(done.dir)).toEqual([`${NAME}.png`]);
  });

  it("exits 124 and says why when it cannot be saved", async () => {
    const s = await session("--timeout", "1");
    await s.leave(PNG);
    await rm(s.dir, { recursive: true });
    await writeFile(s.dir, "");
    expect(await s.exit).toBe(124);
    expect(s.stdout()).toBe("");
    expect(s.stderr()).toMatch(
      /nothing was sent\nCould not save the drawing as the page last had it \(.+\)\n$/,
    );
    expect(s.stderr()).not.toContain("snapshot=");
  });
});

it("exits 130 when interrupted", async () => {
  let fire: () => void = () => {};
  const { io, url } = makeIO({
    onInterrupt(listener) {
      fire = listener;
      return () => {};
    },
  });
  const done = main([], io);
  await url;
  fire();
  expect(await done).toBe(130);
});

it("--open passes the URL and nothing else to the opener", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
  const calls: unknown[][] = [];
  const { io, url } = makeIO({
    openUrl: async (...args: unknown[]) => {
      calls.push(args);
    },
  });
  const done = main(["--open", "--title", "<script>x</script>", "-o", dir], io);
  const full = await url;
  expect(calls).toEqual([[full]]);
  expect(full).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?t=[A-Za-z0-9_-]+$/);
  await post(full);
  expect(await done).toBe(0);
});

it("--open does not fail when the browser cannot be opened", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
  const { io, url, err } = makeIO({
    openUrl: () => Promise.reject(new Error("no browser")),
  });
  const done = main(["--open", "-o", dir], io);
  const full = await url;
  await post(full);
  expect(await done).toBe(0);
  const lines = err
    .join("")
    .split("\n")
    .filter((l) => l.startsWith("Could not open"));
  expect(lines).toHaveLength(1);
});

it("without --open nothing is opened", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
  let opened = 0;
  const { io, url } = makeIO({
    openUrl: async () => {
      opened++;
    },
  });
  const done = main(["-o", dir], io);
  await post(await url);
  expect(await done).toBe(0);
  expect(opened).toBe(0);
});

it("the exit code table in --help matches every code the CLI returns", async () => {
  const help = makeIO();
  await main(["--help"], help.io);
  const section = help.out.join("").split("Exit codes:\n")[1] ?? "";
  const documented = section
    .split("\n")
    .map((l) => /^ {2}(\d+) {2,}/.exec(l)?.[1])
    .filter((c): c is string => c !== undefined)
    .map(Number);
  expect(documented).toEqual([0, 1, 2, 3, 124, 130]);

  const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
  const run = async (argv: string[], act?: (url: string) => Promise<void>) => {
    const { io, url } = makeIO();
    const done = main(argv, io);
    if (act) await act(await url);
    return { code: await done };
  };
  const cancel = async (full: string) => {
    const u = new URL(full);
    await fetch(`${u.origin}/cancel${u.search}`, { method: "POST" });
  };
  const interrupt = async () => {
    let fire: () => void = () => {};
    const { io, url } = makeIO({
      onInterrupt(listener) {
        fire = listener;
        return () => {};
      },
    });
    const done = main([], io);
    await url;
    fire();
    return done;
  };

  const taken = join(dir, "taken");
  const actual = {
    0: (await run(["-o", dir], async (u) => void (await post(u)))).code,
    1: (
      await run(["-o", taken], async (u) => {
        await writeFile(taken, "");
        await post(u);
      })
    ).code,
    2: (await run(["--nope"])).code,
    3: (await run([], cancel)).code,
    124: (await run(["--timeout", "1"])).code,
    130: await interrupt(),
  };
  expect(actual).toEqual({ 0: 0, 1: 1, 2: 2, 3: 3, 124: 124, 130: 130 });

  for (const argv of [
    ["--timeout", "0"],
    ["--timeout", "86401"],
    ["--port", "70000"],
    ["--title", "a".repeat(201)],
    ["--title"],
  ]) {
    expect((await run(argv)).code, argv.join(" ")).toBe(2);
  }
});

it("exits 2 on bad arguments, 0 on help", async () => {
  const a = makeIO();
  expect(await main(["--nope"], a.io)).toBe(2);
  expect(a.out).toEqual([]);
  const b = makeIO();
  expect(await main(["-h"], b.io)).toBe(0);
  expect(b.out.join("")).toContain("Usage: rakugaki [options]");
});

it.each([
  [["--nope"], "Unknown option: --nope"],
  [["draw"], "Unexpected argument: draw"],
  [["--timeout", "1", "extra"], "Unexpected argument: extra"],
  [["-v"], "Unknown option: -v"],
  [["--version"], "Unknown option: --version"],
])("%j exits 2 with %s and the usage on stderr", async (argv, message) => {
  const { io, out, err } = makeIO();
  expect(await main(argv, io)).toBe(2);
  expect(out).toEqual([]);
  expect(err.join("")).toBe(`${message}\n\n${USAGE}`);
});

it("exits 1 when the output folder cannot be written any more at Done", async () => {
  const folder = join(await mkdtemp(join(tmpdir(), "rakugaki-test-")), "out");
  const { io, url, err } = makeIO();
  const done = main(["-o", folder], io);
  const address = await url;
  await writeFile(folder, "");
  const res = await post(address);
  expect(res.status).toBe(500);
  expect(await done).toBe(1);
  expect(err.join("")).toContain("Failed");
});

describe("--background", () => {
  it.each([
    [
      ["--background", "a.png", "--size", "800x600"],
      "--size and --background cannot be used together: the drawing gets the picture's size",
    ],
    [["--background"], "--background needs a file"],
  ])("%j exits 2 with %s and the usage", async (argv, message) => {
    const { io, out, err } = makeIO();
    expect(await main(argv, io)).toBe(2);
    expect(out).toEqual([]);
    expect(err.join("")).toBe(`${message}\n\n${USAGE}`);
  });

  it.each([
    ["missing.png", undefined, /^Cannot read --background: .*ENOENT/],
    [
      "a.webp",
      Buffer.from("RIFF\x24\0\0\0WEBPVP8 ", "binary"),
      /^--background must be a PNG or JPEG file$/,
    ],
    [
      "a.gif",
      Buffer.from("GIF89a\x10\0\x10\0\0\0\0", "binary"),
      /^--background must be a PNG or JPEG file$/,
    ],
    ["wide.png", pngHeader(16_385, 10), /^--background is too large \(16385x10, /],
    ["many.png", pngHeader(8001, 5000), /^--background is too large \(8001x5000, /],
    [
      "big.png",
      Buffer.concat([pngHeader(100, 100), Buffer.alloc(20 * 1024 * 1024)]),
      /^--background is too large \(100x100, 20\.0 MB; /,
    ],
    [
      "turned.jpg",
      jpegHeader(1440, 900, { before: [exifOrientation(6)] }),
      /^--background has a rotated JPEG; save it upright as a PNG first$/,
    ],
  ])("%s exits 2 with one line and no usage", async (name, bytes, line) => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    if (bytes) await writeFile(join(dir, name), bytes);
    const { io, out, err } = makeIO();
    expect(await main(["--background", join(dir, name)], io)).toBe(2);
    expect(out).toEqual([]);
    const text = err.join("");
    expect(text.endsWith("\n")).toBe(true);
    expect(text.trimEnd().split("\n")).toHaveLength(1);
    expect(text.trimEnd()).toMatch(line);
  });

  it("serves the image, takes a drawing and validated PNG of its size, and saves both", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    const source = makePng(300, 200, pattern);
    await writeFile(join(dir, "shot.png"), source);
    const out = join(dir, "out");
    const { io, out: stdout, url } = makeIO();
    const done = main(["--background", join(dir, "shot.png"), "--format", "both", "-o", out], io);
    const full = await url;
    const u = new URL(full);
    expect(u.hostname).toBe("127.0.0.1");

    const image = await fetch(`${u.origin}/image${u.search}`);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await image.arrayBuffer()).equals(source)).toBe(true);
    const { timeLeftMs: _, ...config } = await (
      await fetch(`${u.origin}/config${u.search}`)
    ).json();
    expect(config).toEqual({
      width: 300,
      height: 200,
      image: { width: 300, height: 200, type: "image/png" },
    });

    expect((await post(full)).status).toBe(400);
    const marks =
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200"><path d="M0 100L300 100" fill="none" stroke="#c81e1e" stroke-width="6"/></svg>';
    expect((await post(full, marks)).status).toBe(400);
    const composed = makePng(300, 200, (x, y) =>
      y >= 97 && y <= 103 ? [0xc8, 0x1e, 0x1e, 255] : pattern(x, y),
    );
    expect((await post(full, marks, composed)).status).toBe(200);
    expect(await done).toBe(0);
    expect(stdout.join("")).toBe(
      `png=${join(out, `${NAME}.png`)}\nsvg=${join(out, `${NAME}.svg`)}\nstrokes=1\n`,
    );
    expect(readFileSync(join(out, `${NAME}.svg`), "utf8")).toBe(marks);

    const png = decodePng(readFileSync(join(out, `${NAME}.png`)));
    const original = decodePng(source);
    expect([png.width, png.height]).toEqual([300, 200]);
    expect(pixelOf(png, 150, 100)).toEqual([0xc8, 0x1e, 0x1e, 255]);
    for (const [x, y] of [
      [0, 0],
      [299, 0],
      [17, 50],
      [123, 150],
      [299, 199],
    ] as const) {
      expect(pixelOf(png, x, y), `${x},${y}`).toEqual(pixelOf(original, x, y));
    }
  });
});

describe("--draft", () => {
  const DRAFT = { add: [{ rect: { x: 100, y: 100, width: 300, height: 80 } }] };

  it("sends the draft to the screen through /config, as it was in the file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    await writeFile(join(dir, "draft.json"), JSON.stringify(DRAFT));
    const { io, url } = makeIO();
    const done = main(["--draft", join(dir, "draft.json"), "-o", dir], io);
    const u = new URL(await url);
    const config = await (await fetch(`${u.origin}/config${u.search}`)).json();
    expect(config.draft).toEqual(DRAFT);
    await post(u.href);
    expect(await done).toBe(0);
  });

  it("sends no draft without --draft", async () => {
    const { io, url } = makeIO();
    const done = main(["-o", await mkdtemp(join(tmpdir(), "rakugaki-test-"))], io);
    const u = new URL(await url);
    const config = await (await fetch(`${u.origin}/config${u.search}`)).json();
    expect(config).not.toHaveProperty("draft");
    await post(u.href);
    expect(await done).toBe(0);
  });

  it.each([
    ["missing.json", undefined, /^Cannot read --draft: .*ENOENT/],
    ["broken.json", '{"add": [', /^--draft is not JSON: /],
    ["list.json", "[1, 2]", /^--draft must be a JSON object: the input of path2draw_edit_shapes$/],
    ["null.json", "null", /^--draft must be a JSON object: the input of path2draw_edit_shapes$/],
    [
      "big.json",
      JSON.stringify({ add: [], pad: "x".repeat(MAX_BODY_BYTES) }),
      new RegExp(`^--draft is too large \\(\\d+ bytes; up to ${MAX_BODY_BYTES} bytes\\)$`),
    ],
  ])("%s exits 2 with one line and no usage, before it listens", async (name, content, line) => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    if (content !== undefined) await writeFile(join(dir, name), content);
    const { io, out, err } = makeIO();
    expect(await main(["--draft", join(dir, name)], io)).toBe(2);
    expect(out).toEqual([]);
    const text = err.join("");
    expect(text).not.toContain("url=");
    expect(text.endsWith("\n")).toBe(true);
    expect(text.trimEnd().split("\n")).toHaveLength(1);
    expect(text.trimEnd()).toMatch(line);
  });

  it("exits 2 when --draft is a folder", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    const { io, err } = makeIO();
    expect(await main(["--draft", dir], io)).toBe(2);
    expect(err.join("")).toMatch(/^Cannot read --draft: /);
  });
});

describe("rakugaki call", () => {
  async function session(...argv: string[]) {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-call-"));
    const { io, url } = makeIO();
    const exit = main(["-o", dir, ...argv], io);
    const u = new URL(await url);
    const api = (path: string, extra = "") => `${u.origin}${path}${u.search}${extra}`;
    const page = {
      async next(id = "p") {
        const res = await fetch(api("/agent/next", `&page=${id}`));
        return (await res.json()) as {
          call?: { id: string; tool?: string; input?: unknown; list?: true };
        };
      },
      async reply(id: string, result: unknown, pageId = "p") {
        const res = await fetch(api("/agent/result", `&page=${pageId}`), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id, result }),
        });
        expect(res.status).toBe(200);
      },
      cancel: () => fetch(api("/cancel"), { method: "POST" }),
    };
    return { dir, url: u.href, exit, page };
  }

  async function run(argv: string[], stdin?: string) {
    const { io, out, err } = makeIO(stdin === undefined ? {} : { readStdin: async () => stdin });
    const code = await main(["call", ...argv], io);
    return { code, stdout: out.join(""), stderr: err.join("") };
  }

  it("rakugaki_snapshot writes the PNG of the page and prints its path as JSON", async () => {
    const s = await session("--title", "login");
    const call = run([s.url, "rakugaki_snapshot"]);
    const given = await s.page.next();
    expect(given.call).toMatchObject({ tool: "rakugaki_snapshot", input: {} });
    await s.page.reply(given.call?.id as string, {
      png: PNG.toString("base64"),
    });
    const { code, stdout } = await call;
    expect(code).toBe(0);
    const path = join(s.dir, "20261207-010203-login-snapshot.png");
    expect(stdout).toBe(`${JSON.stringify({ png: path })}\n`);
    expect(readFileSync(path).equals(PNG)).toBe(true);
    await s.page.cancel();
    expect(await s.exit).toBe(3);
  });

  it("prints the error of a tool with exit code 0, and reads the input from stdin with -", async () => {
    const s = await session();
    const call = run([s.url, "path2draw_edit_shapes", "-"], '{"add":[{"d":"M0 0L9 9"}]}');
    const given = await s.page.next();
    expect(given.call).toMatchObject({
      tool: "path2draw_edit_shapes",
      input: { add: [{ d: "M0 0L9 9" }] },
    });
    await s.page.reply(given.call?.id as string, { error: "no such tool" });
    expect(await call).toMatchObject({ code: 0, stdout: '{"error":"no such tool"}\n' });
    await s.page.cancel();
    await s.exit;
  });

  it("--list prints the tools the page has", async () => {
    const s = await session();
    const call = run([s.url, "--list"]);
    const given = await s.page.next();
    expect(given.call?.list).toBe(true);
    const tools = { tools: [{ name: "rakugaki_snapshot", description: "d", inputSchema: {} }] };
    await s.page.reply(given.call?.id as string, tools);
    expect(await call).toMatchObject({ code: 0, stdout: `${JSON.stringify(tools)}\n` });
    await s.page.cancel();
    await s.exit;
  });

  it("exits 3 when the drawing session ends before the page runs the call, or has ended", async () => {
    const s = await session();
    const call = run([s.url, "rakugaki_snapshot"]);
    await new Promise((r) => setTimeout(r, 50));
    await s.page.cancel();
    expect((await call).code).toBe(3);
    await s.exit;
    const after = await run([s.url, "rakugaki_snapshot"]);
    expect(after.code).toBe(3);
    expect(after.stderr).toMatch(/ended/);
  });

  it("exits 1 when the server refuses the call", async () => {
    const s = await session();
    const wrong = new URL(s.url);
    wrong.searchParams.set("t", "wrong-token");
    const { code, stderr } = await run([wrong.href, "rakugaki_snapshot"]);
    expect(code).toBe(1);
    expect(stderr).toMatch(/403/);
    await s.page.cancel();
    await s.exit;
  });

  it.each([
    [[], "needs the url"],
    [["http://127.0.0.1:5000/?t=abc"], "needs a tool"],
    [["https://example.com/", "x"], "not a rakugaki URL"],
    [["http://127.0.0.1:5000/", "x"], "not a rakugaki URL"],
    [["http://127.0.0.1/?t=abc", "x"], "not a rakugaki URL"],
    [["http://127.0.0.1:5000/?t=abc", "x", "{not json"], "not JSON"],
    [["http://127.0.0.1:5000/?t=abc", "x", "[1]"], "a JSON object"],
    [["http://127.0.0.1:5000/?t=abc", "x", "{}", "extra"], "Unexpected argument"],
    [["http://127.0.0.1:5000/?t=abc", "--nope"], "Unknown option"],
    [["http://127.0.0.1:5000/?t=abc", "bad name"], "not a tool name"],
  ])("exits 2 on bad arguments: %j", async (argv, message) => {
    const { code, stderr } = await run(argv);
    expect(code).toBe(2);
    expect(stderr).toContain(message);
  });

  it("exits 2 when stdin is not a JSON object", async () => {
    const { code } = await run(["http://127.0.0.1:5000/?t=abc", "x", "-"], "nope");
    expect(code).toBe(2);
  });
});

it("the built CLI reads the input of rakugaki call from stdin with -", async () => {
  if (!existsSync(join(root, "dist/cli.mjs"))) throw new Error("run `bun run build` first");
  const child = spawn(
    process.execPath,
    [join(root, "bin/rakugaki"), "call", "http://127.0.0.1:5000/?t=abc", "x", "-"],
    { stdio: "pipe" },
  );
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += String(d);
  });
  child.stdin.end("[1]");
  const code = await new Promise<number | null>((r) => child.on("exit", r));
  expect(code).toBe(2);
  expect(stderr).toContain("the input must be a JSON object");
});

it("the built CLI exits 130 on a real SIGINT and prints no stdout", async () => {
  if (!existsSync(join(root, "dist/cli.mjs"))) throw new Error("run `bun run build` first");
  const child = spawn(process.execPath, [join(root, "bin/rakugaki")], { stdio: "pipe" });
  let stdout = "";
  child.stdout.on("data", (d) => {
    stdout += String(d);
  });
  await new Promise<void>((resolve) => {
    child.stderr.on("data", (d) => {
      if (String(d).includes("url=")) resolve();
    });
  });
  child.kill("SIGINT");
  const code = await new Promise<number | null>((r) => child.on("exit", r));
  expect(code).toBe(130);
  expect(stdout).toBe("");
});
