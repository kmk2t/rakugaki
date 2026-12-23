import { describe, expect, it } from "vitest";
import { pngHeader } from "../testing/images.ts";
import { createHandler, type HandlerOptions, newToken, type Req, tokenMatches } from "./handler.ts";
import { MAX_BODY_BYTES } from "./options.ts";
import { MAX_PNG_BYTES } from "./png.ts";

const TOKEN = "tok_123";
const HOST = "127.0.0.1:5000";
const svgOf = (width: number, height: number, viewBox = `0 0 ${width} ${height}`) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}"><path d="M0 0L9 9" fill="none" stroke="#000"/></svg>`;
const SVG = svgOf(1280, 960);
const PNG = pngHeader(1280, 960).toString("base64");

function setup(extra: Pick<HandlerOptions, "requirePng" | "size"> = {}) {
  const accepted: { svg: string; strokes: number; png?: Uint8Array }[] = [];
  const cancelled = { count: 0 };
  const unsent: (Uint8Array | undefined)[] = [];
  const handler = createHandler({
    token: TOKEN,
    html: "<html>screen</html>",
    allowedHosts: [HOST, "localhost:5000"],
    ...extra,
    async accept(svg, strokes, png) {
      accepted.push({ svg, strokes, png });
    },
    cancel() {
      cancelled.count++;
    },
    unsent: (png) => void unsent.push(png),
  });
  return { handler, accepted, cancelled, unsent };
}

const post = (over: Partial<Req> = {}, body: unknown = { svg: SVG, png: PNG }): Req => ({
  method: "POST",
  url: `/done?t=${TOKEN}`,
  headers: { host: HOST },
  body: new TextEncoder().encode(typeof body === "string" ? body : JSON.stringify(body)),
  ...over,
});

const get = (url: string, headers: Req["headers"] = { host: HOST }): Req => ({
  method: "GET",
  url,
  headers,
  body: new Uint8Array(),
});

describe("GET", () => {
  it("serves the screen and config with the token", async () => {
    const { handler } = setup();
    const page = await handler.handle(get(`/?t=${TOKEN}`));
    expect(page.status).toBe(200);
    expect(page.body).toBe("<html>screen</html>");
    expect(page.headers?.["cache-control"]).toBe("no-store");
    const config = await handler.handle(get(`/config?t=${TOKEN}`));
    expect(JSON.parse(String(config.body ?? ""))).toEqual({});
  });

  it("/config has the time left, never below 0", async () => {
    let left = 4_200;
    const handler = createHandler({
      token: TOKEN,
      html: "",
      allowedHosts: [HOST],
      timeLeftMs: () => left,
      async accept() {},
      cancel() {},
    });
    const timeLeft = async () =>
      JSON.parse(String((await handler.handle(get(`/config?t=${TOKEN}`))).body)).timeLeftMs;
    expect(await timeLeft()).toBe(4_200);
    left = -30;
    expect(await timeLeft()).toBe(0);
  });

  it.each(["/", "/?t=wrong", "/?t=", "/?t=tok_12", "/config", "/config?t=x"])(
    "404 without a valid token: %s",
    async (url) => {
      const { handler } = setup();
      expect((await handler.handle(get(url))).status).toBe(404);
    },
  );

  it("404 for an unknown path", async () => {
    const { handler } = setup();
    expect((await handler.handle(get(`/etc/passwd?t=${TOKEN}`))).status).toBe(404);
  });

  it("403 for a different Host (DNS rebinding)", async () => {
    const { handler } = setup();
    expect((await handler.handle(get(`/?t=${TOKEN}`, { host: "evil.example:5000" }))).status).toBe(
      403,
    );
    expect((await handler.handle(get(`/?t=${TOKEN}`, {}))).status).toBe(403);
    expect((await handler.handle(get(`/?t=${TOKEN}`, { host: "127.0.0.1:5001" }))).status).toBe(
      403,
    );
  });
});

