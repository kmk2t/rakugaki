import { randomBytes, timingSafeEqual } from "node:crypto";
import type { ImageFile } from "./image.ts";
import { MAX_BODY_BYTES } from "./options.ts";
import { decodeBase64Png, MAX_PNG_BYTES, validatePng } from "./png.ts";
import { createRelay, isObject, type RelayRequest, TOOL_NAME } from "./relay.ts";
import { validateSvg } from "./svg.ts";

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
  /** The input of path2draw_edit_shapes that the screen runs when it opens */
  draft?: Readonly<Record<string, unknown>>;
  size?: { width: number; height: number };
  timeLeftMs?(): number;
  requirePng?: boolean;
  accept(svg: string, strokes: number, png?: Uint8Array): Promise<void>;
  /** Called when the user presses Cancel */
  cancel(): void;
  snapshot?(png: Uint8Array): Promise<string>;
  /** Gets the drawing in progress each time the page leaves one, and undefined when the page takes it back */
  unsent?(png: Uint8Array | undefined): void;
  agentPollWaitMs?: number;
  /** A page that has not polled for this long no longer gets the calls of the agent */
  agentStaleMs?: number;
}

export type Head = Pick<Req, "method" | "url" | "headers" | "remoteAddress">;

export interface Handler {
  refuse(head: Head): Res | undefined;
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
const PAGE_PATHS = ["/done", "/cancel", "/unsent", "/agent/result"];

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
  const maxPngBytes = options.image ? MAX_PNG_BYTES : MAX_BODY_BYTES;
  const requirePng = options.requirePng ?? true;
  const pollMs = options.agentPollWaitMs ?? 25_000;
  const relay = createRelay(options.agentStaleMs ?? 60_000);

  function pngOf(value: unknown): { png: Uint8Array } | { status: 400 | 413; reason: string } {
    if (typeof value !== "string") return { status: 400, reason: "png must be a base64 string" };
    const png = decodeBase64Png(value);
    if (!png) return { status: 400, reason: "invalid base64 png" };
    if (png.length > maxPngBytes) return { status: 413, reason: "PNG is too large" };
    const checked = validatePng(png, { expectedSize: fixedSize, maxBytes: maxPngBytes });
    return checked.ok ? { png } : { status: 400, reason: checked.reason };
  }

  async function snapshotOf(result: unknown): Promise<unknown> {
    if (!isObject(result)) return { error: "the page sent no PNG" };
    if ("error" in result) return result;
    if (typeof result.png !== "string" || !options.snapshot) {
      return { error: "the page sent no PNG" };
    }
    const taken = pngOf(result.png);
    if ("reason" in taken) return { error: taken.reason };
    try {
      return { png: await options.snapshot(taken.png) };
    } catch (e) {
      return { error: `could not write the PNG (${e instanceof Error ? e.message : String(e)})` };
    }
  }

  function screen(head: Head): { res: Res } | { url: URL; host: string } {
    const host = (head.headers.host ?? "").toLowerCase();
    if (!options.allowedHosts.includes(host)) return { res: text(403, "host") };
    let url: URL;
    try {
      url = new URL(head.url, `http://${host}`);
    } catch {
      return { res: text(404) };
    }
    const tokenOk = tokenMatches(url.searchParams.get("t"), options.token);
    const { origin } = head.headers;
    if (head.method === "GET") {
      if (!tokenOk) return { res: text(404) };
    } else if (head.method === "POST" && url.pathname === "/agent/call") {
      const local = LOCAL_HOST.test(host) && LOOPBACK.has(head.remoteAddress ?? "");
      if (!local || origin !== undefined) return { res: text(403, "this computer only") };
      if (!tokenOk) return { res: text(403, "token") };
    } else if (head.method === "POST" && PAGE_PATHS.includes(url.pathname)) {
      if (origin !== undefined && origin.toLowerCase() !== `http://${host}`) {
        return { res: text(403, "origin") };
      }
      if (!tokenOk) return { res: text(403, "token") };
    } else {
      return { res: text(404) };
    }
    return { url, host };
  }

  async function agentCall(req: Req): Promise<Res> {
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

  function leaveUnsent(req: Req): Res {
    const parsed = parseJson(req.body);
    if (!parsed) return text(400, "json");
    if (!isObject(parsed.value)) return text(400, "the body must be a JSON object");
    if (!("png" in parsed.value)) {
      options.unsent?.(undefined);
      return json({ ok: true });
    }
    const taken = pngOf(parsed.value.png);
    if ("reason" in taken) return text(taken.status, taken.reason);
    options.unsent?.(taken.png);
    return json({ ok: true });
  }

  return {
    end: () => relay.end(),
    refuse(head) {
      const screened = screen(head);
      return "res" in screened ? screened.res : undefined;
    },
    async handle(req) {
      const screened = screen(req);
      if ("res" in screened) return screened.res;
      const { url, host } = screened;

      if (req.method === "GET") {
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
            ...(fixedSize ? { width: fixedSize.width, height: fixedSize.height } : {}),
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

      if (url.pathname === "/agent/call") return agentCall(req);
      if (url.pathname === "/agent/result") return agentResult(req, url);
      if (accepted) return text(409, "already");
      if (url.pathname === "/cancel") {
        accepted = true;
        relay.end();
        options.cancel();
        return json({ ok: true });
      }
      if (req.body.length > maxBodyBytes) return text(413, "too large");
      if (url.pathname === "/unsent") return leaveUnsent(req);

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
      const checked = validateSvg(svg, fixedSize);
      if (!checked.ok) return text(400, checked.reason);

      let pngBytes: Uint8Array | undefined;
      if (png === undefined) {
        if (requirePng) return text(400, "png is required");
      } else {
        const taken = pngOf(png);
        if ("reason" in taken) return text(taken.status, taken.reason);
        pngBytes = taken.png;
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
