import type { PathStyle, ShapeData, ShapeText, ShapeUpdate } from "path2draw";
import { describe, expect, it } from "vitest";
import { svgInNode } from "../../testing/node-drawing.ts";
import { validateSvg } from "../svg.ts";
import { appOptions, HANDLED, HANDLED_STYLE, HANDLED_TEXT } from "./options.ts";
import { TEXT } from "./text.ts";

const SIZE = { width: 800, height: 600 };

const STYLE = {
  fillStyle: "#c81e1e",
  fillRule: "evenodd",
  strokeStyle: "#111111",
  lineWidth: 5,
  lineCap: "square",
  lineJoin: "bevel",
  miterLimit: 3,
  lineDash: [8, 4],
  lineDashOffset: 2,
  globalAlpha: 0.5,
} as const satisfies Required<PathStyle>;

const SAMPLE = {
  id: "sample",
  z: "a1",
  d: "M 10 10 H 90 V 34 H 10 Z",
  style: STYLE,
  transform: [1, 0, 0, 1, 5, 5],
  hidden: true,
  locked: true,
  text: { value: "login", size: 20, family: "serif" },
  image: { src: "data:image/png;base64,AAAA", width: 9, height: 9 },
  groups: ["sample-group"],
} as const satisfies Required<ShapeData>;

type Field = keyof ShapeData;
type Refused = { [K in Field]: (typeof HANDLED)[K] extends "refused" ? K : never }[Field];

const SWITCHED_OFF = {
  image: (options) => options.insertImage === false,
} satisfies Record<Refused, (options: ReturnType<typeof appOptions>) => boolean>;

const fields = Object.keys(HANDLED) as Field[];
const kept = fields.filter((field) => HANDLED[field] === "kept");

const shapeWith = (field: Field): ShapeUpdate => ({
  d: SAMPLE.d,
  style: SAMPLE.style,
  [field]: SAMPLE[field],
  id: field === "id" ? SAMPLE.id : `with-${field}`,
});

describe("what path2draw writes and the CLI takes", () => {
  it("takes a drawing with every field that is kept", () => {
    const every = Object.fromEntries(
      kept.filter((field) => field !== "hidden").map((field) => [field, SAMPLE[field]]),
    ) as unknown as ShapeUpdate;
    // two, because path2draw writes <g> only around two neighbors of a group or more
    const together = ["together-1", "together-2"].map((id) => ({ ...every, id }));
    const svg = svgInNode(SIZE, [...kept.map(shapeWith), ...together]);
    expect(svg).toContain('transform="matrix(');
    expect(svg).toContain("<g>");
    for (const field of Object.keys(HANDLED_TEXT) as (keyof ShapeText)[]) {
      expect(svg).toContain(String(SAMPLE.text[field]));
    }
    expect(validateSvg(svg, SIZE)).toMatchObject({ ok: true });
  });

  it("takes every field of a style", () => {
    const svg = svgInNode(SIZE, [{ id: "styled", d: SAMPLE.d, style: STYLE }]);
    for (const attribute of [
      "fill",
      "fill-rule",
      "fill-opacity",
      "stroke",
      "stroke-width",
      "stroke-linecap",
      "stroke-linejoin",
      "stroke-miterlimit",
      "stroke-dasharray",
      "stroke-dashoffset",
      "stroke-opacity",
    ]) {
      expect(svg).toContain(` ${attribute}="`);
    }
    expect(Object.keys(STYLE).sort()).toEqual(Object.keys(HANDLED_STYLE).sort());
    expect(validateSvg(svg, SIZE)).toEqual({ ok: true, strokes: 1 });
  });

  it.each(Object.keys(SWITCHED_OFF) as Refused[])(
    "refuses a shape with %s, which the page cannot make",
    (field) => {
      expect(HANDLED[field]).toBe("refused");
      expect(validateSvg(svgInNode(SIZE, [shapeWith(field)]), SIZE)).toEqual({
        ok: false,
        reason: `element <${field}> is not allowed`,
      });
      expect(SWITCHED_OFF[field](appOptions(TEXT.en, "en", false, "plain"))).toBe(true);
    },
  );
});
