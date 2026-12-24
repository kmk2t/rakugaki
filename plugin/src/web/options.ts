import { eraserTool, type PathStyle, type ShapeData, type ShapeText, textTool } from "path2draw";
import type { DrawingAppOptions } from "path2draw/ui";
import { PAGE_LANDSCAPE, pageOf } from "../paper.ts";
import type { Lang, Text } from "./text.ts";

type Handling = "kept" | "refused";

export const HANDLED = {
  id: "kept",
  z: "kept",
  d: "kept",
  style: "kept",
  transform: "kept",
  hidden: "kept", // left out of the SVG
  locked: "kept",
  text: "kept",
  image: "refused",
  motion: "refused",
  groups: "kept",
  groupMotions: "refused",
} as const satisfies Record<keyof ShapeData, Handling>;

export const HANDLED_STYLE = {
  fillStyle: "kept",
  fillRule: "kept",
  strokeStyle: "kept",
  lineWidth: "kept",
  lineCap: "kept",
  lineJoin: "kept",
  miterLimit: "kept",
  lineDash: "kept",
  lineDashOffset: "kept",
  globalAlpha: "kept",
  shadowColor: "refused",
  shadowBlur: "refused",
  shadowOffsetX: "refused",
  shadowOffsetY: "refused",
  blur: "refused",
} as const satisfies Record<keyof PathStyle, Handling>;

export const HANDLED_TEXT = {
  value: "kept",
  size: "kept",
  family: "kept",
} as const satisfies Record<keyof ShapeText, Handling>;

const ERASER_RADIUS = 20;
const ERASER_RADIUS_TOUCH = 44;
const RED = "#c81e1e";
const TEXT_SIZE = 20;
const MIN_SCALE = 0.5;

export function imageScale(width: number, height: number, fit: "contain" | "width"): number {
  const { width: paperWidth, height: paperHeight } = PAGE_LANDSCAPE;
  const k =
    fit === "width" ? width / paperWidth : Math.max(width / paperWidth, height / paperHeight);
  return Math.max(MIN_SCALE, k);
}

export function paperScale(width: number, height: number): number {
  const page = pageOf(width, height);
  return imageScale(Math.min(width, page.width), Math.min(height, page.height), "contain");
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

export type Hint = "plain" | "scroll" | "infinite";

const HINTS = {
  plain: { touch: "hint", mouse: "hintMouse" },
  scroll: { touch: "hintScroll", mouse: "hintScrollMouse" },
  infinite: { touch: "hintInfinite", mouse: "hintInfiniteMouse" },
} as const satisfies Record<Hint, Record<"touch" | "mouse", keyof Text>>;

export function appOptions(
  text: Text,
  lang: Lang,
  coarse: boolean,
  hint: Hint,
  image?: { scale: number },
) {
  const k = image?.scale ?? 1;
  const thin = round1(5 * k);
  return {
    tools: [
      "pen",
      "line",
      image
        ? {
            id: "text",
            make: () => textTool({ size: TEXT_SIZE * k, sizeByDrag: true, label: text.text }),
          }
        : "text",
      "rect",
      {
        id: "eraser",
        make: () =>
          eraserTool({
            radius: (e) => (e.pointerType === "touch" ? ERASER_RADIUS_TOUCH : ERASER_RADIUS) * k,
          }),
      },
      image
        ? {
            id: "partEraser",
            make: ({ reach }) => eraserTool({ part: true, radius: (e) => reach(e) * k }),
          }
        : "partEraser",
      "move",
      "edit",
    ],
    colors: [
      { value: "#111111", label: text.black },
      { value: RED, label: text.red },
      { value: "#1d4ed8", label: text.blue },
      { value: "#15803d", label: text.green },
    ],
    ...(image ? { color: RED } : {}),
    lineWidths: [
      { value: thin, label: text.thin },
      { value: round1(14 * k), label: text.thick },
    ] as const,
    lineWidth: thin,
    layers: false,
    export: false,
    insertImage: false,
    trace: false,
    shortcuts: "window",
    theme: "light",
    lang,
    labels: {
      undo: text.undo,
      redo: text.redo,
      clear: text.clear,
      text: text.text,
      fitAll: text.fitAll,
      openFailed: text.openFailed,
      saveFailed: text.saveFailed,
      saveFileFailed: text.saveFileFailed,
      drawHere: text[HINTS[hint][coarse ? "touch" : "mouse"]],
    },
  } satisfies DrawingAppOptions;
}
