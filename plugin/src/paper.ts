export const PAGE_LANDSCAPE = { width: 1280, height: 960 };
export const PAGE_PORTRAIT = { width: 960, height: 1280 };

export function pageOf(width: number, height: number) {
  return width >= height ? PAGE_LANDSCAPE : PAGE_PORTRAIT;
}

export function beyondPage(width: number, height: number): boolean {
  const page = pageOf(width, height);
  return width > page.width || height > page.height;
}
