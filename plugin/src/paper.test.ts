import { expect, it } from "vitest";
import { beyondPage, PAGE_LANDSCAPE, PAGE_PORTRAIT, pageOf } from "./paper.ts";
import { MAX_HEIGHT, MAX_WIDTH } from "./svg.ts";

it.each([
  [1280, 960, PAGE_LANDSCAPE, false],
  [960, 1280, PAGE_PORTRAIT, false],
  [1000, 1000, PAGE_LANDSCAPE, true],
  [960, 2560, PAGE_PORTRAIT, true],
  [2000, 3000, PAGE_PORTRAIT, true],
  [1600, 1200, PAGE_LANDSCAPE, true],
  [800, 600, PAGE_LANDSCAPE, false],
])("%i × %i uses %j (larger: %s)", (width, height, page, larger) => {
  expect(pageOf(width, height)).toBe(page);
  expect(beyondPage(width, height)).toBe(larger);
});

it("uses the CLI's default dimensions for landscape paper", () => {
  expect(PAGE_LANDSCAPE).toEqual({ width: MAX_WIDTH, height: MAX_HEIGHT });
  expect(PAGE_PORTRAIT).toEqual({ width: 960, height: 1280 });
});
