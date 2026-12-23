import type { ShapeData, ShapeText, ShapeUpdate } from "path2draw";
import { describe, expect, it } from "vitest";
import { svgInNode } from "../../testing/node-drawing.ts";
import { validateSvg } from "../svg.ts";
import { appOptions, HANDLED, HANDLED_TEXT } from "./options.ts";
import { TEXT } from "./text.ts";

const SIZE = { width: 800, height: 600 };

const SAMPLE = {
  id: "sample",
  z: "a1",
  d: "M 10 10 H 90 V 34 H 10 Z",
  style: { strokeStyle: "#111111", fillStyle: "#c81e1e", lineWidth: 5, lineDash: [8, 4] },
  transform: [1, 0, 0, 1, 5, 5],
  hidden: true,
  locked: true,
  text: { value: "login", size: 20, family: "serif" },
  image: { src: "data:image/png;base64,AAAA", width: 9, height: 9 },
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
    // two, because path2draw writes a group only around two shapes or more
    const together = ["together-1", "together-2"].map((id) => ({ ...every, id }));
    const svg = svgInNode(SIZE, [...kept.map(shapeWith), ...together]);
    expect(svg).toContain('transform="matrix(');
    for (const field of Object.keys(HANDLED_TEXT) as (keyof ShapeText)[]) {
      expect(svg).toContain(String(SAMPLE.text[field]));
    }
    expect(validateSvg(svg, SIZE)).toMatchObject({ ok: true });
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
