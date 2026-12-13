import { mkdtemp, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { makePng, pngHeader } from "../testing/images.ts";
import { type CliIO, lanAddresses, main } from "./cli.ts";

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="960" viewBox="0 0 1280 960"><rect width="1280" height="960" fill="#fff"/><path d="M100 100L600 500" fill="none" stroke="#000" stroke-width="8"/></svg>';
const PNG = pngHeader(1280, 960).toString("base64");
const realLan = lanAddresses()[0];

function makeIO(extra: Partial<CliIO> = {}) {
  const err: string[] = [];
  let resolveUrl: (url: string) => void = () => {};
  const url = new Promise<string>((r) => {
    resolveUrl = r;
  });
  const io: CliIO = {
    stdout: () => {},
    stderr(t) {
      err.push(t);
      const m = /^url=(.+)$/m.exec(t);
      if (m) resolveUrl(m[1] as string);
    },
    loadHtml: async () => "<html>screen</html>",
    ...extra,
  };
  return { io, err, url };
}

function get(
  target: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(target, { headers }, (res) => {
      let body = "";
      res.on("data", (d) => {
        body += String(d);
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

const line = (err: string[], key: string) =>
  err
    .join("")
    .split("\n")
    .find((l) => l.startsWith(`${key}=`));

it("prints one url= with the network address, and a note about who can open it", async () => {
  const { io, err, url } = makeIO({ lanAddresses: () => ["10.1.2.3", "192.168.0.9"] });
  const done = main(["--timeout", "1"], io);
  const shown = new URL(await url);
  expect(await done).toBe(124);
  const text = err.join("");
  expect(shown.hostname).toBe("10.1.2.3");
  expect(shown.search).toMatch(/^\?t=[A-Za-z0-9_-]{22}$/);
  expect(text.match(/^url=/gm)).toHaveLength(1);
  expect(line(err, "lan-url")).toBeUndefined();
  expect(text).toContain("listens on the local network, without encryption");
  expect(text).toContain("Anyone on the same network who knows this URL");
  expect(text).not.toContain("--background");
});

it("with no network address it falls back to 127.0.0.1 only, with a note", async () => {
  const { io, err, url } = makeIO({ lanAddresses: () => [] });
  const done = main(["--timeout", "1"], io);
  const local = new URL(await url);
  expect(local.hostname).toBe("127.0.0.1");
  expect(await done).toBe(124);
  const text = err.join("");
  expect(line(err, "lan-url")).toBeUndefined();
  expect(text).toContain("no network address found");
  expect(text).not.toContain("Anyone on the same network");
});

it.skipIf(!realLan)(
  "listens on the network, guards by token and Host, and gives lanUrl to the PC screen only",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    const { io, url } = makeIO();
    const done = main(["-o", dir], io);
    const lan = new URL(await url);
    expect(lan.hostname).toBe(realLan);
    const local = new URL(`http://127.0.0.1:${lan.port}/${lan.search}`);

    expect((await get(`http://${realLan}:${lan.port}/`)).status).toBe(404);
    expect((await get(`http://${realLan}:${lan.port}/?t=bad`)).status).toBe(404);
    expect((await get(lan.href)).status).toBe(200);
    expect((await get(local.href)).status).toBe(200);
    expect((await get(lan.href, { host: `evil.example:${lan.port}` })).status).toBe(403);
    expect((await get(lan.href, { host: `10.9.9.9:${lan.port}` })).status).toBe(403);

    const pc = JSON.parse((await get(`${local.origin}/config${local.search}`)).body);
    expect(pc.lanUrl).toBe(lan.href);
    const phone = JSON.parse((await get(`${lan.origin}/config${lan.search}`)).body);
    expect(phone.lanUrl).toBeUndefined();

    const res = await fetch(`${lan.origin}/done${lan.search}`, {
      method: "POST",
      body: JSON.stringify({ svg: SVG, png: PNG }),
    });
    expect(res.status).toBe(200);
    expect(await done).toBe(0);
  },
);

it.skipIf(!realLan)(
  "the picture of --background is served over the network only with the token, and the note says so",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-test-"));
    await writeFile(
      join(dir, "shot.png"),
      makePng(40, 30, () => [10, 20, 30, 255]),
    );
    const { io, err, url } = makeIO();
    const done = main(["--background", join(dir, "shot.png"), "-o", join(dir, "out")], io);
    const lan = new URL(await url);
    expect(lan.hostname).toBe(realLan);
    expect(err.join("")).toContain("the picture from --background is served to that URL as well");

    expect((await get(`${lan.origin}/image`)).status).toBe(404);
    expect((await get(`${lan.origin}/image?t=bad`)).status).toBe(404);
    expect((await get(`${lan.origin}/image${lan.search}`, { host: "evil.example" })).status).toBe(
      403,
    );
    expect((await get(`${lan.origin}/image${lan.search}`)).status).toBe(200);

    const marks =
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30" viewBox="0 0 40 30"><path d="M0 10L40 10" fill="none" stroke="#c81e1e" stroke-width="2"/></svg>';
    const res = await fetch(`${lan.origin}/done${lan.search}`, {
      method: "POST",
      body: JSON.stringify({ svg: marks, png: pngHeader(40, 30).toString("base64") }),
    });
    expect(res.status).toBe(200);
    expect(await done).toBe(0);
  },
);

it("--port picks the port", async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await new Promise((r) => probe.once("listening", r));
  const free = (probe.address() as { port: number }).port;
  await new Promise((r) => probe.close(r));
  const { io, url } = makeIO();
  const done = main(["--port", String(free), "--timeout", "1"], io);
  expect(new URL(await url).port).toBe(String(free));
  expect(await done).toBe(124);
});
