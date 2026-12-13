// A font whose widths and heights are the same on every OS, for the tests that look at the layout.
//
// system-ui is Helvetica/SF on a Mac and DejaVu/Liberation/Noto on Linux, so a line of text is not
// as wide on one as on the other, and a header that takes 2 rows on one takes 3 on the other.
// A test that measures text asks for this font instead: every glyph (a box) is 0.55em wide, the
// line is 1.15em high, and nothing falls back to a system font. It is built here (no font file in
// the repository, no license to carry), as a minimal TrueType font.
//
// Chromium on Linux rounds the advance of each glyph to whole pixels unless the text is
// geometricPrecision, so the CSS asks for it.

export const FIXED_FONT_FAMILY = "Rakugaki Fixed";

const UNITS_PER_EM = 1000;
const ADVANCE = 550;
const ASCENT = 900;
const DESCENT = 250;
const BOX = { left: 50, right: 500, top: 700 };
const GLYPH_BOX = 1;
const GLYPH_SPACE = 2;
const GLYPH_COUNT = 3;

const CMAP_RANGES: [number, number, number][] = [
  [0x20, 0x20, GLYPH_SPACE],
  [0x21, 0x7e, GLYPH_BOX],
  [0xa0, 0xa0, GLYPH_SPACE],
  [0xa1, 0x1fff, GLYPH_BOX],
  [0x2000, 0x200a, GLYPH_SPACE],
  [0x200b, 0x2fff, GLYPH_BOX],
  [0x3000, 0x3000, GLYPH_SPACE],
  [0x3001, 0xd7ff, GLYPH_BOX],
  [0xe000, 0xfffd, GLYPH_BOX],
];

class Bytes {
  readonly parts: number[] = [];
  u8(...values: number[]): this {
    for (const v of values) this.parts.push(v & 0xff);
    return this;
  }
  u16(...values: number[]): this {
    for (const v of values) this.u8(v >> 8, v);
    return this;
  }
  u32(...values: number[]): this {
    for (const v of values) this.u8(v >>> 24, v >>> 16, v >>> 8, v);
    return this;
  }
  get length(): number {
    return this.parts.length;
  }
  padded(): number[] {
    const out = [...this.parts];
    while (out.length % 4 !== 0) out.push(0);
    return out;
  }
}

function checksum(bytes: number[]): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum =
      (sum +
        (((bytes[i] ?? 0) << 24) |
          ((bytes[i + 1] ?? 0) << 16) |
          ((bytes[i + 2] ?? 0) << 8) |
          (bytes[i + 3] ?? 0))) >>>
      0;
  }
  return sum;
}

function glyphBox(): number[] {
  const g = new Bytes();
  g.u16(1, BOX.left, 0, BOX.right, BOX.top); // one contour, its bounds
  g.u16(3); // the last point of the contour
  g.u16(0); // no instructions
  g.u8(1, 1, 1, 1); // on-curve points, x and y as 16 bits
  g.u16(BOX.left, 0, BOX.right - BOX.left, 0); // x deltas
  g.u16(0, BOX.top, 0, -BOX.top); // y deltas
  return g.padded();
}

