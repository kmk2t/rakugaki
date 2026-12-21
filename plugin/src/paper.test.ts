import { expect, it } from "vitest";
import { beyondPage, PAGE_LANDSCAPE, PAGE_PORTRAIT, pageOf } from "./paper.ts";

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
