import { request } from "node:http";

export interface CallIO {
  stdout(text: string): void;
  stderr(text: string): void;
  readStdin?(): Promise<string>;
}

type Parsed =
  | { ok: true; help: true }
  | { ok: true; help?: false; port: number; token: string; body: unknown }
  | { ok: false; message: string };

export const CALL_USAGE = `Usage: rakugaki call <url> <tool> [<json>|-]
       rakugaki call <url> --list

  Runs a tool in the page that the person has open, and prints its result as JSON.
  <url> is the url= that rakugaki printed; the call goes to 127.0.0.1 on its port.
  <json> is the input of the tool (default {}); - reads it from stdin.
  --list prints the tools of the page, with their descriptions and input schemas.
  It waits until the page has run the tool or the drawing session ends.

  Exit codes:
    0    the result was printed (an {"error": ...} of the tool too)
    1    failed
    2    bad arguments
    3    the drawing session has ended; the tool was not run
`;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseUrl(text: string): { port: number; token: string } | undefined {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  const token = url.searchParams.get("t") ?? "";
  if (url.protocol !== "http:" || url.port === "" || url.pathname !== "/") return undefined;
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return undefined;
  return { port: Number(url.port), token };
}

function parseInput(text: string): { input: Record<string, unknown> } | string {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "the input is not JSON";
  }
  return isObject(value) ? { input: value } : "the input must be a JSON object";
}

async function parseCallArgs(argv: readonly string[], io: CallIO): Promise<Parsed> {
  if (argv.includes("-h") || argv.includes("--help")) return { ok: true, help: true };
  const [url, tool, input, ...rest] = argv;
  if (url === undefined) return { ok: false, message: "call needs the url= that rakugaki printed" };
  const target = parseUrl(url);
  if (!target) {
    return {
      ok: false,
      message: `${url} is not a rakugaki URL: give the url= that rakugaki printed`,
    };
  }
  if (tool === undefined) return { ok: false, message: "call needs a tool, or --list" };
  if (rest.length > 0 || (tool === "--list" && input !== undefined)) {
    return { ok: false, message: `Unexpected argument: ${rest[0] ?? input}` };
  }
  if (tool === "--list") return { ok: true, ...target, body: { list: true } };
  if (tool.startsWith("-")) return { ok: false, message: `Unknown option: ${tool}` };
  let text = input ?? "{}";
  if (input === "-") {
    if (!io.readStdin) return { ok: false, message: "cannot read stdin here" };
    text = await io.readStdin();
  }
  const parsed = parseInput(text);
  if (typeof parsed === "string") return { ok: false, message: parsed };
  return { ok: true, ...target, body: { tool, input: parsed.input } };
}

/** POST /agent/call with no timeout of its own: the server answers when the page ran it or the session ended */
function post(
  port: number,
  token: string,
  body: unknown,
): Promise<{ status: number; text: string }> {
  const data = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        path: `/agent/call?t=${encodeURIComponent(token)}`,
        headers: {
          host: `127.0.0.1:${port}`,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(data),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(data);
  });
}

/** 0 printed a result, 1 failed, 2 bad arguments, 3 the drawing session has ended */
export async function runCall(argv: readonly string[], io: CallIO): Promise<number> {
  const parsed = await parseCallArgs(argv, io);
  if (!parsed.ok) {
    io.stderr(`${parsed.message}\n\n${CALL_USAGE}`);
    return 2;
  }
  if (parsed.help) {
    io.stdout(CALL_USAGE);
    return 0;
  }
  let res: { status: number; text: string };
  try {
    res = await post(parsed.port, parsed.token, parsed.body);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ECONNREFUSED") {
      io.stderr(`Nothing listens on port ${parsed.port}: the drawing session has ended\n`);
      return 3;
    }
    io.stderr(`Failed: ${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
  if (res.status === 410) {
    io.stderr("The drawing session has ended; the tool was not run\n");
    return 3;
  }
  if (res.status !== 200) {
    io.stderr(`Failed: ${res.status} ${res.text}\n`);
    return 1;
  }
  io.stdout(`${res.text}\n`);
  return 0;
}