describe("POST /done", () => {
  it.each([
    [960, 1280],
    [2000, 3000],
    [100, 100],
    [4000, 4000],
  ])("accepts matching SVG and PNG at %i×%i on an infinite canvas", async (width, height) => {
    const { handler } = setup();
    const body = { svg: svgOf(width, height), png: pngHeader(width, height).toString("base64") };
    expect((await handler.handle(post({}, body))).status).toBe(200);
  });

  it("accepts on an infinite canvas a 37×52 PNG and an SVG whose viewBox starts left of and above (0, 0)", async () => {
    const { handler, accepted } = setup();
    const svg = svgOf(37, 52, "-120.5 -16 37 52");
    const body = { svg, png: pngHeader(37, 52).toString("base64") };
    expect((await handler.handle(post({}, body))).status).toBe(200);
    expect(accepted).toMatchObject([{ svg, strokes: 1 }]);
  });

  it("accepts the 1×1 of an empty drawing on an infinite canvas", async () => {
    const { handler, accepted } = setup();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" viewBox="0 0 1 1"><rect width="1" height="1" fill="#fff"/></svg>';
    const body = { svg, png: pngHeader(1, 1).toString("base64") };
    expect((await handler.handle(post({}, body))).status).toBe(200);
    expect(accepted).toMatchObject([{ svg, strokes: 0 }]);
  });

  it("rejects on an infinite canvas a PNG over 4000 px on a side", async () => {
    const { handler, accepted } = setup();
    for (const [width, height] of [
      [4001, 300],
      [300, 4001],
    ] as const) {
      const body = { svg: SVG, png: pngHeader(width, height).toString("base64") };
      expect(await handler.handle(post({}, body))).toMatchObject({
        status: 400,
        body: "PNG size must be up to 4000 on each side",
      });
    }
    expect(accepted).toHaveLength(0);
  });

  it("rejects on an infinite canvas an SVG whose viewBox is not as wide as its width", async () => {
    const { handler } = setup();
    const res = await handler.handle(post({}, { svg: svgOf(1280, 960, "0 0 960 960"), png: PNG }));
    expect(res).toMatchObject({
      status: 400,
      body: "the viewBox must be as wide and as high as width and height",
    });
  });

  it("only accepts the configured size with --size", async () => {
    const size = { width: 800, height: 600 };
    const { handler } = setup({ size });
    const config = await handler.handle(get(`/config?t=${TOKEN}`));
    expect(JSON.parse(String(config.body))).toEqual(size);
    expect((await handler.handle(post())).status).toBe(400);
    const otherPng = { svg: svgOf(800, 600), png: pngHeader(37, 52).toString("base64") };
    expect(await handler.handle(post({}, otherPng))).toMatchObject({
      status: 400,
      body: "PNG size must be 800x600",
    });
    const fromElsewhere = { svg: svgOf(800, 600, "-1 0 800 600"), png: PNG };
    expect((await handler.handle(post({}, fromElsewhere))).status).toBe(400);
    const body = { svg: svgOf(800, 600), png: pngHeader(800, 600).toString("base64") };
    expect((await handler.handle(post({}, body))).status).toBe(200);
  });

  it("accepts a valid SVG and PNG once", async () => {
    const { handler, accepted } = setup();
    const res = await handler.handle(post());
    expect(res.status).toBe(200);
    expect(accepted).toHaveLength(1);
    expect(accepted[0]?.svg).toBe(SVG);
    expect(accepted[0]?.strokes).toBe(1);
    expect(Buffer.from(accepted[0]?.png as Uint8Array).equals(pngHeader(1280, 960))).toBe(true);
    const again = await handler.handle(post());
    expect(again.status).toBe(409);
    expect(accepted).toHaveLength(1);
  });

  it("accepts an Origin equal to the Host", async () => {
    const { handler } = setup();
    const res = await handler.handle(post({ headers: { host: HOST, origin: `http://${HOST}` } }));
    expect(res.status).toBe(200);
  });

  it("403 without a token or with a wrong token", async () => {
    const { handler, accepted } = setup();
    expect((await handler.handle(post({ url: "/done" }))).status).toBe(403);
    expect((await handler.handle(post({ url: "/done?t=nope" }))).status).toBe(403);
    expect(accepted).toHaveLength(0);
  });

  it("403 for another Origin", async () => {
    const { handler, accepted } = setup();
    for (const origin of ["http://evil.example", "https://127.0.0.1:5000", "null"]) {
      const res = await handler.handle(post({ headers: { host: HOST, origin } }));
      expect(res.status).toBe(403);
    }
    expect(accepted).toHaveLength(0);
  });

  it("403 for another Host", async () => {
    const { handler } = setup();
    expect((await handler.handle(post({ headers: { host: "evil:5000" } }))).status).toBe(403);
  });

  it("413 for a body over 5 MB", async () => {
    const { handler, accepted } = setup();
    const big = "x".repeat(MAX_BODY_BYTES + 1);
    expect((await handler.handle(post({}, big))).status).toBe(413);
    expect(accepted).toHaveLength(0);
  });

  it("400 for bad JSON, a missing svg, an invalid SVG, and a missing or invalid PNG without consuming the single chance", async () => {
    const { handler, accepted } = setup();
    expect((await handler.handle(post({}, "not json"))).status).toBe(400);
    expect((await handler.handle(post({}, {}))).status).toBe(400);
    expect((await handler.handle(post({}, { svg: 5, png: PNG }))).status).toBe(400);
    expect((await handler.handle(post({}, { svg: "<svg><script/></svg>", png: PNG }))).status).toBe(
      400,
    );
    expect((await handler.handle(post({}, { svg: SVG }))).status).toBe(400);
    expect((await handler.handle(post({}, { svg: SVG, png: 123 }))).status).toBe(400);
    expect((await handler.handle(post({}, { svg: SVG, png: "not-base64!!" }))).status).toBe(400);
    expect(
      (await handler.handle(post({}, { svg: SVG, png: Buffer.from("not png").toString("base64") })))
        .status,
    ).toBe(400);
    expect(
      (await handler.handle(post({}, { svg: SVG, png: pngHeader(4001, 480).toString("base64") })))
        .status,
    ).toBe(400);
    expect(accepted).toHaveLength(0);
    expect((await handler.handle(post())).status).toBe(200);
  });

  it("allows omitting png when requirePng is false", async () => {
    const { handler, accepted } = setup({ requirePng: false });
    expect((await handler.handle(post({}, { svg: SVG }))).status).toBe(200);
    expect(accepted).toEqual([{ svg: SVG, strokes: 1, png: undefined }]);
  });

  it("400 for invalid UTF-8", async () => {
    const { handler } = setup();
    const res = await handler.handle(post({ body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]) }));
    expect(res.status).toBe(400);
  });

  it("500 when saving fails", async () => {
    const handler = createHandler({
      token: TOKEN,
      html: "",
      allowedHosts: [HOST],
      cancel() {},
      accept: async () => {
        throw new Error("disk");
      },
    });
    expect((await handler.handle(post())).status).toBe(500);
  });

  it("404 for other methods and paths", async () => {
    const { handler } = setup();
    expect((await handler.handle(post({ method: "PUT" }))).status).toBe(404);
    expect((await handler.handle(post({ url: `/other?t=${TOKEN}` }))).status).toBe(404);
  });
});

