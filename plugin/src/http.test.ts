import { request } from "node:http";
import { afterEach, expect, it } from "vitest";
import { createHandler } from "./handler.ts";
import { type RunningServer, startServer } from "./http.ts";

const running: RunningServer[] = [];
afterEach(async () => {
  for (const server of running.splice(0)) await server.close();
});

async function start(): Promise<number> {
  const server = await startServer({ bind: "127.0.0.1", port: 0 }, (port) =>
    createHandler({
      token: "secret",
      html: "",
      allowedHosts: [`127.0.0.1:${port}`],
      accept: async () => {},
      cancel: () => {},
    }),
  );
  running.push(server);
  return server.port;
}

/** Declares a large body and sends only its first bytes: an answer means the rest was not waited for. */
function statusBeforeTheBody(
  port: number,
  path: string,
  headers: Record<string, string> = {},
): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "POST",
        headers: { "content-length": String(5 * 1024 * 1024), ...headers },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
        req.destroy();
      },
    );
    req.on("error", reject);
    req.write("{");
  });
}

it.each([
  ["a wrong token", "/done?t=wrong", {}, 403],
  ["no token", "/done", {}, 403],
  ["a wrong token on /agent/call", "/agent/call?t=wrong", {}, 403],
  ["a wrong host", "/done?t=secret", { host: "evil.example" }, 403],
  ["another origin", "/done?t=secret", { origin: "http://evil.example" }, 403],
  ["an unknown path", "/upload?t=secret", {}, 404],
] as const)(
  "answers %s before it reads the body",
  async (_name, path, headers, status) => {
    const port = await start();
    expect(await statusBeforeTheBody(port, path, headers)).toBe(status);
  },
  5_000,
);
