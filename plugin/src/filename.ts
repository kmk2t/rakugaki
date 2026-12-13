import { DEFAULT_NAME, MAX_FILE_NAME_BYTES } from "./options.ts";

const encoder = new TextEncoder();
const pad = (n: number) => String(n).padStart(2, "0");

/** yyyyMMdd-HHmmss in local time */
export function stamp(d: Date): string {
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

function cutToBytes(text: string, max: number): string {
  let out = "";
  let bytes = 0;
  for (const char of text) {
    bytes += encoder.encode(char).length;
    if (bytes > max) break;
    out += char;
  }
  return out;
}

const trimEnds = (name: string) => name.replace(/^[-.]+|[-.]+$/g, "");

/**
 * The part of the file name that comes from the title. Letters and numbers of any script (so Japanese stays as it
 * is), "-", "_" and "." are kept; every other character (spaces, "/", "\", control characters, the characters
 * Windows does not allow, other punctuation and symbols) becomes "-". Runs of "-" become one, a trailing .png or
 * .svg is dropped, "-" and "." are trimmed from both ends, and it is cut to MAX_FILE_NAME_BYTES bytes of UTF-8.
 * Nothing left (or no title) is DEFAULT_NAME.
 */
export function titlePart(title: string | undefined): string {
  if (title === undefined) return DEFAULT_NAME;
  let name = title
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}_.-]+/gu, "-")
    .replace(/-{2,}/g, "-")
    .replace(/[-.]+$/, "");
  while (/\.(png|svg)$/i.test(name)) name = name.slice(0, -4).replace(/[-.]+$/, "");
  name = trimEnds(cutToBytes(trimEnds(name), MAX_FILE_NAME_BYTES));
  return name === "" ? DEFAULT_NAME : name;
}

/** <yyyyMMdd-HHmmss>-<title part>, without the extension */
export const fileNameOf = (title: string | undefined, at: Date): string =>
  `${stamp(at)}-${titlePart(title)}`;