describe("POST /cancel", () => {
  const cancel = (over: Partial<Req> = {}): Req => post({ url: `/cancel?t=${TOKEN}`, ...over }, {});

  it("calls cancel once and then refuses /done", async () => {
    const { handler, accepted, cancelled } = setup();
    expect((await handler.handle(cancel())).status).toBe(200);
    expect(cancelled.count).toBe(1);
    expect((await handler.handle(cancel())).status).toBe(409);
    expect((await handler.handle(post())).status).toBe(409);
    expect(accepted).toHaveLength(0);
  });

  it("checks the token and the Origin like /done", async () => {
    const { handler, cancelled } = setup();
    expect((await handler.handle(cancel({ url: "/cancel?t=wrong" }))).status).toBe(403);
    const evil = await handler.handle(
      cancel({ headers: { host: HOST, origin: "http://evil.example" } }),
    );
    expect(evil.status).toBe(403);
    expect(cancelled.count).toBe(0);
  });
});

describe("POST /unsent", () => {
  const leave = (body: unknown, over: Partial<Req> = {}): Req =>
    post({ url: `/unsent?t=${TOKEN}`, ...over }, body);

  it("takes the PNG of a drawing in progress, and {} takes it back", async () => {
    const { handler, accepted, unsent } = setup();
    const res = await handler.handle(leave({ png: PNG }));
    expect(res.status).toBe(200);
    expect(JSON.parse(String(res.body))).toEqual({ ok: true });
    expect((await handler.handle(leave({}))).status).toBe(200);
    expect(unsent).toEqual([new Uint8Array(pngHeader(1280, 960)), undefined]);
    expect(accepted).toHaveLength(0);
    expect((await handler.handle(post())).status).toBe(200);
  });

  it.each([
    ["not JSON", "{", "json"],
    ["not an object", [], "the body must be a JSON object"],
    ["a png that is not a string", { png: null }, "png must be a base64 string"],
    ["not base64", { png: "***" }, "invalid base64 png"],
    ["not a PNG", { png: Buffer.alloc(60).toString("base64") }, "not a PNG"],
    [
      "not the size of the paper",
      { png: pngHeader(960, 1280).toString("base64") },
      "PNG size must be 1280x960",
    ],
  ])("400 for %s", async (_, body, reason) => {
    const { handler, unsent } = setup({ size: { width: 1280, height: 960 } });
    expect(await handler.handle(leave(body))).toMatchObject({ status: 400, body: reason });
    expect(unsent).toEqual([]);
  });

  it("413 for a body over the limit", async () => {
    const { handler, unsent } = setup();
    const res = await handler.handle(leave({ png: "A".repeat(MAX_BODY_BYTES) }));
    expect(res.status).toBe(413);
    expect(unsent).toEqual([]);
  });

  it("refuses a wrong token, host or origin before the body is read", () => {
    const { handler } = setup();
    expect(handler.refuse(leave({}))).toBeUndefined();
    expect(handler.refuse(leave({}, { url: "/unsent?t=wrong" }))?.status).toBe(403);
    expect(handler.refuse(leave({}, { headers: { host: "evil.example:5000" } }))?.status).toBe(403);
    const headers = { host: HOST, origin: "http://evil.example" };
    expect(handler.refuse(leave({}, { headers }))?.status).toBe(403);
  });

  it.each(["/done", "/cancel"])("409 after %s", async (path) => {
    const { handler, unsent } = setup();
    expect((await handler.handle(post({ url: `${path}?t=${TOKEN}` }))).status).toBe(200);
    expect((await handler.handle(leave({ png: PNG }))).status).toBe(409);
    expect(unsent).toEqual([]);
  });
});

