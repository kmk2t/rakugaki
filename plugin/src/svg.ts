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

const TEXT_ATTRS: Record<string, Rule> = {
  transform: (v) => MATRIX_RE.test(v),
  fill: color,
  "fill-opacity": num,
  "font-family": oneOf("sans-serif", "serif", "monospace"),
  "font-size": num,
  "xml:space": oneOf("preserve"),
};

const TSPAN_ATTRS: Record<string, Rule> = { x: num, y: num };

const WORDS_RE = /(?:[^<>&]|&#[0-9]{1,7};|&#x[0-9a-fA-F]{1,6};|&(?:amp|lt|gt|quot|apos);)*/y;
const CHAR_REF_RE = /&#(?:([0-9]+)|x([0-9a-fA-F]+));/g;

const inXml = (code: number): boolean =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code <= 0xd7ff) ||
  (code >= 0xe000 && code <= 0xfffd) ||
  (code >= 0x10000 && code <= 0x10ffff);

function readWords(s: string, at: number): number | string {
  WORDS_RE.lastIndex = at;
  const words = WORDS_RE.exec(s)?.[0] ?? "";
  const written = [...words.replace(CHAR_REF_RE, "")].map((c) => c.codePointAt(0) as number);
  const referred = [...words.matchAll(CHAR_REF_RE)].map(([, dec, hex]) =>
    dec !== undefined ? Number(dec) : Number.parseInt(hex as string, 16),
  );
  if (![...written, ...referred].every(inXml)) return `a character XML cannot hold at ${at}`;
  return at + words.length;
}

function readText(s: string, text: Tag): number | string {
  if (text.selfClosing) return "<text> must hold its lines";
  const bad = checkAttrs(text, TEXT_ATTRS);
  if (bad) return bad;
  let pos = text.end;
  for (;;) {
    while (/\s/.test(s[pos] ?? "")) pos++;
    if (s.startsWith("</text>", pos)) return pos + "</text>".length;
    const line = readTag(s, pos);
    if (typeof line === "string") return line;
    if (line.name !== "tspan") return `element <${line.name}> is not allowed in <text>`;
    if (line.selfClosing) return "<tspan> must hold its words";
    const problem = checkAttrs(line, TSPAN_ATTRS);
    if (problem) return problem;
    const end = readWords(s, line.end);
    if (typeof end === "string") return end;
    if (!s.startsWith("</tspan>", end)) return `unexpected content in <tspan> at ${end}`;
    pos = end + "</tspan>".length;
  }
}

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

/**
 * With `requiredSize` (a paper: `--size` or `--background`), the SVG has that size, from (0, 0).
 * Without it (an infinite canvas), any size, with a viewBox as wide and as high, from any place.
 */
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
  if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) {
    return fail("width and height are required");
  }
  const box = VIEWBOX_RE.exec(root.attrs.get("viewBox") ?? "")
    ?.slice(1)
    .map(Number);
  if (requiredSize) {
    const { width: w, height: h } = requiredSize;
    const expected = [0, 0, w, h];
    if (width !== w || height !== h || !box || box.some((v, i) => v !== expected[i])) {
      return fail(`size must be ${w}x${h} with viewBox="0 0 ${w} ${h}"`);
    }
  } else if (!box || box[2] !== width || box[3] !== height) {
    return fail("the viewBox must be as wide and as high as width and height");
  }

  let pos = root.end;
  let strokes = 0;
  // A <g> is only a bracket around shapes (no attributes), so counting them is enough.
  let openGroups = 0;
  for (;;) {
    while (/\s/.test(svg[pos] ?? "")) pos++;
    if (svg.startsWith("</svg>", pos)) {
      if (openGroups > 0) return fail("<g> is not closed");
      pos += "</svg>".length;
      break;
    }
    if (openGroups > 0 && svg.startsWith("</g>", pos)) {
      openGroups--;
      pos += "</g>".length;
      continue;
    }
    const tag = readTag(svg, pos);
    if (typeof tag === "string") return fail(tag);
    if (tag.name === "g") {
      if (tag.selfClosing) return fail("<g> must hold its shapes");
      const bad = checkAttrs(tag, {});
      if (bad) return fail(bad);
      openGroups++;
      pos = tag.end;
      continue;
    }
    if (tag.name === "text") {
      const end = readText(svg, tag);
      if (typeof end === "string") return fail(end);
      strokes++;
      pos = end;
      continue;
    }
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
