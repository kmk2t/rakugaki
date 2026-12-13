// Runs in every page of the browser tests, before the tests: the text is set in the fixed font, so that
// the width of a line (and with it the rows of a toolbar or a header) is the same on a Mac and on Linux.
import { FIXED_FONT_CSS, fixedFontFile, installFixedFont } from "./fixed-font.ts";

if (await installFixedFont(fixedFontFile())) {
  const style = document.createElement("style");
  style.textContent = FIXED_FONT_CSS;
  document.head.append(style);
}
