import localFont from "next/font/local";

/**
 * "optional": the text is drawn once, in our letters or in the browser's own, and never again. A
 * page must not move under a thumb because its letters arrived late.
 */
const words = localFont({
  src: "./fonts/bricolage.woff2",
  weight: "400 700",
  display: "optional",
  variable: "--words",
  declarations: [
    {
      prop: "unicode-range",
      value: "U+0000-00FF, U+2013-2014, U+2018-201D, U+2022, U+2026, U+2032, U+2190-2192, U+2212",
    },
  ],
});
/** The naira sign, with a little more room after it than it came with, and letters with marks. */
const more = localFont({
  src: "./fonts/bricolage-more.woff2",
  weight: "400 700",
  display: "optional",
  variable: "--more-words",
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-017F, U+0300-0301, U+0323, U+1E00-1EFF, U+20A6" },
  ],
});
export const fonts = `${words.variable} ${more.variable}`;
