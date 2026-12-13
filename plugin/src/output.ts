import { lstat, mkdir, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Format } from "./args.ts";

export interface Written {
  png?: string;
  svg?: string;
}

export const MAX_NUMBER = 9999;

const codeOf = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (e) {
    if (codeOf(e) === "ENOENT") return false;
    throw e;
  }
}

/**
 * Writes <dir>/<name>.png (and .svg) without replacing a file: when <name>.png or <name>.svg is there already, it
 * takes <name>-2, then <name>-3 and so on, the same number for both files. Both extensions are checked whatever
 * the format, so a .png and a .svg of the same name always come from the same drawing. The folder is made.
 */
export async function writeOutputs(
  svg: string,
  png: Uint8Array | undefined,
  dir: string,
  name: string,
  format: Format,
): Promise<Written> {
  if (format !== "svg" && png === undefined) throw new Error("PNG data is required");
  const folder = resolve(dir);
  await mkdir(folder, { recursive: true });
  for (let n = 1; n <= MAX_NUMBER; n += 1) {
    const base = join(folder, n === 1 ? name : `${name}-${n}`);
    const paths = { png: `${base}.png`, svg: `${base}.svg` };
    if ((await exists(paths.png)) || (await exists(paths.svg))) continue;
    const files: [keyof Written, string | Uint8Array][] = [];
    if (format !== "svg") files.push(["png", png as Uint8Array]);
    if (format !== "png") files.push(["svg", svg]);
    const written: Written = {};
    try {
      // "wx" fails when another process took the name since the check, and then the next number is tried
      for (const [kind, data] of files) {
        await writeFile(paths[kind], data, { flag: "wx" });
        written[kind] = paths[kind];
      }
      return written;
    } catch (e) {
      await Promise.all(Object.values(written).map((path) => unlink(path).catch(() => {})));
      if (codeOf(e) !== "EEXIST") throw e;
    }
  }
  throw new Error(`${name}.png and ${name}-2 to ${name}-${MAX_NUMBER} are all taken in ${folder}`);
}