describe("--background", () => {
  const CSP =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'";
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

  function withImage(type: "image/png" | "image/jpeg" = "image/png") {
    const accepted: string[] = [];
    const handler = createHandler({
      token: TOKEN,
      html: "<html>screen</html>",
      allowedHosts: [HOST],
      image: { bytes, type, width: 1440, height: 900 },
      async accept(svg) {
        accepted.push(svg);
      },
      cancel() {},
    });
    return { handler, accepted };
  }

  it("413 when only the PNG is over the limit, without consuming the single chance", async () => {
    const { handler, accepted } = withImage();
    const svg = svgOf(1440, 900);
    const header = pngHeader(1440, 900);
    const big = Buffer.concat([header, Buffer.alloc(MAX_PNG_BYTES)]).toString("base64");
    expect((await handler.handle(post({}, { svg, png: big }))).status).toBe(413);
    expect(accepted).toHaveLength(0);
    const png = header.toString("base64");
    expect((await handler.handle(post({}, { svg, png }))).status).toBe(200);
  });

  it("serves the bytes of the image with the token", async () => {
    for (const type of ["image/png", "image/jpeg"] as const) {
      const { handler } = withImage(type);
      const res = await handler.handle(get(`/image?t=${TOKEN}`));
      expect(res.status).toBe(200);
      expect(res.body).toEqual(bytes);
      expect(res.headers).toMatchObject({
        "content-type": type,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
    }
  });

  it.each(["/image", "/image?t=wrong", "/image?t="])("404 without the token: %s", async (url) => {
    const { handler } = withImage();
    expect((await handler.handle(get(url))).status).toBe(404);
  });

  it("404 for /image without --background", async () => {
    const { handler } = setup();
    expect((await handler.handle(get(`/image?t=${TOKEN}`))).status).toBe(404);
  });

  it("/config has the size of the image", async () => {
    const { handler } = withImage();
    const config = await handler.handle(get(`/config?t=${TOKEN}`));
    expect(JSON.parse(String(config.body))).toEqual({
      width: 1440,
      height: 900,
      image: { width: 1440, height: 900, type: "image/png" },
    });
  });

  it("keeps the content security policy", async () => {
    for (const { handler } of [setup(), withImage()]) {
      const page = await handler.handle(get(`/?t=${TOKEN}`));
      expect(page.headers?.["content-security-policy"]).toBe(CSP);
    }
  });

  it("accepts a drawing of the size of the image only", async () => {
    const { handler, accepted } = withImage();
    const of = (w: number, h: number) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="M0 0L9 9" stroke="#c81e1e"/></svg>`;
    const okPng = pngHeader(1440, 900).toString("base64");
    expect((await handler.handle(post({}, { svg: of(1280, 960), png: okPng }))).status).toBe(400);
    expect((await handler.handle(post({}, { svg: of(1440, 901), png: okPng }))).status).toBe(400);
    expect(
      (
        await handler.handle(
          post({}, { svg: of(1440, 900), png: pngHeader(1280, 960).toString("base64") }),
        )
      ).status,
    ).toBe(400);
    expect(accepted).toHaveLength(0);
    expect((await handler.handle(post({}, { svg: of(1440, 900), png: okPng }))).status).toBe(200);
    expect(accepted).toEqual([of(1440, 900)]);
  });
});

describe("token", () => {
  it("is 16 random bytes in base64url", () => {
    const t = newToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(newToken()).not.toBe(t);
  });

  it("compares by value and never throws on length differences", () => {
    expect(tokenMatches("abc", "abc")).toBe(true);
    expect(tokenMatches("abd", "abc")).toBe(false);
    expect(tokenMatches("ab", "abc")).toBe(false);
    expect(tokenMatches("abcd", "abc")).toBe(false);
    expect(tokenMatches(null, "abc")).toBe(false);
  });
});

describe("agent relay", () => {
  const LAN = "192.168.1.20:5000";
  function setupAgent(extra: Partial<HandlerOptions> = {}) {
    const snapshots: Uint8Array[] = [];
    const handler = createHandler({
      token: TOKEN,
      html: "",
      allowedHosts: [HOST, "localhost:5000", LAN],
      agentPollWaitMs: 30,
      async snapshot(png) {
        snapshots.push(png);
        return `/out/snap-${snapshots.length}.png`;
      },
      async accept() {},
      cancel() {},
      ...extra,
    });
    return { handler, snapshots };
  }
  const json = (body: unknown) => new TextEncoder().encode(JSON.stringify(body));
  const call = (body: unknown, over: Partial<Req> = {}): Req => ({
    method: "POST",
    url: `/agent/call?t=${TOKEN}`,
    headers: { host: HOST },
    remoteAddress: "127.0.0.1",
    body: json(body),
    ...over,
  });
  const next = (page: string, host = LAN): Req => ({
    method: "GET",
    url: `/agent/next?t=${TOKEN}&page=${page}`,
    headers: { host },
    remoteAddress: "192.168.1.30",
    body: new Uint8Array(),
  });
  const result = (page: string, body: unknown): Req => ({
    method: "POST",
    url: `/agent/result?t=${TOKEN}&page=${page}`,
    headers: { host: LAN },
    remoteAddress: "192.168.1.30",
    body: json(body),
  });
  const bodyOf = (res: { body?: string | Uint8Array }) => JSON.parse(String(res.body));

  it("403 for /agent/call from a LAN Host, a LAN address or a page", async () => {
    const { handler } = setupAgent();
    const tool = { tool: "rakugaki_snapshot" };
    expect((await handler.handle(call(tool, { headers: { host: LAN } }))).status).toBe(403);
    expect((await handler.handle(call(tool, { remoteAddress: "192.168.1.30" }))).status).toBe(403);
    expect(
      (await handler.handle(call(tool, { headers: { host: HOST, origin: `http://${HOST}` } })))
        .status,
    ).toBe(403);
  });

  it("rejects the agent paths without the token", async () => {
    const { handler } = setupAgent();
    expect((await handler.handle(call({ tool: "x" }, { url: "/agent/call" }))).status).toBe(403);
    expect((await handler.handle(call({ tool: "x" }, { url: "/agent/call?t=bad" }))).status).toBe(
      403,
    );
    expect((await handler.handle({ ...next("a"), url: "/agent/next?page=a" })).status).toBe(404);
    expect((await handler.handle({ ...result("a", {}), url: "/agent/result?page=a" })).status).toBe(
      403,
    );
  });

  it("hands a queued call to the page opened last, and its result to the caller", async () => {
    const { handler } = setupAgent();
    const first = handler.handle(next("first"));
    const second = await handler.handle(next("second"));
    expect(bodyOf(second)).toEqual({ wait: true });
    expect(bodyOf(await first)).toEqual({ elsewhere: true });

    const caller = handler.handle(call({ tool: "path2draw_read_drawing", input: { a: 1 } }));
    const given = bodyOf(await handler.handle(next("second")));
    expect(given).toEqual({
      call: { id: expect.any(String), tool: "path2draw_read_drawing", input: { a: 1 } },
    });
    expect(bodyOf(await handler.handle(next("first")))).toEqual({ elsewhere: true });
    expect(
      (await handler.handle(result("first", { id: given.call.id, result: { no: 1 } }))).status,
    ).toBe(409);
    expect(
      (await handler.handle(result("second", { id: given.call.id, result: { shapes: [] } })))
        .status,
    ).toBe(200);
    const res = await caller;
    expect(res.status).toBe(200);
    expect(bodyOf(res)).toEqual({ shapes: [] });
  });

  it("keeps calls until a page polls, and gives them one at a time in order", async () => {
    const { handler } = setupAgent();
    const a = handler.handle(call({ tool: "one" }));
    const b = handler.handle(call({ tool: "two" }));
    const first = bodyOf(await handler.handle(next("p")));
    expect(first.call.tool).toBe("one");
    expect(bodyOf(await handler.handle(next("p"))).call).toEqual(first.call);
    await handler.handle(result("p", { id: first.call.id, result: 1 }));
    const second = bodyOf(await handler.handle(next("p")));
    expect(second.call.tool).toBe("two");
    await handler.handle(result("p", { id: second.call.id, result: { error: "no such tool" } }));
    expect(bodyOf(await a)).toBe(1);
    expect(bodyOf(await b)).toEqual({ error: "no such tool" });
  });

  it("asks the page for its list of tools", async () => {
    const { handler } = setupAgent();
    const caller = handler.handle(call({ list: true }));
    const given = bodyOf(await handler.handle(next("p")));
    expect(given).toEqual({ call: { id: expect.any(String), list: true } });
    const tools = { tools: [{ name: "rakugaki_snapshot" }] };
    await handler.handle(result("p", { id: given.call.id, result: tools }));
    expect(bodyOf(await caller)).toEqual(tools);
  });

  it("writes the PNG of rakugaki_snapshot after the checks of Done and returns its path", async () => {
    const { handler, snapshots } = setupAgent({ size: { width: 800, height: 600 } });
    const caller = handler.handle(call({ tool: "rakugaki_snapshot" }));
    const given = bodyOf(await handler.handle(next("p")));
    const png = pngHeader(800, 600);
    await handler.handle(
      result("p", { id: given.call.id, result: { png: png.toString("base64") } }),
    );
    expect(bodyOf(await caller)).toEqual({ png: "/out/snap-1.png" });
    expect(Buffer.from(snapshots[0] as Uint8Array).equals(png)).toBe(true);

    const wrong = handler.handle(call({ tool: "rakugaki_snapshot" }));
    const again = bodyOf(await handler.handle(next("p")));
    await handler.handle(
      result("p", { id: again.call.id, result: { png: pngHeader(1280, 960).toString("base64") } }),
    );
    expect(bodyOf(await wrong)).toEqual({ error: "PNG size must be 800x600" });
    expect(snapshots).toHaveLength(1);
  });

  it("returns waiting calls as ended when the session ends, and refuses new ones", async () => {
    const { handler } = setupAgent({ agentPollWaitMs: 60_000 });
    const waiting = handler.handle(call({ tool: "one" }));
    handler.end();
    expect((await waiting).status).toBe(410);
    expect((await handler.handle(call({ tool: "two" }))).status).toBe(410);
    expect(bodyOf(await handler.handle(next("p")))).toEqual({ ended: true });

    const other = setupAgent({ agentPollWaitMs: 60_000 }).handler;
    const poll = other.handle(next("p"));
    other.end();
    expect(bodyOf(await poll)).toEqual({ ended: true });
  });

  it("ends the waiting calls when the user presses Cancel", async () => {
    const { handler } = setupAgent();
    const waiting = handler.handle(call({ tool: "one" }));
    expect((await handler.handle(post({ url: `/cancel?t=${TOKEN}` }, {}))).status).toBe(200);
    expect((await waiting).status).toBe(410);
  });

  it("gives the calls back to an older page when the newer one stops polling, and to the newer one when it is back", async () => {
    const { handler } = setupAgent({ agentStaleMs: 50 });
    const first = handler.handle(next("first"));
    expect(bodyOf(await handler.handle(next("second")))).toEqual({ wait: true });
    expect(bodyOf(await first)).toEqual({ elsewhere: true });
    await new Promise((r) => setTimeout(r, 80));

    const caller = handler.handle(call({ tool: "one" }));
    const given = bodyOf(await handler.handle(next("first")));
    expect(given.call.tool).toBe("one");
    await handler.handle(result("first", { id: given.call.id, result: 1 }));
    expect(bodyOf(await caller)).toBe(1);

    expect(bodyOf(await handler.handle(next("second")))).toEqual({ wait: true });
    expect(bodyOf(await handler.handle(next("first")))).toEqual({ elsewhere: true });
  });

  it("takes the result from the page that runs the call, and does not give it to a newer page meanwhile", async () => {
    const { handler } = setupAgent();
    const caller = handler.handle(call({ tool: "one" }));
    const given = bodyOf(await handler.handle(next("a")));
    expect(bodyOf(await handler.handle(next("b")))).toEqual({ wait: true });
    expect((await handler.handle(result("a", { id: given.call.id, result: 1 }))).status).toBe(200);
    expect(bodyOf(await caller)).toBe(1);
  });

  it("drops a call when its caller goes away before a page takes it", async () => {
    const { handler } = setupAgent();
    const gone = new AbortController();
    const dropped = handler.handle(call({ tool: "one" }, { signal: gone.signal }));
    gone.abort();
    await dropped;
    const kept = handler.handle(call({ tool: "two" }));
    const given = bodyOf(await handler.handle(next("p")));
    expect(given.call.tool).toBe("two");
    await handler.handle(result("p", { id: given.call.id, result: 2 }));
    expect(bodyOf(await kept)).toBe(2);
  });

  it("takes the PNG of rakugaki_snapshot of an infinite canvas at any size up to 4000 px on a side, whatever size the page says", async () => {
    const { handler, snapshots } = setupAgent();
    const snap = async (res: unknown) => {
      const caller = handler.handle(call({ tool: "rakugaki_snapshot" }));
      const given = bodyOf(await handler.handle(next("p")));
      await handler.handle(result("p", { id: given.call.id, result: res }));
      return bodyOf(await caller);
    };
    expect(await snap({ png: pngHeader(4001, 30).toString("base64") })).toEqual({
      error: "PNG size must be up to 4000 on each side",
    });
    expect(snapshots).toHaveLength(0);
    const png = pngHeader(37, 52).toString("base64");
    expect(await snap({ png, width: 800, height: 600 })).toEqual({ png: "/out/snap-1.png" });
    expect(await snap({ png: pngHeader(1, 1).toString("base64") })).toEqual({
      png: "/out/snap-2.png",
    });
  });

  it("400 for a call without a tool, and for a page id that is not one", async () => {
    const { handler } = setupAgent();
    expect((await handler.handle(call({ input: {} }))).status).toBe(400);
    expect((await handler.handle(call({ tool: "x", input: [1] }))).status).toBe(400);
    expect((await handler.handle(call("not json"))).status).toBe(400);
    expect((await handler.handle(next("../x"))).status).toBe(400);
  });
});
