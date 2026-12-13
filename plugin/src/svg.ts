import { MAX_SIZE, MIN_SIZE } from "./options.ts";

export const MAX_WIDTH = 1280;
export const MAX_HEIGHT = 960;
export const SVG_SIZE_ERROR = `size must be from ${MIN_SIZE} to ${MAX_SIZE} on each side`;

export type SvgCheck = { ok: true; strokes: number } | { ok: false; reason: string };

const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;
const NUM_RE = new RegExp(`^${NUM}$`);
const COLOR_RE =
  /^(?:none|#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|[a-zA-Z]{3,20}|(?:rgb|rgba|hsl|hsla)\([0-9a-zA-Z.,%\s/+-]{1,60}\))$/;
const PATH_DATA_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-., \t\r\n]*$/;
const MATRIX_RE = new RegExp(`^matrix\\(\\s*${NUM}(?:[\\s,]+${NUM}){5}\\s*\\)$`);
const DASH_RE = new RegExp(`^${NUM}(?:[\\s,]+${NUM})*$`);
const VIEWBOX_RE = new RegExp(`^\\s*(${NUM})[\\s,]+(${NUM})[\\s,]+(${NUM})[\\s,]+(${NUM})\\s*$`);

type Rule = (value: string) => boolean;

const num: Rule = (v) => NUM_RE.test(v);
const color: Rule = (v) => COLOR_RE.test(v) && !/url/i.test(v);
const oneOf =
  (...values: string[]): Rule =>
  (v) =>
    values.includes(v);

const SVG_ATTRS: Record<string, Rule> = {
  xmlns: oneOf("http://www.w3.org/2000/svg"),
  width: num,
  height: num,
  viewBox: (v) => VIEWBOX_RE.test(v),
};

const RECT_ATTRS: Record<string, Rule> = {
  x: num,
  y: num,
  width: num,
  height: num,
  fill: color,
};

const PATH_ATTRS: Record<string, Rule> = {
  d: (v) => PATH_DATA_RE.test(v),
  transform: (v) => MATRIX_RE.test(v),
  fill: color,
  "fill-rule": oneOf("nonzero", "evenodd"),
  "fill-opacity": num,
  stroke: color,
  "stroke-width": num,
  "stroke-linecap": oneOf("butt", "round", "square"),
  "stroke-linejoin": oneOf("miter", "round", "bevel"),
  "stroke-miterlimit": num,
  "stroke-dasharray": (v) => DASH_RE.test(v),
  "stroke-dashoffset": num,
  "stroke-opacity": num,
};

const ELEMENTS: Record<string, Record<string, Rule>> = { rect: RECT_ATTRS, path: PATH_ATTRS };

const ATTR_RE = /\s+([A-Za-z][A-Za-z0-9:-]*)="([^"<>&]*)"/y;
const TAG_NAME_RE = /<([A-Za-z][A-Za-z0-9]*)/y;
const CLOSE_RE = /\s*(\/?)>/y;

interface Tag {
  name: string;
  attrs: Map<string, string>;
  selfClosing: boolean;
  end: number;
}

function readTag(s: string, at: number): Tag | string {
  TAG_NAME_RE.lastIndex = at;
  const m = TAG_NAME_RE.exec(s);
  if (!m) return `unexpected content at ${at}`;
  const name = m[1] as string;
  const attrs = new Map<string, string>();
  let pos = TAG_NAME_RE.lastIndex;
  for (;;) {
    ATTR_RE.lastIndex = pos;
    const a = ATTR_RE.exec(s);
    if (!a) break;
    const key = a[1] as string;
    if (attrs.has(key)) return `duplicate attribute ${key} on <${name}>`;
    attrs.set(key, a[2] as string);
    pos = ATTR_RE.lastIndex;
  }
  CLOSE_RE.lastIndex = pos;
  const c = CLOSE_RE.exec(s);
  if (!c) return `malformed <${name}> tag`;
  return { name, attrs, selfClosing: c[1] === "/", end: CLOSE_RE.lastIndex };
}

function checkAttrs(tag: Tag, allowed: Record<string, Rule>): string | undefined {
  for (const [key, value] of tag.attrs) {
    const rule = Object.hasOwn(allowed, key) ? allowed[key] : undefined;
    if (!rule) return `attribute ${key} is not allowed on <${tag.name}>`;
    if (!rule(value)) return `invalid value for ${key} on <${tag.name}>`;
  }
  return undefined;
}

export function validateSvg(
  svg: string,
  requiredSize?: { width: number; height: number },
): SvgCheck {
  const fail = (reason: string): SvgCheck => ({ ok: false, reason });
  const root = readTag(svg, 0);
  if (typeof root === "string") return fail(root);
  if (root.name !== "svg" || root.selfClosing) return fail("root element must be <svg>");
  const bad = checkAttrs(root, SVG_ATTRS);
  if (bad) return fail(bad);

  const width = Number(root.attrs.get("width"));
  const height = Number(root.attrs.get("height"));
  if (!(width > 0 && height > 0)) return fail("width and height are required");
  const size = requiredSize ?? paperSize(width, height);
  if (!size) return fail(SVG_SIZE_ERROR);
  const box = VIEWBOX_RE.exec(root.attrs.get("viewBox") ?? "")
    ?.slice(1)
    .map(Number);
  const expected = [0, 0, size.width, size.height];
  if (
    width !== size.width ||
    height !== size.height ||
    !box ||
    box.some((v, i) => v !== expected[i])
  ) {
    return fail(
      `size must be ${size.width}x${size.height} with viewBox="0 0 ${size.width} ${size.height}"`,
    );
  }

  let pos = root.end;
  let strokes = 0;
  for (;;) {
    while (/\s/.test(svg[pos] ?? "")) pos++;
    if (svg.startsWith("</svg>", pos)) {
      pos += "</svg>".length;
      break;
    }
    const tag = readTag(svg, pos);
    if (typeof tag === "string") return fail(tag);
    const allowed = Object.hasOwn(ELEMENTS, tag.name) ? ELEMENTS[tag.name] : undefined;
    if (!allowed) return fail(`element <${tag.name}> is not allowed`);
    if (!tag.selfClosing) return fail(`<${tag.name}> must be self-closing`);
    const problem = checkAttrs(tag, allowed);
    if (problem) return fail(problem);
    if (tag.name === "path") {
      if (!tag.attrs.has("d")) return fail("<path> needs d");
      strokes++;
    }
    pos = tag.end;
  }
  if (svg.slice(pos).trim() !== "") return fail("content after </svg>");
  return { ok: true, strokes };
}

export function svgSize(svg: string): { width: number; height: number } | undefined {
  const root = readTag(svg, 0);
  if (typeof root === "string" || root.name !== "svg") return undefined;
  return paperSize(Number(root.attrs.get("width")), Number(root.attrs.get("height")));
}

function paperSize(width: number, height: number): { width: number; height: number } | undefined {
  if ([width, height].every((n) => Number.isInteger(n) && n >= MIN_SIZE && n <= MAX_SIZE)) {
    return { width, height };
  }
  return undefined;
}
