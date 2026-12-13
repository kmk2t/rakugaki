import { eraserTool } from "path2draw";
import type { DrawingAppOptions } from "path2draw/ui";
import { PAGE_LANDSCAPE, pageOf } from "../paper.ts";
import type { Lang, Text } from "./text.ts";

const ERASER_RADIUS = 20;
const ERASER_RADIUS_TOUCH = 44;
const RED = "#c81e1e";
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

export function appOptions(
  text: Text,
  lang: Lang,
  coarse: boolean,
  scrolls: boolean,
  image?: { scale: number },
) {
  const k = image?.scale ?? 1;
  const thin = round1(5 * k);
  return {
    tools: [
      "pen",
      "line",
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
    shortcuts: "window",
    theme: "light",
    lang,
    labels: {
      undo: text.undo,
      redo: text.redo,
      clear: text.clear,
      drawHere: coarse
        ? scrolls
          ? text.hintScroll
          : text.hint
        : scrolls
          ? text.hintScrollMouse
          : text.hintMouse,
    },
  } satisfies DrawingAppOptions;
}