function tables(): Record<string, number[]> {
  const head = new Bytes()
    .u32(0x00010000, 0x00010000, 0, 0x5f0f3cf5)
    .u16(0x000b, UNITS_PER_EM)
    .u32(0, 0, 0, 0)
    .u16(BOX.left, 0, BOX.right, BOX.top, 0, 8, 2, 1, 0);

  const hhea = new Bytes()
    .u32(0x00010000)
    .u16(ASCENT, -DESCENT, 0, ADVANCE, 0, 0, ADVANCE, 1, 0, 0)
    .u16(0, 0, 0, 0, 0, GLYPH_COUNT);

  const maxp = new Bytes().u32(0x00010000).u16(GLYPH_COUNT, 4, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0);

  const hmtx = new Bytes();
  for (let i = 0; i < GLYPH_COUNT; i++) hmtx.u16(ADVANCE, i === GLYPH_SPACE ? 0 : BOX.left);

  const box = glyphBox();
  const glyf = [...box, ...box];
  const loca = new Bytes().u32(0, box.length, box.length * 2, box.length * 2);

  const groups = new Bytes();
  for (const [first, last, glyph] of CMAP_RANGES) groups.u32(first, last, glyph);
  const subtable = new Bytes()
    .u16(13, 0)
    .u32(16 + groups.length, 0, CMAP_RANGES.length)
    .u8(...groups.parts);
  const cmap = new Bytes()
    .u16(0, 2)
    .u16(0, 4)
    .u32(20)
    .u16(3, 10)
    .u32(20)
    .u8(...subtable.parts);

  const names: [number, string][] = [
    [1, FIXED_FONT_FAMILY],
    [2, "Regular"],
    [4, FIXED_FONT_FAMILY],
    [6, "RakugakiFixed"],
  ];
  const strings = new Bytes();
  const records = new Bytes();
  for (const [id, text] of names) {
    records.u16(3, 1, 0x409, id, text.length * 2, strings.length);
    for (const ch of text) strings.u16(ch.charCodeAt(0));
  }
  const name = new Bytes()
    .u16(0, names.length, 6 + records.length)
    .u8(...records.parts)
    .u8(...strings.parts);

  const os2 = new Bytes()
    .u16(4, ADVANCE, 400, 5, 0)
    .u16(650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0)
    .u8(0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
    .u32(0, 0, 0, 0)
    .u8(0x4e, 0x4f, 0x4e, 0x45)
    .u16(0x0040, 0x20, 0xffff, ASCENT, -DESCENT, 0, ASCENT, DESCENT)
    .u32(1, 0)
    .u16(500, BOX.top, 0, 0x20, 1);

  const post = new Bytes().u32(0x00030000, 0).u16(-100, 50).u32(0, 0, 0, 0, 0);

  return {
    OS2: os2.padded(),
    cmap: cmap.padded(),
    glyf,
    head: head.padded(),
    hhea: hhea.padded(),
    hmtx: hmtx.padded(),
    loca: loca.padded(),
    maxp: maxp.padded(),
    name: name.padded(),
    post: post.padded(),
  };
}

export function fixedFontBytes(): Uint8Array {
  const built = tables();
  const tags = Object.keys(built)
    .map((key) => (key === "OS2" ? "OS/2" : key))
    .sort();
  const body = (tag: string) => built[tag === "OS/2" ? "OS2" : tag] as number[];
  const count = tags.length;
  const entrySelector = Math.floor(Math.log2(count));
  const searchRange = 2 ** entrySelector * 16;
  const header = new Bytes()
    .u32(0x00010000)
    .u16(count, searchRange, entrySelector, count * 16 - searchRange);
  let offset = 12 + count * 16;
  const offsets = new Map<string, number>();
  for (const tag of tags) {
    offsets.set(tag, offset);
    const data = body(tag);
    header.u8(...[...tag].map((c) => c.charCodeAt(0)));
    header.u32(checksum(data), offset, data.length);
    offset += data.length;
  }
  const file = [...header.parts, ...tags.flatMap((tag) => body(tag))];
  const adjustment = (0xb1b0afba - checksum(file)) >>> 0;
  const at = (offsets.get("head") as number) + 8;
  file[at] = adjustment >>> 24;
  file[at + 1] = (adjustment >>> 16) & 0xff;
  file[at + 2] = (adjustment >>> 8) & 0xff;
  file[at + 3] = adjustment & 0xff;
  return Uint8Array.from(file);
}

/**
 * The CSS that gives every element of a page this font. Load the font first (`installFixedFont`): it is
 * made from bytes with the FontFace API, not fetched by an @font-face from a data: URL, so that the
 * font-src of a page's Content-Security-Policy has nothing to say about it.
 */
export const FIXED_FONT_CSS =
  // The field of the path data stays monospace: a test asks for that
  `*:not(textarea),*::before,*::after{font-family:"${FIXED_FONT_FAMILY}" !important;` +
  "text-rendering:geometricPrecision !important}";

export interface FixedFontFile {
  bytes: number[];
  family: string;
}

export function fixedFontFile(): FixedFontFile {
  return { bytes: [...fixedFontBytes()], family: FIXED_FONT_FAMILY };
}

/**
 * Makes the font known to the page it runs in, and waits until it is there. It runs in the page (Playwright
 * sends its source), so it uses nothing but what it is given.
 */
export async function installFixedFont({ bytes, family }: FixedFontFile): Promise<boolean> {
  const known = [...document.fonts].some((face) => face.family.replaceAll('"', "") === family);
  if (!known) {
    const face = new FontFace(family, Uint8Array.from(bytes));
    document.fonts.add(await face.load());
  }
  await document.fonts.load(`16px "${family}"`);
  // WebKit of the Linux CI gives every glyph but the space no width, whatever the font is: there the
  // fixed font is left out, and the page keeps the font it has
  const probe = document.createElement("span");
  probe.style.cssText = "position:fixed;top:0;left:0;font-size:20px";
  probe.style.setProperty("font-family", `"${family}"`, "important");
  probe.textContent = "iiii";
  document.body.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return Math.abs(width - 44) < 1;
}

export interface FontPage {
  addStyleTag(options: {
    content: string;
  }): Promise<{ evaluate(run: (element: Element) => void): Promise<unknown> }>;
  evaluate(run: (file: FixedFontFile) => Promise<boolean>, file: FixedFontFile): Promise<unknown>;
}

/**
 * Runs `measure` while a Playwright page is set in the fixed font, then puts the real font back, so that
 * the pictures taken before and after are of the real font. What is measured from the text (the rows of a
 * header, the width of a button) is not the same in the fonts of a Mac and of Linux, so it is measured here.
 */
export async function withFixedFont<T>(page: FontPage, measure: () => Promise<T>): Promise<T> {
  if (!(await page.evaluate(installFixedFont, fixedFontFile()))) return measure();
  const style = await page.addStyleTag({ content: FIXED_FONT_CSS });
  try {
    return await measure();
  } finally {
    await style.evaluate((element) => element.remove());
  }
}
