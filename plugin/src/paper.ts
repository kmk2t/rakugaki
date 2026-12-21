export const PAGE_LANDSCAPE = { width: 1280, height: 960 };
export const PAGE_PORTRAIT = { width: 960, height: 1280 };
/** The longest side of the PNG of an infinite canvas: the page makes a larger drawing smaller to fit */
export const MAX_INFINITE_PNG_SIDE = 4000;

export function pageOf(width: number, height: number) {
  return width >= height ? PAGE_LANDSCAPE : PAGE_PORTRAIT;
}

export function beyondPage(width: number, height: number): boolean {
  const page = pageOf(width, height);
  return width > page.width || height > page.height;
}
