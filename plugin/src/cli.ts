import { access, constants, stat } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { dirname, resolve } from "node:path";
import { parseArgs } from "./args.ts";
import { runCall } from "./call.ts";
import { DraftError, readDraft } from "./draft.ts";
import { fileNameOf } from "./filename.ts";
import { createHandler, type Handler, MAX_IMAGE_BODY_BYTES, newToken } from "./handler.ts";
import { startServer } from "./http.ts";
import { ImageError, type ImageFile, readImage } from "./image.ts";
import { MAX_BODY_BYTES, USAGE } from "./options.ts";
import { type Written, writeOutputs } from "./output.ts";

export interface CliIO {
  stdout(text: string): void;
  stderr(text: string): void;
  loadHtml(): Promise<string>;
  lanAddresses?(): string[];
  /** Opens the URL in the default browser. Gets the URL and nothing else */
  openUrl?(url: string): Promise<void>;
  onInterrupt?(listener: () => void): () => void;
  now?(): Date;
  readStdin?(): Promise<string>;
}

type Outcome =
  { written: Written; strokes: number } | Error | "timeout" | "interrupted" | "cancelled";

async function isFile(path: string): Promise<boolean> {
  try {
    return !(await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function unwritable(folder: string): Promise<string | undefined> {
  for (let at = resolve(folder); ; at = dirname(at)) {
    try {
      if (!(await stat(at)).isDirectory()) return `${at} is not a folder`;
      await access(at, constants.W_OK | constants.X_OK);
      return undefined;
    } catch (e) {
      const { code, message } = e as NodeJS.ErrnoException;
      const missing = code === "ENOENT" || code === "ENOTDIR";
      if (!missing || at === dirname(at)) return message;
    }
  }
}

export function lanAddresses(): string[] {
  const found: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) {
        found.push(a.address);
      }
    }
  }
  const isPrivate = (a: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
  return [...found.filter(isPrivate), ...found.filter((a) => !isPrivate(a))];
}

/** 0 received, 1 failed, 2 bad arguments, 3 cancelled, 124 timed out, 130 interrupted */
export async function main(argv: readonly string[], io: CliIO): Promise<number> {
  if (argv[0] === "call") return runCall(argv.slice(1), io);
  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    io.stderr(`${parsed.message}\n\n${USAGE}`);
    return 2;
  }
  const { options } = parsed;
  if (options.help) {
    io.stdout(USAGE);
    return 0;
  }

  const out = options.out ?? ".";
  if (await isFile(out)) {
    io.stderr(`-o ${out} is a file, not a folder\n`);
    return 2;
  }
  const reason = await unwritable(out);
  if (reason !== undefined) {
    io.stderr(`-o ${out} cannot be written: ${reason}\n`);
    return 2;
  }

  let image: ImageFile | undefined;
  if (options.background !== undefined) {
    try {
      image = await readImage(options.background);
    } catch (e) {
      if (!(e instanceof ImageError)) throw e;
      io.stderr(`${e.message}\n`);
      return 2;
    }
  }

  let draft: Record<string, unknown> | undefined;
  if (options.draft !== undefined) {
    try {
      draft = await readDraft(options.draft);
    } catch (e) {
      if (!(e instanceof DraftError)) throw e;
      io.stderr(`${e.message}\n`);
      return 2;
    }
  }

  try {
    const html = await io.loadHtml();
    const token = newToken();

    let handler: Handler | undefined;
    let finish: (outcome: Outcome) => void = () => {};
    const result = new Promise<Outcome>((resolve) => {
      finish = (outcome) => {
        handler?.end();
        resolve(outcome);
      };
    });
    const now = io.now ?? (() => new Date());
    const snapshots = new Set<Promise<unknown>>();
    let unsent: Uint8Array | undefined;
    const writeSnapshot = async (png: Uint8Array): Promise<string> => {
      const name = `${fileNameOf(options.title, now())}-snapshot`;
      const { png: path } = await writeOutputs("", png, out, name, "png");
      if (path === undefined) throw new Error("no PNG was written");
      return path;
    };

    const offInterrupt = io.onInterrupt?.(() => finish("interrupted"));
    const lan = (io.lanAddresses ?? lanAddresses)();
    const lanHost = lan[0];
    const hosts = ["localhost", "127.0.0.1", ...lan];
    const deadline = Date.now() + options.timeoutSec * 1000;

    const server = await startServer(
      {
        bind: lanHost === undefined ? "127.0.0.1" : "0.0.0.0",
        port: options.port,
        maxBodyBytes: image ? MAX_IMAGE_BODY_BYTES : MAX_BODY_BYTES,
      },
      (port) => {
        handler = createHandler({
          token,
          html,
          allowedHosts: hosts.map((h) => `${h}:${port}`),
          message: options.title,
          image,
          draft,
          size: options.size,
          timeLeftMs: () => deadline - Date.now(),
          lanUrl: lanHost === undefined ? undefined : `http://${lanHost}:${port}/?t=${token}`,
          requirePng: options.format !== "svg",
          cancel: () => finish("cancelled"),
          async accept(svg, strokes, png) {
            try {
              const name = fileNameOf(options.title, now());
              const written = await writeOutputs(svg, png, out, name, options.format);
              finish({ written, strokes });
            } catch (e) {
              finish(e instanceof Error ? e : new Error(String(e)));
              throw e;
            }
          },
          async snapshot(png) {
            const write = writeSnapshot(png);
            snapshots.add(write);
            try {
              return await write;
            } finally {
              snapshots.delete(write);
            }
          },
          unsent(png) {
            unsent = png;
          },
        });
        return handler;
      },
    );

    const localUrl = `http://127.0.0.1:${server.port}/?t=${token}`;
    const url = lanHost === undefined ? localUrl : `http://${lanHost}:${server.port}/?t=${token}`;
    io.stderr(`url=${url}\n`);
    if (lanHost === undefined) {
      io.stderr(
        "Note: no network address found, so only this computer can open url= (it listens on 127.0.0.1).\n",
      );
    } else {
      io.stderr(
        "Note: rakugaki listens on the local network, without encryption. Anyone on the same network who knows this URL can open it until the drawing is sent.\n",
      );
      if (image) io.stderr("Note: the picture from --background is served to that URL as well.\n");
    }
    io.stderr(
      `Open the URL in a browser, draw, and press Done. Exits after ${options.timeoutSec} seconds (exit code 124).\n`,
    );

    if (options.open) {
      try {
        if (!io.openUrl) throw new Error("not supported here");
        await io.openUrl(localUrl);
      } catch (e) {
        io.stderr(
          `Could not open the browser (${e instanceof Error ? e.message : String(e)}). Open the URL above by hand\n`,
        );
      }
    }

    const timer = setTimeout(() => finish("timeout"), deadline - Date.now());
    const outcome = await result;
    clearTimeout(timer);
    offInterrupt?.();
    await Promise.allSettled(snapshots);
    // let the "ok" response reach the browser before closing
    await new Promise((r) => setTimeout(r, 50));
    await server.close();

    if (outcome === "timeout") {
      io.stderr(`Waited ${options.timeoutSec} seconds; nothing was sent\n`);
      if (unsent) {
        try {
          const path = await writeSnapshot(unsent);
          io.stderr(
            `The drawing as the page last had it was saved (the user did not press Done):\nsnapshot=${path}\n`,
          );
        } catch (e) {
          io.stderr(
            `Could not save the drawing as the page last had it (${e instanceof Error ? e.message : String(e)})\n`,
          );
        }
      }
      return 124;
    }
    if (outcome === "cancelled") {
      io.stderr("Cancelled by the user\n");
      return 3;
    }
    if (outcome === "interrupted") {
      io.stderr("Interrupted\n");
      return 130;
    }
    if (outcome instanceof Error) {
      io.stderr(`Failed: ${outcome.message}\n`);
      return 1;
    }
    const { png, svg } = outcome.written;
    io.stdout(
      `${png === undefined ? "" : `png=${png}\n`}${svg === undefined ? "" : `svg=${svg}\n`}strokes=${outcome.strokes}\n`,
    );
    return 0;
  } catch (e) {
    io.stderr(`Failed: ${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  }
}
