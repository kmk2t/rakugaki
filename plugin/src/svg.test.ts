import { describe, expect, it } from "vitest";
import { validateSvg } from "./svg.ts";

const wrap = (body: string, attrs = 'width="1280" height="960" viewBox="0 0 1280 960"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;

const goodPath =
  '<path d="M 10 10 L 20.5 30 C 1 2 3 4 5 6 Z" fill="none" stroke="#000" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" stroke-miterlimit="10"/>';

it("accepts what path2draw's toSVG() makes", () => {
  const svg = wrap(`<rect width="1280" height="960" fill="#fff"/>${goodPath}${goodPath}`);
  expect(validateSvg(svg)).toEqual({ ok: true, strokes: 2 });
});

it("accepts an empty drawing and a transform", () => {
  expect(validateSvg(wrap(""))).toEqual({ ok: true, strokes: 0 });
  const t = '<path d="M0 0L1 1" transform="matrix(1 0 0 1 5 5)" fill="rgb(1, 2, 3)"/>';
  expect(validateSvg(wrap(t))).toEqual({ ok: true, strokes: 1 });
});

const rejected: [string, string][] = [
  ["script element", wrap("<script>alert(1)</script>")],
  ["self-closing script", wrap("<script/>")],
  ["image element", wrap('<image href="http://x/y.png" width="1" height="1"/>')],
  ["use element", wrap('<use href="#a"/>')],
  ["foreignObject", wrap("<foreignObject><div/></foreignObject>")],
  ["g element", wrap(`<g>${goodPath}</g>`)],
  ["style element", wrap("<style>*{}</style>")],
  ["nested path content", wrap('<path d="M0 0"></path>')],
  ["onload on svg", wrap("", 'width="10" height="10" onload="x()"')],
  ["onclick on path", wrap('<path d="M0 0" onclick="x()"/>')],
  ["style attribute", wrap('<path d="M0 0" style="fill:red"/>')],
  ["style url()", wrap('<path d="M0 0" style="fill:url(http://x/)"/>')],
  ["fill url()", wrap('<path d="M0 0" fill="url(#a)"/>')],
  ["stroke url()", wrap('<path d="M0 0" stroke="url(http://x/a)"/>')],
  ["href attribute", wrap('<path d="M0 0" href="http://x/"/>')],
  ["xlink:href", wrap('<path d="M0 0" xlink:href="http://x/"/>')],
  ["class attribute", wrap('<path d="M0 0" class="a"/>')],
  ["id attribute", wrap('<path d="M0 0" id="a"/>')],
  ["duplicate attribute", wrap('<path d="M0 0" d="M1 1"/>')],
  ["bad path data", wrap('<path d="M0 0 <script>"/>')],
  ["entity in value", wrap('<path d="M0 0" fill="&#117;rl(#a)"/>')],
  ["bad transform", wrap('<path d="M0 0" transform="rotate(5)"/>')],
  ["bad number", wrap('<path d="M0 0" stroke-width="4px"/>')],
  ["bad linecap", wrap('<path d="M0 0" stroke-linecap="x"/>')],
  ["path without d", wrap('<path fill="none"/>')],
  ["wrong namespace", '<svg xmlns="http://evil/" width="1" height="1"></svg>'],
  [
    "extra xmlns:xlink",
    wrap("", 'width="1" height="1" xmlns:xlink="http://www.w3.org/1999/xlink"'),
  ],
  ["missing viewBox", wrap("", 'width="1280" height="960"')],
  ["viewBox over", wrap("", 'width="100" height="100" viewBox="0 0 5000 100"')],
  ["viewBox taller", wrap("", 'width="100" height="100" viewBox="-5 -5 100 101"')],
  ["no size", '<svg xmlns="http://www.w3.org/2000/svg"></svg>'],
  ["zero size", wrap("", 'width="0" height="0" viewBox="0 0 0 0"')],
  ["negative size", wrap("", 'width="-10" height="10" viewBox="0 0 -10 10"')],
  ["infinite size", wrap("", 'width="1e999" height="10" viewBox="0 0 1e999 10"')],
  ["xml declaration", `<?xml version="1.0"?>${wrap("")}`],
  ["doctype", `<!DOCTYPE svg [<!ENTITY a "b">]>${wrap("")}`],
  ["comment", wrap("<!-- hi -->")],
  ["CDATA", wrap("<![CDATA[x]]>")],
  ["text content", wrap("hello")],
  ["trailing content", `${wrap("")}<script/>`],
  ["not svg", '<html width="1" height="1"></html>'],
  ["empty", ""],
  ["plain text", "hello"],
  ["unclosed", '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1">'],
  ["root self-closed", '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'],
  ["rect with rx", wrap('<rect width="1" height="1" rx="1"/>')],
];

it.each(rejected)("rejects %s", (_name, svg) => {
  expect(validateSvg(svg).ok).toBe(false);
});

describe("an infinite canvas (no size given)", () => {
  it("accepts what is drawn, from a place left of and above (0, 0)", () => {
    const svg = wrap(
      `<rect x="-20" y="-30.5" width="37" height="52" fill="#fff"/>${goodPath}`,
      'width="37" height="52" viewBox="-20 -30.5 37 52"',
    );
    expect(validateSvg(svg)).toEqual({ ok: true, strokes: 1 });
  });

  it("accepts the 1 × 1 of an empty drawing", () => {
    const svg = wrap(
      '<rect width="1" height="1" fill="#fff"/>',
      'width="1" height="1" viewBox="0 0 1 1"',
    );
    expect(validateSvg(svg)).toEqual({ ok: true, strokes: 0 });
  });

  it("rejects a viewBox that is not as wide as the SVG", () => {
    expect(validateSvg(wrap(goodPath, 'width="37" height="52" viewBox="-20 -30 38 52"'))).toEqual({
      ok: false,
      reason: "the viewBox must be as wide and as high as width and height",
    });
  });
});

describe("with the size of --size", () => {
  it("rejects a viewBox that does not start at (0, 0)", () => {
    const size = { width: 100, height: 100 };
    expect(validateSvg(wrap("", 'width="100" height="100" viewBox="5 0 100 100"'), size)).toEqual({
      ok: false,
      reason: 'size must be 100x100 with viewBox="0 0 100 100"',
    });
  });
});

describe("with the size of --background", () => {
  const image = { width: 2560, height: 15_000 };
  const sized = (attrs: string) => wrap(goodPath, attrs);

  it("accepts the size of the image, over 1280x960", () => {
    const svg = sized('width="2560" height="15000" viewBox="0 0 2560 15000"');
    expect(validateSvg(svg, image)).toEqual({ ok: true, strokes: 1 });
  });

  it.each([
    ["another width", 'width="2559" height="15000" viewBox="0 0 2559 15000"'],
    ["another height", 'width="2560" height="960" viewBox="0 0 2560 960"'],
    ["no viewBox", 'width="2560" height="15000"'],
    ["another viewBox", 'width="2560" height="15000" viewBox="0 0 1280 7500"'],
    ["a viewBox offset", 'width="2560" height="15000" viewBox="1 0 2560 15000"'],
    ["1280x960", 'width="1280" height="960" viewBox="0 0 1280 960"'],
  ])("rejects %s", (_name, attrs) => {
    expect(validateSvg(sized(attrs), image)).toEqual({
      ok: false,
      reason: 'size must be 2560x15000 with viewBox="0 0 2560 15000"',
    });
  });
});
