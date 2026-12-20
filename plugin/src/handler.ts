import { randomBytes, timingSafeEqual } from "node:crypto";
import type { ImageFile } from "./image.ts";
import { MAX_BODY_BYTES, MAX_SIZE, MIN_SIZE } from "./options.ts";
import { decodeBase64Png, MAX_PNG_BYTES, validatePng } from "./png.ts";
import { createRelay, isObject, type RelayRequest, TOOL_NAME } from "./relay.ts";
import { MAX_HEIGHT, MAX_WIDTH, SVG_SIZE_ERROR, svgSize, validateSvg } from "./svg.ts";

export const MAX_IMAGE_BODY_BYTES = Math.ceil((MAX_PNG_BYTES * 4) / 3) + MAX_BODY_BYTES;

export interface Req {
  method: string;
  url: string;
  headers: Readonly<Record<string, string | undefined>>;
  remoteAddress?: string;
  /** Aborted when the client goes away before the response */
  signal?: AbortSignal;
  body: Uint8Array;
}

export interface Res {
  status: number;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
}

export interface HandlerOptions {
  token: string;
  html: string;
  /** Allowed Host header values (`host:port`, lower case) */
  allowedHosts: readonly string[];
  /** `http://<LAN IP>:<port>/?t=<token>`; given when a network address is found. Sent to the screen opened on this PC only (to show it with Copy URL) */
  lanUrl?: string;
  /** Request from the agent. Goes to the screen through /config; the screen sets it with textContent */
  message?: string;
  image?: ImageFile;
  /** The input of path2draw_edit_shapes that the screen runs when it opens. Goes to the screen through /config */
  draft?: Readonly<Record<string, unknown>>;
  size?: { width: number; height: number };
  timeLeftMs?(): number;
  requirePng?: boolean;
  accept(svg: string, strokes: number, png?: Uint8Array): Promise<void>;
  /** Called when the user presses Cancel */
  cancel(): void;
  snapshot?(png: Uint8Array): Promise<string>;
  agentPollWaitMs?: number;
  /** A page that has not polled for this long no longer gets the calls of the agent */
  agentStaleMs?: number;
}

export interface Handler {
  handle(req: Req): Promise<Res>;
  end(): void;
}

export function newToken(): string {
  return randomBytes(16).toString("base64url");
}

export function tokenMatches(actual: string | null, expected: string): boolean {
  const a = Buffer.from(actual ?? "");
  const b = Buffer.from(expected);
  const sameLength = a.length === b.length;
  const equal = timingSafeEqual(sameLength ? a : b, b);
  return sameLength && equal;
}

const NO_STORE = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

const text = (status: number, body = ""): Res => ({
  status,
  headers: { ...NO_STORE, "content-type": "text/plain; charset=utf-8" },
  body,
});

const json = (body: unknown): Res => ({
  status: 200,
  headers: { ...NO_STORE, "content-type": "application/json" },
  body: JSON.stringify(body),
});

const PAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1):\d+$/;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
export const SNAPSHOT_TOOL = "rakugaki_snapshot";

const isSide = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= MIN_SIZE && (value as number) <= MAX_SIZE;

function parseJson(body: Uint8Array): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)) };
  } catch {
    return undefined;
  }
}

function relayRequestOf(value: unknown): RelayRequest | string {
  if (!isObject(value)) return "the body must be a JSON object";
  if (value.list === true) return { list: true };
  const { tool, input = {} } = value;
  if (typeof tool !== "string" || !TOOL_NAME.test(tool)) return "tool is required";
  if (!isObject(input)) return "input must be a JSON object";
  return { tool, input };
}

