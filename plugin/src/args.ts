import {
  DEFAULT_TIMEOUT_SEC,
  MAX_SIZE,
  MAX_TIMEOUT_SEC,
  MAX_TITLE_LENGTH,
  MIN_SIZE,
} from "./options.ts";

export type Format = "png" | "svg" | "both";

export interface Options {
  timeoutSec: number;
  out: string | undefined;
  format: Format;
  size: { width: number; height: number } | undefined;
  open: boolean;
  title: string | undefined;
  background: string | undefined;
  draft: string | undefined;
  port: number;
  help: boolean;
}

export type ParseResult = { ok: true; options: Options } | { ok: false; message: string };

export const FORMATS: readonly Format[] = ["png", "svg", "both"];

const isFormat = (value: string | undefined): value is Format =>
  value !== undefined && (FORMATS as readonly string[]).includes(value);

const TITLE_INSTEAD =
  "use --title <text>, which is shown at the top of the page and names the file (for example --title login writes <yyyyMMdd-HHmmss>-login.png)";

export const REMOVED: Readonly<Record<string, string>> = {
  "--lan":
    "--lan was removed: rakugaki always listens on the local network and prints one url= that this computer and a phone can open. Drop --lan",
  "--host":
    "--host was removed: rakugaki prints the first local network address it finds in url=. Drop --host",
  "--description": `--description was removed: ${TITLE_INSTEAD}`,
  "--message": `--message was removed: ${TITLE_INSTEAD}`,
  "--name": `--name was removed: ${TITLE_INSTEAD}`,
  "--save":
    "--save was removed: use -o <folder> for the folder and --title <text> for the file name (for example --save ./out/login is now -o ./out --title login)",
  "--image":
    "--image was removed: use --background <file>, which does the same (for example --background shot.png)",
  "--colors":
    "--colors was removed: the page always offers black, red, blue and green. Drop --colors",
};

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it rejects
const CONTROL = /[\u0000-\u001f\u007f]/;

export function outFolderProblem(folder: string): string | undefined {
  if (folder.trim() === "") return "needs a folder";
  if (CONTROL.test(folder)) return "must not have a control character";
  if (/\.(png|svg)$/i.test(folder)) {
    return "takes a folder, not a file: the file name comes from --title (for example -o ./out --title login)";
  }
  return undefined;
}

export function parseArgs(argv: readonly string[]): ParseResult {
  const options: Options = {
    timeoutSec: DEFAULT_TIMEOUT_SEC,
    out: undefined,
    format: "png",
    size: undefined,
    open: false,
    title: undefined,
    background: undefined,
    draft: undefined,
    port: 0,
    help: false,
  };
  const args = [...argv];
  while (args.length > 0) {
    const arg = args.shift() as string;
    switch (arg) {
      case "-h":
      case "--help":
        options.help = true;
        break;
      case "--open":
        options.open = true;
        break;
      case "--title": {
        const value = args.shift();
        if (value === undefined || value.trim() === "") {
          return { ok: false, message: "--title needs some text" };
        }
        if ([...value].length > MAX_TITLE_LENGTH) {
          return { ok: false, message: `--title must be ${MAX_TITLE_LENGTH} characters or fewer` };
        }
        options.title = value;
        break;
      }
      case "-o":
      case "--out": {
        const value = args.shift();
        const problem = value === undefined ? "needs a folder" : outFolderProblem(value);
        if (problem !== undefined) return { ok: false, message: `${arg} ${problem}` };
        options.out = value;
        break;
      }
      case "--format": {
        const value = args.shift();
        if (!isFormat(value)) {
          return { ok: false, message: "--format must be png, svg or both" };
        }
        options.format = value;
        break;
      }
      case "--size": {
        const value = args.shift();
        const m = value === undefined ? null : /^(\d+)x(\d+)$/.exec(value);
        const width = Number(m?.[1]);
        const height = Number(m?.[2]);
        if (
          !m ||
          !(width >= MIN_SIZE && width <= MAX_SIZE && height >= MIN_SIZE && height <= MAX_SIZE)
        ) {
          return {
            ok: false,
            message: `--size must be <width>x<height>, such as 1280x960, with each from ${MIN_SIZE} to ${MAX_SIZE}`,
          };
        }
        options.size = { width, height };
        break;
      }
      case "--port": {
        const value = args.shift();
        const n = value === undefined || !/^\d+$/.test(value) ? Number.NaN : Number(value);
        if (!(n >= 1 && n <= 65_535)) {
          return { ok: false, message: "--port must be between 1 and 65535" };
        }
        options.port = n;
        break;
      }
      case "--timeout": {
        const value = args.shift();
        if (value === undefined || !/^\d+(\.\d+)?$/.test(value)) {
          return { ok: false, message: "--timeout needs a number of seconds" };
        }
        const n = Number(value);
        if (!(n >= 1 && n <= MAX_TIMEOUT_SEC)) {
          return { ok: false, message: `--timeout must be between 1 and ${MAX_TIMEOUT_SEC}` };
        }
        options.timeoutSec = n;
        break;
      }
      case "--background": {
        const value = args.shift();
        if (!value) return { ok: false, message: "--background needs a file" };
        options.background = value;
        break;
      }
      case "--draft": {
        const value = args.shift();
        if (!value) return { ok: false, message: "--draft needs a file" };
        options.draft = value;
        break;
      }
      default: {
        const removed = Object.hasOwn(REMOVED, arg) ? REMOVED[arg] : undefined;
        if (removed !== undefined) return { ok: false, message: removed };
        return {
          ok: false,
          message: arg.startsWith("-") ? `Unknown option: ${arg}` : `Unexpected argument: ${arg}`,
        };
      }
    }
  }
  if (options.background !== undefined && options.size !== undefined) {
    return {
      ok: false,
      message:
        "--size and --background cannot be used together: the drawing gets the picture's size",
    };
  }
  return { ok: true, options };
}
