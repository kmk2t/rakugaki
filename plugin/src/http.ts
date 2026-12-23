import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Handler } from "./handler.ts";
import { MAX_BODY_BYTES } from "./options.ts";

export interface RunningServer {
  address: string;
  port: number;
  close(): Promise<void>;
}

class TooLarge extends Error {}

function readBody(req: IncomingMessage, maxBodyBytes: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > maxBodyBytes) {
      reject(new TooLarge());
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBodyBytes) reject(new TooLarge());
      else chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** Throws away the rest of the body, and closes the connection soon if it keeps coming */
function drop(req: IncomingMessage): void {
  req.resume();
  setTimeout(() => req.destroy(), 2000).unref();
}

/** `makeHandler` gets the real port (needed for the Host check). Resolves once listening. */
export async function startServer(
  listen: { bind: string; port: number; maxBodyBytes?: number },
  makeHandler: (port: number) => Handler,
): Promise<RunningServer> {
  const maxBodyBytes = listen.maxBodyBytes ?? MAX_BODY_BYTES;
  let handler: Handler | undefined;
  const server: Server = createServer((req, res) => {
    void (async () => {
      try {
        if (!handler) throw new Error("not ready");
        const headers: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(req.headers)) {
          headers[k] = Array.isArray(v) ? v.join(",") : v;
        }
        const head = {
          method: req.method ?? "GET",
          url: req.url ?? "/",
          remoteAddress: req.socket.remoteAddress,
          headers,
        };
        const refused = req.method === "POST" ? handler.refuse(head) : undefined;
        if (refused) {
          res.writeHead(refused.status, { ...refused.headers, connection: "close" });
          res.end(refused.body);
          drop(req);
          return;
        }
        const body = req.method === "POST" ? await readBody(req, maxBodyBytes) : new Uint8Array();
        const gone = new AbortController();
        res.on("close", () => {
          if (!res.writableFinished) gone.abort();
        });
        const out = await handler.handle({ ...head, signal: gone.signal, body });
        res.writeHead(out.status, out.headers).end(out.body);
      } catch (e) {
        if (e instanceof TooLarge) {
          res.writeHead(413, { "content-type": "text/plain" });
          res.end("too large");
          drop(req);
        } else {
          res.writeHead(400).end();
        }
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(listen.port, listen.bind, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const bound = server.address();
  if (!bound || typeof bound === "string") {
    throw new Error("rakugaki: expected a TCP server address");
  }
  const { address, port } = bound;
  handler = makeHandler(port);

  return {
    address,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