export function createHandler(options: HandlerOptions): Handler {
  let accepted = false;
  const fixedSize = options.image ?? options.size;
  const maxBodyBytes = options.image ? MAX_IMAGE_BODY_BYTES : MAX_BODY_BYTES;
  const requirePng = options.requirePng ?? true;
  const pollMs = options.agentPollWaitMs ?? 25_000;
  const relay = createRelay(options.agentStaleMs ?? 60_000);

  async function snapshotOf(result: unknown): Promise<unknown> {
    if (!isObject(result)) return { error: "the page sent no PNG" };
    if ("error" in result) return result;
    const { png, width, height } = result;
    if (typeof png !== "string" || !options.snapshot) return { error: "the page sent no PNG" };
    const expectedSize =
      fixedSize ?? (isSide(width) && isSide(height) ? { width, height } : undefined);
    if (!expectedSize) return { error: "the page sent no size" };
    const bytes = decodeBase64Png(png);
    if (!bytes) return { error: "invalid base64 png" };
    const checked = validatePng(bytes, {
      expectedSize,
      maxBytes: options.image ? MAX_PNG_BYTES : MAX_BODY_BYTES,
    });
    if (!checked.ok) return { error: checked.reason };
    try {
      return { png: await options.snapshot(bytes) };
    } catch (e) {
      return { error: `could not write the PNG (${e instanceof Error ? e.message : String(e)})` };
    }
  }

  async function agentCall(req: Req, host: string, tokenOk: boolean): Promise<Res> {
    const local = LOCAL_HOST.test(host) && LOOPBACK.has(req.remoteAddress ?? "");
    if (!local || req.headers.origin !== undefined) return text(403, "this computer only");
    if (!tokenOk) return text(403, "token");
    const parsed = parseJson(req.body);
    if (!parsed) return text(400, "json");
    const request = relayRequestOf(parsed.value);
    if (typeof request === "string") return text(400, request);
    const outcome = await relay.call(request, req.signal);
    if (outcome === "ended") return text(410, "the drawing session has ended");
    if ("tool" in request && request.tool === SNAPSHOT_TOOL) {
      return json(await snapshotOf(outcome.result));
    }
    return json(outcome.result ?? null);
  }

  function agentResult(req: Req, url: URL): Res {
    const page = url.searchParams.get("page") ?? "";
    if (!PAGE_ID.test(page)) return text(400, "page");
    const parsed = parseJson(req.body);
    const body = parsed?.value;
    if (!isObject(body) || typeof body.id !== "string" || !("result" in body)) {
      return text(400, "id and result are required");
    }
    const taken = relay.acceptResult(page, body.id, body.result);
    return taken ? json({ ok: true }) : text(409, "not given");
  }

  return {
    end: () => relay.end(),
    async handle(req) {
      const host = (req.headers.host ?? "").toLowerCase();
      if (!options.allowedHosts.includes(host)) return text(403, "host");

      let url: URL;
      try {
        url = new URL(req.url, `http://${host}`);
      } catch {
        return text(404);
      }
      const tokenOk = tokenMatches(url.searchParams.get("t"), options.token);

      if (req.method === "GET") {
        if (!tokenOk) return text(404);
        if (url.pathname === "/") {
          return {
            status: 200,
            headers: {
              ...NO_STORE,
              "content-type": "text/html; charset=utf-8",
              "referrer-policy": "no-referrer",
              "content-security-policy":
                "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'",
            },
            body: options.html,
          };
        }
        if (url.pathname === "/config") {
          const onThisPc = /^(localhost|127\.0\.0\.1):\d+$/.test(host);
          const { image } = options;
          return json({
            width: fixedSize?.width ?? MAX_WIDTH,
            height: fixedSize?.height ?? MAX_HEIGHT,
            ...(!fixedSize ? { size: { min: MIN_SIZE, max: MAX_SIZE } } : {}),
            ...(image
              ? { image: { width: image.width, height: image.height, type: image.type } }
              : {}),
            ...(options.message !== undefined ? { message: options.message } : {}),
            ...(options.draft !== undefined ? { draft: options.draft } : {}),
            ...(options.timeLeftMs ? { timeLeftMs: Math.max(0, options.timeLeftMs()) } : {}),
            ...(options.lanUrl !== undefined && onThisPc ? { lanUrl: options.lanUrl } : {}),
          });
        }
        if (url.pathname === "/agent/next") {
          const page = url.searchParams.get("page") ?? "";
          if (!PAGE_ID.test(page)) return text(400, "page");
          return json(await relay.next(page, pollMs));
        }
        if (url.pathname === "/image" && options.image) {
          return {
            status: 200,
            headers: { ...NO_STORE, "content-type": options.image.type },
            body: options.image.bytes,
          };
        }
        return text(404);
      }

      if (req.method === "POST" && url.pathname === "/agent/call") {
        return agentCall(req, host, tokenOk);
      }
      const pagePaths = ["/done", "/cancel", "/agent/result"];
      if (req.method !== "POST" || !pagePaths.includes(url.pathname)) return text(404);
      const origin = req.headers.origin;
      if (origin !== undefined && origin.toLowerCase() !== `http://${host}`) {
        return text(403, "origin");
      }
      if (!tokenOk) return text(403, "token");
      if (url.pathname === "/agent/result") return agentResult(req, url);
      if (accepted) return text(409, "already");
      if (url.pathname === "/cancel") {
        accepted = true;
        relay.end();
        options.cancel();
        return json({ ok: true });
      }
      if (req.body.length > maxBodyBytes) return text(413, "too large");

      let svg: unknown;
      let png: unknown;
      try {
        const parsed: unknown = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(req.body),
        );
        if (typeof parsed === "object" && parsed !== null) {
          svg = "svg" in parsed ? (parsed as { svg: unknown }).svg : undefined;
          png = "png" in parsed ? (parsed as { png: unknown }).png : undefined;
        }
      } catch {
        return text(400, "json");
      }
      if (typeof svg !== "string") return text(400, "svg is required");
      const expectedSize = fixedSize ?? svgSize(svg);
      if (!expectedSize) return text(400, SVG_SIZE_ERROR);
      const checked = validateSvg(svg, expectedSize);
      if (!checked.ok) return text(400, checked.reason);

      let pngBytes: Uint8Array | undefined;
      if (png === undefined) {
        if (requirePng) return text(400, "png is required");
      } else {
        if (typeof png !== "string") return text(400, "png must be a base64 string");
        pngBytes = decodeBase64Png(png);
        if (!pngBytes) return text(400, "invalid base64 png");
        const checkedPng = validatePng(pngBytes, {
          expectedSize,
          maxBytes: options.image ? MAX_PNG_BYTES : MAX_BODY_BYTES,
        });
        if (!checkedPng.ok) return text(400, checkedPng.reason);
      }

      accepted = true;
      relay.end();
      try {
        await options.accept(svg, checked.strokes, pngBytes);
      } catch {
        return text(500, "save failed");
      }
      return json({ ok: true });
    },
  };
}
