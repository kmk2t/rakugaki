import { type Drawing, draw, type ShapeUpdate } from "path2draw";
import { vi } from "vitest";

/** The SVG path2draw writes for the shapes, in Node: only what it touches of the DOM is stubbed */
export function svgInNode(
  size: { width: number; height: number },
  shapes: readonly ShapeUpdate[],
  toSvg: (drawing: Drawing) => string = (drawing) => drawing.toSVG(),
): string {
  const context = new Proxy({}, { get: () => () => {} });
  const canvas = {
    ...size,
    clientWidth: size.width,
    clientHeight: size.height,
    style: {},
    getContext: () => context,
    hasAttribute: () => false,
    addEventListener() {},
  };
  vi.stubGlobal("document", { createElement: () => canvas });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
    },
  );
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  vi.stubGlobal("requestAnimationFrame", () => 0);
  try {
    const drawing = draw(canvas as unknown as HTMLCanvasElement, { ...size });
    drawing.update(shapes);
    return toSvg(drawing);
  } finally {
    vi.unstubAllGlobals();
  }
}
