import type { PathStyle, ShapeData, ShapeText, ShapeUpdate } from "path2draw";
import { toAnimatedSVG } from "path2draw/animate";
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
} as const satisfies PathStyle;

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
  motion: { type: "move", x: 40, y: 0, duration: 1 },
  groups: ["sample-group"],
  groupMotions: { "sample-group": { type: "move", x: 40, y: 0, duration: 1 } },
} as const satisfies Required<ShapeData>;

type Field = keyof ShapeData;
type Refused = { [K in Field]: (typeof HANDLED)[K] extends "refused" ? K : never }[Field];

const REFUSED_ELEMENT = {
  image: "image",
  motion: "style",
  groupMotions: "style",
} satisfies Record<Refused, string>;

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
    const keptStyle = Object.keys(HANDLED_STYLE).filter(
      (field) => HANDLED_STYLE[field as keyof PathStyle] === "kept",
    );
    expect(Object.keys(STYLE).sort()).toEqual(keptStyle.sort());
    expect(validateSvg(svg, SIZE)).toEqual({ ok: true, strokes: 1 });
  });

  it.each(Object.keys(REFUSED_ELEMENT) as Refused[])("refuses SVG with %s", (field) => {
    // path2draw writes the motion of a group only on the <g> around two neighbors of it or more
    const shapes =
      field === "groupMotions"
        ? ["together-1", "together-2"].map((id) => ({
            ...shapeWith(field),
            id,
            groups: SAMPLE.groups,
          }))
        : [shapeWith(field)];
    const toSvg = REFUSED_ELEMENT[field] === "style" ? toAnimatedSVG : undefined;
    const svg = svgInNode(SIZE, shapes, toSvg);
    expect(validateSvg(svg, SIZE)).toEqual({
      ok: false,
      reason: `element <${REFUSED_ELEMENT[field]}> is not allowed`,
    });
  });

  it.each([
    ["a shadow", { shadowColor: "#111111", shadowBlur: 4, shadowOffsetX: 2, shadowOffsetY: 2 }],
    ["blur", { blur: 4 }],
  ] as const)("refuses SVG with %s", (_, effect) => {
    const svg = svgInNode(SIZE, [{ id: "effect", d: SAMPLE.d, style: { ...STYLE, ...effect } }]);
    expect(validateSvg(svg, SIZE)).toEqual({
      ok: false,
      reason: "element <filter> is not allowed",
    });
  });

  it("keeps the drawing controls for effects, motion, images and export off", () => {
    const options = appOptions(TEXT.en, "en", false, "plain");
    expect(options).toMatchObject({
      layers: false,
      export: false,
      insertImage: false,
      trace: false,
    });
    expect(options).not.toHaveProperty("animate");
  });
});
